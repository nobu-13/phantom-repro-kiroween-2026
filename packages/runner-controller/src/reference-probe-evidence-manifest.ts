// HD-0034 WP-D3 (WP_D_UNIFIED_READINESS_CODE_ONLY): Reference Probe Evidence Manifest v1. Pure: the artifact bytes are
// passed in (the collector's caller reads them); nothing is read, written or published here.
//   - closed schema: every object has exactly its listed keys, every string is an enum, a digest, an identifier or a
//     rule code (no free text, no path, no VM name, no raw nonce, no command argument, no output body);
//   - evidenceClass SYNTHETIC_PIPELINE for anything that did not come from a production run (always in this scope);
//     PRODUCTION_CANDIDATE is only a label for a production run and proves nothing by itself; productMeasuredEvidence
//     is the constant false (promotion to Measured is HA-8);
//   - every artifact is recorded with its SHA-256 and size, or with the reason it could not be collected
//     (MISSING / UNREADABLE / LOCKED); a collection failure is recorded as such and is never turned into a pass;
//   - integrity.manifestDigest is the SHA-256 of the canonical manifest without the integrity field. It detects a
//     change of the manifest; it does not prove who made it or that anything ran (no authenticity, no attestation);
//   - the review summary (referenceProbeEvidenceSummary) is built by allowlist from a valid manifest: digests of the
//     identity, outcome enums and artifact digests only. It is never written or published here (evidence_publication
//     and sharing stay denied).
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { replayOwnershipJournal } from './ownership-journal.ts';

export const EVIDENCE_MANIFEST_SCHEMA = 'phantom-repro/reference-probe-evidence-manifest/v1' as const;
export const EVIDENCE_SUMMARY_SCHEMA = 'phantom-repro/reference-probe-evidence-summary/v1' as const;
export const EVIDENCE_CLASSES = Object.freeze(['SYNTHETIC_PIPELINE', 'PRODUCTION_CANDIDATE'] as const);
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];
export const EVIDENCE_ARTIFACT_ROLES = Object.freeze(['authorization', 'preflight', 'orchestrator-report', 'registry', 'ledger', 'journal'] as const);
export type EvidenceArtifactRole = (typeof EVIDENCE_ARTIFACT_ROLES)[number];
export const EVIDENCE_ARTIFACT_STATUSES = Object.freeze(['COLLECTED', 'MISSING', 'UNREADABLE', 'LOCKED', 'NOT_APPLICABLE'] as const);
export type EvidenceArtifactStatus = (typeof EVIDENCE_ARTIFACT_STATUSES)[number];
export const EVIDENCE_STAGES = Object.freeze([
  'NONE', 'HARNESS_PORTS', 'POLICY', 'PRODUCTION_PRECONDITION', 'ROOTS', 'RUNTIME_ARCHIVE', 'TRUST_ANCHOR', 'WATCHDOG', 'AUTHORIZATION_SCOPE',
  'CAPABILITIES', 'EXECUTION_BINDING', 'ADMISSION', 'REGISTRY', 'RECOVERY_AUDIT', 'STAGING_AUDIT', 'GATE', 'RUN_REGISTRATION', 'PERMIT', 'STAGING', 'TRANSPORT', 'SCOPE',
  'GUEST', 'BACKEND', 'PREFLIGHT', 'CONTEXT_CHANGED', 'DEADLINE', 'EXECUTION_FENCE', 'CONTROLLER',
] as const);
// HD-0035-A1: EXECUTION_ERROR = the execution entry threw. Its run state is unknown (see the schema rule below).
export const EVIDENCE_RESULTS = Object.freeze(['NOT_EXECUTED', 'REFUSED', 'RUN_FINISHED', 'TIMED_OUT', 'EXECUTION_ERROR'] as const);
export const EVIDENCE_COMMAND_OPS = Object.freeze(['lima-create', 'lima-start', 'lima-stop', 'lima-delete', 'lima-copy', 'lima-shell', 'lima-list', 'other'] as const);
export const EVIDENCE_FENCE_REASONS = Object.freeze(['NONE', 'HARD_DEADLINE', 'PROCESS_OWNERSHIP_UNCONFIRMED', 'RUN_FINISHED', 'ABANDONED', 'OTHER'] as const);
export const EVIDENCE_CANCELLATIONS = Object.freeze(['soft_deadline', 'hard_deadline', 'caller_cancelled'] as const);
export const EVIDENCE_STAGING = Object.freeze(['NONE', 'REMOVED', 'UNCONFIRMED', 'RETAINED_OWNERSHIP_UNCONFIRMED', 'RETAINED'] as const);
export const EVIDENCE_PROCESS_STATES = Object.freeze(['NOT_STARTED', 'UNKNOWN', 'REPORTED_ENDED'] as const);
export const EVIDENCE_OWNERSHIP = Object.freeze(['NONE_RECORDED', 'ALL_RESOLVED_PER_JOURNAL', 'UNCONFIRMED'] as const);
export const TRIAL_SLOT = Object.freeze({ cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1, executionTrialIndex: 0 } as const);
// Equal to reference-probe-authorization-v2.ts REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT (pinned by a test).
export const AUTHORIZATION_V2_FORMAT = 'phantom-repro/reference-probe-authorization/v2' as const;

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const EIM_V2 = /^eim-v2:sha256:[0-9a-f]{64}$/;
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const TRIAL_ID = /^[a-z0-9][a-z0-9-]{0,127}$/;
const RULE = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;
const STATE = /^[a-z_]{1,32}$/;
const NONCE = /^[0-9a-f]{32}$/;
const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

