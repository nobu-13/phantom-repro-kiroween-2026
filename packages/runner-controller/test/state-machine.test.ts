// B2-P1b: the closed run state machine equals design.md §7.1 exactly (HD-B2P-17: table unchanged).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOWED_TRANSITIONS, INITIAL_RUN_STATE, RUN_STATES, TERMINAL_RUN_STATES, isAllowedTransition, isRunState } from '../src/index.ts';

// Literal copy of design.md §7.1 "許される遷移".
const DESIGN_TABLE: Record<string, string[]> = {
  preflight: ['materializing', 'failed', 'cancelling'],
  materializing: ['ready', 'failed', 'cancelling'],
  ready: ['starting', 'cancelling'],
  starting: ['running', 'failed', 'cancelling'],
  running: ['collecting', 'cancelling'],
  collecting: ['starting', 'completed', 'failed', 'cancelling'],
  completed: ['cleaning'],
  failed: ['cleaning'],
  cancelling: ['cancelled'],
  cancelled: ['cleaning'],
  cleaning: ['cleaned', 'recovery_required'],
  cleaned: [],
  recovery_required: ['cleaned'],
};

test('B2-P1b the 13 states and their transitions are exactly the design table', () => {
  assert.equal(RUN_STATES.length, 13);
  assert.deepEqual([...RUN_STATES].sort(), Object.keys(DESIGN_TABLE).sort());
  for (const s of RUN_STATES) assert.deepEqual([...ALLOWED_TRANSITIONS[s]], DESIGN_TABLE[s], s);
  assert.equal(INITIAL_RUN_STATE, 'preflight');
  assert.deepEqual([...TERMINAL_RUN_STATES], ['cleaned']);
  assert.ok(Object.isFrozen(ALLOWED_TRANSITIONS) && Object.isFrozen(ALLOWED_TRANSITIONS.collecting));
});

test('B2-P1b every pair outside the table is rejected (169 pairs enumerated)', () => {
  let allowed = 0;
  for (const from of RUN_STATES)
    for (const to of RUN_STATES) {
      const expected = (DESIGN_TABLE[from] as string[]).includes(to);
      assert.equal(isAllowedTransition(from, to), expected, `${from} -> ${to}`);
      if (expected) allowed += 1;
    }
  assert.equal(allowed, 24);
  // Self-loops, skipping cleaning, leaving cleaned, and cancelling a finished run are not allowed.
  for (const [from, to] of [['running', 'running'], ['completed', 'cleaned'], ['failed', 'cleaned'], ['cleaned', 'preflight'], ['completed', 'cancelling'], ['running', 'failed'], ['ready', 'running'], ['cancelling', 'cleaning']])
    assert.equal(isAllowedTransition(from, to), false, `${from} -> ${to}`);
});

test('B2-P1b unknown or malformed states are rejected', () => {
  for (const v of ['CANCELLED', 'timeout', 'Preflight', '', null, undefined, 1, {}]) {
    assert.equal(isRunState(v), false);
    assert.equal(isAllowedTransition(v, 'failed'), false);
    assert.equal(isAllowedTransition('preflight', v), false);
  }
});
