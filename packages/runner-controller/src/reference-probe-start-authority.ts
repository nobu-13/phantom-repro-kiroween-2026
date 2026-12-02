// HD-0036-B2-P3-C1 (WP_D_PRODUCTION_BINDING_B2_P3C1_CODE_ONLY): the Start Authority Safety Contract of Architecture A+F
// (one Start Authority serialises the Human Gate and the start; a fencing epoch per Authority incarnation). Pure state
// transition functions over plain-data events (answers of a FAKE port); the output is the next issued state and the
// actions a future driver would perform, as data. Nothing is read, written, locked, sent, started or signalled here; no
// driver, port, Native Helper or capability is bound (START_AUTHORITY_DRIVER_BOUND false, START_CAPABILITY_HOLDER_BOUND
// false, START_AUTHORITY_OR_GATE_FENCE_BOUND false, START_GRANT_AUTHORITY_BOUND false). PRODUCTION is always REFUSED.
//
// Phases and their meaning (no phase means that a workload started):
//   IDLE                            issued, nothing verified
//   AUTHZ_VERIFIED                  the fake authorization answer matched this run, nonce and authorization
//   JOURNAL_REPLAYED                the fake journal replay found no earlier record of this run; the fencing epoch is the
//                                   journal's last epoch + 1; the lock and the run reservation are asked for
//   RUN_RESERVED                    the fake lock was acquired and the run reservation created (per the fake port)
//   RUNNER_CONNECTED                a Runner connection whose peer identity matched per the fake port (NOT_PROVEN)
//   GRANT_RECEIVED                  the Watchdog's grant request for this run, nonce, authorization and epoch
//   COMMIT_REQUESTED                the start commit record was asked for (it may or may not exist until answered)
//   COMMIT_PERSISTED_PER_FAKE_PORT  the fake port answered PERSISTED (durability NOT_PROVEN); no GO yet
//   GO_ELIGIBLE_TEST_ONLY           no gate received, the commit persisted per the fake port, the Runner connected: a GO may
//                                   be prepared (the GO intent record is asked for first); not a start, not a permission
//   GO_REQUESTED_TEST_ONLY          the GO intent persisted per the fake port and the GO message was asked to be sent; from
//                                   here the workload start is UNKNOWN (a delivered GO is a message, not a start)
//   GO_DELIVERY_UNKNOWN             the GO send answered FAILED or UNKNOWN: it may have been delivered; never retried
//   RUNNER_START_CLAIMED_TEST_ONLY  the Runner's START_ACK: the Runner's claim, never an independent proof of a start
//   HUMAN_GATE                      terminal: no later event leads to a commit, a GO, a retry, a recovery or a stop. The
//                                   one exception is an observation record (HD-0036-B2-P3-C1-A1): the first valid
//                                   START_ACK of this run that was not recorded before is recorded once (WRITE_ACK_CLAIM,
//                                   plus RUNNER_GO_BYPASS_SUSPECTED when no GO was sent); every later START_ACK is
//                                   start_ack_duplicate_ignored and asks for nothing. Every other event asks for nothing.
// The serial queue: SERIAL_STEP is the Authority reaching its next own step. Between two SERIAL_STEPs other events (a gate)
// are received; the order the Authority sees is its receive order, never the order in which things happened elsewhere.
//
// Contract (P1, GO bypass): a GO is a message, not an OS enforcement (GO_IS_MESSAGE_NOT_OS_ENFORCEMENT). A Runner that can
// operate the VM itself can start the workload without any GO, so no phase here can exclude a start
// (RUNNER_GO_BYPASS_PREVENTION NOT_PROVEN). The start capability must be held by the Authority's UID only
// (START_CAPABILITY_HOLDER_REQUIRED AUTHORITY_UID_ONLY): a requirement, not a fact; nothing holds or separates it here
// (START_CAPABILITY_HOLDER_BOUND false). Until the separation is in place and proven, PRODUCTION is refused with
// runner_vm_capability_not_separated among its blockers.
// Contract (P1, commit / GO / gate): a gate received before the commit refuses the commit; a commit answered FAILED or
// UNKNOWN never leads to a GO (its existence is NOT_PROVEN); a gate after a persisted commit and before the GO is the Human
// Gate without a GO, and the commit record is kept (never deleted, overwritten or reused: START_UNCONFIRMED); after the GO
// request the workload start is UNKNOWN and nothing is retried. A Human Gate is not a stop of a running workload.
// Contract (crash): an Authority crash loses the in-memory state; assessAuthorityRestart reads the fake journal facts and
// is always the Human Gate (never a resume). A journal answer ABSENT is not a proof (durability NOT_PROVEN); an EOF of the
// Runner connection does not take a GO back.
// ACK de-duplication (HD-0036-B2-P3-C1-A1): the state carries ackClaim (NONE / RECORDED_ONCE); the claim is asked to be
// recorded at most once per run per chain of issued states. Across another OS process, a restart (beyond what the fake
// journal reports) or another module instance the de-duplication is NOT_PROVEN (ackDeduplication IN_MEMORY_SINGLE_PROCESS_ONLY).
// Schema immutability (HD-0036-B2-P3-C1-A1 P2): the outer schema table and every event's field table are frozen, so the
// published START_AUTHORITY_EVENT_FIELDS cannot replace or add a check.
// Single use: every issued state is stepped once (start_authority_state_already_consumed). The guarantee is an in-memory
// linearity constraint of this module instance in one OS process only (IN_MEMORY_SINGLE_PROCESS_ONLY): another OS
// process, a restart or another module instance is not covered; the run's exclusivity across them rests on the fake
// lock and reservation answers only (perRunExclusivity NOT_PROVEN).
import { isPlainDataRecord } from './canonical-digest.ts';
import { START_AUTHORITY_OR_GATE_FENCE_BOUND, START_GRANT_AUTHORITY_BOUND } from './reference-probe-start-protocol.ts';

