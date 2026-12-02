// Human execution authorization: signed, bound, single-use (B2 pre-smoke hardening, code only).
// A record that merely says `issuedBy: "human"` proves nothing. A real-machine run needs an envelope signed with Ed25519
// by a key in TRUSTED_HUMAN_AUTHORIZATION_KEYS, bound to the audited commit and the audited code digest, the exact
// scope / operation, the Lima and Node.js pins, the one-VM cap, the run budget and the private data root, valid in a
// time window measured by a trusted clock, not revoked, and not used before (nonce, recorded by the private run
// registry).
//
// In this scope there is NO trust anchor and NO trusted clock: TRUSTED_HUMAN_AUTHORIZATION_KEYS is empty and
// TRUSTED_WALL_CLOCK_AVAILABLE is false, so verifyHumanAuthorization always REFUSES. Kiro does not create keys, anchors
// or approvals. Tests use throw-away keys through verifyHumanAuthorizationCore only; a synthetic success there is not a
// proof that any human authorized anything.
import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { parseIntegrityDigest } from './code-integrity.ts';
import { LIMA_VERSION } from './lima-command.ts';
import { NODE_RUNTIME_PIN } from './runtime-pin.ts';

export const HUMAN_AUTHORIZATION_FORMAT = 'phantom-repro/human-execution-authorization/v1' as const;
export const AUTHORIZED_OPERATION = 'B2_SMOKE_1VM' as const;
export const AUTHORIZED_EXECUTION_SCOPE = 'TASK_B_B2_REAL_SMOKE_1VM_ONLY' as const;

export interface TrustAnchor {
  readonly keyId: string;
  // Ed25519 public key, SPKI DER, base64.
  readonly publicKeySpkiBase64: string;
  readonly validFromEpochMs: number;
  readonly validUntilEpochMs: number;
}

// Empty until a human publishes a key through a reviewed change (a later Human Gate). Never filled in by Kiro.
export const TRUSTED_HUMAN_AUTHORIZATION_KEYS: readonly TrustAnchor[] = Object.freeze([]);
// There is no trusted wall clock in this scope (the Controller uses monotonic readings only).
export const TRUSTED_WALL_CLOCK_AVAILABLE = false as const;
// Revocation lists. Published with the trust anchors in the same reviewed change.
export const REVOKED_DECISION_IDS: readonly string[] = Object.freeze([]);
export const REVOKED_KEY_IDS: readonly string[] = Object.freeze([]);

export interface AuthorizationPayload {
  readonly decisionId: string;
  readonly operation: typeof AUTHORIZED_OPERATION;
  readonly scope: typeof AUTHORIZED_EXECUTION_SCOPE;
  readonly auditedCommitSha: string;
  readonly auditedCodeDigest: string;
  readonly limaVersion: string;
  readonly nodePinSha256: string;
  readonly maxVms: 1;
  readonly runBudgetMs: number;
  readonly privateDataRoot: string;
  readonly nonce: string;
  readonly notBeforeEpochMs: number;
  readonly notAfterEpochMs: number;
}

export interface AuthorizationEnvelope {
  readonly format: typeof HUMAN_AUTHORIZATION_FORMAT;
  readonly keyId: string;
  readonly payload: AuthorizationPayload;
  readonly signatureBase64: string;
}

export const HUMAN_AUTHORIZATION_RULES = Object.freeze([
  'envelope_malformed',
  'payload_malformed',
  'trust_anchor_absent',
  'key_not_trusted',
  'key_revoked',
  'key_outside_validity',
  'signature_invalid',
  'trusted_clock_absent',
  'authorization_not_yet_valid',
  'authorization_expired',
  'decision_revoked',
  'wrong_operation',
  'wrong_scope',
  'audited_commit_mismatch',
  'audited_code_digest_mismatch',
  'audited_code_digest_version_unsupported',
  'lima_pin_mismatch',
  'node_pin_mismatch',
  'vm_cap_not_one',
  'private_data_root_mismatch',
  'authorization_replayed',
] as const);
export type HumanAuthorizationRule = (typeof HUMAN_AUTHORIZATION_RULES)[number];

const PAYLOAD_FIELDS = 'auditedCodeDigest,auditedCommitSha,decisionId,limaVersion,maxVms,nodePinSha256,nonce,notAfterEpochMs,notBeforeEpochMs,operation,privateDataRoot,runBudgetMs,scope';
const SHA1 = /^[0-9a-f]{40}$/;
// v1 (`sha256:`) and v2 (`eim-v2:sha256:`) are well formed; only v2 is accepted (audited_code_digest_version_unsupported).
const DIGEST = /^(?:eim-v2:)?sha256:[0-9a-f]{64}$/;
const NONCE = /^[0-9a-f]{32}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

