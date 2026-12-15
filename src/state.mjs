import { EVENTS, PROVIDERS } from './config.mjs';

function identifier(value, required = true) {
  if (typeof value === 'string' && value.length <= 256 && value.trim() && !/[\x00-\x1f\x7f]/.test(value)) return value;
  if (required) throw new Error('Hook 缺少有效的会话或回合标识');
  return null;
}

// Only this allowlist crosses the controller boundary. Prompts, tool data and paths stay out.
export function sanitizeEvent(input, now = Date.now()) {
  const provider = input?.provider ?? 'codex';
  if (!input || !PROVIDERS.includes(provider) || !EVENTS.includes(input.hook_event_name)) throw new Error('未知 Hook 事件');
  const turnRequired = provider === 'antigravity' ? input.hook_event_name === 'UserPromptSubmit' : input.hook_event_name !== 'SessionEnd';
  return {
    ...(provider === 'codex' ? {} : { provider }),
    event: input.hook_event_name, session: identifier(input.session_id),
    turn: identifier(input.turn_id, turnRequired), time: now,
  };
}

// Native Antigravity hooks use camelCase. PreInvocation runs for *each* model
// call. Only the first call starts a break. Stop is scoped to the conversation.
export function normalizeHook(input, provider = 'codex', now = Date.now()) {
  if (provider === 'codex') return sanitizeEvent({ ...input, provider }, now);
  if (provider !== 'antigravity') throw new Error('未知应用');
  const session = identifier(input?.conversationId);
  if (input.rootConversationId && input.rootConversationId !== session) return null;
  if (typeof input.transcriptPath === 'string' && /[\\/]antigravity-cli[\\/]/i.test(input.transcriptPath)) return null;
  const base = { provider, session, turn: null, time: now };
  switch (input.hookEventName) {
    case 'PreInvocation':
      if (input.invocationNum !== 0) return null;
      return { ...base, event: 'UserPromptSubmit', turn: `ag-${now}` };
    case 'PreToolUse':
      return input.toolCall?.name === 'ask_question' ? { ...base, event: 'PermissionRequest' } : null;
    case 'Stop':
      return { ...base, event: input.terminationReason === 'USER_CANCELED' ? 'Interrupt' : 'Stop' };
    default: return null;
  }
}

const scope = event => JSON.stringify([event.provider || 'codex', event.session]);
const turnKey = event => JSON.stringify([event.provider || 'codex', event.session, event.turn]);

function remember(map, key, time) {
  map.delete(key);
  map.set(key, time);
  if (map.size > 512) map.delete(map.keys().next().value);
}

export class SessionState {
  current = null;
  revision = 0;
  ended = new Map();
  boundaries = new Map();
  enabled = true;

  apply(event) {
    const session = scope(event);
    const same = this.current && scope(this.current) === session;
    const key = turnKey(event);
    if (event.event === 'UserPromptSubmit') {
      if (!this.enabled || this.ended.has(key) || event.time <= (this.boundaries.get(session) ?? -1)) return false;
      if (this.current && this.current.phase !== 'idle' && !same) return false;
      if (same && (event.time < this.current.time || this.current.turn === event.turn)) return false;
      if (same && event.provider === 'antigravity' && this.current.phase === 'working') return false;
      if (this.current) remember(this.ended, turnKey(this.current), this.current.time);
      this.current = { ...event, phase: 'working' };
    } else {
      const sessionWide = event.event === 'SessionEnd' || (event.provider === 'antigravity' && !event.turn);
      if (sessionWide) {
        if (same && event.time < this.current.time) return false;
        remember(this.boundaries, session, Math.max(event.time, this.boundaries.get(session) ?? 0));
      } else {
        // An async Stop or approval can arrive before its submit.
        remember(this.ended, key, event.time);
      }
      if (!same || (!sessionWide && this.current.turn !== event.turn)) return false;
      const phase = event.event === 'PermissionRequest' ? 'waiting' : 'idle';
      if (this.current.phase === 'idle' || this.current.phase === phase) return false;
      remember(this.ended, turnKey(this.current), event.time);
      this.current = { ...this.current, phase, time: Math.max(this.current.time, event.time) };
    }
    this.revision++;
    return true;
  }

  pause() {
    if (this.current?.phase === 'working') {
      this.current.phase = 'waiting';
      remember(this.ended, turnKey(this.current), this.current.time);
    }
    this.revision++;
  }

  release() {
    if (this.current) remember(this.ended, turnKey(this.current), this.current.time);
    this.current = null;
    this.revision++;
  }

  get working() { return this.enabled && this.current?.phase === 'working'; }
}
