import { open, unlink, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DATA_DIR, atomicJson, loadConfig, readJson } from './config.mjs';
import { Browser } from './browser.mjs';
import { SessionState, sanitizeEvent } from './state.mjs';
import { windows } from './windows.mjs';
import { CONTROL_FILE, createLocalServer, logEvent } from './local.mjs';

const lockFile = path.join(DATA_DIR, 'controller.lock');
let ownsLock = false;
let server;
let browser;
let shuttingDown = false;
let codexWindow;
let snapshotPromise;
let captureGeneration = 0;
let applying = false;
let appliedRevision = 0;
let lastError = null;
let focusResult = null;
let config;
const state = new SessionState();

async function lock() {
  await mkdir(DATA_DIR, { recursive: true });
  try {
    const file = await open(lockFile, 'wx', 0o600);
    ownsLock = true;
    await file.writeFile(JSON.stringify({ pid: process.pid }));
    await file.close();
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const previous = await readJson(lockFile);
    try { process.kill(previous.pid, 0); return false; }
    catch (check) { if (check.code !== 'ESRCH') return false; }
    await unlink(lockFile);
    return lock();
  }
  return true;
}

async function record(entry) { await logEvent(entry).catch(() => {}); }

function status() {
  return {
    running: true, pid: process.pid, enabled: state.enabled, mode: config.hookMode,
    phase: state.current?.phase || 'idle', session: state.current?.session || null,
    browserPort: browser?.port || null, codexCaptured: Boolean(codexWindow),
    focus: focusResult, lastError, settled: !applying && appliedRevision === state.revision, revision: state.revision, appliedRevision, browserWarnings: browser?.warnings || [],
  };
}

async function focus(revision) {
  if (snapshotPromise) await snapshotPromise;
  if (revision !== state.revision || state.working || !codexWindow) return;
  focusResult = await windows('Focus', codexWindow);
  if (!focusResult.ok) await record({ kind: 'focus_not_granted', reason: focusResult.reason });
}

async function reconcile() {
  if (applying || shuttingDown) return;
  applying = true;
  try {
    while (appliedRevision !== state.revision) {
      const revision = state.revision;
      try {
        if (state.working) {
          if (snapshotPromise) await snapshotPromise;
          if (!codexWindow) throw new Error('未找到可验证的 Codex 桌面窗口，未弹出娱乐网站');
          if (revision !== state.revision) continue;
          browser ??= new Browser(config);
          await browser.prepareSites();
          if (revision === state.revision && state.working) await browser.show(() => revision === state.revision && state.working);
        } else {
          try { if (browser) await browser.hide(); }
          finally { await focus(revision); }
        }
        lastError = null;
      } catch (error) {
        lastError = error.message.slice(0, 250);
        await record({ kind: 'controller_error', error: lastError });
        if (browser) await browser.hide().catch(() => {});
        if (state.working && revision === state.revision) state.pause();
      }
      appliedRevision = revision;
    }
  } finally { applying = false; }
}

async function stop() {
  if (shuttingDown) return;
  state.pause();
  shuttingDown = true;
  if (snapshotPromise) await snapshotPromise;
  const deadline = Date.now() + 18000;
  while (applying && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
  if (browser) { await browser.hide().catch(() => {}); browser.cdp?.close(); }
  await focus(state.revision).catch(() => {});
  server?.close();
  if (ownsLock) {
    await unlink(CONTROL_FILE).catch(() => {});
    await unlink(lockFile).catch(() => {});
    ownsLock = false;
  }
  await record({ kind: 'controller_stopped' });
  process.exit(0);
}

async function main() {
  if (process.platform !== 'win32') throw new Error('当前版本仅支持 Windows');
  if (!await lock()) return;
  config = await loadConfig();
  state.enabled = config.enabled;
  const token = randomBytes(32).toString('hex');
  server = createLocalServer(token, async (method, route, body) => {
    if (method === 'GET' && route === '/status') return status();
    if (method !== 'POST') throw new Error('未知请求');
    if (route === '/event') {
      if (config.hookMode !== 'live') return { accepted: false, reason: 'probe_mode' };
      const event = sanitizeEvent(body, Number.isSafeInteger(body?.receivedAt) && Math.abs(Date.now() - body.receivedAt) < 60000 ? body.receivedAt : Date.now());
      await record({ kind: 'hook', ...event });
      const wasWorking = state.working;
      const acquiring = event.event === 'UserPromptSubmit' && (!state.current || state.current.phase === 'idle');
      if (!state.apply(event)) return { accepted: false, reason: 'unrelated_or_duplicate' };
      if (acquiring) {
        const generation = ++captureGeneration;
        codexWindow = null;
        const pending = windows('Discover').then(snapshot => {
          if (generation !== captureGeneration) return;
          codexWindow = snapshot.windows.find(window => window.isForeground) || null;
          if (!codexWindow && state.working) state.pause();
        }).catch(async error => {
          if (generation !== captureGeneration) return;
          lastError = error.message;
          if (state.working) state.pause();
          await record({ kind: 'window_capture_failed' });
        }).finally(() => {
          if (snapshotPromise !== pending) return;
          snapshotPromise = null;
          void reconcile();
        });
        snapshotPromise = pending;
      }
      if (wasWorking && !state.working) {
        if (browser) { browser.paused = true; void browser.setPaused(true).catch(() => {}); }
      }
      void reconcile();
      return { accepted: true };
    }
    if (route === '/pause') {
      state.pause();
      void reconcile();
      return { ok: true };
    }
    if (route === '/reload') {
      config = await loadConfig();
      state.enabled = config.enabled;
      if (browser) browser.config = config;
      state.release();
      captureGeneration++;
      snapshotPromise = null;
      void reconcile();
      return { ok: true };
    }
    if (route === '/shutdown') { setImmediate(() => { void stop(); }); return { ok: true }; }
    throw new Error('未知请求');
  });
  server.requestTimeout = 3000;
  server.headersTimeout = 3000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  await atomicJson(CONTROL_FILE, { port: server.address().port, token, pid: process.pid });
  await record({ kind: 'controller_started', binding: '127.0.0.1' });
  process.on('SIGINT', () => { void stop(); });
  process.on('SIGTERM', () => { void stop(); });
}

main().catch(async error => {
  await record({ kind: 'startup_error', error: error.message.slice(0, 250) });
  if (ownsLock) await unlink(lockFile).catch(() => {});
  server?.close();
  process.exitCode = 1;
});
