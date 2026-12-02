// HD-0036-A WP-3: the Runtime Attestation record and its offline check (reference-probe-runtime-attestation.ts).
// Synthetic gzip / tar archives built in memory (the existing p1bd fixture); no download, no file, no PGP program, no
// runtime. A RECORD_CONSISTENT result says the record matches the bytes handed in; the real archive, the real PGP
// check and the real runtime stay NOT_PROVEN, and a human's PGP record is never a cryptographic verification.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { runtimeIdentityOfPin } from '../src/reference-probe-runtime-archive.ts';
import { RUNTIME_ATTESTATION_SCHEMA, checkRuntimeAttestation, runtimeAttestationSchemaRules } from '../src/reference-probe-runtime-attestation.ts';
import { NODE_RUNTIME_PIN } from '../src/runtime-pin.ts';
import { elfHeader, standardTarItems, syntheticRuntimeAsset } from './support/p1bd-fixtures.ts';

const asset = syntheticRuntimeAsset();
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const pinOf = (p: unknown) => p as { version: string; platform: string; arch: string; archive: string; sha256: string };
function record(pin: unknown = asset.pin, over: Record<string, unknown> = {}) {
  const p = pinOf(pin);
  return {
    schema: RUNTIME_ATTESTATION_SCHEMA, recordClass: 'SYNTHETIC_TEST',
    runtime: { nodeVersion: p.version, platform: p.platform, arch: p.arch, archiveFile: p.archive },
    archive: { sha256: sha(asset.archive), bytes: asset.archive.length },
    shasums: { fileSha256: sha(Buffer.from(asset.shasums, 'utf8')), entrySha256: p.sha256 },
    pgp: { check: 'NOT_RECORDED', signatureFileSha256: null, signerFingerprint: null, decisionId: null },
    cryptographicVerification: 'NOT_PERFORMED_BY_THIS_MODULE',
    ...over,
  };
}
const HUMAN_PGP = { check: 'HUMAN_RECORDED_CHECK', signatureFileSha256: 'a'.repeat(64), signerFingerprint: 'C82FA3AE1CBEDC6BE46B9360C43CEC45C17AB93C', decisionId: 'HD-0099' };
const check = (over: Record<string, unknown> = {}) => checkRuntimeAttestation({ record: record(), archive: asset.archive, shasumsText: asset.shasums, pin: asset.pin, purpose: 'TEST', ...over } as never);

