// HD-0036-A WP-4: Trust Anchor preparation. (1) The pre-signing inspection of an UNSIGNED Authorization v2 payload
// (reference-probe-authorization-inspect.ts): nothing is signed; only a key id string is used (no key is generated or
// read). (2) Key rotation and revocation PROPOSALS (reference-probe-trust-anchor.ts): text only; the public keys are
// fixed synthetic 32-byte values in an Ed25519 SPKI; nothing is registered or revoked; the trusted key list stays empty.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  MAX_REFERENCE_PROBE_AUTHORIZATION_V2_VALIDITY_MS,
  REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT,
  REVOKED_REFERENCE_PROBE_KEY_IDS,
  TRUSTED_REFERENCE_PROBE_KEYS,
  referenceProbeAuthorizationV2SigningBytes,
} from '../src/reference-probe-authorization-v2.ts';
import {
  INSPECT_AUTHORIZATION_FORMAT,
  INSPECT_MAX_VALIDITY_MS,
  INSPECT_OPERATION,
  INSPECT_PURPOSE,
  inspectReferenceProbeAuthorization,
  inspectSigningBytes,
} from '../src/reference-probe-authorization-inspect.ts';
import { REFERENCE_PROBE_OPERATION } from '../src/reference-probe-binding.ts';
import { REFERENCE_PROBE_PURPOSE } from '../src/reference-probe-plan.ts';
import {
  MAX_ROTATION_OVERLAP_MS,
  checkTrustAnchorCandidate,
  trustAnchorRevocationProposal,
  trustAnchorRotationProposal,
} from '../src/reference-probe-trust-anchor.ts';
import { OBSERVATION, PROBE_RUN_ID, T0, fixture, payloadOf } from './support/reference-probe-c3c4-fixtures.ts';

const KEY_ID = 'human-maintainer-test-1';
const F = fixture({ probeRunId: PROBE_RUN_ID });
const payload = (over: Record<string, unknown> = {}) => payloadOf(F, { keyId: KEY_ID } as never, over);
const sha = (v: string | Uint8Array) => `sha256:${createHash('sha256').update(v).digest('hex')}`;
const inspect = (over: Record<string, unknown> = {}, p = payload()) => inspectReferenceProbeAuthorization({ payload: p, keyId: KEY_ID, referenceEpochMs: T0, ...over });

test('WP-4 inspect: the constants and the signing bytes equal Authorization v2 (pinned); the summary shows digests, never the raw nonce; nothing is signed or granted', () => {
  assert.equal(INSPECT_AUTHORIZATION_FORMAT, REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT);
  assert.equal(INSPECT_OPERATION, REFERENCE_PROBE_OPERATION);
  assert.equal(INSPECT_PURPOSE, REFERENCE_PROBE_PURPOSE);
  assert.equal(INSPECT_MAX_VALIDITY_MS, MAX_REFERENCE_PROBE_AUTHORIZATION_V2_VALIDITY_MS);
  const p = payload();
  assert.deepEqual(Buffer.from(inspectSigningBytes(p)!), referenceProbeAuthorizationV2SigningBytes(p));
  const r = inspect();
  assert.equal(r.status, 'READY_FOR_HUMAN_REVIEW', JSON.stringify(r.rules));
  const s = r.summary!;
  assert.equal(s.signingBytesDigest, sha(referenceProbeAuthorizationV2SigningBytes(p)!));
  assert.equal(s.nonceDigest, sha(p.nonce as string));
  assert.deepEqual([s.operation, s.limits, s.slot], ['REFERENCE_PROBE_1TRIAL', { maxTrials: 1, maxVms: 1 }, { cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1, executionTrialIndex: 0 }]);
  assert.equal(s.auditedCommitSha, OBSERVATION.headSha);
  const exec = p.execution as { probeRunId: string; executionVmName: string };
  for (const raw of [p.nonce as string, exec.probeRunId, exec.executionVmName]) assert.ok(!JSON.stringify(r).includes(raw), `${raw} is not in the inspection`);
  assert.equal(s.probeRunIdDigest, sha(exec.probeRunId));
  assert.match(r.text!, /PRE-SIGNING SUMMARY \(nothing is signed or granted by this summary\)/);
  assert.deepEqual([r.signing, r.executionPermission, r.referenceTime], ['NOT_PERFORMED', 'NOT_GRANTED', 'DECLARED_NOT_TRUSTED']);
  // A changed payload gives other signing bytes.
  assert.notEqual(inspect({}, payload({ decisionId: 'HD-0036' })).summary!.signingBytesDigest, s.signingBytesDigest);
  assert.equal(TRUSTED_REFERENCE_PROBE_KEYS.length, 0);
});

