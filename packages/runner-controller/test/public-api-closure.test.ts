// B2 OS binding safety closure WP2 (confirmed audit finding): the public production entries could be driven with a
// caller's own backend / clock. Every public way to start or recover a production run now needs an issued,
// single-use permit (never issuable in this scope) or is retired. Synthetic test entries keep working.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as entry from '../src/index.ts';
import {
  PRIVATE_LEDGER_TEST_DIR_PREFIX,
  createRealLimaTransport,
  executeOneVmSmoke,
  openPrivateLedgerStore,
  productionExecutionCapabilities,
  recoverRun,
  recoverRunAsync,
  recoverSessionWithPrivateLedger,
  runSessionWithPrivateLedger,
  startRun,
  startRunAsync,
  type AsyncSmokeRequest,
} from '../src/index.ts';
import { AsyncRealLimaTransport } from '../src/async-process-transport.ts';
import { consumePermit, issueProductionRecoveryPermit, issueProductionRunPermit } from '../src/run-permit.ts';
import { recordTestProcessAdapter } from '../src/transport-authority.ts';
import { startRunAsyncForTests } from '../src/testing/controller-for-tests.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { AsyncFakeBackend } from './support/async-fakes.ts';
import { CONTEXT } from './support/lima-fakes.ts';
import { FakeBackend, FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const runtime = verifiedSyntheticRuntime();
const input = (runId = 'api-1') => ({ runId, runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification });

function privateStore(t: TestContext) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), PRIVATE_LEDGER_TEST_DIR_PREFIX)));
  fs.chmodSync(dir, 0o700);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = openPrivateLedgerStore({ dataDir: dir, repositoryRoot: REPO });
  t.after(() => store.close());
  return { dir, store };
}

test('WP2 direct startRun() / startRunAsync(): no production run with an injected backend, clock or forged permit', async (t) => {
  const { store } = privateStore(t);
  const inner = new FakeBackend({}, store);
  assert.deepEqual(startRun(input(), { store, priorLedgers: [], backend: inner, clock: new FakeClock(), cancellation: new FakeCancellation() }), { result: 'RUN_START_REFUSED', rule: 'sync_execution_path_retired' });
  const env = { store, priorLedgers: [], backend: new AsyncFakeBackend(inner), clock: new FakeClock(), cancellation: new FakeCancellation() };
  assert.deepEqual(await startRunAsync(input(), env), { result: 'RUN_START_REFUSED', rule: 'run_permit_required' });
  for (const permit of [{ permit: 'production-run' }, Object.freeze({ permit: 'production-run' }), 'production-run', { decision: 'AUTHORIZED' }])
    assert.deepEqual(await startRunAsync(input(), { ...env, permit }), { result: 'RUN_START_REFUSED', rule: 'run_permit_required' }, JSON.stringify(permit));
  // A fake clock (or any other object) cannot be smuggled in either: no permit, no run.
  assert.deepEqual(await startRunAsync(input(), { ...env, clock: { now: () => 0 } }), { result: 'RUN_START_REFUSED', rule: 'run_permit_required' });
  assert.equal(inner.calls.length, 0);
  assert.equal(store.read(), '', 'the ledger was not touched');
  // Permits cannot be issued: no production decision, no production capabilities, execution not enabled.
  assert.equal(issueProductionRunPermit({ decision: 'AUTHORIZED', decisionId: 'x' }, { runId: 'api-1', store, backend: env.backend, clock: env.clock, cancellation: env.cancellation }), undefined);
  assert.equal(issueProductionRecoveryPermit({}, { store, backend: inner }), undefined);
  assert.equal(consumePermit('RUN', {}, {}), 'run_permit_required');
  assert.equal(consumePermit('RECOVERY', null, {}), 'recovery_permit_required');
});

