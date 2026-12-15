import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function readJson(file) {
  return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
}

export async function optionalJson(file, fallback = null) {
  try { return await readJson(file); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

export function jsonBytes(value) {
  return Buffer.from(JSON.stringify(value, null, 2) + '\n');
}

export async function atomicWrite(file, bytes) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' });
    for (let attempt = 0; ; attempt++) {
      try { await rename(temporary, file); return; }
      catch (error) {
        if (!['EBUSY', 'EPERM'].includes(error.code) || attempt >= 3) throw error;
        await delay(25 * (attempt + 1));
      }
    }
  } finally { await unlink(temporary).catch(() => {}); }
}

export const atomicJson = (file, value) => atomicWrite(file, jsonBytes(value));

async function abandoned(file) {
  try {
    const owner = await readJson(file);
    if (Number.isSafeInteger(owner?.pid) && owner.pid > 0) {
      try { process.kill(owner.pid, 0); return false; }
      catch (error) { return error.code === 'ESRCH'; }
    }
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    if (!(error instanceof SyntaxError)) throw error;
  }
  // A concurrent process may still be writing its PID.
  return Date.now() - (await stat(file)).mtimeMs > 30000;
}

// Both the GUI and disposable CLI processes can update the same file.
export async function acquireLock(file, waitMs = 3000) {
  await mkdir(path.dirname(file), { recursive: true });
  const nonce = randomUUID();
  const deadline = Date.now() + waitMs;
  for (;;) {
    let handle;
    try { handle = await open(file, 'wx', 0o600); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (await abandoned(file).catch(() => false)) {
        // Serialize recovery so two cold-start hooks cannot delete each other's new lock.
        const claim = file + '.recover';
        let recovery;
        try {
          recovery = await open(claim, 'wx', 0o600);
          if (await abandoned(file)) await unlink(file);
          continue;
        } catch (error) {
          if (!['EEXIST', 'ENOENT'].includes(error.code)) throw error;
          if (error.code === 'EEXIST' && await abandoned(claim).catch(() => false)) await unlink(claim).catch(() => {});
        } finally {
          if (recovery) { await recovery.close(); await unlink(claim).catch(() => {}); }
        }
      }
      if (Date.now() >= deadline) return null;
      await delay(30);
      continue;
    }
    try { await handle.writeFile(JSON.stringify({ pid: process.pid, nonce })); }
    catch (error) { await handle.close(); await unlink(file).catch(() => {}); throw error; }
    await handle.close();
    return async () => {
      if ((await optionalJson(file))?.nonce === nonce) await unlink(file);
    };
  }
}

export async function withLock(file, callback) {
  const release = await acquireLock(file);
  if (!release) throw new Error('另一项设置操作正在进行，请稍后重试');
  try { return await callback(); } finally { await release(); }
}
