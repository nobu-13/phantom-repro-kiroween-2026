// HD-0036-A WP-5: the Watchdog driver over a FAKE operations port (reference-probe-watchdog-driver.ts), the VM / host
// agent residue and crash recovery decisions (reference-probe-recovery.ts) and the watchdog decision fixes
// (reference-probe-watchdog.ts). Every answer is an in-memory value of a virtual world: no signal is sent, no process
// table is read, no VM command runs, nothing is released. A requested signal is a recorded intent, never an end.
// HD-0036-B1: the fake is built from a plain-data script only (no callback); the state carries a VerifiedOwnershipView
// derived from synthetic registry, ledger and journal texts (no caller-stated ownership).
// HD-0036-B1-A2: the script is a JSON text (P2), and no signal is requested without a target bound to the run (P1). The
// Runner the driver watches is pid 4321 (TARGET); the journal's pid 777 is a CHILD process the Controller started (a
// Lima command): its record says nothing about the Runner's ownership. No source of the Runner's identity exists in this
// scope, so every TERM / KILL decision ends in the Human Gate with no request; the TERM / KILL transitions are tested
// on the pure decision core (decideWatchdogStep) below.
// HD-0036-B1-A3: a caller's phase other than MONITORING is not lifecycle evidence (Human Gate
// phase_provenance_not_verified), and the driver never returns DONE (no terminal evidence in this scope). The observation
// path after a KILL (reap, group, VM residue) is tested on the decision core and the residue function.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../src/canonical-digest.ts';
import { buildLedgerRecord, checkAppend, serializeLedgerRecord, type LedgerView } from '../src/ledger.ts';
import { vmNameFor } from '../src/lima-command.ts';
import { nextHeartbeatLine, type HeartbeatRecord } from '../src/reference-probe-heartbeat.ts';
import { RUNNER_IDENTITY_SOURCE_AVAILABLE, deriveVerifiedOwnershipView, watchdogTargetBindingRules, type VerifiedOwnershipView } from '../src/reference-probe-watchdog-ownership.ts';
import { assessRecovery, assessVmHostagentResidue, decideCrashRecovery, type Confirmation, type ProcessIdentity } from '../src/reference-probe-recovery.ts';
import {
  WATCHDOG_LIFECYCLE_EVIDENCE_AVAILABLE,
  WATCHDOG_OS_OPERATIONS_BOUND,
  WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE,
  driveWatchdogStep,
  driveWatchdogStepProduction,
  MAX_FAKE_WATCHDOG_SCRIPT_BYTES,
  fakeWatchdogCalls,
  issueFakeWatchdogOperations,
  type FakeWatchdogScript,
  type WatchdogDriverState,
  type WatchdogOperations,
} from '../src/reference-probe-watchdog-driver.ts';
import { WATCHDOG_VM_OPERATION_SUPPORT, decideWatchdogStep, type WatchdogObservation } from '../src/reference-probe-watchdog.ts';
// HD-0036-B2-P1: the lifecycle core and the lifecycle-derived step.
import { LIFECYCLE_RESERVED_EVENTS, MAX_LIFECYCLE_EVENTS, MAX_LIFECYCLE_HEARTBEAT_EVENTS, decideLifecycleStart, nextLifecycleEvent, replayLifecycle, type LifecycleEvent, type LifecycleEventFields, type LifecycleEventFile } from '../src/reference-probe-lifecycle.ts';
import { APPROVED_MONITORING_LIMITS, OPERATOR_STOP_AUTHORIZATION_AVAILABLE, checkMonitoringLimits, driveWatchdogLifecycleStep, type WatchdogLifecycleInput, type WatchdogLifecycleStep } from '../src/reference-probe-watchdog-driver.ts';
import { LIMA_OPERATIONS } from '../src/lima-command.ts';

const RUN = 'rp-ctl-plain-0001';
const SESSION = '0123456789abcdef0123456789abcdef';
const BOOT = '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B';
const TARGET: ProcessIdentity = { pid: 4321, startTimeToken: '2026-11-19T09:45:00', bootSessionId: BOOT };
const ROW = '4321 1 4321 Thu Nov 19 09:45:00 2026\n';
// Synthetic registry, ledger and journal texts of one run (chains computed as the real writers do; nothing is written).
const VM = vmNameFor('r-trial-0');
const NONCE = 'synthetic-nonce-0001';
const shaHex = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
function chain(lines: readonly Record<string, unknown>[]): string {
  let prev = 'GENESIS';
  return lines.map((l, seq) => { const body = { ...l, seq, prev }; const digest = `sha256:${shaHex(canonicalJson(body)!)}`; prev = digest; return `${canonicalJson({ ...body, digest })}\n`; }).join('');
}
function ownershipTexts(resolved: 'ALL' | 'UNRESOLVED' | 'NONE', childPid = 777, session = '0123456789abcdef') {
  const registry = chain([{ v: 'run-registry/v1', kind: 'RUN_REGISTERED', data: { runId: RUN, nonce: NONCE } }]);
  let view: LedgerView | undefined; let ledger = '';
  for (const [kind, data] of [['RUN_OPENED', { policyDigest: `sha256:${'0'.repeat(64)}` }], ['ADMISSION_DECIDED', { decision: 'ADMITTED', reasons: [] }],
    ['TRANSITION', { cause: 'PREFLIGHT_OK', from: 'preflight', to: 'materializing' }], ['TRANSITION', { cause: 'MATERIALIZED', from: 'materializing', to: 'ready' }],
    ['TRANSITION', { cause: 'TRIAL_START', from: 'ready', to: 'starting' }], ['RESOURCE_INTENT', { resourceId: 'r-trial-0', resourceKind: 'TRIAL_VM', trialIndex: 0 }]] as const) {
    const r = buildLedgerRecord(view, RUN, kind, data as never); const c = checkAppend(view, r); assert.ok(c.ok, kind); view = c.view; ledger += serializeLedgerRecord(r);
  }
  const j = (event: string, extra: Record<string, unknown> = {}) => ({ v: 'ownership-journal/v1', runId: RUN, session, recordId: 1, attempt: 1, event, ...extra });
  const events = resolved === 'NONE' ? [] : [j('START_INTENT', { command: `/l start --tty=false ${VM}` }), j('START_CONFIRMED', { pid: childPid }),
    ...(resolved === 'ALL' ? [j('REAP_CONFIRMED'), j('GROUP_GONE'), j('HANDLE_RELEASED'), j('RESOLVED')] : [])];
  return { registryText: registry, ledgerText: ledger, journalText: chain(events) };
}
function viewOf(resolved: 'ALL' | 'UNRESOLVED' | 'NONE' = 'ALL', childPid = 777, session = '0123456789abcdef'): VerifiedOwnershipView {
  const r = deriveVerifiedOwnershipView({ origin: 'TEST', ...ownershipTexts(resolved, childPid, session), runId: RUN, vmName: VM, nonceDigest: `sha256:${shaHex(NONCE)}` });
  assert.equal(r.status, 'VERIFIED', JSON.stringify(r));
  return (r as Extract<typeof r, { status: 'VERIFIED' }>).view;
}
const START: WatchdogDriverState = {
  phase: 'MONITORING', runId: RUN, session: SESSION, target: TARGET, pgid: 4321, hardAtMs: 100_000, marginMs: 5_000, heartbeatTimeoutMs: 30_000, graceMs: 10_000, termRequestedAtMs: undefined,
  vmName: VM, limaHome: '/Users/op/.prc-lima', dedicatedLimaHome: '/Users/op/.prc-lima', ownershipView: viewOf('ALL'), restartedWithoutState: false,
};
function heartbeat(times: readonly number[]): string {
  let prev: HeartbeatRecord | undefined;
  let text = '';
  for (const t of times) { const n = nextHeartbeatLine(prev, { runId: RUN, session: SESSION, monotonicMs: t })!; text += n.line; prev = n.record; }
  return text;
}
// A virtual world: the clock, the heartbeat, the process table row, the reap / group / VM / host agent answers. Each
// step issues a fresh FAKE port from the current plain-data script (the fake has no callback) and collects its calls.
function world(over: Partial<{ now: number; hb: string | undefined; row: string; boot: string; reaped: Confirmation; group: Confirmation; vm: 'ABSENT' | 'PRESENT' | 'UNKNOWN';
  dir: 'ABSENT' | 'PRESENT' | 'UNKNOWN'; agent: 'NO_PROCESS' | 'RUNNING' | 'UNKNOWN'; signal: 'REQUESTED' | 'REFUSED' | 'UNKNOWN' }> = {}, throwing: readonly (keyof WatchdogOperations)[] = []) {
  const w = { now: 50_000, hb: heartbeat([40_000]) as string | undefined, row: ROW, boot: BOOT, reaped: 'UNKNOWN' as Confirmation, group: 'UNKNOWN' as Confirmation, vm: 'PRESENT' as string, dir: 'PRESENT' as string,
    agent: 'RUNNING' as string, signal: 'REQUESTED' as string, ...over };
  const calls: string[] = [];
  const script = (): FakeWatchdogScript => ({ nowMs: w.now, heartbeatText: w.hb ?? null, statusText: w.row, bootSessionText: w.boot, reaped: w.reaped, processGroupGone: w.group,
    vm: w.vm, instanceDirectory: w.dir, hostagent: w.agent, signal: w.signal, unavailable: [...throwing] });
  const ops = () => { const o = issueFakeWatchdogOperations(JSON.stringify(script())); assert.ok(o !== undefined); return o; };
  const step = (state: WatchdogDriverState) => { const o = ops(); const r = driveWatchdogStep(state, o); calls.push(...fakeWatchdogCalls(o)!); return r; };
  return { w, calls, ops, step };
}

