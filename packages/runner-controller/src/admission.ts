// Run-wide Admission (b2-p0-design-closure.md §3.2.2・§3.2.3, B2P-ACC-03).
//   trialBound        = vmOverheadAllowance + unitSetupAllowance + trialWall + grace + killReapBound + reapBound
//   scenarioBound(s)  = sum over cells of trials_s[cell] x trialBound   (trial counts from ReproContract only)
//   admissionEstimate = preflightAllowance + materializationAllowance + sum_s scenarioBound(s) + finalCleanupAllowance
// vmOverheadAllowance excludes the TRIAL segment, so target time is counted once.
// A rejection creates no RunRecord: the only output is the private AdmissionDecision. Values that cannot
// be computed are recorded as NOT_COMPUTABLE and never estimated.
import type { DigestString, ReproContract } from '@phantom-repro/verifier-core';
import { checkEngagementMethodConsistency, type PreflightRule } from './method-consistency.ts';
import { checkedProduct, checkedSum, isNonNegativeSafeInteger, isPositiveSafeInteger } from './numeric.ts';
import { inspectRunnerPolicy, type PolicyIssue, type RunnerPolicy, type RunnerPolicyVersion } from './policy.ts';
import {
  ADMISSION_REJECTION_REASONS,
  NOT_COMPUTABLE,
  type AdmissionRejectionReason,
  type NotComputable,
} from './reasons.ts';
import { checkResourceInvariant } from './resource-invariant.ts';

export function computeTrialBound(policy: RunnerPolicy): number | undefined {
  const { time, allowances } = policy;
  return checkedSum([
    allowances.vmOverheadAllowanceMs,
    allowances.unitSetupAllowanceMs,
    time.trialWallMs,
    time.graceMs,
    time.killReapBoundMs,
    time.reapBoundMs,
  ]);
}

export interface ScenarioTrials {
  readonly scenarioId: string;
  readonly trials: number;
}

// Trial count per scenario from a Task A-validated contract. undefined if any count is not a
// non-negative safe integer or a sum overflows.
export function countScenarioTrials(contract: ReproContract): readonly ScenarioTrials[] | undefined {
  const result: ScenarioTrials[] = [];
  for (const scenario of contract.scenarios) {
    const counts = Object.values(scenario.trials);
    if (!counts.every(isNonNegativeSafeInteger)) return undefined;
    const trials = checkedSum(counts);
    if (trials === undefined) return undefined;
    result.push(Object.freeze({ scenarioId: scenario.scenarioId, trials }));
  }
  return Object.freeze(result);
}

export function computeScenarioBound(trials: number, trialBound: number): number | undefined {
  return checkedProduct(trials, trialBound);
}

export interface AdmissionEstimate {
  readonly trialBoundMs: number;
  readonly totalTrials: number;
  readonly scenarioBoundsMs: readonly { readonly scenarioId: string; readonly boundMs: number }[];
  readonly admissionEstimateMs: number;
}

export type AdmissionEstimateResult =
  | { readonly ok: true; readonly estimate: AdmissionEstimate }
  | { readonly ok: false; readonly rule: 'trial_counts_invalid' | 'estimate_overflow' };

export function computeAdmissionEstimate(policy: RunnerPolicy, contract: ReproContract): AdmissionEstimateResult {
  const scenarios = countScenarioTrials(contract);
  if (scenarios === undefined) return Object.freeze({ ok: false as const, rule: 'trial_counts_invalid' as const });
  const overflow = Object.freeze({ ok: false as const, rule: 'estimate_overflow' as const });
  const trialBoundMs = computeTrialBound(policy);
  const totalTrials = checkedSum(scenarios.map((s) => s.trials));
  if (trialBoundMs === undefined || totalTrials === undefined) return overflow;
  const scenarioBoundsMs: { scenarioId: string; boundMs: number }[] = [];
  for (const s of scenarios) {
    const boundMs = computeScenarioBound(s.trials, trialBoundMs);
    if (boundMs === undefined) return overflow;
    scenarioBoundsMs.push(Object.freeze({ scenarioId: s.scenarioId, boundMs }));
  }
  const { allowances } = policy;
  const admissionEstimateMs = checkedSum([
    allowances.preflightAllowanceMs,
    allowances.materializationAllowanceMs,
    ...scenarioBoundsMs.map((s) => s.boundMs),
    allowances.finalCleanupAllowanceMs,
  ]);
  if (admissionEstimateMs === undefined) return overflow;
  return Object.freeze({
    ok: true as const,
    estimate: Object.freeze({ trialBoundMs, totalTrials, scenarioBoundsMs: Object.freeze(scenarioBoundsMs), admissionEstimateMs }),
  });
}

// The private AdmissionDecision record (b2-p0 §3.2.3). Closed fields only. It is not a Task A artifact
// and carries no RunRecord.
export interface AdmissionDecision {
  readonly decision: 'ADMITTED' | 'ADMISSION_REJECTED';
  // Empty when ADMITTED; one or more closed reasons, in canonical order, when ADMISSION_REJECTED.
  readonly reasons: readonly AdmissionRejectionReason[];
  readonly policyVersion: RunnerPolicyVersion | NotComputable;
  readonly policyDigest: DigestString | NotComputable;
  readonly admissionEstimateMs: number | NotComputable;
  readonly runBudgetMs: number | NotComputable;
}

