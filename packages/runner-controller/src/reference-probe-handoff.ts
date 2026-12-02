// HD-0036-B2-P3-B (WP_D_PRODUCTION_BINDING_B2_P3B_CODE_ONLY): the Handoff contract between the Watchdog (W) and the Runner
// (R) of one Reference Probe run. Pure: records are built from and checked against plain data; nothing is read, written,
// created, synced or sent here. No issuer, no root binding and no OS durability is connected (HANDOFF_ISSUER_BOUND false,
// HANDOFF_ROOT_BINDING_BOUND false): a record that verifies here is consistent text, not an authentic, rooted or durable one.
//
// Three records per run, each in its own fixed file name under the run's handoff directory, each written once:
//   01-watch-started.json   seq 1   W recorded WATCH_STARTED of this run (prev GENESIS)
//   02-start-decision.json  seq 2   the run's ONE exclusive start decision slot (prev = digest of 01):
//                                   decision START_GRANT              W observed the Runner's registration claim and grants
//                                                                     a single start (eligibility, not a start)
//                                   decision BEFORE_START_GRANT_GATE  W decided the Human Gate before any grant
//                                   The two are values of one slot: a run has at most one 02, so a grant and a gate before
//                                   the grant can never both exist; once decided it is never changed, overwritten or
//                                   reissued. The logical exclusivity is this contract; that a file system creates the slot
//                                   exclusively and durably, also under concurrent writers, is NOT_PROVEN (P3-C and later).
//   99-human-gate.json      seq 3   an additional Human Gate record after the decision (prev = digest of 02); its phase is
//                                   AFTER_START_GRANT when 02 granted (that does NOT mean the Runner started) and
//                                   BEFORE_START_GRANT when 02 is the gate
// Common fields: schema, version, seq, runId, nonceDigest, authorizationDigest, bootSessionId, watchdogSession,
// handoffRootIdentity, runDirectoryIdentity, prev, digest (sha256 over the canonical JSON without digest). Every record is
// canonical JSON (keys in sorted order) with one final newline, at most MAX_HANDOFF_RECORD_BYTES, a closed key set and
// closed value forms. A correct digest is integrity against accidental change only: anyone who can write the directory
// can write a consistent set (authenticity NOT_PROVEN).
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';

export const HANDOFF_ISSUER_BOUND = false as const;
export const HANDOFF_ROOT_BINDING_BOUND = false as const;
export const HANDOFF_VERSION = 1 as const;
export const MAX_HANDOFF_RECORD_BYTES = 4 * 1024;
export const HANDOFF_SCHEMAS = Object.freeze({
  WATCH_STARTED: 'phantom-repro/reference-probe-handoff-watch-started',
  START_DECISION: 'phantom-repro/reference-probe-handoff-start-decision',
  HUMAN_GATE: 'phantom-repro/reference-probe-handoff-human-gate',
} as const);
export type HandoffKind = keyof typeof HANDOFF_SCHEMAS;
export const HANDOFF_FILE_NAMES = Object.freeze({ WATCH_STARTED: '01-watch-started.json', START_DECISION: '02-start-decision.json', HUMAN_GATE: '99-human-gate.json' } as const);
export const HANDOFF_SEQ = Object.freeze({ WATCH_STARTED: 1, START_DECISION: 2, HUMAN_GATE: 3 } as const);
export const START_DECISIONS = Object.freeze(['START_GRANT', 'BEFORE_START_GRANT_GATE'] as const);
export type StartDecision = (typeof START_DECISIONS)[number];
export const HUMAN_GATE_PHASES = Object.freeze(['BEFORE_START_GRANT', 'AFTER_START_GRANT'] as const);
export const GATE_PERSISTENCE_VALUES = Object.freeze(['GATE_PERSISTED_PER_PORT', 'GATE_PERSIST_FAILED', 'NOT_RECORDABLE', 'GATE_PERSIST_REFUSED'] as const);
export const GENESIS = 'GENESIS' as const;
export const NOT_RECORDED = 'NOT_RECORDED' as const;

