// Stage 2B WP6-4B1 (HD-0009): the TEST-only Phase B driver over a backend whose transport is the registered RV gate over
// an injected in-memory fake (AsyncFakeLimaTransport, scripted), with a synthetic ledger (MemoryLedgerStore), TEST grants,
// test-root registries and synthetic host files in fresh OS temporary directories (one fresh empty mkdtemp Lima home in
// /private/tmp for the socket path). Scripted results prove nothing about a real OS process. Nothing runs Lima, a
// process, a VM, a guest or the network.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { REAL_EXECUTION_ENABLED } from '../src/execution-gate.ts';
import { HostClockAdapter, type HostClockReading } from '../src/host-clock.ts';
import * as runner from '../src/index.ts';
import { AsyncLimaBackend, bindInstanceConfig, limaBackendProvenance, limaBackendTransportIs, type InstanceConfigBinding } from '../src/lima-backend.ts';
import { buildLedgerRecord, replayLedgerText, serializeLedgerRecord } from '../src/ledger.ts';
import { LIMA_VERSION_LINE, renderInstanceConfig, type LimaCommand } from '../src/lima-command.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import { bindConfigWriterToLease, bindPublishPermit, configWriterLeaseIs, publishedConfigOfLease } from '../src/runtime-validation-config-writer.ts';
import { acceptRuntimeValidation, admitRuntimeValidationCore, beginRuntimeValidationRun, checkPhaseBHostBinding, executeRuntimeValidation, leaseHostBindingView } from '../src/runtime-validation-entry.ts';
import { completeLeaseStep, leaseView, markLeaseRecoveryRequired, requestLeaseStep, revokeLeaseExecution, type LeaseStep } from '../src/runtime-validation-lease.ts';
import { beginPhaseBForTests, closePhaseBForTests, createVmPhaseBForTests, deleteVmPhaseBForTests, inspectPhaseBForTests, publishPhaseBForTests, type DriverStepResult } from '../src/runtime-validation-phase-b-driver.ts';
import { RvLimaTransport, isRvLimaTransport, rvTransportLeaseIs, rvTransportObservations } from '../src/runtime-validation-rv-transport.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { openTestRuntimeValidationConfigWriter } from '../src/testing/config-writer-for-tests.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { registerRvGateForTests } from '../src/testing/rv-transport-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { transportAuthorityOf } from '../src/transport-authority-view.ts';
import { AsyncFakeLimaTransport } from './support/async-fakes.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, tempDir, testKey } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeGuest, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeClock } from './support/p1bd-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcText = (f: string) => fs.readFileSync(path.resolve(here, '../src', f), 'utf8');
const ROOT_OK = () => [] as string[];
const TRIAL = Object.freeze({ trialIndex: 0, scenarioId: 'scenario-1', cell: 'P1', trialNumber: 1 });
type Script = ConstructorParameters<typeof AsyncFakeLimaTransport>[0];

function reading(epochMs: number, monotonicNs: bigint): HostClockReading {
  const s = [{ wallEpochMs: epochMs, monotonicNs }, { wallEpochMs: epochMs + 1, monotonicNs: monotonicNs + 1_000_000n }];
  const r = new HostClockAdapter({ sample: () => s.shift() }).read();
  if (!r.ok) assert.fail(r.rule);
  return r.reading;
}
function shortLimaHome(t: TestContext): string {
  const dir = fs.realpathSync(fs.mkdtempSync('/private/tmp/prl-'));
  fs.chmodSync(dir, 0o700);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
let nonceSeq = 0;
// A TEST run (grant, admission with a TEST host binding, lease) and the parts the driver needs.
// HD-0010: `writerImage` opens the one writer for the binding of another image (image B) in the same configuration
// directory; `evidenceDigest` gives the evidence (and so the host binding and the admission) another digest than the
// binding of image A. Both default to the WP6-4B1 world.
interface WorldOptions { readonly writerImage?: boolean; readonly evidenceDigest?: string }
function world(t: TestContext, script: Script = {}, opts: WorldOptions = {}) {
  const dir = tempDir(t, 'phantom-rc-pb-');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { mode: 0o700 });
  const cli = path.join(bin, 'limactl');
  fs.writeFileSync(cli, Buffer.from('#!/bin/sh\n# synthetic Lima CLI: never executed\n'), { mode: 0o700 });
  const image = path.join(dir, 'guest.img');
  fs.writeFileSync(image, Buffer.from('synthetic image bytes\n'), { mode: 0o600 });
  const limaHome = shortLimaHome(t);
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const configs = path.join(root, 'configs');
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => reg.close());
  const init = reg.initializeClock(reading(NOW - 300_000, 500_000_000n));
  if (!init.ok) assert.fail(init.rule);
  const key = testKey('hd-stage2b-runtime-validation-1');
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  const tree = readGuestAgentTree(repositoryRoot);
  if (!v2.ok || !tree.ok) assert.fail('integrity');
  nonceSeq += 1;
  const nonce = `d41b${nonceSeq.toString(16).padStart(28, '0')}`;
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
  fs.mkdirSync(configs, { mode: 0o700 });
  const binding = bindInstanceConfig(image, configs)! as InstanceConfigBinding;
  const imageB = path.join(dir, 'guest-other.img');
  const bindingB = bindInstanceConfig(imageB, configs)! as InstanceConfigBinding;
  const evidence = testPreflightEvidence('rv-1', {}, opts.evidenceDigest ?? binding.digest, { nonce, limaCliPath: cli, imagePath: image, limaHome, configDir: configs });
  const a = admitRuntimeValidationCore({ grant: g, evidence, privateDataRoot: root, limaHome, repositoryRoot }, ROOT_OK);
  if (!a.ok) assert.fail(JSON.stringify(a));
  let ms = NOW + 1_000;
  let ns = 2_000_000_000n;
  const clock = (): HostClockReading => { ms += 1_000; ns += 1_000_000_000n; return reading(ms, ns); };
  const l = beginRuntimeValidationRun(a.admission, { grant: g, registry: reg, reading: clock() });
  if (!l.ok) assert.fail(JSON.stringify(l));
  const w = openTestRuntimeValidationConfigWriter({ privateDataRoot: root, limaHome, repositoryRoot: repo, binding: opts.writerImage === true ? bindingB : binding }, ROOT_OK);
  if (!w.ok) assert.fail(JSON.stringify(w.rules));
  t.after(() => w.writer.close());
  const inner = new AsyncFakeLimaTransport(script);
  const context = Object.freeze({ ...CONTEXT, limactlPath: cli, limaHome });
  const ledger = new MemoryLedgerStore();
  return { admission: a.admission, lease: l.lease, writer: w.writer, binding, imageB, bindingB, inner, context, ledger, clock, image, configs, reg, resourceId: 'rv-1-trial-0' };
}
type World = ReturnType<typeof world>;
function backendOver(x: World, transport: unknown, writer: unknown = x.writer) {
  return new AsyncLimaBackend({ transport: transport as never, context: x.context, repositoryRoot: '/Users/op/src/phantom-repro', configDir: x.configs, imagePath: x.image, configWriter: writer as never,
    guest: new FakeGuest(), ledger: x.ledger, clock: new FakeClock(0, 7), hostChecks: PASSING_HOST_CHECKS, configBinding: x.binding });
}
// S3 (driver) -> register the gate -> the backend over it.
function begun(x: World) {
  const b = beginPhaseBForTests({ admission: x.admission, lease: x.lease, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image: x.image });
  if (!b.ok) assert.fail(b.rule);
  registerRvGateForTests(b.gate);
  return { gate: b.gate, backend: backendOver(x, b.gate) };
}
async function upToCreate(x: World) {
  const g = begun(x);
  const s4 = await inspectPhaseBForTests(g.gate, g.backend, x.writer);
  assert.ok(s4.ok, JSON.stringify(s4));
  const s6 = await publishPhaseBForTests(g.gate);
  assert.ok(s6.ok, JSON.stringify(s6));
  return g;
}
const state = (x: World) => leaseView(x.lease)!.state;
const ledgerOf = (x: World) => { const r = replayLedgerText(x.ledger.read()); if (!r.ok) assert.fail(r.rule); return r.view; };
const ops = (x: World) => x.inner.sim.commands.map((c: LimaCommand) => c.op);
const exited = (exitCode: number, stdout = '') => ({ status: 'EXITED', exitCode, stdout, stderr: '' });
// HD-0010: how far one driver run gets, as one comparable value (begin -> S4 -> S5/S6 -> S7). `published` names the
// digest S6 published: A (the binding of the host-binding image), B (the binding of image B), or none. `s7Commands`
// counts the commands the gate saw under the S7 permit (0 when a gate before the permit refused).
interface Outcome { readonly begin: string; readonly s4?: string; readonly s6?: string; readonly s7?: string; readonly published: 'A' | 'B' | 'none'; readonly s7Commands: number; readonly create: boolean; readonly state: string }
const stepOf = (r: DriverStepResult): string => (r.ok ? r.outcome : r.rule);
async function scenario(x: World, image: string): Promise<Outcome> {
  let gate: unknown;
  const tail = () => {
    const d = publishedConfigOfLease(x.lease)?.digest;
    return { s7Commands: (rvTransportObservations(gate) ?? []).filter((o) => o.step === 'VM_CREATED').length, published: d === undefined ? 'none' as const : d === x.binding.digest ? 'A' as const : d === x.bindingB.digest ? 'B' as const : 'none' as const, create: ops(x).includes('create'), state: state(x) };
  };
  const b = beginPhaseBForTests({ admission: x.admission, lease: x.lease, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image });
  if (!b.ok) return { begin: b.rule, ...tail() };
  gate = b.gate;
  registerRvGateForTests(b.gate);
  const s4 = await inspectPhaseBForTests(b.gate, backendOver(x, b.gate), x.writer);
  if (!s4.ok) return { begin: 'ok', s4: stepOf(s4), ...tail() };
  const s6 = await publishPhaseBForTests(b.gate);
  const s7 = await createVmPhaseBForTests(b.gate, TRIAL);
  return { begin: 'ok', s4: stepOf(s4), s6: stepOf(s6), s7: stepOf(s7), ...tail() };
}
const yamlIn = (x: World) => fs.readdirSync(x.configs).filter((n) => n.endsWith('.yaml'));

