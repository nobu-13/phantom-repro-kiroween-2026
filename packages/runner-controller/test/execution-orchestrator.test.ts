// B2 pre-smoke hardening WP4 / WP7: the one-VM smoke orchestrator end to end, SYNTHETIC. Test anchors, a fake
// process adapter (nothing is started), fake repositories and private roots in fresh OS temporary directories. A PASS
// here is synthetic evidence about the code path, not real-machine evidence; the real smoke stays NOT_RUN.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  EXECUTION_SCOPE,
  NODE_RUNTIME_PIN,
  PrivateRunRegistry,
  breakStaleRegistryLock,
  executeOneVmSmoke,
  replayLedgerText,
  smokePlanStatus,
  snapshotExecutionContext,
  type SmokeExecutionReport,
  type SmokeRequest,
} from '../src/index.ts';
import { executeOneVmSmokeForTests, type TestOrchestratorOptions } from '../src/testing/orchestrator-for-tests.ts';
import { policyWith, syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { FakeProcessAdapter } from './support/fake-process.ts';
import { NOW, fakeRepo, payload, privateRoot, signEnvelope, testKey, type FakeRepo } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, PASSING_HOST_CHECKS, type FakeLimaScript } from './support/lima-fakes.ts';
import { FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const runtime = verifiedSyntheticRuntime();
const key = testKey();
const EXEC_POLICY = { productImplementationAuthorized: true, implementationAuthorizationScope: EXECUTION_SCOPE, implementationAllowed: ['one_vm_smoke_execution'], implementationDenied: [] };
const LIVE = JSON.parse(fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../prep-policy.json'), 'utf8')) as unknown;

interface World {
  readonly r: FakeRepo;
  readonly root: string;
  readonly adapter: FakeProcessAdapter;
  readonly binding: { sha: string; digest: string; root: string };
  request(over?: Partial<SmokeRequest>, payloadOver?: Parameters<typeof payload>[1]): SmokeRequest;
  options(over?: Partial<TestOrchestratorOptions>): TestOrchestratorOptions;
}

function world(t: TestContext, script: FakeLimaScript = {}): World {
  const r = fakeRepo(t);
  const root = privateRoot(t);
  const snap = snapshotExecutionContext(r.repo);
  assert.ok(snap.ok);
  const adapter = new FakeProcessAdapter(script);
  const binding = { sha: snap.snapshot.headSha, digest: snap.snapshot.codeDigest, root };
  let n = 0;
  return {
    r,
    root,
    adapter,
    binding,
    request: (over = {}, payloadOver = {}) => ({
      runId: `smoke-${(n += 1)}`,
      authorizationEnvelope: signEnvelope(payload(binding, payloadOver), key),
      repositoryRoot: r.repo,
      privateDataRoot: root,
      livePolicy: EXEC_POLICY,
      runnerPolicy: syntheticPolicy(),
      runtimeProfile: runtime.runtimeProfile,
      reproContract: syntheticReproContract(),
      runtimeVerification: runtime.verification,
      limaContext: CONTEXT,
      configDir: '/Users/op/.prc-private/configs',
      imagePath: '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img',
      configWriter: new FakeConfigWriter(),
      processAdapter: adapter,
      clock: new FakeClock(),
      cancellation: new FakeCancellation(),
      hostChecks: PASSING_HOST_CHECKS,
      ...over,
    }),
    options: (over = {}) => ({ trustAnchors: [key.anchor], trustedNowEpochMs: NOW, syntheticPin: runtime.pin, ...over }),
  };
}

const ops = (w: World, op: string) => w.adapter.specs.filter((s) => (op === 'version' ? s.args[0] === '--version' : s.args[0] === op)).length;
const refusedAt = (report: SmokeExecutionReport, stage: string, rules: string[]) => assert.deepEqual(report, { result: 'REFUSED', stage, rules });
const noLock = (w: World) => assert.equal(fs.existsSync(path.join(w.root, 'registry.lock')), false, 'registry lock released');

test('WP4 happy path (synthetic): one VM, ledger and registry consistent, binding synthetic, smoke 01-08 PASS, 09 NOT_RUN', (t) => {
  const w = world(t);
  const req = w.request();
  const report = executeOneVmSmokeForTests(req, w.options());
  assert.equal(report.result, 'RUN_FINISHED');
  if (report.result !== 'RUN_FINISHED') return;
  assert.ok(report.run.result === 'RUN_ENDED' && report.run.finalState === 'cleaned' && report.run.failureCause === 'UNIT_PREPARE_FAILED');
  assert.deepEqual(report.closed, { finalState: 'cleaned', ledgerDigest: report.run.ledgerDigest });
  assert.deepEqual(report.guardRefusals, []);
  assert.ok(report.binding.status === 'BOUND' && report.binding.binding.evidenceClass === 'synthetic' && report.binding.binding.ledgerDigest === report.run.ledgerDigest);
  assert.ok(report.binding.status === 'BOUND' && report.binding.binding.auditedCommitSha === w.r.head && report.binding.binding.auditedCodeDigest === w.binding.digest);
  assert.equal(report.smoke.evidenceClass, 'synthetic');
  assert.deepEqual(Object.values(report.smoke.results), ['PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'NOT_RUN']);
  assert.equal(ops(w, 'create'), 1);
  assert.equal(ops(w, 'delete'), 1, 'no double cleanup');
  assert.equal(w.adapter.sim.instances.size, 0);
  noLock(w);
  // The registry on disk agrees with the run ledger.
  const reg = PrivateRunRegistry.open({ root: w.root, repositoryRoot: w.r.repo });
  assert.deepEqual(reg.audit(), []);
  assert.deepEqual(reg.runs().map((x) => [x.runId, x.closed?.finalState, x.closed?.ledgerDigest]), [[req.runId, 'cleaned', report.run.ledgerDigest]]);
  const ledger = replayLedgerText(fs.readFileSync(path.join(w.root, 'runs', req.runId, 'run-ledger.jsonl'), 'utf8'));
  assert.ok(ledger.ok && ledger.view.lastDigest === report.run.ledgerDigest);
  reg.close();
  // The same authorization again is a replay: refused before any process call.
  const calls = w.adapter.specs.length;
  refusedAt(executeOneVmSmokeForTests({ ...w.request(), authorizationEnvelope: req.authorizationEnvelope }, w.options()), 'AUTHORIZATION', ['authorization_replayed']);
  assert.equal(w.adapter.specs.length, calls);
  // The real smoke is still NOT_RUN.
  assert.ok(Object.values(smokePlanStatus()).every((s) => s === 'NOT_RUN'));
});

// Changed by the B2 async boundary hardening (stricter): the synchronous production entry is retired and refuses before
// reading anything (previously it refused at AUTHORIZATION). The asynchronous production entry is tested separately.
test('WP4 production entry (sync): RETIRED, refused before the context snapshot; no registry access, 0 process calls', (t) => {
  const w = world(t);
  refusedAt(executeOneVmSmoke(w.request()), 'SYNC_PATH_RETIRED', ['sync_execution_path_retired']);
  assert.equal(w.adapter.specs.length, 0);
  assert.deepEqual(fs.readdirSync(w.root), [], 'the private root was not touched');
});

test('WP4 forged or unbound authorization: refused before the registry, 0 process calls', (t) => {
  const w = world(t);
  const attacker = testKey('test-key-1');
  refusedAt(executeOneVmSmokeForTests(w.request({ authorizationEnvelope: signEnvelope(payload(w.binding), attacker) }), w.options()), 'AUTHORIZATION', ['signature_invalid']);
  refusedAt(executeOneVmSmokeForTests(w.request({ authorizationEnvelope: { decisionId: 'HD-1', issuedBy: 'human' } }), w.options()), 'AUTHORIZATION', ['envelope_malformed']);
  refusedAt(executeOneVmSmokeForTests(w.request({}, { auditedCommitSha: 'f'.repeat(40) }), w.options()), 'AUTHORIZATION', ['audited_commit_mismatch']);
  refusedAt(executeOneVmSmokeForTests(w.request({}, { nodePinSha256: '0'.repeat(64) }), w.options()), 'AUTHORIZATION', ['node_pin_mismatch']);
  refusedAt(executeOneVmSmokeForTests(w.request(), w.options({ trustedNowEpochMs: undefined })), 'AUTHORIZATION', ['trusted_clock_absent']);
  assert.equal(w.adapter.specs.length, 0);
  assert.deepEqual(fs.readdirSync(w.root), []);
});

test('WP4 gate REFUSED before any transport: live policy, runtime pin, admission, recovery required (0 process calls, lock released)', (t) => {
  const w = world(t);
  refusedAt(executeOneVmSmokeForTests(w.request({ livePolicy: LIVE }), w.options()), 'GATE_BEFORE_TRANSPORT', ['live_policy_scope_mismatch', 'live_policy_does_not_allow_execution']);
  refusedAt(executeOneVmSmokeForTests(w.request(), w.options({ syntheticPin: NODE_RUNTIME_PIN })), 'GATE_BEFORE_TRANSPORT', ['runtime_not_verified_for_approved_pin']);
  refusedAt(executeOneVmSmokeForTests(w.request({ runnerPolicy: policyWith((p) => (p.time.runBudgetMs = 1)) }), w.options()), 'GATE_BEFORE_TRANSPORT', ['admission_not_admitted']);
  fs.mkdirSync(path.join(w.root, 'runs', 'orphan'), { mode: 0o700 });
  refusedAt(executeOneVmSmokeForTests(w.request(), w.options()), 'GATE_BEFORE_TRANSPORT', ['registry_recovery_required']);
  assert.equal(w.adapter.specs.length, 0);
  assert.equal(ops(w, 'create'), 0);
  noLock(w);
});

test('WP4 HEAD or code changed between check and use: refused before the transport, or the guard blocks create and the binding fails', (t) => {
  const w = world(t);
  let calls = 0;
  const changeHeadAtSecondSnapshot: TestOrchestratorOptions['snapshot'] = (repo) => {
    calls += 1;
    if (calls === 2) fs.writeFileSync(path.join(w.r.repo, '.git', 'refs', 'heads', 'main'), `${'9'.repeat(40)}\n`);
    return snapshotExecutionContext(repo);
  };
  refusedAt(executeOneVmSmokeForTests(w.request(), w.options({ snapshot: changeHeadAtSecondSnapshot })), 'CONTEXT_CHANGED', ['execution_context_changed']);
  assert.equal(w.adapter.specs.length, 0);
  noLock(w);

  const v = world(t);
  let n = 0;
  // Calls: 1 start, 2 before transport, 3 after the BEFORE_RUN gate, 4 guard before create, ... last after the run.
  const changeCodeBeforeCreate: TestOrchestratorOptions['snapshot'] = (repo) => {
    n += 1;
    if (n === 4) fs.writeFileSync(path.join(v.r.pkg, 'src', 'index.ts'), 'export const x = 666;\n');
    return snapshotExecutionContext(repo);
  };
  const report = executeOneVmSmokeForTests(v.request(), v.options({ snapshot: changeCodeBeforeCreate }));
  assert.equal(report.result, 'RUN_FINISHED');
  if (report.result !== 'RUN_FINISHED') return;
  assert.deepEqual(report.guardRefusals, ['create:execution_context_changed']);
  assert.equal(ops(v, 'create'), 0, 'no VM was created');
  assert.ok(report.run.result === 'RUN_ENDED' && report.run.failureCause === 'VM_CREATE_FAILED' && report.run.finalState === 'cleaned');
  assert.deepEqual(report.binding, { status: 'NOT_BOUND', rules: ['code_changed_during_run'] });
});

test('WP4 one-VM cap inside the orchestrator: a second VM is refused without a second create command', (t) => {
  const w = world(t);
  const report = executeOneVmSmokeForTests(w.request(), w.options({ guest: new FakeGuest() }));
  assert.equal(report.result, 'RUN_FINISHED');
  if (report.result !== 'RUN_FINISHED') return;
  assert.equal(ops(w, 'create'), 1);
  assert.ok(report.run.result === 'RUN_ENDED' && report.run.failureCause === 'VM_CREATE_FAILED' && report.run.finalState === 'cleaned');
  assert.equal(report.smoke.results['SMOKE-06'], 'FAIL', 'two resources in the ledger: not a 1-VM smoke');
});

test('WP4 / WP7 cleanup unconfirmed (delete fails, or delete exit 0 but still listed): recovery_required, never DELETE_VERIFIED; the next run is refused', (t) => {
  for (const override of [
    (c: { op: string }) => (c.op === 'delete' ? { status: 'EXITED', exitCode: 1, stdout: '', stderr: '' } : undefined),
    // "False success": delete reports exit 0 but the VM is still there.
    (c: { op: string }) => (c.op === 'delete' ? { status: 'EXITED', exitCode: 0, stdout: '', stderr: '' } : undefined),
  ]) {
    const w = world(t, { override });
    const report = executeOneVmSmokeForTests(w.request(), w.options());
    assert.equal(report.result, 'RUN_FINISHED');
    if (report.result !== 'RUN_FINISHED') return;
    assert.ok(report.run.result === 'RUN_ENDED' && report.run.finalState === 'recovery_required');
    assert.ok('finalState' in report.closed && report.closed.finalState === 'recovery_required');
    assert.equal(report.smoke.results['SMOKE-05'], 'FAIL');
    const runDir = fs.readdirSync(path.join(w.root, 'runs'))[0] as string;
    const ledger = replayLedgerText(fs.readFileSync(path.join(w.root, 'runs', runDir, 'run-ledger.jsonl'), 'utf8'));
    assert.ok(ledger.ok && !ledger.view.records.some((r) => r.kind === 'DELETE_VERIFIED'));
    const calls = w.adapter.specs.length;
    refusedAt(executeOneVmSmokeForTests(w.request(), w.options()), 'GATE_BEFORE_TRANSPORT', ['registry_recovery_required']);
    assert.equal(w.adapter.specs.length, calls, '0 process calls for the refused run');
  }
});

test('WP4 host preflight blocked: no VM, the run closes with no ledger records, the registry stays clean', (t) => {
  const w = world(t, { version: () => ({ status: 'EXITED', exitCode: 0, stdout: 'limactl version 2.3.0\n', stderr: '' }) });
  refusedAt(executeOneVmSmokeForTests(w.request(), w.options()), 'PREFLIGHT', ['lima_version_not_2_2_1']);
  assert.equal(ops(w, 'create'), 0);
  const reg = PrivateRunRegistry.open({ root: w.root, repositoryRoot: w.r.repo });
  assert.deepEqual(reg.audit(), []);
  assert.deepEqual(reg.runs().map((x) => x.closed?.ledgerDigest), ['NO_LEDGER_RECORDS']);
  reg.close();
});

test('WP7 crash after the VM was created: locks stay, the next session is refused, and after the operator breaks the registry lock recovery is required', (t) => {
  const w = world(t);
  let checks = 0;
  const crashing = {
    isRequested: () => {
      checks += 1;
      if (checks === 3) throw new Error('simulated controller crash');
      return false;
    },
  };
  assert.throws(() => executeOneVmSmokeForTests(w.request({ cancellation: crashing }), w.options()), /simulated controller crash/);
  assert.equal(ops(w, 'create'), 1);
  assert.equal(w.adapter.sim.instances.size, 1, 'the VM is left behind by the crash');
  refusedAt(executeOneVmSmokeForTests(w.request(), w.options()), 'REGISTRY', ['registry_locked']);
  const token = fs.readFileSync(path.join(w.root, 'registry.lock'), 'utf8').trim();
  breakStaleRegistryLock({ root: w.root, repositoryRoot: w.r.repo, lockToken: token });
  const calls = w.adapter.specs.length;
  refusedAt(executeOneVmSmokeForTests(w.request(), w.options()), 'GATE_BEFORE_TRANSPORT', ['registry_recovery_required']);
  assert.equal(w.adapter.specs.length, calls);
});

test('WP7 registry lock taken during the host preflight: the BEFORE_RUN gate refuses, no VM, the run stays unclosed and the root stays locked', (t) => {
  const w = world(t);
  const lock = path.join(w.root, 'registry.lock');
  const stealing = { ...PASSING_HOST_CHECKS, limactl: () => (fs.writeFileSync(lock, 'another-session\n'), []) };
  refusedAt(executeOneVmSmokeForTests(w.request({ hostChecks: stealing }), w.options()), 'GATE_BEFORE_RUN', ['registry_not_held', 'run_not_closed:registry_lock_lost_or_taken']);
  assert.equal(ops(w, 'create'), 0);
  assert.equal(fs.readFileSync(lock, 'utf8'), 'another-session\n', 'the other session lock is not removed');
  refusedAt(executeOneVmSmokeForTests(w.request(), w.options()), 'REGISTRY', ['registry_locked']);
});
