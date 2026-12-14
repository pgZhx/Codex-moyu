import { EVENTS } from './config.mjs';

export function sanitizeEvent(input, now = Date.now()) {
  if (!input || !EVENTS.includes(input.hook_event_name)) throw new Error('未知 Hook 事件');
  const string = (value, required) => {
    if (typeof value !== 'string' || value.length > 256 || !value.length) {
      if (required) throw new Error('Hook 缺少有效的会话或回合标识');
      return null;
    }
    return value;
  };
  return {
    event: input.hook_event_name,
    session: string(input.session_id, true),
    turn: string(input.turn_id, input.hook_event_name !== 'SessionEnd'),
    time: now,
  };
}

export class SessionState {
  current = null;
  revision = 0;
  ended = new Map();
  enabled = true;

  apply(event) {
    if (event.event === 'SessionEnd' && this.current?.session === event.session && event.time < this.current.time) return false;
    const turn = event.event === 'SessionEnd' && this.current?.session === event.session ? this.current.turn : event.turn;
    const key = `${event.session}:${turn}`;
    const terminal = ['Stop', 'Interrupt', 'SessionEnd'].includes(event.event);
    if (terminal || event.event === 'PermissionRequest') {
      if (this.ended.get(key)?.terminal) return false;
      this.ended.set(key, { time: event.time, terminal });
      if (this.ended.size > 512) this.ended.delete(this.ended.keys().next().value);
    }
    if (event.event === 'UserPromptSubmit') {
      if (!this.enabled || this.ended.has(key)) return false;
      if (this.current && this.current.phase !== 'idle' && this.current.session !== event.session) return false;
      if (this.current?.session === event.session && event.time < this.current.time) return false;
      if (this.current?.session === event.session && this.current.turn === event.turn) return false;
      this.current = { ...event, phase: 'working' };
      this.revision++;
      return true;
    }
    if (!this.current || this.current.session !== event.session) return false;
    if (event.event !== 'SessionEnd' && this.current.turn !== event.turn) return false;
    const phase = terminal ? 'idle' : 'waiting';
    if (this.current.phase === 'idle' || this.current.phase === phase) return false;
    this.current = { ...this.current, phase, time: Math.max(this.current.time, event.time) };
    this.revision++;
    return true;
  }

  pause() {
    if (this.current?.phase === 'working') this.current.phase = 'waiting';
    this.revision++;
  }

  release() {
    if (this.current) this.ended.set(`${this.current.session}:${this.current.turn}`, { time: Date.now(), terminal: true });
    this.current = null;
    this.revision++;
  }

  get working() { return this.enabled && this.current?.phase === 'working'; }
}
