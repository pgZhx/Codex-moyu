import path from 'node:path';
import { ROOT, EVENTS } from './config.mjs';
import { atomicWrite } from './files.mjs';
import { macCommand, macLauncher, macQuote } from './macos.mjs';

export const AG_GROUP = 'codex-moyu';
export const AG_EVENTS = ['PreInvocation', 'PreToolUse', 'Stop'];

export function launcherPath(provider, root = ROOT) {
  const stem = provider === 'antigravity' ? 'antigravity' : 'hook';
  return path.join(root, '.local', stem + (process.platform === 'darwin' ? '.sh' : '.cmd'));
}

export function hookCommand(nodePath = process.execPath, root = ROOT, provider = 'codex') {
  if (process.platform === 'darwin') {
    macQuote(nodePath);
    return macCommand(provider, root);
  }
  for (const value of [nodePath, root]) {
    if (/["\r\n`$%!&|<>()^]/.test(value)) throw new Error('安装路径含不支持的 shell 字符');
  }
  return `cmd.exe /d /c "${launcherPath(provider, root)}"`;
}

export function launcherBytes(provider, nodePath = process.execPath, root = ROOT) {
  if (process.platform === 'darwin') return macLauncher(provider, nodePath, root);
  hookCommand(nodePath, root, provider);
  const args = provider === 'antigravity' ? ' --antigravity' : '';
  return Buffer.from(`@chcp 65001 >nul\r\n@"${nodePath}" "${path.join(root, 'bin', 'hook.mjs')}"${args}\r\n`);
}

export async function writeHookLauncher(nodePath = process.execPath, root = ROOT, provider = 'codex') {
  await atomicWrite(launcherPath(provider, root), launcherBytes(provider, nodePath, root));
}

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const owned = (handler, commands) => object(handler) && (!handler.type || handler.type === 'command') &&
  commands.includes(handler.command) && (!handler.commandWindows || commands.includes(handler.commandWindows));

function withoutHandlers(handlers, commands) {
  if (!Array.isArray(handlers) || !handlers.every(object)) throw new Error('现有 Hook 处理程序格式无效');
  return handlers.filter(handler => !owned(handler, commands));
}

function cleanGroups(groups, commands) {
  if (!Array.isArray(groups)) throw new Error('现有 Hook 组格式无效');
  return groups.flatMap(group => {
    if (!object(group)) throw new Error('现有 Hook 组格式无效');
    const hooks = withoutHandlers(group.hooks, commands);
    return hooks.length || group.hooks.length === 0 ? [{ ...group, hooks }] : [];
  });
}

function cloneDocument(document) {
  if (!object(document)) throw new Error('现有 Hooks 配置必须是 JSON 对象');
  return structuredClone(document);
}

export function removeOwnedHooks(document, commands) {
  const result = cloneDocument(document);
  if (result.hooks === undefined) return result;
  if (!object(result.hooks)) throw new Error('现有 hooks 字段不是对象');
  for (const [event, groups] of Object.entries(result.hooks)) {
    const filtered = cleanGroups(groups, commands);
    if (filtered.length || !groups.length) result.hooks[event] = filtered;
    else delete result.hooks[event];
  }
  return result;
}

export function mergeHooks(document, command, previousCommands = []) {
  const result = removeOwnedHooks(document, [...previousCommands, command]);
  result.hooks ??= {};
  for (const event of EVENTS) {
    result.hooks[event] ??= [];
    result.hooks[event].push({ hooks: [{
      type: 'command', command, ...(process.platform === 'win32' ? { commandWindows: command } : {}), async: event !== 'SessionEnd',
      timeout: ['Interrupt', 'SessionEnd'].includes(event) ? 3 : 5,
      statusMessage: 'Codex Moyu',
    }] });
  }
  return result;
}

export function removeAntigravityHooks(document, commands) {
  const result = cloneDocument(document);
  const group = result[AG_GROUP];
  if (group === undefined) return result;
  if (!object(group)) throw new Error('Antigravity 的 codex-moyu 配置格式无效');
  let changed = false;
  for (const event of AG_EVENTS) {
    if (group[event] === undefined) continue;
    const filtered = event === 'PreToolUse' ? cleanGroups(group[event], commands) : withoutHandlers(group[event], commands);
    if (JSON.stringify(filtered) === JSON.stringify(group[event])) continue;
    changed = true;
    if (filtered.length) group[event] = filtered;
    else delete group[event];
  }
  if (changed && Object.keys(group).every(key => key === 'enabled')) delete result[AG_GROUP];
  return result;
}

export function mergeAntigravityHooks(document, command, previousCommands = []) {
  const result = removeAntigravityHooks(document, [...previousCommands, command]);
  if (result[AG_GROUP] !== undefined) throw new Error('Antigravity 中已有其他内容使用 codex-moyu 名称，请先检查 hooks.json');
  const handler = () => ({ type: 'command', command, timeout: 3 });
  result[AG_GROUP] = {
    enabled: document[AG_GROUP]?.enabled !== false,
    PreInvocation: [handler()],
    PreToolUse: [{ matcher: '^ask_question$', hooks: [handler()] }],
    Stop: [handler()],
  };
  return result;
}

export function registeredEvents(document, commands, provider) {
  const ag = provider === 'antigravity';
  const config = ag ? document?.[AG_GROUP] : document?.hooks;
  return (ag ? AG_EVENTS : EVENTS).filter(event => {
    const items = config?.[event];
    if (!Array.isArray(items)) return false;
    const groups = ag && event === 'PreToolUse' ? items.filter(group => group?.matcher === '^ask_question$') : items;
    const handlers = ag && event !== 'PreToolUse' ? items : groups.flatMap(group => group?.hooks || []);
    return handlers.some(handler => owned(handler, commands));
  });
}
