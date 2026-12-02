// HD-0034 WP-D5: the Crash / Recovery decision core (reference-probe-recovery.ts) and the external Watchdog decision
// core (reference-probe-watchdog.ts). Pure decisions over declared facts: no signal, no kill, no VM deletion, no lock
// release, no file. The journal and ledger texts come from one synthetic TEST run of the existing probe fixture (fresh
// test roots under the OS tmpdir, removed after the test; FAKE process primitive; VirtualWorld clock). A decision is an
// intent; nothing here proves that a real process or VM stopped.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { LEDGER_FILE_NAME } from '../src/ledger-store.ts';
import { OWNERSHIP_JOURNAL_FILE_NAME } from '../src/ownership-journal.ts';
import {
  RECOVERY_EVENTS,
  RECOVERY_STATES,
  TRUSTED_REAL_OS_OBSERVATION_AVAILABLE,
  assessRecovery,
  oldRunnerGone,
  stateAfterCrashAt,
  transitionRecoveryState,
  type ProcessIdentity,
  type RecoveryFacts,
} from '../src/reference-probe-recovery.ts';
import { decideWatchdogStep, escalationDue, processIdentityMatch, type WatchdogObservation } from '../src/reference-probe-watchdog.ts';
import { driveFakeWatchdogForTests } from '../src/testing/reference-probe-readiness-for-tests.ts';
import { runReferenceProbeForTests } from '../src/testing/reference-probe-orchestrator-for-tests.ts';
import { isTransfer, stepNameOf } from './support/reference-probe-c3c4-fixtures.ts';
import { PROBE_RUN_ID, harness } from './support/reference-probe-c5c6-fixtures.ts';

const ID: ProcessIdentity = { pid: 4242, startTimeToken: 'start-1700000000.123', bootSessionId: 'boot-a' };

async function runTexts(t: TestContext, unknownOwnership = false) {
  const h = harness(t);
  if (unknownOwnership) {
    const transferOf = h.primitive.behaviour!;
    h.primitive.behaviour = (spec, n) => (isTransfer(spec) && stepNameOf(h.fixture.execution, spec) === 'agent:run-trial' ? { startUnknown: true } : transferOf(spec, n));
  }
  const r = await h.world.run(runReferenceProbeForTests(h.request, h.context));
  assert.equal(r.result, 'RUN_FINISHED');
  const dir = path.join(h.registryRoot, 'runs', PROBE_RUN_ID);
  return { journalText: fs.readFileSync(path.join(dir, OWNERSHIP_JOURNAL_FILE_NAME), 'utf8'), ledgerText: fs.readFileSync(path.join(dir, LEDGER_FILE_NAME), 'utf8') };
}
const facts = (texts: { journalText: string; ledgerText: string }, over: Partial<RecoveryFacts> = {}): RecoveryFacts => ({
  oldRunnerRecorded: ID, oldRunnerObserved: 'NO_PROCESS_WITH_PID', ...texts, runId: PROBE_RUN_ID, vmAbsentInDedicatedLimaHome: 'CONFIRMED', processGroupGone: 'CONFIRMED',
  diskFull: false, registryTail: 'CLEAN', provenance: 'TEST_FAKE', ...over,
});

