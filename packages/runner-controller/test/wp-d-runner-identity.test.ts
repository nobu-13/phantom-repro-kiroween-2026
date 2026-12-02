// HD-0036-B2-P1: the Runner identity decision core (reference-probe-runner-identity.ts). Synthetic texts and in-memory
// observations only: no process table, boot session or file is read. The Runner (pid 4321, heartbeat session 32 hex) is
// never the Controller's child (journal pid 777, Controller session 16 hex). Every result is NOT_PROVEN or INCONSISTENT,
// never a pass, and the signal authority is always NONE.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical-digest.ts';
import { buildLedgerRecord, checkAppend, serializeLedgerRecord, type LedgerView } from '../src/ledger.ts';
import { vmNameFor } from '../src/lima-command.ts';
import { nextHeartbeatLine, type HeartbeatRecord } from '../src/reference-probe-heartbeat.ts';
import { observeProcessIdentity } from '../src/reference-probe-process-identity.ts';
import { bindProcessIdentityRecords, nextProcessIdentityLine } from '../src/reference-probe-process-identity-record.ts';
import { PROCESS_SUBJECTS, PROCESS_SUBJECT_EVIDENCE, RUNNER_SIGNAL_AUTHORITY, assessRunnerIdentity, signalAuthorityFor } from '../src/reference-probe-runner-identity.ts';
import { RUNNER_IDENTITY_SOURCE_AVAILABLE, deriveVerifiedOwnershipView, type VerifiedOwnershipView } from '../src/reference-probe-watchdog-ownership.ts';

