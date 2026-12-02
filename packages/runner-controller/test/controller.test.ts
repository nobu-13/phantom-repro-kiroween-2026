// B2-P1b: Controller over a fake backend (memory ledger). Lifecycle, write-ahead order, FRESH_VM_PER_TRIAL,
// Admission / Deadline integration, cancellation vs timeout, crash and recovery. All synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NODE_RUNTIME_PIN, replayLedgerText, type RunReport, type TargetProbe } from '../src/index.ts';
import { recoverRunForTests, startRunForTests } from '../src/testing/controller-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { policyWith, syntheticPolicy, syntheticReproContract, syntheticRuntimeProfile, type Mutable } from './support/fixtures.ts';
import { FakeBackend, FakeCancellation, FakeClock, FakeCrash, verifiedSyntheticRuntime, type FakeScript } from './support/p1bd-fixtures.ts';

const TOTAL = 24;
const runtime = verifiedSyntheticRuntime();

function harness(script: FakeScript = {}, opts: { policy?: Mutable; clock?: FakeClock; cancelAfter?: number; verification?: unknown; profile?: Mutable; contract?: Mutable; syntheticPin?: unknown } = {}) {
  const store = new MemoryLedgerStore();
  const backend = new FakeBackend(script, store);
  const clock = opts.clock ?? new FakeClock();
  const cancellation = new FakeCancellation(opts.cancelAfter);
  const run = () =>
    startRunForTests(
      {
        runId: 'run-1',
        runnerPolicy: opts.policy ?? syntheticPolicy(),
        runtimeProfile: opts.profile ?? runtime.runtimeProfile,
        reproContract: opts.contract ?? syntheticReproContract(),
        runtimeVerification: 'verification' in opts ? opts.verification : runtime.verification,
      },
      { store, priorLedgers: [], backend, clock, cancellation, syntheticPin: 'syntheticPin' in opts ? opts.syntheticPin : runtime.pin },
    );
  return { store, backend, clock, cancellation, run };
}

const ended = (r: RunReport) => {
  assert.equal(r.result, 'RUN_ENDED');
  if (r.result !== 'RUN_ENDED') throw new Error('not ended');
  return r;
};
const outcomes = (r: RunReport) => ended(r).trials.map((t) => t.outcome);
const states = (store: MemoryLedgerStore) => {
  const replay = replayLedgerText(store.read());
  assert.ok(replay.ok);
  if (!replay.ok) return [];
  return replay.view.records.filter((x) => x.kind === 'TRANSITION').map((x) => `${String(x.data.from)}>${String(x.data.to)}`);
};

test('B2-P1b happy path: one fresh VM per trial, intent before create, deletion confirmed before the next trial, cleaned', () => {
  const h = harness();
  const r = ended(h.run());
  assert.equal(r.finalState, 'cleaned');
  assert.equal(r.endedVia, 'completed');
  assert.equal(r.trials.length, TOTAL);
  assert.ok(r.trials.every((t) => t.outcome === 'OUTCOME_DEFERRED_TO_LATER_WP' && t.runRecord === 'NOT_DECIDED_IN_P1B'));
  assert.equal(h.backend.ops('create'), TOTAL);
  assert.equal(h.backend.ops('delete'), TOTAL);
  assert.equal(new Set(h.backend.calls.filter((c) => c.op === 'create').map((c) => c.resourceId)).size, TOTAL);
  assert.deepEqual(h.backend.violations, []);
  // Strict per-trial order: create, prepare, run, delete.
  const ops = h.backend.calls.map((c) => c.op).join(',');
  assert.equal(ops, Array.from({ length: TOTAL }, () => 'create,prepare,run,delete').join(','));
  const t = states(h.store);
  assert.deepEqual(t.slice(0, 2), ['preflight>materializing', 'materializing>ready']);
  assert.equal(t.filter((x) => x === 'collecting>starting').length, TOTAL - 1);
  assert.deepEqual(t.slice(-3), ['collecting>completed', 'completed>cleaning', 'cleaning>cleaned']);
  assert.ok(!JSON.stringify(r).includes('RunRecord"') && !h.store.read().includes('"artifactType"'));
});

