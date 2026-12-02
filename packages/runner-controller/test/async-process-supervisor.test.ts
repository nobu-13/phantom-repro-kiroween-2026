// B2 OS binding safety closure / B2 process ownership closure: the asynchronous supervisor over a FAKE primitive and a
// VIRTUAL timer. No program is started, no signal is delivered, no real time passes. Every case checks the trace, the
// classified reason, the handle lifecycle, the ownership registry and that no timer was left pending.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PROCESS_OWNERSHIP_UNCONFIRMED_REASONS,
  ProcessOwnershipRegistry,
  STOP_POLICY,
  SupervisedAsyncProcessAdapter,
  buildLimaCommand,
  classifyAsyncReport,
  superviseProcessAsync,
  type AsyncProcessPrimitive,
  type ProcessRunSpec,
  type SupervisedRun,
} from '../src/index.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { FakeAsyncPrimitive, VirtualCancellation, VirtualWorld, type FakeProcBehaviour } from './support/async-fakes.ts';
import { CONTEXT } from './support/lima-fakes.ts';

const SPEC: ProcessRunSpec = Object.freeze({
  file: '/opt/phantom/tools/lima-2.2.1/bin/limactl',
  args: ['list', '--json'],
  env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
  shell: false,
  stdin: 'ignore',
  timeoutMs: 1000,
  graceMs: STOP_POLICY.graceMs,
  killReapBoundMs: STOP_POLICY.killReapBoundMs,
  maxStdoutBytes: 16,
  maxStderrBytes: 16,
});
const G = STOP_POLICY.graceMs;
const K = STOP_POLICY.killReapBoundMs;
const POLICY = { startTimeoutMs: 300, lateStartBoundMs: 400, groupSettleMs: 200, groupProbeAttempts: 3 };
const OK_TAIL = ['REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED'];

async function supervise(b: FakeProcBehaviour, opts: { cancel?: VirtualCancellation; spec?: ProcessRunSpec; world?: VirtualWorld; ownership?: ProcessOwnershipRegistry } = {}) {
  const world = opts.world ?? new VirtualWorld();
  const p = new FakeAsyncPrimitive(world);
  p.behaviour = () => b;
  const ownership = opts.ownership ?? new ProcessOwnershipRegistry();
  const run = await world.run(superviseProcessAsync(p, world, opts.spec ?? SPEC, opts.cancel, { policy: POLICY, ownership }));
  const c = classifyAsyncReport(opts.spec ?? SPEC, run);
  assert.equal(world.pendingTimers, 0, 'no timer left pending');
  return { run, reason: c.reason, status: c.result.status, p, world, ownership, unconfirmed: PROCESS_OWNERSHIP_UNCONFIRMED_REASONS.includes(c.reason) };
}

test('supervision: normal exit, non-zero, signal death; the group is checked without any signal; handle released once', async () => {
  const ok = await supervise({ exitAfterMs: 5, exit: { code: 0 }, stdout: 'x' });
  assert.deepEqual(ok.run.trace, ['START_REQUESTED', 'START_PENDING', 'START_CONFIRMED', 'RUNNING', 'EXITED', ...OK_TAIL]);
  assert.equal(ok.reason, 'EXITED_ZERO');
  assert.deepEqual([ok.run.childState, ok.run.groupState, ok.run.handleState], ['REAPED', 'GONE', 'RELEASED']);
  assert.deepEqual(ok.p.signals, []);
  assert.equal(ok.p.released, 1);
  assert.equal(ok.p.releaseCalls, 1);
  assert.deepEqual(ok.ownership.unresolved(), []);
  assert.equal((await supervise({ exitAfterMs: 5, exit: { code: 7 } })).reason, 'EXITED_NONZERO');
  assert.equal((await supervise({ exitAfterMs: 5, exit: { signal: 'SIGSEGV' } })).reason, 'KILLED_BY_SIGNAL');
});

