import { loadConfig } from '../src/config.mjs';
import { sanitizeEvent } from '../src/state.mjs';
import { ensureController, logEvent, request } from '../src/local.mjs';

const receivedAt = Date.now();
try {
  let raw = '';
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 8 * 1024 * 1024) throw new Error('Hook 输入过大');
  }
  const event = sanitizeEvent(JSON.parse(raw.replace(/^\uFEFF/, '')), receivedAt);
  const config = await loadConfig();
  if (config.hookMode === 'probe') {
    await logEvent({ kind: 'probe', ...event });
  } else {
    if (config.enabled) await ensureController();
    if (config.enabled || event.event !== 'UserPromptSubmit') {
      await request('/event', { hook_event_name: event.event, session_id: event.session, turn_id: event.turn, receivedAt });
    }
  }
} catch (error) {
  await logEvent({ kind: 'hook_error', code: error.code || error.name || 'Error' }).catch(() => {});
}
process.stdout.write('{}\n');