test('WP-5 / B1-A2 driver: a live heartbeat is NONE; a stale heartbeat decides REQUEST_TERM but the target is not bound to the run: Human Gate, no request', () => {
  const x = world();
  const live = x.step(START);
  assert.deepEqual([live.outcome, live.decision?.action, live.requested], ['CONTINUE', 'NONE', 'NONE']);
  x.w.now = 70_000; // 30 s after the last heartbeat
  const term = x.step(START);
  assert.deepEqual([term.outcome, term.decision?.action, term.requested, term.state.phase], ['HUMAN_GATE', 'REQUEST_TERM', 'NONE', 'HUMAN_GATE']);
  assert.deepEqual([...term.reasons], ['watchdog_target_not_authorized', 'watchdog_session_not_bound_to_view', 'watchdog_target_not_bound_to_run', 'runner_identity_source_not_verified']);
  assert.deepEqual([term.osOperationsPerformed, term.signalDelivery, term.stopConfirmation], [0, 'NOT_PROVEN', 'OBSERVATION_ONLY']);
  assert.deepEqual([term.vmOperation, term.runEnd], ['NONE', 'NOT_PROVEN']);
  assert.deepEqual(x.calls.filter((c) => c.startsWith('signal') || c === 'requestSignal'), [], 'the port was never asked for a signal');
  // HD-0036-B1-A3: a state that claims a later phase (a TERM / KILL request, a reap or group check, a VM request, DONE)
  // is an unverified lifecycle claim: the Human Gate before the view and before any port; never a DONE.
  Object.assign(x.w, { row: '', reaped: 'CONFIRMED', group: 'CONFIRMED', vm: 'ABSENT', dir: 'ABSENT', agent: 'NO_PROCESS' });
  for (const phase of ['TERM_REQUESTED', 'KILL_REQUESTED', 'REAP_CHECKED', 'GROUP_CHECKED', 'VM_STOP_DELETE_REQUESTED', 'DONE'] as const) {
    const before = x.calls.length;
    const r = x.step({ ...START, phase, termRequestedAtMs: phase === 'TERM_REQUESTED' ? 60_000 : undefined });
    assert.deepEqual([r.outcome, [...r.reasons], r.requested, r.vmOperation, r.osOperationsPerformed, r.state.phase, r.runEnd, r.decision],
      ['HUMAN_GATE', ['phase_provenance_not_verified'], 'NONE', 'NONE', 0, 'HUMAN_GATE', 'NOT_PROVEN', undefined], phase);
    assert.equal(x.calls.length, before, `${phase}: no port asked`);
  }
  assert.ok(!(LIMA_OPERATIONS as readonly string[]).includes('stop'));
  assert.deepEqual(WATCHDOG_VM_OPERATION_SUPPORT, { stop: 'NOT_IMPLEMENTED', delete: 'NOT_BOUND' });
  // The Human Gate stays terminal.
  const g = x.step({ ...START, phase: 'HUMAN_GATE' });
  assert.deepEqual([g.outcome, [...g.reasons], g.requested, g.vmOperation, g.state.phase], ['HUMAN_GATE', ['human_gate_open'], 'NONE', 'NONE', 'HUMAN_GATE']);
  assert.deepEqual(x.calls.filter((c) => c.startsWith('signal') || c === 'requestSignal'), []);
  assert.deepEqual([WATCHDOG_LIFECYCLE_EVIDENCE_AVAILABLE, WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE], [false, false]);
});

test('B1-A2 decision core: the TERM / grace / KILL / reap / group transitions stay those of the pure decision (no port, no driver)', () => {
  const base = obs({ nowMs: 70_000, hardAtMs: 100_000, marginMs: 5_000, lastHeartbeatMs: 40_000, heartbeatTimeoutMs: 30_000, graceMs: 10_000 });
  const term = decideWatchdogStep(base);
  assert.deepEqual([term.action, term.signalAllowed], ['REQUEST_TERM', true]);
  assert.equal(decideWatchdogStep({ ...base, phase: 'TERM_REQUESTED', termRequestedAtMs: 70_000, nowMs: 75_000 }).action, 'WAIT_GRACE');
  assert.equal(decideWatchdogStep({ ...base, phase: 'TERM_REQUESTED', termRequestedAtMs: 70_000, nowMs: 80_000 }).action, 'REQUEST_KILL');
  assert.equal(decideWatchdogStep({ ...base, phase: 'KILL_REQUESTED', observed: 'NO_PROCESS_WITH_PID' as never }).action, 'CHECK_REAP');
  assert.equal(decideWatchdogStep({ ...base, phase: 'REAP_CHECKED', reaped: 'CONFIRMED', observed: 'NO_PROCESS_WITH_PID' as never }).action, 'CHECK_GROUP');
  assert.equal(decideWatchdogStep({ ...base, phase: 'GROUP_CHECKED', groupGone: 'CONFIRMED', observed: 'NO_PROCESS_WITH_PID' as never }).action, 'REQUEST_VM_STOP_DELETE');
  assert.equal(decideWatchdogStep({ ...base, lastHeartbeatMs: 69_000 }).action, 'NONE');
  // HD-0036-B1-A3: the observation path after a KILL, on the decision core (the driver gates these phases).
  assert.deepEqual([...decideWatchdogStep({ ...base, phase: 'REAP_CHECKED', reaped: 'UNKNOWN' }).reasons], ['reap_unknown']);
  assert.deepEqual([...decideWatchdogStep({ ...base, phase: 'GROUP_CHECKED', groupGone: 'UNKNOWN' }).reasons], ['process_group_unknown']);
  assert.equal(decideWatchdogStep({ ...base, phase: 'REAP_CHECKED', reaped: 'UNKNOWN' }).action, 'HUMAN_GATE');
  assert.equal(decideWatchdogStep({ ...base, phase: 'VM_STOP_DELETE_REQUESTED', vmAbsent: 'CONFIRMED' }).action, 'DONE');
  // The driver's own MONITORING step for a vanished target only moves to a reap check (no request, no end).
  const gone = world({ now: 70_000, row: '' }).step(START);
  assert.deepEqual([gone.outcome, gone.decision?.action, gone.state.phase, gone.requested, gone.runEnd], ['CONTINUE', 'CHECK_REAP', 'REAP_CHECKED', 'NONE', 'NOT_PROVEN']);
  // ... and that state is not lifecycle evidence either (no durable proof of the earlier observation).
  const next = world({ now: 71_000, row: '', reaped: 'CONFIRMED' }).step(gone.state);
  assert.deepEqual([next.outcome, [...next.reasons], next.requested], ['HUMAN_GATE', ['phase_provenance_not_verified'], 'NONE']);
});

test('WP-5 / B1-A3: a GROUP_CHECKED state never reaches the VM step (phase not verified); the residue decisions stay those of the residue function; no residue observed is never DONE', () => {
  const cases = [
    // HD-0036-B1: the ownership comes from the verified view (an unresolved journal record), never from the caller.
    [{ vm: 'ABSENT', dir: 'ABSENT', agent: 'NO_PROCESS' }, viewOf('UNRESOLVED'), 'ownership_unconfirmed'],
    [{ vm: 'ABSENT', dir: 'ABSENT', agent: 'RUNNING' }, viewOf('ALL'), 'hostagent_orphan_without_vm'],
    [{ vm: 'ABSENT', dir: 'PRESENT', agent: 'NO_PROCESS' }, viewOf('ALL'), 'instance_directory_left_without_vm'],
    [{ vm: 'UNKNOWN', dir: 'ABSENT', agent: 'NO_PROCESS' }, viewOf('ALL'), 'vm_state_unknown'],
    [{ vm: 'ABSENT', dir: 'ABSENT', agent: 'UNKNOWN' }, viewOf('ALL'), 'hostagent_state_unknown'],
    // HD-0036-B1-A3: everything ABSENT with NONE_RECORDED or ALL_RESOLVED_PER_JOURNAL: no residue observed, not an end.
    [{ vm: 'ABSENT', dir: 'ABSENT', agent: 'NO_PROCESS' }, viewOf('NONE'), undefined],
    [{ vm: 'ABSENT', dir: 'ABSENT', agent: 'NO_PROCESS' }, viewOf('ALL'), undefined],
  ] as const;
  for (const [w, view, reason] of cases) {
    const x = world({ ...w, row: '', reaped: 'CONFIRMED', group: 'CONFIRMED' });
    const r = x.step({ ...START, phase: 'GROUP_CHECKED', ownershipView: view });
    assert.deepEqual([r.outcome, [...r.reasons], r.requested, r.vmOperation, r.osOperationsPerformed, r.state.phase, r.runEnd],
      ['HUMAN_GATE', ['phase_provenance_not_verified'], 'NONE', 'NONE', 0, 'HUMAN_GATE', 'NOT_PROVEN'], String(reason));
    assert.deepEqual(x.calls, [], 'no port asked');
    const residue = assessVmHostagentResidue({ vm: w.vm, instanceDirectory: w.dir, hostagent: w.agent, ownership: view.ownership });
    if (reason === undefined) assert.deepEqual([residue.route, residue.vmStop], ['NO_RESIDUE_REPORTED', 'NOT_IMPLEMENTED'], 'the residue function only reports what was observed');
    else assert.ok(residue.route === 'HUMAN_GATE' && residue.reasons.includes(reason), `${reason}: ${JSON.stringify(residue.reasons)}`);
  }
  assert.ok(viewOf('NONE').ownershipScope === 'JOURNAL_CHILD_PROCESSES' && viewOf('ALL').runnerEnd === 'NOT_PROVEN');
});

