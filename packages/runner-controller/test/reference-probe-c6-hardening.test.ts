// HD-0032 WP-C C6 final hardening: the Execution Fence, the backend's own REAL_GATED_PROBE rule, the ownership hold and
// the two-stage run watchdog. Every test is dynamic over fakes: a VirtualWorld virtual clock, a FAKE process primitive
// behind the supervising adapter, fresh test roots under the OS tmpdir (harness). Nothing starts a program, no network is
// used, and a synthetic result is never a production result.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SupervisedAsyncProcessAdapter } from '../src/async-process-supervisor.ts';
import { AsyncRealLimaTransport, ExecutionFence, referenceProbeBackendTransportRule } from '../src/async-process-transport.ts';
import type { RunReport } from '../src/controller-core.ts';
import { AsyncLimaBackend, LimaBackendRefused, backendTransportRule } from '../src/lima-backend.ts';
import { buildLimaCommand } from '../src/lima-command.ts';
import { breakStaleLedgerLock } from '../src/private-ledger-store.ts';
import { REFERENCE_PROBE_TRIAL_SLOT } from '../src/reference-probe-admission.ts';
import { issueTestReferenceProbeOrchestratorCapabilities, runReferenceProbeCore, type ReferenceProbeOrchestratorCapabilities } from '../src/reference-probe-orchestrator.ts';
import { REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, bindReferenceProbePermit, consumeReferenceProbeRunPermit, recordReferenceProbePermit, referenceProbePermitFacts } from '../src/reference-probe-permit.ts';
import type { ProcessRunSpec } from '../src/process-transport.ts';
import { PrivateRunRegistry, breakStaleRegistryLock } from '../src/run-registry.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { referenceProbeCapabilitiesForTests } from '../src/testing/reference-probe-orchestrator-for-tests.ts';
import { FakeAsyncPrimitive, VirtualCancellation, VirtualWorld, type FakeProcBehaviour } from './support/async-fakes.ts';
import { policyWith } from './support/fixtures.ts';
import { CONTEXT } from './support/lima-fakes.ts';
import { isTransfer, stepNameOf } from './support/reference-probe-c3c4-fixtures.ts';
import { PROBE_POLICY, REPO, harness, removeStagingResidueForTests } from './support/reference-probe-c5c6-fixtures.ts';

