// HD-0033 WP-D HA-1 (P1 / P2 final safety closure). Dynamic tests over fakes only: a VirtualWorld virtual clock, a FAKE
// process primitive behind the supervising adapter, fresh test roots under the OS tmpdir (harness). Nothing starts a
// program, no network is used, and a synthetic result is never a production result.
//   P1  after the hard deadline a Controller or supervisor still running writes nothing more to the run ledger or the
//       ownership journal; the ledger stays readable and locked; the operator recovery reads a stable state and refuses
//       an unresolved ownership. The seal is in-process only (never a cross-process exclusion).
//   P2  a REAL_GATED_PROBE transport needs an attached, unsealed Execution Fence; the orchestrator runs only when the guard
//       and the transport hold exactly the watchdog's fence instance.
// Tests named "static:" pin what flag-off code cannot reach dynamically; they are not dynamic evidence.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { SupervisedAsyncProcessAdapter } from '../src/async-process-supervisor.ts';
import { AsyncRealLimaTransport, ExecutionFence, referenceProbeBackendTransportRule } from '../src/async-process-transport.ts';
import type { RunReport } from '../src/controller-core.ts';
import { backendTransportRule } from '../src/lima-backend.ts';
import { buildLimaCommand } from '../src/lima-command.ts';
import { LEDGER_FILE_NAME, LedgerStoreRefused } from '../src/ledger-store.ts';
import { OWNERSHIP_JOURNAL_FILE_NAME } from '../src/ownership-journal.ts';
import { LEDGER_LOCK_FILE_NAME, type PrivateLedgerStore, breakStaleLedgerLock, openPrivateLedgerStore } from '../src/private-ledger-store.ts';
import { ProbeSlotGuardBackend, issueTestReferenceProbeOrchestratorCapabilities, runReferenceProbeCore, type ReferenceProbeOrchestratorCapabilities } from '../src/reference-probe-orchestrator.ts';
import { REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, recordReferenceProbePermit } from '../src/reference-probe-permit.ts';
import { PrivateRunRegistry, breakStaleRegistryLock } from '../src/run-registry.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { recoverRunAsyncForTests } from '../src/testing/controller-for-tests.ts';
import { referenceProbeCapabilitiesForTests } from '../src/testing/reference-probe-orchestrator-for-tests.ts';
import { FakeAsyncPrimitive, VirtualWorld } from './support/async-fakes.ts';
import { policyWith } from './support/fixtures.ts';
import { CONTEXT } from './support/lima-fakes.ts';
import { isTransfer } from './support/reference-probe-c3c4-fixtures.ts';
import { REPO, harness } from './support/reference-probe-c5c6-fixtures.ts';

