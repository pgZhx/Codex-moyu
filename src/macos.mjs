import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, readFile, mkdir, rename, unlink } from 'node:fs/promises';
import { constants, existsSync } from 'node:fs';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { ROOT, readJson } from './config.mjs';

const execute = promisify(execFile);
const posix = path.posix;
const system = { timeout: 10000, encoding: 'utf8', maxBuffer: 512 * 1024 };
const bundles = {
  codex: 'Codex', antigravity: 'Antigravity', edge: 'Microsoft Edge', chrome: 'Google Chrome',
};

export function macAppPaths(name, home = os.homedir()) {
  const product = bundles[name];
  if (!product) throw new Error('不支持的 macOS 应用');
  return ['/Applications', posix.join(home, 'Applications')].map(dir => posix.join(dir, product + '.app'));
}

export function macBrowserPath(configured, home = os.homedir(), present = existsSync) {
  for (const key of ['edge', 'chrome']) {
    const product = bundles[key];
    const candidates = configured ? [configured] : macAppPaths(key, home);
    for (const candidate of candidates) {
      const app = candidate.endsWith('.app') ? candidate : posix.dirname(posix.dirname(posix.dirname(candidate)));
      const binary = posix.join(app, 'Contents', 'MacOS', product);
      if (posix.basename(app) === product + '.app' && (candidate === app || candidate === binary) && present(binary)) {
        return { binary, profile: key + '-profile' };
      }
    }
  }
  return null;
}

export function parseMacListeners(stdout, port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('本机端口无效');
  const addresses = stdout.split(/\r?\n/).filter(line => line.startsWith('n')).map(line => {
    const address = line.slice(1);
    return address.endsWith(':' + port) ? address.slice(0, -String(port).length - 1) : 'unknown';
  });
  return { ok: addresses.length > 0 && addresses.every(a => ['127.0.0.1', '[::1]', '::1'].includes(a)), addresses };
}

export function macQuote(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || /[\0\r\n]/.test(value)) throw new Error('需要有效的 macOS 绝对路径');
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

export function macLauncher(provider, nodePath, root) {
  const script = posix.join(root, 'bin', 'hook.mjs');
  return Buffer.from(`#!/bin/sh\nexec ${macQuote(nodePath)} ${macQuote(script)}${provider === 'antigravity' ? ' --antigravity' : ''}\n`);
}

export function macCommand(provider, root) {
  const file = posix.join(root, '.local', provider === 'antigravity' ? 'antigravity.sh' : 'hook.sh');
  return '/bin/sh ' + macQuote(file);
}

let building;
async function compile() {
  if (process.platform !== 'darwin') throw new Error('原生 macOS 组件需在 Mac 上编译');
  const source = path.join(ROOT, 'scripts', 'MoyuMac.swift');
  const hash = createHash('sha256').update(process.arch).update(await readFile(source)).digest('hex').slice(0, 16);
  const directory = path.join(ROOT, '.local', 'native');
  const binary = path.join(directory, 'MoyuMac-' + hash);
  try { await access(binary, constants.X_OK); return binary; } catch {}
  await mkdir(directory, { recursive: true });
  try { await execute('/usr/bin/xcode-select', ['-p'], system); }
  catch { throw new Error('首次使用需要 Apple Command Line Tools。请在终端运行 xcode-select --install，完成后重试。'); }
  const temporary = path.join(directory, randomUUID());
  try {
    await execute('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-framework', 'AppKit', '-framework', 'WebKit',
      source, '-o', temporary], { ...system, timeout: 120000 });
    await rename(temporary, binary);
    return binary;
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw new Error('macOS 组件编译失败，请检查 Command Line Tools。' + String(error.stderr || error.code || '').slice(0, 600));
  }
}

export function macBinary() {
  building ??= compile().catch(error => { building = null; throw error; });
  return building;
}

export async function macWindows(action, value = {}) {
  if (action === 'InspectPort') {
    const { port } = value;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('本机端口无效');
    const { stdout } = await execute('/usr/sbin/lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-Fpn'], system);
    return parseMacListeners(stdout, port);
  }
  const { stdout } = await execute(await macBinary(), [action, JSON.stringify(value)], system);
  return JSON.parse(stdout);
}

export async function macEnvironment(provider) {
  const snapshot = await macWindows(provider === 'antigravity' ? 'DiscoverAntigravity' : 'Discover');
  const locations = [...snapshot.windows.map(window => window.bundle), ...macAppPaths(provider)];
  const app = locations.find(folder => folder && existsSync(path.join(folder, 'Contents', 'Info.plist')));
  if (!app) throw new Error('未找到 ' + bundles[provider] + '，请将桌面应用安装到 Applications 后打开再检测');
  const info = path.join(app, 'Contents', 'Info.plist');
  const { stdout } = await execute('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', info], system);
  const version = stdout.trim();
  const extra = provider === 'codex' ? { codex: app, codexVersion: version } : { antigravity: app, antigravityVersion: version };
  if (provider === 'antigravity') {
    const [major, minor] = version.split('.').map(Number);
    if (!(major > 2 || (major === 2 && minor >= 38))) throw new Error('请使用 Antigravity 2.38 或更新的桌面版');
  }
  return { ...extra, desktopRunning: snapshot.windows.length > 0, nativeWindowHelper: 'ok', platform: 'darwin' };
}

export async function openMacPanel(appearance = 'system') {
  const binary = await macBinary();
  const { version } = await readJson(path.join(ROOT, 'package.json'));
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['Panel', process.execPath, path.join(ROOT, 'bin', 'panel.mjs'),
      path.join(ROOT, 'scripts', 'MacPanel.html'), version], {
      cwd: ROOT, detached: true, stdio: 'ignore', env: { ...process.env, CODEX_MOYU_APPEARANCE: appearance },
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve({ opened: true, pid: child.pid }); });
  });
}