test('WP-5 driver: an unobservable watchdog (clock, heartbeat, identity, reap, group) and a refused signal request go to the Human Gate; nothing is assumed', () => {
  const due = { now: 70_000 };
  const cases: [Parameters<typeof world>[0], (keyof WatchdogOperations)[], Partial<WatchdogDriverState>, string][] = [
    [due, ['nowMs'], {}, 'watchdog_clock_unavailable'],
    [{ ...due, hb: heartbeat([40_000]).replace('"seq":0', '"seq":1') }, [], {}, 'heartbeat_unverifiable'],
    [{ now: 39_000 }, [], {}, 'heartbeat_unverifiable'], // a heartbeat after the observer time (clock anomaly)
    [due, ['identityTexts'], {}, 'process_identity_unverified'],
    [{ ...due, row: '4321 1 4321 Thu Nov 19 09:45:07 2026\n' }, [], {}, 'pid_reuse_suspected'],
    [{ ...due, boot: '00000000-1111-2222-3333-444444444444' }, [], {}, 'boot_session_changed'],
    // HD-0036-B1-A3: a reap or group check phase from the caller is not verified (reap_unknown / process_group_unknown are
    // tested on the decision core).
    [{ ...due, row: '' }, ['reaped'], { phase: 'REAP_CHECKED' }, 'phase_provenance_not_verified'],
    [{ ...due, row: '' }, ['processGroupGone'], { phase: 'GROUP_CHECKED' }, 'phase_provenance_not_verified'],
    // HD-0036-B1-A2: the target is never authorized here, so the port's signal answer is never reached.
    [{ ...due, signal: 'REFUSED' }, [], {}, 'watchdog_target_not_authorized'],
    [{ ...due, signal: 'UNKNOWN' }, [], {}, 'watchdog_target_not_authorized'],
    [due, ['requestSignal'], {}, 'watchdog_target_not_authorized'],
    [due, [], { restartedWithoutState: true }, 'watchdog_restarted_without_state'],
  ];
  for (const [w, throwing, state, reason] of cases) {
    const x = world(w, throwing);
    const r = x.step({ ...START, ...state });
    assert.equal(r.outcome, 'HUMAN_GATE', reason);
    assert.ok(r.reasons.includes(reason), `${reason}: ${JSON.stringify(r.reasons)}`);
    assert.equal(r.state.phase, 'HUMAN_GATE');
    assert.ok(!x.calls.some((c) => c.startsWith('signal:') || c === 'requestSignal'), `${reason}: no signal requested`);
  }
  // Another boot session with no row for the pid: still the Human Gate, never a reap check (mutation M75).
  for (const phase of ['MONITORING', 'TERM_REQUESTED'] as const) {
    const x = world({ now: 70_000, row: '', boot: '00000000-1111-2222-3333-444444444444' });
    const r = x.step({ ...START, phase, termRequestedAtMs: phase === 'TERM_REQUESTED' ? 60_000 : undefined });
    // HD-0036-B1-A3: TERM_REQUESTED from the caller is gated before any observation.
    assert.deepEqual([r.outcome, r.reasons, r.decision], ['HUMAN_GATE', [phase === 'MONITORING' ? 'boot_session_changed' : 'phase_provenance_not_verified'], undefined], phase);
  }
  // An absent heartbeat is lost (escalation), not unverifiable.
  const absent = world({ hb: undefined }).step(START);
  assert.deepEqual([absent.decision?.action, absent.outcome, absent.requested], ['REQUEST_TERM', 'HUMAN_GATE', 'NONE']);
});

test('WP-5 driver: unissued, copied or production operations are refused before anything is asked; no OS operations port exists', () => {
  const x = world();
  const issued = x.ops();
  for (const ops of [{ ...issued }, Object.create(issued), {} as WatchdogOperations]) {
    const r = driveWatchdogStep(START, ops as WatchdogOperations);
    assert.deepEqual([r.outcome, r.reasons], ['REFUSED', ['watchdog_os_binding_not_bound']]);
    assert.deepEqual(fakeWatchdogCalls(issued), [], 'the issued port was asked nothing');
  }
  const p = driveWatchdogStepProduction(START);
  assert.deepEqual([p.outcome, p.reasons, p.osOperationsPerformed], ['REFUSED', ['watchdog_os_binding_not_bound'], 0]);
  assert.equal(WATCHDOG_OS_OPERATIONS_BOUND, false);
});

const obs = (over: Partial<WatchdogObservation> = {}): WatchdogObservation => ({
  phase: 'MONITORING', nowMs: 1_000, hardAtMs: 10_000, marginMs: 1_000, lastHeartbeatMs: 900, heartbeatTimeoutMs: 5_000, graceMs: 2_000, termRequestedAtMs: undefined,
  target: TARGET, observed: { ...TARGET }, reaped: 'UNKNOWN', groupGone: 'UNKNOWN', vmAbsent: 'UNKNOWN', vmName: 'prc-0123456789abcdef', limaHome: '/l', dedicatedLimaHome: '/l',
  restartedWithoutState: false, ...over,
});
test('WP-5 watchdog fixes: an observer that could not answer (no check value) is observation_invalid instead of a failure; a heartbeat after now is a Human Gate', () => {
  // Before HD-0036-A an undefined reap value made decideWatchdogStep throw (TypeError on toLowerCase).
  for (const over of [{ phase: 'REAP_CHECKED', reaped: undefined }, { phase: 'GROUP_CHECKED', groupGone: undefined }, { phase: 'VM_STOP_DELETE_REQUESTED', vmAbsent: 'MAYBE' }, { reaped: null }] as const) {
    const d = decideWatchdogStep(obs(over as never));
    assert.deepEqual([d.action, d.reasons], ['HUMAN_GATE', ['observation_invalid']], JSON.stringify(over));
  }
  const f = decideWatchdogStep(obs({ nowMs: 1_000, lastHeartbeatMs: 1_001 }));
  assert.deepEqual([f.action, f.reasons, f.signalAllowed], ['HUMAN_GATE', ['heartbeat_after_observer_time'], false]);
  assert.equal(decideWatchdogStep(obs({ nowMs: 1_000, lastHeartbeatMs: 1_000 })).action, 'NONE');
});

test('WP-5 recovery: residue and crash decisions route every unknown to the Human Gate; nothing is recovered automatically', () => {
  const clean = assessVmHostagentResidue({ vm: 'ABSENT', instanceDirectory: 'ABSENT', hostagent: 'NO_PROCESS', ownership: 'ALL_RESOLVED_PER_JOURNAL' });
  assert.deepEqual([clean.route, clean.reasons, clean.vmStop, clean.actionsPerformed, clean.realOsProof], ['NO_RESIDUE_REPORTED', [], 'NOT_IMPLEMENTED', 'NONE', 'NOT_PROVEN']);
  assert.equal(assessVmHostagentResidue(undefined as never).route, 'HUMAN_GATE');
  assert.deepEqual(decideCrashRecovery({ crashPoint: 'before_registry', assessment: undefined, residue: undefined }).route, 'NOTHING_TO_RECOVER');
  // Clean reported facts still go to the Human Gate (no trusted real-OS observation exists).
  const assessment = assessRecovery({ oldRunnerRecorded: TARGET, oldRunnerObserved: 'NO_PROCESS_WITH_PID', journalText: undefined, ledgerText: undefined, runId: RUN,
    vmAbsentInDedicatedLimaHome: 'CONFIRMED', processGroupGone: 'CONFIRMED', diskFull: false, registryTail: 'CLEAN', provenance: 'TEST_FAKE' });
  const d = decideCrashRecovery({ crashPoint: 'after_permit', assessment, residue: clean });
  assert.deepEqual([d.state, d.route, d.automaticRecovery, d.lockRelease, d.actionsPerformed], ['RUNNER_LOST', 'HUMAN_GATE', 'NEVER', 'OPERATOR_ONLY', 'NONE']);
  assert.ok(d.reasons.includes('journal_not_available'));
  // A copied assessment or a missing residue assessment is not accepted.
  assert.ok(decideCrashRecovery({ crashPoint: 'after_permit', assessment: { ...assessment, effectiveRoute: 'OPERATOR_RECOVERY_ELIGIBLE' }, residue: clean }).reasons.includes('recovery_assessment_not_issued'));
  assert.ok(decideCrashRecovery({ crashPoint: 'after_permit', assessment, residue: undefined }).reasons.includes('residue_assessment_absent'));
  // An unknown crash point is the worst case (a registered run with possibly running children).
  assert.equal(decideCrashRecovery({ crashPoint: 'somewhere', assessment, residue: clean }).state, 'RUNNER_LOST');
  const residue = assessVmHostagentResidue({ vm: 'PRESENT', instanceDirectory: 'PRESENT', hostagent: 'RUNNING', ownership: 'UNCONFIRMED' });
  const gated = decideCrashRecovery({ crashPoint: 'after_run_registration', assessment, residue });
  for (const r of ['vm_present', 'hostagent_running', 'ownership_unconfirmed']) assert.ok(gated.reasons.includes(r), r);
});