test('WP-3 attestation: a synthetic record over a synthetic archive is RECORD_CONSISTENT for TEST, labelled SYNTHETIC; real archive, PGP and runtime NOT_PROVEN', () => {
  const r = check();
  assert.equal(r.status, 'RECORD_CONSISTENT', JSON.stringify(r.rules));
  assert.equal(r.attestationClass, 'SYNTHETIC');
  assert.deepEqual([r.pgpSignatureVerification, r.realArchive, r.realPgp, r.realRuntime, r.download], ['NOT_PERFORMED', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PERFORMED']);
  assert.match(r.recordDigest ?? '', /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(runtimeIdentityOfPin(NODE_RUNTIME_PIN), { nodeVersion: '26.13.0', platform: 'linux', arch: 'arm64', archiveFile: 'node-v26.13.0-linux-arm64.tar.gz' });
  assert.equal(runtimeIdentityOfPin({ ...NODE_RUNTIME_PIN, arch: 'x64' }), undefined);
});

test('WP-3 attestation: production refuses a synthetic record, a non-approved pin and a missing PGP record; a human record never claims cryptographic verification', () => {
  const r = check({ purpose: 'PRODUCTION' });
  for (const rule of ['synthetic_attestation_refused_for_production', 'pin_not_approved_for_production', 'pgp_check_not_recorded']) assert.ok(r.rules.includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
  assert.equal(r.status, 'REFUSED');
  // A human record against the approved pin with the synthetic bytes: the bytes are not the pinned archive.
  const human = checkRuntimeAttestation({ record: record(NODE_RUNTIME_PIN, { recordClass: 'HUMAN_RECORDED', pgp: HUMAN_PGP }), archive: asset.archive, shasumsText: asset.shasums, pin: NODE_RUNTIME_PIN, purpose: 'PRODUCTION' });
  assert.equal(human.status, 'REFUSED');
  assert.equal(human.attestationClass, 'HUMAN_RECORDED');
  for (const rule of ['archive_digest_not_pin', 'offline:archive:archive_sha256_mismatch']) assert.ok(human.rules.includes(rule), `${rule}: ${JSON.stringify(human.rules)}`);
  assert.ok(!human.rules.includes('pgp_check_not_recorded'));
  assert.equal(human.pgpSignatureVerification, 'NOT_PERFORMED');
  assert.equal(human.realPgp, 'NOT_PROVEN');
  // The record cannot claim that this module verified anything, and a test record cannot claim a human PGP check.
  assert.deepEqual(runtimeAttestationSchemaRules(record(asset.pin, { cryptographicVerification: 'VERIFIED' })), ['attestation_claims_cryptographic_verification']);
  assert.ok(runtimeAttestationSchemaRules(record(asset.pin, { pgp: HUMAN_PGP })).includes('synthetic_record_claims_human_pgp_check'));
  assert.ok(check({ record: record(asset.pin, { recordClass: 'HUMAN_RECORDED' }) }).rules.includes('human_record_not_a_test_record'));
});

test('WP-3 attestation: archive / SHASUMS digest, version and architecture mismatches each refuse; the closed schema refuses extra or malformed fields', () => {
  const other = syntheticRuntimeAsset(standardTarItems(elfHeader(183, { length: 80 })));
  const cases: [Record<string, unknown>, string][] = [
    [{ archive: other.archive }, 'archive_digest_not_record'],
    [{ archive: undefined }, 'archive_bytes_absent'],
    [{ shasumsText: `${asset.shasums}\n` }, 'shasums_file_digest_not_record'],
    [{ shasumsText: undefined }, 'shasums_text_absent'],
    [{ record: record(asset.pin, { runtime: { ...record().runtime, nodeVersion: '26.13.1' } }) }, 'runtime_version_not_pin'],
    [{ record: record(asset.pin, { runtime: { ...record().runtime, arch: 'x64' } }) }, 'runtime_arch_not_pin'],
    [{ record: record(asset.pin, { runtime: { ...record().runtime, platform: 'darwin' } }) }, 'runtime_platform_not_pin'],
    [{ record: record(asset.pin, { runtime: { ...record().runtime, archiveFile: 'node.tar.gz' } }) }, 'runtime_archive_file_not_pin'],
    [{ record: record(asset.pin, { shasums: { ...record().shasums, entrySha256: 'b'.repeat(64) } }) }, 'shasums_entry_not_pin'],
    [{ record: record(asset.pin, { archive: { sha256: 'c'.repeat(64), bytes: asset.archive.length } }) }, 'archive_digest_not_pin'],
    [{ pin: { ...asset.pin, arch: 'x64' } }, 'pin_invalid'],
    [{ purpose: 'STAGING' }, 'purpose_invalid'],
  ];
  for (const [over, rule] of cases) {
    const r = check(over);
    assert.equal(r.status, 'REFUSED', rule);
    assert.ok(r.rules.includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
  }
  for (const [rec, rule] of [
    [{ ...record(), extra: 1 }, 'attestation_fields_not_closed'],
    [record(asset.pin, { schema: 'v0' }), 'attestation_schema_unknown'],
    [record(asset.pin, { recordClass: 'MEASURED' }), 'attestation_record_class_invalid'],
    [record(asset.pin, { pgp: { ...HUMAN_PGP, signerFingerprint: 'c82fa3ae1cbedc6be46b9360c43cec45c17ab93c' }, recordClass: 'HUMAN_RECORDED' }), 'attestation_pgp_record_invalid'],
    [record(asset.pin, { pgp: { check: 'NOT_RECORDED', signatureFileSha256: 'a'.repeat(64), signerFingerprint: null, decisionId: null } }), 'attestation_pgp_record_invalid'],
    [record(asset.pin, { pgp: { check: 'SIGNATURE_VALID', signatureFileSha256: null, signerFingerprint: null, decisionId: null } }), 'attestation_pgp_invalid'],
    [record(asset.pin, { archive: { sha256: 'x', bytes: 1 } }), 'attestation_archive_invalid'],
    [null, 'attestation_fields_not_closed'],
  ] as const) {
    const r = checkRuntimeAttestation({ record: rec, archive: asset.archive, shasumsText: asset.shasums, pin: asset.pin, purpose: 'TEST' });
    assert.equal(r.status, 'REFUSED', rule);
    assert.ok(r.rules.includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
    if (rule === 'attestation_fields_not_closed') assert.equal(r.attestationClass, 'INVALID');
  }
});
