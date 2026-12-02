// HD-0034 WP-D1 / HA-4 preparation: the check of a trust anchor CANDIDATE and its registration proposal
// (reference-probe-trust-anchor.ts). No key is generated here: the public key is a fixed synthetic 32-byte value in an
// Ed25519 SubjectPublicKeyInfo, the "private" inputs are synthetic structures, and nothing is registered.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_REFERENCE_PROBE_KEY_VALIDITY_MS, TRUSTED_REFERENCE_PROBE_KEYS } from '../src/reference-probe-authorization-v2.ts';
import { REFERENCE_PROBE_OPERATION } from '../src/reference-probe-binding.ts';
import {
  MAX_TRUST_ANCHOR_VALIDITY_MS,
  TRUST_ANCHOR_OPERATION,
  checkTrustAnchorCandidate,
  isIssuedTrustAnchorCandidateCheck,
  trustAnchorRegistrationProposal,
} from '../src/reference-probe-trust-anchor.ts';

const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const KEY_BYTES = Buffer.alloc(32, 0x5a);
const SPKI = Buffer.concat([SPKI_PREFIX, KEY_BYTES]).toString('base64');
// A synthetic PKCS#8 Ed25519 structure (fixed bytes; not a generated key).
const PKCS8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 0x11)]).toString('base64');
const T0 = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const candidate = (over: Record<string, unknown> = {}) => ({ keyId: 'human-maintainer-1', publicKeySpkiBase64: SPKI, validFromEpochMs: T0, validUntilEpochMs: T0 + 6 * DAY, operations: ['REFERENCE_PROBE_1TRIAL'], ...over });

test('HA-4: a well-formed Ed25519 candidate is CANDIDATE_VALID; nothing is registered; the reference time is declared, not trusted', () => {
  const r = checkTrustAnchorCandidate(candidate(), T0 + DAY);
  assert.equal(r.status, 'CANDIDATE_VALID', JSON.stringify(r.rules));
  assert.match(r.publicKeyFingerprint ?? '', /^sha256:[0-9a-f]{64}$/);
  assert.equal(r.registration, 'NOT_REGISTERED');
  assert.equal(r.trustedKeysChanged, false);
  assert.equal(r.referenceTime, 'DECLARED_NOT_TRUSTED');
  assert.ok(isIssuedTrustAnchorCandidateCheck(r) && !isIssuedTrustAnchorCandidateCheck({ ...r }));
  assert.deepEqual(TRUSTED_REFERENCE_PROBE_KEYS, [], 'the trusted key list stays empty');
});

test('HA-4: the constants equal the Authorization v2 and binding constants (pinned, not imported)', () => {
  assert.equal(TRUST_ANCHOR_OPERATION, REFERENCE_PROBE_OPERATION);
  assert.equal(MAX_TRUST_ANCHOR_VALIDITY_MS, MAX_REFERENCE_PROBE_KEY_VALIDITY_MS);
});

