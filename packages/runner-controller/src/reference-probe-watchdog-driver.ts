// HD-0036-A WP-5 (WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY): the driver of the external Watchdog decision core
// (reference-probe-watchdog.ts) over an injected operations port. In this scope the only port is a FAKE issued by
// issueFakeWatchdogOperations (in-memory answers); no OS operations port exists and none is bound
// (WATCHDOG_OS_OPERATIONS_BOUND false; driveWatchdogStepProduction always REFUSED, nothing asked). This module sends no
// signal, reads no process table, reads no clock, runs no Lima command and touches no file.
//
// One call = one step: observe (heartbeat, identity, reap, group, VM, host agent; each through the port, each answer
// checked), decide (decideWatchdogStep), then at most one request through the port:
//   REQUEST_TERM / REQUEST_KILL   the port is asked to REQUEST the signal. The answer REQUESTED only moves the phase on
//                                 (TERM_REQUESTED / KILL_REQUESTED); it never says that anything stopped. The end is
//                                 confirmed only by later observations (the pid gone in the same boot session, reaped,
//                                 the process group gone). Any other answer or a throw is HUMAN_GATE.
//   REQUEST_VM_STOP_DELETE        a VM stop is NOT_IMPLEMENTED (lima-command.ts defines no stop operation and is not
//                                 changed). The driver only observes the VM, its instance directory and its host agent:
//                                 when all are reported gone and the ownership is resolved, the run is DONE with no VM
//                                 residue reported; otherwise HUMAN_GATE with vm_stop_not_implemented.
// HD-0036-B1 (WP_D_PRODUCTION_BINDING_B1_CODE_ONLY):
//   Capability separation  the FAKE port is built inside this module from a JSON text only (HD-0036-B1-A2 P2:
//                 issueFakeWatchdogOperations(scriptJson), at most 16 KiB, parsed here and checked against a closed
//                 schema). Any other input (an object, a Proxy, a function, a String object) is refused without being
//                 read, so no trap, getter or callback ever runs; the answers are only the parsed values. Its origin is
//                 TEST. No PRODUCTION operations port exists or can be issued here; the driver
//                 refuses a port it did not issue and a state whose ownership view has another origin.
//   Ownership     the caller no longer states the ownership: the state carries a VerifiedOwnershipView derived from the
//                 registry, ledger and journal (reference-probe-watchdog-ownership.ts). A state with a plain ownership
//                 value is REFUSED; a missing, unissued or mismatching view (another run or VM) is a Human Gate before any
//                 request. A replayed view is consistency, not authenticity (NOT_PROVEN).
//   A fake answer REQUESTED or CONFIRMED is never a real-OS result (signalDelivery NOT_PROVEN, osOperationsPerformed 0).
//   Target authorization (HD-0036-B1-A2 P1)  before a TERM or KILL request the target must be bound to the run by the
//                 evidence (watchdogTargetBindingRules, reference-probe-watchdog-ownership.ts): an UNCONFIRMED or
//                 NONE_RECORDED ownership, a session or pid the view does not bind, a target that is a child process of
//                 the journal, and an unverified Runner identity source are each a Human Gate with no request. No source
//                 of the Runner's identity exists in this scope, so the driver never requests a signal; the TERM / KILL
//                 transitions themselves are the pure decision core's (reference-probe-watchdog.ts) and tested there.
//   Phase provenance and terminal evidence (HD-0036-B1-A3)  the caller's phase is not lifecycle evidence. Only
//                 MONITORING (no lifecycle claim) is driven; any other phase a caller hands in (TERM_REQUESTED,
//                 KILL_REQUESTED, REAP_CHECKED, GROUP_CHECKED, VM_STOP_DELETE_REQUESTED, DONE) claims earlier requests,
//                 observations or an end that nothing here can verify (no durable lifecycle evidence exists in this
//                 scope, WATCHDOG_LIFECYCLE_EVIDENCE_AVAILABLE false): Human Gate phase_provenance_not_verified, before
//                 the ownership view and before any port. An unknown phase is phase_invalid. The driver never returns
//                 DONE: a residue check that observes no VM, directory or host agent is reported as
//                 no_vm_residue_observed and still ends in the Human Gate with run_end_not_proven
//                 (WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE false). NONE_RECORDED and ALL_RESOLVED_PER_JOURNAL speak about the
//                 journal's child processes, never about the Runner's end. runEnd is always NOT_PROVEN. HUMAN_GATE stays
//                 terminal. A MONITORING step with a live heartbeat still only observes and continues (also with an
//                 UNCONFIRMED ownership: the children of a running run are unresolved by design).
// Fail-closed observation: a port answer outside its closed form, a throw, an unavailable time, a heartbeat that is
// invalid or after the observer's time, a pid reuse, another boot session and an unknown ownership all go to the Human
// Gate (a boot session change too). The Human Gate is terminal for the driver; only the operator acts after it.
//
// HD-0036-B2-P1 (WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY; Architecture C): driveWatchdogLifecycleStep is the Watchdog
// step whose phase is derived by replaying the run's lifecycle record (reference-probe-lifecycle.ts), never taken from
// the caller (a state that names a phase is the Human Gate phase_provenance_not_verified). It only observes and decides:
//   - liveness is the advance of the heartbeat SEQUENCE seen at the Watchdog's own monotonic times (the lifecycle's
//     HEARTBEAT_ADVANCED events); the Runner's monotonic values in the heartbeat are never compared with the Watchdog's
//   - a stalled sequence, an unreadable, torn, regressed or re-sessioned heartbeat, an unavailable or regressed observer
//     clock, an observation gap (a suspended host or a stopped observer), a monitoring period beyond its limit, an
//     exhausted event budget, another boot session and an unverified ownership view are the Human Gate
//   - a live heartbeat with an UNCONFIRMED ownership continues read-only (HD-0036-B1-A2 Ownership Monitoring Decision)
//   - HD-0036-B2-P1-A1: the ownership view must name this run AND this nonce (another nonce of the same run is the Human
//     Gate, before any port is asked); an issued view is TEST evidence only and never a production trust anchor
//   - HD-0036-B2-P1-A1: a stop request is never authenticated here (OPERATOR_STOP_AUTHORIZATION_AVAILABLE false): a
//     caller's stopRequested true is the Human Gate operator_stop_not_authorized and no WATCH_STOPPED is issued; a
//     WATCH_STOPPED already in the record only says that a stop was recorded, never that an authorized operator stopped
//     the watch, so it is the Human Gate too (not recordable: the record is terminal)
//   - the Human Gate is terminal: a record that ends in HUMAN_GATE_OPENED is never driven back to MONITORING
//   - no signal, no VM operation, no cleanup, no recovery, no DONE (requested NONE, vmOperation NONE, runEnd NOT_PROVEN)
// The event to append (WATCH_STARTED is decideLifecycleStart's; HEARTBEAT_ADVANCED and HUMAN_GATE_OPENED are this step's;
// HD-0036-B2-P1-A1: no step issues WATCH_STOPPED) is returned as data; no writer is called (writer NOT_CALLED). The limits (stall, observation gap,
// monitoring period, event budget) have no built-in value: the caller states them with the basis DESIGN_ASSUMPTION; no
// approved or measured value exists (APPROVED_MONITORING_LIMITS null), so every result carries limitsStatus
// PROVISIONAL_NOT_VERIFIED and absent limits are the Human Gate. A forged heartbeat whose sequence advances keeps the
// watch going: the advance is consistency, not authenticity (heartbeatAuthenticity NOT_PROVEN), and a consistent forgery
// can delay the Human Gate up to the monitoring period (detectionDelay NOT_PROVEN). The observer's monotonic clock may
// not advance while the host sleeps (clockTrust NOT_PROVEN; not measured).
import { assessHeartbeat, parseHeartbeatText } from './reference-probe-heartbeat.ts';
import { MAX_LIFECYCLE_HEARTBEAT_EVENTS, NO_HEARTBEAT_SEQ, nextLifecycleEvent, replayLifecycle, summarizeLifecycle, type LifecycleEventFile, type LifecyclePhase } from './reference-probe-lifecycle.ts';
import { observeProcessIdentity, parseBootSession } from './reference-probe-process-identity.ts';
import { assessVmHostagentResidue, type Confirmation, type ProcessIdentity } from './reference-probe-recovery.ts';
import { decideWatchdogStep, type WatchdogDecision, type WatchdogPhase } from './reference-probe-watchdog.ts';
import { isVerifiedOwnershipView, watchdogTargetBindingRules } from './reference-probe-watchdog-ownership.ts';

