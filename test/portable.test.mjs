import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { checkRuntime, supportsHooks } from '../src/portable.mjs';
import { createLocalServer } from '../src/local.mjs';
import { ROOT } from '../src/config.mjs';

const runtimeFiles = [
  'package.json', 'src/registration.mjs', 'src/files.mjs', 'src/companion.mjs', 'src/macos.mjs',
  'scripts/PanelRuntime.cs', 'scripts/PanelApps.cs', 'scripts/PanelSettings.cs', 'scripts/PanelMotion.cs', 'scripts/PanelPalette.cs', 'scripts/PanelGlass.cs', 'scripts/PanelOptics.cs',
  'scripts/ControlPanel.xaml', 'scripts/PanelTheme.xaml', 'scripts/PanelArt.xaml',
  'install-antigravity.cmd', 'uninstall-antigravity.cmd',
  'install.cmd', 'uninstall.cmd', 'check.cmd', 'review-hooks.cmd', 'scripts/portable.cmd', 'scripts/WindowHelper.cs',
  'bin/portable.mjs', 'bin/moyu.mjs', 'bin/hook.mjs', 'bin/panel.mjs', 'control.cmd', 'scripts/ControlPanel.cs', 'src/panel.mjs', 'src/switch.mjs',
  'src/portable.mjs', 'src/config.mjs', 'src/installer.mjs', 'src/local.mjs', 'src/browser.mjs', 'src/windows.mjs', 'src/state.mjs', 'src/controller.mjs',
];
const defaultConfig = { enabled: true, sites: [{ name: '抖音', url: 'https://www.douyin.com/', enabled: true }], browserPath: '', resumePlayback: true, hookMode: 'probe' };

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moyu 便携部署 '));
  const root = path.join(directory, '便携 package');
  for (const file of runtimeFiles) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await copyFile(path.join(ROOT, file), path.join(root, file));
  }
  const home = path.join(directory, 'codex');
  const data = path.join(directory, 'appdata');
  const config = path.join(root, 'moyu.config.json');
  await mkdir(home);
  await mkdir(data);
  await writeFile(config, JSON.stringify(defaultConfig));
  const foreign = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'foreign-tool' }] }] } };
  await writeFile(path.join(home, 'hooks.json'), JSON.stringify(foreign));
  await writeFile(path.join(home, 'config.toml'), 'notify = ["untouched"]\n');
  return { directory, root, home, data, config, foreign, env: { ...process.env, CODEX_HOME: home, CODEX_MOYU_ANTIGRAVITY_HOME: path.join(directory, 'ag'), CODEX_MOYU_DATA_DIR: data, CODEX_MOYU_CONFIG: config } };
}

function run(executable, args, env, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...options });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Portable command timed out')); }, 60000);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.on('error', () => {});
    child.stdin.end('\r\n');
  });
}

const batch = (name, setup) => run('cmd.exe', ['/d', '/s', '/c', `""${path.join(setup.root, name)}""`], setup.env, { windowsVerbatimArguments: true });

