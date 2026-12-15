import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, access, cp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ROOT, readJson, atomicJson } from '../src/config.mjs';
import { AG_GROUP, mergeAntigravityHooks, removeAntigravityHooks, registeredEvents, mergeHooks, removeOwnedHooks } from '../src/registration.mjs';

const supported = { skip: !['darwin', 'win32'].includes(process.platform) };
const mac = process.platform === 'darwin';
const run = promisify(execFile);
const foreign = { example: { PreInvocation: [{ type: 'command', command: 'existing-tool' }] } };

test('native Antigravity registration has three narrowly scoped handlers and preserves other tools', () => {
  const hooks = mergeAntigravityHooks(foreign, 'moyu');
  assert.deepEqual(mergeAntigravityHooks(hooks, 'moyu'), hooks);
  assert.deepEqual(removeAntigravityHooks(hooks, ['moyu']), foreign);
  const group = hooks[AG_GROUP];
  assert.deepEqual(Object.keys(group), ['enabled', 'PreInvocation', 'PreToolUse', 'Stop']);
  assert.equal(group.PreToolUse[0].matcher, '^ask_question$');
  assert.deepEqual(group.Stop[0], { type: 'command', command: 'moyu', timeout: 3 });
  assert.deepEqual(registeredEvents(hooks, ['moyu'], 'antigravity'), ['PreInvocation', 'PreToolUse', 'Stop']);
  group.enabled = false;
  assert.equal(mergeAntigravityHooks(hooks, 'moyu')[AG_GROUP].enabled, false);
  group.Stop.push({ type: 'command', command: 'foreign' });
  assert.throws(() => mergeAntigravityHooks(hooks, 'moyu'), /其他内容/);
  assert.deepEqual(removeAntigravityHooks(hooks, ['moyu'])[AG_GROUP], {
    enabled: false, Stop: [{ type: 'command', command: 'foreign' }],
  });
  assert.throws(() => mergeAntigravityHooks({ [AG_GROUP]: [] }, 'moyu'));
});

test('registration status checks real handlers, never strings in comments, and uninstall preserves unrelated empty groups', () => {
  const document = { description: 'moyu', hooks: { Stop: [{ hooks: [] }], PostToolUse: [] } };
  assert.deepEqual(registeredEvents(document, ['moyu'], 'codex'), []);
  assert.deepEqual(removeOwnedHooks(mergeHooks(document, 'moyu'), ['moyu']), document);
  const mismatch = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'moyu', commandWindows: 'another-tool' }] }] } };
  assert.deepEqual(removeOwnedHooks(mismatch, ['moyu']), mismatch);
});

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'Moyu 双端 test '));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ['src', 'bin']) await cp(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  const codex = path.join(root, 'codex'), ag = path.join(root, 'ag');
  const codexFile = path.join(codex, 'hooks.json'), agFile = path.join(ag, 'hooks.json');
  const data = path.join(root, 'data'), config = path.join(root, 'moyu.config.json');
  const original = { enabled: false, browserPath: '', resumePlayback: true, hookMode: 'live', sites: [{ url: 'https://example.org/' }] };
  const env = { ...process.env, CODEX_HOME: codex, CODEX_MOYU_ANTIGRAVITY_HOME: ag, CODEX_MOYU_CONFIG: config, CODEX_MOYU_DATA_DIR: data };
  await atomicJson(codexFile, { hooks: {} });
  await atomicJson(agFile, foreign);
  await atomicJson(config, original);
  const act = (cmd, provider = 'antigravity', mode = 'probe') => run(process.execPath, [
    '--input-type=module', '-e', `import {install,uninstall} from './src/installer.mjs';await ${cmd === 'install' ? "install(process.argv[2],process.argv[1])" : "uninstall(process.argv[1])"}`, provider, mode,
  ], { cwd: root, env, windowsHide: true });
  return { root, env, act, ag, data, agFile, codexFile, config, original };
}

