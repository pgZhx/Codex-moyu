import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, atomicJson } from '../src/config.mjs';
import { compilePanel } from '../src/panel.mjs';
import { hookCommand, writeHookLauncher } from '../src/installer.mjs';
import { mergeHooks, mergeAntigravityHooks } from '../src/registration.mjs';

const run = promisify(execFile);
const base = path.join(ROOT, '.local');
await mkdir(base, { recursive: true });
const dir = await mkdtemp(path.join(base, 'panel-smoke-'));
// Always run the bridge and create launchers inside a private copy, even on an installed checkout.
const fixture = path.join(dir, 'app');
for (const name of ['bin', 'src', 'fonts', 'package.json']) await cp(path.join(ROOT, name), path.join(fixture, name), { recursive: true });
const exe = path.join(dir, 'PanelSmoke.exe');
const config = path.join(dir, 'config.json');
const codex = path.join(dir, 'codex');
const ag = path.join(dir, 'ag');
const input = {
  enabled: false, hookMode: 'live', antigravityHookMode: 'live', browserPath: '', resumePlayback: true,
  sites: [
    { name: '抖音', url: 'https://www.douyin.com/', enabled: true },
    { name: '哔哩哔哩', url: 'https://www.bilibili.com/', enabled: true },
    { name: '小红书', url: 'https://www.xiaohongshu.com/', enabled: false },
  ],
};
await atomicJson(config, input);
for (const [provider, home, merge] of [['codex', codex, mergeHooks], ['antigravity', ag, mergeAntigravityHooks]]) {
  await writeHookLauncher(process.execPath, fixture, provider);
  const command = hookCommand(process.execPath, fixture, provider);
  const hooksFile = path.join(home, 'hooks.json');
  await atomicJson(hooksFile, merge({}, command));
  await atomicJson(path.join(dir, (provider === 'codex' ? '' : 'antigravity-') + 'installation.json'),
    { commands: [command], hooksFile, mode: 'live' });
}
console.log(dir);
try {
  await compilePanel(exe, path.join(ROOT, 'test', 'PanelSmoke.cs'));
  const { stdout } = await run(exe, [process.execPath, path.join(fixture, 'bin', 'panel.mjs'), dir], {
    env: { ...process.env, CODEX_HOME: codex, CODEX_MOYU_ANTIGRAVITY_HOME: ag, CODEX_MOYU_CONFIG: config, CODEX_MOYU_DATA_DIR: dir },
    windowsHide: true, timeout: 45000, encoding: 'utf8',
  });
  console.log(stdout);
} catch (error) {
  console.error(error.stdout, error.stderr);
  process.exitCode = 1;
}
