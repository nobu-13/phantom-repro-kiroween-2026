// HD-0034 WP-D2: the Execution Harness core (reference-probe-execution-harness.ts). Dynamic tests over fakes only: the
// TEST orchestrator wiring, a VirtualWorld virtual clock, a FAKE process primitive, fresh registry / staging test roots of
// the existing harness fixture (mkdtemp under the OS tmpdir, removed after the test), a fake read-only fact port
// (registry / staging facts read with lstat; the evidence, VM config and Lima home roots are synthetic declared facts:
// never created, never read, never written).
// Nothing starts a program, nothing uses the network; every result is SYNTHETIC_PIPELINE, never a production result.
// The Ed25519 key that signs the TEST envelope is the existing fixture's in-memory test key (never stored, never a
// trust anchor of the product).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { LEDGER_FILE_NAME } from '../src/ledger-store.ts';
import { OWNERSHIP_JOURNAL_FILE_NAME } from '../src/ownership-journal.ts';
import { referenceProbeAuthorizationV2EnvelopeBytes } from '../src/reference-probe-authorization-v2.ts';
import { bindReferenceProbeExecution, type ReferenceProbeExecutionBindingResult } from '../src/reference-probe-execution-binding.ts';
import {
  REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED,
  executeReferenceProbeHarness,
  runReferenceProbeHarnessCore,
  type ReferenceProbeHarnessPorts,
  type ReferenceProbeHarnessRequest,
} from '../src/reference-probe-execution-harness.ts';
import { issueTestReferenceProbeOrchestratorCapabilities, runReferenceProbeCore, type ReferenceProbeRunRequest } from '../src/reference-probe-orchestrator.ts';
import type { RootFact } from '../src/reference-probe-production-config.ts';
import { REGISTRY_FILE_NAME } from '../src/run-registry.ts';
import { countingHarnessPortsForTests, fakeConfigFactPortForTests, issueReferenceProbeHarnessPortsForTests } from '../src/testing/reference-probe-readiness-for-tests.ts';
import { referenceProbeCapabilitiesForTests, runReferenceProbeForTests } from '../src/testing/reference-probe-orchestrator-for-tests.ts';
import { CONTEXT } from './support/lima-fakes.ts';
import { OBSERVATION, T0, TIMEOUTS, envelopeOf, executionInput, guestAnswers, isTransfer, payloadOf, stepNameOf, type GuestAnswerOptions } from './support/reference-probe-c3c4-fixtures.ts';
import { PROBE_RUN_ID, REPO, harness } from './support/reference-probe-c5c6-fixtures.ts';

const TMP = fs.realpathSync(os.tmpdir());
const UID = os.userInfo().uid;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const POLICY_SHA256 = sha(fs.readFileSync(path.join(REPO, 'prep-policy.json')));
const GOLDEN = `sha256:${sha(fs.readFileSync(path.join(REPO, 'packages/runner-controller/test/fixtures/case-intake/real-oss/strip-final-newline/evidence.json')))}`;
const HUMAN_GATE = `sha256:${sha(fs.readFileSync(path.join(REPO, 'packages/runner-controller/src/resource-invariant.ts')))}`;
let seq = 0;

function realFact(p: string): RootFact {
  const st = fs.lstatSync(p);
  const parts = p.split('/').filter(Boolean);
  const ancestors = parts.slice(0, -1).map((_, i) => `/${parts.slice(0, i + 1).join('/')}`);
  return { kind: st.isSymbolicLink() ? 'SYMLINK' : st.isDirectory() ? 'DIRECTORY' : 'FILE', realPath: fs.realpathSync(p), ownerUid: st.uid, mode: st.mode, ancestorHasLink: ancestors.some((a) => fs.lstatSync(a).isSymbolicLink()) };
}
const synthetic = (p: string): RootFact => ({ kind: 'DIRECTORY', realPath: p, ownerUid: UID, mode: 0o40700, ancestorHasLink: false });

