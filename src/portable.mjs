import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, CONFIG_PATH, DATA_DIR, PROVIDERS, loadConfig } from './config.mjs';
import { hookCommand } from './installer.mjs';
import { findEdge } from './browser.mjs';
import { windows } from './windows.mjs';
import { macEnvironment } from './macos.mjs';

const execute = promisify(execFile);

export function checkRuntime(platform = process.platform, arch = process.arch, version = process.versions.node) {
  if (!(platform === 'win32' && arch === 'x64') && !(platform === 'darwin' && ['x64', 'arm64'].includes(arch))) {
    throw new Error('需要 Windows x64 或 macOS Apple Silicon / Intel');
  }
  if (Number(version.split('.')[0]) < 22) throw new Error('需要 Node.js 22 或更新版本，可安装标准 Node.js 或使用 Codex 自带的兼容版本');
}

export async function findCodex(desktopWindows = []) {
  const candidates = desktopWindows.map(window => path.join(path.dirname(window.path), 'resources', 'codex.exe'));
  try {
    const { stdout } = await execute('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); $items = @(Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue); ConvertTo-Json -InputObject @($items.InstallLocation) -Compress'], { windowsHide: true, timeout: 10000, encoding: 'utf8' });
    const locations = JSON.parse(stdout.replace(/^\uFEFF/, '').trim());
    for (const location of locations) {
      if (typeof location === 'string') candidates.push(path.join(location, 'app', 'resources', 'codex.exe'));
    }
  } catch {}
  for (const candidate of new Set(candidates)) {
    try { await access(candidate); return candidate; } catch {}
  }
  throw new Error('未找到 Codex 桌面端自带 CLI。请先安装并启动 Codex 桌面端，再重新检测；不使用其他全局 CLI 冒充桌面版本');
}

export function supportsHooks(output) {
  return /^hooks\s+.*\s+true\s*$/m.test(output);
}

export async function findAntigravity(desktopWindows = []) {
  const candidates = [
    ...desktopWindows.map(window => window.path),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity', 'Antigravity.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Antigravity', 'Antigravity.exe'),
  ];
  for (const candidate of new Set(candidates)) {
    try { await access(candidate); return candidate; } catch {}
  }
  throw new Error('未找到 Antigravity 桌面版，请先安装或打开应用再重试');
}

export async function preflight(provider = 'codex') {
  checkRuntime();
  if (!PROVIDERS.includes(provider)) throw new Error('请选择 Codex 或 Antigravity');
  hookCommand();
  const config = await loadConfig();
  const edge = await findEdge(config.browserPath);
  if (process.platform === 'darwin') {
    const native = await macEnvironment(provider);
    return { provider, node: process.version, nodePath: process.execPath, edge, ...native, config: CONFIG_PATH, data: DATA_DIR, controlBinding: '127.0.0.1' };
  }
  const compiler = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  try { await access(compiler); }
  catch { throw new Error('缺少 Windows .NET Framework 4.x 的 x64 C# 编译器，请先修复系统 .NET Framework；不会自动安装系统组件'); }
  const snapshot = await windows(provider === 'antigravity' ? 'DiscoverAntigravity' : 'Discover');
  const base = { provider, node: process.version, nodePath: process.execPath, edge, nativeWindowHelper: 'ok', desktopRunning: snapshot.windows.length > 0, config: CONFIG_PATH, data: DATA_DIR, controlBinding: '127.0.0.1' };
  if (provider === 'antigravity') {
    const antigravity = await findAntigravity(snapshot.windows);
    const { stdout } = await execute('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      '[System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:MOYU_APP_PATH).ProductVersion'],
    { windowsHide: true, timeout: 10000, encoding: 'utf8', env: { ...process.env, MOYU_APP_PATH: antigravity } });
    const version = stdout.trim();
    const [major, minor] = version.split('.').map(Number);
    if (!(major > 2 || (major === 2 && minor >= 38))) throw new Error('请使用 Antigravity 桌面版 2.38.0 或更新版本，以便区分主任务和子任务');
    return { ...base, antigravity, antigravityVersion: version };
  }
  const codex = await findCodex(snapshot.windows);
  let version, features;
  try {
    version = (await execute(codex, ['--version'], { windowsHide: true, timeout: 15000, encoding: 'utf8' })).stdout.trim();
    features = (await execute(codex, ['features', 'list'], { windowsHide: true, timeout: 15000, encoding: 'utf8' })).stdout;
  } catch { throw new Error('无法读取桌面端 CLI 的版本/功能状态，请先确认 Codex 本身能够正常启动'); }
  if (!supportsHooks(features)) throw new Error('此 Codex 桌面版本尚未启用原生 Hooks，请先更新或按官方方式启用，再安装本工具');
  return { ...base, codex, codexVersion: version };
}

export async function reviewHooks() {
  checkRuntime();
  if (process.platform === 'darwin') {
    console.log('请在 Codex 桌面端的 Hooks 设置中审核 Codex Moyu 的 5 个事件，也可在 Codex CLI 输入 /hooks。');
    return 0;
  }
  const snapshot = await windows('Discover');
  const codex = await findCodex(snapshot.windows);
  console.log('即将打开桌面端自带的官方 CLI，仅用于正常审核 Hooks。');
  console.log('如出现目录信任提示，可先返回 Agent Command Center；无需信任其他项目。');
  console.log('选择 Review hooks，或输入 /hooks，逐项核对并信任 Codex Moyu 的 5 个条目；不要选择其他工具的条目。');
  console.log('命令应指向当前解压目录的 .local\\hook.cmd。完成后按 Esc 返回并正常退出 CLI，不要发送普通任务。');
  return new Promise((resolve, reject) => {
    const child = spawn(codex, ['--no-daemon', '--no-alt-screen'], { cwd: ROOT, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', code => resolve(code ?? 1));
  });
}
