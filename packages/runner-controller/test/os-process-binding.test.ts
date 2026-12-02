// B2 OS binding / process ownership closure: contract tests of the SOURCE-ONLY OS process binding with FAKE
// operating-system operations. The real operations are never called: no child is started and no signal is delivered
// (the real behaviour stays NOT_RUN / NOT_PROVEN). The binding is also run under the real supervisor on a virtual clock.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PrivateRunRegistry, ProcessOwnershipRegistry, STOP_POLICY, canonicalJson, classifyAsyncReport, superviseProcessAsync, type AsyncProcessHandle, type AsyncProcessPrimitive, type OwnershipJournal, type OwnershipJournalEntry, type ProcessRunSpec } from '../src/index.ts';
import { DurableOwnershipJournal, OWNERSHIP_JOURNAL_FILE_NAME } from '../src/ownership-journal.ts';
import {
  HS01_MAX_GROUP_PROBES,
  bindingProvenanceOf,
  bindingTraceOf,
  createHs01ProcessPrimitive,
  createNodeProcessPrimitive,
  LOCAL_RUN_ROOT_REAL_START_AUTHORIZED,
  createRealRunRootProcessPrimitive,
  createRunRootProcessPrimitive,
  isLocalRunRoot,
  runRootPrimitiveOrigin,
  issueHs01IntentCapability,
  type ChildLike,
  type DirectoryIdentity,
  type Hs01IntentIdentity,
  type Hs01IntentSource,
  type Hs01OsOperations,
  type Hs01WorkingDirectoryContract,
  type OsProcessOperations,
  type StartChildOptions,
} from '../src/os-process-binding.ts';
import os from 'node:os';
import type { ExecutableProbe } from './os-lifecycle-harness/allowlist.ts';
import { assembleHs01EventChain } from './os-lifecycle-harness/event-chain.ts';
import { HS01_AUTHORIZATION_FORMAT, HS01_CONTEXT_ENV_KEYS, verifyHs01ExecutionContext, type Hs01ContextSources } from './os-lifecycle-harness/execution-context.ts';
import { HS01_ENTRY_NOT_PROVEN, HS01_SYNTHETIC_LIMITATION, runHs01ExecutionEntry, type Hs01EntryInput, type Hs01EntryMode, type Hs01PrimitiveProvider, type Hs01PrimitiveRequest } from './os-lifecycle-harness/hs01-entry.ts';
import type { RootProbe } from './os-lifecycle-harness/isolation.ts';
import { HS01_EXECUTION_CONTRACT, HS01_POLICY_ITEMS_REQUIRED } from './os-lifecycle-harness/real-entry.ts';
import { REAL_OS_EVIDENCE_FORMAT, assessRealOsEvidenceAuthenticity, issueRealOsVerifiedEvidence, realOsCandidateDigest } from './os-lifecycle-harness/real-os-evidence.ts';
import { FakeAsyncPrimitive, VirtualWorld } from './support/async-fakes.ts';
import { fakeRepo, newNonce, privateRoot } from './support/hardening-fixtures.ts';

