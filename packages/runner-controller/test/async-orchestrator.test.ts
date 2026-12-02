// B2 async boundary hardening WP4 / WP8: the asynchronous one-VM smoke orchestrator end to end, SYNTHETIC. Test
// anchors, a fake process primitive on a virtual clock (nothing is started, no real time passes), fake repositories
// and private roots in fresh OS temporary directories. A PASS here is synthetic evidence about the code path only; the
// real smoke stays NOT_RUN and no measured evidence is ever produced.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  EXECUTION_SCOPE,
  NODE_RUNTIME_PIN,
  PrivateRunRegistry,
  SupervisedAsyncProcessAdapter,
  breakStaleRegistryLock,
  executeOneVmSmokeAsync,
  productionExecutionCapabilities,
  replayLedgerText,
  smokePlanStatus,
  snapshotExecutionContext,
  type AsyncSmokeReport,
  type AsyncSmokeRequest,
} from '../src/index.ts';
import { executeOneVmSmokeAsyncCore } from '../src/async-execution-orchestrator.ts';
import { recordTestTransport, transportAuthorityOf } from '../src/transport-authority-view.ts';
import { backendTransportRule } from '../src/lima-backend.ts';
import { markTestOrchestratorCapabilities } from '../src/trusted-capabilities.ts';
import { executeOneVmSmokeAsyncForTests, testAsyncOrchestratorCapabilities, type TestAsyncOrchestratorOptions } from '../src/testing/async-orchestrator-for-tests.ts';
import { policyWith, syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { AsyncFakeLimaTransport, FakeAsyncPrimitive, VirtualCancellation, VirtualWorld, type FakeProcBehaviour } from './support/async-fakes.ts';
import { NOW, fakeRepo, payload, privateRoot, signEnvelope, testKey, type FakeRepo } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, PASSING_HOST_CHECKS, type FakeLimaScript } from './support/lima-fakes.ts';
import { OWNERSHIP_JOURNAL_FILE_NAME, replayOwnershipJournal } from '../src/ownership-journal.ts';
import { verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const runtime = verifiedSyntheticRuntime();
const key = testKey();
const EXEC_POLICY = { productImplementationAuthorized: true, implementationAuthorizationScope: EXECUTION_SCOPE, implementationAllowed: ['one_vm_smoke_execution'], implementationDenied: [] };

interface World {
  readonly r: FakeRepo;
  readonly root: string;
  readonly world: VirtualWorld;
  readonly primitive: FakeAsyncPrimitive;
  readonly binding: { sha: string; digest: string; root: string };
  request(over?: Partial<AsyncSmokeRequest>, payloadOver?: Parameters<typeof payload>[1]): AsyncSmokeRequest;
  options(over?: Partial<TestAsyncOrchestratorOptions>): TestAsyncOrchestratorOptions;
  run(req: AsyncSmokeRequest, over?: Partial<TestAsyncOrchestratorOptions>): Promise<AsyncSmokeReport>;
}

function setup(t: TestContext, script: FakeLimaScript = {}, behaviour?: (spec: { args: readonly string[] }) => FakeProcBehaviour | undefined): World {
  const r = fakeRepo(t);
  // The live execution policy is read from the repository by the orchestrator (hypothetical execution scope).
  fs.writeFileSync(path.join(r.repo, 'prep-policy.json'), `${JSON.stringify(EXEC_POLICY)}\n`);
  const root = privateRoot(t);
  const snap = snapshotExecutionContext(r.repo);
  assert.ok(snap.ok, snap.ok ? '' : snap.rule);
  const world = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(world, script);
  if (behaviour !== undefined) primitive.behaviour = (spec) => behaviour(spec);
  const adapter = new SupervisedAsyncProcessAdapter(primitive, world);
  const binding = { sha: snap.snapshot.headSha, digest: snap.snapshot.codeDigest, root };
  let n = 0;
  const w: World = {
    r,
    root,
    world,
    primitive,
    binding,
    request: (over = {}, payloadOver = {}) => ({
      runId: `async-${(n += 1)}`,
      authorizationEnvelope: signEnvelope(payload(binding, payloadOver), key),
      repositoryRoot: r.repo,
      privateDataRoot: root,
      runnerPolicy: syntheticPolicy(),
      runtimeProfile: runtime.runtimeProfile,
      reproContract: syntheticReproContract(),
      runtimeVerification: runtime.verification,
      limaContext: CONTEXT,
      configDir: '/Users/op/.prc-private/configs',
      imagePath: '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img',
      ...over,
    }),
    options: (over = {}) => ({ trustAnchors: [key.anchor], trustedNowEpochMs: NOW, syntheticPin: runtime.pin, adapter, hostChecks: PASSING_HOST_CHECKS, configWriter: new FakeConfigWriter(), clock: world, ...over }),
    run: (req, over = {}) => world.run(executeOneVmSmokeAsyncForTests(req, w.options(over))),
  };
  return w;
}

const ops = (w: World, op: string) => w.primitive.ops(op);
const refusedAt = (report: AsyncSmokeReport, stage: string, rules: string[]) => assert.deepEqual(report, { result: 'REFUSED', stage, rules });
const noLock = (w: World) => assert.equal(fs.existsSync(path.join(w.root, 'registry.lock')), false, 'registry lock released');
const finished = (r: AsyncSmokeReport) => {
  assert.equal(r.result, 'RUN_FINISHED', JSON.stringify(r));
  return r as Extract<AsyncSmokeReport, { result: 'RUN_FINISHED' }>;
};
const audit = (w: World) => {
  const reg = PrivateRunRegistry.open({ root: w.root, repositoryRoot: w.r.repo });
  const problems = reg.audit().map((p) => p.rule);
  reg.close();
  return problems;
};

test('WP8 async happy path (synthetic): one VM, ledger / registry consistent, binding synthetic, measured NOT_VERIFIED, smoke 01-08 PASS', async (t) => {
  const w = setup(t);
  const req = w.request();
  const r = finished(await w.run(req));
  assert.ok(r.run.result === 'RUN_ENDED' && r.run.finalState === 'cleaned' && r.run.failureCause === 'UNIT_PREPARE_FAILED');
  assert.deepEqual(r.closed, { finalState: 'cleaned', ledgerDigest: r.run.ledgerDigest });
  assert.deepEqual(r.guardRefusals, []);
  assert.ok(r.binding.status === 'BOUND' && r.binding.binding.evidenceClass === 'synthetic');
  assert.equal(r.smoke.evidenceClass, 'synthetic');
  assert.deepEqual(Object.values(r.smoke.results), ['PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'NOT_RUN']);
  assert.deepEqual(r.measured, {
    status: 'NOT_VERIFIED',
    missing: ['trusted_human_authorization', 'audited_execution_identity', 'approved_runtime', 'production_capabilities', 'approved_os_process_adapter', 'process_lifecycle_evidence', 'post_run_binding'],
  });
  assert.equal(ops(w, 'create'), 1);
  assert.equal(ops(w, 'delete'), 1);
  assert.equal(w.primitive.sim.instances.size, 0);
  assert.equal(w.primitive.live, 0, 'every handle released');
  assert.equal(w.primitive.released, w.primitive.specs.length);
  noLock(w);
  assert.deepEqual(audit(w), []);
  const ledger = replayLedgerText(fs.readFileSync(path.join(w.root, 'runs', req.runId, 'run-ledger.jsonl'), 'utf8'));
  assert.ok(ledger.ok && ledger.view.lastDigest === r.run.ledgerDigest);
  // Replay of the same authorization: refused before any process.
  const calls = w.primitive.specs.length;
  refusedAt(await w.run({ ...w.request(), authorizationEnvelope: req.authorizationEnvelope }), 'AUTHORIZATION', ['authorization_replayed']);
  assert.equal(w.primitive.specs.length, calls);
  assert.ok(Object.values(smokePlanStatus()).every((s) => s === 'NOT_RUN'));
});

test('WP4 / WP8 async production entry: REFUSED at AUTHORIZATION; the private root is not touched, 0 process starts', async (t) => {
  const w = setup(t);
  refusedAt(await w.world.run(executeOneVmSmokeAsync(w.request())), 'AUTHORIZATION', ['trust_anchor_absent', 'trusted_clock_absent']);
  assert.equal(w.primitive.specs.length, 0);
  assert.deepEqual(fs.readdirSync(w.root), []);
  // The production request carries data only: an injected adapter / clock / host checks / policy is ignored.
  const sneaky = { ...w.request(), processAdapter: new SupervisedAsyncProcessAdapter(w.primitive, w.world), hostChecks: PASSING_HOST_CHECKS, clock: w.world, livePolicy: EXEC_POLICY } as AsyncSmokeRequest;
  refusedAt(await w.world.run(executeOneVmSmokeAsync(sneaky)), 'AUTHORIZATION', ['trust_anchor_absent', 'trusted_clock_absent']);
  // Production execution capabilities are never built in this scope, whatever the decision.
  assert.deepEqual(productionExecutionCapabilities({ decision: 'AUTHORIZED' }, CONTEXT), {
    ok: false,
    rules: ['decision_not_authorized', 'os_process_binding_not_implemented', 'execution_timer_not_implemented', 'monotonic_clock_not_implemented', 'config_writer_not_implemented'],
  });
});

test('WP4 trusted boundary: capability sets that were not issued, or of another origin, are refused', async (t) => {
  const w = setup(t);
  // A hand-made capability object (same functions, not issued).
  const caps = { ...testAsyncOrchestratorCapabilities(w.options()) };
  refusedAt(await w.world.run(executeOneVmSmokeAsyncCore(w.request(), caps)), 'CAPABILITIES', ['orchestrator_capabilities_not_issued']);
  assert.equal(w.primitive.specs.length, 0);
  // Test orchestrator wiring with execution capabilities that were not issued as TEST.
  const plain = { ok: true as const, capabilities: { transport: new AsyncFakeLimaTransport(), hostChecks: PASSING_HOST_CHECKS, configWriter: new FakeConfigWriter(), clock: w.world } };
  refusedAt(await w.run(w.request(), { executionCapabilities: () => plain }), 'TRUSTED_ADAPTER', ['execution_capabilities_origin_mismatch']);
  // Production execution capabilities inside the test wiring: refused (never built), the run closes empty.
  refusedAt(await w.run(w.request(), { executionCapabilities: productionExecutionCapabilities }), 'TRUSTED_ADAPTER', [
    'decision_not_authorized',
    'os_process_binding_not_implemented',
    'execution_timer_not_implemented',
    'monotonic_clock_not_implemented',
    'config_writer_not_implemented',
  ]);
  // Stage 2B WP6-1a (HDR-30 V-P; replaces the forged REAL_GATED object): a real-looking fake transport has no authority
  // at all (no function can mark it REAL_GATED any more), so the backend refuses it at the same stage, 0 process starts.
  const forgedGated = new AsyncFakeLimaTransport();
  const gatedLike = { kind: 'real' as const, run: forgedGated.run.bind(forgedGated) };
  assert.equal(transportAuthorityOf(gatedLike), undefined);
  refusedAt(await w.run(w.request(), { transport: () => gatedLike }), 'TRUSTED_ADAPTER', ['transport_not_authorized']);
  assert.equal(w.primitive.specs.length, 0);
  assert.deepEqual(audit(w), []);
  // The only registration of such an object is TEST_DOUBLE; it never becomes REAL_GATED (a second record is refused).
  recordTestTransport(gatedLike);
  assert.equal(transportAuthorityOf(gatedLike), 'TEST_DOUBLE');
  assert.throws(() => recordTestTransport(gatedLike), /transport_authority_already_recorded/);
  assert.equal(transportAuthorityOf(gatedLike), 'TEST_DOUBLE');
  // The downstream decision for the REAL_GATED VALUE is unchanged: refused while the B2 flags are false.
  assert.equal(backendTransportRule('REAL_GATED'), 'real_transport_not_authorized');
  assert.equal(backendTransportRule(undefined), 'transport_not_authorized');
  assert.equal(backendTransportRule('TEST_DOUBLE'), undefined);
  // An orchestrator capability object returned as an EXECUTION capability set has no execution origin (T9).
  const orchestratorAsExec = markTestOrchestratorCapabilities({ transport: new AsyncFakeLimaTransport(), hostChecks: PASSING_HOST_CHECKS, configWriter: new FakeConfigWriter(), clock: w.world });
  refusedAt(await w.run(w.request(), { executionCapabilities: () => ({ ok: true as const, capabilities: orchestratorAsExec }) }), 'TRUSTED_ADAPTER', ['execution_capabilities_origin_mismatch']);
  assert.equal(w.primitive.specs.length, 0);
  assert.deepEqual(audit(w), []);
});

test('WP8 refusals before any process: forged authorization, runtime mismatch, admission, live policy from the repository, stale lock', async (t) => {
  const w = setup(t);
  refusedAt(await w.run(w.request({ authorizationEnvelope: signEnvelope(payload(w.binding), testKey('test-key-1')) })), 'AUTHORIZATION', ['signature_invalid']);
  refusedAt(await w.run(w.request(), { syntheticPin: NODE_RUNTIME_PIN }), 'GATE_BEFORE_TRANSPORT', ['runtime_not_verified_for_approved_pin']);
  refusedAt(await w.run(w.request({ runnerPolicy: policyWith((p) => (p.time.runBudgetMs = 1)) })), 'GATE_BEFORE_TRANSPORT', ['admission_not_admitted']);
  // The default wiring reads prep-policy.json itself; a repository without the execution scope is refused.
  const v = setup(t);
  fs.writeFileSync(path.join(v.r.repo, 'prep-policy.json'), '{"phase":"task-b-b2-async-boundary-hardening"}\n');
  const snap = snapshotExecutionContext(v.r.repo);
  assert.ok(snap.ok);
  const env = signEnvelope(payload({ ...v.binding, digest: snap.snapshot.codeDigest }), key);
  refusedAt(await v.run(v.request({ authorizationEnvelope: env })), 'GATE_BEFORE_TRANSPORT', ['live_policy_scope_mismatch', 'live_policy_does_not_allow_execution']);
  // A policy smuggled into the request is ignored: the repository's own policy decides.
  const smuggled = { ...v.request({ authorizationEnvelope: signEnvelope(payload({ ...v.binding, digest: snap.snapshot.codeDigest }), key) }), livePolicy: EXEC_POLICY } as AsyncSmokeRequest;
  refusedAt(await v.run(smuggled), 'GATE_BEFORE_TRANSPORT', ['live_policy_scope_mismatch', 'live_policy_does_not_allow_execution']);
  fs.writeFileSync(path.join(w.root, 'registry.lock'), 'someone\n', { mode: 0o600 });
  refusedAt(await w.run(w.request()), 'REGISTRY', ['registry_locked']);
  assert.equal(w.primitive.specs.length + v.primitive.specs.length, 0);
});

test('WP5 / WP8 code drift: a verifier-core change before the transport, or a lockfile change before create, is caught', async (t) => {
  const w = setup(t);
  let calls = 0;
  const drift = (at: number, file: string, text: string) => (repo: string) => {
    calls += 1;
    if (calls === at) fs.writeFileSync(path.join(repo, ...file.split('/')), text);
    return snapshotExecutionContext(repo);
  };
  refusedAt(await w.run(w.request(), { snapshot: drift(2, 'packages/verifier-core/src/index.ts', 'export const v = 2;\n') }), 'CONTEXT_CHANGED', ['execution_context_changed']);
  assert.equal(w.primitive.specs.length, 0);
  noLock(w);
  const v = setup(t);
  calls = 0;
  // Calls: 1 start, 2 before registration, 3 after BEFORE_RUN, 4 guard before create, ...
  const r = finished(await v.run(v.request(), { snapshot: drift(4, 'package-lock.json', '{"lockfileVersion":3,"packages":{"node_modules/canonicalize":{"version":"5.1.0"},"node_modules/typescript":{"version":"9.9.9"}}}\n') }));
  assert.deepEqual(r.guardRefusals, ['create:execution_context_changed']);
  assert.equal(ops(v, 'create'), 0);
  assert.deepEqual(r.binding, { status: 'NOT_BOUND', rules: ['code_changed_during_run'] });
});

test('WP8 timeout of a command: TERM -> grace -> KILL -> reaped; the run fails closed and cleans up', async (t) => {
  const w = setup(t, {}, (spec) => (spec.args[0] === 'create' ? { killExitAfterMs: 5 } : undefined));
  const r = finished(await w.run(w.request()));
  assert.ok(r.run.result === 'RUN_ENDED' && r.run.failureCause === 'VM_CREATE_FAILED' && r.run.finalState === 'cleaned');
  assert.equal(w.primitive.signals.join(), 'SIGTERM,SIGKILL');
  assert.equal(w.primitive.live, 0);
  assert.ok(w.world.waits.includes(CONTEXT.timeoutsMs.create));
});

test('WP8 cancellation while the VM starts: the command is terminated, cleanup still runs (not cancellable) and confirms the deletion', async (t) => {
  const cancel = new VirtualCancellation();
  const w = setup(t, {}, (spec) => (spec.args[0] === 'start' ? { termExitAfterMs: 3, cancelDuringStart: cancel } : undefined));
  const r = finished(await w.run(w.request({ cancellation: cancel })));
  assert.ok(r.run.result === 'RUN_ENDED' && r.run.endedVia === 'cancelled' && r.run.finalState === 'cleaned', JSON.stringify(r.run));
  assert.equal(ops(w, 'delete'), 1, 'cleanup ran after the cancellation');
  assert.equal(w.primitive.sim.instances.size, 0);
  assert.deepEqual(r.closed, { finalState: 'cleaned', ledgerDigest: r.run.result === 'RUN_ENDED' ? r.run.ledgerDigest : '' });
  assert.equal(r.smoke.results['SMOKE-07'], 'FAIL', 'a cancelled command is not an accepted command');
});

test('WP8 cancellation and then a failing cleanup: recovery_required is kept, never promoted; the next run is refused', async (t) => {
  const cancel = new VirtualCancellation();
  const w = setup(t, {}, (spec) =>
    spec.args[0] === 'start' ? { termExitAfterMs: 3, cancelDuringStart: cancel } : spec.args[0] === 'delete' ? { exitAfterMs: 5, exit: { code: 1 } } : undefined,
  );
  const r = finished(await w.run(w.request({ cancellation: cancel })));
  assert.ok(r.run.result === 'RUN_ENDED' && r.run.finalState === 'recovery_required');
  assert.ok('finalState' in r.closed && r.closed.finalState === 'recovery_required');
  const runDir = fs.readdirSync(path.join(w.root, 'runs'))[0] as string;
  const ledger = replayLedgerText(fs.readFileSync(path.join(w.root, 'runs', runDir, 'run-ledger.jsonl'), 'utf8'));
  assert.ok(ledger.ok && !ledger.view.records.some((x) => x.kind === 'DELETE_VERIFIED'));
  const calls = w.primitive.specs.length;
  refusedAt(await w.run(w.request()), 'RECOVERY_AUDIT', ['run_needs_recovery', 'run_closed_recovery_required']);
  assert.equal(w.primitive.specs.length, calls);
});

test('WP8 process reap failure: a start that survives SIGKILL blocks every deletion confirmation (recovery_required)', async (t) => {
  const w = setup(t, {}, (spec) => (spec.args[0] === 'start' ? {} : undefined));
  const r = finished(await w.run(w.request()));
  assert.ok(r.run.result === 'RUN_ENDED' && r.run.finalState === 'recovery_required');
  // The delete command itself ran (exit 0), but no deletion is confirmed while the unreaped start may be alive.
  assert.equal(ops(w, 'delete'), 1);
  assert.ok(w.primitive.signals.includes('SIGKILL'));
  const runDir = fs.readdirSync(path.join(w.root, 'runs'))[0] as string;
  const ledger = replayLedgerText(fs.readFileSync(path.join(w.root, 'runs', runDir, 'run-ledger.jsonl'), 'utf8'));
  assert.ok(ledger.ok && ledger.view.records.some((x) => x.kind === 'DELETE_UNCONFIRMED') && !ledger.view.records.some((x) => x.kind === 'DELETE_VERIFIED'));
});

test('WP8 VM create failure and VM delete failure', async (t) => {
  const c = setup(t, {}, (spec) => (spec.args[0] === 'create' ? { exitAfterMs: 5, exit: { code: 1 } } : undefined));
  const rc = finished(await c.run(c.request()));
  assert.ok(rc.run.result === 'RUN_ENDED' && rc.run.failureCause === 'VM_CREATE_FAILED' && rc.run.finalState === 'cleaned');
  const d = setup(t, {}, (spec) => (spec.args[0] === 'delete' ? { exitAfterMs: 5, exit: { code: 1 } } : undefined));
  const rd = finished(await d.run(d.request()));
  assert.ok(rd.run.result === 'RUN_ENDED' && rd.run.finalState === 'recovery_required');
  assert.deepEqual(audit(d), ['run_needs_recovery', 'run_closed_recovery_required']);
});

test('WP8 one-VM cap: a second VM is refused without a second create', async (t) => {
  const w = setup(t);
  const r = finished(await w.run(w.request(), { guest: new FakeGuest() }));
  assert.equal(ops(w, 'create'), 1);
  assert.ok(r.run.result === 'RUN_ENDED' && r.run.failureCause === 'VM_CREATE_FAILED' && r.run.finalState === 'cleaned');
});

test('WP7 / WP8 crash during the run: locks stay; after the operator breaks the registry lock the run must be recovered first', async (t) => {
  const w = setup(t);
  // Crash after the VM was created and started (the guest call throws inside the backend; nothing catches it).
  const crashingGuest = new FakeGuest({
    verifyRuntime: () => {
      throw new Error('simulated controller crash');
    },
  });
  await assert.rejects(w.run(w.request(), { guest: crashingGuest }), /simulated controller crash/);
  assert.equal(ops(w, 'create'), 1);
  assert.equal(w.primitive.sim.instances.size, 1, 'the VM is left behind by the crash');
  refusedAt(await w.run(w.request()), 'REGISTRY', ['registry_locked']);
  const token = fs.readFileSync(path.join(w.root, 'registry.lock'), 'utf8').trim();
  breakStaleRegistryLock({ root: w.root, repositoryRoot: w.r.repo, lockToken: token });
  const r = await w.run(w.request());
  assert.equal(r.result, 'REFUSED');
  assert.ok(r.result === 'REFUSED' && r.stage === 'RECOVERY_AUDIT' && r.rules.includes('run_not_closed'));
});

test('WP7 registry mismatch: a tampered ledger, or a deleted empty ledger of a NO_LEDGER_RECORDS run, refuses the next run', async (t) => {
  const w = setup(t);
  const req = w.request();
  finished(await w.run(req));
  const file = path.join(w.root, 'runs', req.runId, 'run-ledger.jsonl');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, `${text.split('\n').slice(0, 4).join('\n')}\n`);
  const r = await w.run(w.request());
  assert.ok(r.result === 'REFUSED' && r.stage === 'RECOVERY_AUDIT' && r.rules.includes('registry_ledger_mismatch'), JSON.stringify(r));
  fs.writeFileSync(file, text);
  assert.deepEqual(audit(w), []);
  // A preflight-blocked run closes with NO_LEDGER_RECORDS over an existing empty ledger file; deleting the file is detected.
  const v = setup(t, { version: () => ({ status: 'EXITED', exitCode: 0, stdout: 'limactl version 2.3.0\n', stderr: '' }) });
  const blocked = v.request();
  refusedAt(await v.run(blocked), 'PREFLIGHT', ['lima_version_not_2_2_1']);
  assert.deepEqual(audit(v), []);
  fs.rmSync(path.join(v.root, 'runs', blocked.runId, 'run-ledger.jsonl'));
  refusedAt(await v.run(v.request()), 'RECOVERY_AUDIT', ['run_ledger_missing']);
});

test('WP6 evidence: the async report evaluation is frozen and test capabilities never produce measured evidence', async (t) => {
  const w = setup(t);
  const r = finished(await w.run(w.request()));
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.smoke) && Object.isFrozen(r.measured));
  assert.notEqual(r.smoke.evidenceClass, 'measured');
  assert.equal(r.measured.status, 'NOT_VERIFIED');
});

