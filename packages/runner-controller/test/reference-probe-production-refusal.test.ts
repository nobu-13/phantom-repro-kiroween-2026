// HD-0031 WP-C C5 + C6: every production path of the Reference Probe is refused in this scope. The switches stay false;
// the production issuers (scope, guest, transport, staging, orchestrator capabilities) refuse a TEST permit, a forged or
// copied permit, a Proxy and every TEST part; the pure rules behind them show that, even with the switch, each other
// condition is required on its own. Nothing is executed; only an isolated tmp directory is created.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AsyncRealLimaTransport, referenceProbeTransferRule } from '../src/async-process-transport.ts';
import { REAL_EXECUTION_ENABLED } from '../src/execution-gate.ts';
import { REFERENCE_PROBE_OPERATION_ENABLED } from '../src/reference-probe-authorization.ts';
import { productionReferenceProbeGateCapabilities } from '../src/reference-probe-gate.ts';
import { executeReferenceProbe, issueTestReferenceProbeOrchestratorCapabilities, runReferenceProbeCore } from '../src/reference-probe-orchestrator.ts';
import {
  REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED,
  bindReferenceProbePermit,
  recordReferenceProbePermit,
  referenceProbePermitFacts,
  referenceProbeProductionChainRule,
} from '../src/reference-probe-permit.ts';
import { PRODUCTION_STAGING_WRITE_AUTHORIZED, ReferenceProbeStagingRefused, ReferenceProbeStagingWriter, STAGING_ROOT_TEST_DIR_PREFIX, auditReferenceProbeStaging } from '../src/reference-probe-staging-writer.ts';
import { issueProductionSteppedGuest, steppedGuestOrigin } from '../src/stepped-guest-agent.ts';
import { bindTransferScope, issueProductionTransferScope, referenceProbeScopeIssueRule, transferScopeOrigin, type TransferScopeInput } from '../src/transfer-scope.ts';
import { referenceProbeCapabilitiesForTests } from '../src/testing/reference-probe-orchestrator-for-tests.ts';
import { issueSteppedGuestForTests } from '../src/testing/stepped-guest-for-tests.ts';
import { issueTransferScopeForTests } from '../src/testing/transfer-scope-for-tests.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { fixture } from './support/reference-probe-c3c4-fixtures.ts';
import { FakeAsyncPrimitive, VirtualWorld } from './support/async-fakes.ts';
import { SupervisedAsyncProcessAdapter } from '../src/async-process-supervisor.ts';
import { REPO, harness } from './support/reference-probe-c5c6-fixtures.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';

const F = fixture();
const ID = F.execution.record.execution;
const T = F.execution.transferContext;
const SCOPE_INPUT: TransferScopeInput = Object.freeze({
  lima: T.lima, stagingRoot: T.stagingRoot, timeoutsMs: { 'copy-in': T.timeoutsMs['copy-in'], agent: T.timeoutsMs.agent }, probeRunId: ID.probeRunId,
  limits: { trialWallMs: F.execution.record.limits.trialWallMs, graceMs: F.execution.record.limits.graceMs },
});
const binding = (over: Record<string, unknown> = {}) => ({
  runId: ID.probeRunId, store: {}, backend: {}, clock: {}, cancellation: {}, authorizationDigest: `sha256:${'1'.repeat(64)}`, executionBindingDigest: F.execution.executionBindingDigest,
  transferPlanDigest: F.execution.record.transfer.transferPlanDigest, probeAdmissionDigest: `sha256:${'4'.repeat(64)}`, executionIdentity: { ...ID }, ...over,
});
const productionPermit = (over: Record<string, unknown> = {}) => recordReferenceProbePermit('PRODUCTION', binding(over) as never)!;
const testPermit = () => recordReferenceProbePermit('TEST', binding() as never)!;
const looksAlike = (p: object) => [undefined, null, {}, { ...p }, Object.create(p), new Proxy(p, {}), { referenceProbePermit: 'PRODUCTION' }];

test('the production switches stay false', () => {
  assert.equal(REFERENCE_PROBE_OPERATION_ENABLED, false);
  assert.equal(REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, false);
  assert.equal(PRODUCTION_STAGING_WRITE_AUTHORIZED, false);
  assert.equal(REAL_EXECUTION_ENABLED, false);
  assert.equal(productionReferenceProbeGateCapabilities().anchors.length, 0, 'no trust anchor');
});

