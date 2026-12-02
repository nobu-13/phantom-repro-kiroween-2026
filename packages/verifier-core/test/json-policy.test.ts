// PHANTOM JSON policy, digest string format and digest envelope construction (design.md §2.6).
// These tests do not need the canonicalize package.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDigestEnvelope } from '../src/digest/envelope.ts';
import { validateDigestString } from '../src/digest/format.ts';
import { validateCanonicalIntegerString, validateJsonValue } from '../src/validation/json-policy.ts';
import { assertAccepted, assertRejected } from './support/assert-result.ts';
import { fakeDigest, syntheticReproContract, syntheticRunRecord } from './support/synthetic-fixtures.ts';

test('digest string: lowercase sha256 hex is accepted', () => {
  assertAccepted(validateDigestString(`sha256:${'0123456789abcdef'.repeat(4)}`));
});

test('digest string: uppercase hex is rejected', () => {
  assertRejected(validateDigestString(`sha256:${'0123456789ABCDEF'.repeat(4)}`), 'digest_uppercase_hex', 'artifact_invalid');
});

test('digest string: malformed representations are rejected', () => {
  const hex = 'a'.repeat(64);
  for (const value of [`SHA256:${hex}`, `sha-256:${hex}`, `sha512:${hex}`, hex, `sha256:${'a'.repeat(63)}`, `sha256:${'a'.repeat(65)}`, `sha256:${'g'.repeat(64)}`, ` sha256:${hex}`])
    assertRejected(validateDigestString(value), 'digest_malformed', 'artifact_invalid');
  assertRejected(validateDigestString(42), 'expected_digest_string', 'artifact_invalid');
});

test('number policy: -0 is rejected', () => {
  assertRejected(validateJsonValue(-0), 'negative_zero', 'artifact_invalid');
  assertRejected(validateJsonValue({ a: [1, -0] }), 'negative_zero', 'artifact_invalid');
  assertAccepted(validateJsonValue(0));
});

test('number policy: NaN and Infinity are rejected', () => {
  assertRejected(validateJsonValue(Number.NaN), 'nan', 'artifact_invalid');
  assertRejected(validateJsonValue({ v: Number.POSITIVE_INFINITY }), 'infinity', 'artifact_invalid');
  assertRejected(validateJsonValue([Number.NEGATIVE_INFINITY]), 'infinity', 'artifact_invalid');
});

test('number policy: a general finite number is not rejected for being integral beyond the safe range', () => {
  // Number.isSafeInteger applies only to fields with exact integer semantics (see run-record tests).
  for (const value of [Number.MAX_SAFE_INTEGER + 1, -(2 ** 60), 1e30, Number.MAX_VALUE, 0.1, Number.MIN_SAFE_INTEGER])
    assertAccepted(validateJsonValue({ observation: value }));
});

test('canonical integer strings are accepted, non-canonical ones rejected', () => {
  for (const value of ['0', '7', '-7', '9007199254740993', '-123456789012345678901234567890'])
    assertAccepted(validateCanonicalIntegerString(value));
  for (const value of ['-0', '+1', '01', '00', '', ' 1', '1.0', '1e3', 7])
    assertRejected(validateCanonicalIntegerString(value), 'non_canonical_integer_string', 'artifact_invalid');
  // A canonical integer string is a plain string to the JSON policy.
  assertAccepted(validateJsonValue({ big: '9007199254740993' }));
});

test('unsupported values are not converted implicitly', () => {
  const cases: [unknown, string][] = [
    [undefined, 'unsupported_value'],
    [{ a: undefined }, 'unsupported_value'],
    [10n, 'unsupported_value'],
    [() => 1, 'unsupported_value'],
    [{ toJSON: () => 1 }, 'unsupported_value'],
    [new Date(0), 'non_plain_object'],
    [new Map(), 'non_plain_object'],
    [Object(1), 'non_plain_object'],
    ['\ud800', 'lone_surrogate'],
    [{ ['\udc00']: 1 }, 'lone_surrogate'],
    [[1, , 3], 'non_plain_array'],
    [{ [Symbol('s')]: 1 }, 'symbol_key'],
    [Object.defineProperty({}, 'hidden', { value: 1, enumerable: false }), 'non_enumerable_property'],
    [Object.defineProperty({}, 'computed', { get: () => 1, enumerable: true }), 'accessor_property'],
  ];
  for (const [value, rule] of cases) assertRejected(validateJsonValue(value), rule, 'artifact_invalid');
});