test('positive: S3-S11 through the mandatory gates; S6 publishes once, S7 verifies without writing, S10 deletes, S11 closes (synthetic)', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  const s7 = await createVmPhaseBForTests(g.gate, TRIAL);
  assert.deepEqual(s7, { origin: 'TEST', ok: true, step: 'VM_CREATED', outcome: 'SUCCEEDED' });
  const s10 = await deleteVmPhaseBForTests(g.gate);
  assert.deepEqual(s10, { origin: 'TEST', ok: true, step: 'VM_DELETED', outcome: 'SUCCEEDED' });
  const s11 = await closePhaseBForTests(g.gate);
  assert.deepEqual(s11, { origin: 'TEST', ok: true, step: 'RUN_CLOSED', outcome: 'SUCCEEDED' });
  assert.equal(state(x), 'CLOSED');
  assert.deepEqual(ops(x), ['version', 'list', 'list', 'create', 'list', 'delete', 'list']);
  assert.equal(ledgerOf(x).state, 'cleaned');
  assert.equal(leaseView(x.lease)!.revocation, undefined);
});

// A store that refuses one record kind (to show that the synthetic ledger is a separate condition).
function refusingStore(inner: MemoryLedgerStore, kind: string) {
  return { read: () => inner.read(), append: (text: string) => { if (text.includes(`"kind":"${kind}"`)) throw new Error('refused'); inner.append(text); }, truncateTo: (n: number) => inner.truncateTo(n) };
}
// Counts the list commands of one step so a script can answer the S7 listing differently.
const createScript = (create: (cmd: LimaCommand, s: InstanceType<typeof AsyncFakeLimaTransport>['sim']) => unknown): Script => ({
  override: (cmd, s) => (cmd.op === 'create' ? create(cmd, s) : undefined) as never,
});

test('CP2 S6 publishes once; S7 verifies the published file without writing it again (same inode, no second file)', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  const files = () => fs.readdirSync(x.configs).filter((n) => n.endsWith('.yaml'));
  assert.equal(files().length, 1);
  const file = path.join(x.configs, files()[0]!);
  const before = fs.statSync(file, { bigint: true });
  assert.ok((await createVmPhaseBForTests(g.gate, TRIAL)).ok);
  const after = fs.statSync(file, { bigint: true });
  assert.deepEqual([after.ino, after.mtimeNs, after.ctimeNs], [before.ino, before.mtimeNs, before.ctimeNs]);
  assert.equal(files().length, 1);
  assert.deepEqual(rvTransportObservations(g.gate)!.filter((o) => o.step === 'VM_CREATED').map((o) => o.op), ['list', 'create']);
});

test('MG1 the host-binding gate refuses before any creation (the published configuration replaced at the same path)', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  fs.writeFileSync(x.image, Buffer.from('replaced image bytes!\n'));
  const r = await createVmPhaseBForTests(g.gate, TRIAL);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.rule, /^host_binding:/);
  assert.ok(!ops(x).includes('create'));
  assert.equal(state(x), 'CLEANUP_ONLY');
});

test('MG1b the published configuration replaced or deleted after S6 is refused at S7 (identity / digest through the writer)', async (t) => {
  for (const change of ['replace', 'delete'] as const) {
    const x = world(t);
    const g = await upToCreate(x);
    const file = path.join(x.configs, fs.readdirSync(x.configs).find((n) => n.endsWith('.yaml'))!);
    const text = fs.readFileSync(file, 'utf8');
    fs.rmSync(file);
    if (change === 'replace') fs.writeFileSync(file, text, { mode: 0o600 });
    const r = await createVmPhaseBForTests(g.gate, TRIAL);
    assert.equal(r.ok, false, change);
    assert.match(r.ok ? '' : r.rule, /published_config_changed/, change);
    assert.ok(!ops(x).includes('create'), change);
  }
});

test('MG2 / MG3 (static) both gates are called in order and each refusal returns before createTrialVm (R-D2)', () => {
  const create = srcText('runtime-validation-phase-b-driver.ts').slice(srcText('runtime-validation-phase-b-driver.ts').indexOf('export function createVmPhaseBForTests('));
  const i1 = create.indexOf('checkPhaseBHostBinding(');
  const i2 = create.indexOf('checkVmCreationBinding(');
  assert.ok(i1 > 0 && i2 > i1 && create.indexOf('backend.createTrialVm(') > i2);
  // checkVmCreationBinding's own rules beyond the host binding (APPROVED writer, REAL_GATED transport) apply to a
  // production admission only, which cannot exist here: its refusal path is static only.
});

test('MG4 a backend over another transport than the lease gate is refused before any VM (C-BK)', async (t) => {
  const x = world(t);
  const b = beginPhaseBForTests({ admission: x.admission, lease: x.lease, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image: x.image });
  assert.ok(b.ok);
  if (!b.ok) return;
  registerRvGateForTests(b.gate);
  const other = backendOver(x, new AsyncFakeLimaTransport());
  assert.deepEqual(await inspectPhaseBForTests(b.gate, other, x.writer), { origin: 'TEST', ok: false, step: 'LIMA_INSPECTED', rule: 'backend_transport_not_lease_gate' });
  assert.deepEqual(await createVmPhaseBForTests(b.gate, TRIAL), { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'not_published' });
  assert.equal(x.inner.sim.commands.length, 0);
});

