import { cp, realpath } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, atomicJson } from '../src/config.mjs';
import { hookCommand, writeHookLauncher, mergeHooks, mergeAntigravityHooks } from '../src/registration.mjs';

// All real launchers, manifests, hook files and controller processes used by
// these tests point to a private copy, even on an installed development machine.
export async function privateRuntime(directory, { fonts = false } = {}) {
  const root = path.join(await realpath(directory), 'app');
  for (const name of ['bin', 'src', 'package.json', 'scripts/WindowHelper.cs', 'scripts/MoyuMac.swift', ...(fonts ? ['fonts', 'art'] : [])]) {
    await cp(path.join(ROOT, name), path.join(root, name), { recursive: true });
  }
  const config = path.join(directory, 'config.json');
  return {
    directory, root, config,
    env: {
      ...process.env,
      CODEX_HOME: path.join(directory, 'codex'), CODEX_MOYU_ANTIGRAVITY_HOME: path.join(directory, 'ag'),
      CODEX_MOYU_CONFIG: config, CODEX_MOYU_DATA_DIR: directory,
    },
  };
}

export async function registerApp(setup, provider = 'codex', mode = 'live', override) {
  const isCodex = provider === 'codex';
  const home = isCodex ? setup.env.CODEX_HOME : setup.env.CODEX_MOYU_ANTIGRAVITY_HOME;
  const command = override ?? hookCommand(process.execPath, setup.root, provider);
  const hooksFile = path.join(home, 'hooks.json');
  const merge = isCodex ? mergeHooks : mergeAntigravityHooks;
  await writeHookLauncher(process.execPath, setup.root, provider);
  await atomicJson(hooksFile, merge({}, command));
  await atomicJson(path.join(setup.directory, (isCodex ? '' : 'antigravity-') + 'installation.json'),
    { commands: [command], hooksFile, mode });
  return hooksFile;
}
