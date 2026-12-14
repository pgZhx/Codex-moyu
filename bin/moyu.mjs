import { loadConfig, CONFIG_PATH, DATA_DIR, atomicJson, validateSite } from '../src/config.mjs';
import { ensureController, request, recentEvents } from '../src/local.mjs';
import { install, uninstall, installationStatus } from '../src/installer.mjs';
import { findEdge } from '../src/browser.mjs';
import { windows } from '../src/windows.mjs';

const [command = 'help', ...args] = process.argv.slice(2);
const output = value => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
const notifyReload = () => request('/reload', {}).catch(() => {});

try {
  if (command === 'help') {
    output(`Codex Moyu — Windows 本机专用 Edge 娱乐窗口

首次使用（不需要管理员权限）：
  npm test                         运行单元测试
  npm run doctor                   检查 Edge、Codex 桌面窗口及配置
  npm run probe                    安装只记录事件的 Hooks；不操作窗口
  node bin/moyu.mjs logs            检查真实桌面回合事件
  node bin/moyu.mjs install --live  验证事件后启用窗口联动

安装后需要在 Codex 审核并信任新增 Hooks，再重启桌面端或新建会话。
若桌面端没有审核入口，使用同版本 Codex CLI 的 /hooks；不要绕过信任。
首次发 Prompt 时请保持 Codex 位于前台，才能绑定正确的桌面窗口。
第一版只跟踪一个会话；其它会话在该会话结束前不会触发切换。

日常控制：
  node bin/moyu.mjs start           启动本机控制器（Hooks 也会自动启动）
  node bin/moyu.mjs status          查看状态，不显示控制令牌
  node bin/moyu.mjs pause           暂停、收起娱乐窗口并切回 Codex
  node bin/moyu.mjs disable         停用联动并暂停窗口
  node bin/moyu.mjs enable          重新启用，下一次新回合生效
  node bin/moyu.mjs stop            停止控制器，窗口保持暂停及最小化
  node bin/moyu.mjs uninstall       仅移除本工具 Hooks，保留其它配置和登录数据

网站配置：
  node bin/moyu.mjs sites list
  node bin/moyu.mjs sites add "完整网址" "名称"
  node bin/moyu.mjs sites remove 2  序号从 1 开始，至少保留一个网站
  node bin/moyu.mjs sites only 1    只启用指定网站
  node bin/moyu.mjs sites all       启用所有网站（最多 8 个）
也可直接编辑 moyu.config.json，再运行 node bin/moyu.mjs reload。
多站点模式会各开一个窗口并统一暂停；站点可能需要首次手动点击播放。

边界：
  所有控制监听只绑定 127.0.0.1，不扫描或控制局域网计算机。
  浏览器仅使用专用用户目录，不读取日常 Edge 登录数据。
  结束、审批、中断时暂停 HTML 音视频及已跟踪的 Web Audio，不冻结进程。
  审批通过后不会立即重新弹窗；下一次提交 Prompt 才恢复。
  焦点恢复受 Windows 限制，失败会记录并闪烁提醒，不永久置顶。
  非标准播放器、跨域框架及站点更新可能影响暂停与续播，需要实测。
  Hooks 或控制器异常退出时可手动关掉专用窗口，不会终止 Codex。

本机数据：${DATA_DIR}
配置：${CONFIG_PATH}`);
  } else if (command === 'doctor') {
    const config = await loadConfig();
    let desktop;
    try { desktop = await windows('Discover'); } catch (error) { desktop = { error: error.message }; }
    output({ platform: process.platform, node: process.version, edge: await findEdge(config.browserPath), config: CONFIG_PATH, data: DATA_DIR, installation: await installationStatus(), mode: config.hookMode, enabledSites: config.sites.filter(site => site.enabled).length, desktop, listenerPolicy: '127.0.0.1 only; authenticated controller; isolated Edge profile' });
  } else if (command === 'install') {
    if (args.length !== 1 || !['--probe', '--live'].includes(args[0])) throw new Error('请指定 install --probe 或 install --live');
    output(await install(args[0].slice(2)));
    await notifyReload();
    output('请在 Codex 中审核并信任新 Hooks；重启桌面端后发送测试 Prompt。不会自动批准权限或修改信任设置。');
  } else if (command === 'uninstall') {
    output(await uninstall());
    await request('/shutdown', {}).catch(() => {});
  } else if (command === 'start') {
    output(await ensureController());
  } else if (command === 'status') {
    try { output(await request('/status')); } catch { output({ running: false, installation: await installationStatus() }); }
  } else if (command === 'logs') {
    output(await recentEvents());
  } else if (['pause', 'stop', 'reload'].includes(command)) {
    output(await request(command === 'stop' ? '/shutdown' : `/${command}`, {}));
  } else if (['enable', 'disable'].includes(command)) {
    const config = await loadConfig();
    config.enabled = command === 'enable';
    await atomicJson(CONFIG_PATH, config);
    await notifyReload();
    output({ enabled: config.enabled });
  } else if (command === 'sites') {
    const config = await loadConfig();
    const action = args[0] || 'list';
    if (action === 'add') {
      if (config.sites.length >= 8) throw new Error('最多支持 8 个网站');
      const site = validateSite({ url: args[1], name: args[2] });
      if (config.sites.some(existing => existing.url === site.url)) throw new Error('该网址已存在');
      config.sites.push(site);
    } else if (['remove', 'only'].includes(action)) {
      const index = Number(args[1]) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= config.sites.length) throw new Error('网站序号无效');
      if (action === 'remove') {
        if (config.sites.length === 1) throw new Error('至少保留一个网站');
        config.sites.splice(index, 1);
      } else config.sites.forEach((site, i) => { site.enabled = i === index; });
    } else if (action === 'all') config.sites.forEach(site => { site.enabled = true; });
    else if (action !== 'list') throw new Error('未知 sites 操作');
    if (action !== 'list') { await atomicJson(CONFIG_PATH, config); await notifyReload(); }
    output(config.sites.map((site, i) => ({ index: i + 1, ...site })));
  } else throw new Error('未知命令，请运行 node bin/moyu.mjs help');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
