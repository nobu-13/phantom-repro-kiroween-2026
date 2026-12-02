// HA-4 preparation (HD-0034 WP-D1, WP_D_UNIFIED_READINESS_CODE_ONLY): the check of a Reference Probe trust anchor
// CANDIDATE (a public key record a human proposes) and a registration proposal as text. Nothing is registered:
// TRUSTED_REFERENCE_PROBE_KEYS (reference-probe-authorization-v2.ts) stays empty, no key is generated, nothing is
// signed or verified here. The checks:
//   - the closed record of reference-probe-authorization-v2.ts (keyId, operations, publicKeySpkiBase64,
//     validFromEpochMs, validUntilEpochMs); any other field is refused, and a field that names private material is
//     reported as private_key_material_suspected (its value is never echoed);
//   - keyId form; operations exactly [REFERENCE_PROBE_1TRIAL];
//   - validity: integers, from < until, at most 7 days (MAX_REFERENCE_PROBE_KEY_VALIDITY_MS), and valid at the reference
//     time the caller declares (a declared time, not a trusted clock): validFromEpochMs <= reference < validUntilEpochMs
//     (HD-0035);
//   - the check is bound to the candidate (HD-0035): the SHA-256 of the candidate's canonical JSON at check time is kept
//     with the issued check; a proposal is made only for a candidate whose recomputed digest equals it (another
//     candidate, or the same object changed after the check, gets no proposal);
//   - the key: canonical base64 of exactly an Ed25519 SubjectPublicKeyInfo (44 bytes, OID 1.3.101.112); a PKCS#8
//     Ed25519 structure or a PEM block other than a public key is private material and refused.
import { createHash, createPublicKey } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';

// Equal to reference-probe-binding.ts REFERENCE_PROBE_OPERATION and reference-probe-authorization-v2.ts
// MAX_REFERENCE_PROBE_KEY_VALIDITY_MS (pinned by a test; not imported, this module stays a leaf).
export const TRUST_ANCHOR_OPERATION = 'REFERENCE_PROBE_1TRIAL' as const;
export const MAX_TRUST_ANCHOR_VALIDITY_MS = 7 * 24 * 60 * 60 * 1000;
const ANCHOR_KEYS = 'keyId,operations,publicKeySpkiBase64,validFromEpochMs,validUntilEpochMs';
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;
// SEQUENCE(42) { SEQUENCE(5) { OID 1.3.101.112 } BIT STRING(33) 0x00 || 32 key bytes }
const ED25519_SPKI_PREFIX = Uint8Array.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00]);
// SEQUENCE { INTEGER 0, SEQUENCE { OID 1.3.101.112 }, OCTET STRING ... }: a PKCS#8 Ed25519 key (private).
const ED25519_PKCS8_PREFIX = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04]);
const PRIVATE_FIELD_NAME = /priv|secret|seed|passphrase|password|^d$|^k$/i;
const PEM_LABEL = /-----BEGIN ([A-Z0-9 ]{1,40})-----/;

export interface TrustAnchorCandidateCheck {
  readonly status: 'CANDIDATE_VALID' | 'REFUSED';
  readonly rules: readonly string[];
  // sha256 of the SPKI DER of a valid Ed25519 public key (public information).
  readonly publicKeyFingerprint: string | undefined;
  // sha256 of the candidate's canonical JSON at check time (undefined when it is not canonicalizable).
  readonly candidateDigest: string | undefined;
  readonly registration: 'NOT_REGISTERED';
  readonly trustedKeysChanged: false;
  readonly referenceTime: 'DECLARED_NOT_TRUSTED';
}

