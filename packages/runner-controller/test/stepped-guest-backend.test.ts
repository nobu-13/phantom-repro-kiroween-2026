// HD-0029 WP-C C2: the issued stepped guest in the Lima backends, and the unchanged legacy / smoke paths. The
// asynchronous backend runs over the real transport class with a registered FAKE process adapter and the supervisor on a
// virtual clock; the Controller is the test-only entry with a memory ledger. Nothing starts a program, no file is
// written, no network is used.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { AsyncLimaBackend, LimaBackend, LimaBackendRefused, NO_GUEST_AGENT, SupervisedAsyncProcessAdapter, replayLedgerText, type RunReport } from '../src/index.ts';
import type { OwnershipJournalEntry } from '../src/async-process-supervisor.ts';
import type { ProcessRunSpec } from '../src/process-transport.ts';
import { isIssuedSteppedGuest, looksLikeSteppedGuest, steppedGuestScope } from '../src/stepped-guest-agent.ts';
import { transferScopeView } from '../src/transfer-scope.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { startRunAsyncForTests, startRunForTests } from '../src/testing/controller-for-tests.ts';
import { issueSteppedGuestForTests, scriptedSteppedGuestForTests, type ScriptedGuestOptions } from '../src/testing/stepped-guest-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { issueTransferScopeForTests } from '../src/testing/transfer-scope-for-tests.ts';
import { realTransportWithFakeAdapterForTests } from '../src/testing/transports-for-tests.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { FakeProcessAdapter } from './support/fake-process.ts';
import { AsyncFakeLimaTransport, FakeAsyncPrimitive, VirtualWorld, type FakeProcBehaviour } from './support/async-fakes.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const runtime = verifiedSyntheticRuntime();
const PROBE_RUN_ID = 'rp-ctl-plain-0001';
const INPUT = { lima: CONTEXT, stagingRoot: '/Users/op/.prc-private/staging', timeoutsMs: { 'copy-in': 60_000, agent: 36_000 }, probeRunId: PROBE_RUN_ID, limits: { trialWallMs: 5000, graceMs: 1000 } };
const BASE = { context: CONTEXT, repositoryRoot: '/Users/op/src/phantom-repro', configDir: '/Users/op/.prc-private/configs', imagePath: '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img', hostChecks: PASSING_HOST_CHECKS };
const isTransfer = (spec: ProcessRunSpec) => spec.args[0] === 'copy' || spec.args[0] === 'shell';
const journal = () => ({ durable: true, entries: [] as OwnershipJournalEntry[], append(e: OwnershipJournalEntry) { this.entries.push(e); return true; } });
const newScope = () => (issueTransferScopeForTests(INPUT) as { scope: object }).scope;

