// HD-0036-B2-P1 (WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY): the Runner identity decision core of one Reference Probe run.
// Pure: every input is data a caller hands over (TEST: synthetic texts and fakes); no process table, boot session,
// clock or file is read and nothing is signalled here.
//
// Four subjects, never confused (PROCESS_SUBJECTS):
//   RUNNER            the Node.js process that runs the probe and writes the heartbeat. Its only record is the heartbeat
//                     session (32 hex, reference-probe-heartbeat.ts), chosen by the Runner itself: self-reported.
//   CONTROLLER_CHILD  a Lima command the Controller started: the ownership journal (ownership-journal.ts, a 16 hex
//                     Controller session, the pid at START_CONFIRMED) and the Process Identity Record
//                     (reference-probe-process-identity-record.ts) describe these children only, never the Runner.
//   PROCESS_GROUP     the group a detached child leads (pgid = the child's pid); a group of the Runner is not recorded.
//   HOSTAGENT         the Lima host agent of the VM: another session and group, identified by the VM name and the
//                     dedicated LIMA_HOME only (no pid record exists).
// The Process Identity Record's BOUND says that every confirmed child start has one identity line; it says nothing about
// the Runner (processIdentityRecordScope CONTROLLER_CHILD_PROCESSES).
//
// assessRunnerIdentity judges a claimed Runner identity (pid, pgid, start time, boot session, heartbeat session, run id)
// against what the evidence can say:
//   INCONSISTENT  the claim is malformed or contradicts the evidence: another run, a heartbeat session that is not the
//                 heartbeat's, a pid that the journal or the identity record names (a child), a boot session or start
//                 time that differs from an observation of the pid, a pid reuse or a vanished pid
//   NOT_PROVEN    otherwise, always: the claim is self-reported or caller-stated; no independent, trusted source of the
//                 Runner's identity exists (RUNNER_IDENTITY_SOURCE_AVAILABLE false, reference-probe-watchdog-ownership.ts);
//                 the start time has a one second resolution; a pid reuse is not excluded; an observation is a snapshot.
// It is never a pass. signalAuthority is always NONE: in Architecture C no Watchdog signal exists, and nothing here can
// make one possible.
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { parseHeartbeatText } from './reference-probe-heartbeat.ts';
import type { IdentityObservation } from './reference-probe-process-identity.ts';
import type { ProcessIdentityBinding } from './reference-probe-process-identity-record.ts';
import { RUNNER_IDENTITY_SOURCE_AVAILABLE, isVerifiedOwnershipView } from './reference-probe-watchdog-ownership.ts';

export const PROCESS_SUBJECTS = Object.freeze(['RUNNER', 'CONTROLLER_CHILD', 'PROCESS_GROUP', 'HOSTAGENT'] as const);
export type ProcessSubject = (typeof PROCESS_SUBJECTS)[number];
// What evidence names each subject in this scope (documentation as data; nothing here is a proof).
export const PROCESS_SUBJECT_EVIDENCE = Object.freeze({
  RUNNER: 'HEARTBEAT_SESSION_SELF_REPORTED',
  CONTROLLER_CHILD: 'OWNERSHIP_JOURNAL_AND_PROCESS_IDENTITY_RECORD',
  PROCESS_GROUP: 'CHILD_PROCESS_IDENTITY_RECORD_PGID',
  HOSTAGENT: 'VM_NAME_AND_DEDICATED_LIMA_HOME_ONLY',
} as const);
export const RUNNER_SIGNAL_AUTHORITY = 'NONE' as const;
export const RUNNER_IDENTITY_CLAIM_SOURCES = Object.freeze(['RUNNER_SELF_REPORT', 'CALLER_STATED'] as const);