const RUN_ID = 'rp-ctl-plain-0001';
type Harness = ReturnType<typeof harness>;
type StartRun = ReferenceProbeOrchestratorCapabilities['startRun'];
type RunEnv = Parameters<StartRun>[1];
const drain = async () => { for (let i = 0; i < 200; i += 1) await Promise.resolve(); };
const runDir = (h: Harness) => path.join(h.registryRoot, 'runs', RUN_ID);
const ledgerBytes = (h: Harness) => fs.readFileSync(path.join(runDir(h), LEDGER_FILE_NAME));
const journalBytes = (h: Harness) => fs.readFileSync(path.join(runDir(h), OWNERSHIP_JOURNAL_FILE_NAME));
const ledgerLock = (h: Harness) => path.join(runDir(h), LEDGER_LOCK_FILE_NAME);
const ops = (h: Harness, op: string) => h.primitive.specs.filter((s) => s.args[0] === op).length;
const settle = <T>(p: Promise<T>) => p.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
function capsWith(h: Harness, over: Partial<ReferenceProbeOrchestratorCapabilities>) {
  const caps = referenceProbeCapabilitiesForTests(h.context);
  return { caps, controlled: issueTestReferenceProbeOrchestratorCapabilities({ ...caps, ...over }) };
}
// Fails the test on any unhandled rejection while it runs.
function noUnhandledRejection(t: TestContext): unknown[] {
  const seen: unknown[] = [];
  const on = (reason: unknown) => { seen.push(reason); };
  process.on('unhandledRejection', on);
  t.after(() => { process.off('unhandledRejection', on); });
  return seen;
}
// The operator's lock breaking (registry, then run ledger), each with the token read from its lock file.
function breakLocks(h: Harness) {
  breakStaleRegistryLock({ root: h.registryRoot, repositoryRoot: REPO, lockToken: fs.readFileSync(path.join(h.registryRoot, 'registry.lock'), 'utf8').trim() });
  if (fs.existsSync(ledgerLock(h))) breakStaleLedgerLock({ dataDir: runDir(h), repositoryRoot: REPO, lockToken: fs.readFileSync(ledgerLock(h), 'utf8').trim() });
}
// A run whose cleanup deletion (not cancellable) is still in flight at the hard deadline: run budget 900 s, VM create and
// start 450 s each (stopped by SIGTERM at the soft deadline), the deletion takes 120 s, longer than the 60 s cleanup
// allowance. The Controller is the real TEST Controller entry; the test keeps its promise.
function deletionAcrossHardDeadline(h: Harness) {
  const budget = 900_000;
  const policy = policyWith((p) => { p.resources.memoryMaxMiB = 512; p.time.runBudgetMs = budget; });
  const transferOf = h.primitive.behaviour!;
  h.primitive.behaviour = (spec, n) => {
    const op = spec.args[0];
    if (op === 'create' || op === 'start' || op === 'delete') {
      const r = h.primitive.sim.run({ op, argv: [spec.file, ...spec.args], env: spec.env, timeoutMs: spec.timeoutMs }) as { exitCode: number; stdout: string };
      return op === 'delete' ? { exitAfterMs: 120_000, exit: { code: r.exitCode }, stdout: r.stdout } : { exitAfterMs: 450_000, exit: { code: r.exitCode }, stdout: r.stdout, termExitAfterMs: 5 };
    }
    return transferOf(spec, n);
  };
  let late: Promise<RunReport> | undefined;
  let env: RunEnv | undefined;
  const { controlled } = capsWith(h, { startRun: (input, e) => { env = e; late = referenceProbeCapabilitiesForTests(h.context).startRun(input, e); return late; } });
  return { request: { ...h.request, runnerPolicy: policy }, caps: controlled, late: () => late!, env: () => env!, budget };
}

// --- P1: the write seal of the private ledger store (unit) ------------------------------------------------------------

// A run ledger store of a registered run in a fresh registry test root of the harness (removed after the test). The
// registry is closed again, so only the run ledger lock is held.
let nonceSeq = 0;
function runStore(t: TestContext): { store: PrivateLedgerStore; dir: string } {
  const h = harness(t);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  nonceSeq += 1;
  const begun = reg.beginRun(RUN_ID, nonceSeq.toString(16).padStart(32, 'a'));
  reg.close();
  if (!begun.ok) throw new Error(begun.rules.join(','));
  begun.handle.journal.close();
  return { store: begun.handle.store, dir: begun.handle.directory };
}

test('P1 store: sealWrites refuses append and truncateTo (store_sealed) before anything is written; read is allowed; idempotent, never lifted', (t) => {
  const { store, dir } = runStore(t);
  store.append('{"a":1}\n');
  assert.equal(store.writesSealed, undefined);
  store.sealWrites('hard_deadline');
  store.sealWrites('other');
  assert.equal(store.writesSealed, 'hard_deadline', 'the first reason is kept');
  const before = fs.readFileSync(path.join(dir, LEDGER_FILE_NAME));
  assert.throws(() => store.append('{"b":2}\n'), (e: unknown) => e instanceof LedgerStoreRefused && e.rule === 'store_sealed');
  assert.throws(() => store.truncateTo(0), (e: unknown) => e instanceof LedgerStoreRefused && e.rule === 'store_sealed');
  assert.deepEqual(fs.readFileSync(path.join(dir, LEDGER_FILE_NAME)), before, 'nothing written or truncated');
  assert.equal(store.read(), '{"a":1}\n', 'read stays possible');
  assert.equal(store.isHeld(), true, 'the lock is still this store\'s');
  // An empty or non-string reason still seals.
  const { store: s2 } = runStore(t);
  s2.sealWrites('' as string);
  assert.equal(s2.writesSealed, 'sealed');
  assert.throws(() => s2.append('x\n'), /store_sealed/);
});

