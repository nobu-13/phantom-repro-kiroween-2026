// Schema validation of the remaining contracts (requirements.md §3.1–3.2, 3.4–3.5, 3.7–3.10).
// Shape only. No verdict, binding-value, disclosure or self-consistency (S2) checks are claimed here.
import test from 'node:test';
import {
  validateApprovalRecord,
  validateCandidate,
  validateChangeSet,
  validateProjectRequest,
  validatePublicVerificationSummary,
  validateRuntimeProfile,
  validateShareManifest,
  validateVerificationReport,
} from '../src/validation/artifacts.ts';
import type { ValidationResult } from '../src/validation/issues.ts';
import assert from 'node:assert/strict';
import { checkRuntimeProfileUsability, CURRENT_REPOSITORY_POLICY } from '../src/policy/repository-policy.ts';
import { assertAccepted, assertRejected } from './support/assert-result.ts';
import * as fixtures from './support/synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;
type Validator = (input: unknown) => ValidationResult<unknown>;
const CODE = 'artifact_invalid';

const CASES: readonly (readonly [string, Validator, () => Mutable, string])[] = [
  ['ProjectRequest', validateProjectRequest, fixtures.syntheticProjectRequest, 'requestId'],
  ['RuntimeProfile', validateRuntimeProfile, fixtures.syntheticRuntimeProfile, 'measuredPassEnabled'],
  ['ChangeSet', validateChangeSet, fixtures.syntheticChangeSet, 'afterArtifactDigest'],
  ['Candidate', validateCandidate, fixtures.syntheticCandidate, 'candidateOrigin'],
  ['VerificationReport', validateVerificationReport, fixtures.syntheticVerificationReport, 'limitations'],
  ['ShareManifest', validateShareManifest, fixtures.syntheticShareManifest, 'publicVerificationSummaryDigest'],
  ['ApprovalRecord', validateApprovalRecord, fixtures.syntheticApprovalRecord, 'targetDigest'],
  ['PublicVerificationSummary', validatePublicVerificationSummary, fixtures.syntheticPublicVerificationSummary, 'unverifiedScope'],
];

for (const [name, validate, make, requiredKey] of CASES) {
  test(`${name}: synthetic fixture is accepted`, () => assertAccepted(validate(make())));

  test(`${name}: missing required field is rejected`, () => {
    const artifact = make();
    delete artifact[requiredKey];
    assertRejected(validate(artifact), 'required_field_missing', CODE);
  });

  test(`${name}: unknown field is rejected`, () => assertRejected(validate({ ...make(), unexpected: 1 }), 'unknown_field', CODE));

  test(`${name}: wrong artifactType / schemaVersion / digest form are rejected`, () => {
    assertRejected(validate({ ...make(), artifactType: 'RunRecord' }), 'artifact_type_mismatch', CODE);
    assertRejected(validate({ ...make(), schemaVersion: '2' }), 'unsupported_schema_version', CODE);
    assertRejected(validate({ ...make(), digest: `sha256:${'A'.repeat(64)}` }), 'digest_uppercase_hex', CODE);
  });

  test(`${name}: forbidden numbers are rejected`, () => assertRejected(validate({ ...make(), extraNumber: -0 }), 'negative_zero', CODE));
}

test('forbidden fields named in the contracts are rejected', () => {
  const forbidden: readonly (readonly [Validator, () => Mutable, string])[] = [
    [validateProjectRequest, fixtures.syntheticProjectRequest, 'hostPath'],
    [validateProjectRequest, fixtures.syntheticProjectRequest, 'shareApproval'],
    [validateCandidate, fixtures.syntheticCandidate, 'verdict'],
    [validateCandidate, fixtures.syntheticCandidate, 'evidenceClass'],
    [validateCandidate, fixtures.syntheticCandidate, 'provenanceAssurance'],
    [validateCandidate, fixtures.syntheticCandidate, 'independence'],
    [validateVerificationReport, fixtures.syntheticVerificationReport, 'privateObservations'],
    [validateShareManifest, fixtures.syntheticShareManifest, 'verificationReportDigest'],
    [validateShareManifest, fixtures.syntheticShareManifest, 'runRecordDigests'],
    [validateApprovalRecord, fixtures.syntheticApprovalRecord, 'expiresAt'],
    [validatePublicVerificationSummary, fixtures.syntheticPublicVerificationSummary, 'runId'],
    [validatePublicVerificationSummary, fixtures.syntheticPublicVerificationSummary, 'referenceSnapshotDigest'],
    [validateChangeSet, fixtures.syntheticChangeSet, 'p1Specification'],
  ];
  for (const [validate, make, key] of forbidden) assertRejected(validate({ ...make(), [key]: 'x' }), 'forbidden_field', CODE);
});

