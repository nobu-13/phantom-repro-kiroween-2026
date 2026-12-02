// Stage 2B WP6-1d-B (HD-0003, DT12 and the writing parts of DT6 / DT7 / DT9-DT11): the legitimate open of
// PrivateRunRegistry, PrivateLedgerStore and DurableOwnershipJournal, lock ownership, descriptor ownership and the
// production-root refusal, with the construction tokens in place. Writes only into fresh OS temporary directories from
// the hardening fixtures (a test private root, a test repository and one plain directory). Nothing touches a VM, Lima,
// the network or a guest; no production root is opened or written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { LedgerStoreRefused } from '../src/ledger-store.ts';
import { assessMeasuredEvidence } from '../src/measured-evidence.ts';
import { DurableOwnershipJournal, OWNERSHIP_JOURNAL_FILE_NAME } from '../src/ownership-journal.ts';
import { PrivateLedgerStore } from '../src/private-ledger-store.ts';
import { PrivateRunRegistry, REGISTRY_LOCK_FILE_NAME } from '../src/run-registry.ts';
import { privateRoot, tempDir } from './support/hardening-fixtures.ts';

type Ctor = new (...args: unknown[]) => object;
const NONCE = 'c'.repeat(32);
const refusedWith = (rule: string) => (e: unknown) => e instanceof LedgerStoreRefused && e.rule === rule;

function setup(t: TestContext) {
  const root = privateRoot(t);
  const repo = tempDir(t, 'phantom-rc-io-repo-');
  return { root, repo };
}

test('WP6-1d-B DT9 the legitimate opens still work: registry, run ledger store and ownership journal; close releases the lock and the descriptor', (t) => {
  const { root, repo } = setup(t);
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  assert.ok(reg instanceof PrivateRunRegistry && reg.isHeld());
  const begun = reg.beginRun('io-run-1', NONCE);
  assert.ok(begun.ok, JSON.stringify(begun));
  if (!begun.ok) return;
  const { handle } = begun;
  assert.ok(handle.store instanceof PrivateLedgerStore && handle.store.isHeld());
  assert.ok(handle.journal instanceof DurableOwnershipJournal && handle.journal.open && !handle.journal.broken);
  assert.ok(reg.consumedNonces().has(NONCE));
  assert.deepEqual(reg.closeRun(handle), { finalState: 'cleaned', ledgerDigest: 'NO_LEDGER_RECORDS' });
  assert.equal(handle.journal.open, false, 'closeRun closed the journal descriptor');
  assert.equal(handle.store.isHeld(), false, 'closeRun released the run ledger lock');
  reg.close();
  assert.equal(fs.existsSync(path.join(root, REGISTRY_LOCK_FILE_NAME)), false, 'close released the registry lock');
  // A new session can open again (nothing left behind by the token change).
  const again = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  assert.deepEqual(again.audit(), []);
  again.close();
});

test('WP6-1d-B DT10 the production-root refusal is unchanged and leaves the directory untouched', (t) => {
  const { repo } = setup(t);
  // A plain owner-only directory that is not a test root (no test prefix).
  const other = tempDir(t, 'phantom-rc-io-not-a-test-root-');
  assert.throws(() => PrivateRunRegistry.open({ root: other, repositoryRoot: repo }), refusedWith('production_private_ledger_write_not_authorized'));
  assert.throws(() => PrivateLedgerStore.open({ dataDir: other, repositoryRoot: repo }), refusedWith('production_private_ledger_write_not_authorized'));
  assert.deepEqual(fs.readdirSync(other), [], 'no lock, registry or ledger file was created');
});

