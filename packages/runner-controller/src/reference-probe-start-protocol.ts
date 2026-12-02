// HD-0036-B2-P3-B (WP_D_PRODUCTION_BINDING_B2_P3B_CODE_ONLY): the Start Decision Protocol of the Watchdog (W) and the
// Runner (R). Pure state transition functions: a step takes an issued state and one plain-data event (an answer of a
// future port: a persistence result, a verification, a registry reading, a timeout) and returns the next issued state and
// the actions a future driver would perform, as data. Nothing is called back, read, written, signalled or started here;
// no driver or port is bound (START_PROTOCOL_DRIVER_BOUND false). PRODUCTION is always REFUSED (no state is issued).
//
// Watchdog (W):
//   IDLE -> AUTH_VERIFIED -> FACTS_COLLECTED -> CONSUMED -> LIFECYCLE_CREATED -> WATCH_STARTED_PERSISTED
//   -> HANDOFF_01_PERSISTED -> AWAITING_REGISTRATION_CLAIM -> START_DECISION_GRANTED -> MONITORING
//   any state -> HUMAN_GATE (terminal). gatePhase BEFORE_START_GRANT while the run's one decision slot (02) has not been
//   granted, AFTER_START_GRANT once a grant was decided or may have been persisted (a grant whose persistence is UNKNOWN is
//   treated as possibly granted). AFTER_START_GRANT never means that the Runner started.
//   The decision slot: W asks for one 02 write per run; the slot is CLAIMED by the first decision (a grant, or a gate before
//   the grant) and no other decision is ever asked for (a gate before a grant asks for 02 BEFORE_START_GRANT_GATE; after a
//   grant it asks for 99 AFTER_START_GRANT only). A grant needs 01 persisted and a registration claim of this run, nonce
//   and authorization; the claim stays RUNNER_CLAIM_NOT_VERIFIED. A persistence result other than PERSISTED_PER_PORT, a
//   crash, a restart and a timeout are the Human Gate; nothing is retried or recovered. There is no DONE, no signal and no
//   VM operation.
// Runner (R):
//   IDLE -> AUTH_VERIFIED -> HANDOFF_01_VERIFIED -> REGISTERED_TEST_ONLY -> START_DECISION_VERIFIED -> START_ELIGIBLE_TEST_ONLY
//   any failure -> REFUSED (terminal). START_ELIGIBLE_TEST_ONLY is not a permission to start (startAllowed false); a
//   real start needs a separate approval, and the race between a real start and a later gate stays NOT_PROVEN.
// What the functions cannot show: that one writer is the only writer, that a file system creates the slot exclusively and
// durably, and who wrote a record (oneWriterOnRealOs / exclusivityOnRealFileSystem / authenticity NOT_PROVEN).
//
// HD-0036-B2-P3-B-A1 (State Replay & Human Gate Persistence Closure):
// - Single use (linearity): every issued state can be stepped exactly once. The first step marks it consumed; a second
//   step with the same (or an older) state is REFUSED start_state_already_consumed and yields no action, so one issued
//   state can never yield two (contradictory) decisions, and an old state cannot be replayed after a later one (a gate)
//   was issued. Both the Watchdog and the Runner check it; an internal delegation (the decision write answer) is checked
//   once, at the exported entry only. The steps are therefore NOT mathematically pure functions: they read and update a
//   module-local WeakSet (an in-memory linearity constraint, linearity IN_MEMORY_SINGLE_PROCESS_ONLY). It holds for the
//   states issued by this module instance in this process only; a restart, another process, another module instance or a
//   second startWatchdogProtocol for the same run is not covered (perRunExclusivity NOT_PROVEN), and the one writer and
//   the exclusive slot on a real file system stay NOT_PROVEN.
// - The Human Gate record: 99 names the digest of 02 as prev, so 99 is asked for only when the grant's own 02 write was
//   answered PERSISTED_PER_PORT before the gate. While the grant write is unanswered (02 may or may not exist), FAILED
//   (02 absent per the port) or UNKNOWN (02 may exist or may not exist), no 99 is asked for: the gate is decided, its
//   record is not persistable, and the operator is told HUMAN_GATE_RECORD_NOT_PERSISTED. The gate stays terminal and
//   nothing is retried. gateDecided (the decision) and gateRecord (what was asked for or answered) are separate; no
//   independent reader of 02 is connected (decision02ReadBack NOT_CONNECTED), so even a recorded gate is NOT_PROVEN.
// - Closed event schemas: every Watchdog and Runner event has a closed key set and closed value forms (nested claim
//   included). An unknown or missing key, a wrong type, an invalid nested object or a field of another event is the
//   Human Gate (Watchdog) or a refusal (Runner) with its rule; an unknown kind likewise.
//
// HD-0036-B2-P3-B-A2 (Late Grant Visibility & Decision02 Uncertainty Closure):
// - A late grant: the grant's 02 write was asked for, the Human Gate was decided before its answer, then the answer is
//   PERSISTED_PER_PORT. No 99 is asked for (nothing is written or recovered automatically), so a Runner that reads 01 and
//   02 only sees a valid grant and can become START_ELIGIBLE_TEST_ONLY while the Watchdog is in the gate. This is the
//   explicit unresolved state grantGateConflict UNRESOLVED_LATE_GRANT_PERSISTED (POSSIBLE_UNRESOLVED while the grant may
//   still be or have been persisted); the late answer never releases the gate (humanGateRelease NONE) and the operator is
//   told START_GRANT_GATE_CONFLICT_UNRESOLVED. 02 alone cannot show that no gate exists (gateAbsence NOT_PROVEN). A real
//   start therefore needs an independent Start Authority or Gate Fence, bound before any production execution
//   (START_REQUIRES_INDEPENDENT_START_AUTHORITY_OR_GATE_FENCE true, START_AUTHORITY_OR_GATE_FENCE_BOUND false);
//   startAllowed stays false. The conflict on a real file system is not resolved here.
// - A FAILED write does not prove that 02 is absent: a failure in the middle can leave a partial or even a complete 02.
//   FAILED and UNKNOWN stay distinct causes (WRITE_FAILED_PER_PORT / WRITE_UNKNOWN_PER_PORT); for both, and while the
//   answer is pending, the existence of 02 is UNPROVEN (absent, partial or complete). With no independent reader
//   connected nothing confirms existence or absence; the Human Gate stays and no 99 is generated.
import { createHash } from 'node:crypto';
import { isPlainDataRecord } from './canonical-digest.ts';
import { verifyHandoffSet, type HandoffExpectation } from './reference-probe-handoff.ts';