// Exactly the bytes that are signed: a domain separator and the canonical JSON of the payload.
export function authorizationSigningBytes(payload: unknown): Buffer | undefined {
  const canonical = canonicalJson(payload);
  return canonical === undefined ? undefined : Buffer.from(`${HUMAN_AUTHORIZATION_FORMAT}\n${canonical}`, 'utf8');
}

export interface ExpectedBinding {
  readonly auditedCommitSha: string;
  readonly auditedCodeDigest: string;
  readonly privateDataRoot: string;
}

export interface VerificationContext {
  readonly trustAnchors: readonly TrustAnchor[];
  // A trusted wall-clock reading, or undefined when no trusted clock exists.
  readonly trustedNowEpochMs: number | undefined;
  readonly revokedDecisionIds: readonly string[];
  readonly revokedKeyIds: readonly string[];
  // Nonces already consumed (from the private run registry). Undefined = not checked yet (nonce check deferred).
  readonly consumedNonces: ReadonlySet<string> | undefined;
  readonly expected: ExpectedBinding;
}

export type HumanAuthorizationVerification =
  | { readonly status: 'VERIFIED'; readonly keyId: string; readonly payload: AuthorizationPayload; readonly trust: 'TRUST_ANCHOR' | 'TEST_ANCHOR' }
  | { readonly status: 'REFUSED'; readonly rules: readonly HumanAuthorizationRule[] };

const ISSUED_PRODUCTION = new WeakSet<object>();
const ISSUED_TEST = new WeakSet<object>();

function payloadWellFormed(p: Record<string, unknown>): boolean {
  return (
    Object.keys(p).sort().join(',') === PAYLOAD_FIELDS &&
    typeof p.decisionId === 'string' && ID.test(p.decisionId) &&
    typeof p.operation === 'string' && typeof p.scope === 'string' &&
    typeof p.auditedCommitSha === 'string' && SHA1.test(p.auditedCommitSha) &&
    typeof p.auditedCodeDigest === 'string' && DIGEST.test(p.auditedCodeDigest) &&
    typeof p.limaVersion === 'string' && typeof p.nodePinSha256 === 'string' &&
    p.maxVms !== undefined && isInt(p.maxVms) && isInt(p.runBudgetMs) &&
    typeof p.privateDataRoot === 'string' && typeof p.nonce === 'string' && NONCE.test(p.nonce) &&
    isInt(p.notBeforeEpochMs) && isInt(p.notAfterEpochMs) && p.notBeforeEpochMs < p.notAfterEpochMs
  );
}