test('B2-P1b Admission rejection: AdmissionDecision only, no backend call, no RunRecord decision, cleaned', () => {
  for (const policy of [policyWith((p) => (p.time.runBudgetMs = 1)), policyWith((p) => (p.resources.memoryMaxMiB = 128)), { policyVersion: 'x' }]) {
    const h = harness({}, { policy });
    const r = ended(h.run());
    assert.equal(r.admission.decision, 'ADMISSION_REJECTED');
    assert.equal(r.failureCause, 'ADMISSION_REJECTED');
    assert.equal(r.finalState, 'cleaned');
    assert.deepEqual(r.trials, []);
    assert.equal(h.backend.calls.length, 0);
    assert.deepEqual(states(h.store), ['preflight>failed', 'failed>cleaning', 'cleaning>cleaned']);
  }
  const mismatch = harness({}, { profile: syntheticRuntimeProfile({ available: true, methodId: 'other/v1' }) });
  const r = ended(mismatch.run());
  assert.deepEqual(r.admission.reasons, ['ENGAGEMENT_METHOD_MISMATCH']);
  assert.equal(mismatch.backend.calls.length, 0);
});

test('B2-P1d integration: an unverified runtime is never used (rejected, forged, other profile, other pin, approved pin)', () => {
  const forged = { ...runtime.verification };
  const otherProfile = syntheticRuntimeProfile({ available: true, methodId: 'node-external-file-access-trace/v1' });
  (otherProfile as Mutable).profileVersion = '1.0.1';
  const cases: { verification?: unknown; syntheticPin?: unknown; profile?: Mutable }[] = [
    { verification: undefined },
    { verification: { status: 'VERIFIED_OFFLINE' } },
    { verification: forged },
    { verification: { status: 'REJECTED', rules: ['x'] } },
    { syntheticPin: NODE_RUNTIME_PIN }, // the synthetic archive does not match the approved pin
    { syntheticPin: undefined },
  ];
  for (const c of cases) {
    const h = harness({}, c);
    const r = ended(h.run());
    assert.equal(r.failureCause, 'RUNTIME_NOT_VERIFIED', JSON.stringify(Object.keys(c)));
    assert.equal(h.backend.calls.length, 0);
    assert.deepEqual(r.trials, []);
  }
});

test('B2-P1b Run Deadline before a trial: remaining trials NOT_STARTED_RUN_DEADLINE, no VM for them, run failed, cleaned', () => {
  // runBudget fits the Admission estimate exactly; a slow clock exhausts it after a few trials.
  const policy = policyWith((p) => (p.time.runBudgetMs = 5_610_000));
  const h = harness({}, { policy, clock: new FakeClock(0, 500_000) });
  const r = ended(h.run());
  assert.equal(r.failureCause, 'RUN_DEADLINE');
  const started = h.backend.ops('create');
  assert.ok(started > 0 && started < TOTAL);
  assert.deepEqual(outcomes(r).slice(started), Array(TOTAL - started).fill('NOT_STARTED_RUN_DEADLINE'));
  assert.ok(r.trials.slice(started).every((t) => t.runRecord === 'DO_NOT_CREATE'));
  assert.equal(r.finalState, 'cleaned');
  assert.ok(states(h.store).includes('starting>failed'));
  assert.deepEqual(h.backend.violations, []);
});

test('B2-P1b Run Deadline during the target: STARTED_TIMEOUT_RUN_DEADLINE with a RunRecord, then the run stops', () => {
  const policy = policyWith((p) => (p.time.runBudgetMs = 5_610_000));
  // The target polls the probe; the clock jumps past the deadline on trial 2.
  const clock = new FakeClock(0, 1);
  const h = harness(
    {
      run: (slot, probe) => {
        if (slot.trialIndex === 2) clock.value = 10_000_000;
        return probe() === 'STOP_RUN_DEADLINE' ? { targetPreExecRecorded: true, stoppedBy: 'RUN_DEADLINE' } : { targetPreExecRecorded: true, stoppedBy: 'NONE' };
      },
    },
    { policy, clock },
  );
  const r = ended(h.run());
  assert.deepEqual(outcomes(r).slice(0, 3), ['OUTCOME_DEFERRED_TO_LATER_WP', 'OUTCOME_DEFERRED_TO_LATER_WP', 'STARTED_TIMEOUT_RUN_DEADLINE']);
  assert.equal(r.trials[2]?.runRecord, 'CREATE');
  assert.ok(outcomes(r).slice(3).every((o) => o === 'NOT_STARTED_RUN_DEADLINE'));
  assert.equal(r.failureCause, 'RUN_DEADLINE');
  assert.equal(h.backend.ops('create'), 3);
  assert.equal(h.backend.ops('delete'), 3);
  assert.equal(r.finalState, 'cleaned');
});