test('supervision: timeout -> SIGTERM -> exit in grace; TERM ignored -> SIGKILL -> reaped; each signal once', async () => {
  const term = await supervise({ termExitAfterMs: 100 });
  assert.deepEqual(term.run.trace.slice(3), ['RUNNING', 'TIMEOUT', 'TERMINATION_REQUESTED', 'SIGTERM_REQUESTED', 'GRACE_WAIT', ...OK_TAIL]);
  assert.equal(term.reason, 'TIMED_OUT_TERMINATED');
  assert.deepEqual(term.p.signals, ['SIGTERM']);
  const kill = await supervise({ killExitAfterMs: 50 });
  assert.equal(kill.reason, 'TIMED_OUT_KILLED');
  assert.equal(kill.run.outcome.elapsedMs, 1000 + G + 50);
  assert.deepEqual(kill.p.signals, ['SIGTERM', 'SIGKILL']);
});

test('WP1 signal authority: after the child exit no signal is sent; a group that does not go away is operator recovery', async () => {
  // Group members survive the child: probed (no signal), still present -> authority lost, operator recovery.
  const alive = await supervise({ exitAfterMs: 5, groupSurvives: 'always' });
  assert.deepEqual(alive.run.trace.slice(4), ['EXITED', 'REAP_CONFIRMED', 'GROUP_MEMBERS_PRESENT', 'SIGNAL_AUTHORITY_LOST', 'OPERATOR_RECOVERY_REQUIRED', 'HANDLE_RELEASED', 'OWNERSHIP_RECORDED']);
  assert.deepEqual(alive.p.signals, [], 'no signal to a group whose leader already exited');
  assert.equal(alive.p.probes, POLICY.groupProbeAttempts);
  assert.equal(alive.reason, 'GROUP_STATE_UNCONFIRMED');
  assert.ok(alive.unconfirmed);
  assert.equal(alive.ownership.unresolved().length, 1);
  // PGID reuse simulation: the id is reused right after the exit. A successful existence check is never "same group".
  const reused = await supervise({ exitAfterMs: 5, groupReusedAfterExit: true });
  assert.equal(reused.reason, 'GROUP_STATE_UNCONFIRMED');
  assert.deepEqual(reused.p.signals, []);
  // Members that leave within the settle time: gone, no signal needed.
  const settles = await supervise({ exitAfterMs: 5, groupSurvives: 150 });
  assert.equal(settles.reason, 'EXITED_ZERO');
  assert.ok(settles.run.trace.includes('GROUP_GONE'));
  assert.deepEqual(settles.p.signals, []);
  // The group check itself fails: unknown, not gone.
  const unknown = await supervise({ exitAfterMs: 5, groupUnknown: true });
  assert.deepEqual(unknown.run.trace.slice(6, 9), ['GROUP_IDENTITY_UNCONFIRMED', 'SIGNAL_AUTHORITY_LOST', 'OPERATOR_RECOVERY_REQUIRED']);
  assert.equal(unknown.reason, 'GROUP_STATE_UNCONFIRMED');
  // The child exits exactly when the timeout escalation starts: SIGTERM is refused (authority lost), never sent.
  const race = await supervise({ exitAfterMs: 1000 });
  assert.equal(race.reason, 'EXITED_ZERO', 'the exit scheduled at the deadline wins the race');
  const late = await supervise({ exitAfterMs: 1000 + G - 1, exitNoticeDelayMs: 0 });
  assert.ok(late.p.signals.length <= 1);
});

test('WP1 signal authority: a wrong ownership token and a second identical signal are refused', async () => {
  const world = new VirtualWorld();
  const p = new FakeAsyncPrimitive(world);
  p.behaviour = () => ({ exitAfterMs: 50 });
  const ticket = p.requestStart(SPEC);
  const o = await ticket.outcome;
  assert.ok(o.kind === 'STARTED');
  if (o.kind !== 'STARTED') return;
  assert.equal(o.handle.signalGroup('SIGTERM', {}), 'AUTHORITY_LOST', 'another token');
  assert.equal(o.handle.signalGroup('SIGTERM', o.handle.token), 'SENT');
  assert.equal(o.handle.signalGroup('SIGTERM', o.handle.token), 'ALREADY_SENT');
  await world.run(o.handle.exited);
  assert.equal(o.handle.signalGroup('SIGKILL', o.handle.token), 'AUTHORITY_LOST', 'cleanup attempt after the exit');
  assert.deepEqual(p.signals, ['SIGTERM']);
});

