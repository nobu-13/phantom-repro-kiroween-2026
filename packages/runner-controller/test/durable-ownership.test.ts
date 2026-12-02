// B2 durable ownership final safety (Authorization TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY): asynchronous
// ownership watchers (WP1), the durable ownership journal and its crash recovery audit (WP2), concurrent ownership
// reservation (WP4) and their recovery integration (WP5). Fake primitives, a virtual timer and fresh OS temporary
// directories only: nothing is started, no signal is delivered, no production directory is written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  LedgerStoreRefused,
  PrivateRunRegistry,
  ProcessOwnershipRegistry,
  STOP_POLICY,
  classifyAsyncReport,
  superviseProcessAsync,
  type AsyncProcessPrimitive,
  type ExecutionTimer,
  type OwnershipJournal,
  type OwnershipJournalEntry,
  type OwnershipJournalEvent,
  type ProcessRunSpec,
} from '../src/index.ts';
import { canonicalJson } from '../src/canonical-digest.ts';
import { DurableOwnershipJournal, OWNERSHIP_JOURNAL_FILE_NAME, replayOwnershipJournal } from '../src/ownership-journal.ts';
import {
  bindingProvenanceOf,
  bindingTraceOf,
  createHs01ProcessPrimitive,
  HS01_ROOT_PREFIX,
  issueHs01IntentCapability,
  prepareHs01RealPrimitive,
  type ChildLike,
  type Hs01OsOperations,
  type StartChildOptions,
} from '../src/os-process-binding.ts';
import { FakeAsyncPrimitive, VirtualWorld, type FakeProcBehaviour } from './support/async-fakes.ts';
import { fakeRepo, newNonce, privateRoot, tempDir } from './support/hardening-fixtures.ts';

const SPEC: ProcessRunSpec = Object.freeze({
  file: '/opt/phantom/tools/lima-2.2.1/bin/limactl',
  args: ['list', '--json'],
  env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', SECRET_LIKE: 'never-journaled' },
  shell: false,
  stdin: 'ignore',
  timeoutMs: 1000,
  graceMs: STOP_POLICY.graceMs,
  killReapBoundMs: STOP_POLICY.killReapBoundMs,
  maxStdoutBytes: 16,
  maxStderrBytes: 16,
});
const POLICY = { startTimeoutMs: 300, lateStartBoundMs: 400, groupSettleMs: 200, groupProbeAttempts: 3 };

const flush = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise<void>((r) => setImmediate(r));
};
function noUnhandled(t: TestContext): unknown[] {
  const seen: unknown[] = [];
  const on = (e: unknown) => seen.push(e);
  process.on('unhandledRejection', on);
  t.after(() => process.off('unhandledRejection', on));
  return seen;
}
// A timer that starts throwing once armed (after the supervisor returned).
function flakyTimer(world: VirtualWorld) {
  const state = { armed: false };
  const timer: ExecutionTimer = {
    now: () => world.now(),
    until: (d: number) => {
      if (state.armed) throw new Error('timer exploded');
      return world.until(d);
    },
  };
  return { timer, state };
}
class MemoryJournal implements OwnershipJournal {
  readonly durable: boolean;
  readonly entries: OwnershipJournalEntry[] = [];
  readonly log: string[];
  failOn: OwnershipJournalEvent | undefined;
  constructor(log: string[] = [], durable = true) {
    this.log = log;
    this.durable = durable;
  }
  append(e: OwnershipJournalEntry): boolean {
    if (this.failOn === e.event) return false;
    this.entries.push(e);
    this.log.push(`journal:${e.event}`);
    return true;
  }
}
function primitiveWith(world: VirtualWorld, b: FakeProcBehaviour, log?: string[]) {
  const p = new FakeAsyncPrimitive(world);
  p.behaviour = () => b;
  if (log === undefined) return { p, prim: p as AsyncProcessPrimitive };
  const prim: AsyncProcessPrimitive = {
    requestStart: (spec) => {
      log.push('requestStart');
      return p.requestStart(spec);
    },
  };
  return { p, prim };
}

// --- WP1 ---------------------------------------------------------------------------------------------------------
test('WP1 unreaped child: the exit arrives after the supervisor returned and the timer then fails -> OWNERSHIP_WATCH_FAILED, never unhandled', async (t) => {
  const unhandled = noUnhandled(t);
  const world = new VirtualWorld();
  const { timer, state } = flakyTimer(world);
  // TERM and KILL ignored: not reaped in time. The child dies at 50 s; its group survives the exit for a while.
  const { p } = primitiveWith(world, { exitAfterMs: 50_000, groupSurvives: 1000 });
  const ownership = new ProcessOwnershipRegistry();
  const run = await world.run(superviseProcessAsync(p, timer, SPEC, undefined, { policy: POLICY, ownership }));
  assert.equal(classifyAsyncReport(SPEC, run).reason, 'REAP_UNCONFIRMED');
  state.armed = true;
  await world.run(world.until(world.now() + 60_000).fired);
  await flush();
  const rec = ownership.unresolved()[0];
  assert.ok(rec !== undefined && rec.states.includes('REAP_CONFIRMED') && rec.states.includes('OWNERSHIP_WATCH_FAILED') && !rec.resolved, JSON.stringify(rec));
  assert.notEqual(rec.slot, 'RESOLVED');
  assert.deepEqual(unhandled, []);
});