const RUN_ID = 'rp-ctl-plain-0001';
const P = PROBE_POLICY as unknown as { time: { runBudgetMs: number }; allowances: { finalCleanupAllowanceMs: number } };
const SOFT = P.time.runBudgetMs;
const HARD = SOFT + P.allowances.finalCleanupAllowanceMs;
const ops = (h: ReturnType<typeof harness>, op: string) => h.primitive.specs.filter((s) => s.args[0] === op).length;
const drain = async () => { for (let i = 0; i < 200; i += 1) await Promise.resolve(); };
function deferred<T>() {
  let resolve: (v: T) => void = () => undefined;
  let reject: (e: unknown) => void = () => undefined;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
// The registry and ledger locks a crashed or held run leaves behind (operator step of the recovery).
function breakLocks(h: ReturnType<typeof harness>) {
  breakStaleRegistryLock({ root: h.registryRoot, repositoryRoot: REPO, lockToken: fs.readFileSync(path.join(h.registryRoot, 'registry.lock'), 'utf8').trim() });
  const dir = path.join(h.registryRoot, 'runs', RUN_ID);
  const ledgerLock = path.join(dir, 'run-ledger.lock');
  if (fs.existsSync(ledgerLock)) breakStaleLedgerLock({ dataDir: dir, repositoryRoot: REPO, lockToken: fs.readFileSync(ledgerLock, 'utf8').trim() });
}
// TEST capabilities whose Controller entry is replaced (the startRun the test controls); everything else is the TEST wiring.
function capsWithStartRun(h: ReturnType<typeof harness>, startRun: ReferenceProbeOrchestratorCapabilities['startRun']) {
  const caps = referenceProbeCapabilitiesForTests(h.context);
  return { caps, controlled: issueTestReferenceProbeOrchestratorCapabilities({ ...caps, startRun }) };
}

// --- Execution Fence on the transport ---------------------------------------------------------------------------------

function fencedTransport(behaviour?: (spec: ProcessRunSpec, n: number) => FakeProcBehaviour | undefined) {
  const world = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(world);
  primitive.behaviour = behaviour ?? ((spec) => (spec.args[0] === 'start' || spec.args[0] === 'delete' ? { exitAfterMs: 5, exit: { code: 0 } } : undefined));
  const adapter = new SupervisedAsyncProcessAdapter(primitive, world);
  const transport = asyncRealTransportWithFakeAdapterForTests(adapter, CONTEXT);
  const fence = new ExecutionFence();
  const lima = (op: 'start' | 'delete' | 'list') => (buildLimaCommand(CONTEXT, op, op === 'list' ? {} : { vmName: 'prc-0000000000000000' }) as { command: Parameters<AsyncRealLimaTransport['run']>[0] }).command;
  return { world, primitive, transport, fence, lima };
}

test('fence: attached once before the first command; a copy, a Proxy or a look-alike is not a fence', async () => {
  const x = fencedTransport();
  for (const fake of [{}, { ...x.fence }, new Proxy(x.fence, {}), Object.create(ExecutionFence.prototype), undefined]) assert.equal(x.transport.attachExecutionFence(fake), false);
  assert.equal(x.transport.attachExecutionFence(x.fence), true);
  assert.equal(x.transport.attachExecutionFence(new ExecutionFence()), false, 'only once');
  const late = fencedTransport();
  await late.world.run(late.transport.run(late.lima('list')));
  assert.equal(late.transport.attachExecutionFence(late.fence), false, 'never after a command');
  // A fence is sealed once and never reopened; the first reason is kept.
  const f = new ExecutionFence();
  assert.equal(f.sealed, false);
  f.seal('hard_deadline');
  f.seal('other');
  assert.deepEqual([f.sealed, f.reason], [true, 'hard_deadline']);
});

test('fence: a sealed fence rejects every new Lima command before the adapter; a command in flight is not cut, the next one is refused', async () => {
  const x = fencedTransport((spec) => (spec.args[0] === 'start' ? { exitAfterMs: 1000, exit: { code: 0 } } : spec.args[0] === 'delete' ? { exitAfterMs: 5, exit: { code: 0 } } : undefined));
  assert.equal(x.transport.attachExecutionFence(x.fence), true);
  const inFlight = x.transport.run(x.lima('start'));
  x.world.schedule(500, () => x.fence.seal('hard_deadline'));
  const r1 = await x.world.run(inFlight);
  assert.equal((r1 as { status: string }).status, 'EXITED', 'the command already started is supervised to its end');
  const before = x.primitive.specs.length;
  for (const op of ['delete', 'list'] as const) {
    const r = await x.world.run(x.transport.run(x.lima(op)));
    assert.equal((r as { status: string }).status, 'FAILED_TO_RUN', op);
  }
  assert.equal(x.primitive.specs.length, before, 'nothing reached the primitive after the seal');
  assert.equal(x.transport.classifications.at(-1)?.reason, 'COMMAND_REJECTED');
});

test('fence: an unconfirmed process ownership seals the fence in the transport; no new command (not even a delete) starts', async () => {
  const x = fencedTransport((spec) => (spec.args[0] === 'start' ? { startUnknown: true } : spec.args[0] === 'delete' ? { exitAfterMs: 5, exit: { code: 0 } } : undefined));
  assert.equal(x.transport.attachExecutionFence(x.fence), true);
  await x.world.run(x.transport.run(x.lima('start')));
  assert.ok(x.transport.unconfirmedProcesses + x.transport.unresolvedOwnerships > 0);
  assert.equal(x.fence.sealed, false, 'not sealed until the next command is asked for');
  const before = x.primitive.specs.length;
  const r = await x.world.run(x.transport.run(x.lima('delete')));
  assert.equal((r as { status: string }).status, 'FAILED_TO_RUN');
  assert.deepEqual([x.fence.sealed, x.fence.reason], [true, 'process_ownership_unconfirmed']);
  assert.equal(x.primitive.specs.length, before);
  // Without a fence (every existing path), the transport behaves exactly as before: the delete is issued.
  const y = fencedTransport((spec) => (spec.args[0] === 'start' ? { startUnknown: true } : spec.args[0] === 'delete' ? { exitAfterMs: 5, exit: { code: 0 } } : undefined));
  await y.world.run(y.transport.run(y.lima('start')));
  const n = y.primitive.specs.length;
  await y.world.run(y.transport.run(y.lima('delete')));
  assert.equal(y.primitive.specs.length, n + 1);
});

// --- the backend's own REAL_GATED_PROBE rule --------------------------------------------------------------------------

test('backend: REAL_GATED_PROBE is decided by its own rule (switch, PRODUCTION permit, approved adapter, bound transport); the Smoke rule is unchanged', () => {
  const binding = { runId: RUN_ID, store: {}, backend: {}, clock: {}, cancellation: {}, authorizationDigest: `sha256:${'1'.repeat(64)}`, executionBindingDigest: `sha256:${'2'.repeat(64)}`,
    transferPlanDigest: `sha256:${'3'.repeat(64)}`, probeAdmissionDigest: `sha256:${'4'.repeat(64)}`,
    executionIdentity: { probeRunId: RUN_ID, executionTrialIndex: 0, executionResourceId: `${RUN_ID}-trial-0`, executionVmName: 'prc-0000000000000000', stagingTrialId: `${RUN_ID}-trial-0` } };
  const prod = recordReferenceProbePermit('PRODUCTION', binding as never)!;
  const testPermit = recordReferenceProbePermit('TEST', binding as never)!;
  const t = {};
  // HD-0033 (amendment): the rule also needs an attached, unsealed Execution Fence (wp-d-ha1-safety-closure.test.ts).
  const base = { enabled: true, fenceAttached: true, fenceSealed: false, permit: prod, transport: t, adapterApproved: true };
  assert.equal(REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, false);
  assert.equal(referenceProbeBackendTransportRule({ ...base, enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED }), 'probe_transport_authority_not_enabled');
  for (const permit of [undefined, testPermit, { ...prod }, new Proxy(prod, {})]) assert.equal(referenceProbeBackendTransportRule({ ...base, permit }), 'production_permit_required');
  assert.equal(referenceProbeBackendTransportRule({ ...base, adapterApproved: false }), 'adapter_not_approved');
  assert.equal(referenceProbeBackendTransportRule(base), 'transport_not_bound_to_permit');
  assert.equal(bindReferenceProbePermit(prod, 'transport', t, 'PRODUCTION'), undefined);
  assert.equal(referenceProbeBackendTransportRule(base), undefined, 'every condition met (pure rule only; no such transport can exist here)');
  // Not a probe transport: the TEST transport and look-alikes; the backend's existing rule decides them as before.
  const x = fencedTransport();
  assert.equal(AsyncRealLimaTransport.probeBackendRule(x.transport), 'not_a_probe_transport');
  for (const v of [{}, { ...x.transport }, new Proxy(x.transport, {})]) assert.equal(AsyncRealLimaTransport.probeBackendRule(v), 'not_a_probe_transport');
  assert.equal(backendTransportRule('REAL_GATED'), 'real_transport_not_authorized');
  assert.equal(backendTransportRule(undefined), 'transport_not_authorized');
  assert.equal(backendTransportRule('REAL_WITH_TEST_ADAPTER'), undefined);
  // A look-alike that is not an AsyncRealLimaTransport still meets the existing refusal (no probe path for it).
  assert.throws(() => new AsyncLimaBackend({ transport: { run: () => undefined } } as never), (e: unknown) => e instanceof LimaBackendRefused && e.rule === 'transport_not_authorized');
});

// --- ownership hold ---------------------------------------------------------------------------------------------------

test('ownership hold: after an unconfirmed ownership nothing more starts (no cleanup-unit, no delete); staging kept, run open, lock held; recovery only by the operator', async (t) => {
  const h = harness(t);
  const transferOf = h.primitive.behaviour!;
  // agent:run-trial: the start is unknown (a child may exist). Everything else answers normally.
  h.primitive.behaviour = (spec, n) => (isTransfer(spec) && stepNameOf(h.fixture.execution, spec) === 'agent:run-trial' ? { startUnknown: true } : transferOf(spec, n));
  const r = await h.world.run(runReferenceProbeForTestsOf(h));
  if (r.result !== 'RUN_FINISHED') return assert.fail(JSON.stringify(r));
  assert.deepEqual([r.staging, r.closed, r.fence, r.recovery], ['RETAINED_OWNERSHIP_UNCONFIRMED', { notClosed: 'process_ownership_unconfirmed' }, 'process_ownership_unconfirmed', 'OPERATOR_REQUIRED']);
  const names = h.primitive.specs.filter(isTransfer).map((s) => stepNameOf(h.fixture.execution, s));
  assert.equal(names.at(-1), 'agent:run-trial', 'nothing after the unconfirmed command');
  assert.ok(!names.includes('agent:cleanup-unit'));
  assert.equal(ops(h, 'delete'), 0, 'no new delete command after the ownership became unconfirmed');
  assert.ok(fs.existsSync(path.join(h.stagingRoot, RUN_ID)), 'staging retained');
  assert.throws(() => PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO }), /registry_locked/, 'the registry lock is not released');
  // Operator: after breaking the stale locks, the open run is visible and refuses a new run; the recovery itself refuses
  // to close while the durable ownership journal still has an unresolved ownership (no guessing that the process ended).
  breakLocks(h);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  assert.ok(reg.audit().length > 0);
  assert.deepEqual(reg.runs().map((x) => [x.runId, x.closed]), [[RUN_ID, undefined]]);
  const hd = reg.openRunForRecovery(RUN_ID);
  if (hd.ok) assert.throws(() => reg.recordRecovery(hd.handle), /ownership|unresolved|journal/);
  else assert.match(hd.rule, /ownership|unresolved|journal/);
});
const runReferenceProbeForTestsOf = (h: ReturnType<typeof harness>, caps = referenceProbeCapabilitiesForTests(h.context)) => runReferenceProbeCore(h.request, caps);