test('supervision: never reaped, signals failing or throwing: CHILD_STATE_UNCONFIRMED, observer retained, ownership recorded', async () => {
  const stuck = await supervise({});
  assert.deepEqual(stuck.run.trace.slice(-3), ['CHILD_STATE_UNCONFIRMED', 'OBSERVER_RETAINED', 'OWNERSHIP_RECORDED']);
  assert.equal(stuck.reason, 'REAP_UNCONFIRMED');
  assert.equal(stuck.run.handleState, 'OBSERVER_RETAINED');
  assert.equal(stuck.run.outcome.elapsedMs, 1000 + G + K);
  assert.equal(stuck.p.retained, 1);
  assert.deepEqual(stuck.ownership.unresolved().map((r) => r.states), [['CHILD_STATE_UNCONFIRMED', 'OBSERVER_RETAINED']]);
  for (const b of [{ signalFails: true, termExitAfterMs: 1 }, { signalThrows: true }] as FakeProcBehaviour[]) {
    const r = await supervise(b);
    assert.ok(r.run.trace.includes('SIGTERM_FAILED') && r.run.trace.includes('SIGKILL_FAILED'), JSON.stringify(b));
    assert.equal(r.reason, 'REAP_UNCONFIRMED');
    assert.ok(!r.run.outcome.termSent && !r.run.outcome.killSent);
  }
});

test('WP2 delayed reap: a child whose exit is noticed only after the reap bound stays unconfirmed; the record completes when the exit arrives', async () => {
  const world = new VirtualWorld();
  const r = await supervise({ termExitAfterMs: 10, exitNoticeDelayMs: G + K + 1000 }, { world });
  assert.equal(r.reason, 'REAP_UNCONFIRMED');
  assert.equal(r.ownership.unresolved().length, 1);
  const later = world.until(world.now() + 5000);
  await world.run(later.fired);
  const all = r.ownership.all();
  assert.deepEqual(all[0]?.states, ['CHILD_STATE_UNCONFIRMED', 'OBSERVER_RETAINED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED']);
  assert.equal(r.ownership.unresolved().length, 0, 'resolved only after reap, group gone and release');
  assert.deepEqual(r.p.signals, ['SIGTERM', 'SIGKILL'], 'no signal after the delayed exit');
});

test('WP2 start ownership: a start that never settles is bounded, recorded, never success', async () => {
  const r = await supervise({ startNever: true });
  assert.deepEqual(r.run.trace, ['START_REQUESTED', 'START_PENDING', 'START_TIMEOUT_UNKNOWN', 'OWNERSHIP_RECORDED']);
  assert.equal(r.reason, 'CHILD_STATE_UNKNOWN');
  assert.equal(r.world.now(), POLICY.startTimeoutMs);
  assert.deepEqual(r.ownership.unresolved().map((x) => x.states), [['START_TIMEOUT_UNKNOWN']]);
});

test('WP2 late start: terminated, reap awaited, group checked, released; SIGKILL alone is not resolution', async () => {
  const world = new VirtualWorld();
  const r = await supervise({ startDelayMs: 1000, killExitAfterMs: 20 }, { world });
  assert.equal(r.reason, 'CHILD_STATE_UNKNOWN');
  await world.run(world.until(world.now() + 10_000).fired);
  assert.equal(r.p.lateStarts, 1);
  assert.deepEqual(r.p.signals, ['SIGKILL']);
  assert.deepEqual(r.ownership.all()[0]?.states, ['START_TIMEOUT_UNKNOWN', 'LATE_START_CONFIRMED', 'TERMINATION_REQUESTED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED']);
  // SIGKILL rejected and never reaped: the record stays unresolved with the observer retained.
  const w2 = new VirtualWorld();
  const r2 = await supervise({ startDelayMs: 1000, signalFails: true }, { world: w2 });
  await w2.run(w2.until(w2.now() + 20_000).fired);
  assert.deepEqual(r2.ownership.unresolved()[0]?.states, ['START_TIMEOUT_UNKNOWN', 'LATE_START_CONFIRMED', 'TERMINATION_REQUESTED', 'SIGNAL_DELIVERY_FAILED', 'CHILD_STATE_UNCONFIRMED', 'OBSERVER_RETAINED']);
  assert.equal(r2.p.retained, 1);
  // Killed and reaped but the group stays: unresolved.
  const w3 = new VirtualWorld();
  const r3 = await supervise({ startDelayMs: 1000, killExitAfterMs: 5, groupSurvives: 'always' }, { world: w3 });
  await w3.run(w3.until(w3.now() + 20_000).fired);
  assert.equal(r3.ownership.unresolved()[0]?.states.at(-1), 'HANDLE_RELEASED');
  assert.ok(r3.ownership.unresolved()[0]?.states.includes('GROUP_IDENTITY_UNCONFIRMED'));
  // A late "no child" resolves the record without any signal.
  const w4 = new VirtualWorld();
  const r4 = await supervise({ startDelayMs: 1000, startFails: true }, { world: w4 });
  await w4.run(w4.until(w4.now() + 2000).fired);
  assert.deepEqual(r4.ownership.all()[0]?.states, ['START_TIMEOUT_UNKNOWN', 'NO_CHILD_CONFIRMED', 'RESOLVED']);
  assert.equal(r4.reason, 'CHILD_STATE_UNKNOWN', 'the command result itself stays unknown');
});