// One synthetic readiness run: the existing probe harness with a Lima context whose LIMA_HOME is a synthetic test root.
function readiness(t: TestContext, o: { answers?: GuestAnswerOptions } = {}) {
  const h = harness(t);
  seq += 1;
  const tag = `${process.pid}-${seq}`;
  const ctx = { ...CONTEXT, limaHome: `/private/tmp/phantom-rc-lima-home-${tag}` };
  const configDir = `/private/tmp/phantom-rc-vm-config-root-${tag}`;
  const evidenceRoot = `${TMP}/phantom-rc-evidence-root-${tag}`;
  const input = executionInput({ probeRunId: PROBE_RUN_ID, transfer: { lima: ctx, stagingRoot: path.join(h.stagingRoot, PROBE_RUN_ID), timeoutsMs: TIMEOUTS } }, h.fixture.plan);
  const execution = bindReferenceProbeExecution(input) as Extract<ReferenceProbeExecutionBindingResult, { ok: true }>;
  assert.ok(execution.ok);
  const fixture = { ...h.fixture, input, execution };
  const answers = guestAnswers(execution, o.answers);
  h.primitive.behaviour = (spec) => (isTransfer(spec) ? answers(spec) : undefined);
  const envelope = (over: Record<string, unknown> = {}) => referenceProbeAuthorizationV2EnvelopeBytes(envelopeOf(h.key, payloadOf(fixture, h.key, over)))!;
  const run: ReferenceProbeRunRequest = { ...h.request, envelopeBytes: envelope(), executionInput: input, limaContext: ctx, configDir };
  const facts: Record<string, RootFact> = { [h.registryRoot]: realFact(h.registryRoot), [h.stagingRoot]: realFact(h.stagingRoot), [evidenceRoot]: synthetic(evidenceRoot), [configDir]: synthetic(configDir), [ctx.limaHome]: synthetic(ctx.limaHome) };
  const runDir = path.join(h.registryRoot, 'runs', PROBE_RUN_ID);
  const read = (role: 'registry' | 'ledger' | 'journal', file: string) => (fs.existsSync(file) ? { role, bytes: new Uint8Array(fs.readFileSync(file)) } : { role, failure: 'MISSING' as const });
  let specsAtReturn = 0;
  const basePorts = (over: Partial<ReferenceProbeHarnessPorts> = {}): ReferenceProbeHarnessPorts => ({
    ...over,
    // Every execution (also an overriding one) records how many commands the FAKE primitive had seen when it returned.
    execute: async (req) => {
      const r = await (over.execute ?? ((q: ReferenceProbeRunRequest) => runReferenceProbeForTests(q, h.context)))(req);
      specsAtReturn = h.primitive.specs.length;
      return r;
    },
    precondition: () => [],
    configFacts: fakeConfigFactPortForTests({ uid: UID, tmpRoot: TMP, facts }).port,
    policy: () => ({ policySha256: POLICY_SHA256 }),
    syntheticArchiveSha256: h.context.syntheticRuntimeArchiveSha256,
    shasumsText: () => undefined,
    anchors: () => h.context.anchors,
    referenceEpochMs: () => T0,
    watchdog: { heartbeatTimeoutMs: 30_000, marginMs: 5_000 },
    environment: () => ({ headSha: OBSERVATION.headSha, hostOs: 'darwin', hostArch: 'arm64', nodeVersionDigest: null, limaVersionDigest: null, hostClockSource: 'VIRTUAL_TEST_CLOCK', clockUncertaintyMs: 0 }),
    artifact: (role) => read(role, role === 'registry' ? path.join(h.registryRoot, REGISTRY_FILE_NAME) : path.join(runDir, role === 'ledger' ? LEDGER_FILE_NAME : OWNERSHIP_JOURNAL_FILE_NAME)),
    commandsAfterSeal: () => h.primitive.specs.length - specsAtReturn,
    timing: () => ({ startedMonotonicMs: 0, endedMonotonicMs: h.world.now(), softAtMs: null, hardAtMs: null }),
    ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'execute')),
  });
  const request = (over: Partial<ReferenceProbeRunRequest> = {}): ReferenceProbeHarnessRequest => ({
    run: { ...run, ...over }, evidenceRoot, expected: { headSha: OBSERVATION.headSha, goldenDigest: GOLDEN, humanGateDigest: HUMAN_GATE }, observed: { goldenDigest: GOLDEN, humanGateDigest: HUMAN_GATE },
  });
  const registryBytes = () => fs.readFileSync(path.join(h.registryRoot, REGISTRY_FILE_NAME));
  return { h, ctx, fixture, envelope, run, request, basePorts, registryBytes, evidenceRoot, configDir };
}