// Defence in depth that no dynamic input reaches alone (the decision core already refuses a signal for any identity that
// is not SAME): the driver checks the identity again before it asks the port. Pinned here; "static:" is not dynamic
// evidence.
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const code = (f: string) => fs.readFileSync(path.join(SRC, f), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
test('static: the driver re-checks the identity before a signal request, names no stop operation, and asks no port before the issuance check', () => {
  const d = code('reference-probe-watchdog-driver.ts');
  assert.equal(d.split("if (identity.comparison !== 'SAME') return gate(['process_identity_not_same', ...identity.rules], decision);").length - 1, 1);
  assert.ok(d.indexOf('!FAKE_OPERATIONS.has(ops)') < d.indexOf('ops.nowMs()'), 'the issuance check comes before the first port call');
  // HD-0036-B1: the caller ownership refusal and the view checks come before the first port call; the fake has no callback.
  for (const c of ["Object.hasOwn(state, 'ownership')", '!isVerifiedOwnershipView(view)', "view.origin !== 'TEST'", 'view.runId !== state.runId || view.vmName !== state.vmName'])
    assert.ok(d.indexOf(c) > d.indexOf('!FAKE_OPERATIONS.has(ops)') && d.indexOf(c) < d.indexOf('ops.nowMs()'), c);
  assert.ok(!/FAKE_OPERATIONS\.add\((ops|script)\)/.test(d) && d.split('FAKE_OPERATIONS.add(').length - 1 === 1, 'one issuance, of the object built here');
  assert.ok(d.includes('ownership: view.ownership });') && !/state\.ownership(?!View)/.test(d));
  for (const token of ['kill(', '.kill', 'buildLimaCommand', "'stop'", 'deleteTrialVm', 'release(', 'breakStale', 'recordRecovery']) assert.ok(!d.includes(token), token);
  const w = code('reference-probe-watchdog.ts');
  assert.ok(w.includes("export const WATCHDOG_VM_OPERATION_SUPPORT = Object.freeze({ stop: 'NOT_IMPLEMENTED', delete: 'NOT_BOUND' } as const);"));
  const r = code('reference-probe-recovery.ts');
  assert.ok(r.includes("automaticRecovery: 'NEVER' as const,") && r.includes("vmStop: 'NOT_IMPLEMENTED' as const,"));
});

// --- HD-0036-B1: capability separation and the verified ownership ---------------------------------------------------
const SCRIPT: FakeWatchdogScript = { nowMs: 50_000, heartbeatText: heartbeat([40_000]), statusText: ROW, bootSessionText: BOOT, reaped: 'UNKNOWN', processGroupGone: 'UNKNOWN',
  vm: 'PRESENT', instanceDirectory: 'PRESENT', hostagent: 'RUNNING', signal: 'REQUESTED', unavailable: [] };
test('B1-A2 fake: only a JSON text of the closed schema (at most 16 KiB) is a script; objects, Proxies, functions and String objects are refused unread', () => {
  let traps = 0;
  const count = <T extends object>(t: T) => new Proxy(t, { get: (o, k) => { traps += 1; return Reflect.get(o, k); }, getPrototypeOf: (o) => { traps += 1; return Reflect.getPrototypeOf(o); },
    ownKeys: (o) => { traps += 1; return Reflect.ownKeys(o); }, getOwnPropertyDescriptor: (o, k) => { traps += 1; return Reflect.getOwnPropertyDescriptor(o, k); } });
  let ran = 0;
  const side = () => { ran += 1; return 'REQUESTED'; };
  const json = (v: unknown) => JSON.stringify(v);
  const notText: unknown[] = [SCRIPT, count({ ...SCRIPT }), count([json(SCRIPT)]), new String(json(SCRIPT)), side, issueFakeWatchdogOperations, null, undefined, 1, true, Symbol('s')];
  for (const v of notText) assert.equal(issueFakeWatchdogOperations(v), undefined, String(typeof v));
  assert.deepEqual([traps, ran], [0, 0], 'no trap, getter or callback of a refused input ever ran');
  const badText = [
    '', 'not json', '[]', 'null', '"text"', json({ ...SCRIPT, extra: 1 }), json((({ signal: _s, ...rest }) => rest)(SCRIPT)), json({ ...SCRIPT, vm: { vm: 'ABSENT' } }), json({ ...SCRIPT, nowMs: 1.5 }),
    json({ ...SCRIPT, unavailable: ['kill'] }), json({ ...SCRIPT, unavailable: 'nowMs' }), json({ ...SCRIPT, unavailable: [...FAKE_ALL, 'nowMs'] }), json({ ...SCRIPT, statusText: [ROW] }),
    json({ ...SCRIPT, heartbeatText: 'x'.repeat(MAX_FAKE_WATCHDOG_SCRIPT_BYTES) }), `${json(SCRIPT)}${' '.repeat(MAX_FAKE_WATCHDOG_SCRIPT_BYTES)}`,
    json({ ...SCRIPT, heartbeatText: 'ü'.repeat(MAX_FAKE_WATCHDOG_SCRIPT_BYTES / 2 - 50) }), // fewer characters than the limit, more bytes
  ];
  for (const t of badText) assert.equal(issueFakeWatchdogOperations(t), undefined, t.slice(0, 60));
  assert.equal(MAX_FAKE_WATCHDOG_SCRIPT_BYTES, 16 * 1024);
  // The parsed values are the only answers; the text is not kept as a live object.
  const ops = issueFakeWatchdogOperations(json(SCRIPT))!;
  assert.ok(ops !== undefined);
  assert.equal(ops.requestSignal(TARGET, 'TERM'), 'REQUESTED');
  assert.deepEqual(fakeWatchdogCalls(ops), ['requestSignal', 'signal:TERM']);
  assert.equal(fakeWatchdogCalls({ ...ops }), undefined);
  // Even with a fake that would answer REQUESTED, the driver requests nothing (the target is not bound to the run).
  const d = world({ now: 70_000 }).step(START);
  assert.deepEqual([d.outcome, d.requested, d.osOperationsPerformed, d.signalDelivery, d.stopConfirmation], ['HUMAN_GATE', 'NONE', 0, 'NOT_PROVEN', 'OBSERVATION_ONLY']);
});
const FAKE_ALL = ['nowMs', 'heartbeatText', 'identityTexts', 'reaped', 'processGroupGone', 'vm', 'hostagent', 'requestSignal'];
test('B1 ownership: a caller-supplied ownership is refused; an unissued, copied, other-run or other-VM view is a Human Gate before any port is asked or any signal requested', () => {
  const x = world({ now: 70_000 });
  const caller = x.step({ ...START, ownership: 'ALL_RESOLVED_PER_JOURNAL' } as unknown as WatchdogDriverState);
  assert.deepEqual([caller.outcome, caller.reasons], ['REFUSED', ['caller_supplied_ownership_refused']]);
  for (const [view, reason] of [
    [undefined, 'ownership_view_not_verified'], [{ ...viewOf('ALL') }, 'ownership_view_not_verified'], [{ ownership: 'ALL_RESOLVED_PER_JOURNAL' }, 'ownership_view_not_verified'],
  ] as const) {
    const r = x.step({ ...START, ownershipView: view });
    assert.deepEqual([r.outcome, r.reasons, r.requested], ['HUMAN_GATE', [reason], 'NONE']);
  }
  for (const state of [{ runId: 'rp-ctl-plain-0002' }, { vmName: vmNameFor('r-trial-9') }] as const) {
    const r = x.step({ ...START, ...state });
    assert.deepEqual([r.outcome, r.reasons, r.requested], ['HUMAN_GATE', ['ownership_view_mismatch'], 'NONE'], JSON.stringify(state));
  }
  assert.deepEqual(x.calls, [], 'no port was asked for a refused or gated ownership');
  // An unresolved or an unrecorded journal never reaches DONE (HD-0036-B1-A3: before, NONE_RECORDED with everything absent
  // was DONE; now the GROUP_CHECKED claim itself is not verified).
  for (const v of [viewOf('UNRESOLVED'), viewOf('NONE'), viewOf('ALL')]) {
    const r = world({ row: '', reaped: 'CONFIRMED', group: 'CONFIRMED', vm: 'ABSENT', dir: 'ABSENT', agent: 'NO_PROCESS' }).step({ ...START, phase: 'GROUP_CHECKED', ownershipView: v });
    assert.deepEqual([r.outcome, [...r.reasons], r.requested, r.vmOperation, r.state.phase], ['HUMAN_GATE', ['phase_provenance_not_verified'], 'NONE', 'NONE', 'HUMAN_GATE'], v.ownership);
  }
});

// --- HD-0036-B1-A2 (P1): Watchdog target authorization ----------------------------------------------------------------
// The Runner is pid 4321 (TARGET) with the heartbeat session SESSION (32 hex); the journal's records are the Controller's
// child processes (pid 777, Controller session 16 hex). None of the evidence binds the Runner to the run.
test('B1-A2 target: no view, run, VM, session, pid or consistent rewrite of the evidence reaches a signal request; each is a Human Gate with its reason', () => {
  const due = { now: 70_000 }; // the heartbeat is stale: the decision core asks for TERM
  // A consistent rewrite of journal, registry and ledger (chains recomputed) that names the Runner's pid 4321 and a
  // session derived from the Runner's: still no Runner identity, and 4321 now reads as a child process.
  const rewritten = viewOf('ALL', 4321, SESSION.slice(0, 16));
  const OTHER = 'ffffffffffffffffffffffffffffffff';
  const otherHb = nextHeartbeatLine(undefined, { runId: RUN, session: OTHER, monotonicMs: 40_000 })!.line;
  const cases: [Partial<WatchdogDriverState>, readonly string[], Record<string, unknown>?][] = [
    [{ ownershipView: viewOf('UNRESOLVED') }, ['ownership_unconfirmed', 'runner_identity_source_not_verified']],
    [{ ownershipView: viewOf('NONE') }, ['runner_ownership_not_recorded', 'watchdog_target_not_bound_to_run', 'runner_identity_source_not_verified']],
    [{ ownershipView: viewOf('ALL', 777) }, ['watchdog_target_not_bound_to_run', 'runner_identity_source_not_verified']],
    [{ session: OTHER }, ['watchdog_session_not_bound_to_view'], { hb: otherHb }],
    [{ ownershipView: rewritten }, ['watchdog_target_is_journal_child', 'watchdog_session_not_bound_to_view', 'runner_identity_source_not_verified']],
  ];
  for (const [state, reasons, w] of cases) {
    const x = world({ ...due, ...w });
    const r = x.step({ ...START, ...state });
    assert.equal(r.outcome, 'HUMAN_GATE', JSON.stringify(state));
    assert.equal(r.requested, 'NONE');
    assert.ok(r.decision?.action === 'REQUEST_TERM' || r.decision?.action === 'REQUEST_KILL', JSON.stringify(r.decision));
    for (const reason of ['watchdog_target_not_authorized', ...reasons]) assert.ok(r.reasons.includes(reason), `${reason}: ${JSON.stringify(r.reasons)}`);
    assert.ok(!x.calls.some((c) => c === 'requestSignal' || c.startsWith('signal:')), 'no signal request reached the port');
  }
  // A KILL claim (TERM_REQUESTED from the caller): HD-0036-B1-A3 gates the phase before any decision.
  {
    const x = world(due);
    const r = x.step({ ...START, phase: 'TERM_REQUESTED', termRequestedAtMs: 55_000 });
    assert.deepEqual([r.outcome, [...r.reasons], r.requested, r.decision, x.calls], ['HUMAN_GATE', ['phase_provenance_not_verified'], 'NONE', undefined, []]);
  }
  // Another run or VM than the view: the Human Gate before any port (unchanged from HD-0036-B1).
  for (const state of [{ runId: 'rp-ctl-plain-0002' }, { vmName: vmNameFor('r-trial-9') }] as const) {
    const x = world(due);
    const r = x.step({ ...START, ...state });
    assert.deepEqual([r.outcome, r.reasons, r.requested, x.calls], ['HUMAN_GATE', ['ownership_view_mismatch'], 'NONE', []], JSON.stringify(state));
  }
  // The binding rules themselves: never empty in this scope (no independent Runner identity source).
  assert.equal(RUNNER_IDENTITY_SOURCE_AVAILABLE, false);
  for (const v of [viewOf('ALL'), viewOf('NONE'), viewOf('UNRESOLVED'), rewritten, { ...viewOf('ALL') }, undefined])
    assert.ok(watchdogTargetBindingRules(v, { runId: RUN, vmName: VM, session: SESSION, pid: TARGET.pid }).includes('runner_identity_source_not_verified'));
  assert.deepEqual([...watchdogTargetBindingRules({ ...viewOf('ALL') }, { runId: RUN, vmName: VM, session: SESSION, pid: 4321 })], ['ownership_view_not_verified', 'runner_identity_source_not_verified']);
  assert.ok(watchdogTargetBindingRules(viewOf('ALL'), { runId: 'rp-other', vmName: VM, session: SESSION, pid: 4321 }).includes('ownership_view_mismatch'));
});
test('static: the target binding is checked right before every signal request; the fake reads a string only', () => {
  const d = code('reference-probe-watchdog-driver.ts');
  const bind = d.indexOf('const binding = watchdogTargetBindingRules(view,');
  const gate = d.indexOf("if (binding.length > 0) return gate(['watchdog_target_not_authorized', ...binding], decision);");
  const req = d.indexOf('ops.requestSignal(state.target, signal)');
  assert.ok(bind > 0 && gate > bind && req > gate && d.split('ops.requestSignal(').length - 1 === 1, `${bind} ${gate} ${req}`);
  assert.ok(d.includes("if (typeof scriptJson !== 'string' ||") && !d.includes('getOwnPropertyDescriptor') && !d.includes('Reflect.ownKeys') && !d.includes('getPrototypeOf'));
  const o = code('reference-probe-watchdog-ownership.ts');
  assert.ok(o.includes('export const RUNNER_IDENTITY_SOURCE_AVAILABLE = false as const;') && !/RUNNER_IDENTITY_SOURCE_AVAILABLE\s*=\s*true/.test(o));
});

// --- HD-0036-B1-A3: phase provenance and terminal evidence ----------------------------------------------------------
const fields = (r: ReturnType<typeof driveWatchdogStep>) => [r.outcome, [...r.reasons], r.requested, r.vmOperation, r.osOperationsPerformed, r.state.phase, r.runEnd];
test('B1-A3: DONE (with a verified, an unissued, a forged or no view), an unknown or malformed phase is never accepted; the Human Gate before any port', () => {
  const x = world({ row: '', reaped: 'CONFIRMED', group: 'CONFIRMED', vm: 'ABSENT', dir: 'ABSENT', agent: 'NO_PROCESS' });
  for (const view of [viewOf('ALL'), viewOf('NONE'), { ...viewOf('ALL') }, { ownership: 'ALL_RESOLVED_PER_JOURNAL', runId: RUN, vmName: VM }, undefined])
    assert.deepEqual(fields(x.step({ ...START, phase: 'DONE', ownershipView: view })), ['HUMAN_GATE', ['phase_provenance_not_verified'], 'NONE', 'NONE', 0, 'HUMAN_GATE', 'NOT_PROVEN']);
  for (const phase of ['BOGUS', 'done', '', 7, null, undefined, { phase: 'DONE' }])
    assert.deepEqual(fields(x.step({ ...START, phase } as unknown as WatchdogDriverState)), ['HUMAN_GATE', ['phase_invalid'], 'NONE', 'NONE', 0, 'HUMAN_GATE', 'NOT_PROVEN'], String(phase));
  assert.deepEqual(x.calls, [], 'no port asked for a DONE claim or an invalid phase');
});
test('B1-A3: UNCONFIRMED with a live heartbeat keeps watching read-only; with a lost heartbeat it is a Human Gate with no request; nothing acts while watching', () => {
  const live = world({ now: 50_000 });
  const ok = live.step({ ...START, ownershipView: viewOf('UNRESOLVED') });
  assert.deepEqual([ok.outcome, ok.decision?.action, ...fields(ok).slice(1)], ['CONTINUE', 'NONE', [], 'NONE', 'NONE', 0, 'MONITORING', 'NOT_PROVEN']);
  // Only observations were asked: the clock, the heartbeat and the identity; no signal, no VM or host agent question.
  assert.deepEqual(live.calls, ['nowMs', 'heartbeatText', 'identityTexts']);
  for (let i = 0; i < 3; i += 1) assert.equal(live.step({ ...START, ownershipView: viewOf('UNRESOLVED') }).state.phase, 'MONITORING');
  assert.ok(!live.calls.some((c) => c === 'requestSignal' || c.startsWith('signal:') || c === 'vm' || c === 'hostagent' || c === 'reaped' || c === 'processGroupGone'));
  const lost = world({ now: 70_000 });
  const g = lost.step({ ...START, ownershipView: viewOf('UNRESOLVED') });
  assert.deepEqual(fields(g).slice(0, 1).concat(fields(g).slice(2)), ['HUMAN_GATE', 'NONE', 'NONE', 0, 'HUMAN_GATE', 'NOT_PROVEN']);
  assert.ok(g.reasons.includes('watchdog_target_not_authorized') && g.reasons.includes('ownership_unconfirmed'), JSON.stringify(g.reasons));
  assert.ok(!lost.calls.some((c) => c === 'requestSignal' || c.startsWith('signal:')));
});
const SRC_A3 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
test('static: the phase check comes before the view and every port; no DONE is returned without terminal evidence', () => {
  const d = fs.readFileSync(path.join(SRC_A3, 'reference-probe-watchdog-driver.ts'), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  const core = d.slice(d.indexOf('export function driveWatchdogStep('), d.indexOf('export function driveWatchdogStepProduction('));
  const phase = core.indexOf("if (state.phase !== 'MONITORING' && !lifecycle) return gate(['phase_provenance_not_verified']);");
  assert.ok(phase > 0 && phase < core.indexOf('const view = state.ownershipView;') && phase < core.indexOf('ops.nowMs()'));
  assert.ok(core.indexOf("if (!WATCHDOG_PHASES.includes(state.phase)) return gate(['phase_invalid']);") < phase);
  assert.equal(core.split("step('DONE'").length - 1, 1, 'one DONE site, behind the terminal evidence switch');
  assert.ok(core.includes("return terminal ? step('DONE'"));
  assert.ok(core.includes('const terminal: boolean = WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE;') && core.includes('const lifecycle: boolean = WATCHDOG_LIFECYCLE_EVIDENCE_AVAILABLE;'));
  assert.ok(d.includes('export const WATCHDOG_LIFECYCLE_EVIDENCE_AVAILABLE = false as const;') && d.includes('export const WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE = false as const;'));
  assert.ok(core.includes("case 'DONE': return gate(['run_end_not_proven', ...decision.reasons], decision);"));
});

// --- HD-0036-B2-P1: the lifecycle-derived step (Architecture C) -------------------------------------------------------
// The phase comes from the replayed lifecycle record only; liveness is the heartbeat SEQUENCE advance seen at the
// Watchdog's own times; nothing is requested, operated, cleaned, recovered or ended; the event to append is data only.
const WD = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const LC_NONCE = `sha256:${shaHex(NONCE)}`;
const LIMITS = JSON.stringify({ heartbeatStallMs: 30_000, maxObservationGapMs: 60_000, maxMonitoringMs: 3_600_000, maxHeartbeatEvents: 1_000, basis: 'DESIGN_ASSUMPTION' });
type LcStep = Partial<LifecycleEventFields> & { readonly event: LifecycleEventFields['event'] };
function lcRecord(steps: readonly LcStep[]): LifecycleEventFile[] {
  const files: LifecycleEventFile[] = [];
  let prev: LifecycleEvent | undefined;
  for (const s of steps) {
    const n = nextLifecycleEvent(prev, { runId: RUN, nonceDigest: LC_NONCE, watchdogSession: WD, runnerSession: prev?.runnerSession ?? 'UNBOUND', bootSessionId: BOOT, reasons: [], heartbeatSeq: -1,
      watchdogMonoMs: 10_000, ...s } as LifecycleEventFields);
    assert.ok(n !== undefined, JSON.stringify(s));
    files.push(n.file); prev = n.event;
  }
  return files;
}
// WATCH_STARTED at 10 s, the heartbeat seq 0 seen at 20 s.
const LC_MONITORING = () => lcRecord([{ event: 'WATCH_STARTED', watchdogMonoMs: 10_000 }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: SESSION, watchdogMonoMs: 20_000 }]);
// The Runner's heartbeat monotonic values are deliberately far from the Watchdog's (another clock, never compared).
const runnerHeartbeat = (n: number) => heartbeat(Array.from({ length: n }, (_, i) => 9_000_000 + i * 5));
function lcStep(input: Partial<WatchdogLifecycleInput> = {}, w: Parameters<typeof world>[0] = {}, throwing: readonly (keyof WatchdogOperations)[] = []) {
  const x = world({ now: 25_000, hb: runnerHeartbeat(1), ...w }, throwing);
  const ops = x.ops();
  const r = driveWatchdogLifecycleStep({ lifecycleFiles: LC_MONITORING(), runId: RUN, nonceDigest: LC_NONCE, watchdogSession: WD, ownershipView: viewOf('UNRESOLVED'), limits: LIMITS, ...input }, ops);
  return { r, calls: fakeWatchdogCalls(ops)! };
}
const inert = (r: WatchdogLifecycleStep) => [r.requested, r.vmOperation, r.osOperationsPerformed, r.signalDelivery, r.runEnd, r.heartbeatAuthenticity, r.detectionDelay, r.clockTrust, r.writer];
const INERT = ['NONE', 'NONE', 0, 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_CALLED'];
const NO_ACTION_CALLS = (calls: readonly string[]) => calls.filter((c) => ['requestSignal', 'reaped', 'processGroupGone', 'vm', 'hostagent', 'identityTexts'].includes(c) || c.startsWith('signal:'));

test('B2-P1 driver: UNCONFIRMED ownership with an advancing heartbeat sequence continues read-only; the advance is returned as an event, never as authenticity; the Runner monotonic values are not compared', () => {
  // The heartbeat now has seq 0..2 (one advance since the record's seq 0).
  const { r, calls } = lcStep({}, { hb: runnerHeartbeat(3) });
  assert.deepEqual([r.outcome, r.phase, r.reasons, r.heartbeatProgress, r.gatePersistence, r.limitsStatus], ['CONTINUE', 'MONITORING', [], 'ADVANCED', 'NOT_APPLICABLE', 'PROVISIONAL_NOT_VERIFIED']);
  assert.deepEqual(inert(r), INERT);
  const e = JSON.parse(r.appendEvent!.text);
  assert.deepEqual([r.appendEvent!.name, e.event, e.heartbeatSeq, e.runnerSession, e.watchdogMonoMs, e.seq], ['0000000002.json', 'HEARTBEAT_ADVANCED', 2, SESSION, 25_000, 2]);
  assert.equal(replayLifecycle([...LC_MONITORING(), r.appendEvent!], { runId: RUN, nonceDigest: LC_NONCE }).phase, 'MONITORING');
  // Only the clock, the boot session and the heartbeat were asked; no identity, reap, group, VM, host agent or signal.
  assert.deepEqual(calls, ['nowMs', 'bootSessionText', 'heartbeatText']);
  // The same sequence within the stall limit: continue, no event.
  const same = lcStep({}, { now: 49_999, hb: runnerHeartbeat(1) }).r;
  assert.deepEqual([same.outcome, same.heartbeatProgress, same.appendEvent, same.reasons], ['CONTINUE', 'NOT_ADVANCED', undefined, []]);
  // A heartbeat whose Runner times are far before or after the Watchdog's makes no difference (no comparison).
  for (const t of [[0], [99_999_999]]) assert.equal(lcStep({}, { hb: heartbeat(t) }).r.outcome, 'CONTINUE');
});

test('B2-P1 driver: a stalled, absent, vanished, regressed, re-sessioned, torn or invalid heartbeat is the Human Gate with the gate event returned; nothing acts', () => {
  const cases: [Parameters<typeof world>[0], string[]][] = [
    [{ now: 50_000, hb: runnerHeartbeat(1) }, ['heartbeat_stalled']],
    [{ hb: undefined }, ['heartbeat_disappeared']],
    [{ hb: '' }, ['heartbeat_disappeared']],
    [{ hb: runnerHeartbeat(1).replace('"seq":0', '"seq":1') }, ['heartbeat_seq_gap', 'heartbeat_unverifiable']],
    [{ hb: `${runnerHeartbeat(1)}{"v":` }, ['heartbeat_torn_tail']],
    [{ hb: heartbeat([1]).replace(SESSION, 'f'.repeat(32)).replace(/"digest":"[^"]+"/, '"digest":"sha256:' + '0'.repeat(64) + '"') }, ['heartbeat_digest_mismatch', 'heartbeat_unverifiable']],
  ];
  for (const [w, reasons] of cases) {
    const { r, calls } = lcStep({}, w);
    assert.deepEqual([r.outcome, r.phase, [...r.reasons], r.gatePersistence], ['HUMAN_GATE', 'HUMAN_GATE', reasons, 'APPEND_EVENT_RETURNED'], JSON.stringify(reasons));
    assert.deepEqual(inert(r), INERT);
    const e = JSON.parse(r.appendEvent!.text);
    assert.deepEqual([e.event, e.reasons, e.runnerSession], ['HUMAN_GATE_OPENED', reasons, SESSION]);
    assert.equal(replayLifecycle([...LC_MONITORING(), r.appendEvent!], { runId: RUN, nonceDigest: LC_NONCE }).phase, 'HUMAN_GATE');
    assert.deepEqual(NO_ACTION_CALLS(calls), []);
  }
  // Another heartbeat session (a replaced file with a consistent chain) and a regressed sequence.
  const resessioned = (() => { let prev: HeartbeatRecord | undefined; let t = ''; for (const m of [1, 2]) { const n = nextHeartbeatLine(prev, { runId: RUN, session: 'f'.repeat(32), monotonicMs: m })!; t += n.line; prev = n.record; } return t; })();
  assert.deepEqual([...lcStep({}, { hb: resessioned }).r.reasons], ['heartbeat_session_changed']);
  const advanced = lcRecord([{ event: 'WATCH_STARTED' }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 4, runnerSession: SESSION, watchdogMonoMs: 20_000 }]);
  assert.deepEqual([...lcStep({ lifecycleFiles: advanced }, { hb: runnerHeartbeat(2) }).r.reasons], ['heartbeat_seq_regressed']);
  // Before any heartbeat: continue until the stall limit from WATCH_STARTED, then the gate.
  const onlyStarted = lcRecord([{ event: 'WATCH_STARTED', watchdogMonoMs: 10_000 }]);
  assert.deepEqual([lcStep({ lifecycleFiles: onlyStarted }, { hb: undefined, now: 39_999 }).r.outcome, lcStep({ lifecycleFiles: onlyStarted }, { hb: undefined, now: 39_999 }).r.heartbeatProgress], ['CONTINUE', 'NOT_OBSERVED']);
  assert.deepEqual([...lcStep({ lifecycleFiles: onlyStarted }, { hb: undefined, now: 40_000 }).r.reasons], ['heartbeat_stalled']);
});

test('B2-P1 driver (10.4): an unavailable observer clock, a clock behind the record (rollback), an observation gap (suspend) and a monitoring period beyond its limit are the Human Gate', () => {
  const cases: [Parameters<typeof world>[0], (keyof WatchdogOperations)[], string[]][] = [
    [{}, ['nowMs'], ['watchdog_clock_unavailable']],
    [{ now: -5 }, [], ['watchdog_clock_unavailable']],
    [{ now: 19_999 }, [], ['observer_clock_rollback_suspected']],
    [{ now: 80_001 }, [], ['observation_gap_exceeded', 'suspend_or_observer_stop_suspected']],
    [{}, ['bootSessionText'], ['boot_session_unreadable']],
    [{ boot: '00000000-1111-2222-3333-444444444444' }, [], ['boot_session_changed']],
  ];
  for (const [w, throwing, reasons] of cases) {
    const { r, calls } = lcStep({}, w, throwing);
    assert.deepEqual([r.outcome, r.phase, [...r.reasons]], ['HUMAN_GATE', 'HUMAN_GATE', reasons], JSON.stringify(reasons));
    assert.deepEqual(inert(r), INERT);
    assert.ok(!calls.includes('heartbeatText'), 'the heartbeat is not read after a clock or boot failure');
    assert.deepEqual(NO_ACTION_CALLS(calls), []);
  }
  // The gate event never moves the Watchdog's clock backwards in the record.
  const rb = lcStep({}, { now: 19_999 }).r;
  assert.equal(JSON.parse(rb.appendEvent!.text).watchdogMonoMs, 20_000);
  // The monitoring period: a record whose watch started long ago (each observation within the gap limit).
  const long = lcRecord([{ event: 'WATCH_STARTED', watchdogMonoMs: 0 }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: SESSION, watchdogMonoMs: 3_590_000 }]);
  assert.deepEqual([...lcStep({ lifecycleFiles: long }, { now: 3_600_001 }).r.reasons], ['monitoring_period_exceeded']);
  // The event budget bounds the record (and the delay a consistent forgery can cause).
  const budget = JSON.stringify({ ...JSON.parse(LIMITS), maxHeartbeatEvents: 1 });
  assert.deepEqual([...lcStep({ limits: budget }, { hb: runnerHeartbeat(2) }).r.reasons], ['lifecycle_event_budget_exhausted']);
});

test('B2-P1 driver (10.5): absent, measured, malformed or object limits are never assumed: the Human Gate before the clock; no built-in or approved limit exists', () => {
  assert.equal(APPROVED_MONITORING_LIMITS, null);
  const base = JSON.parse(LIMITS);
  const cases: [unknown, string][] = [
    [undefined, 'monitoring_limits_not_configured'], ['', 'monitoring_limits_not_configured'], [base, 'monitoring_limits_not_configured'], [new String(LIMITS), 'monitoring_limits_not_configured'],
    [JSON.stringify({ ...base, basis: 'MEASURED' }), 'monitoring_limits_measured_basis_not_available'], [JSON.stringify({ ...base, basis: 'GUESS' }), 'monitoring_limits_basis_invalid'],
    [JSON.stringify({ ...base, heartbeatStallMs: 0 }), 'monitoring_limits_invalid'], [JSON.stringify({ ...base, maxMonitoringMs: 1.5 }), 'monitoring_limits_invalid'],
    [JSON.stringify({ ...base, extra: 1 }), 'monitoring_limits_not_configured'], [JSON.stringify((({ basis: _b, ...rest }) => rest)(base)), 'monitoring_limits_not_configured'],
    [JSON.stringify({ ...base, heartbeatStallMs: 4_000_000 }), 'monitoring_limits_inconsistent'], [JSON.stringify({ ...base, maxHeartbeatEvents: 100_001 }), 'monitoring_limits_invalid'],
    [`${LIMITS}${' '.repeat(1024)}`, 'monitoring_limits_not_configured'],
  ];
  let traps = 0;
  const proxy = new Proxy({ ...base }, { get: (o, k) => { traps += 1; return Reflect.get(o, k); }, ownKeys: (o) => { traps += 1; return Reflect.ownKeys(o); } });
  cases.push([proxy, 'monitoring_limits_not_configured']);
  for (const [limits, reason] of cases) {
    const { r, calls } = lcStep({ limits });
    assert.deepEqual([r.outcome, [...r.reasons], r.limitsStatus], ['HUMAN_GATE', [reason], 'NOT_CONFIGURED'], reason);
    assert.deepEqual(calls, [], 'nothing is observed without limits');
  }
  assert.equal(traps, 0);
  const ok = checkMonitoringLimits(LIMITS);
  assert.deepEqual([ok.ok, ok.status], [true, 'PROVISIONAL_NOT_VERIFIED']);
});

test('B2-P1 driver (10.1, L1, case 1-3): a caller phase (DONE, GROUP_CHECKED, KILL_REQUESTED, MONITORING) is the Human Gate; a gated record stays gated; a stop request or a recorded stop is the Human Gate (A1); no step starts a record', () => {
  for (const phase of ['DONE', 'GROUP_CHECKED', 'KILL_REQUESTED', 'REAP_CHECKED', 'TERM_REQUESTED', 'MONITORING', 'HUMAN_GATE', 'x']) {
    const { r, calls } = lcStep({ phase } as never);
    assert.deepEqual([r.outcome, r.phase, [...r.reasons]], ['HUMAN_GATE', 'HUMAN_GATE', ['phase_provenance_not_verified']], phase);
    assert.deepEqual(calls, [], `${phase}: no port asked`);
    assert.deepEqual(inert(r), INERT);
  }
  // 10.1: after the Human Gate the record never returns to MONITORING, whatever the observations say.
  const gated = lcRecord([{ event: 'WATCH_STARTED' }, { event: 'HUMAN_GATE_OPENED', reasons: ['heartbeat_stalled'] }]);
  for (const w of [{ hb: runnerHeartbeat(5) }, { hb: runnerHeartbeat(1) }, {}]) {
    const { r, calls } = lcStep({ lifecycleFiles: gated, stopRequested: true }, w);
    assert.deepEqual([r.outcome, r.phase, [...r.reasons], r.gatePersistence, r.appendEvent], ['HUMAN_GATE', 'HUMAN_GATE', ['human_gate_open'], 'ALREADY_RECORDED', undefined]);
    assert.deepEqual(calls, []);
  }
  // HD-0036-B2-P1-A1 (amended, stricter): a caller's stopRequested true is not an operator authorization: the Human Gate,
  // recorded as HUMAN_GATE_OPENED, never WATCH_STOPPED; no port asked (before B2-P1-A1 it issued WATCH_STOPPED).
  const stop = lcStep({ stopRequested: true });
  assert.deepEqual([stop.r.outcome, stop.r.phase, [...stop.r.reasons], stop.r.gatePersistence, stop.calls], ['HUMAN_GATE', 'HUMAN_GATE', ['operator_stop_not_authorized', 'run_end_not_proven'], 'APPEND_EVENT_RETURNED', []]);
  assert.equal(JSON.parse(stop.r.appendEvent!.text).event, 'HUMAN_GATE_OPENED');
  assert.deepEqual(inert(stop.r), INERT);
  // A WATCH_STOPPED already in the record (written by anyone): a recorded stop, never an authorized stop or an end.
  const stopped = lcRecord([{ event: 'WATCH_STARTED', watchdogMonoMs: 10_000 }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: SESSION, watchdogMonoMs: 20_000 }, { event: 'WATCH_STOPPED', watchdogMonoMs: 21_000 }]);
  const after = lcStep({ lifecycleFiles: stopped });
  assert.deepEqual([after.r.outcome, after.r.phase, [...after.r.reasons], after.r.appendEvent, after.r.gatePersistence, after.calls],
    ['HUMAN_GATE', 'END_OBSERVED_PENDING_HUMAN', ['operator_stop_authorization_not_verified', 'run_end_not_proven', 'watch_stop_recorded'], undefined, 'NOT_RECORDABLE', []]);
  assert.deepEqual([...lcStep({ stopRequested: 'yes' }).r.reasons], ['stop_request_invalid']);
  // A step never starts a record (decideLifecycleStart does, before the run is registered).
  assert.deepEqual([...lcStep({ lifecycleFiles: [] }).r.reasons], ['lifecycle_not_started']);
  // Another Watchdog session over this record (a second watcher or a restart): the gate, recorded by that session.
  const other = lcStep({ watchdogSession: 'b'.repeat(32) });
  assert.deepEqual([other.r.outcome, [...other.r.reasons], other.r.gatePersistence, other.calls], ['HUMAN_GATE', ['watchdog_session_not_record_session'], 'APPEND_EVENT_RETURNED', []]);
  assert.equal(replayLifecycle([...LC_MONITORING(), other.r.appendEvent!], { runId: RUN, nonceDigest: LC_NONCE }).phase, 'HUMAN_GATE');
  // A record that does not replay (torn) is the gate, not recordable; another run or nonce too.
  const lc = LC_MONITORING();
  const torn = lcStep({ lifecycleFiles: [lc[0], { name: lc[1]!.name, text: lc[1]!.text.slice(0, -1) }] }).r;
  assert.deepEqual([torn.outcome, [...torn.reasons], torn.gatePersistence, torn.appendEvent], ['HUMAN_GATE', ['lifecycle_event_torn'], 'NOT_RECORDABLE', undefined]);
  assert.deepEqual([...lcStep({ nonceDigest: `sha256:${'1'.repeat(64)}` }).r.reasons], ['lifecycle_binding_mismatch:nonce']);
});

test('B2-P1 driver (10.2, 10.3, 10.10, L11): a consistent forged record and a forged advancing heartbeat only keep a read-only watch; no input reaches a signal, a VM operation or DONE', () => {
  // A same-user writer forges a fresh record and a heartbeat that advances: the watch continues (that is all).
  const forged = lcStep({}, { hb: runnerHeartbeat(9) }).r;
  assert.deepEqual([forged.outcome, forged.heartbeatProgress, forged.heartbeatAuthenticity, forged.detectionDelay], ['CONTINUE', 'ADVANCED', 'NOT_PROVEN', 'NOT_PROVEN']);
  // Every outcome over a broad set of inputs: never DONE, never a request or an operation.
  const outcomes = new Set<string>();
  const views = [viewOf('ALL'), viewOf('NONE'), viewOf('UNRESOLVED'), undefined, { ...viewOf('ALL') }];
  const records = [LC_MONITORING(), lcRecord([{ event: 'WATCH_STARTED' }]), lcRecord([{ event: 'WATCH_STARTED' }, { event: 'WATCH_STOPPED' }]), lcRecord([{ event: 'HUMAN_GATE_OPENED', reasons: ['x'] }]), []];
  for (const ownershipView of views) for (const lifecycleFiles of records) for (const w of [{}, { hb: undefined }, { now: 99_999_999 }, { hb: runnerHeartbeat(4), signal: 'REQUESTED' as const }]) for (const stopRequested of [undefined, true]) {
    const { r, calls } = lcStep({ ownershipView, lifecycleFiles, stopRequested }, w);
    outcomes.add(r.outcome);
    assert.ok(r.outcome !== ('DONE' as string) && (r.phase as string) !== 'DONE');
    assert.deepEqual(inert(r), INERT);
    assert.deepEqual(NO_ACTION_CALLS(calls), []);
    if (r.appendEvent !== undefined) assert.ok(['HEARTBEAT_ADVANCED', 'HUMAN_GATE_OPENED', 'WATCH_STOPPED'].includes(JSON.parse(r.appendEvent.text).event));
  }
  // HD-0036-B2-P1-A1 (amended): no PENDING_HUMAN outcome remains (a stop request and a recorded stop are the Human Gate).
  assert.deepEqual([...outcomes].sort(), ['CONTINUE', 'HUMAN_GATE']);
  // An unverified or another run's ownership view is the gate; a caller ownership and a production port are refused.
  assert.deepEqual([...lcStep({ ownershipView: undefined }).r.reasons], ['ownership_view_not_verified']);
  assert.deepEqual([...lcStep({ ownershipView: { ...viewOf('ALL') } }).r.reasons], ['ownership_view_not_verified']);
  // A verified view of another run (the record and the step are of rp-ctl-plain-0002).
  const otherRun = lcRecord([{ event: 'WATCH_STARTED', runId: 'rp-ctl-plain-0002' }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: SESSION, runId: 'rp-ctl-plain-0002', watchdogMonoMs: 20_000 }]);
  assert.deepEqual([...lcStep({ runId: 'rp-ctl-plain-0002', lifecycleFiles: otherRun }).r.reasons], ['ownership_view_mismatch']);
  const caller = lcStep({ ownership: 'ALL_RESOLVED_PER_JOURNAL' } as never).r;
  assert.deepEqual([caller.outcome, [...caller.reasons]], ['REFUSED', ['caller_supplied_ownership_refused']]);
  const issued = world().ops();
  for (const ops of [{ ...issued }, Object.create(issued), {} as WatchdogOperations]) {
    const r = driveWatchdogLifecycleStep({ lifecycleFiles: LC_MONITORING(), runId: RUN, nonceDigest: LC_NONCE, watchdogSession: WD, ownershipView: viewOf('ALL'), limits: LIMITS }, ops as WatchdogOperations);
    assert.deepEqual([r.outcome, [...r.reasons]], ['REFUSED', ['watchdog_os_binding_not_bound']]);
  }
  assert.deepEqual(fakeWatchdogCalls(issued), []);
  for (const bad of [{ runId: 'RP' }, { nonceDigest: 'x' }, { watchdogSession: 'x' }]) assert.deepEqual([...lcStep(bad).r.reasons], ['watchdog_lifecycle_input_invalid']);
  // The fake's unavailable list names each operation once (a repeated name is refused).
  assert.equal(issueFakeWatchdogOperations(JSON.stringify({ ...SCRIPT, unavailable: ['nowMs', 'nowMs'] })), undefined);
});

