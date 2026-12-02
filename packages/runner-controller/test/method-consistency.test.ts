// B2P-ACC-35: engagement methodId preflight before any VM; Task A validators run first (U・I).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGateLayer, validateReproContract, validateRuntimeProfile } from '@phantom-repro/verifier-core';
import {
  ARTIFACT_VALIDATION_RULES,
  METHOD_MISMATCH_RULES,
  RUNNER_ENGAGEMENT_METHOD_ID,
  checkEngagementMethodConsistency,
  decideAdmission,
} from '../src/index.ts';
import { seal, syntheticGateInput, syntheticPolicy, syntheticReproContract, syntheticRuntimeProfile } from './support/fixtures.ts';

// [reason, ...rules], so every assertion checks the closed reason as well as its rules.
const rules = (profile: unknown, contract: unknown): string[] => {
  const r = checkEngagementMethodConsistency(profile, contract);
  return r.ok ? [] : [r.reason, ...r.rules];
};
const AVF = 'ARTIFACT_VALIDATION_FAILED';
const EMM = 'ENGAGEMENT_METHOD_MISMATCH';

test('B2P-ACC-35 the methodId is fixed to node-external-file-access-trace/v1', () => {
  assert.equal(RUNNER_ENGAGEMENT_METHOD_ID, 'node-external-file-access-trace/v1');
});

test('B2P-ACC-35 consistent inputs pass and return the Task A-validated artifacts', () => {
  const profile = syntheticRuntimeProfile();
  const contract = syntheticReproContract();
  assert.equal(validateRuntimeProfile(profile).ok, true);
  assert.equal(validateReproContract(contract).ok, true);
  const r = checkEngagementMethodConsistency(profile, contract);
  assert.equal(r.ok, true);
});

test('B2P-ACC-35 RuntimeProfile method mismatch, unknown value or available=false is rejected', () => {
  const contract = syntheticReproContract();
  for (const methodId of ['strace-f-file-access/v1', 'node-external-file-access-trace/v2', 'node-external-file-access-trace/V1', 'method-synthetic'])
    assert.deepEqual(rules(syntheticRuntimeProfile({ available: true, methodId }), contract), [EMM, 'runtime_profile_method_mismatch'], methodId);
  assert.deepEqual(rules(syntheticRuntimeProfile({ available: false }), contract), [EMM, 'runtime_profile_engagement_unavailable']);
});

test('B2P-ACC-35 every contract engagement must use the method, required or not', () => {
  const profile = syntheticRuntimeProfile();
  const mismatchOptional = syntheticReproContract([
    { engagementId: 'engagement-target', required: true, methodId: RUNNER_ENGAGEMENT_METHOD_ID },
    { engagementId: 'engagement-extra', required: false, methodId: 'unknown-method/v1' },
  ]);
  assert.equal(validateReproContract(mismatchOptional).ok, true);
  assert.deepEqual(rules(profile, mismatchOptional), [EMM, 'contract_engagement_method_mismatch']);
  const mismatchRequired = syntheticReproContract([{ engagementId: 'engagement-target', required: true, methodId: 'node-external-file-access-trace/v2' }]);
  assert.deepEqual(rules(profile, mismatchRequired), [EMM, 'contract_engagement_method_mismatch']);
});

test('B2P-ACC-35 inputs that fail Task A validation are ARTIFACT_VALIDATION_FAILED, not a method mismatch', () => {
  const tampered = syntheticRuntimeProfile();
  tampered.os = 'changed-after-seal';
  assert.equal(validateRuntimeProfile(tampered).ok, false);
  assert.deepEqual(rules(tampered, syntheticReproContract()), [AVF, 'runtime_profile_failed_task_a_validation']);
  // Task A forbids methodId when available = false.
  const contradictory = syntheticRuntimeProfile({ available: false, methodId: RUNNER_ENGAGEMENT_METHOD_ID });
  assert.equal(validateRuntimeProfile(contradictory).ok, false);
  assert.deepEqual(rules(contradictory, syntheticReproContract()), [AVF, 'runtime_profile_failed_task_a_validation']);
  // Task A requires methodId when available = true.
  const missingMethod = syntheticRuntimeProfile({ available: true });
  assert.deepEqual(rules(missingMethod, syntheticReproContract()), [AVF, 'runtime_profile_failed_task_a_validation']);
  const emptyMethod = syntheticReproContract([{ engagementId: 'engagement-target', required: true, methodId: '' }]);
  assert.deepEqual(rules(syntheticRuntimeProfile(), emptyMethod), [AVF, 'repro_contract_failed_task_a_validation']);
  const tamperedContract = syntheticReproContract();
  tamperedContract.contractVersion = '9.9.9';
  assert.deepEqual(rules(syntheticRuntimeProfile(), tamperedContract), [AVF, 'repro_contract_failed_task_a_validation']);
  assert.deepEqual(rules(null, null), [AVF, 'runtime_profile_failed_task_a_validation', 'repro_contract_failed_task_a_validation']);
});