export const START_PROTOCOL_DRIVER_BOUND = false as const;
export const START_GRANT_AUTHORITY_BOUND = false as const;
// The single use of an issued state is an in-memory constraint of this module instance in this process only.
export const START_STATE_LINEARITY = 'IN_MEMORY_SINGLE_PROCESS_ONLY' as const;
// The contract: a Runner's eligibility read from 01 and 02 cannot exclude a gate decided without a 99, so a real start
// needs an independent Start Authority or Gate Fence first. None is bound.
export const START_REQUIRES_INDEPENDENT_START_AUTHORITY_OR_GATE_FENCE = true as const;
export const START_AUTHORITY_OR_GATE_FENCE_BOUND = false as const;
export const WATCHDOG_START_PHASES = Object.freeze(['IDLE', 'AUTH_VERIFIED', 'FACTS_COLLECTED', 'CONSUMED', 'LIFECYCLE_CREATED', 'WATCH_STARTED_PERSISTED', 'HANDOFF_01_PERSISTED',
  'AWAITING_REGISTRATION_CLAIM', 'START_DECISION_GRANTED', 'MONITORING', 'HUMAN_GATE'] as const);
export type WatchdogStartPhase = (typeof WATCHDOG_START_PHASES)[number];
export type GatePhase = 'NONE' | 'BEFORE_START_GRANT' | 'AFTER_START_GRANT';
export type DecisionSlot = 'EMPTY' | 'CLAIMED_START_GRANT' | 'CLAIMED_BEFORE_START_GRANT_GATE';
export type Persistence = 'PERSISTED_PER_PORT' | 'FAILED' | 'UNKNOWN';
// The port's answer for 02 (the cause; nothing reads 02 back). WRITE_FAILED_PER_PORT and WRITE_UNKNOWN_PER_PORT are
// different causes with the same consequence: whether 02 exists is unproven (see Decision02Existence).
export type Decision02 = 'NOT_REQUESTED' | 'REQUESTED_ANSWER_PENDING' | 'PERSISTED_PER_PORT' | 'WRITE_FAILED_PER_PORT' | 'WRITE_UNKNOWN_PER_PORT';
// What can be said about 02 on disk: never absent or present as a fact, at best the port's claim.
export type Decision02Existence = 'NOT_REQUESTED' | 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE' | 'PRESENT_PER_PORT_NOT_READ_BACK';
// The race of a grant and a gate decided before the grant's answer (02 may hold a grant while no 99 exists).
export type GrantGateConflict = 'NONE' | 'POSSIBLE_UNRESOLVED' | 'UNRESOLVED_LATE_GRANT_PERSISTED';
// The gate's record (separate from the gate's decision): what was asked for and what the port answered.
export type GateRecord = 'NO_GATE' | 'REQUESTED_02_BEFORE_START_GRANT_GATE' | 'REQUESTED_99' | 'PERSISTED_PER_PORT' | 'NOT_PERSISTED';
export interface RunBinding { readonly runId: string; readonly nonceDigest: string; readonly authorizationDigest: string }
export interface WatchdogStartState {
  readonly origin: 'TEST';
  readonly phase: WatchdogStartPhase;
  readonly binding: RunBinding;
  readonly decisionSlot: DecisionSlot;
  readonly decision02: Decision02;
  readonly gatePhase: GatePhase;
  readonly gateRecord: GateRecord;
  readonly grantGateConflict: GrantGateConflict;
  readonly reasons: readonly string[];
}
export type ProtocolAction =
  | { readonly kind: 'WRITE_START_DECISION'; readonly decision: 'START_GRANT' | 'BEFORE_START_GRANT_GATE'; readonly gateReasons: readonly string[]; readonly claimDigest: string }
  | { readonly kind: 'WRITE_HUMAN_GATE_99'; readonly phase: 'BEFORE_START_GRANT' | 'AFTER_START_GRANT'; readonly reasons: readonly string[] }
  | { readonly kind: 'OPERATOR_NOTICE'; readonly notice: 'HUMAN_GATE_DECIDED' | 'HUMAN_GATE_RECORD_NOT_PERSISTED' | 'START_GRANT_GATE_CONFLICT_UNRESOLVED' };
