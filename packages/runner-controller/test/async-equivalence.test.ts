// B2 async boundary hardening WP2: the synchronous and the asynchronous drivers run the SAME Controller logic and the
// SAME Lima backend logic. For identical synthetic scenarios they must produce identical Admission decisions, state
// transitions, trial outcomes, failure causes, ledger record sequences (byte-identical ledger text, hence the same
// digest), cleanup outcomes, recovery decisions and backend / command sequences.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AsyncLimaBackend, LimaBackend, NO_GUEST_AGENT, SupervisedAsyncProcessAdapter, decideRecovery, replayLedgerText, type RunReport } from '../src/index.ts';
import { recoverRunAsyncForTests, recoverRunForTests, startRunAsyncForTests, startRunForTests } from '../src/testing/controller-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { realTransportWithFakeAdapterForTests } from '../src/testing/transports-for-tests.ts';
import { policyWith, syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { FakeProcessAdapter } from './support/fake-process.ts';
import { AsyncFakeBackend, FakeAsyncPrimitive, VirtualWorld, type FakeProcBehaviour } from './support/async-fakes.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, PASSING_HOST_CHECKS, VALID_CONFIG, type FakeLimaScript } from './support/lima-fakes.ts';
import { FakeBackend, FakeCancellation, FakeClock, FakeCrash, verifiedSyntheticRuntime, type FakeScript } from './support/p1bd-fixtures.ts';

const runtime = verifiedSyntheticRuntime();
const input = (runnerPolicy: unknown = syntheticPolicy()) => ({ runId: 'eq-1', runnerPolicy, runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification });

interface Outcome {
  report: RunReport | { thrown: string };
  ledger: string;
  calls: string[];
}

function summary(o: Outcome) {
  const r = replayLedgerText(o.ledger);
  assert.ok(r.ok);
  return {
    report: o.report,
    ledger: o.ledger,
    calls: o.calls,
    transitions: r.view.records.filter((x) => x.kind === 'TRANSITION').map((x) => `${String(x.data.from)}>${String(x.data.to)}:${String(x.data.cause)}`),
    kinds: r.view.records.map((x) => x.kind),
    digest: r.view.lastDigest,
    state: r.view.state,
    trials: r.view.trials,
    recovery: decideRecovery(r).action,
  };
}

interface Scenario {
  name: string;
  script?: () => FakeScript;
  policy?: unknown;
  clock?: () => FakeClock;
  cancellation?: () => FakeCancellation;
}

const SCENARIOS: Scenario[] = [
  { name: 'happy path' },
  { name: 'admission rejected', policy: policyWith((p) => (p.time.runBudgetMs = 1)) },
  { name: 'VM create fails', script: () => ({ create: (s) => (s.trialIndex === 1 ? 'FAILED' : 'CREATED') }) },
  { name: 'delete unconfirmed', script: () => ({ delete: () => 'UNCONFIRMED' }) },
  { name: 'delete unconfirmed once then confirmed', script: () => ({ delete: (_r, n) => (n === 1 ? 'UNCONFIRMED' : 'DELETED') }) },
  { name: 'unit stopped by cancellation', script: () => ({ prepare: (s) => (s.trialIndex === 2 ? 'STOPPED_CANCELLED' : 'UNIT_READY') }) },
  { name: 'cancellation between trials', cancellation: () => new FakeCancellation(3) },
  { name: 'target cancelled', script: () => ({ run: (s) => (s.trialIndex === 1 ? { targetPreExecRecorded: true, stoppedBy: 'CANCELLED' } : { targetPreExecRecorded: true, stoppedBy: 'NONE' }) }) },
  { name: 'trial wall timeout', script: () => ({ run: () => ({ targetPreExecRecorded: true, stoppedBy: 'TRIAL_WALL' }) }) },
  { name: 'run deadline before a trial', clock: () => new FakeClock(1_000_000, 3_000_000) },
  { name: 'clock regression', clock: () => new FakeClock(1_000_000, 1000, [1_000_000, 1_000_000, 999_999]) },
  { name: 'invalid backend facts', script: () => ({ run: () => ({ targetPreExecRecorded: 'yes', stoppedBy: 'SOMETIMES' }) }) },
];

function runSync(sc: Scenario, crashAtCall?: number): Outcome {
  const store = new MemoryLedgerStore();
  const backend = new FakeBackend({ ...(sc.script?.() ?? {}), ...(crashAtCall === undefined ? {} : { crashAtCall }) }, store);
  let report: Outcome['report'];
  try {
    report = startRunForTests(input(sc.policy), { store, priorLedgers: [], backend, clock: sc.clock?.() ?? new FakeClock(), cancellation: sc.cancellation?.() ?? new FakeCancellation(), syntheticPin: runtime.pin });
  } catch (e) {
    report = { thrown: e instanceof FakeCrash ? 'FakeCrash' : String(e) };
  }
  return { report, ledger: store.read(), calls: backend.calls.map((c) => `${c.op}:${c.resourceId}`) };
}

async function runAsync(sc: Scenario, crashAtCall?: number): Promise<Outcome> {
  const store = new MemoryLedgerStore();
  const inner = new FakeBackend({ ...(sc.script?.() ?? {}), ...(crashAtCall === undefined ? {} : { crashAtCall }) }, store);
  let report: Outcome['report'];
  try {
    report = await startRunAsyncForTests(input(sc.policy), { store, priorLedgers: [], backend: new AsyncFakeBackend(inner), clock: sc.clock?.() ?? new FakeClock(), cancellation: sc.cancellation?.() ?? new FakeCancellation(), syntheticPin: runtime.pin });
  } catch (e) {
    report = { thrown: e instanceof FakeCrash ? 'FakeCrash' : String(e) };
  }
  return { report, ledger: store.read(), calls: inner.calls.map((c) => `${c.op}:${c.resourceId}`) };
}

test('WP2 equivalence: the async Controller equals the sync Controller on every synthetic scenario', async () => {
  for (const sc of SCENARIOS) {
    const s = summary(runSync(sc));
    const a = summary(await runAsync(sc));
    assert.deepEqual(a, s, sc.name);
  }
  // The scenarios really differ from each other (the comparison is not vacuous).
  const ledgers = new Set<string>();
  const transitions = new Set<string>();
  for (const sc of SCENARIOS) {
    const x = summary(runSync(sc));
    ledgers.add(x.ledger);
    transitions.add(JSON.stringify(x.transitions));
  }
  assert.equal(ledgers.size, SCENARIOS.length, 'every scenario writes a different ledger');
  assert.ok(transitions.size >= 8, `${transitions.size} distinct transition sequences`);
});

test('WP2 equivalence: a crash at every backend call leaves the same ledger, and recovery gives the same result', async () => {
  const total = runSync({ name: 'count' }).calls.length;
  assert.ok(total >= 8);
  for (let n = 1; n <= total; n += 1) {
    const s = runSync({ name: 'crash' }, n);
    const a = await runAsync({ name: 'crash' }, n);
    assert.deepEqual(a.report, { thrown: 'FakeCrash' }, `call ${n}`);
    assert.equal(a.ledger, s.ledger, `ledger after crash at call ${n}`);
    const ss = new MemoryLedgerStore();
    ss.append(s.ledger);
    const as = new MemoryLedgerStore();
    as.append(a.ledger);
    const sr = recoverRunForTests({ store: ss, backend: new FakeBackend() });
    const ar = await recoverRunAsyncForTests({ store: as, backend: new AsyncFakeBackend(new FakeBackend()) });
    assert.deepEqual(ar, sr, `recovery after crash at call ${n}`);
    assert.equal(as.read(), ss.read(), `ledger after recovery at call ${n}`);
  }
});

// --- Lima backend: sync (RealLimaTransport + sync fake adapter) vs async (AsyncRealLimaTransport + supervisor over a
// fake primitive). Same simulation script; the async side runs on a virtual clock.
async function limaPair(script: FakeLimaScript, guest: () => typeof NO_GUEST_AGENT | FakeGuest, faults?: { sync: FakeProcessAdapter['override']; async: (spec: { args: readonly string[] }) => FakeProcBehaviour | undefined }) {
  const base = { context: CONTEXT, repositoryRoot: '/Users/op/src/phantom-repro', configDir: '/Users/op/.prc-private/configs', imagePath: '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img', hostChecks: PASSING_HOST_CHECKS };
  // sync
  const sStore = new MemoryLedgerStore();
  const sAdapter = new FakeProcessAdapter(script);
  sAdapter.override = faults?.sync;
  const sTransport = realTransportWithFakeAdapterForTests(sAdapter, CONTEXT);
  const sBackend = new LimaBackend({ ...base, transport: sTransport, configWriter: new FakeConfigWriter(), guest: guest(), ledger: sStore, clock: new FakeClock(0, 3) });
  const sPre = sBackend.preflight('RUN');
  const sReport = startRunForTests(input(), { store: sStore, priorLedgers: [], backend: sBackend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin });
  // async
  const world = new VirtualWorld();
  const aStore = new MemoryLedgerStore();
  const primitive = new FakeAsyncPrimitive(world, script);
  if (faults !== undefined) primitive.behaviour = (spec) => faults.async(spec);
  const aTransport = asyncRealTransportWithFakeAdapterForTests(new SupervisedAsyncProcessAdapter(primitive, world), CONTEXT);
  const aBackend = new AsyncLimaBackend({ ...base, transport: aTransport, configWriter: new FakeConfigWriter(), guest: guest(), ledger: aStore, clock: new FakeClock(0, 3) });
  const aPre = await world.run(aBackend.preflight('RUN'));
  const aReport = await world.run(startRunAsyncForTests(input(), { store: aStore, priorLedgers: [], backend: aBackend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin }));
  return {
    sync: { pre: sPre, report: sReport, ledger: sStore.read(), argv: sAdapter.specs.map((x) => x.args.join(' ')), diagnostics: [...sBackend.diagnostics], reasons: sTransport.classifications.map((c) => c.reason), live: sAdapter.sim.instances.size, overhead: sBackend.overheadRecord('eq-1-trial-0') },
    async: { pre: aPre, report: aReport, ledger: aStore.read(), argv: primitive.specs.map((x) => x.args.join(' ')), diagnostics: [...aBackend.diagnostics], reasons: aTransport.classifications.map((c) => c.reason), live: primitive.sim.instances.size, overhead: aBackend.overheadRecord('eq-1-trial-0') },
    primitive,
  };
}

test('WP2 equivalence: the async Lima backend equals the sync Lima backend (commands, diagnostics, ledger, cleanup)', async () => {
  const cases: [string, FakeLimaScript, () => typeof NO_GUEST_AGENT | FakeGuest][] = [
    ['no guest agent (smoke shape)', {}, () => NO_GUEST_AGENT],
    ['full fake guest: one VM per trial', {}, () => new FakeGuest()],
    ['bad instance configuration', { configFor: () => ({ ...structuredClone(VALID_CONFIG), mounts: [{ location: '~' }] }) }, () => NO_GUEST_AGENT],
    ['delete exit 0 but still listed', { override: (c) => (c.op === 'delete' ? { status: 'EXITED', exitCode: 0, stdout: '', stderr: '' } : undefined) }, () => NO_GUEST_AGENT],
    ['create exits non-zero', { override: (c) => (c.op === 'create' ? { status: 'EXITED', exitCode: 1, stdout: '', stderr: '' } : undefined) }, () => NO_GUEST_AGENT],
    ['wrong limactl version', { version: () => ({ status: 'EXITED', exitCode: 0, stdout: 'limactl version 2.3.0\n', stderr: '' }) }, () => NO_GUEST_AGENT],
  ];
  for (const [name, script, guest] of cases) {
    const r = await limaPair(script, guest);
    assert.deepEqual(r.async, r.sync, name);
  }
});

test('WP2 equivalence: a start killed by a signal is the same failure on both paths (fault injected at the process level)', async () => {
  const r = await limaPair({}, () => NO_GUEST_AGENT, {
    sync: (spec) => (spec.args[0] === 'start' ? { started: true, exit: { signal: 'SIGKILL' }, timedOut: false, termSent: false, killSent: false, reaped: true, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, elapsedMs: 5 } : undefined),
    async: (spec) => (spec.args[0] === 'start' ? { exitAfterMs: 5, exit: { signal: 'SIGKILL' } } : undefined),
  });
  // The async primitive's default answers come from its own simulation; only the start is faulted on both sides.
  assert.deepEqual(r.async.reasons, r.sync.reasons);
  assert.equal(r.async.ledger, r.sync.ledger);
  assert.deepEqual(r.async.diagnostics, r.sync.diagnostics);
});

test('WP2 explained difference: only the async path can stop a running command on cancellation; the sync path has no such point', async () => {
  // Documented, not a divergence of the shared rules: a CANCELLED transport result maps to STOPPED_CANCELLED in the shared
  // logic for both drivers, but only the async transport can produce it while a command runs.
  const r = await limaPair({}, () => NO_GUEST_AGENT);
  assert.ok(!r.sync.reasons.includes('CANCELLED') && !r.async.reasons.includes('CANCELLED'));
});

test('WP2 shared backend logic: without a durable intent the async backend creates nothing (independent write-ahead check)', async () => {
  const world = new VirtualWorld();
  const store = new MemoryLedgerStore();
  const primitive = new FakeAsyncPrimitive(world);
  const transport = asyncRealTransportWithFakeAdapterForTests(new SupervisedAsyncProcessAdapter(primitive, world), CONTEXT);
  const backend = new AsyncLimaBackend({ transport, context: CONTEXT, repositoryRoot: '/r', configDir: '/Users/op/.prc-private/configs', imagePath: '/Users/op/.prc-private/images/x.img', configWriter: new FakeConfigWriter(), guest: NO_GUEST_AGENT, ledger: store, clock: new FakeClock(), hostChecks: PASSING_HOST_CHECKS });
  assert.equal((await world.run(backend.preflight('RUN'))).status, 'PASS');
  // The ledger holds a durable intent for trial 0 only (a Controller crashed at its first create).
  assert.throws(() => startRunForTests(input(), { store, priorLedgers: [], backend: new FakeBackend({ crashAtCall: 1 }, store), clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin }), FakeCrash);
  const slot = { trialIndex: 1, scenarioId: 's', cell: 'R0', trialNumber: 2 };
  assert.equal(await world.run(backend.createTrialVm('eq-1-trial-1', slot)), 'FAILED');
  assert.deepEqual(backend.diagnostics, ['no_durable_intent']);
  assert.equal(primitive.ops('create'), 0);
});
