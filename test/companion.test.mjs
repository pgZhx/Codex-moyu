import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { Companion, selectSites } from '../src/companion.mjs';
import { normalizeHook, SessionState } from '../src/state.mjs';
import { validateConfig } from '../src/config.mjs';

const sites = ['a', 'b', 'c'].map(name => ({ name, url: 'https://' + name + '.example/', enabled: name !== 'b' }));
const base = validateConfig({
  enabled: true, hookMode: 'live', antigravityHookMode: 'live', resumePlayback: true, browserPath: '', sites,
});

function fake(patch = {}) {
  const calls = [], entries = [], timers = new Map();
  let now = 100000, id = 0;
  const clock = {
    setTimeout(fn, ms) { timers.set(++id, { fn, at: now + ms }); return id; },
    clearTimeout(handle) { timers.delete(handle); },
  };
  const env = {
    foreground: true, captured: true, edgeFocused: false, connected: true, returnFromEdge: true,
    prepare: null, calls, entries, timers, config: { ...base, ...patch },
  };
  const browser = {
    get connected() { return env.connected; },
    async prepareSites(current) { calls.push('prepare'); await env.prepare?.(current); },
    async show(current) { assert.ok(current()); calls.push('show'); },
    async setPaused(value) { assert.equal(value, true); calls.push('mute'); },
    async hide() { calls.push('hide'); return { wasForeground: env.returnFromEdge }; },
    async ownsForeground() { return env.edgeFocused; },
  };
  const c = new Companion(env.config, {
    createBrowser() { calls.push('create'); return browser; },
    clock, now: () => now, settle: async () => {},
    record: async item => entries.push(item),
    windows: async (action, target) => {
      calls.push(action);
      if (action.startsWith('Discover')) return { windows: [{
        isForeground: env.captured, application: action === 'DiscoverAntigravity' ? 'antigravity' : 'codex',
      }] };
      if (action === 'Inspect') return { isForeground: env.foreground };
      if (action === 'Focus') { env.focused = target.application; return { ok: true }; }
      throw new Error('unexpected action');
    },
  });
  env.c = c;
  env.browser = browser;
  env.event = (event = 'UserPromptSubmit', turn = 'one', provider = 'codex', session = 's') =>
    c.event({ event, session, turn, provider, time: now });
  env.advance = async ms => {
    await flush();
    const end = now + ms;
    while (true) {
      const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]);
      now = next[1].at;
      await next[1].fn();
      await flush();
    }
    now = end;
    await flush();
  };
  return env;
}

test('short tasks, approval, interruption and session end cancel the countdown without launching or stealing focus', async () => {
  for (const terminal of ['Stop', 'PermissionRequest', 'Interrupt', 'SessionEnd']) {
    const f = fake();
    assert.ok(f.event().accepted);
    await f.advance(4900);
    assert.equal(f.c.status().stage, 'delay');
    assert.ok(f.event(terminal).accepted);
    await f.advance(30000);
    assert.deepEqual(f.calls, ['Discover']);
    assert.equal(f.c.status().settled, true);
    assert.equal(f.timers.size, 0);
  }
});

test('a skipped capture releases the binding, and a late hook cannot reopen it', async () => {
  const f = fake();
  f.captured = false;
  f.event();
  await f.advance(5000);
  assert.equal(f.c.status().reason, 'not_foreground');
  assert.equal(f.event().accepted, false);
  f.captured = true;
  assert.ok(f.event('UserPromptSubmit', 'new', 'antigravity').accepted);
  await f.advance(5000);
  assert.equal(f.c.status().stage, 'playing');
  assert.ok(f.calls.includes('DiscoverAntigravity'));
  assert.equal(f.event('Stop', 'new', 'codex').accepted, false);
  assert.equal(f.c.status().stage, 'playing');
  f.event('Stop', null, 'antigravity');
  await f.c.queue;
  assert.equal(f.focused, 'antigravity');
});

