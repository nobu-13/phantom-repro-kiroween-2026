// HD-0030 WP-C C4 (REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY): Reference Probe Authorization v2.
// Schema, canonical encoding and fail-closed verification only. Not wired into any Gate, Run Permit, Controller,
// orchestrator or Agent; the result never carries execution permission.
//   format     its own format and signing domain: the signed bytes are `phantom-repro/reference-probe-authorization/v2\n`
//              + canonical payload. A v1 probe authorization, RUNTIME_VALIDATION_1VM, CANDIDATE_RUN or B2_SMOKE_1VM
//              authorization never validates here, and a v2 envelope never validates as v1.
//   encoding   the envelope is verified from its bytes: exactly one canonical JSON document plus one newline (no BOM,
//              no other spacing, no duplicate key), at most 64 KiB; the signature is canonical base64 of 64 bytes.
//   schema     exact keys at every level. The payload names the whole Draft -> Execution correspondence (draft identity,
//              execution identity), the transfer plan digest of the 19 commands, the request digest, the R1 bundle,
//              the scenario, the guest Agent digest, the runtime pin, the eim-v2 digest, the v1 Integrity Binding
//              digest, the Execution Binding digest, the plan and case digests, the limits, the audited commit, the
//              decision, the principal, a single-use nonce and a validity window of at most 24 hours.
//   expected   every payload value is compared with the Runner's own Execution Binding, recomputed here from its inputs
//              (reference-probe-execution-binding.ts), and with an issued Integrity Observation of the real bytes
//              (reference-probe-integrity-observation.ts): HEAD, eim-v2, the guest Agent files and the runtime archive.
//              A caller's digest string is never trusted on its own; an archive that was not observed is never a match.
//   anchors    operation-scoped keys only (operations exactly [REFERENCE_PROBE_1TRIAL]), Ed25519 SPKI, a key validity
//              of at most 7 days covering the whole clock uncertainty interval and the issuance time; revoked keys and
//              revoked decisions are refused.
//   clock      an issued host clock reading (host-clock.ts) with an uncertainty within the tolerance; the whole interval
//              must lie inside the validity window, after the issuance time and not before the ledger high-water mark.
//   nonce      a ledger view (consumed nonces, authorization digests and probe run ids, and the clock high-water mark)
//              is required; without it the check refuses (never deferred). A consumed nonce, authorization or probe run
//              id is refused. Consuming them durably is the C5 Gate's job.
// The production verifier is always REFUSED: TRUSTED_REFERENCE_PROBE_KEYS is empty, no clock or ledger is bound for this
// operation, and REFERENCE_PROBE_OPERATION_ENABLED is false. It never reaches the core.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { HOST_CLOCK_SOURCE, HOST_CLOCK_TOLERANCE_MS, isIssuedHostClockReading } from './host-clock.ts';
import { REFERENCE_PROBE_AUTHORIZATION_FORMAT as REFERENCE_PROBE_AUTHORIZATION_V1_FORMAT, REFERENCE_PROBE_OPERATION_ENABLED } from './reference-probe-authorization.ts';
import { REFERENCE_PROBE_OPERATION } from './reference-probe-binding.ts';
import { verifyReferenceProbeExecutionBinding, type ReferenceProbeExecutionBinding, type ReferenceProbeExecutionBindingInput } from './reference-probe-execution-binding.ts';
import { isIssuedReferenceProbeIntegrityObservation } from './reference-probe-integrity-observation.ts';
import { REFERENCE_PROBE_PURPOSE } from './reference-probe-plan.ts';

export const REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT = 'phantom-repro/reference-probe-authorization/v2' as const;
export const MAX_REFERENCE_PROBE_AUTHORIZATION_V2_VALIDITY_MS = 24 * 60 * 60 * 1000;
export const MAX_REFERENCE_PROBE_KEY_VALIDITY_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_REFERENCE_PROBE_CLOCK_UNCERTAINTY_MS = HOST_CLOCK_TOLERANCE_MS;
export const MAX_REFERENCE_PROBE_ENVELOPE_BYTES = 64 * 1024;