test('P1 store: close of a sealed store keeps the lock file (the next open is refused until the operator breaks it); an unsealed store releases it as before', (t) => {
  const { store, dir } = runStore(t);
  const token = fs.readFileSync(path.join(dir, LEDGER_LOCK_FILE_NAME), 'utf8');
  store.sealWrites('hard_deadline');
  store.close();
  assert.equal(fs.readFileSync(path.join(dir, LEDGER_LOCK_FILE_NAME), 'utf8'), token, 'the same lock, unchanged');
  assert.throws(() => store.append('x\n'), /store_sealed/);
  assert.throws(() => openPrivateLedgerStore({ dataDir: dir, repositoryRoot: REPO }), (e: unknown) => e instanceof LedgerStoreRefused && e.rule === 'ledger_locked');
  breakStaleLedgerLock({ dataDir: dir, repositoryRoot: REPO, lockToken: token.trim() });
  const next = openPrivateLedgerStore({ dataDir: dir, repositoryRoot: REPO });
  next.append('y\n');
  next.close();
  assert.equal(fs.existsSync(path.join(dir, LEDGER_LOCK_FILE_NAME)), false, 'an unsealed store releases its lock (unchanged)');
});

// --- P1: hard deadline with a real Controller still running -----------------------------------------------------------

test('P1 hard deadline: the real Controller still running (deletion in flight) writes nothing more to the ledger, the supervisor nothing more to the journal; no unhandled rejection; the lock is kept', async (t) => {
  const unhandled = noUnhandledRejection(t);
  const h = harness(t);
  const x = deletionAcrossHardDeadline(h);
  const r = await h.world.run(runReferenceProbeCore(x.request, x.caps));
  assert.equal(r.result, 'TIMED_OUT', JSON.stringify(r));
  if (r.result !== 'TIMED_OUT') return;
  assert.equal(r.stage, 'CONTROLLER');
  assert.equal(h.world.now(), x.budget + 60_000);
  assert.equal(ops(h, 'delete'), 1, 'the cleanup deletion was in flight at the hard deadline');
  const ledger0 = ledgerBytes(h);
  const journal0 = journalBytes(h);
  const lock0 = fs.readFileSync(ledgerLock(h), 'utf8');
  assert.ok(ledger0.length > 0 && journal0.length > 0);
  const specs0 = h.primitive.specs.length;
  // The deletion ends 60 s after the hard deadline; the Controller then tries to record it and fails closed.
  const late = await h.world.run(settle(x.late()));
  assert.equal(late.ok, false, 'the late Controller cannot finish');
  if (!late.ok) assert.ok(late.error instanceof LedgerStoreRefused && late.error.rule === 'store_sealed', String(late.error));
  await drain();
  assert.deepEqual(ledgerBytes(h), ledger0, 'no ledger record after the hard deadline');
  assert.deepEqual(journalBytes(h), journal0, 'no ownership entry after the hard deadline (no RESOLVED)');
  assert.equal(fs.readFileSync(ledgerLock(h), 'utf8'), lock0, 'the run ledger lock is kept');
  assert.equal(h.primitive.specs.length, specs0, 'no new command (the delete verification list is refused by the fence)');
  assert.deepEqual(unhandled, []);
  // The old store stays sealed: reading works, writing does not.
  const store = x.env().store as PrivateLedgerStore;
  assert.equal(store.writesSealed, 'hard_deadline');
  assert.equal(store.read(), ledger0.toString('utf8'));
  assert.throws(() => store.truncateTo(0), /store_sealed/);
  assert.throws(() => PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO }), /registry_locked/);
});