// What the Controller may proceed with. Present only when ADMITTED.
export interface AdmittedPlan {
  readonly policy: RunnerPolicy;
  readonly policyDigest: DigestString;
  readonly estimate: AdmissionEstimate;
}

// Diagnostics for the caller and tests. Rules are schema names only; untrusted values are not copied.
export interface AdmissionDiagnostics {
  readonly policyIssues: readonly PolicyIssue[];
  // Task A artifact validation rules (ARTIFACT_VALIDATION_FAILED) or methodId rules
  // (ENGAGEMENT_METHOD_MISMATCH); never both.
  readonly preflightRules: readonly PreflightRule[];
  readonly resourceRule?: string;
  readonly estimateRule?: string;
}

export interface AdmissionResult {
  readonly decision: AdmissionDecision;
  readonly admitted?: AdmittedPlan;
  readonly diagnostics: AdmissionDiagnostics;
}

export interface AdmissionInput {
  readonly runnerPolicy: unknown;
  readonly runtimeProfile: unknown;
  readonly reproContract: unknown;
}

function recordedRunBudget(policyInput: unknown, digestComputable: boolean): number | NotComputable {
  if (!digestComputable) return NOT_COMPUTABLE;
  // A computable digest implies a closed plain-data record, so reading the field has no side effect.
  const value = ((policyInput as Record<string, unknown>).time as Record<string, unknown>).runBudgetMs;
  return isPositiveSafeInteger(value) ? value : NOT_COMPUTABLE;
}

export function decideAdmission(input: AdmissionInput): AdmissionResult {
  const reasons = new Set<AdmissionRejectionReason>();
  const inspection = inspectRunnerPolicy(input.runnerPolicy);
  for (const issue of inspection.issues) reasons.add(issue.reason);

  const method = checkEngagementMethodConsistency(input.runtimeProfile, input.reproContract);
  if (!method.ok) reasons.add(method.reason);
  const contract = method.reproContract;

  let resourceRule: string | undefined;
  const wellFormed = inspection.wellFormed;
  if (wellFormed !== undefined) {
    const invariant = checkResourceInvariant(wellFormed.resources, wellFormed.resources.tmpfsLayout);
    if (invariant.status !== 'CONSISTENT') {
      reasons.add('RESOURCE_POLICY_INCONSISTENT');
      resourceRule = invariant.rule;
    }
  }

  const runBudgetMs = recordedRunBudget(input.runnerPolicy, inspection.policyDigest !== NOT_COMPUTABLE);
  let admissionEstimateMs: number | NotComputable = NOT_COMPUTABLE;
  let estimateRule: string | undefined;
  let estimate: AdmissionEstimate | undefined;
  if (wellFormed !== undefined && contract !== undefined) {
    const computed = computeAdmissionEstimate(wellFormed, contract);
    if (computed.ok) {
      estimate = computed.estimate;
      admissionEstimateMs = computed.estimate.admissionEstimateMs;
      if (computed.estimate.totalTrials === 0) reasons.add('NO_TRIALS');
      if (runBudgetMs !== NOT_COMPUTABLE && admissionEstimateMs > runBudgetMs) reasons.add('ESTIMATE_EXCEEDS_RUN_BUDGET');
    } else {
      estimateRule = computed.rule;
      // An estimate above the safe integer range exceeds any representable run budget.
      if (computed.rule === 'estimate_overflow') reasons.add('ESTIMATE_EXCEEDS_RUN_BUDGET');
      else reasons.add('NO_TRIALS');
    }
  }
  // Fail-closed: an admission without a computable estimate and budget is never ADMITTED.
  if (reasons.size === 0 && (admissionEstimateMs === NOT_COMPUTABLE || runBudgetMs === NOT_COMPUTABLE)) reasons.add('POLICY_INVALID');

  const ordered = ADMISSION_REJECTION_REASONS.filter((r) => reasons.has(r));
  const decision: AdmissionDecision = Object.freeze({
    decision: ordered.length === 0 ? ('ADMITTED' as const) : ('ADMISSION_REJECTED' as const),
    reasons: Object.freeze(ordered),
    policyVersion: inspection.policyVersion,
    policyDigest: inspection.policyDigest,
    admissionEstimateMs,
    runBudgetMs,
  });
  const diagnostics: AdmissionDiagnostics = Object.freeze({
    policyIssues: inspection.issues,
    preflightRules: method.ok ? Object.freeze([]) : method.rules,
    ...(resourceRule === undefined ? {} : { resourceRule }),
    ...(estimateRule === undefined ? {} : { estimateRule }),
  });
  if (
    decision.decision === 'ADMITTED' &&
    inspection.policy !== undefined &&
    inspection.policyDigest !== NOT_COMPUTABLE &&
    estimate !== undefined
  )
    return Object.freeze({
      decision,
      admitted: Object.freeze({ policy: inspection.policy, policyDigest: inspection.policyDigest, estimate }),
      diagnostics,
    });
  if (decision.decision === 'ADMITTED') {
    // Unreachable by construction; kept fail-closed rather than returning an ADMITTED without a plan.
    const rejected: AdmissionDecision = Object.freeze({ ...decision, decision: 'ADMISSION_REJECTED' as const, reasons: Object.freeze(['POLICY_INVALID' as const]) });
    return Object.freeze({ decision: rejected, diagnostics });
  }
  return Object.freeze({ decision, diagnostics });
}
