import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { ROOT } from '../src/config.mjs';
import { Cdp } from '../src/browser.mjs';
import { windows } from '../src/windows.mjs';

const directory = path.join(ROOT, '.local', `controller-smoke-${Date.now()}`);
await mkdir(directory, { recursive: true });
const configPath = path.join(directory, 'config.json');
const env = { ...process.env, CODEX_MOYU_DATA_DIR: directory, CODEX_MOYU_CONFIG: configPath };
const fixture = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><title>Local hook integration test</title><h1>Local hook integration test</h1><video id="media" muted controls></video><script>const audio=new AudioContext(); const oscillator=audio.createOscillator(); const destination=audio.createMediaStreamDestination(); oscillator.connect(destination); oscillator.start(); media.srcObject=destination.stream; media.play().catch(()=>{});</script>');
});
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${fixture.address().port}/`;
await writeFile(configPath, JSON.stringify({ enabled: true, hookMode: 'live', browserPath: '', resumePlayback: true, sites: [{ name: 'Local test', url, enabled: true }] }));
const cdp = new Cdp();
let targetId;
let sessionId;

async function control(route, body) {
  const descriptor = JSON.parse(await readFile(path.join(directory, 'controller.json'), 'utf8'));
  const response = await fetch(`http://127.0.0.1:${descriptor.port}${route}`, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${descriptor.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(2000) });
  return response.json();
}

async function waitFor(check, label, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { const value = await check(); if (value) return value; } catch {}
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error(`Timeout: ${label}`);
}

function hook(event, turn, session = 'local-smoke') {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'hook.mjs')], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.on('error', reject);
    child.on('exit', code => { try { assert.equal(code, 0); assert.deepEqual(JSON.parse(stdout), {}); resolve(); } catch (error) { reject(error); } });
    child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: session, turn_id: turn, prompt: 'SENSITIVE_TEST_PROMPT_NOT_FOR_LOGS' }));
  });
}

function switchMode(action) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'panel.mjs'), action], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      try { assert.equal(code, 0); resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
    });
  });
}

async function evaluate(expression) {
  return (await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)).result.value;
}

async function paused(label) {
  try {
    await waitFor(async () => {
      const media = await evaluate('Boolean(document.getElementById("media")?.paused)');
      const bounds = (await cdp.send('Browser.getWindowForTarget', { targetId })).bounds;
      return media && bounds.windowState === 'minimized';
    }, label);
  } catch (error) {
    console.error(JSON.stringify({ label, status: await control('/status'), media: await evaluate('({paused:media.paused, audio:audio.state})'), window: await cdp.send('Browser.getWindowForTarget', { targetId }) }));
    throw error;
  }
}

try {
  const codex = (await windows('Discover')).windows[0];
  assert.ok(codex, 'Codex desktop must be running for this opt-in test');
  assert.equal((await windows('Focus', codex)).ok, true);
  await Promise.all([hook('UserPromptSubmit', 'cold-short'), hook('Stop', 'cold-short')]);
  await waitFor(async () => { const current = await control('/status'); return current.phase === 'idle' && current.settled; }, 'cold-start short turn cleanup');
  assert.equal((await windows('Focus', codex)).ok, true);
  await hook('UserPromptSubmit', 'one');
  await waitFor(async () => (await control('/status')).browserPort, 'browser launch');
  const lines = (await readFile(path.join(directory, 'edge-profile', 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
  await cdp.connect(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
  targetId = await waitFor(async () => (await cdp.send('Target.getTargets')).targetInfos.find(target => target.url === url)?.targetId, 'controlled page');
  sessionId = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await waitFor(() => evaluate('Boolean(document.getElementById("media") && !media.paused)'), 'first playback');
  const disabled = await switchMode('disable');
  assert.equal(disabled.enabled, false);
  await paused('switch disables playback immediately');
  await hook('UserPromptSubmit', 'disabled-turn');
  assert.equal((await control('/status')).enabled, false);
  await paused('disabled prompts stay hidden');
  const enabled = await switchMode('enable');
  assert.equal(enabled.enabled, true);
  await paused('enabling does not reopen until next prompt');
  await waitFor(async () => (await windows('Inspect', codex)).isForeground, 'Codex foreground before resumed turn');
  await hook('UserPromptSubmit', 'one-resumed');
  await waitFor(() => evaluate('!media.paused'), 'next prompt resumes playback after enabling');
  await hook('Stop', 'one-resumed');
  await paused('stop cleanup');
  await waitFor(async () => (await windows('Inspect', codex)).isForeground, 'Codex foreground after Stop');
  await hook('UserPromptSubmit', 'two');
  await waitFor(() => evaluate('!media.paused'), 'second turn resumes playback');
  await hook('PermissionRequest', 'two');
  await paused('approval cleanup');
  await hook('UserPromptSubmit', 'foreign-turn', 'foreign-session');
  assert.equal((await control('/status')).session, 'local-smoke');
  assert.equal((await control('/status')).phase, 'waiting');
  await hook('UserPromptSubmit', 'three');
  await waitFor(() => evaluate('!media.paused'), 'third turn resumes playback');
  await hook('Interrupt', 'three');
  await paused('interrupt cleanup');
  await waitFor(async () => (await windows('Inspect', codex)).isForeground, 'Codex foreground after Interrupt');
  await Promise.all([hook('UserPromptSubmit', 'short'), hook('Stop', 'short')]);
  await paused('short turn stays hidden');
  const log = await readFile(path.join(directory, 'events.jsonl'), 'utf8');
  assert.ok(!log.includes('SENSITIVE_TEST_PROMPT_NOT_FOR_LOGS'));
  const status = await control('/status');
  assert.equal(status.phase, 'idle');
  assert.equal(status.lastError, null);
  const binding = await windows('InspectPort', { port: JSON.parse(await readFile(path.join(directory, 'controller.json'), 'utf8')).port });
  assert.equal(binding.ok, true);
  const result = { coldStartShortTurn: true, submitStop: true, switchPausesImmediately: true, disabledPromptsStayHidden: true, enableWaitsForNextPrompt: true, approval: true, interruption: true, foreignSessionIgnored: true, shortTurn: true, redactedLogs: true, controllerBindings: binding.addresses, lastError: status.lastError };
  await writeFile(path.join(directory, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await control('/shutdown', {}).catch(() => {});
  await waitFor(async () => { try { await access(path.join(directory, 'controller.json')); return false; } catch { return true; } }, 'controller exit', 20000).catch(() => {});
  if (cdp.socket?.readyState === WebSocket.OPEN) await cdp.send('Browser.close').catch(() => {});
  cdp.close();
  fixture.closeAllConnections();
  await new Promise(resolve => fixture.close(resolve));
}