test('static: the lifecycle step reads no caller phase, compares no Runner monotonic value, names no signal or VM operation and calls no writer', () => {
  const d = code('reference-probe-watchdog-driver.ts');
  const step = d.slice(d.indexOf('export function driveWatchdogLifecycleStep('));
  for (const token of ['requestSignal', 'ops.vm(', 'ops.hostagent(', 'ops.reaped(', 'ops.processGroupGone(', 'identityTexts', 'monotonicMs', 'assessHeartbeat(', 'decideWatchdogStep(', "'DONE'",
    'input.phase', 'state.phase', ['write', 'File'].join(''), 'storeEvidence']) assert.ok(!step.includes(token), token);
  assert.ok(step.includes("if (Object.hasOwn(input, 'phase')) return gate(['phase_provenance_not_verified']);"));
  assert.ok(step.indexOf("Object.hasOwn(input, 'phase')") < step.indexOf('ops.nowMs()') && step.indexOf('checkMonitoringLimits(') < step.indexOf('ops.nowMs()'));
  assert.ok(d.includes('export const APPROVED_MONITORING_LIMITS = null;'));
  // HD-0036-B2-P1: the unavailable list of the fake: its length bound is now subsumed by the uniqueness rule (unique names
  // of the closed operation set cannot exceed it), kept as defence in depth and pinned here (static only, not dynamic evidence).
  assert.ok(d.includes('list.length > FAKE_WATCHDOG_OPERATIONS.length || new Set(list).size !== list.length || '));
});