test('MG5 another writer, a lease of another run, a non-TEST lease or an unknown gate is refused', async (t) => {
  const x = world(t);
  const b = beginPhaseBForTests({ admission: x.admission, lease: x.lease, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image: x.image });
  assert.ok(b.ok);
  if (!b.ok) return;
  registerRvGateForTests(b.gate);
  const y = world(t);
  assert.equal(rvTransportLeaseIs(b.gate, x.lease), true);
  assert.equal(rvTransportLeaseIs(b.gate, y.lease), false, 'the gate serves only its own lease');
  assert.deepEqual(await inspectPhaseBForTests(b.gate, backendOver(x, b.gate), y.writer), { origin: 'TEST', ok: false, step: 'LIMA_INSPECTED', rule: 'backend_writer_mismatch' });
  const z = world(t);
  assert.deepEqual(beginPhaseBForTests({ admission: x.admission, lease: z.lease, inner: z.inner, context: z.context, clock: z.clock, ledger: z.ledger, resourceId: z.resourceId, image: z.image }), { ok: false, rule: 'lease_not_for_admission' });
  assert.deepEqual(beginPhaseBForTests({ admission: x.admission, lease: {}, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image: x.image }), { ok: false, rule: 'lease_not_test' });
  assert.deepEqual(beginPhaseBForTests({ admission: x.admission, lease: x.lease, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image: x.image }), { ok: false, rule: 'lease_driver_already_begun' });
  assert.deepEqual(await createVmPhaseBForTests({}, TRIAL), { origin: 'TEST', ok: false, step: 'DRIVER', rule: 'driver_not_begun' });
});

test('MG6 / RC1 one step at a time: a concurrent deletion during the creation is refused (driver_busy); R1 holds in the lease', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  const creating = createVmPhaseBForTests(g.gate, TRIAL);
  assert.deepEqual(await deleteVmPhaseBForTests(g.gate), { origin: 'TEST', ok: false, step: 'DRIVER', rule: 'driver_busy' });
  assert.ok((await creating).ok);
});

test('S7-1 SUCCEEDED needs the slots, an exit-0 create observation, the backend CREATED and the synthetic RESOURCE_CREATED', async (t) => {
  // A create that exits 0 at the fake but the ledger refuses RESOURCE_CREATED: not SUCCEEDED.
  const x = world(t);
  const inner = new MemoryLedgerStore();
  const y = { ...x, ledger: refusingStore(inner, 'RESOURCE_CREATED') as unknown as MemoryLedgerStore };
  const g = await upToCreate(y);
  const r = await createVmPhaseBForTests(g.gate, TRIAL);
  assert.equal(r.ok, false);
  assert.equal(leaseView(x.lease)!.state, 'CLEANUP_ONLY', 'UNKNOWN shrinks the lease');
});

test('S7-2 / S10-2 a create that definitely failed (exit 1): S7 FAILED, and S10 may close on the listing alone', async (t) => {
  const x = world(t, createScript(() => exited(1, '')));
  const g = await upToCreate(x);
  assert.deepEqual(await createVmPhaseBForTests(g.gate, TRIAL), { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'step_failed' });
  assert.deepEqual(await deleteVmPhaseBForTests(g.gate), { origin: 'TEST', ok: true, step: 'VM_DELETED', outcome: 'SUCCEEDED' });
  assert.deepEqual(rvTransportObservations(g.gate)!.filter((o) => o.step === 'VM_DELETED').map((o) => o.op), ['list']);
  assert.ok((await closePhaseBForTests(g.gate)).ok);
  assert.equal(state(x), 'CLOSED');
});

test('S10-3 a failed create that left a VM: the listing shows it, so S10 needs the whole deletion', async (t) => {
  const x = world(t, createScript((cmd, s) => { s.instances.set(cmd.argv[4] as string, { config: {}, running: false }); return exited(1, ''); }));
  const g = await upToCreate(x);
  assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
  assert.ok((await deleteVmPhaseBForTests(g.gate)).ok);
  assert.deepEqual(rvTransportObservations(g.gate)!.filter((o) => o.step === 'VM_DELETED').map((o) => o.op), ['list', 'delete', 'list']);
});

test('S7-3 / UL1 (HD-0008 §2) a create whose result is unknown that later creates the VM: S10 never closes, even after a deletion', async (t) => {
  const x = world(t, createScript((cmd, s) => { s.instances.set(cmd.argv[4] as string, { config: {}, running: false }); return { status: 'TIMED_OUT' }; }));
  const g = await upToCreate(x);
  assert.deepEqual(await createVmPhaseBForTests(g.gate, TRIAL), { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'step_unknown' });
  const r = await deleteVmPhaseBForTests(g.gate);
  assert.deepEqual(r, { origin: 'TEST', ok: false, step: 'VM_DELETED', rule: 'step_unknown' });
  assert.ok(ops(x).includes('delete'), 'the backend deleted the late VM, which is still not proof that the creation ended');
  assert.equal(state(x), 'RECOVERY_REQUIRED');
  assert.equal((await closePhaseBForTests(g.gate)).ok, false);
});

test('UL2 / S10-9 a create whose result is unknown and a listing without the VM: still RECOVERY_REQUIRED, never CLOSED', async (t) => {
  for (const result of [{ status: 'TIMED_OUT' }, { status: 'FAILED_TO_RUN' }, { odd: true }]) {
    const x = world(t, createScript(() => result));
    const g = await upToCreate(x);
    await createVmPhaseBForTests(g.gate, TRIAL);
    const r = await deleteVmPhaseBForTests(g.gate);
    assert.equal(r.ok, false, JSON.stringify(result));
    assert.equal(state(x), 'RECOVERY_REQUIRED', JSON.stringify(result));
    assert.equal((await closePhaseBForTests(g.gate)).ok, false);
  }
});

test('S7-4 / S10-1 a creation stopped before the create command (NOT_ISSUED): S10 closes on the listing', async (t) => {
  let lists = 0;
  const x = world(t, { override: (cmd) => (cmd.op === 'list' && ++lists === 2 ? exited(0, `${JSON.stringify({ name: 'prc-ffffffffffffffff', status: 'Stopped', config: {} })}\n`) : undefined) as never });
  const g = await upToCreate(x);
  // FAILED (no create observation), not a refused SUCCEEDED (effects_incomplete).
  assert.deepEqual(await createVmPhaseBForTests(g.gate, TRIAL), { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'step_failed' });
  assert.ok(!ops(x).includes('create'));
  assert.ok((await deleteVmPhaseBForTests(g.gate)).ok);
  assert.ok((await closePhaseBForTests(g.gate)).ok);
});

test('S10-7 an unconfirmed observation during the deletion (delete timed out): RECOVERY_REQUIRED', async (t) => {
  const x = world(t, { override: (cmd) => (cmd.op === 'delete' ? { status: 'TIMED_OUT' } : undefined) as never });
  const g = await upToCreate(x);
  assert.ok((await createVmPhaseBForTests(g.gate, TRIAL)).ok);
  assert.equal((await deleteVmPhaseBForTests(g.gate)).ok, false);
  assert.equal(state(x), 'RECOVERY_REQUIRED');
});

test('S10-10 an unconfirmed observation of an earlier step (the S7 listing timed out, no create): S10 never SUCCEEDED', async (t) => {
  let lists = 0;
  const x = world(t, { override: (cmd) => (cmd.op === 'list' && ++lists === 2 ? { status: 'TIMED_OUT' } : undefined) as never });
  const g = await upToCreate(x);
  assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
  assert.ok(!ops(x).includes('create'));
  assert.ok(rvTransportObservations(g.gate)!.some((o) => o.step === 'VM_CREATED' && o.op === 'list' && o.result === 'UNCONFIRMED'));
  assert.equal((await deleteVmPhaseBForTests(g.gate)).ok, false);
  assert.equal(state(x), 'RECOVERY_REQUIRED');
  assert.equal((await closePhaseBForTests(g.gate)).ok, false);
});

test('UL3 a create whose fake throws: the gate records UNCONFIRMED, S7 UNKNOWN, S10 RECOVERY_REQUIRED (never closed on a listing)', async (t) => {
  const x = world(t, createScript(() => { throw new Error('synthetic create failure'); }));
  const g = await upToCreate(x);
  assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
  assert.deepEqual(rvTransportObservations(g.gate)!.filter((o) => o.op === 'create').map((o) => o.result), ['UNCONFIRMED']);
  assert.equal((await deleteVmPhaseBForTests(g.gate)).ok, false);
  assert.equal(state(x), 'RECOVERY_REQUIRED');
  assert.equal((await closePhaseBForTests(g.gate)).ok, false);
});