test('D2 production: executeReferenceProbeHarness is REFUSED at PRODUCTION_PRECONDITION before anything; no registry byte changes, no manifest', async (t) => {
  const x = readiness(t);
  const before = x.registryBytes();
  const listing = fs.readdirSync(x.h.registryRoot).sort();
  const r = await executeReferenceProbeHarness(x.request());
  assert.equal(r.origin, 'PRODUCTION');
  assert.equal(r.stage, 'PREFLIGHT_REFUSED');
  assert.equal(r.executeCalls, 0);
  assert.deepEqual(r.preflight.map((p) => [p.step, p.status]), [['HARNESS_PORTS', 'PASS'], ['PRODUCTION_PRECONDITION', 'REFUSED']]);
  assert.deepEqual(r.preflight[1]!.rules, ['operation_not_enabled', 'trust_anchor_absent', 'probe_transport_authority_not_enabled', 'production_staging_write_not_authorized',
    'production_private_ledger_write_not_authorized', 'run_timer_absent', 'harness_execution_not_granted']);
  assert.equal(r.manifest, undefined);
  assert.equal(r.audit, undefined);
  assert.equal(r.executionPermission, 'NOT_GRANTED');
  assert.equal(r.humanFinalReview, 'PENDING');
  assert.deepEqual(x.registryBytes(), before);
  assert.deepEqual(fs.readdirSync(x.h.registryRoot).sort(), listing);
  assert.equal(x.h.primitive.specs.length, 0);
  assert.equal(REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED, false);
});

test('D2 ports: unissued ports, a copy of issued TEST ports and a look-alike of the production ports are refused at HARNESS_PORTS and no port is called', async (t) => {
  const x = readiness(t);
  const { ports, calls } = countingHarnessPortsForTests(x.basePorts());
  const issued = issueReferenceProbeHarnessPortsForTests(ports);
  for (const p of [ports, { ...issued }, Object.freeze({ ...issued }), Object.create(issued)]) {
    const r = await runReferenceProbeHarnessCore(x.request(), p as ReferenceProbeHarnessPorts);
    assert.equal(r.origin, undefined);
    assert.deepEqual(r.preflight.map((s) => [s.step, s.status, s.rules]), [['HARNESS_PORTS', 'REFUSED', ['harness_ports_not_issued']]]);
  }
  assert.deepEqual(calls, {});
  assert.equal(x.h.primitive.specs.length, 0);
});