test('WP1 unreaped child: an exit promise that rejects, a delayed exit and a malformed handle are recorded, never unhandled', async (t) => {
  const unhandled = noUnhandled(t);
  // Delayed exit (noticed after the reap bound): completes the record later, resolution only when all is confirmed.
  {
    const world = new VirtualWorld();
    const { p } = primitiveWith(world, { exitAfterMs: 5, exitNoticeDelayMs: 30_000 });
    const ownership = new ProcessOwnershipRegistry();
    await world.run(superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }));
    await world.run(world.until(world.now() + 60_000).fired);
    await flush();
    const rec = ownership.all()[0];
    assert.ok(rec !== undefined && rec.resolved && rec.slot === 'RESOLVED' && rec.states.at(-1) === 'RESOLVED', JSON.stringify(rec));
  }
  // An exit promise that rejects: unknown, never resolved.
  {
    const world = new VirtualWorld();
    const handle = {
      exited: Promise.reject(new Error('exit lost')),
      token: {},
      signalGroup: () => 'SENT' as const,
      probeGroup: () => 'UNKNOWN' as const,
      output: () => ({ stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false }),
      release: () => 'OBSERVER_RETAINED' as const,
    };
    handle.exited.catch(() => undefined);
    const prim: AsyncProcessPrimitive = { requestStart: () => ({ outcome: Promise.resolve({ kind: 'STARTED' as const, handle }) }) };
    const ownership = new ProcessOwnershipRegistry();
    const run = await world.run(superviseProcessAsync(prim, world, SPEC, undefined, { policy: POLICY, ownership }));
    assert.equal(run.childState, 'UNKNOWN');
    await flush();
    assert.equal(ownership.unresolved().length, 1);
  }
  // A malformed handle after a late start: the watcher fails closed.
  {
    const world = new VirtualWorld();
    let settle: (v: unknown) => void = () => undefined;
    const prim = { requestStart: () => ({ outcome: new Promise((r) => (settle = r)) }) } as unknown as AsyncProcessPrimitive;
    const ownership = new ProcessOwnershipRegistry();
    await world.run(superviseProcessAsync(prim, world, SPEC, undefined, { policy: POLICY, ownership }));
    settle({ kind: 'STARTED', handle: {} });
    await flush();
    const rec = ownership.unresolved()[0];
    assert.ok(rec !== undefined && rec.states.includes('OWNERSHIP_WATCH_FAILED'), JSON.stringify(rec));
  }
  // A malformed handle in time: the supervision itself rejects (the transport reports ADAPTER_THREW); the slot stays.
  {
    const world = new VirtualWorld();
    const prim = { requestStart: () => ({ outcome: Promise.resolve({ kind: 'STARTED', handle: {} }) }) } as unknown as AsyncProcessPrimitive;
    const ownership = new ProcessOwnershipRegistry();
    await assert.rejects(world.run(superviseProcessAsync(prim, world, SPEC, undefined, { policy: POLICY, ownership })));
    assert.equal(ownership.unresolved()[0]?.slot, 'START_CONFIRMED', 'a slot of an unknown child is never released');
  }
  assert.deepEqual(unhandled, []);
});

// --- WP4 ---------------------------------------------------------------------------------------------------------
test('WP4 concurrent starts: the slot is reserved before the start; the bound holds while starts are still pending', async () => {
  const world = new VirtualWorld();
  const { p } = primitiveWith(world, { startDelayMs: 100, exitAfterMs: 5 });
  const ownership = new ProcessOwnershipRegistry(2);
  const runs = await world.run(Promise.all([0, 1, 2].map(() => superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }))));
  assert.equal(p.specs.length, 2, 'only two starts were requested');
  assert.equal(runs.filter((r) => r.trace.includes('START_REFUSED_UNRESOLVED_OWNERSHIP')).length, 1);
  assert.deepEqual(ownership.unresolved(), [], 'confirmed resolutions release their slots');
  // Afterwards a new start can reserve again.
  const again = await world.run(superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }));
  assert.ok(again.trace.includes('HANDLE_RELEASED'));
  assert.equal(p.specs.length, 3);
});

test('WP4 slots of unknown ownership are never released automatically; the bound refuses further starts', async () => {
  const world = new VirtualWorld();
  const { p } = primitiveWith(world, { startNever: true });
  const ownership = new ProcessOwnershipRegistry(2);
  await world.run(Promise.all([0, 1].map(() => superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }))));
  await world.run(world.until(world.now() + 100_000).fired);
  assert.deepEqual(ownership.unresolved().map((r) => r.slot), ['OWNERSHIP_UNCONFIRMED', 'OWNERSHIP_UNCONFIRMED']);
  assert.equal(ownership.pruneResolved(), 0);
  const refused = await world.run(superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }));
  assert.ok(refused.trace.includes('START_REFUSED_UNRESOLVED_OWNERSHIP'));
  assert.equal(p.specs.length, 2);
});