test('S10-11 delete exits 0 but the VM is still listed: the backend does not report DELETED, so S10 is not SUCCEEDED', async (t) => {
  const x = world(t, { override: (cmd) => (cmd.op === 'delete' ? exited(0, '') : undefined) as never });
  const g = await upToCreate(x);
  assert.ok((await createVmPhaseBForTests(g.gate, TRIAL)).ok);
  assert.deepEqual(rvTransportObservations(g.gate)!.filter((o) => o.step === 'VM_DELETED'), []);
  assert.equal((await deleteVmPhaseBForTests(g.gate)).ok, false);
  const del = rvTransportObservations(g.gate)!.filter((o) => o.step === 'VM_DELETED');
  assert.deepEqual(del.map((o) => `${o.op}:${o.result}`), ['list:EXITED_0', 'delete:EXITED_0', 'list:EXITED_0'], 'every command exited 0');
  assert.equal(state(x), 'RECOVERY_REQUIRED');
  assert.equal((await closePhaseBForTests(g.gate)).ok, false);
});

test('S10-8 the backend DELETED but the synthetic ledger refuses DELETE_VERIFIED: RECOVERY_REQUIRED, not closable', async (t) => {
  const x = world(t);
  const inner = new MemoryLedgerStore();
  const y = { ...x, ledger: refusingStore(inner, 'DELETE_VERIFIED') as unknown as MemoryLedgerStore };
  const g = await upToCreate(y);
  assert.ok((await createVmPhaseBForTests(g.gate, TRIAL)).ok);
  assert.deepEqual(await deleteVmPhaseBForTests(g.gate), { origin: 'TEST', ok: false, step: 'VM_DELETED', rule: 'ledger_delete_verified_refused' });
  assert.equal(state(x), 'RECOVERY_REQUIRED');
  assert.equal((await closePhaseBForTests(g.gate)).ok, false);
});

test('EV-1 / PX2 driver results are origin TEST; they are no execution record; the production entry stays REFUSED', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  const r = await createVmPhaseBForTests(g.gate, TRIAL);
  assert.equal(r.origin, 'TEST');
  assert.ok(Object.isFrozen(r));
  assert.equal(acceptRuntimeValidation(r).decision, 'NOT_ACCEPTED');
  assert.deepEqual(executeRuntimeValidation(x.admission), { result: 'REFUSED', rules: ['admission_not_production', 'runtime_validation_entry_not_implemented'] });
  assert.equal(REAL_EXECUTION_ENABLED, false);
});

test('RG-1-RG-6 only a brand-checked RV gate is registered, once; it stays TEST_DOUBLE and reaches no production effect', async (t) => {
  const x = world(t);
  const b = beginPhaseBForTests({ admission: x.admission, lease: x.lease, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image: x.image });
  assert.ok(b.ok);
  if (!b.ok) return;
  assert.ok(isRvLimaTransport(b.gate));
  const realOverFake = asyncRealTransportWithFakeAdapterForTests({ run: async () => ({}) } as never, x.context);
  for (const bad of [{}, { ...b.gate }, new Proxy(b.gate, {}), Object.create(b.gate) as object, realOverFake, new AsyncFakeLimaTransport()])
    assert.throws(() => registerRvGateForTests(bad), /not_an_rv_gate/);
  registerRvGateForTests(b.gate);
  assert.throws(() => registerRvGateForTests(b.gate), /rv_gate_already_registered/);
  assert.equal(transportAuthorityOf(b.gate), 'TEST_DOUBLE');
  const backend = backendOver(x, b.gate);
  assert.equal(limaBackendProvenance(backend)!.realTransport, false);
  assert.equal(limaBackendProvenance(backend)!.transportAuthority, 'TEST_DOUBLE');
  assert.deepEqual(executeRuntimeValidation(x.admission).result, 'REFUSED');
  assert.ok(!(b.gate instanceof Object && 'authorityOf' in b.gate));
  void RvLimaTransport;
});

test('BK-1-BK-4 limaBackendTransportIs is an identity check; the package entry exports exactly one more name (236)', (t) => {
  const x = world(t);
  const b = beginPhaseBForTests({ admission: x.admission, lease: x.lease, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image: x.image });
  assert.ok(b.ok);
  if (!b.ok) return;
  registerRvGateForTests(b.gate);
  const backend = backendOver(x, b.gate);
  assert.equal(limaBackendTransportIs(backend, b.gate), true);
  for (const other of [new Proxy(b.gate, {}), { ...b.gate }, new AsyncFakeLimaTransport(), undefined, null]) assert.equal(limaBackendTransportIs(backend, other), false);
  for (const notBackend of [{}, undefined, new Proxy(backend, {})]) assert.equal(limaBackendTransportIs(notBackend, b.gate), false);
  const names = Object.keys(runner);
  assert.equal(names.length, 236);
  assert.ok(names.includes('limaBackendTransportIs'));
});

// --- HD-0010 (F-64B-6, F-64B-3) ---------------------------------------------------------------------------------
// Image A: the host-binding image (digest A, the admission's digest). Image B: another image in the same configuration
// directory (digest B); the writer is opened for its binding.

test('T-G3b-1 (F-64B-6) a driver image other than the host-binding image is refused at begin, before any effect', async (t) => {
  const x = world(t, {}, { writerImage: true });
  assert.equal(leaseHostBindingView(x.lease)!.imagePath, x.image, 'image A is the host-binding image');
  assert.equal((x.admission as { vmConfigDigest: string }).vmConfigDigest, x.binding.digest, 'digest A is the admission digest');
  assert.notEqual(x.bindingB.digest, x.binding.digest);
  const o = await scenario(x, x.imageB);
  // Checked before the whole outcome (HD-0010 mutations): no create and no S7 command, whichever gate refused.
  assert.equal(o.create, false, 'no create');
  assert.equal(o.s7Commands, 0, 'no S7 command');
  assert.deepEqual(o, { begin: 'image_not_host_binding', published: 'none', s7Commands: 0, create: false, state: 'EXECUTION' });
  // No effect: no command reached the fake, nothing was written, the lease took no step, the writer is not bound.
  assert.equal(x.inner.sim.commands.length, 0);
  assert.deepEqual(yamlIn(x), []);
  assert.deepEqual(leaseView(x.lease)!.completed, []);
  assert.equal(configWriterLeaseIs(x.writer, x.lease), false);
  // No S3 permit was requested and no driver was registered: the same lease still begins with image A.
  const again = beginPhaseBForTests({ admission: x.admission, lease: x.lease, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image: x.image });
  assert.equal(again.ok, true);
  // The lease is not usable for another run's admission.
  const y = world(t);
  assert.deepEqual(beginPhaseBForTests({ admission: y.admission, lease: x.lease, inner: y.inner, context: y.context, clock: y.clock, ledger: y.ledger, resourceId: y.resourceId, image: x.image }), { ok: false, rule: 'lease_driver_already_begun' });
  const z = world(t, {}, { writerImage: true });
  assert.deepEqual(beginPhaseBForTests({ admission: y.admission, lease: z.lease, inner: z.inner, context: z.context, clock: z.clock, ledger: z.ledger, resourceId: z.resourceId, image: z.image }), { ok: false, rule: 'lease_not_for_admission' });
  assert.deepEqual(beginPhaseBForTests({ admission: z.admission, lease: z.lease, inner: z.inner, context: z.context, clock: z.clock, ledger: z.ledger, resourceId: z.resourceId, image: 42 as unknown as string }), { ok: false, rule: 'driver_input_invalid' });
  assert.equal(z.inner.sim.commands.length, 0);
});