// --- B2 OS binding safety closure WP7: process ownership is integrated into cleanup, registry and evidence -------
const unconfirmedRunAudit = (w: World) => {
  const problems = audit(w);
  assert.ok(problems.includes('run_not_closed'), JSON.stringify(problems));
  return problems;
};

test('WP7 a start that never settles (create): CHILD_STATE_UNKNOWN -> no deletion confirmed -> recovery_required; the run is not closed', async (t) => {
  const w = setup(t, {}, (spec) => (spec.args[0] === 'create' ? { startNever: true } : undefined));
  const r = finished(await w.run(w.request()));
  assert.ok(r.run.result === 'RUN_ENDED' && r.run.finalState === 'recovery_required', JSON.stringify(r.run));
  assert.deepEqual(r.closed, { notClosed: 'process_ownership_unconfirmed' });
  assert.ok(r.measured.status === 'NOT_VERIFIED' && r.measured.missing.includes('process_ownership_confirmed'));
  unconfirmedRunAudit(w);
  refusedAt(await w.run(w.request()), 'RECOVERY_AUDIT', unconfirmedRunAudit(w));
});

// Changed by the B2 process ownership closure (stricter): a SIGKILL to a late child is not its resolution. A late
// child that is never reaped keeps its observer (OBSERVER_RETAINED) and an unresolved ownership record.
test('WP7 a late child after the start deadline (start): run recovery_required; terminated, reaped and released only when confirmed', async (t) => {
  const w = setup(t, {}, (spec) => (spec.args[0] === 'start' ? { startDelayMs: 30_000, exitAfterMs: 999_999 } : undefined));
  const r = finished(await w.run(w.request()));
  assert.ok(r.run.result === 'RUN_ENDED' && r.run.finalState === 'recovery_required');
  assert.deepEqual(r.closed, { notClosed: 'process_ownership_unconfirmed' });
  await w.world.run(w.world.until(w.world.now() + 60_000).fired);
  assert.equal(w.primitive.lateStarts, 1);
  assert.ok(w.primitive.signals.includes('SIGKILL'));
  assert.equal(w.primitive.alive, 1, 'SIGKILL sent but the child was never reaped');
  assert.equal(w.primitive.retained, 1, 'its observer is retained, not dropped');
  const v = setup(t, {}, (spec) => (spec.args[0] === 'start' ? { startDelayMs: 30_000, killExitAfterMs: 5 } : undefined));
  const rv = finished(await v.run(v.request()));
  assert.ok(rv.run.result === 'RUN_ENDED' && rv.run.finalState === 'recovery_required', 'the command result stays unknown');
  await v.world.run(v.world.until(v.world.now() + 60_000).fired);
  assert.equal(v.primitive.alive, 0);
  assert.equal(v.primitive.live, 0, 'reaped, group gone, released');
});