// --- WP2: journal order and failures -------------------------------------------------------------------------------
test('WP2 the START_INTENT is durable before the start is requested; a failed intent requests no start', async () => {
  const world = new VirtualWorld();
  const log: string[] = [];
  const { prim } = primitiveWith(world, { exitAfterMs: 5, exit: { code: 0 } }, log);
  const journal = new MemoryJournal(log);
  const ownership = new ProcessOwnershipRegistry();
  assert.equal(ownership.attachJournal(journal), true);
  assert.equal(ownership.attachJournal(new MemoryJournal()), false, 'attached once');
  assert.equal(ownership.durable, true);
  await world.run(superviseProcessAsync(prim, world, SPEC, undefined, { policy: POLICY, ownership }));
  assert.deepEqual(log, ['journal:START_INTENT', 'requestStart', 'journal:START_CONFIRMED', 'journal:REAP_CONFIRMED', 'journal:GROUP_GONE', 'journal:HANDLE_RELEASED', 'journal:RESOLVED']);
  assert.equal(journal.entries[0]?.command, `${SPEC.file} ${SPEC.args.join(' ')}`);
  assert.ok(!JSON.stringify(journal.entries).includes('never-journaled'), 'the environment is never journaled');
  // The intent cannot be written: no start, no slot left.
  const log2: string[] = [];
  const { prim: prim2 } = primitiveWith(world, { exitAfterMs: 5 }, log2);
  const failing = new MemoryJournal(log2);
  failing.failOn = 'START_INTENT';
  const own2 = new ProcessOwnershipRegistry();
  own2.attachJournal(failing);
  const r2 = await world.run(superviseProcessAsync(prim2, world, SPEC, undefined, { policy: POLICY, ownership: own2 }));
  assert.ok(r2.trace.includes('START_REFUSED_JOURNAL_UNAVAILABLE'));
  assert.deepEqual(log2, []);
  assert.deepEqual(own2.all(), []);
});

test('WP2 a journal failure after the start keeps the ownership unresolved for good (no resolution without a durable RESOLVED)', async () => {
  for (const failOn of ['REAP_CONFIRMED', 'RESOLVED'] as const) {
    const world = new VirtualWorld();
    const { p } = primitiveWith(world, { exitAfterMs: 5, exit: { code: 0 } });
    const journal = new MemoryJournal();
    journal.failOn = failOn;
    const ownership = new ProcessOwnershipRegistry();
    ownership.attachJournal(journal);
    const run = await world.run(superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }));
    assert.ok(run.trace.includes('OWNERSHIP_RECORDED'), failOn);
    const rec = ownership.unresolved()[0];
    assert.ok(rec !== undefined && rec.states.includes('OWNERSHIP_JOURNAL_FAILED') && !rec.resolved, failOn);
    assert.ok(!journal.entries.some((e) => e.event === 'RESOLVED'), failOn);
  }
});

// --- WP2: durable journal, crash points and the recovery audit ------------------------------------------------------
function registryWorld(t: TestContext) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const open = () => PrivateRunRegistry.open({ root, repositoryRoot: repo });
  return { repo, root, open };
}
// Stops writing after `stop` (inclusive): the disk then looks exactly like a Controller crash right after that entry.
class CrashAfter implements OwnershipJournal {
  readonly durable = true;
  readonly inner: DurableOwnershipJournal;
  readonly stop: OwnershipJournalEvent;
  crashed = false;
  constructor(inner: DurableOwnershipJournal, stop: OwnershipJournalEvent) {
    this.inner = inner;
    this.stop = stop;
  }
  append(e: OwnershipJournalEntry): boolean {
    if (this.crashed) return false;
    const ok = this.inner.append(e);
    if (e.event === this.stop) this.crashed = true;
    return ok;
  }
}
const journalPath = (root: string, runId: string) => path.join(root, 'runs', runId, OWNERSHIP_JOURNAL_FILE_NAME);

