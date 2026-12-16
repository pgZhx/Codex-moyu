// Developer-only check. The sample works without a running Node bridge.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, unlink, rmdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../src/config.mjs';
import { buildDemo } from './export-demo.mjs';

const local = path.join(ROOT, '.local'), tools = path.join(local, 'webkit-tools');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(tools, 'browsers');
const require = createRequire(path.join(tools, 'package.json'));
const { webkit, chromium } = require('playwright');
const edge = process.argv.includes('--edge');
const sample = await buildDemo();
assert.equal(sample.match(/data:font\/ttf;base64,/g)?.length, 2);
assert.ok(sample.includes('SIL OPEN FONT LICENSE'));
assert.ok(!sample.includes('window.webkit?.messageHandlers') && !sample.includes('/*PANEL_JSON*/'));
for (const weight of ['Regular', 'Bold']) {
  const face = await readFile(path.join(ROOT, 'fonts', 'MoyuSerif-' + weight + '.ttf'));
  assert.ok(sample.includes(face.toString('base64')));
}
await mkdir(local, { recursive: true });
const dir = await mkdtemp(path.join(local, 'sample-check-'));
const file = path.join(dir, 'Try.html');
let browser;
try {
  await writeFile(file, sample);
  browser = await (edge ? chromium.launch({ channel: 'msedge' }) : webkit.launch());
  const page = await browser.newPage({ viewport: { width: 1240, height: 864 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/i.test(request.url())) errors.push('联网请求'); });
  await page.context().setOffline(true);
  page.setDefaultTimeout(9500);
  await page.goto(pathToFileURL(file).href);
  const frame = page.frameLocator('iframe');
  const button = action => frame.locator('[data-action="' + action + '"]').first();
  const ready = () => frame.locator('#title').filter({ hasText: '联动已开启' }).waitFor();
  await ready();
  assert.equal(await frame.locator('body').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(250, 249, 245)');
  await button('nav:sites').click();
  await button('add').click();
  await frame.locator('#url').fill('example.org');
  await frame.locator('#ok').click();
  await button('save').click();
  await frame.locator('#feedback').filter({ hasText: '已在本页保存' }).waitFor();
  await button('appearance:dark').click();
  await page.waitForSelector('body.dark');
  await button('nav:home').click();
  await ready();
  assert.equal(await frame.locator('.stats button b').textContent(), '3');
  await page.reload();
  await ready();
  assert.equal(await frame.locator('.stats button b').textContent(), '2');
  await button('nav:apps').click();
  await button('check:antigravity').click();
  await frame.locator('#feedback').filter({ hasText: '离线试用' }).waitFor();
  await button('nav:home').click();
  await ready();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector('iframe').width === '710');
  const bounds = await page.locator('iframe').boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 391);
  assert.deepEqual(errors, []);
  console.log('PASS  离线单页、字体清单、演示操作、刷新重置与小窗口', edge ? 'Edge' : 'WebKit');
} finally {
  await browser?.close();
  await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
  await rmdir(dir);
}
