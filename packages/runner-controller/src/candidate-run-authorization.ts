// H-15 (Human Decision: separate operations): signed authorization schemas for RUNTIME_VALIDATION_1VM (Stage 2B) and
// CANDIDATE_RUN (Stage 2C). Schema and signature checking only.
//   - Not wired into the live Execution Gate (execution-gate.ts accepts only B2_SMOKE_1VM and stays REFUSED).
//   - The production verifier is always REFUSED: there is no trust anchor (TRUSTED_HUMAN_AUTHORIZATION_KEYS is empty), no
//     trusted wall clock, and the operations are not enabled (candidate_run_authorization_enablement is denied).
//   - The core verifier takes the anchors, the time and the consumed nonces from its caller; tests use it with keys they
//     generate. Its result never carries execution permission.
// One signature authorizes exactly one operation; a payload of one operation never validates as the other.
import { createPublicKey, verify } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { parseCandidateIntegrityDigest } from './candidate-integrity.ts';
import { TRUSTED_HUMAN_AUTHORIZATION_KEYS, TRUSTED_WALL_CLOCK_AVAILABLE, type TrustAnchor } from './human-authorization.ts';
import { checkTrialLimits } from './candidate-guest-agent.ts';
import { MEASURED_TRIAL_WALL_ENFORCEMENT_MAX_MS } from './policy.ts';

export const CANDIDATE_OPERATION_AUTHORIZATION_FORMAT = 'phantom-repro/candidate-operation-authorization/v1' as const;
export const CANDIDATE_OPERATIONS = Object.freeze(['RUNTIME_VALIDATION_1VM', 'CANDIDATE_RUN'] as const);
export type CandidateOperation = (typeof CANDIDATE_OPERATIONS)[number];
// Not enabled in Stage 2A. Changing this requires its own Policy migration and Human review.
export const CANDIDATE_OPERATIONS_ENABLED = false as const;
export const MAX_AUTHORIZATION_VALIDITY_MS = 24 * 60 * 60 * 1000;
export const MAX_CANDIDATE_RUN_VMS = 24;

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const EIM_V2 = /^eim-v2:sha256:[0-9a-f]{64}$/;
const ID = /^[a-z0-9][a-z0-9-]{7,63}$/;
const NONCE = /^[0-9a-f]{32}$/;
const SAFE_ROOT = /^(?:\/[A-Za-z0-9._][A-Za-z0-9._-]*)+$/;

const COMMON = ['format', 'operation', 'decisionId', 'principal', 'auditedCommitSha', 'integrityManifestDigest', 'runtime', 'limits', 'privateDataRoot', 'nonce', 'notBeforeEpochMs', 'notAfterEpochMs'];
// The guest Agent source is not in eim-v2 (packages/runner-controller/src only), so it is bound by its own digest.
// issuedAtEpochMs: the absolute time the human signed (Stage 2B, HP-03-a). A host clock earlier than it is a backward clock.
// registryAnchor: the CLOCK_INITIALIZED digest of the private run registry (durable clock high-water mark); a replaced
// or re-initialized registry has another anchor, so no earlier signature fits it.
const RUNTIME_VALIDATION_FIELDS = [...COMMON, 'workloadDigest', 'guestAgentDigest', 'issuedAtEpochMs', 'registryAnchor'];
const CANDIDATE_RUN_FIELDS = [...COMMON, 'candidateManifestDigest', 'candidateDigest', 'referenceAppSnapshotDigest', 'generationRequestDigest', 'contractDigest', 'changeSetDigest', 'admissionRecordDigest'];
const RUNTIME_KEYS = 'guestImageSha256,limaVersion,nodeArchiveSha256,nodeVersion,trialModel,vmType';
const LIMIT_KEYS = 'cpuPercent,diskMiB,graceMs,maxTrials,maxVms,memoryMiB,pids,runBudgetMs,stderrBytes,stdoutBytes,trialWallMs';

