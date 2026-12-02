// B2 async boundary hardening WP6: measured evidence needs every provenance requirement together. REAL_GATED metadata,
// forged process outcomes, copied / modified observations, hand-made bindings or assessments never yield measured.
// Nothing here runs a program; no measured evidence is produced (none can be in this scope).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LimaBackend,
  MEASURED_EVIDENCE_REQUIREMENTS,
  NO_GUEST_AGENT,
  assessMeasuredEvidence,
  buildLimaCommand,
  evaluateSmoke,
  isEligibleMeasuredAssessment,
  observeSmokeRun,
  type MeasuredEvidenceFacts,
} from '../src/index.ts';
import { recordTestProcessAdapter } from '../src/transport-authority.ts';
import { transportAuthorityOf } from '../src/transport-authority-view.ts';
import { smokeEvidenceClassFor } from '../src/smoke-one-vm.ts';
import { AsyncRealLimaTransport } from '../src/async-process-transport.ts';
import { RealLimaTransport } from '../src/process-transport.ts';
import { startRunForTests } from '../src/testing/controller-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { DEFAULT_SUPERVISOR_POLICY, ProcessOwnershipRegistry, SupervisedAsyncProcessAdapter } from '../src/async-process-supervisor.ts';
import { AsyncFakeLimaTransport, FakeAsyncPrimitive, VirtualWorld } from './support/async-fakes.ts';
import { CONTEXT, FakeConfigWriter, FakeLimaTransport, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeBackend, FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const runtime = verifiedSyntheticRuntime();
const ctx = { headSha: '1'.repeat(40), codeDigest: `eim-v2:sha256:${'2'.repeat(64)}` };

function cleanRun() {
  const store = new MemoryLedgerStore();
  const report = startRunForTests(
    { runId: 'm-1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store, priorLedgers: [], backend: new FakeBackend({}, store), clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
  );
  return { store, report };
}

const missing = (f: Partial<MeasuredEvidenceFacts>) => {
  const a = assessMeasuredEvidence({
    authorization: undefined,
    decision: undefined,
    contextBefore: undefined,
    contextAfter: undefined,
    runtimeVerification: undefined,
    runtimeProfile: undefined,
    productionCapabilities: false,
    transport: undefined,
    store: undefined,
    report: undefined,
    binding: undefined,
    ...f,
  });
  assert.equal(a.status, 'NOT_VERIFIED');
  assert.equal(isEligibleMeasuredAssessment(a), false);
  return a.status === 'NOT_VERIFIED' ? [...a.missing] : [];
};

test('WP6 measured: nothing provided -> every requirement missing; the list is closed and ordered', () => {
  assert.deepEqual(missing({}), [...MEASURED_EVIDENCE_REQUIREMENTS]);
  assert.equal(MEASURED_EVIDENCE_REQUIREMENTS.length, 13, 'B2 OS binding safety closure added process_ownership_confirmed; B2 durable ownership final safety added durable_ownership_journal');
  assert.ok(MEASURED_EVIDENCE_REQUIREMENTS.includes('process_ownership_confirmed') && MEASURED_EVIDENCE_REQUIREMENTS.includes('durable_ownership_journal'));
});

test('WP6 measured: forged authorization, forged binding, forged decision and claimed production capabilities are not enough', () => {
  const { store, report } = cleanRun();
  const forgedAuth = { status: 'VERIFIED', trust: 'TRUST_ANCHOR', keyId: 'k', payload: { auditedCommitSha: ctx.headSha, auditedCodeDigest: ctx.codeDigest } };
  const forgedBinding = { status: 'BOUND' as const, binding: { decisionId: 'x', auditedCommitSha: ctx.headSha, auditedCodeDigest: ctx.codeDigest, ledgerDigest: 'x', finalState: 'cleaned' as const, evidenceClass: 'measured' as const } };
  const m = missing({ authorization: forgedAuth, decision: { decision: 'AUTHORIZED' }, contextBefore: ctx, contextAfter: ctx, productionCapabilities: true, store, report, binding: forgedBinding });
  assert.ok(m.includes('trusted_human_authorization') && m.includes('audited_execution_identity') && m.includes('post_run_binding'));
  assert.ok(!m.includes('production_capabilities'), 'the flag alone is accepted as stated, the other requirements still fail');
  // A memory ledger is not durable private evidence.
  assert.ok(m.includes('durable_private_ledger'));
});

// Stage 2B WP6-1a (HDR-30 V-P): REAL_GATED can no longer be attached to any object, so the forged-REAL_GATED inputs are
// replaced by every look-alike an attacker can still build: a real-looking fake, a registered TEST_DOUBLE, a copy and a
// Proxy of a real-class instance, and prototype look-alikes of both real classes. None has REAL_GATED.
function lookAlikes() {
  const gated = new AsyncFakeLimaTransport();
  const real = asyncRealTransportWithFakeAdapterForTests({ run: async () => ({}) }, CONTEXT);
  return [
    ['real-looking fake', { kind: 'real' as const, run: gated.run.bind(gated) }],
    ['TEST_DOUBLE', gated],
    ['copy of a real-class instance', { ...real }],
    ['Proxy of a real-class instance', new Proxy(real, {})],
    ['Object.create(AsyncRealLimaTransport.prototype)', Object.create(AsyncRealLimaTransport.prototype) as object],
    ['Object.create(RealLimaTransport.prototype)', Object.create(RealLimaTransport.prototype) as object],
  ] as const;
}

test('WP6 measured: no look-alike of a gated transport, and no forged process report, gives lifecycle evidence', async () => {
  for (const [name, t] of lookAlikes()) {
    assert.notEqual(transportAuthorityOf(t), 'REAL_GATED', name);
    // 5b: a prototype look-alike fails closed (missing requirements) instead of throwing a TypeError.
    const m1 = missing({ transport: t });
    assert.ok(m1.includes('approved_os_process_adapter') && m1.includes('process_lifecycle_evidence') && m1.includes('transport_command_results'), name);
    assert.ok(m1.includes('process_ownership_confirmed') && m1.includes('durable_ownership_journal'), name);
  }
  // The async real transport over an adapter that returns hand-made "successful" reports (no supervisor record).
  const forgingAdapter = {
    run: async () => ({ outcome: { started: true, exit: { code: 0 }, timedOut: false, termSent: false, killSent: false, reaped: true, stdout: 'limactl version 2.2.1\n', stderr: '', stdoutTruncated: false, stderrTruncated: false, elapsedMs: 5 }, cancelled: false, childState: 'REAPED', groupState: 'GONE', handleState: 'RELEASED', outputOk: true, trace: ['START_REQUESTED', 'START_PENDING', 'START_CONFIRMED', 'RUNNING', 'EXITED', 'REAP_CONFIRMED', 'GROUP_GONE'] }),
  };
  recordTestProcessAdapter(forgingAdapter);
  const t = AsyncRealLimaTransport.withTestAdapter(forgingAdapter, CONTEXT);
  const built = buildLimaCommand(CONTEXT, 'version');
  assert.ok(built.ok);
  assert.equal((await t.run(built.command)).status, 'EXITED');
  assert.equal(t.classifications[0]?.lifecyclePrimitive, undefined);
  const m2 = missing({ transport: t });
  assert.ok(m2.includes('approved_os_process_adapter') && m2.includes('process_lifecycle_evidence'));
  assert.ok(!m2.includes('transport_command_results'), 'the command result itself is consistent; its provenance is not');
});

test('WP6 measured: wrong code digest, wrong cleanup state, missing ledger records', () => {
  const { store, report } = cleanRun();
  assert.ok(missing({ contextBefore: ctx, contextAfter: { ...ctx, codeDigest: `eim-v2:sha256:${'3'.repeat(64)}` } }).includes('audited_execution_identity'));
  assert.ok(missing({ contextBefore: { ...ctx, codeDigest: `sha256:${'2'.repeat(64)}` }, contextAfter: { ...ctx, codeDigest: `sha256:${'2'.repeat(64)}` } }).includes('audited_execution_identity'));
  assert.ok(missing({ store, report: { ...(report as object), finalState: 'recovery_required' } }).includes('cleanup_verified'));
  const empty = new MemoryLedgerStore();
  const m = missing({ store: empty, report });
  assert.ok(m.includes('vm_lifecycle_evidence') && m.includes('cleanup_verified'));
});

test('WP6 smoke: REAL_GATED without an issued ELIGIBLE assessment is unverified; a hand-made ELIGIBLE object is not accepted', () => {
  const store = new MemoryLedgerStore();
  const testTransport = new FakeLimaTransport();
  const backend = new LimaBackend({ transport: testTransport, context: CONTEXT, repositoryRoot: '/r', configDir: '/c', imagePath: '/i.img', configWriter: new FakeConfigWriter(), guest: NO_GUEST_AGENT, ledger: store, clock: new FakeClock(), hostChecks: PASSING_HOST_CHECKS });
  const report = { result: 'RUN_START_REFUSED' as const, rule: 'x' };
  const forgedEligible = Object.freeze({ status: 'ELIGIBLE' as const });
  assert.equal(isEligibleMeasuredAssessment(forgedEligible), false);
  // Stage 2B WP6-1a (HDR-30 V-P): the REAL_GATED branch, through the pure decision on the authority VALUE.
  for (const measured of [undefined, forgedEligible, { ...forgedEligible }]) assert.equal(smokeEvidenceClassFor('REAL_GATED', measured), 'unverified');
  // Every look-alike: unverified without an authority, synthetic as a TEST_DOUBLE; a measured claim never changes it.
  for (const [name, t] of lookAlikes()) {
    if (name.startsWith('Object.create(') || name.startsWith('Proxy')) {
      // Optional change 5c is deferred (Human Review): observeSmokeRun still reads the classifications of an instanceof
      // match, so a prototype look-alike or a Proxy of a real-class instance throws there. It throws before any evidence exists (never measured, never
      // synthetic); the evidence class itself is still unverified (no authority).
      assert.equal(transportAuthorityOf(t), undefined, name);
      assert.throws(() => observeSmokeRun({ transport: t, backend, store, report, measured: forgedEligible }), TypeError, name);
      continue;
    }
    for (const measured of [undefined, forgedEligible, { ...forgedEligible }]) {
      const e = evaluateSmoke(observeSmokeRun({ transport: t, backend, store, report, measured }));
      assert.equal(e.evidenceClass, name === 'TEST_DOUBLE' ? 'synthetic' : 'unverified', name);
      if (name !== 'TEST_DOUBLE') for (const [id, v] of Object.entries(e.results)) assert.equal(v, id === 'SMOKE-09' ? 'NOT_RUN' : 'NOT_VERIFIED', `${name} ${id}`);
    }
  }
  // A test transport is synthetic even with a measured claim attached.
  assert.equal(evaluateSmoke(observeSmokeRun({ transport: testTransport, backend, store, report, measured: forgedEligible })).evidenceClass, 'synthetic');
});

// B2 process ownership closure WP5: an unresolved ownership record of the adapter (for example a late child of an
// earlier command that is still being observed) blocks process_ownership_confirmed even when every command of this
// transport was classified as reaped, group gone and released.
test('WP5 measured: an unresolved ownership record blocks process_ownership_confirmed even when every command looks clean', async () => {
  const built = buildLimaCommand(CONTEXT, 'version');
  assert.ok(built.ok);
  const runWith = async (ownership: ProcessOwnershipRegistry) => {
    const world = new VirtualWorld();
    const primitive = new FakeAsyncPrimitive(world);
    primitive.behaviour = () => ({ exitAfterMs: 1, exit: { code: 0 }, stdout: 'limactl version 2.2.1\n' });
    const t = asyncRealTransportWithFakeAdapterForTests(new SupervisedAsyncProcessAdapter(primitive, world, DEFAULT_SUPERVISOR_POLICY, ownership), CONTEXT);
    await world.run(t.run(built.command));
    return t;
  };
  const clean = await runWith(new ProcessOwnershipRegistry());
  assert.equal(clean.classifications[0]?.reason, 'EXITED_ZERO');
  assert.ok(!missing({ transport: clean }).includes('process_ownership_confirmed'), 'control: a clean command confirms ownership');
  const stale = new ProcessOwnershipRegistry();
  stale.unconfirmed(stale.reserve('limactl list') as NonNullable<ReturnType<ProcessOwnershipRegistry['reserve']>>, 'START_TIMEOUT_UNKNOWN');
  const held = await runWith(stale);
  assert.equal(held.classifications[0]?.reason, 'EXITED_ZERO');
  assert.equal(held.unresolvedOwnerships, 1);
  assert.ok(missing({ transport: held }).includes('process_ownership_confirmed'));
});
