// Optional developer tool. Uses the shipped HTML and real line-based Node bridge,
// with WebKit in place of AppKit's WKWebView. Never installs hooks in a real app.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { ROOT, atomicJson, readJson } from '../src/config.mjs';
import { privateRuntime, registerApp } from '../test/fixtures.mjs';

const flags = new Set(process.argv.slice(2));
for (const flag of flags) {
  if (!['--preview', '--dark', '--with-anthropic'].includes(flag)) throw new Error('未知选项 ' + flag);
}
const preview = flags.has('--preview');
const local = path.join(ROOT, '.local');
const tools = path.join(local, 'webkit-tools');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(tools, 'browsers');
const require = createRequire(path.join(tools, 'package.json'));
let webkit;
try {
  ({ webkit } = require('playwright'));
} catch {
  throw new Error('预览工具未安装。请按 dev/README.md 准备 Playwright 和 WebKit。');
}

async function markup() {
  // Same assets as MoyuMac.swift, with no network or local font installation.
  const encode = async file => (await readFile(path.join(ROOT, file))).toString('base64');
  let css = '';
  const fonts = [
    ['MoyuSerif-Regular.ttf', 'Moyu Serif', '100 549'],
    ['MoyuSerif-Bold.ttf', 'Moyu Serif', '550 900'],
  ];
  if (flags.has('--with-anthropic')) fonts.push(['AnthropicSerif.ttf', 'Moyu Anthropic', '300 800']);
  for (const [file, family, weight] of fonts) {
    const bytes = await encode('fonts/' + file);
    css += `@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;` +
      `src:url(data:font/ttf;base64,${bytes}) format('truetype')}\n`;
  }
  for (const [file, name] of [['fish.png','poster'], ['tide.png','day'], ['tide-night.png','night'],
    ['studio.png','silk'], ['studio-night.png','dusk']]) {
    css += `:root{--${name}:url(data:image/png;base64,${await encode('art/' + file)})}`;
  }
  const template = await readFile(path.join(ROOT, 'scripts/MacPanel.html'), 'utf8');
  return template.replace('/*BUNDLED_FONTS*/', css).replace('/*SWIM_PNG*/', await encode('art/swim.png'))
    .replace('/*INITIAL_APPEARANCE*/', preview ? 'system' : 'light');
}

