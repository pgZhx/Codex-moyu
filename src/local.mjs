import http from 'node:http';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { appendFile, mkdir, stat, rename, readFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, ROOT, readJson, atomicJson } from './config.mjs';
import { optionalJson } from './files.mjs';

// Keep the hook and installer independent of panel metadata. Require caches
// the version in each process, even if a new package is unpacked over it.
const require = createRequire(import.meta.url);
export const packageVersion = () => require('../package.json').version;
export const CONTROL_FILE = path.join(DATA_DIR, 'controller.json');
export const LOG_FILE = path.join(DATA_DIR, 'events.jsonl');
const SUMMARY_FILE = path.join(DATA_DIR, 'today.json');

export async function dailySummary(now = new Date()) {
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-');
  const saved = await optionalJson(SUMMARY_FILE).catch(() => null);
  if (saved?.day === day && [saved.count, saved.seconds].every(value => Number.isSafeInteger(value) && value >= 0)) {
    return { day, count: saved.count, seconds: saved.seconds };
  }
  return { day, count: 0, seconds: 0 };
}

// Only the controller writes this file, after each completed break.
export async function recordDuration(durationSeconds) {
  const today = await dailySummary();
  await atomicJson(SUMMARY_FILE, { day: today.day, count: today.count + 1, seconds: today.seconds + durationSeconds });
}

export async function logEvent(entry) {
  await mkdir(DATA_DIR, { recursive: true });
  try {
    if ((await stat(LOG_FILE)).size > 1024 * 1024) await rename(LOG_FILE, `${LOG_FILE}.previous`);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await appendFile(LOG_FILE, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, { mode: 0o600 });
}

export async function recentEvents() {
  try {
    return (await readFile(LOG_FILE, 'utf8')).split('\n').filter(Boolean).slice(-25).flatMap(line => {
      try {
        const { at, kind, event, provider, code, reason, durationSeconds } = JSON.parse(line);
        return [{ at, kind, event, provider, code, reason, durationSeconds }];
      } catch { return []; } // A power loss or concurrent append can leave a partial line.
    });
  }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

export async function request(route, body, timeout = 2000, descriptor) {
  descriptor ??= await readJson(CONTROL_FILE);
  if (!Number.isInteger(descriptor.port) || descriptor.port < 1 || descriptor.port > 65535 || !/^[a-f0-9]{64}$/.test(descriptor.token)) throw new Error('本机控制器状态无效');
  const response = await fetch(`http://127.0.0.1:${descriptor.port}${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    redirect: 'error',
    headers: { authorization: `Bearer ${descriptor.token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `控制请求失败 ${response.status}`);
  return result;
}

export async function shutdownController(timeout = 30000, { idlePid } = {}) {
  let descriptor;
  try { descriptor = await readJson(CONTROL_FILE); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (!Number.isSafeInteger(descriptor.pid) || descriptor.pid <= 0) throw new Error('控制器记录无效，请先检查本机状态');
  let status;
  try { status = await request('/status', undefined, 2000, descriptor); }
  catch {
    try { process.kill(descriptor.pid, 0); }
    catch (error) { if (error.code === 'ESRCH') return false; }
    throw new Error('无法连接已记录的控制器；请先暂停专用窗口并检查状态，不会强制结束进程');
  }
  if (status.pid !== descriptor.pid) throw new Error('控制器身份已变化，请稍后重试');
  const idleOnly = idlePid !== undefined;
  if (idleOnly && (status.pid !== idlePid || status.phase !== 'idle' || !status.settled)) {
    throw new Error('后台状态已变化，请在任务结束后重试');
  }
  await request('/shutdown', idleOnly ? { idleOnly: true } : {}, 2000, descriptor);
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    let current;
    try { current = await readJson(CONTROL_FILE); }
    catch (error) { if (error.code === 'ENOENT') return true; throw error; }
    if (current.pid !== descriptor.pid || current.token !== descriptor.token) throw new Error('另一轮联动已启动，请等 Codex 空闲后重试');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('控制器尚未确认退出，请稍后重试；不会强制结束 Codex 或 Edge');
}

export async function ensureController(timeout = 2200) {
  const deadline = Date.now() + timeout;
  try { return await request('/status', undefined, 350); } catch {}
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'controller.mjs')], { detached: true, windowsHide: true, stdio: 'ignore', env: process.env });
  let error;
  child.on('error', value => { error = value; });
  child.unref();
  while (Date.now() < deadline) {
    if (error) throw error;
    try { return await request('/status', undefined, 250); } catch { await new Promise(resolve => setTimeout(resolve, 60)); }
  }
  throw new Error('本机控制器未就绪，请运行 doctor 或 start 检查');
}

export function createLocalServer(token, handle) {
  return http.createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    const reply = (code, value) => { res.writeHead(code); res.end(JSON.stringify(value)); };
    if (req.headers.origin || req.headers.authorization !== `Bearer ${token}` || !/^127\.0\.0\.1:\d+$/.test(req.headers.host || '')) return reply(403, { error: '仅允许经过验证的本机控制请求' });
    if (!['GET', 'POST'].includes(req.method)) return reply(405, { error: '不支持的方法' });
    let raw = '';
    try {
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (Buffer.byteLength(raw) > 8192) { reply(413, { error: '请求过大' }); req.destroy(); return; }
      }
      const body = raw ? JSON.parse(raw) : undefined;
      const result = await handle(req.method, req.url, body);
      reply(200, result);
    } catch (error) { reply(400, { error: error.message.slice(0, 200) }); }
  });
}
