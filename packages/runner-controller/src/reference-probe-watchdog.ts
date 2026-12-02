// HD-0034 WP-D5 (WP_D_UNIFIED_READINESS_CODE_ONLY): the decision core of the external Watchdog of one Reference Probe
// run. Pure: given what an observer reported, it says what the next step WOULD be. It sends no signal, kills nothing,
// stops or deletes no VM, releases no lock and reads no clock; the binding to the operating system (signals, the process
// table, the Lima commands) is HA-5 and does not exist here. A decision is an intent, never evidence that anything
// stopped (osBinding NOT_BOUND, executed false).
//
// Escalation starts at the hard deadline plus a margin, or when the heartbeat is older than its timeout. The target is
// identified by (pid, process start time, boot session); a pid alone, a different start time or boot session (a reused
// pid) or an unobservable identity is never signalled: the decision is HUMAN_GATE. The order, one step per decision:
//   REQUEST_TERM -> WAIT_GRACE -> REQUEST_KILL -> CHECK_REAP -> CHECK_GROUP -> REQUEST_VM_STOP_DELETE (the named VM in the
//   dedicated LIMA_HOME) -> DONE once the VM absence is confirmed
// Every check result is CONFIRMED or UNCONFIRMED (or UNKNOWN); anything but CONFIRMED goes to HUMAN_GATE. A Watchdog
// that restarted without its persisted state goes to HUMAN_GATE.
//
// Limits (NOT_PROVEN, recorded in the design): a Watchdog that is itself stopped, killed by the same user, a power loss
// or a kernel panic; time does not advance during sleep; the Lima host agent lives in another session (killing the
// Runner's group does not stop it: the VM is handled by name); pid reuse is reduced by the start time and the boot
// session, not excluded.
//
// HD-0036-A WP-5: an observation whose check results are not one of CONFIRMED / UNCONFIRMED / UNKNOWN (for example an
// observer that could not answer) is observation_invalid and goes to the Human Gate instead of failing; a heartbeat
// time after the observer's time is a clock anomaly and goes to the Human Gate (never "not due"). The VM step stays an
// intent: the existing Lima command set (lima-command.ts) defines no stop operation, so a VM stop is NOT_IMPLEMENTED
// (WATCHDOG_VM_OPERATION_SUPPORT) and the driver (reference-probe-watchdog-driver.ts) sends it to the Human Gate.
import type { ProcessIdentity, Confirmation } from './reference-probe-recovery.ts';

export const WATCHDOG_VM_OPERATION_SUPPORT = Object.freeze({ stop: 'NOT_IMPLEMENTED', delete: 'NOT_BOUND' } as const);
const CONFIRMATIONS: readonly unknown[] = Object.freeze(['CONFIRMED', 'UNCONFIRMED', 'UNKNOWN']);

export const WATCHDOG_ACTIONS = Object.freeze([
  'NONE', 'REQUEST_TERM', 'WAIT_GRACE', 'REQUEST_KILL', 'CHECK_REAP', 'CHECK_GROUP', 'REQUEST_VM_STOP_DELETE', 'DONE', 'HUMAN_GATE',
] as const);
export type WatchdogAction = (typeof WATCHDOG_ACTIONS)[number];
export type WatchdogPhase = 'MONITORING' | 'TERM_REQUESTED' | 'KILL_REQUESTED' | 'REAP_CHECKED' | 'GROUP_CHECKED' | 'VM_STOP_DELETE_REQUESTED' | 'DONE' | 'HUMAN_GATE';
const VM_NAME = /^prc-[0-9a-f]{16}$/;

export interface WatchdogObservation {
  readonly phase: WatchdogPhase;
  // Virtual or reported milliseconds; all of the same observer.
  readonly nowMs: number;
  readonly hardAtMs: number;
  readonly marginMs: number;
  readonly lastHeartbeatMs: number;
  readonly heartbeatTimeoutMs: number;
  readonly graceMs: number;
  readonly termRequestedAtMs: number | undefined;
  // Recorded by the Runner at its start (persisted for the Watchdog) and observed now.
  readonly target: ProcessIdentity | undefined;
  readonly observed: ProcessIdentity | 'NO_PROCESS_WITH_PID' | undefined;
  readonly reaped: Confirmation;
  readonly groupGone: Confirmation;
  readonly vmAbsent: Confirmation;
  readonly vmName: string;
  readonly limaHome: string;
  readonly dedicatedLimaHome: string;
  // True when the Watchdog restarted and could not reload its persisted state.
  readonly restartedWithoutState: boolean;
}
export interface WatchdogDecision {
  readonly action: WatchdogAction;
  readonly reasons: readonly string[];
  readonly signalAllowed: boolean;
  readonly signal: 'TERM' | 'KILL' | undefined;
  readonly vm: string | undefined;
  readonly executed: false;
  readonly osBinding: 'NOT_BOUND';
  readonly stopGuarantee: 'NOT_PROVEN';
}