export const WATCHDOG_OS_OPERATIONS_BOUND = false as const;
// HD-0036-B1-A3: no durable, trusted lifecycle evidence (a phase reached by verified requests and observations, an end of
// the run) exists in this scope; a WeakSet-issued state would not prove a restart's state or an external record either.
export const WATCHDOG_LIFECYCLE_EVIDENCE_AVAILABLE = false as const;
export const WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE = false as const;
const WATCHDOG_PHASES: readonly unknown[] = ['MONITORING', 'TERM_REQUESTED', 'KILL_REQUESTED', 'REAP_CHECKED', 'GROUP_CHECKED', 'VM_STOP_DELETE_REQUESTED', 'DONE', 'HUMAN_GATE'];
export interface WatchdogOperations {
  // The observer's monotonic time (TEST: a virtual clock).
  readonly nowMs: () => number;
  // The heartbeat file text of the run (undefined: absent).
  readonly heartbeatText: () => string | undefined;
  // The status text for the target's pid and the current boot session text (see reference-probe-process-identity.ts).
  readonly identityTexts: (pid: number) => { readonly statusText: string; readonly bootSessionText: string };
  readonly reaped: (target: ProcessIdentity) => Confirmation;
  readonly processGroupGone: (pgid: number) => Confirmation;
  readonly vm: (vmName: string, limaHome: string) => { readonly vm: 'ABSENT' | 'PRESENT' | 'UNKNOWN'; readonly instanceDirectory: 'ABSENT' | 'PRESENT' | 'UNKNOWN' };
  readonly hostagent: (vmName: string, limaHome: string) => 'NO_PROCESS' | 'RUNNING' | 'UNKNOWN';
  // A request to deliver a signal to exactly this identity. FAKE only in this scope.
  readonly requestSignal: (target: ProcessIdentity, signal: 'TERM' | 'KILL') => 'REQUESTED' | 'REFUSED' | 'UNKNOWN';
  // HD-0036-B2-P1: the current boot session text alone (the lifecycle step; no pid is named).
  readonly bootSessionText: () => string | undefined;
}
export interface WatchdogDriverState {
  readonly phase: WatchdogPhase;
  readonly runId: string;
  readonly session: string;
  readonly target: ProcessIdentity;
  readonly pgid: number;
  readonly hardAtMs: number;
  readonly marginMs: number;
  readonly heartbeatTimeoutMs: number;
  readonly graceMs: number;
  readonly termRequestedAtMs: number | undefined;
  readonly vmName: string;
  readonly limaHome: string;
  readonly dedicatedLimaHome: string;
  // HD-0036-B1: the VerifiedOwnershipView (reference-probe-watchdog-ownership.ts), never an ownership value of the caller.
  readonly ownershipView: unknown;
  readonly restartedWithoutState: boolean;
}
export interface WatchdogDriverStep {
  readonly outcome: 'CONTINUE' | 'DONE' | 'HUMAN_GATE' | 'REFUSED';
  readonly state: WatchdogDriverState;
  readonly decision: WatchdogDecision | undefined;
  readonly reasons: readonly string[];
  // What the driver asked the port to do in this step (FAKE port only).
  readonly requested: 'NONE' | 'SIGNAL_TERM' | 'SIGNAL_KILL';
  readonly vmOperation: 'NONE' | 'NOT_IMPLEMENTED';
  readonly osOperationsPerformed: 0;
  readonly signalDelivery: 'NOT_PROVEN';
  readonly stopConfirmation: 'OBSERVATION_ONLY';
  // HD-0036-B1-A3: an observation of no residue is never a proof that the run ended.
  readonly runEnd: 'NOT_PROVEN';
}