test('circular references and excessive depth are rejected without throwing', () => {
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assertRejected(validateJsonValue(cyclic), 'circular_reference', 'artifact_invalid');
  let deep: unknown = 1;
  for (let i = 0; i < 300; i++) deep = [deep];
  assertRejected(validateJsonValue(deep), 'max_depth_exceeded', 'artifact_invalid');
});

test('issues never echo untrusted values', () => {
  const canary = 'SYNTHETIC_SECRET_DO_NOT_ECHO';
  const result = validateJsonValue({ [canary]: Number.NaN, nested: { value: `${canary}\ud800` } });
  assert.equal(result.ok, false);
  assert.ok(!JSON.stringify(result).includes(canary));
});

test('envelope: artifactType and schemaVersion are required', () => {
  const missingType = syntheticRunRecord('R0');
  delete missingType.artifactType;
  assertRejected(buildDigestEnvelope(missingType), 'required_field_missing', 'artifact_invalid');
  const missingVersion = syntheticRunRecord('R0');
  delete missingVersion.schemaVersion;
  assertRejected(buildDigestEnvelope(missingVersion), 'required_field_missing', 'artifact_invalid');
  assertRejected(buildDigestEnvelope({ ...syntheticRunRecord('R0'), artifactType: 'Unknown' }), 'unknown_artifact_type', 'artifact_invalid');
  assertRejected(buildDigestEnvelope({ ...syntheticRunRecord('R0'), schemaVersion: 1 }), 'invalid_schema_version', 'artifact_invalid');
});

test('envelope: own digest field is excluded from the payload', () => {
  const first = syntheticRunRecord('R0');
  const second = { ...syntheticRunRecord('R0'), digest: fakeDigest('different-self-digest') };
  const a = buildDigestEnvelope(first);
  const b = buildDigestEnvelope(second);
  assert.ok(a.ok && b.ok);
  assert.equal(Object.hasOwn(a.value.payload, 'digest'), false);
  assert.deepEqual(a.value, b.value);
  // Digest references to other artifacts stay in the payload.
  assert.equal(a.value.payload.contractDigest, fakeDigest('contract'));
});

test('envelope: forbidden numbers are rejected before canonicalization', () => {
  assertRejected(buildDigestEnvelope({ ...syntheticRunRecord('R0'), trialNumber: -0 }), 'negative_zero', 'artifact_invalid');
  assertRejected(buildDigestEnvelope({ ...syntheticRunRecord('R0'), trialNumber: Number.NaN }), 'nan', 'artifact_invalid');
  assertRejected(buildDigestEnvelope({ ...syntheticRunRecord('R0'), trialNumber: Number.NEGATIVE_INFINITY }), 'infinity', 'artifact_invalid');
});

test('envelope: no schema-level integer rule is applied (that is the schema validators job)', () => {
  assertAccepted(buildDigestEnvelope({ ...syntheticRunRecord('R0'), extra: 2 ** 53 }));
});

test('envelope: a contract with forbidden numbers is observation_contract_missing', () => {
  const contract = syntheticReproContract();
  contract.limitations = [Number.POSITIVE_INFINITY];
  assertRejected(buildDigestEnvelope(contract), 'infinity', 'observation_contract_missing');
});

test('envelope: a defective own digest field does not affect the payload check', () => {
  // Format of the own digest field is the schema validators' job (artifact_invalid there).
  const record = { ...syntheticRunRecord('R0'), digest: Number.NaN };
  assertAccepted(buildDigestEnvelope(record));
});
