import { loadConfig, modeFor, preferences, settingsPatch, updateConfig, PROVIDER_NAMES } from './config.mjs';
import { installations } from './installer.mjs';
import { packageVersion, dailySummary, request, ensureController, shutdownController } from './local.mjs';
import { setTimeout as delay } from 'node:timers/promises';

async function writable() {
  const apps = await installations();
  if (Object.values(apps).some(app => app.current === false)) throw new Error('此目录不是当前安装副本，请从原安装目录打开面板');
  return apps;
}

function summarize(config, apps, controller, today, warning = '') {
  const foreign = Object.values(apps).some(app => app.current === false);
  const sources = Object.entries(apps).filter(([, app]) => app.recorded && app.current !== false);
  const installed = sources.length > 0;
  const usable = sources.filter(([, app]) => app.complete);
  const repair = installed && !usable.length;
  const probe = installed ? !repair && !usable.some(([name]) => modeFor(config, name) === 'live') : config.hookMode === 'probe';
  const activeSites = config.sites.filter(site => site.enabled);
  const snoozeUntil = config.snoozeUntil > Date.now() ? config.snoozeUntil : 0;
  const phase = controller?.phase || 'idle';
  const stage = controller?.stage || phase;
  const different = controller?.running && controller.version !== packageVersion();
  const controllerUpdate = different && installed && !foreign
    ? phase === 'idle' && controller.settled ? 'ready' : 'busy'
    : null;
  const source = PROVIDER_NAMES[controller?.provider] || '助手';
  const notes = [];
  if (foreign) notes.push('此目录不是当前安装副本，请从原安装目录打开面板。');
  else if (!installed) notes.push('尚未安装 Hooks，请在「应用接入」选择一个桌面端。');
  const issues = sources.filter(([, app]) => app.issue);
  for (const [key, app] of issues) {
    const why = {
      disabled: '已在应用内停用本工具，请先在该应用中启用。',
      launcher: '启动器缺失，请在「应用接入」修复。',
      events: '事件登记不完整，请在「应用接入」修复。',
      unreadable: '无法读取 hooks.json，请检查文件格式和权限。',
    };
    notes.push(PROVIDER_NAMES[key] + ' ' + why[app.issue]);
  }
  if (probe) notes.push('诊断模式只记录事件，不会弹窗。');
  if (warning) notes.push(warning);
  else if (controller?.lastError) notes.push('后台报告异常，请手动检查专用窗口，并查看最近活动。');
  else if (controller?.enabled !== undefined && controller.enabled !== config.enabled) notes.push('设置还没有同步到后台，请重试。');
  else if (!config.enabled && controller && !controller.settled) notes.push('已关闭后续联动，正在收起专用窗口。');
  else if (controller?.browserWarnings?.length) notes.push('部分网页操作未确认，请检查专用窗口的播放状态。');
  else if (!activeSites.length) notes.push('请到「休息网站」启用至少一个网站。');
  else if (!config.enabled) notes.push(controller ? '专用窗口已暂停并收起。开启后从下一轮生效。' : '提交任务时不会打开网站。开启后从下一轮生效。');
  else if (snoozeUntil) notes.push('专注结束后，下一次提交任务会恢复联动。');
  else if (installed && !probe && !repair) {
    if (stage === 'delay') notes.push(`${source} 正在工作。任务提前结束或切走窗口，本轮就跳过。`);
    else if (stage === 'opening') notes.push('正在准备专用浏览器窗口，随时可以收起。');
    else if (stage === 'returning') notes.push('正在暂停媒体并收起专用窗口。');
    else if (phase === 'working') notes.push(`${source} 正在工作，任务结束后会收起专用窗口。`);
    else if (phase === 'waiting') notes.push(`${source} 正在等待你操作。本轮不会再次弹窗。`);
    else if (controller?.reason === 'switched_app' || controller?.reason === 'not_foreground') notes.push('上次提交时应用不在前台或已切出，已跳过本轮。');
    else if (controller?.reason === 'time_limit') notes.push('上次休息已到上限，下一轮会自动恢复。');
    else if (controller?.focus?.ok === false) notes.push('系统未允许自动回焦，请手动切回发起任务的应用。');
    else notes.push('已开启，从下一次提交 Prompt 生效，关闭面板也能联动。');
  }
  return {
    enabled: config.enabled, installed, foreign, mode: repair ? 'repair' : probe ? 'probe' : 'live',
    apps: Object.fromEntries(Object.entries(apps).map(([name, app]) => [name, { ...app, mode: modeFor(config, name) }])),
    appVersion: packageVersion(), controllerVersion: controller?.version || null, controllerUpdate,
    running: Boolean(controller), phase, stage, provider: controller?.provider || null,
    delaySince: controller?.delaySince || 0, openAt: controller?.openAt || 0,
    playingSince: controller?.playingSince || 0, limitAt: controller?.limitAt || 0,
    snoozeUntil, today, siteCount: activeSites.length, siteMode: config.siteMode, openDelaySeconds: config.openDelaySeconds,
    motionEnabled: config.motionEnabled, maxBreakMinutes: config.maxBreakMinutes, resumePlayback: config.resumePlayback, focusMode: config.focusMode,
    warning: Boolean(warning || issues.length || foreign || controller?.lastError || controller?.browserWarnings?.length),
    notice: notes.join('\n'), error: null,
  };
}

