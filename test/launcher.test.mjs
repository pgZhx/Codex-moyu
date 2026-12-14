import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { hookCommand, writeHookLauncher } from '../src/installer.mjs';

function run(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, windowsVerbatimArguments: executable === 'cmd.exe', stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('error', reject);
    child.on('exit', code => resolve({ code, out, err }));
    child.stdin.on('error', () => {});
    child.stdin.end('{"session":"中文"}');
  });
}

test('native launcher forwards stdin through both Windows shells with spaced paths', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'moyu 启动器 launcher '));
  try {
    await mkdir(path.join(root, 'bin'));
    await writeFile(path.join(root, 'bin', 'hook.mjs'), "let raw = ''; for await (const chunk of process.stdin) raw += chunk; process.stdout.write(JSON.stringify({ok: JSON.parse(raw).session === '中文'}));");
    await writeHookLauncher(process.execPath, root);
    const command = hookCommand(process.execPath, root);
    const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(JSON.parse(result.out), { ok: true });
    const cmd = await run('cmd.exe', ['/d', '/s', '/c', command]);
    assert.equal(cmd.code, 0, cmd.err);
    assert.deepEqual(JSON.parse(cmd.out), { ok: true });
  } finally { await rm(root, { recursive: true, force: true }); }
});