export interface HandoffIdentity { readonly dev: number; readonly ino: number }
export interface HandoffBinding {
  readonly runId: string;
  readonly nonceDigest: string;
  readonly authorizationDigest: string;
  readonly bootSessionId: string;
  readonly watchdogSession: string;
  readonly handoffRootIdentity: HandoffIdentity;
  readonly runDirectoryIdentity: HandoffIdentity;
}
export interface WatchStartedFields { readonly lifecycleIdentity: HandoffIdentity; readonly watchStartedDigest: string; readonly watchStartedReceiptDigest: string }
// The registration the Watchdog observed: the Runner's claim, never a verified registration.
export interface ObservedRegistration { readonly source: 'RUNNER_REGISTRY_CLAIM' | 'NONE'; readonly claimDigest: string; readonly trust: 'RUNNER_CLAIM_NOT_VERIFIED' | 'NOT_OBSERVED' }
export interface StartDecisionFields { readonly decision: StartDecision; readonly observedRegistration: ObservedRegistration; readonly grant: 'SINGLE_START' | 'NONE'; readonly gateReasons: readonly string[] }
export interface HumanGateFields {
  readonly phase: (typeof HUMAN_GATE_PHASES)[number];
  readonly reasons: readonly string[];
  readonly lifecycleGateDigest: string;
  readonly gatePersistence: (typeof GATE_PERSISTENCE_VALUES)[number];
}
export type HandoffRecord = HandoffBinding & {
  readonly schema: string; readonly version: typeof HANDOFF_VERSION; readonly seq: number; readonly prev: string; readonly digest: string;
} & Partial<WatchStartedFields & StartDecisionFields & HumanGateFields>;
export interface HandoffFile { readonly name: string; readonly text: string }

const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const SESSION = /^[0-9a-f]{32}$/;
const BOOT = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const REASON = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;
const COMMON_KEYS = ['authorizationDigest', 'bootSessionId', 'digest', 'handoffRootIdentity', 'nonceDigest', 'prev', 'runDirectoryIdentity', 'runId', 'schema', 'seq', 'version', 'watchdogSession'];
const KIND_KEYS: Readonly<Record<HandoffKind, readonly string[]>> = Object.freeze({
  WATCH_STARTED: ['lifecycleIdentity', 'watchStartedDigest', 'watchStartedReceiptDigest'],
  START_DECISION: ['decision', 'gateReasons', 'grant', 'observedRegistration'],
  HUMAN_GATE: ['gatePersistence', 'lifecycleGateDigest', 'phase', 'reasons'],
});
const keysOf = (kind: HandoffKind) => [...COMMON_KEYS, ...KIND_KEYS[kind]].sort().join(',');
const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const digestOf = (body: Record<string, unknown>) => `sha256:${sha256Hex(canonicalJson(body) as string)}`;
const identityValid = (v: unknown): v is HandoffIdentity => isPlainDataRecord(v) && Object.keys(v).sort().join(',') === 'dev,ino' &&
  typeof v.dev === 'number' && Number.isSafeInteger(v.dev) && v.dev >= 0 && typeof v.ino === 'number' && Number.isSafeInteger(v.ino) && v.ino > 0;
const sameIdentity = (a: HandoffIdentity, b: HandoffIdentity) => a.dev === b.dev && a.ino === b.ino;
const reasonsValid = (r: unknown, min: number) => Array.isArray(r) && r.length >= min && r.length <= 32 && r.every((x) => typeof x === 'string' && REASON.test(x)) &&
  JSON.stringify(r) === JSON.stringify([...new Set(r as string[])].sort());

export function handoffBindingRules(b: unknown): readonly string[] {
  const out: string[] = [];
  const v = (isPlainDataRecord(b) ? b : {}) as Record<string, unknown>;
  if (typeof v.runId !== 'string' || !RUN_ID.test(v.runId)) out.push('binding_run_id_invalid');
  if (typeof v.nonceDigest !== 'string' || !DIGEST.test(v.nonceDigest)) out.push('binding_nonce_digest_invalid');
  if (typeof v.authorizationDigest !== 'string' || !DIGEST.test(v.authorizationDigest)) out.push('binding_authorization_digest_invalid');
  if (typeof v.bootSessionId !== 'string' || !BOOT.test(v.bootSessionId)) out.push('binding_boot_session_invalid');
  if (typeof v.watchdogSession !== 'string' || !SESSION.test(v.watchdogSession)) out.push('binding_watchdog_session_invalid');
  if (!identityValid(v.handoffRootIdentity)) out.push('binding_handoff_root_identity_invalid');
  if (!identityValid(v.runDirectoryIdentity)) out.push('binding_run_directory_identity_invalid');
  return Object.freeze(out);
}