// The canonical JSON of evidence records: canonical-digest.ts canonicalJson (sorted keys, safe integers, plain records
// and dense arrays only) extended by exactly one value, null (an absent fact). Anything else not canonicalizable
// yields undefined (fail-closed).
export function canonicalEvidenceJson(value: unknown): string | undefined {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) return undefined;
    const items: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const d = Object.getOwnPropertyDescriptor(value, i);
      const item = d === undefined || !('value' in d) ? undefined : canonicalEvidenceJson(d.value);
      if (item === undefined) return undefined;
      items.push(item);
    }
    return `[${items.join(',')}]`;
  }
  if (typeof value === 'object') {
    if (!isPlainDataRecord(value)) return undefined;
    const parts: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const member = canonicalEvidenceJson(value[key]);
      if (member === undefined) return undefined;
      parts.push(`${JSON.stringify(key)}:${member}`);
    }
    return `{${parts.join(',')}}`;
  }
  return canonicalJson(value);
}

export interface EvidenceArtifactRecord {
  readonly role: EvidenceArtifactRole;
  readonly status: EvidenceArtifactStatus;
  readonly sha256: string | null;
  readonly bytes: number | null;
  readonly location: 'PRIVATE';
}
export interface EvidenceCommandRecord {
  readonly seq: number;
  readonly op: (typeof EVIDENCE_COMMAND_OPS)[number];
  readonly argvDigest: string;
  readonly resultStatus: 'RESOLVED' | 'UNRESOLVED';
}
export interface ReferenceProbeEvidenceManifest {
  readonly schema: typeof EVIDENCE_MANIFEST_SCHEMA;
  readonly evidenceClass: EvidenceClass;
  readonly productMeasuredEvidence: false;
  readonly executionPermission: 'NOT_GRANTED';
  readonly humanFinalReview: 'PENDING';
  readonly identity: {
    readonly headSha: string | null;
    readonly policySha256: string | null;
    readonly authorizationDigest: string | null;
    readonly nonceDigest: string | null;
    readonly eimV2Digest: string | null;
    readonly guestAgentDigest: string | null;
    // The authorized runtime pin (the authorization's nodeArchiveSha256), the observed archive bytes' SHA-256 and how
    // the archive was checked: APPROVED_PIN (offline pin check against NODE_RUNTIME_PIN) or SYNTHETIC_TEST_PIN (TEST:
    // the declared synthetic archive digest, as the TEST gate does).
    readonly nodeRuntimeSha256: string | null;
    readonly archiveSha256: string | null;
    readonly archivePinMode: 'APPROVED_PIN' | 'SYNTHETIC_TEST_PIN' | 'NOT_CHECKED';
    readonly probeRunId: string | null;
    readonly stagingTrialId: string | null;
    readonly trialSlot: typeof TRIAL_SLOT;
    readonly goldenDigest: string | null;
    readonly humanGateDigest: string | null;
  };
  readonly environment: {
    readonly hostOs: 'darwin' | 'linux' | 'unknown';
    readonly hostArch: 'arm64' | 'x64' | 'unknown';
    readonly nodeVersionDigest: string | null;
    readonly limaVersionDigest: string | null;
    readonly hostClockSource: 'VIRTUAL_TEST_CLOCK' | 'HOST_CLOCK' | 'ABSENT';
    readonly clockUncertaintyMs: number | null;
    readonly factSource: 'PORT_REPORTED';
  };
  readonly timing: {
    readonly registeredWallEpochMs: number | null;
    readonly startedMonotonicMs: number | null;
    readonly endedMonotonicMs: number | null;
    readonly softAtMs: number | null;
    readonly hardAtMs: number | null;
  };
  readonly commands: readonly EvidenceCommandRecord[];
  readonly outcome: {
    readonly result: (typeof EVIDENCE_RESULTS)[number];
    readonly stage: (typeof EVIDENCE_STAGES)[number];
    readonly rules: readonly string[];
    readonly staging: (typeof EVIDENCE_STAGING)[number];
    readonly closed: 'CLOSED' | 'NOT_CLOSED' | 'NONE';
    readonly finalState: string | null;
    readonly fence: { readonly state: 'SEALED' | 'OPEN' | 'NONE'; readonly reason: (typeof EVIDENCE_FENCE_REASONS)[number]; readonly commandsAfterSeal: number | null };
    readonly cancellation: readonly (typeof EVIDENCE_CANCELLATIONS)[number][];
    readonly recovery: 'NONE' | 'OPERATOR_REQUIRED';
    readonly processState: (typeof EVIDENCE_PROCESS_STATES)[number];
    readonly ownership: (typeof EVIDENCE_OWNERSHIP)[number];
  };
  readonly artifacts: readonly EvidenceArtifactRecord[];
  readonly collection: { readonly failures: readonly EvidenceArtifactRole[] };
  readonly integrity: { readonly manifestDigest: string };
}

