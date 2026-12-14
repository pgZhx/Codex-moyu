import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './config.mjs';

const execute = promisify(execFile);

export async function buildPanel() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('开关面板目前仅支持 Windows x64');
  const source = path.join(ROOT, 'scripts', 'ControlPanel.cs');
  const digest = createHash('sha256').update(await readFile(source)).digest('hex').slice(0, 16);
  const directory = path.join(ROOT, '.local', 'native');
  const binary = path.join(directory, `ControlPanel-${digest}.exe`);
  try { await access(binary); return binary; } catch {}
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `${randomUUID()}.exe`);
  const compiler = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  try {
    await execute(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', '/reference:System.Web.Extensions.dll', '/reference:System.Core.dll', `/out:${temporary}`, source], { windowsHide: true, timeout: 20000 });
    try { await rename(temporary, binary); }
    catch { await access(binary); await unlink(temporary).catch(() => {}); }
    return binary;
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw new Error(`无法编译开关面板，请确认 Windows .NET Framework 4.x 可用：${error.code || 'compiler failed'}`);
  }
}

export async function openPanel() {
  const binary = await buildPanel();
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [], {
      cwd: ROOT, detached: true, stdio: 'ignore',
      env: { ...process.env, CODEX_MOYU_PANEL_NODE: process.execPath, CODEX_MOYU_PANEL_BRIDGE: path.join(ROOT, 'bin', 'panel.mjs') },
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve({ opened: true, pid: child.pid }); });
  });
}