test('HA-4: form, validity window, operation and key type each refuse', () => {
  const cases: [Record<string, unknown>, string, number?][] = [
    [{ keyId: 'x' }, 'key_id_invalid'],
    [{ keyId: 'bad key id' }, 'key_id_invalid'],
    [{ operations: [] }, 'operations_not_exactly_reference_probe'],
    [{ operations: ['REFERENCE_PROBE_1TRIAL', 'B2_SMOKE_1VM'] }, 'operations_not_exactly_reference_probe'],
    [{ operations: ['B2_SMOKE_1VM'] }, 'operations_not_exactly_reference_probe'],
    [{ validUntilEpochMs: T0 }, 'validity_invalid'],
    [{ validFromEpochMs: 1.5 }, 'validity_invalid'],
    [{ validUntilEpochMs: T0 + 7 * DAY + 1 }, 'validity_too_long'],
    [{}, 'anchor_expired_at_reference_time', T0 + 6 * DAY],
    [{}, 'reference_time_invalid', Number.NaN],
    [{ publicKeySpkiBase64: `${SPKI} ` }, 'public_key_not_canonical_base64'],
    [{ publicKeySpkiBase64: Buffer.concat([SPKI_PREFIX.subarray(0, 8), Buffer.alloc(36)]).toString('base64') }, 'public_key_not_ed25519_spki'],
    [{ publicKeySpkiBase64: Buffer.concat([SPKI_PREFIX, KEY_BYTES, Buffer.from([0])]).toString('base64') }, 'public_key_not_ed25519_spki'],
    [{ extra: 1 }, 'candidate_fields_not_closed'],
  ];
  for (const [over, rule, ref] of cases) {
    const r = checkTrustAnchorCandidate(candidate(over), ref ?? T0 + DAY);
    assert.equal(r.status, 'REFUSED', rule);
    assert.ok(r.rules.includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
    assert.equal(r.publicKeyFingerprint, undefined);
  }
  assert.ok(checkTrustAnchorCandidate('not a record', T0).rules.includes('candidate_not_plain_record'));
  // Exactly 7 days is allowed.
  assert.equal(checkTrustAnchorCandidate(candidate({ validUntilEpochMs: T0 + 7 * DAY }), T0).status, 'CANDIDATE_VALID');
});

test('HA-4: input that looks like private key material is refused as such, and its value is never echoed', () => {
  const pem = '-----BEGIN PRIVATE KEY-----';
  for (const over of [{ publicKeySpkiBase64: PKCS8 }, { privateKey: 'x' }, { seed: 'x' }, { d: 'x' }, { keyId: `${pem}\nabc` }, { publicKeySpkiBase64: `${pem}\nMC4CAQAwBQYDK2VwBCIEI\n` }]) {
    const r = checkTrustAnchorCandidate(candidate(over), T0 + DAY);
    assert.equal(r.status, 'REFUSED');
    assert.ok(r.rules.includes('private_key_material_suspected'), JSON.stringify([over, r.rules]));
    const text = JSON.stringify(r);
    for (const v of Object.values(over)) assert.ok(!text.includes(String(v)), 'no value is echoed');
  }
  // A public key PEM label is not private (it is refused only as non-canonical base64).
  const pub = checkTrustAnchorCandidate(candidate({ publicKeySpkiBase64: '-----BEGIN PUBLIC KEY-----' }), T0 + DAY);
  assert.ok(!pub.rules.includes('private_key_material_suspected') && pub.rules.includes('public_key_not_canonical_base64'));
});

test('HA-4: the registration proposal is text for a human, only for a valid issued check, with public values only; it changes nothing', () => {
  const c = candidate();
  const r = checkTrustAnchorCandidate(c, T0 + DAY);
  const text = trustAnchorRegistrationProposal(c, r) ?? '';
  assert.match(text, /^# PROPOSAL ONLY \(HA-4\)\. Not applied\./);
  assert.ok(text.includes(SPKI) && text.includes('human-maintainer-1') && text.includes(r.publicKeyFingerprint!));
  assert.ok(!/PRIVATE|secret/i.test(text));
  assert.equal(trustAnchorRegistrationProposal(c, { ...r }), undefined, 'not an issued check');
  assert.equal(trustAnchorRegistrationProposal(c, checkTrustAnchorCandidate(candidate({ keyId: 'x' }), T0)), undefined, 'not a valid check');
  assert.deepEqual(TRUSTED_REFERENCE_PROBE_KEYS, []);
});

// --- HD-0035 (P2-1 / P2-2) ---------------------------------------------------------------------------------------------

test('HD-0035 P2-1 reproduction: a candidate not yet valid at the reference time was CANDIDATE_VALID at f153f8e; now refused (validFrom <= reference < validUntil, boundaries included)', () => {
  const c = candidate({ validFromEpochMs: T0 + DAY, validUntilEpochMs: T0 + 2 * DAY });
  const early = checkTrustAnchorCandidate(c, T0);
  assert.deepEqual([early.status, early.rules], ['REFUSED', ['anchor_not_yet_valid_at_reference_time']]);
  const from = T0 + DAY;
  const until = T0 + 2 * DAY;
  const at = (ref: number) => checkTrustAnchorCandidate(c, ref);
  assert.deepEqual(at(from - 1).rules, ['anchor_not_yet_valid_at_reference_time']);
  assert.equal(at(from).status, 'CANDIDATE_VALID', 'validFrom itself is valid');
  assert.equal(at(until - 1).status, 'CANDIDATE_VALID', 'the last millisecond is valid');
  assert.deepEqual(at(until).rules, ['anchor_expired_at_reference_time'], 'validUntil itself is expired');
  assert.deepEqual(at(until + 1).rules, ['anchor_expired_at_reference_time']);
  // An invalid window is refused whatever the reference time.
  for (const over of [{ validUntilEpochMs: from }, { validUntilEpochMs: from - 1 }, { validFromEpochMs: 0 }, { validUntilEpochMs: Number.MAX_SAFE_INTEGER + 2 }])
    assert.ok(checkTrustAnchorCandidate(candidate({ validFromEpochMs: from, validUntilEpochMs: until, ...over }), from).rules.includes('validity_invalid'), JSON.stringify(over));
});

test('HD-0035 P2-2 reproduction: a proposal for another candidate than the checked one was produced at f153f8e; now none for another, a changed or a substituted candidate', () => {
  const c = candidate();
  const r = checkTrustAnchorCandidate(c, T0 + 1);
  assert.match(r.candidateDigest ?? '', /^sha256:[0-9a-f]{64}$/);
  // Another candidate (another key id and an over-long window) with the check of the first.
  const other = candidate({ keyId: 'attacker-key-9', validUntilEpochMs: T0 + 7 * DAY + 999 });
  assert.equal(trustAnchorRegistrationProposal(other, r), undefined);
  // The same object changed after the check.
  const mutable: Record<string, unknown> = candidate();
  const rm = checkTrustAnchorCandidate(mutable, T0 + 1);
  assert.ok(trustAnchorRegistrationProposal(mutable, rm) !== undefined);
  mutable.validUntilEpochMs = T0 + 30 * DAY;
  assert.equal(trustAnchorRegistrationProposal(mutable, rm), undefined);
  mutable.validUntilEpochMs = T0 + 6 * DAY;
  assert.ok(trustAnchorRegistrationProposal(mutable, rm) !== undefined, 'the exact checked content again');
  // A different public key or operation list is a different candidate.
  assert.equal(trustAnchorRegistrationProposal(candidate({ publicKeySpkiBase64: Buffer.concat([SPKI_PREFIX, Buffer.alloc(32, 0x5b)]).toString('base64') }), r), undefined);
  // A structurally equal copy is the same content; a copy of the check is not an issued check.
  assert.ok(trustAnchorRegistrationProposal(structuredClone(c), r) !== undefined);
  assert.equal(trustAnchorRegistrationProposal(c, { ...r }), undefined);
  assert.deepEqual(TRUSTED_REFERENCE_PROBE_KEYS, []);
});