test('D5 state machine: the design transitions only; a refused preflight is terminal; the review is terminal here; nothing else moves', () => {
  const path_: [string, string, string][] = [
    ['PREFLIGHT', 'PREFLIGHT_PASSED', 'REGISTERED'], ['REGISTERED', 'PERMIT_ISSUED', 'PERMITTED'], ['PERMITTED', 'RUN_STARTED', 'RUNNING'], ['RUNNING', 'FINISHED_CLEANED', 'FINISHED_CLEANED'],
    ['FINISHED_CLEANED', 'EVIDENCE_COLLECTED', 'EVIDENCE_COLLECTED'], ['EVIDENCE_COLLECTED', 'AUDITED', 'AUDITED'], ['AUDITED', 'SUBMITTED_FOR_REVIEW', 'HUMAN_FINAL_REVIEW'],
    ['PREFLIGHT', 'PREFLIGHT_FAILED', 'REFUSED_NOTHING_TOUCHED'], ['REGISTERED', 'CRASH', 'ORPHAN_REGISTERED'], ['RUNNING', 'CRASH', 'RUNNER_LOST'], ['RUNNING', 'HARD_DEADLINE', 'TIMED_OUT_SEALED'],
    ['RUNNING', 'FINISHED_RETAINED', 'FINISHED_RETAINED'], ['TIMED_OUT_SEALED', 'RECOVERY_REQUESTED', 'RECOVERY_ASSESS'], ['RECOVERY_ASSESS', 'ASSESSED_HUMAN_GATE', 'HUMAN_GATE'],
    ['RECOVERY_ASSESS', 'ASSESSED_AUTO_RECOVERABLE', 'AUTO_RECOVERABLE_PENDING_OPERATOR'], ['HUMAN_GATE', 'OPERATOR_RECOVERY_RECORDED', 'EVIDENCE_COLLECTED'],
  ];
  for (const [s, e, n] of path_) assert.deepEqual(transitionRecoveryState(s, e), { ok: true, next: n }, `${s} ${e}`);
  for (const terminal of ['REFUSED_NOTHING_TOUCHED', 'HUMAN_FINAL_REVIEW'])
    for (const e of RECOVERY_EVENTS) assert.deepEqual(transitionRecoveryState(terminal, e), { ok: false, rule: 'transition_not_allowed' }, `${terminal} ${e}`);
  // No shortcut: a retained, lost or timed-out run never reaches evidence without an assessment and the operator.
  for (const s of ['FINISHED_RETAINED', 'RUNNER_LOST', 'TIMED_OUT_SEALED', 'ORPHAN_REGISTERED', 'RECOVERY_ASSESS'])
    for (const e of ['EVIDENCE_COLLECTED', 'AUDITED', 'SUBMITTED_FOR_REVIEW', 'OPERATOR_RECOVERY_RECORDED']) assert.equal(transitionRecoveryState(s, e).ok, false, `${s} ${e}`);
  assert.deepEqual(transitionRecoveryState('NOPE', 'CRASH'), { ok: false, rule: 'state_or_event_invalid' });
  assert.ok(RECOVERY_STATES.length === 16 && RECOVERY_EVENTS.length === 16);
});

test('D5 crash points: every named orchestrator point maps to a state; an unknown point is the worst case (RUNNER_LOST)', () => {
  assert.equal(stateAfterCrashAt('after_run_registration'), 'ORPHAN_REGISTERED');
  for (const p of ['after_permit', 'guard_create', 'guard_prepare', 'guard_target', 'before_controller', 'anything_else']) assert.equal(stateAfterCrashAt(p), 'RUNNER_LOST', p);
  assert.equal(stateAfterCrashAt('before_registry'), 'REFUSED_NOTHING_TOUCHED');
});

test('D5 process identity: the pid alone never confirms; the same triple still runs; another start time or boot session is a reused pid (gone); unobservable is UNKNOWN', () => {
  assert.equal(oldRunnerGone(ID, 'NO_PROCESS_WITH_PID'), 'CONFIRMED');
  assert.equal(oldRunnerGone(ID, { ...ID }), 'UNCONFIRMED');
  assert.equal(oldRunnerGone(ID, { ...ID, startTimeToken: 'start-other' }), 'CONFIRMED');
  assert.equal(oldRunnerGone(ID, { ...ID, bootSessionId: 'boot-b' }), 'CONFIRMED');
  assert.equal(oldRunnerGone(ID, undefined), 'UNKNOWN');
  assert.equal(oldRunnerGone({ pid: 4242 }, 'NO_PROCESS_WITH_PID'), 'UNKNOWN', 'a pid-only record confirms nothing');
  assert.equal(oldRunnerGone(ID, { ...ID, pid: 4243 }), 'UNKNOWN');
  assert.equal(processIdentityMatch(ID, { ...ID }), 'SAME');
  assert.equal(processIdentityMatch(ID, { ...ID, startTimeToken: 'x' }), 'PID_REUSED');
  assert.equal(processIdentityMatch({ pid: 4242 }, { pid: 4242 }), 'UNVERIFIABLE');
  assert.equal(processIdentityMatch(ID, 'NO_PROCESS_WITH_PID'), 'GONE');
});

test('D5 assessment: all conditions confirmed classify AUTO_RECOVERABLE, but the route stays the Human Gate (no trusted real-OS observation); nothing is performed or released', async (t) => {
  const texts = await runTexts(t);
  assert.equal(TRUSTED_REAL_OS_OBSERVATION_AVAILABLE, false);
  const a = assessRecovery(facts(texts));
  assert.equal(a.classification, 'AUTO_RECOVERABLE', JSON.stringify(a.reasons));
  assert.equal(a.effectiveRoute, 'HUMAN_GATE');
  assert.deepEqual(a.reasons, ['os_facts_not_trusted_real_os_observation']);
  assert.deepEqual([a.actionsPerformed, a.lockRelease, a.realOsProof], ['NONE', 'OPERATOR_ONLY', 'NOT_PROVEN']);
  // A caller's label never makes a fact trusted.
  assert.equal(assessRecovery(facts(texts, { provenance: 'TRUSTED_REAL_OS_OBSERVATION' as never })).effectiveRoute, 'HUMAN_GATE');
  // Deciding twice (a late promise, a second caller) decides the same and does nothing.
  assert.deepEqual(assessRecovery(facts(texts)), a);
});

