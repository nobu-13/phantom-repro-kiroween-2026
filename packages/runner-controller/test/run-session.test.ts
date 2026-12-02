// B2 readiness: private ledger <-> Controller session (start / end / crash / recover) in fresh test private
// directories under the real OS tmpdir. The production data directory is never created or written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  LEDGER_LOCK_FILE_NAME,
  PRIVATE_LEDGER_TEST_DIR_PREFIX,
  breakStaleLedgerLock,
  recoverSessionWithPrivateLedger,
  runSessionWithPrivateLedger,
} from '../src/index.ts';
import { recoverSessionForTests, runSessionForTests } from '../src/testing/session-for-tests.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { FakeBackend, FakeCancellation, FakeClock, FakeCrash, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const runtime = verifiedSyntheticRuntime();
const input = (runId: string) => ({ runId, runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification });

function privateDir(t: TestContext): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), PRIVATE_LEDGER_TEST_DIR_PREFIX)));
  fs.chmodSync(dir, 0o700);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const lockOf = (dir: string) => path.join(dir, LEDGER_LOCK_FILE_NAME);
const opts = (dataDir: string, priorDataDirs: string[], backend: FakeBackend) => ({ dataDir, priorDataDirs, repositoryRoot: REPO, backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin });

test('B2 readiness session: a normal run ends cleaned and releases every lock', (t) => {
  const dir = privateDir(t);
  const backend = new FakeBackend();
  const r = runSessionForTests(input('run-s1'), opts(dir, [], backend));
  assert.ok(r.result === 'SESSION_ENDED' && r.run.result === 'RUN_ENDED' && r.run.finalState === 'cleaned');
  assert.equal(fs.existsSync(lockOf(dir)), false);
  // The next session may use this run as its prior.
  const next = privateDir(t);
  const r2 = runSessionForTests(input('run-s2'), opts(next, [dir], new FakeBackend()));
  assert.ok(r2.result === 'SESSION_ENDED' && r2.run.result === 'RUN_ENDED');
  assert.equal(fs.existsSync(lockOf(dir)), false);
  // Reusing a run directory is refused.
  assert.deepEqual(runSessionForTests(input('run-s3'), opts(dir, [dir], new FakeBackend())), { result: 'SESSION_REFUSED', rule: 'run_dir_reused' });
});

// Changed by the B2 OS binding safety closure (stricter): the production session uses the retired synchronous entry, so it
// never runs (previously it ran and failed at RUNTIME_NOT_VERIFIED); nothing reaches the backend or the ledger.
test('B2 readiness session: the production session entry never runs (synchronous entry retired), no backend call, empty ledger', (t) => {
  const dir = privateDir(t);
  const backend = new FakeBackend();
  const r = runSessionWithPrivateLedger(input('run-p'), { dataDir: dir, priorDataDirs: [], repositoryRoot: REPO, backend, clock: new FakeClock(), cancellation: new FakeCancellation() });
  assert.deepEqual(r, { result: 'SESSION_ENDED', run: { result: 'RUN_START_REFUSED', rule: 'sync_execution_path_retired' } });
  assert.equal(backend.calls.length, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'run-ledger.jsonl'), 'utf8'), '');
});

