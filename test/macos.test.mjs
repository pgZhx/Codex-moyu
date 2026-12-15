import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../src/config.mjs';
import { checkRuntime } from '../src/portable.mjs';
import { macAppPaths, macBrowserPath, macCommand, macLauncher, macQuote, parseMacListeners } from '../src/macos.mjs';

test('Mac runtime covers both native CPU families and profile locations', () => {
  for (const arch of ['arm64', 'x64']) checkRuntime('darwin', arch, '22.0.0');
  assert.throws(() => checkRuntime('darwin', 'ia32', '24.0.0'));
  assert.throws(() => checkRuntime('darwin', 'arm64', '20.13.0'));
  assert.deepEqual(macAppPaths('antigravity', '/Users/中文'), [
    '/Applications/Antigravity.app', '/Users/中文/Applications/Antigravity.app',
  ]);
  assert.throws(() => macAppPaths('other'));
  const edge = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
  const chrome = '/Users/me/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const present = file => file === edge || file === chrome;
  assert.deepEqual(macBrowserPath('', '/Users/me', present), { binary: edge, profile: 'edge-profile' });
  assert.deepEqual(macBrowserPath('', '/Users/me', file => file === chrome), { binary: chrome, profile: 'chrome-profile' });
  assert.equal(macBrowserPath('/Users/me/Applications/Google Chrome.app', '/Users/me', present).binary, chrome);
  assert.equal(macBrowserPath(chrome, '/Users/me', present).binary, chrome);
  assert.equal(macBrowserPath('/private/tmp/other', '/Users/me', () => true), null);
  assert.equal(macBrowserPath('/Applications/Microsoft Edge.app', '/Users/me', () => false), null);
});

test('Mac browser listener validation requires only loopback addresses at the requested port', () => {
  assert.deepEqual(parseMacListeners('p111\nn127.0.0.1:19000\nn[::1]:19000\n', 19000), { ok: true, addresses: ['127.0.0.1', '[::1]'] });
  for (const output of ['', 'n*:19000', 'n0.0.0.0:19000', 'n127.0.0.1:19', 'n127.0.0.1:19000\nn*:19000']) {
    assert.equal(parseMacListeners(output, 19000).ok, false);
  }
  for (const port of [0, -1, 65536, 1.2, '42']) assert.throws(() => parseMacListeners('', port));
});

test('Mac launcher requires absolute paths and quotes spaces and apostrophes', () => {
  for (const item of [null, '', 'docs/host', 'C:\\path', '/bad\nname', '/bad\0file']) assert.throws(() => macQuote(item));
  assert.equal(macQuote("/Users/Joe's Folder $a"), "'/Users/Joe'\\''s Folder $a'");
  assert.equal(macCommand('codex', '/Users/测试 1'), "/bin/sh '/Users/测试 1/.local/hook.sh'");
  assert.equal(macCommand('antigravity', '/Users/测试 1'), "/bin/sh '/Users/测试 1/.local/antigravity.sh'");
  assert.throws(() => macLauncher('codex', 'node', '/Users/me'));
});

function shellPath() {
  if (process.env.MOYU_TEST_SH) return process.env.MOYU_TEST_SH;
  if (process.platform !== 'win32') return '/bin/sh';
  try {
    const git = execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim();
    return path.resolve(git, '..', '..', '..', 'usr', 'bin', 'sh.exe');
  } catch { return ''; }
}

