import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { ROOT } from '../src/config.mjs';
import { privateRuntime, registerApp } from './fixtures.mjs';
import { macBrowserPath } from '../src/macos.mjs';
import { Cdp } from '../src/browser.mjs';
import { windows } from '../src/windows.mjs';

const profileName = process.platform === 'darwin' ? macBrowserPath('')?.profile : 'edge-profile';
const directory = path.join(ROOT, '.local', `controller-smoke-${Date.now()}`);
await mkdir(directory, { recursive: true });
const setup = await privateRuntime(directory);
const configPath = setup.config;
const ag = process.argv.includes('--antigravity');
const provider = ag ? 'antigravity' : 'codex';
const desktop = ag ? 'DiscoverAntigravity' : 'Discover';
const { env } = setup;
await registerApp(setup, provider);
const fixture = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><title>Local hook integration test</title><h1>Local hook integration test</h1><video id="media" muted controls></video><script>const audio=new AudioContext(); const oscillator=audio.createOscillator(); const destination=audio.createMediaStreamDestination(); oscillator.connect(destination); oscillator.start(); media.srcObject=destination.stream; media.play().catch(()=>{});</script>');
});
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${fixture.address().port}/`;
const settings = { enabled: true, hookMode: 'live', antigravityHookMode: 'live', openDelaySeconds: 1, focusMode: 'always',
  browserPath: '', resumePlayback: true, sites: [{ name: 'Local test', url, enabled: true }] };
await writeFile(configPath, JSON.stringify(settings));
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
    const child = spawn(process.execPath, [path.join(setup.root, 'bin', 'hook.mjs'), ...(ag ? ['--antigravity'] : [])], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', code => { try { assert.equal(code, 0); assert.deepEqual(JSON.parse(stdout), {}); resolve(); } catch (error) { reject(error); } });
    const kind = event === 'UserPromptSubmit' ? 'PreInvocation' : event === 'PermissionRequest' ? 'PreToolUse' : 'Stop';
    child.stdin.end(JSON.stringify(ag ? {
      hookEventName: kind, conversationId: session, rootConversationId: session, invocationNum: 0,
      toolCall: { name: 'ask_question' }, terminationReason: event === 'Interrupt' ? 'USER_CANCELED' : 'NO_TOOL_CALL',
      lastUserInput: 'SENSITIVE_TEST_PROMPT_NOT_FOR_LOGS',
    } : { hook_event_name: event, session_id: session, turn_id: turn, prompt: 'SENSITIVE_TEST_PROMPT_NOT_FOR_LOGS' }));
  });
}

function switchMode(action) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(setup.root, 'bin', 'panel.mjs'), action], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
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

const original = (await Promise.all([windows('Discover'), windows('DiscoverAntigravity')])).flatMap(item => item.windows).find(item => item.isForeground);
try {
  const candidates = (await windows(desktop)).windows;
  const codex = candidates.find(item => item.isForeground) || candidates[0];
  async function submit(turn) {
    assert.ok((await windows('Focus', codex)).ok, 'source focus for simulated prompt ' + turn);
    assert.ok((await windows('Inspect', codex)).isForeground, 'foreground before prompt ' + turn);
    await hook('UserPromptSubmit', turn);
  }
  assert.ok(codex, 'The requested desktop app must be running for this opt-in test');
  assert.equal((await windows('Focus', codex)).ok, true);
  if (ag) { await hook('UserPromptSubmit', 'cold-short'); await hook('Stop', 'cold-short'); }
  else await Promise.all([hook('UserPromptSubmit', 'cold-short'), hook('Stop', 'cold-short')]);
  await waitFor(async () => { const current = await control('/status'); return current.phase === 'idle' && current.settled; }, 'cold-start short turn cleanup');
  assert.equal((await control('/status')).browserPort, null, 'short turns must not start Edge');
  await submit('one');
  await waitFor(async () => (await control('/status')).browserPort, 'browser launch');
  const lines = (await readFile(path.join(directory, profileName, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
  await cdp.connect(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
  targetId = await waitFor(async () => (await cdp.send('Target.getTargets')).targetInfos.find(target => target.url === url)?.targetId, 'controlled page');
  sessionId = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await waitFor(() => evaluate('Boolean(document.getElementById("media") && !media.paused)'), 'first playback');
  await waitFor(async () => (await control('/status')).stage === 'playing', 'window ready');
  // A fresh profile can open and dismiss Edge's first-run windows for several
  // seconds. Exercise sustained playback before the rapid switch/approval cases.
  await waitFor(() => evaluate('!media.paused && media.currentTime >= 7'), 'sustained first playback', 18000);
  const disabled = await switchMode('disable');
  assert.equal(disabled.enabled, false);
  await paused('switch disables playback immediately');
  await hook('UserPromptSubmit', 'disabled-turn');
  assert.equal((await control('/status')).enabled, false);
  await paused('disabled prompts stay hidden');
  // Exercise zero-delay mode on the next three warm turns.
  await writeFile(configPath, JSON.stringify({ ...settings, enabled: false, openDelaySeconds: 0 }));
  const enabled = await switchMode('enable');
  assert.equal(enabled.enabled, true);
  await paused('enabling does not reopen until next prompt');
  // Toggling from the panel does not activate a desktop app. Simulate going to
  // the source to type the next prompt. Actual Stop/approval/interrupt below
  // must restore focus on their own.
  await submit('one-resumed');
  await waitFor(() => evaluate('!media.paused'), 'next prompt resumes playback after enabling');
  await waitFor(async () => (await control('/status')).stage === 'playing', 'resume ready');
  await hook('Stop', 'one-resumed');
  await paused('stop cleanup');
  await waitFor(async () => (await windows('Inspect', codex)).isForeground, 'source foreground after Stop');
  await submit('two');
  await waitFor(() => evaluate('!media.paused'), 'second turn resumes playback');
  await waitFor(async () => (await control('/status')).stage === 'playing', 'second turn ready');
  await hook('PermissionRequest', 'two');
  await paused('approval cleanup');
  await waitFor(async () => (await windows('Inspect', codex)).isForeground, 'source foreground after approval');
  await hook('UserPromptSubmit', 'foreign-turn', 'foreign-session');
  assert.equal((await control('/status')).session, 'local-smoke');
  assert.equal((await control('/status')).phase, 'waiting');
  await submit('three');
  await waitFor(() => evaluate('!media.paused'), 'third turn resumes playback');
  await waitFor(async () => (await control('/status')).stage === 'playing', 'third turn ready');
  await hook('Interrupt', 'three');
  await paused('interrupt cleanup');
  await waitFor(async () => (await windows('Inspect', codex)).isForeground, 'source foreground after Interrupt');
  await writeFile(configPath, JSON.stringify(settings));
  await control('/reload', { preferencesOnly: true });
  if (ag) { await hook('UserPromptSubmit', 'short'); await hook('Stop', 'short'); }
  else await Promise.all([hook('UserPromptSubmit', 'short'), hook('Stop', 'short')]);
  await paused('short turn stays hidden');
  await waitFor(async () => (await control('/status')).settled, 'short turn settled');
  const log = await readFile(path.join(directory, 'events.jsonl'), 'utf8');
  assert.ok(!log.includes('SENSITIVE_TEST_PROMPT_NOT_FOR_LOGS'));
  const status = await control('/status');
  assert.equal(status.phase, 'idle');
  assert.equal(status.lastError, null);
  const binding = await windows('InspectPort', { port: JSON.parse(await readFile(path.join(directory, 'controller.json'), 'utf8')).port });
  assert.equal(binding.ok, true);
  const result = { provider, coldStartShortTurn: true, submitStop: true, switchPausesImmediately: true, disabledPromptsStayHidden: true, enableWaitsForNextPrompt: true, approval: true, interruption: true, foreignSessionIgnored: true, shortTurn: true, redactedLogs: true, controllerBindings: binding.addresses, lastError: status.lastError };
  await writeFile(path.join(directory, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await control('/shutdown', {}).catch(() => {});
  await waitFor(async () => { try { await access(path.join(directory, 'controller.json')); return false; } catch { return true; } }, 'controller exit', 20000).catch(() => {});
  if (cdp.socket?.readyState === WebSocket.OPEN) await cdp.send('Browser.close').catch(() => {});
  cdp.close();
  fixture.closeAllConnections();
  await new Promise(resolve => fixture.close(resolve));
  if (original && (await windows(desktop)).windows.some(item => item.isForeground)) await windows('Focus', original).catch(() => {});
}
