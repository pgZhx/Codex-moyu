import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// This is deliberately not a glob: new source files require an explicit review.
export const PUBLIC_FILES = Object.freeze([
  '.gitignore',
  '.gitattributes',
  'package.json',
  'README.md',
  'docs/images/codex-moyu-scene.png',
  'install.cmd',
  'uninstall.cmd',
  'review-hooks.cmd',
  'check.cmd',
  'control.cmd',
  'bin/panel.mjs',
  'src/panel.mjs',
  'src/switch.mjs',
  'scripts/ControlPanel.cs',
  'test/switch.test.mjs',
  'bin/hook.mjs',
  'bin/moyu.mjs',
  'bin/portable.mjs',
  'src/browser.mjs',
  'src/config.mjs',
  'src/controller.mjs',
  'src/installer.mjs',
  'src/local.mjs',
  'src/state.mjs',
  'src/windows.mjs',
  'src/portable.mjs',
  'scripts/WindowHelper.cs',
  'scripts/portable.cmd',
  'scripts/package.mjs',
  'test/browser-smoke.mjs',
  'test/controller-smoke.mjs',
  'test/hook.test.mjs',
  'test/installer.test.mjs',
  'test/launcher.test.mjs',
  'test/security.test.mjs',
  'test/site-smoke.mjs',
  'test/state.test.mjs',
  'test/package.test.mjs',
  'test/portable.test.mjs',
]);

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Paths are environment data, never executable PowerShell source.
const ZIP_COMMAND = String.raw`
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory(
    $env:CODEX_MOYU_PACKAGE_STAGE,
    $env:CODEX_MOYU_PACKAGE_ZIP,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false
  )
} catch {
  [Console]::Error.WriteLine('Windows ZIP creation failed.')
  exit 1
}
`;

