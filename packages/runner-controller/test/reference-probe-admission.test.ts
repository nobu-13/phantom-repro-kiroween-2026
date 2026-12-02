// HD-0031 WP-C C5: the probe's one-trial Admission and the 48-trial contract validation, and their agreement with the
// Controller's run deadline. Pure; nothing is executed or written.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeTrialBound, decideAdmission } from '../src/admission.ts';
import { decideRunDeadline } from '../src/deadline.ts';
import { REFERENCE_PROBE_CONTRACT_TRIALS, REFERENCE_PROBE_TRIAL_SLOT, decideReferenceProbeAdmission, isAdmittedReferenceProbe, isIssuedReferenceProbeAdmission } from '../src/reference-probe-admission.ts';
import { policyWith, syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { INTAKE, fixture, okPlan } from './support/reference-probe-c3c4-fixtures.ts';
import { PROBE_POLICY, RUNTIME } from './support/reference-probe-c5c6-fixtures.ts';

const F = fixture();
const decide = (over: Record<string, unknown> = {}) =>
  decideReferenceProbeAdmission({ runnerPolicy: PROBE_POLICY, runtimeProfile: RUNTIME.runtimeProfile, reproContract: INTAKE.reproContract, execution: F.execution, plan: F.plan.plan, planDigest: F.plan.planDigest, ...over } as never);
const rulesOf = (r: ReturnType<typeof decide>) => [...r.rules];
const P = PROBE_POLICY as unknown as { time: Record<string, number>; allowances: Record<string, number> };
const ONE_TRIAL = P.allowances.preflightAllowanceMs! + P.allowances.materializationAllowanceMs! + 205_000 + P.allowances.finalCleanupAllowanceMs!;

test('the probe slot is exactly trial index 0 / R1 / ctl-plain / trial 1, and the probe is admitted for one trial', () => {
  assert.deepEqual({ ...REFERENCE_PROBE_TRIAL_SLOT }, { trialIndex: 0, scenarioId: 'ctl-plain', cell: 'R1', trialNumber: 1 });
  assert.ok(Object.isFrozen(REFERENCE_PROBE_TRIAL_SLOT));
  const a = decide();
  assert.ok(isAdmittedReferenceProbe(a), JSON.stringify(a.rules));
  if (!isAdmittedReferenceProbe(a)) return;
  assert.equal(a.result.decision.decision, 'ADMITTED');
  assert.equal(a.result.admitted!.estimate.totalTrials, 1);
  assert.deepEqual(a.result.admitted!.estimate.scenarioBoundsMs, [{ scenarioId: 'ctl-plain', boundMs: 205_000 }]);
  assert.equal(a.probe.trialBoundMs, computeTrialBound(a.result.admitted!.policy));
  assert.equal(a.probe.admissionEstimateMs, ONE_TRIAL);
  assert.equal(a.result.decision.admissionEstimateMs, ONE_TRIAL);
  assert.equal(a.probe.runBudgetMs, P.time.runBudgetMs);
  assert.equal(a.executionBindingDigest, F.execution.executionBindingDigest);
  assert.equal(a.executionPermission, 'NOT_GRANTED');
  assert.ok(Object.isFrozen(a) && !isIssuedReferenceProbeAdmission({ ...a }));
});

test('the 48-trial contract is validated by the existing Admission and recorded apart; its estimate is never the probe budget', () => {
  const a = decide();
  if (!isAdmittedReferenceProbe(a)) return assert.fail('not admitted');
  assert.equal(a.contract.totalTrials, REFERENCE_PROBE_CONTRACT_TRIALS);
  assert.equal(a.contract.reproContractDigest, F.plan.plan.case.reproContractDigest);
  const full = decideAdmission({ runnerPolicy: PROBE_POLICY, runtimeProfile: RUNTIME.runtimeProfile, reproContract: INTAKE.reproContract });
  assert.equal(a.contract.admissionEstimateMs, full.decision.admissionEstimateMs);
  assert.notEqual(a.contract.admissionEstimateMs, a.probe.admissionEstimateMs);
  // A one-trial budget refuses the 48-trial contract run (as it must), and admits the probe.
  const tight = policyWith((p) => { p.resources.memoryMaxMiB = 512; p.time.runBudgetMs = ONE_TRIAL; });
  assert.deepEqual([...decideAdmission({ runnerPolicy: tight, runtimeProfile: RUNTIME.runtimeProfile, reproContract: INTAKE.reproContract }).decision.reasons], ['ESTIMATE_EXCEEDS_RUN_BUDGET']);
  const b = decide({ runnerPolicy: tight });
  assert.ok(isAdmittedReferenceProbe(b), JSON.stringify(b.rules));
  if (isAdmittedReferenceProbe(b)) assert.deepEqual(b.contract.reasons, ['ESTIMATE_EXCEEDS_RUN_BUDGET']);
});

test('budget and deadline agree: admitted exactly when the Controller\'s BEFORE_TRIAL check at the run start starts the trial', () => {
  for (const delta of [-60_001, -60_000, -1, 0, 1, 100_000]) {
    const budget = ONE_TRIAL + delta;
    const policy = policyWith((p) => { p.resources.memoryMaxMiB = 512; p.time.runBudgetMs = budget; });
    const a = decide({ runnerPolicy: policy });
    const admitted = isAdmittedReferenceProbe(a);
    assert.equal(admitted, budget >= ONE_TRIAL, String(delta));
    if (!admitted) assert.ok(rulesOf(a).includes('estimate_exceeds_run_budget'), String(delta));
    // The run starts after preflight and materialization at the latest; the trial must start then.
    const start = 1_000_000;
    const at = start + P.allowances.preflightAllowanceMs! + P.allowances.materializationAllowanceMs!;
    const d = decideRunDeadline({ policy, checkpoint: 'BEFORE_TRIAL', runStartMs: start, nowMs: at });
    if (admitted) assert.equal(d.decision, 'START_TRIAL', String(delta));
  }
  // The plan's runBudgetMs (wall + grace) is not the run's budget: a policy with that budget is refused.
  const small = policyWith((p) => { p.resources.memoryMaxMiB = 512; p.time.runBudgetMs = okPlan().plan.limits.runBudgetMs; });
  assert.ok(rulesOf(decide({ runnerPolicy: small })).includes('estimate_exceeds_run_budget'));
});

test('refusals: another contract, policy limits that are not the probe\'s, an invalid policy, another plan or a non-issued execution', () => {
  assert.ok(rulesOf(decide({ reproContract: syntheticReproContract() })).includes('contract_not_probe_case'));
  assert.ok(rulesOf(decide({ runnerPolicy: syntheticPolicy() })).includes('policy_limits_differ_from_probe'), 'synthetic memory 256 MiB is not the probe\'s 512');
  assert.ok(rulesOf(decide({ runnerPolicy: policyWith((p) => { p.resources.memoryMaxMiB = 512; p.time.graceMs = 2000; }) })).includes('policy_limits_differ_from_probe'));
  assert.ok(rulesOf(decide({ runnerPolicy: { ...syntheticPolicy(), extra: 1 } })).includes('policy_invalid'));
  assert.ok(rulesOf(decide({ planDigest: `sha256:${'0'.repeat(64)}` })).includes('plan_not_for_execution'));
  assert.ok(rulesOf(decide({ plan: { ...F.plan.plan } })).includes('plan_not_for_execution'));
  assert.deepEqual(rulesOf(decide({ execution: { ...F.execution } })), ['execution_not_issued']);
  for (const r of [decide({ reproContract: syntheticReproContract() }), decide({ runnerPolicy: syntheticPolicy() })]) {
    assert.ok(isIssuedReferenceProbeAdmission(r) && !isAdmittedReferenceProbe(r));
    assert.equal((r as { result: { decision: { decision: string } } }).result.decision.decision, 'ADMISSION_REJECTED');
  }
});
