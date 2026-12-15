import { loadConfig, modeFor } from '../src/config.mjs';
import { normalizeHook } from '../src/state.mjs';
import { installationStatus } from '../src/installer.mjs';
import { ensureController, logEvent, request } from '../src/local.mjs';

const receivedAt = Date.now();
const provider = process.argv[2] === '--antigravity' ? 'antigravity' : 'codex';

async function run() {
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 8 * 1024 * 1024) throw new Error('Hook 输入过大');
    chunks.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''));
  const event = normalizeHook(input, provider, receivedAt);
  if (!event) return;
  const config = await loadConfig();
  if (modeFor(config, provider) === 'probe') {
    await logEvent({ kind: 'probe', provider, event: provider === 'antigravity' ? input.hookEventName : event.event });
    return;
  }
  const active = config.enabled && config.snoozeUntil <= receivedAt;
  if (!active && event.event === 'UserPromptSubmit') return;
  // A desktop app may retain old callbacks after uninstall or partial edits.
  // Do not open a browser if the corresponding stop hooks are missing.
  // Still forward terminal events to an existing controller for cleanup.
  const registration = await installationStatus(provider).catch(() => null);
  if (!registration?.complete && event.event === 'UserPromptSubmit') {
    if (registration?.recorded && registration.current) await logEvent({ kind: 'hook_incomplete', provider });
    return;
  }
  const start = active && registration?.complete;
  if (start) await ensureController(1500);
  try {
    await request('/event', {
      provider, hook_event_name: event.event, session_id: event.session, turn_id: event.turn, receivedAt,
    }, 650);
  } catch (error) {
    if (start || error.code !== 'ENOENT') throw error;
  }
}

// SessionEnd and native Antigravity hooks are synchronous. Never wait on Edge or
// print diagnostics to the agent. In particular, {} carries no permission decision.
let replied = false;
function reply() {
  if (replied) return;
  replied = true;
  process.stdout.write('{}\n', () => process.exit(0));
}
const deadline = setTimeout(reply, 2400);
try { await run(); }
catch (error) {
  await logEvent({ kind: 'hook_error', provider, code: error.code || error.name || 'Error' }).catch(() => {});
} finally { clearTimeout(deadline); }
reply();