const startsWith = (b: Uint8Array, prefix: Uint8Array) => b.length >= prefix.length && prefix.every((x, i) => b[i] === x);
function canonicalBase64(v: unknown): Uint8Array | undefined {
  if (typeof v !== 'string' || v.length === 0 || v.length > 8192 || !/^[A-Za-z0-9+/]+={0,2}$/.test(v) || v.length % 4 !== 0) return undefined;
  const b = Buffer.from(v, 'base64');
  return b.toString('base64') === v ? new Uint8Array(b) : undefined;
}
// True when a string looks like private key material: a PEM block that is not a public key or certificate, or base64
// of a PKCS#8 Ed25519 structure.
function looksPrivate(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const label = v.match(PEM_LABEL);
  if (label !== null && label[1] !== 'PUBLIC KEY' && label[1] !== 'CERTIFICATE') return true;
  if (/PRIVATE/.test(v)) return true;
  const b = canonicalBase64(v);
  return b !== undefined && startsWith(b, ED25519_PKCS8_PREFIX);
}

// Issued checks and the candidate digest each was made for (module-private: the binding cannot be rewritten).
const ISSUED = new WeakMap<object, string | undefined>();
export function isIssuedTrustAnchorCandidateCheck(v: unknown): v is TrustAnchorCandidateCheck {
  return typeof v === 'object' && v !== null && ISSUED.has(v);
}
function candidateDigestOf(candidate: unknown): string | undefined {
  const text = canonicalJson(candidate);
  return text === undefined ? undefined : `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

export function checkTrustAnchorCandidate(candidate: unknown, referenceEpochMs: unknown): TrustAnchorCandidateCheck {
  const rules: string[] = [];
  let fingerprint: string | undefined;
  if (!isPlainDataRecord(candidate)) rules.push('candidate_not_plain_record');
  else {
    const keys = Object.keys(candidate);
    if (keys.some((k) => PRIVATE_FIELD_NAME.test(k)) || Object.values(candidate).some(looksPrivate)) rules.push('private_key_material_suspected');
    if ([...keys].sort().join(',') !== ANCHOR_KEYS) rules.push('candidate_fields_not_closed');
    const c = candidate as Record<string, unknown>;
    if (typeof c.keyId !== 'string' || !KEY_ID.test(c.keyId)) rules.push('key_id_invalid');
    if (!Array.isArray(c.operations) || c.operations.length !== 1 || c.operations[0] !== TRUST_ANCHOR_OPERATION) rules.push('operations_not_exactly_reference_probe');
    const from = c.validFromEpochMs;
    const until = c.validUntilEpochMs;
    const int = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
    if (!int(from) || !int(until) || until <= from) rules.push('validity_invalid');
    else {
      if (until - from > MAX_TRUST_ANCHOR_VALIDITY_MS) rules.push('validity_too_long');
      if (!int(referenceEpochMs)) rules.push('reference_time_invalid');
      else if (referenceEpochMs < from) rules.push('anchor_not_yet_valid_at_reference_time');
      else if (until <= referenceEpochMs) rules.push('anchor_expired_at_reference_time');
    }
    const der = canonicalBase64(c.publicKeySpkiBase64);
    if (der === undefined) rules.push('public_key_not_canonical_base64');
    else if (startsWith(der, ED25519_PKCS8_PREFIX)) rules.push('private_key_material_suspected');
    else if (der.length !== 44 || !startsWith(der, ED25519_SPKI_PREFIX)) rules.push('public_key_not_ed25519_spki');
    else {
      let type: string | undefined;
      try {
        type = createPublicKey({ key: Buffer.from(der), format: 'der', type: 'spki' }).asymmetricKeyType;
      } catch {
        type = undefined;
      }
      if (type !== 'ed25519') rules.push('public_key_not_ed25519_spki');
      else fingerprint = `sha256:${createHash('sha256').update(der).digest('hex')}`;
    }
  }
  const unique = [...new Set(rules)];
  const candidateDigest = candidateDigestOf(candidate);
  const r = Object.freeze({
    status: unique.length === 0 ? 'CANDIDATE_VALID' as const : 'REFUSED' as const,
    rules: Object.freeze(unique),
    publicKeyFingerprint: unique.length === 0 ? fingerprint : undefined,
    candidateDigest,
    registration: 'NOT_REGISTERED' as const,
    trustedKeysChanged: false as const,
    referenceTime: 'DECLARED_NOT_TRUSTED' as const,
  });
  ISSUED.set(r, candidateDigest);
  return r;
}

// The text of a registration proposal for a human reviewer: the one entry a separately authorized change (HA-4) would
// add to TRUSTED_REFERENCE_PROBE_KEYS. Only for a valid candidate; it contains public values only and changes nothing.
export function trustAnchorRegistrationProposal(candidate: unknown, check: unknown): string | undefined {
  if (!isIssuedTrustAnchorCandidateCheck(check) || check.status !== 'CANDIDATE_VALID' || !isPlainDataRecord(candidate)) return undefined;
  // HD-0035: only for exactly the candidate that was checked (digest recomputed now, compared with the one bound at check).
  const bound = ISSUED.get(check);
  if (bound === undefined || candidateDigestOf(candidate) !== bound) return undefined;
  const c = candidate as Record<string, unknown>;
  const entry = JSON.stringify({ keyId: c.keyId, publicKeySpkiBase64: c.publicKeySpkiBase64, validFromEpochMs: c.validFromEpochMs, validUntilEpochMs: c.validUntilEpochMs, operations: [TRUST_ANCHOR_OPERATION] });
  return [
    '# PROPOSAL ONLY (HA-4). Not applied. Registration requires a separate Human Authorization.',
    '# target: the trusted key list of reference-probe-authorization-v2.ts (currently empty; unchanged by this proposal)',
    `# fingerprint: ${check.publicKeyFingerprint ?? ''}`,
    `+ ${entry}`,
    '',
  ].join('\n');
}