const FAKE_OPERATIONS = new WeakSet<object>();
const FAKE_CALLS = new WeakMap<object, string[]>();
// HD-0036-B1: the plain-data script of a FAKE port. Every value is a string, a safe integer, a boolean or null (null: the
// observer answers nothing). unavailable names the operations that throw (an observer that is down).
export const FAKE_WATCHDOG_OPERATIONS = Object.freeze(['nowMs', 'heartbeatText', 'identityTexts', 'reaped', 'processGroupGone', 'vm', 'hostagent', 'requestSignal', 'bootSessionText'] as const);
export interface FakeWatchdogScript {
  readonly nowMs: number | null;
  readonly heartbeatText: string | null;
  readonly statusText: string | null;
  readonly bootSessionText: string | null;
  readonly reaped: string | null;
  readonly processGroupGone: string | null;
  readonly vm: string | null;
  readonly instanceDirectory: string | null;
  readonly hostagent: string | null;
  readonly signal: string | null;
  readonly unavailable: readonly (typeof FAKE_WATCHDOG_OPERATIONS)[number][];
}
const SCRIPT_KEYS = ['bootSessionText', 'heartbeatText', 'hostagent', 'instanceDirectory', 'nowMs', 'processGroupGone', 'reaped', 'signal', 'statusText', 'unavailable', 'vm'];
export const MAX_FAKE_WATCHDOG_SCRIPT_BYTES = 16 * 1024;
const primitive = (v: unknown) => v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isSafeInteger(v));
// HD-0036-B1-A2 (P2): the script is a JSON text. Nothing but a string primitive is read (typeof only, no property of
// the input is touched); the text is parsed here and the result checked against the closed schema.
function parseScript(scriptJson: unknown): Record<string, unknown> | undefined {
  if (typeof scriptJson !== 'string' || scriptJson.length > MAX_FAKE_WATCHDOG_SCRIPT_BYTES || new TextEncoder().encode(scriptJson).length > MAX_FAKE_WATCHDOG_SCRIPT_BYTES) return undefined;
  let v: unknown;
  try { v = JSON.parse(scriptJson); } catch { return undefined; }
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.keys(v).sort().join(',') !== SCRIPT_KEYS.join(',')) return undefined;
  const o = v as Record<string, unknown>;
  for (const k of SCRIPT_KEYS) if (k !== 'unavailable' && !primitive(o[k])) return undefined;
  const list = o.unavailable;
  // HD-0036-B2-P1: each operation at most once in the list (a repeated name is refused).
  if (!Array.isArray(list) || list.length > FAKE_WATCHDOG_OPERATIONS.length || new Set(list).size !== list.length || list.some((e) => !(FAKE_WATCHDOG_OPERATIONS as readonly unknown[]).includes(e))) return undefined;
  return Object.freeze({ ...o, unavailable: Object.freeze([...list]) });
}
// TEST / Fake only: the only way to obtain an operations port in this scope. undefined: the input is not a JSON text of
// the closed script schema (FakeWatchdogScript), at most MAX_FAKE_WATCHDOG_SCRIPT_BYTES.
export function issueFakeWatchdogOperations(scriptJson: unknown): WatchdogOperations | undefined {
  const w = parseScript(scriptJson);
  if (w === undefined) return undefined;
  const calls: string[] = [];
  const down = new Set(w.unavailable as readonly string[]);
  const answer = <T>(name: (typeof FAKE_WATCHDOG_OPERATIONS)[number], value: () => T): T => {
    calls.push(name);
    if (down.has(name)) throw new Error('observer unavailable');
    return value();
  };
  const v = (x: unknown) => (x === null ? undefined : x);
  const issued: WatchdogOperations = Object.freeze({
    nowMs: () => answer('nowMs', () => v(w.nowMs) as number),
    heartbeatText: () => answer('heartbeatText', () => v(w.heartbeatText) as string | undefined),
    identityTexts: () => answer('identityTexts', () => Object.freeze({ statusText: v(w.statusText) as string, bootSessionText: v(w.bootSessionText) as string })),
    reaped: () => answer('reaped', () => v(w.reaped) as Confirmation),
    processGroupGone: () => answer('processGroupGone', () => v(w.processGroupGone) as Confirmation),
    vm: () => answer('vm', () => Object.freeze({ vm: v(w.vm) as 'UNKNOWN', instanceDirectory: v(w.instanceDirectory) as 'UNKNOWN' })),
    hostagent: () => answer('hostagent', () => v(w.hostagent) as 'UNKNOWN'),
    requestSignal: (_target: ProcessIdentity, signal: 'TERM' | 'KILL') => answer('requestSignal', () => { calls.push(`signal:${signal}`); return v(w.signal) as 'REQUESTED'; }),
    bootSessionText: () => answer('bootSessionText', () => v(w.bootSessionText) as string | undefined),
  });
  FAKE_OPERATIONS.add(issued);
  FAKE_CALLS.set(issued, calls);
  return issued;
}
// The calls a FAKE port answered, in order (a copy). undefined for anything this module did not issue.
export function fakeWatchdogCalls(ops: unknown): readonly string[] | undefined {
  const c = typeof ops === 'object' && ops !== null ? FAKE_CALLS.get(ops) : undefined;
  return c === undefined ? undefined : Object.freeze([...c]);
}
const CONFIRMATIONS: readonly unknown[] = ['CONFIRMED', 'UNCONFIRMED', 'UNKNOWN'];
const int = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

