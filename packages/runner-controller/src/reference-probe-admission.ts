// HD-0031 WP-C C5 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): the Reference Probe trial slot and its own
// one-trial Admission. Pure (no I/O beyond what the issued Execution Binding already carries).
//   slot        exactly one: trialIndex 0, cell R1, scenarioId ctl-plain, trialNumber 1 (REFERENCE_PROBE_TRIAL_SLOT).
//   contract    the case's 48-trial Repro Contract is validated by the existing Admission (decideAdmission: policy,
//               Task A artifact validation, engagement method, resource invariant, estimate) against the same Runner
//               Policy. Its result is recorded as the contract validation, never as the probe's budget: the 48-trial
//               estimate exceeding a one-trial run budget is expected and is the only reason that is not a refusal.
//               The contract must be the plan's (its digest is the plan's reproContractDigest) and must contain the
//               slot (R1 x ctl-plain x trial 1).
//   budget      the probe's one-trial estimate uses the existing formula with exactly one trial:
//                 preflightAllowance + materializationAllowance + trialBound + finalCleanupAllowance
//               (trialBound = vmOverhead + unitSetup + trialWall + grace + killReapBound + reapBound) and must not exceed
//               the Runner Policy's runBudgetMs: the same budget the Controller's run deadline uses (deadline.ts). The
//               plan's runBudgetMs (wall + grace of the probe limits) is never used as the run's budget.
//   limits      the Runner Policy's per-trial values must equal the plan's probe limits (trialWallMs, graceMs, memory,
//               disk), so the run deadline, the Admission and the guest request describe the same trial.
// The result is issued (module-private WeakSet): the probe Controller entries accept only an issued admission, bound by
// its digest to the Execution Binding it was decided for. It grants nothing: executionPermission stays NOT_GRANTED.
import { validateReproContract } from '@phantom-repro/verifier-core';
import { computeTrialBound, countScenarioTrials, decideAdmission, type AdmissionDecision, type AdmissionResult } from './admission.ts';
import { canonicalSha256Digest } from './canonical-digest.ts';
import type { TrialSlot } from './controller-core.ts';
import { checkedSum } from './numeric.ts';
import { inspectRunnerPolicy } from './policy.ts';
import { ADMISSION_REJECTION_REASONS, NOT_COMPUTABLE, type AdmissionRejectionReason } from './reasons.ts';
import { isIssuedReferenceProbeExecution, type BoundReferenceProbeExecution } from './reference-probe-execution-binding.ts';
import { checkReferenceProbePlan, isIssuedReferenceProbePlan, type ReferenceProbePlan } from './reference-probe-plan.ts';

export const REFERENCE_PROBE_ADMISSION_FORMAT = 'phantom-repro/reference-probe-admission/v1' as const;
export const REFERENCE_PROBE_TRIAL_SLOT: TrialSlot = Object.freeze({ trialIndex: 0, scenarioId: 'ctl-plain', cell: 'R1', trialNumber: 1 });
export const REFERENCE_PROBE_CONTRACT_TRIALS = 48;

export const REFERENCE_PROBE_ADMISSION_RULES = Object.freeze([
  'execution_not_issued', 'plan_not_for_execution', 'contract_invalid', 'contract_not_probe_case', 'contract_trials_not_48', 'contract_has_no_probe_slot', 'contract_admission_refused',
  'policy_invalid', 'policy_limits_differ_from_probe', 'estimate_not_computable', 'estimate_exceeds_run_budget',
] as const);
export type ReferenceProbeAdmissionRule = (typeof REFERENCE_PROBE_ADMISSION_RULES)[number];

export interface ReferenceProbeAdmission {
  readonly format: typeof REFERENCE_PROBE_ADMISSION_FORMAT;
  readonly executionBindingDigest: string;
  readonly slot: TrialSlot;
  readonly contract: { readonly reproContractDigest: string; readonly totalTrials: number; readonly admissionEstimateMs: number | 'NOT_COMPUTABLE'; readonly reasons: readonly string[] };
  readonly probe: { readonly trialBoundMs: number; readonly admissionEstimateMs: number; readonly runBudgetMs: number };
  // The Controller's admission (one trial), in the existing AdmissionResult shape; recorded in the ledger as is.
  readonly result: AdmissionResult;
  readonly rules: readonly ReferenceProbeAdmissionRule[];
  readonly probeAdmissionDigest: string;
  readonly executionPermission: 'NOT_GRANTED';
}

