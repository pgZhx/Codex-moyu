import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionState, sanitizeEvent } from '../src/state.mjs';

const event = (name, session = 'one', turn = 'a', time = 1) => ({ event: name, session, turn, time });

test('only submit starts playback; stop ends the matching turn', () => {
  const state = new SessionState();
  assert.equal(state.apply(event('UserPromptSubmit')), true);
  assert.equal(state.working, true);
  state.apply(event('Stop'));
  assert.equal(state.working, false);
  assert.equal(state.current.phase, 'idle');
});

test('approval pauses and duplicate submit cannot resume the same turn', () => {
  const state = new SessionState();
  state.apply(event('UserPromptSubmit'));
  state.apply(event('PermissionRequest'));
  assert.equal(state.current.phase, 'waiting');
  assert.equal(state.apply(event('UserPromptSubmit')), false);
  assert.equal(state.working, false);
  state.apply(event('UserPromptSubmit', 'one', 'b', 2));
  assert.equal(state.working, true);
});

test('other sessions and stale turns do not steal the bound session', () => {
  const state = new SessionState();
  state.apply(event('UserPromptSubmit'));
  assert.equal(state.apply(event('UserPromptSubmit', 'two')), false);
  assert.equal(state.apply(event('Stop', 'two')), false);
  state.apply(event('UserPromptSubmit', 'one', 'b', 3));
  assert.equal(state.apply(event('Stop', 'one', 'a', 4)), false);
  assert.equal(state.working, true);
  assert.equal(state.apply(event('UserPromptSubmit', 'one', 'old', 2)), false);
});

test('a stop delivered before submit prevents a late popup', () => {
  const state = new SessionState();
  state.apply(event('Stop', 'one', 'a', 2));
  assert.equal(state.apply(event('UserPromptSubmit', 'one', 'a', 1)), false);
  assert.equal(Boolean(state.working), false);
});

test('interrupt and session end clean up; a new idle session can bind', () => {
  const state = new SessionState();
  state.apply(event('UserPromptSubmit'));
  state.apply(event('Interrupt'));
  assert.equal(state.working, false);
  state.apply(event('UserPromptSubmit', 'two', 'b', 2));
  assert.equal(state.current.session, 'two');
  state.apply(event('SessionEnd', 'two', null, 3));
  assert.equal(state.current.phase, 'idle');
});

test('disabled state never starts a window', () => {
  const state = new SessionState();
  state.enabled = false;
  assert.equal(state.apply(event('UserPromptSubmit')), false);
});

test('terminal state rejects duplicate stop and late approval without changing revision', () => {
  const state = new SessionState();
  state.apply(event('UserPromptSubmit'));
  state.apply(event('Stop', 'one', 'a', 3));
  const revision = state.revision;
  assert.equal(state.apply(event('Stop', 'one', 'a', 4)), false);
  assert.equal(state.apply(event('PermissionRequest', 'one', 'a', 2)), false);
  assert.equal(state.apply(event('SessionEnd', 'one', null, 5)), false);
  assert.equal(state.revision, revision);
  assert.equal(state.current.phase, 'idle');
});

test('pause preserves idle; disable and reload can release the old binding', () => {
  const state = new SessionState();
  state.apply(event('UserPromptSubmit'));
  state.apply(event('Stop'));
  state.pause();
  assert.equal(state.current.phase, 'idle');
  state.apply(event('UserPromptSubmit', 'two', 'b', 2));
  state.enabled = false;
  state.release();
  state.enabled = true;
  assert.equal(state.apply(event('UserPromptSubmit', 'two', 'b', 3)), false);
  assert.equal(state.apply(event('UserPromptSubmit', 'three', 'c', 4)), true);
});

test('resumed sessions may end again but an old session-end cannot stop a newer turn', () => {
  const state = new SessionState();
  state.apply(event('UserPromptSubmit'));
  state.apply(event('SessionEnd', 'one', null, 2));
  state.apply(event('UserPromptSubmit', 'one', 'b', 3));
  assert.equal(state.apply(event('SessionEnd', 'one', null, 2)), false);
  assert.equal(state.working, true);
  assert.equal(state.apply(event('SessionEnd', 'one', null, 4)), true);
  assert.equal(state.working, false);
});

test('hook payload never retains prompts, transcripts or tool inputs', () => {
  const sanitized = sanitizeEvent({ hook_event_name: 'Stop', session_id: 'one', turn_id: 'a', prompt: 'SECRET', transcript_path: 'PRIVATE', last_assistant_message: 'PRIVATE', tool_input: 'SECRET' }, 12);
  assert.deepEqual(sanitized, { event: 'Stop', session: 'one', turn: 'a', time: 12 });
  assert.throws(() => sanitizeEvent({ hook_event_name: 'SubagentStop', session_id: 'one', turn_id: 'a' }));
  assert.throws(() => sanitizeEvent({ hook_event_name: 'Stop', session_id: 'one' }));
  assert.equal(sanitizeEvent({ hook_event_name: 'SessionEnd', session_id: 'one' }).turn, null);
});