// --- watchdog: soft deadline ------------------------------------------------------------------------------------------

test('soft deadline: at start + the Runner Policy run budget the run cancellation is requested and the run ends through the normal cancellation and cleanup', async (t) => {
  const budget = 900_000;
  const policy = policyWith((p) => { p.resources.memoryMaxMiB = 512; p.time.runBudgetMs = budget; });
  const h = harness(t);
  // VM create and start each take 450 s of virtual time (they answer through the Lima simulation and stop on SIGTERM).
  const transferOf = h.primitive.behaviour!;
  h.primitive.behaviour = (spec, n) => {
    if (spec.args[0] === 'create' || spec.args[0] === 'start') {
      const r = h.primitive.sim.run({ op: spec.args[0], argv: [spec.file, ...spec.args], env: spec.env, timeoutMs: spec.timeoutMs }) as { exitCode: number; stdout: string };
      return { exitAfterMs: 450_000, exit: { code: r.exitCode }, stdout: r.stdout, termExitAfterMs: 5 };
    }
    return transferOf(spec, n);
  };
  const r = await h.world.run(runReferenceProbeCore({ ...h.request, runnerPolicy: policy }, referenceProbeCapabilitiesForTests(h.context)));
  if (r.result !== 'RUN_FINISHED') return assert.fail(JSON.stringify(r));
  assert.deepEqual(r.cancellation, ['soft_deadline']);
  assert.ok(h.world.now() >= budget && h.world.now() < budget + P.allowances.finalCleanupAllowanceMs, String(h.world.now()));
  assert.equal(r.run.result, 'RUN_ENDED');
  if (r.run.result === 'RUN_ENDED') assert.equal(r.run.endedVia, 'cancelled');
  assert.deepEqual([r.staging, r.recovery, r.fence], ['REMOVED', 'NONE', undefined]);
  assert.equal(ops(h, 'create'), 1);
  assert.equal(ops(h, 'delete'), 1, 'one cleanup deletion');
  assert.deepEqual(h.primitive.specs.filter(isTransfer), [], 'the cancellation came before any transfer');
  assert.equal(h.world.pendingTimers, 0, 'both watchdog timers disposed');
});