function world(transfer?: (spec: ProcessRunSpec) => FakeProcBehaviour | undefined) {
  const w = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(w);
  primitive.behaviour = (spec) => (isTransfer(spec) ? (transfer?.(spec) ?? { exitAfterMs: 5, exit: { code: 0 }, stdout: 'ok\n' }) : undefined);
  const adapter = new SupervisedAsyncProcessAdapter(primitive, w);
  const transport = asyncRealTransportWithFakeAdapterForTests(adapter, CONTEXT);
  assert.equal(transport.attachOwnershipJournal(journal()), true);
  return { w, primitive, transport };
}
function probeRun(options: ScriptedGuestOptions = {}, transfer?: (spec: ProcessRunSpec) => FakeProcBehaviour | undefined) {
  const x = world(transfer);
  const scope = newScope();
  assert.equal(x.transport.attachTransferScope(scope), true);
  const g = scriptedSteppedGuestForTests(scope, options);
  const store = new MemoryLedgerStore();
  const backend = new AsyncLimaBackend({ ...BASE, transport: x.transport, configWriter: new FakeConfigWriter(), guest: g.guest, ledger: store, clock: new FakeClock(0, 3) });
  const go = async () => {
    assert.equal((await x.w.run(backend.preflight('RUN'))).status, 'PASS');
    const report = await x.w.run(startRunAsyncForTests(
      { runId: PROBE_RUN_ID, runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
      { store, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
    ));
    if (report.result !== 'RUN_ENDED') assert.fail(JSON.stringify(report));
    return report as Extract<RunReport, { result: 'RUN_ENDED' }>;
  };
  return { ...x, scope, g, store, backend, go, view: () => transferScopeView(scope)! };
}
const refusedWith = (fn: () => unknown, rule: string) => assert.throws(fn, (e: unknown) => e instanceof LimaBackendRefused && e.rule === rule, rule);

test('construction: the synchronous backend refuses an issued stepped guest; the asynchronous one needs exactly its scope on the transport', () => {
  const x = world();
  const scope = newScope();
  const g = scriptedSteppedGuestForTests(scope).guest;
  assert.ok(isIssuedSteppedGuest(g) && steppedGuestScope(g) === scope);
  const sAdapter = new FakeProcessAdapter({});
  const sync = realTransportWithFakeAdapterForTests(sAdapter, CONTEXT);
  refusedWith(() => new LimaBackend({ ...BASE, transport: sync, configWriter: new FakeConfigWriter(), guest: g, ledger: new MemoryLedgerStore(), clock: new FakeClock() }), 'stepped_guest_requires_async_backend');
  const asyncOpts = (transport: unknown, guest: unknown) => ({ ...BASE, transport: transport as never, configWriter: new FakeConfigWriter(), guest: guest as never, ledger: new MemoryLedgerStore(), clock: new FakeClock() });
  refusedWith(() => new AsyncLimaBackend(asyncOpts(x.transport, g)), 'stepped_guest_scope_mismatch');
  const other = newScope();
  assert.equal(x.transport.attachTransferScope(other), true);
  refusedWith(() => new AsyncLimaBackend(asyncOpts(x.transport, g)), 'stepped_guest_scope_mismatch');
  refusedWith(() => new AsyncLimaBackend(asyncOpts(new AsyncFakeLimaTransport(), g)), 'stepped_guest_scope_mismatch');
  const y = world();
  assert.equal(y.transport.attachTransferScope(scope), true);
  assert.ok(new AsyncLimaBackend(asyncOpts(y.transport, g)));
  // Legacy guests are unchanged on both backends.
  assert.ok(new AsyncLimaBackend(asyncOpts(world().transport, new FakeGuest())));
  assert.ok(new AsyncLimaBackend(asyncOpts(world().transport, NO_GUEST_AGENT)));
  assert.ok(new LimaBackend({ ...BASE, transport: realTransportWithFakeAdapterForTests(new FakeProcessAdapter({}), CONTEXT), configWriter: new FakeConfigWriter(), guest: new FakeGuest(), ledger: new MemoryLedgerStore(), clock: new FakeClock() }));
});

test('forged, copied and proxied stepped guests are refused by both backends and never fall back to the synchronous guest path', () => {
  const scope = newScope();
  const g = scriptedSteppedGuestForTests(scope).guest;
  const y = world();
  assert.equal(y.transport.attachTransferScope(scope), true);
  const forgeries: [string, unknown][] = [
    ['spread copy', { ...g }], ['Object.create', Object.create(g)], ['Proxy', new Proxy(g, {})], ['structured kind only', { kind: 'stepped-guest', verifyRuntime: () => 'RUNTIME_VERIFIED', prepareUnit: () => 'UNIT_READY', runTarget: () => ({}) }],
    ['generator methods', { *verifyRuntime() { return 'RUNTIME_VERIFIED'; }, prepareUnit: () => 'UNIT_READY', runTarget: () => ({}) }],
    ['throwing Proxy', new Proxy({}, { get() { throw new Error('trap'); } })],
    ['Object.assign', Object.assign({}, g)],
  ];
  for (const [name, f] of forgeries) {
    assert.equal(isIssuedSteppedGuest(f), false, name);
    assert.equal(looksLikeSteppedGuest(f), true, name);
    refusedWith(() => new AsyncLimaBackend({ ...BASE, transport: y.transport, configWriter: new FakeConfigWriter(), guest: f as never, ledger: new MemoryLedgerStore(), clock: new FakeClock() }), 'stepped_guest_not_issued');
    refusedWith(() => new LimaBackend({ ...BASE, transport: realTransportWithFakeAdapterForTests(new FakeProcessAdapter({}), CONTEXT), configWriter: new FakeConfigWriter(), guest: f as never, ledger: new MemoryLedgerStore(), clock: new FakeClock() }), 'stepped_guest_not_issued');
  }
  for (const legacy of [new FakeGuest(), NO_GUEST_AGENT]) assert.equal(looksLikeSteppedGuest(legacy), false);
  // Issuance needs an issued scope and generator operations.
  assert.deepEqual(issueSteppedGuestForTests({}, { *verifyRuntime() { return 'NOT_VERIFIED' as const; }, *prepareUnit() { return 'UNIT_PREPARE_FAILED'; }, *runTarget() { return undefined; } }), { ok: false, rule: 'scope_not_issued' });
  assert.deepEqual(issueSteppedGuestForTests(scope, { verifyRuntime: () => 'NOT_VERIFIED', prepareUnit: () => 'x', runTarget: () => 'x' } as never), { ok: false, rule: 'implementation_invalid' });
  assert.ok(Object.isFrozen(g));
});

test('one probe trial end to end: the stepped guest\'s 19 transfers run through the backend\'s supervised transport; the VM is deleted and confirmed', async () => {
  const h = probeRun();
  const r = await h.go();
  // Trial 0 is the probe slot; the synthetic contract's next trial (another VM) is refused by the guest without a transfer.
  assert.equal(r.finalState, 'cleaned');
  assert.equal(r.failureCause, 'UNIT_PREPARE_FAILED');
  assert.equal(r.trials[0]!.trialIndex, 0);
  assert.equal(r.trials[0]!.outcome, 'OUTCOME_DEFERRED_TO_LATER_WP', 'the probe trial ran to its end (its outcome is not decided here)');
  const v = h.view();
  assert.equal(v.state, 'CLOSED');
  assert.deepEqual(v.reserved, Array.from({ length: 19 }, (_, i) => i));
  assert.deepEqual(v.refusals, []);
  const specs = h.primitive.specs.filter(isTransfer);
  assert.equal(specs.length, 19);
  for (const s of specs) assert.ok(s.args.includes(v.identity.executionVmName) || s.args.some((a) => a.endsWith(`:/tmp/phantom-stage-${v.identity.stagingTrialId}`)));
  assert.deepEqual(h.g.results.map((x) => x.index), Array.from({ length: 19 }, (_, i) => i));
  // Ledger: the probe VM and the second VM were deleted and confirmed.
  const replay = replayLedgerText(h.store.read());
  assert.ok(replay.ok && replay.view.state === 'cleaned' && replay.view.outstanding.length === 0);
  assert.equal(h.transport.unconfirmedProcesses, 0);
  assert.deepEqual(h.backend.diagnostics, ['guest_runtime_not_verified'], 'only the second (non-probe) VM failed, at the guest runtime check');
});

test('deviations through the backend: a tampered command, an early or repeated cleanup, a skipped run-trial and an unreaped transfer', async () => {
  // A tampered bootstrap command is refused before it starts; the trial fails and the VM is still deleted.
  const tampered = probeRun({ replace: (i, c) => (i === 5 ? { ...c, argv: [...c.argv.slice(0, -1), '/tmp/evil'] } : c) });
  const r1 = await tampered.go();
  assert.equal(r1.finalState, 'cleaned');
  assert.equal(r1.failureCause, 'UNIT_PREPARE_FAILED');
  assert.deepEqual(tampered.view().refusals, ['command_not_next']);
  assert.equal(tampered.primitive.specs.filter(isTransfer).length, 5);
  // cleanup-unit before prepare-unit is refused (and nothing else changes).
  const early = probeRun({ earlyCleanupAfter: 3 });
  await early.go();
  assert.deepEqual(early.view().refusals, ['cleanup_not_allowed_yet']);
  assert.equal(early.view().state, 'CLOSED');
  // cleanup-unit is never re-sent.
  const twice = probeRun({ resendCleanup: true });
  await twice.go();
  assert.deepEqual(twice.view().refusals, ['scope_closed']);
  assert.equal(twice.primitive.specs.filter(isTransfer).length, 19);
  // A probe stop before run-trial: cleanup-unit only.
  const skip = probeRun({ skipRunTrial: true });
  await skip.go();
  assert.deepEqual(skip.view().reserved, [...Array.from({ length: 17 }, (_, i) => i), 18]);
  assert.equal(skip.view().state, 'CLOSED');
  // run-trial never exits and ignores TERM / KILL: FAULTED, cleanup-unit refused, the deletion is not confirmed.
  const stuck = probeRun({}, (spec) => (spec.args.includes('run-trial') ? {} : undefined));
  const r5 = await stuck.go();
  assert.equal(stuck.view().state, 'FAULTED');
  assert.deepEqual(stuck.view().refusals, ['scope_faulted']);
  assert.ok(stuck.transport.unconfirmedProcesses >= 1);
  assert.equal(r5.finalState, 'recovery_required');
  assert.ok(stuck.backend.diagnostics.includes('unreaped_process_present'));
});

test('a stepped guest that throws is a failed runtime check, preparation or target (never a success); the VM is still deleted', async () => {
  for (const at of ['verifyRuntime', 'prepareUnit', 'runTarget'] as const) {
    const x = world();
    const scope = newScope();
    assert.equal(x.transport.attachTransferScope(scope), true);
    const issued = issueSteppedGuestForTests(scope, {
      *verifyRuntime() { if (at === 'verifyRuntime') throw new Error('guest exploded'); return 'RUNTIME_VERIFIED' as const; },
      *prepareUnit() { if (at === 'prepareUnit') throw new Error('guest exploded'); return 'UNIT_READY'; },
      *runTarget() { if (at === 'runTarget') throw new Error('guest exploded'); return { targetPreExecRecorded: true, stoppedBy: 'NONE' as const }; },
    });
    assert.ok(issued.ok);
    if (!issued.ok) return;
    const store = new MemoryLedgerStore();
    const backend = new AsyncLimaBackend({ ...BASE, transport: x.transport, configWriter: new FakeConfigWriter(), guest: issued.guest, ledger: store, clock: new FakeClock(0, 3) });
    assert.equal((await x.w.run(backend.preflight('RUN'))).status, 'PASS');
    const report = await x.w.run(startRunAsyncForTests(
      { runId: PROBE_RUN_ID, runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
      { store, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
    ));
    assert.equal(report.result, 'RUN_ENDED', at);
    if (report.result !== 'RUN_ENDED') return;
    assert.equal(report.finalState, 'cleaned', at);
    assert.equal(report.endedVia, 'failed', at);
    const expected = at === 'verifyRuntime' ? 'guest_runtime_not_verified' : at === 'prepareUnit' ? 'guest_prepare_threw' : undefined;
    if (expected !== undefined) assert.equal(backend.diagnostics[0], expected, at);
    else assert.notEqual(report.trials[0]!.outcome, 'OUTCOME_DEFERRED_TO_LATER_WP', 'a thrown target is never a completed trial');
  }
});

// Golden digests of the unchanged legacy paths, recorded at baseline 6c63901 (before C2) with exactly this procedure:
// the smoke shape (NO_GUEST_AGENT) and the legacy FakeGuest, each on the asynchronous backend over the supervised fake
// transport and on the synchronous backend over the sync fake adapter (preflight, run report, ledger text, process argv,
// diagnostics, classification reasons).
const LEGACY_GOLDEN: Readonly<Record<string, string>> = Object.freeze({
  'no-guest': '0e76d96238e70f774b5d53cbcbf1920e868f6bd207fc140219e97095e189d616',
  'fake-guest': 'a7f287255b04d23abd2b6484cf4192871145e6c4d62346540fd57e89bc48ad20',
});
test('B2 smoke and the legacy guest are unchanged: Lima commands only, the same argv, ledger and diagnostics as before C2, sync equals async', async () => {
  const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
  const input = () => ({ runId: 'smoke-golden-1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification });
  for (const [name, guest] of [['no-guest', () => NO_GUEST_AGENT], ['fake-guest', () => new FakeGuest()]] as const) {
    const w = new VirtualWorld();
    const store = new MemoryLedgerStore();
    const primitive = new FakeAsyncPrimitive(w);
    const t = asyncRealTransportWithFakeAdapterForTests(new SupervisedAsyncProcessAdapter(primitive, w), CONTEXT);
    const b = new AsyncLimaBackend({ ...BASE, transport: t, configWriter: new FakeConfigWriter(), guest: guest(), ledger: store, clock: new FakeClock(0, 3) });
    const pre = await w.run(b.preflight('RUN'));
    const report = await w.run(startRunAsyncForTests(input(), { store, priorLedgers: [], backend: b, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin }));
    const a = { pre, report, ledger: store.read(), argv: primitive.specs.map((x) => x.args.join(' ')), diagnostics: [...b.diagnostics], reasons: t.classifications.map((c) => c.reason) };
    const ss = new MemoryLedgerStore();
    const sa = new FakeProcessAdapter({});
    const st = realTransportWithFakeAdapterForTests(sa, CONTEXT);
    const sb = new LimaBackend({ ...BASE, transport: st, configWriter: new FakeConfigWriter(), guest: guest(), ledger: ss, clock: new FakeClock(0, 3) });
    const spre = sb.preflight('RUN');
    const sreport = startRunForTests(input(), { store: ss, priorLedgers: [], backend: sb, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin });
    const s = { pre: spre, report: sreport, ledger: ss.read(), argv: sa.specs.map((x: { args: readonly string[] }) => x.args.join(' ')), diagnostics: [...sb.diagnostics], reasons: st.classifications.map((c) => c.reason) };
    assert.equal(sha(a), LEGACY_GOLDEN[name], `${name} async`);
    assert.equal(sha(s), LEGACY_GOLDEN[name], `${name} sync`);
    assert.deepEqual([...new Set(a.argv.map((x) => x.split(' ')[0]))].sort(), ['--version', 'create', 'delete', 'list', 'start'], name);
    assert.ok(!primitive.specs.some(isTransfer), name);
  }
});
