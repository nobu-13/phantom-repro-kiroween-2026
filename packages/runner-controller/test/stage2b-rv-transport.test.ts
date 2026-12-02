// Stage 2B WP6-4A A3 (HD-0007): the TEST-only RV command gate over an injected in-memory fake transport, driven by a
// TEST run lease with a TEST host binding. Synthetic and non-executing: synthetic files in fresh OS temporary
// directories (hardening fixtures), TEST grants and test-root registries. The inner transports are in-memory fakes
// (AsyncFakeLimaTransport, a plain-object adapter); the TEST_DOUBLE label alone is not taken as proof that no OS effect
// exists. Nothing runs Lima, a process, a VM, a guest or the network.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { EXECUTION_OPERATION, REAL_EXECUTION_ENABLED } from '../src/execution-gate.ts';
import { HostClockAdapter, type HostClockReading } from '../src/host-clock.ts';
import { AsyncLimaBackend, LimaBackendRefused } from '../src/lima-backend.ts';
import { buildLimaCommand, instanceConfigDigest, renderInstanceConfig, type LimaCommand, type LimaCommandContext, type LimaOperation } from '../src/lima-command.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import { admitRuntimeValidationCore, beginRuntimeValidationRun } from '../src/runtime-validation-entry.ts';
import { completeLeaseStep, consumeLeaseEffect, leaseView, requestLeaseStep, type LeaseStep } from '../src/runtime-validation-lease.ts';
import { RvLimaTransport } from '../src/runtime-validation-rv-transport.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { productionExecutionCapabilities } from '../src/trusted-capabilities.ts';
import { transportAuthorityOf } from '../src/transport-authority-view.ts';
import { AsyncFakeLimaTransport } from './support/async-fakes.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, tempDir, testKey } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest } from './support/lima-fakes.ts';
import { FakeClock } from './support/p1bd-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const VM = 'prc-0123456789abcdef';

