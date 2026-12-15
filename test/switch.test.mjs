import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, access, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { registerApp, privateRuntime } from './fixtures.mjs';
import { createLocalServer } from '../src/local.mjs';
import { buildPanel } from '../src/panel.mjs';

const original = { enabled: true, hookMode: 'live', sites: [{ name: 'Custom', url: 'https://example.com/watch', enabled: true }], browserPath: '', resumePlayback: false };

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moyu-switch-'));
  const setup = await privateRuntime(directory);
  await writeFile(setup.config, JSON.stringify(original));
  return setup;
}

function run(setup, action, cli = 'panel.mjs') {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(setup.root, 'bin', cli), action], { env: setup.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timeout = setTimeout(() => { child.kill(); reject(new Error('switch command timed out')); }, 22000);
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.on('close', code => {
      clearTimeout(timeout);
      try { resolve({ code, data: JSON.parse(stdout), stdout, stderr }); } catch (error) { reject(error); }
    });
  });
}

const register = (setup, command) => registerApp(setup, 'codex', 'live', command);

test('native control panel compiles with the system C# compiler', { skip: process.platform !== 'win32' || process.arch !== 'x64' }, async () => {
  const executable = await buildPanel();
  assert.match(path.basename(executable), /^ControlPanel-[a-f0-9]{16}\.exe$/);
  await access(executable);
});

test('offline switch persists across invocations without launching a controller or changing sites', async () => {
  const setup = await fixture();
  try {
    assert.equal((await run(setup, 'status')).data.enabled, true);
    const off = await run(setup, 'disable');
    assert.equal(off.code, 0);
    assert.equal(off.data.enabled, false);
    assert.equal(off.data.installed, false);
    assert.match(off.data.notice, /尚未安装/);
    assert.deepEqual(JSON.parse(await readFile(setup.config, 'utf8')), { ...original, enabled: false });
    assert.equal((await run(setup, 'status')).data.enabled, false);
    assert.equal((await run(setup, 'enable', 'moyu.mjs')).data.enabled, true);
    await assert.rejects(access(path.join(setup.directory, 'controller.json')), { code: 'ENOENT' });
    await assert.rejects(access(path.join(setup.directory, 'codex', 'hooks.json')), { code: 'ENOENT' });
  } finally { await rm(setup.directory, { recursive: true, force: true }); }
});