export { START_AUTHORITY_OR_GATE_FENCE_BOUND, START_GRANT_AUTHORITY_BOUND };
export const START_AUTHORITY_DRIVER_BOUND = false as const;
export const GO_IS_MESSAGE_NOT_OS_ENFORCEMENT = true as const;
export const RUNNER_GO_BYPASS_PREVENTION = 'NOT_PROVEN' as const;
export const START_CAPABILITY_HOLDER_REQUIRED = 'AUTHORITY_UID_ONLY' as const;
export const START_CAPABILITY_HOLDER_BOUND = false as const;
export const START_AUTHORITY_LINEARITY = 'IN_MEMORY_SINGLE_PROCESS_ONLY' as const;
// The trust boundary of this contract: what it cannot show.
export const START_AUTHORITY_TRUST_BOUNDARY = Object.freeze({
  authoritySingleWriter: 'NOT_PROVEN', runnerGoBypassPrevention: 'NOT_PROVEN', lockOnRealOs: 'NOT_PROVEN', peerIdentity: 'NOT_PROVEN',
  journalDurability: 'NOT_PROVEN', realWorkloadStart: 'NOT_RUN', startGateRaceOnRealOs: 'NOT_PROVEN', nativeHelperInterface: 'FAKE_ONLY',
} as const);
// Why PRODUCTION is refused (never empty in this scope).
export const PRODUCTION_START_AUTHORITY_BLOCKERS = Object.freeze(['production_start_authority_not_bound', 'runner_vm_capability_not_separated', 'start_capability_holder_not_bound',
  'native_helper_not_bound', 'start_authority_or_gate_fence_not_bound'] as const);

export const START_AUTHORITY_PHASES = Object.freeze(['IDLE', 'AUTHZ_VERIFIED', 'JOURNAL_REPLAYED', 'RUN_RESERVED', 'RUNNER_CONNECTED', 'GRANT_RECEIVED', 'COMMIT_REQUESTED',
  'COMMIT_PERSISTED_PER_FAKE_PORT', 'GO_ELIGIBLE_TEST_ONLY', 'GO_REQUESTED_TEST_ONLY', 'GO_DELIVERY_UNKNOWN', 'RUNNER_START_CLAIMED_TEST_ONLY', 'HUMAN_GATE'] as const);
export type StartAuthorityPhase = (typeof START_AUTHORITY_PHASES)[number];
export type FakePersistence = 'PERSISTED_PER_FAKE_PORT' | 'FAILED' | 'UNKNOWN';
// The commit record per the fake port's answers.
export type CommitRecord = 'NOT_REQUESTED' | 'REQUESTED_UNCONFIRMED' | 'FAILED_EXISTENCE_NOT_PROVEN' | 'UNKNOWN_EXISTENCE_NOT_PROVEN' | 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED';
export type GoIntent = 'NOT_REQUESTED' | 'REQUESTED' | 'PERSISTED_PER_FAKE_PORT' | 'NOT_PERSISTED_EXISTENCE_NOT_PROVEN';
export type GoMessage = 'NOT_SENT' | 'SEND_REQUESTED' | 'DELIVERED_PER_FAKE_PORT' | 'DELIVERY_UNKNOWN';
// What can be said of the workload start (never STARTED): without a GO request a start is still not excluded (bypass).
export type WorkloadStart = 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED' | 'UNKNOWN' | 'RUNNER_CLAIMED_NOT_VERIFIED';
// Whether this run's START_ACK claim was already asked to be recorded (the Runner's claim; never a proof of a start).
export type AckClaim = 'NONE' | 'RECORDED_ONCE';
export type GatePhase = 'NONE' | 'BEFORE_COMMIT' | 'COMMIT_UNCONFIRMED' | 'AFTER_COMMIT_BEFORE_GO' | 'AFTER_GO_REQUESTED';
export interface AuthorityBinding { readonly runId: string; readonly nonceDigest: string; readonly authorizationDigest: string }
export interface StartAuthorityState {
  readonly origin: 'TEST';
  readonly phase: StartAuthorityPhase;
  readonly binding: AuthorityBinding;
  readonly epoch: number;
  // The Watchdog grant request's claim digest (NOT_RECORDED until a grant was received).
  readonly grantClaimDigest: string;
  readonly commit: CommitRecord;
  readonly goIntent: GoIntent;
  readonly go: GoMessage;
  readonly workloadStart: WorkloadStart;
  readonly ackClaim: AckClaim;
  readonly gatePhase: GatePhase;
  // The Authority's own receive order: how many events it took, and how many gates it received.
  readonly receiveSeq: number;
  readonly gatesReceived: number;
  readonly reasons: readonly string[];
}
export type AuthorityAction =
  | { readonly kind: 'ACQUIRE_LOCK_AND_RESERVE_RUN'; readonly runId: string; readonly nonceDigest: string; readonly epoch: number }
  | { readonly kind: 'WRITE_COMMIT'; readonly runId: string; readonly nonceDigest: string; readonly authorizationDigest: string; readonly epoch: number; readonly grantClaimDigest: string }
  | { readonly kind: 'WRITE_GO_INTENT'; readonly runId: string; readonly epoch: number }
  | { readonly kind: 'SEND_GO_TEST_ONLY'; readonly runId: string; readonly epoch: number }
  | { readonly kind: 'WRITE_ACK_CLAIM'; readonly runId: string; readonly epoch: number }
  | { readonly kind: 'WRITE_GATE_RECORD'; readonly runId: string; readonly epoch: number; readonly phase: GatePhase; readonly reasons: readonly string[] }
  | { readonly kind: 'OPERATOR_NOTICE'; readonly notice: 'HUMAN_GATE_DECIDED' | 'WORKLOAD_START_UNKNOWN' | 'GO_DELIVERY_UNKNOWN' | 'RUNNER_GO_BYPASS_SUSPECTED' };