// --- HD-0036-B2-P1-A1: Lifecycle Monitoring Integrity Closure --------------------------------------------------------
// Reproduced at 2cf26a4 (a script outside the repository over the same synthetic texts): a verified view of the same run
// registered with another nonce continued (CONTINUE, HEARTBEAT_ADVANCED); stopRequested true issued WATCH_STOPPED
// (PENDING_HUMAN, watch_stopped_by_operator); a recorded WATCH_STOPPED was PENDING_HUMAN; maxHeartbeatEvents 100000 was
// accepted and a full record (100000 events) could not record its Human Gate (NOT_RECORDABLE).
function viewWithNonce(nonce: string): VerifiedOwnershipView {
  const t = ownershipTexts('UNRESOLVED');
  const registryText = chain([{ v: 'run-registry/v1', kind: 'RUN_REGISTERED', data: { runId: RUN, nonce } }]);
  const r = deriveVerifiedOwnershipView({ origin: 'TEST', ...t, registryText, runId: RUN, vmName: VM, nonceDigest: `sha256:${shaHex(nonce)}` });
  assert.equal(r.status, 'VERIFIED');
  return (r as Extract<typeof r, { status: 'VERIFIED' }>).view;
}
test('B2-P1-A1 (8.1): a verified view of the same run id with another nonce is the Human Gate before any port; the issued view stays TEST evidence only', () => {
  const other = viewWithNonce('synthetic-nonce-0002');
  assert.deepEqual([other.runId, other.vmName, other.origin], [RUN, VM, 'TEST']);
  assert.notEqual(other.nonceDigest, LC_NONCE);
  for (const w of [{}, { hb: runnerHeartbeat(4) }]) {
    const { r, calls } = lcStep({ ownershipView: other }, w);
    assert.deepEqual([r.outcome, r.phase, [...r.reasons], r.gatePersistence, calls], ['HUMAN_GATE', 'HUMAN_GATE', ['ownership_view_nonce_mismatch'], 'APPEND_EVENT_RETURNED', []]);
    assert.deepEqual(inert(r), INERT);
    assert.equal(JSON.parse(r.appendEvent!.text).event, 'HUMAN_GATE_OPENED');
  }
  // The same nonce continues (UNCONFIRMED ownership, live heartbeat: read-only monitoring, 8.6).
  const ok = lcStep({ ownershipView: viewWithNonce(NONCE) }, { hb: runnerHeartbeat(2) }).r;
  assert.deepEqual([ok.outcome, ok.heartbeatProgress, ok.reasons], ['CONTINUE', 'ADVANCED', []]);
  assert.deepEqual(inert(ok), INERT);
  // Unissued or forged views stay refused; a copy that claims this nonce is not issued.
  assert.deepEqual([...lcStep({ ownershipView: { ...other, nonceDigest: LC_NONCE } }).r.reasons], ['ownership_view_not_verified']);
  assert.deepEqual([...lcStep({ ownershipView: { ...viewOf('ALL') } }).r.reasons], ['ownership_view_not_verified']);
});

