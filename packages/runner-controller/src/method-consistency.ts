// Engagement methodId consistency preflight (b2-p0-design-closure.md §2.3, HD-B2P-02 APPROVED, B2P-ACC-35).
// Runs before any VM is created. Task A's own validators run first. The outcome is a closed classification
// whose causes are never mixed:
//   - ARTIFACT_VALIDATION_FAILED: the RuntimeProfile and/or the ReproContract failed Task A validation.
//     The methodId comparison is not performed, because consistency is only defined between validated
//     artifacts. When both fail, both artifact rules are reported under this one reason.
//   - ENGAGEMENT_METHOD_MISMATCH: both artifacts passed Task A validation and a methodId does not match.
// Either outcome rejects the whole run at Admission (no RunRecord, no VM). Task A is read only.
import {
  validateReproContract,
  validateRuntimeProfile,
  type ReproContract,
  type RuntimeProfile,
} from '@phantom-repro/verifier-core';

// The only engagement method this Runner implements (HD-B2P-02). A change of strace options, traced
// syscalls, fail-closed conditions or artifact binding requires /v2, never reuse of this value.
export const RUNNER_ENGAGEMENT_METHOD_ID = 'node-external-file-access-trace/v1' as const;

export const ARTIFACT_VALIDATION_RULES = Object.freeze([
  'runtime_profile_failed_task_a_validation',
  'repro_contract_failed_task_a_validation',
] as const);
export type ArtifactValidationRule = (typeof ARTIFACT_VALIDATION_RULES)[number];

export const METHOD_MISMATCH_RULES = Object.freeze([
  'runtime_profile_engagement_unavailable',
  'runtime_profile_method_mismatch',
  'contract_engagement_method_mismatch',
] as const);
export type MethodMismatchRule = (typeof METHOD_MISMATCH_RULES)[number];

export type PreflightRule = ArtifactValidationRule | MethodMismatchRule;

export type MethodConsistencyResult =
  | { readonly ok: true; readonly runtimeProfile: RuntimeProfile; readonly reproContract: ReproContract }
  | {
      readonly ok: false;
      readonly reason: 'ARTIFACT_VALIDATION_FAILED';
      readonly rules: readonly ArtifactValidationRule[];
      // The Task A-validated contract, when it validated, so that trial counts stay computable.
      readonly reproContract?: ReproContract;
    }
  | {
      readonly ok: false;
      readonly reason: 'ENGAGEMENT_METHOD_MISMATCH';
      readonly rules: readonly MethodMismatchRule[];
      readonly reproContract: ReproContract;
    };

export function checkEngagementMethodConsistency(runtimeProfileInput: unknown, reproContractInput: unknown): MethodConsistencyResult {
  const profile = validateRuntimeProfile(runtimeProfileInput);
  const contract = validateReproContract(reproContractInput);

  if (!profile.ok || !contract.ok) {
    const rules: ArtifactValidationRule[] = [];
    if (!profile.ok) rules.push('runtime_profile_failed_task_a_validation');
    if (!contract.ok) rules.push('repro_contract_failed_task_a_validation');
    const failure = { ok: false as const, reason: 'ARTIFACT_VALIDATION_FAILED' as const, rules: Object.freeze(rules) };
    return Object.freeze(contract.ok ? { ...failure, reproContract: contract.value } : failure);
  }

  const rules: MethodMismatchRule[] = [];
  const engagement = profile.value.capabilities.engagementObservation;
  // §2.3 (1): the profile must say the method is available and name exactly this Runner's method.
  if (engagement.available !== true) rules.push('runtime_profile_engagement_unavailable');
  else if (engagement.methodId !== RUNNER_ENGAGEMENT_METHOD_ID) rules.push('runtime_profile_method_mismatch');
  // §2.3 (2): every engagement observation, required or not; an unknown methodId is never ignored.
  if (contract.value.engagementObservations.some((e) => e.methodId !== RUNNER_ENGAGEMENT_METHOD_ID)) rules.push('contract_engagement_method_mismatch');

  if (rules.length === 0) return Object.freeze({ ok: true as const, runtimeProfile: profile.value, reproContract: contract.value });
  return Object.freeze({ ok: false as const, reason: 'ENGAGEMENT_METHOD_MISMATCH' as const, rules: Object.freeze(rules), reproContract: contract.value });
}