const SPEC: ProcessRunSpec = Object.freeze({
  file: '/opt/phantom/tools/lima-2.2.1/bin/limactl',
  args: ['list', '--json'],
  env: Object.freeze({ LIMA_HOME: '/Users/op/.prc-lima', HOME: '/Users/op', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C' }),
  shell: false,
  stdin: 'ignore',
  timeoutMs: 1000,
  graceMs: STOP_POLICY.graceMs,
  killReapBoundMs: STOP_POLICY.killReapBoundMs,
  maxStdoutBytes: 8,
  maxStderrBytes: 8,
});
const POLICY = { startTimeoutMs: 300, lateStartBoundMs: 400, groupSettleMs: 200, groupProbeAttempts: 3 };

type Fn = (...a: never[]) => void;
class Emitter {
  readonly handlers = new Map<string, Fn[]>();
  removed = 0;
  on(event: string, fn: Fn) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  }
  count(event: string) {
    return this.handlers.get(event)?.length ?? 0;
  }
  // Emitting without a listener throws for 'error', like Node.js.
  emit(event: string, ...args: unknown[]) {
    const hs = this.handlers.get(event) ?? [];
    if (event === 'error' && hs.length === 0) throw new Error('unhandled error event');
    for (const h of hs) (h as (...a: unknown[]) => void)(...args);
  }
  removeAllListeners() {
    this.removed += 1;
    this.handlers.clear();
    return this;
  }
}
class FakePipe extends Emitter {
  destroyed = 0;
  destroy() {
    this.destroyed += 1;
    return this;
  }
}
class FakeChild extends Emitter implements ChildLike {
  pid: number | undefined;
  exitCode: number | null = null;
  signalCode: string | null = null;
  readonly stdout = new FakePipe();
  readonly stderr = new FakePipe();
  constructor(pid: number | undefined) {
    super();
    this.pid = pid;
  }
  // The kernel / libuv reaped the child: Node.js sets the codes and emits 'exit' in the same step.
  exitNow(code: number | null, signal: string | null) {
    this.exitCode = code;
    this.signalCode = signal;
    this.emit('exit', code, signal);
  }
}

interface Recorder {
  starts: { file: string; args: readonly string[]; options: StartChildOptions }[];
  signals: [number, string | number][];
  groupAlive: boolean;
  signalError: string | undefined;
  child: FakeChild;
  ops: OsProcessOperations;
}

function recorder(pid: number | 'none' = 4242, startThrows?: unknown): Recorder {
  const r: Recorder = {
    starts: [],
    signals: [],
    groupAlive: true,
    signalError: undefined,
    child: new FakeChild(pid === 'none' ? undefined : pid),
    ops: {
      startChild: (file, args, options) => {
        r.starts.push({ file, args, options });
        if (startThrows !== undefined) throw startThrows;
        return r.child;
      },
      signalGroup: (pgid, signal) => {
        r.signals.push([pgid, signal]);
        if (r.signalError !== undefined) throw Object.assign(new Error('kill failed'), { code: r.signalError });
        if (signal === 0 && !r.groupAlive) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
      },
    },
  };
  return r;
}

async function started(r: Recorder) {
  const t = createNodeProcessPrimitive(r.ops).requestStart(SPEC);
  r.child.emit('spawn');
  const o = await t.outcome;
  if (o.kind !== 'STARTED') throw new Error('not started');
  return o.handle as typeof o.handle & { groupStates: string[]; lifecycle: string[]; errorsAfterStart: number };
}

test('binding: the start request is argv-only, no shell, stdin closed, exact environment, new process group', async () => {
  const r = recorder();
  const ticket = createNodeProcessPrimitive(r.ops).requestStart(SPEC);
  const s = r.starts[0];
  assert.deepEqual(s?.options, { shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: SPEC.env, windowsHide: true });
  assert.notEqual(s?.options.env, SPEC.env);
  r.child.emit('spawn');
  assert.equal((await ticket.outcome).kind, 'STARTED');
  // Listeners for the whole life of the child are installed before anything is emitted.
  for (const e of ['exit', 'close', 'error', 'spawn']) assert.ok(r.child.count(e) >= 1, e);
});

test('binding: start outcomes (start event / error without pid / error with pid / validation throw / other throw / invalid spec / duplicate start event)', async () => {
  const enoent = recorder('none');
  const t2 = createNodeProcessPrimitive(enoent.ops).requestStart(SPEC);
  enoent.child.emit('error', Object.assign(new Error('start ENOENT'), { code: 'ENOENT' }));
  assert.equal((await t2.outcome).kind, 'NO_CHILD');
  const withPid = recorder(77);
  const t3 = createNodeProcessPrimitive(withPid.ops).requestStart(SPEC);
  withPid.child.emit('error', new Error('later failure'));
  assert.equal((await t3.outcome).kind, 'CHILD_STATE_UNKNOWN');
  assert.equal((await createNodeProcessPrimitive(recorder(1, new TypeError('bad argument')).ops).requestStart(SPEC).outcome).kind, 'NO_CHILD');
  assert.equal((await createNodeProcessPrimitive(recorder(1, Object.assign(new Error('x'), { code: 'EAGAIN' })).ops).requestStart(SPEC).outcome).kind, 'CHILD_STATE_UNKNOWN');
  for (const bad of [{ ...SPEC, shell: true }, { ...SPEC, file: 'limactl' }, { ...SPEC, args: ['a\0b'] }, { ...SPEC, env: { 'BAD-NAME': 'x' } }]) {
    const rr = recorder();
    assert.equal((await createNodeProcessPrimitive(rr.ops).requestStart(bad as unknown as ProcessRunSpec).outcome).kind, 'NO_CHILD');
    assert.equal(rr.starts.length, 0);
  }
  const twice = recorder();
  const t5 = createNodeProcessPrimitive(twice.ops).requestStart(SPEC);
  twice.child.emit('spawn');
  twice.child.emit('spawn');
  twice.child.emit('error', new Error('error after the start event'));
  const o5 = await t5.outcome;
  assert.equal(o5.kind, 'STARTED', 'a duplicate start event and a later error change nothing');
  assert.equal((o5 as unknown as { handle: { errorsAfterStart: number } }).handle.errorsAfterStart, 1, 'the later error is handled, not thrown');
});

test('WP1 binding: signals only while the exit is not observed; signal 0 success is never "same group"; PGID reuse is not trusted', async () => {
  const r = recorder(4242);
  const h = await started(r);
  assert.equal(h.signalGroup('SIGTERM', {}), 'AUTHORITY_LOST', 'wrong token');
  assert.equal(h.signalGroup('SIGTERM', h.token), 'SENT');
  assert.equal(h.signalGroup('SIGTERM', h.token), 'ALREADY_SENT');
  assert.deepEqual(r.signals, [[4242, 'SIGTERM']]);
  // Node.js set exitCode (libuv reaped) even if the 'exit' event is not handled yet: the authority is gone.
  r.child.exitCode = 0;
  assert.equal(h.signalGroup('SIGKILL', h.token), 'AUTHORITY_LOST');
  assert.ok(h.groupStates.includes('SIGNAL_AUTHORITY_LOST'));
  assert.deepEqual(r.signals, [[4242, 'SIGTERM']], 'nothing sent after the exit');
  // The group id is now in use by someone (members or a reused id): present-or-reused, operator recovery.
  assert.equal(h.probeGroup(), 'PRESENT_OR_REUSED');
  assert.ok(h.groupStates.includes('GROUP_IDENTITY_UNCONFIRMED') && h.groupStates.includes('OPERATOR_RECOVERY_REQUIRED'));
  r.signalError = 'EPERM';
  assert.equal(h.probeGroup(), 'PRESENT_OR_REUSED');
  r.signalError = 'EINVAL';
  assert.equal(h.probeGroup(), 'UNKNOWN');
  r.signalError = undefined;
  r.groupAlive = false;
  assert.equal(h.probeGroup(), 'GONE', 'only "no such group" is trusted');
  // While the child runs a failing delivery is reported (e.g. the group vanished between check and signal).
  const r2 = recorder(5000);
  const h2 = await started(r2);
  r2.signalError = 'ESRCH';
  assert.equal(h2.signalGroup('SIGKILL', h2.token), 'FAILED');
});

test('WP3 binding: exit and close are separate; duplicates ignored; release keeps observers while the child is not reaped', async () => {
  const r = recorder(6000);
  const h = await started(r);
  // Release while the child state is unknown: pipes closed, observers retained.
  assert.equal(h.release(), 'OBSERVER_RETAINED');
  assert.equal(r.child.stdout.destroyed, 1);
  assert.equal(r.child.removed, 0, 'listeners not removed');
  assert.ok(r.child.count('error') >= 1 && r.child.count('exit') >= 1);
  assert.equal(h.release(), 'OBSERVER_RETAINED', 'idempotent');
  // An error after the release request is still handled (no unhandled error event).
  assert.doesNotThrow(() => r.child.emit('error', new Error('late error')));
  // Close before the expected exit is not an exit.
  r.child.emit('close');
  assert.ok(h.lifecycle.includes('CLOSE_OBSERVED'));
  assert.ok(!h.lifecycle.includes('EXIT_OBSERVED'));
  // The exit arrives: observed once, the retained release completes; an absorbing error listener stays.
  r.child.exitNow(0, null);
  r.child.exitNow(0, null);
  assert.deepEqual(await h.exited, { code: 0 });
  assert.equal(h.lifecycle.filter((s) => s === 'EXIT_OBSERVED').length, 1);
  assert.ok(h.lifecycle.includes('RELEASED'));
  assert.equal(r.child.removed, 1);
  assert.doesNotThrow(() => r.child.emit('error', new Error('error after release')));
  assert.equal(h.release(), 'RELEASED');
  assert.equal(r.child.stdout.destroyed, 1, 'no double release of the pipes');
});

test('WP3 binding: exit before close; pipe failure makes the output unavailable; output is bounded', async () => {
  const r = recorder(7000);
  const h = await started(r);
  r.child.stdout.emit('data', Buffer.from('12345'));
  r.child.stdout.emit('data', Buffer.from('6789abc'));
  assert.deepEqual(h.output(), { stdout: '12345678', stderr: '', stdoutTruncated: true, stderrTruncated: false });
  r.child.exitNow(1, null);
  assert.ok(h.lifecycle.includes('EXIT_OBSERVED') && !h.lifecycle.includes('CLOSE_OBSERVED'));
  assert.equal(h.release(), 'RELEASED');
  const r2 = recorder(7001);
  const h2 = await started(r2);
  assert.doesNotThrow(() => r2.child.stdout.emit('error', new Error('EPIPE')));
  assert.throws(() => h2.output(), /pipe_failed/);
});

test('binding under the supervisor (fake OS operations, virtual clock): normal run, timeout, unreaped child, group surviving the child', async () => {
  const world = new VirtualWorld();
  const r = recorder(900);
  r.groupAlive = false;
  const work = superviseProcessAsync(createNodeProcessPrimitive(r.ops), world, SPEC, undefined, { policy: POLICY });
  world.schedule(1, () => r.child.emit('spawn'));
  world.schedule(5, () => {
    r.child.stdout.emit('data', Buffer.from('ok'));
    r.child.exitNow(0, null);
  });
  const run = await world.run(work);
  assert.equal(classifyAsyncReport(SPEC, run).reason, 'EXITED_ZERO');
  assert.deepEqual(r.signals, [[900, 0]], 'only the existence check');
  // Timeout: TERM while the child runs; the child exits on it.
  const w2 = new VirtualWorld();
  const r2 = recorder(901);
  r2.groupAlive = false;
  const p2 = createNodeProcessPrimitive({
    startChild: r2.ops.startChild,
    signalGroup: (pgid, sig) => {
      r2.ops.signalGroup(pgid, sig);
      if (sig === 'SIGTERM') w2.schedule(w2.now() + 10, () => r2.child.exitNow(null, 'SIGTERM'));
    },
  });
  const work2 = superviseProcessAsync(p2, w2, SPEC, undefined, { policy: POLICY });
  w2.schedule(1, () => r2.child.emit('spawn'));
  assert.equal(classifyAsyncReport(SPEC, await w2.run(work2)).reason, 'TIMED_OUT_TERMINATED');
  // Never exits: TERM and KILL once each, then unconfirmed with the observer retained.
  const w3 = new VirtualWorld();
  const r3 = recorder(902);
  const work3 = superviseProcessAsync(createNodeProcessPrimitive(r3.ops), w3, SPEC, undefined, { policy: POLICY });
  w3.schedule(1, () => r3.child.emit('spawn'));
  const run3 = await w3.run(work3);
  assert.equal(classifyAsyncReport(SPEC, run3).reason, 'REAP_UNCONFIRMED');
  assert.equal(run3.handleState, 'OBSERVER_RETAINED');
  assert.deepEqual(r3.signals.map((x) => x[1]), ['SIGTERM', 'SIGKILL']);
  // The child exits but its group stays (or the id is reused): no signal after the exit, operator recovery.
  const w4 = new VirtualWorld();
  const r4 = recorder(903);
  const work4 = superviseProcessAsync(createNodeProcessPrimitive(r4.ops), w4, SPEC, undefined, { policy: POLICY });
  w4.schedule(1, () => r4.child.emit('spawn'));
  w4.schedule(5, () => r4.child.exitNow(0, null));
  const run4 = await w4.run(work4);
  assert.equal(classifyAsyncReport(SPEC, run4).reason, 'GROUP_STATE_UNCONFIRMED');
  assert.deepEqual([...new Set(r4.signals.map((x) => x[1]))], [0], 'existence checks only');
  assert.ok(run4.trace.includes('OPERATOR_RECOVERY_REQUIRED'));
});

// --- B2 HS-01 real OS safety closure (Authorization TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY) -----------------
// Fake OS operations only: no child is started, no signal (not even signal 0) is delivered, no directory of the host
// is inspected. The cwd the OS would apply, group formation and probe results on a real OS stay NOT_PROVEN.
const FAKE_TMP = '/fake-tmp';
const ROOT = `${FAKE_TMP}/phantom-rc-private-root-hs01`;
const REPO = '/fake-home/op/phantom-repro';
const UID = 501;
const CONTRACT: Hs01WorkingDirectoryContract = Object.freeze({ path: ROOT, tmpdir: FAKE_TMP, repositoryRoot: REPO, uid: UID });
const HS01_SPEC: ProcessRunSpec = Object.freeze({ file: '/usr/bin/true', args: [], env: Object.freeze({ LC_ALL: 'C' }), shell: false, stdin: 'ignore', timeoutMs: 5000, graceMs: 2000, killReapBoundMs: 2000, maxStdoutBytes: 1024, maxStderrBytes: 1024 });
const GOOD_DIR = (p: string): DirectoryIdentity => ({ realpath: p, dev: '1', ino: '100', uid: UID, mode: 0o40700, isDirectory: true, isSymbolicLink: false });
function hs01Ops(r: Recorder, dir: (p: string, n: number) => DirectoryIdentity = GOOD_DIR): Hs01OsOperations & { inspected: string[] } {
  const inspected: string[] = [];
  return { ...r.ops, inspected, inspectDirectory: (p) => (inspected.push(p), dir(p, inspected.length)) };
}
// A durable intent for direct binding tests without a supervisor / journal: a fresh session each time (an intent binds
// at most one start in the whole process).
const SESSIONS = { n: 0 };
const freshIntent = (): Hs01IntentIdentity => Object.freeze({ session: (SESSIONS.n += 1).toString(16).padStart(16, 'c'), recordId: 1, command: '/usr/bin/true' });
const FIXED_INTENT = freshIntent();
const FIXED_SOURCE: Hs01IntentSource = () => FIXED_INTENT;
// The intent link of a real run: the journal wrapper reports the last DURABLE START_INTENT (session of the journal).
class IntentLink implements OwnershipJournal {
  readonly durable = true;
  readonly inner: DurableOwnershipJournal;
  last: Hs01IntentIdentity | undefined;
  override: Partial<Hs01IntentIdentity> = {};
  constructor(inner: DurableOwnershipJournal) {
    this.inner = inner;
  }
  append(e: OwnershipJournalEntry): boolean {
    const ok = this.inner.append(e);
    if (ok && e.event === 'START_INTENT') this.last = Object.freeze({ session: this.inner.session, recordId: e.recordId, command: e.command ?? '' });
    return ok;
  }
  readonly source: Hs01IntentSource = () => (this.last === undefined ? undefined : { ...this.last, ...this.override });
}
function hs01(r: Recorder, dir?: (p: string, n: number) => DirectoryIdentity, source?: Hs01IntentSource | object) {
  const intent = freshIntent();
  source ??= () => intent;
  const ops = hs01Ops(r, dir);
  const made = createHs01ProcessPrimitive(ops, CONTRACT, source);
  if (!made.ok) throw new Error(`contract refused: ${made.rules.join(',')}`);
  return { ...made, ops };
}
const types = (trace: object) => bindingTraceOf(trace)?.events.map((e) => e.type) ?? [];

test('HS-01 cwd: the approved root becomes the explicit child cwd; options are exact; the root is checked again right before the start', async () => {
  const r = recorder();
  const { primitive, trace, ops } = hs01(r);
  const ticket = primitive.requestStart(HS01_SPEC);
  r.child.emit('spawn');
  assert.equal((await ticket.outcome).kind, 'STARTED');
  assert.equal(r.starts.length, 1);
  assert.deepEqual(r.starts[0]?.options, { shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { LC_ALL: 'C' }, windowsHide: true, cwd: ROOT });
  assert.equal(r.starts[0]?.file, '/usr/bin/true');
  assert.deepEqual(r.starts[0]?.args, []);
  assert.deepEqual(ops.inspected, [ROOT, ROOT], 'at creation and right before the start');
  const ev = bindingTraceOf(trace)?.events ?? [];
  // CWD preflight (changed expectation, reported): the first event is the binding's own CWD contract record.
  assert.deepEqual(ev.slice(0, 6).map((e) => e.type), ['CWD_CONTRACT_BOUND', 'START_REQUESTED', 'START_INTENT_BOUND', 'PROCESS_GROUP_CONFIGURED', 'CHILD_CWD_CONFIGURED', 'START_CONFIRMED']);
  assert.deepEqual([ev[0]?.order, ev[0]?.detail], [1, { cwd: ROOT, dev: '1', ino: '100', uid: UID }]);
  assert.equal(ev[3]?.detail.detached, true);
  assert.equal(ev[4]?.detail.cwd, ROOT);
  const bound = ev[2]?.detail;
  assert.ok(bound !== undefined && typeof bound.session === 'string' && bound.recordId === 1 && bound.command === '/usr/bin/true');
  assert.deepEqual(ev[5]?.detail, { exitAlreadySeen: false, pid: 4242, intentSession: bound?.session as string, intentRecordId: 1 });
  // The generic primitive is unchanged: no cwd.
  const g = recorder();
  createNodeProcessPrimitive(g.ops).requestStart({ ...HS01_SPEC });
  assert.ok(!('cwd' in (g.starts[0]?.options ?? {})));
});

// WP-M1-L2 Stage 1: the run-root start (fake operations only; nothing is started). The cwd is the given run root, fixed at
// creation; the generic primitive keeps no cwd; the parent's working directory is never changed.
test('WP-M1-L2 run-root primitive: the child cwd is exactly the run root (never inherited), options otherwise those of the generic start; only <tmpdir>/phantom-local-synthetic-<suffix> is accepted', async () => {
  const TMP = '/private/var/folders/xx/T';
  const ROOT_L = `${TMP}/phantom-local-synthetic-Ab12Cd`;
  const spec: ProcessRunSpec = Object.freeze({ file: '/opt/node-22.18.0/bin/node', args: [`${ROOT_L}/app/run-scenario.js`, `${ROOT_L}/in/scenario.json`], env: Object.freeze({ LANG: 'C', TZ: 'UTC' }), shell: false, stdin: 'ignore', timeoutMs: 5000, graceMs: 1000, killReapBoundMs: 1000, maxStdoutBytes: 65536, maxStderrBytes: 65536 });
  const cwdBefore = process.cwd();
  const r = recorder();
  const primitive = createRunRootProcessPrimitive(ROOT_L, TMP, r.ops);
  assert.ok(primitive !== undefined);
  const ticket = primitive.requestStart(spec);
  r.child.emit('spawn');
  assert.equal((await ticket.outcome).kind, 'STARTED');
  assert.equal(r.starts.length, 1);
  assert.deepEqual(r.starts[0]?.options, { shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { LANG: 'C', TZ: 'UTC' }, windowsHide: true, cwd: ROOT_L });
  assert.equal(r.starts[0]?.file, spec.file); assert.deepEqual(r.starts[0]?.args, spec.args);
  assert.equal(process.cwd(), cwdBefore, 'the parent working directory is unchanged');
  // A spec with its own cwd, a shell, or an argument outside the run root (relative, traversal, another directory) is
  // refused (nothing called).
  const r2 = recorder();
  const p2 = createRunRootProcessPrimitive(ROOT_L, TMP, r2.ops)!;
  for (const bad of [{ ...spec, cwd: '/' }, { ...spec, shell: true }, { ...spec, args: ['app/run-scenario.js'] }, { ...spec, args: [`${ROOT_L}/../x.js`] }, { ...spec, args: [`${ROOT_L}x/a.js`] },
    { ...spec, args: ['/etc/passwd'] }, { ...spec, args: [`${ROOT_L}/`] }, { ...spec, args: ['-e', 'x'] }]) assert.equal((await p2.requestStart(bad as unknown as ProcessRunSpec).outcome).kind, 'NO_CHILD');
  assert.equal(r2.starts.length, 0);
  // The generic primitive is unchanged: no cwd.
  const g = recorder();
  createNodeProcessPrimitive(g.ops).requestStart(spec);
  assert.ok(!('cwd' in (g.starts[0]?.options ?? {})));
  // Only a run root one segment below the given tmpdir with the fixed prefix and a 6-32 alphanumeric suffix.
  for (const [root, tmp] of [
    [`${TMP}/phantom-local-synthetic-`, TMP], [`${TMP}/phantom-local-synthetic-ab`, TMP], [`${TMP}/phantom-local-synthetic-${'a'.repeat(33)}`, TMP], [`${TMP}/phantom-local-synthetic-ab_cd12`, TMP],
    [`${TMP}/x/phantom-local-synthetic-Ab12Cd`, TMP], [`${TMP}/phantom-local-synthetic-Ab12Cd/app`, TMP], [`${TMP}/../T/phantom-local-synthetic-Ab12Cd`, TMP], [`${TMP}/./phantom-local-synthetic-Ab12Cd`, TMP],
    ['phantom-local-synthetic-Ab12Cd', TMP], [`${TMP}/phantom-local-synthetic-Ab12Cd/`, TMP], [`${TMP}/phantom-local-synthetic-Ab\0Cd`, TMP], [`${TMP}//phantom-local-synthetic-Ab12Cd`, TMP],
    [`${TMP}/other-prefix-Ab12Cd`, TMP], [ROOT_L, '/tmp'], [ROOT_L, 'T'], [ROOT_L, `${TMP}/`], ['/', '/'], [process.cwd(), TMP], ['', TMP],
  ] as const) {
    assert.equal(isLocalRunRoot(root, tmp), false, `${root} ${tmp}`);
    const rr = recorder();
    assert.equal(createRunRootProcessPrimitive(root, tmp, rr.ops), undefined, root);
  }
  assert.equal(isLocalRunRoot(ROOT_L, TMP), true);
  assert.equal(isLocalRunRoot(`${TMP}/phantom-local-synthetic-${'Z9'.repeat(16)}`, TMP), true);
  // The primitive cannot be patched.
  assert.ok(Object.isFrozen(Object.getPrototypeOf(primitive)));
  // WP-M1-L2-A1: no default operations; the real run-root start is refused by the binding itself (nothing is called);
  // the origin tells the injected start from anything else.
  assert.equal(createRunRootProcessPrimitive(ROOT_L, TMP, undefined as never), undefined);
  // Stage 2B prep (changed expectation): the binding's permission decides; false: no primitive (nothing called); true: a
  // real primitive, never started here. Package tests do not pin the value (the policy check does).
  const realRoot = createRealRunRootProcessPrimitive(ROOT_L, TMP);
  if (LOCAL_RUN_ROOT_REAL_START_AUTHORIZED) assert.equal(runRootPrimitiveOrigin(realRoot), 'REAL'); else assert.equal(realRoot, undefined);
  assert.equal(runRootPrimitiveOrigin(primitive), 'INJECTED');
  assert.equal(runRootPrimitiveOrigin(createNodeProcessPrimitive(recorder().ops)), undefined);
  assert.equal(runRootPrimitiveOrigin(Object.create(Object.getPrototypeOf(primitive))), undefined);
});

test('HS-01 cwd refusals: missing, relative, traversal, symbolic link, other target, not owner-only, other owner, not a directory, production / repository / private-evidence roots', () => {
  const cases: [Partial<Hs01WorkingDirectoryContract>, ((p: string) => Partial<DirectoryIdentity>) | 'throw' | undefined, string][] = [
    [{}, 'throw', 'root_unverifiable'],
    [{ path: 'fake-tmp/phantom-rc-private-root-x' }, undefined, 'root_not_absolute'],
    [{ path: `${FAKE_TMP}/../fake-tmp/phantom-rc-private-root-x` }, undefined, 'root_path_traversal'],
    [{ path: `${ROOT}/` }, undefined, 'root_path_traversal'],
    [{}, () => ({ isSymbolicLink: true }), 'root_symbolic_link'],
    [{}, () => ({ realpath: '/elsewhere' }), 'root_not_canonical'],
    [{}, () => ({ mode: 0o40755 }), 'root_not_owner_only'],
    [{}, () => ({ uid: 0 }), 'root_not_owner'],
    [{}, () => ({ isDirectory: false }), 'root_not_directory'],
    [{ path: '/fake-home/op/.phantom/private-root', tmpdir: '/fake-home/op/.phantom' }, undefined, 'root_not_test_root'],
    [{ path: `/elsewhere/phantom-rc-private-root-x` }, undefined, 'root_not_in_tmpdir'],
    [{ path: `${REPO}/phantom-rc-private-root-x`, tmpdir: REPO }, undefined, 'root_overlaps_repository'],
    [{ path: '/fake-home/op/.phantom-private/phantom-rc-private-root-x', tmpdir: '/fake-home/op/.phantom-private' }, undefined, 'root_inside_private_evidence'],
    [{ tmpdir: 'relative' }, undefined, 'contract_invalid'],
  ];
  for (const [over, dir, rule] of cases) {
    const r = recorder();
    const ops: Hs01OsOperations = { ...r.ops, inspectDirectory: (p) => {
      if (dir === 'throw') throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return { ...GOOD_DIR(p), ...(dir === undefined ? {} : dir(p)) };
    } };
    const made = createHs01ProcessPrimitive(ops, { ...CONTRACT, ...over }, FIXED_SOURCE);
    assert.ok(!made.ok && made.rules.includes(rule as never), `${rule}: ${made.ok ? 'ok' : made.rules.join(',')}`);
    assert.equal(r.starts.length, 0);
  }
  const r = recorder();
  assert.deepEqual(createHs01ProcessPrimitive({ startChild: r.ops.startChild, signalGroup: r.ops.signalGroup } as unknown as Hs01OsOperations, CONTRACT, FIXED_SOURCE), { ok: false, rules: ['operations_invalid'] });
  assert.deepEqual(createHs01ProcessPrimitive(hs01Ops(r), null as never, FIXED_SOURCE), { ok: false, rules: ['contract_invalid'] });
  assert.deepEqual(createHs01ProcessPrimitive(hs01Ops(r), CONTRACT, undefined as never), { ok: false, rules: ['intent_source_invalid'] });
});

test('HS-01 cwd: a root replaced, changed or gone between creation and the start refuses the start (NO_CHILD, nothing called)', async () => {
  const cases: [(p: string, n: number) => DirectoryIdentity, string][] = [
    [(p, n) => ({ ...GOOD_DIR(p), ino: n > 1 ? '101' : '100' }), 'root_identity_changed'],
    [(p, n) => ({ ...GOOD_DIR(p), dev: n > 1 ? '2' : '1' }), 'root_identity_changed'],
    [(p, n) => ({ ...GOOD_DIR(p), mode: n > 1 ? 0o40777 : 0o40700 }), 'root_rejected:root_not_owner_only'],
    [(p, n) => ({ ...GOOD_DIR(p), isSymbolicLink: n > 1 }), 'root_rejected:root_symbolic_link'],
    [(p, n) => { if (n > 1) throw new Error('gone'); return GOOD_DIR(p); }, 'root_rejected:root_unverifiable'],
  ];
  for (const [dir, reason] of cases) {
    const r = recorder();
    const { primitive, trace } = hs01(r, dir);
    assert.equal((await primitive.requestStart(HS01_SPEC).outcome).kind, 'NO_CHILD', reason);
    assert.equal(r.starts.length, 0, reason);
    const refused = bindingTraceOf(trace)?.events.find((e) => e.type === 'START_REFUSED');
    assert.equal(refused?.detail.reason, reason);
  }
});

test('HS-01 command: only the fixed spec, one start; another command, arguments, environment or an extra cwd field is refused', async () => {
  for (const bad of [{ ...HS01_SPEC, file: '/usr/bin/sleep' }, { ...HS01_SPEC, args: ['x'] }, { ...HS01_SPEC, env: { LC_ALL: 'C', PATH: '/tmp' } }, { ...HS01_SPEC, env: {} }, { ...HS01_SPEC, cwd: '/' }, { ...HS01_SPEC, shell: true }]) {
    const r = recorder();
    const { primitive, trace } = hs01(r);
    assert.equal((await primitive.requestStart(bad as unknown as ProcessRunSpec).outcome).kind, 'NO_CHILD');
    assert.equal(r.starts.length, 0);
    assert.equal(bindingTraceOf(trace)?.events.find((e) => e.type === 'START_REFUSED')?.detail.reason, 'spec_not_hs01');
  }
  const r = recorder();
  const { primitive, trace } = hs01(r);
  primitive.requestStart(HS01_SPEC);
  assert.equal((await primitive.requestStart(HS01_SPEC).outcome).kind, 'NO_CHILD');
  assert.equal(r.starts.length, 1, 'exactly one start');
  assert.equal(bindingTraceOf(trace)?.events.filter((e) => e.type === 'START_REFUSED')[0]?.detail.reason, 'start_count_exceeded');
});

test('Binding provenance: only primitives made by the binding have it; fakes, plain objects, Object.create, Proxy, own methods and copies have none; REAL is impossible here', () => {
  const r = recorder();
  const { primitive, trace } = hs01(r);
  const p = bindingProvenanceOf(primitive);
  assert.ok(p !== undefined && p.factory === 'HS01' && p.operations === 'INJECTED');
  const g = bindingProvenanceOf(createNodeProcessPrimitive(r.ops));
  assert.ok(g !== undefined && g.factory === 'GENERIC' && g.operations === 'INJECTED');
  assert.equal(bindingProvenanceOf(new FakeAsyncPrimitive(new VirtualWorld())), undefined, 'the synthetic fake is never a binding');
  assert.equal(bindingProvenanceOf({ requestStart: primitive.requestStart }), undefined);
  assert.equal(bindingProvenanceOf(Object.create(Object.getPrototypeOf(primitive))), undefined);
  assert.equal(bindingProvenanceOf(new Proxy(primitive, {})), undefined);
  const own = hs01(recorder()).primitive;
  Object.defineProperty(own, 'requestStart', { value: () => ({ outcome: Promise.resolve({ kind: 'NO_CHILD' }) }) });
  assert.equal(bindingProvenanceOf(own), undefined);
  assert.throws(() => {
    (Object.getPrototypeOf(primitive) as { requestStart: unknown }).requestStart = () => undefined;
  }, TypeError);
  // The trace: only the issued token reads; copies and look-alikes do not; the returned events cannot be appended to.
  assert.ok(bindingTraceOf(trace) !== undefined);
  for (const forged of [{}, { ...trace }, bindingTraceOf(trace), { events: [], provenance: p }, null, 'trace']) assert.equal(bindingTraceOf(forged), undefined);
  const events = bindingTraceOf(trace)?.events as unknown as unknown[];
  assert.throws(() => events.push({ type: 'EXIT_OBSERVED' }), TypeError);
  // No primitive in this scope can claim REAL operations (the module's operations are not exported; no default).
  // Final audit fix (reported): three required parameters (operations, contract, intent source); still no default.
  assert.equal(createHs01ProcessPrimitive.length, 3);
});

test('Signal 0 boundary (PROBE_ONLY): SIGTERM / SIGKILL refused before any call; probes only the own group, bounded, never after the release; ESRCH is the only GONE', async () => {
  const r = recorder(4242);
  const { primitive, trace } = hs01(r);
  const ticket = primitive.requestStart(HS01_SPEC);
  r.child.emit('spawn');
  const o = await ticket.outcome;
  assert.equal(o.kind, 'STARTED');
  const h = (o as { handle: AsyncProcessHandle }).handle;
  assert.deepEqual(r.signals, [[4242, 0]], 'one live probe of the own group at the start');
  assert.equal(h.signalGroup('SIGTERM', h.token), 'AUTHORITY_LOST');
  assert.equal(h.signalGroup('SIGKILL', h.token), 'AUTHORITY_LOST');
  assert.equal(h.signalGroup('SIGTERM', Object.freeze({})), 'AUTHORITY_LOST');
  assert.deepEqual(r.signals, [[4242, 0]], 'no termination signal was ever sent');
  assert.equal(bindingTraceOf(trace)?.events.filter((e) => e.type === 'SIGNAL_REFUSED').length, 2);
  r.signalError = 'EPERM';
  assert.equal(h.probeGroup(), 'PRESENT_OR_REUSED', 'EPERM is never GONE');
  r.signalError = 'EINVAL';
  assert.equal(h.probeGroup(), 'UNKNOWN');
  r.signalError = undefined;
  r.child.exitNow(0, null);
  r.groupAlive = false;
  assert.equal(h.probeGroup(), 'GONE', 'ESRCH after the exit');
  assert.equal(r.signals.length, HS01_MAX_GROUP_PROBES);
  assert.equal(h.probeGroup(), 'UNKNOWN', 'probe budget exhausted: no call');
  assert.equal(r.signals.length, HS01_MAX_GROUP_PROBES);
  assert.equal(h.release(), 'RELEASED');
  assert.equal(h.probeGroup(), 'UNKNOWN', 'never after the release');
  assert.equal(r.signals.length, HS01_MAX_GROUP_PROBES);
  assert.ok(r.signals.every(([pgid, sig]) => pgid === 4242 && sig === 0), 'only signal 0 to the own group');
  const probes = bindingTraceOf(trace)?.events.filter((e) => e.type === 'GROUP_PROBE_RESULT').map((e) => [e.detail.result, e.detail.errno]);
  assert.deepEqual(probes, [['PRESENT_OR_REUSED', 'NONE'], ['PRESENT_OR_REUSED', 'EPERM'], ['UNKNOWN', 'OTHER'], ['GONE', 'ESRCH'], ['UNKNOWN', 'NOT_ATTEMPTED'], ['UNKNOWN', 'NOT_ATTEMPTED']]);
});

// --- event chain and evidence authenticity (binding trace + replayed journal) --------------------------------------
const HS_POLICY = { phase: 'task-b-b2-hs01-real-os-safety-closure-test-only' };
function journalWorld(t: TestContext) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const registry = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => registry.close());
  const begun = registry.beginRun('hs01-chain', newNonce());
  assert.ok(begun.ok);
  const uid = fs.statSync(root).uid;
  return { journal: begun.handle.journal, directory: begun.handle.directory, root, uid, text: () => fs.readFileSync(path.join(root, 'runs', 'hs01-chain', OWNERSHIP_JOURNAL_FILE_NAME), 'utf8') };
}
interface Script { readonly startAt?: number; readonly exitAt?: number; readonly closeAt?: number; readonly exitCodes?: boolean; readonly groupGoneAtExit?: boolean; readonly liveGroup?: boolean; readonly exitCode?: number | null; readonly exitSignal?: string | null; readonly intent?: Partial<Hs01IntentIdentity>; readonly callerFunction?: boolean }
async function supervisedHs01(t: TestContext, script: Script = {}) {
  const j = journalWorld(t);
  const r = recorder(4242);
  r.groupAlive = script.liveGroup ?? true;
  // Default: the journal-backed capability (WP1). A caller function only where a test makes the source lie.
  const link = new IntentLink(j.journal);
  link.override = script.intent ?? {};
  const cap = issueHs01IntentCapability(j.journal);
  assert.ok(cap.ok);
  const { primitive, trace } = hs01(r, undefined, script.intent === undefined && script.callerFunction !== true ? cap.capability : link.source);
  const ownership = new ProcessOwnershipRegistry(1);
  assert.ok(ownership.attachJournal(script.intent === undefined && script.callerFunction !== true ? j.journal : link));
  const world = new VirtualWorld();
  world.schedule(script.startAt ?? 1, () => r.child.emit('spawn'));
  world.schedule(script.exitAt ?? 5, () => {
    if (script.groupGoneAtExit ?? true) r.groupAlive = false;
    if (script.exitCodes === false) r.child.emit('exit', 0, null);
    else r.child.exitNow(script.exitSignal != null ? null : (script.exitCode ?? 0), script.exitSignal ?? null);
  });
  if (script.closeAt !== null) world.schedule(script.closeAt ?? 6, () => r.child.emit('close'));
  const run = await world.run(superviseProcessAsync(primitive, world, HS01_SPEC, undefined, { policy: POLICY, ownership }));
  await world.run(world.until(world.now() + 1000).fired);
  return { r, run, trace, text: j.text(), session: j.journal.session };
}
const chainOf = (x: { trace: object; text: string; session: string }) => assembleHs01EventChain({ trace: x.trace, journalText: x.text, journalRunId: 'hs01-chain', session: x.session, run: { ciRunId: '42173526448', attempt: 1 } });

