// HD-0036-A WP-1: the Time Guard (reference-probe-time-guard.ts). Dynamic tests over declared readings only: no clock is
// read and no timer is set. Every threshold here is a stated design assumption, not a verified safe value; the result
// never says that the clock is trusted.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_CLOCK_TOLERANCE_MS } from '../src/host-clock.ts';
import { TIME_GUARD_RULES, evaluateTimeGuard, timeGuardPolicyRules, type TimeGuardInput } from '../src/reference-probe-time-guard.ts';

const T0 = 1_800_000_000_000;
const POLICY = { maxUncertaintyMs: 500, maxDriftMs: 250, maxGapMs: 60_000, basis: { kind: 'DESIGN_ASSUMPTION', reference: 'HD-0036-A', verified: false } } as const;
const reading = (over: Record<string, number> = {}) => ({ wallEpochMs: T0, uncertaintyMs: 100, monotonicMs: 5_000, ...over });
const guard = (over: Partial<TimeGuardInput> = {}) => evaluateTimeGuard({ policy: POLICY, reading: reading(), ...over });

test('WP-1 time guard: consistent readings under a stated policy are TIME_OK; the result is a judgement only (provisional thresholds, clock not trusted)', () => {
  const r = guard({ previous: reading({ wallEpochMs: T0 - 1_000, monotonicMs: 4_000 }), highWaterEpochMs: T0 - 10_000, window: { notBeforeEpochMs: T0 - 60_000, notAfterEpochMs: T0 + 60_000 } });
  assert.equal(r.decision, 'TIME_OK', JSON.stringify(r.rules));
  assert.deepEqual([r.earliestEpochMs, r.latestEpochMs], [T0 - 100, T0 + 100]);
  assert.deepEqual([r.thresholdStatus, r.clockTrust, r.clockSource], ['PROVISIONAL_NOT_VERIFIED', 'NOT_PROVEN', 'CALLER_SUPPLIED']);
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.rules));
});