test('WP-4 inspect: operation, scope, validity, principal and expected values are checked; any difference refuses with no summary', () => {
  const cases: [Record<string, unknown>, Record<string, unknown>, string][] = [
    [{ operation: 'RUNTIME_VALIDATION_1VM' }, {}, 'operation_not_reference_probe'],
    [{ format: 'phantom-repro/reference-probe-authorization/v1' }, {}, 'format_not_reference_probe_v2'],
    [{ purpose: 'OTHER' }, {}, 'purpose_invalid'],
    [{ limits: { ...(payload().limits as object), maxVms: 2 } }, {}, 'scope_not_one_trial_one_vm'],
    [{ limits: { ...(payload().limits as object), maxTrials: 48 } }, {}, 'scope_not_one_trial_one_vm'],
    [{ draft: { ...(payload().draft as object), trialNumber: 2 } }, {}, 'slot_not_r1_ctl_plain_trial_1'],
    [{ execution: { ...(payload().execution as object), executionTrialIndex: 1 } }, {}, 'trial_index_not_zero'],
    [{ principal: { keyId: 'other-key-1', role: 'human_maintainer' } }, {}, 'principal_key_mismatch'],
    [{ decisionId: 'decision' }, {}, 'decision_id_invalid'],
    [{ notAfterEpochMs: T0 - 2_000 }, {}, 'validity_invalid'],
    [{ issuedAtEpochMs: T0 }, {}, 'validity_invalid'],
    [{ notAfterEpochMs: T0 - 1_000 + 24 * 60 * 60 * 1000 + 1 }, {}, 'validity_too_long'],
    [{}, { referenceEpochMs: T0 - 1_001 }, 'not_yet_valid_at_reference_time'],
    [{}, { referenceEpochMs: T0 + 60 * 60 * 1000 }, 'expired_at_reference_time'],
    [{}, { referenceEpochMs: undefined }, 'reference_time_invalid'],
    [{ nonce: 'short' }, {}, 'nonce_invalid'],
    [{}, { expected: { auditedCommitSha: 'f'.repeat(40) } }, 'audited_commit_not_expected'],
    [{}, { expected: { probeRunId: 'rp-other-0001' } }, 'probe_run_id_not_expected'],
    [{}, { expected: { executionVmName: 'prc-ffffffffffffffff' } }, 'execution_vm_name_not_expected'],
    [{}, { keyId: 'x' }, 'key_id_invalid'],
  ];
  for (const [pOver, iOver, rule] of cases) {
    const r = inspect(iOver, payload(pOver));
    assert.equal(r.status, 'REFUSED', rule);
    assert.ok(r.rules.includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
    assert.deepEqual([r.summary, r.text], [undefined, undefined], rule);
  }
  // Boundaries: notBefore itself is valid, notAfter itself is expired; exactly 24 hours is allowed.
  assert.equal(inspect({ referenceEpochMs: T0 - 1_000 }).status, 'READY_FOR_HUMAN_REVIEW');
  assert.equal(inspect({}, payload({ notAfterEpochMs: T0 - 1_000 + 24 * 60 * 60 * 1000 })).status, 'READY_FOR_HUMAN_REVIEW');
  assert.equal(inspect({ referenceEpochMs: T0 - 1_000 + 24 * 60 * 60 * 1000 }, payload({ notAfterEpochMs: T0 - 1_000 + 24 * 60 * 60 * 1000 })).status, 'REFUSED');
  for (const p of [null, 'payload', [], { a: undefined }]) assert.equal(inspectReferenceProbeAuthorization({ payload: p, keyId: KEY_ID, referenceEpochMs: T0 }).status, 'REFUSED');
});

test('WP-4 inspect: a nonce whose digest is declared consumed is refused before signing (replay); a malformed consumed list refuses', () => {
  const nonce = payload().nonce as string;
  const replay = inspect({ consumedNonceDigests: [sha('ffffffffffffffffffffffffffffffff'), sha(nonce)] });
  assert.deepEqual([replay.status, replay.rules], ['REFUSED', ['nonce_replay_declared_consumed']]);
  assert.equal(inspect({ consumedNonceDigests: [sha('ffffffffffffffffffffffffffffffff')] }).status, 'READY_FOR_HUMAN_REVIEW');
  assert.ok(inspect({ consumedNonceDigests: [nonce] }).rules.includes('consumed_nonce_list_invalid'), 'raw nonces are not accepted as digests');
  assert.ok(inspect({ consumedNonceDigests: 'x' }).rules.includes('consumed_nonce_list_invalid'));
});

const SPKI = (fill: number) => Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.alloc(32, fill)]).toString('base64');
const DAY = 24 * 60 * 60 * 1000;
const A0 = 1_800_000_000_000;
const anchor = (keyId: string, fill: number, from: number, until: number) => ({ keyId, publicKeySpkiBase64: SPKI(fill), validFromEpochMs: from, validUntilEpochMs: until, operations: ['REFERENCE_PROBE_1TRIAL'] });
function rotation(o = anchor('human-maintainer-1', 0x5a, A0, A0 + 6 * DAY), n = anchor('human-maintainer-2', 0x6b, A0 + 6 * DAY - DAY / 2, A0 + 12 * DAY - DAY / 2), decisionId: unknown = 'HD-0099') {
  const oc = checkTrustAnchorCandidate(o, o.validFromEpochMs);
  const nc = checkTrustAnchorCandidate(n, n.validFromEpochMs);
  return { o, n, oc, nc, r: trustAnchorRotationProposal({ outgoing: o, outgoingCheck: oc, incoming: n, incomingCheck: nc, decisionId }) };
}

