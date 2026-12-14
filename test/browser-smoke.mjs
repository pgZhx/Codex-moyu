import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { ROOT } from '../src/config.mjs';
import { Browser } from '../src/browser.mjs';
import { windows } from '../src/windows.mjs';

const directory = path.join(ROOT, '.local', `smoke-${Date.now()}`);
await mkdir(directory, { recursive: true });
const fixture = name => `data:text/html;base64,${Buffer.from(`<!doctype html><html><meta charset="utf-8"><title>Codex Moyu local test</title><body style="background:#122133;color:#fff;font:22px system-ui;padding:50px"><h1>Codex Moyu · ${name}</h1><p>Local-only media pause / resume test. No external content.</p><video id="media" muted controls width="600" height="160"></video><script>window.audio = new AudioContext(); const oscillator = audio.createOscillator(); const destination = audio.createMediaStreamDestination(); oscillator.connect(destination); oscillator.start(); media.srcObject = destination.stream; media.play().catch(()=>{});</script></body></html>`).toString('base64')}`;
const sites = [1, 2].map(index => ({ name: `Local ${index}`, url: fixture(String(index)), enabled: true }));
const browser = new Browser({ browserPath: '', resumePlayback: true, sites }, directory);
let report = {};

async function waitFor(check, label, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { const result = await check(); if (result) return result; } catch {}
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  throw new Error(`Timeout: ${label}`);
}

async function evaluate(targetId, expression, userGesture = false) {
  const session = browser.targets.get(targetId);
  const result = await browser.cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture }, session);
  if (result.exceptionDetails) throw new Error('Fixture evaluation failed');
  return result.result.value;
}

try {
  const desktop = await windows('Discover');
  const codex = desktop.windows.find(window => window.isForeground) || desktop.windows[0];
  await browser.prepareSites();
  const targets = sites.map(site => browser.siteTargets.get(site.url));
  for (const target of targets) await waitFor(() => evaluate(target, 'Boolean(window.audio && document.getElementById("media"))'), 'fixture load');
  const binding = await windows('InspectPort', { port: browser.port });
  assert.equal(binding.ok, true);
  report.bindings = binding.addresses;
  await browser.show();
  for (const target of targets) {
    await evaluate(target, 'audio.resume(); media.play().catch(()=>{}); true', true);
    await waitFor(() => evaluate(target, '!media.paused && audio.state === "running"'), 'media playback');
  }
  const screenshot = await browser.cdp.send('Page.captureScreenshot', { format: 'png' }, browser.targets.get(targets[0]));
  await writeFile(path.join(directory, 'preview.png'), Buffer.from(screenshot.data, 'base64'));
  await browser.hide();
  for (const target of targets) {
    assert.deepEqual(await evaluate(target, '({paused:media.paused, audio:audio.state})'), { paused: true, audio: 'suspended' });
    const { bounds } = await browser.cdp.send('Browser.getWindowForTarget', { targetId: target });
    assert.equal(bounds.windowState, 'minimized');
  }
  report.pauseAndMinimize = true;
  await browser.show();
  for (const target of targets) await waitFor(() => evaluate(target, '!media.paused && audio.state === "running"'), 'resume playback');
  report.resume = true;
  browser.config.sites[1].enabled = false;
  await browser.hide();
  await browser.show();
  assert.equal(await evaluate(targets[1], 'media.paused'), true);
  assert.equal((await browser.cdp.send('Browser.getWindowForTarget', { targetId: targets[1] })).bounds.windowState, 'minimized');
  report.disabledSiteStaysHidden = true;
  await browser.cdp.send('Target.closeTarget', { targetId: targets[0] });
  await waitFor(() => !browser.siteTargets.has(sites[0].url), 'closed tab event');
  await browser.prepareSites();
  assert.notEqual(browser.siteTargets.get(sites[0].url), targets[0]);
  report.reopenClosedWindow = true;
  await browser.hide();
  if (codex) {
    report.codexFocus = await windows('Focus', codex);
    report.codexInspection = await windows('Inspect', codex);
  } else report.codexFocus = { ok: false, reason: 'not-running' };
  report.warnings = browser.warnings;
  report.screenshot = path.join(directory, 'preview.png');
  await writeFile(path.join(directory, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.closeOwnedBrowser();
}