test('Event chain: a clean HS-01 run (fake OS) gives a COMPLETE chain joined to the journal; group configured, observed live and GONE; cwd = root; provenance INJECTED', async (t) => {
  const x = await supervisedHs01(t);
  assert.equal(x.run.childState, 'REAPED');
  const c = chainOf(x);
  assert.equal(c.status, 'COMPLETE', c.reasons.join(','));
  assert.deepEqual(c.claims, { groupConfigured: true, groupObservedLive: 'OBSERVED', groupGoneAfterExit: true, cwd: ROOT, intentSource: 'JOURNAL_CAPABILITY' });
  assert.deepEqual(c.provenance && { factory: c.provenance.factory, operations: c.provenance.operations }, { factory: 'HS01', operations: 'INJECTED' });
  assert.deepEqual(c.events.map((e) => e.type), ['CWD_CONTRACT_BOUND', 'START_REQUESTED', 'START_INTENT_BOUND', 'PROCESS_GROUP_CONFIGURED', 'CHILD_CWD_CONFIGURED', 'START_CONFIRMED', 'GROUP_PROBE_RESULT', 'EXIT_OBSERVED', 'REAP_CONFIRMED', 'GROUP_PROBE_RESULT', 'HANDLE_RELEASED', 'CLOSE_OBSERVED', 'JOURNAL_REPLAY_CONFIRMED']);
  for (const e of c.events) assert.ok(e.run.ciRunId === '42173526448' && e.run.attempt === 1 && e.recordId === 1);
  const orders = c.events.filter((e) => e.source === 'BINDING').map((e) => e.bindingOrder as number);
  assert.deepEqual(orders, [...orders].sort((a, b) => a - b), 'monotonic binding order');
  const jseq = (type: string) => c.events.find((e) => e.type === type)?.journalSeq;
  assert.deepEqual([jseq('START_REQUESTED'), jseq('START_CONFIRMED'), jseq('REAP_CONFIRMED'), jseq('HANDLE_RELEASED'), jseq('JOURNAL_REPLAY_CONFIRMED')], [0, 1, 2, 4, 5]);
});