export interface ReferenceProbeTrustAnchorV2 {
  readonly keyId: string;
  // Ed25519 public key, SPKI DER, canonical base64.
  readonly publicKeySpkiBase64: string;
  readonly validFromEpochMs: number;
  readonly validUntilEpochMs: number;
  readonly operations: readonly string[];
}
// Empty until a separately authorized change adds the human's public key (never a private key). C5 + C6.
export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);
export const REVOKED_REFERENCE_PROBE_KEY_IDS: readonly string[] = Object.freeze([]);
export const REVOKED_REFERENCE_PROBE_DECISION_IDS: readonly string[] = Object.freeze([]);

export const REFERENCE_PROBE_AUTHORIZATION_V2_RULES = Object.freeze([
  'envelope_bytes_invalid', 'envelope_too_large', 'envelope_not_canonical', 'envelope_schema_invalid', 'format_not_reference_probe_v2', 'format_unsupported',
  'payload_schema_invalid', 'operation_not_reference_probe', 'purpose_invalid', 'principal_key_mismatch', 'key_id_invalid', 'decision_id_invalid',
  'audited_commit_invalid', 'digest_field_invalid', 'integrity_digest_not_eim_v2', 'identity_field_invalid', 'runtime_pin_invalid', 'limits_invalid',
  'nonce_invalid', 'validity_invalid', 'validity_too_long', 'signature_not_canonical',
  'trust_anchor_absent', 'trust_anchor_invalid', 'key_unknown', 'key_revoked', 'key_not_scoped_to_operation', 'key_validity_too_long', 'key_not_valid_over_clock_bounds',
  'key_not_valid_at_issuance', 'signature_invalid', 'decision_revoked',
  'trusted_clock_absent', 'trusted_clock_reading_invalid', 'trusted_clock_uncertainty_too_large', 'clock_before_issuance', 'not_yet_valid', 'expired',
  'nonce_ledger_absent', 'clock_rollback_detected', 'nonce_replayed', 'authorization_replayed', 'probe_run_id_reused',
  'execution_binding_invalid', 'binding_mismatch',
  'integrity_observation_absent', 'audited_commit_mismatch', 'integrity_manifest_mismatch', 'guest_agent_mismatch', 'runtime_archive_not_observed', 'runtime_archive_pin_mismatch',
  'operation_not_enabled',
] as const);
export type ReferenceProbeAuthorizationV2Rule = (typeof REFERENCE_PROBE_AUTHORIZATION_V2_RULES)[number];

const ENVELOPE_KEYS = 'format,keyId,payload,signatureBase64';
const PAYLOAD_KEYS = ['auditedCommitSha', 'caseDigest', 'decisionId', 'draft', 'execution', 'executionBindingDigest', 'format', 'guestAgentDigest', 'integrityManifestDigest',
  'issuedAtEpochMs', 'limits', 'nonce', 'notAfterEpochMs', 'notBeforeEpochMs', 'operation', 'principal', 'probeBindingDigest', 'probePlanDigest', 'purpose', 'r1BundleDigest',
  'requestDigest', 'runtime', 'scenario', 'transferPlanDigest'].join(',');
const DRAFT_KEYS = 'cell,draftPlanDigest,draftResourceId,draftRunId,draftTrialId,draftVmName,scenarioId,scenarioNumber,trialNumber';
const EXECUTION_KEYS = 'executionResourceId,executionTrialIndex,executionVmName,probeRunId,stagingTrialId';
const RUNTIME_KEYS = 'archiveFile,guestImageSha256,limaVersion,nodeArchiveSha256,nodeVersion,trialModel,vmType';
const LIMIT_KEYS = 'cpuPercent,diskMiB,graceMs,maxTrials,maxVms,memoryMiB,pids,runBudgetMs,stderrBytes,stdoutBytes,trialWallMs';
const ANCHOR_KEYS = 'keyId,operations,publicKeySpkiBase64,validFromEpochMs,validUntilEpochMs';
const LEDGER_KEYS = 'clockHighWaterEpochMs,consumedAuthorizationDigests,consumedNonces,consumedProbeRunIds';
// B2_SMOKE_1VM (human-authorization.ts), RUNTIME_VALIDATION_1VM / CANDIDATE_RUN (candidate-run-authorization.ts) and the v1 probe.
const OTHER_FORMATS = ['phantom-repro/human-execution-authorization/v1', 'phantom-repro/candidate-operation-authorization/v1', REFERENCE_PROBE_AUTHORIZATION_V1_FORMAT];

