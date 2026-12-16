import { createInterface } from 'node:readline';
import { panelAppearance } from '../src/panel.mjs';
import { loadConfig, preferences, PROVIDERS } from '../src/config.mjs';
import { switchStatus, updateController, setEnabled, snooze, pauseNow, savePreferences } from '../src/switch.mjs';
import { install, uninstall } from '../src/installer.mjs';
import { recentEvents } from '../src/local.mjs';
import { preflight } from '../src/portable.mjs';

async function execute({ action, data }) {
  switch (action) {
    case 'status': return switchStatus();
    case 'appearance': return panelAppearance(data);
    case 'update-controller': return updateController();
    case 'enable': case 'disable': return setEnabled(action === 'enable');
    case 'pause': return pauseNow();
    case 'snooze': return snooze(data?.minutes);
    case 'settings': return preferences(await loadConfig());
    case 'save': return savePreferences(data);
    case 'activity': return { events: (await recentEvents()).reverse() };
    case 'connect': case 'disconnect': case 'check': {
      const provider = data?.provider;
      if (!PROVIDERS.includes(provider)) throw new Error('请选择应用');
      if (action === 'disconnect') await uninstall(provider);
      else {
        const env = await preflight(provider);
        if (action === 'check') return { version: env.antigravityVersion || env.codexVersion, desktopRunning: env.desktopRunning };
        await install(data.mode, provider);
      }
      return switchStatus();
    }
    default: throw new Error('未知面板操作');
  }
}

async function reply(line) {
  let result;
  try {
    if (Buffer.byteLength(line) > 256 * 1024) throw new Error('面板请求过大');
    result = await execute(JSON.parse(line));
  } catch (error) {
    result = { error: error instanceof SyntaxError ? '本机 JSON 无效，请检查配置文件的逗号和引号。' : error.message };
  }
  process.stdout.write(JSON.stringify(result) + '\n');
  return !result.error;
}

const [action, ...extra] = process.argv.slice(2);
if (action === 'serve' && !extra.length) {
  // Private stdio only. Reuse a single child for the lifetime of the panel.
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
  for await (const line of lines) await reply(line);
} else {
  const ok = await reply(JSON.stringify({ action: extra.length ? null : action }));
  process.exitCode = ok ? 0 : 1;
}