export const CANDIDATE_AUTHORIZATION_RULES = Object.freeze([
  'envelope_schema_invalid', 'format_unsupported', 'operation_unknown', 'payload_schema_invalid', 'principal_key_mismatch',
  'decision_id_invalid', 'audited_commit_invalid', 'integrity_manifest_version_confusion', 'integrity_digest_malformed',
  'runtime_identity_invalid', 'limits_invalid', 'limit_trial_wall_out_of_range', 'limit_vm_count_out_of_range', 'limit_trials_not_vms',
  'limit_run_budget_too_small', 'private_root_unsafe', 'nonce_invalid', 'validity_invalid', 'validity_too_long', 'artifact_digest_invalid',
  'workload_digest_invalid', 'guest_agent_digest_invalid', 'trust_anchor_absent', 'key_unknown', 'key_not_valid_now', 'signature_invalid', 'not_yet_valid', 'expired',
  'nonce_replayed', 'trusted_clock_absent', 'operation_not_enabled', 'binding_mismatch',
] as const);
export type CandidateAuthorizationRule = (typeof CANDIDATE_AUTHORIZATION_RULES)[number];

export interface CandidateAuthorizationEnvelope {
  readonly format: typeof CANDIDATE_OPERATION_AUTHORIZATION_FORMAT;
  readonly keyId: string;
  readonly payload: Record<string, unknown>;
  readonly signatureBase64: string;
}

const keysAre = (v: unknown, keys: string) => isPlainDataRecord(v) && Object.keys(v).sort().join(',') === keys;
const posInt = (v: unknown, max: number) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= max;

// The bytes a human signs: a domain separator and the canonical JSON of the payload.
export function candidateAuthorizationSigningBytes(payload: unknown): Buffer | undefined {
  const text = canonicalJson(payload);
  return text === undefined ? undefined : Buffer.from(`${CANDIDATE_OPERATION_AUTHORIZATION_FORMAT}\n${text}`, 'utf8');
}

