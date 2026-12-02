// HD-0030 WP-C C3: the Reference Probe guest execution path, non-executing. The guest implementation is issued only by
// the existing TEST issuer with a TEST Transfer Scope; the asynchronous backend drives it over the real transport class
// with a registered FAKE process adapter on a virtual clock, and the fake answers come from the guest protocol itself.
// Direct generator drives cover the stop and failure paths. Nothing starts a program, no file is written outside memory,
// no network is used. The runtime archive bytes are synthetic: every result here is SYNTHETIC_TEST_PIN, never evidence
// of the pinned runtime (that check is NOT_RUN).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as agent from '../guest-agent/protocol.ts';
import { canonicalJson } from '../src/canonical-digest.ts';
import { AsyncLimaBackend, replayLedgerText, type RunReport } from '../src/index.ts';
import type { ProcessRunSpec } from '../src/process-transport.ts';
import { referenceProbeExecutionIdentity, referenceProbeTransferPlanDigest } from '../src/reference-probe-execution-binding.ts';
import { createReferenceProbeGuest, createReferenceProbeGuestWithSyntheticRuntimeArchive, type ReferenceProbeGuestImplementation, type ProbeGuestStep } from '../src/reference-probe-guest.ts';
import { probeExecutionIdentity, transferScopeView } from '../src/transfer-scope.ts';
import { startRunAsyncForTests } from '../src/testing/controller-for-tests.ts';
import { issueSteppedGuestForTests } from '../src/testing/stepped-guest-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { issueTransferScopeForTests } from '../src/testing/transfer-scope-for-tests.ts';
import type { FakeProcBehaviour } from './support/async-fakes.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { CONTEXT, FakeConfigWriter, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';
import {
  GUEST_AGENT_FILES, MemoryStagingWriter, PROBE_RUN_ID, SCOPE_INPUT, SYNTHETIC_RUNTIME_ARCHIVE, fixture, guestAnswers, isTransfer, material, sha256Hex, stepNameOf, world,
  type GuestAnswerOptions,
} from './support/reference-probe-c3c4-fixtures.ts';

const runtime = verifiedSyntheticRuntime();
const BASE = { context: CONTEXT, repositoryRoot: '/Users/op/src/phantom-repro', configDir: '/Users/op/.prc-private/configs', imagePath: '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img', hostChecks: PASSING_HOST_CHECKS };
const F = fixture();
const VM = F.execution.record.execution.executionVmName;
const SLOT = Object.freeze({ trialIndex: 0, scenarioId: 'scenario-main', cell: 'R0', trialNumber: 1 });
const CONTINUE = () => 'CONTINUE' as const;

function guest(staging = new MemoryStagingWriter()) {
  const g = createReferenceProbeGuestWithSyntheticRuntimeArchive(F.execution, material(), staging);
  assert.ok(g.ok, g.ok ? '' : JSON.stringify(g.rules));
  return { ...(g as Extract<typeof g, { ok: true }>), staging };
}