test('P1 race: the late Controller resumes while the operator recovery has the run open; the recovery sees the hard-deadline state and refuses the unresolved ownership', async (t) => {
  const unhandled = noUnhandledRejection(t);
  const h = harness(t);
  const x = deletionAcrossHardDeadline(h);
  assert.equal((await h.world.run(runReferenceProbeCore(x.request, x.caps))).result, 'TIMED_OUT');
  const ledger0 = ledgerBytes(h);
  const journal0 = journalBytes(h);
  // Operator (in this process, as a stand-in for the operator session): break both locks and open the run for recovery.
  breakLocks(h);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  const before = reg.unresolvedOwnership(RUN_ID);
  assert.ok(before.ok && before.unresolved.length >= 1, 'the deletion in flight is an unresolved ownership');
  const hd = reg.openRunForRecovery(RUN_ID);
  if (!hd.ok) return assert.fail(hd.rule);
  // Now the old Controller resumes (its deletion ends): every write of the old objects is refused.
  const late = await h.world.run(settle(x.late()));
  assert.equal(late.ok, false);
  await drain();
  assert.deepEqual(ledgerBytes(h), ledger0, 'the recovery reads exactly the hard-deadline ledger');
  assert.deepEqual(journalBytes(h), journal0, 'the late reap of the deletion is not recorded as RESOLVED');
  const after = reg.unresolvedOwnership(RUN_ID);
  assert.ok(after.ok && after.unresolved.length === (before.ok ? before.unresolved.length : -1), 'still unresolved');
  assert.equal(hd.handle.store.read(), ledger0.toString('utf8'));
  // The recovery's own deletion record is written through the recovery store, then the unresolved ownership refuses
  // the recovery record (human gate), never guessed.
  await recoverRunAsyncForTests({ store: hd.handle.store, backend: { deleteTrialVm: async () => 'UNCONFIRMED' as const } });
  assert.throws(() => reg.recordRecovery(hd.handle), (e: unknown) => e instanceof LedgerStoreRefused && e.rule === 'process_ownership_unresolved_requires_human_gate');
  assert.deepEqual(unhandled, []);
});

test('P1 race (no process left): a late writer through the old store is refused between the recovery open and the recovery record; the recovery closes on the hard-deadline digest', async (t) => {
  const unhandled = noUnhandledRejection(t);
  const h = harness(t);
  // The real Controller finishes the whole run, then its entry does not return before the hard deadline.
  let env: RunEnv | undefined;
  const hang = new Promise<never>(() => undefined);
  const { controlled } = capsWith(h, { startRun: async (input, e) => { env = e; await referenceProbeCapabilitiesForTests(h.context).startRun(input, e); return hang; } });
  const r = await h.world.run(runReferenceProbeCore(h.request, controlled));
  assert.ok(r.result === 'TIMED_OUT' && r.permit === 'ALREADY_CONSUMED', JSON.stringify(r));
  const ledger0 = ledgerBytes(h);
  breakLocks(h);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  const hd = reg.openRunForRecovery(RUN_ID);
  if (!hd.ok) return assert.fail(hd.rule);
  const old = env!.store as PrivateLedgerStore;
  assert.throws(() => old.append('{"late":true}\n'), /store_sealed/);
  assert.throws(() => old.truncateTo(0), /store_sealed/);
  assert.deepEqual(ledgerBytes(h), ledger0);
  const rec = reg.recordRecovery(hd.handle);
  assert.equal(rec.finalState, 'cleaned');
  assert.ok(rec.ledgerDigest.length > 0);
  assert.deepEqual(ledgerBytes(h), ledger0);
  assert.deepEqual(unhandled, []);
});