// Structural validation of a payload for its operation. Never an authorization.
export function validateCandidateAuthorizationPayload(payload: unknown, keyId: string): readonly CandidateAuthorizationRule[] {
  const rules = new Set<CandidateAuthorizationRule>();
  if (!isPlainDataRecord(payload)) return ['payload_schema_invalid'];
  const op = payload.operation;
  if (!(CANDIDATE_OPERATIONS as readonly unknown[]).includes(op)) return ['operation_unknown'];
  const fields = op === 'CANDIDATE_RUN' ? CANDIDATE_RUN_FIELDS : RUNTIME_VALIDATION_FIELDS;
  if (Object.keys(payload).sort().join(',') !== [...fields].sort().join(',')) return ['payload_schema_invalid'];
  if (payload.format !== CANDIDATE_OPERATION_AUTHORIZATION_FORMAT) rules.add('format_unsupported');
  if (typeof payload.decisionId !== 'string' || !ID.test(payload.decisionId)) rules.add('decision_id_invalid');
  const principal = payload.principal;
  if (!keysAre(principal, 'keyId,role') || (principal as Record<string, unknown>).keyId !== keyId || (principal as Record<string, unknown>).role !== 'human_maintainer') rules.add('principal_key_mismatch');
  if (typeof payload.auditedCommitSha !== 'string' || !HEX40.test(payload.auditedCommitSha)) rules.add('audited_commit_invalid');
  // Runtime validation runs the Runner and the Verifier only (eim-v2). A Candidate run must bind the generator (eim-v3).
  if (op === 'CANDIDATE_RUN') {
    const v = parseCandidateIntegrityDigest(payload.integrityManifestDigest);
    if (!v.ok) rules.add(v.rule as CandidateAuthorizationRule);
  } else if (typeof payload.integrityManifestDigest !== 'string' || !EIM_V2.test(payload.integrityManifestDigest)) {
    rules.add(typeof payload.integrityManifestDigest === 'string' && payload.integrityManifestDigest.startsWith('eim-v3:') ? 'integrity_manifest_version_confusion' : 'integrity_digest_malformed');
  }
  const rt = payload.runtime;
  if (!keysAre(rt, RUNTIME_KEYS)) rules.add('runtime_identity_invalid');
  else {
    const r = rt as Record<string, unknown>;
    if (typeof r.nodeVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(r.nodeVersion) || typeof r.nodeArchiveSha256 !== 'string' || !HEX64.test(r.nodeArchiveSha256) ||
      typeof r.limaVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(r.limaVersion) || r.vmType !== 'vz' || r.trialModel !== 'FRESH_VM_PER_TRIAL' ||
      typeof r.guestImageSha256 !== 'string' || !HEX64.test(r.guestImageSha256)) rules.add('runtime_identity_invalid');
  }
  const lim = payload.limits;
  if (!keysAre(lim, LIMIT_KEYS)) rules.add('limits_invalid');
  else {
    const l = lim as Record<string, number | undefined>;
    for (const k of ['diskMiB', 'graceMs', 'memoryMiB', 'pids', 'runBudgetMs', 'stderrBytes', 'stdoutBytes']) if (!posInt(l[k], Number.MAX_SAFE_INTEGER)) rules.add('limits_invalid');
    // The per-trial part must pass exactly the rules the Controller and the Agent apply (no wider range here).
    const { maxVms: _v, maxTrials: _t, runBudgetMs: _b, ...trial } = l;
    if (checkTrialLimits(trial).some((r) => r !== 'limit_trial_wall_out_of_range')) rules.add('limits_invalid');
    if (!posInt(l.trialWallMs, MEASURED_TRIAL_WALL_ENFORCEMENT_MAX_MS)) rules.add('limit_trial_wall_out_of_range');
    const maxVms = op === 'CANDIDATE_RUN' ? MAX_CANDIDATE_RUN_VMS : 1;
    if (!posInt(l.maxVms, maxVms)) rules.add('limit_vm_count_out_of_range');
    // FRESH_VM_PER_TRIAL: one VM per trial, so the trial cap is the VM cap.
    if (l.maxTrials !== l.maxVms) rules.add('limit_trials_not_vms');
    if (posInt(l.maxTrials, 1000) && posInt(l.trialWallMs, MEASURED_TRIAL_WALL_ENFORCEMENT_MAX_MS) && posInt(l.graceMs, 10_000) && posInt(l.runBudgetMs, Number.MAX_SAFE_INTEGER) &&
      (l.runBudgetMs as number) < (l.maxTrials as number) * ((l.trialWallMs as number) + (l.graceMs as number))) rules.add('limit_run_budget_too_small');
  }
  if (typeof payload.privateDataRoot !== 'string' || !SAFE_ROOT.test(payload.privateDataRoot) || payload.privateDataRoot.split('/').includes('..')) rules.add('private_root_unsafe');
  if (typeof payload.nonce !== 'string' || !NONCE.test(payload.nonce)) rules.add('nonce_invalid');
  const nb = payload.notBeforeEpochMs;
  const na = payload.notAfterEpochMs;
  if (!posInt(nb, Number.MAX_SAFE_INTEGER) || !posInt(na, Number.MAX_SAFE_INTEGER) || (na as number) <= (nb as number)) rules.add('validity_invalid');
  else if ((na as number) - (nb as number) > MAX_AUTHORIZATION_VALIDITY_MS) rules.add('validity_too_long');
  if (op === 'CANDIDATE_RUN') {
    for (const k of ['candidateManifestDigest', 'candidateDigest', 'referenceAppSnapshotDigest', 'generationRequestDigest', 'contractDigest', 'changeSetDigest', 'admissionRecordDigest'])
      if (typeof payload[k] !== 'string' || !DIGEST.test(payload[k] as string)) rules.add('artifact_digest_invalid');
  } else {
    if (typeof payload.workloadDigest !== 'string' || !DIGEST.test(payload.workloadDigest)) rules.add('workload_digest_invalid');
    if (typeof payload.guestAgentDigest !== 'string' || !DIGEST.test(payload.guestAgentDigest)) rules.add('guest_agent_digest_invalid');
    if (typeof payload.registryAnchor !== 'string' || !DIGEST.test(payload.registryAnchor)) rules.add('artifact_digest_invalid');
    if (!posInt(payload.issuedAtEpochMs, Number.MAX_SAFE_INTEGER) || !posInt(nb, Number.MAX_SAFE_INTEGER) || (payload.issuedAtEpochMs as number) > (nb as number)) rules.add('validity_invalid');
  }
  return Object.freeze([...rules]);
}