const HEX40 = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const EIM_V2 = /^eim-v2:sha256:[0-9a-f]{64}$/;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;
const DECISION_ID = /^HD-[0-9]{4}(?:-[A-Za-z0-9]{1,16})?$/;
const NONCE = /^[0-9a-f]{32}$/;
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const VM_NAME = /^prc-[0-9a-f]{16}$/;
const keysAre = (v: unknown, k: string) => isPlainDataRecord(v) && Object.keys(v).sort().join(',') === k;
const posInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const nonNegInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

// Canonical base64 of exactly `length` bytes (no whitespace, the only encoding that round-trips).
function canonicalBase64(v: unknown, length?: number): Buffer | undefined {
  if (typeof v !== 'string' || v.length === 0 || v.length > 8192 || !/^[A-Za-z0-9+/]+={0,2}$/.test(v) || v.length % 4 !== 0) return undefined;
  const b = Buffer.from(v, 'base64');
  if (b.toString('base64') !== v || (length !== undefined && b.length !== length)) return undefined;
  return b;
}

// The bytes a human signs: the v2 domain separator and the canonical JSON of the payload.
export function referenceProbeAuthorizationV2SigningBytes(payload: unknown): Buffer | undefined {
  const text = canonicalJson(payload);
  return text === undefined ? undefined : Buffer.from(`${REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT}\n${text}`, 'utf8');
}

// The canonical bytes of an envelope (what is handed to the verifier).
export function referenceProbeAuthorizationV2EnvelopeBytes(envelope: unknown): Uint8Array | undefined {
  const text = canonicalJson(envelope);
  return text === undefined ? undefined : new TextEncoder().encode(`${text}\n`);
}

type Rules = Set<ReferenceProbeAuthorizationV2Rule>;
const ordered = (set: Rules) => Object.freeze(REFERENCE_PROBE_AUTHORIZATION_V2_RULES.filter((r) => set.has(r)));
export type ReferenceProbeAuthorizationV2Refusal = { readonly status: 'REFUSED'; readonly rules: readonly ReferenceProbeAuthorizationV2Rule[] };
const refused = (rules: Iterable<ReferenceProbeAuthorizationV2Rule>): ReferenceProbeAuthorizationV2Refusal => Object.freeze({ status: 'REFUSED' as const, rules: ordered(new Set(rules)) });

// Exactly one canonical JSON document plus one newline. Returns the envelope object or the refusal rule.
function parseEnvelopeBytes(bytes: unknown): Record<string, unknown> | ReferenceProbeAuthorizationV2Rule {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return 'envelope_bytes_invalid';
  if (bytes.length > MAX_REFERENCE_PROBE_ENVELOPE_BYTES) return 'envelope_too_large';
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return 'envelope_bytes_invalid'; }
  let v: unknown;
  try { v = JSON.parse(text); } catch { return 'envelope_bytes_invalid'; }
  const c = canonicalJson(v);
  if (c === undefined || `${c}\n` !== text) return 'envelope_not_canonical';
  if (!isPlainDataRecord(v)) return 'envelope_schema_invalid';
  return v;
}

