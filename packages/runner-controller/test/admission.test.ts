// B2P-ACC-03: run-wide Admission. A rejection creates no RunRecord and returns only the private
// AdmissionDecision (decision, closed reasons, policyVersion / policyDigest, admissionEstimate, runBudget).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateRunRecord, type ReproContract } from '@phantom-repro/verifier-core';
import {
  ADMISSION_REJECTION_REASONS,
  NOT_COMPUTABLE,
  RUNNER_ENGAGEMENT_METHOD_ID,
  computeAdmissionEstimate,
  computeRunnerPolicyDigest,
  computeTrialBound,
  decideAdmission,
  validateRunnerPolicy,
  type AdmissionResult,
} from '../src/index.ts';
import {
  SYNTHETIC_TRIAL_BOUND_MS,
  policyWith,
  syntheticPolicy,
  syntheticReproContract,
  syntheticRuntimeProfile,
  type Mutable,
} from './support/fixtures.ts';

const DECISION_FIELDS = ['admissionEstimateMs', 'decision', 'policyDigest', 'policyVersion', 'reasons', 'runBudgetMs'];
const EXPECTED_ESTIMATE = 30_000 + 600_000 + 24 * SYNTHETIC_TRIAL_BOUND_MS + 60_000;

function admit(runnerPolicy: unknown, reproContract: unknown = syntheticReproContract(), runtimeProfile: unknown = syntheticRuntimeProfile()): AdmissionResult {
  return decideAdmission({ runnerPolicy, runtimeProfile, reproContract });
}

function assertRejected(result: AdmissionResult, reasons: readonly string[]): void {
  assert.equal(result.decision.decision, 'ADMISSION_REJECTED');
  assert.deepEqual(result.decision.reasons, reasons);
  assert.equal(result.admitted, undefined);
  assertNoRunRecord(result);
}

// The output is the closed AdmissionDecision: no RunRecord, no Task A artifact, no extra field.
function assertNoRunRecord(result: AdmissionResult): void {
  assert.deepEqual(Object.keys(result.decision).sort(), DECISION_FIELDS);
  assert.deepEqual(Object.keys(result).filter((k) => !['decision', 'admitted', 'diagnostics'].includes(k)), []);
  const text = JSON.stringify(result);
  assert.ok(!text.includes('"artifactType"') && !text.includes('RunRecord') && !text.includes('executionStatus'));
  assert.equal(validateRunRecord(result.decision).ok, false);
  for (const reason of result.decision.reasons) assert.ok((ADMISSION_REJECTION_REASONS as readonly string[]).includes(reason));
}

test('B2P-ACC-03 trialBound and admissionEstimate follow b2-p0 §3.2.2 without double counting', () => {
  const policy = validateRunnerPolicy(syntheticPolicy());
  assert.ok(policy.ok);
  if (!policy.ok) return;
  assert.equal(computeTrialBound(policy.policy), SYNTHETIC_TRIAL_BOUND_MS);
  const result = admit(syntheticPolicy());
  assert.equal(result.decision.decision, 'ADMITTED');
  assert.deepEqual(result.decision.reasons, []);
  assert.equal(result.decision.admissionEstimateMs, EXPECTED_ESTIMATE);
  assert.equal(result.decision.runBudgetMs, 7_200_000);
  assert.equal(result.decision.policyVersion, 'runner-policy/v1');
  assert.equal(result.decision.policyDigest, computeRunnerPolicyDigest(syntheticPolicy()));
  assert.equal(result.admitted?.estimate.totalTrials, 24);
  assert.deepEqual(result.admitted?.estimate.scenarioBoundsMs.map((s) => s.boundMs), [12 * SYNTHETIC_TRIAL_BOUND_MS, 12 * SYNTHETIC_TRIAL_BOUND_MS]);
  assertNoRunRecord(result);
});

test('B2P-ACC-03 estimate equal to the budget is admitted; one ms above is rejected', () => {
  assert.equal(admit(policyWith((p) => (p.time.runBudgetMs = EXPECTED_ESTIMATE))).decision.decision, 'ADMITTED');
  const over = admit(policyWith((p) => (p.time.runBudgetMs = EXPECTED_ESTIMATE - 1)));
  assertRejected(over, ['ESTIMATE_EXCEEDS_RUN_BUDGET']);
  assert.equal(over.decision.admissionEstimateMs, EXPECTED_ESTIMATE);
  assert.equal(over.decision.runBudgetMs, EXPECTED_ESTIMATE - 1);
  assert.notEqual(over.decision.policyDigest, NOT_COMPUTABLE);
});

