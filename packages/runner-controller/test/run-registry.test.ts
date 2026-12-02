// B2 pre-smoke hardening WP3: the private run registry. Test roots in fresh OS temporary directories only; the
// production root is refused. Locks are never broken automatically.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { LedgerStoreRefused, PrivateRunRegistry, REGISTRY_AUDIT_RULES, breakStaleLedgerLock, breakStaleRegistryLock, replayLedgerText } from '../src/index.ts';
import { recoverRunForTests, startRunForTests } from '../src/testing/controller-for-tests.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { fakeRepo, newNonce, privateRoot, tempDir } from './support/hardening-fixtures.ts';
import { FakeBackend, FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const runtime = verifiedSyntheticRuntime();
const refusedWith = (rule: string) => (e: unknown) => e instanceof LedgerStoreRefused && e.rule === rule;

function setup(t: TestContext) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const open = () => PrivateRunRegistry.open({ root, repositoryRoot: repo });
  return { repo, root, open };
}

function runInto(store: Parameters<typeof startRunForTests>[1]['store'], runId: string, backend = new FakeBackend({}, store)) {
  return startRunForTests(
    { runId, runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
  );
}

const rules = (reg: PrivateRunRegistry) => reg.audit().map((p) => `${p.runId}:${p.rule}`);

test('WP3 registry: register before the directory, close with the ledger digest, audit clean afterwards', (t) => {
  const { root, open } = setup(t);
  const reg = open();
  assert.deepEqual(reg.audit(), []);
  const nonce = newNonce();
  const begun = reg.beginRun('run-1', nonce);
  assert.ok(begun.ok);
  assert.equal(reg.activeRunId, 'run-1');
  const report = runInto(begun.handle.store, 'run-1');
  assert.ok(report.result === 'RUN_ENDED' && report.finalState === 'cleaned');
  const closed = reg.closeRun(begun.handle);
  assert.deepEqual(closed, { finalState: 'cleaned', ledgerDigest: report.ledgerDigest });
  assert.equal(reg.activeRunId, undefined);
  assert.deepEqual(reg.audit(), []);
  assert.ok(reg.consumedNonces().has(nonce));
  // An empty run (nothing written) closes as NO_LEDGER_RECORDS.
  const empty = reg.beginRun('run-2', newNonce());
  assert.ok(empty.ok);
  assert.deepEqual(reg.closeRun(empty.handle), { finalState: 'cleaned', ledgerDigest: 'NO_LEDGER_RECORDS' });
  reg.close();
  const again = open();
  assert.deepEqual(again.audit(), []);
  assert.deepEqual(again.runs().map((r) => [r.runId, r.closed?.finalState]), [['run-1', 'cleaned'], ['run-2', 'cleaned']]);
  again.close();
  assert.deepEqual(fs.readdirSync(root).sort(), ['registry.jsonl', 'runs']);
});

test('WP3 registry: one session at a time; a crashed session lock is never broken automatically', (t) => {
  const { root, repo, open } = setup(t);
  const first = open();
  assert.throws(open, refusedWith('registry_locked'));
  // Crash: the session disappears without close(). The lock stays; only an operator with the exact token removes it.
  void first;
  assert.throws(open, refusedWith('registry_locked'));
  assert.throws(() => breakStaleRegistryLock({ root, repositoryRoot: repo, lockToken: 'wrong' }), refusedWith('lock_token_mismatch'));
  const token = fs.readFileSync(path.join(root, 'registry.lock'), 'utf8').trim();
  breakStaleRegistryLock({ root, repositoryRoot: repo, lockToken: token });
  const second = open();
  // The crashed session lost its lock: it can no longer act.
  assert.equal(first.isHeld(), false);
  assert.throws(() => first.beginRun('run-x', newNonce()), refusedWith('registry_lock_lost_or_taken'));
  assert.equal(second.isHeld(), true);
  second.close();
});

test('WP3 registry: orphan directory, missing directory, unexpected entry', (t) => {
  const { root, open } = setup(t);
  const reg = open();
  fs.mkdirSync(path.join(root, 'runs', 'orphan'), { mode: 0o700 });
  assert.deepEqual(rules(reg), ['orphan:orphan_run_directory']);
  const refused = reg.beginRun('run-1', newNonce());
  assert.deepEqual(refused, { ok: false, rules: ['orphan_run_directory'] });
  fs.rmSync(path.join(root, 'runs', 'orphan'), { recursive: true });
  const begun = reg.beginRun('run-1', newNonce());
  assert.ok(begun.ok);
  reg.closeRun(begun.handle);
  fs.rmSync(begun.handle.directory, { recursive: true });
  assert.deepEqual(rules(reg), ['run-1:registered_run_directory_missing']);
  fs.writeFileSync(path.join(root, 'notes.txt'), 'x');
  assert.ok(rules(reg).includes('-:unexpected_entry_in_root'));
  reg.close();
});

test('WP3 registry: an unclosed run (crash during the run) blocks; recovery after the operator broke the stale ledger lock', (t) => {
  const { root, repo, open } = setup(t);
  const reg = open();
  const begun = reg.beginRun('run-1', newNonce());
  assert.ok(begun.ok);
  // Crash after the VM was created: intent + created written, delete never happened.
  const backend = new FakeBackend({ crashAtCall: 2 }, begun.handle.store);
  assert.throws(() => runInto(begun.handle.store, 'run-1', backend));
  // The process "died": registry lock and run ledger lock stay.
  const token = fs.readFileSync(path.join(root, 'registry.lock'), 'utf8').trim();
  breakStaleRegistryLock({ root, repositoryRoot: repo, lockToken: token });
  const next = open();
  assert.deepEqual(rules(next), ['run-1:run_ledger_lock_present', 'run-1:run_needs_recovery', 'run-1:run_not_closed']);
  assert.deepEqual(next.beginRun('run-2', newNonce()), { ok: false, rules: ['run_ledger_lock_present', 'run_needs_recovery', 'run_not_closed'] });
  assert.deepEqual(next.openRunForRecovery('run-1'), { ok: false, rule: 'stale_run_ledger_lock' });
  const ledgerToken = fs.readFileSync(path.join(begun.handle.directory, 'run-ledger.lock'), 'utf8').trim();
  breakStaleLedgerLock({ dataDir: begun.handle.directory, repositoryRoot: repo, lockToken: ledgerToken });
  const rec = next.openRunForRecovery('run-1');
  assert.ok(rec.ok);
  const recovery = recoverRunForTests({ store: rec.handle.store, backend: new FakeBackend() });
  assert.ok(recovery.result !== 'LEDGER_UNTRUSTED');
  assert.equal(next.recordRecovery(rec.handle).finalState, 'cleaned');
  assert.deepEqual(next.audit(), []);
  assert.deepEqual(next.openRunForRecovery('run-1'), { ok: false, rule: 'run_already_closed_cleaned' });
  next.close();
});

test('WP3 registry: cleanup UNCONFIRMED closes recovery_required and blocks; never promoted to DELETE_VERIFIED', (t) => {
  const { open } = setup(t);
  const reg = open();
  const begun = reg.beginRun('run-1', newNonce());
  assert.ok(begun.ok);
  const report = runInto(begun.handle.store, 'run-1', new FakeBackend({ delete: () => 'UNCONFIRMED' }, begun.handle.store));
  assert.ok(report.result === 'RUN_ENDED' && report.finalState === 'recovery_required');
  assert.equal(reg.closeRun(begun.handle).finalState, 'recovery_required');
  assert.deepEqual(rules(reg), ['run-1:run_needs_recovery', 'run-1:run_closed_recovery_required']);
  // Recovery whose deletion is still unconfirmed stays recovery_required (no DELETE_VERIFIED).
  const rec = reg.openRunForRecovery('run-1');
  assert.ok(rec.ok);
  recoverRunForTests({ store: rec.handle.store, backend: new FakeBackend({ delete: () => 'UNCONFIRMED' }) });
  assert.equal(reg.recordRecovery(rec.handle).finalState, 'recovery_required');
  const view = replayLedgerText(fs.readFileSync(path.join(begun.handle.directory, 'run-ledger.jsonl'), 'utf8'));
  assert.ok(view.ok && !view.view.records.some((r) => r.kind === 'DELETE_VERIFIED'));
  assert.ok(rules(reg).includes('run-1:run_closed_recovery_required'));
  reg.close();
});

test('WP3 registry: the ledger must replay to the recorded digest (tampering or truncation detected)', (t) => {
  const { open } = setup(t);
  const reg = open();
  const begun = reg.beginRun('run-1', newNonce());
  assert.ok(begun.ok);
  runInto(begun.handle.store, 'run-1');
  reg.closeRun(begun.handle);
  const file = path.join(begun.handle.directory, 'run-ledger.jsonl');
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n');
  // Truncated to an earlier complete record: replayable, but not the closed digest.
  fs.writeFileSync(file, `${lines.slice(0, 3).join('\n')}\n`);
  assert.ok(rules(reg).includes('run-1:registry_ledger_mismatch'));
  fs.writeFileSync(file, text.replace('"TRIAL_VM"', '"TRIAL_VX"'));
  assert.deepEqual(rules(reg), ['run-1:run_ledger_unreadable_or_corrupt']);
  fs.writeFileSync(file, text);
  fs.chmodSync(file, 0o644);
  assert.deepEqual(rules(reg), ['run-1:run_ledger_unreadable_or_corrupt']);
  fs.chmodSync(file, 0o600);
  assert.deepEqual(reg.audit(), []);
  reg.close();
});

test('WP3 registry: run ids and nonces are never reused; one active run per session; only the active run is closed', (t) => {
  const { open } = setup(t);
  const reg = open();
  const nonce = newNonce();
  const a = reg.beginRun('run-1', nonce);
  assert.ok(a.ok);
  assert.deepEqual(reg.beginRun('run-2', newNonce()), { ok: false, rules: ['session_run_already_active'] });
  reg.closeRun(a.handle);
  assert.throws(() => reg.closeRun(a.handle), refusedWith('run_not_active_in_session'));
  assert.deepEqual(reg.beginRun('run-1', newNonce()), { ok: false, rules: ['run_id_reused'] });
  assert.deepEqual(reg.beginRun('run-2', nonce), { ok: false, rules: ['authorization_replayed'] });
  assert.deepEqual(reg.beginRun('../x', newNonce()), { ok: false, rules: ['run_id_invalid'] });
  assert.deepEqual(reg.beginRun('run-2', 'not-a-nonce'), { ok: false, rules: ['nonce_invalid'] });
  assert.throws(() => reg.recordRecovery(a.handle), refusedWith('run_not_recoverable'));
  reg.close();
  assert.throws(() => reg.audit(), refusedWith('registry_closed'));
});

test('WP3 registry: a corrupt registry is refused; a torn final line is repaired and the repair recorded', (t) => {
  const { root, open } = setup(t);
  const reg = open();
  const a = reg.beginRun('run-1', newNonce());
  assert.ok(a.ok);
  reg.closeRun(a.handle);
  reg.close();
  const file = path.join(root, 'registry.jsonl');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, `${text}{"data":{"runId":"run-2"`);
  const repaired = open();
  assert.deepEqual(repaired.audit(), []);
  repaired.close();
  const after = fs.readFileSync(file, 'utf8');
  assert.ok(after.startsWith(text) && after.includes('"TAIL_REPAIRED"') && after.endsWith('\n'));
  for (const [bad, rule] of [
    [text.replace('"run-1"', '"run-9"'), 'registry_digest_mismatch'],
    [text.split('\n').slice(1).join('\n'), 'registry_chain_broken'],
    ['{not json}\n', 'registry_line_not_json'],
    [`${text}${text.split('\n')[0]}\n`, 'registry_chain_broken'],
  ] as const) {
    fs.writeFileSync(file, bad);
    assert.throws(open, refusedWith(rule), rule);
    assert.equal(fs.existsSync(path.join(root, 'registry.lock')), false, 'a refused open leaves no lock');
  }
  fs.writeFileSync(file, after);
  fs.chmodSync(file, 0o644);
  assert.throws(open, refusedWith('registry_file_unsafe'));
});

