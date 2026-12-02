// TA-ACC-25/26/27 (digest part) and RFC 8785 conformance of the delegated canonicalizer.
// Requires the `canonicalize` dependency to be installed.
import assert from 'node:assert/strict';
import test from 'node:test';
import canonicalize from 'canonicalize';
import { computeArtifactDigest } from '../src/digest/digest.ts';
import { validateCandidate } from '../src/validation/artifacts.ts';
import type { ValidationResult } from '../src/validation/issues.ts';
import { validateJsonValue } from '../src/validation/json-policy.ts';
import { validateReproContract } from '../src/validation/repro-contract.ts';
import { validateRunRecord } from '../src/validation/run-record.ts';
import { assertAccepted, assertRejected } from './support/assert-result.ts';
import { fakeDigest, seal, syntheticCandidate, syntheticReproContract, syntheticRunRecord } from './support/synthetic-fixtures.ts';

const DIGEST = /^sha256:[0-9a-f]{64}$/;

function digestOf(artifact: unknown): string {
  const result = computeArtifactDigest(artifact);
  assert.ok(result.ok, result.ok ? '' : JSON.stringify(result.issues));
  return result.value;
}

test('RFC 8785 §3.2.2/§3.2.3 sample canonicalizes to the published output', () => {
  // Input and expected output are copied from RFC 8785 §3.2.2 and §3.2.3 (line wraps removed).
  const input = String.raw`{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/","literals":[null,true,false]}`;
  const expected = String.raw`{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\u000f\nA'B\"\\\\\"/"}`;
  assert.equal(canonicalize(JSON.parse(input)), expected);
});

test('JCS acceptance is not PHANTOM policy acceptance', () => {
  // The JCS library serialises -0 as 0 and accepts 1e30; the PHANTOM policy rejects both first.
  // The JCS library serialises -0 as 0; the PHANTOM policy rejects -0 before canonicalization.
  assert.equal(canonicalize({ v: -0 }), '{"v":0}');
  assertRejected(validateJsonValue({ v: -0 }), 'negative_zero', 'artifact_invalid');
});

test('digest has the sha256:<64 lowercase hex> form', () => {
  assert.match(digestOf(syntheticRunRecord('R0')), DIGEST);
});

test('same logical artifact gives the same digest', () => {
  assert.equal(digestOf(syntheticRunRecord('P1')), digestOf(syntheticRunRecord('P1')));
});

test('property insertion order does not change the digest', () => {
  const original = syntheticRunRecord('R1');
  const reversed = Object.fromEntries(Object.entries(original).reverse());
  assert.notDeepEqual(Object.keys(reversed), Object.keys(original));
  assert.equal(digestOf(reversed), digestOf(original));
});

test('artifactType is part of the envelope', () => {
  const run = syntheticRunRecord('R0');
  assert.notEqual(digestOf(run), digestOf({ ...run, artifactType: 'Candidate' }));
});

test('schemaVersion is part of the envelope', () => {
  const run = syntheticRunRecord('R0');
  assert.notEqual(digestOf(run), digestOf({ ...run, schemaVersion: '2' }));
});

test('own digest field value does not change the digest', () => {
  const run = syntheticRunRecord('P0');
  const other = { ...run, digest: fakeDigest('another-self-value') };
  const without = { ...run };
  delete without.digest;
  assert.equal(digestOf(run), digestOf(other));
  assert.equal(digestOf(run), digestOf(without));
});

test('a referenced digest inside the payload changes the digest', () => {
  const run = syntheticRunRecord('P0');
  assert.notEqual(digestOf(run), digestOf({ ...run, candidateDigest: fakeDigest('other-candidate') }));
});

test('forbidden numbers are rejected before hashing', () => {
  assertRejected(computeArtifactDigest({ ...syntheticRunRecord('R0'), trialNumber: -0 }), 'negative_zero', 'artifact_invalid');
  assertRejected(computeArtifactDigest({ ...syntheticRunRecord('R0'), trialNumber: Number.NaN }), 'nan', 'artifact_invalid');
  assertRejected(computeArtifactDigest({ ...syntheticRunRecord('R0'), trialNumber: Number.POSITIVE_INFINITY }), 'infinity', 'artifact_invalid');
  const contract = syntheticReproContract();
  contract.limitations = [-0];
  assertRejected(computeArtifactDigest(contract), 'negative_zero', 'observation_contract_missing');
});

test('a canonical integer string is accepted and hashed as a string', () => {
  const run = syntheticRunRecord('R0');
  run.observations = [{ observableId: 'obs-big', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: '9007199254740993' }];
  assert.match(digestOf(run), DIGEST);
});

test('an unsafe number in an exact-integer field is rejected (trialNumber)', () => {
  assertRejected(validateRunRecord(seal({ ...syntheticRunRecord('R0'), trialNumber: 2 ** 53 })), 'unsafe_integer', 'artifact_invalid');
  const contract = syntheticReproContract();
  ((contract.scenarios as Record<string, unknown>[])[0] as Record<string, unknown>).trials = { R0: 2 ** 60, R1: 3, P0: 3, P1: 3 };
  assertRejected(validateReproContract(seal(contract)), 'unsafe_integer', 'observation_contract_missing');
});

test('a general numeric observation is not rejected for being integral outside the safe range', () => {
  const run = syntheticRunRecord('R0');
  run.observations = [{ observableId: 'obs-count', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: 1e30 }];
  assertAccepted(validateRunRecord(seal(run)));
  assert.match(digestOf(run), DIGEST);
});

test('self digest: recomputation must match the declared digest', () => {
  type Validate = (input: unknown) => ValidationResult<unknown>;
  const cases: readonly (readonly [Validate, () => Record<string, unknown>, string, Record<string, unknown>, 'artifact_invalid' | 'observation_contract_missing'])[] = [
    [validateRunRecord, () => syntheticRunRecord('P1'), 'RunRecord', { trialNumber: 2 }, 'artifact_invalid'],
    [validateCandidate, syntheticCandidate, 'Candidate', { generatorId: 'other-generator' }, 'artifact_invalid'],
    [validateReproContract, syntheticReproContract, 'ReproContract', { limitations: ['変更後の内容'] }, 'observation_contract_missing'],
  ];
  for (const [validate, make, name, change, code] of cases) {
    const artifact = make();
    assertAccepted(validate(artifact));
    // Well-formed but wrong digest value.
    assertRejected(validate({ ...artifact, digest: fakeDigest('not-the-real-digest') }), 'self_digest_mismatch', code);
    // Content changed after sealing, own digest left as before.
    const result = validate({ ...artifact, ...change });
    assertRejected(result, 'self_digest_mismatch', code);
    if (!result.ok) assert.ok(result.issues.every((issue) => issue.rule !== 'evidence_binding_mismatch'), name);
  }
});

test('self digest: a content change without re-sealing is detected, re-sealing restores validity', () => {
  const run = syntheticRunRecord('R1');
  assertAccepted(validateRunRecord(run));
  const tampered = { ...run, executionStatus: 'interrupted' };
  assertRejected(validateRunRecord(tampered), 'self_digest_mismatch', 'artifact_invalid');
  assertAccepted(validateRunRecord(seal(tampered)));
});

test('missing artifactType or schemaVersion is rejected', () => {
  const noType = syntheticRunRecord('R0');
  delete noType.artifactType;
  assertRejected(computeArtifactDigest(noType), 'required_field_missing', 'artifact_invalid');
  const noVersion = syntheticRunRecord('R0');
  delete noVersion.schemaVersion;
  assertRejected(computeArtifactDigest(noVersion), 'required_field_missing', 'artifact_invalid');
});
