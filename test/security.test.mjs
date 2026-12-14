import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createLocalServer } from '../src/local.mjs';
import { validateSite } from '../src/config.mjs';
import { mergeHooks, removeOwnedHooks, hookCommand } from '../src/installer.mjs';

test('control server binds loopback and rejects browser-origin and unauthenticated requests', async () => {
  const server = createLocalServer('test-token', async () => ({ ok: true }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    assert.equal(server.address().address, '127.0.0.1');
    const url = `http://127.0.0.1:${server.address().port}/status`;
    assert.equal((await fetch(url)).status, 403);
    assert.equal((await fetch(url, { headers: { authorization: 'Bearer test-token', origin: 'https://example.com' } })).status, 403);
    const wrongHost = await new Promise((resolve, reject) => {
      const req = http.get(url, { headers: { authorization: 'Bearer test-token', host: 'example.com' } }, response => { response.resume(); resolve(response.statusCode); });
      req.on('error', reject);
    });
    assert.equal(wrongHost, 403);
    assert.deepEqual(await (await fetch(url, { headers: { authorization: 'Bearer test-token' } })).json(), { ok: true });
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('website configuration rejects scripts, file URLs and embedded credentials', () => {
  for (const url of ['javascript:alert(1)', 'file:///C:/secret', 'https://user:pass@example.com', 'not a url']) assert.throws(() => validateSite({ url }));
  assert.equal(validateSite({ url: 'https://www.douyin.com/' }).url, 'https://www.douyin.com/');
});

test('installation merges hooks idempotently and uninstall preserves foreign handlers', () => {
  const original = { description: 'existing', hooks: { Stop: [{ matcher: 'anything', hooks: [{ type: 'command', command: 'existing-tool' }] }] } };
  const first = mergeHooks(original, 'moyu-command');
  const second = mergeHooks(first, 'moyu-command');
  assert.deepEqual(first, second);
  assert.deepEqual(removeOwnedHooks(second, ['moyu-command']), original);
  assert.equal(first.hooks.Stop[0].hooks[0].command, 'existing-tool');
  assert.equal(first.hooks.Interrupt[0].hooks[0].timeout, 3);
  assert.equal(first.hooks.UserPromptSubmit[0].hooks[0].async, true);
  assert.equal(first.hooks.SessionEnd[0].hooks[0].async, false);
});

test('installer refuses malformed existing hooks instead of overwriting them', () => {
  assert.throws(() => mergeHooks([], 'moyu'));
  assert.throws(() => mergeHooks(null, 'moyu'));
  assert.throws(() => mergeHooks({ hooks: [] }, 'moyu'));
  assert.throws(() => mergeHooks({ hooks: { Stop: 'bad' } }, 'moyu'));
  assert.throws(() => hookCommand('C:\\bad$path\\node.exe'));
  for (const character of '&|<>()^') assert.throws(() => hookCommand(process.execPath, `E:\\moyu${character}injection`));
});
