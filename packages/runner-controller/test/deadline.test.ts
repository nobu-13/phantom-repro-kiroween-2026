// B2P-ACC-08: Run Deadline with a fake monotonic clock (integers passed in; nothing reads a clock or waits).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEADLINE_DECISIONS, decideCleanupOutcome, decideRunDeadline, type DeadlineCheckpoint } from '../src/index.ts';
import { SYNTHETIC_TRIAL_BOUND_MS, policyWith, syntheticPolicy } from './support/fixtures.ts';

const RUN_START = 1_000_000;
const BUDGET = 7_200_000;
const DEADLINE = RUN_START + BUDGET;
const FINAL_CLEANUP = 60_000;
// Latest start that still fits one trial and the final cleanup before the deadline.
const LAST_START = DEADLINE - SYNTHETIC_TRIAL_BOUND_MS - FINAL_CLEANUP;

const at = (checkpoint: DeadlineCheckpoint, nowMs: number, extra: Record<string, number> = {}) =>
  decideRunDeadline({ policy: syntheticPolicy(), checkpoint, runStartMs: RUN_START, nowMs, ...extra });

test('B2P-ACC-08 BEFORE_TRIAL: start only while now + trialBound + finalCleanup <= runDeadline', () => {
  assert.equal(at('BEFORE_TRIAL', RUN_START).decision, 'START_TRIAL');
  assert.equal(at('BEFORE_TRIAL', LAST_START).decision, 'START_TRIAL');
  assert.equal(at('BEFORE_TRIAL', LAST_START + 1).decision, 'DO_NOT_START');
  assert.equal(at('BEFORE_TRIAL', DEADLINE).decision, 'DO_NOT_START');
  assert.equal(at('BEFORE_TRIAL', DEADLINE + 10_000).decision, 'DO_NOT_START');
  const decision = at('BEFORE_TRIAL', RUN_START);
  assert.ok(decision.decision !== 'DEADLINE_INPUT_INVALID' && decision.runDeadlineMs === DEADLINE);
});

test('B2P-ACC-08 trial boundary: a sequence of trials stops starting exactly when the next would not fit', () => {
  let now = RUN_START;
  let started = 0;
  for (;;) {
    const d = at('BEFORE_TRIAL', now, started === 0 ? {} : { previousNowMs: now - SYNTHETIC_TRIAL_BOUND_MS });
    if (d.decision !== 'START_TRIAL') {
      assert.equal(d.decision, 'DO_NOT_START');
      break;
    }
    started += 1;
    now += SYNTHETIC_TRIAL_BOUND_MS;
  }
  assert.equal(started, Math.floor((BUDGET - FINAL_CLEANUP) / SYNTHETIC_TRIAL_BOUND_MS));
});

test('B2P-ACC-08 DURING_TARGET: CONTINUE before the deadline, STOP_RUNNING_TARGET at and after it', () => {
  assert.equal(at('DURING_TARGET', DEADLINE - 1).decision, 'CONTINUE');
  for (const now of [DEADLINE, DEADLINE + 1, DEADLINE + 3_600_000]) {
    const d = at('DURING_TARGET', now);
    assert.equal(d.decision, 'STOP_RUNNING_TARGET');
    if (d.decision === 'STOP_RUNNING_TARGET') assert.equal(d.stopProcedureBoundMs, 1000 + 2000 + 7000);
  }
});

test('B2P-ACC-08 BEFORE_TRANSITION: no new work at or after the deadline', () => {
  assert.equal(at('BEFORE_TRANSITION', DEADLINE - 1).decision, 'CONTINUE');
  assert.equal(at('BEFORE_TRANSITION', DEADLINE).decision, 'DO_NOT_START');
});