// The kind-specific form (closed values; the decision decides which values the other fields may take).
function kindRules(kind: HandoffKind, r: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (kind === 'WATCH_STARTED') {
    if (!identityValid(r.lifecycleIdentity)) out.push('watch_started_lifecycle_identity_invalid');
    if (typeof r.watchStartedDigest !== 'string' || !DIGEST.test(r.watchStartedDigest)) out.push('watch_started_digest_invalid');
    if (typeof r.watchStartedReceiptDigest !== 'string' || !DIGEST.test(r.watchStartedReceiptDigest)) out.push('watch_started_receipt_digest_invalid');
  } else if (kind === 'START_DECISION') {
    const o = r.observedRegistration;
    const obsOk = isPlainDataRecord(o) && Object.keys(o).sort().join(',') === 'claimDigest,source,trust';
    if (r.decision === 'START_GRANT') {
      if (!obsOk || o.source !== 'RUNNER_REGISTRY_CLAIM' || o.trust !== 'RUNNER_CLAIM_NOT_VERIFIED' || typeof o.claimDigest !== 'string' || !DIGEST.test(o.claimDigest)) out.push('start_grant_observed_registration_invalid');
      if (r.grant !== 'SINGLE_START') out.push('start_grant_grant_invalid');
      if (!reasonsValid(r.gateReasons, 0) || (r.gateReasons as unknown[]).length !== 0) out.push('start_grant_has_gate_reasons');
    } else if (r.decision === 'BEFORE_START_GRANT_GATE') {
      // A gate decision names its reasons and grants nothing; an observed claim may or may not exist.
      const claimOk = obsOk && ((o.source === 'NONE' && o.trust === 'NOT_OBSERVED' && o.claimDigest === NOT_RECORDED) ||
        (o.source === 'RUNNER_REGISTRY_CLAIM' && o.trust === 'RUNNER_CLAIM_NOT_VERIFIED' && typeof o.claimDigest === 'string' && DIGEST.test(o.claimDigest)));
      if (!claimOk) out.push('gate_decision_observed_registration_invalid');
      if (r.grant !== 'NONE') out.push('gate_decision_grants');
      if (!reasonsValid(r.gateReasons, 1)) out.push('gate_decision_reasons_invalid');
    } else out.push('start_decision_value_invalid');
  } else {
    if (!(HUMAN_GATE_PHASES as readonly unknown[]).includes(r.phase)) out.push('human_gate_phase_invalid');
    if (!reasonsValid(r.reasons, 1)) out.push('human_gate_reasons_invalid');
    if (!(r.lifecycleGateDigest === NOT_RECORDED || (typeof r.lifecycleGateDigest === 'string' && DIGEST.test(r.lifecycleGateDigest)))) out.push('human_gate_lifecycle_digest_invalid');
    if (!(GATE_PERSISTENCE_VALUES as readonly unknown[]).includes(r.gatePersistence)) out.push('human_gate_persistence_invalid');
    // A lifecycle gate digest exists only for a gate persisted per port.
    if ((r.gatePersistence === 'GATE_PERSISTED_PER_PORT') !== (r.lifecycleGateDigest !== NOT_RECORDED)) out.push('human_gate_persistence_inconsistent');
  }
  return out;
}

// HD-0036-B2-P3-B-A2: a kind is one of the three own keys (never an inherited name such as constructor, toString or
// __proto__); any other input is refused without an exception.
export function isHandoffKind(kind: unknown): kind is HandoffKind {
  return typeof kind === 'string' && Object.hasOwn(HANDOFF_SCHEMAS, kind) && Object.hasOwn(KIND_KEYS, kind) && Object.hasOwn(HANDOFF_SEQ, kind);
}

// Builds one record (data only). undefined: a field outside the contract or a kind outside the three.
export function buildHandoffRecord(kind: HandoffKind, binding: HandoffBinding, fields: WatchStartedFields | StartDecisionFields | HumanGateFields, prev: string): HandoffFile | undefined {
  if (!isHandoffKind(kind) || handoffBindingRules(binding).length > 0 || !isPlainDataRecord(fields)) return undefined;
  const body: Record<string, unknown> = {
    schema: HANDOFF_SCHEMAS[kind], version: HANDOFF_VERSION, seq: HANDOFF_SEQ[kind], runId: binding.runId, nonceDigest: binding.nonceDigest, authorizationDigest: binding.authorizationDigest,
    bootSessionId: binding.bootSessionId, watchdogSession: binding.watchdogSession, handoffRootIdentity: { ...binding.handoffRootIdentity }, runDirectoryIdentity: { ...binding.runDirectoryIdentity },
    prev, ...fields,
  };
  if (Object.keys(body).sort().join(',') !== keysOf(kind).split(',').filter((k) => k !== 'digest').join(',')) return undefined;
  if (kind === 'WATCH_STARTED' ? prev !== GENESIS : !DIGEST.test(prev)) return undefined;
  if (kindRules(kind, body).length > 0) return undefined;
  const text = canonicalJson({ ...body, digest: digestOf(body) });
  if (text === undefined || new TextEncoder().encode(`${text}\n`).length > MAX_HANDOFF_RECORD_BYTES) return undefined;
  return Object.freeze({ name: HANDOFF_FILE_NAMES[kind], text: `${text}\n` });
}