export interface StartAuthorityStep {
  readonly status: 'ADVANCED' | 'HUMAN_GATE' | 'REFUSED';
  readonly state: StartAuthorityState | undefined;
  readonly rules: readonly string[];
  readonly actions: readonly AuthorityAction[];
  readonly workloadStart: WorkloadStart;
  readonly commitRecord: CommitRecord;
  readonly goMessage: GoMessage;
  readonly startAllowed: false;
  readonly ackIsProofOfStart: false;
  readonly humanGateIsStop: false;
  readonly autoRetry: 'NONE';
  readonly gateOccurrenceOrder: 'NOT_PROVEN';
  readonly gateAbsenceBeforeGo: 'NOT_PROVEN';
  readonly goIsMessageNotOsEnforcement: true;
  readonly runnerGoBypassPrevention: 'NOT_PROVEN';
  readonly startCapabilityHolderRequired: 'AUTHORITY_UID_ONLY';
  readonly startCapabilityHolderBound: false;
  readonly linearity: typeof START_AUTHORITY_LINEARITY;
  readonly perRunExclusivity: 'NOT_PROVEN';
  readonly ackDeduplication: typeof START_AUTHORITY_LINEARITY;
  readonly trustBoundary: typeof START_AUTHORITY_TRUST_BOUNDARY;
}

const ISSUED = new WeakSet<object>();
const CONSUMED = new WeakSet<object>();
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const REASON = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;
const MAX_EPOCH = 2 ** 31;
const PERSIST: readonly unknown[] = ['PERSISTED_PER_FAKE_PORT', 'FAILED', 'UNKNOWN'];
const reasonsOf = (r: readonly string[]) => Object.freeze([...new Set(r.filter((x) => typeof x === 'string' && REASON.test(x)))].sort());
const bindingValid = (b: unknown): b is AuthorityBinding => isPlainDataRecord(b) && Object.keys(b).sort().join(',') === 'authorizationDigest,nonceDigest,runId' &&
  typeof b.runId === 'string' && RUN_ID.test(b.runId) && typeof b.nonceDigest === 'string' && DIGEST.test(b.nonceDigest) && typeof b.authorizationDigest === 'string' && DIGEST.test(b.authorizationDigest);

// --- Closed event schemas --------------------------------------------------------------------------------------------
type Check = (v: unknown) => boolean;
const oneOf = (...xs: readonly string[]): Check => (v) => typeof v === 'string' && xs.includes(v);
const isRunId: Check = (v) => typeof v === 'string' && RUN_ID.test(v);
const isDigest: Check = (v) => typeof v === 'string' && DIGEST.test(v);
const isEpoch: Check = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= MAX_EPOCH;
const isCount: Check = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < MAX_EPOCH;
const isBool: Check = (v) => typeof v === 'boolean';
const isReason: Check = (v) => typeof v === 'string' && REASON.test(v);
const isReasons: Check = (v) => Array.isArray(v) && v.length >= 1 && v.length <= 32 && v.every((x) => typeof x === 'string' && REASON.test(x));
const isPersist: Check = (v) => PERSIST.includes(v);
const RUN = { runId: isRunId, nonceDigest: isDigest };
const FULL = { ...RUN, authorizationDigest: isDigest };
const EVENT_FIELDS: Readonly<Record<string, Readonly<Record<string, Check>>>> = {
  AUTHZ_VERIFIED: { ok: isBool, ...FULL },
  JOURNAL_REPLAYED: { result: oneOf('CLEAN_NO_PRIOR_RECORD', 'PRIOR_RECORD_FOR_RUN', 'TORN_OR_INVALID', 'UNKNOWN'), lastEpoch: isCount },
  RUN_RESERVED: { ...RUN, epoch: isEpoch, lock: oneOf('ACQUIRED_PER_FAKE_PORT', 'HELD_BY_OTHER', 'FAILED', 'UNKNOWN'), reservation: oneOf('CREATED_PER_FAKE_PORT', 'ALREADY_EXISTS', 'FAILED', 'UNKNOWN') },
  RUNNER_READY: { ...FULL, epoch: isEpoch, peerIdentity: oneOf('MATCHES_RUNNER_UID_PER_FAKE_PORT', 'MISMATCH', 'UNAVAILABLE') },
  GRANT_REQUEST: { ...FULL, epoch: isEpoch, claimDigest: isDigest },
  GATE_REQUEST: { ...RUN, epoch: isEpoch, reasons: isReasons, sourceSeq: isCount },
  SERIAL_STEP: { epoch: isEpoch },
  COMMIT_RESULT: { epoch: isEpoch, persistence: isPersist },
  GO_INTENT_RESULT: { epoch: isEpoch, persistence: isPersist },
  GO_DELIVERY_RESULT: { epoch: isEpoch, delivery: oneOf('DELIVERED_PER_FAKE_PORT', 'FAILED', 'UNKNOWN') },
  START_ACK: { ...RUN, epoch: isEpoch, claim: oneOf('WORKLOAD_STARTED') },
  RUNNER_DISCONNECTED: { epoch: isEpoch },
  WATCHDOG_LOST: { epoch: isEpoch },
  TIMEOUT: { epoch: isEpoch, what: isReason },
};
// Frozen inside and out: no check can be replaced, added or removed through the published table.
export const START_AUTHORITY_EVENT_FIELDS: Readonly<Record<string, Readonly<Record<string, Check>>>> = Object.freeze(
  Object.fromEntries(Object.entries(EVENT_FIELDS).map(([kind, fields]) => [kind, Object.freeze({ ...fields })])));