test('B2-P1b a trial wall TIMEOUT is per trial: recorded with a RunRecord and the run continues', () => {
  const h = harness({ run: (slot) => ({ targetPreExecRecorded: true, stoppedBy: slot.trialIndex % 5 === 0 ? 'TRIAL_WALL' : 'NONE' }) });
  const r = ended(h.run());
  assert.equal(r.endedVia, 'completed');
  assert.equal(outcomes(r).filter((o) => o === 'STARTED_TIMEOUT_TRIAL_WALL').length, 5);
  assert.equal(h.backend.ops('create'), TOTAL);
});

test('B2-P1b stopped by the deadline before PRE_EXEC: no target ran, no RunRecord, starting -> failed, VM still deleted', () => {
  const h = harness({ prepare: (slot) => (slot.trialIndex === 1 ? 'STOPPED_RUN_DEADLINE' : 'UNIT_READY') });
  const r = ended(h.run());
  assert.equal(r.trials[1]?.outcome, 'STOPPED_BEFORE_TARGET_RUN_DEADLINE');
  assert.equal(r.trials[1]?.runRecord, 'DO_NOT_CREATE');
  assert.equal(r.failureCause, 'STOPPED_BEFORE_TARGET');
  assert.equal(h.backend.ops('run'), 1);
  assert.equal(h.backend.ops('delete'), 2);
  assert.equal(r.finalState, 'cleaned');
});

test('B2-P1b cancellation is CANCELLED, never TIMEOUT; a running trial is STARTED_CANCELLED with a RunRecord', () => {
  let cancelled = false;
  const h = harness({
    run: (slot, probe) => {
      if (slot.trialIndex === 3) cancelled = true;
      return probe() === 'STOP_CANCELLED' ? { targetPreExecRecorded: true, stoppedBy: 'CANCELLED' } : { targetPreExecRecorded: true, stoppedBy: 'NONE' };
    },
  });
  h.cancellation.isRequested = () => cancelled;
  const r = ended(h.run());
  assert.equal(r.endedVia, 'cancelled');
  assert.equal(r.failureCause, undefined);
  assert.equal(r.trials[3]?.outcome, 'STARTED_CANCELLED');
  assert.equal(r.trials[3]?.runRecord, 'CREATE');
  assert.ok(outcomes(r).slice(4).every((o) => o === 'NOT_STARTED_CANCELLED'));
  assert.ok(!outcomes(r).some((o) => o.includes('TIMEOUT')));
  assert.ok(states(h.store).includes('collecting>cancelling') && states(h.store).includes('cancelling>cancelled'));
  assert.equal(r.finalState, 'cleaned');
});

test('B2-P1b deadline and cancellation together: TIMEOUT takes precedence (design.md §9.4)', () => {
  const policy = policyWith((p) => (p.time.runBudgetMs = 5_610_000));
  const clock = new FakeClock(0, 1);
  let probeResult: TargetProbe = 'CONTINUE';
  const h = harness(
    {
      run: (slot, probe) => {
        if (slot.trialIndex === 0) {
          clock.value = 10_000_000;
          cancel = true;
        }
        probeResult = probe();
        return probeResult === 'STOP_RUN_DEADLINE' ? { targetPreExecRecorded: true, stoppedBy: 'RUN_DEADLINE' } : { targetPreExecRecorded: true, stoppedBy: 'CANCELLED' };
      },
    },
    { policy, clock },
  );
  let cancel = false;
  h.cancellation.isRequested = () => cancel;
  const r = ended(h.run());
  assert.equal(probeResult, 'STOP_RUN_DEADLINE');
  assert.equal(r.trials[0]?.outcome, 'STARTED_TIMEOUT_RUN_DEADLINE');
  assert.equal(r.failureCause, 'RUN_DEADLINE');
});