// Parses one record text of a known kind (form only; bindings and the chain are the set's).
export function parseHandoffRecord(kind: HandoffKind, text: unknown): { readonly ok: true; readonly record: HandoffRecord } | { readonly ok: false; readonly rule: string } {
  const bad = (rule: string) => Object.freeze({ ok: false as const, rule });
  if (!isHandoffKind(kind)) return bad('handoff_kind_unknown');
  if (typeof text !== 'string') return bad('handoff_text_invalid');
  if (new TextEncoder().encode(text).length > MAX_HANDOFF_RECORD_BYTES) return bad('handoff_record_too_large');
  if (!text.endsWith('\n') || text.indexOf('\n') !== text.length - 1) return bad('handoff_record_torn');
  let r: unknown;
  try { r = JSON.parse(text.slice(0, -1)); } catch { return bad('handoff_record_torn'); }
  if (!isPlainDataRecord(r) || canonicalJson(r) !== text.slice(0, -1)) return bad('handoff_record_not_canonical');
  if (Object.keys(r).sort().join(',') !== keysOf(kind)) return bad('handoff_record_keys_not_closed');
  if (r.schema !== HANDOFF_SCHEMAS[kind] || r.version !== HANDOFF_VERSION) return bad('handoff_record_schema_unknown');
  if (r.seq !== HANDOFF_SEQ[kind]) return bad('handoff_sequence_invalid');
  if (handoffBindingRules(r).length > 0) return bad('handoff_record_binding_form_invalid');
  if (typeof r.prev !== 'string' || !(r.prev === GENESIS || DIGEST.test(r.prev))) return bad('handoff_prev_invalid');
  const kr = kindRules(kind, r);
  if (kr.length > 0) return bad(kr[0] as string);
  const { digest, ...body } = r;
  if (typeof digest !== 'string' || !DIGEST.test(digest) || digest !== digestOf(body)) return bad('handoff_digest_mismatch');
  return Object.freeze({ ok: true as const, record: r as unknown as HandoffRecord });
}

export const HANDOFF_SET_STATUSES = Object.freeze(['NONE', 'WATCH_STARTED_ONLY', 'START_GRANTED', 'GATED_BEFORE_START_GRANT', 'GATED_AFTER_START_GRANT', 'INVALID'] as const);
export type HandoffSetStatus = (typeof HANDOFF_SET_STATUSES)[number];
export interface HandoffExpectation {
  readonly runId: unknown;
  readonly nonceDigest: unknown;
  readonly authorizationDigest: unknown;
  readonly bootSessionId: unknown;
  // Optional: the identities the verifier itself observed (their binding to a pinned root is not connected here).
  readonly handoffRootIdentity?: unknown;
  readonly runDirectoryIdentity?: unknown;
}
export interface HandoffSetVerification {
  readonly status: HandoffSetStatus;
  readonly rules: readonly string[];
  readonly records: readonly HandoffRecord[];
  readonly decision: StartDecision | 'NONE';
  readonly authenticity: 'NOT_PROVEN';
  readonly issuer: 'NOT_BOUND';
  readonly rootBinding: 'NOT_BOUND';
  readonly durability: 'NOT_PROVEN_ON_REAL_OS';
  readonly exclusivityOnRealFileSystem: 'NOT_PROVEN';
  // HD-0036-B2-P3-B-A2: a set without 99 does not show that no gate was decided (a gate decided after the grant was asked
  // for and before its answer has no 99); START_GRANTED is not a proof of gate absence.
  readonly gateAbsence: 'NOT_PROVEN';
}

