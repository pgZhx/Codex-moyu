import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ROOT } from '../src/config.mjs';

const run = (input, directory) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'hook.mjs')], { env: { ...process.env, CODEX_MOYU_DATA_DIR: directory, CODEX_MOYU_CONFIG: path.join(directory, 'config.json') }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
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