// [] when the event has its kind's closed form.
export function startAuthorityEventSchemaRules(event: unknown): readonly string[] {
  if (!isPlainDataRecord(event)) return ['authority_event_not_plain_data'];
  const kind = event.kind;
  if (typeof kind !== 'string' || !Object.hasOwn(START_AUTHORITY_EVENT_FIELDS, kind)) return ['authority_event_kind_unknown'];
  const fields = START_AUTHORITY_EVENT_FIELDS[kind] as Readonly<Record<string, Check>>;
  const k = kind.toLowerCase();
  if (Object.keys(event).sort().join(',') !== ['kind', ...Object.keys(fields)].sort().join(',')) return [`authority_event_keys_invalid:${k}`];
  return Object.entries(fields).filter(([name, check]) => !check(event[name])).map(([name]) => `authority_event_field_invalid:${k}.${name.toLowerCase()}`);
}

// --- Issuance, single use, steps ---------------------------------------------------------------------------------------
export function isIssuedStartAuthorityState(v: unknown): v is StartAuthorityState { return typeof v === 'object' && v !== null && ISSUED.has(v); }
export function isConsumedStartAuthorityState(v: unknown): boolean { return typeof v === 'object' && v !== null && CONSUMED.has(v); }
const issue = (s: Omit<StartAuthorityState, 'origin'>): StartAuthorityState => {
  const v = Object.freeze({ origin: 'TEST' as const, ...s, binding: Object.freeze({ ...s.binding }), reasons: Object.freeze([...s.reasons]) });
  ISSUED.add(v);
  return v;
};
const step = (status: StartAuthorityStep['status'], state: StartAuthorityState | undefined, rules: readonly string[], actions: readonly AuthorityAction[] = []): StartAuthorityStep => Object.freeze({
  status, state, rules: Object.freeze([...new Set(rules)]), actions: Object.freeze(actions.map((a) => Object.freeze({ ...a }))),
  workloadStart: state?.workloadStart ?? 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED', commitRecord: state?.commit ?? 'NOT_REQUESTED', goMessage: state?.go ?? 'NOT_SENT',
  startAllowed: false as const, ackIsProofOfStart: false as const, humanGateIsStop: false as const, autoRetry: 'NONE' as const,
  gateOccurrenceOrder: 'NOT_PROVEN' as const, gateAbsenceBeforeGo: 'NOT_PROVEN' as const, goIsMessageNotOsEnforcement: GO_IS_MESSAGE_NOT_OS_ENFORCEMENT,
  runnerGoBypassPrevention: RUNNER_GO_BYPASS_PREVENTION, startCapabilityHolderRequired: START_CAPABILITY_HOLDER_REQUIRED, startCapabilityHolderBound: START_CAPABILITY_HOLDER_BOUND,
  linearity: START_AUTHORITY_LINEARITY, perRunExclusivity: 'NOT_PROVEN' as const, ackDeduplication: START_AUTHORITY_LINEARITY, trustBoundary: START_AUTHORITY_TRUST_BOUNDARY,
});
const refused = (rules: readonly string[]) => step('REFUSED', undefined, rules);

export function startAuthority(origin: unknown, binding: unknown): StartAuthorityStep {
  if (origin === 'PRODUCTION') return refused([...PRODUCTION_START_AUTHORITY_BLOCKERS]);
  if (origin !== 'TEST') return refused(['start_authority_origin_invalid']);
  if (!bindingValid(binding)) return refused(['start_authority_binding_invalid']);
  return step('ADVANCED', issue({ phase: 'IDLE', binding, epoch: 0, grantClaimDigest: 'NOT_RECORDED', commit: 'NOT_REQUESTED', goIntent: 'NOT_REQUESTED', go: 'NOT_SENT', workloadStart: 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED', ackClaim: 'NONE',
    gatePhase: 'NONE', receiveSeq: 0, gatesReceived: 0, reasons: [] }), []);
}

// The phase a gate gets from what was asked for so far (the order the Authority received, not the order things happened).
const gatePhaseOf = (s: StartAuthorityState): GatePhase =>
  s.go !== 'NOT_SENT' ? 'AFTER_GO_REQUESTED' : s.commit === 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED' ? 'AFTER_COMMIT_BEFORE_GO' : s.commit !== 'NOT_REQUESTED' ? 'COMMIT_UNCONFIRMED' : 'BEFORE_COMMIT';

