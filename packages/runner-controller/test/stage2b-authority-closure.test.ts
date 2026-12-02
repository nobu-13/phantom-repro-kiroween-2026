// Stage 2B WP6-1a (HDR-15r3, R4-C1..C5, HDR-30 V-P): authority closure of the transport and orchestrator capabilities.
// Non-executing: no program is started, no file is written, nothing touches the network. The REAL_GATED state is
// unreachable in this scope; these tests show that no function, copy, Proxy or prototype look-alike can reach it, that
// TEST_DOUBLE never becomes a real or gated authority, and that orchestrator and execution capability origins are
// separate. T6 / T7 (the replaced forged-REAL_GATED tests) live in async-orchestrator.test.ts and measured-evidence.test.ts;
// T12 / T13 / T14 are the unchanged pinned tests and their hash check (tools/prep/check.test.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import * as transportAuthority from '../src/transport-authority.ts';
import * as view from '../src/transport-authority-view.ts';
import * as capabilities from '../src/trusted-capabilities.ts';
import * as asyncOrchestrator from '../src/async-execution-orchestrator.ts';
import { AsyncRealLimaTransport } from '../src/async-process-transport.ts';
import { RealLimaTransport } from '../src/process-transport.ts';
import { recordTestTransport, transportAuthorityOf } from '../src/transport-authority-view.ts';
import { recordTestProcessAdapter, recordTestTransportEntry } from '../src/transport-authority.ts';
import { capabilityOrigin, isTestOrchestratorCapabilities, issueTestExecutionCapabilities, markTestOrchestratorCapabilities, productionExecutionCapabilities } from '../src/trusted-capabilities.ts';
import { executeOneVmSmokeAsyncCore, type AsyncOrchestratorCapabilities, type AsyncSmokeRequest } from '../src/async-execution-orchestrator.ts';
import { issueProductionRecoveryPermit, issueProductionRunPermit } from '../src/run-permit.ts';
import { REAL_EXECUTION_ENABLED } from '../src/execution-gate.ts';
import { AsyncLimaBackend, LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, LimaBackend, LimaBackendRefused, backendTransportRule } from '../src/lima-backend.ts';
import { NO_GUEST_AGENT } from '../src/smoke-one-vm.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { FakeClock } from './support/p1bd-fixtures.ts';
import { recordReferenceProbePermit, REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED } from '../src/reference-probe-permit.ts';
import { smokeEvidenceClassFor } from '../src/smoke-one-vm.ts';
import * as entry from '../src/index.ts';
import { testAsyncOrchestratorCapabilities } from '../src/testing/async-orchestrator-for-tests.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { realTransportWithFakeAdapterForTests } from '../src/testing/transports-for-tests.ts';
import { AsyncFakeLimaTransport } from './support/async-fakes.ts';
import { CONTEXT, FakeConfigWriter, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';

const here = path.dirname(new URL(import.meta.url).pathname);
const source = (f: string) => readFileSync(path.resolve(here, '../src', f), 'utf8');
const fakeAdapter = () => ({ run: async () => ({}) });
const syncFakeAdapter = () => ({ run: () => ({}) });
const exportedFunctions = (m: object) => Object.entries(m).filter(([, v]) => typeof v === 'function').map(([k]) => k).sort();

// Every object an attacker can still build that resembles a real transport.
function lookAlikes() {
  const asyncReal = asyncRealTransportWithFakeAdapterForTests(fakeAdapter(), CONTEXT);
  const syncReal = realTransportWithFakeAdapterForTests(syncFakeAdapter(), CONTEXT);
  const fake = new AsyncFakeLimaTransport();
  return {
    asyncReal,
    syncReal,
    candidates: [
      ['real-looking plain object', { kind: 'real' as const, run: fake.run.bind(fake) }],
      ['spread copy of a TEST_DOUBLE', { ...fake }],
      ['spread copy of the async real class', { ...asyncReal }],
      ['spread copy of the sync real class', { ...syncReal }],
      ['Proxy of the async real class', new Proxy(asyncReal, {})],
      ['Proxy of the sync real class', new Proxy(syncReal, {})],
      ['Object.create(AsyncRealLimaTransport.prototype)', Object.create(AsyncRealLimaTransport.prototype) as object],
      ['Object.create(RealLimaTransport.prototype)', Object.create(RealLimaTransport.prototype) as object],
      ['Proxy claiming the async prototype', new Proxy({}, { getPrototypeOf: () => AsyncRealLimaTransport.prototype })],
      ['Object.create(asyncReal)', Object.create(asyncReal) as object],
    ] as const,
  };
}

// Stage 2B WP6-1c correction: before WP6-1c this test inspected the exports only, and `new` on the TypeScript-private
// constructors still produced REAL_GATED / REAL_WITH_TEST_ADAPTER objects (N-P1-11). It now also constructs directly.
test('T1 / T18 the authority modules export no function, and no direct construction, that can give REAL_GATED, REAL_WITH_TEST_ADAPTER or PRODUCTION', () => {
  for (const attempt of directConstructions()) assert.throws(attempt.run, attempt.rule, attempt.name);
  // The exact sets: a new marking function would have to be added here, in review.
  assert.deepEqual(exportedFunctions(transportAuthority), ['isApprovedProcessAdapter', 'isApprovedProcessPrimitive', 'isTestProcessAdapter', 'recordTestProcessAdapter', 'recordTestTransportEntry', 'testTransportAuthorityOf']);
  assert.deepEqual(exportedFunctions(view), ['recordTestTransport', 'transportAuthorityOf']);
  assert.deepEqual(exportedFunctions(capabilities), ['capabilityOrigin', 'isTestOrchestratorCapabilities', 'issueTestExecutionCapabilities', 'markTestOrchestratorCapabilities', 'productionExecutionCapabilities']);
  assert.ok(!('recordTransportAuthority' in transportAuthority) && !('markProductionOrchestratorCapabilities' in capabilities));
  assert.ok(!('PRODUCTION_CAPABILITIES' in asyncOrchestrator), 'PRODUCTION_CAPABILITIES is not exported');
  // Every registration function, applied to a fresh object, gives at most TEST_DOUBLE / TEST.
  const a = {}, b = {}, c = {}, d = {};
  recordTestTransport(a);
  recordTestTransportEntry(b);
  assert.equal(transportAuthorityOf(a), 'TEST_DOUBLE');
  assert.equal(transportAuthorityOf(b), 'TEST_DOUBLE');
  const marked = markTestOrchestratorCapabilities(c);
  assert.equal(capabilityOrigin(marked), undefined, 'an orchestrator mark is not an execution origin');
  assert.equal(isTestOrchestratorCapabilities(marked), true);
  const exec = issueTestExecutionCapabilities(d as never);
  assert.equal(capabilityOrigin(exec), 'TEST');
  // Neither the package entry exposes any of the registration or view functions.
  for (const hidden of ['recordTestTransport', 'recordTestTransportEntry', 'testTransportAuthorityOf', 'transportAuthorityOf', 'markTestOrchestratorCapabilities', 'isTestOrchestratorCapabilities', 'issueTestExecutionCapabilities', 'recordTransportAuthority', 'markProductionOrchestratorCapabilities'])
    assert.ok(!Object.keys(entry).includes(hidden), hidden);
});

test('T2 / T16 copies, Proxies and prototype look-alikes have no real or gated authority; the real instances keep theirs', () => {
  const { asyncReal, syncReal, candidates } = lookAlikes();
  assert.equal(transportAuthorityOf(asyncReal), 'REAL_WITH_TEST_ADAPTER');
  assert.equal(transportAuthorityOf(syncReal), 'REAL_WITH_TEST_ADAPTER');
  for (const [name, t] of candidates) {
    const authority = transportAuthorityOf(t);
    assert.notEqual(authority, 'REAL_GATED', name);
    assert.notEqual(authority, 'REAL_WITH_TEST_ADAPTER', name);
    assert.equal(AsyncRealLimaTransport.authorityOf(t), undefined, name);
    assert.equal(RealLimaTransport.authorityOf(t), undefined, name);
  }
  // Primitives and absent values.
  for (const v of [undefined, null, 0, 'REAL_GATED', true]) assert.equal(transportAuthorityOf(v), undefined, String(v));
});

test('T3 / T15 a real-class object can never be registered as a TEST_DOUBLE, and a stray record never overrides a real class', () => {
  const { asyncReal, syncReal } = lookAlikes();
  for (const t of [asyncReal, syncReal, Object.create(AsyncRealLimaTransport.prototype) as object, Object.create(RealLimaTransport.prototype) as object, new Proxy({}, { getPrototypeOf: () => RealLimaTransport.prototype })])
    assert.throws(() => recordTestTransport(t), /transport_is_real_class/);
  // The unchecked record (used only by the view; boundary-checked) cannot change what a real instance is.
  recordTestTransportEntry(asyncReal);
  recordTestTransportEntry(syncReal);
  assert.equal(transportAuthorityOf(asyncReal), 'REAL_WITH_TEST_ADAPTER');
  assert.equal(transportAuthorityOf(syncReal), 'REAL_WITH_TEST_ADAPTER');
});

test('T4 a TEST_DOUBLE is recorded once and stays TEST_DOUBLE', () => {
  const fake = new AsyncFakeLimaTransport();
  assert.equal(transportAuthorityOf(fake), 'TEST_DOUBLE');
  assert.throws(() => recordTestTransport(fake), /transport_authority_already_recorded/);
  assert.throws(() => recordTestTransportEntry(fake), /transport_authority_already_recorded/);
  assert.equal(transportAuthorityOf(fake), 'TEST_DOUBLE');
  // The decision for a TEST_DOUBLE: accepted by the backend, synthetic evidence only, never measured.
  assert.equal(backendTransportRule('TEST_DOUBLE'), undefined);
  assert.equal(smokeEvidenceClassFor('TEST_DOUBLE', Object.freeze({ status: 'ELIGIBLE' })), 'synthetic');
});

test('T5 / T17 production transport construction and production execution stay refused', () => {
  assert.equal(REAL_EXECUTION_ENABLED, false);
  assert.equal(LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, false);
  const testAdapter = fakeAdapter();
  recordTestProcessAdapter(testAdapter);
  for (const adapter of [testAdapter, fakeAdapter()])
    for (const decision of [undefined, { decision: 'AUTHORIZED' }, Object.freeze({ decision: 'AUTHORIZED', decisionId: 'x' })])
      assert.throws(() => AsyncRealLimaTransport.fromExecutionDecision(adapter, CONTEXT, decision), /real_transport_not_authorized/);
  assert.throws(() => RealLimaTransport.fromExecutionDecision(syncFakeAdapter(), CONTEXT, { decision: 'AUTHORIZED' }), /sync_transport_retired/);
  assert.throws(() => AsyncRealLimaTransport.withTestAdapter(fakeAdapter(), CONTEXT), /process_adapter_not_registered_for_tests/);
  assert.deepEqual(productionExecutionCapabilities({ decision: 'AUTHORIZED' }, CONTEXT), {
    ok: false,
    rules: ['decision_not_authorized', 'os_process_binding_not_implemented', 'execution_timer_not_implemented', 'monotonic_clock_not_implemented', 'config_writer_not_implemented'],
  });
  assert.equal(issueProductionRunPermit({ decision: 'AUTHORIZED' }, { runId: 'r', store: {}, backend: {}, clock: {}, cancellation: {} }), undefined);
  // The REAL_GATED value is refused by the backend and never measured without an issued ELIGIBLE assessment.
  assert.equal(backendTransportRule('REAL_GATED'), 'real_transport_not_authorized');
  assert.equal(backendTransportRule(undefined), 'transport_not_authorized');
  assert.equal(smokeEvidenceClassFor('REAL_GATED', Object.freeze({ status: 'ELIGIBLE' })), 'unverified');
  assert.equal(smokeEvidenceClassFor(undefined, undefined), 'unverified');
  // Static (the gated state cannot be built): the gated branch of the async transport keeps all three conditions,
  // and the synchronous transport has no gated state at all.
  const apt = source('async-process-transport.ts');
  assert.ok(apt.includes("if (authority === 'REAL_GATED') return REAL_EXECUTION_ENABLED && isExecutionDecisionAuthorized(this.#decision) && isApprovedProcessAdapter(this.#adapter);"));
  assert.ok(apt.includes("if (!REAL_EXECUTION_ENABLED || !isExecutionDecisionAuthorized(decision) || !isApprovedProcessAdapter(adapter)) throw new Error('real_transport_not_authorized');"));
  assert.ok(!source('process-transport.ts').includes("'REAL_GATED'"));
  // The backend refusal is a delegation to the pure decision (V-P), and the B2 flags stay in it.
  const lb = source('lima-backend.ts');
  assert.ok(lb.includes("if (authority === 'REAL_GATED' && !(LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED && REAL_EXECUTION_ENABLED)) return 'real_transport_not_authorized';"));
  assert.ok(lb.includes('const rule = backendTransportRule(transportAuthorityOf(transport));'));
  assert.ok(source('smoke-one-vm.ts').includes('return smokeEvidenceClassFor(transportAuthorityOf(transport), measured);'));
});

const testCaps = () =>
  testAsyncOrchestratorCapabilities({ trustAnchors: [], trustedNowEpochMs: undefined, syntheticPin: undefined, adapter: fakeAdapter(), hostChecks: PASSING_HOST_CHECKS, configWriter: new FakeConfigWriter(), clock: { now: () => 0 } });
const dummyRequest = { repositoryRoot: '/nonexistent/fictional-repository' } as unknown as AsyncSmokeRequest;

test('T8 / T10 orchestrator capabilities: copies, Proxies, Object.create and execution sets are not issued orchestrator capabilities', async () => {
  const caps = testCaps();
  assert.equal(isTestOrchestratorCapabilities(caps), true);
  const execSet = issueTestExecutionCapabilities({ transport: new AsyncFakeLimaTransport(), hostChecks: PASSING_HOST_CHECKS, configWriter: new FakeConfigWriter(), clock: { now: () => 0 } });
  for (const [name, forged] of [
    ['spread copy', { ...caps }],
    ['Object.create', Object.create(caps) as AsyncOrchestratorCapabilities],
    ['Proxy', new Proxy(caps, {})],
    ['hand-made', {} as AsyncOrchestratorCapabilities],
    ['execution capability set', execSet as unknown as AsyncOrchestratorCapabilities],
  ] as const) {
    assert.deepEqual(await executeOneVmSmokeAsyncCore(dummyRequest, forged), { result: 'REFUSED', stage: 'CAPABILITIES', rules: ['orchestrator_capabilities_not_issued'] }, name);
  }
  // The issued test set itself passes the capability check (it is refused later, on the fictional repository).
  const passed = await executeOneVmSmokeAsyncCore(dummyRequest, caps);
  assert.ok(passed.result === 'REFUSED' && passed.stage !== 'CAPABILITIES', JSON.stringify(passed));
});

test('T9 / T19 an orchestrator capability object is never an execution capability set, nor a recovery-permit capability', () => {
  const caps = testCaps();
  assert.equal(capabilityOrigin(caps), undefined);
  const execSet = issueTestExecutionCapabilities({ transport: new AsyncFakeLimaTransport(), hostChecks: PASSING_HOST_CHECKS, configWriter: new FakeConfigWriter(), clock: { now: () => 0 } });
  assert.equal(capabilityOrigin(execSet), 'TEST');
  assert.equal(isTestOrchestratorCapabilities(execSet), false);
  for (const c of [caps, execSet, { ...execSet }, Object.create(execSet) as object, {}])
    assert.equal(issueProductionRecoveryPermit(c, { store: {}, backend: {} }), undefined);
  // R4-C1: run-permit.ts is unchanged; its PRODUCTION check reads only the execution origin.
  assert.ok(source('run-permit.ts').includes("if (!REAL_EXECUTION_ENABLED || capabilityOrigin(capabilities) !== 'PRODUCTION') return undefined;"));
});

test('T11 the production orchestrator wiring is one private frozen object, recognised by identity only', () => {
  const ao = source('async-execution-orchestrator.ts');
  assert.ok(ao.includes('const PRODUCTION_CAPABILITIES: AsyncOrchestratorCapabilities = Object.freeze({'));
  assert.ok(!/export\s+const\s+PRODUCTION_CAPABILITIES/.test(ao));
  assert.equal((ao.match(/return 'PRODUCTION';/g) ?? []).length, 1);
  assert.ok(ao.includes("if (caps === PRODUCTION_CAPABILITIES) return 'PRODUCTION';"));
  // R4-C2: the origin function precedes the wiring, which stays free of any test reference.
  assert.ok(ao.indexOf('function orchestratorOrigin(') < ao.indexOf('const PRODUCTION_CAPABILITIES'));
  const wiring = ao.slice(ao.indexOf('const PRODUCTION_CAPABILITIES'), ao.indexOf('export function executeOneVmSmokeAsync('));
  assert.ok(!/ForTests|testing\/|TEST/.test(wiring));
});

// --- Stage 2B WP6-1c (N-P1-11): runtime construction authority of the two transport classes -------------------------
type Ctor = new (...args: unknown[]) => object;
const AsyncCtor = AsyncRealLimaTransport as unknown as Ctor;
const SyncCtor = RealLimaTransport as unknown as Ctor;
const ASYNC_REFUSED = /async_real_lima_transport_constructed_outside_factory/;
const SYNC_REFUSED = /real_lima_transport_constructed_outside_factory/;
const countingAdapter = () => {
  const a = { calls: 0, run: (..._args: unknown[]) => { a.calls += 1; return {}; } };
  return a;
};
const AUTHORIZED_LOOKING = Object.freeze({ decision: 'AUTHORIZED', decisionId: 'forged' });

// Every way to reach the constructors without the module-private token.
function directConstructions(adapter: object = countingAdapter()) {
  const forged = [undefined, null, Symbol('async-real-lima-transport'), Symbol('real-lima-transport'), Symbol.for('async-real-lima-transport'), Symbol.for('real-lima-transport'), Symbol(), 'CONSTRUCT', {}];
  const out: { name: string; run: () => unknown; rule: RegExp }[] = [];
  for (const token of forged) {
    out.push({ name: `async REAL_GATED, token ${String(token)}`, run: () => new AsyncCtor(token, adapter, CONTEXT, AUTHORIZED_LOOKING, 'REAL_GATED'), rule: ASYNC_REFUSED });
    out.push({ name: `async REAL_WITH_TEST_ADAPTER, token ${String(token)}`, run: () => new AsyncCtor(token, adapter, CONTEXT, undefined, 'REAL_WITH_TEST_ADAPTER'), rule: ASYNC_REFUSED });
    out.push({ name: `sync REAL_WITH_TEST_ADAPTER, token ${String(token)}`, run: () => new SyncCtor(token, adapter, CONTEXT, 'REAL_WITH_TEST_ADAPTER'), rule: SYNC_REFUSED });
  }
  // The pre-WP6-1c argument order (no token at all), no arguments, Reflect.construct and a subclass.
  out.push({ name: 'async, old argument order', run: () => new AsyncCtor(adapter, CONTEXT, AUTHORIZED_LOOKING, 'REAL_GATED'), rule: ASYNC_REFUSED });
  out.push({ name: 'sync, old argument order', run: () => new SyncCtor(adapter, CONTEXT, 'REAL_WITH_TEST_ADAPTER'), rule: SYNC_REFUSED });
  out.push({ name: 'async, no arguments', run: () => new AsyncCtor(), rule: ASYNC_REFUSED });
  out.push({ name: 'sync, no arguments', run: () => new SyncCtor(), rule: SYNC_REFUSED });
  out.push({ name: 'async, Reflect.construct', run: () => Reflect.construct(AsyncCtor, [Symbol(), adapter, CONTEXT, AUTHORIZED_LOOKING, 'REAL_GATED']), rule: ASYNC_REFUSED });
  out.push({ name: 'sync, Reflect.construct with another new.target', run: () => Reflect.construct(SyncCtor, [Symbol(), adapter, CONTEXT, 'REAL_WITH_TEST_ADAPTER'], class {}), rule: SYNC_REFUSED });
  out.push({ name: 'async, subclass', run: () => new (class extends AsyncCtor { constructor() { super(Symbol(), adapter, CONTEXT, AUTHORIZED_LOOKING, 'REAL_GATED'); } })(), rule: ASYNC_REFUSED });
  out.push({ name: 'sync, subclass', run: () => new (class extends SyncCtor { constructor() { super(Symbol(), adapter, CONTEXT, 'REAL_WITH_TEST_ADAPTER'); } })(), rule: SYNC_REFUSED });
  return out;
}

test('T20 direct construction without the module-private token throws for every token, authority and route; no adapter is touched', () => {
  const adapter = countingAdapter();
  recordTestProcessAdapter(adapter); // even a registered test adapter does not open the constructor
  const attempts = directConstructions(adapter);
  assert.ok(attempts.length >= 30);
  for (const a of attempts) {
    let made: unknown;
    assert.throws(() => { made = a.run(); }, a.rule, a.name);
    assert.equal(made, undefined, a.name);
  }
  assert.equal(adapter.calls, 0, 'no refused construction invokes the adapter');
});

test('T21 the token cannot be read or derived from the classes, their prototypes or a legitimately built instance', () => {
  const asyncReal = asyncRealTransportWithFakeAdapterForTests(fakeAdapter(), CONTEXT);
  const syncReal = realTransportWithFakeAdapterForTests(syncFakeAdapter(), CONTEXT);
  for (const [name, v] of [['AsyncRealLimaTransport', AsyncRealLimaTransport], ['AsyncRealLimaTransport.prototype', AsyncRealLimaTransport.prototype], ['RealLimaTransport', RealLimaTransport],
    ['RealLimaTransport.prototype', RealLimaTransport.prototype], ['async instance', asyncReal], ['sync instance', syncReal]] as const) {
    assert.deepEqual(Object.getOwnPropertySymbols(v), [], `${name} carries a symbol`);
    // Data values only (descriptors): reading accessors on a prototype would throw on the private fields.
    for (const key of Reflect.ownKeys(v)) assert.notEqual(typeof Object.getOwnPropertyDescriptor(v, key)?.value, 'symbol', `${name}.${String(key)}`);
  }
  // The token is a module-private Symbol(), not a registered Symbol.for key, and is never exported.
  for (const file of ['async-process-transport.ts', 'process-transport.ts']) {
    const text = source(file);
    assert.equal((text.match(/const CONSTRUCT = Symbol\('/g) ?? []).length, 1, file);
    assert.ok(!/export\s+(const|\{[^}]*)\s*CONSTRUCT/.test(text) && !text.includes('Symbol.for('), file);
    // The check is the constructor's first statement, before any field assignment of the body.
    const ctor = text.slice(text.indexOf('  private constructor(token: symbol,'));
    const body = ctor.slice(ctor.indexOf('{') + 1, ctor.indexOf('\n  }\n'));
    assert.match(body.trim().split('\n')[0]!, /^if \(token !== CONSTRUCT\) throw new Error\('(async_)?real_lima_transport_constructed_outside_factory'\);$/, file);
    // Only the reviewed factories construct (one `new <Class>(CONSTRUCT,` per factory).
  }
  // HD-0031-A1 section 3: exactly three construction sites, each inside exactly its named factory with exactly its authority:
  // the two existing ones unchanged, the third fromReferenceProbePermit with REAL_GATED_PROBE only. A fourth site, another
  // factory name or another authority at any site is refused.
  const apt = source('async-process-transport.ts');
  const sites = [...apt.matchAll(/new AsyncRealLimaTransport\(CONSTRUCT, ([^)]*)\)/g)].map((m) => ({ args: m[1]!, at: m.index! }));
  assert.equal(sites.length, 3);
  const factoryOf = (at: number) => [...apt.slice(0, at).matchAll(/\n {2}static ([A-Za-z]+)\(/g)].at(-1)?.[1];
  assert.deepEqual(sites.map((x) => [factoryOf(x.at), x.args]), [
    ['fromExecutionDecision', "adapter, context, decision, 'REAL_GATED'"],
    ['withTestAdapter', "adapter, context, undefined, 'REAL_WITH_TEST_ADAPTER'"],
    ['fromReferenceProbePermit', "adapter, context, permit, 'REAL_GATED_PROBE'"],
  ]);
  // The two existing factories keep their exact guards.
  assert.ok(apt.includes("if (!REAL_EXECUTION_ENABLED || !isExecutionDecisionAuthorized(decision) || !isApprovedProcessAdapter(adapter)) throw new Error('real_transport_not_authorized');"));
  assert.ok(apt.includes("if (!isTestProcessAdapter(adapter)) throw new Error('process_adapter_not_registered_for_tests');"));
  // The probe factory: the switch, an issued PRODUCTION permit, an approved adapter, no transport bound yet; it binds the
  // transport to the permit once. Its authority never reads as REAL_GATED or as a TEST authority.
  const probe = apt.slice(apt.indexOf('  static fromReferenceProbePermit('), apt.indexOf('\n  }\n', apt.indexOf('  static fromReferenceProbePermit(')));
  for (const s of ['referenceProbeProductionChainRule({ enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, permit,', "isApprovedProcessAdapter(adapter) ? undefined : 'adapter_not_approved'",
    "facts?.bound.transport === true ? 'permit_transport_already_bound' : undefined", "if (rule !== undefined) throw new Error('real_transport_not_authorized');",
    "if (bindReferenceProbePermit(permit, 'transport', transport, 'PRODUCTION') !== undefined) throw new Error('real_transport_not_authorized');"])
    assert.ok(probe.includes(s), s);
  assert.ok(apt.includes("return a === 'REAL_GATED_PROBE' ? undefined : a;"));
  assert.equal(REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, false);
  // With the switch false the probe factory refuses everything: no permit, a forged, copied or proxied permit, a TEST
  // permit, a test adapter, and a PRODUCTION permit recorded directly (the gate never records one in this scope).
  const id = { probeRunId: 'rp-x-0001', executionTrialIndex: 0 as const, executionResourceId: 'rp-x-0001-trial-0', executionVmName: 'prc-0000000000000000', stagingTrialId: 'rp-x-0001-trial-0' };
  const binding = { runId: 'rp-x-0001', store: {}, backend: {}, clock: {}, cancellation: {}, authorizationDigest: `sha256:${'1'.repeat(64)}`, executionBindingDigest: `sha256:${'2'.repeat(64)}`,
    transferPlanDigest: `sha256:${'3'.repeat(64)}`, probeAdmissionDigest: `sha256:${'4'.repeat(64)}`, executionIdentity: id };
  const prod = recordReferenceProbePermit('PRODUCTION', binding)!;
  const testPermit = recordReferenceProbePermit('TEST', binding)!;
  const registered = fakeAdapter();
  recordTestProcessAdapter(registered);
  for (const [name, permit] of [['none', undefined], ['forged', { referenceProbePermit: 'PRODUCTION' }], ['copy', { ...prod }], ['Proxy', new Proxy(prod, {})], ['TEST', testPermit], ['PRODUCTION', prod]] as const)
    for (const adapter of [fakeAdapter(), registered])
      assert.throws(() => AsyncRealLimaTransport.fromReferenceProbePermit(adapter, CONTEXT, permit), /real_transport_not_authorized/, name);
  // The existing factories never produce a REAL_GATED_PROBE transport.
  assert.equal(AsyncRealLimaTransport.isReferenceProbeTransport(AsyncRealLimaTransport.withTestAdapter(registered, CONTEXT)), false);
  assert.throws(() => AsyncRealLimaTransport.fromExecutionDecision(registered, CONTEXT, AUTHORIZED_LOOKING), /real_transport_not_authorized/);
  assert.equal((source('process-transport.ts').match(/new RealLimaTransport\(CONSTRUCT, /g) ?? []).length, 1);
});

test('T22 the reviewed factories keep their checks: the test factory works with a registered adapter only, the production factory refuses, nothing runs', () => {
  const registered = countingAdapter();
  recordTestProcessAdapter(registered);
  const asyncOk = AsyncRealLimaTransport.withTestAdapter(registered as never, CONTEXT);
  const syncOk = RealLimaTransport.withTestAdapter(registered, CONTEXT);
  assert.equal(transportAuthorityOf(asyncOk), 'REAL_WITH_TEST_ADAPTER');
  assert.equal(transportAuthorityOf(syncOk), 'REAL_WITH_TEST_ADAPTER');
  const unregistered = countingAdapter();
  assert.throws(() => AsyncRealLimaTransport.withTestAdapter(unregistered as never, CONTEXT), /process_adapter_not_registered_for_tests/);
  assert.throws(() => RealLimaTransport.withTestAdapter(unregistered, CONTEXT), /process_adapter_not_registered_for_tests/);
  for (const adapter of [registered, unregistered])
    for (const decision of [undefined, AUTHORIZED_LOOKING])
      assert.throws(() => AsyncRealLimaTransport.fromExecutionDecision(adapter as never, CONTEXT, decision), /^Error: real_transport_not_authorized$/);
  assert.throws(() => RealLimaTransport.fromExecutionDecision(registered, CONTEXT, AUTHORIZED_LOOKING), /sync_transport_retired/);
  assert.equal(REAL_EXECUTION_ENABLED, false);
  assert.equal(LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, false);
  assert.equal(registered.calls + unregistered.calls, 0, 'no factory path invokes the adapter');
});

test('T23 the backend refuses every look-alike transport at construction; the real test-factory instance is accepted, nothing runs', () => {
  const opts = (transport: unknown) => ({ transport, context: CONTEXT, repositoryRoot: '/r', configDir: '/c', imagePath: '/i.img', configWriter: new FakeConfigWriter(), guest: NO_GUEST_AGENT, ledger: new MemoryLedgerStore(), clock: new FakeClock(), hostChecks: PASSING_HOST_CHECKS });
  const adapter = countingAdapter();
  const { candidates } = lookAlikes();
  for (const [name, t] of candidates) {
    assert.throws(() => new AsyncLimaBackend(opts(t) as never), (e: unknown) => e instanceof LimaBackendRefused && e.rule === 'transport_not_authorized', `async ${name}`);
    assert.throws(() => new LimaBackend(opts(t) as never), (e: unknown) => e instanceof LimaBackendRefused && e.rule === 'transport_not_authorized', `sync ${name}`);
  }
  recordTestProcessAdapter(adapter);
  assert.ok(new AsyncLimaBackend(opts(AsyncRealLimaTransport.withTestAdapter(adapter as never, CONTEXT)) as never));
  // The REAL_GATED value stays refused by the backend decision (no REAL_GATED object can be built any more).
  assert.equal(backendTransportRule('REAL_GATED'), 'real_transport_not_authorized');
  assert.equal(adapter.calls, 0);
});