const sh = shellPath();
const posixPath = file => file.replace(/^([A-Za-z]):/, (_, letter) => '/' + letter.toLowerCase()).replaceAll('\\', '/');
test('real POSIX shell forwards Mac launch arguments and stdin, including Unicode and quotes', async t => {
  if (!sh || !existsSync(sh)) return t.skip('POSIX shell is unavailable.');
  const temp = await mkdtemp(path.join(os.tmpdir(), "moyu $work's 中文 & (test) "));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await mkdir(path.join(temp, 'bin'));
  await mkdir(path.join(temp, '.local'));
  await writeFile(path.join(temp, 'bin', 'hook.mjs'), 'printf "%s\\n" "$*"\nIFS= read -r line\nprintf "%s\\n" "$line"\n');
  const body = '{"payload":"中文 $HOME"}\n';
  for (const provider of ['codex', 'antigravity']) {
    const root = posixPath(temp);
    const filename = provider === 'codex' ? 'hook.sh' : 'antigravity.sh';
    await writeFile(path.join(temp, '.local', filename), macLauncher(provider, '/bin/sh', root));
    const result = spawnSync(sh, ['-c', macCommand(provider, root)], { input: body, encoding: 'utf8', windowsHide: true, timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.replaceAll('\r\n', '\n'), (provider === 'codex' ? '' : '--antigravity') + '\n' + body);
  }
  for (const name of ['control', 'check', 'install', 'uninstall', 'install-antigravity', 'uninstall-antigravity', 'scripts/portable']) {
    const file = path.join(ROOT, name + (name.startsWith('scripts/') ? '.sh' : '.command'));
    const source = await readFile(file, 'utf8');
    assert.ok(!source.includes('\r'));
    const result = spawnSync(sh, ['-n'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
  }
});

test('the local WebKit panel parses and includes offline fonts, keyboard access and reduced motion', async () => {
  const html = await readFile(path.join(ROOT, 'scripts', 'MacPanel.html'), 'utf8');
  const script = html.match(/<script>([\s\S]+)<\/script>/)[1];
  assert.doesNotThrow(() => new Function(script));
  assert.match(html, /default-src 'none'; font-src data:/);
  assert.match(html, /\/\*BUNDLED_FONTS\*\//);
  assert.match(html, /prefers-reduced-motion/);
  assert.match(html, /event.metaKey/);
  assert.doesNotMatch(html, /<script[^>]+src=|<iframe|<link[^>]+href=/i);
  const native = await readFile(path.join(ROOT, 'scripts', 'MoyuMac.swift'), 'utf8');
  assert.match(native, /message\.frameInfo\.isMainFrame/);
  assert.match(native, /applicationShouldTerminate/);
  for (const file of ['MoyuSerif-Regular.ttf', 'MoyuSerif-Bold.ttf']) {
    assert.ok(native.includes(file));
    const font = await readFile(path.join(ROOT, 'fonts', file));
    assert.equal(font.readUInt32BE(), 0x10000);
    assert.ok(font.length > 10000);
  }
});

test('the Mac and Windows interfaces share warm paper, ink and terracotta with no former teal theme', async () => {
  const read = file => readFile(path.join(ROOT, 'scripts', file), 'utf8');
  for (const files of [['MacPanel.html'], ['PanelTheme.xaml', 'ControlPanel.xaml', 'PanelArt.xaml',
    'PanelSettings.cs', 'PanelApps.cs', 'PanelPalette.cs', 'ControlPanel.cs']]) {
    const all = (await Promise.all(files.map(read))).join('\n').toLowerCase();
    for (const hex of ['#faf9f5', '#302e2a', '#b4502f', '#c46645', '#292724', '#f2efe8', '#e49977', '#54392c']) assert.ok(all.includes(hex), hex);
    assert.doesNotMatch(all, /#(?:143d41|087666|087563|2a5759|9de7cc|656c51|bec8a2|777b65)|--teal/);
    assert.match(all, /anthropic serif/);
  }
});

test('both desktop palettes keep text, buttons, selections and switch handles readable', async () => {
  const source = await readFile(path.join(ROOT, 'scripts', 'PanelPalette.cs'), 'utf8');
  const css = (await readFile(path.join(ROOT, 'scripts', 'MacPanel.html'), 'utf8')).toLowerCase();
  const palette = new Map(Array.from(
    source.matchAll(/\{ "(\w+)",\s+"(#[0-9a-f]{6})", "(#[0-9a-f]{6})" \}/gi),
    ([, key, light, dark]) => [key, [light.toLowerCase(), dark.toLowerCase()]],
  ));
  function luminance(hex) {
    const components = hex.slice(1).match(/../g).map(c => Number.parseInt(c, 16) / 255);
    const [r, g, b] = components.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  for (let mode = 0; mode < 2; ++mode) {
    for (const [key, name] of Object.entries({ Ink: 'ink', Canvas: 'paper', Paper: 'surface', Clay: 'clay',
      Secondary: 'muted', Accent: 'accent', Selection: 'selected', Track: 'track', Detail: 'detail', HeroActive: 'wash' })) {
      assert.ok(css.includes('--' + name + ':' + palette.get(key)[mode]), key);
    }
    for (const [fore, back, minimum = 4.5] of [
      ['Ink', 'Canvas'], ['Secondary', 'Paper'], ['Dim', 'Side'], ['HeroTag', 'HeroActive'],
      ['Accent', 'HeroActive'], ['Accent', 'Paper'], ['Detail', 'HeroActive'], ['OnClay', 'Clay'],
      ['SelectedInk', 'Selection'], ['Success', 'Paper'], ['Alert', 'Paper'],
      ['Track', 'Paper', 3], ['Thumb', 'Track', 3], ['Thumb', 'Clay', 3],
    ]) {
      const [darker, lighter] = [fore, back].map(key => luminance(palette.get(key)[mode])).sort((a,b) => a-b);
      const ratio = (lighter + 0.05) / (darker + 0.05);
      assert.ok(ratio >= minimum, `${fore} over ${back} in palette ${mode}: ${ratio}`);
    }
  }
});
