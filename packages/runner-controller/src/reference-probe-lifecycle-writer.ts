// HD-0036-B2-P2 (WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY, P2A): the Lifecycle Writer decision core. Pure: every write goes
// through the injected Evidence Store port v3.1 (reference-probe-evidence-store.ts; TEST: a fake). No production writer is
// bound (LIFECYCLE_WRITER_BOUND false in reference-probe-lifecycle.ts; every PRODUCTION request here is REFUSED before the
// port is asked).
//
// One event = one file = one write-once store operation under the run's lifecycle directory (the store root):
//   <evidence root>/lifecycle/<runId>/<seq:10 digits>.json, the exact bytes of the event file (never re-serialised).
// The three things this module keeps apart:
//   1. deciding the Human Gate (the lifecycle core's decision) and persisting it (this module): a decided gate whose
//      event could not be written is GATE_PERSIST_FAILED or NOT_RECORDABLE, never persisted; in every case the outcome is
//      HUMAN_GATE, monitoring STOPPED and the next start the Human Gate (decideLifecycleStartV2: a record without a clean
//      end, a torn entry or an empty directory is never a start);
//   2. a port's receipt and real-OS persistence: a receipt v3.1 says what the port answered (osPersistence
//      NOT_PROVEN_ON_REAL_OS); a fake receipt is not a durability proof;
//   3. WATCH_STARTED and the run's registration: the run may be registered only after the WATCH_STARTED of the issued start
//      decision has a receipt for its exact bytes, and only in TEST (decideRunRegistration; PRODUCTION REFUSED).
// Nothing is retried, overwritten, renamed, truncated or removed (retry NONE, cleanup NONE); a failed write is left for
// the operator (OPERATOR_REQUIRED). Authenticity of the record and a consistent rewrite by the same user stay NOT_PROVEN.
import { createHash } from 'node:crypto';
import { INDEPENDENT_LIFECYCLE_ROOT_BINDING_AVAILABLE, checkLifecycleEventFile, isIssuedLifecycleStartDecisionV2, lifecycleEventFileName, type LifecycleEventFile, type LifecycleEvent } from './reference-probe-lifecycle.ts';
import { evidenceStoreReceiptV31Matches, storeEvidenceArtifactV31, type EvidenceStorePortV31, type EvidenceStoreReceiptV31, type EvidenceStoreV31Result } from './reference-probe-evidence-store.ts';

export const LIFECYCLE_PERSISTENCE_STATES = Object.freeze(['PERSISTED_PER_PORT', 'PERSIST_FAILED', 'NOT_ATTEMPTED'] as const);
export type LifecyclePersistence = (typeof LIFECYCLE_PERSISTENCE_STATES)[number];
export interface LifecycleAppendRequest {
  readonly origin: unknown;
  // The run's lifecycle directory (the store root).
  readonly lifecycleRoot: unknown;
  readonly file: unknown;
}
export interface LifecycleAppendResult {
  readonly persistence: LifecyclePersistence;
  readonly rules: readonly string[];
  readonly event: string | undefined;
  readonly seq: number | undefined;
  readonly store: EvidenceStoreV31Result | undefined;
  readonly receipt: EvidenceStoreReceiptV31 | undefined;
  readonly recovery: 'NONE' | 'OPERATOR_REQUIRED';
  readonly retry: 'NONE';
  readonly cleanup: 'NONE';
  readonly osPersistence: 'NOT_PROVEN_ON_REAL_OS';
  readonly authenticity: 'NOT_PROVEN';
  // HD-0036-B2-P2-A2: what attributes the event to its run. Only the run id against the store root's path is checked;
  // the nonce, the sessions and who issued the event have no independent proof here.
  readonly eventAttribution: EventAttribution;
}
export interface EventAttribution {
  readonly run: 'EVENT_RUN_ID_MATCHES_LIFECYCLE_ROOT_PATH' | 'NOT_CHECKED';
  readonly nonce: 'NOT_PROVEN';
  readonly session: 'NOT_PROVEN';
  readonly issuer: 'NOT_PROVEN';
}
const attribution = (checked: boolean): EventAttribution => Object.freeze({ run: checked ? 'EVENT_RUN_ID_MATCHES_LIFECYCLE_ROOT_PATH' as const : 'NOT_CHECKED' as const,
  nonce: 'NOT_PROVEN' as const, session: 'NOT_PROVEN' as const, issuer: 'NOT_PROVEN' as const });