export function driveWatchdogStep(state: WatchdogDriverState, ops: WatchdogOperations): WatchdogDriverStep {
  const step = (outcome: WatchdogDriverStep['outcome'], next: WatchdogDriverState, reasons: readonly string[], decision?: WatchdogDecision, requested: WatchdogDriverStep['requested'] = 'NONE',
    vmOperation: WatchdogDriverStep['vmOperation'] = 'NONE'): WatchdogDriverStep => Object.freeze({
    outcome, state: Object.freeze({ ...next }), decision, reasons: Object.freeze([...new Set(reasons)]), requested, vmOperation, osOperationsPerformed: 0 as const,
    signalDelivery: 'NOT_PROVEN' as const, stopConfirmation: 'OBSERVATION_ONLY' as const, runEnd: 'NOT_PROVEN' as const,
  });
  if (typeof ops !== 'object' || ops === null || !FAKE_OPERATIONS.has(ops)) return step('REFUSED', state, ['watchdog_os_binding_not_bound']);
  // HD-0036-B1: an ownership the caller states is refused (only a VerifiedOwnershipView is read).
  if (typeof state !== 'object' || state === null || Object.hasOwn(state, 'ownership')) return step('REFUSED', state, ['caller_supplied_ownership_refused']);
  const gate = (reasons: readonly string[], decision?: WatchdogDecision, requested: WatchdogDriverStep['requested'] = 'NONE', vmOperation: WatchdogDriverStep['vmOperation'] = 'NONE') =>
    step('HUMAN_GATE', { ...state, phase: 'HUMAN_GATE' }, reasons, decision, requested, vmOperation);
  if (state.phase === 'HUMAN_GATE') return gate(['human_gate_open']);
  // HD-0036-B1-A3: a caller-supplied phase other than MONITORING (DONE included) is an unverified lifecycle claim.
  if (!WATCHDOG_PHASES.includes(state.phase)) return gate(['phase_invalid']);
  const lifecycle: boolean = WATCHDOG_LIFECYCLE_EVIDENCE_AVAILABLE;
  if (state.phase !== 'MONITORING' && !lifecycle) return gate(['phase_provenance_not_verified']);
  // HD-0036-B1: the ownership view, before any port is asked: issued, of this TEST port's origin, this run and this VM.
  const view = state.ownershipView;
  if (!isVerifiedOwnershipView(view)) return gate(['ownership_view_not_verified']);
  if (view.origin !== 'TEST') return step('REFUSED', state, ['capability_origin_mismatch']);
  if (view.runId !== state.runId || view.vmName !== state.vmName) return gate(['ownership_view_mismatch']);
  const ask = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };
  const now = ask(() => ops.nowMs());
  if (!int(now) || now < 0) return gate(['watchdog_clock_unavailable']);
  // Heartbeat: ALIVE gives the last heartbeat time; STALE / ABSENT count as lost; anything unverifiable is a gate.
  let lastHeartbeatMs = now - state.heartbeatTimeoutMs;
  if (state.phase === 'MONITORING') {
    const hb = assessHeartbeat({ text: ask(() => ops.heartbeatText()), runId: state.runId, expectedSession: state.session, nowMonotonicMs: now, timeoutMs: state.heartbeatTimeoutMs });
    if (hb.liveness === 'UNVERIFIABLE') return gate(['heartbeat_unverifiable', ...hb.rules]);
    if (hb.liveness === 'ALIVE') lastHeartbeatMs = now - (hb.ageMs as number);
  }
  // Identity (fail-closed: a throw or a malformed answer is UNVERIFIABLE).
  const texts = ask(() => ops.identityTexts(state.target.pid));
  const identity = observeProcessIdentity({ recorded: state.target, statusText: texts?.statusText, bootSessionText: texts?.bootSessionText });
  const extra: string[] = [];
  // A boot session change during a run: the host rebooted; the VM, the host agent and the evidence are in an unknown
  // state. Never continued automatically.
  if (identity.comparison === 'BOOT_SESSION_CHANGED') return gate(['boot_session_changed']);
  const confirm = (f: () => unknown): Confirmation => { const v = ask(f); return CONFIRMATIONS.includes(v) ? v as Confirmation : 'UNKNOWN'; };
  const reaped = state.phase === 'REAP_CHECKED' ? confirm(() => ops.reaped(state.target)) : 'UNKNOWN';
  const groupGone = state.phase === 'GROUP_CHECKED' ? confirm(() => ops.processGroupGone(state.pgid)) : 'UNKNOWN';
  const decision = decideWatchdogStep({
    phase: state.phase, nowMs: now, hardAtMs: state.hardAtMs, marginMs: state.marginMs, lastHeartbeatMs, heartbeatTimeoutMs: state.heartbeatTimeoutMs, graceMs: state.graceMs,
    termRequestedAtMs: state.termRequestedAtMs, target: state.target, observed: identity.observed, reaped, groupGone, vmAbsent: 'UNKNOWN', vmName: state.vmName,
    limaHome: state.limaHome, dedicatedLimaHome: state.dedicatedLimaHome, restartedWithoutState: state.restartedWithoutState,
  });
  switch (decision.action) {
    case 'NONE': return step('CONTINUE', state, [], decision);
    case 'WAIT_GRACE': return step('CONTINUE', state, decision.reasons, decision);
    case 'HUMAN_GATE': return gate([...decision.reasons, ...extra, ...identity.rules], decision);
    // HD-0036-B1-A3: never DONE without terminal evidence (none exists in this scope).
    case 'DONE': return gate(['run_end_not_proven', ...decision.reasons], decision);
    case 'REQUEST_TERM':
    case 'REQUEST_KILL': {
      // Never on another boot session or a suspected pid reuse (the decision core already refuses those).
      if (identity.comparison !== 'SAME') return gate(['process_identity_not_same', ...identity.rules], decision);
      // HD-0036-B1-A2: the target must be bound to the run by the evidence; never in this scope (no Runner identity source).
      const binding = watchdogTargetBindingRules(view, { runId: state.runId, vmName: state.vmName, session: state.session, pid: state.target.pid });
      if (binding.length > 0) return gate(['watchdog_target_not_authorized', ...binding], decision);
      const signal = decision.action === 'REQUEST_TERM' ? 'TERM' as const : 'KILL' as const;
      const requested = signal === 'TERM' ? 'SIGNAL_TERM' as const : 'SIGNAL_KILL' as const;
      const answer = ask(() => ops.requestSignal(state.target, signal));
      if (answer !== 'REQUESTED') return gate([`signal_request_${answer === 'REFUSED' ? 'refused' : 'not_confirmed'}`], decision, requested);
      // A request is not an end: the phase moves on and the next step observes.
      return step('CONTINUE', signal === 'TERM' ? { ...state, phase: 'TERM_REQUESTED', termRequestedAtMs: now } : { ...state, phase: 'KILL_REQUESTED' }, decision.reasons, decision, requested);
    }
    case 'CHECK_REAP': return step('CONTINUE', { ...state, phase: 'REAP_CHECKED' }, decision.reasons, decision);
    case 'CHECK_GROUP': return step('CONTINUE', { ...state, phase: 'GROUP_CHECKED' }, decision.reasons, decision);
    case 'REQUEST_VM_STOP_DELETE': {
      const v = ask(() => ops.vm(state.vmName, state.dedicatedLimaHome));
      const agent = ask(() => ops.hostagent(state.vmName, state.dedicatedLimaHome));
      const vm = v?.vm === 'ABSENT' || v?.vm === 'PRESENT' ? v.vm : 'UNKNOWN';
      const dir = v?.instanceDirectory === 'ABSENT' || v?.instanceDirectory === 'PRESENT' ? v.instanceDirectory : 'UNKNOWN';
      const residue = assessVmHostagentResidue({ vm, instanceDirectory: dir, hostagent: agent === 'NO_PROCESS' || agent === 'RUNNING' ? agent : 'UNKNOWN', ownership: view.ownership });
      // HD-0036-B1-A3: no residue observed is not the end of the run (Runner identity, lifecycle and terminal evidence absent).
      const terminal: boolean = WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE;
      if (residue.route === 'NO_RESIDUE_REPORTED') return terminal ? step('DONE', { ...state, phase: 'DONE' }, ['no_vm_residue_reported'], decision) : gate(['no_vm_residue_observed', 'run_end_not_proven'], decision);
      return gate(['vm_stop_not_implemented', ...residue.reasons], decision, 'NONE', 'NOT_IMPLEMENTED');
    }
    default: return gate(['decision_unknown'], decision);
  }
}