test('B2P-ACC-35 a mismatch is an Admission rejection: ENGAGEMENT_METHOD_MISMATCH, no RunRecord, no plan', () => {
  const result = decideAdmission({
    runnerPolicy: syntheticPolicy(),
    runtimeProfile: syntheticRuntimeProfile({ available: true, methodId: 'strace-f-file-access/v1' }),
    reproContract: syntheticReproContract(),
  });
  assert.equal(result.decision.decision, 'ADMISSION_REJECTED');
  assert.deepEqual(result.decision.reasons, ['ENGAGEMENT_METHOD_MISMATCH']);
  assert.equal(result.admitted, undefined);
  assert.ok(!JSON.stringify(result).includes('RunRecord'));
});

test('B2P-ACC-35 (I) Task A itself does not compare methodIds, which is why the Runner preflight exists', () => {
  // Same synthetic input, but the profile names a different method than the contract.
  const input = syntheticGateInput();
  input.runtimeProfile = seal({
    ...input.runtimeProfile,
    capabilities: { engagementObservation: { available: true, methodId: 'other-method/v1' }, changeApplicationEvidence: true },
  });
  input.runRecords = syntheticGateInput().runRecords.map((r) => seal({ ...r, runtimeProfileDigest: input.runtimeProfile.digest }));
  const s5 = runGateLayer(input).gates.find((g) => g.stage === 'S5');
  assert.equal(s5?.status, 'CLEAR');
  // The Runner rejects the same pair before any VM is created.
  assert.deepEqual(rules(input.runtimeProfile, input.contract), [EMM, 'runtime_profile_method_mismatch']);
});

test('B2P-ACC-35 simultaneous failures are classified without mixing causes', () => {
  const mismatchedContract = syntheticReproContract([{ engagementId: 'engagement-target', required: true, methodId: 'other-method/v1' }]);
  const mismatchedProfile = syntheticRuntimeProfile({ available: true, methodId: 'other-method/v1' });
  const brokenProfile = syntheticRuntimeProfile();
  brokenProfile.os = 'changed-after-seal';
  const brokenContract = syntheticReproContract([{ engagementId: 'engagement-target', required: true, methodId: 'other-method/v1' }]);
  brokenContract.contractVersion = '9.9.9';
  // Invalid profile + valid but mismatched contract: only the validation failure; no methodId comparison.
  assert.deepEqual(rules(brokenProfile, mismatchedContract), [AVF, 'runtime_profile_failed_task_a_validation']);
  // Valid but mismatched profile + invalid contract.
  assert.deepEqual(rules(mismatchedProfile, brokenContract), [AVF, 'repro_contract_failed_task_a_validation']);
  // Both invalid.
  assert.deepEqual(rules(brokenProfile, brokenContract), [AVF, 'runtime_profile_failed_task_a_validation', 'repro_contract_failed_task_a_validation']);
  // Both valid, both mismatched.
  assert.deepEqual(rules(mismatchedProfile, mismatchedContract), [EMM, 'runtime_profile_method_mismatch', 'contract_engagement_method_mismatch']);
  // The rules of one reason never appear under the other.
  for (const [p, c] of [[brokenProfile, mismatchedContract], [mismatchedProfile, brokenContract], [brokenProfile, brokenContract], [mismatchedProfile, mismatchedContract], [null, 'x']] as const) {
    const r = checkEngagementMethodConsistency(p, c);
    assert.equal(r.ok, false);
    if (r.ok) continue;
    const allowed: readonly string[] = r.reason === AVF ? ARTIFACT_VALIDATION_RULES : METHOD_MISMATCH_RULES;
    for (const rule of r.rules) assert.ok(allowed.includes(rule), `${r.reason}: ${rule}`);
  }
});

test('B2P-ACC-35 an Admission with an invalid Task A artifact is ARTIFACT_VALIDATION_FAILED, never also ENGAGEMENT_METHOD_MISMATCH', () => {
  const brokenProfile = syntheticRuntimeProfile({ available: true, methodId: 'other-method/v1' });
  brokenProfile.cpu = 'changed-after-seal';
  const result = decideAdmission({
    runnerPolicy: syntheticPolicy(),
    runtimeProfile: brokenProfile,
    reproContract: syntheticReproContract([{ engagementId: 'engagement-target', required: true, methodId: 'other-method/v1' }]),
  });
  assert.equal(result.decision.decision, 'ADMISSION_REJECTED');
  assert.deepEqual(result.decision.reasons, [AVF]);
  assert.deepEqual(result.diagnostics.preflightRules, ['runtime_profile_failed_task_a_validation']);
  assert.equal(result.admitted, undefined);
  assert.ok(!JSON.stringify(result).includes('RunRecord'));
  // The contract itself validated, so the estimate stays computable.
  assert.notEqual(result.decision.admissionEstimateMs, 'NOT_COMPUTABLE');
});