const int = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n);
const isIdentity = (v: unknown): v is ProcessIdentity =>
  typeof v === 'object' && v !== null && int((v as ProcessIdentity).pid) && (v as ProcessIdentity).pid > 0 &&
  typeof (v as ProcessIdentity).startTimeToken === 'string' && (v as ProcessIdentity).startTimeToken.length > 0 &&
  typeof (v as ProcessIdentity).bootSessionId === 'string' && (v as ProcessIdentity).bootSessionId.length > 0;

// 'SAME' only for the identical triple; 'GONE' only when the observer saw no process with the pid; everything else is
// not a basis for a signal.
export function processIdentityMatch(target: unknown, observed: unknown): 'SAME' | 'GONE' | 'PID_REUSED' | 'UNVERIFIABLE' {
  if (!isIdentity(target)) return 'UNVERIFIABLE';
  if (observed === 'NO_PROCESS_WITH_PID') return 'GONE';
  if (!isIdentity(observed) || observed.pid !== target.pid) return 'UNVERIFIABLE';
  return observed.startTimeToken === target.startTimeToken && observed.bootSessionId === target.bootSessionId ? 'SAME' : 'PID_REUSED';
}

export function escalationDue(o: Pick<WatchdogObservation, 'nowMs' | 'hardAtMs' | 'marginMs' | 'lastHeartbeatMs' | 'heartbeatTimeoutMs'>): readonly string[] {
  const out: string[] = [];
  if (o.nowMs >= o.hardAtMs + o.marginMs) out.push('hard_deadline_exceeded');
  if (o.nowMs - o.lastHeartbeatMs >= o.heartbeatTimeoutMs) out.push('heartbeat_lost');
  return Object.freeze(out);
}

export function decideWatchdogStep(o: WatchdogObservation): WatchdogDecision {
  const decide = (action: WatchdogAction, reasons: readonly string[], signal?: 'TERM' | 'KILL', vm?: string): WatchdogDecision => Object.freeze({
    action, reasons: Object.freeze([...reasons]), signalAllowed: signal !== undefined, signal, vm, executed: false as const, osBinding: 'NOT_BOUND' as const, stopGuarantee: 'NOT_PROVEN' as const,
  });
  const gate = (...reasons: string[]) => decide('HUMAN_GATE', reasons);
  if (typeof o !== 'object' || o === null) return gate('observation_invalid');
  const times = [o.nowMs, o.hardAtMs, o.marginMs, o.lastHeartbeatMs, o.heartbeatTimeoutMs, o.graceMs];
  if (!times.every(int) || o.marginMs < 0 || o.heartbeatTimeoutMs <= 0 || o.graceMs <= 0) return gate('observation_invalid');
  if (![o.reaped, o.groupGone, o.vmAbsent].every((c) => CONFIRMATIONS.includes(c))) return gate('observation_invalid');
  if (o.restartedWithoutState) return gate('watchdog_restarted_without_state');
  if (o.phase === 'DONE') return decide('DONE', []);
  if (o.phase === 'HUMAN_GATE') return gate('human_gate_open');
  const id = processIdentityMatch(o.target, o.observed);
  const vmOk = typeof o.vmName === 'string' && VM_NAME.test(o.vmName) && typeof o.limaHome === 'string' && o.limaHome === o.dedicatedLimaHome && o.limaHome.length > 0;
  switch (o.phase) {
    case 'MONITORING': {
      if (o.lastHeartbeatMs > o.nowMs) return gate('heartbeat_after_observer_time');
      const due = escalationDue(o);
      if (due.length === 0) return decide('NONE', []);
      if (id === 'GONE') return decide('CHECK_REAP', [...due, 'process_not_present']);
      if (id !== 'SAME') return gate(...due, id === 'PID_REUSED' ? 'pid_reuse_suspected' : 'process_identity_unverified');
      return decide('REQUEST_TERM', due, 'TERM');
    }
    case 'TERM_REQUESTED': {
      if (!int(o.termRequestedAtMs)) return gate('term_time_unknown');
      if (id === 'GONE') return decide('CHECK_REAP', ['exited_after_term']);
      if (o.nowMs < o.termRequestedAtMs + o.graceMs) return decide('WAIT_GRACE', ['grace_running']);
      if (id !== 'SAME') return gate(id === 'PID_REUSED' ? 'pid_reuse_suspected' : 'process_identity_unverified');
      return decide('REQUEST_KILL', ['grace_expired'], 'KILL');
    }
    case 'KILL_REQUESTED':
      return decide('CHECK_REAP', ['kill_requested']);
    case 'REAP_CHECKED':
      if (o.reaped !== 'CONFIRMED') return gate(`reap_${o.reaped.toLowerCase()}`);
      return decide('CHECK_GROUP', ['reaped']);
    case 'GROUP_CHECKED':
      if (o.groupGone !== 'CONFIRMED') return gate(`process_group_${o.groupGone.toLowerCase()}`);
      if (!vmOk) return gate('vm_not_named_in_dedicated_lima_home');
      return decide('REQUEST_VM_STOP_DELETE', ['group_gone'], undefined, o.vmName);
    case 'VM_STOP_DELETE_REQUESTED':
      if (o.vmAbsent !== 'CONFIRMED') return gate(`vm_absence_${o.vmAbsent.toLowerCase()}`);
      return decide('DONE', ['vm_absent']);
    default:
      return gate('phase_invalid');
  }
}