// The production entry: no OS operations port is bound in this scope. Always REFUSED; nothing is observed or asked.
export function driveWatchdogStepProduction(state: WatchdogDriverState): WatchdogDriverStep {
  const bound: boolean = WATCHDOG_OS_OPERATIONS_BOUND;
  return Object.freeze({
    outcome: 'REFUSED' as const, state: Object.freeze({ ...state }), decision: undefined, reasons: Object.freeze([bound ? 'watchdog_binding_unexpected' : 'watchdog_os_binding_not_bound']),
    requested: 'NONE' as const, vmOperation: 'NONE' as const, osOperationsPerformed: 0 as const, signalDelivery: 'NOT_PROVEN' as const, stopConfirmation: 'OBSERVATION_ONLY' as const,
    runEnd: 'NOT_PROVEN' as const,
  });
}

// --- HD-0036-B2-P1: the lifecycle-derived Watchdog step (Architecture C) ---------------------------------------------
// No approved monitoring limit exists (a human decision with a measured basis would set one; none is recorded).
export const APPROVED_MONITORING_LIMITS = null;
// HD-0036-B2-P1-A1: no independent authentication of an operator's stop exists in this scope (a later Human Decision, B2-P3
// or after).
export const OPERATOR_STOP_AUTHORIZATION_AVAILABLE = false as const;
export interface MonitoringLimits {
  // The longest time, on the Watchdog's own clock, the heartbeat sequence may stay without an advance.
  readonly heartbeatStallMs: number;
  // The longest time between two observations of this Watchdog (longer: a suspended host or a stopped observer).
  readonly maxObservationGapMs: number;
  // The longest time a watch may continue from its WATCH_STARTED (bounds the delay a consistent forgery can cause).
  readonly maxMonitoringMs: number;
  // The most HEARTBEAT_ADVANCED events of one record (at most MAX_LIFECYCLE_HEARTBEAT_EVENTS, so that WATCH_STARTED and the
  // Human Gate always have room; HD-0036-B2-P1-A1).
  readonly maxHeartbeatEvents: number;
  // Only a design assumption can be stated; a measured basis does not exist in this scope.
  readonly basis: 'DESIGN_ASSUMPTION';
}
export type MonitoringLimitsCheck =
  | { readonly ok: true; readonly limits: MonitoringLimits; readonly status: 'PROVISIONAL_NOT_VERIFIED' }
  | { readonly ok: false; readonly rules: readonly string[]; readonly status: 'NOT_CONFIGURED' };