function publicKey(anchor: TrustAnchor): KeyObject | undefined {
  try {
    const key = createPublicKey({ key: Buffer.from(anchor.publicKeySpkiBase64, 'base64'), format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ed25519' ? key : undefined;
  } catch {
    return undefined;
  }
}

// Verification with an explicit context. Module-private: only verifyHumanAuthorization can produce TRUST_ANCHOR results.
function verifyWith(envelope: unknown, ctx: VerificationContext, trust: 'TRUST_ANCHOR' | 'TEST_ANCHOR'): HumanAuthorizationVerification {
  const rules = new Set<HumanAuthorizationRule>();
  const refuse = () => Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze(HUMAN_AUTHORIZATION_RULES.filter((r) => rules.has(r))) });
  if (!isPlainDataRecord(envelope) || Object.keys(envelope).sort().join(',') !== 'format,keyId,payload,signatureBase64' || envelope.format !== HUMAN_AUTHORIZATION_FORMAT || typeof envelope.keyId !== 'string' || typeof envelope.signatureBase64 !== 'string') {
    rules.add('envelope_malformed');
    return refuse();
  }
  if (!isPlainDataRecord(envelope.payload) || !payloadWellFormed(envelope.payload)) {
    rules.add('payload_malformed');
    return refuse();
  }
  const p = envelope.payload as unknown as AuthorizationPayload;
  // Trust: anchor present, key known, not revoked, signature valid over the exact payload bytes.
  if (ctx.trustAnchors.length === 0) rules.add('trust_anchor_absent');
  const anchor = ctx.trustAnchors.find((a) => a.keyId === envelope.keyId);
  if (ctx.trustAnchors.length > 0 && anchor === undefined) rules.add('key_not_trusted');
  if (ctx.revokedKeyIds.includes(envelope.keyId as string)) rules.add('key_revoked');
  const bytes = authorizationSigningBytes(p);
  if (anchor !== undefined) {
    const key = publicKey(anchor);
    let valid = false;
    try {
      valid = key !== undefined && bytes !== undefined && verify(null, bytes, key, Buffer.from(envelope.signatureBase64 as string, 'base64'));
    } catch {
      valid = false;
    }
    if (!valid) rules.add('signature_invalid');
  }
  // Time window, by a trusted clock only.
  if (ctx.trustedNowEpochMs === undefined) rules.add('trusted_clock_absent');
  else {
    const now = ctx.trustedNowEpochMs;
    if (now < p.notBeforeEpochMs) rules.add('authorization_not_yet_valid');
    if (now >= p.notAfterEpochMs) rules.add('authorization_expired');
    if (anchor !== undefined && (now < anchor.validFromEpochMs || now >= anchor.validUntilEpochMs)) rules.add('key_outside_validity');
  }
  if (ctx.revokedDecisionIds.includes(p.decisionId)) rules.add('decision_revoked');
  // Binding.
  if (p.operation !== AUTHORIZED_OPERATION) rules.add('wrong_operation');
  if (p.scope !== AUTHORIZED_EXECUTION_SCOPE) rules.add('wrong_scope');
  if (p.auditedCommitSha !== ctx.expected.auditedCommitSha) rules.add('audited_commit_mismatch');
  if (p.auditedCodeDigest !== ctx.expected.auditedCodeDigest) rules.add('audited_code_digest_mismatch');
  // B2 async boundary hardening: the code digest must be an Execution Integrity Manifest v2 digest (no v1 fallback).
  if (parseIntegrityDigest(p.auditedCodeDigest).version !== 2) rules.add('audited_code_digest_version_unsupported');
  if (p.limaVersion !== LIMA_VERSION) rules.add('lima_pin_mismatch');
  if (p.nodePinSha256 !== NODE_RUNTIME_PIN.sha256) rules.add('node_pin_mismatch');
  if (p.maxVms !== 1) rules.add('vm_cap_not_one');
  if (p.privateDataRoot !== ctx.expected.privateDataRoot) rules.add('private_data_root_mismatch');
  if (ctx.consumedNonces?.has(p.nonce) === true) rules.add('authorization_replayed');
  if (rules.size > 0) return refuse();
  const result = Object.freeze({ status: 'VERIFIED' as const, keyId: envelope.keyId as string, payload: Object.freeze({ ...p }), trust });
  (trust === 'TRUST_ANCHOR' ? ISSUED_PRODUCTION : ISSUED_TEST).add(result);
  return result;
}

// Core for synthetic tests (not exported from the package entry point). Its results are always TEST_ANCHOR, so a
// success here is never accepted by the production gate and is not proof that a human authorized anything.
export function verifyHumanAuthorizationCore(envelope: unknown, ctx: VerificationContext): HumanAuthorizationVerification {
  return verifyWith(envelope, ctx, 'TEST_ANCHOR');
}

// Production verification: the published trust anchors and the trusted clock only. Always REFUSED in this scope.
export function verifyHumanAuthorization(envelope: unknown, expected: ExpectedBinding, consumedNonces: ReadonlySet<string> | undefined): HumanAuthorizationVerification {
  return verifyWith(
    envelope,
    {
      trustAnchors: TRUSTED_HUMAN_AUTHORIZATION_KEYS,
      // No trusted wall clock exists in this scope (TRUSTED_WALL_CLOCK_AVAILABLE = false).
      trustedNowEpochMs: undefined,
      revokedDecisionIds: REVOKED_DECISION_IDS,
      revokedKeyIds: REVOKED_KEY_IDS,
      consumedNonces,
      expected,
    },
    'TRUST_ANCHOR',
  );
}

// True only for a VERIFIED result produced against the published trust anchors (never for test anchors).
export function isProductionVerifiedAuthorization(v: unknown): boolean {
  return typeof v === 'object' && v !== null && ISSUED_PRODUCTION.has(v) && (v as HumanAuthorizationVerification).status === 'VERIFIED';
}

// True only for a VERIFIED result of verifyHumanAuthorizationCore (test anchors). Used by src/testing/ only; a
// hand-made object that looks VERIFIED is refused here as well.
export function isTestVerifiedAuthorization(v: unknown): boolean {
  return typeof v === 'object' && v !== null && ISSUED_TEST.has(v) && (v as HumanAuthorizationVerification).status === 'VERIFIED';
}
