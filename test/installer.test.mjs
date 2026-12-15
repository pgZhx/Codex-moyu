import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, cp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ROOT } from '../src/config.mjs';

function cli(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(env.CODEX_HOME, '..', 'bin', 'moyu.mjs'), ...args], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('error', reject);
    child.on('exit', code => resolve({ code, out, err }));
  });
}

test('install and uninstall in isolated CODEX_HOME preserve foreign hooks and make backups', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moyu-installer-'));
  try {
    const home = path.join(directory, 'codex');
    // Installation also creates .local/hook.cmd. Never touch the developer's real launcher.
    for (const dir of ['bin', 'src']) await cp(path.join(ROOT, dir), path.join(directory, dir), { recursive: true });
    const data = path.join(directory, 'data');
    const config = path.join(directory, 'config.json');
    await mkdir(home);
    const original = { description: 'do not replace', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'foreign-tool' }] }] } };
    await writeFile(path.join(home, 'hooks.json'), JSON.stringify(original));
    await writeFile(path.join(home, 'config.toml'), 'notify = ["existing-notification"]\n');
    await writeFile(config, JSON.stringify({ enabled: true, sites: [{ url: 'https://www.douyin.com/' }], browserPath: '', resumePlayback: true, hookMode: 'probe' }));
    const env = { ...process.env, CODEX_HOME: home, CODEX_MOYU_DATA_DIR: data, CODEX_MOYU_CONFIG: config };
    const installed = await cli(['install', '--probe'], env);
    assert.equal(installed.code, 0, installed.err);
    const first = JSON.parse(await readFile(path.join(home, 'hooks.json'), 'utf8'));
    assert.equal(first.hooks.Stop.length, 2);
    assert.equal(first.hooks.Stop[0].hooks[0].command, 'foreign-tool');
    assert.equal((await cli(['install', '--live'], env)).code, 0);
    assert.equal(JSON.parse(await readFile(config, 'utf8')).hookMode, 'live');
    assert.deepEqual(JSON.parse(await readFile(path.join(home, 'hooks.json'), 'utf8')), first);
    assert.equal((await cli(['uninstall'], env)).code, 0);
    assert.deepEqual(JSON.parse(await readFile(path.join(home, 'hooks.json'), 'utf8')), original);
    assert.equal(await readFile(path.join(home, 'config.toml'), 'utf8'), 'notify = ["existing-notification"]\n');
    assert.equal((await readdir(path.join(data, 'backups'))).length, 3);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