test('switching apps cancels before opening, except a transient owned Edge window', async () => {
  const switched = fake();
  switched.event();
  switched.foreground = false;
  await switched.advance(5000);
  assert.equal(switched.c.status().reason, 'switched_app');
  assert.ok(!switched.calls.includes('create'));
  for (const owned of [false, true]) {
    const f = fake();
    f.prepare = () => { f.foreground = false; f.edgeFocused = owned; f.returnFromEdge = owned; };
    f.event();
    await f.advance(5000);
    assert.equal(f.calls.includes('show'), owned);
    if (!owned) assert.ok(f.calls.includes('hide'));
  }
});

test('a hanging browser preparation can never show a cancelled round', async () => {
  const f = fake({ openDelaySeconds: 0 });
  const pending = Promise.withResolvers();
  f.prepare = () => pending.promise;
  f.event();
  await flush();
  assert.equal(f.c.status().stage, 'opening');
  f.event('Interrupt');
  assert.ok(f.calls.includes('mute'));
  assert.equal(f.c.status().settled, false);
  pending.resolve();
  await f.c.queue;
  assert.equal(f.calls.includes('show'), false);
  assert.equal(f.calls.at(-1), 'Focus');
  assert.equal(f.c.status().settled, true);
});

test('smart focus respects foreground ownership and the two explicit focus options', async () => {
  for (const [focusMode, fromEdge, expected] of [['smart', true, true], ['smart', false, false], ['always', false, true], ['never', true, false]]) {
    const f = fake({ focusMode });
    f.returnFromEdge = fromEdge;
    f.event();
    await f.advance(8000);
    f.event('Stop');
    await f.c.queue;
    assert.equal(f.calls.includes('Focus'), expected);
    assert.ok(f.calls.includes('hide'));
    assert.equal(f.entries.at(-1).durationSeconds, 3);
    assert.equal(f.timers.size, 0);
  }
});

test('break limit starts after show, is not extended by another submit, and manual pause frees the source', async () => {
  const f = fake({ maxBreakMinutes: 1 });
  f.event();
  await f.advance(64000);
  assert.equal(f.c.status().stage, 'playing');
  assert.equal(f.c.status().limitAt, 165000);
  assert.equal(f.c.status().openAt - f.c.status().delaySince, 5000);
  f.c.reload({ ...f.config, maxBreakMinutes: 0, openDelaySeconds: 1 }, true);
  assert.equal(f.c.status().limitAt - f.c.status().playingSince, 60000);
  assert.equal(f.c.status().openAt - f.c.status().delaySince, 5000);
  f.event('UserPromptSubmit', 'follow-up');
  await f.advance(1000);
  assert.equal(f.c.status().reason, 'time_limit');
  assert.equal(f.entries.at(-1).durationSeconds, 60);
  assert.equal(f.event('UserPromptSubmit', 'follow-up').accepted, false);
  assert.equal(f.event('UserPromptSubmit', 'next', 'antigravity').accepted, true);
  f.c.pause();
  assert.equal(f.event('UserPromptSubmit', 'another', 'codex').accepted, true);
  await f.advance(5000);
  assert.equal(f.c.status().stage, 'playing');
  f.connected = false;
  await f.advance(15000);
  assert.equal(f.c.status().reason, 'browser_closed');
  assert.equal(f.timers.size, 0);
});

test('disabled, snoozed and probe providers do not start; snooze expiry never reopens the old task', async () => {
  const f = fake({ snoozeUntil: 110000, antigravityHookMode: 'probe' });
  assert.equal(f.event().accepted, false);
  await f.advance(20000);
  assert.deepEqual(f.calls, []);
  assert.equal(f.event('UserPromptSubmit', 'two', 'antigravity').reason, 'probe_mode');
  f.event('UserPromptSubmit', 'three');
  await f.advance(5000);
  assert.equal(f.c.status().stage, 'playing');
  f.c.reload({ ...f.config, enabled: false });
  await f.c.queue;
  assert.equal(f.event('UserPromptSubmit', 'four').accepted, false);
  assert.equal(f.c.status().phase, 'idle');
});