test('WP2 crash points: after intent / start / termination request / reap / release the next Controller reconstructs the unresolved ownership and refuses', async (t) => {
  const cases: readonly [OwnershipJournalEvent, FakeProcBehaviour, readonly OwnershipJournalEvent[]][] = [
    ['START_INTENT', { startNever: true }, ['START_INTENT']],
    ['START_CONFIRMED', { exitAfterMs: 5 }, ['START_INTENT', 'START_CONFIRMED']],
    ['TERMINATION_REQUESTED', { termExitAfterMs: 50 }, ['START_INTENT', 'START_CONFIRMED', 'TERMINATION_REQUESTED']],
    ['REAP_CONFIRMED', { exitAfterMs: 5 }, ['START_INTENT', 'START_CONFIRMED', 'REAP_CONFIRMED']],
    ['HANDLE_RELEASED', { exitAfterMs: 5 }, ['START_INTENT', 'START_CONFIRMED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED']],
  ];
  for (const [stop, behaviour, events] of cases) {
    const w = registryWorld(t);
    const reg = w.open();
    const runId = `crash-${stop.toLowerCase()}`;
    const begun = reg.beginRun(runId, newNonce());
    assert.ok(begun.ok);
    const world = new VirtualWorld();
    const { p } = primitiveWith(world, behaviour);
    const ownership = new ProcessOwnershipRegistry();
    ownership.attachJournal(new CrashAfter(begun.handle.journal, stop));
    await world.run(superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }));
    // The run cannot be closed by this Controller either.
    assert.throws(() => reg.closeRun(begun.handle), (e: unknown) => e instanceof LedgerStoreRefused && e.rule === 'process_ownership_unresolved', stop);
    reg.close(); // "crash": the run stays unclosed, its ledger lock stays
    const next = w.open();
    const problems = next.audit().map((x) => `${x.runId}:${x.rule}`);
    assert.ok(problems.includes(`${runId}:ownership_unresolved`) && problems.includes(`${runId}:run_not_closed`), `${stop}: ${problems.join(',')}`);
    const recon = next.unresolvedOwnership(runId);
    assert.ok(recon.ok, stop);
    assert.equal(recon.unresolved.length, 1, stop);
    assert.deepEqual(recon.unresolved[0]?.events, events, stop);
    assert.equal(recon.unresolved[0]?.command, `${SPEC.file} ${SPEC.args.join(' ')}`);
    const nb = next.beginRun(`${runId}-next`, newNonce());
    assert.ok(!nb.ok && nb.rules.includes('ownership_unresolved'), stop);
    next.close();
  }
});

test('WP2 a crash before the intent leaves no ownership; a clean run closes with a fully resolved journal', async (t) => {
  const w = registryWorld(t);
  const reg = w.open();
  const begun = reg.beginRun('clean-run', newNonce());
  assert.ok(begun.ok);
  const world = new VirtualWorld();
  const { p } = primitiveWith(world, { exitAfterMs: 5, exit: { code: 0 } });
  const ownership = new ProcessOwnershipRegistry();
  ownership.attachJournal(begun.handle.journal);
  await world.run(superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }));
  const replay = replayOwnershipJournal(fs.readFileSync(journalPath(w.root, 'clean-run'), 'utf8'), 'clean-run');
  assert.ok(replay.ok && replay.records.length === 1 && replay.unresolved.length === 0 && replay.count === 6);
  assert.deepEqual(reg.closeRun(begun.handle), { finalState: 'cleaned', ledgerDigest: 'NO_LEDGER_RECORDS' });
  // Crash before the intent: the intent append fails before anything is written -> nothing started, nothing owned.
  const b2 = reg.beginRun('crash-before-intent', newNonce());
  assert.ok(b2.ok);
  const failing = DurableOwnershipJournal.open({
    directory: path.join(w.root, 'runs', 'crash-before-intent'),
    runId: 'crash-before-intent',
    uid: fs.statSync(w.root).uid,
    fault: (step) => {
      if (step === 'append_write') throw new Error('crash');
    },
  });
  const own2 = new ProcessOwnershipRegistry();
  own2.attachJournal(failing);
  const { p: p2 } = primitiveWith(world, { exitAfterMs: 5 });
  const r2 = await world.run(superviseProcessAsync(p2, world, SPEC, undefined, { policy: POLICY, ownership: own2 }));
  assert.ok(r2.trace.includes('START_REFUSED_JOURNAL_UNAVAILABLE'));
  assert.equal(p2.specs.length, 0);
  assert.equal(fs.readFileSync(journalPath(w.root, 'crash-before-intent'), 'utf8'), '');
  reg.close();
  const next = w.open();
  const rules = next.audit().filter((x) => x.runId === 'crash-before-intent').map((x) => x.rule);
  assert.ok(rules.includes('run_not_closed') && !rules.includes('ownership_unresolved'), rules.join(','));
  next.close();
});

// A forged but internally consistent journal line (the chain is recomputed): used to test the semantic checks.
function forge(lines: readonly Record<string, unknown>[], runId: string): string {
  let prev = 'GENESIS';
  let out = '';
  lines.forEach((l, seq) => {
    const base = { v: 'ownership-journal/v1', seq, runId, session: '0123456789abcdef', recordId: 1, attempt: 1, ...l, prev };
    const digest = `sha256:${createHashHex(canonicalJson(base) as string)}`;
    out += `${canonicalJson({ ...base, digest }) as string}\n`;
    prev = digest;
  });
  return out;
}
import { createHash } from 'node:crypto';
const createHashHex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

