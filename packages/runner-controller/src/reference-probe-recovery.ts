// HD-0034 WP-D5 (WP_D_UNIFIED_READINESS_CODE_ONLY): the Crash / Recovery decision core of one Reference Probe run.
// Pure decisions over reported facts: nothing here sends a signal, deletes a VM, removes staging, breaks or releases a
// registry or ledger lock, closes a run or records a recovery. The existing operator-only recovery
// (breakStaleRegistryLock, breakStaleLedgerLock, openRunForRecovery, recoverRunAsync, recordRecovery) is unchanged and
// is the only way to act on a decision.
//
// State machine (WP-D Unified Readiness design, section 12):
//   PREFLIGHT --fail--> REFUSED_NOTHING_TOUCHED (terminal)
//   PREFLIGHT --ok--> REGISTERED (nonce consumed) --crash--> ORPHAN_REGISTERED
//   REGISTERED --permit--> PERMITTED --start--> RUNNING
//   RUNNING --crash / event loop stopped--> RUNNER_LOST;  RUNNING --hard deadline--> TIMED_OUT_SEALED
//   RUNNING --finished--> FINISHED_CLEANED | FINISHED_RETAINED (ownership unconfirmed)
//   ORPHAN_REGISTERED | RUNNER_LOST | TIMED_OUT_SEALED | FINISHED_RETAINED --watchdog / operator--> RECOVERY_ASSESS
//   RECOVERY_ASSESS --> AUTO_RECOVERABLE_PENDING_OPERATOR | HUMAN_GATE
//   FINISHED_CLEANED | AUTO_RECOVERABLE_PENDING_OPERATOR (after the operator's recovery) --> EVIDENCE_COLLECTED
//   EVIDENCE_COLLECTED --> AUDITED --> HUMAN_FINAL_REVIEW (terminal here; the review itself is the human's)
//
// AUTO_RECOVERABLE (classification only) needs every condition CONFIRMED: the old Runner ended, identified by
// (pid, process start time, boot session) and not by the pid alone; the journal replays with no unresolved ownership;
// the VM is absent in the dedicated LIMA_HOME; the process group is gone; the ledger can reach a final state; no disk
// full, no torn registry or ledger tail. Even then the effective route stays HUMAN_GATE while no trusted real-OS
// observation exists (TRUSTED_REAL_OS_OBSERVATION_AVAILABLE false): a fake or a port report is never a proof.
import { decideRecovery, replayLedgerText } from './ledger.ts';
import { replayOwnershipJournal } from './ownership-journal.ts';

export const RECOVERY_STATES = Object.freeze([
  'PREFLIGHT', 'REFUSED_NOTHING_TOUCHED', 'REGISTERED', 'ORPHAN_REGISTERED', 'PERMITTED', 'RUNNING', 'RUNNER_LOST', 'TIMED_OUT_SEALED', 'FINISHED_CLEANED',
  'FINISHED_RETAINED', 'RECOVERY_ASSESS', 'AUTO_RECOVERABLE_PENDING_OPERATOR', 'HUMAN_GATE', 'EVIDENCE_COLLECTED', 'AUDITED', 'HUMAN_FINAL_REVIEW',
] as const);
export type RecoveryState = (typeof RECOVERY_STATES)[number];
export const RECOVERY_EVENTS = Object.freeze([
  'PREFLIGHT_FAILED', 'PREFLIGHT_PASSED', 'CRASH', 'PERMIT_ISSUED', 'RUN_STARTED', 'RUNNER_LOST', 'HARD_DEADLINE', 'FINISHED_CLEANED', 'FINISHED_RETAINED',
  'RECOVERY_REQUESTED', 'ASSESSED_AUTO_RECOVERABLE', 'ASSESSED_HUMAN_GATE', 'OPERATOR_RECOVERY_RECORDED', 'EVIDENCE_COLLECTED', 'AUDITED', 'SUBMITTED_FOR_REVIEW',
] as const);
export type RecoveryEvent = (typeof RECOVERY_EVENTS)[number];