// Structural validation of a payload. Never an authorization.
export function validateReferenceProbeAuthorizationV2Payload(payload: unknown, keyId: string): readonly ReferenceProbeAuthorizationV2Rule[] {
  if (!isPlainDataRecord(payload)) return ['payload_schema_invalid'];
  if (payload.operation !== REFERENCE_PROBE_OPERATION) return ['operation_not_reference_probe'];
  if (Object.keys(payload).sort().join(',') !== PAYLOAD_KEYS) return ['payload_schema_invalid'];
  const rules: Rules = new Set();
  if (payload.format !== REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT) rules.add('format_unsupported');
  if (payload.purpose !== REFERENCE_PROBE_PURPOSE) rules.add('purpose_invalid');
  if (typeof payload.decisionId !== 'string' || !DECISION_ID.test(payload.decisionId)) rules.add('decision_id_invalid');
  const pr = payload.principal;
  if (!keysAre(pr, 'keyId,role') || (pr as Record<string, unknown>).keyId !== keyId || (pr as Record<string, unknown>).role !== 'human_maintainer') rules.add('principal_key_mismatch');
  if (typeof payload.auditedCommitSha !== 'string' || !HEX40.test(payload.auditedCommitSha)) rules.add('audited_commit_invalid');
  for (const k of ['caseDigest', 'executionBindingDigest', 'guestAgentDigest', 'probeBindingDigest', 'probePlanDigest', 'r1BundleDigest', 'requestDigest', 'transferPlanDigest'])
    if (typeof payload[k] !== 'string' || !DIGEST.test(payload[k] as string)) rules.add('digest_field_invalid');
  if (typeof payload.integrityManifestDigest !== 'string' || !EIM_V2.test(payload.integrityManifestDigest)) rules.add('integrity_digest_not_eim_v2');
  const d = payload.draft as Record<string, unknown>;
  if (!keysAre(d, DRAFT_KEYS) || typeof d.draftRunId !== 'string' || !RUN_ID.test(d.draftRunId) || typeof d.draftTrialId !== 'string' || !RUN_ID.test(d.draftTrialId) ||
    typeof d.draftResourceId !== 'string' || !RUN_ID.test(d.draftResourceId) || typeof d.draftVmName !== 'string' || !VM_NAME.test(d.draftVmName) ||
    typeof d.draftPlanDigest !== 'string' || !DIGEST.test(d.draftPlanDigest) || d.cell !== 'R1' || typeof d.scenarioId !== 'string' || !posInt(d.scenarioNumber) || !posInt(d.trialNumber))
    rules.add('identity_field_invalid');
  const e = payload.execution as Record<string, unknown>;
  if (!keysAre(e, EXECUTION_KEYS) || typeof e.probeRunId !== 'string' || !RUN_ID.test(e.probeRunId) || e.executionTrialIndex !== 0 ||
    e.executionResourceId !== `${String(e.probeRunId)}-trial-0` || e.stagingTrialId !== e.executionResourceId || typeof e.executionVmName !== 'string' || !VM_NAME.test(e.executionVmName))
    rules.add('identity_field_invalid');
  else if (isPlainDataRecord(d) && (e.probeRunId === d.draftRunId || e.executionResourceId === d.draftResourceId || e.executionVmName === d.draftVmName)) rules.add('identity_field_invalid');
  const s = payload.scenario as Record<string, unknown>;
  if (!keysAre(s, 'scenarioId,sha256,size') || typeof s.scenarioId !== 'string' || typeof s.sha256 !== 'string' || !HEX64.test(s.sha256) || !posInt(s.size)) rules.add('identity_field_invalid');
  const rt = payload.runtime as Record<string, unknown>;
  if (!keysAre(rt, RUNTIME_KEYS) || !Object.values(rt).every((x) => typeof x === 'string')) rules.add('runtime_pin_invalid');
  const l = payload.limits as Record<string, unknown>;
  if (!keysAre(l, LIMIT_KEYS) || !Object.values(l).every(posInt) || l.maxTrials !== 1 || l.maxVms !== 1) rules.add('limits_invalid');
  if (typeof payload.nonce !== 'string' || !NONCE.test(payload.nonce)) rules.add('nonce_invalid');
  const nb = payload.notBeforeEpochMs;
  const na = payload.notAfterEpochMs;
  const ia = payload.issuedAtEpochMs;
  if (!posInt(nb) || !posInt(na) || !posInt(ia) || (na as number) <= (nb as number) || (ia as number) > (nb as number)) rules.add('validity_invalid');
  else if ((na as number) - (nb as number) > MAX_REFERENCE_PROBE_AUTHORIZATION_V2_VALIDITY_MS) rules.add('validity_too_long');
  return ordered(rules);
}

// The payload values the Runner derives from its own Execution Binding (never taken from the payload).
export function expectedReferenceProbeAuthorizationV2(record: ReferenceProbeExecutionBinding, executionBindingDigest: string, auditedCommitSha: string): Readonly<Record<string, unknown>> {
  return Object.freeze({
    operation: REFERENCE_PROBE_OPERATION,
    purpose: REFERENCE_PROBE_PURPOSE,
    auditedCommitSha,
    caseDigest: record.caseDigest,
    executionBindingDigest,
    probeBindingDigest: record.probeBindingDigest,
    probePlanDigest: record.probePlanDigest,
    draft: { ...record.draft },
    execution: { ...record.execution },
    transferPlanDigest: record.transfer.transferPlanDigest,
    requestDigest: record.request.requestDigest,
    r1BundleDigest: record.bundle.bundleDigest,
    scenario: { ...record.scenario },
    guestAgentDigest: record.guestAgent.guestAgentDigest,
    runtime: { ...record.runtime },
    integrityManifestDigest: record.integrityManifestDigest,
    limits: { ...record.limits },
  });
}