test('WP6-1d-B DT11 lock ownership: a second session is refused, the lock token is the open\'s own, and a refused direct construction cannot release it', (t) => {
  const { root, repo } = setup(t);
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => reg.close());
  assert.throws(() => PrivateRunRegistry.open({ root, repositoryRoot: repo }), refusedWith('registry_locked'));
  const lockText = fs.readFileSync(path.join(root, REGISTRY_LOCK_FILE_NAME), 'utf8');
  assert.match(lockText, /^[0-9a-f-]{36}\n$/, 'the lock holds the open\'s random token');
  // Even knowing the real lock token, a caller cannot construct a registry instance that would pass #assertHeld.
  const token = lockText.trim();
  assert.throws(() => new (PrivateRunRegistry as unknown as Ctor)(Symbol('private-run-registry'), root, repo, token), /private_run_registry_constructed_outside_open/);
  assert.throws(() => new (PrivateRunRegistry as unknown as Ctor)(root, repo, token), /private_run_registry_constructed_outside_open/);
  assert.ok(reg.isHeld(), 'the real session still holds the lock');
  assert.equal(fs.readFileSync(path.join(root, REGISTRY_LOCK_FILE_NAME), 'utf8'), lockText);
  // The same for the run ledger store of a begun run.
  const begun = reg.beginRun('io-run-2', 'd'.repeat(32));
  assert.ok(begun.ok);
  if (!begun.ok) return;
  const ledgerLock = path.join(begun.handle.directory, 'run-ledger.lock');
  const ledgerToken = fs.readFileSync(ledgerLock, 'utf8').trim();
  assert.throws(() => new (PrivateLedgerStore as unknown as Ctor)(Symbol(), begun.handle.directory, 1024, ledgerToken), /private_ledger_store_constructed_outside_open/);
  assert.throws(() => PrivateLedgerStore.open({ dataDir: begun.handle.directory, repositoryRoot: repo }), refusedWith('ledger_locked'));
  assert.ok(begun.handle.store.isHeld());
  reg.closeRun(begun.handle);
});

test('WP6-1d-B DT6 / DT7 Proxies of legitimately opened instances are not held and are not durable private evidence', (t) => {
  const { root, repo } = setup(t);
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => reg.close());
  const regProxy = new Proxy(reg, {});
  assert.equal(regProxy.isHeld(), false);
  assert.throws(() => regProxy.consumedNonces(), TypeError);
  const begun = reg.beginRun('io-run-3', 'e'.repeat(32));
  assert.ok(begun.ok);
  if (!begun.ok) return;
  const storeProxy = new Proxy(begun.handle.store, {});
  assert.equal(storeProxy.isHeld(), false);
  const m = assessMeasuredEvidence({ store: storeProxy } as never);
  assert.ok(m.status === 'NOT_VERIFIED' && m.missing.includes('durable_private_ledger'));
  reg.closeRun(begun.handle);
});

test('WP6-1d-B DT12 descriptor ownership: a descriptor passed to a refused journal construction stays the caller\'s; the journal never touches it', (t) => {
  const dir = tempDir(t, 'phantom-rc-io-journal-');
  const file = path.join(dir, OWNERSHIP_JOURNAL_FILE_NAME);
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_APPEND, 0o600);
  let closed = false;
  t.after(() => { if (!closed) fs.closeSync(fd); });
  const st = fs.fstatSync(fd, { bigint: true });
  const replay = { ok: true, bytes: 0, count: 0, last: '', unresolved: [] };
  for (const token of [undefined, Symbol(), Symbol('durable-ownership-journal'), Symbol.for('durable-ownership-journal')])
    assert.throws(() => new (DurableOwnershipJournal as unknown as Ctor)(token, file, 'io-run-4', fd, st, replay, undefined), /durable_ownership_journal_constructed_outside_open/);
  assert.throws(() => new (DurableOwnershipJournal as unknown as Ctor)(file, 'io-run-4', fd, st, replay, undefined), /durable_ownership_journal_constructed_outside_open/);
  // The caller still owns the descriptor: it can write and close it (no EBADF), and nothing else was written.
  fs.writeSync(fd, 'caller-bytes\n');
  fs.closeSync(fd);
  closed = true;
  assert.equal(fs.readFileSync(file, 'utf8'), 'caller-bytes\n');
});