// Verifies the files of one run's handoff directory as read by the caller ({name, text}; nothing is read here).
export function verifyHandoffSet(files: unknown, expected: HandoffExpectation): HandoffSetVerification {
  const done = (status: HandoffSetStatus, rules: readonly string[], records: readonly HandoffRecord[] = []): HandoffSetVerification => Object.freeze({
    status, rules: Object.freeze([...new Set(rules)]), records: Object.freeze([...records]),
    decision: status === 'INVALID' ? 'NONE' as const : (records.find((x) => x.seq === 2)?.decision ?? 'NONE') as StartDecision | 'NONE',
    authenticity: 'NOT_PROVEN' as const, issuer: 'NOT_BOUND' as const, rootBinding: 'NOT_BOUND' as const, durability: 'NOT_PROVEN_ON_REAL_OS' as const,
    exclusivityOnRealFileSystem: 'NOT_PROVEN' as const, gateAbsence: 'NOT_PROVEN' as const,
  });
  const invalid = (rules: readonly string[], records: readonly HandoffRecord[] = []) => done('INVALID', rules, records);
  try {
    const e = (isPlainDataRecord(expected) ? expected : {}) as Record<string, unknown>;
    const er: string[] = [];
    if (typeof e.runId !== 'string' || !RUN_ID.test(e.runId)) er.push('expectation_run_id_invalid');
    if (typeof e.nonceDigest !== 'string' || !DIGEST.test(e.nonceDigest)) er.push('expectation_nonce_digest_invalid');
    if (typeof e.authorizationDigest !== 'string' || !DIGEST.test(e.authorizationDigest)) er.push('expectation_authorization_digest_invalid');
    if (typeof e.bootSessionId !== 'string' || !BOOT.test(e.bootSessionId)) er.push('expectation_boot_session_invalid');
    if (e.handoffRootIdentity !== undefined && !identityValid(e.handoffRootIdentity)) er.push('expectation_handoff_root_identity_invalid');
    if (e.runDirectoryIdentity !== undefined && !identityValid(e.runDirectoryIdentity)) er.push('expectation_run_directory_identity_invalid');
    if (er.length > 0) return invalid(er);
    if (!Array.isArray(files) || files.length > 3) return invalid(['handoff_files_invalid']);
    const byName = new Map<string, unknown>();
    for (const f of files as unknown[]) {
      if (!isPlainDataRecord(f) || Object.keys(f).sort().join(',') !== 'name,text' || typeof f.name !== 'string') return invalid(['handoff_files_invalid']);
      if (!(Object.values(HANDOFF_FILE_NAMES) as string[]).includes(f.name)) return invalid(['handoff_file_name_unknown']);
      if (byName.has(f.name)) return invalid(['handoff_record_duplicated']);
      byName.set(f.name, f.text);
    }
    if (byName.size === 0) return done('NONE', []);
    const kinds = (['WATCH_STARTED', 'START_DECISION', 'HUMAN_GATE'] as const).filter((k) => byName.has(HANDOFF_FILE_NAMES[k]));
    // No gap: 01, then 02, then 99.
    const expectedKinds = (['WATCH_STARTED', 'START_DECISION', 'HUMAN_GATE'] as const).slice(0, kinds.length);
    if (kinds.join(',') !== expectedKinds.join(',')) return invalid(['handoff_sequence_gap']);
    const records: HandoffRecord[] = [];
    for (const k of kinds) {
      const p = parseHandoffRecord(k, byName.get(HANDOFF_FILE_NAMES[k]));
      if (!p.ok) return invalid([p.rule], records);
      records.push(p.record);
    }
    // The chain: 01 from GENESIS, each later record names its predecessor's digest.
    for (let i = 0; i < records.length; i += 1) {
      const want = i === 0 ? GENESIS : (records[i - 1] as HandoffRecord).digest;
      if ((records[i] as HandoffRecord).prev !== want) return invalid(['handoff_prev_mismatch'], records);
    }
    // The bindings: this run, nonce, authorization and boot session (another one is a replay); one watchdog session and
    // the same identities in every record (and the verifier's own observation when given).
    const rules: string[] = [];
    const first = records[0] as HandoffRecord;
    for (const r of records) {
      if (r.runId !== e.runId) rules.push('handoff_binding_mismatch:run');
      if (r.nonceDigest !== e.nonceDigest) rules.push('handoff_binding_mismatch:nonce');
      if (r.authorizationDigest !== e.authorizationDigest) rules.push('handoff_binding_mismatch:authorization');
      if (r.bootSessionId !== e.bootSessionId) rules.push('handoff_binding_mismatch:boot_session');
      if (r.watchdogSession !== first.watchdogSession) rules.push('handoff_binding_mismatch:watchdog_session');
      if (!sameIdentity(r.handoffRootIdentity, first.handoffRootIdentity)) rules.push('handoff_binding_mismatch:handoff_root_identity');
      if (!sameIdentity(r.runDirectoryIdentity, first.runDirectoryIdentity)) rules.push('handoff_binding_mismatch:run_directory_identity');
    }
    if (e.handoffRootIdentity !== undefined && !sameIdentity(first.handoffRootIdentity, e.handoffRootIdentity as HandoffIdentity)) rules.push('handoff_binding_mismatch:observed_handoff_root_identity');
    if (e.runDirectoryIdentity !== undefined && !sameIdentity(first.runDirectoryIdentity, e.runDirectoryIdentity as HandoffIdentity)) rules.push('handoff_binding_mismatch:observed_run_directory_identity');
    if (rules.some((x) => /:(run|nonce|authorization|boot_session)$/.test(x))) rules.push('handoff_replay_or_foreign_record');
    if (rules.length > 0) return invalid(rules, records);
    // The decision slot and the gate phase.
    const decision = records[1]?.decision;
    const gate = records[2];
    if (gate !== undefined) {
      const want = decision === 'START_GRANT' ? 'AFTER_START_GRANT' : 'BEFORE_START_GRANT';
      if (gate.phase !== want) return invalid(['human_gate_phase_not_decision'], records);
    }
    if (records.length === 1) return done('WATCH_STARTED_ONLY', [], records);
    if (decision === 'BEFORE_START_GRANT_GATE') return done('GATED_BEFORE_START_GRANT', ['start_decision_is_gate'], records);
    if (gate !== undefined) return done('GATED_AFTER_START_GRANT', ['human_gate_after_start_grant'], records);
    return done('START_GRANTED', [], records);
  } catch {
    return invalid(['handoff_verification_internal_error']);
  }
}