export interface WatchdogStep {
  readonly status: 'ADVANCED' | 'HUMAN_GATE' | 'REFUSED';
  readonly state: WatchdogStartState | undefined;
  readonly rules: readonly string[];
  readonly actions: readonly ProtocolAction[];
  readonly registration: 'RUNNER_CLAIM_NOT_VERIFIED' | 'NOT_OBSERVED';
  readonly gateDecided: boolean;
  readonly gateRecord: GateRecord;
  readonly decision02Existence: Decision02Existence;
  readonly grantGateConflict: GrantGateConflict;
  readonly humanGateRelease: 'NONE';
  readonly decision02ReadBack: 'NOT_CONNECTED';
  readonly linearity: typeof START_STATE_LINEARITY;
  readonly perRunExclusivity: 'NOT_PROVEN';
  readonly autoRecovery: 'NONE';
  readonly signalAuthority: 'NONE';
  readonly vmOperation: 'NONE';
  readonly runEnd: 'NOT_PROVEN';
  readonly oneWriterOnRealOs: 'NOT_PROVEN';
  readonly exclusivityOnRealFileSystem: 'NOT_PROVEN';
}
// The events (closed forms, see W_EVENT_FIELDS; anything else is the Human Gate).
export type WatchdogEvent =
  | { readonly kind: 'AUTH_VERIFIED' | 'FACTS_COLLECTED'; readonly ok: boolean }
  | { readonly kind: 'CONSUMED' | 'LIFECYCLE_CREATED' | 'WATCH_STARTED_PERSISTED' | 'HANDOFF_01_PERSISTED' | 'HUMAN_GATE_WRITTEN'; readonly persistence: Persistence }
  | { readonly kind: 'REGISTRATION_CLAIM'; readonly claim: { readonly runId: string; readonly nonceDigest: string; readonly authorizationDigest: string; readonly claimText: string } }
  | { readonly kind: 'START_DECISION_WRITTEN'; readonly decision: 'START_GRANT' | 'BEFORE_START_GRANT_GATE'; readonly persistence: Persistence }
  | { readonly kind: 'REGISTRATION_WAIT_STARTED' }
  | { readonly kind: 'MONITORING_STARTED' }
  | { readonly kind: 'GATE'; readonly reasons: readonly string[] }
  | { readonly kind: 'TIMEOUT'; readonly what: string }
  | { readonly kind: 'CRASH_DETECTED' };

const ISSUED_W = new WeakSet<object>();
const ISSUED_R = new WeakSet<object>();
// The states already stepped once (single use; in memory, this module instance and process only).
const CONSUMED_W = new WeakSet<object>();
const CONSUMED_R = new WeakSet<object>();
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const REASON = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;
const PERSISTENCE: readonly unknown[] = ['PERSISTED_PER_PORT', 'FAILED', 'UNKNOWN'];
const bindingValid = (b: unknown): b is RunBinding => isPlainDataRecord(b) && Object.keys(b).sort().join(',') === 'authorizationDigest,nonceDigest,runId' &&
  typeof b.runId === 'string' && RUN_ID.test(b.runId) && typeof b.nonceDigest === 'string' && DIGEST.test(b.nonceDigest) && typeof b.authorizationDigest === 'string' && DIGEST.test(b.authorizationDigest);
const reasonsOf = (r: readonly string[]) => Object.freeze([...new Set(r.filter((x) => typeof x === 'string' && REASON.test(x)))].sort());
const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

// --- Closed event schemas ----------------------------------------------------------------------------------------------
// Per kind: the fields besides kind, each with its form and the rule a violation is reported with.
type FieldCheck = (v: unknown) => string | undefined;
const isBoolean: FieldCheck = (v) => (typeof v === 'boolean' ? undefined : 'invalid');
const isPersistence: FieldCheck = (v) => (PERSISTENCE.includes(v) ? undefined : 'invalid');
const isReason: FieldCheck = (v) => (typeof v === 'string' && REASON.test(v) ? undefined : 'invalid');
const isReasonList: FieldCheck = (v) => (Array.isArray(v) && v.length >= 1 && v.length <= 32 && v.every((x) => typeof x === 'string' && REASON.test(x)) ? undefined : 'invalid');
const isDecision: FieldCheck = (v) => (v === 'START_GRANT' || v === 'BEFORE_START_GRANT_GATE' ? undefined : 'invalid');
const CLAIM_KEYS = 'authorizationDigest,claimText,nonceDigest,runId';
// The nested claim: a plain record with exactly its four string fields (their values are compared later).
const isClaim: FieldCheck = (v) => {
  if (!isPlainDataRecord(v)) return 'invalid';
  if (Object.keys(v).sort().join(',') !== CLAIM_KEYS) return 'keys_invalid';
  const bad = CLAIM_KEYS.split(',').find((k) => typeof v[k] !== 'string');
  return bad === undefined ? undefined : `${bad}_invalid`;
};
const isFileList: FieldCheck = (v) => (Array.isArray(v) && v.every((f) => isPlainDataRecord(f) && Object.keys(f).sort().join(',') === 'name,text' && typeof f.name === 'string' && typeof f.text === 'string') ? undefined : 'invalid');
const isDigestList: FieldCheck = (v) => (Array.isArray(v) && v.every((x) => typeof x === 'string' && DIGEST.test(x)) ? undefined : 'invalid');
type EventFields = Readonly<Record<string, Readonly<Record<string, FieldCheck>>>>;
const PERSIST_FIELDS = Object.freeze({ persistence: isPersistence });
const W_EVENT_FIELDS: EventFields = Object.freeze({
  AUTH_VERIFIED: { ok: isBoolean }, FACTS_COLLECTED: { ok: isBoolean },
  CONSUMED: PERSIST_FIELDS, LIFECYCLE_CREATED: PERSIST_FIELDS, WATCH_STARTED_PERSISTED: PERSIST_FIELDS, HANDOFF_01_PERSISTED: PERSIST_FIELDS, HUMAN_GATE_WRITTEN: PERSIST_FIELDS,
  REGISTRATION_WAIT_STARTED: {}, REGISTRATION_CLAIM: { claim: isClaim }, START_DECISION_WRITTEN: { decision: isDecision, persistence: isPersistence },
  MONITORING_STARTED: {}, GATE: { reasons: isReasonList }, TIMEOUT: { what: isReason }, CRASH_DETECTED: {},
});
const R_EVENT_FIELDS: EventFields = Object.freeze({
  AUTH_VERIFIED: { ok: isBoolean }, HANDOFF_READ: { files: isFileList }, REGISTRY_READ: { consumedNonceDigests: isDigestList },
  REGISTERED: { persistence: isPersistence }, CRASH_DETECTED: {}, TIMEOUT: { what: isReason },
});
// [] when the event has its kind's closed form. The rules are lower case (they are also gate reasons).
function eventSchemaRules(prefix: 'start' | 'runner', table: EventFields, event: unknown, outOfOrder: string): string[] {
  if (!isPlainDataRecord(event)) return [`${prefix}_event_not_plain_data`];
  const kind = event.kind;
  if (typeof kind !== 'string' || !Object.hasOwn(table, kind)) return [`${prefix}_event_kind_unknown`, outOfOrder];
  const fields = table[kind] as Readonly<Record<string, FieldCheck>>;
  const k = kind.toLowerCase();
  if (Object.keys(event).sort().join(',') !== ['kind', ...Object.keys(fields)].sort().join(',')) return [`${prefix}_event_keys_invalid:${k}`];
  const out: string[] = [];
  for (const [name, check] of Object.entries(fields)) {
    const bad = check(event[name]);
    if (bad === undefined) continue;
    if (name === 'persistence') out.push('persistence_answer_invalid');
    else if (name === 'consumedNonceDigests') out.push('registry_reading_invalid');
    else out.push(`${prefix}_event_field_invalid:${k}.${name.toLowerCase()}${bad === 'invalid' ? '' : `.${bad.toLowerCase()}`}`);
  }
  return out;
}