test('WP3 registry: only a test root can be opened; unsafe roots are refused', (t) => {
  const { repo, root } = setup(t);
  const other = tempDir(t, 'phantom-rc-not-a-root-');
  assert.throws(() => PrivateRunRegistry.open({ root: other, repositoryRoot: repo }), refusedWith('production_private_ledger_write_not_authorized'));
  assert.throws(() => PrivateRunRegistry.open({ root: `${root}/`, repositoryRoot: repo }), refusedWith('root_not_normalized_absolute'));
  assert.throws(() => PrivateRunRegistry.open({ root: 'relative', repositoryRoot: repo }), refusedWith('root_not_normalized_absolute'));
  assert.throws(() => PrivateRunRegistry.open({ root, repositoryRoot: root }), refusedWith('root_overlaps_repository'));
  fs.chmodSync(root, 0o755);
  assert.throws(() => PrivateRunRegistry.open({ root, repositoryRoot: repo }), refusedWith('root_not_owner_only'));
  fs.chmodSync(root, 0o700);
  const link = path.join(fs.realpathSync(os.tmpdir()), `${path.basename(root)}-link`);
  fs.symlinkSync(root, link);
  t.after(() => fs.rmSync(link, { force: true }));
  assert.throws(() => PrivateRunRegistry.open({ root: link, repositoryRoot: repo }), refusedWith('root_not_plain_directory'));
  assert.throws(() => breakStaleRegistryLock({ root: other, repositoryRoot: repo, lockToken: 'x' }), refusedWith('production_private_ledger_write_not_authorized'));
  for (const r of REGISTRY_AUDIT_RULES) assert.match(r, /^[a-z_]+$/);
});