test('WP2 cancellation during start: late start confirmed then terminated; no child; still unknown after the late bound', async () => {
  const w1 = new VirtualWorld();
  const late = await supervise({ startDelayMs: 100, termExitAfterMs: 5 }, { cancel: new VirtualCancellation(w1, 50), world: w1 });
  assert.deepEqual(late.run.trace, ['START_REQUESTED', 'START_PENDING', 'CANCEL_REQUESTED_DURING_START', 'LATE_START_CONFIRMED', 'TERMINATION_REQUESTED', 'SIGTERM_REQUESTED', 'GRACE_WAIT', ...OK_TAIL]);
  assert.equal(late.reason, 'CANCELLED');
  const w2 = new VirtualWorld();
  const none = await supervise({ startDelayMs: 100, startFails: true }, { cancel: new VirtualCancellation(w2, 50), world: w2 });
  assert.equal(none.reason, 'CANCELLED');
  const w3 = new VirtualWorld();
  const hung = await supervise({ startNever: true }, { cancel: new VirtualCancellation(w3, 50), world: w3 });
  assert.deepEqual(hung.run.trace.slice(-3), ['CANCEL_REQUESTED_DURING_START', 'START_TIMEOUT_UNKNOWN', 'OWNERSHIP_RECORDED']);
  assert.equal(hung.reason, 'CHILD_STATE_UNKNOWN');
  // Late start after the cancellation's late bound: watched and terminated.
  const w4 = new VirtualWorld();
  const after = await supervise({ startDelayMs: 2000, killExitAfterMs: 5 }, { cancel: new VirtualCancellation(w4, 50), world: w4 });
  await w4.run(w4.until(w4.now() + 10_000).fired);
  assert.equal(after.reason, 'CHILD_STATE_UNKNOWN');
  assert.ok(after.ownership.all()[0]?.resolved);
});

test('WP2 start outcomes and the bounded ownership registry', async () => {
  const none = await supervise({ startFails: true });
  assert.equal(none.reason, 'START_FAILED');
  assert.ok(!none.unconfirmed);
  const unknown = await supervise({ startUnknown: true });
  assert.equal(unknown.reason, 'CHILD_STATE_UNKNOWN');
  assert.equal(unknown.ownership.unresolved().length, 1);
  const thrown = await supervise({ startThrows: true });
  assert.deepEqual(thrown.run.trace, ['START_REQUESTED', 'START_STATE_UNKNOWN', 'OWNERSHIP_RECORDED']);
  assert.equal(thrown.reason, 'CHILD_STATE_UNKNOWN');
  // A full registry refuses further starts (bounded memory; nothing unresolved is dropped).
  const reg = new ProcessOwnershipRegistry(2);
  await supervise({ startNever: true }, { ownership: reg });
  await supervise({ startNever: true }, { ownership: reg });
  const refused = await supervise({ exitAfterMs: 1 }, { ownership: reg });
  assert.deepEqual(refused.run.trace, ['START_REQUESTED', 'START_REFUSED_UNRESOLVED_OWNERSHIP']);
  assert.equal(refused.p.specs.length, 0);
  assert.equal(reg.pruneResolved(), 0);
  assert.equal(reg.unresolved().length, 2);
  assert.throws(() => new ProcessOwnershipRegistry(0));
  for (const bad of [{ ...SPEC, shell: true }, { ...SPEC, stdin: 'pipe' }, { ...SPEC, timeoutMs: 0 }]) {
    const r = await supervise({ exitAfterMs: 1 }, { spec: bad as unknown as ProcessRunSpec });
    assert.deepEqual(r.run.trace, ['START_REQUESTED', 'SPEC_REJECTED']);
  }
  const c = new VirtualCancellation();
  c.request();
  assert.deepEqual((await supervise({ exitAfterMs: 1 }, { cancel: c })).run.trace, ['START_REQUESTED', 'CANCELLED_BEFORE_START']);
});