// HD-0036-B2-P2-A2: the store root of an event is the lifecycle directory of the event's own run,
// <evidence root>/lifecycle/<runId> (LIFECYCLE_STORE_PATH_CONTRACT): a normalized absolute path whose last two segments
// are "lifecycle" and exactly the event's run id. Anything else is refused before the port is asked. A matching path
// attributes the event to that directory by name only (a caller-stated root; not an independent binding).
export function lifecycleRootRulesForEvent(lifecycleRoot: unknown, event: Pick<LifecycleEvent, 'runId'>): readonly string[] {
  if (typeof lifecycleRoot !== 'string' || !lifecycleRoot.startsWith('/') || lifecycleRoot.endsWith('/') || lifecycleRoot.includes('//') ||
    lifecycleRoot.split('/').some((x) => x === '.' || x === '..') || /[\0\n\r]/.test(lifecycleRoot)) return Object.freeze(['lifecycle_root_invalid']);
  const parts = lifecycleRoot.split('/');
  if (parts.length < 4 || parts[parts.length - 2] !== 'lifecycle') return Object.freeze(['lifecycle_root_not_lifecycle_directory']);
  if (parts[parts.length - 1] !== event.runId) return Object.freeze(['lifecycle_root_not_of_event_run']);
  return Object.freeze([]);
}
// HD-0036-B2-P2-A1 (P1-2): an issued append records the bytes and the location it wrote (store root and key).
interface AppendRecord { readonly textSha: string; readonly lifecycleRoot: string; readonly key: string }
const ISSUED_APPEND = new WeakMap<object, AppendRecord>();
const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const rootDigestOf = (root: string) => `sha256:${sha256Hex(root)}`;

export function appendLifecycleEventFile(request: LifecycleAppendRequest, port: EvidenceStorePortV31): LifecycleAppendResult {
  const done = (persistence: LifecyclePersistence, rules: readonly string[], ev?: { event: string; seq: number }, store?: EvidenceStoreV31Result, record?: AppendRecord): LifecycleAppendResult => {
    const v = Object.freeze({
      persistence, rules: Object.freeze([...new Set(rules)]), event: ev?.event, seq: ev?.seq, store, receipt: persistence === 'PERSISTED_PER_PORT' ? store?.receipt : undefined,
      recovery: store?.recovery ?? 'NONE' as const, retry: 'NONE' as const, cleanup: 'NONE' as const, osPersistence: 'NOT_PROVEN_ON_REAL_OS' as const, authenticity: 'NOT_PROVEN' as const,
      eventAttribution: attribution(store !== undefined),
    });
    if (record !== undefined) ISSUED_APPEND.set(v, Object.freeze({ ...record }));
    return v;
  };
  const r = (typeof request === 'object' && request !== null ? request : {}) as Partial<LifecycleAppendRequest>;
  if (r.origin === 'PRODUCTION') return done('NOT_ATTEMPTED', ['production_lifecycle_writer_not_bound']);
  if (r.origin !== 'TEST') return done('NOT_ATTEMPTED', ['lifecycle_append_origin_invalid']);
  const checked = checkLifecycleEventFile(r.file);
  if (!checked.ok) return done('NOT_ATTEMPTED', [checked.rule]);
  // HD-0036-B2-P2-A2: the event's run must own the store root; another run's directory is refused before the port.
  const rootRules = lifecycleRootRulesForEvent(r.lifecycleRoot, checked.event);
  if (rootRules.length > 0) return done('NOT_ATTEMPTED', rootRules);
  const file = r.file as LifecycleEventFile;
  const bytes = new TextEncoder().encode(file.text);
  const sha = sha256Hex(bytes);
  const store = storeEvidenceArtifactV31({ root: r.lifecycleRoot as string, key: file.name, bytes, expectedSha256: sha }, port);
  const ev = { event: checked.event.event, seq: checked.event.seq };
  const record = { textSha: sha, lifecycleRoot: r.lifecycleRoot as string, key: file.name };
  // The receipt must name this location (root digest and key), not only these bytes.
  const located = store.receipt !== undefined && store.receipt.rootDigest === rootDigestOf(r.lifecycleRoot as string) && store.receipt.key === file.name;
  if (store.state === 'RECEIPTED' && evidenceStoreReceiptV31Matches(store.receipt, bytes) && located) return done('PERSISTED_PER_PORT', [], ev, store, record);
  return done('PERSIST_FAILED', ['lifecycle_event_not_persisted', ...(store.state === 'RECEIPTED' && !located ? ['receipt_not_of_this_location'] : []), ...store.rules.map((x) => `store:${x}`)], ev, store, record);
}

