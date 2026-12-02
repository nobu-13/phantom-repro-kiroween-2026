// B2-P1c: the hardened private ledger store. Every directory here is a fresh mkdtemp directory under the real OS
// temporary directory (the only place the store may open in B2-P1c); the production directory is never written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  LEDGER_FILE_NAME,
  LEDGER_LOCK_FILE_NAME,
  LedgerIntegrityError,
  LedgerStoreRefused,
  PRIVATE_LEDGER_TEST_DIR_PREFIX,
  PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED,
  breakStaleLedgerLock,
  openPrivateLedgerStore,
  recoverRun,
  replayLedgerText,
  startRun,
} from '../src/index.ts';
import { recoverRunForTests, startRunForTests } from '../src/testing/controller-for-tests.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { FakeBackend, FakeCancellation, FakeClock, FakeCrash, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');

function privateDir(t: TestContext, prefix = PRIVATE_LEDGER_TEST_DIR_PREFIX, mode = 0o700): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  fs.chmodSync(dir, mode);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const refused = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof LedgerStoreRefused || e instanceof LedgerIntegrityError) return e.rule;
    throw e;
  }
  return 'NOT_REFUSED';
};
const open = (dataDir: string, maxBytes?: number) => openPrivateLedgerStore({ dataDir, repositoryRoot: REPO, ...(maxBytes === undefined ? {} : { maxBytes }) });

test('B2-P1c private store: owner-only files, durable append and read, exclusive lock released on close', (t) => {
  assert.equal(PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, false);
  const dir = privateDir(t);
  const store = open(dir);
  assert.equal(fs.statSync(path.join(dir, LEDGER_FILE_NAME)).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(dir, LEDGER_LOCK_FILE_NAME)).mode & 0o777, 0o600);
  store.append('{"a":1}\n');
  assert.equal(store.read(), '{"a":1}\n');
  assert.equal(refused(() => open(dir)), 'ledger_locked');
  store.close();
  assert.equal(fs.existsSync(path.join(dir, LEDGER_LOCK_FILE_NAME)), false);
  assert.equal(refused(() => store.read()), 'store_closed');
  assert.equal(refused(() => store.append('x\n')), 'store_closed');
  const again = open(dir);
  assert.equal(again.read(), '{"a":1}\n');
  again.close();
});

test('B2-P1c private store: capacity is checked before writing (nothing written) and the size is checked after', (t) => {
  const dir = privateDir(t);
  const store = open(dir, 20);
  store.append('0123456789\n');
  assert.equal(refused(() => store.append('0123456789\n')), 'ledger_capacity_exceeded');
  assert.equal(store.read(), '0123456789\n');
  store.close();
  // A file already above the limit is refused at open.
  fs.appendFileSync(path.join(dir, LEDGER_FILE_NAME), 'x'.repeat(30));
  assert.equal(refused(() => open(dir, 20)), 'ledger_file_too_large');
  assert.equal(refused(() => open(dir, 0)), 'max_bytes_invalid');
  assert.equal(refused(() => open(dir, 64 * 1024 * 1024)), 'max_bytes_invalid');
});

test('B2-P1c private store: a concurrent writer is excluded; a lost or taken lock stops every operation', (t) => {
  const dir = privateDir(t);
  const store = open(dir);
  fs.writeFileSync(path.join(dir, LEDGER_LOCK_FILE_NAME), 'someone-else\n', { mode: 0o600 });
  assert.equal(refused(() => store.append('x\n')), 'lock_taken_by_other_writer');
  fs.unlinkSync(path.join(dir, LEDGER_LOCK_FILE_NAME));
  assert.equal(refused(() => store.read()), 'lock_lost');
});

