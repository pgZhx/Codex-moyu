import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ROOT } from '../src/config.mjs';
import { privateRuntime, registerApp } from './fixtures.mjs';

const run = (input, directory, setup = null) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(setup?.root || ROOT, 'bin', 'hook.mjs')], { env: setup?.env || { ...process.env, CODEX_MOYU_DATA_DIR: directory, CODEX_MOYU_CONFIG: path.join(directory, 'config.json') }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.on('error', reject);
  child.on('exit', code => resolve({ code, output }));
  child.stdin.end(input);
});

test('probe is fail-open, emits valid JSON and does not persist prompt text', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moyu-hook-test-'));
  try {
    await writeFile(path.join(directory, 'config.json'), JSON.stringify({ enabled: true, sites: [{ url: 'https://www.douyin.com/' }], browserPath: '', resumePlayback: true, hookMode: 'probe' }));
    const result = await run(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'test', turn_id: 'turn', prompt: 'DO_NOT_LOG_THIS' }), directory);
    assert.equal(result.code, 0);
    assert.deepEqual(JSON.parse(result.output), {});
    const log = await readFile(path.join(directory, 'events.jsonl'), 'utf8');
    assert.ok(log.includes('UserPromptSubmit'));
    assert.ok(!log.includes('DO_NOT_LOG_THIS'));
    const bad = await run('invalid-json', directory);
    assert.equal(bad.code, 0);
    assert.deepEqual(JSON.parse(bad.output), {});
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('partial and cached registrations return a neutral reply without starting a controller', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'moyu-missing-stop-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const setup = await privateRuntime(dir);
  await writeFile(setup.config, JSON.stringify({
    enabled: true, sites: [{ url: 'https://example.org/' }], browserPath: '', resumePlayback: true, hookMode: 'live',
  }));
  const file = await registerApp(setup);
  const config = JSON.parse(await readFile(file));
  delete config.hooks.Stop;
  await writeFile(file, JSON.stringify(config));
  const input = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'test', turn_id: 'turn', prompt: 'PRIVATE_PROMPT' });
  for (const stale of [false, true]) {
    if (stale) await writeFile(path.join(dir, 'installation.json'), '{"commands":[],"mode":"uninstalled"}');
    const result = await run(input, dir, setup);
    assert.equal(result.code, 0);
    assert.deepEqual(JSON.parse(result.output), {});
    await assert.rejects(readFile(path.join(dir, 'controller.json')), { code: 'ENOENT' });
  }
  const log = await readFile(path.join(dir, 'events.jsonl'), 'utf8');
  assert.doesNotMatch(log, /PRIVATE_PROMPT/);
  assert.equal(JSON.parse(log.trim()).kind, 'hook_incomplete');
});