test('Event chain invariants: close before exit / no close -> NOT_PROVEN; exit before start, no reap, group alive, no release, journal mismatch -> RECOVERY_REQUIRED; foreign traces -> REFUSED', async (t) => {
  const closeFirst = chainOf(await supervisedHs01(t, { closeAt: 3, exitAt: 5 }));
  assert.equal(closeFirst.status, 'NOT_PROVEN');
  assert.ok(closeFirst.reasons.includes('close_before_exit'));
  const noClose = chainOf(await supervisedHs01(t, { closeAt: null as unknown as number }));
  assert.equal(noClose.status, 'NOT_PROVEN');
  assert.ok(noClose.reasons.includes('close_not_observed'));
  const exitFirst = chainOf(await supervisedHs01(t, { exitAt: 1, startAt: 2 }));
  assert.equal(exitFirst.status, 'RECOVERY_REQUIRED');
  assert.ok(exitFirst.reasons.includes('exit_before_start'), exitFirst.reasons.join(','));
  const noReap = chainOf(await supervisedHs01(t, { exitCodes: false }));
  assert.equal(noReap.status, 'RECOVERY_REQUIRED');
  assert.ok(noReap.reasons.includes('reap_not_confirmed'));
  const alive = chainOf(await supervisedHs01(t, { groupGoneAtExit: false }));
  assert.equal(alive.status, 'RECOVERY_REQUIRED');
  assert.ok(alive.reasons.includes('group_not_gone') && alive.reasons.includes('journal_lifecycle_mismatch'), alive.reasons.join(','));
  // No supervisor: started and exited, never probed after the exit nor released.
  const r = recorder();
  const bare = hs01(r);
  bare.primitive.requestStart(HS01_SPEC);
  r.child.emit('spawn');
  r.child.exitNow(0, null);
  r.child.emit('close');
  const j = journalWorld(t);
  const unreleased = assembleHs01EventChain({ trace: bare.trace, journalText: j.text(), journalRunId: 'hs01-chain', session: j.journal.session, run: { ciRunId: '1', attempt: 1 } });
  assert.equal(unreleased.status, 'RECOVERY_REQUIRED');
  assert.ok(unreleased.reasons.includes('release_not_confirmed') && unreleased.reasons.includes('group_not_gone'));
  // A clean trace with another run's journal: the correspondence fails.
  const a = await supervisedHs01(t);
  const b = await supervisedHs01(t);
  const mixed = assembleHs01EventChain({ trace: a.trace, journalText: b.text, journalRunId: 'hs01-chain', session: a.session, run: { ciRunId: '1', attempt: 1 } });
  assert.equal(mixed.status, 'RECOVERY_REQUIRED');
  // Synthetic / forged traces are refused.
  for (const forged of [{}, bindingTraceOf(a.trace), { events: chainOf(a).events }, new FakeAsyncPrimitive(new VirtualWorld())])
    assert.deepEqual(assembleHs01EventChain({ trace: forged, journalText: a.text, journalRunId: 'hs01-chain', session: a.session, run: { ciRunId: '1', attempt: 1 } }).reasons, ['trace_not_binding_issued']);
});

test('Event chain A04: a short-lived child whose live probe did not answer PRESENT is NOT_PROVEN for group formation, not a failure of the chain', async (t) => {
  const x = await supervisedHs01(t, { liveGroup: false });
  const c = chainOf(x);
  assert.equal(c.claims.groupObservedLive, 'NOT_PROVEN');
  assert.equal(c.claims.groupConfigured, true);
  assert.equal(c.claims.groupGoneAfterExit, true);
  assert.equal(c.status, 'COMPLETE', c.reasons.join(','));
  assert.ok(c.reasons.includes('group_probe_gone_before_exit_observed'));
});

// A candidate assembled from a clean fake-OS run. FABRICATED for the contract: the provenance is INJECTED.
function candidateFrom(x: { trace: object; text: string; session: string }, over: (c: Record<string, any>) => void = () => undefined) {
  const c = chainOf(x);
  const sha = 'b'.repeat(40);
  const base: Record<string, any> = {
    format: REAL_OS_EVIDENCE_FORMAT,
    environmentKind: 'REAL_OS',
    authorization: { humanDecision: 'B2_HS01_REAL_OS_EXECUTION_AUTHORIZED', decisionId: 'HD-B2-HS01-SYNTHETIC', scope: 'TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY', reviewedCommitSha: sha, authorizedBy: 'human' },
    execution: { commitSha: sha, ci: { runId: '42173526448', runAttempt: 1, workflow: '.github/workflows/os-lifecycle-harness.yml', event: 'workflow_dispatch' }, runner: { os: 'Linux', kernel: '6.8.0-fixture', image: 'ubuntu-24.04' }, nodeVersion: 'v26.13.0' },
    scenarioId: 'HS-01-start-exit',
    command: { file: '/usr/bin/true', args: [], env: { LC_ALL: 'C' }, shell: false },
    binding: { kind: 'NODE_OS_PROCESS_BINDING' },
    journal: { runId: 'hs01-chain', session: x.session, digest: `sha256:${createHashHex(x.text)}`, text: x.text },
    observations: { startIntentRecordId: 1, start: 'STARTED', groupConfigured: c.claims.groupConfigured, newProcessGroup: c.claims.groupObservedLive === 'OBSERVED', exit: { code: 0 }, closeObserved: true, reap: 'REAP_CONFIRMED', group: 'GONE', release: 'RELEASED', signalsSent: [] },
    events: JSON.parse(JSON.stringify(c.events)),
    cleanup: { rules: [], unresolvedInMemory: 0, unreapedChildren: 0, uncorroborated: [] },
    recoveryRequired: false,
    emergencyStop: [],
    scenarioVerdict: 'OBSERVED_AS_EXPECTED',
    limitations: ['FABRICATED CONTRACT FIXTURE (fake OS operations, not a real-OS observation)', ...(c.claims.groupObservedLive === 'OBSERVED' ? [] : ['A04_GROUP_FORMATION_NOT_PROVEN'])],
  };
  over(base);
  return { ...base, integrity: { digest: realOsCandidateDigest(base) } };
}
const createHashHex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const HS01_POLICY = (() => {
  const live = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../prep-policy.json'), 'utf8')) as Record<string, unknown>;
  return { ...live, phase: 'task-b-b2-limited-os-hs01-execution', implementationAuthorizationScope: 'TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY', implementationAllowed: [...HS01_POLICY_ITEMS_REQUIRED], implementationDenied: [], note: HS_POLICY.phase };
})();

test('Evidence authenticity: data contract SATISFIED, chain COMPLETE, but INJECTED operations are never real; issuance REFUSED; self-declared data alone is never verified', async (t) => {
  const x = await supervisedHs01(t);
  const live = { trace: x.trace, approvedRoot: ROOT };
  const cand = candidateFrom(x);
  const a = assessRealOsEvidenceAuthenticity(cand, HS01_POLICY, live);
  assert.equal(a.data.contract, 'SATISFIED', a.data.failures.join(','));
  assert.equal(a.chain?.status, 'COMPLETE');
  assert.deepEqual(a.failures, ['binding_not_real_operations']);
  assert.equal(a.authenticity, 'NOT_VERIFIED');
  assert.deepEqual(issueRealOsVerifiedEvidence(cand, HS01_POLICY, live), { status: 'REFUSED', reasons: ['real_os_verified_issuance_not_authorized_in_this_scope', 'binding_not_real_operations'], contract: 'SATISFIED', authenticity: 'NOT_VERIFIED' });
  // Self-declared only (no live observation).
  assert.deepEqual(assessRealOsEvidenceAuthenticity(cand, HS01_POLICY).failures, ['binding_observation_not_verified']);
  // The live object must be the issued trace, not data that looks like it.
  assert.ok(assessRealOsEvidenceAuthenticity(cand, HS01_POLICY, { trace: JSON.parse(JSON.stringify(a.chain)), approvedRoot: ROOT }).failures.includes('binding_observation_not_verified'));
});

test('Evidence authenticity: reordered or edited events, self-declared fields that disagree with the binding, an unsupported A04 claim, another cwd, an incomplete chain', async (t) => {
  const x = await supervisedHs01(t);
  const live = { trace: x.trace, approvedRoot: ROOT };
  const fails = (over: (c: Record<string, any>) => void, l: { trace: unknown; approvedRoot: string } = live) => assessRealOsEvidenceAuthenticity(candidateFrom(x, over), HS01_POLICY, l).failures;
  assert.ok(fails((c) => c.events.reverse()).includes('event_trace_mismatch'));
  assert.ok(fails((c) => c.events.splice(10, 1)).includes('event_trace_mismatch'), 'a missing CLOSE');
  assert.ok(fails((c) => (c.events[6].type = 'CLOSE_OBSERVED')).includes('event_trace_mismatch'));
  assert.ok(fails((c) => c.events.splice(0, 1)).includes('event_trace_mismatch'), 'a missing CWD contract record');
  assert.ok(fails((c) => (c.events[0].detail.cwd = '/tmp')).includes('event_trace_mismatch'), 'an edited CWD contract record');
  assert.ok(fails((c) => (c.observations.closeObserved = false)).includes('self_declared_observation_mismatch'));
  assert.ok(fails((c) => (c.observations.newProcessGroup = false)).includes('a04_claim_unsupported'));
  assert.ok(fails(() => undefined, { trace: x.trace, approvedRoot: '/fake-tmp/phantom-rc-private-root-other' }).includes('cwd_not_approved_root'));
  // A04 NOT_PROVEN must be declared as such.
  const y = await supervisedHs01(t, { liveGroup: false });
  const yl = { trace: y.trace, approvedRoot: ROOT };
  assert.deepEqual(assessRealOsEvidenceAuthenticity(candidateFrom(y), HS01_POLICY, yl).failures, ['binding_not_real_operations']);
  assert.ok(assessRealOsEvidenceAuthenticity(candidateFrom(y, (c) => ((c.observations.newProcessGroup = true), (c.limitations = c.limitations.slice(0, 1)))), HS01_POLICY, yl).failures.includes('a04_claim_unsupported'));
  // An incomplete chain (no close) can never be verified.
  const z = await supervisedHs01(t, { closeAt: null as unknown as number });
  assert.ok(assessRealOsEvidenceAuthenticity(candidateFrom(z), HS01_POLICY, { trace: z.trace, approvedRoot: ROOT }).failures.includes('event_sequence_invalid'));
});

// --- HS-01 evidence integrity final audit fix (CHANGES_REQUIRED on f442fc5) -----------------------------------------
test('Fix 1 the observed exit decides: exit code 1 or a signal exit declared as code 0 is NOT_VERIFIED; forged event details are detected', async (t) => {
  for (const script of [{ exitCode: 1 }, { exitSignal: 'SIGKILL' }] as const) {
    const x = await supervisedHs01(t, script);
    const live = { trace: x.trace, approvedRoot: ROOT };
    const c = chainOf(x);
    const observed = c.events.find((e) => e.type === 'EXIT_OBSERVED')?.detail;
    assert.deepEqual(observed, 'exitCode' in script ? { code: 1 } : { signal: 'SIGKILL' });
    // Candidate keeps the honest events but declares a clean exit.
    const declared0 = assessRealOsEvidenceAuthenticity(candidateFrom(x), HS01_POLICY, live);
    assert.equal(declared0.authenticity, 'NOT_VERIFIED');
    assert.ok(declared0.failures.includes('observed_exit_not_clean') && declared0.failures.includes('exit_observation_mismatch'), declared0.failures.join(','));
    // Candidate also rewrites the EXIT event detail to code 0: the event comparison catches it.
    const forged = assessRealOsEvidenceAuthenticity(candidateFrom(x, (k) => { const e = k.events.find((v: { type: string }) => v.type === 'EXIT_OBSERVED'); e.detail = { code: 0 }; }), HS01_POLICY, live);
    assert.ok(forged.failures.includes('event_trace_mismatch') && forged.failures.includes('observed_exit_not_clean'), forged.failures.join(','));
    // An honest candidate (declares what was observed) still fails: the exit was not clean.
    const honest = assessRealOsEvidenceAuthenticity(candidateFrom(x, (k) => (k.observations.exit = observed)), HS01_POLICY, live);
    assert.ok(honest.failures.includes('observed_exit_not_clean') && !honest.failures.includes('exit_observation_mismatch'));
    assert.equal(issueRealOsVerifiedEvidence(candidateFrom(x), HS01_POLICY, live).status, 'REFUSED');
  }
});