// --- Watchdog (W) ------------------------------------------------------------------------------------------------------
export function isIssuedWatchdogStartState(v: unknown): v is WatchdogStartState { return typeof v === 'object' && v !== null && ISSUED_W.has(v); }
export function isConsumedWatchdogStartState(v: unknown): boolean { return typeof v === 'object' && v !== null && CONSUMED_W.has(v); }
const issueW = (s: Omit<WatchdogStartState, 'origin'>): WatchdogStartState => {
  const v = Object.freeze({ origin: 'TEST' as const, ...s, binding: Object.freeze({ ...s.binding }), reasons: Object.freeze([...s.reasons]) });
  ISSUED_W.add(v);
  return v;
};
const EXISTENCE_OF: Readonly<Record<Decision02, Decision02Existence>> = Object.freeze({
  NOT_REQUESTED: 'NOT_REQUESTED', REQUESTED_ANSWER_PENDING: 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE', PERSISTED_PER_PORT: 'PRESENT_PER_PORT_NOT_READ_BACK',
  WRITE_FAILED_PER_PORT: 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE', WRITE_UNKNOWN_PER_PORT: 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE',
});
const wStep = (status: WatchdogStep['status'], state: WatchdogStartState | undefined, rules: readonly string[], actions: readonly ProtocolAction[] = [], observed = false): WatchdogStep => Object.freeze({
  status, state, rules: Object.freeze([...new Set(rules)]), actions: Object.freeze(actions.map((a) => Object.freeze({ ...a }))),
  registration: observed ? 'RUNNER_CLAIM_NOT_VERIFIED' as const : 'NOT_OBSERVED' as const,
  gateDecided: state?.phase === 'HUMAN_GATE', gateRecord: state?.gateRecord ?? 'NO_GATE', decision02Existence: EXISTENCE_OF[state?.decision02 ?? 'NOT_REQUESTED'],
  grantGateConflict: state?.grantGateConflict ?? 'NONE', humanGateRelease: 'NONE' as const, decision02ReadBack: 'NOT_CONNECTED' as const,
  linearity: START_STATE_LINEARITY, perRunExclusivity: 'NOT_PROVEN' as const, autoRecovery: 'NONE' as const, signalAuthority: 'NONE' as const,
  vmOperation: 'NONE' as const, runEnd: 'NOT_PROVEN' as const, oneWriterOnRealOs: 'NOT_PROVEN' as const, exclusivityOnRealFileSystem: 'NOT_PROVEN' as const,
});

export function startWatchdogProtocol(origin: unknown, binding: unknown): WatchdogStep {
  if (origin === 'PRODUCTION') return wStep('REFUSED', undefined, ['production_start_protocol_not_bound']);
  if (origin !== 'TEST') return wStep('REFUSED', undefined, ['start_protocol_origin_invalid']);
  if (!bindingValid(binding)) return wStep('REFUSED', undefined, ['start_protocol_binding_invalid']);
  return wStep('ADVANCED', issueW({ phase: 'IDLE', binding, decisionSlot: 'EMPTY', decision02: 'NOT_REQUESTED', gatePhase: 'NONE', gateRecord: 'NO_GATE', grantGateConflict: 'NONE', reasons: [] }), []);
}

// Why a gate cannot be recorded, by what is known of 02 (and before 01: no handoff at all).
const NOT_RECORDABLE: Readonly<Record<Decision02, string>> = Object.freeze({
  NOT_REQUESTED: 'human_gate_no_handoff_record',
  REQUESTED_ANSWER_PENDING: 'start_decision_02_unconfirmed_gate_not_recordable',
  PERSISTED_PER_PORT: 'human_gate_record_not_requested',
  WRITE_FAILED_PER_PORT: 'start_decision_02_write_failed_gate_not_recordable',
  WRITE_UNKNOWN_PER_PORT: 'start_decision_02_write_unknown_gate_not_recordable',
});