const RUN = 'rp-ctl-plain-0001';
const SESSION = '0123456789abcdef0123456789abcdef';
const CONTROLLER = '0123456789abcdef';
const BOOT = '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B';
const VM = vmNameFor('r-trial-0');
const NONCE = 'synthetic-nonce-0001';
const shaHex = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
function chain(lines: readonly Record<string, unknown>[]): string {
  let prev = 'GENESIS';
  return lines.map((l, seq) => { const body = { ...l, seq, prev }; const digest = `sha256:${shaHex(canonicalJson(body)!)}`; prev = digest; return `${canonicalJson({ ...body, digest })}\n`; }).join('');
}
function texts(childPid = 777) {
  const registry = chain([{ v: 'run-registry/v1', kind: 'RUN_REGISTERED', data: { runId: RUN, nonce: NONCE } }]);
  let view: LedgerView | undefined; let ledger = '';
  for (const [kind, data] of [['RUN_OPENED', { policyDigest: `sha256:${'0'.repeat(64)}` }], ['ADMISSION_DECIDED', { decision: 'ADMITTED', reasons: [] }],
    ['TRANSITION', { cause: 'PREFLIGHT_OK', from: 'preflight', to: 'materializing' }], ['TRANSITION', { cause: 'MATERIALIZED', from: 'materializing', to: 'ready' }],
    ['TRANSITION', { cause: 'TRIAL_START', from: 'ready', to: 'starting' }], ['RESOURCE_INTENT', { resourceId: 'r-trial-0', resourceKind: 'TRIAL_VM', trialIndex: 0 }]] as const) {
    const r = buildLedgerRecord(view, RUN, kind, data as never); const c = checkAppend(view, r); assert.ok(c.ok, kind); view = c.view; ledger += serializeLedgerRecord(r);
  }
  const j = (event: string, extra: Record<string, unknown> = {}) => ({ v: 'ownership-journal/v1', runId: RUN, session: CONTROLLER, recordId: 1, attempt: 1, event, ...extra });
  const journal = chain([j('START_INTENT', { command: `/l start --tty=false ${VM}` }), j('START_CONFIRMED', { pid: childPid })]);
  return { registryText: registry, ledgerText: ledger, journalText: journal };
}
function viewOf(childPid = 777): VerifiedOwnershipView {
  const r = deriveVerifiedOwnershipView({ origin: 'TEST', ...texts(childPid), runId: RUN, vmName: VM, nonceDigest: `sha256:${shaHex(NONCE)}` });
  assert.equal(r.status, 'VERIFIED');
  return (r as Extract<typeof r, { status: 'VERIFIED' }>).view;
}
function heartbeat(session = SESSION): string {
  let prev: HeartbeatRecord | undefined; let t = '';
  for (const m of [1, 2]) { const n = nextHeartbeatLine(prev, { runId: RUN, session, monotonicMs: m })!; t += n.line; prev = n.record; }
  return t;
}
function binding(childPid = 777) {
  const line = nextProcessIdentityLine(undefined, { runId: RUN, session: CONTROLLER, recordId: 1, attempt: 1, pid: childPid, pgid: childPid, startTimeToken: '2026-11-19T09:45:01', bootSessionId: BOOT })!;
  return bindProcessIdentityRecords({ recordText: line.line, journalText: texts(childPid).journalText, runId: RUN });
}
const CLAIM = { runId: RUN, runnerSession: SESSION, pid: 4321, pgid: 4321, startTimeToken: '2026-11-19T09:45:00', bootSessionId: BOOT, source: 'RUNNER_SELF_REPORT' };
const observed = (row = '4321 1 4321 Thu Nov 19 09:45:00 2026\n', boot = BOOT) => observeProcessIdentity({ recorded: { pid: 4321, startTimeToken: '2026-11-19T09:45:00', bootSessionId: BOOT }, statusText: row, bootSessionText: boot });
const assess = (over: Record<string, unknown> = {}) => assessRunnerIdentity({ claim: CLAIM, runId: RUN, heartbeatText: heartbeat(), ownershipView: viewOf(), identityBinding: binding(), observation: observed(), ...over });
const fixed = (a: ReturnType<typeof assessRunnerIdentity>) => [a.subject, a.signalAuthority, a.identityProof, a.authenticity, a.pidReuse, a.startTimeResolution, a.independentSource, a.processIdentityRecordScope, a.journalScope];
const FIXED = ['RUNNER', 'NONE', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_EXCLUDED', 'ONE_SECOND', 'NOT_AVAILABLE', 'CONTROLLER_CHILD_PROCESSES', 'CONTROLLER_CHILD_PROCESSES'];

test('B2-P1 I5 / I6: the most consistent evidence (a matching heartbeat session, an observation SAME, a BOUND identity record of the children) is still NOT_PROVEN; no signal authority', () => {
  const a = assess();
  assert.deepEqual(fixed(a), FIXED);
  assert.equal(a.status, 'NOT_PROVEN');
  assert.deepEqual([...a.rules], ['pid_reuse_not_excluded', 'runner_identity_self_reported', 'runner_identity_source_not_verified', 'runner_observation_snapshot_only', 'start_time_one_second_resolution']);
  assert.equal(binding().status, 'BOUND', 'the identity record of the child is BOUND');
  assert.equal(binding().signalEligible, false);
  assert.equal(RUNNER_IDENTITY_SOURCE_AVAILABLE, false);
  assert.ok(assess({ claim: { ...CLAIM, source: 'CALLER_STATED' } }).rules.includes('runner_identity_caller_stated'));
  assert.deepEqual([...PROCESS_SUBJECTS], ['RUNNER', 'CONTROLLER_CHILD', 'PROCESS_GROUP', 'HOSTAGENT']);
  assert.deepEqual({ ...PROCESS_SUBJECT_EVIDENCE }, { RUNNER: 'HEARTBEAT_SESSION_SELF_REPORTED', CONTROLLER_CHILD: 'OWNERSHIP_JOURNAL_AND_PROCESS_IDENTITY_RECORD',
    PROCESS_GROUP: 'CHILD_PROCESS_IDENTITY_RECORD_PGID', HOSTAGENT: 'VM_NAME_AND_DEDICATED_LIMA_HOME_ONLY' });
  for (const s of [...PROCESS_SUBJECTS, 'x', undefined]) for (const e of [a, undefined, { status: 'BOUND' }]) assert.equal(signalAuthorityFor(s, e), 'NONE');
  assert.equal(RUNNER_SIGNAL_AUTHORITY, 'NONE');
});

test('B2-P1 I1 / I2: a Runner claimed with the journal child pid, the child group or the Controller session, or another heartbeat session or run, is INCONSISTENT', () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ claim: { ...CLAIM, pid: 777, pgid: 4321 } }, 'runner_pid_is_journal_child'],
    [{ claim: { ...CLAIM, pid: 777, pgid: 4321 } }, 'runner_pid_is_controller_child'],
    [{ claim: { ...CLAIM, pgid: 777 } }, 'runner_group_is_controller_child_group'],
    [{ claim: { ...CLAIM, runnerSession: 'f'.repeat(32) } }, 'runner_session_not_heartbeat_session'],
    [{ heartbeatText: heartbeat('e'.repeat(32)) }, 'runner_session_not_heartbeat_session'],
    [{ claim: { ...CLAIM, runId: 'rp-ctl-plain-0002' } }, 'runner_identity_other_run'],
    [{ runId: 'rp-ctl-plain-0002' }, 'runner_identity_other_run'],
  ];
  for (const [over, rule] of cases) {
    const a = assess(over);
    assert.deepEqual([a.status, ...fixed(a)], ['INCONSISTENT', ...FIXED], rule);
    assert.ok(a.rules.includes(rule), `${rule}: ${JSON.stringify(a.rules)}`);
  }
  // A Controller session as the Runner session (16 hex is not even a Runner session form) is refused as a claim.
  assert.ok(assess({ claim: { ...CLAIM, runnerSession: CONTROLLER } }).rules.includes('runner_identity_claim_invalid'));
});