// --- The Human Gate persistence -------------------------------------------------------------------------------------
// HD-0036-B2-P2-A1 (P1-1): ALREADY_RECORDED stays in the contract but is never returned in this scope: a caller's statement
// that the gate is already recorded is not accepted, and no independent reader of the lifecycle record exists to prove it
// (GATE_RECORD_VERIFICATION_AVAILABLE false). Proving it would need the replay of the record as read through a reader bound
// independently of the caller, of this run id and nonce, ending in HUMAN_GATE_OPENED; without that it is NOT_RECORDABLE.
export const GATE_RECORD_VERIFICATION_AVAILABLE = false as const;
export const GATE_PERSISTENCE_STATES = Object.freeze(['GATE_PERSISTED_PER_PORT', 'GATE_PERSIST_FAILED', 'NOT_RECORDABLE', 'ALREADY_RECORDED', 'GATE_PERSIST_REFUSED'] as const);
export type GatePersistence = (typeof GATE_PERSISTENCE_STATES)[number];
export interface HumanGatePersistenceRequest {
  readonly origin: unknown;
  readonly lifecycleRoot: unknown;
  // A Human Gate decision of the lifecycle core (decideLifecycleStart / V2, driveWatchdogLifecycleStep): its outcome or
  // decision HUMAN_GATE, its gatePersistence and its appendEvent.
  readonly gate: unknown;
}
export interface HumanGatePersistenceResult {
  // The gate was decided whatever happened to its record.
  readonly outcome: 'HUMAN_GATE';
  readonly gateDecided: true;
  readonly gatePersistence: GatePersistence;
  readonly rules: readonly string[];
  readonly append: LifecycleAppendResult | undefined;
  // The Watchdog stops: no further observation, no retry of the write, no automatic monitoring on the next start.
  readonly monitoring: 'STOPPED';
  readonly nextStart: 'HUMAN_GATE';
  // What the operator must be told when the gate is not persisted (the only channel left).
  readonly operatorNotice: 'NONE' | 'HUMAN_GATE_NOT_PERSISTED';
  readonly osPersistence: 'NOT_PROVEN_ON_REAL_OS';
  readonly signalAuthority: 'NONE';
  readonly runEnd: 'NOT_PROVEN';
  // HD-0036-B2-P2-A2: the gate event's nonce, sessions and issuer have no independent proof.
  readonly eventAttribution: EventAttribution;
}