test('B2P-ACC-03 trial wall and grace out of range are rejected with their values recorded', () => {
  const wall = admit(policyWith((p) => (p.time.trialWallMs = 6000)));
  assertRejected(wall, ['TRIAL_WALL_OUT_OF_RANGE']);
  assert.notEqual(wall.decision.admissionEstimateMs, NOT_COMPUTABLE);
  assertRejected(admit(policyWith((p) => (p.time.graceMs = 500))), ['GRACE_OUT_OF_RANGE']);
  assertRejected(admit(policyWith((p) => (p.time.graceMs = 2500))), ['GRACE_OUT_OF_RANGE']);
});

test('B2P-ACC-03 zero trials: Task A rejects the contract first, so nothing is admitted and nothing is estimated', () => {
  // Task A requires >= 3 trials per required cell (trials_below_minimum). The Runner never reads trial
  // counts from a contract Task A rejected, so the estimate is NOT_COMPUTABLE, not 0.
  const result = admit(syntheticPolicy(), syntheticReproContract(undefined, { R0: 0, R1: 0, P0: 0, P1: 0 }));
  assertRejected(result, ['ARTIFACT_VALIDATION_FAILED']);
  assert.deepEqual(result.diagnostics.preflightRules, ['repro_contract_failed_task_a_validation']);
  assert.equal(result.decision.admissionEstimateMs, NOT_COMPUTABLE);
});

test('B2P-ACC-03 the estimate function counts 0 trials for an empty plan and rejects malformed counts', () => {
  // Defence in depth below Task A: the estimate function itself reports 0 trials for an empty plan.
  const policy = validateRunnerPolicy(syntheticPolicy());
  assert.ok(policy.ok);
  if (!policy.ok) return;
  const contract = { scenarios: [{ scenarioId: 'scenario-main', trials: { R0: 0, P0: 0 } }] } as unknown as ReproContract;
  const estimate = computeAdmissionEstimate(policy.policy, contract);
  assert.ok(estimate.ok);
  if (estimate.ok) assert.equal(estimate.estimate.totalTrials, 0);
  for (const bad of [{ R0: -1 }, { R0: 1.5 }, { R0: Number.NaN }, { R0: '3' }]) {
    const invalid = computeAdmissionEstimate(policy.policy, { scenarios: [{ scenarioId: 's', trials: bad }] } as unknown as ReproContract);
    assert.deepEqual(invalid, { ok: false, rule: 'trial_counts_invalid' });
  }
  const overflow = computeAdmissionEstimate(policy.policy, { scenarios: [{ scenarioId: 's', trials: { R0: Number.MAX_SAFE_INTEGER, P0: 1 } }] } as unknown as ReproContract);
  assert.equal(overflow.ok, false);
});

test('B2P-ACC-03 an unset, zero, negative or non-finite allowance is ALLOWANCE_INVALID and the estimate is NOT_COMPUTABLE', () => {
  for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const result = admit(policyWith((p) => (p.allowances.vmOverheadAllowanceMs = value)));
    assert.ok(result.decision.reasons.includes('ALLOWANCE_INVALID'));
    assert.equal(result.decision.admissionEstimateMs, NOT_COMPUTABLE);
    assertNoRunRecord(result);
  }
  const zero = admit(policyWith((p) => (p.allowances.preflightAllowanceMs = 0)));
  assertRejected(zero, ['ALLOWANCE_INVALID']);
  assert.notEqual(zero.decision.policyDigest, NOT_COMPUTABLE);
  assert.equal(zero.decision.runBudgetMs, 7_200_000);
  const nan = admit(policyWith((p) => (p.allowances.preflightAllowanceMs = Number.NaN)));
  assertRejected(nan, ['POLICY_INVALID', 'ALLOWANCE_INVALID']);
  assert.equal(nan.decision.policyDigest, NOT_COMPUTABLE);
  assert.equal(nan.decision.runBudgetMs, NOT_COMPUTABLE);
  const unset = admit(policyWith((p) => delete p.allowances.finalCleanupAllowanceMs));
  assertRejected(unset, ['POLICY_INVALID', 'ALLOWANCE_INVALID']);
});

test('B2P-ACC-03 a missing or unknown policy version / uncomputable digest is POLICY_INVALID with NOT_COMPUTABLE fields', () => {
  for (const policy of [{ ...syntheticPolicy(), policyVersion: 'runner-policy/v9' }, null, {}, { ...syntheticPolicy(), unknown: true }]) {
    const result = admit(policy);
    assert.ok(result.decision.reasons.includes('POLICY_INVALID'));
    assert.equal(result.decision.policyDigest, NOT_COMPUTABLE);
    assert.equal(result.decision.admissionEstimateMs, NOT_COMPUTABLE);
    assert.equal(result.decision.runBudgetMs, NOT_COMPUTABLE);
    assertNoRunRecord(result);
  }
  const missingVersion = syntheticPolicy();
  delete missingVersion.policyVersion;
  const result = admit(missingVersion);
  assert.equal(result.decision.policyVersion, NOT_COMPUTABLE);
  assertRejected(result, ['POLICY_INVALID']);
});

