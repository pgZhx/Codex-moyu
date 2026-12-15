import { readFile, unlink, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { DATA_DIR, CONFIG_PATH, EVENTS, PROVIDERS, validateConfig } from './config.mjs';
import { atomicWrite, jsonBytes, optionalJson, withLock } from './files.mjs';
import { shutdownController } from './local.mjs';
import {
  hookCommand, launcherBytes, launcherPath, mergeHooks, mergeAntigravityHooks,
  removeOwnedHooks, removeAntigravityHooks, registeredEvents, AG_EVENTS, AG_GROUP,
} from './registration.mjs';

export { hookCommand, writeHookLauncher, mergeHooks, removeOwnedHooks } from './registration.mjs';

function location(provider) {
  if (!PROVIDERS.includes(provider)) throw new Error('不支持的应用');
  const ag = provider === 'antigravity';
  const directory = ag
    ? process.env.CODEX_MOYU_ANTIGRAVITY_HOME || path.join(os.homedir(), '.gemini', 'config')
    : process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return {
    file: path.resolve(directory, 'hooks.json'), launcher: launcherPath(provider),
    manifest: path.join(DATA_DIR, ag ? 'antigravity-installation.json' : 'installation.json'),
    command: hookCommand(process.execPath, undefined, provider),
    merge: ag ? mergeAntigravityHooks : mergeHooks, remove: ag ? removeAntigravityHooks : removeOwnedHooks,
    field: ag ? 'antigravityHookMode' : 'hookMode', count: (ag ? AG_EVENTS : EVENTS).length,
  };
}

const canonical = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
const samePath = (a, b) => typeof a === 'string' && canonical(a) === canonical(b);
const parse = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
const equal = (a, b) => a === b || (a && b && a.equals(b));

async function contents(file) {
  try { return await readFile(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function checkOwnership(previous, target) {
  if (!previous) return;
  if (!Array.isArray(previous.commands)) throw new Error('安装记录不完整，请检查本机安装记录');
  if (!previous.commands.length) return;
  if (!samePath(previous.hooksFile, target.file)) throw new Error('用户配置目录已变化，请先使用原路径卸载 Hooks');
  if (previous.commands.some(command => command !== target.command)) throw new Error('此目录不是当前安装副本，请使用原目录卸载后再安装');
}

async function backup(provider, before) {
  if (!before) return null;
  const saved = path.join(DATA_DIR, 'backups', `${provider}-hooks-${Date.now()}-${randomUUID()}.json`);
  await atomicWrite(saved, before);
  return saved;
}

// Roll back only bytes we just wrote. Don't discard edits made by another application.
async function commit(changes) {
  const written = [];
  try {
    for (const [file, before, after] of changes) {
      if (!equal(before, await contents(file))) throw new Error('文件已被其他程序修改，请重新检查后再试');
      if (equal(before, after)) continue;
      await atomicWrite(file, after);
      written.push([file, before, after]);
    }
  } catch (error) {
    let restored = true;
    for (const [file, before, after] of written.reverse()) {
      try {
        if (!equal(await contents(file), after)) { restored = false; continue; }
        if (before) await atomicWrite(file, before);
        else await unlink(file);
      } catch { restored = false; }
    }
    if (!restored) throw new Error('部分文件未能回滚，请检查 Hooks 及本地 backups 目录');
    throw error;
  }
}

const locked = callback => withLock(path.join(DATA_DIR, 'installation.lock'), () => withLock(CONFIG_PATH + '.lock', callback));

export async function install(mode, provider = 'codex') {
  if (!['win32', 'darwin'].includes(process.platform)) throw new Error('当前版本仅支持 Windows 和 macOS');
  if (!['probe', 'live'].includes(mode)) throw new Error('请选择 --probe 或 --live');
  return locked(async () => {
    const target = location(provider);
    const previous = await contents(target.manifest);
    checkOwnership(previous ? parse(previous) : null, target);
    const other = provider === 'codex' ? 'antigravity' : 'codex';
    const otherTarget = location(other);
    checkOwnership(await optionalJson(otherTarget.manifest), otherTarget);
    const before = await contents(target.file);
    const merged = target.merge(before ? parse(before) : {}, target.command);
    const oldConfig = await contents(CONFIG_PATH);
    if (!oldConfig) throw new Error('找不到 moyu.config.json');
    const next = { ...parse(oldConfig), [target.field]: mode };
    validateConfig(next);
    const launcher = await contents(target.launcher);
    const saved = await backup(provider, before);
    await shutdownController();
    const manifest = { hooksFile: target.file, commands: [target.command], backup: saved, mode, installedAt: new Date().toISOString() };
    await commit([
      [target.launcher, launcher, launcherBytes(provider)],
      [CONFIG_PATH, oldConfig, jsonBytes(next)],
      [target.manifest, previous, jsonBytes(manifest)],
      [target.file, before, jsonBytes(merged)],
    ]);
    return { provider, hooksFile: target.file, backup: saved, mode, enabled: next.enabled, requiresHookTrust: provider === 'codex' };
  });
}

export async function uninstall(provider = 'all') {
  return locked(async () => {
    const changes = [], backups = [], removed = [];
    for (const source of provider === 'all' ? PROVIDERS : [provider]) {
      const target = location(source);
      const record = await contents(target.manifest);
      if (!record) continue;
      const previous = parse(record);
      checkOwnership(previous, target);
      if (!previous.commands.length) continue;
      const before = await contents(target.file);
      if (before) {
        const original = parse(before);
        const merged = target.remove(original, previous.commands);
        if (JSON.stringify(original) !== JSON.stringify(merged)) {
          backups.push(await backup(source, before));
          changes.push([target.file, before, jsonBytes(merged)]);
        }
      }
      changes.push([target.manifest, record, jsonBytes({ ...previous, commands: [], mode: 'uninstalled' })]);
      removed.push(source);
    }
    if (!removed.length && provider !== 'all') return { removed: false, profilePreserved: true, controllerStopped: false };
    const controllerStopped = await shutdownController();
    await commit(changes);
    return { removed: Boolean(removed.length), providers: removed, backup: backups[0] || null, backups, profilePreserved: true, controllerStopped };
  });
}

export async function installationStatus(provider = 'codex') {
  const target = location(provider);
  const previous = await optionalJson(target.manifest);
  const empty = { installed: false, recorded: false, registered: 0, total: target.count, complete: false };
  if (!previous?.commands?.length) return empty;
  if (!Array.isArray(previous.commands)) throw new Error('安装记录无效');
  const current = previous.commands.every(command => command === target.command) && samePath(previous.hooksFile, target.file);
  if (!current) return { ...empty, recorded: true, installed: true, current: false };
  let document;
  try {
    document = await optionalJson(target.file, {});
    if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error();
  } catch {
    // A broken file in one app must not block turning the other app off.
    return { ...empty, recorded: true, current, issue: 'unreadable' };
  }
  const events = registeredEvents(document, previous.commands, provider);
  const launcher = await access(target.launcher).then(() => true, () => false);
  const disabled = provider === 'antigravity' && document[AG_GROUP]?.enabled === false;
  const issue = disabled ? 'disabled' : !launcher ? 'launcher' : events.length !== target.count ? 'events' : null;
  return {
    installed: events.length > 0, recorded: true, current, mode: previous.mode, launcher, disabled, issue,
    registered: events.length, total: target.count, complete: !issue,
  };
}

export async function installations() {
  return Object.fromEntries(await Promise.all(PROVIDERS.map(async provider => [provider, await installationStatus(provider)])));
}