// --- HD-0036-A WP-4: key rotation and revocation PROPOSALS (text for a human; nothing is registered or revoked) -------
// A rotation proposal names an outgoing anchor and an incoming candidate, both checked by checkTrustAnchorCandidate and
// both bound to their check (the same digest binding as the registration proposal). It is made only when:
//   - both checks are issued, CANDIDATE_VALID and bound to exactly the candidates handed in;
//   - the key ids differ and the public keys differ (another fingerprint);
//   - the incoming key starts no earlier than the outgoing one and no later than the outgoing key's end (no gap), and
//     the overlap of both is at most MAX_ROTATION_OVERLAP_MS (one day: a design assumption of HD-0036-A, not a
//     verified value);
//   - the decision id has the HD form.
// A revocation proposal names one key id, a decision id and a reason from a closed list. Both are text only: the
// trusted key list and the revoked key list of reference-probe-authorization-v2.ts stay as they are (empty), no key is
// generated and nothing is signed.
export const MAX_ROTATION_OVERLAP_MS = 24 * 60 * 60 * 1000;
export const REVOCATION_REASONS = Object.freeze(['KEY_COMPROMISE_SUSPECTED', 'KEY_LOST', 'ROTATION_COMPLETED', 'OPERATOR_LEFT', 'POLICY_CHANGE'] as const);
const DECISION_ID = /^HD-[0-9]{4}(?:-[A-Za-z0-9]{1,16})?$/;
export interface TrustAnchorProposalResult {
  readonly status: 'PROPOSED' | 'REFUSED';
  readonly rules: readonly string[];
  readonly text: string | undefined;
  readonly applied: false;
  readonly trustedKeysChanged: false;
  readonly revokedKeysChanged: false;
}
const proposal = (rules: readonly string[], text?: string): TrustAnchorProposalResult => Object.freeze({
  status: rules.length === 0 && text !== undefined ? 'PROPOSED' as const : 'REFUSED' as const, rules: Object.freeze([...new Set(rules)]), text: rules.length === 0 ? text : undefined,
  applied: false as const, trustedKeysChanged: false as const, revokedKeysChanged: false as const,
});
const boundValid = (candidate: unknown, check: unknown): boolean => {
  if (!isIssuedTrustAnchorCandidateCheck(check) || check.status !== 'CANDIDATE_VALID' || !isPlainDataRecord(candidate)) return false;
  const bound = ISSUED.get(check);
  return bound !== undefined && candidateDigestOf(candidate) === bound;
};