const T: Readonly<Partial<Record<RecoveryState, Readonly<Partial<Record<RecoveryEvent, RecoveryState>>>>>> = Object.freeze({
  PREFLIGHT: { PREFLIGHT_FAILED: 'REFUSED_NOTHING_TOUCHED', PREFLIGHT_PASSED: 'REGISTERED' },
  REGISTERED: { CRASH: 'ORPHAN_REGISTERED', PERMIT_ISSUED: 'PERMITTED', HARD_DEADLINE: 'TIMED_OUT_SEALED' },
  PERMITTED: { CRASH: 'RUNNER_LOST', RUN_STARTED: 'RUNNING', HARD_DEADLINE: 'TIMED_OUT_SEALED' },
  RUNNING: { CRASH: 'RUNNER_LOST', RUNNER_LOST: 'RUNNER_LOST', HARD_DEADLINE: 'TIMED_OUT_SEALED', FINISHED_CLEANED: 'FINISHED_CLEANED', FINISHED_RETAINED: 'FINISHED_RETAINED' },
  ORPHAN_REGISTERED: { RECOVERY_REQUESTED: 'RECOVERY_ASSESS' },
  RUNNER_LOST: { RECOVERY_REQUESTED: 'RECOVERY_ASSESS' },
  TIMED_OUT_SEALED: { RECOVERY_REQUESTED: 'RECOVERY_ASSESS' },
  FINISHED_RETAINED: { RECOVERY_REQUESTED: 'RECOVERY_ASSESS' },
  RECOVERY_ASSESS: { ASSESSED_AUTO_RECOVERABLE: 'AUTO_RECOVERABLE_PENDING_OPERATOR', ASSESSED_HUMAN_GATE: 'HUMAN_GATE' },
  // The operator's recovery (existing operator-only API) is recorded as a fact; this core never performs it.
  AUTO_RECOVERABLE_PENDING_OPERATOR: { OPERATOR_RECOVERY_RECORDED: 'EVIDENCE_COLLECTED' },
  HUMAN_GATE: { OPERATOR_RECOVERY_RECORDED: 'EVIDENCE_COLLECTED' },
  FINISHED_CLEANED: { EVIDENCE_COLLECTED: 'EVIDENCE_COLLECTED' },
  EVIDENCE_COLLECTED: { AUDITED: 'AUDITED' },
  AUDITED: { SUBMITTED_FOR_REVIEW: 'HUMAN_FINAL_REVIEW' },
});

export type RecoveryTransition = { readonly ok: true; readonly next: RecoveryState } | { readonly ok: false; readonly rule: 'transition_not_allowed' | 'state_or_event_invalid' };
export function transitionRecoveryState(state: unknown, event: unknown): RecoveryTransition {
  if (!(RECOVERY_STATES as readonly unknown[]).includes(state) || !(RECOVERY_EVENTS as readonly unknown[]).includes(event)) return Object.freeze({ ok: false as const, rule: 'state_or_event_invalid' as const });
  const next = T[state as RecoveryState]?.[event as RecoveryEvent];
  return next === undefined ? Object.freeze({ ok: false as const, rule: 'transition_not_allowed' as const }) : Object.freeze({ ok: true as const, next });
}
// Where a crash at a named point of the orchestrator's fixed order leaves the run.
export function stateAfterCrashAt(point: string): RecoveryState {
  switch (point) {
    case 'before_registry': case 'before_run_registration': return 'REFUSED_NOTHING_TOUCHED';
    case 'after_run_registration': return 'ORPHAN_REGISTERED';
    case 'after_permit': case 'guard_create': case 'guard_prepare': case 'guard_target': case 'before_controller': return 'RUNNER_LOST';
    // Unknown points are treated as the worst case: a registered run with possibly running children.
    default: return 'RUNNER_LOST';
  }
}