test('classification mixing is rejected (TA-ACC-13, shape part)', () => {
  assertRejected(validateCandidate({ ...fixtures.syntheticCandidate(), candidateOrigin: 'measured' }), 'classification_mixing', CODE);
  assertRejected(validateCandidate({ ...fixtures.syntheticCandidate(), candidateOrigin: 'handmade' }), 'deprecated_classification_value', CODE);
  assertRejected(validateCandidate({ ...fixtures.syntheticCandidate(), candidateOrigin: 'auto_generated' }), 'deprecated_classification_value', CODE);
  assertRejected(
    validateVerificationReport({ ...fixtures.syntheticVerificationReport(), evidenceClass: 'runner_recorded' }),
    'classification_mixing',
    CODE,
  );
  assertRejected(
    validateVerificationReport({ ...fixtures.syntheticVerificationReport(), candidateOrigin: 'self_run_private' }),
    'classification_mixing',
    CODE,
  );
});

test('VerificationReport: independence other than self_run_private is rejected', () => {
  for (const independence of ['replayable_by_recipient', 'third_party_verified'])
    assertRejected(
      validateVerificationReport({ ...fixtures.syntheticVerificationReport(), independence }),
      'independence_not_permitted_in_task_a',
      CODE,
    );
});

test('VerificationReport: required limitation statements and unverified scope are mandatory', () => {
  assertRejected(
    validateVerificationReport({ ...fixtures.syntheticVerificationReport(), limitations: ['限界'] }),
    'required_limitation_statement_missing',
    CODE,
  );
  assertRejected(validateVerificationReport({ ...fixtures.syntheticVerificationReport(), unverifiedScope: [] }), 'array_too_short', CODE);
});

test('VerificationReport: reason / detail registry is enforced', () => {
  const withAxis = (axis: Mutable): Mutable => ({ ...fixtures.syntheticVerificationReport(), axes: [axis] });
  const base = { axis: 'A4', verdict: 'UNVERIFIED', evidenceRefs: [] };
  assertRejected(validateVerificationReport(withAxis({ ...base, reasonCode: 'mystery' })), 'unknown_reason_code', CODE);
  assertRejected(validateVerificationReport(withAxis({ ...base, reasonCode: 'unsupported_runtime', detail: 'mystery' })), 'unknown_detail', CODE);
  assertRejected(
    validateVerificationReport(withAxis({ ...base, reasonCode: 'evidence_incomplete', detail: 'target_not_engaged' })),
    'invalid_reason_detail_pair',
    CODE,
  );
  assertRejected(validateVerificationReport(withAxis({ ...base, detail: 'measured_pass_disabled' })), 'detail_without_reason_code', CODE);
  assertRejected(validateVerificationReport(withAxis({ ...base, verdict: 'PARTIAL_PASS' })), 'unknown_enum_value', CODE);
});

test('VerificationReport: comparisons cannot carry observation values', () => {
  const report = fixtures.syntheticVerificationReport();
  report.comparisons = [{ scenarioId: 's', observableId: 'o', relation: 'EXACT', result: 'match', referenceValue: 1 }];
  assertRejected(validateVerificationReport(report), 'forbidden_field', CODE);
});

test('RuntimeProfile: floating version specifiers are rejected, SemVer is not required', () => {
  for (const version of ['^22.0.0', '~22.1.0', '22.x', '*', 'latest', '>=22.18.0', '22 || 24'])
    assertRejected(
      validateRuntimeProfile({ ...fixtures.syntheticRuntimeProfile(), runtime: { kind: 'node', version } }),
      'floating_version',
      CODE,
    );
  for (const version of ['22', 'v22.18.0', '22.18.0-custom.1'])
    assertAccepted(validateRuntimeProfile(fixtures.seal({ ...fixtures.syntheticRuntimeProfile(), runtime: { kind: 'node', version } })));
  assertRejected(validateRuntimeProfile({ ...fixtures.syntheticRuntimeProfile(), minimumTrials: 2 }), 'trials_below_minimum', CODE);
});

