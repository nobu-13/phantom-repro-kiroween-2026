// B2 pre-smoke hardening WP2: signed human authorization. Synthetic keys only; a VERIFIED result here is TEST_ANCHOR and
// proves nothing about a human. Production verification has no trust anchor and no trusted clock: always REFUSED.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HUMAN_AUTHORIZATION_RULES,
  TRUSTED_HUMAN_AUTHORIZATION_KEYS,
  TRUSTED_WALL_CLOCK_AVAILABLE,
  isProductionVerifiedAuthorization,
  verifyHumanAuthorization,
  type VerificationContext,
} from '../src/human-authorization.ts';
import { isTestVerifiedAuthorization, verifyHumanAuthorizationCore } from '../src/human-authorization.ts';
import { HOUR, NOW, newNonce, payload, signEnvelope, testKey } from './support/hardening-fixtures.ts';

const BINDING = { sha: '1'.repeat(40), digest: `eim-v2:sha256:${'2'.repeat(64)}`, root: '/tmp/phantom-rc-private-root-x' };
const EXPECTED = { auditedCommitSha: BINDING.sha, auditedCodeDigest: BINDING.digest, privateDataRoot: BINDING.root };
const key = testKey();
const ctx = (over: Partial<VerificationContext> = {}): VerificationContext => ({
  trustAnchors: [key.anchor],
  trustedNowEpochMs: NOW,
  revokedDecisionIds: [],
  revokedKeyIds: [],
  consumedNonces: new Set(),
  expected: EXPECTED,
  ...over,
});
const rulesOf = (envelope: unknown, c: VerificationContext = ctx()) => {
  const v = verifyHumanAuthorizationCore(envelope, c);
  return v.status === 'REFUSED' ? [...v.rules] : [];
};

test('WP2: a correctly signed, bound, fresh authorization verifies as TEST_ANCHOR only (never production)', () => {
  const v = verifyHumanAuthorizationCore(signEnvelope(payload(BINDING), key), ctx());
  assert.equal(v.status, 'VERIFIED');
  assert.ok(v.status === 'VERIFIED' && v.trust === 'TEST_ANCHOR' && Object.isFrozen(v.payload));
  assert.equal(isTestVerifiedAuthorization(v), true);
  assert.equal(isProductionVerifiedAuthorization(v), false);
  // A hand-made object with the same shape is neither.
  const forged = { ...v };
  assert.equal(isTestVerifiedAuthorization(forged), false);
  assert.equal(isProductionVerifiedAuthorization(forged), false);
});

test('WP2: production verification has no trust anchor and no trusted clock: always REFUSED with exactly those rules', () => {
  assert.equal(TRUSTED_HUMAN_AUTHORIZATION_KEYS.length, 0);
  assert.ok(Object.isFrozen(TRUSTED_HUMAN_AUTHORIZATION_KEYS));
  assert.equal(TRUSTED_WALL_CLOCK_AVAILABLE, false);
  const v = verifyHumanAuthorization(signEnvelope(payload(BINDING), key), EXPECTED, new Set());
  assert.deepEqual(v, { status: 'REFUSED', rules: ['trust_anchor_absent', 'trusted_clock_absent'] });
  assert.equal(isProductionVerifiedAuthorization(v), false);
  // "issuedBy: human" is not a proof: the old unsigned record shape is malformed.
  assert.deepEqual(verifyHumanAuthorization({ decisionId: 'HD-1', issuedBy: 'human' }, EXPECTED, undefined), { status: 'REFUSED', rules: ['envelope_malformed'] });
});

test('WP2: forgery and tampering are refused with the expected rule', () => {
  const good = signEnvelope(payload(BINDING), key);
  // Payload changed after signing.
  assert.deepEqual(rulesOf({ ...good, payload: { ...good.payload, runBudgetMs: good.payload.runBudgetMs + 1 } }), ['signature_invalid']);
  // Signature of another payload.
  const other = signEnvelope(payload(BINDING), key);
  assert.deepEqual(rulesOf({ ...good, signatureBase64: other.signatureBase64 }), ['signature_invalid']);
  // Garbage signature, empty signature.
  assert.deepEqual(rulesOf({ ...good, signatureBase64: 'AAAA' }), ['signature_invalid']);
  assert.deepEqual(rulesOf({ ...good, signatureBase64: '' }), ['signature_invalid']);
  // Signed by an untrusted key under the trusted key id.
  const attacker = testKey('test-key-1');
  assert.deepEqual(rulesOf(signEnvelope(payload(BINDING), attacker)), ['signature_invalid']);
  // Unknown key id.
  assert.deepEqual(rulesOf(signEnvelope(payload(BINDING), attacker, 'other-key')), ['key_not_trusted']);
  // No anchor at all.
  assert.deepEqual(rulesOf(good, ctx({ trustAnchors: [] })), ['trust_anchor_absent']);
  // A non-Ed25519 / broken anchor key never verifies.
  assert.deepEqual(rulesOf(good, ctx({ trustAnchors: [{ ...key.anchor, publicKeySpkiBase64: 'bm90LWEta2V5' }] })), ['signature_invalid']);
  // Envelope / payload shape.
  assert.deepEqual(rulesOf({ ...good, extra: 1 }), ['envelope_malformed']);
  assert.deepEqual(rulesOf({ ...good, format: 'v0' }), ['envelope_malformed']);
  assert.deepEqual(rulesOf(null), ['envelope_malformed']);
  assert.deepEqual(rulesOf(signEnvelope({ ...payload(BINDING), extra: true }, key)), ['payload_malformed']);
  assert.deepEqual(rulesOf(signEnvelope(payload(BINDING, { auditedCommitSha: 'HEAD' }), key)), ['payload_malformed']);
  assert.deepEqual(rulesOf(signEnvelope(payload(BINDING, { nonce: 'short' }), key)), ['payload_malformed']);
  assert.deepEqual(rulesOf(signEnvelope(payload(BINDING, { notBeforeEpochMs: NOW, notAfterEpochMs: NOW }), key)), ['payload_malformed']);
});