export interface ReferenceProbeNonceLedgerView {
  readonly consumedNonces: ReadonlySet<string>;
  readonly consumedAuthorizationDigests: ReadonlySet<string>;
  readonly consumedProbeRunIds: ReadonlySet<string>;
  readonly clockHighWaterEpochMs: number;
}

export interface ReferenceProbeAuthorizationV2Context {
  readonly anchors: readonly ReferenceProbeTrustAnchorV2[];
  // An issued host clock reading (host-clock.ts HostClockAdapter.read); anything else is refused.
  readonly clock: unknown;
  readonly nonceLedger: ReferenceProbeNonceLedgerView | undefined;
  // The Runner's own Execution Binding and the inputs it is recomputed from.
  readonly executionBinding: { readonly record: unknown; readonly digest: unknown; readonly input: ReferenceProbeExecutionBindingInput };
  // An issued Integrity Observation of the real bytes (reference-probe-integrity-observation.ts).
  readonly observation: unknown;
}

export interface ReferenceProbeAuthorizationV2Verified {
  readonly status: 'SIGNATURE_AND_BINDING_VALID';
  readonly format: typeof REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT;
  readonly operation: typeof REFERENCE_PROBE_OPERATION;
  readonly decisionId: string;
  readonly keyId: string;
  readonly nonce: string;
  // sha256 of the signed bytes (domain separator + canonical payload).
  readonly authorizationDigest: string;
  readonly executionBindingDigest: string;
  readonly transferPlanDigest: string;
  readonly requestDigest: string;
  readonly draft: Readonly<Record<string, unknown>>;
  readonly execution: Readonly<Record<string, unknown>>;
  readonly notBeforeEpochMs: number;
  readonly notAfterEpochMs: number;
  readonly clockEpochMs: number;
  readonly clockUncertaintyMs: number;
  readonly runtimeArchive: 'PIN_MATCHED_FROM_OBSERVED_BYTES';
  readonly executionPermission: 'NOT_GRANTED';
  readonly executionStatus: 'NOT_RUN';
  readonly liveGate: 'NOT_ENABLED';
}
export type ReferenceProbeAuthorizationV2Verification = ReferenceProbeAuthorizationV2Verified | ReferenceProbeAuthorizationV2Refusal;

const ISSUED = new WeakSet<object>();
export function isIssuedReferenceProbeAuthorizationV2(value: unknown): value is ReferenceProbeAuthorizationV2Verified {
  return typeof value === 'object' && value !== null && ISSUED.has(value);
}

function checkAnchor(a: unknown): ReferenceProbeTrustAnchorV2 | undefined {
  if (!keysAre(a, ANCHOR_KEYS)) return undefined;
  const x = a as unknown as ReferenceProbeTrustAnchorV2;
  if (typeof x.keyId !== 'string' || !KEY_ID.test(x.keyId) || !posInt(x.validFromEpochMs) || !posInt(x.validUntilEpochMs) || x.validUntilEpochMs <= x.validFromEpochMs) return undefined;
  if (!Array.isArray(x.operations) || !x.operations.every((o) => typeof o === 'string')) return undefined;
  if (canonicalBase64(x.publicKeySpkiBase64) === undefined) return undefined;
  return x;
}

function checkLedger(v: unknown): ReferenceProbeNonceLedgerView | undefined {
  if (typeof v !== 'object' || v === null || Object.getPrototypeOf(v) !== Object.prototype || Object.keys(v).sort().join(',') !== LEDGER_KEYS) return undefined;
  const x = v as ReferenceProbeNonceLedgerView;
  if (!(x.consumedNonces instanceof Set) || !(x.consumedAuthorizationDigests instanceof Set) || !(x.consumedProbeRunIds instanceof Set) || !nonNegInt(x.clockHighWaterEpochMs)) return undefined;
  return x;
}