test('T-G3b-2 a published configuration whose digest is not the host binding digest is refused by the S7 host-binding check (lease API, no driver)', (t) => {
  const x = world(t, {}, { writerImage: true });
  const step = (s: LeaseStep, previous?: object, target?: string): object => {
    const p = requestLeaseStep(x.lease, s, { ...(previous === undefined ? {} : { previous }), reading: x.clock(), ...(target === undefined ? {} : { target }) });
    if (!p.ok) assert.fail(`${s}: ${p.rule}`);
    return p.permit;
  };
  const done = (p: object): object => {
    const c = completeLeaseStep(p, 'SUCCEEDED');
    if (!c.ok || c.receipt === undefined) assert.fail(JSON.stringify(c));
    return c.receipt;
  };
  const s4 = done(step('LIMA_INSPECTED', done(step('TRANSPORT_READY'))));
  const p5 = step('WRITER_OPENED', s4);
  assert.deepEqual(bindConfigWriterToLease(x.writer, x.lease, p5, x.clock()), { ok: true });
  const p6 = step('CONFIG_PUBLISHED', done(p5));
  assert.deepEqual(bindPublishPermit(x.writer, x.lease, p6, x.clock), { ok: true });
  assert.equal(x.writer.write(`${x.configs}/prc-0123456789abcdef.yaml`, renderInstanceConfig(x.imageB)!), 'WRITTEN');
  done(p6);
  assert.equal(publishedConfigOfLease(x.lease)!.digest, x.bindingB.digest, 'digest B is published');
  const backend = backendOver(x, new AsyncFakeLimaTransport());
  assert.deepEqual(checkPhaseBHostBinding(x.lease, backend, 'S7', x.writer), ['published_config_digest_mismatch']);
  assert.equal(state(x), 'CLEANUP_ONLY');
});

test('T-G3b-3 (F-64B-6) image A with a writer for image B: S6 publishes nothing (the writer refuses the text), S7 is not reached', async (t) => {
  const x = world(t, {}, { writerImage: true });
  assert.deepEqual(await scenario(x, x.image), { begin: 'ok', s4: 'SUCCEEDED', s6: 'step_failed', s7: 'not_published', published: 'none', s7Commands: 0, create: false, state: 'CLEANUP_ONLY' });
  assert.deepEqual(yamlIn(x), []);
});

test('T-G3c a published configuration changed after S6 (content, replacement, deletion): S7 refuses, nothing is created or rewritten', async (t) => {
  for (const change of ['modify', 'replace', 'delete'] as const) {
    const x = world(t);
    const g = await upToCreate(x);
    const file = path.join(x.configs, yamlIn(x)[0]!);
    const text = fs.readFileSync(file, 'utf8');
    if (change === 'modify') { fs.chmodSync(file, 0o600); fs.appendFileSync(file, '# changed\n'); }
    if (change !== 'modify') fs.rmSync(file);
    if (change === 'replace') fs.writeFileSync(file, text, { mode: 0o600 });
    const r = await createVmPhaseBForTests(g.gate, TRIAL);
    // The order matters for the mutations (HD-0010): the create absence and the file are checked before the rule.
    assert.ok(!ops(x).includes('create'), `${change}: no create`);
    if (change === 'delete') assert.equal(fs.existsSync(file), false, `${change}: not republished`);
    else assert.equal(fs.readFileSync(file, 'utf8'), change === 'modify' ? `${text}# changed\n` : text, `${change}: not rewritten`);
    // No S7 command at all: a gate before the S7 permit refused (Gate 1, or Gate 3 when Gate 1 is weakened).
    assert.deepEqual(rvTransportObservations(g.gate)!.filter((o) => o.step === 'VM_CREATED'), [], `${change}: no S7 command`);
    assert.equal(state(x), 'CLEANUP_ONLY', change);
    assert.deepEqual(r, { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'host_binding:published_config_changed' }, change);
  }
});

test('T-G2 an admission digest other than the backend binding digest is refused at S4 (backend binding vs host binding)', async (t) => {
  const x = world(t, {}, { evidenceDigest: `sha256:${'a'.repeat(64)}` });
  assert.notEqual((x.admission as { vmConfigDigest: string }).vmConfigDigest, x.binding.digest);
  const o = await scenario(x, x.image);
  assert.equal(o.create, false, 'no create');
  assert.equal(o.s7Commands, 0, 'no S7 command');
  assert.deepEqual(o, { begin: 'ok', s4: 'backend_config_not_bound_to_host_binding', published: 'none', s7Commands: 0, create: false, state: 'CLEANUP_ONLY' });
});

// --- HD-0012 (WP6-4B2-α, F-64B-7): a refused S7 leaves EXECUTION -------------------------------------------------
// Gates 2-4 refuse only in states that Gate 1 refuses first (HD-0010 addendum §5), so these tests state the property for
// every refused S7 call; the fault-injection mutations of HD-0012 force each gate to refuse and check it.
const GATE_2_TO_4 = (rule: string) => rule.startsWith('vm_creation_binding:') || rule === 'published_config_mismatch' || rule === 'lease_gate_mismatch';
const createsIn = (x: World) => ops(x).filter((o) => o === 'create').length;
async function refusedS7Holds(t: TestContext, x: World, gate: RvLimaTransport, r: DriverStepResult, before: string, creates: number): Promise<void> {
  assert.equal(r.ok, false);
  if (r.ok) return;
  const v = leaseView(x.lease)!;
  t.diagnostic(`refused S7: rule=${r.rule} before=${before} after=${v.state}`);
  assert.notEqual(v.state, 'EXECUTION', `${r.rule}: a refused S7 leaves EXECUTION`);
  if (GATE_2_TO_4(r.rule)) {
    const unconfirmed = rvTransportObservations(gate)!.some((o) => o.result === 'UNCONFIRMED');
    assert.equal(v.state, before === 'RECOVERY_REQUIRED' || unconfirmed ? 'RECOVERY_REQUIRED' : 'CLEANUP_ONLY', `${r.rule}: unconfirmed=${unconfirmed}, before=${before}`);
    if (before === 'EXECUTION' && !unconfirmed) assert.equal(v.revocation, `vm_creation_gate_${r.rule}`);
    if (before !== 'RECOVERY_REQUIRED' && unconfirmed) assert.equal(v.recovery, `vm_creation_gate_${r.rule}`);
  }
  // The same lease never reaches a create again.
  const again = await createVmPhaseBForTests(gate, TRIAL);
  t.diagnostic(`retry S7: ${again.ok ? 'ok' : again.rule} state=${leaseView(x.lease)!.state}`);
  assert.equal(again.ok, false, 'the retry is refused');
  assert.equal(createsIn(x), creates, 'the retry issues no create');
  assert.notEqual(leaseView(x.lease)!.state, 'EXECUTION', 'still not EXECUTION after the retry');
}

test('T-F7-1 S7 with no effect issued: SUCCEEDED as before, or, when refused, CLEANUP_ONLY and no create on a retry', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  const r = await createVmPhaseBForTests(g.gate, TRIAL);
  if (r.ok) {
    assert.deepEqual(r, { origin: 'TEST', ok: true, step: 'VM_CREATED', outcome: 'SUCCEEDED' }, 'the normal path is unchanged');
    assert.equal(createsIn(x), 1);
    return;
  }
  await refusedS7Holds(t, x, g.gate, r, 'EXECUTION', createsIn(x));
});

test('T-F7-2 a refused S7 after an UNCONFIRMED observation (the S7 listing timed out): never CLEANUP_ONLY by a gate, no create', async (t) => {
  let lists = 0;
  const x = world(t, { override: (cmd) => (cmd.op === 'list' && ++lists === 2 ? { status: 'TIMED_OUT' } : undefined) as never });
  const g = await upToCreate(x);
  assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
  assert.ok(rvTransportObservations(g.gate)!.some((o) => o.result === 'UNCONFIRMED'));
  assert.equal(createsIn(x), 0);
  const before = state(x);
  const r = await createVmPhaseBForTests(g.gate, TRIAL);
  await refusedS7Holds(t, x, g.gate, r, before, 0);
});

test('T-F7-3 a refused S7 after an UNKNOWN create keeps RECOVERY_REQUIRED (monotonic) and issues no second create', async (t) => {
  const x = world(t, createScript((cmd, s) => { s.instances.set(cmd.argv[4] as string, { config: {}, running: false }); return { status: 'TIMED_OUT' }; }));
  const g = await upToCreate(x);
  assert.deepEqual(await createVmPhaseBForTests(g.gate, TRIAL), { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'step_unknown' });
  await deleteVmPhaseBForTests(g.gate);
  assert.equal(state(x), 'RECOVERY_REQUIRED');
  const r = await createVmPhaseBForTests(g.gate, TRIAL);
  await refusedS7Holds(t, x, g.gate, r, 'RECOVERY_REQUIRED', 1);
  assert.equal(state(x), 'RECOVERY_REQUIRED', 'never back from RECOVERY_REQUIRED');
});