export function trustAnchorRotationProposal(input: { readonly outgoing: unknown; readonly outgoingCheck: unknown; readonly incoming: unknown; readonly incomingCheck: unknown; readonly decisionId: unknown }): TrustAnchorProposalResult {
  const rules: string[] = [];
  if (!boundValid(input?.outgoing, input?.outgoingCheck)) rules.push('outgoing_not_a_valid_bound_check');
  if (!boundValid(input?.incoming, input?.incomingCheck)) rules.push('incoming_not_a_valid_bound_check');
  if (typeof input?.decisionId !== 'string' || !DECISION_ID.test(input.decisionId)) rules.push('decision_id_invalid');
  if (rules.length > 0) return proposal(rules);
  const o = input.outgoing as Record<string, number | string>;
  const n = input.incoming as Record<string, number | string>;
  const oc = input.outgoingCheck as TrustAnchorCandidateCheck;
  const nc = input.incomingCheck as TrustAnchorCandidateCheck;
  if (o.keyId === n.keyId) rules.push('rotation_same_key_id');
  if (oc.publicKeyFingerprint === nc.publicKeyFingerprint) rules.push('rotation_same_public_key');
  const of = o.validFromEpochMs as number;
  const ou = o.validUntilEpochMs as number;
  const nf = n.validFromEpochMs as number;
  if (nf < of) rules.push('rotation_incoming_starts_before_outgoing');
  if (nf > ou) rules.push('rotation_gap_between_keys');
  else if (ou - nf > MAX_ROTATION_OVERLAP_MS) rules.push('rotation_overlap_too_long');
  if (rules.length > 0) return proposal(rules);
  const entry = JSON.stringify({ keyId: n.keyId, publicKeySpkiBase64: n.publicKeySpkiBase64, validFromEpochMs: n.validFromEpochMs, validUntilEpochMs: n.validUntilEpochMs, operations: [TRUST_ANCHOR_OPERATION] });
  return proposal([], [
    '# ROTATION PROPOSAL ONLY (HA-4). Not applied. Applying it requires a separate Human Authorization.',
    `# decision: ${String(input.decisionId)}`,
    '# target: the trusted key list and the revoked key id list of reference-probe-authorization-v2.ts (unchanged by this proposal)',
    `# outgoing: ${String(o.keyId)} fingerprint ${oc.publicKeyFingerprint ?? ''} (revoke after the overlap ends)`,
    `# incoming fingerprint: ${nc.publicKeyFingerprint ?? ''}`,
    `+ ${entry}`,
    `- revoke-after-overlap ${String(o.keyId)}`,
    '',
  ].join('\n'));
}

export function trustAnchorRevocationProposal(input: { readonly keyId: unknown; readonly decisionId: unknown; readonly reason: unknown }): TrustAnchorProposalResult {
  const rules: string[] = [];
  if (typeof input?.keyId !== 'string' || !KEY_ID.test(input.keyId)) rules.push('key_id_invalid');
  if (typeof input?.decisionId !== 'string' || !DECISION_ID.test(input.decisionId)) rules.push('decision_id_invalid');
  if (!(REVOCATION_REASONS as readonly unknown[]).includes(input?.reason)) rules.push('revocation_reason_invalid');
  if (rules.length > 0) return proposal(rules);
  return proposal([], [
    '# REVOCATION PROPOSAL ONLY (HA-4). Not applied. Applying it requires a separate Human Authorization.',
    `# decision: ${String(input.decisionId)} reason: ${String(input.reason)}`,
    '# target: the revoked key id list of reference-probe-authorization-v2.ts (unchanged by this proposal)',
    `+ revoke ${String(input.keyId)}`,
    '',
  ].join('\n'));
}