// The Human Gate from a state: the phase depends on the decision slot; the actions are the records a driver would try.
// 99 only after a 02 grant persisted per port (its prev is 02's digest); 02 BEFORE_START_GRANT_GATE only while the slot
// is empty and 01 exists; otherwise the gate is decided and not recorded.
function gateFrom(s: Omit<WatchdogStartState, 'origin'>, reasons: readonly string[]): WatchdogStep {
  const r = reasonsOf(reasons.length > 0 ? reasons : ['human_gate']);
  const granted = s.decisionSlot === 'CLAIMED_START_GRANT';
  const actions: ProtocolAction[] = [];
  let slot = s.decisionSlot;
  let decision02 = s.decision02;
  let record: GateRecord = 'NOT_PERSISTED';
  if (granted && s.decision02 === 'PERSISTED_PER_PORT') {
    actions.push({ kind: 'WRITE_HUMAN_GATE_99', phase: 'AFTER_START_GRANT', reasons: r });
    record = 'REQUESTED_99';
  } else if (s.decisionSlot === 'EMPTY' && (s.phase === 'HANDOFF_01_PERSISTED' || s.phase === 'AWAITING_REGISTRATION_CLAIM')) {
    // The gate takes the run's one decision slot (only once 01 exists; before it there is no handoff to the Runner).
    actions.push({ kind: 'WRITE_START_DECISION', decision: 'BEFORE_START_GRANT_GATE', gateReasons: r, claimDigest: 'NOT_RECORDED' });
    slot = 'CLAIMED_BEFORE_START_GRANT_GATE';
    decision02 = 'REQUESTED_ANSWER_PENDING';
    record = 'REQUESTED_02_BEFORE_START_GRANT_GATE';
  }
  // A grant asked for whose 02 is not confirmed may hold (or come to hold) a valid grant without any 99: unresolved.
  const conflict: GrantGateConflict = granted && EXISTENCE_OF[s.decision02] === 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE' ? 'POSSIBLE_UNRESOLVED' : s.grantGateConflict;
  const rules = record === 'NOT_PERSISTED' ? [...r, NOT_RECORDABLE[s.decision02], 'human_gate_record_not_persisted'] : [...r];
  if (EXISTENCE_OF[s.decision02] === 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE') rules.push('start_decision_02_existence_unproven');
  if (conflict !== 'NONE') rules.push('start_grant_gate_conflict_unresolved');
  actions.push({ kind: 'OPERATOR_NOTICE', notice: 'HUMAN_GATE_DECIDED' });
  if (record === 'NOT_PERSISTED') actions.push({ kind: 'OPERATOR_NOTICE', notice: 'HUMAN_GATE_RECORD_NOT_PERSISTED' });
  if (conflict !== 'NONE') actions.push({ kind: 'OPERATOR_NOTICE', notice: 'START_GRANT_GATE_CONFLICT_UNRESOLVED' });
  return wStep('HUMAN_GATE', issueW({ phase: 'HUMAN_GATE', binding: s.binding, decisionSlot: slot, decision02, gatePhase: granted ? 'AFTER_START_GRANT' : 'BEFORE_START_GRANT', gateRecord: record,
    grantGateConflict: conflict, reasons: reasonsOf(rules) }), rules, actions);
}
// The gate stays the gate: a fresh issued copy (the stepped one is consumed), no action unless given.
const gateStays = (s: WatchdogStartState, rules: readonly string[], change: Partial<Pick<WatchdogStartState, 'decision02' | 'gateRecord' | 'grantGateConflict'>> = {}, actions: readonly ProtocolAction[] = []): WatchdogStep =>
  wStep('HUMAN_GATE', issueW({ ...s, ...change }), ['human_gate_terminal', ...rules], actions);

const NEXT: Readonly<Partial<Record<WatchdogStartPhase, { readonly event: string; readonly to: WatchdogStartPhase; readonly kind: 'ok' | 'persist' | 'plain' }>>> = Object.freeze({
  IDLE: { event: 'AUTH_VERIFIED', to: 'AUTH_VERIFIED', kind: 'ok' },
  AUTH_VERIFIED: { event: 'FACTS_COLLECTED', to: 'FACTS_COLLECTED', kind: 'ok' },
  FACTS_COLLECTED: { event: 'CONSUMED', to: 'CONSUMED', kind: 'persist' },
  CONSUMED: { event: 'LIFECYCLE_CREATED', to: 'LIFECYCLE_CREATED', kind: 'persist' },
  LIFECYCLE_CREATED: { event: 'WATCH_STARTED_PERSISTED', to: 'WATCH_STARTED_PERSISTED', kind: 'persist' },
  WATCH_STARTED_PERSISTED: { event: 'HANDOFF_01_PERSISTED', to: 'HANDOFF_01_PERSISTED', kind: 'persist' },
  HANDOFF_01_PERSISTED: { event: 'REGISTRATION_WAIT_STARTED', to: 'AWAITING_REGISTRATION_CLAIM', kind: 'plain' },
});

// The exported entry: issued, not yet consumed (then consumed, once), the event's closed form; then the transition.
function enterWatchdog(state: unknown, event: unknown, transition: (s: WatchdogStartState, e: Record<string, unknown>) => WatchdogStep): WatchdogStep {
  if (!isIssuedWatchdogStartState(state)) return wStep('REFUSED', undefined, ['start_state_not_issued']);
  if (CONSUMED_W.has(state)) return wStep('REFUSED', undefined, ['start_state_already_consumed', ...(state.phase === 'HUMAN_GATE' ? ['human_gate_terminal'] : [])]);
  CONSUMED_W.add(state);
  const schema = eventSchemaRules('start', W_EVENT_FIELDS, event, 'start_protocol_event_out_of_order');
  if (schema.length > 0) return state.phase === 'HUMAN_GATE' ? gateStays(state, schema) : gateFrom(state, schema);
  return transition(state, event as Record<string, unknown>);
}

export function stepWatchdogStart(state: unknown, event: unknown): WatchdogStep {
  return enterWatchdog(state, event, watchdogTransition);
}

function watchdogTransition(s: WatchdogStartState, e: Record<string, unknown>): WatchdogStep {
  // The answers of a decision write (the grant's, or the gate's own) and of the 99 write have their own transitions.
  if (e.kind === 'START_DECISION_WRITTEN') return decisionWritten(s, e);
  if (e.kind === 'HUMAN_GATE_WRITTEN') return humanGateWritten(s, e);
  if (s.phase === 'HUMAN_GATE') return gateStays(s, s.reasons);
  try {
    if (e.kind === 'CRASH_DETECTED') return gateFrom(s, ['watchdog_crash_detected', 'no_automatic_recovery']);
    if (e.kind === 'TIMEOUT') return gateFrom(s, ['start_protocol_timeout', `timeout:${e.what as string}`]);
    if (e.kind === 'GATE') return gateFrom(s, e.reasons as string[]);
    const n = NEXT[s.phase];
    if (n !== undefined) {
      if (e.kind !== n.event) return gateFrom(s, ['start_protocol_event_out_of_order']);
      if (n.kind === 'ok') {
        if (e.ok !== true) return gateFrom(s, [`${n.event.toLowerCase()}_failed`]);
      } else if (n.kind === 'persist') {
        if (e.persistence !== 'PERSISTED_PER_PORT') return gateFrom(s, [`${n.event.toLowerCase()}_${e.persistence === 'UNKNOWN' ? 'persistence_unknown' : 'not_persisted'}`]);
      }
      return wStep('ADVANCED', issueW({ ...s, phase: n.to }), []);
    }
    if (s.phase === 'AWAITING_REGISTRATION_CLAIM') {
      if (e.kind !== 'REGISTRATION_CLAIM') return gateFrom(s, ['start_protocol_event_out_of_order']);
      const c = e.claim as Record<string, string>;
      // The claim is the Runner's registry: an external input. It is compared, never promoted to a verified registration.
      const rules: string[] = [];
      if (c.runId !== s.binding.runId) rules.push('registration_claim_mismatch:run');
      if (c.nonceDigest !== s.binding.nonceDigest) rules.push('registration_claim_mismatch:nonce');
      if (c.authorizationDigest !== s.binding.authorizationDigest) rules.push('registration_claim_mismatch:authorization');
      if ((c.claimText as string).length === 0 || (c.claimText as string).length > 4096) rules.push('registration_claim_text_invalid');
      if (rules.length > 0) return gateFrom(s, rules);
      if (s.decisionSlot !== 'EMPTY') return gateFrom(s, ['start_decision_slot_already_claimed']);
      const claimDigest = `sha256:${sha256Hex(c.claimText as string)}`;
      // The slot is claimed by the grant the moment it is asked for (a later gate is AFTER_START_GRANT, also if the write
      // result is unknown). The state stays AWAITING until the write answers; 02 may or may not exist until then.
      const next = issueW({ ...s, decisionSlot: 'CLAIMED_START_GRANT', decision02: 'REQUESTED_ANSWER_PENDING' });
      return wStep('ADVANCED', next, ['registration_claim_not_verified'], [{ kind: 'WRITE_START_DECISION', decision: 'START_GRANT', gateReasons: [], claimDigest }], true);
    }
    if (s.phase === 'START_DECISION_GRANTED') {
      if (e.kind !== 'MONITORING_STARTED') return gateFrom(s, ['start_protocol_event_out_of_order']);
      return wStep('ADVANCED', issueW({ ...s, phase: 'MONITORING' }), []);
    }
    if (s.phase === 'MONITORING') return gateFrom(s, ['start_protocol_event_out_of_order']);
    return gateFrom(s, ['start_protocol_phase_unknown']);
  } catch {
    return gateFrom(s, ['start_protocol_internal_error']);
  }
}

const DECISION02_OF: Readonly<Record<Persistence, Decision02>> = Object.freeze({
  PERSISTED_PER_PORT: 'PERSISTED_PER_PORT', FAILED: 'WRITE_FAILED_PER_PORT', UNKNOWN: 'WRITE_UNKNOWN_PER_PORT',
});

// The answer of the decision write, once per asked write. Only the grant's own PERSISTED_PER_PORT moves to
// START_DECISION_GRANTED; FAILED or UNKNOWN (two causes; for both 02 may be absent, partial or complete) is the Human
// Gate AFTER_START_GRANT (the grant was decided) without a 99 (nothing verified to chain it to),
// HUMAN_GATE_RECORD_NOT_PERSISTED and the possible grant / gate conflict.
export function stepWatchdogStartDecisionWritten(state: unknown, event: unknown): WatchdogStep {
  return enterWatchdog(state, event, decisionWritten);
}
function decisionWritten(s: WatchdogStartState, e: Record<string, unknown>): WatchdogStep {
  if (e.kind !== 'START_DECISION_WRITTEN') return s.phase === 'HUMAN_GATE' ? gateStays(s, ['start_decision_answer_invalid']) : gateFrom(s, ['start_decision_answer_invalid']);
  const p = e.persistence as Persistence;
  const pending = s.decision02 === 'REQUESTED_ANSWER_PENDING';
  if (s.phase === 'HUMAN_GATE') {
    // The gate's own decision write: its result is recorded and reported once; the state stays the gate.
    if (pending && e.decision === 'BEFORE_START_GRANT_GATE' && s.decisionSlot === 'CLAIMED_BEFORE_START_GRANT_GATE') {
      return p === 'PERSISTED_PER_PORT' ? gateStays(s, ['human_gate_open'], { decision02: 'PERSISTED_PER_PORT', gateRecord: 'PERSISTED_PER_PORT' })
        : gateStays(s, ['human_gate_open', 'gate_decision_not_persisted', 'human_gate_record_not_persisted'], { decision02: DECISION02_OF[p], gateRecord: 'NOT_PERSISTED' },
          [{ kind: 'OPERATOR_NOTICE', notice: 'HUMAN_GATE_RECORD_NOT_PERSISTED' }]);
    }
    // The grant's answer after the gate was decided: what is known of 02 is kept; no 99 is asked for afterwards and the
    // gate is not released. A late PERSISTED makes the conflict real: a Runner reading 01 and 02 sees a grant.
    if (pending && e.decision === 'START_GRANT' && s.decisionSlot === 'CLAIMED_START_GRANT') {
      if (p === 'PERSISTED_PER_PORT')
        return gateStays(s, ['start_grant_answer_after_gate', 'late_start_grant_after_human_gate', 'late_grant_not_a_gate_release', 'decision02_cannot_prove_gate_absence',
          'start_grant_gate_conflict_unresolved', 'human_gate_record_not_persisted'], { decision02: p, grantGateConflict: 'UNRESOLVED_LATE_GRANT_PERSISTED' },
        [{ kind: 'OPERATOR_NOTICE', notice: 'START_GRANT_GATE_CONFLICT_UNRESOLVED' }]);
      return gateStays(s, ['start_grant_answer_after_gate', 'start_decision_02_existence_unproven', 'start_grant_gate_conflict_unresolved', 'human_gate_record_not_persisted'],
        { decision02: DECISION02_OF[p] });
    }
    return gateStays(s, ['start_decision_answer_unexpected']);
  }
  if (s.phase !== 'AWAITING_REGISTRATION_CLAIM' || s.decisionSlot !== 'CLAIMED_START_GRANT' || !pending) return gateFrom(s, ['start_decision_answer_unexpected']);
  if (e.decision !== 'START_GRANT') return gateFrom(s, ['start_decision_answer_invalid']);
  if (p !== 'PERSISTED_PER_PORT') return gateFrom({ ...s, decision02: DECISION02_OF[p] }, [p === 'UNKNOWN' ? 'start_grant_persistence_unknown' : 'start_grant_not_persisted']);
  return wStep('ADVANCED', issueW({ ...s, phase: 'START_DECISION_GRANTED', decision02: 'PERSISTED_PER_PORT' }), [], [], true);
}

// The answer of the 99 write, once: recorded or not (then the operator is told); the gate stays the gate.
function humanGateWritten(s: WatchdogStartState, e: Record<string, unknown>): WatchdogStep {
  if (s.phase !== 'HUMAN_GATE') return gateFrom(s, ['start_protocol_event_out_of_order']);
  if (s.gateRecord !== 'REQUESTED_99') return gateStays(s, ['human_gate_answer_unexpected']);
  if (e.persistence === 'PERSISTED_PER_PORT') return gateStays(s, ['human_gate_open'], { gateRecord: 'PERSISTED_PER_PORT' });
  return gateStays(s, ['human_gate_open', 'human_gate_record_not_persisted'], { gateRecord: 'NOT_PERSISTED' }, [{ kind: 'OPERATOR_NOTICE', notice: 'HUMAN_GATE_RECORD_NOT_PERSISTED' }]);
}

// --- Runner (R) --------------------------------------------------------------------------------------------------------
export const RUNNER_START_PHASES = Object.freeze(['IDLE', 'AUTH_VERIFIED', 'HANDOFF_01_VERIFIED', 'REGISTERED_TEST_ONLY', 'START_DECISION_VERIFIED', 'START_ELIGIBLE_TEST_ONLY', 'REFUSED'] as const);
export type RunnerStartPhase = (typeof RUNNER_START_PHASES)[number];
export interface RunnerStartState { readonly origin: 'TEST'; readonly phase: RunnerStartPhase; readonly expected: HandoffExpectation; readonly registryChecked: boolean; readonly reasons: readonly string[] }
export interface RunnerStep {
  readonly status: 'ADVANCED' | 'REFUSED';
  readonly state: RunnerStartState | undefined;
  readonly rules: readonly string[];
  // Never true in this scope: eligibility is not a permission to start.
  readonly startAllowed: false;
  readonly startRaceWithLaterGate: 'NOT_PROVEN';
  readonly authenticity: 'NOT_PROVEN';
  readonly linearity: typeof START_STATE_LINEARITY;
  readonly perRunExclusivity: 'NOT_PROVEN';
  // 01 and 02 cannot show that no gate was decided (a gate without a 99); a real start needs an independent authority.
  readonly gateAbsence: 'NOT_PROVEN';
  readonly startPrerequisite: 'INDEPENDENT_START_AUTHORITY_OR_GATE_FENCE_NOT_BOUND';
}
export type RunnerEvent =
  | { readonly kind: 'AUTH_VERIFIED'; readonly ok: boolean }
  | { readonly kind: 'HANDOFF_READ'; readonly files: readonly { readonly name: string; readonly text: string }[] }
  | { readonly kind: 'REGISTRY_READ'; readonly consumedNonceDigests: readonly string[] }
  | { readonly kind: 'REGISTERED'; readonly persistence: Persistence }
  | { readonly kind: 'CRASH_DETECTED' }
  | { readonly kind: 'TIMEOUT'; readonly what: string };
export function isIssuedRunnerStartState(v: unknown): v is RunnerStartState { return typeof v === 'object' && v !== null && ISSUED_R.has(v); }
export function isConsumedRunnerStartState(v: unknown): boolean { return typeof v === 'object' && v !== null && CONSUMED_R.has(v); }
const issueR = (s: Omit<RunnerStartState, 'origin'>): RunnerStartState => {
  const v = Object.freeze({ origin: 'TEST' as const, ...s, expected: Object.freeze({ ...s.expected }), reasons: Object.freeze([...s.reasons]) });
  ISSUED_R.add(v);
  return v;
};
const rStep = (status: RunnerStep['status'], state: RunnerStartState | undefined, rules: readonly string[]): RunnerStep => Object.freeze({
  status, state, rules: Object.freeze([...new Set(rules)]), startAllowed: false as const, startRaceWithLaterGate: 'NOT_PROVEN' as const, authenticity: 'NOT_PROVEN' as const,
  linearity: START_STATE_LINEARITY, perRunExclusivity: 'NOT_PROVEN' as const, gateAbsence: 'NOT_PROVEN' as const,
  startPrerequisite: 'INDEPENDENT_START_AUTHORITY_OR_GATE_FENCE_NOT_BOUND' as const,
});
const refuse = (s: RunnerStartState, rules: readonly string[]) => rStep('REFUSED', issueR({ phase: 'REFUSED', expected: s.expected, registryChecked: s.registryChecked, reasons: reasonsOf(rules) }), rules);

export function startRunnerProtocol(origin: unknown, expected: unknown): RunnerStep {
  if (origin === 'PRODUCTION') return rStep('REFUSED', undefined, ['production_start_protocol_not_bound', 'production_start_not_allowed']);
  if (origin !== 'TEST') return rStep('REFUSED', undefined, ['start_protocol_origin_invalid']);
  const x = (isPlainDataRecord(expected) ? expected : {}) as Record<string, unknown>;
  const probe = verifyHandoffSet([], x as unknown as HandoffExpectation);
  if (probe.status === 'INVALID') return rStep('REFUSED', undefined, ['runner_expectation_invalid', ...probe.rules]);
  return rStep('ADVANCED', issueR({ phase: 'IDLE', expected: x as unknown as HandoffExpectation, registryChecked: false, reasons: [] }), []);
}

export function stepRunnerStart(state: unknown, event: unknown): RunnerStep {
  if (!isIssuedRunnerStartState(state)) return rStep('REFUSED', undefined, ['start_state_not_issued']);
  if (CONSUMED_R.has(state)) return rStep('REFUSED', undefined, ['start_state_already_consumed']);
  CONSUMED_R.add(state);
  const s = state;
  if (s.phase === 'REFUSED') return rStep('REFUSED', issueR({ ...s }), ['runner_refused_terminal', ...s.reasons]);
  if (s.phase === 'START_ELIGIBLE_TEST_ONLY') return refuse(s, ['runner_eligible_terminal_no_further_step']);
  const schema = eventSchemaRules('runner', R_EVENT_FIELDS, event, 'runner_event_out_of_order');
  if (schema.length > 0) return refuse(s, schema);
  const e = event as Record<string, unknown>;
  try {
    if (e.kind === 'CRASH_DETECTED') return refuse(s, ['runner_crash_detected', 'no_automatic_recovery']);
    if (e.kind === 'TIMEOUT') return refuse(s, ['runner_start_protocol_timeout']);
    switch (s.phase) {
      case 'IDLE':
        if (e.kind !== 'AUTH_VERIFIED') return refuse(s, ['runner_event_out_of_order']);
        if (e.ok !== true) return refuse(s, ['runner_authorization_not_verified']);
        return rStep('ADVANCED', issueR({ ...s, phase: 'AUTH_VERIFIED' }), []);
      case 'AUTH_VERIFIED': {
        if (e.kind !== 'HANDOFF_READ') return refuse(s, ['runner_event_out_of_order']);
        const v = verifyHandoffSet(e.files, s.expected);
        if (v.status !== 'WATCH_STARTED_ONLY') return refuse(s, [v.status === 'INVALID' ? 'handoff_invalid' : v.status === 'NONE' ? 'handoff_01_absent' : 'handoff_not_watch_started_only', ...v.rules]);
        return rStep('ADVANCED', issueR({ ...s, phase: 'HANDOFF_01_VERIFIED' }), []);
      }
      case 'HANDOFF_01_VERIFIED':
        // Two events in this phase: the registry reading (duplicate nonce = replay), then the registration's persistence.
        if (e.kind === 'REGISTRY_READ') {
          const list = e.consumedNonceDigests as string[];
          if (list.includes(s.expected.nonceDigest as string)) return refuse(s, ['registry_nonce_already_consumed', 'replay_suspected']);
          if (new Set(list).size !== list.length) return refuse(s, ['registry_duplicate_nonce']);
          if (s.registryChecked) return refuse(s, ['registry_read_twice']);
          return rStep('ADVANCED', issueR({ ...s, registryChecked: true }), []);
        }
        if (e.kind !== 'REGISTERED') return refuse(s, ['runner_event_out_of_order']);
        if (!s.registryChecked) return refuse(s, ['registry_not_read_before_registration']);
        if (e.persistence !== 'PERSISTED_PER_PORT') return refuse(s, [e.persistence === 'UNKNOWN' ? 'registration_persistence_unknown' : 'registration_not_persisted']);
        return rStep('ADVANCED', issueR({ ...s, phase: 'REGISTERED_TEST_ONLY' }), []);
      case 'REGISTERED_TEST_ONLY': {
        if (e.kind !== 'HANDOFF_READ') return refuse(s, ['runner_event_out_of_order']);
        const v = verifyHandoffSet(e.files, s.expected);
        if (v.status === 'START_GRANTED') return rStep('ADVANCED', issueR({ ...s, phase: 'START_DECISION_VERIFIED' }), []);
        return refuse(s, [v.status === 'INVALID' ? 'handoff_invalid' : v.status === 'WATCH_STARTED_ONLY' ? 'start_decision_absent' :
          v.status === 'GATED_BEFORE_START_GRANT' ? 'start_decision_is_gate' : v.status === 'GATED_AFTER_START_GRANT' ? 'human_gate_after_start_grant' : 'handoff_01_absent', ...v.rules]);
      }
      case 'START_DECISION_VERIFIED': {
        // The last reading before eligibility: still exactly a grant and no gate record.
        if (e.kind !== 'HANDOFF_READ') return refuse(s, ['runner_event_out_of_order']);
        const v = verifyHandoffSet(e.files, s.expected);
        if (v.status !== 'START_GRANTED') return refuse(s, ['start_decision_changed_or_gated', ...v.rules]);
        return rStep('ADVANCED', issueR({ ...s, phase: 'START_ELIGIBLE_TEST_ONLY' }), ['start_eligible_test_only_not_a_start_permission',
          'gate_absence_not_proven_from_handoff', 'independent_start_authority_or_gate_fence_required']);
      }
      default:
        return refuse(s, ['runner_phase_unknown']);
    }
  } catch {
    return refuse(s, ['runner_start_protocol_internal_error']);
  }
}