test('T-F7-4 a Gate 1 refusal: CLEANUP_ONLY, and a retry on the same lease issues no create', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  const file = path.join(x.configs, yamlIn(x)[0]!);
  fs.chmodSync(file, 0o600);
  fs.appendFileSync(file, '# changed\n');
  const r = await createVmPhaseBForTests(g.gate, TRIAL);
  assert.deepEqual(r, { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'host_binding:published_config_changed' });
  assert.equal(state(x), 'CLEANUP_ONLY');
  await refusedS7Holds(t, x, g.gate, r, 'EXECUTION', 0);
});

test('T-F7-5 (static) Gates 2-4 return into one refusal that leaves EXECUTION; the lease revokes only from EXECUTION', () => {
  const d = srcText('runtime-validation-phase-b-driver.ts');
  const create = d.slice(d.indexOf('export function createVmPhaseBForTests('), d.indexOf('export function deleteVmPhaseBForTests('));
  const at = (s: string) => create.indexOf(s);
  const open = at('const refusal = ((): DriverStepResult | undefined => {');
  const g2 = at('const vc = checkVmCreationBinding(d.admission, backend, writer);');
  const g3 = at("return no('VM_CREATED', 'published_config_mismatch');");
  const g4 = at("return no('VM_CREATED', 'lease_gate_mismatch');");
  const close = at('      return undefined;\n    })();');
  const apply = at('if (refusal !== undefined) return refuseVmCreation(d, refusal);');
  const call = at('await backend.createTrialVm(');
  assert.ok(at("const hb = checkPhaseBHostBinding(d.lease, backend, 'S7', writer);") < open && open < g2 && g2 < g3 && g3 < g4 && g4 < close && close < apply && apply < call);
  const fn = d.slice(d.indexOf('function refuseVmCreation('), d.indexOf('export function createVmPhaseBForTests('));
  assert.ok(fn.includes("if (seen === undefined || seen.some((o) => o.result === 'UNCONFIRMED')) markLeaseRecoveryRequired(d.lease, reason);"));
  assert.ok(fn.includes('else revokeLeaseExecution(d.lease, reason);'));
  const lease = srcText('runtime-validation-lease.ts');
  assert.ok(lease.includes("function revoke(r: LeaseRecord, reason: string): void {\n  if (r.state === 'EXECUTION') {"));
  assert.ok(lease.includes("function toRecovery(r: LeaseRecord, reason: string): void {\n  if (r.state !== 'RECOVERY_REQUIRED') {"));
});

// --- HD-0014 (WP6-4B2-β0, F-64B-9 / F-64B-11): permit -> write-ahead ledger -> effect, at S7 and at S10 ------------------
// A ledger store that refuses every record whose canonical text contains `needle` (the records are canonical JSON).
function refusingText(inner: MemoryLedgerStore, needle: string) {
  return { read: () => inner.read(), append: (text: string) => { if (text.includes(needle)) throw new Error('refused'); inner.append(text); }, truncateTo: (n: number) => inner.truncateTo(n) };
}
const withLedger = (x: World, store: object): World => ({ ...x, ledger: store as unknown as MemoryLedgerStore });
const deletesIn = (x: World) => ops(x).filter((o) => o === 'delete').length;
// Up to a created VM (S7 SUCCEEDED), on the given world.
async function upToCreated(x: World) {
  const g = await upToCreate(x);
  assert.deepEqual(await createVmPhaseBForTests(g.gate, TRIAL), { origin: 'TEST', ok: true, step: 'VM_CREATED', outcome: 'SUCCEEDED' });
  return g;
}

test('T-B0-1 (F-64B-9) a refused S7 permit leaves the ledger unchanged; S10 then finds no resource intent and writes nothing', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  assert.equal(revokeLeaseExecution(x.lease, 'operator_stop'), 'CLEANUP_ONLY');
  const before = x.ledger.read();
  const r = await createVmPhaseBForTests(g.gate, TRIAL);
  assert.deepEqual(r, { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'lease_execution_revoked' });
  assert.equal(x.ledger.read(), before, 'no TRANSITION and no RESOURCE_INTENT without the permit');
  assert.equal(leaseView(x.lease)!.cleanupTarget, undefined);
  assert.equal(createsIn(x), 0);
  assert.deepEqual(await deleteVmPhaseBForTests(g.gate), { origin: 'TEST', ok: false, step: 'VM_DELETED', rule: 'no_resource_intent' });
  assert.equal(x.ledger.read(), before, 'S10 writes nothing either');
  assert.equal(deletesIn(x), 0);
});

for (const [id, needle, ledgerState] of [['T-B0-2', '"to":"starting"', 'ready'], ['T-B0-3', '"kind":"RESOURCE_INTENT"', 'starting']] as const) {
  test(`${id} (F-64B-9) the S7 write-ahead record ${needle} cannot be written after the permit: no effect, permit FAILED, RECOVERY_REQUIRED`, async (t) => {
    const x0 = world(t);
    const x = withLedger(x0, refusingText(x0.ledger, needle));
    const g = await upToCreate(x);
    const r = await createVmPhaseBForTests(g.gate, TRIAL);
    assert.deepEqual(r, { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'ledger_intent_refused' });
    assert.equal(createsIn(x), 0, 'no create');
    assert.deepEqual(rvTransportObservations(g.gate)!.filter((o) => o.step === 'VM_CREATED'), [], 'no S7 command');
    const v = leaseView(x.lease)!;
    assert.equal(v.cleanupTarget, publishedConfigOfLease(x.lease)!.vmName, 'the permit was granted (cleanup target recorded) before the ledger');
    assert.equal(v.revocation, 'VM_CREATED_failed', 'the permit was completed FAILED (no longer pending)');
    assert.equal(v.state, 'RECOVERY_REQUIRED');
    assert.equal(v.recovery, 'ledger_intent_refused');
    assert.equal(ledgerOf(x).state, ledgerState);
    assert.equal(ledgerOf(x).resources.length, 0, 'no resource intent');
    // No retry and no second effect on this lease.
    assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
    assert.equal((await deleteVmPhaseBForTests(g.gate)).ok, false);
    assert.equal(createsIn(x) + deletesIn(x), 0);
    assert.equal(state(x), 'RECOVERY_REQUIRED');
  });
}

test('T-B0-4 (F-64B-9) S7 before S6 (not_published) leaves EXECUTION; driver_busy does not interfere with a running S7', async (t) => {
  const x = world(t);
  const g = begun(x);
  assert.ok((await inspectPhaseBForTests(g.gate, g.backend, x.writer)).ok);
  assert.deepEqual(await createVmPhaseBForTests(g.gate, TRIAL), { origin: 'TEST', ok: false, step: 'VM_CREATED', rule: 'not_published' });
  assert.equal(state(x), 'CLEANUP_ONLY');
  assert.equal(leaseView(x.lease)!.revocation, 'vm_creation_not_published');
  assert.equal(createsIn(x), 0);
  // driver_busy: a second S7 during a running S7 is refused and the running one still succeeds.
  const y = world(t);
  const h = await upToCreate(y);
  const running = createVmPhaseBForTests(h.gate, TRIAL);
  assert.deepEqual(await createVmPhaseBForTests(h.gate, TRIAL), { origin: 'TEST', ok: false, step: 'DRIVER', rule: 'driver_busy' });
  assert.equal(state(y), 'EXECUTION', 'driver_busy changes nothing');
  assert.deepEqual(await running, { origin: 'TEST', ok: true, step: 'VM_CREATED', outcome: 'SUCCEEDED' });
  assert.equal(createsIn(y), 1);
});

test('T-B0-5 (F-64B-11) a refused S10 permit writes no DELETE_REQUESTED and issues no delete; RECOVERY_REQUIRED stays', async (t) => {
  const x = world(t);
  const g = await upToCreated(x);
  markLeaseRecoveryRequired(x.lease, 'operator_stop');
  const before = x.ledger.read();
  const r = await deleteVmPhaseBForTests(g.gate);
  assert.equal(r.ok, false);
  assert.equal(r.ok ? '' : r.rule, 'lease_recovery_required');
  assert.equal(x.ledger.read(), before, 'no TRANSITION and no DELETE_REQUESTED without the permit');
  assert.equal(deletesIn(x), 0);
  assert.equal(state(x), 'RECOVERY_REQUIRED');
  assert.equal(leaseView(x.lease)!.recovery, 'operator_stop');
});