const INSPECT_COMMAND = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$archive = $null
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $wanted = ConvertFrom-Json -InputObject $env:CODEX_MOYU_PACKAGE_TEXT_FILES
  $archive = [System.IO.Compression.ZipFile]::OpenRead($env:CODEX_MOYU_PACKAGE_ZIP)
  $results = @(foreach ($entry in $archive.Entries) {
    $name = $entry.FullName.Replace('\', '/')
    $stream = $entry.Open()
    $hash = [System.Security.Cryptography.SHA256]::Create()
    try {
      $digest = [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
    } finally {
      $hash.Dispose()
      $stream.Dispose()
    }
    $item = [ordered]@{ name = $name; size = $entry.Length; sha256 = $digest }
    if ($wanted -ccontains $name) {
      $reader = [System.IO.StreamReader]::new($entry.Open(), [System.Text.Encoding]::UTF8, $true)
      try { $item['text'] = $reader.ReadToEnd() } finally { $reader.Dispose() }
    }
    [pscustomobject]$item
  })
  [Console]::Write((ConvertTo-Json -InputObject $results -Depth 5 -Compress))
} catch {
  [Console]::Error.WriteLine('Windows ZIP inspection failed.')
  exit 1
} finally {
  if ($null -ne $archive) { $archive.Dispose() }
}
`;

async function statIfPresent(target) {
  try {
    return await lstat(target);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function requireDirectory(stats, label) {
  if (!stats) throw new Error(`Missing directory: ${label}`);
  if (stats.isSymbolicLink()) throw new Error(`Symbolic links are not allowed: ${label}`);
  if (!stats.isDirectory()) throw new Error(`Expected a directory: ${label}`);
}

// Output junctions must not redirect writes into unrelated directories.
async function checkedDirectory(directory, create = false) {
  const absolute = path.resolve(directory);
  const volume = path.parse(absolute).root;
  let current = volume;
  requireDirectory(await statIfPresent(current), current);
  for (const component of absolute.slice(volume.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    let stats = await statIfPresent(current);
    if (!stats && create) {
      try {
        await mkdir(current);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      stats = await lstat(current);
    }
    requireDirectory(stats, current);
  }
  return realpath(absolute);
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function checkedPublicFile(root, relative) {
  const components = relative.split('/');
  let current = root;
  for (let index = 0; index < components.length; index += 1) {
    current = path.join(current, components[index]);
    const stats = await statIfPresent(current);
    if (!stats) throw new Error(`Missing required public file: ${relative}`);
    if (stats.isSymbolicLink()) throw new Error(`Symbolic links are not allowed: ${relative}`);
    if (index < components.length - 1 ? !stats.isDirectory() : !stats.isFile()) {
      throw new Error(`Expected a regular public file and directory parents: ${relative}`);
    }
    if (!isWithin(root, await realpath(current))) {
      throw new Error(`Public file resolves outside the project root: ${relative}`);
    }
  }
  return current;
}

async function checkedDestination(target) {
  const stats = await statIfPresent(target);
  if (stats && (stats.isSymbolicLink() || !stats.isFile())) {
    throw new Error(`Refusing to replace a non-regular release file: ${path.basename(target)}`);
  }
}

function requireWindows() {
  if (process.platform !== 'win32') throw new Error('Portable ZIP packaging requires Windows PowerShell and .NET.');
}

async function runPowerShell(command, variables, operation) {
  requireWindows();
  const windows = process.env.SystemRoot || process.env.WINDIR;
  if (!windows || !path.win32.isAbsolute(windows)) throw new Error('Windows system directory is unavailable.');
  const powershellHome = path.join(windows, 'System32', 'WindowsPowerShell', 'v1.0');
  try {
    const { stdout } = await execFileAsync(path.join(powershellHome, 'powershell.exe'), [
      '-NoProfile', '-NonInteractive', '-Command', command,
    ], {
      // Do not inherit user PowerShell modules, profiles, or credential variables.
      env: {
        SystemRoot: windows,
        WINDIR: windows,
        SystemDrive: path.parse(windows).root.replace(/[\\/]$/, ''),
        PSModulePath: path.join(powershellHome, 'Modules'),
        ...variables,
      },
      windowsHide: true,
      shell: false,
      timeout: 120_000,
      maxBuffer: 32 * 1024 * 1024,
      encoding: 'utf8',
    });
    return stdout;
  } catch {
    // Native error output can contain file contents/paths; don't echo it.
    throw new Error(`Windows PowerShell ZIP ${operation} failed; no execution-policy bypass or fallback was attempted.`);
  }
}

export async function inspectZip(zipPath, { textFiles = [] } = {}) {
  if (!Array.isArray(textFiles) || textFiles.some(name => typeof name !== 'string')) {
    throw new TypeError('textFiles must be an array of ZIP entry names.');
  }
  const stdout = await runPowerShell(INSPECT_COMMAND, {
    CODEX_MOYU_PACKAGE_ZIP: path.resolve(zipPath),
    CODEX_MOYU_PACKAGE_TEXT_FILES: JSON.stringify(textFiles),
  }, 'inspection');
  return { entries: JSON.parse(stdout.replace(/^\uFEFF/, '')) };
}

export async function buildPortable({ root = DEFAULT_ROOT, outputDir } = {}) {
  const sourceRoot = await checkedDirectory(root);
  // Validate the complete whitelist before reading its contents or creating output.
  for (const relative of PUBLIC_FILES) await checkedPublicFile(sourceRoot, relative);
  const packageBytes = await readFile(await checkedPublicFile(sourceRoot, 'package.json'));
  let metadata;
  try {
    metadata = JSON.parse(packageBytes.toString('utf8'));
  } catch {
    throw new Error('Invalid package.json: expected valid JSON.');
  }
  const version = metadata?.version;
  if (typeof version !== 'string' || version.length > 100 || /[^0-9A-Za-z.+-]/.test(version) || !SEMVER.test(version)) {
    throw new Error('Invalid package.json version: expected a safe semver string (at most 100 characters).');
  }
  requireWindows();
  const output = await checkedDirectory(outputDir ?? path.join(sourceRoot, 'releases'), true);
  const packageName = `codex-moyu-${version}-windows-x64`;
  const zipName = `${packageName}.zip`;
  const zipPath = path.join(output, zipName);
  const sha256Path = `${zipPath}.sha256`;
  await checkedDestination(zipPath);
  await checkedDestination(sha256Path);

  // Staging on the output volume keeps the final rename atomic.
  const temporary = await mkdtemp(path.join(output, '.codex-moyu-pack-'));
  try {
    const staging = path.join(temporary, 'staging');
    const packageRoot = path.join(staging, packageName);
    await mkdir(packageRoot, { recursive: true });
    const manifest = new Map();
    for (const relative of PUBLIC_FILES) {
      const source = await checkedPublicFile(sourceRoot, relative);
      const original = relative === 'package.json' ? packageBytes : await readFile(source);
      const bytes = relative.endsWith('.cmd') ? Buffer.from(original.toString('utf8').replace(/\r?\n/g, '\r\n')) : original;
      const destination = path.join(packageRoot, ...relative.split('/'));
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, bytes, { flag: 'wx' });
      manifest.set(relative, sha256(bytes));
    }
    const cleanConfig = Buffer.from(`${JSON.stringify({
      enabled: true,
      sites: [{ name: '抖音', url: 'https://www.douyin.com/', enabled: true }],
      browserPath: '',
      resumePlayback: true,
      hookMode: 'probe',
    }, null, 2)}\n`, 'utf8');
    await writeFile(path.join(packageRoot, 'moyu.config.json'), cleanConfig, { flag: 'wx' });
    manifest.set('moyu.config.json', sha256(cleanConfig));
    const manifestText = [...manifest.keys()].sort().map(name => `${manifest.get(name)}  ${name}\n`).join('');
    await writeFile(path.join(packageRoot, 'MANIFEST.sha256'), manifestText, { flag: 'wx' });

    const temporaryZip = path.join(temporary, 'archive.zip');
    await runPowerShell(ZIP_COMMAND, {
      CODEX_MOYU_PACKAGE_STAGE: staging,
      CODEX_MOYU_PACKAGE_ZIP: temporaryZip,
    }, 'creation');
    const digest = sha256(await readFile(temporaryZip));
    const temporaryChecksum = path.join(temporary, 'archive.zip.sha256');
    await writeFile(temporaryChecksum, `${digest}  ${zipName}\n`, { flag: 'wx' });
    // Never unlink an existing release before its replacement is ready.
    await checkedDirectory(output);
    await checkedDestination(zipPath);
    await checkedDestination(sha256Path);
    await rename(temporaryZip, zipPath);
    await rename(temporaryChecksum, sha256Path);
    return { version, packageName, zipPath, sha256Path, sha256: digest, fileCount: manifest.size + 1 };
  } finally {
    // This is the sole recursive cleanup target, returned by our own mkdtemp.
    await rm(temporary, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const result = await buildPortable();
    console.log(`ZIP: ${result.zipPath}\nSHA256 file: ${result.sha256Path}\nFiles: ${result.fileCount}\nSHA256: ${result.sha256}`);
  } catch (error) {
    console.error(`Packaging failed: ${error.message}`);
    process.exitCode = 1;
  }
}