test('D2 preflight: each refusal stops the harness at its step; the execution, the collection and every later port are never called; nothing is written', async (t) => {
  const cases: [string, (x: ReturnType<typeof readiness>) => { ports?: Partial<ReferenceProbeHarnessPorts>; run?: Partial<ReferenceProbeRunRequest>; evidenceRoot?: string }, string, string][] = [
    ['policy', () => ({ ports: { policy: () => undefined } }), 'POLICY', 'policy_fact_unavailable'],
    ['policy digest', () => ({ ports: { policy: () => ({ policySha256: 'nope' }) } }), 'POLICY', 'policy_fact_unavailable'],
    ['two trials', (x) => ({ run: { envelopeBytes: x.envelope({ limits: { ...(payloadOf(x.fixture, x.h.key).limits as object), maxTrials: 2 } }) } }), 'AUTHORIZATION_SCOPE', 'not_one_trial_one_vm'],
    ['other slot', (x) => ({ run: { envelopeBytes: x.envelope({ draft: { ...(payloadOf(x.fixture, x.h.key).draft as object), scenarioId: 'ctl-other' } }) } }), 'AUTHORIZATION_SCOPE', 'slot_not_r1_ctl_plain_trial_1'],
    ['unreadable envelope', () => ({ run: { envelopeBytes: new TextEncoder().encode('{}\n') } }), 'AUTHORIZATION_SCOPE', 'authorization_envelope_unreadable'],
    ['lima context', (x) => ({ run: { limaContext: { ...x.ctx, limaHome: '/private/tmp/phantom-rc-lima-home-other' } } }), 'AUTHORIZATION_SCOPE', 'lima_context_not_bound_transfer_context'],
    ['roots', () => ({ ports: { configFacts: fakeConfigFactPortForTests({ uid: UID, tmpRoot: TMP, facts: {} }).port } }), 'ROOTS', 'registry:root_fact_unavailable'],
    ['evidence root in repo', () => ({ evidenceRoot: path.join(REPO, 'docs/evidence/wp-d') }), 'ROOTS', 'evidence:test_origin_requires_test_root'],
    ['archive', () => ({ ports: { syntheticArchiveSha256: 'c'.repeat(64) } }), 'RUNTIME_ARCHIVE', 'synthetic_archive_digest_mismatch'],
    ['anchor absent', () => ({ ports: { anchors: () => [] } }), 'TRUST_ANCHOR', 'trust_anchor_absent'],
    ['anchor expired', () => ({ ports: { referenceEpochMs: () => T0 + 7 * 24 * 60 * 60 * 1000 } }), 'TRUST_ANCHOR', 'anchor:anchor_expired_at_reference_time'],
    ['watchdog', () => ({ ports: { watchdog: undefined } }), 'WATCHDOG', 'external_watchdog_not_configured'],
  ];
  for (const [name, make, step, rule] of cases) {
    const x = readiness(t);
    const before = x.registryBytes();
    const c = make(x);
    const { ports, calls } = countingHarnessPortsForTests(x.basePorts(c.ports));
    const req = x.request(c.run);
    const r = await runReferenceProbeHarnessCore(c.evidenceRoot === undefined ? req : { ...req, evidenceRoot: c.evidenceRoot }, issueReferenceProbeHarnessPortsForTests(ports));
    assert.equal(r.stage, 'PREFLIGHT_REFUSED', name);
    const last = r.preflight[r.preflight.length - 1]!;
    assert.equal(last.step, step, name);
    assert.equal(last.status, 'REFUSED', name);
    assert.ok(last.rules.includes(rule), `${name}: ${JSON.stringify(last.rules)}`);
    assert.equal(r.executeCalls, 0, name);
    for (const port of ['execute', 'artifact', 'environment', 'commandsAfterSeal', 'timing']) assert.equal(calls[port], undefined, `${name}: ${port}`);
    assert.equal(r.manifest, undefined, name);
    assert.deepEqual(x.registryBytes(), before, name);
    assert.equal(x.h.primitive.specs.length, 0, name);
    assert.ok(!fs.existsSync(path.join(x.h.registryRoot, 'runs', PROBE_RUN_ID)), name);
  }
});