const LIMIT_KEYS = 'basis,heartbeatStallMs,maxHeartbeatEvents,maxMonitoringMs,maxObservationGapMs';
export const MAX_MONITORING_LIMITS_BYTES = 1024;
const positiveInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
// The limits are a JSON text (like the fake script, HD-0036-B1-A2 P2): nothing but a string primitive is read, so no
// accessor, Proxy trap or callback of the caller ever runs; the parsed values are checked against the closed schema.
export function checkMonitoringLimits(limitsJson: unknown): MonitoringLimitsCheck {
  const no = (rules: readonly string[]): MonitoringLimitsCheck => Object.freeze({ ok: false as const, rules: Object.freeze([...rules]), status: 'NOT_CONFIGURED' as const });
  if (typeof limitsJson !== 'string' || limitsJson.length > MAX_MONITORING_LIMITS_BYTES || new TextEncoder().encode(limitsJson).length > MAX_MONITORING_LIMITS_BYTES)
    return no(['monitoring_limits_not_configured']);
  let v: unknown;
  try { v = JSON.parse(limitsJson); } catch { return no(['monitoring_limits_not_configured']); }
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.keys(v).sort().join(',') !== LIMIT_KEYS) return no(['monitoring_limits_not_configured']);
  const l = v as Record<string, unknown>;
  if (![l.heartbeatStallMs, l.maxObservationGapMs, l.maxMonitoringMs, l.maxHeartbeatEvents].every(positiveInt)) return no(['monitoring_limits_invalid']);
  if (l.basis === 'MEASURED') return no(['monitoring_limits_measured_basis_not_available']);
  if (l.basis !== 'DESIGN_ASSUMPTION') return no(['monitoring_limits_basis_invalid']);
  if ((l.heartbeatStallMs as number) > (l.maxMonitoringMs as number) || (l.maxObservationGapMs as number) > (l.maxMonitoringMs as number)) return no(['monitoring_limits_inconsistent']);
  if ((l.maxHeartbeatEvents as number) > MAX_LIFECYCLE_HEARTBEAT_EVENTS) return no(['monitoring_limits_invalid']);
  return Object.freeze({ ok: true as const, limits: Object.freeze({ heartbeatStallMs: l.heartbeatStallMs as number, maxObservationGapMs: l.maxObservationGapMs as number,
    maxMonitoringMs: l.maxMonitoringMs as number, maxHeartbeatEvents: l.maxHeartbeatEvents as number, basis: 'DESIGN_ASSUMPTION' as const }), status: 'PROVISIONAL_NOT_VERIFIED' as const });
}

export interface WatchdogLifecycleInput {
  // The run's lifecycle files as read by the caller ({name, text}; reference-probe-lifecycle.ts).
  readonly lifecycleFiles: unknown;
  readonly runId: unknown;
  readonly nonceDigest: unknown;
  // This Watchdog process's session (the record's WATCH_STARTED session).
  readonly watchdogSession: unknown;
  // A VerifiedOwnershipView of this run (reference-probe-watchdog-ownership.ts).
  readonly ownershipView: unknown;
  // The limits as a JSON text of MonitoringLimits (checkMonitoringLimits).
  readonly limits: unknown;
  // A stop request of the caller. HD-0036-B2-P1-A1: never authenticated here; true is the Human Gate (no WATCH_STOPPED).
  readonly stopRequested?: unknown;
}
export interface WatchdogLifecycleStep {
  readonly outcome: 'CONTINUE' | 'HUMAN_GATE' | 'REFUSED';
  // The phase of the record after the returned event would be appended (derived; never the caller's).
  readonly phase: LifecyclePhase;
  readonly reasons: readonly string[];
  readonly appendEvent: LifecycleEventFile | undefined;
  readonly gatePersistence: 'APPEND_EVENT_RETURNED' | 'ALREADY_RECORDED' | 'NOT_RECORDABLE' | 'NOT_APPLICABLE';
  readonly heartbeatProgress: 'ADVANCED' | 'NOT_ADVANCED' | 'NOT_OBSERVED';
  readonly requested: 'NONE';
  readonly vmOperation: 'NONE';
  readonly osOperationsPerformed: 0;
  readonly signalDelivery: 'NOT_PROVEN';
  readonly runEnd: 'NOT_PROVEN';
  readonly heartbeatAuthenticity: 'NOT_PROVEN';
  readonly detectionDelay: 'NOT_PROVEN';
  readonly clockTrust: 'NOT_PROVEN';
  readonly limitsStatus: 'PROVISIONAL_NOT_VERIFIED' | 'NOT_CONFIGURED';
  readonly writer: 'NOT_CALLED';
}
const RUN_ID_LC = /^[a-z0-9][a-z0-9-]{0,95}$/;
const SESSION_32 = /^[0-9a-f]{32}$/;
const NONCE_DIGEST_LC = /^sha256:[0-9a-f]{64}$/;