for (const [id, needle, ledgerState] of [['T-B0-6', '"to":"failed"', 'starting'], ['T-B0-7', '"to":"cleaning"', 'failed'], ['T-B0-8', '"kind":"DELETE_REQUESTED"', 'cleaning']] as const) {
  test(`${id} (F-64B-11) the S10 write-ahead record ${needle} cannot be written after the permit: no delete, permit FAILED, RECOVERY_REQUIRED, no retry`, async (t) => {
    const x0 = world(t);
    const x = withLedger(x0, refusingText(x0.ledger, needle));
    const g = await upToCreated(x);
    const r = await deleteVmPhaseBForTests(g.gate);
    assert.deepEqual(r, { origin: 'TEST', ok: false, step: 'VM_DELETED', rule: 'ledger_delete_request_refused' });
    assert.equal(deletesIn(x), 0, 'no delete');
    assert.deepEqual(rvTransportObservations(g.gate)!.filter((o) => o.step === 'VM_DELETED'), [], 'no S10 command');
    const v = leaseView(x.lease)!;
    assert.equal(v.state, 'RECOVERY_REQUIRED');
    assert.equal(v.recovery, 'VM_DELETED_failed', 'the S10 permit was completed FAILED (no longer pending)');
    assert.equal(ledgerOf(x).state, ledgerState);
    assert.equal(ledgerOf(x).resources[0]!.status, 'CREATED', 'the VM is still recorded, never assumed deleted');
    // A partial transition gives no retry: the lease refuses, nothing is issued.
    const again = await deleteVmPhaseBForTests(g.gate);
    assert.equal(again.ok, false);
    assert.equal(deletesIn(x), 0);
    assert.equal((await closePhaseBForTests(g.gate)).ok, false);
    assert.equal(state(x), 'RECOVERY_REQUIRED');
  });
}

test('T-B0-9 (static) S7 and S10 request the permit before the write-ahead ledger; a ledger failure completes the permit, then RECOVERY_REQUIRED', () => {
  const d = srcText('runtime-validation-phase-b-driver.ts');
  const create = d.slice(d.indexOf('export function createVmPhaseBForTests('), d.indexOf('export function deleteVmPhaseBForTests('));
  const c = (s: string) => create.indexOf(s);
  assert.ok(c("if (refusal !== undefined) return refuseVmCreation(d, refusal);") < c("const p7 = permit(d, 'VM_CREATED', d.receipt, d.vmName);"));
  assert.ok(c("const p7 = permit(d, 'VM_CREATED', d.receipt, d.vmName);") < c("transition(d, 'ready', 'starting', 'TRIAL_START')"));
  assert.ok(c("transition(d, 'ready', 'starting', 'TRIAL_START')") < c("appendLedger(d, 'RESOURCE_INTENT'") && c("appendLedger(d, 'RESOURCE_INTENT'") < c('await backend.createTrialVm('));
  const del = d.slice(d.indexOf('export function deleteVmPhaseBForTests('), d.indexOf('export function closePhaseBForTests('));
  const e = (s: string) => del.indexOf(s);
  assert.ok(e("checkPhaseBHostBinding(d.lease, backend, 'S10')") < e("const p10 = permit(d, 'VM_DELETED', undefined, d.vmName);"));
  assert.ok(e("const p10 = permit(d, 'VM_DELETED', undefined, d.vmName);") < e("transition(d, 'starting', 'failed'"));
  assert.ok(e("appendLedger(d, 'DELETE_REQUESTED'") > 0 && e("appendLedger(d, 'DELETE_REQUESTED'") < e('await backend.deleteTrialVm('));
  const fn = d.slice(d.indexOf('function ledgerRefused('), d.indexOf('function refuseVmCreation('));
  assert.ok(fn.indexOf("completeLeaseStep(p, 'FAILED');") > 0 && fn.indexOf("completeLeaseStep(p, 'FAILED');") < fn.indexOf('markLeaseRecoveryRequired(d.lease, rule);'));
});

// --- HD-0016 (F-64B-12): a run without any VM effect closes through the cancellation path --------------------------
// C1 lease CLEANUP_ONLY, C2 no cleanup target, C3 no pending permit (the lease), C4 no ledger resource, C5 no
// UNCONFIRMED observation, C6 ledger in preflight / materializing / ready, C7 no create / start / delete observed,
// C8 no S7 / S10 receipt in the driver.
const vmOps = (x: World) => ops(x).filter((o) => o === 'create' || o === 'start' || o === 'delete').length;
function assertClosedWithoutEffect(x: World, r: DriverStepResult) {
  assert.deepEqual(r, { origin: 'TEST', ok: true, step: 'RUN_CLOSED', outcome: 'SUCCEEDED' });
  assert.equal(state(x), 'CLOSED');
  const l = ledgerOf(x);
  assert.equal(l.state, 'cleaned');
  assert.equal(l.outstanding.length, 0);
  assert.equal(l.resources.length, 0);
  assert.equal(vmOps(x), 0, 'no VM effect at any time');
}
function assertRefusedUnchanged(x: World, r: DriverStepResult, rule: string, before: string) {
  assert.deepEqual(r, { origin: 'TEST', ok: false, step: 'RUN_CLOSED', rule });
  assert.equal(x.ledger.read(), before, 'the refused close writes nothing');
}

test('T-F12-1 S6 failed (writer for another image): S11 closes without a VM effect', async (t) => {
  const x = world(t, {}, { writerImage: true });
  const g = begun(x);
  assert.ok((await inspectPhaseBForTests(g.gate, g.backend, x.writer)).ok);
  assert.equal((await publishPhaseBForTests(g.gate)).ok, false);
  assert.equal(state(x), 'CLEANUP_ONLY');
  assertClosedWithoutEffect(x, await closePhaseBForTests(g.gate));
});

test('T-F12-2 S7 permit refused (lease revoked before S7): S11 closes without a VM effect', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  revokeLeaseExecution(x.lease, 'operator_stop');
  assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
  assertClosedWithoutEffect(x, await closePhaseBForTests(g.gate));
});

test('T-F12-3 Gate 1 refused (published configuration changed): S11 closes without a VM effect', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  const file = path.join(x.configs, yamlIn(x)[0]!);
  fs.chmodSync(file, 0o600);
  fs.appendFileSync(file, '# changed\n');
  assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
  assertClosedWithoutEffect(x, await closePhaseBForTests(g.gate));
});

test('T-F12-4 not_published (S7 before S6): S11 closes without a VM effect', async (t) => {
  const x = world(t);
  const g = begun(x);
  assert.ok((await inspectPhaseBForTests(g.gate, g.backend, x.writer)).ok);
  assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
  assertClosedWithoutEffect(x, await closePhaseBForTests(g.gate));
});

test('T-F12-5 (negative) S7 SUCCEEDED: S11 before S10 is refused (C1: the lease is still EXECUTION), the normal S10 -> S11 path is unchanged', async (t) => {
  const x = world(t);
  const g = await upToCreated(x);
  const before = x.ledger.read();
  assertRefusedUnchanged(x, await closePhaseBForTests(g.gate), 'no_effect_close_lease_not_cleanup_only', before);
  assert.ok((await deleteVmPhaseBForTests(g.gate)).ok);
  assert.deepEqual(await closePhaseBForTests(g.gate), { origin: 'TEST', ok: true, step: 'RUN_CLOSED', outcome: 'SUCCEEDED' });
});

test('T-F12-6 (negative) create UNKNOWN (cleanup target recorded): never closed without the deletion', async (t) => {
  const x = world(t, createScript((cmd, s) => { s.instances.set(cmd.argv[4] as string, { config: {}, running: false }); return { status: 'TIMED_OUT' }; }));
  const g = await upToCreate(x);
  assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
  assert.equal(state(x), 'CLEANUP_ONLY');
  assertRefusedUnchanged(x, await closePhaseBForTests(g.gate), 'no_effect_close_vm_creation_permitted', x.ledger.read());
  assert.notEqual(state(x), 'CLOSED');
});

