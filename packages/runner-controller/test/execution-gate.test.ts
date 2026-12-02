// B2 pre-smoke hardening: the human-gated execution entry. The production gate is never AUTHORIZED in this scope. The
// gate core is exercised with synthetic (TEST_ANCHOR) authorizations to show that every check is enforced and reported;
// a synthetic AUTHORIZED decision from the core is not a production decision.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  EXECUTION_GATE_RULES,
  EXECUTION_SCOPE,
  PrivateRunRegistry,
  evaluateExecutionGate,
  isExecutionDecisionAuthorized,
  snapshotExecutionContext,
  verifyPostRunBinding,
  type ExecutionGateInput,
} from '../src/index.ts';
import { bindPostRunCore, evaluateExecutionGateCore } from '../src/execution-gate.ts';
import { isTestVerifiedAuthorization, verifyHumanAuthorizationCore } from '../src/human-authorization.ts';
import { issuedVerificationMatchesPinForTests } from '../src/runtime-pin.ts';
import { startRunForTests } from '../src/testing/controller-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { policyWith, syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { NOW, fakeRepo, payload, privateRoot, signEnvelope, testKey } from './support/hardening-fixtures.ts';
import { FakeBackend, FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const LIVE = JSON.parse(fs.readFileSync(path.join(REPO, 'prep-policy.json'), 'utf8')) as Record<string, unknown>;
const runtime = verifiedSyntheticRuntime();
const key = testKey();
// A policy that WOULD carry the execution scope (hypothetical; the live policy does not).
const EXEC_POLICY = { productImplementationAuthorized: true, implementationAuthorizationScope: EXECUTION_SCOPE, implementationAllowed: ['one_vm_smoke_execution'], implementationDenied: [] };

function setup(t: TestContext, payloadOver: Parameters<typeof payload>[1] = {}) {
  const r = fakeRepo(t);
  const root = privateRoot(t);
  const snap = snapshotExecutionContext(r.repo);
  assert.ok(snap.ok);
  const registry = PrivateRunRegistry.open({ root, repositoryRoot: r.repo });
  t.after(() => registry.close());
  const binding = { sha: snap.snapshot.headSha, digest: snap.snapshot.codeDigest, root };
  const envelope = signEnvelope(payload(binding, payloadOver), key);
  const auth = verifyHumanAuthorizationCore(envelope, {
    trustAnchors: [key.anchor],
    trustedNowEpochMs: NOW,
    revokedDecisionIds: [],
    revokedKeyIds: [],
    consumedNonces: registry.consumedNonces(),
    expected: { auditedCommitSha: binding.sha, auditedCodeDigest: binding.digest, privateDataRoot: root },
  });
  const input: ExecutionGateInput = {
    phase: 'BEFORE_RUN',
    humanAuthorization: auth,
    livePolicy: EXEC_POLICY,
    context: snap.snapshot,
    limaPreflight: { status: 'PASS', mode: 'RUN' },
    runtimeVerification: runtime.verification,
    runtimeProfile: runtime.runtimeProfile,
    registry,
    runnerPolicy: syntheticPolicy(),
    reproContract: syntheticReproContract(),
    maxVms: 1,
  };
  return { input, registry, root, r };
}

const core = (input: ExecutionGateInput) =>
  evaluateExecutionGateCore(input, { executionEnabled: true, authorizationAccepted: isTestVerifiedAuthorization, runtimeGate: (v, p) => issuedVerificationMatchesPinForTests(v, p, runtime.pin) });
const coreRules = (input: ExecutionGateInput) => {
  const d = core(input);
  return d.decision === 'REFUSED' ? [...d.rules] : [];
};

test('pre-smoke gate: the production gate is REFUSED even with every other input in place (not enabled, test anchor not accepted, runtime not the approved pin)', (t) => {
  const { input } = setup(t);
  const d = evaluateExecutionGate(input);
  assert.deepEqual(d, { decision: 'REFUSED', rules: ['real_execution_not_enabled', 'human_authorization_not_verified', 'runtime_not_verified_for_approved_pin'] });
  assert.equal(isExecutionDecisionAuthorized(d), false);
});

test('pre-smoke gate: the core with a synthetic authorization is AUTHORIZED, but never a production decision', (t) => {
  const { input } = setup(t);
  const d = core(input);
  assert.equal(d.decision, 'AUTHORIZED');
  assert.equal(isExecutionDecisionAuthorized(d), false);
  assert.deepEqual(core({ ...input, phase: 'BEFORE_TRANSPORT', limaPreflight: undefined }).decision, 'AUTHORIZED');
});

test('pre-smoke gate: the live policy (this scope) is not the execution scope', (t) => {
  const { input } = setup(t);
  assert.deepEqual(coreRules({ ...input, livePolicy: LIVE }), ['live_policy_scope_mismatch', 'live_policy_does_not_allow_execution']);
  assert.notEqual(LIVE.implementationAuthorizationScope, EXECUTION_SCOPE);
  assert.ok((LIVE.implementationDenied as string[]).includes('one_vm_smoke_execution'));
});

test('pre-smoke gate: each check is enforced with its rule', (t) => {
  const { input } = setup(t);
  const auth = input.humanAuthorization as Record<string, unknown>;
  const ctx = input.context as { headSha: string; codeDigest: string };
  const exact = (over: Partial<ExecutionGateInput>, expected: string[]) => assert.deepEqual(coreRules({ ...input, ...over }), expected, expected.join());
  // A forged "VERIFIED" object, a raw record, nothing.
  exact({ humanAuthorization: { ...auth } }, ['human_authorization_not_verified']);
  exact({ humanAuthorization: { decisionId: 'HD-1', issuedBy: 'human' } }, ['human_authorization_not_verified']);
  exact({ humanAuthorization: undefined }, ['human_authorization_not_verified']);
  exact({ context: undefined }, ['execution_context_missing']);
  exact({ context: { ...ctx, headSha: '0'.repeat(40) } }, ['head_differs_from_audited_commit']);
  exact({ context: { ...ctx, codeDigest: `eim-v2:sha256:${'0'.repeat(64)}` } }, ['code_differs_from_audited_digest']);
  // A v1 digest in the context is refused as such (no fallback from the v2 manifest).
  exact({ context: { ...ctx, codeDigest: `sha256:${'0'.repeat(64)}` } }, ['code_digest_version_unsupported']);
  exact({ livePolicy: { ...EXEC_POLICY, implementationDenied: ['one_vm_smoke_execution'] } }, ['live_policy_does_not_allow_execution']);
  exact({ livePolicy: { ...EXEC_POLICY, productImplementationAuthorized: false } }, ['live_policy_scope_mismatch']);
  exact({ runtimeVerification: { status: 'VERIFIED' } }, ['runtime_not_verified_for_approved_pin']);
  exact({ limaPreflight: { status: 'BLOCKED', rules: ['leftover_trial_vm_present'] } }, ['host_preflight_not_passed']);
  exact({ limaPreflight: { status: 'PASS', mode: 'RECOVERY' } }, ['host_preflight_not_passed']);
  exact({ limaPreflight: undefined }, ['host_preflight_not_passed']);
  exact({ registry: new MemoryLedgerStore() }, ['registry_not_held']);
  exact({ registry: undefined }, ['registry_not_held']);
  exact({ runnerPolicy: policyWith((p) => (p.time.runBudgetMs = 1)) }, ['admission_not_admitted']);
  exact({ maxVms: 94 }, ['smoke_vm_cap_not_one']);
});

test('pre-smoke gate: the authorization budget and private data root bind the run', (t) => {
  const small = setup(t, { runBudgetMs: 1000 });
  assert.deepEqual(coreRules(small.input), ['run_budget_exceeds_authorization']);
  const other = setup(t);
  const otherRegistryRoot = privateRoot(t);
  const reg2 = PrivateRunRegistry.open({ root: otherRegistryRoot, repositoryRoot: other.r.repo });
  t.after(() => reg2.close());
  assert.deepEqual(coreRules({ ...other.input, registry: reg2 }), ['registry_root_not_authorized']);
});

test('pre-smoke gate: an earlier run that needs recovery, or a lost registry lock, blocks', (t) => {
  const { input, registry, root } = setup(t);
  fs.mkdirSync(path.join(root, 'runs', 'orphan'), { mode: 0o700 });
  assert.deepEqual(coreRules(input), ['registry_recovery_required']);
  fs.rmSync(path.join(root, 'runs', 'orphan'), { recursive: true });
  assert.deepEqual(coreRules(input), []);
  fs.writeFileSync(path.join(root, 'registry.lock'), 'someone-else\n', { mode: 0o600 });
  assert.equal(registry.isHeld(), false);
  assert.deepEqual(coreRules(input), ['registry_not_held']);
  assert.ok(root.startsWith(fs.realpathSync(os.tmpdir())));
});

test('pre-smoke gate: post-run binding is never bound without a production decision; the core binds HEAD, code, ledger digest and cleanup', () => {
  const store = new MemoryLedgerStore();
  const report = startRunForTests(
    { runId: 'run-b1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store, priorLedgers: [], backend: new FakeBackend({}, store), clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
  );
  const sha = '1'.repeat(40);
  const digest = `sha256:${'2'.repeat(64)}`;
  const facts = { contextAfter: { headSha: sha, codeDigest: digest }, report, ledgerText: store.read() };
  assert.deepEqual(verifyPostRunBinding({ decision: 'AUTHORIZED' }, facts), { status: 'NOT_BOUND', rules: ['decision_not_authorized'] });
  const ids = { decisionId: 'HD-TEST-ONLY', auditedCommitSha: sha, auditedCodeDigest: digest };
  const bound = bindPostRunCore({ ...facts, ...ids }, 'synthetic');
  assert.ok(bound.status === 'BOUND' && bound.binding.finalState === 'cleaned' && bound.binding.evidenceClass === 'synthetic');
  const nb = (over: Record<string, unknown>) => {
    const b = bindPostRunCore({ ...facts, ...over, ...ids } as never, 'synthetic');
    return b.status === 'NOT_BOUND' ? [...b.rules] : [];
  };
  assert.deepEqual(nb({ contextAfter: { headSha: '3'.repeat(40), codeDigest: digest } }), ['head_changed_during_run']);
  assert.deepEqual(nb({ contextAfter: { headSha: sha, codeDigest: `sha256:${'4'.repeat(64)}` } }), ['code_changed_during_run']);
  assert.deepEqual(nb({ contextAfter: undefined }), ['execution_context_missing_after_run']);
  assert.ok(nb({ ledgerText: facts.ledgerText.replace('"TRIAL_VM"', '"TRIAL_VX"') }).includes('ledger_not_replayable'));
  assert.ok(nb({ ledgerText: `${facts.ledgerText}{"v":` }).includes('ledger_not_replayable'));
  assert.deepEqual(nb({ report: { ...(report as object), ledgerDigest: `sha256:${'0'.repeat(64)}` } }), ['ledger_digest_mismatch']);
  assert.ok(nb({ report: { result: 'RUN_START_REFUSED', rule: 'x' } }).includes('run_not_ended'));
  assert.deepEqual(nb({ report: { ...(report as object), finalState: 'recovery_required' } }), ['final_state_mismatch']);
  for (const r of EXECUTION_GATE_RULES) assert.match(r, /^[a-z_]+$/);
});