export type Confirmation = 'CONFIRMED' | 'UNCONFIRMED' | 'UNKNOWN';
// No trusted real-OS observation of a process identity, a process group or a VM exists in this scope (HA-5). While this
// is false, every assessment routes to the Human Gate, whatever the reported facts say.
export const TRUSTED_REAL_OS_OBSERVATION_AVAILABLE = false as const;
export interface ProcessIdentity {
  readonly pid: number;
  readonly startTimeToken: string;
  readonly bootSessionId: string;
}
export interface RecoveryFacts {
  // The identity the Runner recorded for itself and the identity observed now (undefined = not observable).
  readonly oldRunnerRecorded: ProcessIdentity | undefined;
  readonly oldRunnerObserved: ProcessIdentity | 'NO_PROCESS_WITH_PID' | undefined;
  readonly journalText: string | undefined;
  readonly ledgerText: string | undefined;
  readonly runId: string;
  readonly vmAbsentInDedicatedLimaHome: Confirmation;
  readonly processGroupGone: Confirmation;
  readonly diskFull: boolean | undefined;
  readonly registryTail: 'CLEAN' | 'TORN' | 'UNREADABLE';
  // Where the facts come from (descriptive only; a caller's label never makes a fact trusted).
  readonly provenance: 'TEST_FAKE' | 'PORT_REPORTED';
}
export interface RecoveryAssessment {
  readonly classification: 'AUTO_RECOVERABLE' | 'HUMAN_GATE';
  // What happens next: always the operator. HUMAN_GATE also when the classification is AUTO_RECOVERABLE but the facts
  // are not a trusted real-OS observation.
  readonly effectiveRoute: 'OPERATOR_RECOVERY_ELIGIBLE' | 'HUMAN_GATE';
  readonly reasons: readonly string[];
  readonly oldRunner: Confirmation;
  readonly actionsPerformed: 'NONE';
  readonly lockRelease: 'OPERATOR_ONLY';
  readonly realOsProof: 'NOT_PROVEN';
}

const isIdentity = (v: unknown): v is ProcessIdentity =>
  typeof v === 'object' && v !== null && typeof (v as ProcessIdentity).pid === 'number' && Number.isSafeInteger((v as ProcessIdentity).pid) && (v as ProcessIdentity).pid > 0 &&
  typeof (v as ProcessIdentity).startTimeToken === 'string' && (v as ProcessIdentity).startTimeToken.length > 0 &&
  typeof (v as ProcessIdentity).bootSessionId === 'string' && (v as ProcessIdentity).bootSessionId.length > 0;

// The old Runner is CONFIRMED gone only when its full identity was recorded and the observation shows either no
// process with the pid, or a process with the same pid but another start time or boot session (a reused pid). The
// same identity observed means it still runs (UNCONFIRMED); anything not observable is UNKNOWN. The pid alone never
// confirms anything.
export function oldRunnerGone(recorded: unknown, observed: unknown): Confirmation {
  if (!isIdentity(recorded)) return 'UNKNOWN';
  if (observed === 'NO_PROCESS_WITH_PID') return 'CONFIRMED';
  if (!isIdentity(observed) || observed.pid !== recorded.pid) return 'UNKNOWN';
  return observed.startTimeToken === recorded.startTimeToken && observed.bootSessionId === recorded.bootSessionId ? 'UNCONFIRMED' : 'CONFIRMED';
}