async function run() {
  const html = await markup();
  await mkdir(local, { recursive: true });
  const base = await realpath(local);
  const dir = await mkdtemp(path.join(base, 'webkit-preview-'));
  const work = path.join(dir, 'fixture');
  await mkdir(work);
  const setup = await privateRuntime(work);
  await atomicJson(setup.config, {
    enabled: true, hookMode: 'live', antigravityHookMode: 'live', browserPath: '', resumePlayback: true,
    sites: [
      { name: '抖音', url: 'https://www.douyin.com/', enabled: true },
      { name: '哔哩哔哩', url: 'https://www.bilibili.com/', enabled: true },
      { name: '小红书', url: 'https://www.xiaohongshu.com/', enabled: false },
    ],
  });
  async function registerSampleApps() {
    for (const name of ['codex', 'antigravity']) await registerApp(setup, name);
  }
  if (preview) await registerSampleApps();
  const errors = [];
  let browser, child, lines;
  try {
    browser = await webkit.launch({ headless: !preview });
    const page = await browser.newPage({
      viewport: { width: 928, height: 630 }, locale: 'zh-CN',
      colorScheme: flags.has('--dark') ? 'dark' : 'light',
      reducedMotion: preview ? 'no-preference' : 'reduce',
    });
    await page.context().setOffline(true);
    page.setDefaultTimeout(9000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => { if (/^https?:/i.test(req.url())) errors.push('Unexpected network request'); });

    child = spawn(process.execPath, [path.join(setup.root, 'bin', 'panel.mjs'), 'serve'], {
      cwd: setup.root, env: setup.env, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    });
    const allowed = new Set(['status', 'appearance', 'settings', 'save', 'enable', 'disable', 'pause', 'snooze', 'activity']);
    const reply = line => page.evaluate(data => window.moyuReceive(data), Buffer.from(line).toString('base64'));
    lines = createInterface({ input: child.stdout });
    // Keep all responses in request order, even if a periodic refresh is in
    // flight when a preview-only action is declined.
    const responses = lines[Symbol.asyncIterator]();
    let queue = Promise.resolve();
    await page.exposeFunction('toPanel', line => {
      const message = JSON.parse(line);
      if (message.panelState) return;
      queue = queue.then(async () => {
        if (!allowed.has(message.action)) {
          return reply(JSON.stringify({ error: '这是隔离预览，无法变更本机应用接入或后台。' }));
        }
        child.stdin.write(JSON.stringify(message) + '\n');
        const response = await responses.next();
        if (response.done) throw new Error('预览消息桥意外退出');
        return reply(response.value);
      }).catch(error => { if (!page.isClosed()) errors.push(error.message); });
      return queue;
    });
    await page.evaluate(() => Object.defineProperty(window, 'webkit', {
      value: { messageHandlers: { moyu: { postMessage: line => window.toPanel(line) } } },
      configurable: true,
    }));
    await page.setContent(html);
    if (preview) {
      await page.evaluate(() => { document.title = 'Codex Moyu · Mac 交互预览 · 演示数据'; });
      console.log('Mac 界面演示使用临时设置。关闭预览窗口即可结束。');
      await page.waitForEvent('close', { timeout: 0 });
    } else {
      console.log('测试目录  ' + dir);
      await exercise(page, setup, registerSampleApps, dir);
      assert.deepEqual(errors, []);
      console.log('PASS  WebKit 面板、离线动效、偏好保存与本机消息桥');
      console.log('截图目录  ' + dir);
    }
  } finally {
    lines?.close();
    child?.stdin.end();
    if (child && child.exitCode == null) {
      await new Promise(resolve => {
        const timer = setTimeout(() => child.kill(), 2500);
        child.once('close', () => { clearTimeout(timer); resolve(); });
      });
    }
    await browser?.close();
    if (path.dirname(dir) === base && path.basename(dir).startsWith('webkit-preview-')) {
      await rm(preview ? dir : work, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

// Use the real pointer path. Configuration writes still go exclusively to
// the isolated fixture and no native desktop applications are controlled.
async function exerciseGlass(page, click, capture) {
  const point = selector => page.locator(selector).first().evaluate(node => {
    const r = node.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  const at = action => '[data-action="' + action + '"]';
  const drag = async (from, to, cancel = false) => {
    const start = await point(from), end = await point(to);
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move(...end, { steps: 9 });
    await page.waitForSelector('.dragging');
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.waitForSelector('.dragging', { state: 'detached' });
    await page.waitForFunction(() => !document.querySelector('main').inert);
  };
  async function aligned(group, active) {
    const delta = await page.locator(group).first().evaluate((box, sel) => {
      const target = box.querySelector(sel)?.getBoundingClientRect();
      const lens = box.querySelector('.runner').getBoundingClientRect();
      return target ? Math.max(Math.abs(target.x - lens.x), Math.abs(target.y - lens.y),
        Math.abs(target.width - lens.width), Math.abs(target.height - lens.height)) : -1;
    }, active);
    assert.ok(delta >= 0 && delta <= 1, group + ' 选中项与玻璃未对齐 ' + delta);
  }
  const settled = () => page.evaluate(() => Promise.allSettled(document.getAnimations().map(a => a.finished)).then(() => true));
  const [x,y] = await point(at('toggle'));
  await page.mouse.move(x-32,y-4);
  await page.waitForFunction(() => !!document.querySelector('.hero .primary').style.getPropertyValue('--px'));
  const first = await page.locator(at('toggle')).evaluate(el => parseFloat(el.style.getPropertyValue('--px')));
  await page.mouse.move(x+26,y-4);
  await page.waitForFunction(start => parseFloat(document.querySelector('.hero .primary').style.getPropertyValue('--px')) > start+40, first);
  await page.mouse.down();
  await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('.hero .primary')).transform).m22 < .96);
  await capture('press');
  await page.mouse.move(312, 10);
  await page.mouse.up();
  await drag('nav '+at('nav:home'), 'nav '+at('nav:apps'), true);
  await settled();
  await aligned('nav', at('nav:home') + '[aria-current=true]');
  await drag('nav '+at('nav:home'), 'nav '+at('nav:prefs'));
  await page.waitForSelector('#page .segment');
  await settled();
  await aligned('nav', at('nav:prefs') + '[aria-current=true]');
  await drag(at('appearance:system'), at('appearance:dark'));
  await settled();
  await aligned('#appearance', at('appearance:dark') + '[aria-pressed=true]');
  await page.locator(at('appearance:dark')).press('ArrowRight');
  await settled();
  await aligned('#appearance', at('appearance:system') + '[aria-pressed=true]');
  assert.equal(await page.locator('#save').isDisabled(), true);
  const [sx,sy] = await point(at('resume'));
  async function switchDrag(to, cancel=false) {
    await page.mouse.move(sx+10,sy);
    await page.mouse.down();
    await page.mouse.move(sx+to,sy,{ steps: 7 });
    await page.waitForSelector('.toggle.dragging');
    assert.equal(await page.locator(at('resume')).getAttribute('aria-checked'),'true');
    if(cancel) {
      await capture('switch-lift');
      await page.keyboard.press('Escape');
    }
    await page.mouse.up();
    await settled();
  }
  await switchDrag(-4,true);
  await switchDrag(-40);
  assert.equal(await page.locator('#save').isDisabled(),true);
  await switchDrag(-11);
  assert.equal(await page.locator(at('resume')).getAttribute('aria-checked'),'false');
  await click('resume');
  assert.equal(await page.locator('#save').isDisabled(),true);
  const all = at('pick:siteMode:all'), random = at('pick:siteMode:random');
  await drag(all, random, true);
  await settled();
  await aligned('#page .segment', all + '[aria-pressed=true]');
  assert.equal(await page.locator('#save').isDisabled(), true);
  await drag(all, random);
  await settled();
  await aligned('#page .segment', random + '[aria-pressed=true]');
  assert.equal(await page.locator('#save').isEnabled(), true);
  await page.locator(random).press('ArrowLeft');
  await settled();
  await aligned('#page .segment', at('pick:siteMode:rotate') + '[aria-pressed=true]');
  await click('motion');
  assert.equal(await page.locator('html').evaluate(el => el.classList.contains('no-motion')), true);
  await click('pick:siteMode:all');
  assert.equal(await page.locator('.runner').evaluateAll(els => els.flatMap(el => el.getAnimations()).length), 0);
  await click('revert');
  await page.waitForSelector('dialog[open]');
  await page.click('#ok');
  await page.waitForSelector('html:not(.no-motion)');
  await click('nav:sites');
  await click('add');
  await settled();
  await capture('dialog');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.dataset.action === 'add');
  await click('nav:home');
  await page.waitForSelector('#fish.live');
}

async function exercise(page, setup, register, dir) {
  const text = value => page.getByText(value, { exact: true }).first().waitFor();
  const ready = () => page.waitForFunction(() => !document.querySelector('main').inert);
  async function click(action) {
    await ready();
    await page.locator(`[data-action="${action}"]`).first().click();
    await ready();
  }
  async function capture(name, fit = false) {
    await ready();
    const [width, height] = await page.locator('#page').evaluate(node => [
      Math.max(document.body.scrollWidth - innerWidth, node.scrollWidth - node.clientWidth),
      node.scrollHeight - node.clientHeight,
    ]);
    assert.ok(width <= 1, name + ' 横向溢出');
    if (fit) assert.ok(height <= 1, name + ' 需要额外滚动');
    await page.screenshot({ path: path.join(dir, name + '.png') });
    if (['clean-sites', 'preferences', 'apps', 'activity', 'dialog'].includes(name)) {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForSelector('html.dark');
      await page.evaluate(() => Promise.allSettled(document.getAnimations().map(a => a.finished)).then(() => true));
      await page.screenshot({ path: path.join(dir, name + '-dark.png') });
      await page.emulateMedia({ colorScheme: 'light' });
      await page.waitForSelector('html:not(.dark)');
    }
  }

  await text('先接入桌面应用');
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const loaded = await page.evaluate(() => [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family));
  assert.ok(loaded.filter(name => name.includes('Moyu Serif')).length >= 2);
  if (flags.has('--with-anthropic')) assert.ok(loaded.some(name => name.includes('Moyu Anthropic')));
  assert.equal(await page.locator('#appearance [aria-pressed="true"]').getAttribute('data-action'), 'appearance:light');
  await click('appearance:system');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForSelector('html:not(.dark)');
  await capture('first-run', true);
  await click('toggle');
  await text('仅诊断');
  await click('nav:home');
  await register();
  await click('refresh');
  await text('联动已开启');
  async function checkAppearance(value, dark) {
    const actual = await page.evaluate(async () => {
      const saved = await call('appearance');
      return [saved.appearance, document.documentElement.classList.contains('dark'),
        document.querySelector('#appearance [aria-pressed="true"]')?.dataset.action];
    });
    assert.deepEqual(actual, [value, dark, 'appearance:' + value]);
  }
  const originalConfig = await readFile(setup.config, 'utf8');
  await capture('light', true);
  await click('appearance:light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await checkAppearance('light', false);
  await click('appearance:dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await checkAppearance('dark', true);
  await click('appearance:system');
  await checkAppearance('system', false);
  assert.equal(await readFile(setup.config, 'utf8'), originalConfig);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForSelector('html.dark');
  await capture('dark', true);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForSelector('html:not(.dark)');

  assert.equal(await page.locator('#film').getAttribute('src'), null);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.bringToFront();
  await page.waitForSelector('#fish.live');
  const poster = await page.locator('#fish').evaluate(canvas => canvas.toDataURL());
  await page.waitForFunction(frame => document.querySelector('#fish')?.toDataURL() !== frame, poster);
  await exerciseGlass(page, click, capture);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('#fish.live', { state: 'detached' });

  await click('toggle');
  await text('联动已关闭');
  await click('toggle');
  await text('联动已开启');
  await click('snooze');
  await text('结束专注');
  await click('snooze');
  await click('nav:sites');
  await capture('clean-sites');
  await click('remove:1');
  assert.equal(await page.locator('.site').count(), 2);
  await click('undo');
  assert.match(await page.locator('.site .name').nth(1).innerText(), /哔哩哔哩/);
  await click('add');
  await page.fill('#url', 'www.douyin.com');
  await page.click('#ok');
  await text('同一网址已经在列表里了。');
  await page.fill('#url', 'example.com/' + 'x'.repeat(160));
  await page.fill('#name', '示例 <音乐> & 播放列表');
  await page.click('#ok');
  await click('up:3');
  await click('site:2');
  await capture('sites');

  await click('nav:prefs');
  await page.locator('[data-field=openDelaySeconds]').fill('8');
  await click('step:openDelaySeconds:1');
  await click('step:maxBreakMinutes:-1');
  assert.equal(await page.locator('[data-field=maxBreakMinutes]').inputValue(), '0');
  await page.locator('[data-field=maxBreakMinutes]').fill('180');
  await click('step:maxBreakMinutes:1');
  assert.equal(await page.locator('[data-field=maxBreakMinutes]').inputValue(), '180');
  await page.locator('[data-field=maxBreakMinutes]').fill('0');
  await click('pick:siteMode:rotate');
  await click('pick:focusMode:never');
  await click('resume');
  await click('motion');
  await capture('preferences', true);
  await click('save');
  await text('已保存，下一轮任务生效。');
  const saved = await readJson(setup.config);
  assert.equal(saved.sites.length, 4);
  assert.equal(saved.sites[2].enabled, false);
  assert.equal(saved.openDelaySeconds, 9);
  assert.equal(saved.siteMode, 'rotate');
  assert.equal(saved.focusMode, 'never');
  assert.equal(saved.resumePlayback, false);
  assert.equal(saved.motionEnabled, false);

  await click('nav:apps');
  await capture('apps');
  await click('check:antigravity');
  await text('这是隔离预览，无法变更本机应用接入或后台。');
  await click('connect:antigravity:live');
  await text('接入 · Antigravity');
  await page.click('#cancel');
  await click('nav:events');
  await capture('activity');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 710, height: 480 });
  for (const key of ['home', 'sites', 'prefs', 'apps']) {
    await click('nav:' + key);
    await capture('compact-' + key, key === 'home');
    if (key === 'home') assert.equal(await page.locator('#fish.live').count(), 0);
  }
}

await run();