// HD-0036-A3: the harness passes the request's Lima path as a REQUEST_DECLARED expectation; it matches the journal, but a
// request-declared path is no provenance, so the audit is NOT_PROVEN for exactly that reason (every other rule PASS).
test('D2 normal TEST trial: one execution, one VM, run closed cleaned, a SYNTHETIC_PIPELINE manifest, and the automated audit NOT_PROVEN only for the request-declared Lima executable provenance (HD-0036-A3)', async (t) => {
  const x = readiness(t);
  const { ports, calls } = countingHarnessPortsForTests(x.basePorts());
  const r = await x.h.world.run(runReferenceProbeHarnessCore(x.request(), issueReferenceProbeHarnessPortsForTests(ports)));
  assert.equal(r.origin, 'TEST');
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(r.executeCalls, 1);
  assert.equal(calls.execute, 1);
  assert.deepEqual(r.preflight.map((p) => [p.step, p.status]), [['HARNESS_PORTS', 'PASS'], ['PRODUCTION_PRECONDITION', 'NOT_APPLICABLE'], ['POLICY', 'PASS'], ['AUTHORIZATION_SCOPE', 'PASS'],
    ['ROOTS', 'PASS'], ['RUNTIME_ARCHIVE', 'PASS'], ['TRUST_ANCHOR', 'PASS'], ['WATCHDOG', 'PASS']]);
  const rep = r.report!;
  assert.ok(rep.result === 'RUN_FINISHED' && 'finalState' in rep.closed && rep.closed.finalState === 'cleaned' && rep.staging === 'REMOVED', JSON.stringify(rep));
  assert.equal(x.h.primitive.specs.filter((s) => s.args[0] === 'create').length, 1, 'exactly one VM');
  const m = r.manifest!;
  assert.ok(m !== undefined, JSON.stringify(r.manifestRules));
  assert.equal(m.evidenceClass, 'SYNTHETIC_PIPELINE');
  assert.equal(m.productMeasuredEvidence, false);
  assert.equal(m.identity.archivePinMode, 'SYNTHETIC_TEST_PIN');
  assert.equal(m.identity.probeRunId, PROBE_RUN_ID);
  assert.equal(m.identity.headSha, OBSERVATION.headSha);
  assert.equal(m.outcome.closed, 'CLOSED');
  assert.equal(m.outcome.finalState, 'cleaned');
  assert.equal(m.outcome.ownership, 'ALL_RESOLVED_PER_JOURNAL');
  assert.equal(m.outcome.fence.state, 'SEALED');
  assert.ok(m.commands.length > 0);
  assert.ok(m.artifacts.every((a) => a.status === 'COLLECTED'), JSON.stringify(m.artifacts));
  assert.match(m.timing.registeredWallEpochMs === null ? '' : String(m.timing.registeredWallEpochMs), /^\d+$/);
  const audit = r.audit!;
  assert.equal(audit.verdict, 'NOT_PROVEN');
  assert.deepEqual(audit.rules.filter((x) => x.verdict !== 'PASS').map((x) => [x.id, x.verdict, x.reasons]), [['A10', 'NOT_PROVEN', ['lima_executable_provenance_request_declared']]]);
  assert.equal(audit.executableProvenance, 'NOT_PROVEN');
  assert.equal(audit.scope, 'SYNTHETIC_PIPELINE_CONSISTENCY');
  assert.equal(audit.measured, false);
  assert.equal(audit.productionAuthenticity, 'NOT_PROVEN');
  assert.equal(audit.realOsProof, 'NOT_PROVEN');
  assert.equal(audit.humanFinalReview, 'PENDING');
  assert.equal(r.humanFinalReview, 'PENDING');
  // No raw nonce, path or VM name in the manifest.
  const text = JSON.stringify(m);
  for (const v of ['0123456789abcdef0123456789abcdef', x.h.registryRoot, x.h.stagingRoot, x.ctx.limaHome, x.fixture.execution.record.execution.executionVmName]) assert.ok(!text.includes(v), v);
});