// B2 async boundary hardening WP7 (confirmed audit finding): a run closed as NO_LEDGER_RECORDS whose ledger file was
// removed used to pass the audit. The empty ledger file now exists from beginRun, and its absence is always refused.
test('WP7 registry: NO_LEDGER_RECORDS is accepted only with an existing empty ledger; missing / unreadable / malformed / truncated are distinguished', (t) => {
  const { open } = setup(t);
  const reg = open();
  const empty = reg.beginRun('run-empty', newNonce());
  assert.ok(empty.ok);
  const ledgerFile = path.join(empty.handle.directory, 'run-ledger.jsonl');
  assert.equal(fs.readFileSync(ledgerFile, 'utf8'), '', 'the empty ledger file exists from the start');
  assert.equal(fs.statSync(ledgerFile).mode & 0o777, 0o600);
  assert.deepEqual(reg.closeRun(empty.handle), { finalState: 'cleaned', ledgerDigest: 'NO_LEDGER_RECORDS' });
  assert.deepEqual(reg.audit(), []);
  // Ledger file missing (the finding): refused, also for a NO_LEDGER_RECORDS run.
  fs.rmSync(ledgerFile);
  assert.deepEqual(rules(reg), ['run-empty:run_ledger_missing']);
  // Unreadable (wrong mode) and malformed.
  fs.writeFileSync(ledgerFile, '', { mode: 0o644 });
  fs.chmodSync(ledgerFile, 0o644);
  assert.deepEqual(rules(reg), ['run-empty:run_ledger_unreadable_or_corrupt']);
  fs.chmodSync(ledgerFile, 0o600);
  assert.deepEqual(reg.audit(), []);
  fs.writeFileSync(ledgerFile, '{"not":"a ledger"}\n');
  assert.deepEqual(rules(reg), ['run-empty:run_ledger_unreadable_or_corrupt']);
  fs.writeFileSync(ledgerFile, '');
  // A run with records, truncated to a partial line, is corrupt; truncated to nothing is a mismatch with its digest.
  const full = reg.beginRun('run-full', newNonce());
  assert.ok(full.ok);
  runInto(full.handle.store, 'run-full');
  reg.closeRun(full.handle);
  const fullFile = path.join(full.handle.directory, 'run-ledger.jsonl');
  const text = fs.readFileSync(fullFile, 'utf8');
  fs.writeFileSync(fullFile, text.slice(0, text.length - 7));
  assert.ok(rules(reg).some((x) => x.startsWith('run-full:')));
  fs.writeFileSync(fullFile, '');
  assert.deepEqual(rules(reg), ['run-full:registry_ledger_mismatch'], 'an emptied ledger does not match its recorded digest');
  fs.writeFileSync(fullFile, text);
  assert.deepEqual(reg.audit(), []);
  // An unclosed run whose ledger file disappeared.
  const open2 = reg.beginRun('run-open', newNonce());
  assert.ok(open2.ok);
  assert.throws(() => {
    fs.rmSync(path.join(open2.handle.directory, 'run-ledger.jsonl'));
    reg.closeRun(open2.handle);
  }, refusedWith('run_ledger_missing_at_close'));
  reg.close();
});
