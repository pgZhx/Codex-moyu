import { atomicJson, CONFIG_PATH, loadConfig } from './config.mjs';
import { installationStatus } from './installer.mjs';
import { request } from './local.mjs';

function summarize(config, installation, controller, warning = '') {
  const notes = [];
  if (!installation.installed) notes.push('尚未安装 Hooks，请先运行 install.cmd 并完成正常审核。');
  else if (installation.current === false) notes.push('此目录不是当前安装副本，请从原安装目录打开开关。');
  if (config.hookMode === 'probe') notes.push('当前为诊断模式：只记录事件，不会弹窗。请先完成事件验证再安装 live 模式。');
  if (warning) notes.push(warning);
  else if (controller?.lastError) notes.push('后台报告异常，请查看日志；如视频仍在播放，请手动关闭专用窗口。');
  else if (!config.enabled && controller && !controller.settled) notes.push('已关闭后续联动，正在暂停并收起专用窗口。');
  else if (controller && controller.enabled !== config.enabled) notes.push('后台开关与配置尚未同步，请再次点击开关或重新加载配置。');
  else if (!controller) notes.push(config.enabled ? '下一次提交 Prompt 时启动联动；无需保持面板打开。' : '后续 Prompt 不再弹窗。控制器未运行，已有窗口如仍播放请手动关闭。');
  else if (!config.enabled) notes.push('专用窗口已暂停并收起；正常使用的浏览器不受影响。');
  else if (controller.phase === 'working') notes.push('Codex 正在工作，结束后自动暂停并回到 Codex。');
  else notes.push('已开启，从下一次提交 Prompt 生效，不会立即弹出视频。');
  return {
    enabled: config.enabled,
    installed: installation.installed && installation.current !== false,
    mode: config.hookMode,
    running: Boolean(controller),
    phase: controller?.phase || 'idle',
    notice: notes.join('\n'),
    error: null,
  };
}

export async function switchStatus() {
  const config = await loadConfig();
  const installation = await installationStatus();
  let controller, warning = '';
  try { controller = await request('/status', undefined, 1000); }
  catch (error) { if (error.code !== 'ENOENT') warning = '无法连接后台。开关配置仍保留，但无法确认当前窗口状态；请检查日志或手动关闭专用窗口。'; }
  return summarize(config, installation, controller, warning);
}

export async function setEnabled(enabled) {
  if (typeof enabled !== 'boolean') throw new Error('开关状态必须为布尔值');
  const config = await loadConfig();
  const installation = await installationStatus();
  if (installation.installed && installation.current === false) throw new Error('此目录不是当前安装副本，请从原安装目录打开开关。');
  const updated = { ...config, enabled };
  if (config.enabled !== enabled) await atomicJson(CONFIG_PATH, updated);
  let controller;
  try {
    await request('/reload', {}, 2000);
    const deadline = Date.now() + 15000;
    do {
      controller = await request('/status', undefined, 1000);
      if (controller.enabled === enabled && controller.settled) return summarize(updated, installation, controller);
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    return summarize(updated, installation, controller, '开关已保存，但后台尚未确认完成切换。若视频仍播放，请手动关闭专用窗口并检查日志。');
  } catch (error) {
    if (error.code === 'ENOENT') return summarize(updated, installation, null);
    return summarize(updated, installation, null, '开关已保存，但无法通知后台；后续 Prompt 将读取新设置，已有视频请手动确认暂停。');
  }
}