test('T-F12-7 (negative) an UNCONFIRMED observation (the S4 listing timed out): never closed', async (t) => {
  const x = world(t, { override: (cmd) => (cmd.op === 'list' ? { status: 'TIMED_OUT' } : undefined) as never });
  const g = begun(x);
  assert.equal((await inspectPhaseBForTests(g.gate, g.backend, x.writer)).ok, false);
  assert.ok(rvTransportObservations(g.gate)!.some((o) => o.result === 'UNCONFIRMED'));
  assertRefusedUnchanged(x, await closePhaseBForTests(g.gate), 'no_effect_close_unconfirmed', x.ledger.read());
  assert.notEqual(state(x), 'CLOSED');
});

test('T-F12-8 (negative) the lease is still EXECUTION (nothing failed): no close', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  assertRefusedUnchanged(x, await closePhaseBForTests(g.gate), 'no_effect_close_lease_not_cleanup_only', x.ledger.read());
  assert.equal(state(x), 'EXECUTION');
});

test('T-F12-9 (negative) the lease is RECOVERY_REQUIRED (S7 ledger failure): no close, the ledger stays', async (t) => {
  const x0 = world(t);
  const x = withLedger(x0, refusingText(x0.ledger, '"kind":"RESOURCE_INTENT"'));
  const g = await upToCreate(x);
  assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
  assert.equal(state(x), 'RECOVERY_REQUIRED');
  assertRefusedUnchanged(x, await closePhaseBForTests(g.gate), 'no_effect_close_lease_not_cleanup_only', x.ledger.read());
  assert.equal(state(x), 'RECOVERY_REQUIRED');
});

test('T-F12-10 (negative) a ledger resource without a cleanup target (an inconsistent ledger written by the test): no close', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  revokeLeaseExecution(x.lease, 'operator_stop');
  // Write the inconsistency directly into the test store: a TRANSITION and a RESOURCE_INTENT the lease never permitted.
  for (const [kind, data] of [['TRANSITION', { from: 'ready', to: 'starting', cause: 'TRIAL_START' }], ['RESOURCE_INTENT', { resourceId: x.resourceId, resourceKind: 'TRIAL_VM', trialIndex: 0 }]] as const) {
    const view = ledgerOf(x);
    x.ledger.append(serializeLedgerRecord(buildLedgerRecord(view, 'rv-1', kind, data)));
  }
  assert.equal(ledgerOf(x).resources.length, 1);
  assert.equal(leaseView(x.lease)!.cleanupTarget, undefined);
  assertRefusedUnchanged(x, await closePhaseBForTests(g.gate), 'no_effect_close_ledger_not_empty', x.ledger.read());
  assert.notEqual(state(x), 'CLOSED');
});

for (const needle of ['"to":"cancelling"', '"to":"cancelled"', '"to":"cleaning"', '"to":"cleaned"']) {
  test(`T-F12-11 (negative) the close cannot write ${needle}: permit FAILED, RECOVERY_REQUIRED, never CLOSED, no second close`, async (t) => {
    const x0 = world(t);
    const x = withLedger(x0, refusingText(x0.ledger, needle));
    const g = await upToCreate(x);
    revokeLeaseExecution(x.lease, 'operator_stop');
    assert.equal((await createVmPhaseBForTests(g.gate, TRIAL)).ok, false);
    assert.deepEqual(await closePhaseBForTests(g.gate), { origin: 'TEST', ok: false, step: 'RUN_CLOSED', rule: 'ledger_no_effect_close_refused' });
    const v = leaseView(x.lease)!;
    assert.equal(v.state, 'RECOVERY_REQUIRED');
    assert.equal(v.recovery, 'RUN_CLOSED_failed', 'the RUN_CLOSED permit was completed FAILED (not pending)');
    assert.notEqual(ledgerOf(x).state, 'cleaned');
    assert.equal((await closePhaseBForTests(g.gate)).ok, false, 'no second close');
    assert.equal(state(x), 'RECOVERY_REQUIRED');
    assert.equal(vmOps(x), 0);
  });
}

test('T-F12-12 (negative) a double close: the second is refused and changes nothing; the lease stays CLOSED', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  revokeLeaseExecution(x.lease, 'operator_stop');
  await createVmPhaseBForTests(g.gate, TRIAL);
  assertClosedWithoutEffect(x, await closePhaseBForTests(g.gate));
  const before = x.ledger.read();
  assertRefusedUnchanged(x, await closePhaseBForTests(g.gate), 'no_effect_close_lease_not_cleanup_only', before);
  assert.equal(state(x), 'CLOSED');
  // The persisted ledger replays to cleaned with nothing outstanding (what a restarted Controller would read).
  const replay = replayLedgerText(x.ledger.read());
  assert.ok(replay.ok && replay.view.state === 'cleaned' && replay.view.outstanding.length === 0);
  // A closed lease cannot be driven again.
  assert.equal(beginPhaseBForTests({ admission: x.admission, lease: x.lease, inner: x.inner, context: x.context, clock: x.clock, ledger: x.ledger, resourceId: x.resourceId, image: x.image }).ok, false);
});

test('T-F12-13 (negative) a concurrent S7 / S10 / S11 during the close is driver_busy; the close completes', async (t) => {
  const x = world(t);
  const g = await upToCreate(x);
  revokeLeaseExecution(x.lease, 'operator_stop');
  await createVmPhaseBForTests(g.gate, TRIAL);
  const closing = closePhaseBForTests(g.gate);
  for (const other of [createVmPhaseBForTests(g.gate, TRIAL), deleteVmPhaseBForTests(g.gate), closePhaseBForTests(g.gate)])
    assert.deepEqual(await other, { origin: 'TEST', ok: false, step: 'DRIVER', rule: 'driver_busy' });
  assertClosedWithoutEffect(x, await closing);
});

test('T-F12-14 (negative) the ledger was never opened (S4 failed): no close, the ledger stays empty', async (t) => {
  const x = world(t, { override: (cmd) => (cmd.op === 'version' ? exited(0, 'limactl version 0.0.0\n') : undefined) as never });
  const g = begun(x);
  assert.equal((await inspectPhaseBForTests(g.gate, g.backend, x.writer)).ok, false);
  assert.equal(state(x), 'CLEANUP_ONLY');
  assert.ok(!rvTransportObservations(g.gate)!.some((o) => o.result === 'UNCONFIRMED'));
  assertRefusedUnchanged(x, await closePhaseBForTests(g.gate), 'no_effect_close_ledger_not_opened', '');
  assert.equal(x.ledger.read(), '');
});

test('T-F12-15 (static) the no-effect close checks C1-C8, then the permit, then the four transitions, then completes', () => {
  const d = srcText('runtime-validation-phase-b-driver.ts');
  const fn = d.slice(d.indexOf('function closeWithoutVmEffect('), d.indexOf('export function closePhaseBForTests('));
  const at = (s: string) => fn.indexOf(s);
  const order = ["'no_effect_close_lease_not_cleanup_only'", "'no_effect_close_vm_creation_permitted'", "'no_effect_close_unconfirmed'", "'no_effect_close_vm_effect_observed'",
    "'no_effect_close_ledger_not_opened'", "'no_effect_close_ledger_not_empty'", "'no_effect_close_ledger_state'", "const p11 = permit(d, 'RUN_CLOSED', undefined);",
    "'cancelling', 'CANCEL_REQUESTED'", "'cancelled', 'CANCEL_DONE'", "'cleaning', 'CLEANUP_START'", "'cleaned', 'CLEANUP_VERIFIED'",
    "return ledgerRefused(d, p11, 'RUN_CLOSED', 'ledger_no_effect_close_refused');", "return finish(d, p11, 'RUN_CLOSED', 'SUCCEEDED');"];
  for (let i = 0; i < order.length; i += 1) assert.ok(at(order[i]!) > 0 && (i === 0 || at(order[i]!) > at(order[i - 1]!)), order[i]!);
  const close = d.slice(d.indexOf('export function closePhaseBForTests('));
  assert.ok(close.includes('if (d.deletedReceipt === undefined) return closeWithoutVmEffect(d);'));
});