test('WP-4 rotation: a proposal only for two valid, bound checks with other key id, other key, no gap and an overlap of at most one day; text only, nothing applied', () => {
  const { r, nc } = rotation();
  assert.equal(r.status, 'PROPOSED', JSON.stringify(r.rules));
  assert.match(r.text!, /^# ROTATION PROPOSAL ONLY \(HA-4\)\. Not applied\./);
  assert.ok(r.text!.includes(`# incoming fingerprint: ${nc.publicKeyFingerprint}`));
  assert.ok(r.text!.includes('- revoke-after-overlap human-maintainer-1'));
  assert.deepEqual([r.applied, r.trustedKeysChanged, r.revokedKeysChanged], [false, false, false]);
  assert.equal(MAX_ROTATION_OVERLAP_MS, DAY);
  const cases: [ReturnType<typeof rotation>['r'], string][] = [
    [rotation(undefined, anchor('human-maintainer-1', 0x6b, A0 + 5 * DAY + DAY / 2, A0 + 11 * DAY)).r, 'rotation_same_key_id'],
    [rotation(undefined, anchor('human-maintainer-2', 0x5a, A0 + 5 * DAY + DAY / 2, A0 + 11 * DAY)).r, 'rotation_same_public_key'],
    [rotation(undefined, anchor('human-maintainer-2', 0x6b, A0 - 1, A0 + 5 * DAY)).r, 'rotation_incoming_starts_before_outgoing'],
    [rotation(undefined, anchor('human-maintainer-2', 0x6b, A0 + 6 * DAY + 1, A0 + 12 * DAY)).r, 'rotation_gap_between_keys'],
    [rotation(undefined, anchor('human-maintainer-2', 0x6b, A0 + 5 * DAY - 1, A0 + 11 * DAY)).r, 'rotation_overlap_too_long'],
    [rotation(undefined, undefined, 'next week').r, 'decision_id_invalid'],
  ];
  for (const [res, rule] of cases) {
    assert.equal(res.status, 'REFUSED', rule);
    assert.ok(res.rules.includes(rule), `${rule}: ${JSON.stringify(res.rules)}`);
    assert.equal(res.text, undefined);
  }
  // Boundaries: the incoming key may start exactly at the outgoing end, or exactly one day before it.
  assert.equal(rotation(undefined, anchor('human-maintainer-2', 0x6b, A0 + 6 * DAY, A0 + 12 * DAY)).r.status, 'PROPOSED');
  assert.equal(rotation(undefined, anchor('human-maintainer-2', 0x6b, A0 + 5 * DAY, A0 + 11 * DAY)).r.status, 'PROPOSED');
  // Binding: another, a changed or an unchecked candidate gets no proposal.
  const x = rotation();
  const changed = { ...x.n, validUntilEpochMs: x.n.validUntilEpochMs - 1 };
  assert.ok(trustAnchorRotationProposal({ outgoing: x.o, outgoingCheck: x.oc, incoming: changed, incomingCheck: x.nc, decisionId: 'HD-0099' }).rules.includes('incoming_not_a_valid_bound_check'));
  assert.ok(trustAnchorRotationProposal({ outgoing: x.o, outgoingCheck: { ...x.oc }, incoming: x.n, incomingCheck: x.nc, decisionId: 'HD-0099' }).rules.includes('outgoing_not_a_valid_bound_check'));
  const invalid = anchor('human-maintainer-2', 0x6b, A0, A0 + 8 * DAY);
  assert.ok(trustAnchorRotationProposal({ outgoing: x.o, outgoingCheck: x.oc, incoming: invalid, incomingCheck: checkTrustAnchorCandidate(invalid, A0), decisionId: 'HD-0099' }).rules.includes('incoming_not_a_valid_bound_check'));
  assert.equal(TRUSTED_REFERENCE_PROBE_KEYS.length, 0);
});

test('WP-4 revocation: a proposal names one key id, an HD decision and a closed reason; text only; the revoked lists stay empty', () => {
  const r = trustAnchorRevocationProposal({ keyId: 'human-maintainer-1', decisionId: 'HD-0099', reason: 'KEY_COMPROMISE_SUSPECTED' });
  assert.equal(r.status, 'PROPOSED');
  assert.match(r.text!, /^# REVOCATION PROPOSAL ONLY \(HA-4\)\. Not applied\./);
  assert.ok(r.text!.includes('+ revoke human-maintainer-1'));
  for (const [input, rule] of [
    [{ keyId: 'x', decisionId: 'HD-0099', reason: 'KEY_LOST' }, 'key_id_invalid'],
    [{ keyId: 'human-maintainer-1', decisionId: '0099', reason: 'KEY_LOST' }, 'decision_id_invalid'],
    [{ keyId: 'human-maintainer-1', decisionId: 'HD-0099', reason: 'because' }, 'revocation_reason_invalid'],
  ] as const) {
    const x = trustAnchorRevocationProposal(input);
    assert.deepEqual([x.status, x.rules, x.text], ['REFUSED', [rule], undefined]);
  }
  assert.equal(REVOKED_REFERENCE_PROBE_KEY_IDS.length, 0);
  assert.equal(TRUSTED_REFERENCE_PROBE_KEYS.length, 0);
});