export async function switchStatus() {
  const [config, apps, today, connection] = await Promise.all([
    loadConfig(), installations(), dailySummary(),
    request('/status', undefined, 900).then(controller => ({ controller })).catch(error => ({
      warning: error.code === 'ENOENT' ? '' : '无法连接后台，请检查日志或手动关闭专用窗口。',
    })),
  ]);
  return summarize(config, apps, connection.controller, today, connection.warning);
}

async function sync(config, apps, action = 'reload', preferencesOnly = false) {
  const today = await dailySummary();
  let controller;
  try {
    // A running 0.3 controller does not understand sources or timers. Retire it
    // on an explicit change only. The next hook starts the current controller.
    const prior = await request('/status', undefined, 1000);
    if (prior.running && !prior.protocol) {
      await shutdownController(17000);
      return summarize(config, apps, null, today);
    }
    await request('/' + action, { preferencesOnly }, 2000);
    const deadline = Date.now() + 15000;
    do {
      controller = await request('/status', undefined, 1000);
      if (preferencesOnly || (controller.enabled === config.enabled && controller.settled)) return summarize(config, apps, controller, today);
      await delay(100);
    } while (Date.now() < deadline);
    return summarize(config, apps, controller, today, '后台尚未确认完成操作，请检查专用窗口。');
  } catch (error) {
    if (error.code === 'ENOENT') return summarize(config, apps, null, today, action === 'pause' ? '后台未运行，请手动检查已有的专用窗口。' : '');
    return summarize(config, apps, null, today, (action === 'pause' ? '' : '设置已保存，但') + '无法通知后台，请手动检查专用窗口。');
  }
}

// Explicit user action only. Do not touch settings, registrations or an
// active break, even if a new task arrived after the confirmation dialog.
export async function updateController() {
  const apps = await writable();
  const config = await loadConfig();
  const prior = await request('/status', undefined, 1500);
  const status = summarize(config, apps, prior, await dailySummary());
  if (!status.controllerUpdate) return status;
  if (status.controllerUpdate !== 'ready' || !Number.isSafeInteger(prior.pid)) {
    throw new Error('本轮任务未结束，请稍后重试');
  }
  await shutdownController(17000, { idlePid: prior.pid });
  const next = await ensureController(5000);
  if (next.version !== packageVersion()) throw new Error('后台版本未确认，请重新打开面板检查');
  return switchStatus();
}

export async function setEnabled(enabled) {
  if (typeof enabled !== 'boolean') throw new Error('开关状态必须为布尔值');
  const apps = await writable();
  const config = await updateConfig(current => ({ enabled, ...(current.snoozeUntil ? { snoozeUntil: 0 } : {}) }));
  return sync(config, apps);
}

export async function snooze(minutes) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 180) throw new Error('专注时长应为 0–180 分钟的整数');
  const apps = await writable();
  const config = await updateConfig(current => {
    if (!current.enabled && minutes) throw new Error('联动已关闭，无需开始专注');
    return { snoozeUntil: minutes ? Date.now() + minutes * 60000 : 0 };
  });
  return sync(config, apps);
}

export async function pauseNow() {
  const apps = await writable();
  return sync(await loadConfig(), apps, 'pause');
}

export async function savePreferences(input) {
  const apps = await writable();
  const config = await updateConfig(current => settingsPatch(current, input));
  return { ...preferences(config), status: await sync(config, apps, 'reload', true) };
}

export async function editSites(edit) {
  const apps = await writable();
  const config = await updateConfig(current => {
    const sites = edit(current.sites);
    if (!sites.some(site => site.enabled)) throw new Error('请至少启用一个网站');
    return { sites };
  });
  return { sites: config.sites, status: await sync(config, apps, 'reload', true) };
}
