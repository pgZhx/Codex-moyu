import { loadConfig, CONFIG_PATH, DATA_DIR, validateSite } from '../src/config.mjs';
import { ensureController, request, recentEvents, shutdownController } from '../src/local.mjs';
import { install, uninstall, installations } from '../src/installer.mjs';
import { preflight } from '../src/portable.mjs';
import { setEnabled, switchStatus, pauseNow, snooze, editSites } from '../src/switch.mjs';
import { openPanel } from '../src/panel.mjs';

const [command = 'help', ...args] = process.argv.slice(2);
const output = value => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
const provider = args.includes('--antigravity') ? 'antigravity' : 'codex';

function requireFlags(...allowed) {
  if (args.some(arg => !allowed.includes(arg)) || new Set(args).size !== args.length) throw new Error('参数无效，请查看 help');
}

function changeSites(sites) {
  const [action, number, value] = args;
  const index = Number(number) - 1;
  if (action === 'add') {
    if (sites.length >= 8) throw new Error('最多支持 8 个网站');
    sites.push(validateSite({ url: number, name: value }));
  } else if (action === 'all') {
    sites.forEach(site => { site.enabled = true; });
  } else {
    if (!Number.isInteger(index) || index < 0 || index >= sites.length) throw new Error('网站序号无效');
    if (action === 'remove') {
      if (sites.length === 1) throw new Error('至少保留一个网站');
      sites.splice(index, 1);
    } else if (action === 'only') sites.forEach((site, i) => { site.enabled = i === index; });
    else if (action === 'enable' || action === 'disable') sites[index].enabled = action === 'enable';
    else if (action === 'move') {
      const destination = Number(value) - 1;
      if (!Number.isInteger(destination) || destination < 0 || destination >= sites.length) throw new Error('目标位置无效');
      sites.splice(destination, 0, sites.splice(index, 1)[0]);
    } else throw new Error('未知 sites 操作');
  }
  return sites;
}

try {
  if (command === 'help' || command === '--help') {
    output(`Codex Moyu · Windows / macOS 桌面摸鱼助手

双击 control.cmd 或 Mac 上的 control.command 管理联动、网站和偏好。
以下命令均在项目目录运行，前缀为 node bin/moyu.mjs。

  control                           打开控制面板
  doctor [--antigravity]            检查对应桌面端、Edge 和安装状态
  install --probe [--antigravity]   只记录本机事件
  install --live [--antigravity]    正式联动，保留原开关状态
  uninstall [--codex|--antigravity] 解除指定应用，默认解除全部接入
  status                            查看两端状态和今日统计
  logs                              最近 25 条活动
  pause                             收起本轮，下次提交任务恢复
  snooze 30                         专注 30 分钟，0 取消，最多 180 分钟
  enable / disable                  打开或关闭联动
  start / stop                      启动或正常停止共享控制器
  reload                            重新读取配置并结束本轮

  sites list                        查看网站
  sites add "完整网址" "名称"       添加一个网站
  sites remove 2                    移除第 2 个网站
  sites only 1 / sites all          只启用第 1 个或启用全部
  sites enable 2 / sites disable 2  启用或停用单站
  sites move 2 1                    把第 2 个网站移到第 1 位

Codex 接入后请通过 /hooks 正常审核。Antigravity 使用桌面版原生事件。
请从已接入的前台窗口提交任务。网站登录与播放器首次播放可能需要手动操作。
本机数据  ${DATA_DIR}
配置文件  ${CONFIG_PATH}`);
  } else if (command === 'control') {
    requireFlags();
    output(await openPanel());
  } else if (command === 'doctor') {
    requireFlags('--antigravity');
    output({ ...await preflight(provider), installations: await installations(), status: await switchStatus() });
  } else if (command === 'install') {
    requireFlags('--probe', '--live', '--antigravity');
    if (args.includes('--probe') === args.includes('--live')) throw new Error('请指定 install --probe 或 install --live');
    if (provider === 'antigravity' || process.platform === 'darwin') await preflight(provider);
    output(await install(args.includes('--probe') ? 'probe' : 'live', provider));
    output(provider === 'codex' ? '请在 /hooks 审核本工具的 5 个事件，再新建桌面会话测试。' : '请在 Antigravity 新建桌面对话测试。');
  } else if (command === 'uninstall') {
    requireFlags('--codex', '--antigravity');
    if (args.length > 1) throw new Error('请指定一个应用或省略参数解除全部接入');
    output(await uninstall(args.length ? provider : 'all'));
  } else if (command === 'start') {
    requireFlags(); await ensureController(); output(await switchStatus());
  } else if (command === 'stop') {
    requireFlags(); output({ stopped: await shutdownController() });
  } else if (command === 'status') {
    requireFlags(); output(await switchStatus());
  } else if (command === 'logs') {
    requireFlags(); output(await recentEvents());
  } else if (command === 'pause') {
    requireFlags(); output(await pauseNow());
  } else if (command === 'snooze') {
    if (args.length !== 1 || !/^\d+$/.test(args[0])) throw new Error('用法：snooze 分钟数');
    output(await snooze(Number(args[0])));
  } else if (command === 'reload') {
    requireFlags(); await loadConfig();
    try { await request('/reload', {}); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    output(await switchStatus());
  } else if (['enable', 'disable'].includes(command)) {
    requireFlags(); output(await setEnabled(command === 'enable'));
  } else if (command === 'sites') {
    let sites;
    if (!args.length || args[0] === 'list') sites = (await loadConfig()).sites;
    else {
      const saved = await editSites(changeSites);
      if (saved.status.warning) console.error(saved.status.notice);
      sites = saved.sites;
    }
    output(sites.map((site, i) => ({ index: i + 1, ...site })));
  } else throw new Error('未知命令，请运行 node bin/moyu.mjs help');
} catch (error) {
  console.error(error instanceof SyntaxError ? '请检查本机 JSON 配置的格式。' : error.message);
  process.exitCode = 1;
}
