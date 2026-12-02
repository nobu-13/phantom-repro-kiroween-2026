// HD-0036-A WP-1 (WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY): the Time Guard of one Reference Probe run. Pure judgement
// over readings a caller passes in: no clock is read here, no timer is set, nothing is bound to the host. The production
// clock and timer binding is HD-0036-B (reference_probe_trusted_clock_binding and production_run_timer_binding stay
// denied); this module only says whether a set of readings is acceptable under a stated threshold policy.
//
// A reading is a wall-clock epoch time with its uncertainty and a monotonic time of the same observer. The guard
// refuses (fail-closed) when:
//   - a reading, the previous reading or the policy is missing or not well formed (never "assume fine");
//   - the uncertainty is larger than the policy allows;
//   - the wall clock is behind the durable high-water mark or behind the previous reading (rollback);
//   - the monotonic clock went backwards;
//   - the wall-clock advance and the monotonic advance between two readings differ by more than the policy allows
//     (a jump, a suspended host, or a clock set by hand), in either direction;
//   - the gap between two readings is longer than the policy allows (the observer cannot tell what happened);
//   - a validity window is given and the whole uncertainty interval is not inside it.
// The result is a judgement over the inputs only. It never says that the clock is trusted (clockTrust NOT_PROVEN): a
// clock that was wrong before the first reading and stays consistent is not detectable here.
//
// Thresholds have no built-in default. The caller states each threshold with its basis (TimeGuardThresholdBasis). The
// only basis available in this scope is a design assumption or an existing tolerance (for example the 1000 ms
// HOST_CLOCK_TOLERANCE_MS of host-clock.ts, the HP-03-a operator assumption); neither is a measured or a verified safe
// value, so every result carries thresholdStatus PROVISIONAL_NOT_VERIFIED. A basis that claims a measurement is refused
// (no measured clock evidence exists in this scope).

export const TIME_GUARD_DECISIONS = Object.freeze(['TIME_OK', 'REFUSE'] as const);
export type TimeGuardDecision = (typeof TIME_GUARD_DECISIONS)[number];
export const TIME_GUARD_RULES = Object.freeze([
  'policy_invalid', 'policy_basis_invalid', 'policy_basis_claims_measurement',
  'reading_absent', 'reading_invalid', 'uncertainty_exceeds_policy',
  'previous_reading_invalid', 'high_water_invalid', 'wall_clock_behind_high_water', 'wall_clock_rollback', 'monotonic_regression',
  'clock_drift_exceeds_policy', 'reading_gap_exceeds_policy',
  'window_invalid', 'not_yet_valid', 'expired',
] as const);
export type TimeGuardRule = (typeof TIME_GUARD_RULES)[number];

// Where a threshold value comes from. DESIGN_ASSUMPTION / EXISTING_TOLERANCE are the only kinds accepted; reference
// names the record (an HD id or a module constant) and is required.
export interface TimeGuardThresholdBasis {
  readonly kind: 'DESIGN_ASSUMPTION' | 'EXISTING_TOLERANCE';
  readonly reference: string;
  readonly verified: false;
}
export interface TimeGuardPolicy {
  readonly maxUncertaintyMs: number;
  readonly maxDriftMs: number;
  readonly maxGapMs: number;
  readonly basis: TimeGuardThresholdBasis;
}
export interface ClockReading {
  readonly wallEpochMs: number;
  readonly uncertaintyMs: number;
  readonly monotonicMs: number;
}
export interface TimeGuardInput {
  readonly policy: unknown;
  readonly reading: unknown;
  // The previous reading of the same observer (absent for the first reading of a run).
  readonly previous?: unknown;
  // The durable high-water mark of wall-clock time (absent: none recorded yet).
  readonly highWaterEpochMs?: unknown;
  // An optional validity window [notBeforeEpochMs, notAfterEpochMs).
  readonly window?: unknown;
}
export interface TimeGuardResult {
  readonly decision: TimeGuardDecision;
  readonly rules: readonly TimeGuardRule[];
  // The uncertainty interval of the reading (undefined when the reading is not well formed).
  readonly earliestEpochMs: number | undefined;
  readonly latestEpochMs: number | undefined;
  readonly thresholdStatus: 'PROVISIONAL_NOT_VERIFIED';
  readonly clockTrust: 'NOT_PROVEN';
  readonly clockSource: 'CALLER_SUPPLIED';
}

const int = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const nonNeg = (v: unknown): v is number => int(v) && v >= 0;
const pos = (v: unknown): v is number => int(v) && v > 0;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const keysAre = (v: unknown, keys: string) => isRecord(v) && Object.keys(v).sort().join(',') === keys;
const REFERENCE = /^(HD-[0-9]{4}(-[A-Za-z0-9]{1,16})?|[A-Z][A-Z0-9_]{2,63})$/;