export function persistHumanGate(request: HumanGatePersistenceRequest, port: EvidenceStorePortV31): HumanGatePersistenceResult {
  const out = (gatePersistence: GatePersistence, rules: readonly string[], append?: LifecycleAppendResult): HumanGatePersistenceResult => Object.freeze({
    outcome: 'HUMAN_GATE' as const, gateDecided: true as const, gatePersistence, rules: Object.freeze([...new Set(rules)]), append, monitoring: 'STOPPED' as const,
    nextStart: 'HUMAN_GATE' as const, operatorNotice: gatePersistence === 'GATE_PERSISTED_PER_PORT' ? 'NONE' as const : 'HUMAN_GATE_NOT_PERSISTED' as const,
    osPersistence: 'NOT_PROVEN_ON_REAL_OS' as const, signalAuthority: 'NONE' as const, runEnd: 'NOT_PROVEN' as const,
    eventAttribution: append?.eventAttribution ?? attribution(false),
  });
  const r = (typeof request === 'object' && request !== null ? request : {}) as Partial<HumanGatePersistenceRequest>;
  // HD-0036-B2-P2-A1 (P1-1): PRODUCTION before every other judgement (nothing of the gate is read, nothing asked).
  if (r.origin === 'PRODUCTION') return out('GATE_PERSIST_REFUSED', ['production_lifecycle_writer_not_bound']);
  if (r.origin !== 'TEST') return out('NOT_RECORDABLE', ['gate_persistence_origin_invalid']);
  const g = (typeof r.gate === 'object' && r.gate !== null ? r.gate : {}) as Record<string, unknown>;
  const isGate = g.outcome === 'HUMAN_GATE' || g.decision === 'HUMAN_GATE';
  // Anything that is not a gate decision is still treated as a gate here (fail-closed), never as a continue.
  if (!isGate) return out('NOT_RECORDABLE', ['gate_decision_invalid']);
  // A caller-stated ALREADY_RECORDED is not a verified record (see GATE_RECORD_VERIFICATION_AVAILABLE).
  const verification: boolean = GATE_RECORD_VERIFICATION_AVAILABLE;
  if (g.gatePersistence === 'ALREADY_RECORDED') return out('NOT_RECORDABLE', [verification ? 'gate_record_verification_unexpectedly_available' : 'gate_already_recorded_not_verifiable', 'caller_stated_record_not_accepted']);
  if (g.gatePersistence !== 'APPEND_EVENT_RETURNED') return out('NOT_RECORDABLE', ['gate_event_not_recordable']);
  const checked = checkLifecycleEventFile(g.appendEvent);
  if (!checked.ok) return out('NOT_RECORDABLE', [checked.rule]);
  if (checked.event.event !== 'HUMAN_GATE_OPENED') return out('NOT_RECORDABLE', ['gate_event_not_human_gate_opened']);
  // HD-0036-B2-P2-A2: the gate of one run is never written into another run's lifecycle directory (no port call).
  const rootRules = lifecycleRootRulesForEvent(r.lifecycleRoot, checked.event);
  if (rootRules.length > 0) return out('NOT_RECORDABLE', ['gate_event_not_of_lifecycle_root_run', ...rootRules]);
  const append = appendLifecycleEventFile({ origin: r.origin, lifecycleRoot: r.lifecycleRoot, file: g.appendEvent }, port);
  if (append.persistence === 'PERSISTED_PER_PORT') return out('GATE_PERSISTED_PER_PORT', [], append);
  if (append.persistence === 'NOT_ATTEMPTED') return out('NOT_RECORDABLE', append.rules, append);
  return out('GATE_PERSIST_FAILED', ['human_gate_not_persisted', ...append.rules], append);
}