test('WP7 an adapter that throws on start (create) is not "no child": recovery_required', async (t) => {
  const w = setup(t, {}, (spec) => (spec.args[0] === 'create' ? { startThrows: true } : undefined));
  const r = finished(await w.run(w.request()));
  assert.ok(r.run.result === 'RUN_ENDED' && r.run.finalState === 'recovery_required');
  assert.deepEqual(r.closed, { notClosed: 'process_ownership_unconfirmed' });
});

test('WP7 a process group that stays alive, or SIGTERM / SIGKILL that cannot be delivered: recovery_required', async (t) => {
  const alive = setup(t, {}, (spec) => (spec.args[0] === 'start' ? { exitAfterMs: 5, groupSurvives: 'always' } : undefined));
  const ra = finished(await alive.run(alive.request()));
  assert.ok(ra.run.result === 'RUN_ENDED' && ra.run.finalState === 'recovery_required');
  const noSignal = setup(t, {}, (spec) => (spec.args[0] === 'create' ? { signalFails: true } : undefined));
  const rs = finished(await noSignal.run(noSignal.request()));
  assert.ok(rs.run.result === 'RUN_ENDED' && rs.run.finalState === 'recovery_required');
  assert.deepEqual(rs.closed, { notClosed: 'process_ownership_unconfirmed' });
});