test('P1 regression: a normal run and a soft-deadline run are unchanged (closed cleaned, the run ledger lock released, no seal)', async (t) => {
  const h = harness(t);
  let env: RunEnv | undefined;
  const { controlled } = capsWith(h, { startRun: (input, e) => { env = e; return referenceProbeCapabilitiesForTests(h.context).startRun(input, e); } });
  const r = await h.world.run(runReferenceProbeCore(h.request, controlled));
  assert.ok(r.result === 'RUN_FINISHED' && r.staging === 'REMOVED' && r.recovery === 'NONE' && 'finalState' in r.closed && r.closed.finalState === 'cleaned', JSON.stringify(r));
  assert.equal((env!.store as PrivateLedgerStore).writesSealed, undefined);
  assert.equal(fs.existsSync(ledgerLock(h)), false);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  assert.deepEqual(reg.audit(), []);
  // Soft deadline: cancelled and cleaned through the normal path, nothing sealed.
  const h2 = harness(t);
  const policy = policyWith((p) => { p.resources.memoryMaxMiB = 512; p.time.runBudgetMs = 900_000; });
  const transferOf = h2.primitive.behaviour!;
  h2.primitive.behaviour = (spec, n) => {
    if (spec.args[0] === 'create' || spec.args[0] === 'start') {
      const s = h2.primitive.sim.run({ op: spec.args[0], argv: [spec.file, ...spec.args], env: spec.env, timeoutMs: spec.timeoutMs }) as { exitCode: number; stdout: string };
      return { exitAfterMs: 450_000, exit: { code: s.exitCode }, stdout: s.stdout, termExitAfterMs: 5 };
    }
    return transferOf(spec, n);
  };
  let env2: RunEnv | undefined;
  const c2 = capsWith(h2, { startRun: (input, e) => { env2 = e; return referenceProbeCapabilitiesForTests(h2.context).startRun(input, e); } });
  const r2 = await h2.world.run(runReferenceProbeCore({ ...h2.request, runnerPolicy: policy }, c2.controlled));
  assert.ok(r2.result === 'RUN_FINISHED' && r2.staging === 'REMOVED' && r2.cancellation.includes('soft_deadline'), JSON.stringify(r2));
  assert.equal((env2!.store as PrivateLedgerStore).writesSealed, undefined);
  assert.equal(fs.existsSync(path.join(h2.registryRoot, 'runs', RUN_ID, LEDGER_LOCK_FILE_NAME)), false);
});

// --- P2: Execution Fence attachment and identity ----------------------------------------------------------------------

test('P2 rule: a REAL_GATED_PROBE transport is refused by the backend rule without an attached fence or with a sealed one, before the permit facts', () => {
  const binding = { runId: RUN_ID, store: {}, backend: {}, clock: {}, cancellation: {}, authorizationDigest: `sha256:${'1'.repeat(64)}`, executionBindingDigest: `sha256:${'2'.repeat(64)}`,
    transferPlanDigest: `sha256:${'3'.repeat(64)}`, probeAdmissionDigest: `sha256:${'4'.repeat(64)}`,
    executionIdentity: { probeRunId: RUN_ID, executionTrialIndex: 0, executionResourceId: `${RUN_ID}-trial-0`, executionVmName: 'prc-0000000000000000', stagingTrialId: `${RUN_ID}-trial-0` } };
  const testPermit = recordReferenceProbePermit('TEST', binding as never)!;
  const prod = recordReferenceProbePermit('PRODUCTION', binding as never)!;
  const base = { enabled: true, fenceAttached: true, fenceSealed: false, permit: prod, transport: {}, adapterApproved: true };
  assert.equal(referenceProbeBackendTransportRule({ ...base, fenceAttached: false }), 'execution_fence_not_attached');
  assert.equal(referenceProbeBackendTransportRule({ ...base, fenceSealed: true }), 'execution_fence_sealed');
  assert.equal(referenceProbeBackendTransportRule({ ...base, fenceAttached: false, fenceSealed: true }), 'execution_fence_not_attached');
  // The fence comes right after the switch and before every permit, adapter and binding fact.
  assert.equal(referenceProbeBackendTransportRule({ ...base, fenceAttached: false, permit: testPermit, adapterApproved: false }), 'execution_fence_not_attached');
  assert.equal(referenceProbeBackendTransportRule({ ...base, fenceAttached: false, enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED }), 'probe_transport_authority_not_enabled');
  for (const v of [undefined, 1, 'true'] as unknown[]) assert.equal(referenceProbeBackendTransportRule({ ...base, fenceAttached: v as boolean }), 'execution_fence_not_attached', String(v));
  for (const v of [undefined, 0, 'false'] as unknown[]) assert.equal(referenceProbeBackendTransportRule({ ...base, fenceSealed: v as boolean }), 'execution_fence_sealed', String(v));
  assert.equal(referenceProbeBackendTransportRule({ ...base, permit: testPermit }), 'production_permit_required', 'the later facts are unchanged');
  assert.equal(referenceProbeBackendTransportRule(base), 'transport_not_bound_to_permit');
  // No probe transport can be built while the switch is false (the factory is unchanged).
  assert.throws(() => AsyncRealLimaTransport.fromReferenceProbePermit({} as never, CONTEXT, prod), /real_transport_not_authorized/);
});

