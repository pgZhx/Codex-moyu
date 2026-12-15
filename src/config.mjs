import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { atomicJson, readJson, withLock } from './files.mjs';

export { atomicJson, readJson };
export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const CONFIG_PATH = process.env.CODEX_MOYU_CONFIG || path.join(ROOT, 'moyu.config.json');
export const DATA_DIR = process.env.CODEX_MOYU_DATA_DIR || (process.platform === 'darwin'
  ? path.join(os.homedir(), 'Library', 'Application Support', 'CodexMoyu')
  : path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'CodexMoyu'));
export const EVENTS = ['UserPromptSubmit', 'Stop', 'PermissionRequest', 'Interrupt', 'SessionEnd'];
export const PROVIDERS = ['codex', 'antigravity'];
export const PROVIDER_NAMES = { codex: 'Codex', antigravity: 'Antigravity' };
export const DEFAULTS = Object.freeze({
  openDelaySeconds: 5, maxBreakMinutes: 0, siteMode: 'all', focusMode: 'smart', motionEnabled: true, snoozeUntil: 0,
});
export const SITE_LIMIT = 8;

export function modeFor(config, provider) {
  return provider === 'antigravity' ? config.antigravityHookMode ?? 'probe' : config.hookMode;
}

export function validateSite(site) {
  const input = typeof site?.url === 'string' ? site.url.trim() : '';
  if (!/^https?:\/\/[^/\s\\]/i.test(input) || input.length > 4096 || /[\x00-\x1f\x7f\\]/.test(input)) {
    throw new Error('请输入以 https:// 或 http:// 开头的完整网址');
  }
  let url;
  try { url = new URL(input); } catch { throw new Error('网址无效，请检查域名和端口'); }
  if (url.username || url.password) throw new Error('网址中不能含有用户名或密码');
  if (url.href.length > 4096) throw new Error('网址过长，最多 4096 个字符');
  if (site.name != null && typeof site.name !== 'string') throw new Error('网站名称必须是文本');
  const name = site.name?.trim() || url.hostname.slice(0, 100);
  if (name.length > 100 || /[\x00-\x1f\x7f]/.test(name)) throw new Error('网站名称请使用 100 个字符以内的单行文本');
  if (site.enabled !== undefined && typeof site.enabled !== 'boolean') throw new Error('网站开关必须为布尔值');
  return { name, url: url.href, enabled: site.enabled !== false };
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${label}应为 ${min}–${max} 的整数`);
}

export function validateConfig(input) {
  const config = { ...DEFAULTS, ...input };
  if (!Array.isArray(config.sites) || config.sites.length < 1 || config.sites.length > SITE_LIMIT) throw new Error('请配置 1–8 个网站');
  const sites = config.sites.map((site, i) => {
    try { return validateSite(site); } catch (error) { throw new Error(`第 ${i + 1} 个网站：${error.message}`); }
  });
  if (new Set(sites.map(site => site.url)).size !== sites.length) throw new Error('网站地址重复，请修改后重试');
  if (!['probe', 'live'].includes(config.hookMode)) throw new Error('hookMode 必须为 probe 或 live');
  if (config.antigravityHookMode !== undefined && !['probe', 'live'].includes(config.antigravityHookMode)) throw new Error('antigravityHookMode 必须为 probe 或 live');
  if (typeof config.enabled !== 'boolean' || typeof config.resumePlayback !== 'boolean') throw new Error('enabled 和 resumePlayback 必须为布尔值');
  if (typeof config.motionEnabled !== 'boolean') throw new Error('界面动效必须是开关值');
  if (typeof config.browserPath !== 'string' || (config.browserPath && !path.isAbsolute(config.browserPath))) throw new Error('browserPath 必须为空或绝对路径');
  if (!['all', 'rotate', 'random'].includes(config.siteMode)) throw new Error('请选择全部打开、依次轮换或随机打开');
  if (!['smart', 'always', 'never'].includes(config.focusMode)) throw new Error('请选择智能回焦、总是返回或不主动回焦');
  integer(config.openDelaySeconds, 0, 300, '打开延迟（秒）');
  integer(config.maxBreakMinutes, 0, 180, '单次休息上限（分钟）');
  integer(config.snoozeUntil, 0, 8640000000000000, '暂停截止时间');
  return { ...config, sites };
}

export async function loadConfig() {
  return validateConfig(await readJson(CONFIG_PATH));
}

// Preserve fields from older/newer releases and avoid persisting implicit defaults on a toggle.
export async function updateConfig(change) {
  return withLock(CONFIG_PATH + '.lock', async () => {
    const original = await readJson(CONFIG_PATH);
    const patch = await change(validateConfig(original));
    const next = { ...original, ...patch };
    const validated = validateConfig(next);
    if (JSON.stringify(next) !== JSON.stringify(original)) await atomicJson(CONFIG_PATH, next);
    return validated;
  });
}

export function preferences(config) {
  const { sites, siteMode, openDelaySeconds, maxBreakMinutes, resumePlayback, focusMode, motionEnabled } = config;
  const settings = { sites, siteMode, openDelaySeconds, maxBreakMinutes, resumePlayback, focusMode, motionEnabled };
  const revision = createHash('sha256').update(JSON.stringify(settings)).digest('hex');
  return { settings, revision };
}

export function settingsPatch(config, input) {
  const before = preferences(config);
  if (input?.revision !== before.revision) throw new Error('设置已在其他地方修改。请重新载入后再编辑，当前修改尚未写入。');
  const keys = Object.keys(before.settings);
  if (!input.settings || Object.keys(input.settings).length !== keys.length || keys.some(key => !Object.hasOwn(input.settings, key))) {
    throw new Error('设置字段不完整，请重新打开面板');
  }
  const next = validateConfig({ ...config, ...input.settings });
  if (!next.sites.some(site => site.enabled)) throw new Error('请至少启用一个网站，或通过总开关暂停联动');
  return preferences(next).settings;
}
