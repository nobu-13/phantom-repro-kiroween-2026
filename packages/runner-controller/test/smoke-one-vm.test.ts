// B2 readiness: the 1-VM smoke end to end over the REAL transport logic with a FAKE process adapter. Synthetic: the
// evaluation is labelled synthetic and is not real-machine evidence. The real smoke is NOT_RUN.
// B2 pre-smoke hardening WP6: the evidence class is derived from the transport authority; only observations issued by
// observeSmokeRun are evaluated.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LimaBackend, NO_GUEST_AGENT, OneVmCap, SMOKE_ACCEPTANCE, evaluateSmoke, observeSmokeRun, replayLedgerText, smokePlanStatus } from '../src/index.ts';
import { startRunForTests } from '../src/testing/controller-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { realTransportWithFakeAdapterForTests } from '../src/testing/transports-for-tests.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { FakeProcessAdapter, outcome } from './support/fake-process.ts';
import { CONTEXT, FakeConfigWriter, FakeLimaTransport, PASSING_HOST_CHECKS, VALID_CONFIG, type FakeLimaScript } from './support/lima-fakes.ts';
import { FakeBackend, FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const runtime = verifiedSyntheticRuntime();

function smoke(script: FakeLimaScript = {}, adapterOverride?: FakeProcessAdapter['override']) {
  const store = new MemoryLedgerStore();
  const adapter = new FakeProcessAdapter(script);
  adapter.override = adapterOverride;
  const transport = realTransportWithFakeAdapterForTests(adapter, CONTEXT);
  const backend = new LimaBackend({
    transport,
    context: CONTEXT,
    repositoryRoot: '/Users/op/src/phantom-repro',
    configDir: '/Users/op/.prc-private/configs',
    imagePath: '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img',
    configWriter: new FakeConfigWriter(),
    guest: NO_GUEST_AGENT,
    ledger: store,
    clock: new FakeClock(0, 3),
    hostChecks: PASSING_HOST_CHECKS,
  });
  const preflight = backend.preflight('RUN');
  const report = startRunForTests(
    { runId: 'smoke-1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store, priorLedgers: [], backend: new OneVmCap(backend), clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
  );
  assert.equal(backend.lastPreflight, preflight);
  const observation = observeSmokeRun({ transport, backend, store, report });
  const evaluation = evaluateSmoke(observation);
  return { store, adapter, transport, backend, report, observation, evaluation };
}

test('B2 readiness smoke plan: every real-machine acceptance item is NOT_RUN', () => {
  const plan = smokePlanStatus();
  assert.equal(Object.keys(plan).length, SMOKE_ACCEPTANCE.length);
  assert.ok(Object.values(plan).every((s) => s === 'NOT_RUN'));
});

test('B2 readiness smoke (synthetic E2E): one VM created, configured, checked, deleted and confirmed; guest items NOT_RUN', () => {
  const s = smoke();
  assert.equal(s.evaluation.evidenceClass, 'synthetic');
  assert.deepEqual(s.evaluation.results, {
    'SMOKE-01': 'PASS',
    'SMOKE-02': 'PASS',
    'SMOKE-03': 'PASS',
    'SMOKE-04': 'PASS',
    'SMOKE-05': 'PASS',
    'SMOKE-06': 'PASS',
    'SMOKE-07': 'PASS',
    'SMOKE-08': 'PASS',
    'SMOKE-09': 'NOT_RUN',
  });
  assert.equal(s.adapter.sim.everCreated.length, 1);
  assert.equal(s.adapter.sim.instances.size, 0);
  assert.ok(s.report.result === 'RUN_ENDED' && s.report.failureCause === 'UNIT_PREPARE_FAILED' && s.report.finalState === 'cleaned');
  // Every process spec was argv-only with the fixed environment.
  assert.ok(s.adapter.specs.every((x) => x.shell === false && x.file === CONTEXT.limactlPath && Object.keys(x.env).sort().join() === 'HOME,LANG,LIMA_HOME,PATH'));
});

test('B2 readiness smoke: failures are reported as FAIL, never as PASS', () => {
  const badConfig = smoke({ configFor: () => ({ ...structuredClone(VALID_CONFIG), mounts: [{ location: '~' }] }) });
  assert.equal(badConfig.evaluation.results['SMOKE-03'], 'FAIL');
  const stuck = smoke({ override: (c) => (c.op === 'delete' ? { status: 'EXITED', exitCode: 0, stdout: '', stderr: '' } : undefined) });
  assert.equal(stuck.evaluation.results['SMOKE-05'], 'FAIL');
  assert.equal(stuck.evaluation.results['SMOKE-08'], 'FAIL');
  const r = replayLedgerText(stuck.store.read());
  assert.ok(r.ok && !r.view.records.some((x) => x.kind === 'DELETE_VERIFIED'));
  const version = smoke({ version: () => ({ status: 'EXITED', exitCode: 0, stdout: 'limactl version 2.3.0\n', stderr: '' }) });
  assert.equal(version.evaluation.results['SMOKE-01'], 'FAIL');
  assert.equal(version.adapter.sim.everCreated.length, 0);
  const killed = smoke({}, (spec) => (spec.args[0] === 'start' ? outcome({ exit: { signal: 'SIGKILL' } }) : undefined));
  assert.equal(killed.evaluation.results['SMOKE-02'], 'FAIL');
  assert.equal(killed.evaluation.results['SMOKE-07'], 'FAIL');
  assert.equal(killed.adapter.sim.instances.size, 0);
});

test('B2 readiness smoke: the one-VM cap refuses a second VM without reaching the backend', () => {
  const inner = new FakeBackend();
  const cap = new OneVmCap(inner);
  const slot = { trialIndex: 0, scenarioId: 's', cell: 'R0', trialNumber: 1 };
  assert.equal(cap.createTrialVm('a', slot), 'CREATED');
  assert.equal(cap.createTrialVm('b', slot), 'FAILED');
  assert.equal(inner.ops('create'), 1);
});

test('WP6 smoke evidence: the class is derived, never declared; unissued, copied or edited observations are NOT_VERIFIED', () => {
  const s = smoke();
  assert.equal(s.observation.evidenceClass, 'synthetic');
  assert.deepEqual(s.observation.createdVmNames, s.adapter.sim.everCreated, 'derived from the ledger, equal to the simulation');
  const allNotVerified = (e: ReturnType<typeof evaluateSmoke>) => {
    assert.equal(e.evidenceClass, 'unverified');
    for (const a of SMOKE_ACCEPTANCE) assert.equal(e.results[a.id], a.id === 'SMOKE-09' ? 'NOT_RUN' : 'NOT_VERIFIED', a.id);
  };
  // A caller-declared "measured" observation is not evaluated.
  allNotVerified(evaluateSmoke({ ...s.observation, evidenceClass: 'measured' }));
  allNotVerified(evaluateSmoke({ ...s.observation }));
  allNotVerified(evaluateSmoke(undefined));
  assert.throws(() => {
    (s.observation as { evidenceClass: string }).evidenceClass = 'measured';
  }, TypeError);
  assert.equal(evaluateSmoke(s.observation).evidenceClass, 'synthetic');
  // A backend that is not the Lima backend gives an unverified observation.
  allNotVerified(evaluateSmoke(observeSmokeRun({ transport: s.transport, backend: new FakeBackend(), store: s.store, report: s.report })));
  // A registered in-memory test double is synthetic; it has no process classifications, so SMOKE-07 cannot pass.
  const fake = new FakeLimaTransport();
  const store = new MemoryLedgerStore();
  const backend = new LimaBackend({ transport: fake, context: CONTEXT, repositoryRoot: '/r', configDir: '/c', imagePath: '/i.img', configWriter: new FakeConfigWriter(), guest: NO_GUEST_AGENT, ledger: store, clock: new FakeClock(), hostChecks: PASSING_HOST_CHECKS });
  const e = evaluateSmoke(observeSmokeRun({ transport: fake, backend, store, report: { result: 'RUN_START_REFUSED', rule: 'x' } }));
  assert.equal(e.evidenceClass, 'synthetic');
  assert.equal(e.results['SMOKE-07'], 'FAIL');
  assert.equal(e.results['SMOKE-01'], 'FAIL', 'no preflight was run');
  // A report whose ledger digest is not the ledger's (report and ledger from different runs) fails SMOKE-08.
  const mismatched = evaluateSmoke(observeSmokeRun({ transport: s.transport, backend: s.backend, store: s.store, report: { ...(s.report as object), ledgerDigest: `sha256:${'0'.repeat(64)}` } as typeof s.report }));
  assert.equal(mismatched.results['SMOKE-08'], 'FAIL');
  // The real smoke itself stays NOT_RUN whatever the synthetic result.
  assert.ok(Object.values(smokePlanStatus()).every((x) => x === 'NOT_RUN'));
});