// --- Authorization facts (read from the envelope bytes; nothing is verified here) ----------------------------------
export interface AuthorizationFacts {
  readonly authorizationDigest: string;
  readonly nonce: string;
  readonly nonceDigest: string;
  readonly auditedCommitSha: unknown;
  readonly integrityManifestDigest: unknown;
  readonly guestAgentDigest: unknown;
  readonly nodeArchiveSha256: unknown;
  readonly probeRunId: unknown;
  readonly stagingTrialId: unknown;
  readonly executionVmName: unknown;
  readonly executionTrialIndex: unknown;
  readonly maxTrials: unknown;
  readonly maxVms: unknown;
  readonly operation: unknown;
  readonly draftCell: unknown;
  readonly draftScenarioId: unknown;
  readonly draftTrialNumber: unknown;
}
// Parses the canonical envelope and computes the digest the gate computes (sha256 of the v2 domain separator and the
// canonical payload). No signature is checked: that belongs to the gate (reference-probe-gate.ts) and its anchors.
export function readAuthorizationFacts(envelopeBytes: unknown): AuthorizationFacts | undefined {
  if (!(envelopeBytes instanceof Uint8Array) || envelopeBytes.length === 0 || envelopeBytes.length > 64 * 1024) return undefined;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(envelopeBytes);
  } catch {
    return undefined;
  }
  if (!text.endsWith('\n')) return undefined;
  let env: unknown;
  try {
    env = JSON.parse(text.slice(0, -1));
  } catch {
    return undefined;
  }
  if (!isPlainDataRecord(env) || canonicalJson(env) !== text.slice(0, -1) || Object.keys(env).sort().join(',') !== 'format,keyId,payload,signatureBase64') return undefined;
  const payload = env.payload;
  if (!isPlainDataRecord(payload) || env.format !== AUTHORIZATION_V2_FORMAT) return undefined;
  const canonical = canonicalJson(payload);
  if (canonical === undefined || typeof payload.nonce !== 'string' || !NONCE.test(payload.nonce)) return undefined;
  const execution = isPlainDataRecord(payload.execution) ? payload.execution : {};
  const runtime = isPlainDataRecord(payload.runtime) ? payload.runtime : {};
  const limits = isPlainDataRecord(payload.limits) ? payload.limits : {};
  const draft = isPlainDataRecord(payload.draft) ? payload.draft : {};
  return Object.freeze({
    authorizationDigest: `sha256:${sha256Hex(`${AUTHORIZATION_V2_FORMAT}\n${canonical}`)}`,
    nonce: payload.nonce,
    nonceDigest: `sha256:${sha256Hex(payload.nonce)}`,
    auditedCommitSha: payload.auditedCommitSha,
    integrityManifestDigest: payload.integrityManifestDigest,
    guestAgentDigest: payload.guestAgentDigest,
    nodeArchiveSha256: runtime.nodeArchiveSha256,
    probeRunId: execution.probeRunId,
    stagingTrialId: execution.stagingTrialId,
    executionVmName: execution.executionVmName,
    executionTrialIndex: execution.executionTrialIndex,
    maxTrials: limits.maxTrials,
    maxVms: limits.maxVms,
    operation: payload.operation,
    draftCell: draft.cell,
    draftScenarioId: draft.scenarioId,
    draftTrialNumber: draft.trialNumber,
  });
}