test('WP2 journal defects fail closed: torn tail, tampered line, another run, RESOLVED without evidence, missing / unsafe file', (t) => {
  const runId = 'journal-defects';
  const intent = { event: 'START_INTENT', command: 'limactl list' };
  assert.equal(replayOwnershipJournal('', runId).ok, true);
  const good = forge([intent, { event: 'NO_CHILD_CONFIRMED' }, { event: 'RESOLVED' }], runId);
  const ok = replayOwnershipJournal(good, runId);
  assert.ok(ok.ok && ok.unresolved.length === 0);
  const rule = (text: string) => {
    const r = replayOwnershipJournal(text, runId);
    return r.ok ? `OK:${r.unresolved.length}` : r.rule;
  };
  assert.equal(rule(good.slice(0, -10)), 'ownership_journal_incomplete', 'torn final line (write interrupted)');
  assert.equal(rule(good.replace('NO_CHILD_CONFIRMED', 'REAP_CONFIRMED')), 'ownership_journal_corrupt', 'tampered');
  assert.equal(rule(forge([intent, { event: 'RESOLVED' }], runId)), 'ownership_journal_inconsistent', 'a self-declared resolution');
  assert.equal(rule(forge([intent, { event: 'START_CONFIRMED' }, { event: 'REAP_CONFIRMED' }, { event: 'GROUP_UNCONFIRMED' }, { event: 'HANDLE_RELEASED' }, { event: 'RESOLVED' }], runId)), 'ownership_journal_inconsistent');
  assert.equal(rule(forge([intent, { event: 'OWNERSHIP_WATCH_FAILED' }, { event: 'NO_CHILD_CONFIRMED' }, { event: 'RESOLVED' }], runId)), 'ownership_journal_inconsistent');
  assert.equal(rule(forge([{ event: 'START_CONFIRMED' }], runId)), 'ownership_journal_corrupt', 'an event before its intent');
  assert.equal(rule(forge([intent, { event: 'NO_CHILD_CONFIRMED' }, { event: 'RESOLVED' }, { event: 'START_CONFIRMED' }], runId)), 'ownership_journal_corrupt', 'an event after the resolution');
  assert.equal(rule(forge([intent, intent], runId)), 'ownership_journal_corrupt', 'a reused record id');
  assert.equal(rule(forge([intent], 'another-run')), 'ownership_journal_run_mismatch');
  assert.equal(rule(good.split('\n').slice(0, 2).join('\n') + '\n'), 'OK:1', 'a dropped RESOLVED line is an unresolved ownership');
  // On disk: missing / unsafe / torn journals refuse the audit, the close and the journal itself.
  const w = registryWorld(t);
  const reg = w.open();
  const ids = ['j-missing', 'j-symlink', 'j-torn', 'j-mismatch'];
  for (const id of ids) {
    const b = reg.beginRun(id, newNonce());
    assert.ok(b.ok);
    if (id !== 'j-mismatch') {
      assert.equal(reg.closeRun(b.handle).finalState, 'cleaned');
    } else {
      // Closed cleaned first, then an unresolved ownership appears in its journal: registry / journal mismatch.
      assert.equal(reg.closeRun(b.handle).finalState, 'cleaned');
      fs.writeFileSync(journalPath(w.root, id), forge([intent], id));
    }
  }
  fs.unlinkSync(journalPath(w.root, 'j-missing'));
  fs.unlinkSync(journalPath(w.root, 'j-symlink'));
  fs.symlinkSync('/dev/null', journalPath(w.root, 'j-symlink'));
  fs.writeFileSync(journalPath(w.root, 'j-torn'), '{"v":"ownership-journal/v1"');
  const problems = reg.audit().map((x) => `${x.runId}:${x.rule}`).sort();
  assert.deepEqual(problems, ['j-mismatch:registry_ownership_mismatch', 'j-missing:ownership_journal_missing', 'j-symlink:ownership_journal_unsafe', 'j-torn:ownership_journal_incomplete']);
  assert.throws(() => DurableOwnershipJournal.open({ directory: path.dirname(journalPath(w.root, 'j-torn')), runId: 'j-torn', uid: fs.statSync(w.root).uid }), /ownership_journal_incomplete/);
  reg.close();
});

test('WP2 / WP5 recovery: an unresolved ownership of a crashed Controller is never resolved by the recovery API (human gate)', async (t) => {
  const w = registryWorld(t);
  const reg = w.open();
  const begun = reg.beginRun('crashed', newNonce());
  assert.ok(begun.ok);
  const world = new VirtualWorld();
  const { p } = primitiveWith(world, { startNever: true });
  const ownership = new ProcessOwnershipRegistry();
  ownership.attachJournal(begun.handle.journal);
  await world.run(superviseProcessAsync(p, world, SPEC, undefined, { policy: POLICY, ownership }));
  begun.handle.store.close();
  begun.handle.journal.close();
  reg.close();
  const next = w.open();
  const rec = next.openRunForRecovery('crashed');
  assert.ok(rec.ok);
  assert.throws(() => next.recordRecovery(rec.handle), (e: unknown) => e instanceof LedgerStoreRefused && e.rule === 'process_ownership_unresolved_requires_human_gate');
  rec.handle.store.close();
  rec.handle.journal.close();
  assert.ok(next.audit().some((x) => x.runId === 'crashed' && x.rule === 'ownership_unresolved'));
  // A journal appended to after the restart belongs to another session: it cannot resolve the old record.
  const j = DurableOwnershipJournal.open({ directory: path.join(w.root, 'runs', 'crashed'), runId: 'crashed', uid: fs.statSync(w.root).uid });
  assert.equal(j.append({ recordId: 1, attempt: 1, event: 'RESOLVED' }), true, 'appended under a new session id');
  j.close();
  assert.ok(next.audit().some((x) => x.runId === 'crashed' && x.rule === 'ownership_journal_corrupt'), 'an event of a session without an intent is corrupt');
  next.close();
});