test('B2P-ACC-08 fake clocks fail closed: regression, before run start, non-integer, non-finite, overflow', () => {
  const invalid = (extra: Record<string, unknown>, now: unknown = RUN_START + 10) =>
    decideRunDeadline({ policy: syntheticPolicy(), checkpoint: 'BEFORE_TRIAL', runStartMs: RUN_START, nowMs: now as number, ...extra });
  const rule = (d: ReturnType<typeof decideRunDeadline>) => (d.decision === 'DEADLINE_INPUT_INVALID' ? d.rule : d.decision);
  assert.equal(rule(invalid({ previousNowMs: RUN_START + 11 })), 'clock_regression');
  assert.equal(rule(invalid({}, RUN_START - 1)), 'clock_before_run_start');
  assert.equal(rule(invalid({ previousNowMs: RUN_START - 1 })), 'clock_before_run_start');
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, 2 ** 53, '5'])
    assert.equal(rule(invalid({}, bad)), 'clock_value_invalid', String(bad));
  assert.equal(rule(invalid({ wallElapsedMs: Number.NaN })), 'clock_value_invalid');
  assert.equal(
    rule(decideRunDeadline({ policy: syntheticPolicy(), checkpoint: 'BEFORE_TRIAL', runStartMs: Number.MAX_SAFE_INTEGER - 5, nowMs: Number.MAX_SAFE_INTEGER - 5 })),
    'deadline_overflow',
  );
  assert.equal(rule(decideRunDeadline({ policy: syntheticPolicy(), checkpoint: 'LATER' as DeadlineCheckpoint, runStartMs: RUN_START, nowMs: RUN_START })), 'unknown_checkpoint');
});

test('B2P-ACC-08 an invalid policy cannot drive a deadline decision', () => {
  for (const policy of [null, {}, policyWith((p) => (p.time.runBudgetMs = Number.NaN)), policyWith((p) => (p.time.graceMs = 5000))]) {
    const d = decideRunDeadline({ policy, checkpoint: 'BEFORE_TRIAL', runStartMs: RUN_START, nowMs: RUN_START });
    assert.equal(d.decision, 'DEADLINE_INPUT_INVALID');
  }
});

test('B2P-ACC-08 host suspend: wall and monotonic elapsed disagreeing beyond the threshold mark timing VERIFY_ERROR', () => {
  const ok = at('DURING_TARGET', RUN_START + 10_000, { wallElapsedMs: 10_000 + 5000 });
  assert.ok(ok.decision === 'CONTINUE' && ok.timingRecord === 'OK');
  const suspended = at('DURING_TARGET', RUN_START + 10_000, { wallElapsedMs: 10_000 + 5001 });
  assert.ok(suspended.decision === 'CONTINUE' && suspended.timingRecord === 'VERIFY_ERROR');
  const noWall = at('DURING_TARGET', RUN_START + 10_000);
  assert.ok(noWall.decision === 'CONTINUE' && noWall.timingRecord === 'OK');
});

test('B2P-ACC-08 CANCELLED is never a deadline output', () => {
  assert.ok(!(DEADLINE_DECISIONS as readonly string[]).includes('CANCELLED'));
  const outputs = new Set<string>();
  for (const checkpoint of ['BEFORE_TRIAL', 'BEFORE_TRANSITION', 'DURING_TARGET'] as const)
    for (const now of [RUN_START, LAST_START, LAST_START + 1, DEADLINE - 1, DEADLINE, DEADLINE + 1, RUN_START - 1])
      outputs.add(at(checkpoint, now).decision);
  for (const o of outputs) {
    assert.ok((DEADLINE_DECISIONS as readonly string[]).includes(o));
    assert.notEqual(o, 'CANCELLED');
  }
});

test('B2P-ACC-08 cleanup: cleaned only with confirmed VM deletion and ledger reconciliation', () => {
  assert.equal(decideCleanupOutcome({ vmDeleteVerified: true, ledgerReconciled: true }), 'cleaned');
  for (const facts of [
    { vmDeleteVerified: false, ledgerReconciled: true },
    { vmDeleteVerified: true, ledgerReconciled: false },
    { vmDeleteVerified: 'true', ledgerReconciled: true },
    { vmDeleteVerified: true },
    {},
    null,
    undefined,
  ])
    assert.equal(decideCleanupOutcome(facts), 'recovery_required');
});

test('B2P-ACC-08 the deadline budget comes from the policy (a smaller budget stops earlier)', () => {
  const small = policyWith((p) => (p.time.runBudgetMs = SYNTHETIC_TRIAL_BOUND_MS + FINAL_CLEANUP));
  assert.equal(decideRunDeadline({ policy: small, checkpoint: 'BEFORE_TRIAL', runStartMs: 0, nowMs: 0 }).decision, 'START_TRIAL');
  assert.equal(decideRunDeadline({ policy: small, checkpoint: 'BEFORE_TRIAL', runStartMs: 0, nowMs: 1 }).decision, 'DO_NOT_START');
});