// --- Commands (from the run's ownership journal; only the digest of the argument vector is kept) --------------------
export function classifyCommandOp(command: string): (typeof EVIDENCE_COMMAND_OPS)[number] {
  const op = command.split(' ')[1];
  const name = `lima-${op ?? ''}`;
  return (EVIDENCE_COMMAND_OPS as readonly string[]).includes(name) && name !== 'lima-' ? (name as (typeof EVIDENCE_COMMAND_OPS)[number]) : 'other';
}
export function commandRecordsFromJournal(journal: Uint8Array | undefined, runId: string | null):
  { readonly ok: true; readonly commands: readonly EvidenceCommandRecord[]; readonly unresolved: number } | { readonly ok: false; readonly rule: string } {
  if (journal === undefined || runId === null) return { ok: true, commands: Object.freeze([]), unresolved: 0 };
  const replay = replayOwnershipJournal(new TextDecoder().decode(journal), runId);
  if (!replay.ok) return { ok: false, rule: replay.rule };
  const commands = replay.records.map((r, i) => Object.freeze({ seq: i, op: classifyCommandOp(r.command), argvDigest: `sha256:${sha256Hex(r.command)}`, resultStatus: r.resolved ? 'RESOLVED' as const : 'UNRESOLVED' as const }));
  return { ok: true, commands: Object.freeze(commands), unresolved: replay.unresolved.length };
}

// --- Schema ---------------------------------------------------------------------------------------------------------
const keysAre = (v: unknown, keys: string) => isPlainDataRecord(v) && Object.keys(v).sort().join(',') === keys;
const nullOr = (v: unknown, ok: (x: unknown) => boolean) => v === null || ok(v);
const str = (re: RegExp) => (v: unknown) => typeof v === 'string' && re.test(v);
const oneOf = (list: readonly string[]) => (v: unknown) => typeof v === 'string' && list.includes(v);
const nonNeg = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const anyInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v);

