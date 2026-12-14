import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const CONFIG_PATH = process.env.CODEX_MOYU_CONFIG || path.join(ROOT, 'moyu.config.json');
export const DATA_DIR = process.env.CODEX_MOYU_DATA_DIR || path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'CodexMoyu');
export const EVENTS = ['UserPromptSubmit', 'Stop', 'PermissionRequest', 'Interrupt', 'SessionEnd'];

export async function atomicJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, file);
}

export async function readJson(file) {
  return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
}

export function validateSite(site) {
  if (!site || typeof site.url !== 'string' || site.url.length > 4096) throw new Error('网站地址无效');
  const url = new URL(site.url);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('仅支持不含用户名和密码的 HTTP(S) 网址');
  return { name: String(site.name || url.hostname).slice(0, 100), url: url.href, enabled: site.enabled !== false };
}

export async function loadConfig() {
  const config = await readJson(CONFIG_PATH);
  if (!Array.isArray(config.sites) || config.sites.length < 1 || config.sites.length > 8) throw new Error('请配置 1–8 个网站');
  if (!['probe', 'live'].includes(config.hookMode)) throw new Error('hookMode 必须为 probe 或 live');
  if (typeof config.enabled !== 'boolean' || typeof config.resumePlayback !== 'boolean') throw new Error('enabled 和 resumePlayback 必须为布尔值');
  if (typeof config.browserPath !== 'string' || (config.browserPath && !path.isAbsolute(config.browserPath))) throw new Error('browserPath 必须为空或绝对路径');
  return { ...config, sites: config.sites.map(validateSite) };
}
