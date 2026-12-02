// B2P-ACC-10: vmOverhead excludes TRIAL; segments must be complete, ordered, contiguous, non-overlapping.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIAL_SEGMENTS, VM_OVERHEAD_SEGMENTS, computeTrialVmOverhead, summarizeVmOverhead, type TrialVmOverhead } from '../src/index.ts';

type Seg = { segment: string; startMs: number; endMs: number };
// Synthetic durations (ms): create 30, boot 40, runtime 5, TRIAL 1000, evidence 7, delete 20.
const DURATIONS = [30, 40, 5, 1000, 7, 20];

function segments(start = 100, durations = DURATIONS): Seg[] {
  let t = start;
  return TRIAL_SEGMENTS.map((segment, i) => {
    const seg = { segment, startMs: t, endMs: t + (durations[i] as number) };
    t = seg.endMs;
    return seg;
  });
}

const trial = (segs: unknown, vmDeleteVerified: unknown = true) => computeTrialVmOverhead({ segments: segs, vmDeleteVerified });
const rulesOf = (r: TrialVmOverhead) => (r.status === 'VERIFY_ERROR' ? r.rules : []);

test('B2P-ACC-10 vmOverhead is the sum of the five VM segments; TRIAL is reported separately', () => {
  const r = trial(segments());
  assert.equal(r.status, 'OK');
  if (r.status !== 'OK') return;
  assert.equal(r.vmOverheadMs, 30 + 40 + 5 + 7 + 20);
  assert.equal(r.trialMs, 1000);
  assert.ok(!VM_OVERHEAD_SEGMENTS.includes('TRIAL' as never));
  assert.deepEqual([...VM_OVERHEAD_SEGMENTS], ['VM_CREATE', 'VM_BOOT_READY', 'RUNTIME_VERIFIED', 'EVIDENCE_COLLECTED', 'VM_DELETE_VERIFIED']);
});

test('B2P-ACC-10 a longer TRIAL does not change vmOverhead (no double counting)', () => {
  const short = trial(segments(0, [30, 40, 5, 1, 7, 20]));
  const long = trial(segments(0, [30, 40, 5, 3_600_000, 7, 20]));
  assert.ok(short.status === 'OK' && long.status === 'OK');
  if (short.status === 'OK' && long.status === 'OK') assert.equal(short.vmOverheadMs, long.vmOverheadMs);
});

test('B2P-ACC-10 overlapping segments are VERIFY_ERROR', () => {
  const s = segments();
  (s[4] as Seg).startMs -= 1; // EVIDENCE_COLLECTED starts inside TRIAL
  assert.deepEqual(rulesOf(trial(s)), ['segment_overlap']);
});

test('B2P-ACC-10 gaps, missing, duplicated, unknown and out-of-order segments are VERIFY_ERROR', () => {
  const gap = segments();
  (gap[3] as Seg).startMs += 1;
  (gap[3] as Seg).endMs += 1;
  assert.ok(rulesOf(trial(gap)).includes('segment_gap'));
  assert.ok(rulesOf(trial(segments().filter((s) => s.segment !== 'RUNTIME_VERIFIED'))).includes('segment_missing'));
  assert.ok(rulesOf(trial(segments().filter((s) => s.segment !== 'TRIAL'))).includes('segment_missing'));
  const dup = segments();
  dup.push({ ...(dup[5] as Seg), startMs: (dup[5] as Seg).endMs, endMs: (dup[5] as Seg).endMs + 1 });
  assert.ok(rulesOf(trial(dup)).includes('segment_duplicated'));
  const unknown = segments();
  (unknown[2] as Seg).segment = 'VM_IDLE';
  assert.ok(rulesOf(trial(unknown)).includes('segment_unknown'));
  const swapped = segments();
  [swapped[0], swapped[1]] = [swapped[1] as Seg, swapped[0] as Seg];
  assert.ok(rulesOf(trial(swapped)).includes('segment_out_of_order'));
});

test('B2P-ACC-10 clock regression, invalid values and unconfirmed deletion are VERIFY_ERROR', () => {
  const regression = segments();
  (regression[1] as Seg).endMs = (regression[1] as Seg).startMs - 1;
  assert.ok(rulesOf(trial(regression)).includes('segment_clock_regression'));
  for (const bad of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY, 2 ** 53]) {
    const s = segments();
    (s[0] as Seg).startMs = bad;
    assert.ok(rulesOf(trial(s)).includes('segment_value_invalid'), String(bad));
  }
  for (const v of [false, 'true', undefined, 1, null])
    assert.ok(rulesOf(computeTrialVmOverhead({ segments: segments(), vmDeleteVerified: v })).includes('vm_delete_not_verified'), String(v));
  assert.deepEqual(rulesOf(computeTrialVmOverhead({ segments: segments() })), ['expected_trial_segments']);
  assert.deepEqual(rulesOf(computeTrialVmOverhead(null)), ['expected_trial_segments']);
  assert.deepEqual(rulesOf(computeTrialVmOverhead({ segments: segments(), vmDeleteVerified: true, extra: 1 })), ['expected_trial_segments']);
  assert.ok(rulesOf(trial([...segments().slice(0, 5), { segment: 'VM_DELETE_VERIFIED', startMs: 1, endMs: 2, note: 'x' }])).includes('segment_record_malformed'));
});

test('B2P-ACC-10 overflow of the overhead sum is VERIFY_ERROR', () => {
  const max = Number.MAX_SAFE_INTEGER;
  const big = Math.floor(max / 3);
  const r = trial(segments(0, [big, big, big, 0, big, 0]));
  assert.equal(r.status, 'VERIFY_ERROR');
});

test('B2P-ACC-10 / B2P-ACC-06 statistics exclude VERIFY_ERROR trials and never fill them in', () => {
  const ok1 = trial(segments(0, [10, 10, 10, 500, 10, 10])); // 50
  const ok2 = trial(segments(0, [20, 20, 20, 900, 20, 20])); // 100
  const bad = trial(segments(), false);
  const summary = summarizeVmOverhead([ok1, bad, ok2]);
  assert.equal(summary.trials, 3);
  assert.equal(summary.verifyErrors, 1);
  assert.equal(summary.vmOverhead.count, 2);
  assert.deepEqual(summary.vmOverhead.median, { status: 'ESTABLISHED', value: 75 });
  assert.deepEqual(summary.vmOverhead.max, { status: 'ESTABLISHED', value: 100 });
  assert.equal(summary.vmOverhead.p90.status, 'NOT_ESTABLISHED');
  assert.deepEqual(summary.segments.VM_CREATE.median, { status: 'ESTABLISHED', value: 15 });
  assert.ok(!('TRIAL' in summary.segments));
  const none = summarizeVmOverhead([bad]);
  assert.equal(none.vmOverhead.median.status, 'NOT_ESTABLISHED');
});