export interface RunnerIdentityClaim {
  readonly runId: string;
  readonly runnerSession: string;
  readonly pid: number;
  readonly pgid: number;
  readonly startTimeToken: string;
  readonly bootSessionId: string;
  readonly source: (typeof RUNNER_IDENTITY_CLAIM_SOURCES)[number];
}
export interface RunnerIdentityInput {
  readonly claim: unknown;
  readonly runId: unknown;
  // The heartbeat text of the run (its last session is the Runner's self-chosen session).
  readonly heartbeatText: unknown;
  // An issued VerifiedOwnershipView (its journal pids are children).
  readonly ownershipView: unknown;
  // The Process Identity Record binding (its bound pids are children).
  readonly identityBinding: unknown;
  // An observation of the claimed pid (reference-probe-process-identity.ts); a snapshot reported by a port.
  readonly observation: unknown;
}
export interface RunnerIdentityAssessment {
  readonly subject: 'RUNNER';
  readonly status: 'INCONSISTENT' | 'NOT_PROVEN';
  readonly rules: readonly string[];
  readonly signalAuthority: typeof RUNNER_SIGNAL_AUTHORITY;
  readonly identityProof: 'NOT_PROVEN';
  readonly authenticity: 'NOT_PROVEN';
  readonly pidReuse: 'NOT_EXCLUDED';
  readonly startTimeResolution: 'ONE_SECOND';
  readonly independentSource: 'NOT_AVAILABLE';
  readonly processIdentityRecordScope: 'CONTROLLER_CHILD_PROCESSES';
  readonly journalScope: 'CONTROLLER_CHILD_PROCESSES';
}

const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const SESSION = /^[0-9a-f]{32}$/;
const TOKEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const BOOT = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= 2147483647;
const CLAIM_KEYS = 'bootSessionId,pgid,pid,runId,runnerSession,source,startTimeToken';

function parseClaim(v: unknown): RunnerIdentityClaim | undefined {
  let c: unknown;
  try { const j = canonicalJson(v); c = j === undefined ? undefined : JSON.parse(j); } catch { return undefined; }
  if (!isPlainDataRecord(c) || Object.keys(c).sort().join(',') !== CLAIM_KEYS) return undefined;
  if (typeof c.runId !== 'string' || !RUN_ID.test(c.runId) || typeof c.runnerSession !== 'string' || !SESSION.test(c.runnerSession) || !positive(c.pid) || !positive(c.pgid)) return undefined;
  if (typeof c.startTimeToken !== 'string' || !TOKEN.test(c.startTimeToken) || typeof c.bootSessionId !== 'string' || !BOOT.test(c.bootSessionId)) return undefined;
  if (!(RUNNER_IDENTITY_CLAIM_SOURCES as readonly unknown[]).includes(c.source)) return undefined;
  return c as unknown as RunnerIdentityClaim;
}
const COMPARISONS: readonly unknown[] = ['SAME', 'GONE', 'BOOT_SESSION_CHANGED', 'PID_REUSE_SUSPECTED', 'UNVERIFIABLE'];