test('RuntimeProfile: measuredPassEnabled is a structural boolean', () => {
  for (const measuredPassEnabled of [false, true])
    assertAccepted(validateRuntimeProfile(fixtures.seal({ ...fixtures.syntheticRuntimeProfile(), measuredPassEnabled })));
  assertRejected(validateRuntimeProfile({ ...fixtures.syntheticRuntimeProfile(), measuredPassEnabled: 'false' }), 'expected_boolean', CODE);
});

test('RuntimeProfile: under the current repository policy, measuredPassEnabled=true is not usable', () => {
  assert.equal(CURRENT_REPOSITORY_POLICY.measuredPassAllowed, false);
  assert.deepEqual(checkRuntimeProfileUsability({ measuredPassEnabled: true }), {
    usable: false,
    rule: 'measured_pass_not_allowed_by_repository_policy',
  });
  assert.deepEqual(checkRuntimeProfileUsability({ measuredPassEnabled: false }), { usable: true });
  // A later, separately approved policy can enable it without changing artifact validation.
  assert.deepEqual(checkRuntimeProfileUsability({ measuredPassEnabled: true }, { policyId: 'hypothetical-later-policy', measuredPassAllowed: true }), {
    usable: true,
  });
});

test('identifiers and labels: non-empty, no control characters, no further syntax', () => {
  assertAccepted(validateProjectRequest(fixtures.seal({ ...fixtures.syntheticProjectRequest(), requestId: 'request/with spaces#1' })));
  for (const requestId of ['', 'a\u0000b', 'line\nbreak', 'del\u007f'])
    assertRejected(validateProjectRequest({ ...fixtures.syntheticProjectRequest(), requestId }), 'invalid_label', CODE);
});

test('ChangeSet: before and after must differ', () => {
  const changeSet = fixtures.syntheticChangeSet();
  changeSet.afterArtifactDigest = changeSet.beforeArtifactDigest;
  assertRejected(validateChangeSet(fixtures.seal(changeSet)), 'change_set_without_difference', CODE);
});

test('ChangeSet: before/after artifact digests are required, patchDigest is optional and no substitute', () => {
  assertAccepted(validateChangeSet(fixtures.seal({ ...fixtures.syntheticChangeSet(), patchDigest: fixtures.fakeDigest('patch') })));
  for (const key of ['beforeArtifactDigest', 'afterArtifactDigest']) {
    const changeSet: Mutable = { ...fixtures.syntheticChangeSet(), patchDigest: fixtures.fakeDigest('patch') };
    delete changeSet[key];
    assertRejected(validateChangeSet(fixtures.seal(changeSet)), 'required_field_missing', CODE);
  }
  assertRejected(validateChangeSet({ ...fixtures.syntheticChangeSet(), afterVersion: '^1.1.0' }), 'floating_version', CODE);
});

test('Candidate / ShareManifest: unsafe paths and .git are rejected', () => {
  for (const path of ['/etc/passwd', '../outside', 'a/../b', 'C:\\x', 'D:relative', '\\\\server\\share', 'a\\b', ''])
    assertRejected(
      validateCandidate({ ...fixtures.syntheticCandidate(), files: [{ path, digest: fixtures.fakeDigest('f') }] }),
      'unsafe_path',
      CODE,
    );
  assertRejected(
    validateShareManifest({ ...fixtures.syntheticShareManifest(), files: [{ path: 'phantom/.git/HEAD', digest: fixtures.fakeDigest('g') }] }),
    'git_history_forbidden',
    CODE,
  );
});

test('PublicVerificationSummary: axes cannot carry evidence references', () => {
  const summary = fixtures.syntheticPublicVerificationSummary();
  summary.axes = [{ axis: 'A1', verdict: 'UNVERIFIED', reasonCode: 'evidence_incomplete', evidenceRefs: [] }];
  assertRejected(validatePublicVerificationSummary(summary), 'forbidden_field', CODE);
});