export function assessRecovery(f: RecoveryFacts): RecoveryAssessment {
  const reasons: string[] = [];
  const runner = oldRunnerGone(f?.oldRunnerRecorded, f?.oldRunnerObserved);
  if (runner === 'UNCONFIRMED') reasons.push('old_runner_still_running');
  else if (runner === 'UNKNOWN') reasons.push(isIdentity(f?.oldRunnerRecorded) ? 'old_runner_not_observable' : 'old_runner_identity_not_recorded');
  if (typeof f?.journalText !== 'string') reasons.push('journal_not_available');
  else {
    const j = replayOwnershipJournal(f.journalText, f.runId);
    if (!j.ok) reasons.push(j.rule);
    else if (j.unresolved.length > 0) reasons.push('ownership_unresolved');
  }
  if (typeof f?.ledgerText !== 'string') reasons.push('ledger_not_available');
  else {
    const replay = replayLedgerText(f.ledgerText);
    const d = decideRecovery(replay);
    if (d.action === 'LEDGER_UNTRUSTED') reasons.push(`ledger_untrusted:${d.rule}`);
    else if (d.action === 'RECOVER' && d.tailPartialBytes > 0) reasons.push('ledger_partial_write');
    if (replay.ok && replay.view.runId !== f.runId) reasons.push('ledger_run_mismatch');
  }
  if (f?.vmAbsentInDedicatedLimaHome !== 'CONFIRMED') reasons.push('vm_absence_not_confirmed');
  if (f?.processGroupGone !== 'CONFIRMED') reasons.push('process_group_not_confirmed_gone');
  if (f?.diskFull !== false) reasons.push(f?.diskFull === true ? 'disk_full' : 'disk_state_unknown');
  if (f?.registryTail !== 'CLEAN') reasons.push(f?.registryTail === 'TORN' ? 'registry_partial_write' : 'registry_unreadable');
  const classification = reasons.length === 0 ? 'AUTO_RECOVERABLE' as const : 'HUMAN_GATE' as const;
  const trusted: boolean = TRUSTED_REAL_OS_OBSERVATION_AVAILABLE;
  if (classification === 'AUTO_RECOVERABLE' && !trusted) reasons.push('os_facts_not_trusted_real_os_observation');
  const assessment = Object.freeze({
    classification,
    effectiveRoute: classification === 'AUTO_RECOVERABLE' && trusted ? 'OPERATOR_RECOVERY_ELIGIBLE' as const : 'HUMAN_GATE' as const,
    reasons: Object.freeze(reasons),
    oldRunner: runner,
    actionsPerformed: 'NONE' as const,
    lockRelease: 'OPERATOR_ONLY' as const,
    realOsProof: 'NOT_PROVEN' as const,
  });
  ISSUED_ASSESSMENTS.add(assessment);
  return assessment;
}
const ISSUED_ASSESSMENTS = new WeakSet<object>();

