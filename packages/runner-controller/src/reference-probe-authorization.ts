// HD-0027 WP-B (REFERENCE_PROBE_CORE_CODE_ONLY): the signed authorization schema of the one Reference Probe
// (operation REFERENCE_PROBE_1TRIAL). Schema and signature checking only.
//   - Its own format and signing domain: the signed bytes are `phantom-repro/reference-probe-authorization/v1\n` +
//     canonical payload. A B2_SMOKE_1VM, RUNTIME_VALIDATION_1VM or CANDIDATE_RUN authorization (other formats, other
//     domains) never validates here, and a probe authorization never validates there.
//   - Strict fields: exactly the listed keys, the fixed probe (R1 x ctl-plain x trial 1, ENVIRONMENT_PROBE_ONLY), the
//     runtime pin, one trial and one VM, eim-v2 only, a 24 h maximum validity, a single-use nonce.
//   - The core verifier takes the anchors, the time and the consumed nonces from its caller; tests use it with keys they
//     generate. Its result never carries execution permission (executionPermission NOT_GRANTED, liveGate NOT_ENABLED).
//   - The production verifier is always REFUSED: there is no trust anchor for this operation, no trusted clock, and
//     the operation is not enabled (REFERENCE_PROBE_OPERATION_ENABLED is false). It never reaches the core.
// Not wired into any Gate, Run Permit, Controller, orchestrator or Agent.
import { createPublicKey, verify } from 'node:crypto';
import { canonicalJson, canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import { REFERENCE_PROBE_OPERATION, REFERENCE_PROBE_RUNTIME_PIN, checkProbeIntegrityDigest, type ReferenceProbeBinding } from './reference-probe-binding.ts';
import { REFERENCE_PROBE_PURPOSE, REFERENCE_PROBE_TARGET, checkReferenceProbeLimits } from './reference-probe-plan.ts';

export const REFERENCE_PROBE_AUTHORIZATION_FORMAT = 'phantom-repro/reference-probe-authorization/v1' as const;
export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;
export const MAX_REFERENCE_PROBE_AUTHORIZATION_VALIDITY_MS = 24 * 60 * 60 * 1000;

// Same shape as human-authorization.ts TrustAnchor (declared here so that this module imports no file-reading module).
export interface ReferenceProbeTrustAnchor {
  readonly keyId: string;
  // Ed25519 public key, SPKI DER, base64.
  readonly publicKeySpkiBase64: string;
  readonly validFromEpochMs: number;
  readonly validUntilEpochMs: number;
}

const PAYLOAD_FIELDS = ['auditedCommitSha', 'bindingDigest', 'caseDigest', 'decisionId', 'format', 'guestAgentDigest', 'integrityManifestDigest', 'issuedAtEpochMs', 'limits',
  'nonce', 'notAfterEpochMs', 'notBeforeEpochMs', 'operation', 'principal', 'probe', 'probePlanDigest', 'purpose', 'runtime'].join(',');
const ENVELOPE_FIELDS = 'format,keyId,payload,signatureBase64';
const OTHER_OPERATIONS = ['B2_SMOKE_1VM', 'RUNTIME_VALIDATION_1VM', 'CANDIDATE_RUN'];

export const REFERENCE_PROBE_AUTHORIZATION_RULES = Object.freeze([
  'envelope_schema_invalid', 'format_unsupported', 'payload_schema_invalid', 'operation_unknown', 'operation_not_reference_probe', 'purpose_invalid',
  'principal_key_mismatch', 'decision_id_invalid', 'audited_commit_invalid', 'integrity_digest_malformed', 'integrity_digest_v1_not_accepted',
  'integrity_manifest_version_confusion', 'artifact_digest_invalid', 'probe_not_fixed_target', 'runtime_pin_mismatch', 'limits_invalid',
  'limits_not_one_trial', 'limits_not_one_vm', 'nonce_invalid', 'validity_invalid', 'validity_too_long', 'trust_anchor_absent', 'key_unknown',
  'key_not_valid_now', 'signature_invalid', 'not_yet_valid', 'expired', 'nonce_replayed', 'binding_invalid', 'binding_mismatch', 'trusted_clock_absent',
  'operation_not_enabled',
] as const);
export type ReferenceProbeAuthorizationRule = (typeof REFERENCE_PROBE_AUTHORIZATION_RULES)[number];

export interface ReferenceProbeAuthorizationEnvelope {
  readonly format: typeof REFERENCE_PROBE_AUTHORIZATION_FORMAT;
  readonly keyId: string;
  readonly payload: Record<string, unknown>;
  readonly signatureBase64: string;
}

const HEX40 = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9-]{3,63}$/;
const NONCE = /^[0-9a-f]{32}$/;
const keysAre = (v: unknown, keys: string) => isPlainDataRecord(v) && Object.keys(v).sort().join(',') === keys;
const posInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