test('Fix 1 every event field is compared: a changed, missing or added detail (incl. afterExit, pid, cwd) is event_trace_mismatch', async (t) => {
  const x = await supervisedHs01(t);
  const live = { trace: x.trace, approvedRoot: ROOT };
  const base = assessRealOsEvidenceAuthenticity(candidateFrom(x), HS01_POLICY, live);
  assert.deepEqual(base.failures, ['binding_not_real_operations']);
  const idx = (k: Record<string, any>, type: string, n = 0) => k.events.filter((e: { type: string }) => e.type === type)[n];
  const mutations: [string, (k: Record<string, any>) => void][] = [
    ['afterExit flipped on the GONE probe', (k) => (idx(k, 'GROUP_PROBE_RESULT', 1).detail.afterExit = false)],
    ['probe result changed', (k) => (idx(k, 'GROUP_PROBE_RESULT', 0).detail.result = 'GONE')],
    ['pid removed', (k) => delete idx(k, 'START_CONFIRMED').detail.pid],
    ['cwd changed', (k) => (idx(k, 'CHILD_CWD_CONFIGURED').detail.cwd = '/tmp')],
    ['detached removed', (k) => delete idx(k, 'PROCESS_GROUP_CONFIGURED').detail.detached],
    ['extra detail added', (k) => (idx(k, 'HANDLE_RELEASED').detail.extra = true)],
    ['close afterExit removed', (k) => delete idx(k, 'CLOSE_OBSERVED').detail.afterExit],
    ['run attempt changed', (k) => (idx(k, 'EXIT_OBSERVED').run.attempt = 2)],
    ['journal seq removed', (k) => delete idx(k, 'REAP_CONFIRMED').journalSeq],
  ];
  for (const [name, mut] of mutations) {
    const a = assessRealOsEvidenceAuthenticity(candidateFrom(x, mut), HS01_POLICY, live);
    assert.ok(a.failures.includes('event_trace_mismatch'), `${name}: ${a.failures.join(',')}`);
    assert.equal(a.authenticity, 'NOT_VERIFIED');
  }
});

test('Fix 2 a start is bound to its durable START_INTENT: no intent or a reused intent refuses the start; a mixed trace / journal is RECOVERY_REQUIRED', async (t) => {
  // No intent / a malformed or reused intent: the binding refuses before any call.
  const shared = freshIntent();
  {
    const r0 = recorder();
    const first = hs01(r0, undefined, () => shared);
    first.primitive.requestStart(HS01_SPEC);
    assert.equal(r0.starts.length, 1);
  }
  for (const [source, reason] of [[() => undefined, 'no_durable_intent'], [() => ({ ...FIXED_INTENT, session: 'not-hex' }), 'no_durable_intent'], [() => ({ ...FIXED_INTENT, command: '/usr/bin/sleep 1' }), 'no_durable_intent'], [() => { throw new Error('x'); }, 'no_durable_intent'], [() => shared, 'intent_already_used']] as const) {
    const r = recorder();
    const { primitive, trace } = hs01(r, undefined, source as Hs01IntentSource);
    assert.equal((await primitive.requestStart(HS01_SPEC).outcome).kind, 'NO_CHILD');
    assert.equal(r.starts.length, 0);
    assert.equal(bindingTraceOf(trace)?.events.find((e) => e.type === 'START_REFUSED')?.detail.reason, reason);
  }
  // Two clean runs: each trace with its own journal is COMPLETE; crossed, they are rejected.
  const a = await supervisedHs01(t);
  const b = await supervisedHs01(t);
  assert.equal(chainOf(a).status, 'COMPLETE');
  assert.equal(chainOf(b).status, 'COMPLETE');
  for (const [trace, text, session] of [[a.trace, b.text, b.session], [a.trace, b.text, a.session], [b.trace, a.text, a.session]] as const) {
    const c = assembleHs01EventChain({ trace, journalText: text, journalRunId: 'hs01-chain', session, run: { ciRunId: '1', attempt: 1 } });
    assert.equal(c.status, 'RECOVERY_REQUIRED');
    assert.ok(c.reasons.some((x) => ['session_mismatch', 'intent_not_in_journal', 'start_identity_mismatch'].includes(x)), c.reasons.join(','));
  }
  // The intent source reported another record or session than the journal holds.
  for (const intent of [{ recordId: 7 }, { session: 'ffffffffffffffff' }]) {
    const x = await supervisedHs01(t, { intent });
    const c = chainOf(x);
    assert.equal(c.status, 'RECOVERY_REQUIRED', JSON.stringify(intent));
    assert.ok(c.reasons.includes('intent_not_in_journal') || c.reasons.includes('session_mismatch'), c.reasons.join(','));
  }
});

test('Fix 2 the candidate\'s record id and session are not trusted: they must equal what the binding bound', async (t) => {
  const x = await supervisedHs01(t);
  const live = { trace: x.trace, approvedRoot: ROOT };
  const f1 = assessRealOsEvidenceAuthenticity(candidateFrom(x, (k) => (k.observations.startIntentRecordId = 2)), HS01_POLICY, live).failures;
  assert.ok(f1.includes('start_identity_mismatch'), f1.join(','));
  // A candidate pointing at another run's journal (other session) fails the chain and the identity.
  const y = await supervisedHs01(t);
  const f2 = assessRealOsEvidenceAuthenticity(candidateFrom(x, (k) => ((k.journal.text = y.text), (k.journal.session = y.session), (k.journal.digest = `sha256:${createHashHex(y.text)}`))), HS01_POLICY, live).failures;
  assert.ok(f2.includes('start_identity_mismatch') && f2.includes('event_sequence_invalid'), f2.join(','));
});

test('Fix 3 A04 is three independent results: a declared NOT_PROVEN (b) fails nothing else, is never reported as formed; (a) and (c) are required; contradictions are refused', async (t) => {
  const y = await supervisedHs01(t, { liveGroup: false });
  const yl = { trace: y.trace, approvedRoot: ROOT };
  const ok = assessRealOsEvidenceAuthenticity(candidateFrom(y), HS01_POLICY, yl);
  assert.equal(ok.data.contract, 'SATISFIED', ok.data.failures.join(','));
  assert.deepEqual(ok.failures, ['binding_not_real_operations']);
  assert.deepEqual(ok.a04, { groupConfigured: 'OBSERVED_CONSISTENT', groupObservedLive: 'NOT_PROVEN', groupGoneAfterExit: 'OBSERVED_CONSISTENT' });
  // Claiming (b) observed while the binding did not observe it: CONTRADICTED.
  const claim = assessRealOsEvidenceAuthenticity(candidateFrom(y, (k) => ((k.observations.newProcessGroup = true), (k.limitations = k.limitations.slice(0, 1)))), HS01_POLICY, yl);
  assert.equal(claim.a04?.groupObservedLive, 'CONTRADICTED');
  assert.ok(claim.failures.includes('a04_claim_unsupported'));
  // NOT_PROVEN without the declared limitation: the data contract refuses.
  const undeclared = assessRealOsEvidenceAuthenticity(candidateFrom(y, (k) => (k.limitations = k.limitations.slice(0, 1))), HS01_POLICY, yl);
  assert.ok(undeclared.data.failures.includes('new_process_group_not_observed'));
  // (a) missing in the candidate.
  const noConf = assessRealOsEvidenceAuthenticity(candidateFrom(y, (k) => (k.observations.groupConfigured = false)), HS01_POLICY, yl);
  assert.ok(noConf.data.failures.includes('group_not_configured') && noConf.failures.includes('a04_claim_unsupported'));
  assert.equal(noConf.a04?.groupConfigured, 'MISSING');
  // (c) claimed GONE while the binding saw no GONE after the exit: CONTRADICTED.
  const alive = await supervisedHs01(t, { groupGoneAtExit: false });
  const ga = assessRealOsEvidenceAuthenticity(candidateFrom(alive), HS01_POLICY, { trace: alive.trace, approvedRoot: ROOT });
  assert.equal(ga.a04?.groupGoneAfterExit, 'CONTRADICTED');
  assert.ok(ga.failures.includes('a04_claim_unsupported'));
  // Observed (b): consistent.
  const x = await supervisedHs01(t);
  assert.deepEqual(assessRealOsEvidenceAuthenticity(candidateFrom(x), HS01_POLICY, { trace: x.trace, approvedRoot: ROOT }).a04, { groupConfigured: 'OBSERVED_CONSISTENT', groupObservedLive: 'OBSERVED_CONSISTENT', groupGoneAfterExit: 'OBSERVED_CONSISTENT' });
});

// A journal written line by line with valid digests (consistent, self-declared): used to isolate each identity check.
function craftedJournal(session: string, pid: number, recordId = 1): string {
  let prev = 'GENESIS';
  let text = '';
  const events = ['START_INTENT', 'START_CONFIRMED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED'];
  events.forEach((event, seq) => {
    const rec = { attempt: recordId, event, prev, recordId, runId: 'hs01-chain', seq, session, v: 'ownership-journal/v1', ...(event === 'START_INTENT' ? { command: '/usr/bin/true' } : {}), ...(event === 'START_CONFIRMED' ? { pid } : {}) };
    const digest = `sha256:${createHashHex(canonicalJson(rec) as string)}`;
    text += `${canonicalJson({ ...rec, digest }) as string}\n`;
    prev = digest;
  });
  return text;
}

test('Fix 2 each identity check on its own: unbound start, session, pid of START_CONFIRMED (a consistent crafted journal passes only with the observed pid)', async (t) => {
  const S = 'aaaaaaaaaaaaaaaa';
  const x = await supervisedHs01(t, { intent: { session: S } });
  const at = (text: string, session = S) => assembleHs01EventChain({ trace: x.trace, journalText: text, journalRunId: 'hs01-chain', session, run: { ciRunId: '1', attempt: 1 } });
  // Positive control: a journal consistent with the binding's identity (session, record, command, pid) is COMPLETE.
  // This shows the checks are consistency between sources, not authentication of the journal.
  assert.equal(at(craftedJournal(S, 4242)).status, 'COMPLETE', at(craftedJournal(S, 4242)).reasons.join(','));
  const pid = at(craftedJournal(S, 9999));
  assert.equal(pid.status, 'RECOVERY_REQUIRED');
  assert.deepEqual(pid.reasons, ['start_identity_mismatch']);
  const sess = at(craftedJournal(S, 4242), 'bbbbbbbbbbbbbbbb');
  assert.equal(sess.status, 'RECOVERY_REQUIRED');
  assert.ok(sess.reasons.includes('session_mismatch'), sess.reasons.join(','));
  const rec2 = at(craftedJournal(S, 4242, 2));
  assert.ok(rec2.reasons.includes('intent_not_in_journal'), rec2.reasons.join(','));
  // A start the binding never bound (refused: no durable intent) is never a lifecycle of that journal.
  const r = recorder();
  const unbound = hs01(r, undefined, () => undefined);
  await unbound.primitive.requestStart(HS01_SPEC).outcome;
  const u = assembleHs01EventChain({ trace: unbound.trace, journalText: craftedJournal(S, 4242), journalRunId: 'hs01-chain', session: S, run: { ciRunId: '1', attempt: 1 } });
  assert.equal(u.status, 'REFUSED');
  assert.ok(u.reasons.includes('start_not_bound_to_intent') && u.reasons.includes('start_refused:no_durable_intent'), u.reasons.join(','));
});