test('D5 assessment: each missing condition alone sends the run to the Human Gate (Unknown Ownership, old Runner, VM, group, disk full, partial write, crash)', async (t) => {
  const texts = await runTexts(t);
  const unresolved = await runTexts(t, true);
  const cases: [Partial<RecoveryFacts>, string][] = [
    [{ oldRunnerObserved: { ...ID } }, 'old_runner_still_running'],
    [{ oldRunnerObserved: undefined }, 'old_runner_not_observable'],
    [{ oldRunnerRecorded: undefined }, 'old_runner_identity_not_recorded'],
    [{ journalText: undefined }, 'journal_not_available'],
    [{ journalText: unresolved.journalText }, 'ownership_unresolved'],
    [{ journalText: texts.journalText.slice(0, -1) }, 'ownership_journal_incomplete'],
    [{ journalText: texts.journalText.replace('"seq":0', '"seq":9') }, 'ownership_journal_corrupt'],
    [{ runId: 'rp-other-0001' }, 'ownership_journal_run_mismatch'],
    [{ ledgerText: undefined }, 'ledger_not_available'],
    [{ ledgerText: `${texts.ledgerText}{"partial` }, 'ledger_untrusted:partial_record_after_cleaned'],
    [{ ledgerText: 'not json\n' }, 'ledger_untrusted:line_not_json'],
    [{ vmAbsentInDedicatedLimaHome: 'UNCONFIRMED' }, 'vm_absence_not_confirmed'],
    [{ vmAbsentInDedicatedLimaHome: 'UNKNOWN' }, 'vm_absence_not_confirmed'],
    [{ processGroupGone: 'UNKNOWN' }, 'process_group_not_confirmed_gone'],
    [{ diskFull: true }, 'disk_full'],
    [{ diskFull: undefined }, 'disk_state_unknown'],
    [{ registryTail: 'TORN' }, 'registry_partial_write'],
    [{ registryTail: 'UNREADABLE' }, 'registry_unreadable'],
  ];
  for (const [over, reason] of cases) {
    const a = assessRecovery(facts(texts, over));
    assert.equal(a.classification, 'HUMAN_GATE', reason);
    assert.equal(a.effectiveRoute, 'HUMAN_GATE', reason);
    assert.ok(a.reasons.includes(reason), `${reason}: ${JSON.stringify(a.reasons)}`);
    assert.equal(a.actionsPerformed, 'NONE');
  }
});

const obs = (over: Partial<WatchdogObservation> = {}): WatchdogObservation => ({
  phase: 'MONITORING', nowMs: 1_000, hardAtMs: 10_000, marginMs: 1_000, lastHeartbeatMs: 900, heartbeatTimeoutMs: 5_000, graceMs: 2_000, termRequestedAtMs: undefined,
  target: ID, observed: { ...ID }, reaped: 'UNKNOWN', groupGone: 'UNKNOWN', vmAbsent: 'UNKNOWN', vmName: 'prc-0123456789abcdef', limaHome: '/Users/op/.prc-lima', dedicatedLimaHome: '/Users/op/.prc-lima',
  restartedWithoutState: false, ...over,
});

test('D5 watchdog: escalation starts at the hard deadline plus the margin or on a lost heartbeat, not before; every decision is an intent, never executed', () => {
  assert.deepEqual(escalationDue(obs()), []);
  assert.equal(decideWatchdogStep(obs()).action, 'NONE');
  assert.equal(decideWatchdogStep(obs({ nowMs: 10_999, lastHeartbeatMs: 10_000 })).action, 'NONE', 'within the margin');
  assert.deepEqual(escalationDue(obs({ nowMs: 11_000, lastHeartbeatMs: 10_999 })), ['hard_deadline_exceeded']);
  assert.deepEqual(escalationDue(obs({ nowMs: 6_000, lastHeartbeatMs: 1_000 })), ['heartbeat_lost']);
  const d = decideWatchdogStep(obs({ nowMs: 11_000, lastHeartbeatMs: 10_999 }));
  assert.deepEqual([d.action, d.signal, d.signalAllowed, d.executed, d.osBinding, d.stopGuarantee], ['REQUEST_TERM', 'TERM', true, false, 'NOT_BOUND', 'NOT_PROVEN']);
});