function testTransport() {
  const world = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(world);
  primitive.behaviour = () => ({ exitAfterMs: 5, exit: { code: 0 } });
  const transport = asyncRealTransportWithFakeAdapterForTests(new SupervisedAsyncProcessAdapter(primitive, world), CONTEXT);
  const list = (buildLimaCommand(CONTEXT, 'list', {}) as { command: Parameters<AsyncRealLimaTransport['run']>[0] }).command;
  return { world, primitive, transport, list };
}

test('P2 identity: the transport and the guard answer true only for exactly their own fence instance (another fence, a copy, a Proxy, a look-alike: false)', () => {
  const a = new ExecutionFence();
  const b = new ExecutionFence();
  const x = testTransport();
  assert.equal(x.transport.executionFenceIs(a), false, 'nothing attached yet');
  assert.equal(x.transport.attachExecutionFence(a), true);
  assert.equal(x.transport.executionFenceIs(a), true);
  for (const v of [b, { ...a }, new Proxy(a, {}), Object.create(ExecutionFence.prototype), undefined, null]) assert.equal(x.transport.executionFenceIs(v), false);
  const expected = { resourceId: `${RUN_ID}-trial-0`, identity: '{}', draftRunId: 'draft', probeRunId: RUN_ID };
  const guard = new ProbeSlotGuardBackend(expected, () => undefined, () => undefined, () => undefined, a);
  assert.equal(guard.fenceIs(a), true);
  for (const v of [b, { ...a }, new Proxy(a, {}), undefined]) assert.equal(guard.fenceIs(v), false);
  assert.equal(new ProbeSlotGuardBackend(expected, () => undefined, () => undefined).fenceIs(a), false, 'a guard without a fence holds none');
  // TEST, REAL_GATED and Smoke rules unchanged; a TEST transport without a fence behaves as before.
  assert.equal(backendTransportRule('REAL_WITH_TEST_ADAPTER'), undefined);
  assert.equal(backendTransportRule('REAL_GATED'), 'real_transport_not_authorized');
  assert.equal(backendTransportRule(undefined), 'transport_not_authorized');
  assert.equal(AsyncRealLimaTransport.authorityOf(x.transport), 'REAL_WITH_TEST_ADAPTER');
  assert.equal(AsyncRealLimaTransport.probeBackendRule(x.transport), 'not_a_probe_transport');
});

test('P2 TEST path: without a fence a TEST transport runs as before; with one, a sealed fence starts no new command', async () => {
  const y = testTransport();
  const r0 = await y.world.run(y.transport.run(y.list));
  assert.equal((r0 as { status: string }).status, 'EXITED');
  const x = testTransport();
  const f = new ExecutionFence();
  assert.equal(x.transport.attachExecutionFence(f), true);
  assert.equal(((await x.world.run(x.transport.run(x.list))) as { status: string }).status, 'EXITED');
  f.seal('hard_deadline');
  const n = x.primitive.specs.length;
  assert.equal(((await x.world.run(x.transport.run(x.list))) as { status: string }).status, 'FAILED_TO_RUN');
  assert.equal(x.primitive.specs.length, n);
  assert.equal(x.transport.classifications.at(-1)?.reason, 'COMMAND_REJECTED');
});

test('P2 orchestrator: a transport that already holds another fence is refused before any command; the run is closed cleaned', async (t) => {
  const h = harness(t);
  const caps = referenceProbeCapabilitiesForTests(h.context);
  const foreign = new ExecutionFence();
  const controlled = issueTestReferenceProbeOrchestratorCapabilities({ ...caps, transport: (permit, ctx) => { const tr = caps.transport(permit, ctx); assert.ok(tr.attachExecutionFence(foreign)); return tr; } });
  const r = await h.world.run(runReferenceProbeCore(h.request, controlled));
  assert.deepEqual(r, { result: 'REFUSED', stage: 'TRANSPORT', rules: ['execution_fence_attach_refused'] });
  assert.equal(h.primitive.specs.length, 0, 'no command');
  assert.equal(foreign.sealed, false);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  assert.deepEqual(reg.runs().map((x) => x.closed?.finalState), ['cleaned']);
  assert.equal(fs.existsSync(path.join(h.stagingRoot, RUN_ID)), false);
});