function reading(epochMs: number, monotonicNs: bigint): HostClockReading {
  const s = [{ wallEpochMs: epochMs, monotonicNs }, { wallEpochMs: epochMs + 1, monotonicNs: monotonicNs + 1_000_000n }];
  const r = new HostClockAdapter({ sample: () => s.shift() }).read();
  if (!r.ok) assert.fail(r.rule);
  return r.reading;
}
// The VM commands need a Lima home short enough for the VM socket path (socketPathFits); the per-user os.tmpdir() is too
// long. A fresh mkdtemp directory in the system temporary directory /private/tmp (never the designated
// /private/tmp/prv2b[-id] pattern), mode 0700, removed after the test. Nothing is written into it.
function shortLimaHome(t: TestContext): string {
  const dir = fs.realpathSync(fs.mkdtempSync('/private/tmp/prl-'));
  fs.chmodSync(dir, 0o700);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
let nonceSeq = 0;
// A TEST run with a TEST host binding; a scripted test clock that advances one second per reading.
function run(t: TestContext, bind = true) {
  const dir = tempDir(t, 'phantom-rc-rv-');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { mode: 0o700 });
  const cli = path.join(bin, 'limactl');
  fs.writeFileSync(cli, Buffer.from('#!/bin/sh\n# synthetic Lima CLI: never executed\n'), { mode: 0o700 });
  const image = path.join(dir, 'guest.img');
  fs.writeFileSync(image, Buffer.from('synthetic image bytes\n'), { mode: 0o600 });
  const limaHome = shortLimaHome(t);
  const configDir = tempDir(t, 'phantom-rc-configs-');
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => reg.close());
  const init = reg.initializeClock(reading(NOW - 300_000, 500_000_000n));
  if (!init.ok) assert.fail(init.rule);
  const key = testKey('hd-stage2b-runtime-validation-1');
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  const tree = readGuestAgentTree(repositoryRoot);
  if (!v2.ok || !tree.ok) assert.fail('integrity');
  nonceSeq += 1;
  const nonce = `7a5c${nonceSeq.toString(16).padStart(28, '0')}`;
  const expected = { integrityManifestDigest: v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`, guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7', privateDataRoot: root, auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: root, nonce, notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: init.anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: reading(NOW, 1_000_000_000n), record: reg, runId: 'rv-1', expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED');
  const digest = instanceConfigDigest(renderInstanceConfig(image)!);
  const evidence = bind ? testPreflightEvidence('rv-1', {}, digest, { nonce, limaCliPath: cli, imagePath: image, limaHome, configDir }) : testPreflightEvidence('rv-1');
  const a = admitRuntimeValidationCore({ grant: g, evidence, privateDataRoot: root, limaHome: bind ? limaHome : '/private/tmp/prv2b', repositoryRoot }, () => []);
  if (!a.ok) assert.fail(JSON.stringify(a));
  let ms = NOW + 1_000;
  let ns = 2_000_000_000n;
  const next = (): HostClockReading => { ms += 1_000; ns += 1_000_000_000n; return reading(ms, ns); };
  const r = beginRuntimeValidationRun(a.admission, { grant: g, registry: reg, reading: next() });
  if (!r.ok) assert.fail(JSON.stringify(r));
  const context: LimaCommandContext = Object.freeze({ ...CONTEXT, limactlPath: cli, limaHome });
  return { lease: r.lease, next, context, configDir, reg };
}
type Run = ReturnType<typeof run>;
const permitFor = (r: Run, step: LeaseStep, previous?: object, target?: string): object => {
  const p = requestLeaseStep(r.lease, step, { ...(previous === undefined ? {} : { previous }), reading: r.next(), ...(target === undefined ? {} : { target }) });
  if (!p.ok) assert.fail(`${step}: ${p.rule}`);
  return p.permit;
};
// Stage 2B WP6-4B1 (HD-0009 B3): on an effect-bound lease the S5 / S6 permits need their slot before SUCCEEDED; the
// writer itself is exercised in the config writer and driver tests, so here the slot is taken directly.
const writerStep = (r: Run, step: 'WRITER_OPENED' | 'CONFIG_PUBLISHED', previous: object): object => {
  const p = permitFor(r, step, previous);
  const s = consumeLeaseEffect(p, r.lease, step === 'WRITER_OPENED' ? 'writer_open' : 'config_publish', { reading: r.next() });
  if (!s.ok) assert.fail(s.rule);
  return receiptOf(p);
};
const receiptOf = (p: object): object => {
  const c = completeLeaseStep(p, 'SUCCEEDED');
  if (!c.ok || c.receipt === undefined) assert.fail(JSON.stringify(c));
  return c.receipt;
};
const cmd = (r: Run, op: LimaOperation, args: { vmName?: string; configPath?: string } = {}): LimaCommand => {
  const b = buildLimaCommand(r.context, op, args);
  if (!b.ok) assert.fail(b.rule);
  return b.command;
};
// Opens the gate with a fresh S3 permit; returns the gate, the inner fake and the S3 receipt.
function opened(r: Run) {
  const inner = new AsyncFakeLimaTransport();
  const p3 = permitFor(r, 'TRANSPORT_READY');
  const g = RvLimaTransport.forTestLease(inner, r.lease, p3, { context: r.context, clock: r.next });
  if (!g.ok) assert.fail(g.rule);
  return { gate: g.transport, inner, s3: receiptOf(p3) };
}
const refused = (rule: string) => ({ status: 'REFUSED', rule });

test('TG positive: S4 / S7 / S8 / S10 commands pass the gate in plan order and reach only the injected fake', async (t) => {
  const r = run(t);
  const { gate, inner, s3 } = opened(r);
  const p4 = permitFor(r, 'LIMA_INSPECTED', s3);
  gate.bindStepPermit(p4);
  for (const op of ['version', 'list'] as const) assert.notDeepEqual(await gate.run(cmd(r, op)), refused('x'));
  let rc = receiptOf(p4);
  for (const s of ['WRITER_OPENED', 'CONFIG_PUBLISHED'] as const) rc = writerStep(r, s, rc);
  const p7 = permitFor(r, 'VM_CREATED', rc, VM);
  gate.bindStepPermit(p7);
  await gate.run(cmd(r, 'list'));
  // Stage 2B WP6-4B1 (B1): the create needs the configuration this lease published at S6 (none here: refused before
  // the fake); the full S6 / S7 path is in stage2b-phase-b-driver.test.ts.
  assert.deepEqual(await gate.run(cmd(r, 'create', { vmName: VM, configPath: `${r.configDir}/${VM}.yaml` })), refused('config_path_not_published'));
  assert.ok(consumeLeaseEffect(p7, r.lease, 'config_verify', { reading: r.next() }).ok && consumeLeaseEffect(p7, r.lease, 'create', { reading: r.next(), vmName: VM }).ok);
  const created = receiptOf(p7);
  const p8 = permitFor(r, 'VM_VERIFIED', created);
  gate.bindStepPermit(p8);
  await gate.run(cmd(r, 'start', { vmName: VM }));
  await gate.run(cmd(r, 'list'));
  receiptOf(p8);
  const p10 = permitFor(r, 'VM_DELETED', undefined, VM);
  gate.bindStepPermit(p10);
  await gate.run(cmd(r, 'list'));
  await gate.run(cmd(r, 'delete', { vmName: VM }));
  await gate.run(cmd(r, 'list'));
  assert.deepEqual(inner.sim.commands.map((c) => c.op), ['version', 'list', 'list', 'start', 'list', 'list', 'delete', 'list']);
  assert.equal(leaseView(r.lease)!.state, 'EXECUTION');
});

test('TG1 the gate opens only for a TEST lease with a host binding, the matching context and an S3 permit', (t) => {
  const r = run(t);
  const inner = new AsyncFakeLimaTransport();
  const p3 = permitFor(r, 'TRANSPORT_READY');
  assert.deepEqual(RvLimaTransport.forTestLease(inner, {}, p3, { context: r.context, clock: r.next }), { ok: false, rule: 'lease_not_test' });
  assert.deepEqual(RvLimaTransport.forTestLease(inner, r.lease, p3, { context: { ...r.context, limaHome: '/private/tmp/prv2b' }, clock: r.next }), { ok: false, rule: 'context_not_host_binding' });
  assert.deepEqual(RvLimaTransport.forTestLease(inner, r.lease, undefined, { context: r.context, clock: r.next }), { ok: false, rule: 'permit_not_issued' });
  // A lease without a host binding (a TEST admission without one) cannot open it.
  const u = run(t, false);
  assert.deepEqual(RvLimaTransport.forTestLease(inner, u.lease, permitFor(u, 'TRANSPORT_READY'), { context: u.context, clock: u.next }), { ok: false, rule: 'host_binding_absent' });
  // The constructor is not usable without the module-private token.
  assert.throws(() => new (RvLimaTransport as unknown as new (...a: unknown[]) => unknown)(Symbol('rv-lima-transport'), inner, r.lease, r.context, r.configDir, r.next), /constructed_outside_factory/);
});

test('TG2 only a TEST_DOUBLE inner transport: REAL_WITH_TEST_ADAPTER, a Proxy, a copy and an unregistered object are refused (REAL_GATED: static)', (t) => {
  const r = run(t);
  const p3 = permitFor(r, 'TRANSPORT_READY');
  const fakeAdapter = { run: async () => ({ kind: 'never-called' }) };
  const realClassOverFake = asyncRealTransportWithFakeAdapterForTests(fakeAdapter as never, r.context);
  assert.equal(transportAuthorityOf(realClassOverFake), 'REAL_WITH_TEST_ADAPTER');
  const inner = new AsyncFakeLimaTransport();
  for (const bad of [realClassOverFake, new Proxy(inner, {}), { ...inner, run: inner.run }, { run: async () => ({}) }, undefined])
    assert.deepEqual(RvLimaTransport.forTestLease(bad, r.lease, p3, { context: r.context, clock: r.next }), { ok: false, rule: 'inner_transport_not_test_double' });
  // REAL_GATED cannot be constructed in this scope (REAL_EXECUTION_ENABLED is false); the gate accepts TEST_DOUBLE only.
  assert.equal(REAL_EXECUTION_ENABLED, false);
  const src = fs.readFileSync(path.resolve(here, '../src/runtime-validation-rv-transport.ts'), 'utf8');
  assert.ok(src.includes("if (transportAuthorityOf(inner) !== 'TEST_DOUBLE' ||"));
  // The refusals consumed nothing: the S3 permit still opens the gate once.
  assert.ok(RvLimaTransport.forTestLease(inner, r.lease, p3, { context: r.context, clock: r.next }).ok);
});

test('TG3 a command of another context, VM, configuration directory, step or lease is refused before the fake', async (t) => {
  const r = run(t);
  const { gate, inner, s3 } = opened(r);
  assert.deepEqual(await gate.run(cmd(r, 'version')), refused('no_step_permit'));
  const p4 = permitFor(r, 'LIMA_INSPECTED', s3);
  gate.bindStepPermit(p4);
  const other = buildLimaCommand({ ...r.context, limaHome: '/private/tmp/prv2b' }, 'version');
  assert.ok(other.ok);
  if (other.ok) assert.deepEqual(await gate.run(other.command), refused('command_not_for_context'));
  assert.deepEqual(await gate.run({ ...cmd(r, 'version'), argv: [...cmd(r, 'version').argv, '--extra'] }), refused('command_not_for_context'));
  assert.deepEqual(await gate.run(cmd(r, 'list')), refused('effect_out_of_order'));
  assert.equal(inner.sim.commands.length, 0, 'nothing reached the fake');
  // VM and configuration directory.
  const m = run(t);
  const o = opened(m);
  const m4 = permitFor(m, 'LIMA_INSPECTED', o.s3);
  o.gate.bindStepPermit(m4);
  await o.gate.run(cmd(m, 'version'));
  await o.gate.run(cmd(m, 'list'));
  let rc = receiptOf(m4);
  for (const s of ['WRITER_OPENED', 'CONFIG_PUBLISHED'] as const) rc = writerStep(m, s, rc);
  const p7 = permitFor(m, 'VM_CREATED', rc, VM);
  o.gate.bindStepPermit(p7);
  await o.gate.run(cmd(m, 'list'));
  assert.deepEqual(await o.gate.run(cmd(m, 'create', { vmName: VM, configPath: `/Users/op/elsewhere/${VM}.yaml` })), refused('config_path_not_bound_dir'));
  // Stage 2B WP6-4B1 (B1): a create of another VM in the bound directory names no published configuration (the VM
  // target rule itself is covered by LE2); both are refused before any slot or the fake.
  assert.deepEqual(await o.gate.run(cmd(m, 'create', { vmName: 'prc-ffffffffffffffff', configPath: `${m.configDir}/prc-ffffffffffffffff.yaml` })), refused('config_path_not_published'));
  assert.deepEqual(o.inner.sim.commands.map((c) => c.op), ['version', 'list', 'list']);
  // A permit of another lease.
  const a = run(t);
  const b = run(t);
  const ga = opened(a);
  const pb = permitFor(b, 'LIMA_INSPECTED', opened(b).s3);
  ga.gate.bindStepPermit(pb);
  assert.deepEqual(await ga.gate.run(cmd(a, 'version')), refused('permit_not_for_lease'));
  assert.equal(ga.inner.sim.commands.length, 0);
});

test('TG4 single use: one gate per lease, each S3 slot once, each command slot once; a completed permit has no slot', async (t) => {
  const r = run(t);
  const { gate, inner, s3 } = opened(r);
  assert.deepEqual(RvLimaTransport.forTestLease(new AsyncFakeLimaTransport(), r.lease, permitFor(r, 'LIMA_INSPECTED', s3), { context: r.context, clock: r.next }), { ok: false, rule: 'lease_transport_already_open' });
  const m = run(t);
  const p4 = permitFor(m, 'LIMA_INSPECTED', opened(m).s3);
  void p4;
  const n = run(t);
  const g = opened(n);
  const q4 = permitFor(n, 'LIMA_INSPECTED', g.s3);
  g.gate.bindStepPermit(q4);
  await g.gate.run(cmd(n, 'version'));
  await g.gate.run(cmd(n, 'list'));
  assert.deepEqual(await g.gate.run(cmd(n, 'list')), refused('effect_plan_exhausted'));
  assert.equal(g.inner.sim.commands.length, 2);
  receiptOf(q4);
  assert.deepEqual(await g.gate.run(cmd(n, 'version')), refused('permit_already_used'));
  void gate;
  void inner;
});

test('TG4b (HD-0007 condition 1) the S3 permit opens one gate once; its slot is not a command slot and cannot be reused', async (t) => {
  const r = run(t);
  const inner = new AsyncFakeLimaTransport();
  const p3 = permitFor(r, 'TRANSPORT_READY');
  // A command with the S3 permit before / after opening: the S3 plan has no Lima command.
  const first = RvLimaTransport.forTestLease(inner, r.lease, p3, { context: r.context, clock: r.next });
  assert.ok(first.ok);
  if (!first.ok) return;
  first.transport.bindStepPermit(p3);
  assert.deepEqual(await first.transport.run(cmd(r, 'version')), refused('effect_plan_exhausted'));
  // A second lease cannot open a gate with this lease's S3 permit.
  const s = run(t);
  assert.deepEqual(RvLimaTransport.forTestLease(new AsyncFakeLimaTransport(), s.lease, p3, { context: s.context, clock: s.next }), { ok: false, rule: 'permit_not_for_lease' });
  // A completed S3 permit whose slot was never used does not open a gate later.
  const u = run(t);
  const u3 = permitFor(u, 'TRANSPORT_READY');
  receiptOf(u3);
  assert.deepEqual(RvLimaTransport.forTestLease(new AsyncFakeLimaTransport(), u.lease, u3, { context: u.context, clock: u.next }), { ok: false, rule: 'permit_already_used' });
  assert.equal(inner.sim.commands.length, 0);
});

test('TG5 no Lima backend accepts the gate: it has no transport authority and no new authority value exists', (t) => {
  const r = run(t);
  const { gate } = opened(r);
  assert.equal(transportAuthorityOf(gate), undefined);
  assert.throws(() => new AsyncLimaBackend({ transport: gate as never, context: r.context, repositoryRoot: '/Users/op/src/phantom-repro', configDir: r.configDir, imagePath: '/Users/op/x.img', configWriter: new FakeConfigWriter(),
    guest: new FakeGuest(), ledger: new MemoryLedgerStore(), clock: new FakeClock(0, 7) }), (e: unknown) => e instanceof LimaBackendRefused && /transport_not_authorized/.test(String((e as Error).message)));
  const ta = fs.readFileSync(path.resolve(here, '../src/transport-authority.ts'), 'utf8');
  assert.ok(ta.includes("export type TransportAuthority = 'TEST_DOUBLE' | 'REAL_WITH_TEST_ADAPTER' | 'REAL_GATED';"));
});

test('TG6 (TEST proof limit) whoever holds the injected fake can call it directly: the gate is not a production authority', async (t) => {
  const r = run(t);
  const { gate, inner } = opened(r);
  await inner.run(cmd(r, 'version'));
  assert.equal(inner.sim.commands.length, 1, 'the fake ran without a permit: only a permit check inside the real command issuer would bind production effects');
  void gate;
});

test('TG7 / HD-0007 condition 2 B2_SMOKE_1VM and CANDIDATE_RUN stay refused; the gate and its tests name no OS binding, primitive or real factory', () => {
  assert.equal(EXECUTION_OPERATION, 'B2_SMOKE_1VM');
  assert.equal(REAL_EXECUTION_ENABLED, false);
  assert.deepEqual(productionExecutionCapabilities(undefined, CONTEXT).ok, false);
  const gate = fs.readFileSync(path.resolve(here, '../src/runtime-validation-rv-transport.ts'), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  const self = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l) && !l.includes('for (const token of')).join('\n');
  for (const token of ['os-process-binding', 'createNodeProcessPrimitive', 'SupervisedAsyncProcessAdapter', 'REAL_OPERATIONS', 'fromExecutionDecision', 'withTestAdapter(', 'recordTestTransport', 'recordTestProcessAdapter'])
    for (const [name, text] of [['gate', gate], ['test', self]] as const) assert.ok(!text.includes(token), `${name}: ${token}`);
  // The execution gate, the capability factory and the B2 orchestrators do not reference the gate.
  for (const f of ['execution-gate.ts', 'trusted-capabilities.ts', 'async-execution-orchestrator.ts', 'execution-orchestrator.ts', 'candidate-run-orchestrator.ts', 'lima-backend.ts'])
    assert.ok(!fs.readFileSync(path.resolve(here, '../src', f), 'utf8').includes('runtime-validation-rv-transport'), f);
});
