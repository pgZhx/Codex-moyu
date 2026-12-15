import { preflight, reviewHooks, checkRuntime } from '../src/portable.mjs';
import { install, uninstall, installations } from '../src/installer.mjs';
import { CONFIG_PATH, DATA_DIR, PROVIDER_NAMES } from '../src/config.mjs';
import { openPanel } from '../src/panel.mjs';

const [action = 'help', ...args] = process.argv.slice(2);
const ag = args.includes('--antigravity');
const provider = ag ? 'antigravity' : 'codex';
const name = PROVIDER_NAMES[provider];
const mac = process.platform === 'darwin';
const ext = mac ? '.command' : '.cmd';
function flags(...allowed) {
  if (args.some(arg => !allowed.includes(arg)) || new Set(args).size !== args.length) throw new Error('命令参数无效，请查阅 README.md');
}

try {
  if (action === 'check') {
    flags('--antigravity');
    console.log(JSON.stringify({ ...await preflight(provider), installations: await installations() }, null, 2));
    console.log(`${name} 环境检测通过。未修改用户级 Hooks 或系统设置。`);
  } else if (action === 'install') {
    flags('--probe', '--antigravity');
    const environment = await preflight(provider);
    console.log(`环境检测通过  ${environment.codexVersion || environment.antigravityVersion} / Node ${environment.node}`);
    const result = await install(args.includes('--probe') ? 'probe' : 'live', provider);
    console.log(JSON.stringify(result, null, 2));
    if (ag) console.log('已登记 Antigravity 的首次模型调用、提问和停止事件。请新建对话测试，必要时重启应用。');
    else if (mac) console.log('请在 Codex 的 Hooks 设置或 CLI 的 /hooks 审核 Codex Moyu 的 5 个事件，再新建对话。');
    else console.log('下一步双击 review-hooks.cmd，在 /hooks 审核 Codex Moyu 的 5 个事件，再回到桌面端新建会话。');
    if (result.mode === 'probe') console.log('当前为诊断模式。确认收到事件后，请重新接入正式模式。');
    if (!result.enabled) console.log(`保留了原来的关闭状态。准备就绪后，可在 control${ext} 里开启联动。`);
    console.log(`日常使用请双击 control${ext}。安装后请勿移动或删除解压目录。`);
    console.log(`配置文件  ${CONFIG_PATH}\n本机数据  ${DATA_DIR}`);
  } else if (action === 'uninstall') {
    flags('--antigravity', '--codex');
    if (args.length > 1) throw new Error('卸载所有应用请不要指定参数');
    checkRuntime();
    console.log(JSON.stringify(await uninstall(args.length ? provider : 'all'), null, 2));
    console.log('处理完成。其他工具的 Hooks、Codex、Antigravity、Node.js 和浏览器均保留。');
    console.log(`登录资料、备份和日志保留在  ${DATA_DIR}`);
    if (args.length) console.log('如其他桌面应用仍接入本工具，请保留解压目录。');
  } else if (action === 'review') {
    flags();
    process.exitCode = await reviewHooks();
  } else if (action === 'control') {
    flags();
    checkRuntime();
    console.log(JSON.stringify(await openPanel()));
  } else if (action === 'help') {
    console.log(`双击 control${ext} 管理 Codex、Antigravity、网站和联动偏好。`);
    console.log(`install${ext} 接入 Codex，install-antigravity${ext} 接入 Antigravity。两者都可加 --probe 只记录事件。`);
    console.log(mac ? 'check.command 检测本机环境。uninstall.command 解除所有接入。' :
      'check.cmd 检测 Codex，check.cmd --antigravity 检测 Antigravity。uninstall.cmd 解除所有接入。');
  } else throw new Error('未知操作，请使用 control、install、uninstall、check 或 review');
} catch (error) {
  console.error(`操作未完成  ${error.message}`);
  if (action === 'uninstall') console.error('请检查控制器和 Hooks 的实际状态，程序不会强制结束其他应用。');
  process.exitCode = 1;
}