test('B2 readiness session: a crash keeps the lock; the next session and recovery refuse until an operator breaks it; then recovery closes the run', (t) => {
  const dir = privateDir(t);
  const backend = new FakeBackend({ crashAtCall: 6 });
  assert.throws(() => runSessionForTests(input('run-c1'), opts(dir, [], backend)), FakeCrash);
  const token = fs.readFileSync(lockOf(dir), 'utf8');
  // Next run: refused because the prior ledger is still locked.
  const next = privateDir(t);
  assert.deepEqual(runSessionForTests(input('run-c2'), opts(next, [dir], new FakeBackend())), { result: 'SESSION_REFUSED', rule: 'prior_ledger_stale_lock' });
  assert.deepEqual(fs.readdirSync(next), []);
  // Recovery never breaks the lock by itself.
  const r1 = recoverSessionForTests({ dataDir: dir, repositoryRoot: REPO, backend });
  assert.equal(r1.result, 'STALE_LOCK_PRESENT');
  assert.equal(recoverSessionWithPrivateLedger({ dataDir: dir, repositoryRoot: REPO, backend }).result, 'STALE_LOCK_PRESENT', 'production: same stale-lock rule');
  assert.equal(fs.readFileSync(lockOf(dir), 'utf8'), token);
  breakStaleLedgerLock({ dataDir: dir, repositoryRoot: REPO, lockToken: token.trim() });
  const restarted = new FakeBackend();
  for (const vm of backend.live) restarted.live.add(vm);
  // Production recovery with the caller's backend is refused (no recovery permit) and leaves no lock behind.
  assert.deepEqual(recoverSessionWithPrivateLedger({ dataDir: dir, repositoryRoot: REPO, backend: restarted }), { result: 'RECOVERY_REFUSED', rule: 'recovery_permit_required' });
  assert.equal(restarted.calls.length, 0);
  assert.equal(fs.existsSync(lockOf(dir)), false);
  const r2 = recoverSessionForTests({ dataDir: dir, repositoryRoot: REPO, backend: restarted });
  assert.ok(r2.result === 'RECOVERY_DONE' && 'finalState' in r2.recovery && r2.recovery.finalState === 'cleaned', JSON.stringify(r2));
  assert.equal(restarted.live.size, 0);
  assert.equal(fs.existsSync(lockOf(dir)), false);
  // Now the next run is allowed.
  const r3 = runSessionForTests(input('run-c3'), opts(next, [dir], new FakeBackend()));
  assert.ok(r3.result === 'SESSION_ENDED' && r3.run.result === 'RUN_ENDED');
});

test('B2 readiness session: an unconfirmed deletion leaves the run recovery_required and blocks the next run', (t) => {
  const dir = privateDir(t);
  const backend = new FakeBackend({ delete: () => 'UNCONFIRMED' });
  const r = runSessionForTests(input('run-u1'), opts(dir, [], backend));
  assert.ok(r.result === 'SESSION_ENDED' && r.run.result === 'RUN_ENDED' && r.run.finalState === 'recovery_required');
  const next = privateDir(t);
  const r2 = runSessionForTests(input('run-u2'), opts(next, [dir], new FakeBackend()));
  assert.ok(r2.result === 'SESSION_ENDED' && r2.run.result === 'RUN_START_REFUSED' && r2.run.rule === 'prior_run_not_recovered');
  // A recovery whose deletion is still unconfirmed stays recovery_required (never a false DELETE_VERIFIED).
  const still = recoverSessionForTests({ dataDir: dir, repositoryRoot: REPO, backend: new FakeBackend({ delete: () => 'UNCONFIRMED' }) });
  assert.ok(still.result === 'RECOVERY_DONE' && 'finalState' in still.recovery && still.recovery.finalState === 'recovery_required');
  const ok = recoverSessionForTests({ dataDir: dir, repositoryRoot: REPO, backend: new FakeBackend() });
  assert.ok(ok.result === 'RECOVERY_DONE' && 'finalState' in ok.recovery && ok.recovery.finalState === 'cleaned');
});

test('B2 readiness session: unsafe or production-like directories are refused before anything is created', (t) => {
  const prod = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-production-like-')));
  fs.chmodSync(prod, 0o700);
  t.after(() => fs.rmSync(prod, { recursive: true, force: true }));
  assert.deepEqual(runSessionForTests(input('run-x'), opts(prod, [], new FakeBackend())), { result: 'SESSION_REFUSED', rule: 'run_ledger_production_private_ledger_write_not_authorized' });
  assert.deepEqual(fs.readdirSync(prod), []);
  assert.deepEqual(runSessionForTests(input('run-y'), opts(privateDir(t), [path.join(prod, 'missing')], new FakeBackend())), { result: 'SESSION_REFUSED', rule: 'prior_ledger_data_dir_missing' });
});