test('live switching waits for reload settlement, keeps hooks intact and exposes no credentials', async () => {
  const setup = await fixture();
  const hooksFile = await register(setup);
  const hooksBefore = await readFile(hooksFile);
  const token = randomBytes(32).toString('hex');
  let controller = { enabled: true, settled: true, phase: 'working', lastError: null };
  let reloads = 0;
  const server = createLocalServer(token, async (method, route) => {
    if (method === 'GET' && route === '/status') return { ...controller, session: 'DO_NOT_DISPLAY_SESSION', pid: process.pid, browserPort: 1111 };
    assert.equal(route, '/reload');
    assert.equal(method, 'POST');
    const config = JSON.parse(await readFile(setup.config, 'utf8'));
    controller = { ...controller, enabled: config.enabled, settled: false, phase: 'idle' };
    reloads++;
    setTimeout(() => { controller.settled = true; }, 180);
    return { ok: true };
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await writeFile(path.join(setup.directory, 'controller.json'), JSON.stringify({ token, port: server.address().port, pid: process.pid }));
  try {
    const before = await run(setup, 'status');
    assert.equal(before.data.phase, 'working');
    assert.equal(before.data.installed, true);
    const disabled = await run(setup, 'disable');
    assert.equal(disabled.data.enabled, false);
    assert.equal(controller.settled, true);
    assert.match(disabled.data.notice, /已暂停并收起/);
    const enabled = await run(setup, 'enable');
    assert.equal(enabled.data.enabled, true);
    assert.match(enabled.data.notice, /下一次提交 Prompt/);
    assert.equal(reloads, 2);
    assert.deepEqual(await readFile(hooksFile), hooksBefore);
    assert.deepEqual(JSON.parse(await readFile(setup.config, 'utf8')), original);
    for (const result of [before, disabled, enabled]) {
      assert.ok(!result.stdout.includes(token));
      assert.ok(!result.stdout.includes('DO_NOT_DISPLAY_SESSION'));
      assert.equal(result.data.browserPort, undefined);
      assert.equal(result.data.pid, undefined);
    }
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await rm(setup.directory, { recursive: true, force: true });
  }
});

test('probe mode remains probe and a different installed copy cannot be silently toggled', async () => {
  const setup = await fixture();
  try {
    await writeFile(setup.config, JSON.stringify({ ...original, hookMode: 'probe' }));
    const disabled = await run(setup, 'disable');
    assert.equal(disabled.data.mode, 'probe');
    assert.match(disabled.data.notice, /诊断模式/);
    await register(setup, 'cmd.exe /d /c "C:\\OtherMoyu\\.local\\hook.cmd"');
    const before = await readFile(setup.config);
    const enabled = await run(setup, 'enable');
    assert.equal(enabled.code, 1);
    assert.match(enabled.data.error, /不是当前安装副本/);
    assert.deepEqual(await readFile(setup.config), before);
  } finally { await rm(setup.directory, { recursive: true, force: true }); }
});

test('unreachable controller is a visible warning, not a claimed media pause', async () => {
  const setup = await fixture();
  const server = createLocalServer('unused', async () => ({}));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  try {
    await writeFile(path.join(setup.directory, 'controller.json'), JSON.stringify({ token: randomBytes(32).toString('hex'), port, pid: process.pid }));
    const disabled = await run(setup, 'disable');
    assert.equal(disabled.data.enabled, false);
    assert.match(disabled.data.notice, /无法通知后台/);
    assert.ok(!disabled.data.notice.includes('已暂停并收起'));
    const status = await run(setup, 'status');
    assert.match(status.data.notice, /无法连接后台/);
  } finally { await rm(setup.directory, { recursive: true, force: true }); }
});

test('invalid config and invalid bridge commands fail without overwriting configuration', async () => {
  const setup = await fixture();
  try {
    await writeFile(setup.config, '{invalid');
    assert.equal((await run(setup, 'enable')).code, 1);
    assert.equal(await readFile(setup.config, 'utf8'), '{invalid');
    assert.equal((await run(setup, 'install')).code, 1);
  } finally { await rm(setup.directory, { recursive: true, force: true }); }
});

test('an incomplete registration is distinguishable from probe, while a healthy second integration stays available', async t => {
  const setup = await fixture();
  t.after(() => rm(setup.directory, { recursive: true, force: true }));
  const file = await registerApp(setup);
  const config = JSON.parse(await readFile(file));
  delete config.hooks.Stop;
  await writeFile(file, JSON.stringify(config));
  const status = async () => (await run(setup, 'status')).data;
  const broken = await status();
  assert.equal(broken.apps.codex.registered, 4);
  assert.equal(broken.apps.codex.issue, 'events');
  assert.equal(broken.mode, 'repair');
  assert.match(broken.notice, /登记不完整/);
  assert.doesNotMatch(broken.notice, /已开启|诊断模式/);
  await writeFile(file, '{malformed');
  const ag = await registerApp(setup, 'antigravity');
  await writeFile(setup.config, JSON.stringify({ ...original, antigravityHookMode: 'live' }));
  const stillAvailable = await status();
  assert.equal(stillAvailable.mode, 'live');
  assert.equal(stillAvailable.apps.antigravity.complete, true);
  assert.equal(stillAvailable.apps.codex.issue, 'unreadable');
  assert.equal((await run(setup, 'disable')).data.enabled, false);
  assert.equal(await readFile(file, 'utf8'), '{malformed');
  await registerApp(setup);
  const group = JSON.parse(await readFile(ag));
  group['codex-moyu'].enabled = false;
  await writeFile(ag, JSON.stringify(group));
  assert.equal((await status()).apps.antigravity.issue, 'disabled');
  group['codex-moyu'].enabled = true;
  group['codex-moyu'].PreToolUse[0].matcher = 'missing';
  await writeFile(ag, JSON.stringify(group));
  assert.equal((await status()).apps.antigravity.registered, 2);
  await rm(file);
  const missing = await status();
  assert.equal(missing.apps.codex.recorded, true);
  assert.equal(missing.apps.codex.registered, 0);
  assert.equal(missing.mode, 'repair');
});

test('in-place upgrades compare against the running version and keep local preferences and hooks', { skip: !['win32', 'darwin'].includes(process.platform) }, async () => {
  const setup = await fixture();
  try {
    const hooksFile = await register(setup);
    const hooksBefore = await readFile(hooksFile);
    const settings = await readFile(setup.config);
    const pkg = path.join(setup.root, 'package.json');
    const originalPackage = await readFile(pkg, 'utf8');
    const { version } = JSON.parse(originalPackage);
    await writeFile(pkg, JSON.stringify({ ...JSON.parse(originalPackage), version: '0.0.1' }));
    const initial = await run(setup, 'start', 'moyu.mjs');
    assert.equal(initial.data.controllerVersion, '0.0.1');
    await writeFile(pkg, originalPackage);
    const current = (await run(setup, 'status')).data;
    assert.equal(current.appVersion, version);
    assert.equal(current.controllerVersion, '0.0.1');
    assert.equal(current.controllerUpdate, 'ready');
    const update = await run(setup, 'update-controller');
    assert.equal(update.code, 0, update.stdout);
    assert.equal(update.data.controllerVersion, version);
    assert.equal(update.data.controllerUpdate, null);
    assert.equal(update.data.running, true);
    assert.deepEqual(await readFile(setup.config), settings);
    assert.deepEqual(await readFile(hooksFile), hooksBefore);
    const file = path.join(setup.directory, 'controller.json');
    const before = await readFile(file);
    await run(setup, 'update-controller');
    assert.deepEqual(await readFile(file), before, 'already current should not restart');
  } finally {
    await run(setup, 'stop', 'moyu.mjs').catch(() => {});
    await rm(setup.directory, { recursive: true, force: true });
  }
});

test('an upgrade refuses to stop a busy controller or one that became active during confirmation', async () => {
  const setup = await fixture();
  const token = randomBytes(32).toString('hex');
  let reads = 0, idle = false, stops = 0;
  const server = createLocalServer(token, async (method, route) => {
    if (method === 'GET' && route === '/status') {
      const phase = idle && ++reads === 1 ? 'idle' : 'working';
      return { running: true, phase, settled: true, pid: process.pid };
    }
    stops++;
    throw new Error('Unexpected action');
  });
  try {
    await register(setup);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    await writeFile(path.join(setup.directory, 'controller.json'), JSON.stringify({ token, port: server.address().port, pid: process.pid }));
    assert.equal((await run(setup, 'status')).data.controllerUpdate, 'busy');
    assert.match((await run(setup, 'update-controller')).data.error, /本轮任务未结束/);
    idle = true;
    assert.match((await run(setup, 'update-controller')).data.error, /后台状态已变化/);
    assert.equal(stops, 0);
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await rm(setup.directory, { recursive: true, force: true });
  }
});
