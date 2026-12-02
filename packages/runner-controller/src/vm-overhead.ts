// Per-trial VM overhead from controller monotonic segments (b2-p0-design-closure.md §3.2.2・§4.2,
// B2P-ACC-10). Part of the controller statistics: it sums recorded segments and never measures.
//   vmOverhead = VM_CREATE + VM_BOOT_READY + RUNTIME_VERIFIED + EVIDENCE_COLLECTED + VM_DELETE_VERIFIED
// The TRIAL segment is excluded (it is bounded by unitSetupAllowance + trialWall + grace + killReapBound
// + reapBound), so target time is never counted twice. Segments must be complete, in order, contiguous
// and non-overlapping; anything else, and an unconfirmed VM deletion, makes the trial VERIFY_ERROR, which
// is excluded from statistics and never filled with 0 or an average.
import { isPlainDataRecord } from './canonical-digest.ts';
import { checkedSum, isNonNegativeSafeInteger } from './numeric.ts';
import { VERIFY_ERROR, isMemberOf } from './reasons.ts';
import { summarize, type StatisticsSummary } from './statistics.ts';

export const TRIAL_SEGMENTS = Object.freeze([
  'VM_CREATE',
  'VM_BOOT_READY',
  'RUNTIME_VERIFIED',
  'TRIAL',
  'EVIDENCE_COLLECTED',
  'VM_DELETE_VERIFIED',
] as const);
export type TrialSegment = (typeof TRIAL_SEGMENTS)[number];

export const VM_OVERHEAD_SEGMENTS: readonly Exclude<TrialSegment, 'TRIAL'>[] = Object.freeze(
  TRIAL_SEGMENTS.filter((s): s is Exclude<TrialSegment, 'TRIAL'> => s !== 'TRIAL'),
);

export interface SegmentRecord {
  readonly segment: TrialSegment;
  readonly startMs: number;
  readonly endMs: number;
}

export const VM_OVERHEAD_RULES = Object.freeze([
  'expected_trial_segments',
  'segment_record_malformed',
  'segment_unknown',
  'segment_value_invalid',
  'segment_duplicated',
  'segment_missing',
  'segment_out_of_order',
  'segment_clock_regression',
  'segment_overlap',
  'segment_gap',
  'vm_delete_not_verified',
  'overhead_overflow',
] as const);
export type VmOverheadRule = (typeof VM_OVERHEAD_RULES)[number];

export type TrialVmOverhead =
  | {
      readonly status: 'OK';
      readonly vmOverheadMs: number;
      readonly trialMs: number;
      readonly segmentsMs: Readonly<Record<TrialSegment, number>>;
    }
  | { readonly status: typeof VERIFY_ERROR; readonly rules: readonly VmOverheadRule[] };

export function computeTrialVmOverhead(input: unknown): TrialVmOverhead {
  const rules = new Set<VmOverheadRule>();
  const fail = (): TrialVmOverhead => Object.freeze({ status: VERIFY_ERROR, rules: Object.freeze(VM_OVERHEAD_RULES.filter((r) => rules.has(r))) });
  if (!isPlainDataRecord(input) || Object.keys(input).sort().join(',') !== 'segments,vmDeleteVerified' || !Array.isArray(input.segments)) {
    rules.add('expected_trial_segments');
    return fail();
  }
  if (input.vmDeleteVerified !== true) rules.add('vm_delete_not_verified');

  const records: SegmentRecord[] = [];
  for (const raw of input.segments as unknown[]) {
    if (!isPlainDataRecord(raw) || Object.keys(raw).sort().join(',') !== 'endMs,segment,startMs') {
      rules.add('segment_record_malformed');
      continue;
    }
    if (!isMemberOf(TRIAL_SEGMENTS, raw.segment)) {
      rules.add('segment_unknown');
      continue;
    }
    if (!isNonNegativeSafeInteger(raw.startMs) || !isNonNegativeSafeInteger(raw.endMs)) {
      rules.add('segment_value_invalid');
      continue;
    }
    if (raw.endMs < raw.startMs) rules.add('segment_clock_regression');
    records.push({ segment: raw.segment, startMs: raw.startMs, endMs: raw.endMs });
  }

  const seen = new Set<TrialSegment>();
  for (const r of records) {
    if (seen.has(r.segment)) rules.add('segment_duplicated');
    seen.add(r.segment);
  }
  for (const s of TRIAL_SEGMENTS) if (!seen.has(s)) rules.add('segment_missing');

  // Order and contiguity are checked on the recorded order, which must equal the canonical order.
  for (let i = 0; i < records.length; i += 1) {
    const current = records[i] as SegmentRecord;
    if (TRIAL_SEGMENTS.indexOf(current.segment) !== i) rules.add('segment_out_of_order');
    const previous = records[i - 1];
    if (previous === undefined) continue;
    if (current.startMs < previous.endMs) rules.add('segment_overlap');
    else if (current.startMs > previous.endMs) rules.add('segment_gap');
  }
  if (rules.size > 0) return fail();

  const segmentsMs = Object.fromEntries(records.map((r) => [r.segment, r.endMs - r.startMs])) as Record<TrialSegment, number>;
  const vmOverheadMs = checkedSum(VM_OVERHEAD_SEGMENTS.map((s) => segmentsMs[s]));
  if (vmOverheadMs === undefined) {
    rules.add('overhead_overflow');
    return fail();
  }
  return Object.freeze({ status: 'OK' as const, vmOverheadMs, trialMs: segmentsMs.TRIAL, segmentsMs: Object.freeze(segmentsMs) });
}

export interface VmOverheadSummary {
  readonly trials: number;
  readonly verifyErrors: number;
  readonly vmOverhead: StatisticsSummary;
  readonly segments: Readonly<Record<Exclude<TrialSegment, 'TRIAL'>, StatisticsSummary>>;
}

// Statistics over the trials whose overhead is OK. VERIFY_ERROR trials are counted and excluded.
export function summarizeVmOverhead(results: readonly TrialVmOverhead[]): VmOverheadSummary {
  const ok = results.filter((r): r is Extract<TrialVmOverhead, { status: 'OK' }> => r.status === 'OK');
  const segments = Object.fromEntries(VM_OVERHEAD_SEGMENTS.map((s) => [s, summarize(ok.map((r) => r.segmentsMs[s]))])) as Record<
    Exclude<TrialSegment, 'TRIAL'>,
    StatisticsSummary
  >;
  return Object.freeze({
    trials: results.length,
    verifyErrors: results.length - ok.length,
    vmOverhead: summarize(ok.map((r) => r.vmOverheadMs)),
    segments: Object.freeze(segments),
  });
}