test('WP7 a handle that cannot be released during the preflight: refused, and the run is NOT closed as NO_LEDGER_RECORDS', async (t) => {
  const w = setup(t, {}, (spec) => (spec.args[0] === '--version' ? { exitAfterMs: 5, exit: { code: 0 }, stdout: 'limactl version 2.2.1\n', releaseThrows: true } : undefined));
  refusedAt(await w.run(w.request()), 'PREFLIGHT', ['version_transport_failed_to_run', 'run_not_closed:process_ownership_unconfirmed']);
  assert.equal(ops(w, 'create'), 0);
  unconfirmedRunAudit(w);
});

test('WP7 a crash during cleanup (after the delete command, before DELETE_VERIFIED): locks stay, recovery is required', async (t) => {
  let crashArmed = false;
  const w = setup(t, {}, (spec) => {
    if (spec.args[0] === 'delete') crashArmed = true;
    return undefined;
  });
  const clock = { now: () => {
    if (crashArmed) throw new Error('simulated crash during cleanup');
    return w.world.now();
  } };
  await assert.rejects(w.run(w.request(), { clock }), /simulated crash during cleanup/);
  assert.equal(ops(w, 'delete'), 1);
  refusedAt(await w.run(w.request()), 'REGISTRY', ['registry_locked']);
  breakStaleRegistryLock({ root: w.root, repositoryRoot: w.r.repo, lockToken: fs.readFileSync(path.join(w.root, 'registry.lock'), 'utf8').trim() });
  const r = await w.run(w.request());
  assert.ok(r.result === 'REFUSED' && r.stage === 'RECOVERY_AUDIT' && r.rules.includes('run_not_closed'));
});