test('D2 nonce: the same Authorization is refused the second time from the durable registry (nonce consumed there), also with new ports and new TEST capabilities; the audit FAILs the replay', async (t) => {
  const x = readiness(t);
  const first = await x.h.world.run(runReferenceProbeHarnessCore(x.request(), issueReferenceProbeHarnessPortsForTests(x.basePorts())));
  assert.equal(first.report?.result, 'RUN_FINISHED');
  for (let i = 0; i < 2; i += 1) {
    // Fresh issued ports and fresh TEST orchestrator capabilities: no in-memory state is shared with the first run.
    const ports = issueReferenceProbeHarnessPortsForTests(x.basePorts({ execute: (req) => runReferenceProbeCore(req, referenceProbeCapabilitiesForTests(x.h.context)) }));
    const again = await x.h.world.run(runReferenceProbeHarnessCore(x.request(), ports));
    assert.equal(again.executeCalls, 1);
    const rep = again.report!;
    assert.ok(rep.result === 'REFUSED' && rep.stage === 'GATE', JSON.stringify(rep));
    assert.ok(rep.rules.includes('nonce_replayed') && rep.rules.includes('probe_run_id_reused'), JSON.stringify(rep.rules));
    assert.equal(again.audit?.verdict, 'FAIL');
    assert.ok(again.audit!.rules.find((a) => a.id === 'A4')!.reasons.some((s) => s.startsWith('nonce_replay_attempt')));
  }
  assert.equal(x.h.primitive.specs.filter((s) => s.args[0] === 'create').length, 1, 'still exactly one VM');
});

// HD-0035 (P1-1): before f153f8e's fix a throwing execution made the harness reject (no evidence, no audit). The
// fail-closed contract: never retried, recorded as EXECUTION_ERROR, collected, and the audit is never PASS.
test('D2 no retry: a refused execution is not retried, and a throwing execution is not retried either (one call) but ends as EXECUTION_ERROR instead of rejecting', async (t) => {
  const x = readiness(t);
  let n = 0;
  const refusing = issueReferenceProbeHarnessPortsForTests(x.basePorts({ execute: async () => { n += 1; return Object.freeze({ result: 'REFUSED' as const, stage: 'GATE' as const, rules: Object.freeze(['signature_invalid']) }); } }));
  const r = await runReferenceProbeHarnessCore(x.request(), refusing);
  assert.equal(n, 1);
  assert.equal(r.executeCalls, 1);
  assert.equal(r.manifest?.outcome.result, 'REFUSED');
  assert.equal(r.executionError, 'NONE');
  let m = 0;
  const throwing = issueReferenceProbeHarnessPortsForTests(x.basePorts({ execute: async () => { m += 1; throw new Error('simulated_crash'); } }));
  const e = await runReferenceProbeHarnessCore(x.request(), throwing);
  assert.equal(m, 1, 'not retried');
  assert.deepEqual([e.stage, e.executeCalls, e.executionError, e.postExecutionError], ['EXECUTION_ERROR', 1, 'EXECUTE_THREW', 'NONE']);
  assert.equal(e.manifest?.outcome.result, 'EXECUTION_ERROR');
  assert.notEqual(e.audit?.verdict, 'PASS');
});