test('WP-1 time guard: no built-in threshold; a policy without a basis, with a measured / verified claim or with bad numbers is refused (fail-closed)', () => {
  assert.deepEqual(guard({ policy: undefined }).rules, ['policy_invalid']);
  for (const [basis, rule] of [
    [undefined, 'policy_basis_invalid'], [{ kind: 'DESIGN_ASSUMPTION', reference: '', verified: false }, 'policy_basis_invalid'],
    [{ kind: 'MEASURED', reference: 'HD-0036-A', verified: false }, 'policy_basis_claims_measurement'], [{ kind: 'DESIGN_ASSUMPTION', reference: 'HD-0036-A', verified: true }, 'policy_basis_claims_measurement'],
    [{ kind: 'GUESS', reference: 'HD-0036-A', verified: false }, 'policy_basis_invalid'],
  ] as const) {
    const r = guard({ policy: { ...POLICY, basis } });
    assert.equal(r.decision, 'REFUSE', rule);
    assert.ok((r.rules as readonly string[]).includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
  }
  for (const bad of [{ maxUncertaintyMs: -1 }, { maxDriftMs: 1.5 }, { maxGapMs: 0 }, { extra: 1 }]) assert.notEqual(timeGuardPolicyRules({ ...POLICY, ...bad }).length, 0, JSON.stringify(bad));
  // The existing 1000 ms tolerance may be named as the basis, but only as an existing tolerance, never as verified.
  const tol = guard({ policy: { ...POLICY, maxUncertaintyMs: HOST_CLOCK_TOLERANCE_MS, basis: { kind: 'EXISTING_TOLERANCE', reference: 'HOST_CLOCK_TOLERANCE_MS', verified: false } } });
  assert.deepEqual([tol.decision, tol.thresholdStatus], ['TIME_OK', 'PROVISIONAL_NOT_VERIFIED']);
});

test('WP-1 time guard: clock anomalies refuse: rollback, behind the high-water mark, monotonic regression, drift (both directions), gap, uncertainty', () => {
  const prev = reading({ wallEpochMs: T0 - 1_000, monotonicMs: 4_000 });
  const cases: [Partial<TimeGuardInput>, string][] = [
    [{ previous: reading({ wallEpochMs: T0 + 1, monotonicMs: 4_000 }) }, 'wall_clock_rollback'],
    [{ highWaterEpochMs: T0 + 101 }, 'wall_clock_behind_high_water'],
    [{ previous: reading({ wallEpochMs: T0 - 1_000, monotonicMs: 6_000 }) }, 'monotonic_regression'],
    // Wall advanced 1000 ms, monotonic 100 ms: a forward jump of 900 > 250 + 100 + 100.
    [{ previous: reading({ wallEpochMs: T0 - 1_000, monotonicMs: 4_900 }) }, 'clock_drift_exceeds_policy'],
    // Wall advanced 1000 ms, monotonic 2000 ms: the wall clock lagged (a suspended or slowed clock).
    [{ previous: reading({ wallEpochMs: T0 - 1_000, monotonicMs: 3_000 }) }, 'clock_drift_exceeds_policy'],
    [{ reading: reading({ monotonicMs: 100_000 }), previous: reading({ wallEpochMs: T0 - 60_001, monotonicMs: 100_000 - 60_001 }) }, 'reading_gap_exceeds_policy'],
    [{ reading: reading({ uncertaintyMs: 501 }) }, 'uncertainty_exceeds_policy'],
  ];
  for (const [over, rule] of cases) {
    const r = guard(over);
    assert.equal(r.decision, 'REFUSE', rule);
    assert.ok((r.rules as readonly string[]).includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
  }
  // Boundaries: exactly the allowed drift, the allowed gap and the mark itself pass.
  assert.equal(guard({ previous: reading({ wallEpochMs: T0 - 1_000, monotonicMs: 5_000 - 1_450 }) }).decision, 'TIME_OK');
  assert.equal(guard({ previous: reading({ wallEpochMs: T0 - 1_000, monotonicMs: 5_000 - 1_451 }) }).decision, 'REFUSE');
  assert.equal(guard({ reading: reading({ monotonicMs: 100_000 }), previous: reading({ wallEpochMs: T0 - 60_000, monotonicMs: 40_000 }) }).decision, 'TIME_OK');
  assert.equal(guard({ highWaterEpochMs: T0 + 100 }).decision, 'TIME_OK');
  assert.equal(guard({ previous: prev }).decision, 'TIME_OK');
});

test('WP-1 time guard: the validity window needs the whole uncertainty interval inside [notBefore, notAfter); malformed inputs refuse', () => {
  assert.equal(guard({ window: { notBeforeEpochMs: T0 - 100, notAfterEpochMs: T0 + 101 } }).decision, 'TIME_OK');
  assert.ok(guard({ window: { notBeforeEpochMs: T0 - 99, notAfterEpochMs: T0 + 1_000 } }).rules.includes('not_yet_valid'));
  assert.ok(guard({ window: { notBeforeEpochMs: T0 - 1_000, notAfterEpochMs: T0 + 100 } }).rules.includes('expired'));
  for (const w of [{ notBeforeEpochMs: T0, notAfterEpochMs: T0 }, { notBeforeEpochMs: T0 }, { notBeforeEpochMs: -1, notAfterEpochMs: T0 }]) assert.ok(guard({ window: w }).rules.includes('window_invalid'));
  assert.deepEqual(guard({ reading: undefined }).rules, ['reading_absent']);
  for (const r of [{}, { ...reading(), extra: 1 }, reading({ wallEpochMs: 0 }), reading({ uncertaintyMs: -1 }), reading({ monotonicMs: 1.5 }), 'now', null])
    assert.ok(guard({ reading: r }).rules.includes('reading_invalid'), JSON.stringify(r));
  assert.ok(guard({ previous: { wallEpochMs: T0 } }).rules.includes('previous_reading_invalid'));
  assert.ok(guard({ highWaterEpochMs: 'x' }).rules.includes('high_water_invalid'));
  assert.equal(guard({ reading: {} }).earliestEpochMs, undefined);
  assert.equal(evaluateTimeGuard(undefined as never).decision, 'REFUSE');
  assert.equal(new Set(TIME_GUARD_RULES).size, TIME_GUARD_RULES.length);
});