test('timeout and cancellation together: the same instant requests the cancellation once; one cleanup, one deletion, no double operation', async (t) => {
  const budget = 900_000;
  const policy = policyWith((p) => { p.resources.memoryMaxMiB = 512; p.time.runBudgetMs = budget; });
  const h = harness(t);
  const transferOf = h.primitive.behaviour!;
  h.primitive.behaviour = (spec, n) => {
    if (spec.args[0] === 'create' || spec.args[0] === 'start') {
      const r = h.primitive.sim.run({ op: spec.args[0], argv: [spec.file, ...spec.args], env: spec.env, timeoutMs: spec.timeoutMs }) as { exitCode: number; stdout: string };
      return { exitAfterMs: 450_000, exit: { code: r.exitCode }, stdout: r.stdout, termExitAfterMs: 5 };
    }
    return transferOf(spec, n);
  };
  const external = new VirtualCancellation(h.world, budget);
  const r = await h.world.run(runReferenceProbeCore({ ...h.request, runnerPolicy: policy }, referenceProbeCapabilitiesForTests({ ...h.context, cancellation: external })));
  if (r.result !== 'RUN_FINISHED') return assert.fail(JSON.stringify(r));
  assert.deepEqual([...r.cancellation].sort(), ['caller_cancelled', 'soft_deadline']);
  assert.equal(ops(h, 'delete'), 1);
  assert.equal(r.run.result, 'RUN_ENDED');
  assert.deepEqual([r.staging, r.recovery], ['REMOVED', 'NONE']);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  assert.deepEqual(reg.runs().map((x) => x.closed?.finalState), ['cleaned']);
});

// --- watchdog: hard deadline ------------------------------------------------------------------------------------------