test('supervision: cancellation while running, repeated, and during the escalation', async () => {
  const w = new VirtualWorld();
  const c = new VirtualCancellation(w, 200);
  w.schedule(210, () => c.request());
  const r = await supervise({ termExitAfterMs: 20 }, { cancel: c, world: w });
  assert.equal(r.run.trace.filter((s) => s === 'CANCEL_REQUESTED').length, 1);
  assert.equal(r.reason, 'CANCELLED');
  const w2 = new VirtualWorld();
  const e = await supervise({ killExitAfterMs: 5 }, { cancel: new VirtualCancellation(w2, 1500), world: w2 });
  assert.equal(e.reason, 'TIMED_OUT_KILLED');
});

test('WP3 output and release failures are recorded and never success', async () => {
  const out = await supervise({ exitAfterMs: 5, outputThrows: true });
  assert.ok(out.run.trace.includes('OUTPUT_FAILED'));
  assert.equal(out.reason, 'OUTPUT_UNAVAILABLE');
  const rel = await supervise({ exitAfterMs: 5, releaseThrows: true });
  assert.ok(rel.run.trace.includes('RELEASE_FAILED'));
  assert.equal(rel.reason, 'RELEASE_FAILED');
  assert.ok(rel.unconfirmed);
  assert.equal(rel.ownership.unresolved().length, 1);
  assert.equal(rel.p.releaseCalls, 1);
});

test('WP3 an exit promise that rejects is unknown; no unhandled rejection', async () => {
  const world = new VirtualWorld();
  const rejecting: AsyncProcessPrimitive = {
    requestStart: () => ({
      outcome: Promise.resolve({
        kind: 'STARTED' as const,
        handle: { exited: Promise.reject(new Error('wait failed')), token: {}, signalGroup: () => 'SENT' as const, probeGroup: () => 'UNKNOWN' as const, output: () => ({ stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false }), release: () => 'OBSERVER_RETAINED' as const },
      }),
    }),
  };
  const run = await world.run(superviseProcessAsync(rejecting, world, SPEC, undefined, { policy: POLICY }));
  assert.equal(run.childState, 'UNKNOWN');
  assert.equal(classifyAsyncReport(SPEC, run).reason, 'REAP_UNCONFIRMED');
  assert.equal(world.pendingTimers, 0);
});

test('transport: forged or contradictory reports fail closed; ownership is counted', async () => {
  const good = { started: true, exit: { code: 0 }, timedOut: false, termSent: false, killSent: false, reaped: true, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, elapsedMs: 5 };
  const report = (o: Record<string, unknown> = {}, r: Record<string, unknown> = {}) =>
    classifyAsyncReport(SPEC, { outcome: { ...good, ...o }, cancelled: false, childState: 'REAPED', groupState: 'GONE', handleState: 'RELEASED', outputOk: true, trace: [], ...r }).reason;
  assert.equal(report(), 'EXITED_ZERO');
  assert.equal(report({}, { handleState: 'OBSERVER_RETAINED' }), 'ADAPTER_CONTRACT_VIOLATION', 'reaped but observer retained');
  assert.equal(report({}, { handleState: 'NOT_APPLICABLE' }), 'ADAPTER_CONTRACT_VIOLATION');
  assert.equal(report({}, { handleState: 'RELEASE_FAILED' }), 'RELEASE_FAILED');
  assert.equal(report({}, { groupState: 'ALIVE' }), 'GROUP_STATE_UNCONFIRMED');
  assert.equal(report({}, { childState: 'UNKNOWN', handleState: 'OBSERVER_RETAINED' }), 'REAP_UNCONFIRMED');
  assert.equal(report({}, { releaseOk: true }), 'ADAPTER_CONTRACT_VIOLATION', 'the previous report shape');
  const world = new VirtualWorld();
  const p = new FakeAsyncPrimitive(world);
  p.behaviour = () => ({ startNever: true });
  const adapter = new SupervisedAsyncProcessAdapter(p, world, POLICY);
  const t = asyncRealTransportWithFakeAdapterForTests(adapter, CONTEXT);
  const built = buildLimaCommand(CONTEXT, 'list');
  assert.ok(built.ok);
  await world.run(t.run(built.command));
  assert.equal(t.classifications.at(-1)?.reason, 'CHILD_STATE_UNKNOWN');
  assert.equal(t.unconfirmedProcesses, 1);
  assert.equal(t.unresolvedOwnerships, 1);
  const throwing = asyncRealTransportWithFakeAdapterForTests({ run: async () => { throw new Error('boom'); } }, CONTEXT);
  await throwing.run(built.command);
  assert.equal(throwing.unconfirmedProcesses, 1);
  assert.throws(() => (t.classifications as unknown as SupervisedRun[]).push({} as SupervisedRun));
});