// The bytes a human signs: the domain separator of this operation and the canonical JSON of the payload.
export function referenceProbeAuthorizationSigningBytes(payload: unknown): Buffer | undefined {
  const text = canonicalJson(payload);
  return text === undefined ? undefined : Buffer.from(`${REFERENCE_PROBE_AUTHORIZATION_FORMAT}\n${text}`, 'utf8');
}

// The fixed probe a payload must name.
export const REFERENCE_PROBE_AUTHORIZED_PROBE = Object.freeze({
  caseId: REFERENCE_PROBE_TARGET.caseId,
  cell: REFERENCE_PROBE_TARGET.cell,
  scenarioId: REFERENCE_PROBE_TARGET.scenarioId,
  trialNumber: REFERENCE_PROBE_TARGET.trialNumber,
} as const);

// Structural validation of a payload. Never an authorization.
export function validateReferenceProbeAuthorizationPayload(payload: unknown, keyId: string): readonly ReferenceProbeAuthorizationRule[] {
  if (!isPlainDataRecord(payload)) return ['payload_schema_invalid'];
  if (typeof payload.operation === 'string' && OTHER_OPERATIONS.includes(payload.operation)) return ['operation_not_reference_probe'];
  if (payload.operation !== REFERENCE_PROBE_OPERATION) return ['operation_unknown'];
  if (Object.keys(payload).sort().join(',') !== PAYLOAD_FIELDS) return ['payload_schema_invalid'];
  const rules = new Set<ReferenceProbeAuthorizationRule>();
  if (payload.format !== REFERENCE_PROBE_AUTHORIZATION_FORMAT) rules.add('format_unsupported');
  if (payload.purpose !== REFERENCE_PROBE_PURPOSE) rules.add('purpose_invalid');
  if (typeof payload.decisionId !== 'string' || !ID.test(payload.decisionId)) rules.add('decision_id_invalid');
  const principal = payload.principal;
  if (!keysAre(principal, 'keyId,role') || (principal as Record<string, unknown>).keyId !== keyId || (principal as Record<string, unknown>).role !== 'human_maintainer')
    rules.add('principal_key_mismatch');
  if (typeof payload.auditedCommitSha !== 'string' || !HEX40.test(payload.auditedCommitSha)) rules.add('audited_commit_invalid');
  for (const r of checkProbeIntegrityDigest(payload.integrityManifestDigest)) rules.add(r);
  for (const k of ['guestAgentDigest', 'bindingDigest', 'probePlanDigest', 'caseDigest'])
    if (typeof payload[k] !== 'string' || !DIGEST.test(payload[k] as string)) rules.add('artifact_digest_invalid');
  if (canonicalJson(payload.probe) !== canonicalJson(REFERENCE_PROBE_AUTHORIZED_PROBE) || !keysAre(payload.probe, 'caseId,cell,scenarioId,trialNumber')) rules.add('probe_not_fixed_target');
  if (canonicalJson(payload.runtime) !== canonicalJson(REFERENCE_PROBE_RUNTIME_PIN)) rules.add('runtime_pin_mismatch');
  for (const r of checkReferenceProbeLimits(payload.limits)) {
    if (r === 'probe_limits_not_one_trial') rules.add('limits_not_one_trial');
    else if (r === 'probe_limits_not_one_vm') rules.add('limits_not_one_vm');
    else rules.add('limits_invalid');
  }
  if (typeof payload.nonce !== 'string' || !NONCE.test(payload.nonce)) rules.add('nonce_invalid');
  const nb = payload.notBeforeEpochMs;
  const na = payload.notAfterEpochMs;
  const ia = payload.issuedAtEpochMs;
  if (!posInt(nb) || !posInt(na) || !posInt(ia) || (na as number) <= (nb as number) || (ia as number) > (nb as number)) rules.add('validity_invalid');
  else if ((na as number) - (nb as number) > MAX_REFERENCE_PROBE_AUTHORIZATION_VALIDITY_MS) rules.add('validity_too_long');
  return Object.freeze([...rules]);
}

// The payload values the Runner computes itself from the Integrity Binding (never taken from the payload).
export function expectedReferenceProbeAuthorization(binding: ReferenceProbeBinding, bindingDigest: string, auditedCommitSha: string): Readonly<Record<string, unknown>> {
  return Object.freeze({
    operation: REFERENCE_PROBE_OPERATION,
    purpose: REFERENCE_PROBE_PURPOSE,
    auditedCommitSha,
    bindingDigest,
    probePlanDigest: binding.probePlan.planDigest,
    caseDigest: binding.case.caseDigest,
    integrityManifestDigest: binding.integrityManifestDigest,
    guestAgentDigest: binding.guestAgentDigest,
    probe: { caseId: binding.case.caseId, cell: binding.trial.cell, scenarioId: binding.trial.scenarioId, trialNumber: binding.trial.trialNumber },
    runtime: { ...binding.runtime },
    limits: { ...binding.limits },
  });
}

export interface ReferenceProbeAuthorizationContext {
  readonly anchors: readonly ReferenceProbeTrustAnchor[];
  readonly nowEpochMs: number;
  readonly consumedNonces: ReadonlySet<string>;
  readonly binding: ReferenceProbeBinding;
  readonly bindingDigest: string;
  readonly auditedCommitSha: string;
}

