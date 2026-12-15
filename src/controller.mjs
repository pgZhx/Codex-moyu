import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DATA_DIR, atomicJson, loadConfig } from './config.mjs';
import { acquireLock } from './files.mjs';
import { Browser } from './browser.mjs';
import { Companion } from './companion.mjs';
import { sanitizeEvent } from './state.mjs';
import { windows } from './windows.mjs';
import { packageVersion, CONTROL_FILE, createLocalServer, logEvent, recordDuration } from './local.mjs';

const APP_VERSION = packageVersion();
let release, server, companion;
let shuttingDown = false, retiring = false;

// Preserve event order without blocking the hook response or the window path.
let writing = Promise.resolve();
function record(entry) {
  writing = writing.then(async () => {
    await logEvent(entry).catch(() => {});
    if (entry.kind === 'break_end') await recordDuration(entry.durationSeconds).catch(() => {});
  });
  return writing;
}

async function stop() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close();
  const deadline = setTimeout(() => process.exit(1), 25000);
  try {
    await companion.shutdown();
    await record({ kind: 'controller_stopped' });
  } finally {
    await unlink(CONTROL_FILE).catch(() => {});
    await release();
    clearTimeout(deadline);
    process.exit(0);
  }
}

async function handle(method, route, body) {
  if (shuttingDown || retiring) throw new Error('控制器正在退出');
  if (method === 'GET' && route === '/status') {
    return { running: true, version: APP_VERSION, protocol: 2, pid: process.pid, ...companion.status() };
  }
  if (method !== 'POST') throw new Error('未知请求');
  if (route === '/event') {
    const now = Date.now();
    const time = Number.isSafeInteger(body?.receivedAt) && Math.abs(now - body.receivedAt) < 60000 ? Math.min(now, body.receivedAt) : now;
    return companion.event(sanitizeEvent(body, time));
  }
  if (route === '/pause') companion.pause();
  else if (route === '/reload') companion.reload(await loadConfig(), body?.preferencesOnly === true);
  else if (route === '/shutdown') {
    const snapshot = companion.status();
    if (body?.idleOnly && (snapshot.phase !== 'idle' || !snapshot.settled)) {
      throw new Error('本轮任务未结束，请稍后重试');
    }
    retiring = true;
    setImmediate(() => { void stop(); });
  }
  else throw new Error('未知请求');
  return { ok: true };
}

async function main() {
  if (!['win32', 'darwin'].includes(process.platform)) throw new Error('当前版本仅支持 Windows 和 macOS');
  release = await acquireLock(path.join(DATA_DIR, 'controller.lock'), 0);
  if (!release) return;
  companion = new Companion(await loadConfig(), { windows, createBrowser: config => new Browser(config), record });
  const token = randomBytes(32).toString('hex');
  server = createLocalServer(token, handle);
  server.requestTimeout = 3000;
  server.headersTimeout = 3000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  await atomicJson(CONTROL_FILE, { port: server.address().port, token, pid: process.pid });
  await record({ kind: 'controller_started' });
  process.on('SIGINT', () => { void stop(); });
  process.on('SIGTERM', () => { void stop(); });
}

main().catch(async error => {
  await record({ kind: 'startup_error', code: error.code || error.name });
  server?.close();
  await release?.();
  process.exitCode = 1;
});