// --- HS-01 real OS wiring Gate A: trusted journal identity (WP1) and closed journal (WP2) ----------------------------
// Fake OS operations only (the start is recorded, never performed); journals live in fresh private test roots.
const HS01_SPEC: ProcessRunSpec = Object.freeze({ file: '/usr/bin/true', args: [], env: Object.freeze({ LC_ALL: 'C' }), shell: false, stdin: 'ignore', timeoutMs: 5000, graceMs: 2000, killReapBoundMs: 2000, maxStdoutBytes: 1024, maxStderrBytes: 1024 });
const HS01_CONTRACT = Object.freeze({ path: '/fake-tmp/phantom-rc-private-root-hs01', tmpdir: '/fake-tmp', repositoryRoot: '/fake-home/op/repo', uid: 501 });
function fakeOps() {
  const starts: { file: string; options: StartChildOptions }[] = [];
  const child: ChildLike = { pid: 4242, exitCode: null, signalCode: null, stdout: null, stderr: null, on() { return child; }, removeAllListeners() { return child; } };
  const ops: Hs01OsOperations = {
    startChild: (file, _args, options) => (starts.push({ file, options }), child),
    signalGroup: () => undefined,
    inspectDirectory: (p) => ({ realpath: p, dev: '1', ino: '100', uid: 501, mode: 0o40700, isDirectory: true, isSymbolicLink: false }),
  };
  return { ops, starts };
}
function hs01Run(t: TestContext, runId = 'hs01-gate-a') {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => {
    try {
      reg.close();
    } catch {
      // closed by the test
    }
  });
  const begun = reg.beginRun(runId, newNonce());
  assert.ok(begun.ok);
  const file = path.join(root, 'runs', runId, OWNERSHIP_JOURNAL_FILE_NAME);
  return { root, runId, journal: begun.handle.journal, directory: begun.handle.directory, file, uid: fs.statSync(root).uid };
}
const intent = (j: DurableOwnershipJournal, recordId = 1) => assert.ok(j.append({ recordId, attempt: recordId, event: 'START_INTENT', command: '/usr/bin/true' }));
async function startWith(capability: object) {
  const { ops, starts } = fakeOps();
  const made = createHs01ProcessPrimitive(ops, HS01_CONTRACT, capability);
  assert.ok(made.ok);
  const ticket = made.primitive.requestStart(HS01_SPEC);
  // The fake child never settles a started outcome; only a refusal (no start recorded) is awaited.
  if (starts.length > 0) return { outcome: 'STARTED', starts: starts.length };
  const outcome = (await ticket.outcome).kind;
  return { outcome, starts: starts.length };
}

test('Gate A WP1 a capability of journal A never starts on an intent of another root with the same run id; it does start on its own durable intent', async (t) => {
  const a = hs01Run(t);
  const b = hs01Run(t);
  assert.equal(a.runId, b.runId);
  const cap = issueHs01IntentCapability(a.journal);
  assert.ok(cap.ok);
  intent(b.journal);
  assert.deepEqual(await startWith(cap.capability), { outcome: 'NO_CHILD', starts: 0 });
  intent(a.journal);
  const ok = await startWith(cap.capability);
  assert.equal(ok.starts, 1, 'positive control: its own durable START_INTENT authorises one start');
});

test('Gate A WP1 a replaced journal file (other inode) refuses issuance and the start; the journal breaks on its next append', async (t) => {
  const a = hs01Run(t);
  const b = hs01Run(t);
  const cap = issueHs01IntentCapability(a.journal);
  assert.ok(cap.ok);
  intent(a.journal);
  intent(b.journal);
  // Replace A's file by a copy of B's (a new inode at A's path).
  const tmp = `${a.file}.replacement`;
  fs.copyFileSync(b.file, tmp);
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, a.file);
  assert.deepEqual(a.journal.readBack(), { ok: false, rule: 'ownership_journal_file_replaced' });
  assert.deepEqual(await startWith(cap.capability), { outcome: 'NO_CHILD', starts: 0 });
  assert.deepEqual(issueHs01IntentCapability(a.journal), { ok: false, rule: 'journal_readback_failed' });
  assert.equal(a.journal.append({ recordId: 1, attempt: 1, event: 'START_CONFIRMED' }), false);
  assert.equal(a.journal.broken, true);
});

test('Gate A WP1 a journal opened on copied lines of another journal (same run, session and record) is refused at the start', async (t) => {
  const a = hs01Run(t);
  intent(a.journal);
  // Root C: its run file gets A's lines (A's session, record 1); a second journal instance opens it.
  const c = hs01Run(t);
  c.journal.close();
  fs.writeFileSync(c.file, fs.readFileSync(a.file));
  const forged = DurableOwnershipJournal.open({ directory: c.directory, runId: c.runId, uid: c.uid });
  t.after(() => forged.close());
  const cap = issueHs01IntentCapability(forged);
  assert.ok(cap.ok, 'the file itself is consistent');
  assert.notEqual(forged.session, a.journal.session);
  assert.deepEqual(await startWith(cap.capability), { outcome: 'NO_CHILD', starts: 0 }, 'the last intent belongs to another session');
});