export function verifyReferenceProbeAuthorizationV2Core(envelopeBytes: unknown, ctx: ReferenceProbeAuthorizationV2Context): ReferenceProbeAuthorizationV2Verification {
  // 1. Encoding and envelope.
  const env = parseEnvelopeBytes(envelopeBytes);
  if (typeof env === 'string') return refused([env]);
  if (typeof env.format === 'string' && OTHER_FORMATS.includes(env.format)) return refused(['format_not_reference_probe_v2']);
  if (Object.keys(env).sort().join(',') !== ENVELOPE_KEYS || env.format !== REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT) return refused(['envelope_schema_invalid']);
  if (typeof env.keyId !== 'string' || !KEY_ID.test(env.keyId)) return refused(['key_id_invalid']);
  const signature = canonicalBase64(env.signatureBase64, 64);
  if (signature === undefined) return refused(['signature_not_canonical']);
  const keyId = env.keyId;
  // 2. Payload schema.
  const schema = validateReferenceProbeAuthorizationV2Payload(env.payload, keyId);
  if (schema.length > 0) return refused(schema);
  const p = env.payload as Record<string, unknown>;
  const rules: Rules = new Set();
  // 3. Trust anchor and signature.
  if (!Array.isArray(ctx?.anchors) || ctx.anchors.length === 0) return refused(['trust_anchor_absent']);
  const anchors = ctx.anchors.map(checkAnchor);
  if (anchors.some((a) => a === undefined)) return refused(['trust_anchor_invalid']);
  const anchor = (anchors as ReferenceProbeTrustAnchorV2[]).filter((a) => a.keyId === keyId);
  if (anchor.length !== 1) return refused([anchor.length === 0 ? 'key_unknown' : 'trust_anchor_invalid']);
  const a = anchor[0]!;
  if (REVOKED_REFERENCE_PROBE_KEY_IDS.includes(keyId)) return refused(['key_revoked']);
  if (canonicalJson(a.operations) !== canonicalJson([REFERENCE_PROBE_OPERATION])) return refused(['key_not_scoped_to_operation']);
  if (a.validUntilEpochMs - a.validFromEpochMs > MAX_REFERENCE_PROBE_KEY_VALIDITY_MS) return refused(['key_validity_too_long']);
  const signed = referenceProbeAuthorizationV2SigningBytes(p);
  let ok = false;
  try {
    const key = createPublicKey({ key: canonicalBase64(a.publicKeySpkiBase64)!, format: 'der', type: 'spki' });
    ok = signed !== undefined && key.asymmetricKeyType === 'ed25519' && verify(null, signed, key, signature);
  } catch {
    ok = false;
  }
  if (!ok || signed === undefined) return refused(['signature_invalid']);
  const authorizationDigest = `sha256:${sha256Hex(signed)}`;
  if (REVOKED_REFERENCE_PROBE_DECISION_IDS.includes(p.decisionId as string)) rules.add('decision_revoked');
  // 4. Trusted clock (issued reading only) and the validity window over the whole uncertainty interval.
  const c = ctx.clock;
  let earliest = 0;
  let latest = 0;
  if (c === undefined) rules.add('trusted_clock_absent');
  else if (!isIssuedHostClockReading(c) || c.source !== HOST_CLOCK_SOURCE || !posInt(c.epochMs) || !nonNegInt(c.uncertaintyMs)) rules.add('trusted_clock_reading_invalid');
  else if (c.uncertaintyMs > MAX_REFERENCE_PROBE_CLOCK_UNCERTAINTY_MS) rules.add('trusted_clock_uncertainty_too_large');
  else {
    earliest = c.epochMs - c.uncertaintyMs;
    latest = c.epochMs + c.uncertaintyMs;
    const nb = p.notBeforeEpochMs as number;
    const na = p.notAfterEpochMs as number;
    const ia = p.issuedAtEpochMs as number;
    if (earliest < ia) rules.add('clock_before_issuance');
    if (earliest < nb) rules.add('not_yet_valid');
    if (latest >= na) rules.add('expired');
    if (earliest < a.validFromEpochMs || latest >= a.validUntilEpochMs) rules.add('key_not_valid_over_clock_bounds');
    if (ia < a.validFromEpochMs || ia >= a.validUntilEpochMs) rules.add('key_not_valid_at_issuance');
  }
  // 5. Single use (ledger view required; durable consumption is the C5 Gate's job).
  const ledger = checkLedger(ctx.nonceLedger);
  if (ledger === undefined) rules.add('nonce_ledger_absent');
  else {
    if (earliest !== 0 && earliest < ledger.clockHighWaterEpochMs) rules.add('clock_rollback_detected');
    if (ledger.consumedNonces.has(p.nonce as string)) rules.add('nonce_replayed');
    if (ledger.consumedAuthorizationDigests.has(authorizationDigest)) rules.add('authorization_replayed');
    if (ledger.consumedProbeRunIds.has((p.execution as Record<string, unknown>).probeRunId as string)) rules.add('probe_run_id_reused');
  }
  // 6. The Runner's own Execution Binding, recomputed from its inputs; every payload value must equal it.
  const eb = ctx.executionBinding;
  let record: ReferenceProbeExecutionBinding | undefined;
  if (typeof eb !== 'object' || eb === null || !isPlainDataRecord(eb.record) || verifyReferenceProbeExecutionBinding(eb.record, eb.digest, eb.input).length > 0) rules.add('execution_binding_invalid');
  else {
    record = eb.record as unknown as ReferenceProbeExecutionBinding;
    for (const [k, v] of Object.entries(expectedReferenceProbeAuthorizationV2(record, eb.digest as string, p.auditedCommitSha as string)))
      if (canonicalJson(p[k]) === undefined || canonicalJson(p[k]) !== canonicalJson(v)) rules.add('binding_mismatch');
  }
  // 7. The real bytes: HEAD, eim-v2, the guest Agent files and the runtime archive, from an issued observation.
  const o = ctx.observation;
  if (!isIssuedReferenceProbeIntegrityObservation(o)) rules.add('integrity_observation_absent');
  else {
    if (o.headSha !== p.auditedCommitSha) rules.add('audited_commit_mismatch');
    if (o.integrityManifestDigest !== p.integrityManifestDigest || (record !== undefined && o.integrityManifestDigest !== record.integrityManifestDigest)) rules.add('integrity_manifest_mismatch');
    if (o.guestAgent.guestAgentDigest !== p.guestAgentDigest || (record !== undefined && canonicalJson(o.guestAgent) !== canonicalJson(record.guestAgent))) rules.add('guest_agent_mismatch');
    const rt = p.runtime as Record<string, unknown>;
    if (o.runtimeArchive.status !== 'OBSERVED') rules.add('runtime_archive_not_observed');
    else if (!o.runtimeArchive.matchesPin || o.runtimeArchive.sha256 !== rt.nodeArchiveSha256) rules.add('runtime_archive_pin_mismatch');
  }
  if (rules.size > 0) return refused(rules);
  const reading = c as { epochMs: number; uncertaintyMs: number };
  const result: ReferenceProbeAuthorizationV2Verified = Object.freeze({
    status: 'SIGNATURE_AND_BINDING_VALID' as const,
    format: REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT,
    operation: REFERENCE_PROBE_OPERATION,
    decisionId: p.decisionId as string,
    keyId,
    nonce: p.nonce as string,
    authorizationDigest,
    executionBindingDigest: p.executionBindingDigest as string,
    transferPlanDigest: p.transferPlanDigest as string,
    requestDigest: p.requestDigest as string,
    draft: Object.freeze({ ...(p.draft as Record<string, unknown>) }),
    execution: Object.freeze({ ...(p.execution as Record<string, unknown>) }),
    notBeforeEpochMs: p.notBeforeEpochMs as number,
    notAfterEpochMs: p.notAfterEpochMs as number,
    clockEpochMs: reading.epochMs,
    clockUncertaintyMs: reading.uncertaintyMs,
    runtimeArchive: 'PIN_MATCHED_FROM_OBSERVED_BYTES' as const,
    executionPermission: 'NOT_GRANTED' as const,
    executionStatus: 'NOT_RUN' as const,
    liveGate: 'NOT_ENABLED' as const,
  });
  ISSUED.add(result);
  return result;
}

// The production verifier: always REFUSED. It reads no clock, takes no anchor or ledger and never reaches the core. Its
// return type has no other case.
export function verifyReferenceProbeAuthorizationV2(envelopeBytes: unknown): ReferenceProbeAuthorizationV2Refusal {
  const rules: Rules = new Set();
  const env = parseEnvelopeBytes(envelopeBytes);
  if (typeof env === 'string') rules.add(env);
  else if (Object.keys(env).sort().join(',') !== ENVELOPE_KEYS || env.format !== REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT) rules.add('envelope_schema_invalid');
  else for (const r of validateReferenceProbeAuthorizationV2Payload(env.payload, String(env.keyId))) rules.add(r);
  if (TRUSTED_REFERENCE_PROBE_KEYS.length === 0) rules.add('trust_anchor_absent');
  rules.add('trusted_clock_absent');
  rules.add('nonce_ledger_absent');
  if (!REFERENCE_PROBE_OPERATION_ENABLED) rules.add('operation_not_enabled');
  return refused(rules);
}