test('the production Transfer Scope issuer refuses everything while the switch is false; its pure rule needs the exact identity and Transfer Plan Digest', () => {
  const prod = productionPermit();
  for (const permit of [prod, testPermit(), ...looksAlike(prod)]) {
    const r = issueProductionTransferScope(SCOPE_INPUT, permit);
    assert.deepEqual(r, { ok: false, rule: 'probe_transport_authority_not_enabled' });
  }
  assert.equal(referenceProbePermitFacts(prod)!.bound.scope, false, 'a refused issue binds nothing');
  // The pure rule (what would decide once the switch were true).
  const facts = referenceProbePermitFacts(prod)!;
  assert.equal(referenceProbeScopeIssueRule(SCOPE_INPUT, facts), undefined);
  assert.equal(referenceProbeScopeIssueRule(SCOPE_INPUT, undefined), 'production_permit_required');
  assert.equal(referenceProbeScopeIssueRule({ ...SCOPE_INPUT, probeRunId: 'rp-ctl-plain-0002' }, facts), 'execution_identity_mismatch');
  assert.equal(referenceProbeScopeIssueRule(SCOPE_INPUT, referenceProbePermitFacts(productionPermit({ transferPlanDigest: `sha256:${'3'.repeat(64)}` }))), 'transfer_plan_digest_mismatch');
  assert.equal(referenceProbeScopeIssueRule({ ...SCOPE_INPUT, timeoutsMs: { 'copy-in': SCOPE_INPUT.timeoutsMs['copy-in'] + 1, agent: SCOPE_INPUT.timeoutsMs.agent } }, facts), 'transfer_plan_digest_mismatch');
  const bound = productionPermit();
  assert.equal(bindReferenceProbePermit(bound, 'scope', {}, 'PRODUCTION'), undefined);
  assert.equal(referenceProbeScopeIssueRule(SCOPE_INPUT, referenceProbePermitFacts(bound)), 'permit_scope_already_bound');
});

test('the production chain rule: the switch first, then an issued PRODUCTION permit (never TEST, a copy or a Proxy), then the step facts', () => {
  const prod = productionPermit();
  assert.equal(referenceProbeProductionChainRule({ enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, permit: prod, facts: [] }), 'probe_transport_authority_not_enabled');
  for (const permit of [testPermit(), ...looksAlike(prod)]) assert.equal(referenceProbeProductionChainRule({ enabled: true, permit, facts: [] }), 'production_permit_required');
  assert.equal(referenceProbeProductionChainRule({ enabled: true, permit: prod, facts: [undefined, 'step_fact'] }), 'step_fact');
  assert.equal(referenceProbeProductionChainRule({ enabled: true, permit: prod, facts: [undefined] }), undefined);
});

test('the production stepped guest issuer refuses a TEST scope, an unbound scope and any permit while the switch is false', () => {
  const testScope = (issueTransferScopeForTests(SCOPE_INPUT) as { ok: true; scope: object }).scope;
  assert.equal(transferScopeOrigin(testScope), 'TEST');
  const prod = productionPermit();
  const impl = { *runTarget() { return { targetPreExecRecorded: true, stoppedBy: 'NONE' as const }; } } as never;
  for (const permit of [prod, testPermit(), ...looksAlike(prod)]) {
    for (const scope of [testScope, {}, undefined]) assert.deepEqual(issueProductionSteppedGuest(scope, impl, permit), { ok: false, rule: 'probe_transport_authority_not_enabled' });
  }
  assert.equal(referenceProbePermitFacts(prod)!.bound.guest, false);
  // The TEST guest issuer still issues only TEST guests.
  const g = issueSteppedGuestForTests(testScope, impl);
  if (g.ok) assert.equal(steppedGuestOrigin(g.guest), 'TEST');
});