// --- The run registration after WATCH_STARTED ------------------------------------------------------------------------
export interface RunRegistrationRequest {
  readonly origin: unknown;
  // The issued start decision (decideLifecycleStartV2) whose WATCH_STARTED was appended.
  readonly start: unknown;
  // The append result of exactly that event (appendLifecycleEventFile).
  readonly append: unknown;
}
export interface RunRegistrationDecision {
  readonly decision: 'REGISTER_TEST_ONLY' | 'REFUSED';
  readonly rules: readonly string[];
  readonly osPersistence: 'NOT_PROVEN_ON_REAL_OS';
  // HD-0036-B2-P2-A1 (P1-2): the expected root is the start's caller-stated one; matching it is not authenticity.
  readonly rootBinding: 'CALLER_STATED_TEST_ONLY' | 'NONE';
  readonly authenticity: 'NOT_PROVEN';
}
export function decideRunRegistration(request: RunRegistrationRequest): RunRegistrationDecision {
  const out = (decision: RunRegistrationDecision['decision'], rules: readonly string[]): RunRegistrationDecision => Object.freeze({
    decision, rules: Object.freeze([...new Set(rules)]), osPersistence: 'NOT_PROVEN_ON_REAL_OS' as const,
    rootBinding: decision === 'REGISTER_TEST_ONLY' ? 'CALLER_STATED_TEST_ONLY' as const : 'NONE' as const, authenticity: 'NOT_PROVEN' as const,
  });
  const r = (typeof request === 'object' && request !== null ? request : {}) as Partial<RunRegistrationRequest>;
  const independent: boolean = INDEPENDENT_LIFECYCLE_ROOT_BINDING_AVAILABLE;
  if (r.origin === 'PRODUCTION') return out('REFUSED', ['production_run_registration_not_authorized', 'port_receipt_not_real_os_persistence',
    independent ? 'lifecycle_root_binding_unexpectedly_available' : 'independent_lifecycle_root_binding_not_available']);
  if (r.origin !== 'TEST') return out('REFUSED', ['run_registration_origin_invalid']);
  const s = r.start;
  if (!isIssuedLifecycleStartDecisionV2(s)) return out('REFUSED', ['start_decision_not_issued']);
  if (s.origin !== 'TEST' || s.decision !== 'START_MONITORING' || s.appendEvent === undefined) return out('REFUSED', ['start_decision_not_a_start']);
  // HD-0036-B2-P2-A1 (P1-2): the start must name where its WATCH_STARTED belongs.
  const root = s.lifecycleRoot;
  if (root === undefined || s.lifecycleRootBinding !== 'CALLER_STATED_TEST_ONLY') return out('REFUSED', ['expected_lifecycle_root_not_bound']);
  const ev = checkLifecycleEventFile(s.appendEvent);
  const key = lifecycleEventFileName(0);
  if (!ev.ok || ev.event.event !== 'WATCH_STARTED' || ev.event.seq !== 0 || s.appendEvent.name !== key || root.split('/').pop() !== ev.event.runId)
    return out('REFUSED', ['start_event_not_watch_started_of_this_run']);
  const a = r.append;
  const bytes = new TextEncoder().encode(s.appendEvent.text);
  const rec = typeof a === 'object' && a !== null ? ISSUED_APPEND.get(a) : undefined;
  if (rec === undefined || rec.textSha !== sha256Hex(bytes)) return out('REFUSED', ['watch_started_append_not_of_this_start']);
  const ap = a as LifecycleAppendResult;
  if (ap.persistence !== 'PERSISTED_PER_PORT' || ap.event !== 'WATCH_STARTED' || ap.seq !== 0) return out('REFUSED', ['watch_started_not_persisted']);
  if (!evidenceStoreReceiptV31Matches(ap.receipt, bytes)) return out('REFUSED', ['watch_started_receipt_mismatch']);
  // The location: the append's own record and the receipt both name the expected root and key.
  const rules: string[] = [];
  if (rec.lifecycleRoot !== root || ap.receipt!.rootDigest !== rootDigestOf(root)) rules.push('watch_started_root_not_expected');
  if (rec.key !== key || ap.receipt!.key !== key) rules.push('watch_started_key_not_expected');
  if (rules.length > 0) return out('REFUSED', rules);
  return out('REGISTER_TEST_ONLY', []);
}
