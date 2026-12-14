import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { ROOT, loadConfig } from '../src/config.mjs';
import { Browser } from '../src/browser.mjs';
import { windows } from '../src/windows.mjs';

const config = await loadConfig();
const site = config.sites.find(item => item.enabled);
if (!site) throw new Error('请先启用一个网站');
const directory = path.join(ROOT, '.local', `site-smoke-${Date.now()}`);
await mkdir(directory, { recursive: true });
const browser = new Browser({ ...config, sites: [site] }, directory);
const codex = (await windows('Discover')).windows[0];
try {
  await browser.prepareSites();
  await browser.show();
  const targetId = browser.siteTargets.get(site.url);
  const deadline = Date.now() + 20000;
  let media = [];
  while (Date.now() < deadline) {
    const result = await browser.cdp.send('Runtime.evaluate', { expression: 'Array.from(document.querySelectorAll("video,audio"), m => ({paused:m.paused,readyState:m.readyState,currentTime:m.currentTime,visible:m.getBoundingClientRect().height > 100}))', returnByValue: true }, browser.targets.get(targetId));
    media = result.result.value || [];
    if (media.some(item => item.readyState >= 2 && item.currentTime > 2 && item.visible)) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const screenshot = await browser.cdp.send('Page.captureScreenshot', { format: 'png' }, browser.targets.get(targetId));
  await writeFile(path.join(directory, 'preview.png'), Buffer.from(screenshot.data, 'base64'));
  await browser.hide();
  const paused = await browser.cdp.send('Runtime.evaluate', { expression: 'Array.from(document.querySelectorAll("video,audio"), m => m.paused)', returnByValue: true }, browser.targets.get(targetId));
  const nativeWindows = await browser.ownedWindows();
  const result = {
    site: site.name,
    mediaBeforePause: media,
    visiblePlaybackVerified: media.some(item => item.visible && !item.paused && item.currentTime > 2),
    allObservedMediaPaused: media.length > 0 && paused.result.value?.every(Boolean),
    allOwnedWindowsMinimized: nativeWindows.length > 0 && nativeWindows.every(window => window.isMinimized),
    focus: codex ? await windows('Focus', codex) : null,
    screenshot: path.join(directory, 'preview.png'),
  };
  await writeFile(path.join(directory, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally { await browser.closeOwnedBrowser(); }