test('B2-P1c private store: refuses unsafe directories before creating anything', (t) => {
  assert.equal(refused(() => open('relative/dir')), 'data_dir_not_absolute');
  const dir = privateDir(t);
  assert.equal(refused(() => open(`${dir}/../${path.basename(dir)}`)), 'data_dir_not_normalized');
  assert.equal(refused(() => open(`${dir}/`)), 'data_dir_not_normalized');
  assert.equal(refused(() => open(path.join(dir, 'missing'))), 'data_dir_missing');
  // Group / other access.
  const loose = privateDir(t, PRIVATE_LEDGER_TEST_DIR_PREFIX, 0o755);
  assert.equal(refused(() => open(loose)), 'data_dir_not_owner_only');
  assert.deepEqual(fs.readdirSync(loose), []);
  // A symbolic link as the directory, and a symbolic link on the path.
  const link = path.join(fs.realpathSync(os.tmpdir()), `${PRIVATE_LEDGER_TEST_DIR_PREFIX}link-${path.basename(dir)}`);
  fs.symlinkSync(dir, link);
  t.after(() => fs.rmSync(link, { force: true }));
  assert.equal(refused(() => open(link)), 'data_dir_not_plain_directory');
  const parentLink = path.join(fs.realpathSync(os.tmpdir()), `phantom-rc-parentlink-${path.basename(dir)}`);
  fs.symlinkSync(fs.realpathSync(os.tmpdir()), parentLink);
  t.after(() => fs.rmSync(parentLink, { force: true }));
  assert.equal(refused(() => open(path.join(parentLink, path.basename(dir)))), 'data_dir_path_has_symlink');
  // Inside the repository, or containing it.
  assert.equal(refused(() => openPrivateLedgerStore({ dataDir: dir, repositoryRoot: path.dirname(dir) })), 'data_dir_overlaps_repository');
  assert.equal(refused(() => openPrivateLedgerStore({ dataDir: dir, repositoryRoot: dir })), 'data_dir_overlaps_repository');
  // Any directory that is not a dedicated test directory is the production location: refused in B2-P1c.
  const other = privateDir(t, 'phantom-rc-production-like-');
  assert.equal(refused(() => open(other)), 'production_private_ledger_write_not_authorized');
  assert.deepEqual(fs.readdirSync(other), []);
  const nested = path.join(dir, `${PRIVATE_LEDGER_TEST_DIR_PREFIX}nested`);
  fs.mkdirSync(nested, { mode: 0o700 });
  assert.equal(refused(() => open(nested)), 'production_private_ledger_write_not_authorized');
});

test('B2-P1c private store: unsafe ledger / lock files are refused and nothing is written through a link', (t) => {
  const dir = privateDir(t);
  const victim = path.join(privateDir(t, 'phantom-rc-victim-'), 'victim.txt');
  fs.writeFileSync(victim, 'unchanged');
  fs.symlinkSync(victim, path.join(dir, LEDGER_FILE_NAME));
  assert.equal(refused(() => open(dir)), 'ledger_file_not_regular');
  assert.equal(fs.readFileSync(victim, 'utf8'), 'unchanged');
  assert.equal(fs.existsSync(path.join(dir, LEDGER_LOCK_FILE_NAME)), false);
  const loose = privateDir(t);
  fs.writeFileSync(path.join(loose, LEDGER_FILE_NAME), '', { mode: 0o644 });
  fs.chmodSync(path.join(loose, LEDGER_FILE_NAME), 0o644);
  assert.equal(refused(() => open(loose)), 'ledger_file_not_owner_only');
  const lockLink = privateDir(t);
  fs.symlinkSync(victim, path.join(lockLink, LEDGER_LOCK_FILE_NAME));
  assert.equal(refused(() => open(lockLink)), 'ledger_locked');
  assert.equal(fs.readFileSync(victim, 'utf8'), 'unchanged');
});

const runtime = verifiedSyntheticRuntime();
const input = (runId: string) => ({ runId, runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification });

test('B2-P1c crash with the private store: the stale lock blocks every writer until an operator breaks it with the exact token; recovery then closes the run', (t) => {
  const dir = privateDir(t);
  const store = open(dir);
  const backend = new FakeBackend({ crashAtCall: 6 }, store);
  assert.throws(() => startRunForTests(input('run-p1'), { store, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin }), FakeCrash);
  // The crashed writer never closed: the lock stays and nothing can reopen the ledger.
  assert.equal(refused(() => open(dir)), 'ledger_locked');
  const token = fs.readFileSync(path.join(dir, LEDGER_LOCK_FILE_NAME), 'utf8').trim();
  assert.equal(refused(() => breakStaleLedgerLock({ dataDir: dir, repositoryRoot: REPO, lockToken: 'guess' })), 'lock_token_mismatch');
  breakStaleLedgerLock({ dataDir: dir, repositoryRoot: REPO, lockToken: token });
  const reopened = open(dir);
  // Production entry: a run is refused while the earlier ledger is not recovered.
  const next = open(privateDir(t));
  // B2 OS binding safety closure: the production entry is closed to direct calls (sync retired); the Controller core
  // still refuses a run while the earlier ledger is not recovered (test entry).
  assert.deepEqual(startRun(input('run-p2'), { store: next, priorLedgers: [reopened], backend: new FakeBackend(), clock: new FakeClock(), cancellation: new FakeCancellation() }), { result: 'RUN_START_REFUSED', rule: 'sync_execution_path_retired' });
  const refusedRun = startRunForTests(input('run-p2'), { store: next, priorLedgers: [reopened], backend: new FakeBackend(), clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin });
  assert.deepEqual(refusedRun, { result: 'RUN_START_REFUSED', rule: 'prior_run_not_recovered' });
  // The crashed writer's store object can no longer touch the ledger: the lock now belongs to the new writer.
  assert.equal(refused(() => store.read()), 'lock_taken_by_other_writer');
  assert.equal(refused(() => store.append('x\n')), 'lock_taken_by_other_writer');
  // Restarted backend (same simulated VMs) observing the reopened store.
  const restarted = new FakeBackend({}, reopened);
  for (const vm of backend.live) restarted.live.add(vm);
  const leftover = restarted.live.size;
  // Production recovery with a caller's backend is refused (no permit) and touches nothing; the test entry recovers.
  assert.deepEqual(recoverRun({ store: reopened, backend: restarted }), { result: 'RECOVERY_REFUSED', rule: 'recovery_permit_required' });
  assert.equal(restarted.calls.length, 0);
  const r = recoverRunForTests({ store: reopened, backend: restarted });
  assert.ok('finalState' in r && r.finalState === 'cleaned', JSON.stringify(r));
  assert.ok(leftover > 0);
  assert.equal(restarted.live.size, 0);
  assert.deepEqual(restarted.violations, []);
  reopened.close();
  next.close();
});

test('B2-P1c private store: torn tail and corrupted chain on disk', (t) => {
  const dir = privateDir(t);
  const store = open(dir);
  const backend = new FakeBackend({ crashAtCall: 2 }, store);
  assert.throws(() => startRunForTests(input('run-t1'), { store, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin }), FakeCrash);
  fs.appendFileSync(path.join(dir, LEDGER_FILE_NAME), '{"data":{');
  const r = recoverRunForTests({ store, backend });
  assert.ok('finalState' in r && r.finalState === 'cleaned');
  const replay = replayLedgerText(store.read());
  assert.ok(replay.ok && replay.tailPartialBytes === 0 && replay.view.records.some((x) => x.kind === 'TAIL_REPAIRED'));
  store.close();
  const dir2 = privateDir(t);
  const s2 = open(dir2);
  const b2 = new FakeBackend({ crashAtCall: 2 }, s2);
  assert.throws(() => startRunForTests(input('run-t2'), { store: s2, priorLedgers: [], backend: b2, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin }), FakeCrash);
  const file = path.join(dir2, LEDGER_FILE_NAME);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"TRIAL_VM"', '"TRIAL_VX"'));
  const before = fs.readFileSync(file, 'utf8');
  const untouched = new FakeBackend();
  assert.deepEqual(recoverRunForTests({ store: s2, backend: untouched }), { result: 'LEDGER_UNTRUSTED', rule: 'digest_mismatch' });
  assert.equal(untouched.calls.length, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  s2.close();
});
