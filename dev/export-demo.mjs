// Build a shareable, self-contained UI sample from the same HTML as the Mac app.
// No WebKit install or access to the user's panel bridge is required.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../src/config.mjs';
import { panelMarkup } from './panel-markup.mjs';

async function source(name) {
  return (await readFile(path.join(ROOT, name), 'utf8')).replaceAll('\r\n', '\n');
}

// Stop on template changes instead of silently shipping a partially wired demo.
function insert(text, marker, value) {
  const i = text.indexOf(marker);
  if (i < 0 || text.indexOf(marker, i + marker.length) >= 0) throw new Error('模板标记不唯一或缺失 ' + marker);
  return text.slice(0, i) + value + text.slice(i + marker.length);
}

export async function buildDemo() {
  const { version } = JSON.parse(await source('package.json'));
  if (!/^[0-9A-Za-z.+-]+$/.test(version)) throw new Error('无效的版本号');
  const bridge = insert(await source('dev/demo-bridge.js'), '__VERSION__', version);
  const license = await source('fonts/OFL.txt');
  if (/<\/script/i.test(license)) throw new Error('无效的许可文本');
  let html = await panelMarkup({ initial: 'light' });
  const replace = (marker, value) => { html = insert(html, marker, value); };
  replace('const native = window.webkit?.messageHandlers?.moyu;', bridge);
  replace('  placeLens(menu,slide);',
    "  window.parent.postMessage(document.documentElement.classList.contains('dark')?'moyu:dark':'moyu:light','*');\n  placeLens(menu,slide);");
  replace('  if(!feedbackTimer)feedback();', [
    "  $('#service').textContent='离线试用';",
    "  $('#serviceHint').textContent='仅本次有效';",
    "  $('#version').textContent='v'+state.appVersion+' · 演示数据';",
    '  if(!feedbackTimer)feedback();',
  ].join('\n'));
  replace("  if(action==='check')return act",
    "  if(['connect','disconnect','check'].includes(action))return feedback('离线试用不会检测或更改电脑上的应用。');\n  if(action==='check')return act");
  replace('已保存，下一轮任务生效。', '已在本页保存，刷新后恢复初始状态。');
  replace('设置和活动记录仅保存在本机。', '所有操作仅限这次预览。');
  replace('已开启，从下一轮生效。', '已切换演示状态，实际网站不会打开。');
  replace('<script>', '<script type="text/plain" id="font-license">' + license + '</script>\n<script>');
  const payload = JSON.stringify(html).replaceAll('<', '\\u003c');
  return insert(await source('dev/demo-frame.html'), '/*PANEL_JSON*/', payload);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = path.join(ROOT, '.local', 'preview');
  const html = await buildDemo();
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, 'Try.html');
  await writeFile(file, html);
  console.log(file);
}