// --- B2 process ownership closure (audit fix): the late-start watcher never produces an unhandled rejection --------
// Timer, probe, release and start-outcome failures are injected after the supervisor returned; the record stays
// unresolved (ownership unknown) and is marked OWNERSHIP_WATCH_FAILED.
test('WP2 late-start watcher: timer / probe / release / malformed start failures are recorded, never unhandled', async (t) => {
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));
  const flush = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise<void>((r) => setImmediate(r));
  };
  // (a) The timer throws once the watcher waits for the reap (after the supervisor returned).
  {
    const world = new VirtualWorld();
    let armed = false;
    const timer = { now: () => world.now(), until: (d: number) => {
      if (armed) throw new Error('timer exploded');
      return world.until(d);
    } };
    const p = new FakeAsyncPrimitive(world);
    p.behaviour = () => ({ startDelayMs: 1000, killExitAfterMs: 20 });
    const ownership = new ProcessOwnershipRegistry();
    const run = await world.run(superviseProcessAsync(p, timer, SPEC, undefined, { policy: POLICY, ownership }));
    assert.equal(classifyAsyncReport(SPEC, run).reason, 'CHILD_STATE_UNKNOWN');
    armed = true;
    await world.run(world.until(world.now() + 5000).fired);
    await flush();
    const rec = ownership.unresolved()[0];
    assert.ok(rec !== undefined && rec.states.includes('OWNERSHIP_WATCH_FAILED'), JSON.stringify(rec));
    assert.equal(rec.resolved, false);
  }
  // (b) Probe and release throw: recorded as unconfirmed group / failed release, never resolved.
  {
    const world = new VirtualWorld();
    const p = new FakeAsyncPrimitive(world);
    p.behaviour = () => ({ startDelayMs: 1000, killExitAfterMs: 20, releaseThrows: true, groupUnknown: true });
    const ownership = new ProcessOwnershipRegistry();
    await world.run(superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }));
    await world.run(world.until(world.now() + 5000).fired);
    await flush();
    const rec = ownership.unresolved()[0];
    assert.ok(rec !== undefined && rec.states.includes('GROUP_IDENTITY_UNCONFIRMED') && !rec.states.includes('HANDLE_RELEASED') && !rec.resolved, JSON.stringify(rec));
  }
  // (c) A start outcome of an unexpected shape after the deadline (a contract violation of the primitive).
  {
    const world = new VirtualWorld();
    let settle: (v: unknown) => void = () => undefined;
    const primitive = { requestStart: () => ({ outcome: new Promise((r) => (settle = r)) }) };
    const ownership = new ProcessOwnershipRegistry();
    await world.run(superviseProcessAsync(primitive as never, world, SPEC, undefined, { policy: POLICY, ownership }));
    settle(null);
    await flush();
    const rec = ownership.unresolved()[0];
    assert.ok(rec !== undefined && rec.states.includes('OWNERSHIP_WATCH_FAILED') && !rec.resolved, JSON.stringify(rec));
  }
  assert.deepEqual(unhandled, [], 'no unhandled rejection');
});
