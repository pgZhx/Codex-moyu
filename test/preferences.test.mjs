import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { validateConfig, validateSite, preferences, settingsPatch, ROOT, readJson } from '../src/config.mjs';
import { acquireLock, atomicJson } from '../src/files.mjs';

const run = promisify(execFile);
const legacy = {
  enabled: false, sites: [{ name: '测试', url: 'https://example.com/', enabled: true }],
  browserPath: '', resumePlayback: true, hookMode: 'live', futureOption: { flag: true },
};

test('legacy configs gain defaults in memory only and duplicate or invalid values fail early', () => {
  const config = validateConfig(legacy);
  assert.equal(config.enabled, false);
  assert.equal(config.openDelaySeconds, 5);
  assert.equal(config.motionEnabled, true);
  assert.equal(config.maxBreakMinutes, 0);
  assert.equal(config.focusMode, 'smart');
  assert.equal(config.siteMode, 'all');
  assert.equal(legacy.openDelaySeconds, undefined);
  for (const bad of [
    { motionEnabled: 'yes' }, { openDelaySeconds: -1 }, { openDelaySeconds: 301 }, { openDelaySeconds: 1.5 }, { focusMode: 'force' },
    { maxBreakMinutes: 181 }, { snoozeUntil: -1000 }, { siteMode: 'repeat' }, { antigravityHookMode: 'test' },
    { sites: [...legacy.sites, { url: 'HTTPS://EXAMPLE.COM:443' }] },
    { sites: Array.from({ length: 9 }, (_, i) => ({ url: 'https://example.com/' + i })) },
  ]) assert.throws(() => validateConfig({ ...legacy, ...bad }));
  for (const malformed of [
    { url: 'https:invalid' }, { url: 'https://example.com/\n' + 'bad' }, { url: 'https://example.com/', enabled: 'false' },
    { url: 'https://example.com', name: 'a'.repeat(101) },
  ]) assert.throws(() => validateSite(malformed));
  assert.equal(validateSite({ name: '  ', url: 'https://example.com' }).name, 'example.com');
});

test('panel edits are scoped to settings and cannot overwrite another editor or a master switch', () => {
  const config = validateConfig(legacy);
  const draft = preferences(config);
  draft.settings.openDelaySeconds = 15;
  const patch = settingsPatch({ ...config, enabled: true, snoozeUntil: 1234 }, draft);
  assert.equal(patch.openDelaySeconds, 15);
  for (const field of ['enabled', 'snoozeUntil', 'hookMode', 'browserPath']) assert.equal(field in patch, false);
  assert.throws(() => settingsPatch(config, { ...draft, settings: { ...draft.settings, enabled: true } }));
  assert.throws(() => settingsPatch({ ...config, siteMode: 'rotate' }, draft), /其他地方/);
});

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'moyu-config-'));
  const file = path.join(dir, 'config.json');
  await atomicJson(file, legacy);
  const env = { ...process.env, CODEX_MOYU_DATA_DIR: dir, CODEX_MOYU_CONFIG: file,
    CODEX_HOME: path.join(dir, 'codex'), CODEX_MOYU_ANTIGRAVITY_HOME: path.join(dir, 'ag') };
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = (...args) => run(process.execPath, [path.join(ROOT, 'bin', 'moyu.mjs'), ...args], { env, windowsHide: true });
  return { dir, file, env, cli };
}

test('one resident stdio bridge preserves UTF-8, reports conflicts and continues after invalid messages', async t => {
  const f = await fixture(t);
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'panel.mjs'), 'serve'], { env: f.env, windowsHide: true });
  t.after(() => { if (child.exitCode == null) child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const call = async (action, data) => {
    child.stdin.write(JSON.stringify({ action, data }) + '\n');
    return JSON.parse((await lines.next()).value);
  };
  const old = await call('settings');
  const before = await readFile(f.file);
  assert.equal((await call('status')).siteCount, 1);
  assert.equal((await call('appearance')).appearance, 'system');
  assert.deepEqual(await readdir(f.dir), ['config.json']);
  assert.deepEqual(await call('appearance', { appearance: 'light', enabled: false }), { appearance: 'light' });
  assert.deepEqual(await readJson(path.join(f.dir, 'panel-appearance.json')), { appearance: 'light' });
  assert.ok((await call('appearance', { appearance: 'bright' })).error);
  assert.equal((await call('appearance')).appearance, 'light');
  assert.deepEqual(await call('settings'), old);
  assert.deepEqual(await readFile(f.file), before);
  assert.ok((await call('connect', { provider: 'unknown' })).error);
  assert.ok((await call('snooze', { minutes: 30 })).error);
  assert.equal((await call('enable')).enabled, true);
  assert.ok((await call('snooze', { minutes: 30 })).snoozeUntil > Date.now());
  const draft = structuredClone(old);
  draft.settings.sites.push({ name: '新的站点 🎵', url: 'https://example.org/音乐', enabled: true });
  draft.settings.siteMode = 'rotate';
  const saved = await call('save', draft);
  assert.equal(saved.settings.sites[1].name, '新的站点 🎵');
  assert.equal(saved.status.siteCount, 2);
  assert.equal(saved.status.enabled, true);
  assert.equal(JSON.stringify(saved.status).includes('example.org'), false);
  assert.match((await call('save', old)).error, /其他地方/);
  const current = await readJson(f.file);
  assert.equal(current.sites.length, 2);
  assert.ok(current.snoozeUntil > Date.now());
  assert.deepEqual(current.futureOption, legacy.futureOption);
  assert.equal((await call('snooze', { minutes: 0 })).snoozeUntil, 0);
  assert.equal((await call('disable')).enabled, false);
  const exit = once(child, 'close');
  child.stdin.end();
  assert.equal((await exit)[0], 0);
});

test('simultaneous CLI updates never lose a website or re-enable the master switch', async t => {
  const f = await fixture(t);
  await Promise.all([1, 2, 3, 4].map(n => f.cli('sites', 'add', 'https://site-' + n + '.example/')));
  const updated = await readJson(f.file);
  assert.equal(updated.sites.length, 5);
  assert.equal(updated.enabled, false);
  const single = await f.cli('sites', 'only', '3');
  assert.equal(JSON.parse(single.stdout)[2].enabled, true);
  await f.cli('sites', 'move', '3', '1');
  await assert.rejects(f.cli('sites', 'disable', '1'));
  assert.equal((await readJson(f.file)).sites[0].enabled, true);
  assert.deepEqual(await readdir(f.dir), ['config.json']);
});

test('stale locks recover and an older owner cannot clear a replacement lock', async t => {
  const f = await fixture(t);
  const file = path.join(f.dir, 'updates.lock');
  await atomicJson(file, { pid: 2147483646 });
  const release = await acquireLock(file, 100);
  assert.equal(typeof release, 'function');
  assert.equal(await acquireLock(file, 0), null);
  await atomicJson(file, { pid: process.pid, nonce: 'replacement' });
  await release();
  assert.equal((await readJson(file)).nonce, 'replacement');
});

test('activity tolerates incomplete records and strips legacy prompt paths, session IDs and free-form errors', async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.dir, 'events.jsonl'), '{"kind":"hook","event":"Stop","session":"PRIVATE","error":"PRIVATE"}\n{"partial":');
  const log = await f.cli('logs');
  assert.deepEqual(JSON.parse(log.stdout), [{ kind: 'hook', event: 'Stop' }]);
});