test('D5 watchdog: no signal to a wrong target: a pid alone, a reused pid, an unobservable identity or a restarted watchdog go to the Human Gate', () => {
  const due = { nowMs: 11_000, lastHeartbeatMs: 10_999 };
  for (const [over, reason] of [
    [{ target: { pid: 4242 } as never }, 'process_identity_unverified'],
    [{ observed: { ...ID, startTimeToken: 'other' } }, 'pid_reuse_suspected'],
    [{ observed: { ...ID, bootSessionId: 'boot-b' } }, 'pid_reuse_suspected'],
    [{ observed: undefined }, 'process_identity_unverified'],
    [{ restartedWithoutState: true }, 'watchdog_restarted_without_state'],
    [{ nowMs: Number.NaN }, 'observation_invalid'],
  ] as const) {
    const d = decideWatchdogStep(obs({ ...due, ...over }));
    assert.equal(d.action, 'HUMAN_GATE', reason);
    assert.equal(d.signalAllowed, false, reason);
    assert.equal(d.signal, undefined, reason);
    assert.ok(d.reasons.includes(reason), `${reason}: ${JSON.stringify(d.reasons)}`);
  }
  // KILL after the grace also needs the same identity.
  assert.equal(decideWatchdogStep(obs({ phase: 'TERM_REQUESTED', termRequestedAtMs: 11_000, nowMs: 13_000, observed: { ...ID, startTimeToken: 'other' } })).action, 'HUMAN_GATE');
  assert.equal(decideWatchdogStep(obs({ phase: 'TERM_REQUESTED', termRequestedAtMs: undefined, nowMs: 13_000 })).action, 'HUMAN_GATE');
});

test('D5 watchdog: TERM -> grace -> KILL -> reap -> group -> named VM in the dedicated LIMA_HOME -> DONE, each step confirmed; anything unconfirmed goes to the Human Gate', () => {
  let t = 11_000;
  const steps = driveFakeWatchdogForTests(obs({ nowMs: t, lastHeartbeatMs: 10_999 }), (d) => {
    t += 1_000;
    switch (d.action) {
      case 'REQUEST_TERM': return { termRequestedAtMs: t - 1_000, nowMs: t };
      case 'WAIT_GRACE': return { nowMs: t };
      case 'REQUEST_KILL': return { nowMs: t };
      case 'CHECK_REAP': return { reaped: 'CONFIRMED', nowMs: t };
      case 'CHECK_GROUP': return { groupGone: 'CONFIRMED', nowMs: t };
      case 'REQUEST_VM_STOP_DELETE': return { vmAbsent: 'CONFIRMED', nowMs: t };
      default: return {};
    }
  });
  assert.deepEqual(steps.map((s) => s.action), ['REQUEST_TERM', 'WAIT_GRACE', 'REQUEST_KILL', 'CHECK_REAP', 'CHECK_GROUP', 'REQUEST_VM_STOP_DELETE', 'DONE']);
  assert.deepEqual(steps.filter((s) => s.signalAllowed).map((s) => s.signal), ['TERM', 'KILL']);
  assert.equal(steps.find((s) => s.action === 'REQUEST_VM_STOP_DELETE')!.vm, 'prc-0123456789abcdef');
  assert.ok(steps.every((s) => s.executed === false && s.osBinding === 'NOT_BOUND'));
  // A process that exits during the grace is not killed.
  assert.equal(decideWatchdogStep(obs({ phase: 'TERM_REQUESTED', termRequestedAtMs: 11_000, nowMs: 12_000, observed: 'NO_PROCESS_WITH_PID' })).action, 'CHECK_REAP');
  for (const [over, reason] of [
    [{ phase: 'REAP_CHECKED', reaped: 'UNCONFIRMED' }, 'reap_unconfirmed'],
    [{ phase: 'GROUP_CHECKED', groupGone: 'UNCONFIRMED' }, 'process_group_unconfirmed'],
    [{ phase: 'GROUP_CHECKED', groupGone: 'UNKNOWN' }, 'process_group_unknown'],
    [{ phase: 'GROUP_CHECKED', groupGone: 'CONFIRMED', limaHome: '/Users/op/.lima' }, 'vm_not_named_in_dedicated_lima_home'],
    [{ phase: 'GROUP_CHECKED', groupGone: 'CONFIRMED', vmName: 'default' }, 'vm_not_named_in_dedicated_lima_home'],
    [{ phase: 'VM_STOP_DELETE_REQUESTED', vmAbsent: 'UNCONFIRMED' }, 'vm_absence_unconfirmed'],
  ] as const) {
    const d = decideWatchdogStep(obs(over as Partial<WatchdogObservation>));
    assert.deepEqual([d.action, d.reasons], ['HUMAN_GATE', [reason]], JSON.stringify(over));
  }
});