export function driveWatchdogLifecycleStep(input: WatchdogLifecycleInput, ops: WatchdogOperations): WatchdogLifecycleStep {
  let limitsStatus: WatchdogLifecycleStep['limitsStatus'] = 'NOT_CONFIGURED';
  const result = (outcome: WatchdogLifecycleStep['outcome'], phase: LifecyclePhase, reasons: readonly string[], appendEvent: LifecycleEventFile | undefined,
    gatePersistence: WatchdogLifecycleStep['gatePersistence'], heartbeatProgress: WatchdogLifecycleStep['heartbeatProgress'] = 'NOT_OBSERVED'): WatchdogLifecycleStep => Object.freeze({
    outcome, phase, reasons: Object.freeze([...new Set(reasons)].sort()), appendEvent, gatePersistence, heartbeatProgress, requested: 'NONE' as const, vmOperation: 'NONE' as const,
    osOperationsPerformed: 0 as const, signalDelivery: 'NOT_PROVEN' as const, runEnd: 'NOT_PROVEN' as const, heartbeatAuthenticity: 'NOT_PROVEN' as const,
    detectionDelay: 'NOT_PROVEN' as const, clockTrust: 'NOT_PROVEN' as const, limitsStatus, writer: 'NOT_CALLED' as const,
  });
  if (typeof ops !== 'object' || ops === null || !FAKE_OPERATIONS.has(ops)) return result('REFUSED', 'NOT_STARTED', ['watchdog_os_binding_not_bound'], undefined, 'NOT_APPLICABLE');
  if (typeof input !== 'object' || input === null) return result('REFUSED', 'NOT_STARTED', ['watchdog_lifecycle_input_invalid'], undefined, 'NOT_APPLICABLE');
  if (Object.hasOwn(input, 'ownership')) return result('REFUSED', 'NOT_STARTED', ['caller_supplied_ownership_refused'], undefined, 'NOT_APPLICABLE');
  const { runId, nonceDigest, watchdogSession } = input;
  if (typeof runId !== 'string' || !RUN_ID_LC.test(runId) || typeof nonceDigest !== 'string' || !NONCE_DIGEST_LC.test(nonceDigest) || typeof watchdogSession !== 'string' || !SESSION_32.test(watchdogSession))
    return result('HUMAN_GATE', 'HUMAN_GATE', ['watchdog_lifecycle_input_invalid'], undefined, 'NOT_RECORDABLE');
  // The record is the only source of the phase (pure replay; no port asked yet).
  const replay = replayLifecycle(input.lifecycleFiles, { runId, nonceDigest });
  const summary = summarizeLifecycle(replay);
  let now: number | undefined;
  // The Human Gate: appended to a replayed, non-terminal record (data only), otherwise only returned.
  const gate = (reasons: readonly string[]): WatchdogLifecycleStep => {
    if (replay.status !== 'REPLAYED') return result('HUMAN_GATE', 'HUMAN_GATE', reasons, undefined, 'NOT_RECORDABLE');
    if (replay.phase === 'HUMAN_GATE') return result('HUMAN_GATE', 'HUMAN_GATE', reasons, undefined, 'ALREADY_RECORDED');
    if (!replay.appendable) return result('HUMAN_GATE', 'HUMAN_GATE', reasons, undefined, 'NOT_RECORDABLE');
    const head = replay.head;
    const last = summary.lastWatchdogMonoMs ?? 0;
    // now is set only after the rollback check of this session; before it (or for another session) the record's last time.
    const mono = now ?? last;
    const n = head === undefined ? undefined : nextLifecycleEvent(head, { runId, nonceDigest, watchdogSession, runnerSession: head.runnerSession, bootSessionId: head.bootSessionId,
      event: 'HUMAN_GATE_OPENED', reasons, heartbeatSeq: NO_HEARTBEAT_SEQ, watchdogMonoMs: mono });
    return result('HUMAN_GATE', 'HUMAN_GATE', reasons, n?.file, n === undefined ? 'NOT_RECORDABLE' : 'APPEND_EVENT_RETURNED');
  };
  try {
    if (replay.status !== 'REPLAYED') return gate(replay.rules);
    if (replay.phase === 'HUMAN_GATE') return gate(['human_gate_open']);
    // HD-0036-B2-P1-A1: a recorded stop is not an authorized stop and not an end; the record is terminal (nothing appended).
    if (replay.phase === 'END_OBSERVED_PENDING_HUMAN')
      return result('HUMAN_GATE', 'END_OBSERVED_PENDING_HUMAN', ['operator_stop_authorization_not_verified', 'run_end_not_proven', 'watch_stop_recorded'], undefined, 'NOT_RECORDABLE');
    // A step is never the start (decideLifecycleStart writes WATCH_STARTED, and only before the run is registered).
    if (replay.phase === 'NOT_STARTED') return result('HUMAN_GATE', 'HUMAN_GATE', ['lifecycle_not_started'], undefined, 'NOT_RECORDABLE');
    // A caller-supplied phase (DONE, GROUP_CHECKED, KILL_REQUESTED, MONITORING, ...) is not lifecycle evidence.
    if (Object.hasOwn(input, 'phase')) return gate(['phase_provenance_not_verified']);
    if (watchdogSession !== summary.watchdogSession) return gate(['watchdog_session_not_record_session']);
    const stop = input.stopRequested;
    if (stop !== undefined && typeof stop !== 'boolean') return gate(['stop_request_invalid']);
    // HD-0036-B2-P1-A1: a caller's boolean is not an operator authorization; before the view and every port.
    if (stop === true) return gate(['operator_stop_not_authorized', 'run_end_not_proven']);
    // The ownership view: issued, TEST origin (the only one), this run. UNCONFIRMED is accepted for read-only monitoring.
    const view = input.ownershipView;
    if (!isVerifiedOwnershipView(view)) return gate(['ownership_view_not_verified']);
    if (view.origin !== 'TEST') return result('REFUSED', replay.phase, ['capability_origin_mismatch'], undefined, 'NOT_APPLICABLE');
    if (view.runId !== runId) return gate(['ownership_view_mismatch']);
    // HD-0036-B2-P1-A1: the view must also be of this nonce (the same run id registered with another nonce is other evidence).
    if (view.nonceDigest !== nonceDigest) return gate(['ownership_view_nonce_mismatch']);
    const limits = checkMonitoringLimits(input.limits);
    if (!limits.ok) return gate(limits.rules);
    limitsStatus = limits.status;
    const l = limits.limits;
    const ask = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };
    // The observer's clock: available, never behind its own last event, no gap longer than the limit, the period bounded.
    const t = ask(() => ops.nowMs());
    if (!int(t) || t < 0) return gate(['watchdog_clock_unavailable']);
    const lastMono = summary.lastWatchdogMonoMs as number;
    const firstMono = summary.firstWatchdogMonoMs as number;
    if (t < lastMono) return gate(['observer_clock_rollback_suspected']);
    now = t;
    if (t - lastMono > l.maxObservationGapMs) return gate(['observation_gap_exceeded', 'suspend_or_observer_stop_suspected']);
    if (t - firstMono > l.maxMonitoringMs) return gate(['monitoring_period_exceeded']);
    const boot = parseBootSession(ask(() => ops.bootSessionText()));
    if (boot === undefined) return gate(['boot_session_unreadable']);
    if (boot !== summary.bootSessionId) return gate(['boot_session_changed']);
    const head = replay.head!;
    // The heartbeat sequence (its monotonic values are the Runner's and are not compared with this clock).
    const text = ask(() => ops.heartbeatText());
    let lastSeqSeen: number | undefined;
    let sessionSeen: string | undefined;
    if (text !== undefined) {
      const hb = parseHeartbeatText(text, runId);
      if (!hb.ok) return gate(['heartbeat_unverifiable', hb.rule]);
      if (hb.tailBytes > 0) return gate(['heartbeat_torn_tail']);
      const lastLine = hb.records[hb.records.length - 1];
      if (lastLine !== undefined) { lastSeqSeen = lastLine.seq; sessionSeen = lastLine.session; }
    }
    const since = summary.lastAdvanceMonoMs ?? firstMono;
    const recordedSeq = summary.lastHeartbeatSeq;
    if (lastSeqSeen === undefined) {
      if (recordedSeq !== undefined) return gate(['heartbeat_disappeared']);
      if (t - since >= l.heartbeatStallMs) return gate(['heartbeat_stalled']);
      return result('CONTINUE', 'MONITORING', [], undefined, 'NOT_APPLICABLE', 'NOT_OBSERVED');
    }
    if (summary.runnerSession !== null && sessionSeen !== summary.runnerSession) return gate(['heartbeat_session_changed']);
    if (recordedSeq !== undefined && lastSeqSeen < recordedSeq) return gate(['heartbeat_seq_regressed']);
    if (recordedSeq === undefined || lastSeqSeen > recordedSeq) {
      if (summary.heartbeatAdvancedEvents >= l.maxHeartbeatEvents) return gate(['lifecycle_event_budget_exhausted']);
      const n = nextLifecycleEvent(head, { runId, nonceDigest, watchdogSession, runnerSession: sessionSeen as string, bootSessionId: head.bootSessionId, event: 'HEARTBEAT_ADVANCED', reasons: [],
        heartbeatSeq: lastSeqSeen, watchdogMonoMs: t });
      if (n === undefined) return gate(['lifecycle_event_invalid']);
      return result('CONTINUE', 'MONITORING', [], n.file, 'NOT_APPLICABLE', 'ADVANCED');
    }
    if (t - since >= l.heartbeatStallMs) return gate(['heartbeat_stalled']);
    return result('CONTINUE', 'MONITORING', [], undefined, 'NOT_APPLICABLE', 'NOT_ADVANCED');
  } catch {
    return gate(['watchdog_lifecycle_internal_error']);
  }
}