test('B2-P1 I3 / I4: an observation of the pid that is GONE, reused, of another boot, another start time, group or pid is INCONSISTENT; an unverifiable one NOT_PROVEN', () => {
  const cases: [unknown, string, 'INCONSISTENT' | 'NOT_PROVEN'][] = [
    [observed(''), 'runner_observation_gone', 'INCONSISTENT'],
    [observed('4321 1 4321 Thu Nov 19 09:45:07 2026\n'), 'runner_observation_pid_reuse_suspected', 'INCONSISTENT'],
    [observed(undefined, '00000000-1111-2222-3333-444444444444'), 'runner_observation_boot_session_changed', 'INCONSISTENT'],
    [observed('4321 1 999 Thu Nov 19 09:45:00 2026\n'), 'runner_pgid_differs', 'INCONSISTENT'],
    [observed('garbage'), 'runner_observation_unverifiable', 'NOT_PROVEN'],
    [undefined, 'runner_observation_not_available', 'NOT_PROVEN'],
    [{ comparison: 'MAYBE' }, 'runner_observation_not_available', 'NOT_PROVEN'],
    [{ comparison: 'SAME', observed: { pid: 1, startTimeToken: '2026-11-19T09:45:00', bootSessionId: BOOT }, pgid: 4321 }, 'runner_observation_other_pid', 'INCONSISTENT'],
    [{ comparison: 'SAME', observed: { pid: 4321, startTimeToken: '2026-11-19T09:45:09', bootSessionId: BOOT }, pgid: 4321 }, 'runner_start_time_differs', 'INCONSISTENT'],
    [{ comparison: 'SAME', observed: { pid: 4321, startTimeToken: '2026-11-19T09:45:00', bootSessionId: '00000000-1111-2222-3333-444444444444' }, pgid: 4321 }, 'runner_boot_session_differs', 'INCONSISTENT'],
  ];
  for (const [observation, rule, status] of cases) {
    const a = assess({ observation });
    assert.equal(a.status, status, rule);
    assert.ok(a.rules.includes(rule), `${rule}: ${JSON.stringify(a.rules)}`);
    assert.equal(a.signalAuthority, 'NONE');
  }
});

test('B2-P1 identity: missing or malformed evidence never improves the result; a malformed claim is INCONSISTENT and reads nothing else', () => {
  for (const [over, rule] of [[{ heartbeatText: undefined }, 'runner_heartbeat_not_readable'], [{ heartbeatText: `${heartbeat()}{"v` }, 'runner_heartbeat_torn_tail'],
    [{ heartbeatText: '' }, 'runner_heartbeat_absent'], [{ ownershipView: { ...viewOf() } }, 'ownership_view_not_verified'], [{ identityBinding: undefined }, 'identity_record_binding_not_available']] as const) {
    const a = assess(over as Record<string, unknown>);
    assert.equal(a.status, 'NOT_PROVEN', rule);
    assert.ok(a.rules.includes(rule), rule);
  }
  for (const claim of [undefined, null, {}, { ...CLAIM, pid: 0 }, { ...CLAIM, pid: 1.5 }, { ...CLAIM, source: 'OS_VERIFIED' }, { ...CLAIM, extra: 1 }, { ...CLAIM, startTimeToken: 'x' }, { ...CLAIM, bootSessionId: 'x' }]) {
    const a = assess({ claim });
    assert.deepEqual([a.status, [...a.rules].includes('runner_identity_claim_invalid')], ['INCONSISTENT', true], JSON.stringify(claim));
  }
  let read = 0;
  const getter = Object.defineProperty({ ...CLAIM }, 'pid', { get: () => { read += 1; return 4321; }, enumerable: true });
  assert.equal(assess({ claim: getter }).status, 'INCONSISTENT');
  assert.equal(read, 0, 'an accessor of the claim is never run');
  assert.equal(assessRunnerIdentity(undefined as never).status, 'INCONSISTENT');
});

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
test('static: the Runner identity core names no signal, process table, clock or file operation and keeps RUNNER_IDENTITY_SOURCE_AVAILABLE false', () => {
  const t = fs.readFileSync(path.join(SRC, 'reference-probe-runner-identity.ts'), 'utf8');
  const code = t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const token of ['kill', 'requestSignal', 'node:fs', 'Date', 'hrtime', 'sysctl', "'SIGNAL", "signalAuthority: 'ALLOWED'"]) assert.ok(!code.includes(token), token);
  assert.equal(code.split('return RUNNER_SIGNAL_AUTHORITY;').length - 1, 1);
  // Unreachable while the constant is false (pinned here; not dynamic evidence): a source that became available is a contradiction.
  assert.ok(code.includes("    if (available) inconsistent.add('runner_identity_source_unexpectedly_available');"));
  assert.ok(code.includes("export const RUNNER_SIGNAL_AUTHORITY = 'NONE' as const;"));
  assert.ok(fs.readFileSync(path.join(SRC, 'reference-probe-watchdog-ownership.ts'), 'utf8').includes('export const RUNNER_IDENTITY_SOURCE_AVAILABLE = false as const;'));
});
