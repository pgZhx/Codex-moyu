import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, atomicJson } from '../src/config.mjs';
import { compilePanel } from '../src/panel.mjs';
import { privateRuntime, registerApp } from './fixtures.mjs';

const run = promisify(execFile);
const base = path.join(ROOT, '.local');
await mkdir(base, { recursive: true });
const dir = await mkdtemp(path.join(base, 'panel-smoke-'));
const setup = await privateRuntime(dir, { fonts: true });
const exe = path.join(dir, 'PanelSmoke.exe');
const input = {
  enabled: false, hookMode: 'live', antigravityHookMode: 'live', browserPath: '', resumePlayback: true,
  sites: [
    { name: '抖音', url: 'https://www.douyin.com/', enabled: true },
    { name: '哔哩哔哩', url: 'https://www.bilibili.com/', enabled: true },
    { name: '小红书', url: 'https://www.xiaohongshu.com/', enabled: false },
  ],
};
await atomicJson(setup.config, input);
for (const provider of ['codex', 'antigravity']) await registerApp(setup, provider);
console.log(dir);
try {
  await compilePanel(exe, path.join(ROOT, 'test', 'PanelSmoke.cs'));
  const { stdout } = await run(exe, [process.execPath, path.join(setup.root, 'bin', 'panel.mjs'), dir], {
    env: { ...setup.env, CODEX_MOYU_APPEARANCE: 'light' },
    windowsHide: true, timeout: 45000, encoding: 'utf8',
  });
  console.log(stdout);
} catch (error) {
  console.error(error.stdout, error.stderr);
  process.exitCode = 1;
}