// Returns the schema violations of a manifest (empty = the closed schema holds). The digest is not checked here.
export function evidenceManifestSchemaRules(m: unknown): readonly string[] {
  const out: string[] = [];
  const need = (cond: boolean, rule: string) => { if (!cond) out.push(rule); };
  if (!keysAre(m, 'artifacts,collection,commands,environment,evidenceClass,executionPermission,humanFinalReview,identity,integrity,outcome,productMeasuredEvidence,schema,timing'))
    return Object.freeze(['manifest_fields_not_closed']);
  type Rec = Record<string, unknown>;
  const x = m as { schema: unknown; evidenceClass: unknown; productMeasuredEvidence: unknown; executionPermission: unknown; humanFinalReview: unknown; identity: Rec; environment: Rec;
    timing: Rec; commands: unknown; outcome: Rec; artifacts: unknown; collection: Rec; integrity: Rec };
  need(x.schema === EVIDENCE_MANIFEST_SCHEMA, 'schema_unknown');
  need(oneOf(EVIDENCE_CLASSES)(x.evidenceClass), 'evidence_class_invalid');
  need(x.productMeasuredEvidence === false, 'product_measured_evidence_not_false');
  need(x.executionPermission === 'NOT_GRANTED', 'execution_permission_not_not_granted');
  need(x.humanFinalReview === 'PENDING', 'human_final_review_not_pending');
  const id = x.identity;
  if (!keysAre(id, 'archivePinMode,archiveSha256,authorizationDigest,eimV2Digest,goldenDigest,guestAgentDigest,headSha,humanGateDigest,nodeRuntimeSha256,nonceDigest,policySha256,probeRunId,stagingTrialId,trialSlot')) out.push('identity_fields_not_closed');
  else {
    need(nullOr(id.headSha, str(HEX40)), 'identity_head_sha_invalid');
    need(nullOr(id.policySha256, str(HEX64)), 'identity_policy_sha256_invalid');
    for (const k of ['authorizationDigest', 'nonceDigest', 'guestAgentDigest', 'goldenDigest', 'humanGateDigest']) need(nullOr(id[k], str(DIGEST)), `identity_${k}_invalid`);
    need(nullOr(id.eimV2Digest, str(EIM_V2)), 'identity_eim_v2_digest_invalid');
    need(nullOr(id.nodeRuntimeSha256, str(HEX64)) && nullOr(id.archiveSha256, str(HEX64)), 'identity_node_runtime_sha256_invalid');
    need(oneOf(['APPROVED_PIN', 'SYNTHETIC_TEST_PIN', 'NOT_CHECKED'])(id.archivePinMode), 'identity_archive_pin_mode_invalid');
    need(nullOr(id.probeRunId, str(RUN_ID)), 'identity_probe_run_id_invalid');
    need(nullOr(id.stagingTrialId, str(TRIAL_ID)), 'identity_staging_trial_id_invalid');
    need(canonicalJson(id.trialSlot) === canonicalJson(TRIAL_SLOT), 'identity_trial_slot_not_probe_slot');
  }
  const env = x.environment;
  if (!keysAre(env, 'clockUncertaintyMs,factSource,hostArch,hostClockSource,hostOs,limaVersionDigest,nodeVersionDigest')) out.push('environment_fields_not_closed');
  else {
    need(oneOf(['darwin', 'linux', 'unknown'])(env.hostOs), 'environment_host_os_invalid');
    need(oneOf(['arm64', 'x64', 'unknown'])(env.hostArch), 'environment_host_arch_invalid');
    need(nullOr(env.nodeVersionDigest, str(DIGEST)) && nullOr(env.limaVersionDigest, str(DIGEST)), 'environment_digest_invalid');
    need(oneOf(['VIRTUAL_TEST_CLOCK', 'HOST_CLOCK', 'ABSENT'])(env.hostClockSource), 'environment_clock_source_invalid');
    need(nullOr(env.clockUncertaintyMs, nonNeg), 'environment_uncertainty_invalid');
    need(env.factSource === 'PORT_REPORTED', 'environment_fact_source_invalid');
  }
  const tm = x.timing;
  if (!keysAre(tm, 'endedMonotonicMs,hardAtMs,registeredWallEpochMs,softAtMs,startedMonotonicMs')) out.push('timing_fields_not_closed');
  else for (const k of Object.keys(tm)) need(nullOr(tm[k], anyInt), `timing_${k}_invalid`);
  if (!Array.isArray(x.commands)) out.push('commands_not_array');
  else x.commands.forEach((c: unknown, i: number) => {
    const ok = keysAre(c, 'argvDigest,op,resultStatus,seq') && (c as { seq: unknown }).seq === i && oneOf(EVIDENCE_COMMAND_OPS)((c as { op: unknown }).op) &&
      str(DIGEST)((c as { argvDigest: unknown }).argvDigest) && oneOf(['RESOLVED', 'UNRESOLVED'])((c as { resultStatus: unknown }).resultStatus);
    need(ok, `command_${i}_invalid`);
  });
  const o = x.outcome;
  if (!keysAre(o, 'cancellation,closed,fence,finalState,ownership,processState,recovery,result,rules,stage,staging')) out.push('outcome_fields_not_closed');
  else {
    need(oneOf(EVIDENCE_RESULTS)(o.result), 'outcome_result_invalid');
    need(oneOf(EVIDENCE_STAGES)(o.stage), 'outcome_stage_invalid');
    need(Array.isArray(o.rules) && (o.rules as unknown[]).length <= 64 && (o.rules as unknown[]).every(str(RULE)), 'outcome_rules_invalid');
    need(oneOf(EVIDENCE_STAGING)(o.staging), 'outcome_staging_invalid');
    need(oneOf(['CLOSED', 'NOT_CLOSED', 'NONE'])(o.closed), 'outcome_closed_invalid');
    need(nullOr(o.finalState, str(STATE)), 'outcome_final_state_invalid');
    const f = o.fence as unknown;
    need(keysAre(f, 'commandsAfterSeal,reason,state') && oneOf(['SEALED', 'OPEN', 'NONE'])((f as Record<string, unknown>).state) &&
      oneOf(EVIDENCE_FENCE_REASONS)((f as Record<string, unknown>).reason) && nullOr((f as Record<string, unknown>).commandsAfterSeal, nonNeg), 'outcome_fence_invalid');
    need(Array.isArray(o.cancellation) && (o.cancellation as unknown[]).every(oneOf(EVIDENCE_CANCELLATIONS)) && new Set(o.cancellation as unknown[]).size === (o.cancellation as unknown[]).length, 'outcome_cancellation_invalid');
    need(oneOf(['NONE', 'OPERATOR_REQUIRED'])(o.recovery), 'outcome_recovery_invalid');
    need(oneOf(EVIDENCE_PROCESS_STATES)(o.processState), 'outcome_process_state_invalid');
    need(oneOf(EVIDENCE_OWNERSHIP)(o.ownership), 'outcome_ownership_invalid');
    // HD-0035-A1: an execution error never claims a stopped process, a confirmed ownership, a closed run or no recovery.
    if (o.result === 'EXECUTION_ERROR')
      need(o.processState === 'UNKNOWN' && o.ownership === 'UNCONFIRMED' && o.recovery === 'OPERATOR_REQUIRED' && o.closed !== 'CLOSED' && o.staging !== 'REMOVED',
        'outcome_execution_error_inconsistent');
  }
  if (!Array.isArray(x.artifacts) || x.artifacts.length !== EVIDENCE_ARTIFACT_ROLES.length) out.push('artifacts_not_closed');
  else x.artifacts.forEach((a: unknown, i: number) => {
    const r = a as Record<string, unknown>;
    const collected = r?.status === 'COLLECTED';
    const ok = keysAre(a, 'bytes,location,role,sha256,status') && r.role === EVIDENCE_ARTIFACT_ROLES[i] && oneOf(EVIDENCE_ARTIFACT_STATUSES)(r.status) && r.location === 'PRIVATE' &&
      (collected ? str(HEX64)(r.sha256) && nonNeg(r.bytes) : r.sha256 === null && r.bytes === null);
    need(ok, `artifact_${String(EVIDENCE_ARTIFACT_ROLES[i])}_invalid`);
  });
  const c = x.collection;
  need(keysAre(c, 'failures') && Array.isArray(c.failures) && (c.failures as unknown[]).every(oneOf(EVIDENCE_ARTIFACT_ROLES)), 'collection_invalid');
  need(keysAre(x.integrity, 'manifestDigest') && str(DIGEST)(x.integrity.manifestDigest), 'integrity_invalid');
  return Object.freeze([...new Set(out)]);
}