test('the REAL_GATED_PROBE transport factory refuses every permit and adapter; REAL_GATED and TEST transports are never probe transports', () => {
  const world = new VirtualWorld();
  const testTransport = asyncRealTransportWithFakeAdapterForTests(new SupervisedAsyncProcessAdapter(new FakeAsyncPrimitive(world), world), T.lima);
  const prod = productionPermit();
  for (const permit of [prod, testPermit(), ...looksAlike(prod)]) {
    assert.throws(() => AsyncRealLimaTransport.fromReferenceProbePermit({} as never, T.lima, permit), /real_transport_not_authorized/);
  }
  assert.equal(referenceProbePermitFacts(prod)!.bound.transport, false);
  assert.throws(() => AsyncRealLimaTransport.fromExecutionDecision({} as never, T.lima, prod), /real_transport_not_authorized/);
  assert.equal(AsyncRealLimaTransport.isReferenceProbeTransport(testTransport), false);
  assert.equal(AsyncRealLimaTransport.isReferenceProbeTransport({ ...testTransport }), false);
  assert.equal(AsyncRealLimaTransport.isReferenceProbeTransport(new Proxy(testTransport, {})), false);
  // Cross-use: a TEST scope never attaches to a probe transport binding; a TEST transport binds only TEST scopes.
  const testScope = (issueTransferScopeForTests(SCOPE_INPUT) as { ok: true; scope: object }).scope;
  assert.deepEqual(bindTransferScope(testScope, {}, T.lima, 'PRODUCTION'), ['scope_origin_mismatch']);
  assert.equal(referenceProbeTransferRule({ enabled: true, permit: prod, transport: testTransport, scope: testScope, adapterApproved: true }), 'transport_not_bound_to_permit');
  // The production scope issuer cannot create a PRODUCTION scope here, so a PRODUCTION scope cannot reach a TEST transport:
  // the only producer of one refuses, and bindTransferScope compares the scope's own origin with the transport's.
  assert.equal(issueProductionTransferScope(SCOPE_INPUT, prod).ok, false);
});

test('the production staging root is refused before anything is written, also when it carries the test name (HD-0032)', (t) => {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-prod-refusal-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  fs.chmodSync(parent, 0o700);
  const testNamed = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), STAGING_ROOT_TEST_DIR_PREFIX)));
  t.after(() => fs.rmSync(testNamed, { recursive: true, force: true }));
  fs.chmodSync(testNamed, 0o700);
  const refusedProd = (e: unknown) => e instanceof ReferenceProbeStagingRefused && e.rule === 'production_staging_write_not_authorized';
  for (const root of [parent, testNamed]) {
    assert.throws(() => ReferenceProbeStagingWriter.open(root, productionPermit()), refusedProd, root);
    assert.throws(() => auditReferenceProbeStaging(root, 'PRODUCTION'), refusedProd, root);
    assert.deepEqual(fs.readdirSync(root), []);
  }
});

test('the orchestrator: the production entry refuses at PRODUCTION_PRECONDITION; look-alike or re-issued capabilities refuse at CAPABILITIES; the production entry registers nothing', async (t) => {
  const h = harness(t);
  const prod = await executeReferenceProbe(h.request);
  assert.equal(prod.result, 'REFUSED');
  if (prod.result === 'REFUSED') assert.deepEqual([prod.stage, [...prod.rules]], ['PRODUCTION_PRECONDITION', ['operation_not_enabled', 'trust_anchor_absent', 'probe_transport_authority_not_enabled',
    'production_staging_write_not_authorized', 'production_private_ledger_write_not_authorized', 'run_timer_absent']]);
  const caps = referenceProbeCapabilitiesForTests(h.context);
  for (const forged of [{ ...caps }, Object.create(caps), new Proxy(caps, {})]) {
    const r = await runReferenceProbeCore(h.request, forged as never);
    assert.deepEqual(r, { result: 'REFUSED', stage: 'CAPABILITIES', rules: ['orchestrator_capabilities_not_issued'] });
  }
  // Capabilities whose parts are production issuers but issued as TEST still run only the TEST chain: their scope issuer
  // refuses a TEST permit (the TEST permit is not PRODUCTION) and the run stops before any VM.
  const mixed = issueTestReferenceProbeOrchestratorCapabilities({ ...caps, issueScope: (input, permit) => issueProductionTransferScope(input, permit) });
  const r = await h.world.run(runReferenceProbeCore(h.request, mixed));
  assert.equal(r.result, 'REFUSED');
  if (r.result === 'REFUSED') assert.deepEqual([r.stage, r.rules], ['SCOPE', ['probe_transport_authority_not_enabled']]);
  assert.equal(h.primitive.specs.filter((s) => s.args[0] === 'create').length, 0);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  // The mixed run consumed its nonce durably before the refusal at SCOPE and was closed without a ledger record; the
  // production entry registered nothing. The consumed nonce is never reusable.
  assert.deepEqual(reg.runs().map((x) => [x.runId, x.closed]), [[ID.probeRunId, { finalState: 'cleaned', ledgerDigest: 'NO_LEDGER_RECORDS' }]]);
  assert.equal(reg.consumedNonces().size, 1);
  assert.deepEqual(reg.audit(), []);
});