test('hard deadline: the fence closes, TIMED_OUT says nothing stopped; registry, ledger and staging are kept unresolved; the permit is spent', async (t) => {
  const h = harness(t);
  const hang = deferred<RunReport>();
  let env: Parameters<ReferenceProbeOrchestratorCapabilities['startRun']>[1] | undefined;
  const { controlled } = capsWithStartRun(h, (_input, e) => { env = e; return hang.promise; });
  const r = await h.world.run(runReferenceProbeCore(h.request, controlled));
  assert.deepEqual(r, {
    result: 'TIMED_OUT', origin: 'TEST', stage: 'CONTROLLER', fence: 'SEALED', permit: 'CONSUMED_BY_FENCE', processState: 'UNKNOWN', ownership: 'UNCONFIRMED',
    registry: 'RUN_OPEN_LOCK_HELD', staging: 'RETAINED', recovery: 'OPERATOR_REQUIRED', executionPermission: 'NOT_GRANTED', evidence: 'NONE',
  });
  assert.equal(h.world.now(), HARD, 'exactly at start + run budget + cleanup allowance (start = 0)');
  assert.ok(env !== undefined && env.cancellation.isRequested(), 'the soft deadline requested the cancellation first');
  // The permit can never be used again (consumed by the fence, with the run's own objects).
  assert.equal(referenceProbePermitFacts(env!.permit)?.state, 'CONSUMED');
  assert.equal(consumeReferenceProbeRunPermit(env!.permit, 'TEST', { runId: RUN_ID, store: env!.store, backend: env!.backend, clock: env!.clock, cancellation: env!.cancellation }), 'permit_already_used');
  // Nothing closed or released: the registry lock is held, the run is open, the staging directory is still there.
  assert.throws(() => PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO }), /registry_locked/);
  assert.ok(fs.existsSync(path.join(h.stagingRoot, RUN_ID)));
});

test('hard deadline: a promise that settles late starts nothing; the guard refuses every VM step and nothing reaches the process primitive; the seal is never lifted', async (t) => {
  const h = harness(t);
  const hang = deferred<RunReport>();
  let env: Parameters<ReferenceProbeOrchestratorCapabilities['startRun']>[1] | undefined;
  const { caps, controlled } = capsWithStartRun(h, (_input, e) => { env = e; return hang.promise; });
  const r = await h.world.run(runReferenceProbeCore(h.request, controlled));
  assert.equal(r.result, 'TIMED_OUT');
  const specsAtTimeout = h.primitive.specs.length;
  // 1. The Controller entry resolves late: no cleanup, no close, no release follows.
  hang.resolve(Object.freeze({ result: 'RUN_START_REFUSED' as const, rule: 'late' }) as unknown as RunReport);
  await drain();
  assert.throws(() => PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO }), /registry_locked/);
  assert.ok(fs.existsSync(path.join(h.stagingRoot, RUN_ID)));
  // 2. The real TEST Controller entry called late with the run's objects: the permit is spent, nothing runs.
  const late = await h.world.run(caps.startRun({ runId: RUN_ID, runnerPolicy: PROBE_POLICY, runtimeProfile: h.request.runtimeProfile, reproContract: h.request.reproContract, runtimeVerification: h.request.runtimeVerification }, env!));
  assert.deepEqual(late, { result: 'RUN_START_REFUSED', rule: 'permit_already_used' });
  // 3. Any VM step through the guard is refused by the fence before the backend; a deletion stays UNCONFIRMED.
  const guard = env!.backend;
  assert.equal(await h.world.run(guard.createTrialVm(`${RUN_ID}-trial-0`, REFERENCE_PROBE_TRIAL_SLOT)), 'FAILED');
  assert.equal(await h.world.run(guard.prepareTrialUnit(`${RUN_ID}-trial-0`, REFERENCE_PROBE_TRIAL_SLOT, () => 'CONTINUE')), 'UNIT_PREPARE_FAILED');
  assert.deepEqual(await h.world.run(guard.runTarget(`${RUN_ID}-trial-0`, REFERENCE_PROBE_TRIAL_SLOT, () => 'CONTINUE')), { targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' });
  assert.equal(await h.world.run(guard.deleteTrialVm(`${RUN_ID}-trial-0`)), 'UNCONFIRMED');
  assert.deepEqual((guard as unknown as { refusals: string[] }).refusals, ['create:execution_fence_sealed', 'prepare:execution_fence_sealed', 'target:execution_fence_sealed', 'delete:execution_fence_sealed']);
  assert.equal(h.primitive.specs.length, specsAtTimeout, 'no command reached the process primitive after the hard deadline');
  // 4. A late rejection is observed (no unhandled rejection) and changes nothing either.
  const h2 = harness(t);
  const hang2 = deferred<RunReport>();
  const c2 = capsWithStartRun(h2, () => hang2.promise);
  assert.equal((await h2.world.run(runReferenceProbeCore(h2.request, c2.controlled))).result, 'TIMED_OUT');
  hang2.reject(new Error('late failure'));
  await drain();
  assert.throws(() => PrivateRunRegistry.open({ root: h2.registryRoot, repositoryRoot: REPO }), /registry_locked/);
});