test('Gate A WP1 a replayable file with the same inode but other content (not this journal\'s latest state) is refused', async (t) => {
  const a = hs01Run(t);
  const b = hs01Run(t);
  const cap = issueHs01IntentCapability(a.journal);
  assert.ok(cap.ok);
  intent(a.journal);
  intent(b.journal);
  const ino = fs.statSync(a.file).ino;
  fs.writeFileSync(a.file, fs.readFileSync(b.file));
  assert.equal(fs.statSync(a.file).ino, ino, 'same inode');
  assert.equal(replayOwnershipJournal(fs.readFileSync(a.file, 'utf8'), a.runId).ok, true, 'replayable');
  assert.deepEqual(a.journal.readBack(), { ok: false, rule: 'ownership_journal_state_mismatch' });
  assert.deepEqual(await startWith(cap.capability), { outcome: 'NO_CHILD', starts: 0 });
});

test('Gate A WP1 / WP2 a file identity change or a close during the read-back right before the start refuses the start', async (t) => {
  for (const mode of ['replace', 'close'] as const) {
    const a = hs01Run(t);
    a.journal.close();
    const armed = { on: false };
    const j = DurableOwnershipJournal.open({
      directory: a.directory,
      runId: a.runId,
      uid: a.uid,
      fault: (step) => {
        if (!armed.on || step !== 'readback_read') return;
        armed.on = false;
        if (mode === 'close') return j.close();
        const tmp = `${a.file}.swap`;
        fs.copyFileSync(a.file, tmp);
        fs.chmodSync(tmp, 0o600);
        fs.renameSync(tmp, a.file);
      },
    });
    t.after(() => j.close());
    const cap = issueHs01IntentCapability(j);
    assert.ok(cap.ok);
    intent(j);
    armed.on = true;
    assert.deepEqual(await startWith(cap.capability), { outcome: 'NO_CHILD', starts: 0 }, mode);
  }
});

