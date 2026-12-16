// Non-invasive on-device check. Does not install hooks, send a prompt, focus an
// app or launch a browser. A native helper may be built in the local cache.
import { access, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { ROOT, loadConfig } from '../src/config.mjs';
import { findEdge } from '../src/browser.mjs';
import { checkRuntime } from '../src/portable.mjs';
import { macBinary, macEnvironment, macWindows } from '../src/macos.mjs';
import { installations } from '../src/installer.mjs';

async function checkLocalPort() {
  const server = createServer(socket => socket.end());
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const status = await macWindows('InspectPort', { port: server.address().port });
    if (!status.ok) throw new Error('系统没有确认本机端口，请检查 /usr/sbin/lsof。');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('请在 Mac 上运行 check.command。Windows 请使用 check.cmd。');
  checkRuntime();
  console.log(`✓  Node.js ${process.versions.node}  ·  ${process.arch}`);
  await macBinary();
  console.log('✓  Swift、AppKit 和 WebKit 本机助手可用');
  await checkLocalPort();
  console.log('✓  仅在本机访问的临时端口已验证并关闭');
  for (const name of ['fonts/MoyuSerif-Regular.ttf', 'fonts/MoyuSerif-Bold.ttf', 'bin/panel.mjs', 'art/fish.png', 'art/swim.png', 'art/tide.png', 'art/tide-night.png', 'art/studio.png', 'art/studio-night.png']) {
    await access(path.join(ROOT, name));
  }
  const template = await readFile(path.join(ROOT, 'scripts/MacPanel.html'), 'utf8');
  if (!template.includes('/*BUNDLED_FONTS*/') || !template.includes('/*SWIM_PNG*/')) throw new Error('面板文件不完整，请重新解压。');
  const config = await loadConfig();
  const browser = await findEdge(config.browserPath);
  console.log('✓  界面、动画、字体和设置可读取  ·  浏览器  ' + path.basename(browser));
  const apps = await installations();
  let supported = 0;
  for (const provider of ['codex', 'antigravity']) {
    const name = provider === 'codex' ? 'Codex' : 'Antigravity';
    try {
      const info = await macEnvironment(provider);
      const count = apps[provider];
      console.log(`✓  ${name} ${info[provider + 'Version']}  ·  ${info.desktopRunning ? '已打开' : '未运行'}  ·  已登记 ${count.registered}/${count.total} 个事件`);
      supported++;
    } catch (error) { console.log('–  ' + name + '  ' + error.message); }
  }
  if (!supported) throw new Error('至少需要一个可用的桌面应用。');
  console.log('基础检查通过。尚未验证实际弹窗和回焦。可用 control.command 打开面板，按需接入后新建对话测试。');
}

try { await main(); }
catch (error) { console.error('检查未完成  ' + error.message); process.exitCode = 1; }