test('WP2 recovery: production recovery with a caller backend is refused and touches nothing (a backend could forge DELETE_VERIFIED)', async (t) => {
  const { dir, store } = privateStore(t);
  const backend = new FakeBackend();
  assert.deepEqual(recoverRun({ store, backend }), { result: 'RECOVERY_REFUSED', rule: 'recovery_permit_required' });
  assert.deepEqual(await recoverRunAsync({ store, backend: new AsyncFakeBackend(backend) }), { result: 'RECOVERY_REFUSED', rule: 'recovery_permit_required' });
  assert.deepEqual(await recoverRunAsync({ store, backend: new AsyncFakeBackend(backend), permit: { permit: 'production-recovery' } }), { result: 'RECOVERY_REFUSED', rule: 'recovery_permit_required' });
  assert.equal(backend.calls.length, 0);
  store.close();
  assert.deepEqual(recoverSessionWithPrivateLedger({ dataDir: dir, repositoryRoot: REPO, backend }), { result: 'RECOVERY_REFUSED', rule: 'recovery_permit_required' });
  assert.equal(fs.existsSync(path.join(dir, 'run-ledger.lock')), false, 'the session closed the store again');
});

test('WP2 retired synchronous entries and fake adapter promotion stay closed', async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), PRIVATE_LEDGER_TEST_DIR_PREFIX)));
  fs.chmodSync(dir, 0o700);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const backend = new FakeBackend();
  const r = runSessionWithPrivateLedger(input(), { dataDir: dir, priorDataDirs: [], repositoryRoot: REPO, backend, clock: new FakeClock(), cancellation: new FakeCancellation() });
  assert.deepEqual(r, { result: 'SESSION_ENDED', run: { result: 'RUN_START_REFUSED', rule: 'sync_execution_path_retired' } });
  assert.equal(backend.calls.length, 0);
  assert.deepEqual(executeOneVmSmoke({} as never), { result: 'REFUSED', stage: 'SYNC_PATH_RETIRED', rules: ['sync_execution_path_retired'] });
  assert.throws(() => createRealLimaTransport({ run: () => ({}) }, CONTEXT, { decision: 'AUTHORIZED' }), /real_transport_not_authorized/);
  // A registered fake adapter is never an approved production adapter.
  const fake = { run: async () => ({}) };
  recordTestProcessAdapter(fake);
  assert.throws(() => AsyncRealLimaTransport.fromExecutionDecision(fake, CONTEXT, { decision: 'AUTHORIZED' }), /real_transport_not_authorized/);
  assert.equal(productionExecutionCapabilities({ decision: 'AUTHORIZED' }, CONTEXT).ok, false);
});

test('WP2 the package entry exposes no way to issue permits, mark capabilities or reach the OS binding / clock / config writer', () => {
  const names = Object.keys(entry);
  for (const hidden of [
    'issueProductionRunPermit',
    'issueProductionRecoveryPermit',
    'consumePermit',
    'createNodeProcessPrimitive',
    'createMonotonicClock',
    'createExecutionTimer',
    'PrivateVmConfigWriter',
    'markProductionOrchestratorCapabilities',
    'markTestOrchestratorCapabilities',
    'issueTestExecutionCapabilities',
    'executeOneVmSmokeAsyncCore',
    'runControllerAsync',
    'recoverCoreAsync',
    'AsyncRealLimaTransport',
  ])
    assert.ok(!names.includes(hidden), hidden);
  // The async production request type has no field for an implementation (compile-time); at run time an injected
  // adapter is ignored (async-orchestrator.test.ts).
  const request: Partial<AsyncSmokeRequest> = {};
  assert.deepEqual(Object.keys(request), []);
});

test('WP2 synthetic test entries keep working (they never run with production authority)', async () => {
  const store = new MemoryLedgerStore();
  const inner = new FakeBackend({}, store);
  const r = await startRunAsyncForTests(input('api-2'), { store, priorLedgers: [], backend: new AsyncFakeBackend(inner), clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin });
  assert.ok(r.result === 'RUN_ENDED' && r.finalState === 'cleaned');
  assert.ok(inner.calls.length > 0);
});