test('B2P-ACC-03 overflow of the estimate is ESTIMATE_EXCEEDS_RUN_BUDGET with NOT_COMPUTABLE estimate', () => {
  const huge = Number.MAX_SAFE_INTEGER - 10;
  const result = admit(policyWith((p) => ((p.allowances.vmOverheadAllowanceMs = huge), (p.time.runBudgetMs = Number.MAX_SAFE_INTEGER))));
  assertRejected(result, ['ESTIMATE_EXCEEDS_RUN_BUDGET']);
  assert.equal(result.decision.admissionEstimateMs, NOT_COMPUTABLE);
  assert.equal(result.decision.runBudgetMs, Number.MAX_SAFE_INTEGER);
  assert.equal(result.diagnostics.estimateRule, 'estimate_overflow');
});

test('B2P-ACC-03 / B2P-ACC-20 inconsistent resources are RESOURCE_POLICY_INCONSISTENT (memory 128 / disk 64 / working 96)', () => {
  const result = admit(policyWith((p) => (p.resources.memoryMaxMiB = 128)));
  assertRejected(result, ['RESOURCE_POLICY_INCONSISTENT']);
  assert.equal(result.diagnostics.resourceRule, 'memory_max_below_tmpfs_plus_working_memory');
  assertRejected(admit(policyWith((p) => (p.resources.tmpfsLayout = 'FOUR_TMPFS'))), ['RESOURCE_POLICY_INCONSISTENT']);
});

test('B2P-ACC-03 / B2P-ACC-35 a method mismatch after Task A validation is ENGAGEMENT_METHOD_MISMATCH; the estimate stays computable', () => {
  const result = admit(syntheticPolicy(), syntheticReproContract([{ engagementId: 'engagement-target', required: true, methodId: 'strace-f-file-access/v1' }]));
  assertRejected(result, ['ENGAGEMENT_METHOD_MISMATCH']);
  assert.deepEqual(result.diagnostics.preflightRules, ['contract_engagement_method_mismatch']);
  assert.equal(result.decision.admissionEstimateMs, EXPECTED_ESTIMATE);
});

test('B2P-ACC-03 several failures are all reported, in canonical order, without duplicates', () => {
  const policy = policyWith((p) => ((p.time.graceMs = 3000), (p.time.trialWallMs = 9000), (p.resources.memoryMaxMiB = 64), (p.time.runBudgetMs = 1)));
  const result = admit(
    policy,
    syntheticReproContract([
      { engagementId: 'engagement-target', required: true, methodId: RUNNER_ENGAGEMENT_METHOD_ID },
      { engagementId: 'engagement-extra', required: false, methodId: 'other/v1' },
    ]),
  );
  assertRejected(result, ['ESTIMATE_EXCEEDS_RUN_BUDGET', 'TRIAL_WALL_OUT_OF_RANGE', 'GRACE_OUT_OF_RANGE', 'ENGAGEMENT_METHOD_MISMATCH', 'RESOURCE_POLICY_INCONSISTENT']);
});

test('B2P-ACC-03 the decision is deterministic and frozen; the input is not modified', () => {
  const policy = syntheticPolicy();
  const before = JSON.stringify(policy);
  const a = admit(policy);
  const b = admit(policy);
  assert.deepEqual(a.decision, b.decision);
  assert.equal(JSON.stringify(policy), before);
  assert.ok(Object.isFrozen(a.decision) && Object.isFrozen(a.decision.reasons));
  assert.throws(() => ((a.decision as unknown as Mutable).decision = 'ADMITTED'));
});

test('B2P-ACC-03 invalid Task A artifacts are ARTIFACT_VALIDATION_FAILED; both invalid leaves the estimate NOT_COMPUTABLE', () => {
  const brokenProfile = syntheticRuntimeProfile();
  brokenProfile.os = 'changed-after-seal';
  const brokenContract = syntheticReproContract();
  brokenContract.contractVersion = '9.9.9';
  const profileOnly = admit(syntheticPolicy(), syntheticReproContract(), brokenProfile);
  assertRejected(profileOnly, ['ARTIFACT_VALIDATION_FAILED']);
  assert.equal(profileOnly.decision.admissionEstimateMs, EXPECTED_ESTIMATE);
  const both = admit(syntheticPolicy(), brokenContract, brokenProfile);
  assertRejected(both, ['ARTIFACT_VALIDATION_FAILED']);
  assert.deepEqual(both.diagnostics.preflightRules, ['runtime_profile_failed_task_a_validation', 'repro_contract_failed_task_a_validation']);
  assert.equal(both.decision.admissionEstimateMs, NOT_COMPUTABLE);
  // Policy and artifact failures are both reported, each under its own reason.
  const withPolicy = admit(policyWith((p) => (p.time.graceMs = 3000)), brokenContract, brokenProfile);
  assertRejected(withPolicy, ['GRACE_OUT_OF_RANGE', 'ARTIFACT_VALIDATION_FAILED']);
});