// --- HD-0036-A WP-5: VM / host agent residue and the crash recovery decision (decisions only) ----------------------
// After a crash, a timeout or a finished run whose ownership is not confirmed, what may remain is: the probe VM in the
// dedicated LIMA_HOME, its instance directory, and the Lima host agent of that VM (it runs in another session, so the
// end of the Runner's process group says nothing about it). Each is reported as ABSENT / PRESENT (NO_PROCESS / RUNNING)
// or UNKNOWN. Only all ABSENT / NO_PROCESS with the ownership resolved per journal is NO_RESIDUE_REPORTED; anything
// else, and every unknown or unconfirmed ownership, is HUMAN_GATE. A stop of the VM is NOT_IMPLEMENTED (the Lima command
// set has no stop operation); nothing is deleted, stopped, signalled or released here.
export interface ResidueFacts {
  readonly vm: 'ABSENT' | 'PRESENT' | 'UNKNOWN';
  readonly instanceDirectory: 'ABSENT' | 'PRESENT' | 'UNKNOWN';
  readonly hostagent: 'NO_PROCESS' | 'RUNNING' | 'UNKNOWN';
  readonly ownership: 'ALL_RESOLVED_PER_JOURNAL' | 'NONE_RECORDED' | 'UNCONFIRMED' | 'UNKNOWN';
}
export interface ResidueAssessment {
  readonly route: 'NO_RESIDUE_REPORTED' | 'HUMAN_GATE';
  readonly reasons: readonly string[];
  readonly vmStop: 'NOT_IMPLEMENTED';
  readonly actionsPerformed: 'NONE';
  readonly realOsProof: 'NOT_PROVEN';
}
export function assessVmHostagentResidue(f: ResidueFacts): ResidueAssessment {
  const reasons: string[] = [];
  const vm = f?.vm;
  const dir = f?.instanceDirectory;
  const agent = f?.hostagent;
  const own = f?.ownership;
  if (vm === 'PRESENT') reasons.push('vm_present');
  else if (vm !== 'ABSENT') reasons.push('vm_state_unknown');
  if (dir === 'PRESENT') reasons.push(vm === 'ABSENT' ? 'instance_directory_left_without_vm' : 'instance_directory_present');
  else if (dir !== 'ABSENT') reasons.push('instance_directory_state_unknown');
  if (agent === 'RUNNING') reasons.push(vm === 'ABSENT' ? 'hostagent_orphan_without_vm' : 'hostagent_running');
  else if (agent !== 'NO_PROCESS') reasons.push('hostagent_state_unknown');
  if (own === 'UNCONFIRMED') reasons.push('ownership_unconfirmed');
  else if (own !== 'ALL_RESOLVED_PER_JOURNAL' && own !== 'NONE_RECORDED') reasons.push('ownership_unknown');
  return Object.freeze({
    route: reasons.length === 0 ? 'NO_RESIDUE_REPORTED' as const : 'HUMAN_GATE' as const, reasons: Object.freeze(reasons), vmStop: 'NOT_IMPLEMENTED' as const,
    actionsPerformed: 'NONE' as const, realOsProof: 'NOT_PROVEN' as const,
  });
}
export interface CrashRecoveryDecision {
  readonly state: RecoveryState;
  readonly route: 'NOTHING_TO_RECOVER' | 'OPERATOR_RECOVERY_ELIGIBLE' | 'HUMAN_GATE';
  readonly reasons: readonly string[];
  readonly actionsPerformed: 'NONE';
  readonly lockRelease: 'OPERATOR_ONLY';
  readonly automaticRecovery: 'NEVER';
}
// The crash recovery decision. Only a crash before the registry (nothing touched) needs nothing; everything else needs
// an issued assessment (assessRecovery) and a residue assessment, and is OPERATOR_RECOVERY_ELIGIBLE only when both are
// clean and trusted (never in this scope: TRUSTED_REAL_OS_OBSERVATION_AVAILABLE is false). An operator recovers; this
// core never does (automaticRecovery NEVER).
export function decideCrashRecovery(input: { readonly crashPoint: string; readonly assessment: unknown; readonly residue: unknown }): CrashRecoveryDecision {
  const state = stateAfterCrashAt(typeof input?.crashPoint === 'string' ? input.crashPoint : '');
  const out = (route: CrashRecoveryDecision['route'], reasons: readonly string[]): CrashRecoveryDecision => Object.freeze({
    state, route, reasons: Object.freeze([...new Set(reasons)]), actionsPerformed: 'NONE' as const, lockRelease: 'OPERATOR_ONLY' as const, automaticRecovery: 'NEVER' as const,
  });
  if (state === 'REFUSED_NOTHING_TOUCHED') return out('NOTHING_TO_RECOVER', []);
  const reasons: string[] = [];
  const a = input?.assessment;
  if (typeof a !== 'object' || a === null || !ISSUED_ASSESSMENTS.has(a)) reasons.push('recovery_assessment_not_issued');
  else if ((a as RecoveryAssessment).effectiveRoute !== 'OPERATOR_RECOVERY_ELIGIBLE') reasons.push(...(a as RecoveryAssessment).reasons);
  const r = input?.residue as ResidueAssessment | undefined;
  if (typeof r !== 'object' || r === null || (r.route !== 'NO_RESIDUE_REPORTED' && r.route !== 'HUMAN_GATE')) reasons.push('residue_assessment_absent');
  else if (r.route !== 'NO_RESIDUE_REPORTED') reasons.push(...r.reasons);
  return reasons.length === 0 ? out('OPERATOR_RECOVERY_ELIGIBLE', []) : out('HUMAN_GATE', reasons);
}