test('preference-only reload preserves the active break and applies the next rotation on the next task', async () => {
  const f = fake({ siteMode: 'rotate' });
  f.event();
  await f.advance(5000);
  assert.equal(f.browser.config.sites[0].name, 'a');
  f.c.reload({ ...f.config, openDelaySeconds: 0 }, true);
  assert.equal(f.c.status().stage, 'playing');
  assert.ok(!f.calls.includes('hide'));
  f.event('Stop');
  await f.c.queue;
  f.event('UserPromptSubmit', 'next');
  await f.advance(0);
  assert.equal(f.browser.config.sites[0].name, 'c');
  assert.equal(f.c.status().stage, 'playing');
});

test('site selection skips disabled entries, wraps and avoids consecutive random repeats', () => {
  assert.deepEqual(selectSites(base).map(s => s.name), ['a', 'c']);
  for (const siteMode of ['rotate', 'random']) {
    assert.equal(selectSites({ ...base, siteMode }, sites[2].url, () => 0)[0].name, 'a');
    assert.equal(selectSites({ ...base, siteMode }, sites[0].url, () => .99)[0].name, 'c');
  }
});

test('a browser failure remains visible after cleanup and the next session is not blocked', async () => {
  const f = fake();
  f.prepare = () => { throw new Error('internal error with a private path'); };
  f.event();
  await f.advance(5000);
  await f.c.queue;
  assert.match(f.c.status().lastError, /打开专用窗口失败/);
  assert.ok(!JSON.stringify(f.entries).includes('private'));
  assert.equal(f.c.status().phase, 'idle');
  f.prepare = null;
  assert.ok(f.event('UserPromptSubmit', 'new', 'codex', 'another').accepted);
  await f.advance(5000);
  assert.equal(f.c.status().lastError, null);
});

test('a session-end boundary arriving first rejects old events only in its own source', () => {
  const state = new SessionState();
  const input = { session: 'test', event: 'SessionEnd', time: 20, turn: null };
  assert.equal(state.apply(input), false);
  assert.equal(state.apply({ ...input, time: 19, turn: 'late', event: 'UserPromptSubmit' }), false);
  assert.equal(state.apply({ ...input, provider: 'antigravity', time: 19, turn: 'late', event: 'UserPromptSubmit' }), true);
  assert.equal(state.apply({ ...input, event: 'Stop', time: 30 }), false);
  assert.equal(state.working, true);
});

test('native Antigravity events exclude CLI sessions, nested tasks, extra invocations and tool payloads', () => {
  const data = {
    hookEventName: 'PreInvocation', conversationId: 'ag', rootConversationId: 'ag', invocationNum: 0,
    lastUserInput: 'PRIVATE', toolCall: { name: 'ask_question', args: { value: 'PRIVATE' } },
    transcriptPath: 'C:\\Users\\PRIVATE\\.gemini\\antigravity\\brain\\x',
  };
  const normalize = patch => normalizeHook({ ...data, ...patch }, 'antigravity', 44);
  assert.deepEqual(normalize({}), { event: 'UserPromptSubmit', session: 'ag', provider: 'antigravity', turn: 'ag-44', time: 44 });
  for (const patch of [{ rootConversationId: 'other' }, { invocationNum: 1 }, { hookEventName: 'PostInvocation' },
    { transcriptPath: '/home/test/.gemini/antigravity-cli/brain/x' }, { hookEventName: 'PreToolUse', toolCall: { name: 'read_file' } }]) {
    assert.equal(normalize(patch), null);
  }
  assert.equal(normalize({ hookEventName: 'PreToolUse' }).event, 'PermissionRequest');
  assert.equal(normalize({ hookEventName: 'Stop', terminationReason: 'USER_CANCELED' }).event, 'Interrupt');
  assert.equal(normalize({ hookEventName: 'Stop', terminationReason: 'ERROR' }).event, 'Stop');
});