test('B2-P1b cancellation before any trial and during unit preparation', () => {
  const before = harness({}, { cancelAfter: 0 });
  const r1 = ended(before.run());
  assert.equal(r1.endedVia, 'cancelled');
  assert.equal(before.backend.calls.length, 0);
  assert.ok(outcomes(r1).every((o) => o === 'NOT_STARTED_CANCELLED'));
  const prep = harness({ prepare: () => 'STOPPED_CANCELLED' });
  const r2 = ended(prep.run());
  assert.equal(r2.trials[0]?.outcome, 'NOT_STARTED_CANCELLED');
  assert.ok(states(prep.store).includes('starting>cancelling'));
  assert.equal(prep.backend.ops('delete'), 1);
  assert.equal(r2.finalState, 'cleaned');
});

test('B2-P1b an unconfirmed deletion blocks the next trial and ends in recovery_required', () => {
  const h = harness({ delete: (id) => (id.endsWith('-trial-1') ? 'UNCONFIRMED' : 'DELETED') });
  const r = ended(h.run());
  assert.equal(r.failureCause, 'RESOURCE_NOT_RECOVERED');
  assert.equal(h.backend.ops('create'), 2);
  assert.ok(outcomes(r).slice(2).every((o) => o === 'NOT_STARTED_RESOURCE_NOT_RECOVERED'));
  assert.equal(r.finalState, 'recovery_required');
  // The unconfirmed VM was retried once in cleaning; the confirmed one was never deleted twice.
  assert.equal(h.backend.deleteAttempts.get('run-1-trial-1'), 2);
  assert.equal(h.backend.deleteAttempts.get('run-1-trial-0'), 1);
  assert.deepEqual(h.backend.violations, []);
});

test('B2-P1b VM creation failure: no target, the possibly partial VM is still deleted and confirmed', () => {
  const h = harness({ create: (slot) => (slot.trialIndex === 0 ? 'FAILED' : 'CREATED') });
  const r = ended(h.run());
  assert.equal(r.failureCause, 'VM_CREATE_FAILED');
  assert.equal(r.trials[0]?.outcome, 'NOT_STARTED_VM_CREATE_FAILED');
  assert.equal(h.backend.ops('prepare') + h.backend.ops('run'), 0);
  assert.equal(h.backend.ops('delete'), 1);
  assert.equal(r.finalState, 'cleaned');
});

