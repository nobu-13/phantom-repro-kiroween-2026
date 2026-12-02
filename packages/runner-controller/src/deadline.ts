// Run Deadline decision (b2-p0-design-closure.md §3.2.4・§3.2.6, B2P-ACC-08).
// Pure: the Controller passes readings of its monotonic clock as integers (ms). This module never reads
// a clock and never waits.
//   runDeadline = runStart + runBudget
//   BEFORE_TRIAL:      START_TRIAL only when now + trialBound + finalCleanupAllowance <= runDeadline
//   BEFORE_TRANSITION: CONTINUE while now < runDeadline, otherwise DO_NOT_START (no new work)
//   DURING_TARGET:     CONTINUE while now < runDeadline, otherwise STOP_RUNNING_TARGET
// A deadline is not a user cancellation, so CANCELLED is never an output.
import { computeTrialBound } from './admission.ts';
import { checkedSum, isNonNegativeSafeInteger } from './numeric.ts';
import { validateRunnerPolicy } from './policy.ts';
import type { CleanupOutcome } from './reasons.ts';

export const DEADLINE_CHECKPOINTS = Object.freeze(['BEFORE_TRIAL', 'BEFORE_TRANSITION', 'DURING_TARGET'] as const);
export type DeadlineCheckpoint = (typeof DEADLINE_CHECKPOINTS)[number];

export interface RunDeadlineInput {
  // The admitted Runner Policy. It is validated again; an invalid policy is DEADLINE_INPUT_INVALID.
  readonly policy: unknown;
  readonly checkpoint: DeadlineCheckpoint;
  // Monotonic clock readings (ms) taken by the Controller.
  readonly runStartMs: number;
  readonly nowMs: number;
  // The previous reading, when there is one. A reading below it is a clock regression.
  readonly previousNowMs?: number;
  // Wall clock elapsed time since runStart (diagnostic only, b2-p0 §3.2.4 host suspend).
  readonly wallElapsedMs?: number;
}

export const DEADLINE_INPUT_RULES = Object.freeze([
  'policy_invalid',
  'unknown_checkpoint',
  'clock_value_invalid',
  'clock_before_run_start',
  'clock_regression',
  'deadline_overflow',
] as const);
export type DeadlineInputRule = (typeof DEADLINE_INPUT_RULES)[number];

// OK: monotonic and wall elapsed agree within the policy threshold (or no wall reading was given).
// VERIFY_ERROR: they disagree (for example a host suspend); the run's timing record is VERIFY_ERROR and
// the deadline guarantee is not claimed.
export type TimingRecord = 'OK' | 'VERIFY_ERROR';

export type RunDeadlineDecision =
  | {
      readonly decision: 'START_TRIAL' | 'DO_NOT_START' | 'CONTINUE';
      readonly runDeadlineMs: number;
      readonly timingRecord: TimingRecord;
    }
  | {
      readonly decision: 'STOP_RUNNING_TARGET';
      readonly runDeadlineMs: number;
      readonly timingRecord: TimingRecord;
      // TERM -> grace -> cgroup.kill -> collection, bounded by grace + killReapBound + reapBound.
      readonly stopProcedureBoundMs: number;
    }
  | { readonly decision: 'DEADLINE_INPUT_INVALID'; readonly rule: DeadlineInputRule };

const invalid = (rule: DeadlineInputRule): RunDeadlineDecision => Object.freeze({ decision: 'DEADLINE_INPUT_INVALID' as const, rule });

export function decideRunDeadline(input: RunDeadlineInput): RunDeadlineDecision {
  const validation = validateRunnerPolicy(input.policy);
  if (!validation.ok) return invalid('policy_invalid');
  const policy = validation.policy;
  if (!(DEADLINE_CHECKPOINTS as readonly unknown[]).includes(input.checkpoint)) return invalid('unknown_checkpoint');
  const { runStartMs, nowMs, previousNowMs, wallElapsedMs } = input;
  if (!isNonNegativeSafeInteger(runStartMs) || !isNonNegativeSafeInteger(nowMs)) return invalid('clock_value_invalid');
  if (previousNowMs !== undefined && !isNonNegativeSafeInteger(previousNowMs)) return invalid('clock_value_invalid');
  if (wallElapsedMs !== undefined && !isNonNegativeSafeInteger(wallElapsedMs)) return invalid('clock_value_invalid');
  if (nowMs < runStartMs || (previousNowMs !== undefined && previousNowMs < runStartMs)) return invalid('clock_before_run_start');
  if (previousNowMs !== undefined && nowMs < previousNowMs) return invalid('clock_regression');

  const runDeadlineMs = checkedSum([runStartMs, policy.time.runBudgetMs]);
  if (runDeadlineMs === undefined) return invalid('deadline_overflow');
  const monotonicElapsed = nowMs - runStartMs;
  const timingRecord: TimingRecord =
    wallElapsedMs !== undefined && Math.abs(wallElapsedMs - monotonicElapsed) > policy.time.suspendSkewThresholdMs ? 'VERIFY_ERROR' : 'OK';
  const decided = (decision: 'START_TRIAL' | 'DO_NOT_START' | 'CONTINUE'): RunDeadlineDecision =>
    Object.freeze({ decision, runDeadlineMs, timingRecord });

  switch (input.checkpoint) {
    case 'BEFORE_TRIAL': {
      const trialBoundMs = computeTrialBound(policy);
      const latestEnd = trialBoundMs === undefined ? undefined : checkedSum([nowMs, trialBoundMs, policy.allowances.finalCleanupAllowanceMs]);
      // An end time beyond the safe integer range is certainly after the deadline.
      return decided(latestEnd !== undefined && latestEnd <= runDeadlineMs ? 'START_TRIAL' : 'DO_NOT_START');
    }
    case 'BEFORE_TRANSITION':
      return decided(nowMs < runDeadlineMs ? 'CONTINUE' : 'DO_NOT_START');
    case 'DURING_TARGET': {
      if (nowMs < runDeadlineMs) return decided('CONTINUE');
      const stopProcedureBoundMs = checkedSum([policy.time.graceMs, policy.time.killReapBoundMs, policy.time.reapBoundMs]);
      if (stopProcedureBoundMs === undefined) return invalid('deadline_overflow');
      return Object.freeze({ decision: 'STOP_RUNNING_TARGET' as const, runDeadlineMs, timingRecord, stopProcedureBoundMs });
    }
  }
}

// b2-p0 §3.2.4 step 4 / §3.2.6: cleaned only when the VM deletion was confirmed (DELETED) and the ledger
// was reconciled. Anything else, including a missing or non-boolean fact, is recovery_required.
export function decideCleanupOutcome(facts: unknown): CleanupOutcome {
  if (typeof facts !== 'object' || facts === null) return 'recovery_required';
  const { vmDeleteVerified, ledgerReconciled } = facts as Record<string, unknown>;
  return vmDeleteVerified === true && ledgerReconciled === true ? 'cleaned' : 'recovery_required';
}
