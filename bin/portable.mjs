import { preflight, reviewHooks, checkRuntime } from '../src/portable.mjs';
import { install, uninstall } from '../src/installer.mjs';
import { CONFIG_PATH, DATA_DIR } from '../src/config.mjs';
import { openPanel } from '../src/panel.mjs';

const [action = 'help', ...args] = process.argv.slice(2);
try {
  if (action === 'check') {
    if (args.length) throw new Error('check 不接受额外参数');
    console.log(JSON.stringify(await preflight(), null, 2));
    console.log('环境检测通过。没有修改 Codex Hooks、权限模式或 Windows 执行策略。');
  } else if (action === 'install') {
    if (args.some(arg => arg !== '--probe') || args.length > 1) throw new Error('用法：install.cmd [--probe]');
    const environment = await preflight();
    console.log(`环境检测通过：${environment.codexVersion} / Node ${environment.node}`);
    const result = await install(args.includes('--probe') ? 'probe' : 'live');
    console.log(JSON.stringify(result, null, 2));
    console.log('安装完成。下一步双击 review-hooks.cmd，通过 Codex 官方界面审核本工具的 5 个 Hooks。');
    console.log('不会自动信任 Hooks、批准 Agent 权限、登录网站或设置开机启动。');
    console.log('审核后在桌面端新建无项目对话测试，发送 Prompt 时保持 Codex 在前台。');
    console.log('日常开启/关闭：双击 control.cmd，开关状态会保存，关掉面板不会停用联动。');
    console.log(`配置：${CONFIG_PATH}\n本机数据：${DATA_DIR}\n安装后请勿移动或删除解压目录；换位置前先卸载。`);
  } else if (action === 'uninstall') {
    if (args.length) throw new Error('uninstall 不接受额外参数');
    checkRuntime();
    console.log(JSON.stringify(await uninstall(), null, 2));
    console.log('卸载完成：仅移除本工具注册；其他 Hooks、Codex、Node.js 和 Edge 不会卸载。');
    console.log(`登录资料、备份和日志保留在：${DATA_DIR}`);
    console.log('专用 Edge 窗口可能仍在后台，请按需手动关闭。现在可删除本解压目录。');
  } else if (action === 'review') {
    if (args.length) throw new Error('review 不接受额外参数');
    process.exitCode = await reviewHooks();
  } else if (action === 'control') {
    if (args.length) throw new Error('control 不接受额外参数');
    checkRuntime();
    console.log(JSON.stringify(await openPanel()));
  } else if (action === 'help') {
    console.log('双击 control.cmd 打开联动开关；check.cmd 检测环境；install.cmd 安装；review-hooks.cmd 手工审核；uninstall.cmd 卸载。');
    console.log('install.cmd --probe 可只记录事件。详细步骤、隐私说明和故障排查见 README.md。');
  } else throw new Error('未知操作，请使用 control、install、uninstall、check 或 review');
} catch (error) {
  console.error(`操作未完成：${error.message}`);
  if (action === 'uninstall') console.error('若 Hooks 已移除但控制器未确认退出，请手动暂停专用窗口后检查状态；程序不会强制结束其他进程。');
  process.exitCode = 1;
}