test('B2-P1b invalid backend facts and invalid clocks fail closed', () => {
  for (const bad of [null, 'ok', { targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' }, { targetPreExecRecorded: true, stoppedBy: 'KILLED' }]) {
    const h = harness({ run: () => bad });
    const r = ended(h.run());
    assert.equal(r.failureCause, 'BACKEND_FACTS_INVALID', JSON.stringify(bad));
    assert.equal(r.trials[0]?.outcome, 'TRIAL_FACTS_INVALID');
    assert.equal(r.finalState, 'cleaned');
  }
  const weird = harness({ prepare: () => 'MAYBE' as never });
  assert.equal(ended(weird.run()).failureCause, 'BACKEND_FACTS_INVALID');
  // A clock that goes backwards before trial 1.
  const regress = harness({}, { clock: new FakeClock(1000, 10, [1000, 2000, 1500]) });
  const r = ended(regress.run());
  assert.equal(r.failureCause, 'CLOCK_INVALID');
  assert.ok(outcomes(r).slice(1).every((o) => o === 'NOT_STARTED_RUN_FAILED'));
  const nan = harness({}, { clock: new FakeClock(Number.NaN, 0) });
  assert.equal(ended(nan.run()).failureCause, 'CLOCK_INVALID');
  assert.equal(nan.backend.calls.length, 0);
});

test('B2-P1b a new run is refused while an earlier ledger is not recovered, or when its own ledger is not empty', () => {
  const crashed = harness({ crashAtCall: 6 });
  assert.throws(() => crashed.run(), FakeCrash);
  const next = new FakeBackend();
  const report = startRunForTests(
    { runId: 'run-2', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store: new MemoryLedgerStore(), priorLedgers: [crashed.store], backend: next, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
  );
  assert.deepEqual(report, { result: 'RUN_START_REFUSED', rule: 'prior_run_not_recovered' });
  assert.equal(next.calls.length, 0);
  const reused = startRunForTests(
    { runId: 'run-3', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store: crashed.store, priorLedgers: [], backend: next, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
  );
  assert.deepEqual(reused, { result: 'RUN_START_REFUSED', rule: 'ledger_not_empty' });
  for (const runId of ['', '../x', 'a b', 'x'.repeat(200)]) {
    const bad = startRunForTests(
      { runId, runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
      { store: new MemoryLedgerStore(), priorLedgers: [], backend: next, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
    );
    assert.deepEqual(bad, { result: 'RUN_START_REFUSED', rule: 'run_id_invalid' });
  }
});

test('B2-P1b crash at every backend call: recovery deletes each outstanding VM exactly once and reaches cleaned', () => {
  // Calls per trial: create, prepare, run, delete. Crash at each of the first 3 trials' calls.
  for (let n = 1; n <= 12; n += 1) {
    const h = harness({ crashAtCall: n });
    assert.throws(() => h.run(), FakeCrash, `crash at ${n}`);
    const before = replayLedgerText(h.store.read());
    assert.ok(before.ok);
    // The crashed call itself never returned, so nothing about it was recorded as a success.
    const recovery = recoverRunForTests({ store: h.store, backend: h.backend });
    assert.equal(recovery.result, 'RECOVERED', `crash at ${n}`);
    if (recovery.result === 'RECOVERED') assert.equal(recovery.finalState, 'cleaned', `crash at ${n}`);
    const after = replayLedgerText(h.store.read());
    assert.ok(after.ok && after.view.state === 'cleaned' && after.view.outstanding.length === 0);
    assert.ok(after.ok && after.view.records.some((r) => r.kind === 'CRASH_RECOVERY_OPENED'));
    assert.deepEqual(h.backend.violations, [], `crash at ${n}`);
    for (const [id, count] of h.backend.deleteAttempts) assert.ok(count <= 2, `${id} ${count}`);
    // Recovering again does nothing.
    assert.deepEqual(recoverRunForTests({ store: h.store, backend: h.backend }), { result: 'NOTHING_TO_RECOVER' });
  }
});

test('B2-P1b recovery with an unconfirmed deletion stays recovery_required; an untrusted ledger is never acted on', () => {
  const h = harness({ crashAtCall: 3 });
  assert.throws(() => h.run(), FakeCrash);
  const stuck = new FakeBackend({ delete: () => 'UNCONFIRMED' });
  const r = recoverRunForTests({ store: h.store, backend: stuck });
  assert.ok(r.result === 'RECOVERED' && r.finalState === 'recovery_required');
  // A later recovery that confirms the deletion closes the run.
  const ok = new FakeBackend();
  const r2 = recoverRunForTests({ store: h.store, backend: ok });
  assert.ok(r2.result === 'RECOVERED' && r2.finalState === 'cleaned');
  // Corrupt the ledger: no backend call at all.
  const c = harness({ crashAtCall: 3 });
  assert.throws(() => c.run(), FakeCrash);
  const text = c.store.read().replace('"TRIAL_VM"', '"TRIAL_VX"');
  const corrupt = new MemoryLedgerStore();
  corrupt.append(text);
  const untouched = new FakeBackend();
  const r3 = recoverRunForTests({ store: corrupt, backend: untouched });
  assert.equal(r3.result, 'LEDGER_UNTRUSTED');
  assert.equal(untouched.calls.length, 0);
  assert.equal(corrupt.read(), text);
});

test('B2-P1b a torn ledger write during a run: recovery drops only the torn bytes and records the repair', () => {
  const h = harness();
  const inner = h.store;
  let appends = 0;
  const torn = {
    read: () => inner.read(),
    truncateTo: (n: number) => inner.truncateTo(n),
    append: (text: string) => {
      appends += 1;
      if (appends === 9) {
        inner.append(text.slice(0, Math.floor(text.length / 2)));
        throw new FakeCrash('torn_append');
      }
      inner.append(text);
    },
  };
  const backend = new FakeBackend({}, inner);
  assert.throws(
    () =>
      startRunForTests(
        { runId: 'run-1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
        { store: torn, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
      ),
    FakeCrash,
  );
  const replay = replayLedgerText(inner.read());
  assert.ok(replay.ok && replay.tailPartialBytes > 0);
  const r = recoverRunForTests({ store: inner, backend });
  assert.ok(r.result === 'RECOVERED' && r.finalState === 'cleaned');
  const after = replayLedgerText(inner.read());
  assert.ok(after.ok && after.tailPartialBytes === 0 && after.view.records.some((x) => x.kind === 'TAIL_REPAIRED'));
  assert.deepEqual(backend.violations, []);
});