test('P2 orchestrator: the guard and the transport hold the watchdog\'s own fence; the hard deadline seals exactly it, so both refuse every new operation', async (t) => {
  const h = harness(t);
  let transport: AsyncRealLimaTransport | undefined;
  let env: RunEnv | undefined;
  const caps = referenceProbeCapabilitiesForTests(h.context);
  const controlled = issueTestReferenceProbeOrchestratorCapabilities({ ...caps, transport: (p, c) => (transport = caps.transport(p, c)), startRun: (_i, e) => { env = e; return new Promise<RunReport>(() => undefined); } });
  const r = await h.world.run(runReferenceProbeCore(h.request, controlled));
  assert.equal(r.result, 'TIMED_OUT');
  const guard = env!.backend as ProbeSlotGuardBackend;
  // The same instance on both sides (the identity the orchestrator checked before the backend, the preflight and the Controller).
  const probe = new ExecutionFence();
  assert.equal(transport!.executionFenceIs(probe), false);
  assert.equal(guard.fenceIs(probe), false);
  // The watchdog's seal reaches the transport: a new command is refused before the primitive.
  const n = h.primitive.specs.length;
  const list = (buildLimaCommand(CONTEXT, 'list', {}) as { command: Parameters<AsyncRealLimaTransport['run']>[0] }).command;
  assert.equal(((await h.world.run(transport!.run(list))) as { status: string }).status, 'FAILED_TO_RUN');
  assert.equal(transport!.classifications.at(-1)?.reason, 'COMMAND_REJECTED');
  assert.equal(await h.world.run(guard.createTrialVm(`${RUN_ID}-trial-0`, { trialIndex: 0 } as never)), 'FAILED');
  assert.ok(guard.refusals.includes('create:execution_fence_sealed'));
  assert.equal(h.primitive.specs.length, n);
  assert.equal(h.primitive.specs.filter(isTransfer).length, 0);
});

// --- static placement (not dynamic evidence; the flag-off paths cannot be reached) ------------------------------------

const SRC = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src');
const code = (f: string) => fs.readFileSync(path.join(SRC, f), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

test('static: the REAL_GATED_PROBE command acceptance requires an attached fence; probeBackendRule passes the attached fence facts', () => {
  const apt = code('async-process-transport.ts');
  const run = apt.slice(apt.indexOf('  async run(command: LimaCommand | TransferCommand'), apt.indexOf('  async #runTransfer('));
  const permitted = run.indexOf("if (!this.#executionPermitted()) return record(failed('EXECUTION_NOT_AUTHORIZED'));");
  const fenceRequired = run.indexOf("if (this.#authority === 'REAL_GATED_PROBE' && this.#fence === undefined) return record(failed('EXECUTION_NOT_AUTHORIZED'));");
  const fenceClosed = run.indexOf("if (this.#fenceClosed()) return record(failed('COMMAND_REJECTED'));");
  // Right after the authority check, before the fence seal check, every transfer and the adapter (Lima and transfer alike).
  assert.ok(permitted > 0 && fenceRequired > permitted && fenceClosed > fenceRequired && fenceRequired < run.indexOf('isTransferCommandShape(command)') && fenceRequired < run.indexOf('this.#adapter.run('));
  // The authority lines of every transport kind are unchanged.
  for (const line of ["if (authority === 'REAL_WITH_TEST_ADAPTER') return isTestProcessAdapter(this.#adapter);", "if (authority === 'REAL_GATED') return REAL_EXECUTION_ENABLED && isExecutionDecisionAuthorized(this.#decision) && isApprovedProcessAdapter(this.#adapter);",
    "return REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED && referenceProbePermitFacts(this.#decision)?.origin === 'PRODUCTION' && referenceProbePermitBoundTo(this.#decision, 'transport', this) && isApprovedProcessAdapter(this.#adapter);"])
    assert.ok(apt.includes(line), line);
  assert.ok(apt.includes('fenceAttached: x.#fence !== undefined, fenceSealed: x.#fence?.sealed === true,'));
  const rule = apt.slice(apt.indexOf('export function referenceProbeBackendTransportRule('), apt.indexOf('export class ExecutionFence'));
  const order = ["'probe_transport_authority_not_enabled'", "'execution_fence_not_attached'", "'execution_fence_sealed'", "'production_permit_required'", "'adapter_not_approved'", "'transport_not_bound_to_permit'"].map((s) => rule.indexOf(s));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1]!)), String(order));
  assert.ok(apt.includes('return this.#fence !== undefined && ExecutionFence.isFence(fence) && this.#fence === fence;'));
});