export function timeGuardPolicyRules(policy: unknown): readonly TimeGuardRule[] {
  if (!keysAre(policy, 'basis,maxDriftMs,maxGapMs,maxUncertaintyMs')) return Object.freeze(['policy_invalid'] as const);
  const p = policy as Record<string, unknown>;
  const out: TimeGuardRule[] = [];
  if (!nonNeg(p.maxUncertaintyMs) || !nonNeg(p.maxDriftMs) || !pos(p.maxGapMs)) out.push('policy_invalid');
  const b = p.basis;
  if (!keysAre(b, 'kind,reference,verified')) out.push('policy_basis_invalid');
  else {
    const x = b as Record<string, unknown>;
    if (x.kind === 'MEASURED' || x.kind === 'VERIFIED' || x.verified !== false) out.push('policy_basis_claims_measurement');
    else if ((x.kind !== 'DESIGN_ASSUMPTION' && x.kind !== 'EXISTING_TOLERANCE') || typeof x.reference !== 'string' || !REFERENCE.test(x.reference)) out.push('policy_basis_invalid');
  }
  return Object.freeze(out);
}

const readingOk = (r: unknown): r is ClockReading =>
  keysAre(r, 'monotonicMs,uncertaintyMs,wallEpochMs') && pos((r as ClockReading).wallEpochMs) && nonNeg((r as ClockReading).uncertaintyMs) && nonNeg((r as ClockReading).monotonicMs);

export function evaluateTimeGuard(input: TimeGuardInput): TimeGuardResult {
  const rules = new Set<TimeGuardRule>();
  let earliest: number | undefined;
  let latest: number | undefined;
  const policyRules = timeGuardPolicyRules(input?.policy);
  for (const r of policyRules) rules.add(r);
  const policy = policyRules.length === 0 ? (input.policy as TimeGuardPolicy) : undefined;
  const reading = input?.reading;
  if (reading === undefined) rules.add('reading_absent');
  else if (!readingOk(reading)) rules.add('reading_invalid');
  else {
    earliest = reading.wallEpochMs - reading.uncertaintyMs;
    latest = reading.wallEpochMs + reading.uncertaintyMs;
    if (!Number.isSafeInteger(latest) || earliest <= 0) rules.add('reading_invalid');
    if (policy !== undefined && reading.uncertaintyMs > policy.maxUncertaintyMs) rules.add('uncertainty_exceeds_policy');
    const hw = input.highWaterEpochMs;
    if (hw !== undefined) {
      if (!nonNeg(hw)) rules.add('high_water_invalid');
      // The latest possible time must not be before the mark (a reading entirely in the past of the mark is a rollback).
      else if (latest < hw) rules.add('wall_clock_behind_high_water');
    }
    const prev = input.previous;
    if (prev !== undefined) {
      if (!readingOk(prev)) rules.add('previous_reading_invalid');
      else {
        if (reading.wallEpochMs < prev.wallEpochMs) rules.add('wall_clock_rollback');
        if (reading.monotonicMs < prev.monotonicMs) rules.add('monotonic_regression');
        else if (policy !== undefined) {
          const mono = reading.monotonicMs - prev.monotonicMs;
          const wall = reading.wallEpochMs - prev.wallEpochMs;
          // The allowed drift is the policy value plus both readings' uncertainties (each reading may be off by it).
          if (Math.abs(wall - mono) > policy.maxDriftMs + reading.uncertaintyMs + prev.uncertaintyMs) rules.add('clock_drift_exceeds_policy');
          if (mono > policy.maxGapMs) rules.add('reading_gap_exceeds_policy');
        }
      }
    }
    const w = input.window;
    if (w !== undefined) {
      if (!keysAre(w, 'notAfterEpochMs,notBeforeEpochMs') || !pos((w as Record<string, unknown>).notBeforeEpochMs) || !pos((w as Record<string, unknown>).notAfterEpochMs) ||
        ((w as { notAfterEpochMs: number }).notAfterEpochMs <= (w as { notBeforeEpochMs: number }).notBeforeEpochMs)) rules.add('window_invalid');
      else {
        const nb = (w as { notBeforeEpochMs: number }).notBeforeEpochMs;
        const na = (w as { notAfterEpochMs: number }).notAfterEpochMs;
        // The whole interval [earliest, latest] must lie in [notBefore, notAfter).
        if (earliest < nb) rules.add('not_yet_valid');
        if (latest >= na) rules.add('expired');
      }
    }
  }
  const ordered = Object.freeze(TIME_GUARD_RULES.filter((r) => rules.has(r)));
  return Object.freeze({
    decision: ordered.length === 0 ? 'TIME_OK' as const : 'REFUSE' as const,
    rules: ordered,
    earliestEpochMs: ordered.includes('reading_invalid') || ordered.includes('reading_absent') ? undefined : earliest,
    latestEpochMs: ordered.includes('reading_invalid') || ordered.includes('reading_absent') ? undefined : latest,
    thresholdStatus: 'PROVISIONAL_NOT_VERIFIED' as const,
    clockTrust: 'NOT_PROVEN' as const,
    clockSource: 'CALLER_SUPPLIED' as const,
  });
}