const SECRET = 'boom secret=/Users/op/.ssh/id_ed25519 token=AKIAEXAMPLE';
test('D2 P1-1 reproduction: execute() throws before anything (the f153f8e failure case); the evidence says EXECUTION_ERROR, UNKNOWN, UNCONFIRMED, OPERATOR_REQUIRED, missing artifacts stay MISSING, the message is nowhere, the audit is NOT_PROVEN', async (t) => {
  const x = readiness(t);
  let n = 0;
  const r = await runReferenceProbeHarnessCore(x.request(), issueReferenceProbeHarnessPortsForTests(x.basePorts({ execute: async () => { n += 1; throw new Error(SECRET); } })));
  assert.equal(n, 1);
  assert.deepEqual([r.stage, r.executeCalls, r.executionError, r.report], ['EXECUTION_ERROR', 1, 'EXECUTE_THREW', undefined]);
  const m = r.manifest!;
  assert.ok(m !== undefined, JSON.stringify(r.manifestRules));
  assert.deepEqual([m.outcome.result, m.outcome.rules, m.outcome.processState, m.outcome.ownership, m.outcome.recovery, m.outcome.closed],
    ['EXECUTION_ERROR', ['execution_error'], 'UNKNOWN', 'UNCONFIRMED', 'OPERATOR_REQUIRED', 'NOT_CLOSED']);
  const status = Object.fromEntries(m.artifacts.map((a) => [a.role, a.status]));
  // The registry is tried (registration unknown) and exists; the run artifacts do not exist: MISSING, never NOT_APPLICABLE.
  assert.deepEqual(status, { authorization: 'COLLECTED', preflight: 'COLLECTED', 'orchestrator-report': 'MISSING', registry: 'COLLECTED', ledger: 'MISSING', journal: 'MISSING' });
  assert.ok(!m.artifacts.some((a) => a.status === 'NOT_APPLICABLE'));
  assert.deepEqual(m.collection.failures, ['orchestrator-report', 'ledger', 'journal']);
  const a = r.audit!;
  assert.equal(a.verdict, 'NOT_PROVEN', JSON.stringify(a.rules.filter((y) => y.verdict !== 'PASS')));
  assert.ok(a.rules.find((y) => y.id === 'A9')!.reasons.includes('execution_error_process_state_unknown'));
  for (const text of [JSON.stringify(m), JSON.stringify(a), JSON.stringify(r)]) for (const v of ['boom', 'secret', '.ssh', 'AKIA']) assert.ok(!text.includes(v), v);
  assert.equal(x.h.primitive.specs.length, 0);
});

test('D2 P1-1: execute() throws after a whole TEST run (a crash after the work); every run artifact is collected and the audit is still not PASS', async (t) => {
  const x = readiness(t);
  let n = 0;
  const r = await x.h.world.run(runReferenceProbeHarnessCore(x.request(), issueReferenceProbeHarnessPortsForTests(x.basePorts({
    execute: async (req) => { n += 1; await runReferenceProbeForTests(req, x.h.context); throw new Error(SECRET); },
  }))));
  assert.equal(n, 1);
  assert.equal(r.stage, 'EXECUTION_ERROR');
  const m = r.manifest!;
  assert.deepEqual(m.artifacts.filter((a) => a.role === 'registry' || a.role === 'ledger' || a.role === 'journal').map((a) => a.status), ['COLLECTED', 'COLLECTED', 'COLLECTED']);
  assert.equal(m.outcome.ownership, 'UNCONFIRMED', 'never confirmed after an exception, even with a resolved journal');
  assert.equal(r.audit?.verdict, 'NOT_PROVEN', JSON.stringify(r.audit?.rules.filter((y) => y.verdict !== 'PASS')));
  assert.equal(r.audit!.rules.find((y) => y.id === 'A4')!.verdict, 'PASS', 'the nonce was consumed exactly once for this run (from the registry)');
  assert.ok(!JSON.stringify(r).includes('secret'));
});

test('D2 P1-1 second failures: an artifact port that throws is recorded UNREADABLE; a collection that throws keeps the execution error (never replaced, never retried)', async (t) => {
  const x = readiness(t);
  let n = 0;
  const unreadable = await runReferenceProbeHarnessCore(x.request(), issueReferenceProbeHarnessPortsForTests(x.basePorts({
    execute: async () => { n += 1; throw new Error(SECRET); }, artifact: () => { throw new Error('disk gone'); },
  })));
  assert.deepEqual(unreadable.manifest!.artifacts.filter((a) => ['registry', 'ledger', 'journal'].includes(a.role)).map((a) => a.status), ['UNREADABLE', 'UNREADABLE', 'UNREADABLE']);
  assert.equal(unreadable.audit?.verdict, 'NOT_PROVEN');
  // The environment fact throws while the evidence is built: the result keeps the execution error and has no audit.
  const env = { get hostOs(): never { throw new Error('second failure'); } };
  const broken = await runReferenceProbeHarnessCore(x.request(), issueReferenceProbeHarnessPortsForTests(x.basePorts({
    execute: async () => { n += 1; throw new Error(SECRET); }, environment: () => env as never,
  })));
  assert.equal(n, 2, 'one call per harness run');
  assert.deepEqual([broken.stage, broken.executeCalls, broken.executionError, broken.postExecutionError, broken.audit, broken.manifest],
    ['EXECUTION_ERROR', 1, 'EXECUTE_THREW', 'COLLECTION_OR_AUDIT_THREW', undefined, undefined]);
  // The same second failure after a normal run keeps the report.
  const normal = await x.h.world.run(runReferenceProbeHarnessCore(x.request(), issueReferenceProbeHarnessPortsForTests(x.basePorts({ environment: () => env as never }))));
  assert.deepEqual([normal.stage, normal.executionError, normal.postExecutionError, normal.report?.result, normal.audit], ['EXECUTED', 'NONE', 'COLLECTION_OR_AUDIT_THREW', 'RUN_FINISHED', undefined]);
});