export interface ReferenceProbeAdmissionInput {
  readonly runnerPolicy: unknown;
  readonly runtimeProfile: unknown;
  readonly reproContract: unknown;
  readonly execution: BoundReferenceProbeExecution;
  // The issued WP-B plan the execution was bound from (its digest is the execution's probePlanDigest).
  readonly plan: ReferenceProbePlan;
  readonly planDigest: string;
}

const ISSUED = new WeakSet<object>();
export function isIssuedReferenceProbeAdmission(value: unknown): value is ReferenceProbeAdmission {
  return typeof value === 'object' && value !== null && ISSUED.has(value);
}

function rejected(base: AdmissionDecision, reasons: Iterable<AdmissionRejectionReason>): AdmissionResult {
  const set = new Set(reasons);
  const ordered = ADMISSION_REJECTION_REASONS.filter((r) => set.has(r));
  return Object.freeze({
    decision: Object.freeze({ ...base, decision: 'ADMISSION_REJECTED' as const, reasons: Object.freeze(ordered.length > 0 ? ordered : ['POLICY_INVALID' as const]) }),
    diagnostics: Object.freeze({ policyIssues: Object.freeze([]), preflightRules: Object.freeze([]) }),
  });
}

export function decideReferenceProbeAdmission(input: ReferenceProbeAdmissionInput): ReferenceProbeAdmission | { readonly rules: readonly ReferenceProbeAdmissionRule[] } {
  if (typeof input !== 'object' || input === null || !isIssuedReferenceProbeExecution(input.execution)) return Object.freeze({ rules: Object.freeze(['execution_not_issued' as const]) });
  const record = input.execution.record;
  const rules = new Set<ReferenceProbeAdmissionRule>();
  const reasons = new Set<AdmissionRejectionReason>();
  const planOk = isIssuedReferenceProbePlan(input.plan) && checkReferenceProbePlan(input.plan, input.planDigest).length === 0 && input.planDigest === record.probePlanDigest &&
    input.plan.runId === record.draft.draftRunId;
  if (!planOk) { rules.add('plan_not_for_execution'); reasons.add('ARTIFACT_VALIDATION_FAILED'); }
  // 1. The 48-trial contract, by the existing Admission (its budget comparison is not the probe's).
  const contractAdmission = decideAdmission({ runnerPolicy: input.runnerPolicy, runtimeProfile: input.runtimeProfile, reproContract: input.reproContract });
  const contractReasons = contractAdmission.decision.reasons.filter((r) => r !== 'ESTIMATE_EXCEEDS_RUN_BUDGET');
  if (contractReasons.length > 0) { rules.add('contract_admission_refused'); for (const r of contractReasons) reasons.add(r); }
  const contract = validateReproContract(input.reproContract);
  let totalTrials = 0;
  let reproContractDigest = '';
  if (!contract.ok) { rules.add('contract_invalid'); reasons.add('ARTIFACT_VALIDATION_FAILED'); }
  else {
    reproContractDigest = contract.value.digest;
    if (!planOk || reproContractDigest !== input.plan.case.reproContractDigest) { rules.add('contract_not_probe_case'); reasons.add('ARTIFACT_VALIDATION_FAILED'); }
    const counts = countScenarioTrials(contract.value);
    totalTrials = counts === undefined ? 0 : (checkedSum(counts.map((c) => c.trials)) ?? 0);
    if (totalTrials !== REFERENCE_PROBE_CONTRACT_TRIALS) { rules.add('contract_trials_not_48'); reasons.add('ARTIFACT_VALIDATION_FAILED'); }
    const s = contract.value.scenarios.find((x) => x.scenarioId === REFERENCE_PROBE_TRIAL_SLOT.scenarioId);
    if (s === undefined || !((s.trials as Record<string, number | undefined>)[REFERENCE_PROBE_TRIAL_SLOT.cell]! >= REFERENCE_PROBE_TRIAL_SLOT.trialNumber)) { rules.add('contract_has_no_probe_slot'); reasons.add('NO_TRIALS'); }
  }
  // 2. The one-trial budget against the Runner Policy's own run budget (the one the run deadline uses).
  const inspection = inspectRunnerPolicy(input.runnerPolicy);
  const policy = inspection.policy;
  let trialBoundMs = 0;
  let estimateMs = 0;
  let runBudgetMs = 0;
  if (policy === undefined || inspection.policyDigest === NOT_COMPUTABLE) { rules.add('policy_invalid'); reasons.add('POLICY_INVALID'); }
  else {
    const l = record.limits;
    if (policy.time.trialWallMs !== l.trialWallMs || policy.time.graceMs !== l.graceMs || policy.resources.memoryMaxMiB !== l.memoryMiB || policy.resources.diskLimitMiB !== l.diskMiB) {
      rules.add('policy_limits_differ_from_probe'); reasons.add('POLICY_INVALID');
    }
    const bound = computeTrialBound(policy);
    const a = policy.allowances;
    const estimate = bound === undefined ? undefined : checkedSum([a.preflightAllowanceMs, a.materializationAllowanceMs, bound, a.finalCleanupAllowanceMs]);
    runBudgetMs = policy.time.runBudgetMs;
    if (bound === undefined || estimate === undefined) { rules.add('estimate_not_computable'); reasons.add('ESTIMATE_EXCEEDS_RUN_BUDGET'); }
    else {
      trialBoundMs = bound;
      estimateMs = estimate;
      if (estimate > runBudgetMs) { rules.add('estimate_exceeds_run_budget'); reasons.add('ESTIMATE_EXCEEDS_RUN_BUDGET'); }
    }
  }
  const base: AdmissionDecision = Object.freeze({
    decision: 'ADMITTED' as const, reasons: Object.freeze([]), policyVersion: inspection.policyVersion, policyDigest: inspection.policyDigest,
    admissionEstimateMs: rules.size === 0 ? estimateMs : NOT_COMPUTABLE, runBudgetMs: policy === undefined ? NOT_COMPUTABLE : runBudgetMs,
  });
  const result: AdmissionResult = rules.size > 0 || policy === undefined || inspection.policyDigest === NOT_COMPUTABLE
    ? rejected(base, reasons)
    : Object.freeze({
      decision: base,
      admitted: Object.freeze({
        policy, policyDigest: inspection.policyDigest,
        estimate: Object.freeze({ trialBoundMs, totalTrials: 1, scenarioBoundsMs: Object.freeze([Object.freeze({ scenarioId: REFERENCE_PROBE_TRIAL_SLOT.scenarioId, boundMs: trialBoundMs })]), admissionEstimateMs: estimateMs }),
      }),
      diagnostics: Object.freeze({ policyIssues: Object.freeze([]), preflightRules: Object.freeze([]) }),
    });
  const contractRecord = Object.freeze({ reproContractDigest, totalTrials, admissionEstimateMs: contractAdmission.decision.admissionEstimateMs, reasons: Object.freeze([...contractAdmission.decision.reasons]) });
  const probe = Object.freeze({ trialBoundMs, admissionEstimateMs: estimateMs, runBudgetMs });
  const ordered = Object.freeze(REFERENCE_PROBE_ADMISSION_RULES.filter((r) => rules.has(r)));
  const probeAdmissionDigest = canonicalSha256Digest({
    format: REFERENCE_PROBE_ADMISSION_FORMAT, executionBindingDigest: input.execution.executionBindingDigest, slot: { ...REFERENCE_PROBE_TRIAL_SLOT }, contract: contractRecord, probe,
    decision: result.decision.decision, reasons: [...result.decision.reasons], policyDigest: String(inspection.policyDigest), rules: [...ordered],
  });
  if (probeAdmissionDigest === undefined) return Object.freeze({ rules: Object.freeze(['estimate_not_computable' as const]) });
  const admission: ReferenceProbeAdmission = Object.freeze({
    format: REFERENCE_PROBE_ADMISSION_FORMAT, executionBindingDigest: input.execution.executionBindingDigest, slot: REFERENCE_PROBE_TRIAL_SLOT, contract: contractRecord, probe,
    result, rules: ordered, probeAdmissionDigest, executionPermission: 'NOT_GRANTED' as const,
  });
  ISSUED.add(admission);
  return admission;
}

// True only for an issued admission that ADMITTED the probe.
export function isAdmittedReferenceProbe(value: unknown): value is ReferenceProbeAdmission {
  return isIssuedReferenceProbeAdmission(value) && value.result.decision.decision === 'ADMITTED' && value.result.admitted !== undefined && value.rules.length === 0;
}