test('Gate A WP2 closed and broken journals: no capability after close; a close or a failed append after issuance refuses the start', async (t) => {
  {
    const a = hs01Run(t);
    a.journal.close();
    assert.equal(a.journal.open, false);
    assert.deepEqual(issueHs01IntentCapability(a.journal), { ok: false, rule: 'journal_closed' });
    assert.deepEqual(a.journal.readBack(), { ok: false, rule: 'ownership_journal_closed' });
  }
  {
    const a = hs01Run(t);
    const cap = issueHs01IntentCapability(a.journal);
    assert.ok(cap.ok);
    intent(a.journal);
    a.journal.close();
    assert.deepEqual(await startWith(cap.capability), { outcome: 'NO_CHILD', starts: 0 }, 'closed after issuance');
  }
  {
    const a = hs01Run(t);
    a.journal.close();
    const armed = { on: false };
    const j = DurableOwnershipJournal.open({ directory: a.directory, runId: a.runId, uid: a.uid, fault: (step) => { if (armed.on && step === 'append_write') throw new Error('disk full'); } });
    t.after(() => j.close());
    const cap = issueHs01IntentCapability(j);
    assert.ok(cap.ok);
    armed.on = true;
    assert.equal(j.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' }), false);
    assert.equal(j.broken, true);
    assert.deepEqual(await startWith(cap.capability), { outcome: 'NO_CHILD', starts: 0 }, 'append failed after issuance');
    assert.deepEqual(issueHs01IntentCapability(j), { ok: false, rule: 'journal_broken' });
  }
});

// --- HS-01 real OS wiring Gate A (WP3, source only): the real HS-01 path is wired up to the start and always REFUSED --
// Real read-only directory inspection of a fresh test root only; no start, no signal (the primitive never leaves the binding).
function gateARoot(t: TestContext, mode = 0o700) {
  const root = tempDir(t, HS01_ROOT_PREFIX);
  fs.chmodSync(root, mode);
  const { repo } = fakeRepo(t);
  return Object.freeze({ path: root, tmpdir: path.dirname(root), repositoryRoot: repo, uid: fs.statSync(root).uid });
}
function assertInertData(v: unknown, at = 'report'): void {
  assert.notEqual(typeof v, 'function', `${at} is callable`);
  if (typeof v !== 'object' || v === null) return;
  assert.ok(Object.isFrozen(v), `${at} is frozen`);
  assert.ok([Object.prototype, Array.prototype].includes(Object.getPrototypeOf(v)), `${at} is plain data`);
  for (const k of Reflect.ownKeys(v)) assertInertData((v as Record<string | symbol, unknown>)[k], `${at}.${String(k)}`);
}

test('Gate A WP3 a valid capability and root: every wiring check passes, the report is REFUSED inert data, nothing is started or consumed', async (t) => {
  const a = hs01Run(t);
  const contract = gateARoot(t);
  const cap = issueHs01IntentCapability(a.journal);
  assert.ok(cap.ok);
  intent(a.journal);
  const before = fs.readFileSync(a.file);
  const report = prepareHs01RealPrimitive(contract, cap.capability);
  assert.deepEqual(report, {
    status: 'REFUSED',
    gate: 'A',
    rule: 'gate_a_source_only',
    contractRules: [],
    wiring: { capability: 'VERIFIED', contract: 'VERIFIED', primitive: 'BUILT_NOT_RELEASED', start: 'BLOCKED', signals: 'BLOCKED' },
    startRequests: 0,
  });
  assertInertData(report);
  assert.equal(bindingProvenanceOf(report), undefined);
  assert.equal(bindingTraceOf(report), undefined);
  assert.ok(fs.readFileSync(a.file).equals(before), 'the journal is not written');
  assert.equal(a.journal.open, true);
  // Called again: the same refusal (no state, no one-shot start slot consumed).
  assert.deepEqual(prepareHs01RealPrimitive(contract, cap.capability), report);
  // Positive control: the intent is still unbound, so the same capability authorises one start with fake operations.
  assert.equal((await startWith(cap.capability)).starts, 1);
});

test('Gate A WP3 refusals: untrusted, closed, broken or replaced capability and every rejected root are REFUSED before any build', async (t) => {
  const contract = gateARoot(t);
  const notBuilt = (rule: string, capability: string, c: string, contractRules: string[] = []) => ({
    status: 'REFUSED',
    gate: 'A',
    rule,
    contractRules,
    wiring: { capability, contract: c, primitive: 'NOT_BUILT', start: 'BLOCKED', signals: 'BLOCKED' },
    startRequests: 0,
  });
  const live = hs01Run(t);
  const liveCap = issueHs01IntentCapability(live.journal);
  assert.ok(liveCap.ok);
  for (const forged of [{}, Object.freeze({}), new Proxy(liveCap.capability, {}), Object.create(liveCap.capability), () => undefined, null, 1])
    assert.deepEqual(prepareHs01RealPrimitive(contract, forged as object), notBuilt('capability_invalid', 'REJECTED', 'NOT_CHECKED'));
  {
    const a = hs01Run(t);
    const cap = issueHs01IntentCapability(a.journal);
    assert.ok(cap.ok);
    a.journal.close();
    assert.deepEqual(prepareHs01RealPrimitive(contract, cap.capability), notBuilt('capability_not_live', 'REJECTED', 'NOT_CHECKED'), 'closed');
  }
  {
    const a = hs01Run(t);
    a.journal.close();
    const j = DurableOwnershipJournal.open({ directory: a.directory, runId: a.runId, uid: a.uid, fault: (step) => { if (step === 'append_write') throw new Error('disk full'); } });
    t.after(() => j.close());
    const cap = issueHs01IntentCapability(j);
    assert.ok(cap.ok);
    assert.equal(j.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' }), false);
    assert.deepEqual(prepareHs01RealPrimitive(contract, cap.capability), notBuilt('capability_not_live', 'REJECTED', 'NOT_CHECKED'), 'broken');
  }
  {
    const a = hs01Run(t);
    const cap = issueHs01IntentCapability(a.journal);
    assert.ok(cap.ok);
    const tmp = `${a.file}.replacement`;
    fs.copyFileSync(a.file, tmp);
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, a.file);
    assert.deepEqual(prepareHs01RealPrimitive(contract, cap.capability), notBuilt('capability_readback_failed', 'REJECTED', 'NOT_CHECKED'), 'replaced');
  }
  // Roots: not owner-only, outside the temporary directory, overlapping the repository, not a test root.
  const open = gateARoot(t, 0o755);
  assert.deepEqual(prepareHs01RealPrimitive(open, liveCap.capability), notBuilt('contract_rejected', 'VERIFIED', 'REJECTED', ['root_not_owner_only']));
  assert.deepEqual(prepareHs01RealPrimitive({ ...contract, tmpdir: contract.repositoryRoot }, liveCap.capability), notBuilt('contract_rejected', 'VERIFIED', 'REJECTED', ['root_not_in_tmpdir']));
  assert.deepEqual(prepareHs01RealPrimitive({ ...contract, repositoryRoot: contract.tmpdir }, liveCap.capability), notBuilt('contract_rejected', 'VERIFIED', 'REJECTED', ['root_overlaps_repository']));
  const other = tempDir(t, 'phantom-rc-gate-a-other-');
  assert.deepEqual(prepareHs01RealPrimitive({ ...contract, path: other }, liveCap.capability), notBuilt('contract_rejected', 'VERIFIED', 'REJECTED', ['root_not_test_root']));
  assert.deepEqual(prepareHs01RealPrimitive({ ...contract, path: `${contract.path}-gone` }, liveCap.capability), notBuilt('contract_rejected', 'VERIFIED', 'REJECTED', ['root_unverifiable']));
  assert.deepEqual(prepareHs01RealPrimitive(null as unknown as typeof contract, liveCap.capability), notBuilt('contract_rejected', 'VERIFIED', 'REJECTED', ['contract_invalid']));
});