test('D2 hard deadline: TIMED_OUT keeps everything for the operator; the manifest says UNKNOWN process state and the audit is NOT_PROVEN, never PASS', async (t) => {
  const x = readiness(t);
  const hang = new Promise<never>(() => undefined);
  const caps = referenceProbeCapabilitiesForTests(x.h.context);
  const controlled = issueTestReferenceProbeOrchestratorCapabilities({ ...caps, startRun: async (input, e) => { await caps.startRun(input, e); return hang; } });
  const r = await x.h.world.run(runReferenceProbeHarnessCore(x.request(), issueReferenceProbeHarnessPortsForTests(x.basePorts({ execute: (req) => runReferenceProbeCore(req, controlled) }))));
  assert.equal(r.report?.result, 'TIMED_OUT');
  const m = r.manifest!;
  assert.deepEqual([m.outcome.result, m.outcome.processState, m.outcome.recovery, m.outcome.staging, m.outcome.closed], ['TIMED_OUT', 'UNKNOWN', 'OPERATOR_REQUIRED', 'RETAINED', 'NOT_CLOSED']);
  assert.equal(r.audit?.verdict, 'NOT_PROVEN', JSON.stringify(r.audit?.rules.filter((a) => a.verdict !== 'PASS')));
  assert.equal(r.audit!.rules.find((a) => a.id === 'A9')!.verdict, 'NOT_PROVEN');
  assert.equal(r.audit!.rules.find((a) => a.id === 'A11')!.verdict, 'NOT_PROVEN');
});

test('D2 unknown ownership: a start whose state is unknown keeps the run open; the manifest says UNCONFIRMED and the audit sends it to the Human Gate (NOT_PROVEN)', async (t) => {
  const x = readiness(t);
  const transferOf = x.h.primitive.behaviour!;
  x.h.primitive.behaviour = (spec, n) => (isTransfer(spec) && stepNameOf(x.fixture.execution, spec) === 'agent:run-trial' ? { startUnknown: true } : transferOf(spec, n));
  const r = await x.h.world.run(runReferenceProbeHarnessCore(x.request(), issueReferenceProbeHarnessPortsForTests(x.basePorts())));
  const rep = r.report!;
  assert.ok(rep.result === 'RUN_FINISHED' && rep.staging === 'RETAINED_OWNERSHIP_UNCONFIRMED' && rep.recovery === 'OPERATOR_REQUIRED', JSON.stringify(rep));
  const m = r.manifest!;
  assert.deepEqual([m.outcome.ownership, m.outcome.closed, m.outcome.processState], ['UNCONFIRMED', 'NOT_CLOSED', 'UNKNOWN']);
  assert.equal(r.audit?.verdict, 'NOT_PROVEN');
  const a8 = r.audit!.rules.find((a) => a.id === 'A8')!;
  assert.deepEqual([a8.verdict, a8.reasons], ['NOT_PROVEN', ['ownership_unresolved_human_gate']]);
});