test('two desktop integrations install in isolation and uninstall independently without re-enabling a disabled switch', supported, async t => {
  const f = await fixture(t);
  await f.act('install', 'codex', 'live');
  const before = await readFile(f.codexFile);
  await f.act('install');
  const registered = await readJson(f.agFile);
  assert.deepEqual(await readFile(f.codexFile), before);
  assert.deepEqual(await readJson(f.config), { ...f.original, antigravityHookMode: 'probe' });
  await f.act('install', 'antigravity', 'live');
  assert.equal((await readJson(f.config)).enabled, false);
  assert.deepEqual(await readJson(f.agFile), registered);
  assert.match(registered[AG_GROUP].Stop[0].command, mac ? /antigravity\.sh/ : /antigravity\.cmd/);
  await f.act('uninstall');
  assert.deepEqual(await readJson(f.agFile), foreign);
  assert.deepEqual(await readFile(f.codexFile), before);
  await f.act('uninstall', 'all');
  assert.deepEqual(await readJson(f.codexFile), { hooks: {} });
  await f.act('uninstall', 'all');
  assert.deepEqual(await readJson(f.agFile), foreign);
});

test('malformed or conflicting registration leaves all files and active settings untouched', supported, async t => {
  const f = await fixture(t);
  const before = await readFile(f.config);
  for (const value of ['{bad input', '[]', JSON.stringify({ [AG_GROUP]: { Stop: [{ command: 'another' }] } })]) {
    await writeFile(f.agFile, value);
    await assert.rejects(f.act('install'));
    assert.equal(await readFile(f.agFile, 'utf8'), value);
    assert.deepEqual(await readFile(f.config), before);
    await assert.rejects(access(path.join(f.root, '.local', mac ? 'antigravity.sh' : 'antigravity.cmd')), { code: 'ENOENT' });
  }
});

test('Antigravity hook launcher forwards native input, ignores extra calls and does not log prompt or IDs', supported, async t => {
  const f = await fixture(t);
  await f.act('install');
  const command = (await readJson(f.agFile))[AG_GROUP].PreInvocation[0].command;
  const metadata = {
    conversationId: 'PRIVATE_CONVERSATION', rootConversationId: 'PRIVATE_CONVERSATION', lastUserInput: 'PRIVATE_PROMPT',
    transcriptPath: 'C:\\PRIVATE_PATH\\.gemini\\antigravity\\brain', toolCall: { name: 'ask_question', args: { title: 'PRIVATE_TOOL' } },
  };
  const invoke = input => new Promise((resolve, reject) => {
    const child = spawn(mac ? '/bin/sh' : 'cmd.exe', mac ? ['-c', command] : ['/d', '/s', '/c', command],
      { env: f.env, windowsHide: true, windowsVerbatimArguments: !mac });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', part => { out += part; });
    child.on('error', reject);
    child.on('close', code => { try { assert.equal(code, 0); assert.deepEqual(JSON.parse(out), {}); resolve(); } catch (error) { reject(error); } });
    child.stdin.end(JSON.stringify({ ...metadata, ...input }));
  });
  for (const input of [
    { hookEventName: 'PreInvocation', invocationNum: 0 },
    { hookEventName: 'PreInvocation', invocationNum: 1 },
    { hookEventName: 'PreToolUse' }, { hookEventName: 'Stop', rootConversationId: 'other' }, { hookEventName: 'Stop' },
  ]) await invoke(input);
  const log = await readFile(path.join(f.data, 'events.jsonl'), 'utf8');
  assert.ok(!log.includes('PRIVATE'));
  assert.deepEqual(log.trim().split('\n').map(row => JSON.parse(row).event), ['PreInvocation', 'PreToolUse', 'Stop']);
  await assert.rejects(access(path.join(f.data, 'controller.json')), { code: 'ENOENT' });
});

test('an old copy cannot remove a different installation and missing hooks are not recreated', supported, async t => {
  const f = await fixture(t);
  const manifest = path.join(f.data, 'antigravity-installation.json');
  await atomicJson(manifest, { commands: ['other'], hooksFile: f.agFile });
  await assert.rejects(f.act('uninstall'), /原目录/);
  assert.deepEqual(await readJson(f.agFile), foreign);
  await rm(manifest);
  await f.act('install');
  await rm(f.agFile);
  await f.act('uninstall');
  await assert.rejects(access(f.agFile), { code: 'ENOENT' });
});