// --- HS-01 real OS wiring preparation, WP1: trusted (journal-backed) intent ------------------------------------------
test('WP1 the intent capability is issued only for a live, open durable journal (no caller path); look-alikes, proxies, closed and broken journals are refused', (t) => {
  const j = journalWorld(t);
  assert.ok(issueHs01IntentCapability(j.journal).ok);
  // Gate A fix: one parameter, the journal object; a run / directory record is not a journal.
  assert.equal(issueHs01IntentCapability.length, 1);
  const cases: [unknown, string][] = [
    [{ journal: j.journal, directory: j.directory, runId: 'hs01-chain' }, 'journal_not_issued_durable_journal'],
    [{ durable: true, session: 'a'.repeat(16), runId: 'hs01-chain', append: () => true, open: true, broken: false }, 'journal_not_issued_durable_journal'],
    [Object.create(DurableOwnershipJournal.prototype), 'journal_not_issued_durable_journal'],
    [new Proxy(j.journal, {}), 'journal_not_issued_durable_journal'],
    [null, 'journal_not_issued_durable_journal'],
  ];
  for (const [journal, rule] of cases) assert.deepEqual(issueHs01IntentCapability(journal as never), { ok: false, rule }, rule);
  // A broken journal (an append failed) never issues a capability.
  const failing = DurableOwnershipJournal.open({ directory: j.directory, runId: 'hs01-chain', uid: j.uid, fault: () => { throw new Error('disk'); } });
  assert.equal(failing.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' }), false);
  assert.deepEqual(issueHs01IntentCapability(failing), { ok: false, rule: 'journal_broken' });
  failing.close();
  assert.deepEqual(issueHs01IntentCapability(failing), { ok: false, rule: 'journal_closed' });
  // A forged token is not a capability.
  assert.deepEqual(createHs01ProcessPrimitive(hs01Ops(recorder()), CONTRACT, Object.freeze({})), { ok: false, rules: ['intent_source_invalid'] });
});

test('WP1 the start needs the durable START_INTENT read back from the journal file right before it: none, another command, a later event, another run or a used intent refuse the start', async (t) => {
  const refusedWith = async (j: ReturnType<typeof journalWorld>, before: () => void) => {
    const cap = issueHs01IntentCapability(j.journal);
    assert.ok(cap.ok);
    const r = recorder();
    const { primitive, trace } = hs01(r, undefined, cap.capability);
    before();
    assert.equal((await primitive.requestStart(HS01_SPEC).outcome).kind, 'NO_CHILD');
    assert.equal(r.starts.length, 0);
    return bindingTraceOf(trace)?.events.find((e) => e.type === 'START_REFUSED')?.detail.reason;
  };
  // Nothing journaled yet.
  assert.equal(await refusedWith(journalWorld(t), () => undefined), 'no_durable_intent');
  // An intent for another command.
  { const j = journalWorld(t); assert.equal(await refusedWith(j, () => assert.ok(j.journal.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/sleep 1' }))), 'no_durable_intent'); }
  // The intent is not the last durable line (something happened after it).
  { const j = journalWorld(t); assert.equal(await refusedWith(j, () => { assert.ok(j.journal.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' })); assert.ok(j.journal.append({ recordId: 1, attempt: 1, event: 'START_STATE_UNKNOWN' })); }), 'no_durable_intent'); }
  // Two runs: the capability of run A, the intent written to run B.
  { const a = journalWorld(t); const b = journalWorld(t); assert.equal(await refusedWith(a, () => assert.ok(b.journal.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' }))), 'no_durable_intent'); }
  // A clean supervised run consumed its intent; the same capability cannot start again (the last line is RESOLVED).
  const x = await supervisedHs01(t);
  assert.equal(chainOf(x).claims.intentSource, 'JOURNAL_CAPABILITY');
  assert.equal(chainOf(x).status, 'COMPLETE', chainOf(x).reasons.join(','));
});

test('WP1 a journal-backed start fixes run and intent line: the chain refuses another intent line digest; a caller-function source is never trusted for evidence', async (t) => {
  const x = await supervisedHs01(t);
  const bound = bindingTraceOf(x.trace)?.events.find((e) => e.type === 'START_INTENT_BOUND')?.detail;
  assert.equal(bound?.source, 'JOURNAL_CAPABILITY');
  assert.equal(bound?.runId, 'hs01-chain');
  assert.match(String(bound?.intentDigest), /^sha256:[0-9a-f]{64}$/);
  // Same session / record / command / pid, but a different intent line (attempt differs): digest mismatch.
  const crafted = (() => {
    let prev = 'GENESIS';
    let text = '';
    ['START_INTENT', 'START_CONFIRMED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED'].forEach((event, seq) => {
      const rec = { attempt: 9, event, prev, recordId: 1, runId: 'hs01-chain', seq, session: x.session, v: 'ownership-journal/v1', ...(event === 'START_INTENT' ? { command: '/usr/bin/true' } : {}), ...(event === 'START_CONFIRMED' ? { pid: 4242 } : {}) };
      const digest = `sha256:${createHashHex(canonicalJson(rec) as string)}`;
      text += `${canonicalJson({ ...rec, digest }) as string}\n`;
      prev = digest;
    });
    return text;
  })();
  const c = assembleHs01EventChain({ trace: x.trace, journalText: crafted, journalRunId: 'hs01-chain', session: x.session, run: { ciRunId: '1', attempt: 1 } });
  assert.equal(c.status, 'RECOVERY_REQUIRED');
  assert.deepEqual(c.reasons, ['intent_digest_mismatch']);
  // The same lifecycle with a caller function as the intent source: consistent chain, but never trusted.
  const y = await supervisedHs01(t, { callerFunction: true });
  assert.equal(chainOf(y).claims.intentSource, 'CALLER_FUNCTION');
  const a = assessRealOsEvidenceAuthenticity(candidateFrom(y), HS01_POLICY, { trace: y.trace, approvedRoot: ROOT });
  assert.deepEqual(a.failures, ['binding_not_real_operations', 'intent_source_not_trusted']);
  assert.equal(issueRealOsVerifiedEvidence(candidateFrom(y), HS01_POLICY, { trace: y.trace, approvedRoot: ROOT }).status, 'REFUSED');
});

// --- B2 HS-01 execution entry (Authorization TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY) -------------------------------
// Fake OS operations only: the fake child "starts" when the test emits its start event. The run root is a fresh private
// test root (the run registry writes its journal there). Every context value is synthetic (fictional ids and logins).
const E_SHA = 'c'.repeat(40);
const E_POLICY_TEXT = JSON.stringify(HS01_POLICY);
const E_SHA256 = (s: string) => `sha256:${createHashHex(s)}`;
function eAuthorization(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: HS01_AUTHORIZATION_FORMAT,
    humanDecision: 'B2_HS01_REAL_OS_EXECUTION_AUTHORIZED',
    decisionId: 'HD-B2-HS01-SYNTHETIC',
    scope: 'TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY',
    phase: 'task-b-b2-limited-os-hs01-execution',
    authorizedBy: 'human',
    reviewedCommitSha: E_SHA,
    scenarios: ['HS-01-start-exit'],
    command: { file: '/usr/bin/true', args: [], env: { LC_ALL: 'C' }, shell: false },
    maxProcesses: 1,
    limits: { ...HS01_EXECUTION_CONTRACT.limits },
    workflow: '.github/workflows/os-lifecycle-harness.yml',
    githubEnvironment: 'phantom-os-lifecycle-hs01',
    policySha256: E_SHA256(E_POLICY_TEXT),
    ...over,
  };
}
function eSources(edit: (s: Record<string, any>) => void = () => undefined): Hs01ContextSources {
  const s: Record<string, any> = {
    env: {
      GITHUB_ACTIONS: 'true',
      GITHUB_ACTOR: 'synthetic-dispatcher',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_JOB: 'hs01-real-os',
      GITHUB_REPOSITORY: 'nobu-13/phantom-repro',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_RUN_ID: '42000000001',
      GITHUB_SHA: E_SHA,
      GITHUB_WORKFLOW_REF: 'nobu-13/phantom-repro/.github/workflows/os-lifecycle-harness.yml@refs/heads/main',
      PHANTOM_HS01_AUTHORIZATION: JSON.stringify(eAuthorization()),
      RUNNER_ENVIRONMENT: 'github-hosted',
    },
    checkout: { headText: `${E_SHA}\n`, policyText: E_POLICY_TEXT },
    github: {
      environment: { name: 'phantom-os-lifecycle-hs01', protection_rules: [{ type: 'required_reviewers', prevent_self_review: true, reviewers: [{ type: 'User', reviewer: { login: 'synthetic-reviewer' } }] }] },
      approvals: [{ environments: [{ name: 'phantom-os-lifecycle-hs01' }], state: 'approved', user: { login: 'synthetic-reviewer' }, comment: 'synthetic' }],
      approvalsForRunId: '42000000001',
    },
    runtime: { os: 'Linux', kernel: '6.8.0-synthetic', image: 'ubuntu-24.04', nodeVersion: 'v26.13.0' },
  };
  edit(s);
  return s as unknown as Hs01ContextSources;
}
const withAuth = (over: Record<string, unknown>) => (s: Record<string, any>) => (s.env.PHANTOM_HS01_AUTHORIZATION = JSON.stringify(eAuthorization(over)));
const E_EXE: ExecutableProbe = { realpath: (f) => f, lstat: () => ({ isFile: true, isSymbolicLink: false, uid: 0, mode: 0o100755, dev: 7, ino: 70 }) };
// The uid of the running process (POSIX: Ubuntu and macOS). Not the owner of the OS tmpdir: /tmp on Linux is owned by
// root, while the test roots are created by (and owned by) the running user.
function runUid(): number {
  const getuid = process.getuid;
  if (typeof getuid !== 'function') throw new Error('a POSIX process uid is required');
  return getuid.call(process);
}
function eRootProbe(over: Partial<{ mode: number; tmp: string; uid: number }> = {}): RootProbe {
  return {
    tmpdirRealpath: () => over.tmp ?? fs.realpathSync(os.tmpdir()),
    realpath: (p) => fs.realpathSync(p),
    lstat: (p) => {
      const st = fs.lstatSync(p);
      return { isDirectory: st.isDirectory(), isSymbolicLink: st.isSymbolicLink(), uid: st.uid, mode: over.mode ?? st.mode };
    },
    uid: () => over.uid ?? runUid(),
    identity: (p) => realIdentity(p),
  };
}
// The device / inode / owner of a directory as the file system reports them (read only).
function realIdentity(p: string): { dev: string; ino: string; uid: number } {
  const st = fs.lstatSync(p, { bigint: true });
  return { dev: String(st.dev), ino: String(st.ino), uid: Number(st.uid) };
}
const NO_REJECTIONS = { subscribe: () => () => undefined };
interface EntryWorld {
  readonly r: Recorder;
  readonly calls: Hs01PrimitiveRequest[];
  readonly traces: object[];
  readonly root: string;
  readonly repo: string;
}
// The provider of a synthetic run: issues the journal capability and builds the HS-01 primitive on fake operations.
function eProvider(w: { r: Recorder; calls: Hs01PrimitiveRequest[]; traces: object[] }, edit: { otherJournal?: DurableOwnershipJournal; contractPath?: string; contractUid?: number; identity?: (p: string) => { dev: string; ino: string; uid: number } } = {}): Hs01PrimitiveProvider {
  return (req) => {
    w.calls.push(req);
    const cap = issueHs01IntentCapability(edit.otherJournal ?? req.journal);
    assert.ok(cap.ok);
    const contract = { ...req.contract, ...(edit.contractPath !== undefined ? { path: edit.contractPath } : {}), ...(edit.contractUid !== undefined ? { uid: edit.contractUid } : {}) };
    // The fake operations see the directory as it is (read-only identity), like the binding's real inspection would.
    const dir = (p: string): DirectoryIdentity => {
      const id = edit.identity?.(p) ?? (fs.existsSync(p) ? realIdentity(p) : { dev: '1', ino: '100', uid: contract.uid });
      return { realpath: p, dev: id.dev, ino: id.ino, uid: id.uid, mode: 0o40700, isDirectory: true, isSymbolicLink: false };
    };
    const made = createHs01ProcessPrimitive({ ...w.r.ops, inspectDirectory: dir }, contract, cap.capability);
    assert.ok(made.ok, made.ok ? '' : made.rules.join(','));
    w.traces.push(made.trace);
    return { primitive: made.primitive, trace: made.trace };
  };
}
async function eRun(t: TestContext, o: { mode?: Hs01EntryMode; sources?: Hs01ContextSources; liveGroup?: boolean; rootProbe?: RootProbe; exe?: ExecutableProbe; rejections?: unknown; provider?: (w: EntryWorld) => Hs01PrimitiveProvider; exitCode?: number } = {}) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const w: EntryWorld = { r: recorder(4242), calls: [], traces: [], root, repo };
  w.r.groupAlive = o.liveGroup ?? true;
  const probes = { root: 0, exe: 0 };
  const rp = o.rootProbe ?? eRootProbe();
  const xp = o.exe ?? E_EXE;
  const rootProbe: RootProbe = { ...rp, realpath: (p) => ((probes.root += 1), rp.realpath(p)) };
  const exe: ExecutableProbe = { realpath: (p) => ((probes.exe += 1), xp.realpath(p)), lstat: (p) => xp.lstat(p) };
  const world = new VirtualWorld();
  world.schedule(1, () => w.r.child.emit('spawn'));
  world.schedule(5, () => {
    w.r.groupAlive = false;
    w.r.child.exitNow(o.exitCode ?? 0, null);
  });
  world.schedule(6, () => w.r.child.emit('close'));
  const result = await world.run(
    runHs01ExecutionEntry({
      mode: o.mode ?? 'SYNTHETIC_INJECTED_OPERATIONS',
      sources: o.sources ?? eSources(),
      root,
      repositoryRoot: repo,
      rootProbe,
      executableProbe: exe,
      rejections: (o.rejections ?? NO_REJECTIONS) as Hs01EntryInput['rejections'],
      timer: world,
      provider: o.provider?.(w) ?? eProvider(w),
    }),
  );
  return { result, w, probes };
}

test('HS-01 entry E2E (fake operations): verified context -> one start -> cleanup audit -> COMPLETE chain -> synthetic candidate; never real, issuance REFUSED', async (t) => {
  const { result: x, w } = await eRun(t);
  assert.equal(x.decision, 'RAN_WITH_INJECTED_OPERATIONS', x.reasons.join(','));
  assert.deepEqual(x.reasons, []);
  assert.equal(x.startRequests, 1);
  assert.equal(w.r.starts.length, 1, 'one start');
  assert.equal(w.calls.length, 1, 'one primitive');
  // The start the entry fixed: /usr/bin/true, no args, { LC_ALL: C }, no shell, own group, cwd = the assessed root.
  assert.deepEqual(w.r.starts[0], { file: '/usr/bin/true', args: [], options: { shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { LC_ALL: 'C' }, windowsHide: true, cwd: w.root } });
  assert.deepEqual(w.calls[0]?.contract, { path: w.root, tmpdir: path.dirname(w.root), repositoryRoot: w.repo, uid: runUid() });
  // Only signal 0 to the own group; never a termination signal.
  assert.ok(w.r.signals.length > 0 && w.r.signals.every(([pgid, sig]) => pgid === 4242 && sig === 0));
  assert.deepEqual(x.run, { childState: 'REAPED', groupState: 'GONE', handleState: 'RELEASED', exit: { code: 0 } });
  assert.deepEqual(x.cleanup, { rules: [], unresolvedInMemory: 0, unreapedChildren: 0, uncorroborated: [], unresolvedInRegistry: 0, recoveryRequired: false });
  assert.equal(x.runClose, 'cleaned');
  assert.deepEqual(x.chain, { status: 'COMPLETE', reasons: [] });
  assert.equal(x.runId, 'hs01-42000000001-1');
  assert.match(String(x.contextDigest), /^sha256:[0-9a-f]{64}$/);
  // Synthetic evidence is labelled as such and never promoted.
  const cand = x.candidate as Record<string, any>;
  assert.equal(cand.environmentKind, 'SYNTHETIC_INJECTED_OPERATIONS');
  assert.equal(cand.binding.kind, 'NODE_OS_PROCESS_BINDING_INJECTED_OPERATIONS');
  assert.deepEqual(cand.limitations, [HS01_SYNTHETIC_LIMITATION, ...HS01_ENTRY_NOT_PROVEN]);
  assert.equal(cand.execution.commitSha, E_SHA);
  assert.deepEqual(cand.execution.environmentProtection, { environment: 'phantom-os-lifecycle-hs01', requiredReviewers: ['synthetic-reviewer'], approvedBy: ['synthetic-reviewer'] });
  assert.equal(cand.integrity.digest, realOsCandidateDigest(cand));
  assert.equal(x.evidence?.digest, cand.integrity.digest);
  assert.deepEqual(x.evidence && { c: x.evidence.evidenceClass, contract: x.evidence.contract, authenticity: x.evidence.authenticity, data: x.evidence.dataFailures, auth: x.evidence.authenticityFailures }, {
    c: 'SYNTHETIC_INJECTED_OPERATIONS',
    contract: 'NOT_SATISFIED',
    authenticity: 'NOT_VERIFIED',
    data: ['synthetic_evidence_promotion_refused', 'real_binding_not_proven'],
    auth: ['binding_not_real_operations'],
  });
  assert.equal(x.issuance?.status, 'REFUSED');
  assert.ok(x.issuance?.reasons.includes('real_os_verified_issuance_not_authorized_in_this_scope'));
  assert.ok(Object.isFrozen(x) && Object.isFrozen(x.candidate));
  // The pipeline is otherwise complete: relabelling the synthetic candidate as REAL_OS (and re-sealing it) satisfies the
  // data contract, but the live binding trace still shows INJECTED operations.
  const relabelled: Record<string, any> = JSON.parse(JSON.stringify(cand));
  delete relabelled.integrity;
  relabelled.environmentKind = 'REAL_OS';
  relabelled.binding.kind = 'NODE_OS_PROCESS_BINDING';
  const forged = { ...relabelled, integrity: { digest: realOsCandidateDigest(relabelled) } };
  const a = assessRealOsEvidenceAuthenticity(forged, HS01_POLICY, { trace: w.traces[0], approvedRoot: w.root });
  assert.equal(a.data.contract, 'SATISFIED', a.data.failures.join(','));
  assert.deepEqual(a.failures, ['binding_not_real_operations']);
  assert.equal(issueRealOsVerifiedEvidence(forged, HS01_POLICY, { trace: w.traces[0], approvedRoot: w.root }).status, 'REFUSED');
});

test('HS-01 entry REAL_OS mode is REFUSED before any probe, registry, provider or start, whatever the context and the policy', async (t) => {
  const live = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../prep-policy.json'), 'utf8');
  const variants: [string, Hs01ContextSources][] = [
    ['valid synthetic Gate B context', eSources()],
    ['the live (code-only) policy', eSources((s) => ((s.checkout.policyText = live), withAuth({ policySha256: E_SHA256(live) })(s)))],
    ['no context', {} as Hs01ContextSources],
  ];
  for (const [name, sources] of variants) {
    const probes = { root: 0, exe: 0 };
    const rootProbe = eRootProbe();
    const counted: RootProbe = { ...rootProbe, realpath: (p) => ((probes.root += 1), rootProbe.realpath(p)) };
    const exe: ExecutableProbe = { realpath: (f) => ((probes.exe += 1), f), lstat: E_EXE.lstat };
    const { result, w } = await eRun(t, { mode: 'REAL_OS', sources, rootProbe: counted, exe });
    assert.equal(result.decision, 'REFUSED', name);
    assert.deepEqual(result.reasons.slice(0, 2), ['real_os_execution_not_authorized_in_this_scope', 'real_primitive_release_denied'], name);
    assert.equal(result.startRequests, 0);
    assert.deepEqual([w.calls.length, w.r.starts.length, w.r.signals.length, probes.root, probes.exe], [0, 0, 0, 0, 0], name);
    assert.equal(fs.readdirSync(w.root).length, 0, `${name}: the registry was not opened`);
    assert.equal(result.candidate, null);
  }
  const live2 = await eRun(t, { mode: 'REAL_OS', sources: (variants[1] as [string, Hs01ContextSources])[1] });
  assert.ok(live2.result.reasons.includes('live_policy_not_execution_scope') && live2.result.reasons.includes('live_policy_item_denied'), live2.result.reasons.join(','));
  // An unknown mode is refused the same way.
  const odd = await eRun(t, { mode: 'REAL' as Hs01EntryMode });
  assert.deepEqual([odd.result.decision, odd.result.reasons[0], odd.w.calls.length, odd.w.r.starts.length], ['REFUSED', 'mode_invalid', 0, 0]);
});

test('HS-01 entry mismatches (authorization, commit, environment, policy, journal, cwd, command, executable, provenance, monitor) never start a process', async (t) => {
  const refusedBefore: [string, Parameters<typeof eRun>[1], string][] = [
    ['decision', { sources: eSources(withAuth({ humanDecision: 'B2_HS01_REAL_OS_WIRING_SOURCE_ONLY_AUTHORIZED' })) }, 'context:authorization_decision_mismatch'],
    ['scope', { sources: eSources(withAuth({ scope: 'TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY' })) }, 'context:authorization_scope_mismatch'],
    ['not human', { sources: eSources(withAuth({ authorizedBy: 'kiro' })) }, 'context:authorization_not_human'],
    ['authorization commit', { sources: eSources(withAuth({ reviewedCommitSha: 'd'.repeat(40) })) }, 'context:authorization_commit_mismatch'],
    ['run commit vs checkout', { sources: eSources((s) => (s.checkout.headText = `${'d'.repeat(40)}\n`)) }, 'context:checkout_commit_mismatch'],
    ['checkout on a branch', { sources: eSources((s) => (s.checkout.headText = 'ref: refs/heads/main\n')) }, 'context:checkout_head_not_detached_commit'],
    ['policy digest', { sources: eSources((s) => (s.checkout.policyText = `${E_POLICY_TEXT} `)) }, 'context:policy_digest_mismatch'],
    ['no required reviewer', { sources: eSources((s) => (s.github.environment.protection_rules = [{ type: 'wait_timer', wait_timer: 1 }])) }, 'context:environment_required_reviewer_missing'],
    ['no approval', { sources: eSources((s) => (s.github.approvals = [])) }, 'context:environment_approval_missing'],
    ['rejected approval', { sources: eSources((s) => s.github.approvals.push({ environments: [{ name: 'phantom-os-lifecycle-hs01' }], state: 'rejected', user: { login: 'other' } })) }, 'context:environment_approval_rejected'],
    ['other environment', { sources: eSources((s) => (s.github.environment.name = 'production')) }, 'context:environment_name_mismatch'],
    ['self review while prevented', { sources: eSources((s) => ((s.github.environment.protection_rules[0].prevent_self_review = true), (s.env.GITHUB_ACTOR = 'synthetic-reviewer'))) }, 'context:environment_self_review_not_prevented'],
    ['whole environment', { sources: eSources((s) => (s.env.HOME = '/fake-home/op')) }, 'context:env_not_allowlisted'],
    ['missing key', { sources: eSources((s) => delete s.env.GITHUB_RUN_ID) }, 'context:env_key_missing'],
    ['re-run', { sources: eSources((s) => (s.env.GITHUB_RUN_ATTEMPT = '2')) }, 'context:run_attempt_not_first'],
    ['other workflow', { sources: eSources((s) => (s.env.GITHUB_WORKFLOW_REF = 'nobu-13/phantom-repro/.github/workflows/verify.yml@refs/heads/main')) }, 'context:workflow_identity_mismatch'],
    ['other repository', { sources: eSources((s) => (s.env.GITHUB_REPOSITORY = 'someone/phantom-repro')) }, 'context:repository_mismatch'],
    ['push event', { sources: eSources((s) => (s.env.GITHUB_EVENT_NAME = 'push')) }, 'context:event_mismatch'],
    ['self-hosted runner', { sources: eSources((s) => (s.env.RUNNER_ENVIRONMENT = 'self-hosted')) }, 'context:runner_not_github_hosted'],
    ['command', { sources: eSources(withAuth({ command: { file: '/usr/bin/true', args: ['--version'], env: { LC_ALL: 'C' }, shell: false } })) }, 'context:authorization_command_not_fixed'],
    ['shell', { sources: eSources(withAuth({ command: { file: '/bin/sh', args: ['-c', 'true'], env: { LC_ALL: 'C' }, shell: true } })) }, 'context:authorization_command_not_fixed'],
    ['two processes', { sources: eSources(withAuth({ maxProcesses: 2 })) }, 'context:authorization_process_limit_not_one'],
    ['limits', { sources: eSources(withAuth({ limits: { ...HS01_EXECUTION_CONTRACT.limits, timeoutMs: 600_000 } })) }, 'context:authorization_limits_exceeded'],
    ['two scenarios', { sources: eSources(withAuth({ scenarios: ['HS-01-start-exit', 'HS-02-timeout'] })) }, 'context:authorization_scenario_not_hs01_only'],
    ['authorization not JSON', { sources: eSources((s) => (s.env.PHANTOM_HS01_AUTHORIZATION = '{ not json')) }, 'context:authorization_not_plain_data'],
    ['authorization extra field', { sources: eSources(withAuth({ allowShell: true })) }, 'context:authorization_format_invalid'],
    ['policy without the execution scope', { sources: eSources((s) => ((s.checkout.policyText = JSON.stringify({ ...HS01_POLICY, phase: 'task-b-b2-hs01-execution-entry-code-only' })), withAuth({ policySha256: E_SHA256(s.checkout.policyText) })(s))) }, 'live_policy_not_execution_scope'],
    ['root not owner-only (cwd)', { rootProbe: eRootProbe({ mode: 0o40755 }) }, 'root:root_not_owner_only'],
    ['root outside the tmpdir (cwd)', { rootProbe: eRootProbe({ tmp: '/fake-other-tmp' }) }, 'root:root_not_under_os_tmpdir'],
    ['root owned by another user', { rootProbe: eRootProbe({ uid: runUid() + 1 }) }, 'root:root_not_owner'],
    ['root owned by root (uid 0) while the run is not root', { rootProbe: eRootProbe({ uid: runUid() === 0 ? 1 : 0 }) }, 'root:root_not_owner'],
    ['setuid executable', { exe: { realpath: (f) => f, lstat: () => ({ isFile: true, isSymbolicLink: false, uid: 0, mode: 0o104755, dev: 7, ino: 70 }) } }, 'executable:setuid_or_setgid'],
    ['executable elsewhere', { exe: { realpath: () => '/usr/bin/false', lstat: E_EXE.lstat } }, 'executable:resolves_elsewhere'],
    ['no rejection monitor', { rejections: { subscribe: () => undefined } }, 'rejection_monitor_required'],
  ];
  for (const [name, o, reason] of refusedBefore) {
    const { result, w, probes } = await eRun(t, o);
    // Context and policy findings refuse before any probe of the host.
    if (/^(context:|live_policy)/.test(reason)) assert.deepEqual(probes, { root: 0, exe: 0 }, name);
    assert.equal(result.decision, 'REFUSED', name);
    assert.ok(result.reasons.includes(reason), `${name}: ${result.reasons.join(',')}`);
    assert.deepEqual([result.startRequests, w.calls.length, w.r.starts.length, w.r.signals.length], [0, 0, 0, 0], name);
  }
  // Refused after the provider, before the start: a changed executable, a foreign / used trace, a synthetic fake.
  let n = 0;
  const changing: ExecutableProbe = { realpath: (f) => f, lstat: () => ({ ...E_EXE.lstat('/usr/bin/true'), ino: (n += 1) === 1 ? 70 : 71 }) };
  const changed = await eRun(t, { exe: changing });
  assert.deepEqual([changed.result.reasons, changed.result.startRequests, changed.w.r.starts.length], [['executable_identity_changed'], 0, 0]);
  for (const [name, provider] of [
    ['a fake primitive', () => () => ({ primitive: new FakeAsyncPrimitive(new VirtualWorld()), trace: {} })],
    ['no primitive', () => () => undefined],
    ['a throwing provider', () => () => {
      throw new Error('provider failed');
    }],
    ['a trace that already recorded a start', (w: EntryWorld) => (req: Hs01PrimitiveRequest) => {
      const made = eProvider(w)(req);
      made?.primitive.requestStart(HS01_SPEC);
      return made;
    }],
  ] as [string, (w: EntryWorld) => Hs01PrimitiveProvider][]) {
    const { result } = await eRun(t, { provider });
    assert.equal(result.decision, 'REFUSED', name);
    assert.ok(['primitive_provenance_mismatch', 'primitive_unavailable'].includes(result.reasons[0] ?? ''), `${name}: ${result.reasons.join(',')}`);
  }
  // Journal mismatch: the capability belongs to another journal. The supervisor journals the intent in the run's
  // journal; the binding reads the capability's own journal, finds no intent, and starts nothing.
  const other = journalWorld(t);
  const foreign = await eRun(t, { provider: (w) => eProvider(w, { otherJournal: other.journal }) });
  assert.equal(foreign.w.r.starts.length, 0, 'no start without the run journal intent');
  assert.equal(foreign.result.startRequests, 1, 'one start request, refused by the binding');
  assert.equal(foreign.result.chain?.status, 'REFUSED');
  assert.ok(foreign.result.chain?.reasons.includes('start_refused:no_durable_intent'), foreign.result.chain?.reasons.join(','));
  assert.equal(foreign.result.evidence?.authenticity, 'NOT_VERIFIED');
  assert.equal(foreign.result.issuance?.status, 'REFUSED');
  // CWD mismatch by the provider (another root in the binding contract). CWD preflight (changed expectation, reported,
  // stricter): refused before the supervisor from the binding's own record, no start request (was: detected after the run).
  const elsewhere = path.join(path.dirname(foreign.w.root), 'phantom-rc-private-root-elsewhere');
  const cwd = await eRun(t, { provider: (w) => eProvider(w, { contractPath: elsewhere }) });
  assert.deepEqual([cwd.result.decision, cwd.result.reasons, cwd.result.startRequests, cwd.w.r.starts.length], ['REFUSED', ['cwd_contract_mismatch'], 0, 0]);
});

test('HS-01 entry evidence pipeline: a failed exit, a missing close, a short-lived group and a rejection are recorded, never verified', async (t) => {
  const failed = await eRun(t, { exitCode: 1 });
  assert.equal(failed.result.decision, 'RAN_WITH_INJECTED_OPERATIONS');
  assert.equal((failed.result.candidate as Record<string, any>).scenarioVerdict, 'NOT_AS_EXPECTED');
  assert.ok(failed.result.evidence?.authenticityFailures.includes('observed_exit_not_clean'));
  // A04(b): a group that never answered PRESENT stays NOT_PROVEN (declared), not a failure of the chain.
  const short = await eRun(t, { liveGroup: false });
  assert.equal(short.result.chain?.status, 'COMPLETE');
  assert.ok((short.result.candidate as Record<string, any>).limitations.includes('A04_GROUP_FORMATION_NOT_PROVEN'));
  assert.equal((short.result.candidate as Record<string, any>).observations.newProcessGroup, false);
  assert.deepEqual(short.result.evidence?.authenticityFailures, ['binding_not_real_operations']);
  // An unhandled rejection during the run makes the run RECOVERY_REQUIRED and the candidate carries it.
  const listeners: ((r: unknown) => void)[] = [];
  const noisy = { subscribe: (l: (r: unknown) => void) => (listeners.push(l), () => undefined) };
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const w: EntryWorld = { r: recorder(4242), calls: [], traces: [], root, repo };
  const world = new VirtualWorld();
  world.schedule(1, () => w.r.child.emit('spawn'));
  world.schedule(3, () => listeners.forEach((l) => l(new Error('synthetic rejection'))));
  world.schedule(5, () => ((w.r.groupAlive = false), w.r.child.exitNow(0, null)));
  world.schedule(6, () => w.r.child.emit('close'));
  const x = await world.run(runHs01ExecutionEntry({ mode: 'SYNTHETIC_INJECTED_OPERATIONS', sources: eSources(), root, repositoryRoot: repo, rootProbe: eRootProbe(), executableProbe: E_EXE, rejections: noisy, timer: world, provider: eProvider(w) }));
  assert.equal(x.cleanup?.recoveryRequired, true);
  assert.ok(x.cleanup?.rules.includes('unhandled_rejection:synthetic rejection'));
  assert.deepEqual((x.candidate as Record<string, any>).emergencyStop, ['UNHANDLED_REJECTION']);
  assert.ok(x.evidence?.dataFailures.includes('cleanup_audit_failed') && x.evidence.dataFailures.includes('emergency_stop_present'));
});

test('HS-01 trusted execution context: derived from the runner environment, the checkout and the GitHub responses; self-declared data alone is not a context', () => {
  const ok = verifyHs01ExecutionContext(eSources());
  assert.ok(ok.ok, ok.ok ? '' : ok.rules.join(','));
  assert.equal(ok.context.commitSha, E_SHA);
  assert.equal(ok.context.checkedOutSha, E_SHA);
  assert.equal(ok.context.policyDigest, E_SHA256(E_POLICY_TEXT));
  assert.deepEqual(ok.context.environmentProtection, { environment: 'phantom-os-lifecycle-hs01', requiredReviewers: ['synthetic-reviewer'], approvedBy: ['synthetic-reviewer'], preventSelfReview: true });
  assert.ok(Object.isFrozen(ok.context) && Object.isFrozen(ok.context.authorization));
  assert.deepEqual([...HS01_CONTEXT_ENV_KEYS], [...HS01_CONTEXT_ENV_KEYS].sort());
  // The old self-declared request shape (real-entry.ts) is not a context source.
  const selfDeclared = { authorization: eAuthorization(), scenarioId: 'HS-01-start-exit', executionCommitSha: E_SHA, ci: { runId: '1', runAttempt: 1 }, environmentProtection: { requiredReviewers: true, verifiedBy: 'human' } };
  assert.deepEqual(verifyHs01ExecutionContext(selfDeclared), { ok: false, rules: ['sources_invalid'], livePolicy: null });
  // Values that are not plain data (getters, class instances) are refused.
  const getter = eSources((s) => Object.defineProperty(s.env, 'GITHUB_SHA', { get: () => E_SHA, enumerable: true }));
  assert.deepEqual(verifyHs01ExecutionContext(getter).ok, false);
  const approvalsGetter = eSources((s) => (s.github.approvals = [Object.defineProperty({}, 'state', { get: () => 'approved', enumerable: true })]));
  assert.ok(!verifyHs01ExecutionContext(approvalsGetter).ok);
});

// --- HS-01 human review boundary (CHANGES_REQUIRED on cc2839c, WP3): each condition on its own -----------------------
const rulesOf = (s: Hs01ContextSources): readonly string[] => {
  const v = verifyHs01ExecutionContext(s);
  return v.ok ? [] : v.rules;
};
const APPROVAL = (login: string, over: Record<string, unknown> = {}) => ({ environments: [{ name: 'phantom-os-lifecycle-hs01' }], state: 'approved', user: { login }, comment: 'synthetic', ...over });

test('HS-01 human review: prevent_self_review must be enabled on the required-reviewer rule', () => {
  assert.deepEqual(rulesOf(eSources()), [], 'positive control');
  for (const value of [false, 'absent', 'true', 1]) {
    const s = eSources((x) => (value === 'absent' ? delete x.github.environment.protection_rules[0].prevent_self_review : (x.github.environment.protection_rules[0].prevent_self_review = value)));
    assert.deepEqual(rulesOf(s), ['environment_prevent_self_review_disabled'], String(value));
  }
});

test('HS-01 human review: an approval by the dispatching actor is refused, also next to another approval and also while GitHub would allow it', () => {
  const self = eSources((x) => (x.github.approvals = [APPROVAL('synthetic-dispatcher')]));
  assert.deepEqual(rulesOf(self), ['environment_approval_missing', 'environment_self_review_not_prevented']);
  const both = eSources((x) => (x.github.approvals = [APPROVAL('synthetic-reviewer'), APPROVAL('synthetic-dispatcher')]));
  assert.deepEqual(rulesOf(both), ['environment_self_review_not_prevented']);
  // prevent_self_review disabled does not make a self-approval acceptable.
  const lax = eSources((x) => ((x.github.environment.protection_rules[0].prevent_self_review = false), (x.github.approvals = [APPROVAL('synthetic-dispatcher')])));
  assert.deepEqual(rulesOf(lax), ['environment_prevent_self_review_disabled', 'environment_approval_missing', 'environment_self_review_not_prevented']);
  // The approver counted is another user only.
  const ok = verifyHs01ExecutionContext(eSources((x) => (x.github.approvals = [APPROVAL('synthetic-reviewer'), APPROVAL('synthetic-second-reviewer')])));
  assert.ok(ok.ok);
  assert.deepEqual(ok.context.environmentProtection.approvedBy, ['synthetic-reviewer', 'synthetic-second-reviewer']);
});

test('HS-01 human review: only approvals of this run are accepted', () => {
  for (const runId of ['42000000002', '', undefined, 42000000001]) {
    const s = eSources((x) => (x.github.approvalsForRunId = runId));
    assert.deepEqual(rulesOf(s), ['environment_approval_other_run'], String(runId));
  }
  // The run id must be the run's own, also when the environment variable says otherwise.
  const shifted = eSources((x) => (x.env.GITHUB_RUN_ID = '42000000009'));
  assert.ok(rulesOf(shifted).includes('environment_approval_other_run'));
});

test('HS-01 human review: the environment name must match, for the environment and for every counted approval', () => {
  const env = eSources((x) => (x.github.environment.name = 'phantom-os-lifecycle-hs02'));
  assert.deepEqual(rulesOf(env), ['environment_name_mismatch']);
  const other = eSources((x) => (x.github.approvals = [APPROVAL('synthetic-reviewer', { environments: [{ name: 'production' }] })]));
  assert.deepEqual(rulesOf(other), ['environment_approval_missing']);
  const none = eSources((x) => (x.github.approvals = [APPROVAL('synthetic-reviewer', { environments: [] })]));
  assert.deepEqual(rulesOf(none), ['environment_approval_missing']);
  const authEnv = eSources(withAuth({ githubEnvironment: 'phantom-os-lifecycle-hs02' }));
  assert.deepEqual(rulesOf(authEnv), ['authorization_environment_mismatch']);
});

test('HS-01 human review: missing or malformed approval data is REFUSED (and the entry starts nothing)', async (t) => {
  const cases: [string, (x: Record<string, any>) => void, readonly string[]][] = [
    ['no approvals field', (x) => delete x.github.approvals, ['environment_response_invalid', 'environment_approval_missing']],
    ['null approvals', (x) => (x.github.approvals = null), ['environment_response_invalid', 'environment_approval_missing']],
    ['approvals object', (x) => (x.github.approvals = { state: 'approved' }), ['environment_response_invalid', 'environment_approval_missing']],
    ['empty approvals', (x) => (x.github.approvals = []), ['environment_approval_missing']],
    ['approval without user', (x) => (x.github.approvals = [APPROVAL('')]), ['environment_approval_missing']],
    ['pending state', (x) => (x.github.approvals = [APPROVAL('synthetic-reviewer', { state: 'pending' })]), ['environment_approval_missing', 'environment_approval_rejected']],
    ['no environment response', (x) => delete x.github.environment, ['environment_response_invalid', 'environment_name_mismatch', 'environment_required_reviewer_missing', 'environment_prevent_self_review_disabled']],
  ];
  for (const [name, edit, rules] of cases) {
    const s = eSources(edit);
    assert.deepEqual(rulesOf(s), rules, name);
    const { result, w } = await eRun(t, { sources: s });
    assert.equal(result.decision, 'REFUSED', name);
    assert.deepEqual([result.startRequests, w.calls.length, w.r.starts.length], [0, 0, 0], name);
  }
});

// --- HS-01 CWD / primitive identity preflight (Authorization TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY) ------------------
// Every case is refused before the supervisor: no start request, no start, no signal, no supervised run.
function eMake(w: EntryWorld, req: Hs01PrimitiveRequest, contractPath?: string) {
  const cap = issueHs01IntentCapability(req.journal);
  assert.ok(cap.ok);
  const contract = { ...req.contract, ...(contractPath !== undefined ? { path: contractPath } : {}) };
  const dir = (p: string): DirectoryIdentity => ({ ...(fs.existsSync(p) ? realIdentity(p) : { dev: '1', ino: '100', uid: contract.uid }), realpath: p, mode: 0o40700, isDirectory: true, isSymbolicLink: false });
  const made = createHs01ProcessPrimitive({ ...w.r.ops, inspectDirectory: dir }, contract, cap.capability);
  assert.ok(made.ok, made.ok ? '' : made.rules.join(','));
  return made;
}
const refusedBeforeSupervision = (name: string, x: { result: Awaited<ReturnType<typeof eRun>>['result']; w: EntryWorld }, reason: string) => {
  assert.equal(x.result.decision, 'REFUSED', name);
  assert.deepEqual(x.result.reasons, [reason], name);
  assert.deepEqual([x.result.startRequests, x.w.r.starts.length, x.w.r.signals.length, x.result.run, x.result.chain], [0, 0, 0, null, null], name);
};

test('HS-01 primitive / trace pairing: foreign primitives, crossed or substituted traces and look-alikes are refused before the start', async (t) => {
  const other = (w: EntryWorld) => path.join(path.dirname(w.root), 'phantom-rc-private-root-other');
  const cases: [string, (w: EntryWorld) => Hs01PrimitiveProvider, string][] = [
    ['trace of A (approved root) with primitive B (another root)', (w) => (req) => ({ primitive: eMake(w, req, other(w)).primitive, trace: eMake(w, req).trace }), 'primitive_trace_pairing_failed'],
    ['primitive A with the trace of primitive B (both on the approved root)', (w) => (req) => {
      const a = eMake(w, req);
      const b = eMake(w, req);
      return { primitive: a.primitive, trace: b.trace };
    }, 'primitive_trace_pairing_failed'],
    ['a generic primitive with an HS-01 trace', (w) => (req) => ({ primitive: createNodeProcessPrimitive(w.r.ops), trace: eMake(w, req).trace }), 'primitive_trace_pairing_failed'],
    ['a proxy of the primitive', (w) => (req) => {
      const a = eMake(w, req);
      return { primitive: new Proxy(a.primitive, {}), trace: a.trace };
    }, 'primitive_trace_pairing_failed'],
    ['Object.create of the primitive', (w) => (req) => {
      const a = eMake(w, req);
      return { primitive: Object.create(a.primitive) as AsyncProcessPrimitive, trace: a.trace };
    }, 'primitive_trace_pairing_failed'],
    ['a copy of the trace', (w) => (req) => {
      const a = eMake(w, req);
      return { primitive: a.primitive, trace: { ...a.trace } };
    }, 'primitive_provenance_mismatch'],
    ['primitive B on another root with its own trace', (w) => (req) => eMake(w, req, other(w)), 'cwd_contract_mismatch'],
  ];
  for (const [name, provider, reason] of cases) refusedBeforeSupervision(name, await eRun(t, { provider }), reason);
  // Positive control: the pair of one primitive passes the preflight and runs once.
  const ok = await eRun(t, { provider: (w) => (req) => eMake(w, req) });
  assert.deepEqual([ok.result.decision, ok.result.startRequests, ok.w.r.starts.length], ['RAN_WITH_INJECTED_OPERATIONS', 1, 1]);
});

test('HS-01 independent root identity: a binding identity other than the entry\'s own inspection, a root replaced during the provider, or no inspection is refused', async (t) => {
  // The correct cwd string, but the binding saw another directory (other device / inode).
  const otherId = await eRun(t, { provider: (w) => eProvider(w, { identity: () => ({ dev: '1', ino: '100', uid: runUid() }) }) });
  refusedBeforeSupervision('other dev / ino', otherId, 'root_identity_mismatch');
  const otherIno = await eRun(t, { provider: (w) => eProvider(w, { identity: (p) => ({ ...realIdentity(p), ino: `${realIdentity(p).ino}1` }) }) });
  refusedBeforeSupervision('other ino, same dev', otherIno, 'root_identity_mismatch');
  // The root is replaced while the provider runs: the entry's inspection before and after differ (the binding saw the
  // replacement, so it agrees with the second inspection).
  const swapped = (p: string) => ({ ...realIdentity(p), ino: 'replaced-inode' });
  let calls = 0;
  const base = eRootProbe();
  const replacing: RootProbe = { ...base, identity: (p) => ((calls += 1) === 1 ? realIdentity(p) : swapped(p)) };
  const during = await eRun(t, { rootProbe: replacing, provider: (w) => eProvider(w, { identity: swapped }) });
  refusedBeforeSupervision('root replaced during the provider', during, 'root_replaced_during_provider');
  // The provider builds the binding contract for another owner and the inspection reports that owner (an inconsistent
  // view): the owner is not the approved one (the run's uid), refused.
  const owner = runUid() + 1;
  const foreignOwner = await eRun(t, {
    rootProbe: { ...eRootProbe(), identity: (p) => ({ ...realIdentity(p), uid: owner }) },
    provider: (w) => eProvider(w, { contractUid: owner, identity: (p) => ({ ...realIdentity(p), uid: owner }) }),
  });
  refusedBeforeSupervision('contract owner other than the run', foreignOwner, 'root_identity_mismatch');
  // Without the entry's own inspection nothing starts (the provider's view alone is not enough).
  const { identity: _none, ...noIdentity } = eRootProbe();
  const blind = await eRun(t, { rootProbe: noIdentity as RootProbe });
  refusedBeforeSupervision('no independent inspection', blind, 'root_identity_unverifiable');
  const throwing = await eRun(t, { rootProbe: { ...eRootProbe(), identity: () => { throw new Error('unreadable'); } } });
  refusedBeforeSupervision('inspection fails', throwing, 'root_identity_unverifiable');
});
