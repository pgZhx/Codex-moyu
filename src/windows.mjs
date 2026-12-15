import { spawn } from 'node:child_process';
import { readFile, access, mkdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ROOT } from './config.mjs';
import { macWindows } from './macos.mjs';

function execute(executable, args, input = '', timeout = 10000) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('窗口助手运行超时')); }, timeout);
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`窗口助手失败：${(stderr || stdout).trim().slice(0, 500)}`));
      resolve(stdout.replace(/^\uFEFF/, ''));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

let compilation;
async function build() {
  const source = path.join(ROOT, 'scripts', 'WindowHelper.cs');
  const hash = createHash('sha256').update(await readFile(source)).digest('hex').slice(0, 16);
  const directory = path.join(ROOT, '.local', 'native');
  const binary = path.join(directory, `WindowHelper-${hash}.exe`);
  try { await access(binary); return binary; } catch {}
  await mkdir(directory, { recursive: true });
  const compiler = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const temporary = path.join(directory, `${randomUUID()}.exe`);
  try {
    await execute(compiler, ['/nologo', '/target:exe', '/platform:x64', '/reference:System.Web.Extensions.dll', `/out:${temporary}`, source]);
    try { await rename(temporary, binary); }
    catch (error) { await access(binary); await unlink(temporary).catch(() => {}); }
  } catch (error) { await unlink(temporary).catch(() => {}); throw error; }
  return binary;
}

export async function windows(action, window) {
  if (process.platform === 'darwin') return macWindows(action, window);
  compilation ??= build().catch(error => { compilation = null; throw error; });
  const binary = await compilation;
  return JSON.parse(await execute(binary, [action], window ? JSON.stringify(window) : ''));
}