// The digest of the canonical manifest without its integrity field.
export function evidenceManifestDigest(m: unknown): string | undefined {
  if (!isPlainDataRecord(m)) return undefined;
  const { integrity: _ignored, ...rest } = m;
  const text = canonicalEvidenceJson(rest);
  return text === undefined ? undefined : `sha256:${sha256Hex(text)}`;
}

// --- Builder --------------------------------------------------------------------------------------------------------
export interface EvidenceArtifactInput {
  readonly role: EvidenceArtifactRole;
  // The bytes when collected; otherwise the reason (a failure is never a pass).
  readonly bytes?: Uint8Array;
  readonly failure?: 'MISSING' | 'UNREADABLE' | 'LOCKED' | 'NOT_APPLICABLE';
}
export interface EvidenceManifestInput {
  readonly evidenceClass: EvidenceClass;
  readonly identity: Omit<ReferenceProbeEvidenceManifest['identity'], 'trialSlot' | 'authorizationDigest' | 'nonceDigest'>;
  readonly environment: Omit<ReferenceProbeEvidenceManifest['environment'], 'factSource'>;
  readonly timing: ReferenceProbeEvidenceManifest['timing'];
  readonly outcome: Omit<ReferenceProbeEvidenceManifest['outcome'], 'ownership'>;
  readonly artifacts: readonly EvidenceArtifactInput[];
}
export type EvidenceManifestBuild =
  | { readonly ok: true; readonly manifest: ReferenceProbeEvidenceManifest }
  | { readonly ok: false; readonly rules: readonly string[] };