export interface CandidateAuthorizationContext {
  readonly operation: CandidateOperation;
  readonly anchors: readonly TrustAnchor[];
  readonly nowEpochMs: number;
  readonly consumedNonces: ReadonlySet<string>;
  // Every value the payload must equal (the Runner's own computation: integrity, digests, runtime, limits, root).
  readonly expected: Readonly<Record<string, unknown>>;
}

export type CandidateAuthorizationVerification =
  | { readonly status: 'SIGNATURE_AND_BINDING_VALID'; readonly operation: CandidateOperation; readonly decisionId: string; readonly nonce: string; readonly executionPermission: 'NOT_GRANTED'; readonly liveGate: 'NOT_ENABLED' }
  | { readonly status: 'REFUSED'; readonly rules: readonly CandidateAuthorizationRule[] };

const refused = (rules: Iterable<CandidateAuthorizationRule>): CandidateAuthorizationVerification => Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze([...new Set(rules)]) });

export function verifyCandidateAuthorizationCore(envelope: unknown, ctx: CandidateAuthorizationContext): CandidateAuthorizationVerification {
  if (!keysAre(envelope, 'format,keyId,payload,signatureBase64')) return refused(['envelope_schema_invalid']);
  const e = envelope as Record<string, unknown>;
  if (e.format !== CANDIDATE_OPERATION_AUTHORIZATION_FORMAT || typeof e.keyId !== 'string' || typeof e.signatureBase64 !== 'string') return refused(['envelope_schema_invalid']);
  const rules = new Set<CandidateAuthorizationRule>(validateCandidateAuthorizationPayload(e.payload, e.keyId));
  const p = e.payload as Record<string, unknown>;
  if (isPlainDataRecord(p) && p.operation !== ctx.operation && (CANDIDATE_OPERATIONS as readonly unknown[]).includes(p.operation)) rules.add('operation_unknown');
  if (rules.size > 0) return refused(rules);
  if (ctx.anchors.length === 0) return refused(['trust_anchor_absent']);
  const anchor = ctx.anchors.find((a) => a.keyId === e.keyId);
  if (anchor === undefined) return refused(['key_unknown']);
  if (!(ctx.nowEpochMs >= anchor.validFromEpochMs && ctx.nowEpochMs < anchor.validUntilEpochMs)) rules.add('key_not_valid_now');
  const bytes = candidateAuthorizationSigningBytes(p);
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
  for (const [k, v] of Object.entries(ctx.expected)) if (canonicalJson(p[k]) === undefined || canonicalJson(p[k]) !== canonicalJson(v)) rules.add('binding_mismatch');
  if (rules.size > 0) return refused(rules);
  return Object.freeze({ status: 'SIGNATURE_AND_BINDING_VALID' as const, operation: ctx.operation, decisionId: p.decisionId as string, nonce: p.nonce as string,
    executionPermission: 'NOT_GRANTED' as const, liveGate: 'NOT_ENABLED' as const });
}

// The production verifier: always REFUSED in Stage 2A. It reads no clock and never reaches the core with caller keys.
export function verifyCandidateAuthorization(envelope: unknown, operation: CandidateOperation): CandidateAuthorizationVerification {
  const rules: CandidateAuthorizationRule[] = [];
  if (!keysAre(envelope, 'format,keyId,payload,signatureBase64')) rules.push('envelope_schema_invalid');
  else rules.push(...validateCandidateAuthorizationPayload((envelope as Record<string, unknown>).payload, String((envelope as Record<string, unknown>).keyId)));
  if (!(CANDIDATE_OPERATIONS as readonly unknown[]).includes(operation)) rules.push('operation_unknown');
  if (TRUSTED_HUMAN_AUTHORIZATION_KEYS.length === 0) rules.push('trust_anchor_absent');
  if (!TRUSTED_WALL_CLOCK_AVAILABLE) rules.push('trusted_clock_absent');
  if (!CANDIDATE_OPERATIONS_ENABLED) rules.push('operation_not_enabled');
  return refused(rules);
}