test('WP2: binding to scope, operation, commit, code digest, pins, VM cap and private data root', () => {
  const r = (over: Parameters<typeof payload>[1]) => rulesOf(signEnvelope(payload(BINDING, over), key));
  assert.deepEqual(r({ operation: 'B2_FULL_94VM' }), ['wrong_operation']);
  assert.deepEqual(r({ scope: 'TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY' }), ['wrong_scope']);
  assert.deepEqual(r({ auditedCommitSha: '3'.repeat(40) }), ['audited_commit_mismatch']);
  assert.deepEqual(r({ auditedCodeDigest: `eim-v2:sha256:${'4'.repeat(64)}` }), ['audited_code_digest_mismatch']);
  // A v1 code digest (src/ + package.json only) is never accepted, even when it is what the caller expects (no fallback).
  const v1 = `sha256:${'2'.repeat(64)}`;
  assert.deepEqual(rulesOf(signEnvelope(payload(BINDING, { auditedCodeDigest: v1 }), key), ctx({ expected: { ...EXPECTED, auditedCodeDigest: v1 } })), ['audited_code_digest_version_unsupported']);
  assert.deepEqual(r({ auditedCodeDigest: `eim-v3:sha256:${'2'.repeat(64)}` }), ['payload_malformed']);
  assert.deepEqual(r({ limaVersion: '2.3.0' }), ['lima_pin_mismatch']);
  assert.deepEqual(r({ nodePinSha256: '0'.repeat(64) }), ['node_pin_mismatch']);
  assert.deepEqual(r({ maxVms: 2 }), ['vm_cap_not_one']);
  assert.deepEqual(r({ privateDataRoot: '/tmp/elsewhere' }), ['private_data_root_mismatch']);
});

test('WP2: time window, revocation and replay', () => {
  const good = signEnvelope(payload(BINDING), key);
  assert.deepEqual(rulesOf(good, ctx({ trustedNowEpochMs: undefined })), ['trusted_clock_absent']);
  assert.deepEqual(rulesOf(good, ctx({ trustedNowEpochMs: NOW - 2 * HOUR })), ['key_outside_validity', 'authorization_not_yet_valid']);
  assert.deepEqual(rulesOf(good, ctx({ trustedNowEpochMs: NOW + HOUR })), ['key_outside_validity', 'authorization_expired']);
  const shortKey = testKey('short', { from: NOW - HOUR, until: NOW - 1 });
  assert.deepEqual(rulesOf(signEnvelope(payload(BINDING), shortKey), ctx({ trustAnchors: [shortKey.anchor] })), ['key_outside_validity']);
  assert.deepEqual(rulesOf(good, ctx({ revokedDecisionIds: ['HD-SYNTHETIC-TEST-ONLY'] })), ['decision_revoked']);
  assert.deepEqual(rulesOf(good, ctx({ revokedKeyIds: ['test-key-1'] })), ['key_revoked']);
  assert.deepEqual(rulesOf(good, ctx({ consumedNonces: new Set([good.payload.nonce]) })), ['authorization_replayed']);
  // Deferred nonce check (before the registry is opened) does not hide replay later.
  assert.equal(verifyHumanAuthorizationCore(good, ctx({ consumedNonces: undefined })).status, 'VERIFIED');
  assert.equal(verifyHumanAuthorizationCore(good, ctx({ consumedNonces: new Set([newNonce()]) })).status, 'VERIFIED');
  for (const rule of rulesOf(null)) assert.ok((HUMAN_AUTHORIZATION_RULES as readonly string[]).includes(rule));
});