test('B2-P1-A1 (8.2 / 8.3 / 8.5 / 8.7): no stop request is authorized; a recorded WATCH_STOPPED is never an authorization; the Human Gate stays terminal; nothing signals, operates or ends', () => {
  assert.equal(OPERATOR_STOP_AUTHORIZATION_AVAILABLE, false);
  // Every stop request with every observation: the gate, never WATCH_STOPPED, before the view, the limits and the ports.
  for (const over of [{}, { ownershipView: undefined }, { limits: undefined }, { ownershipView: viewOf('ALL') }]) for (const w of [{}, { hb: runnerHeartbeat(3) }, { now: 99_999_999 }]) {
    const { r, calls } = lcStep({ stopRequested: true, ...over }, w);
    assert.deepEqual([r.outcome, [...r.reasons], calls], ['HUMAN_GATE', ['operator_stop_not_authorized', 'run_end_not_proven'], []]);
    assert.ok(r.appendEvent === undefined || JSON.parse(r.appendEvent.text).event === 'HUMAN_GATE_OPENED');
    assert.deepEqual(inert(r), INERT);
  }
  // A recorded stop (also one of another session or after a gate is not possible: replay refuses the latter).
  const stopped = lcRecord([{ event: 'WATCH_STARTED' }, { event: 'WATCH_STOPPED' }]);
  for (const over of [{}, { stopRequested: true }, { stopRequested: false }, { ownershipView: undefined }]) {
    const { r, calls } = lcStep({ lifecycleFiles: stopped, ...over });
    assert.deepEqual([r.outcome, r.phase, r.appendEvent, r.gatePersistence, calls], ['HUMAN_GATE', 'END_OBSERVED_PENDING_HUMAN', undefined, 'NOT_RECORDABLE', []]);
    assert.ok(r.reasons.includes('operator_stop_authorization_not_verified') && r.reasons.includes('run_end_not_proven'));
  }
  // The restart decision over a recorded stop stays the Human Gate (unchanged).
  assert.deepEqual([...decideLifecycleStart({ files: stopped, runId: RUN, nonceDigest: LC_NONCE, watchdogSession: WD, bootSessionId: BOOT, runRegistration: 'NOT_REGISTERED', watchdogMonoMs: 1 }).reasons], ['watch_restart_after_stop']);
  // A gated record stays gated whatever the stop request says.
  const gated = lcRecord([{ event: 'WATCH_STARTED' }, { event: 'HUMAN_GATE_OPENED', reasons: ['heartbeat_stalled'] }]);
  for (const stopRequested of [true, false, undefined]) assert.deepEqual([...lcStep({ lifecycleFiles: gated, stopRequested }).r.reasons], ['human_gate_open']);
});