// Builds and seals a manifest. The authorization and nonce digests are derived from the authorization artifact bytes
// (never declared by the caller); the commands and the ownership state from the journal artifact bytes.
export function buildReferenceProbeEvidenceManifest(input: EvidenceManifestInput): EvidenceManifestBuild {
  const byRole = new Map<string, EvidenceArtifactInput>();
  for (const a of input.artifacts ?? []) {
    if (byRole.has(a.role)) return { ok: false, rules: Object.freeze(['artifact_role_duplicated']) };
    byRole.set(a.role, a);
  }
  const failures: EvidenceArtifactRole[] = [];
  const artifacts: EvidenceArtifactRecord[] = EVIDENCE_ARTIFACT_ROLES.map((role) => {
    const a = byRole.get(role);
    if (a?.bytes instanceof Uint8Array && a.failure === undefined)
      return Object.freeze({ role, status: 'COLLECTED' as const, sha256: sha256Hex(a.bytes), bytes: a.bytes.length, location: 'PRIVATE' as const });
    const status = a?.failure ?? 'MISSING';
    if (status !== 'NOT_APPLICABLE') failures.push(role);
    return Object.freeze({ role, status, sha256: null, bytes: null, location: 'PRIVATE' as const });
  });
  const bytesOf = (role: EvidenceArtifactRole) => { const a = byRole.get(role); return a?.bytes instanceof Uint8Array && a.failure === undefined ? a.bytes : undefined; };
  const auth = readAuthorizationFacts(bytesOf('authorization'));
  const runId = typeof input.identity?.probeRunId === 'string' ? input.identity.probeRunId : null;
  const cmd = commandRecordsFromJournal(bytesOf('journal'), runId);
  // A journal that was expected but not collected leaves the ownership unconfirmed (never NONE_RECORDED).
  const journalExpectedButAbsent = bytesOf('journal') === undefined && byRole.get('journal')?.failure !== 'NOT_APPLICABLE';
  // HD-0035-A1: after an execution error the ownership is never confirmed, whatever the journal shows.
  const executionError = input.outcome?.result === 'EXECUTION_ERROR';
  const ownership = !cmd.ok || journalExpectedButAbsent || executionError ? 'UNCONFIRMED' as const : cmd.unresolved > 0 ? 'UNCONFIRMED' as const : cmd.commands.length === 0 ? 'NONE_RECORDED' as const : 'ALL_RESOLVED_PER_JOURNAL' as const;
  const body = {
    schema: EVIDENCE_MANIFEST_SCHEMA,
    evidenceClass: input.evidenceClass,
    productMeasuredEvidence: false as const,
    executionPermission: 'NOT_GRANTED' as const,
    humanFinalReview: 'PENDING' as const,
    identity: { ...input.identity, authorizationDigest: auth?.authorizationDigest ?? null, nonceDigest: auth?.nonceDigest ?? null, trialSlot: { ...TRIAL_SLOT } },
    environment: { ...input.environment, factSource: 'PORT_REPORTED' as const },
    timing: { ...input.timing },
    commands: cmd.ok ? cmd.commands.map((c) => ({ ...c })) : [],
    outcome: { ...input.outcome, rules: [...(input.outcome?.rules ?? [])], cancellation: [...(input.outcome?.cancellation ?? [])], fence: { ...input.outcome?.fence }, ownership },
    artifacts: artifacts.map((a) => ({ ...a })),
    collection: { failures },
  };
  const digest = evidenceManifestDigest(body);
  if (digest === undefined) return { ok: false, rules: Object.freeze(['manifest_not_canonical']) };
  const manifest = { ...body, integrity: { manifestDigest: digest } };
  const rules = evidenceManifestSchemaRules(manifest);
  if (rules.length > 0) return { ok: false, rules };
  return { ok: true, manifest: deepFreeze(manifest) as ReferenceProbeEvidenceManifest };
}

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}