// Runs one probe through the backend: TEST scope on the transport, the guest implementation issued by the TEST issuer.
function backendRun(options: GuestAnswerOptions = {}) {
  const x = world(guestAnswers(F.execution, options));
  const scope = (issueTransferScopeForTests(SCOPE_INPUT) as { scope: object }).scope;
  assert.equal(x.transport.attachTransferScope(scope), true);
  const g = guest();
  const issued = issueSteppedGuestForTests(scope, g.implementation as never);
  assert.ok(issued.ok, issued.ok ? '' : issued.rule);
  const store = new MemoryLedgerStore();
  const backend = new AsyncLimaBackend({ ...BASE, transport: x.transport, configWriter: new FakeConfigWriter(), guest: (issued as unknown as { guest: never }).guest, ledger: store, clock: new FakeClock(0, 3) });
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

// Drives the three generators directly, answering each yielded step from `answer` (a TransportResult-shaped value).
type Raw = { status: 'EXITED'; exitCode: number; stdout: string; stderr: string } | { status: 'TIMED_OUT' | 'CANCELLED' | 'FAILED_TO_RUN' };
function drive<R>(gen: Generator<ProbeGuestStep, R, unknown>, answer: (name: string, step: ProbeGuestStep) => Raw, seen: string[]): R {
  let n = gen.next();
  while (!n.done) {
    const step = n.value as ProbeGuestStep;
    const name = F.execution.transferSteps.find((s) => s.command === step.command)?.name ?? '?';
    seen.push(name);
    n = gen.next(answer(name, step));
  }
  return n.value;
}
function fakeAnswer(options: GuestAnswerOptions = {}, override?: (name: string) => Raw | undefined) {
  const answers = guestAnswers(F.execution, options);
  return (name: string, step: ProbeGuestStep): Raw => {
    const o = override?.(name);
    if (o !== undefined) return o;
    const b = answers({ file: step.command.argv[0]!, args: step.command.argv.slice(1) } as unknown as ProcessRunSpec) as FakeProcBehaviour;
    return { status: 'EXITED', exitCode: b.exit !== undefined && 'code' in b.exit ? b.exit.code : 0, stdout: b.stdout ?? '', stderr: '' };
  };
}
const exited = (exitCode: number, stdout = ''): Raw => ({ status: 'EXITED', exitCode, stdout, stderr: '' });
function full(impl: ReferenceProbeGuestImplementation, answer: ReturnType<typeof fakeAnswer>, seen: string[], probes: { prepare?: () => 'CONTINUE' | 'STOP_RUN_DEADLINE' | 'STOP_CANCELLED'; run?: () => 'CONTINUE' | 'STOP_RUN_DEADLINE' | 'STOP_CANCELLED' } = {}) {
  const v = drive(impl.verifyRuntime(VM), answer, seen);
  if (v !== 'RUNTIME_VERIFIED') return { v };
  const u = drive(impl.prepareUnit(VM, SLOT, probes.prepare ?? CONTINUE), answer, seen);
  if (u !== 'UNIT_READY') return { v, u };
  const t = drive(impl.runTarget(VM, SLOT, probes.run ?? CONTINUE), answer, seen);
  return { v, u, t };
}

test('the 19 commands of the Execution Binding are exactly the C2 Transfer Scope\'s expected commands, and the identity is the C2 one', () => {
  const scope = (issueTransferScopeForTests(SCOPE_INPUT) as { scope: object }).scope;
  const expected = transferScopeView(scope)!.expected;
  assert.equal(F.execution.transferSteps.length, 19);
  for (const [i, s] of F.execution.transferSteps.entries()) {
    assert.equal(canonicalJson(s.command), canonicalJson(expected[i]!.command), `step ${i} ${s.name}`);
    assert.equal(s.cancellable, expected[i]!.cancellable, `step ${i} cancellable`);
    assert.equal(s.name, expected[i]!.name, `step ${i} name`);
  }
  assert.deepEqual(referenceProbeExecutionIdentity(PROBE_RUN_ID, F.plan.plan.runId), probeExecutionIdentity(PROBE_RUN_ID));
  assert.equal(F.execution.record.transfer.transferPlanDigest, referenceProbeTransferPlanDigest(F.execution.transferSteps));
});

test('one probe trial end to end through the backend: 19 transfers in order, the scope closes cleanly, the guest collects facts only', async () => {
  const h = backendRun();
  const r = await h.go();
  assert.equal(r.finalState, 'cleaned');
  assert.equal(r.trials[0]!.trialIndex, 0);
  const v = h.view();
  assert.equal(v.state, 'CLOSED');
  assert.deepEqual(v.reserved, Array.from({ length: 19 }, (_, i) => i));
  assert.deepEqual(v.refusals, []);
  assert.equal(v.completed.every((c) => c.outcome === 'SUCCEEDED'), true);
  const specs = h.primitive.specs.filter(isTransfer);
  assert.deepEqual(specs.map((s) => stepNameOf(F.execution, s)), F.execution.transferSteps.map((s) => s.name));
  const o = h.g.outcome();
  assert.equal(o.state, 'COLLECTED');
  assert.deepEqual(o.rules, []);
  assert.equal(o.cleanupSent && o.cleanupConfirmed && o.prepareSent, true);
  assert.equal(o.transfers.length, 19);
  assert.equal(o.trialResult?.executionStatus, 'completed');
  assert.deepEqual([o.executionPermission, o.verdict, o.measuredEvidence, o.runtimeArchiveEvidence], ['NOT_GRANTED', 'NONE', 'NONE', 'SYNTHETIC_TEST_PIN']);
  // The Controller's slot is trial index 0 of its own contract (not the draft's cell / scenario); recorded as a fact.
  assert.equal(o.slot?.trialIndex, 0);
  // The second VM of the synthetic contract is not the probe VM: refused by the guest without a transfer.
  assert.ok(o.diagnostics.includes('vm_not_probe_vm'));
  const replay = replayLedgerText(h.store.read());
  assert.ok(replay.ok && replay.view.state === 'cleaned' && replay.view.outstanding.length === 0);
  assert.equal(h.transport.unconfirmedProcesses, 0);
});

test('staging: the injected writer receives exactly the guest layout (files, scenario, request, bootstrap) with the bound bytes', () => {
  const g = guest();
  const seen: string[] = [];
  const r = full(g.implementation, fakeAnswer(), seen);
  assert.equal(r.t?.stoppedBy, 'NONE');
  const t = F.execution.record.execution.stagingTrialId;
  const files = F.execution.request.request.bundle.entries.filter((e) => e.type === 'file');
  const want = [...files.map((_, i) => `${t}/files/f${String(i).padStart(3, '0')}`), `${t}/scenario.json`, `${t}/agent-request.json`, ...agent.BOOTSTRAP_NAMES.map((n) => `${t}/bootstrap/${n}`)];
  assert.deepEqual([...g.staging.files.keys()].sort(), [...want].sort());
  assert.deepEqual(g.staging.files.get(`${t}/agent-request.json`), F.execution.request.bytes);
  for (const [i, e] of files.entries()) assert.equal(sha256Hex(g.staging.files.get(`${t}/files/f${String(i).padStart(3, '0')}`)!), e.sha256);
  for (const f of GUEST_AGENT_FILES) assert.deepEqual(g.staging.files.get(`${t}/bootstrap/${f.name}`), f.bytes);
  assert.deepEqual(g.staging.files.get(`${t}/bootstrap/${agent.BOOTSTRAP_NAMES[6]}`), SYNTHETIC_RUNTIME_ARCHIVE);
  // The same layout passes the guest's own listing rule.
  const listing = [`/tmp/phantom-stage-${t}`, `/tmp/phantom-stage-${t}/files`, `/tmp/phantom-stage-${t}/bootstrap`, ...want.map((w) => `/tmp/${w.replace(`${t}/`, `phantom-stage-${t}/`)}`)];
  const entries = listing.map((p) => ({ path: p, kind: (p.endsWith('/files') || p.endsWith('/bootstrap') || p === `/tmp/phantom-stage-${t}` ? 'directory' : 'file') as 'directory' | 'file', uid: 501, mode: 0o755 }));
  assert.deepEqual(agent.validateStageListing(t, files.length, 501, { path: '/tmp', kind: 'directory', uid: 0, mode: 0o1777 }, entries), []);
});

test('construction is fail-closed: the pinned runtime archive, the bundle, scenario and Agent bytes, the writer and an issued binding', () => {
  const pinned = createReferenceProbeGuest(F.execution, material(), new MemoryStagingWriter());
  assert.ok(!pinned.ok && pinned.rules.includes('runtime_archive_not_pinned'), 'synthetic bytes never pass the production pin check');
  const bad = (m: ReturnType<typeof material>, rule: string) => {
    const r = createReferenceProbeGuestWithSyntheticRuntimeArchive(F.execution, m, new MemoryStagingWriter());
    assert.ok(!r.ok && r.rules.includes(rule), `${rule}: ${JSON.stringify(r)}`);
  };
  const contents = material().contents;
  const [k, v] = [...contents.entries()][0]!;
  bad(material({ contents: new Map([...contents, [k, new Uint8Array([...v, 0x20])]]) }), 'bundle_contents_substituted');
  const fewer = new Map(contents);
  fewer.delete(k);
  bad(material({ contents: fewer }), 'bundle_contents_set_mismatch');
  bad(material({ scenarioBytes: new TextEncoder().encode('{"input":"abd"}') }), 'scenario_bytes_substituted');
  bad(material({ guestAgentFiles: GUEST_AGENT_FILES.map((f) => (f.name === 'main.ts' ? { ...f, bytes: new TextEncoder().encode('// other\n') } : f)) }), 'guest_agent_bytes_mismatch');
  bad(material({ guestAgentFiles: [...GUEST_AGENT_FILES].reverse() }), 'guest_agent_bytes_mismatch');
  const copy = { ...F.execution };
  const notIssued = createReferenceProbeGuestWithSyntheticRuntimeArchive(copy, material(), new MemoryStagingWriter());
  assert.ok(!notIssued.ok && notIssued.rules.includes('execution_binding_not_issued'));
  const noWriter = createReferenceProbeGuestWithSyntheticRuntimeArchive(F.execution, material(), {} as never);
  assert.ok(!noWriter.ok && noWriter.rules.includes('staging_writer_invalid'));
});

test('a refused staging write, another VM, another slot or a replayed verifyRuntime sends no transfer', () => {
  const w = new MemoryStagingWriter();
  w.failAt = 'agent-request.json';
  const g = guest(w);
  const seen: string[] = [];
  assert.equal(drive(g.implementation.verifyRuntime(VM), fakeAnswer(), seen), 'NOT_VERIFIED');
  assert.deepEqual(seen, []);
  assert.ok(g.outcome().rules.includes('staging_write_failed'));
  const h = guest();
  assert.equal(drive(h.implementation.verifyRuntime('prc-0000000000000000'), fakeAnswer(), seen), 'NOT_VERIFIED');
  assert.deepEqual(seen, []);
  assert.equal(drive(h.implementation.verifyRuntime(VM), fakeAnswer(), seen), 'RUNTIME_VERIFIED');
  assert.equal(seen.length, 15);
  assert.equal(drive(h.implementation.verifyRuntime(VM), fakeAnswer(), seen), 'NOT_VERIFIED');
  assert.equal(seen.length, 15);
  assert.ok(h.outcome().rules.includes('trial_request_replayed'));
  const s = guest();
  const seen2: string[] = [];
  drive(s.implementation.verifyRuntime(VM), fakeAnswer(), seen2);
  assert.equal(drive(s.implementation.prepareUnit(VM, { ...SLOT, trialIndex: 1 }, CONTINUE), fakeAnswer(), seen2), 'UNIT_PREPARE_FAILED');
  assert.equal(seen2.length, 15);
  assert.ok(s.outcome().rules.includes('slot_not_probe_trial'));
});

test('bootstrap: a wrong read-back digest, a failed install, a wrong provision answer or a refused verify-runtime stops before preparation, without cleanup', () => {
  const cases: [string, (name: string) => Raw | undefined, string, string][] = [
    ['digest mismatch', (n) => (n === 'digest:main.ts' ? exited(0, `${'0'.repeat(64)}  /opt/phantom/agent/main.ts\n`) : undefined), 'bootstrap_digest_mismatch', 'digest:main.ts'],
    ['digest for another path', (n) => (n === 'digest:agent' ? exited(0, `${sha256Hex(GUEST_AGENT_FILES[0]!.bytes)}  /opt/phantom/agent/main.ts\n`) : undefined), 'bootstrap_digest_mismatch', 'digest:agent'],
    ['install failed', (n) => (n === 'install:protocol.ts' ? exited(1) : undefined), 'bootstrap_install_failed', 'install:protocol.ts'],
    ['copy-in failed', (n) => (n === 'copy-in' ? exited(1) : undefined), 'copy_in_failed', 'copy-in'],
    ['provision answer', (n) => (n === 'provision-runtime' ? exited(0, 'provision:maybe\n') : undefined), 'runtime_provision_failed', 'provision-runtime'],
    ['verify refused', (n) => (n === 'agent:verify-runtime' ? exited(1, agent.operationResponse('verify-runtime', F.execution.request.request.trialId, F.execution.request.digest, false, ['runtime_not_pinned'])) : undefined), 'agent_verify-runtime_refused', 'agent:verify-runtime'],
    ['verify forged ok', (n) => (n === 'agent:verify-runtime' ? exited(0, agent.operationResponse('verify-runtime', 'other-trial-0', F.execution.request.digest, true, [])) : undefined), 'agent_verify-runtime_response_invalid', 'agent:verify-runtime'],
    ['digest timed out', (n) => (n === 'digest:unit-init.sh' ? { status: 'TIMED_OUT' } : undefined), 'bootstrap_digest_failed', 'digest:unit-init.sh'],
  ];
  for (const [name, override, rule, last] of cases) {
    const g = guest();
    const seen: string[] = [];
    assert.equal(drive(g.implementation.verifyRuntime(VM), fakeAnswer({}, override), seen), 'NOT_VERIFIED', name);
    assert.equal(seen.at(-1), last, name);
    const o = g.outcome();
    assert.ok(o.rules.includes(rule), `${name}: ${JSON.stringify(o.rules)}`);
    assert.equal(o.cleanupSent, false, name);
    assert.equal(o.state, 'FAILED', name);
  }
});

test('cleanup-unit is sent exactly once after prepare-unit was sent: failed / timed-out / cancelled preparation, failed run, a stop before the run', () => {
  const opFail = (op: agent.AgentOperation) => exited(1, agent.operationResponse(op, F.execution.request.request.trialId, F.execution.request.digest, false, ['x_failed']));
  const cases: [string, (name: string) => Raw | undefined, ReturnType<typeof full> extends infer _ ? Record<string, unknown> : never, { run?: () => 'STOP_CANCELLED' | 'STOP_RUN_DEADLINE' | 'CONTINUE' }?][] = [
    ['prepare-unit refused', (n) => (n === 'agent:prepare-unit' ? opFail('prepare-unit') : undefined), { u: 'UNIT_PREPARE_FAILED' }],
    ['prepare-unit timed out', (n) => (n === 'agent:prepare-unit' ? { status: 'TIMED_OUT' } : undefined), { u: 'UNIT_PREPARE_FAILED' }],
    ['prepare-unit cancelled', (n) => (n === 'agent:prepare-unit' ? { status: 'CANCELLED' } : undefined), { u: 'UNIT_PREPARE_FAILED' }],
    ['run-trial refused', (n) => (n === 'agent:run-trial' ? opFail('run-trial') : undefined), { t: undefined }],
    ['run-trial cancelled', (n) => (n === 'agent:run-trial' ? { status: 'CANCELLED' } : undefined), { t: undefined }],
    ['stop before run (cancel)', () => undefined, { t: { targetPreExecRecorded: false, stoppedBy: 'CANCELLED' } }, { run: () => 'STOP_CANCELLED' }],
    ['stop before run (deadline)', () => undefined, { t: { targetPreExecRecorded: false, stoppedBy: 'RUN_DEADLINE' } }, { run: () => 'STOP_RUN_DEADLINE' }],
    ['cleanup answer invalid', (n) => (n === 'agent:cleanup-unit' ? exited(0, '{"format":"x"}\n') : undefined), { t: undefined }],
  ];
  for (const [name, override, expect, probes] of cases) {
    const g = guest();
    const seen: string[] = [];
    const r = full(g.implementation, fakeAnswer({}, override), seen, probes ?? {});
    for (const [k, v] of Object.entries(expect)) assert.deepEqual((r as Record<string, unknown>)[k], v, `${name}: ${k}`);
    assert.equal(seen.filter((s) => s === 'agent:cleanup-unit').length, 1, `${name}: ${seen.join(' ')}`);
    assert.equal(seen.at(-1), 'agent:cleanup-unit', name);
    assert.equal(g.outcome().cleanupSent, true, name);
    if (name.startsWith('stop')) assert.ok(!seen.includes('agent:run-trial'), name);
  }
  // A stop before install-bundle or before prepare-unit: nothing is prepared in the guest, so no cleanup is sent.
  for (const stopAt of [0, 1]) {
    const g = guest();
    const seen: string[] = [];
    let calls = 0;
    const r = full(g.implementation, fakeAnswer(), seen, { prepare: () => (calls++ === stopAt ? 'STOP_CANCELLED' : 'CONTINUE') });
    assert.equal(r.u, 'STOPPED_CANCELLED');
    assert.ok(!seen.includes('agent:cleanup-unit') && !seen.includes('agent:prepare-unit'));
  }
  // A failed install-bundle: prepare-unit was never sent, no cleanup.
  const g = guest();
  const seen: string[] = [];
  assert.equal(full(g.implementation, fakeAnswer({}, (n) => (n === 'agent:install-bundle' ? { status: 'TIMED_OUT' } : undefined)), seen).u, 'UNIT_PREPARE_FAILED');
  assert.ok(!seen.includes('agent:cleanup-unit'));
  // The cleanup is never re-sent: a second runTarget after collection sends nothing.
  const c = guest();
  const s2: string[] = [];
  full(c.implementation, fakeAnswer(), s2);
  assert.equal(drive(c.implementation.runTarget(VM, SLOT, CONTINUE), fakeAnswer(), s2), undefined);
  assert.equal(s2.filter((s) => s === 'agent:cleanup-unit').length, 1);
});

test('after an unconfirmed result (FAILED_TO_RUN) nothing else is sent, not even cleanup-unit', () => {
  for (const at of ['copy-in', 'digest:agent', 'provision-runtime', 'agent:install-bundle', 'agent:prepare-unit', 'agent:run-trial']) {
    const g = guest();
    const seen: string[] = [];
    full(g.implementation, fakeAnswer({}, (n) => (n === at ? { status: 'FAILED_TO_RUN' } : undefined)), seen);
    assert.equal(seen.at(-1), at, at);
    const o = g.outcome();
    assert.equal(o.state, 'FAULTED', at);
    assert.equal(o.cleanupSent, false, at);
    assert.ok(o.rules.some((r) => r.startsWith('transfer_unconfirmed:')), at);
  }
});

test('through the backend: an unconfirmed prepare-unit faults the scope and the guest sends nothing more; a refused prepare-unit is cleaned once', async () => {
  const h = backendRun({ override: (name, _spec, normal) => (name === 'agent:prepare-unit' ? { startUnknown: true } : normal) });
  await h.go();
  assert.equal(h.view().state, 'FAULTED');
  const names = h.primitive.specs.filter(isTransfer).map((s) => stepNameOf(F.execution, s));
  assert.equal(names.at(-1), 'agent:prepare-unit');
  assert.ok(!names.includes('agent:cleanup-unit'));
  assert.equal(h.g.outcome().state, 'FAULTED');
  const k = backendRun({ override: (name, _spec, normal) => (name === 'agent:prepare-unit' ? { exitAfterMs: 5, exit: { code: 1 }, stdout: agent.operationResponse('prepare-unit', F.execution.request.request.trialId, F.execution.request.digest, false, ['cgroup_unavailable']) } : normal) });
  await k.go();
  const n2 = k.primitive.specs.filter(isTransfer).map((s) => stepNameOf(F.execution, s));
  assert.deepEqual(n2.slice(-2), ['agent:prepare-unit', 'agent:cleanup-unit']);
  assert.equal(k.view().state, 'CLOSED');
  assert.deepEqual(k.view().refusals, []);
});