export function assessRunnerIdentity(input: RunnerIdentityInput): RunnerIdentityAssessment {
  const inconsistent = new Set<string>();
  const unproven = new Set<string>(['runner_identity_source_not_verified', 'start_time_one_second_resolution', 'pid_reuse_not_excluded']);
  const out = (): RunnerIdentityAssessment => Object.freeze({
    subject: 'RUNNER' as const, status: inconsistent.size > 0 ? 'INCONSISTENT' as const : 'NOT_PROVEN' as const, rules: Object.freeze([...inconsistent, ...unproven].sort()),
    signalAuthority: RUNNER_SIGNAL_AUTHORITY, identityProof: 'NOT_PROVEN' as const, authenticity: 'NOT_PROVEN' as const, pidReuse: 'NOT_EXCLUDED' as const,
    startTimeResolution: 'ONE_SECOND' as const, independentSource: 'NOT_AVAILABLE' as const, processIdentityRecordScope: 'CONTROLLER_CHILD_PROCESSES' as const,
    journalScope: 'CONTROLLER_CHILD_PROCESSES' as const,
  });
  try {
    const i = (typeof input === 'object' && input !== null ? input : {}) as Partial<RunnerIdentityInput>;
    const available: boolean = RUNNER_IDENTITY_SOURCE_AVAILABLE;
    if (available) inconsistent.add('runner_identity_source_unexpectedly_available');
    const claim = parseClaim(i.claim);
    if (claim === undefined) { inconsistent.add('runner_identity_claim_invalid'); return out(); }
    unproven.add(claim.source === 'RUNNER_SELF_REPORT' ? 'runner_identity_self_reported' : 'runner_identity_caller_stated');
    if (typeof i.runId !== 'string' || claim.runId !== i.runId) inconsistent.add('runner_identity_other_run');
    // The heartbeat session: the Runner chose it; equality binds the claim to the heartbeat, never proves it.
    const hb = typeof i.runId === 'string' ? parseHeartbeatText(i.heartbeatText, i.runId) : undefined;
    if (hb === undefined || !hb.ok) unproven.add('runner_heartbeat_not_readable');
    else {
      const last = hb.records[hb.records.length - 1];
      if (last === undefined) unproven.add('runner_heartbeat_absent');
      else if (last.session !== claim.runnerSession) inconsistent.add('runner_session_not_heartbeat_session');
      if (hb.tailBytes > 0) unproven.add('runner_heartbeat_torn_tail');
    }
    // Children: a pid the journal or the identity record names is a Controller child, never the Runner.
    const view = i.ownershipView;
    if (!isVerifiedOwnershipView(view)) unproven.add('ownership_view_not_verified');
    else {
      if (view.runId !== claim.runId) inconsistent.add('ownership_view_other_run');
      if (view.records.some((r) => r.pid === claim.pid)) inconsistent.add('runner_pid_is_journal_child');
    }
    const binding = i.identityBinding as ProcessIdentityBinding | undefined;
    if (typeof binding !== 'object' || binding === null || !Array.isArray(binding.bindings)) unproven.add('identity_record_binding_not_available');
    else {
      if (binding.bindings.some((b) => b?.pid === claim.pid)) inconsistent.add('runner_pid_is_controller_child');
      if (binding.bindings.some((b) => b?.identity !== undefined && b.identity.pid === claim.pgid)) inconsistent.add('runner_group_is_controller_child_group');
      if (binding.status !== 'BOUND') unproven.add('identity_record_not_bound');
    }
    // An observation of the claimed pid: only SAME is consistent, and SAME proves nothing (a snapshot, one second).
    const o = i.observation as IdentityObservation | undefined;
    if (typeof o !== 'object' || o === null || !COMPARISONS.includes(o.comparison)) unproven.add('runner_observation_not_available');
    else {
      if (o.comparison === 'GONE') inconsistent.add('runner_observation_gone');
      else if (o.comparison === 'BOOT_SESSION_CHANGED') inconsistent.add('runner_observation_boot_session_changed');
      else if (o.comparison === 'PID_REUSE_SUSPECTED') inconsistent.add('runner_observation_pid_reuse_suspected');
      else if (o.comparison === 'UNVERIFIABLE') unproven.add('runner_observation_unverifiable');
      else {
        const seen = o.observed;
        if (typeof seen !== 'object' || seen === null || seen.pid !== claim.pid) inconsistent.add('runner_observation_other_pid');
        else {
          if (seen.startTimeToken !== claim.startTimeToken) inconsistent.add('runner_start_time_differs');
          if (seen.bootSessionId.toUpperCase() !== claim.bootSessionId.toUpperCase()) inconsistent.add('runner_boot_session_differs');
        }
        if (o.pgid !== claim.pgid) inconsistent.add('runner_pgid_differs');
        unproven.add('runner_observation_snapshot_only');
      }
    }
    return out();
  } catch {
    inconsistent.add('runner_identity_internal_error');
    return out();
  }
}

// The signal authority over any subject in this scope: always NONE (Architecture C; no input changes it).
export function signalAuthorityFor(_subject: unknown, _evidence: unknown): typeof RUNNER_SIGNAL_AUTHORITY {
  return RUNNER_SIGNAL_AUTHORITY;
}