test('B2-P1-A1 (8.4): the event budget keeps room for WATCH_STARTED and the Human Gate; limits above it are refused; a record beyond it is not recordable and never succeeds', () => {
  assert.deepEqual([MAX_LIFECYCLE_EVENTS, LIFECYCLE_RESERVED_EVENTS, MAX_LIFECYCLE_HEARTBEAT_EVENTS], [100_000, 2, 99_998]);
  const at = (n: number) => checkMonitoringLimits(JSON.stringify({ ...JSON.parse(LIMITS), maxHeartbeatEvents: n }));
  assert.deepEqual([at(99_998).ok, at(99_999).ok, at(100_000).ok, at(1).ok], [true, false, false, true]);
  assert.deepEqual((at(99_999) as { rules: readonly string[] }).rules, ['monitoring_limits_invalid']);
  // Build WATCH_STARTED and 99 999 heartbeat events (chained as a writer would; nothing is written).
  const files: LifecycleEventFile[] = [];
  let prev: LifecycleEvent | undefined;
  for (let i = 0; i < 100_000; i += 1) {
    const n = nextLifecycleEvent(prev, { runId: RUN, nonceDigest: LC_NONCE, watchdogSession: WD, runnerSession: i === 0 ? 'UNBOUND' : SESSION, bootSessionId: BOOT,
      event: i === 0 ? 'WATCH_STARTED' : 'HEARTBEAT_ADVANCED', reasons: [], heartbeatSeq: i === 0 ? -1 : i - 1, watchdogMonoMs: 10_000 + i })!;
    files.push(n.file); prev = n.event;
  }
  const big = JSON.stringify({ ...JSON.parse(LIMITS), maxHeartbeatEvents: 99_998, maxObservationGapMs: 600_000, maxMonitoringMs: 3_600_000 });
  // At the boundary (WATCH_STARTED + 99 998 heartbeat events = 99 999 events): the Human Gate is still recorded (seq 99 999).
  const full = files.slice(0, 99_999);
  const g = lcStep({ lifecycleFiles: full, limits: big }, { hb: undefined, now: 10_000 + 99_999 }).r;
  assert.deepEqual([g.outcome, [...g.reasons], g.gatePersistence, g.appendEvent?.name], ['HUMAN_GATE', ['heartbeat_disappeared'], 'APPEND_EVENT_RETURNED', '0000099999.json']);
  assert.equal(replayLifecycle([...full, g.appendEvent!], { runId: RUN, nonceDigest: LC_NONCE }).phase, 'HUMAN_GATE', 'the 100 000th event is the recorded gate');
  // One heartbeat event beyond the reserved capacity: the record is the Human Gate and explicitly not recordable.
  const over = lcStep({ lifecycleFiles: files, limits: big }, { hb: undefined, now: 10_000 + 100_000 }).r;
  assert.deepEqual([over.outcome, [...over.reasons], over.gatePersistence, over.appendEvent], ['HUMAN_GATE', ['lifecycle_record_capacity_exceeded'], 'NOT_RECORDABLE', undefined]);
  assert.deepEqual(inert(over), INERT);
  // The budget check gates first with a small limit (no event is overwritten, removed or retried).
  const small = JSON.stringify({ ...JSON.parse(LIMITS), maxHeartbeatEvents: 1 });
  const b = lcStep({ limits: small }, { hb: runnerHeartbeat(2) }).r;
  assert.deepEqual([b.outcome, [...b.reasons], b.gatePersistence, JSON.parse(b.appendEvent!.text).seq], ['HUMAN_GATE', ['lifecycle_event_budget_exhausted'], 'APPEND_EVENT_RETURNED', 2]);
});

test('static: the A1 checks: the nonce of the view, no WATCH_STOPPED issued by the step, the stop gate before the view and every port', () => {
  const d = code('reference-probe-watchdog-driver.ts');
  const step = d.slice(d.indexOf('export function driveWatchdogLifecycleStep('));
  assert.ok(!step.includes("event: 'WATCH_STOPPED'"), 'the step issues no WATCH_STOPPED');
  assert.ok(step.indexOf("if (stop === true) return gate(['operator_stop_not_authorized', 'run_end_not_proven']);") < step.indexOf('isVerifiedOwnershipView(view)'));
  assert.ok(step.indexOf("view.nonceDigest !== nonceDigest") > 0 && step.indexOf("view.nonceDigest !== nonceDigest") < step.indexOf('ops.nowMs()'));
  assert.ok(d.includes('export const OPERATOR_STOP_AUTHORIZATION_AVAILABLE = false as const;'));
});