test('WP4 no timer is left pending after a full synthetic run (every losing race disposed)', async (t) => {
  const w = setup(t);
  finished(await w.run(w.request()));
  assert.equal(w.world.pendingTimers, 0);
  assert.ok(w.world.disposed > 0);
});

// --- B2 process ownership closure WP5: an unresolved configuration file blocks the run closure ---------------------
class RecoveringConfigWriter extends FakeConfigWriter {
  readonly answer: () => boolean;
  constructor(answer: () => boolean) {
    super();
    this.answer = answer;
  }
  recoveryRequired(): boolean {
    return this.answer();
  }
}

test('WP5 a configuration writer that requires recovery (orphan / replaced / cleanup failed) keeps the run unclosed', async (t) => {
  // After the run: the VM was deleted, but the writer reports an unresolved file -> not closed, next audit refuses.
  const orphan = setup(t);
  const ro = finished(await orphan.run(orphan.request(), { configWriter: new RecoveringConfigWriter(() => true) }));
  assert.ok(ro.run.result === 'RUN_ENDED');
  assert.deepEqual(ro.closed, { notClosed: 'config_orphan_unresolved' });
  unconfirmedRunAudit(orphan);
  // A throwing answer is treated as "recovery required" (fail closed).
  const throwing = setup(t);
  const rt = finished(
    await throwing.run(throwing.request(), {
      configWriter: new RecoveringConfigWriter(() => {
        throw new Error('unknown');
      }),
    }),
  );
  assert.deepEqual(rt.closed, { notClosed: 'config_orphan_unresolved' });
  // An abandoned run (refused preflight) is also not closed as NO_LEDGER_RECORDS while the writer requires recovery.
  const early = setup(t, {}, (spec) => (spec.args[0] === '--version' ? { exitAfterMs: 5, exit: { code: 1 } } : undefined));
  const re = await early.run(early.request(), { configWriter: new RecoveringConfigWriter(() => true) });
  assert.equal(re.result, 'REFUSED');
  assert.ok(re.result === 'REFUSED' && re.rules.includes('run_not_closed:config_orphan_unresolved'), JSON.stringify(re));
  // An explicit false closes normally.
  const clean = setup(t);
  const rc = finished(await clean.run(clean.request(), { configWriter: new RecoveringConfigWriter(() => false) }));
  assert.ok(rc.run.result === 'RUN_ENDED' && rc.run.finalState === 'cleaned');
  assert.deepEqual(rc.closed, { finalState: 'cleaned', ledgerDigest: rc.run.ledgerDigest });
  assert.deepEqual(audit(clean), []);
});