// HD-0036-B2-P3-B-A1: a 99 is built only after a verified 02 of this run. 99's prev is the digest of 02, so the caller
// gives the set as read (01 and 02, no 99): absent 02 (only 01, or nothing) and an invalid set build no 99, a set that
// already holds a 99 builds no second one, and the phase must follow the decision. The 02 is the text the caller read: no
// independent reader of 02 is connected (decision02Reader CALLER_SUPPLIED_NOT_INDEPENDENT), so the 02 the 99 chains to
// is consistent text, never proven to be what the file system holds (authenticity and durability NOT_PROVEN).
export interface HumanGateRecordBuild {
  readonly status: 'BUILT' | 'NOT_BUILT';
  readonly file: HandoffFile | undefined;
  readonly rule: string | undefined;
  readonly decision02Reader: 'CALLER_SUPPLIED_NOT_INDEPENDENT';
  readonly authenticity: 'NOT_PROVEN';
}
export function buildHumanGateRecordAfterDecision(files: unknown, expected: HandoffExpectation, binding: HandoffBinding, fields: HumanGateFields): HumanGateRecordBuild {
  const out = (file: HandoffFile | undefined, rule: string | undefined): HumanGateRecordBuild => Object.freeze({
    status: file === undefined ? 'NOT_BUILT' as const : 'BUILT' as const, file, rule, decision02Reader: 'CALLER_SUPPLIED_NOT_INDEPENDENT' as const, authenticity: 'NOT_PROVEN' as const,
  });
  const v = verifyHandoffSet(files, expected);
  if (v.status === 'INVALID') return out(undefined, 'human_gate_99_decision_02_not_verified');
  if (v.status === 'NONE' || v.status === 'WATCH_STARTED_ONLY') return out(undefined, 'human_gate_99_decision_02_absent');
  if (v.records.length !== 2) return out(undefined, 'human_gate_99_already_present');
  const d02 = v.records[1] as HandoffRecord;
  const isFields = isPlainDataRecord(fields);
  if (!isFields || fields.phase !== (d02.decision === 'START_GRANT' ? 'AFTER_START_GRANT' : 'BEFORE_START_GRANT')) return out(undefined, 'human_gate_phase_not_decision');
  const file = buildHandoffRecord('HUMAN_GATE', binding, fields, d02.digest);
  if (file === undefined) return out(undefined, 'human_gate_99_fields_invalid');
  // The built 99 must complete this very set (same run, bindings and chain).
  const after = verifyHandoffSet([...(files as HandoffFile[]), file], expected);
  if (after.status !== 'GATED_AFTER_START_GRANT' && after.status !== 'GATED_BEFORE_START_GRANT') return out(undefined, 'human_gate_99_not_consistent_with_set');
  return out(file, undefined);
}