// --- Review summary (allowlist) ---------------------------------------------------------------------------------------
export interface ReferenceProbeEvidenceSummary {
  readonly schema: typeof EVIDENCE_SUMMARY_SCHEMA;
  readonly evidenceClass: EvidenceClass;
  readonly productMeasuredEvidence: false;
  readonly manifestDigest: string;
  readonly identityDigests: { readonly headSha: string | null; readonly policySha256: string | null; readonly authorizationDigest: string | null; readonly eimV2Digest: string | null; readonly nodeRuntimeSha256: string | null };
  readonly outcome: { readonly result: string; readonly stage: string; readonly closed: string; readonly recovery: string; readonly processState: string; readonly ownership: string; readonly fence: string };
  readonly artifacts: readonly { readonly role: string; readonly status: string; readonly sha256: string | null }[];
}
// Only these fields are copied; nothing else of the manifest (no run id, trial id, nonce digest, rule, command, timing
// or environment) reaches the summary.
export function referenceProbeEvidenceSummary(m: ReferenceProbeEvidenceManifest): ReferenceProbeEvidenceSummary | undefined {
  if (evidenceManifestSchemaRules(m).length > 0 || evidenceManifestDigest(m) !== m.integrity.manifestDigest) return undefined;
  return deepFreeze({
    schema: EVIDENCE_SUMMARY_SCHEMA,
    evidenceClass: m.evidenceClass,
    productMeasuredEvidence: false as const,
    manifestDigest: m.integrity.manifestDigest,
    identityDigests: { headSha: m.identity.headSha, policySha256: m.identity.policySha256, authorizationDigest: m.identity.authorizationDigest, eimV2Digest: m.identity.eimV2Digest, nodeRuntimeSha256: m.identity.nodeRuntimeSha256 },
    outcome: { result: m.outcome.result, stage: m.outcome.stage, closed: m.outcome.closed, recovery: m.outcome.recovery, processState: m.outcome.processState, ownership: m.outcome.ownership, fence: m.outcome.fence.state },
    artifacts: m.artifacts.map((a) => ({ role: a.role, status: a.status, sha256: a.sha256 })),
  });
}