// --- B2 durable ownership final safety WP5: the run's durable ownership journal ------------------------------------
test('WP5 durable journal: a clean run journals every command resolved; a never-settling start leaves an unresolved, replayable ownership', async (t) => {
  const clean = setup(t);
  const req = clean.request();
  const rc = finished(await clean.run(req));
  assert.ok(rc.run.result === 'RUN_ENDED' && rc.run.finalState === 'cleaned');
  const text = fs.readFileSync(path.join(clean.root, 'runs', req.runId, OWNERSHIP_JOURNAL_FILE_NAME), 'utf8');
  const replay = replayOwnershipJournal(text, req.runId);
  assert.ok(replay.ok && replay.records.length === clean.primitive.specs.length && replay.unresolved.length === 0, JSON.stringify(replay));
  assert.ok(rc.measured.status === 'NOT_VERIFIED' && !rc.measured.missing.includes('durable_ownership_journal'), 'the journal of a test run is durable (still not measured)');
  // A start that never settles: the journal keeps the unresolved ownership; the next run is refused on it.
  const stuck = setup(t, {}, (spec) => (spec.args[0] === 'create' ? { startNever: true } : undefined));
  const req2 = stuck.request();
  const rs = finished(await stuck.run(req2));
  assert.deepEqual(rs.closed, { notClosed: 'process_ownership_unconfirmed' });
  const replay2 = replayOwnershipJournal(fs.readFileSync(path.join(stuck.root, 'runs', req2.runId, OWNERSHIP_JOURNAL_FILE_NAME), 'utf8'), req2.runId);
  assert.ok(replay2.ok && replay2.unresolved.length === 1 && replay2.unresolved[0]?.command.includes(' create '), JSON.stringify(replay2));
  const problems = audit(stuck);
  assert.ok(problems.includes('ownership_unresolved') && problems.includes('run_not_closed'), JSON.stringify(problems));
});