// The Human Gate from a live state: recorded, told, never a stop, never a retry; the commit record is kept as it is.
function gate(s: StartAuthorityState, reasons: readonly string[], change: Partial<Omit<StartAuthorityState, 'origin' | 'phase' | 'binding' | 'epoch'>> = {}, extra: readonly AuthorityAction[] = []): StartAuthorityStep {
  const t = { ...s, ...change };
  const phase = gatePhaseOf(t);
  const rules = [...reasons];
  if (phase === 'BEFORE_COMMIT') rules.push('commit_not_requested_no_go');
  if (phase === 'COMMIT_UNCONFIRMED') rules.push('commit_existence_not_proven', 'no_go_after_unconfirmed_commit');
  if (phase === 'AFTER_COMMIT_BEFORE_GO') rules.push('commit_kept_start_unconfirmed', 'commit_not_deleted_overwritten_or_reused', 'no_go_after_gate');
  if (phase === 'AFTER_GO_REQUESTED') rules.push('workload_start_unknown', 'human_gate_is_not_a_stop', 'go_not_retried');
  if (t.workloadStart === 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED') rules.push('runner_go_bypass_not_excluded');
  const r = reasonsOf(rules);
  const actions: AuthorityAction[] = [...extra, { kind: 'WRITE_GATE_RECORD', runId: s.binding.runId, epoch: s.epoch, phase, reasons: r }, { kind: 'OPERATOR_NOTICE', notice: 'HUMAN_GATE_DECIDED' }];
  if (t.workloadStart === 'UNKNOWN') actions.push({ kind: 'OPERATOR_NOTICE', notice: 'WORKLOAD_START_UNKNOWN' });
  return step('HUMAN_GATE', issue({ ...t, phase: 'HUMAN_GATE', gatePhase: phase, receiveSeq: s.receiveSeq + 1, reasons: r }), r, actions);
}
// The gate stays the gate on a fresh issued state and asks for nothing, with one exception: the first valid START_ACK of
// this run not recorded before is recorded once as the Runner's claim (an observation, never a start, commit, GO, retry
// or recovery). Every later START_ACK is a duplicate and asks for nothing.
function gateStays(s: StartAuthorityState, e: Record<string, unknown>, schema: readonly string[]): StartAuthorityStep {
  const rules = ['human_gate_terminal', ...schema];
  const actions: AuthorityAction[] = [];
  let workloadStart = s.workloadStart;
  let ackClaim = s.ackClaim;
  if (schema.length === 0 && e.kind === 'START_ACK' && e.runId === s.binding.runId && e.nonceDigest === s.binding.nonceDigest && e.epoch === s.epoch) {
    rules.push('start_ack_is_runner_claim_not_proof');
    if (s.ackClaim === 'RECORDED_ONCE') rules.push('start_ack_duplicate_ignored', 'ack_deduplication_in_memory_only');
    else {
      if (s.go === 'NOT_SENT') { rules.push('start_ack_without_go', 'runner_go_bypass_suspected'); actions.push({ kind: 'OPERATOR_NOTICE', notice: 'RUNNER_GO_BYPASS_SUSPECTED' }); }
      rules.push('start_ack_observation_recorded_once');
      workloadStart = 'RUNNER_CLAIMED_NOT_VERIFIED';
      ackClaim = 'RECORDED_ONCE';
      actions.push({ kind: 'WRITE_ACK_CLAIM', runId: s.binding.runId, epoch: s.epoch });
    }
  } else if (schema.length === 0 && e.kind === 'START_ACK') rules.push('start_ack_binding_or_epoch_mismatch_ignored');
  if (schema.length === 0 && e.kind === 'GATE_REQUEST') rules.push('gate_request_after_gate');
  return step('HUMAN_GATE', issue({ ...s, workloadStart, ackClaim, receiveSeq: s.receiveSeq + 1 }), rules, actions);
}

const fenceRules = (s: StartAuthorityState, e: Record<string, unknown>): string[] => {
  const out: string[] = [];
  if (Object.hasOwn(e, 'runId') && e.runId !== s.binding.runId) out.push('binding_mismatch:run');
  if (Object.hasOwn(e, 'nonceDigest') && e.nonceDigest !== s.binding.nonceDigest) out.push('binding_mismatch:nonce');
  if (Object.hasOwn(e, 'authorizationDigest') && e.authorizationDigest !== s.binding.authorizationDigest) out.push('binding_mismatch:authorization');
  if (Object.hasOwn(e, 'epoch') && typeof e.epoch === 'number' && e.epoch < s.epoch) out.push('fencing_epoch_stale');
  if (Object.hasOwn(e, 'epoch') && typeof e.epoch === 'number' && e.epoch > s.epoch) out.push('fencing_epoch_unknown');
  return out;
};

const PRE_RESERVATION: readonly StartAuthorityPhase[] = ['IDLE', 'AUTHZ_VERIFIED', 'JOURNAL_REPLAYED'];
const BEFORE_GO: readonly StartAuthorityPhase[] = ['RUN_RESERVED', 'RUNNER_CONNECTED', 'GRANT_RECEIVED', 'COMMIT_REQUESTED', 'COMMIT_PERSISTED_PER_FAKE_PORT', 'GO_ELIGIBLE_TEST_ONLY'];

export function stepStartAuthority(state: unknown, event: unknown): StartAuthorityStep {
  if (!isIssuedStartAuthorityState(state)) return refused(['start_authority_state_not_issued']);
  if (CONSUMED.has(state)) return refused(['start_authority_state_already_consumed', ...(state.phase === 'HUMAN_GATE' ? ['human_gate_terminal'] : [])]);
  CONSUMED.add(state);
  const s = state;
  const schema = startAuthorityEventSchemaRules(event);
  const e = (schema.length === 0 ? event : {}) as Record<string, unknown>;
  if (s.phase === 'HUMAN_GATE') return gateStays(s, e, schema);
  // Before the reservation nothing exists to gate: every unmet condition is a refusal.
  if (PRE_RESERVATION.includes(s.phase)) {
    if (schema.length > 0) return refused(schema);
    return preReservation(s, e);
  }
  if (schema.length > 0) return gate(s, schema);
  try {
    return reserved(s, e);
  } catch {
    return gate(s, ['start_authority_internal_error']);
  }
}

function preReservation(s: StartAuthorityState, e: Record<string, unknown>): StartAuthorityStep {
  if (s.phase === 'IDLE') {
    if (e.kind !== 'AUTHZ_VERIFIED') return refused(['authority_event_out_of_order']);
    const f = fenceRules(s, e);
    if (f.length > 0) return refused(f);
    if (e.ok !== true) return refused(['authorization_not_verified']);
    return step('ADVANCED', issue({ ...s, phase: 'AUTHZ_VERIFIED', receiveSeq: s.receiveSeq + 1 }), []);
  }
  if (s.phase === 'AUTHZ_VERIFIED') {
    if (e.kind !== 'JOURNAL_REPLAYED') return refused(['authority_event_out_of_order']);
    // A record of this run in the journal is a restart or a replay: never resumed here (assessAuthorityRestart).
    if (e.result === 'PRIOR_RECORD_FOR_RUN') return refused(['journal_prior_record_for_run', 'restart_or_replay_not_resumed']);
    if (e.result !== 'CLEAN_NO_PRIOR_RECORD') return refused([e.result === 'UNKNOWN' ? 'journal_replay_unknown' : 'journal_torn_or_invalid']);
    const epoch = (e.lastEpoch as number) + 1;
    return step('ADVANCED', issue({ ...s, phase: 'JOURNAL_REPLAYED', epoch, receiveSeq: s.receiveSeq + 1 }), ['fencing_epoch_assigned'],
      [{ kind: 'ACQUIRE_LOCK_AND_RESERVE_RUN', runId: s.binding.runId, nonceDigest: s.binding.nonceDigest, epoch }]);
  }
  // JOURNAL_REPLAYED: the lock and the reservation answer.
  if (e.kind !== 'RUN_RESERVED') return refused(['authority_event_out_of_order']);
  const f = fenceRules(s, e);
  if (f.length > 0) return refused(f);
  // Another Authority holds the lock: this instance does nothing at all.
  if (e.lock === 'HELD_BY_OTHER') return refused(['authority_lock_held_by_other', 'second_authority_instance']);
  if (e.lock !== 'ACQUIRED_PER_FAKE_PORT') return refused([e.lock === 'UNKNOWN' ? 'authority_lock_unknown' : 'authority_lock_failed']);
  if (e.reservation === 'ALREADY_EXISTS') return refused(['run_reservation_exists', 'replay_or_double_start']);
  if (e.reservation !== 'CREATED_PER_FAKE_PORT') return refused([e.reservation === 'UNKNOWN' ? 'run_reservation_unknown' : 'run_reservation_failed']);
  return step('ADVANCED', issue({ ...s, phase: 'RUN_RESERVED', receiveSeq: s.receiveSeq + 1 }), ['lock_and_reservation_per_fake_port_not_proven']);
}

function reserved(s: StartAuthorityState, e: Record<string, unknown>): StartAuthorityStep {
  const kind = e.kind as string;
  // A gate is honoured whatever its binding or epoch (fail-closed); it is recorded in the Authority's receive order.
  if (kind === 'GATE_REQUEST') {
    const f = fenceRules(s, e).map((x) => `gate_request_${x}`);
    const order = s.go === 'NOT_SENT' ? [] : ['gate_received_after_go_request', 'gate_occurrence_order_not_proven'];
    return gate(s, ['human_gate_requested', ...(e.reasons as string[]), ...f, ...order], { gatesReceived: s.gatesReceived + 1 });
  }
  const f = fenceRules(s, e);
  if (f.length > 0) return gate(s, f);
  if (kind === 'RUNNER_DISCONNECTED') return gate(s, ['runner_disconnected', ...(s.go === 'NOT_SENT' ? [] : ['eof_does_not_take_back_go'])]);
  if (kind === 'WATCHDOG_LOST') return gate(s, ['watchdog_lost']);
  if (kind === 'TIMEOUT') return gate(s, ['start_authority_timeout', `timeout:${e.what as string}`]);
  if (kind === 'START_ACK') {
    // The Runner's claim; without a GO request it is a start the Authority did not send (bypass suspected).
    if (BEFORE_GO.includes(s.phase))
      return gate(s, ['start_ack_without_go', 'runner_go_bypass_suspected', 'start_ack_is_runner_claim_not_proof'], { workloadStart: 'RUNNER_CLAIMED_NOT_VERIFIED', ackClaim: 'RECORDED_ONCE' },
        [{ kind: 'WRITE_ACK_CLAIM', runId: s.binding.runId, epoch: s.epoch }, { kind: 'OPERATOR_NOTICE', notice: 'RUNNER_GO_BYPASS_SUSPECTED' }]);
    if (s.ackClaim === 'RECORDED_ONCE') return gate(s, ['start_ack_twice', 'start_ack_duplicate_ignored']);
    return step('ADVANCED', issue({ ...s, phase: 'RUNNER_START_CLAIMED_TEST_ONLY', workloadStart: 'RUNNER_CLAIMED_NOT_VERIFIED', ackClaim: 'RECORDED_ONCE', receiveSeq: s.receiveSeq + 1 }),
      ['start_ack_is_runner_claim_not_proof', 'workload_start_not_independently_verified'], [{ kind: 'WRITE_ACK_CLAIM', runId: s.binding.runId, epoch: s.epoch }]);
  }
  const next = (phase: StartAuthorityPhase, change: Partial<StartAuthorityState>, rules: readonly string[], actions: readonly AuthorityAction[] = []) =>
    step('ADVANCED', issue({ ...s, ...change, phase, receiveSeq: s.receiveSeq + 1 }), rules, actions);
  switch (s.phase) {
    case 'RUN_RESERVED':
      if (kind !== 'RUNNER_READY') return gate(s, ['authority_event_out_of_order']);
      if (e.peerIdentity !== 'MATCHES_RUNNER_UID_PER_FAKE_PORT') return gate(s, [e.peerIdentity === 'MISMATCH' ? 'runner_peer_identity_mismatch' : 'runner_peer_identity_unavailable']);
      return next('RUNNER_CONNECTED', {}, ['runner_peer_identity_per_fake_port_not_proven']);
    case 'RUNNER_CONNECTED':
      if (kind === 'RUNNER_READY') return gate(s, ['runner_connected_twice']);
      if (kind !== 'GRANT_REQUEST') return gate(s, ['authority_event_out_of_order']);
      return next('GRANT_RECEIVED', { grantClaimDigest: e.claimDigest as string }, ['grant_is_watchdog_request_not_start']);
    case 'GRANT_RECEIVED':
      // One grant per run. A gate received before this step already ended in the Human Gate: no commit after a gate.
      if (kind === 'GRANT_REQUEST') return gate(s, ['grant_received_twice']);
      if (kind !== 'SERIAL_STEP') return gate(s, ['authority_event_out_of_order']);
      return next('COMMIT_REQUESTED', { commit: 'REQUESTED_UNCONFIRMED' }, ['commit_requested_existence_unconfirmed'],
        [{ kind: 'WRITE_COMMIT', runId: s.binding.runId, nonceDigest: s.binding.nonceDigest, authorizationDigest: s.binding.authorizationDigest, epoch: s.epoch, grantClaimDigest: s.grantClaimDigest }]);
    case 'COMMIT_REQUESTED':
      if (kind !== 'COMMIT_RESULT') return gate(s, ['authority_event_out_of_order']);
      if (e.persistence === 'PERSISTED_PER_FAKE_PORT') return next('COMMIT_PERSISTED_PER_FAKE_PORT', { commit: 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED' }, ['commit_durability_not_proven']);
      return gate(s, [e.persistence === 'UNKNOWN' ? 'commit_persistence_unknown' : 'commit_not_persisted'],
        { commit: e.persistence === 'UNKNOWN' ? 'UNKNOWN_EXISTENCE_NOT_PROVEN' : 'FAILED_EXISTENCE_NOT_PROVEN' });
    case 'COMMIT_PERSISTED_PER_FAKE_PORT':
      if (kind !== 'SERIAL_STEP') return gate(s, ['authority_event_out_of_order']);
      return next('GO_ELIGIBLE_TEST_ONLY', {}, ['go_eligible_test_only_not_a_start', 'gate_absence_not_proven_only_none_received']);
    case 'GO_ELIGIBLE_TEST_ONLY':
      if (kind === 'SERIAL_STEP') {
        if (s.goIntent !== 'NOT_REQUESTED') return gate(s, ['go_intent_requested_twice']);
        return next('GO_ELIGIBLE_TEST_ONLY', { goIntent: 'REQUESTED' }, ['go_intent_before_go'], [{ kind: 'WRITE_GO_INTENT', runId: s.binding.runId, epoch: s.epoch }]);
      }
      if (kind !== 'GO_INTENT_RESULT' || s.goIntent !== 'REQUESTED') return gate(s, ['authority_event_out_of_order']);
      if (e.persistence !== 'PERSISTED_PER_FAKE_PORT')
        return gate(s, [e.persistence === 'UNKNOWN' ? 'go_intent_persistence_unknown' : 'go_intent_not_persisted', 'go_not_sent'], { goIntent: 'NOT_PERSISTED_EXISTENCE_NOT_PROVEN' });
      // The GO request: from here a start can neither be confirmed nor excluded.
      return next('GO_REQUESTED_TEST_ONLY', { goIntent: 'PERSISTED_PER_FAKE_PORT', go: 'SEND_REQUESTED', workloadStart: 'UNKNOWN' },
        ['go_is_message_not_os_enforcement', 'workload_start_unknown', 'gate_absence_not_proven_only_none_received'], [{ kind: 'SEND_GO_TEST_ONLY', runId: s.binding.runId, epoch: s.epoch }]);
    case 'GO_REQUESTED_TEST_ONLY':
      if (kind === 'GO_DELIVERY_RESULT' && s.go === 'SEND_REQUESTED') {
        if (e.delivery === 'DELIVERED_PER_FAKE_PORT') return next('GO_REQUESTED_TEST_ONLY', { go: 'DELIVERED_PER_FAKE_PORT' }, ['go_delivered_is_not_a_start', 'workload_start_unknown']);
        return next('GO_DELIVERY_UNKNOWN', { go: 'DELIVERY_UNKNOWN' }, ['go_delivery_unknown', 'workload_start_unknown', 'go_not_retried'], [{ kind: 'OPERATOR_NOTICE', notice: 'GO_DELIVERY_UNKNOWN' }]);
      }
      if (kind === 'SERIAL_STEP') return next('GO_REQUESTED_TEST_ONLY', {}, ['go_not_retried']);
      return gate(s, ['authority_event_out_of_order']);
    case 'GO_DELIVERY_UNKNOWN':
    case 'RUNNER_START_CLAIMED_TEST_ONLY':
      if (kind === 'SERIAL_STEP') return next(s.phase, {}, ['go_not_retried']);
      return gate(s, ['authority_event_out_of_order']);
    default:
      return gate(s, ['start_authority_phase_unknown']);
  }
}

// --- After an Authority crash ------------------------------------------------------------------------------------------
// What a fake journal replay reports for this run after a crash (each record per the fake port: ABSENT is no proof).
export type JournalFact = 'ABSENT_PER_FAKE_PORT' | 'PRESENT_PER_FAKE_PORT' | 'UNKNOWN';
export interface AuthorityJournalFacts { readonly reservation: JournalFact; readonly commit: JournalFact; readonly goIntent: JournalFact; readonly ackClaim: JournalFact; readonly gateRecord: JournalFact }
const FACT: readonly unknown[] = ['ABSENT_PER_FAKE_PORT', 'PRESENT_PER_FAKE_PORT', 'UNKNOWN'];
const JOURNAL_KEYS = 'ackClaim,commit,gateRecord,goIntent,reservation';
// Always the Human Gate (never a resume, a retry or a new GO); the commit is kept, never reused.
export function assessAuthorityRestart(origin: unknown, binding: unknown, lastEpoch: unknown, journal: unknown): StartAuthorityStep {
  if (origin === 'PRODUCTION') return refused([...PRODUCTION_START_AUTHORITY_BLOCKERS]);
  if (origin !== 'TEST') return refused(['start_authority_origin_invalid']);
  if (!bindingValid(binding)) return refused(['start_authority_binding_invalid']);
  if (!isCount(lastEpoch)) return refused(['journal_last_epoch_invalid']);
  if (!isPlainDataRecord(journal) || Object.keys(journal).sort().join(',') !== JOURNAL_KEYS || !Object.values(journal).every((v) => FACT.includes(v))) return refused(['journal_facts_invalid']);
  const j = journal as unknown as AuthorityJournalFacts;
  const rules = ['authority_restart_not_resumed', 'journal_absence_not_proof', 'go_not_retried'];
  // GO intent precedes every GO send: ABSENT (per the fake port) means this Authority did not send a GO; still no proof.
  const workloadStart: WorkloadStart = j.ackClaim === 'PRESENT_PER_FAKE_PORT' ? 'RUNNER_CLAIMED_NOT_VERIFIED' : j.goIntent === 'ABSENT_PER_FAKE_PORT' && j.ackClaim === 'ABSENT_PER_FAKE_PORT' ? 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED' : 'UNKNOWN';
  const commit: CommitRecord = j.commit === 'PRESENT_PER_FAKE_PORT' ? 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED' : j.commit === 'UNKNOWN' ? 'UNKNOWN_EXISTENCE_NOT_PROVEN' : 'NOT_REQUESTED';
  if (j.commit === 'PRESENT_PER_FAKE_PORT') rules.push('commit_kept_start_unconfirmed', 'commit_not_deleted_overwritten_or_reused');
  if (j.commit === 'UNKNOWN') rules.push('commit_existence_not_proven');
  if (workloadStart === 'UNKNOWN') rules.push('workload_start_unknown', 'go_delivery_not_known_after_crash');
  if (workloadStart === 'RUNNER_CLAIMED_NOT_VERIFIED') rules.push('start_ack_is_runner_claim_not_proof');
  if (workloadStart === 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED') rules.push('runner_go_bypass_not_excluded');
  if (j.ackClaim === 'PRESENT_PER_FAKE_PORT' && j.goIntent !== 'PRESENT_PER_FAKE_PORT') rules.push('start_ack_without_go', 'runner_go_bypass_suspected');
  if (j.gateRecord !== 'ABSENT_PER_FAKE_PORT') rules.push('gate_record_present_or_unknown');
  const go: GoMessage = j.goIntent === 'ABSENT_PER_FAKE_PORT' ? 'NOT_SENT' : 'DELIVERY_UNKNOWN';
  const plain: Omit<StartAuthorityState, 'origin'> = { phase: 'HUMAN_GATE', binding, epoch: (lastEpoch as number) + 1, grantClaimDigest: 'NOT_RECORDED', commit, goIntent: j.goIntent === 'PRESENT_PER_FAKE_PORT' ? 'PERSISTED_PER_FAKE_PORT' : j.goIntent === 'UNKNOWN' ? 'NOT_PERSISTED_EXISTENCE_NOT_PROVEN' : 'NOT_REQUESTED',
    go, workloadStart, ackClaim: j.ackClaim === 'PRESENT_PER_FAKE_PORT' ? 'RECORDED_ONCE' : 'NONE', gatePhase: 'NONE', receiveSeq: 0, gatesReceived: 0, reasons: reasonsOf(rules) };
  const actions: AuthorityAction[] = [{ kind: 'OPERATOR_NOTICE', notice: 'HUMAN_GATE_DECIDED' }];
  if (workloadStart === 'UNKNOWN') actions.push({ kind: 'OPERATOR_NOTICE', notice: 'WORKLOAD_START_UNKNOWN' });
  return step('HUMAN_GATE', issue({ ...plain, gatePhase: gatePhaseOf(plain as StartAuthorityState) }), rules, actions);
}
