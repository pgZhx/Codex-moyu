import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, realpath, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { buildPortable, inspectZip, PUBLIC_FILES } from '../scripts/package.mjs';

const execFileAsync = promisify(execFile);
const windowsOnly = { skip: process.platform !== 'win32' };
const CANARY = 'PRIVATE_PACKAGE_CANARY_8e3a1bc2';
const EXPECTED_FILES = [
  '.gitignore', '.gitattributes', 'package.json', 'README.md',
  'docs/images/codex-moyu-scene.png', 'install.cmd', 'uninstall.cmd',
  'review-hooks.cmd', 'check.cmd', 'control.cmd', 'bin/panel.mjs', 'src/panel.mjs', 'src/switch.mjs', 'scripts/ControlPanel.cs', 'test/switch.test.mjs', 'bin/hook.mjs', 'bin/moyu.mjs',
  'bin/portable.mjs', 'src/browser.mjs', 'src/config.mjs', 'src/controller.mjs',
  'src/installer.mjs', 'src/local.mjs', 'src/state.mjs', 'src/windows.mjs',
  'src/portable.mjs', 'scripts/WindowHelper.cs', 'scripts/portable.cmd',
  'scripts/package.mjs', 'test/browser-smoke.mjs', 'test/controller-smoke.mjs',
  'test/hook.test.mjs', 'test/installer.test.mjs', 'test/launcher.test.mjs',
  'test/security.test.mjs', 'test/site-smoke.mjs', 'test/state.test.mjs',
  'test/package.test.mjs', 'test/portable.test.mjs',
  'install-antigravity.cmd', 'uninstall-antigravity.cmd',
  'src/companion.mjs', 'src/files.mjs', 'src/registration.mjs',
  'scripts/PanelApps.cs', 'scripts/PanelSettings.cs', 'scripts/PanelRuntime.cs',
  'scripts/PanelTheme.xaml', 'scripts/PanelArt.xaml', 'scripts/ControlPanel.xaml',
  'test/companion.test.mjs', 'test/preferences.test.mjs', 'test/antigravity.test.mjs',
  'test/panel-smoke.mjs', 'test/PanelSmoke.cs',
  'docs/images/control-panel.png', 'docs/images/site-settings.png', 'docs/images/preferences.png', 'CHANGELOG.md',
  'check.command',
  'control.command',
  'install.command',
  'install-antigravity.command',
  'uninstall.command',
  'uninstall-antigravity.command',
  'scripts/portable.sh',
  'scripts/MoyuMac.swift',
  'scripts/MacPanel.html',
  'src/macos.mjs',
  'test/mac-check.mjs',
  'test/macos.test.mjs',
  'docs/images/mac-panel.png',
  'fonts/README.md',
  'fonts/OFL.txt',
  'fonts/MoyuSerif-Regular.ttf',
  'fonts/MoyuSerif-Bold.ttf',
  'scripts/subset-fonts.py',
  'test/fixtures.mjs',
  'scripts/PanelMotion.cs', 'scripts/PanelPalette.cs', 'scripts/PanelGlass.cs', 'scripts/PanelOptics.cs',
  'art/fish.png',
  'art/swim.png',
  'art/tide.png',
  'art/tide-night.png',
  'art/studio.png',
  'art/studio-night.png',
  'scripts/render-studio.mjs',
  'art/README.md',
  'scripts/render-fish.py',
  'scripts/render-glass.py',
  'scripts/pack-fish.mjs',
  'test/motion.test.mjs',
  'docs/images/control-panel.gif',
  'docs/images/mac-dark.png',
  'docs/images/windows-dark.png',
];
const CLEAN_CONFIG = {
  enabled: true,
  sites: [{ name: '抖音', url: 'https://www.douyin.com/', enabled: true }],
  browserPath: '',
  resumePlayback: true,
  hookMode: 'probe',
  antigravityHookMode: 'probe',
  openDelaySeconds: 5,
  maxBreakMinutes: 0,
  siteMode: 'all',
  focusMode: 'smart',
  motionEnabled: true,
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function put(root, relative, content) {
  const target = path.join(root, ...relative.split('/'));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
  return target;
}

async function fixture(t, version = '0.2.0') {
  const temporary = await mkdtemp(path.join(await realpath(os.tmpdir()), 'moyu-package-test-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  // Quotes, metacharacters and Unicode must remain path data, not PS code.
  const root = path.join(temporary, "假项目 ' & $value; [root]");
  await mkdir(root);
  const publicBytes = new Map();
  for (const relative of EXPECTED_FILES) {
    const content = relative === 'package.json'
      ? `${JSON.stringify({ name: 'codex-moyu', version, type: 'module', private: true, scripts: { pack: 'node scripts/package.mjs' } }, null, 2)}\n`
      : `Public placeholder for ${relative}\n`;
    await put(root, relative, content);
    publicBytes.set(relative, Buffer.from(relative.endsWith('.cmd') ? content.replace(/\r?\n/g, '\r\n') : content));
  }
  const privateFiles = [
    '.local/controller.json', '.local/state.json', '.env', 'edge-profile/Cookies',
    '.git/config', 'node_modules/private/package.json', 'releases/old-private.zip',
    'scripts/WindowHelper.exe', 'unexpected-source.txt', 'fonts/AnthropicSerif.ttf',
  ];
  for (const relative of privateFiles) await put(root, relative, `${CANARY}:${relative}\n`);
  const privateConfig = `${JSON.stringify({
    enabled: false,
    sites: [{ name: CANARY, url: `https://private.invalid/${CANARY}?token=secret`, enabled: true }],
    browserPath: `C:\\Users\\${CANARY}\\private-browser.exe`,
    resumePlayback: false,
    hookMode: 'live',
  }, null, 2)}\n`;
  await put(root, 'moyu.config.json', privateConfig);
  return { root, temporary, publicBytes, privateFiles, privateConfig };
}

async function expectAbsent(target) {
  await assert.rejects(lstat(target), { code: 'ENOENT' });
}

async function tryLink(t, target, link, type) {
  try {
    await symlink(target, link, type);
    return true;
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) {
      t.skip('This environment does not permit creation of test symbolic links.');
      return false;
    }
    throw error;
  }
}

test('public whitelist is exact, immutable, and excludes private config and executables', () => {
  assert.deepEqual([...PUBLIC_FILES], EXPECTED_FILES);
  assert.ok(Object.isFrozen(PUBLIC_FILES));
  assert.equal(new Set(PUBLIC_FILES).size, PUBLIC_FILES.length);
  assert.ok(!PUBLIC_FILES.includes('moyu.config.json'));
  assert.ok(PUBLIC_FILES.every(name => !name.endsWith('.exe')));
});

test('README illustration is valid, self-contained and included in portable packages', async () => {
  const pngName = 'docs/images/codex-moyu-scene.png';
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  const png = await readFile(new URL(`../${pngName}`, import.meta.url));
  assert.ok(readme.includes(`](${pngName})`));
  assert.ok(PUBLIC_FILES.includes(pngName));
  assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
});

test('importing the pack script does not build or print anything', async t => {
  const { root } = await fixture(t);
  const script = path.join(root, 'scripts', 'package.mjs');
  await copyFile(fileURLToPath(new URL('../scripts/package.mjs', import.meta.url)), script);
  await rm(path.join(root, 'README.md'));
  const { stdout, stderr } = await execFileAsync(process.execPath, [
    '--input-type=module', '--eval', 'await import(process.argv[1]);', pathToFileURL(script).href,
  ], { cwd: root, windowsHide: true });
  assert.equal(stdout, '');
  assert.equal(stderr, '');
  assert.deepEqual(await readdir(path.join(root, 'releases')), ['old-private.zip']);
});

test('missing whitelist files fail explicitly before staging or publishing', async t => {
  for (const relative of ['package.json', 'README.md', 'test/portable.test.mjs']) {
    await t.test(relative, async t => {
      const { root } = await fixture(t);
      await rm(path.join(root, ...relative.split('/')));
      const outputDir = path.join(root, 'new-output');
      await assert.rejects(buildPortable({ root, outputDir }), error => {
        assert.equal(error.message, `Missing required public file: ${relative}`);
        return true;
      });
      await expectAbsent(outputDir);
    });
  }
});

test('unsafe and invalid semver versions are rejected without exposing their values', async t => {
  const { root } = await fixture(t);
  const outputDir = path.join(root, 'new-output');
  for (const version of [
    '', '../secret', '1.2', 'v1.2.3', '01.2.3', '1.02.3', '1.2.03', '1.2.3-01',
    '1.2.3-rc.01', '1.2.3+meta/escape', '1.2.3.', '1.2.3\n', '1.2.3 ',
    `1.2.3;${CANARY}`, '1.2.3-..', `1.2.3+${'a'.repeat(101)}`, null, 123,
  ]) {
    await put(root, 'package.json', JSON.stringify({ version }));
    await assert.rejects(buildPortable({ root, outputDir }), error => {
      assert.match(error.message, /safe semver/);
      assert.ok(!error.message.includes(CANARY));
      return true;
    });
  }
  await put(root, 'package.json', `{bad JSON ${CANARY}`);
  await assert.rejects(buildPortable({ root, outputDir }), error => {
    assert.equal(error.message, 'Invalid package.json: expected valid JSON.');
    return true;
  });
  await expectAbsent(outputDir);
});

test('non-regular public files cannot be packaged', async t => {
  const { root } = await fixture(t);
  await rm(path.join(root, 'README.md'));
  await mkdir(path.join(root, 'README.md'));
  await assert.rejects(buildPortable({ root }), /Expected a regular public file/);
  assert.deepEqual(await readdir(path.join(root, 'releases')), ['old-private.zip']);
});

test('public file symlinks are rejected even if their target is inside root', async t => {
  const { root } = await fixture(t);
  const link = path.join(root, 'README.md');
  await rm(link);
  if (!await tryLink(t, path.join(root, '.env'), link, 'file')) return;
  await assert.rejects(buildPortable({ root }), /Symbolic links are not allowed: README\.md/);
  assert.deepEqual(await readdir(path.join(root, 'releases')), ['old-private.zip']);
});

test('public directory symlinks/junctions cannot escape the root', async t => {
  const { root, temporary } = await fixture(t);
  const outside = path.join(temporary, 'outside');
  await mkdir(outside);
  await put(outside, 'hook.mjs', CANARY);
  const link = path.join(root, 'bin');
  await rm(link, { recursive: true });
  if (!await tryLink(t, outside, link, process.platform === 'win32' ? 'junction' : 'dir')) return;
  await assert.rejects(buildPortable({ root }), /Symbolic links are not allowed: bin\//);
  assert.equal(await readFile(path.join(outside, 'hook.mjs'), 'utf8'), CANARY);
});

test('ZIP contains exactly public sources, clean config and a complete verified manifest', windowsOnly, async t => {
  const { root, publicBytes, privateFiles, privateConfig } = await fixture(t);
  const outputDir = path.join(root, "output ' & $zip; [folder]", 'nested');
  await mkdir(outputDir, { recursive: true });
  const packageName = 'codex-moyu-0.2.0-windows-x64';
  const zipName = `${packageName}.zip`;
  // Existing artifacts of this version are replaced, but unrelated data survives.
  await put(outputDir, zipName, 'previous ZIP');
  await put(outputDir, `${zipName}.sha256`, 'previous checksum');
  await put(outputDir, 'keep.txt', CANARY);
  await put(outputDir, '.codex-moyu-pack-existing/keep.txt', CANARY);
  const result = await buildPortable({ root, outputDir });
  assert.equal(result.version, '0.2.0');
  assert.equal(result.packageName, packageName);
  assert.equal(result.zipPath, path.join(outputDir, zipName));
  assert.equal(result.sha256Path, `${result.zipPath}.sha256`);
  assert.equal(result.fileCount, EXPECTED_FILES.length + 2);

  const expectedNames = [...EXPECTED_FILES, 'moyu.config.json', 'MANIFEST.sha256'].map(name => `${packageName}/${name}`).sort();
  const { entries } = await inspectZip(result.zipPath, { textFiles: expectedNames });
  assert.deepEqual(entries.map(entry => entry.name).sort(), expectedNames);
  assert.equal(new Set(entries.map(entry => entry.name.split('/')[0])).size, 1);
  const byName = new Map(entries.map(entry => [entry.name.slice(packageName.length + 1), entry]));
  for (const [name, bytes] of publicBytes) {
    assert.equal(byName.get(name).text, bytes.toString('utf8'));
    assert.equal(byName.get(name).size, bytes.length);
    assert.equal(byName.get(name).sha256, sha256(bytes));
  }
  for (const entry of entries) {
    assert.ok(!entry.name.includes(CANARY));
    assert.ok(!entry.text.includes(CANARY));
    assert.ok(!entry.text.includes('private.invalid'));
    assert.match(entry.sha256, /^[a-f0-9]{64}$/);
    assert.equal(entry.sha256, sha256(Buffer.from(entry.text)));
  }
  assert.deepEqual(JSON.parse(byName.get('moyu.config.json').text), CLEAN_CONFIG);
  const lines = byName.get('MANIFEST.sha256').text.trimEnd().split('\n');
  const expectedManifestNames = [...EXPECTED_FILES, 'moyu.config.json'].sort();
  assert.equal(lines.length, expectedManifestNames.length);
  assert.deepEqual(lines.map(line => line.slice(66)), expectedManifestNames);
  for (const line of lines) {
    assert.match(line, /^[a-f0-9]{64}  .+$/);
    assert.equal(line.slice(0, 64), byName.get(line.slice(66)).sha256);
  }
  const zipBytes = await readFile(result.zipPath);
  assert.equal(result.sha256, sha256(zipBytes));
  assert.equal(await readFile(result.sha256Path, 'utf8'), `${result.sha256}  ${zipName}\n`);
  assert.equal(await readFile(path.join(root, 'moyu.config.json'), 'utf8'), privateConfig);
  for (const relative of privateFiles) {
    assert.equal(await readFile(path.join(root, ...relative.split('/')), 'utf8'), `${CANARY}:${relative}\n`);
  }
  assert.equal(await readFile(path.join(outputDir, 'keep.txt'), 'utf8'), CANARY);
  assert.equal(await readFile(path.join(outputDir, '.codex-moyu-pack-existing', 'keep.txt'), 'utf8'), CANARY);
  assert.deepEqual((await readdir(outputDir)).sort(), [
    '.codex-moyu-pack-existing', zipName, `${zipName}.sha256`, 'keep.txt',
  ].sort());
});

test('version comes from package.json and default output is releases; private config is never parsed', windowsOnly, async t => {
  const version = '2.3.4-rc.1+build.09';
  const { root } = await fixture(t, version);
  // Even a config that is not a regular file is irrelevant to the packer.
  await rm(path.join(root, 'moyu.config.json'));
  await mkdir(path.join(root, 'moyu.config.json'));
  await put(root, 'moyu.config.json/private.txt', CANARY);
  const result = await buildPortable({ root });
  assert.equal(result.zipPath, path.join(root, 'releases', `codex-moyu-${version}-windows-x64.zip`));
  assert.equal(result.version, version);
  const configName = `${result.packageName}/moyu.config.json`;
  const { entries } = await inspectZip(result.zipPath, { textFiles: [configName] });
  assert.deepEqual(JSON.parse(entries.find(entry => entry.name === configName).text), CLEAN_CONFIG);
  assert.equal(await readFile(path.join(root, 'moyu.config.json', 'private.txt'), 'utf8'), CANARY);
});

test('output parents that are files are preserved, not replaced by directories', windowsOnly, async t => {
  const { root } = await fixture(t);
  const parent = await put(root, 'not-a-directory', CANARY);
  await assert.rejects(buildPortable({ root, outputDir: path.join(parent, 'nested') }), /Expected a directory/);
  assert.equal(await readFile(parent, 'utf8'), CANARY);
});

test('output directory junctions cannot redirect packaging into unrelated data', windowsOnly, async t => {
  const { root, temporary } = await fixture(t);
  const outside = path.join(temporary, 'outside');
  await mkdir(outside);
  await put(outside, 'keep.txt', CANARY);
  const link = path.join(root, 'linked-output');
  if (!await tryLink(t, outside, link, 'junction')) return;
  await assert.rejects(buildPortable({ root, outputDir: path.join(link, 'nested') }), /Symbolic links are not allowed/);
  assert.deepEqual(await readdir(outside), ['keep.txt']);
  assert.equal(await readFile(path.join(outside, 'keep.txt'), 'utf8'), CANARY);
});

test('non-regular checksum destination aborts without overwriting an existing ZIP', windowsOnly, async t => {
  const { root } = await fixture(t);
  const outputDir = path.join(root, 'releases');
  const zipName = 'codex-moyu-0.2.0-windows-x64.zip';
  await put(outputDir, zipName, CANARY);
  await mkdir(path.join(outputDir, `${zipName}.sha256`));
  await assert.rejects(buildPortable({ root }), /Refusing to replace a non-regular release file/);
  assert.equal(await readFile(path.join(outputDir, zipName), 'utf8'), CANARY);
  assert.deepEqual((await readdir(outputDir)).sort(), [zipName, `${zipName}.sha256`, 'old-private.zip'].sort());
});

test('native inspection failures do not expose private archive contents', windowsOnly, async t => {
  const { root } = await fixture(t);
  const invalidZip = await put(root, 'broken.zip', CANARY);
  await assert.rejects(inspectZip(invalidZip), error => {
    assert.match(error.message, /ZIP inspection failed/);
    assert.ok(!error.message.includes(CANARY));
    return true;
  });
});

test('macOS package is reproducible and carries executable launchers with LF and both OFL faces', async t => {
  const { root } = await fixture(t);
  const options = { root, platform: 'darwin' };
  const sample = '#!/bin/sh\necho "local"\n';
  await put(root, 'control.command', sample.replaceAll('\n', '\r\n'));
  const first = await buildPortable(options);
  const second = await buildPortable(options);
  assert.equal(first.sha256, second.sha256);
  assert.equal(first.packageName, 'codex-moyu-0.2.0-macos');
  assert.equal(first.fileCount, EXPECTED_FILES.length + 2);
  const { stdout: listing } = await execFileAsync('tar', ['-tvf', second.zipPath], { windowsHide: true });
  const executable = listing.split(/\r?\n/).filter(line => line.startsWith('-rwxr-xr-x'));
  assert.equal(executable.length, 7);
  for (const filename of EXPECTED_FILES.filter(name => /\.(command|sh)$/.test(name))) {
    assert.ok(executable.some(line => line.endsWith('/' + filename)), filename + ' must be executable');
  }
  assert.ok(listing.includes('fonts/MoyuSerif-Regular.ttf') && listing.includes('fonts/MoyuSerif-Bold.ttf'));
  assert.ok(!listing.includes('fonts/AnthropicSerif.ttf'));
  assert.equal((await execFileAsync('tar', ['-xOf', second.zipPath, first.packageName + '/control.command'],
    { windowsHide: true })).stdout, sample);
  await assert.rejects(buildPortable({ root, platform: 'unknown' }), /Invalid build options/);
});

test('optional Anthropic font is included only on explicit request, always hashed and separated from the public package', async t => {
  const { root } = await fixture(t);
  const font = 'fonts/AnthropicSerif.ttf';
  const expected = await readFile(path.join(root, font));
  const result = await buildPortable({ root, platform: 'darwin', withAnthropic: true });
  assert.equal(result.fileCount, EXPECTED_FILES.length + 3);
  assert.equal(result.packageName, 'codex-moyu-0.2.0-macos-anthropic');
  const get = async name => (await execFileAsync('tar', ['-xOf', result.zipPath, result.packageName + '/' + name],
    { windowsHide: true, encoding: 'buffer' })).stdout;
  assert.deepEqual(await get(font), expected);
  assert.ok((await get('MANIFEST.sha256')).toString().includes(createHash('sha256').update(expected).digest('hex') + '  ' + font + '\n'));
  await rm(path.join(root, font));
  await assert.rejects(buildPortable({ root, withAnthropic: true }), /Missing required public file: fonts\/AnthropicSerif/);
});