test('hard deadline, then operator recovery: locks broken by the operator, the open run recovered and closed, staging residue removed; the nonce is never reusable', async (t) => {
  const h = harness(t);
  const { controlled } = capsWithStartRun(h, () => new Promise<RunReport>(() => undefined));
  assert.equal((await h.world.run(runReferenceProbeCore(h.request, controlled))).result, 'TIMED_OUT');
  // The next run is refused while the run is unresolved.
  const blocked = await h.world.run(runReferenceProbeCore({ ...h.request, envelopeBytes: h.envelope({ nonce: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' }) }, referenceProbeCapabilitiesForTests(h.context)));
  assert.ok(blocked.result === 'REFUSED' && blocked.stage === 'REGISTRY' && blocked.rules.includes('registry_locked'), JSON.stringify(blocked));
  breakLocks(h);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  assert.ok(reg.audit().length > 0, 'the open run refuses the next run');
  const hd = reg.openRunForRecovery(RUN_ID);
  if (!hd.ok) { reg.close(); return assert.fail(hd.rule); }
  assert.equal(reg.recordRecovery(hd.handle).finalState, 'cleaned');
  reg.close();
  removeStagingResidueForTests(h, RUN_ID);
  const replay = await h.world.run(runReferenceProbeCore(h.request, referenceProbeCapabilitiesForTests(h.context)));
  assert.ok(replay.result === 'REFUSED' && replay.stage === 'GATE' && replay.rules.includes('nonce_replayed'), JSON.stringify(replay));
  assert.equal(ops(h, 'create'), 0);
});

test('watchdog: no timer refuses before the registry; the deadline arithmetic is checked (safe integers, budget and cleanup allowance apart)', async (t) => {
  const h = harness(t);
  const caps = referenceProbeCapabilitiesForTests(h.context);
  const noTimer = issueTestReferenceProbeOrchestratorCapabilities({ ...caps, timer: undefined });
  assert.deepEqual(await runReferenceProbeCore(h.request, noTimer), { result: 'REFUSED', stage: 'DEADLINE', rules: ['run_timer_absent'] });
  // A timer whose clock is not a safe integer: refused right after the registration, before any command; the run is closed.
  const bad = issueTestReferenceProbeOrchestratorCapabilities({ ...caps, timer: { now: () => Number.MAX_SAFE_INTEGER, until: h.world.until.bind(h.world) } });
  const r = await h.world.run(runReferenceProbeCore(h.request, bad));
  assert.deepEqual(r, { result: 'REFUSED', stage: 'DEADLINE', rules: ['deadline_not_computable'] });
  assert.equal(h.primitive.specs.length, 0);
  // The budget is the Runner Policy's run budget; the cleanup allowance is the policy's final cleanup allowance.
  assert.equal(SOFT, 7_200_000);
  assert.equal(HARD - SOFT, 60_000);
});

// --- static placement (in addition to the dynamic tests above) --------------------------------------------------------

const SRC = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src');
const code = (f: string) => fs.readFileSync(path.join(SRC, f), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

test('static: the fence is checked at command acceptance (transport) and before every VM step (guard); the backend probe branch never reaches the Smoke rule', () => {
  const apt = code('async-process-transport.ts');
  const run = apt.slice(apt.indexOf('  async run(command: LimaCommand | TransferCommand'), apt.indexOf('  async #runTransfer('));
  const permitted = run.indexOf("if (!this.#executionPermitted()) return record(failed('EXECUTION_NOT_AUTHORIZED'));");
  const fenced = run.indexOf("if (this.#fenceClosed()) return record(failed('COMMAND_REJECTED'));");
  assert.ok(permitted > 0 && fenced > permitted && fenced < run.indexOf('isTransferCommandShape(command)') && fenced < run.indexOf('this.#adapter.run('));
  assert.ok(run.indexOf('this.#commandStarted = true;') < fenced, 'C2-F1: the command is recorded as started before any check');
  assert.ok(apt.includes("if (!fence.sealed && this.unconfirmedProcesses + this.unresolvedOwnerships > 0) fence.seal('process_ownership_unconfirmed');"));
  // HD-0033 (amendment): the same call with the two fence facts of the attached fence.
  assert.ok(apt.includes('return referenceProbeBackendTransportRule({ enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, fenceAttached: x.#fence !== undefined, fenceSealed: x.#fence?.sealed === true,\n      permit: x.#decision, transport: x, adapterApproved: isApprovedProcessAdapter(x.#adapter) });'));
  const lb = code('lima-backend.ts');
  const check = lb.slice(lb.indexOf('function checkTransportAuthority('), lb.indexOf('\n}\n', lb.indexOf('function checkTransportAuthority(')));
  // No probe transport can exist while the switch is false, so the branch itself is pinned here (exact lines, order).
  const branch = "  if (AsyncRealLimaTransport.isReferenceProbeTransport(transport)) {\n    const probe = driver === 'ASYNC' ? AsyncRealLimaTransport.probeBackendRule(transport) : 'probe_transport_requires_async_backend';\n    if (probe !== undefined) throw new LimaBackendRefused(probe);\n    return;\n  }\n  const rule = backendTransportRule(transportAuthorityOf(transport));";
  assert.ok(check.includes(branch));
  const probe = check.slice(0, check.indexOf('const rule = backendTransportRule('));
  assert.ok(probe.includes('return;') && !/LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED|REAL_EXECUTION_ENABLED|backendTransportRule|transportAuthorityOf/.test(probe));
  assert.ok(lb.includes("if (authority === 'REAL_GATED' && !(LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED && REAL_EXECUTION_ENABLED)) return 'real_transport_not_authorized';"));
  assert.ok(lb.includes("realTransport: authority === 'REAL_GATED'"), 'the Smoke provenance is unchanged');
  assert.ok(lb.includes("checkTransportAuthority(options.transport, 'SYNC');") && lb.includes("checkTransportAuthority(options.transport, 'ASYNC');"));
  assert.ok(!fs.readFileSync(path.join(SRC, 'lima-backend.ts'), 'utf8').includes('reference-probe'));
  const orch = code('reference-probe-orchestrator.ts');
  const blocked = orch.slice(orch.indexOf('  #blocked('), orch.indexOf('  async createTrialVm('));
  assert.ok(blocked.indexOf("this.#fence?.sealed === true ? 'execution_fence_sealed'") > 0 && blocked.indexOf("'execution_fence_sealed'") < blocked.indexOf("'backend_not_attached'"));
});

test('static: production refuses before the registry; the fence is attached before the journal; staging is never removed before the ownership check', () => {
  const orch = code('reference-probe-orchestrator.ts');
  const core = orch.slice(orch.indexOf('export async function runReferenceProbeCore('));
  const pre = core.indexOf("if (rules.length > 0) return refused('PRODUCTION_PRECONDITION', rules);");
  assert.ok(pre > 0);
  for (const later of ['bindReferenceProbeExecution(', 'caps.openRegistry(', 'auditReferenceProbeStaging(', 'evaluateReferenceProbeGate(', 'observeReferenceProbeIntegrity(', 'ReferenceProbeStagingWriter.open('])
    assert.ok(core.indexOf(later) > pre, later);
  assert.ok(core.indexOf('transport.attachExecutionFence(fence)') < core.indexOf('transport.attachOwnershipJournal(handle.journal)'));
  // Every staging cleanup comes after an ownership check in the same block.
  for (const block of [core.slice(core.indexOf('const abandon = '), core.indexOf('if (!Number.isSafeInteger(startMs)')), core.slice(core.indexOf('const report = (fenceReason'))]) {
    assert.ok(block.indexOf('ownershipUnconfirmed()') > 0 && block.indexOf('ownershipUnconfirmed()') < block.indexOf('staging.cleanup()'), block.slice(0, 80));
    assert.ok(block.indexOf('hold();') < block.indexOf('staging.cleanup()'));
  }
  const hold = core.slice(core.indexOf('const hold = '), core.indexOf('const abandon = '));
  assert.ok(!/cleanup\(|closeRun\(|registry\.close\(/.test(hold));
  // The hold seals the fence and the staging writer (no write, no removal); both awaits are bounded by the hard deadline;
  // a fence sealed before the Controller (by the transport) stops the run there. These have no dynamic trigger that an
  // earlier check would not refuse first, so they are pinned.
  assert.ok(hold.includes("fence.seal('process_ownership_unconfirmed'); staging?.seal();"));
  assert.ok(core.includes("const preflight = await untilHard(backend.preflight('RUN'));") && core.includes('const run = await untilHard(caps.startRun('));
  assert.ok(core.indexOf("if (fence.sealed) return abandon('EXECUTION_FENCE'") > core.indexOf('const changed = contextUnchanged();') && core.indexOf("if (fence.sealed) return abandon('EXECUTION_FENCE'") < core.indexOf('const run = await untilHard('));
  // The hard deadline: fence first, then staging, cancellation, permit; and the TIMED_OUT path closes, removes and releases nothing.
  const onHard = core.slice(core.indexOf('void hard.fired.then('), core.indexOf('const untilHard = '));
  assert.ok(onHard.indexOf("fence.seal('hard_deadline')") < onHard.indexOf('staging?.seal()') && onHard.indexOf('staging?.seal()') < onHard.indexOf('consumeReferenceProbeRunPermit('));
  assert.ok(!/cleanup\(|closeRun\(|registry\.close\(/.test(onHard));
  const timedOut = core.slice(core.indexOf('const timedOut = '), core.indexOf("caps.checkpoint('after_run_registration');"));
  assert.ok(!/cleanup\(|closeRun\(|registry\.close\(/.test(timedOut));
  assert.ok(core.includes("if (preflight === HARD_DEADLINE) return timedOut('PREFLIGHT');") && core.includes("if (run === HARD_DEADLINE) return timedOut('CONTROLLER');"));
  assert.ok(core.includes('const softAt = startMs + runBudgetMs;') && core.includes('const hardAt = softAt + cleanupAllowanceMs;'));
  assert.ok(core.includes("if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(softAt) || !Number.isSafeInteger(hardAt) || startMs < 0) return abandon('DEADLINE', ['deadline_not_computable']);"));
});

test('caller cancellation without a promise (a Controller-style signal) is honoured through the run cancellation', async (t) => {
  const h = harness(t);
  const r = await h.world.run(runReferenceProbeCore(h.request, referenceProbeCapabilitiesForTests({ ...h.context, cancellation: { isRequested: () => true } as never })));
  // Requested before the Controller: the preflight commands are cancelled, the run stops there with no VM and is closed.
  assert.deepEqual(r, { result: 'REFUSED', stage: 'PREFLIGHT', rules: ['version_transport_cancelled', 'list_transport_cancelled'] });
  assert.equal(ops(h, 'create'), 0);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  assert.deepEqual(reg.runs().map((x) => x.closed?.finalState), ['cleaned']);
  assert.equal(fs.existsSync(path.join(h.stagingRoot, RUN_ID)), false);
});

test('ownership hold on an abandoned run: an unconfirmed preflight command keeps staging, the open run and the lock (no cleanup, no close)', async (t) => {
  const h = harness(t);
  const transferOf = h.primitive.behaviour!;
  h.primitive.behaviour = (spec, n) => (spec.args[0] === 'list' ? { startUnknown: true } : transferOf(spec, n));
  const r = await h.world.run(runReferenceProbeCore(h.request, referenceProbeCapabilitiesForTests(h.context)));
  assert.equal(r.result, 'REFUSED');
  if (r.result !== 'REFUSED') return;
  assert.equal(r.stage, 'PREFLIGHT');
  for (const rule of ['run_not_closed:process_ownership_unconfirmed', 'staging_retained', 'registry_lock_held']) assert.ok(r.rules.includes(rule), JSON.stringify(r.rules));
  assert.ok(fs.existsSync(path.join(h.stagingRoot, RUN_ID)));
  assert.throws(() => PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO }), /registry_locked/);
  assert.equal(ops(h, 'create'), 0);
  assert.equal(h.world.pendingTimers, 0, 'the watchdog timers are disposed');
});

test('hard deadline seals the staging writer: the guest can write nothing after it, and nothing is removed', async (t) => {
  const h = harness(t);
  let writer: { write(rel: string, bytes: Uint8Array): string } | undefined;
  const caps = referenceProbeCapabilitiesForTests(h.context);
  const controlled = issueTestReferenceProbeOrchestratorCapabilities({ ...caps, createGuest: (e, m, s) => { writer = s as never; return caps.createGuest(e, m, s); }, startRun: () => new Promise<RunReport>(() => undefined) });
  assert.equal((await h.world.run(runReferenceProbeCore(h.request, controlled))).result, 'TIMED_OUT');
  assert.ok(writer !== undefined);
  assert.equal(writer!.write(`${RUN_ID}-trial-0/scenario.json`, new TextEncoder().encode('late')), 'REFUSED');
  assert.ok(fs.existsSync(path.join(h.stagingRoot, RUN_ID)));
  assert.equal(fs.existsSync(path.join(h.stagingRoot, RUN_ID, `${RUN_ID}-trial-0`, 'scenario.json')), false);
});

test('ownership hold seals the staging writer too: no write after the hold, the files stay', async (t) => {
  const h = harness(t);
  const transferOf = h.primitive.behaviour!;
  h.primitive.behaviour = (spec, n) => (isTransfer(spec) && stepNameOf(h.fixture.execution, spec) === 'agent:run-trial' ? { startUnknown: true } : transferOf(spec, n));
  let writer: { write(rel: string, bytes: Uint8Array): string } | undefined;
  const caps = referenceProbeCapabilitiesForTests(h.context);
  const capture = issueTestReferenceProbeOrchestratorCapabilities({ ...caps, createGuest: (e, m, s) => { writer = s as never; return caps.createGuest(e, m, s); } });
  const r = await h.world.run(runReferenceProbeCore(h.request, capture));
  assert.ok(r.result === 'RUN_FINISHED' && r.staging === 'RETAINED_OWNERSHIP_UNCONFIRMED', JSON.stringify(r));
  assert.equal(writer!.write(`${RUN_ID}-trial-0/files/f999`, new TextEncoder().encode('late')), 'REFUSED');
  assert.ok(fs.readdirSync(path.join(h.stagingRoot, RUN_ID, `${RUN_ID}-trial-0`)).length > 0, 'the staged files are kept');
});
