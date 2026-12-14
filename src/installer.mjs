import { writeFile, copyFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { ROOT, DATA_DIR, CONFIG_PATH, EVENTS, atomicJson, loadConfig, readJson } from './config.mjs';
import { shutdownController } from './local.mjs';

const manifestFile = path.join(DATA_DIR, 'installation.json');
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

export function hookCommand(nodePath = process.execPath, root = ROOT) {
  for (const value of [nodePath, root]) {
    if (/["\r\n`$%!&|<>()^]/.test(value)) throw new Error('安装路径含不支持的 shell 字符');
  }
  return `cmd.exe /d /c "${path.join(root, '.local', 'hook.cmd')}"`;
}

export async function writeHookLauncher(nodePath = process.execPath, root = ROOT) {
  hookCommand(nodePath, root);
  await mkdir(path.join(root, '.local'), { recursive: true });
  await writeFile(path.join(root, '.local', 'hook.cmd'), `@chcp 65001 >nul\r\n@"${nodePath}" "${path.join(root, 'bin', 'hook.mjs')}"\r\n`, 'utf8');
}

export function removeOwnedHooks(document, commands) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('现有 Hooks 配置必须是 JSON 对象');
  const result = structuredClone(document);
  if (!result.hooks) return result;
  if (typeof result.hooks !== 'object' || Array.isArray(result.hooks)) throw new Error('现有 hooks 字段不是对象');
  for (const [event, groups] of Object.entries(result.hooks)) {
    if (!Array.isArray(groups)) throw new Error(`现有 ${event} Hooks 格式无效`);
    result.hooks[event] = groups.map(group => {
      if (!group || !Array.isArray(group.hooks)) throw new Error(`现有 ${event} Hook 组格式无效`);
      return { ...group, hooks: group.hooks.filter(handler => !commands.includes(handler.command)) };
    }).filter(group => group.hooks.length);
    if (!result.hooks[event].length) delete result.hooks[event];
  }
  return result;
}

export function mergeHooks(document, command, previousCommands = []) {
  const result = removeOwnedHooks(document, [...previousCommands, command]);
  result.hooks ??= {};
  for (const event of EVENTS) {
    result.hooks[event] ??= [];
    result.hooks[event].push({ hooks: [{
      type: 'command', command, commandWindows: command, async: event !== 'SessionEnd',
      timeout: ['Interrupt', 'SessionEnd'].includes(event) ? 3 : 5,
      statusMessage: 'Codex Moyu',
    }] });
  }
  return result;
}

async function existing(file, fallback) {
  try { return await readJson(file); } catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

async function backup(file) {
  try { await access(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const directory = path.join(DATA_DIR, 'backups');
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, `hooks-${Date.now()}-${randomUUID()}.json`);
  await copyFile(file, target);
  return target;
}

export async function install(mode) {
  if (process.platform !== 'win32') throw new Error('当前版本仅支持 Windows');
  if (!['probe', 'live'].includes(mode)) throw new Error('请选择 --probe 或 --live');
  const file = path.join(codexHome(), 'hooks.json');
  const previous = await existing(manifestFile, { commands: [] });
  if (previous.hooksFile && path.resolve(previous.hooksFile) !== path.resolve(file)) throw new Error('CODEX_HOME 已变化，请先使用原路径卸载 Hooks');
  const document = await existing(file, {});
  const command = hookCommand();
  const merged = mergeHooks(document, command, previous.commands);
  const config = await loadConfig();
  await shutdownController();
  await writeHookLauncher();
  const saved = await backup(file);
  await atomicJson(file, merged);
  await atomicJson(manifestFile, { hooksFile: file, commands: [command], backup: saved, mode, installedAt: new Date().toISOString() });
  await atomicJson(CONFIG_PATH, { ...config, enabled: true, hookMode: mode });
  return { hooksFile: file, backup: saved, mode, requiresHookTrust: true };
}

export async function uninstall() {
  const previous = await existing(manifestFile, null);
  if (!previous) return { removed: false, reason: '未找到安装记录，未改动现有 Hooks', controllerStopped: await shutdownController(), profilePreserved: true };
  const document = await existing(previous.hooksFile, {});
  const merged = removeOwnedHooks(document, previous.commands);
  const saved = await backup(previous.hooksFile);
  await atomicJson(previous.hooksFile, merged);
  await atomicJson(manifestFile, { ...previous, commands: [], mode: 'uninstalled' });
  const controllerStopped = await shutdownController();
  return { removed: true, backup: saved, profilePreserved: true, controllerStopped };
}

export async function installationStatus() {
  const previous = await existing(manifestFile, null);
  if (!previous) return { installed: false };
  const document = await existing(previous.hooksFile, {});
  const serialized = JSON.stringify(document);
  return { installed: previous.commands.some(command => serialized.includes(JSON.stringify(command).slice(1, -1))), mode: previous.mode, current: previous.commands.includes(hookCommand()) };
}