export type ReferenceProbeAuthorizationVerification =
  | {
      readonly status: 'SIGNATURE_AND_BINDING_VALID';
      readonly operation: typeof REFERENCE_PROBE_OPERATION;
      readonly decisionId: string;
      readonly nonce: string;
      readonly executionPermission: 'NOT_GRANTED';
      readonly executionStatus: 'NOT_RUN';
      readonly liveGate: 'NOT_ENABLED';
    }
  | { readonly status: 'REFUSED'; readonly rules: readonly ReferenceProbeAuthorizationRule[] };

const refused = (rules: Iterable<ReferenceProbeAuthorizationRule>): Extract<ReferenceProbeAuthorizationVerification, { status: 'REFUSED' }> => {
  const set = new Set(rules);
  return Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze(REFERENCE_PROBE_AUTHORIZATION_RULES.filter((r) => set.has(r))) });
};

export function verifyReferenceProbeAuthorizationCore(envelope: unknown, ctx: ReferenceProbeAuthorizationContext): ReferenceProbeAuthorizationVerification {
  if (!keysAre(envelope, ENVELOPE_FIELDS)) return refused(['envelope_schema_invalid']);
  const e = envelope as Record<string, unknown>;
  if (e.format !== REFERENCE_PROBE_AUTHORIZATION_FORMAT || typeof e.keyId !== 'string' || typeof e.signatureBase64 !== 'string') return refused(['envelope_schema_invalid']);
  const rules = new Set<ReferenceProbeAuthorizationRule>(validateReferenceProbeAuthorizationPayload(e.payload, e.keyId));
  if (rules.size > 0) return refused(rules);
  const p = e.payload as Record<string, unknown>;
  if (ctx.anchors.length === 0) return refused(['trust_anchor_absent']);
  const anchor = ctx.anchors.find((a) => a.keyId === e.keyId);
  if (anchor === undefined) return refused(['key_unknown']);
  if (!(ctx.nowEpochMs >= anchor.validFromEpochMs && ctx.nowEpochMs < anchor.validUntilEpochMs)) rules.add('key_not_valid_now');
  const bytes = referenceProbeAuthorizationSigningBytes(p);
  let ok = false;
  try {
    const key = createPublicKey({ key: Buffer.from(anchor.publicKeySpkiBase64, 'base64'), format: 'der', type: 'spki' });
    ok = bytes !== undefined && key.asymmetricKeyType === 'ed25519' && verify(null, bytes, key, Buffer.from(e.signatureBase64, 'base64'));
  } catch {
    ok = false;
  }
  if (!ok) return refused(['signature_invalid']);
  if (ctx.nowEpochMs < (p.notBeforeEpochMs as number)) rules.add('not_yet_valid');
  if (ctx.nowEpochMs >= (p.notAfterEpochMs as number)) rules.add('expired');
  if (ctx.consumedNonces.has(p.nonce as string)) rules.add('nonce_replayed');
  // The binding is the Runner's own record; its content must still have the digest the payload names.
  if (!isPlainDataRecord(ctx.binding) || canonicalSha256Digest(ctx.binding) !== ctx.bindingDigest) rules.add('binding_invalid');
  else
    for (const [k, v] of Object.entries(expectedReferenceProbeAuthorization(ctx.binding, ctx.bindingDigest, ctx.auditedCommitSha)))
      if (canonicalJson(p[k]) === undefined || canonicalJson(p[k]) !== canonicalJson(v)) rules.add('binding_mismatch');
  if (rules.size > 0) return refused(rules);
  return Object.freeze({
    status: 'SIGNATURE_AND_BINDING_VALID' as const,
    operation: REFERENCE_PROBE_OPERATION,
    decisionId: p.decisionId as string,
    nonce: p.nonce as string,
    executionPermission: 'NOT_GRANTED' as const,
    executionStatus: 'NOT_RUN' as const,
    liveGate: 'NOT_ENABLED' as const,
  });
}

// The production verifier: always REFUSED in WP-B. It reads no clock, takes no anchor and never reaches the core.
// Its return type has no other case.
export function verifyReferenceProbeAuthorization(envelope: unknown): Extract<ReferenceProbeAuthorizationVerification, { status: 'REFUSED' }> {
  const rules: ReferenceProbeAuthorizationRule[] = [];
  if (!keysAre(envelope, ENVELOPE_FIELDS) || (envelope as Record<string, unknown>).format !== REFERENCE_PROBE_AUTHORIZATION_FORMAT) rules.push('envelope_schema_invalid');
  else rules.push(...validateReferenceProbeAuthorizationPayload((envelope as Record<string, unknown>).payload, String((envelope as Record<string, unknown>).keyId)));
  rules.push('trust_anchor_absent', 'trusted_clock_absent');
  if (!REFERENCE_PROBE_OPERATION_ENABLED) rules.push('operation_not_enabled');
  return refused(rules);
}
