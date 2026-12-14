import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, CONFIG_PATH, DATA_DIR, loadConfig } from './config.mjs';
import { hookCommand } from './installer.mjs';
import { findEdge } from './browser.mjs';
import { windows } from './windows.mjs';

const execute = promisify(execFile);

export function checkRuntime(platform = process.platform, arch = process.arch, version = process.versions.node) {
  if (platform !== 'win32' || arch !== 'x64') throw new Error('便携版目前仅支持 Windows x64');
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

export async function preflight() {
  checkRuntime();
  hookCommand();
  const config = await loadConfig();
  const edge = await findEdge(config.browserPath);
  const compiler = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  try { await access(compiler); }
  catch { throw new Error('缺少 Windows .NET Framework 4.x 的 x64 C# 编译器，请先修复系统 .NET Framework；不会自动安装系统组件'); }
  const snapshot = await windows('Discover');
  const codex = await findCodex(snapshot.windows);
  let version, features;
  try {
    version = (await execute(codex, ['--version'], { windowsHide: true, timeout: 15000, encoding: 'utf8' })).stdout.trim();
    features = (await execute(codex, ['features', 'list'], { windowsHide: true, timeout: 15000, encoding: 'utf8' })).stdout;
  } catch { throw new Error('无法读取桌面端 CLI 的版本/功能状态，请先确认 Codex 本身能够正常启动'); }
  if (!supportsHooks(features)) throw new Error('此 Codex 桌面版本尚未启用原生 Hooks，请先更新或按官方方式启用，再安装本工具');
  return { node: process.version, nodePath: process.execPath, edge, codex, codexVersion: version, nativeWindowHelper: 'ok', desktopRunning: snapshot.windows.length > 0, config: CONFIG_PATH, data: DATA_DIR, controlBinding: '127.0.0.1' };
}

export async function reviewHooks() {
  checkRuntime();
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