test('static: the hard deadline seals fence, staging, ledger, journal, then cancellation and permit, in one synchronous step; the identity check precedes backend, preflight and Controller', () => {
  const orch = code('reference-probe-orchestrator.ts');
  const core = orch.slice(orch.indexOf('export async function runReferenceProbeCore('));
  const onHard = core.slice(core.indexOf('void hard.fired.then('), core.indexOf('const untilHard = '));
  const steps = ["fence.seal('hard_deadline');", 'staging?.seal();', "handle.store.sealWrites('hard_deadline');", 'handle.journal.close();', "runCancellation.request('hard_deadline');", 'consumeReferenceProbeRunPermit(', 'resolveHard(HARD_DEADLINE);'].map((s) => onHard.indexOf(s));
  assert.ok(steps.every((v, i) => v > 0 && (i === 0 || v > steps[i - 1]!)), String(steps));
  assert.ok(!/\bawait\b|\.then\(|cleanup\(|closeRun\(|registry\.close\(|store\.close\(/.test(onHard.slice(onHard.indexOf('=> {'))), 'synchronous, nothing closed, removed or released');
  const check = "if (!fenceBound()) return abandon('EXECUTION_FENCE', ['execution_fence_identity_mismatch']);";
  const first = core.indexOf(check);
  assert.ok(first > core.indexOf('const guard = new ProbeSlotGuardBackend(') && first > core.indexOf('transport.attachExecutionFence(fence)') && first < core.indexOf('backend = new AsyncLimaBackend('));
  const second = core.indexOf(check, first + 1);
  assert.ok(second > core.indexOf('if (!guard.attach(backend))') && second < core.indexOf('untilHard(backend.preflight('));
  const third = core.indexOf(check, second + 1);
  assert.ok(third > core.indexOf("if (fence.sealed) return abandon('EXECUTION_FENCE'") && third < core.indexOf("caps.checkpoint('before_controller');"));
  assert.equal(core.indexOf(check, third + 1), -1);
  assert.ok(core.includes('const fenceBound = (): boolean => transport !== undefined && transport.executionFenceIs(fence) && guard.fenceIs(fence);'));
  assert.ok(orch.includes('return this.#fence !== undefined && ExecutionFence.isFence(fence) && this.#fence === fence;'));
});

test('static: the store seal is checked first in append and truncateTo; close of a sealed store returns before the lock is touched; read has no seal check', () => {
  const pls = code('private-ledger-store.ts');
  for (const m of ['  append(text: string): void {\n', '  truncateTo(byteLength: number): void {\n'])
    assert.ok(pls.includes(`${m}    if (this.#sealed !== undefined) throw new LedgerStoreRefused('store_sealed');\n    this.#assertHeld();`), m);
  const close = pls.slice(pls.indexOf('  close(): void {'), pls.indexOf('  isHeld(): boolean {'));
  // The lock removal is the try block that follows; a sealed store returns before it.
  assert.ok(close.indexOf('if (this.#sealed !== undefined) return;') > close.indexOf('this.#open = false;') && close.indexOf('if (this.#sealed !== undefined) return;') < close.indexOf('try {'));
  const read = pls.slice(pls.indexOf('  read(): string {'), pls.indexOf('  append(text: string): void {'));
  assert.ok(!read.includes('#sealed'));
  assert.ok(pls.includes("if (this.#sealed === undefined) this.#sealed = typeof reason === 'string' && reason.length > 0 ? reason : 'sealed';"));
  assert.equal((pls.match(/this\.#sealed = /g) ?? []).length, 1, 'set in one place only, never cleared');
  assert.ok(pls.includes('export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'));
});
