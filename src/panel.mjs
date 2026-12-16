import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, DATA_DIR, readJson } from './config.mjs';
import { optionalJson, atomicJson } from './files.mjs';
import { openMacPanel } from './macos.mjs';

const execute = promisify(execFile);
const sources = ['ControlPanel.cs', 'PanelRuntime.cs', 'PanelSettings.cs', 'PanelApps.cs', 'PanelMotion.cs', 'PanelPalette.cs', 'PanelGlass.cs', 'PanelOptics.cs'];
const resources = ['ControlPanel.xaml', 'PanelTheme.xaml', 'PanelArt.xaml'];
const script = name => path.join(ROOT, 'scripts', name);
const framework = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const libraries = ['System.Drawing', 'System.Windows.Forms', 'System.Web.Extensions', 'System.Core', 'System.Xaml',
  ...['WindowsBase', 'PresentationCore', 'PresentationFramework'].map(name => path.join(framework, 'WPF', name))];

export async function compilePanel(destination, testEntry = null) {
  const driver = testEntry ? ['/target:exe', '/main:CodexMoyu.PanelSmoke'] : ['/target:winexe'];
  await execute(path.join(framework, 'csc.exe'), [
    '/nologo', ...driver, '/platform:x64', '/optimize+', '/codepage:65001', '/utf8output',
    ...libraries.map(name => `/reference:${name}.dll`),
    ...resources.map(name => `/resource:${script(name)},${name}`),
    `/out:${destination}`, ...sources.map(script), ...(testEntry ? [testEntry] : []),
  ], { windowsHide: true, timeout: 20000 });
}

export async function buildPanel() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('控制面板目前仅支持 Windows x64');
  const hash = createHash('sha256');
  for (const name of [...sources, ...resources]) hash.update(name).update(await readFile(script(name)));
  const directory = path.join(ROOT, '.local', 'native');
  const binary = path.join(directory, `ControlPanel-${hash.digest('hex').slice(0, 16)}.exe`);
  try { await access(binary); return binary; } catch {}
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `${randomUUID()}.exe`);
  try {
    await compilePanel(temporary);
    try { await rename(temporary, binary); }
    catch { await access(binary); await unlink(temporary).catch(() => {}); }
    return binary;
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw new Error(`无法编译 WPF 控制面板，请检查 Windows .NET Framework 4.x。${(error.stdout || error.code || '').toString().trim().slice(0, 550)}`);
  }
}

// This preference is local to the panel. It never commits an unfinished
// configuration form or changes a provider registration.
export async function panelAppearance(data) {
  const file = path.join(DATA_DIR, 'panel-appearance.json');
  const allowed = ['system', 'light', 'dark'];
  if (data == null) {
    const saved = await optionalJson(file);
    return { appearance: allowed.includes(saved?.appearance) ? saved.appearance : 'system' };
  }
  if (!allowed.includes(data.appearance)) throw new Error('请选择浅色、深色或自动。');
  const value = { appearance: data.appearance };
  await atomicJson(file, value);
  return value;
}

export async function openPanel() {
  // Pick the right material before the first paint, including the native title bar.
  const { appearance } = await panelAppearance().catch(() => ({ appearance: 'system' }));
  if (process.platform === 'darwin') return openMacPanel(appearance);
  const binary = await buildPanel();
  const { version } = await readJson(path.join(ROOT, 'package.json'));
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [], {
      cwd: ROOT, detached: true, stdio: 'ignore',
      env: { ...process.env, CODEX_MOYU_PANEL_NODE: process.execPath,
        CODEX_MOYU_PANEL_BRIDGE: path.join(ROOT, 'bin', 'panel.mjs'),
        CODEX_MOYU_VERSION: version, CODEX_MOYU_APPEARANCE: appearance },
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve({ opened: true, pid: child.pid }); });
  });
}