async function controllerFixture(directory) {
  const token = randomBytes(32).toString('hex');
  const descriptor = path.join(directory, 'controller.json');
  let stopped = false;
  const server = createLocalServer(token, async (method, route) => {
    if (method === 'GET' && route === '/status') return { pid: process.pid, phase: 'idle' };
    if (method === 'POST' && route === '/shutdown') {
      setTimeout(() => { void unlink(descriptor).then(() => { stopped = true; }); }, 80);
      return { ok: true };
    }
    throw new Error('Unexpected fixture request');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await writeFile(descriptor, JSON.stringify({ port: server.address().port, token, pid: process.pid }));
  return { get stopped() { return stopped; }, close: async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}

test('portable runtime and hook checks reject unsupported prerequisites', () => {
  assert.doesNotThrow(() => checkRuntime('win32', 'x64', '22.0.0'));
  assert.throws(() => checkRuntime('linux', 'x64', '24.0.0'));
  assert.throws(() => checkRuntime('win32', 'arm64', '24.0.0'));
  assert.throws(() => checkRuntime('win32', 'x64', '20.10.0'));
  assert.equal(supportsHooks('hooks  stable  true\r\n'), true);
  assert.equal(supportsHooks('hooks  experimental  false\nplugins stable true'), false);
  assert.equal(supportsHooks('plugin_hooks removed true'), false);
});

test('portable preflight failure leaves existing hooks and config untouched', { skip: process.platform !== 'win32' }, async () => {
  const setup = await fixture();
  try {
    const config = { ...defaultConfig, browserPath: path.join(setup.directory, 'missing-edge.exe') };
    await writeFile(setup.config, JSON.stringify(config));
    const result = await run(process.execPath, [path.join(setup.root, 'bin', 'portable.mjs'), 'install'], setup.env);
    assert.notEqual(result.code, 0);
    assert.deepEqual(JSON.parse(await readFile(path.join(setup.home, 'hooks.json'), 'utf8')), setup.foreign);
    assert.deepEqual(JSON.parse(await readFile(setup.config, 'utf8')), config);
  } finally { await rm(setup.directory, { recursive: true, force: true }); }
});

test('uninstall without a manifest stops only the authenticated local controller', { skip: process.platform !== 'win32' }, async () => {
  const setup = await fixture();
  const controller = await controllerFixture(setup.data);
  try {
    const result = await run(process.execPath, [path.join(setup.root, 'bin', 'portable.mjs'), 'uninstall'], setup.env);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.equal(controller.stopped, true);
    assert.deepEqual(JSON.parse(await readFile(path.join(setup.home, 'hooks.json'), 'utf8')), setup.foreign);
  } finally { await controller.close(); await rm(setup.directory, { recursive: true, force: true }); }
});

test('unreachable recorded controller is reported, never killed or silently ignored', { skip: process.platform !== 'win32' }, async () => {
  const setup = await fixture();
  const controller = await controllerFixture(setup.data);
  await controller.close();
  try {
    const result = await run(process.execPath, [path.join(setup.root, 'bin', 'portable.mjs'), 'uninstall'], setup.env);
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('不会强制结束进程'));
    assert.deepEqual(JSON.parse(await readFile(path.join(setup.home, 'hooks.json'), 'utf8')), setup.foreign);
    assert.equal(JSON.parse(await readFile(path.join(setup.data, 'controller.json'), 'utf8')).pid, process.pid);
  } finally { await rm(setup.directory, { recursive: true, force: true }); }
});

test('real CMD install/uninstall works in Chinese spaced folders and preserves private data', { skip: process.platform !== 'win32' || process.arch !== 'x64', timeout: 120000 }, async () => {
  const setup = await fixture();
  let controller;
  try {
    const cookies = path.join(setup.data, 'edge-profile', 'Cookies');
    await mkdir(path.dirname(cookies), { recursive: true });
    await writeFile(cookies, 'FAKE_PRIVATE_LOGIN_DO_NOT_REMOVE');
    controller = await controllerFixture(setup.data);
    const installed = await batch('install.cmd', setup);
    assert.equal(installed.code, 0, installed.stdout + installed.stderr);
    assert.equal(controller.stopped, true, 'upgrade must wait for the old controller');
    await controller.close(); controller = null;
    const hooks = JSON.parse(await readFile(path.join(setup.home, 'hooks.json'), 'utf8'));
    assert.equal(hooks.hooks.Stop[0].hooks[0].command, 'foreign-tool');
    assert.ok(hooks.hooks.Stop[1].hooks[0].command.includes(setup.root));
    assert.equal(JSON.parse(await readFile(setup.config, 'utf8')).hookMode, 'live');
    assert.ok(installed.stdout.includes('review-hooks.cmd'));
    controller = await controllerFixture(setup.data);
    const removed = await batch('uninstall.cmd', setup);
    assert.equal(removed.code, 0, removed.stdout + removed.stderr);
    assert.equal(controller.stopped, true, 'uninstall must wait for controller shutdown');
    assert.deepEqual(JSON.parse(await readFile(path.join(setup.home, 'hooks.json'), 'utf8')), setup.foreign);
    assert.equal(await readFile(path.join(setup.home, 'config.toml'), 'utf8'), 'notify = ["untouched"]\n');
    assert.equal(await readFile(cookies, 'utf8'), 'FAKE_PRIVATE_LOGIN_DO_NOT_REMOVE');
  } finally {
    if (controller) await controller.close();
    await rm(setup.directory, { recursive: true, force: true });
  }
});
