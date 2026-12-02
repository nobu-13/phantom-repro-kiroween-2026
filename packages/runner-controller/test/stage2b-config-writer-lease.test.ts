// Stage 2B WP6-4A A4 (HD-0007): the config writer <-> lease binding (S5 writer_open, S6 config_publish at the write).
// Synthetic and non-executing: test private roots, configuration directories and synthetic host files in fresh OS
// temporary directories (hardening fixtures; one fresh empty mkdtemp Lima home in /private/tmp for the socket path), the
// test-registered runtime-validation writer (TEST_DOUBLE, injected root check), TEST grants and leases. Nothing runs
// Lima, touches a VM, a guest or the network.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter, type HostClockReading } from '../src/host-clock.ts';
import { LimaBackend, bindInstanceConfig, type InstanceConfigBinding } from '../src/index.ts';
import { renderInstanceConfig } from '../src/lima-command.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import {
  bindConfigWriterToLease, bindPublishPermit, configWriterLeaseIs, isApprovedRuntimeValidationConfigWriter, openRuntimeValidationConfigWriterCore,
} from '../src/runtime-validation-config-writer.ts';
import { admitRuntimeValidationCore, beginRuntimeValidationRun, checkPhaseBHostBinding } from '../src/runtime-validation-entry.ts';
import { completeLeaseStep, leaseView, requestLeaseStep, revokeLeaseExecution, type LeaseStep } from '../src/runtime-validation-lease.ts';
import { openTestRuntimeValidationConfigWriter } from '../src/testing/config-writer-for-tests.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, tempDir, testKey } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, FakeLimaTransport, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeClock } from './support/p1bd-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const VM = 'prc-0123456789abcdef';
const ROOT_OK = () => [] as string[];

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
// A TEST run with a TEST host binding whose configuration directory is <test private root>/configs, and a
// test-registered writer opened for that directory.
function world(t: TestContext) {
  const dir = tempDir(t, 'phantom-rc-cw-');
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
  const nonce = `c0f1${nonceSeq.toString(16).padStart(28, '0')}`;
  const expected = { integrityManifestDigest: v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`, guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7', privateDataRoot: root, auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: root, nonce, notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: init.anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: reading(NOW, 1_000_000_000n), record: reg, runId: 'rv-1', expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED', JSON.stringify(g));
  fs.mkdirSync(configs, { mode: 0o700 });
  const binding = bindInstanceConfig(image, configs)!;
  const evidence = testPreflightEvidence('rv-1', {}, binding.digest, { nonce, limaCliPath: cli, imagePath: image, limaHome, configDir: configs });
  const a = admitRuntimeValidationCore({ grant: g, evidence, privateDataRoot: root, limaHome, repositoryRoot }, ROOT_OK);
  if (!a.ok) assert.fail(JSON.stringify(a));
  let ms = NOW + 1_000;
  let ns = 2_000_000_000n;
  const next = (): HostClockReading => { ms += 1_000; ns += 1_000_000_000n; return reading(ms, ns); };
  const r = beginRuntimeValidationRun(a.admission, { grant: g, registry: reg, reading: next() });
  if (!r.ok) assert.fail(JSON.stringify(r));
  const w = openTestRuntimeValidationConfigWriter({ privateDataRoot: root, limaHome, repositoryRoot: repo, binding }, ROOT_OK);
  if (!w.ok) assert.fail(JSON.stringify(w.rules));
  t.after(() => w.writer.close());
  return { lease: r.lease, next, writer: w.writer, binding, configs, image, cli, limaHome, file: `${configs}/${VM}.yaml`, text: renderInstanceConfig(image)! };
}
type W = ReturnType<typeof world>;
const permitFor = (x: W, step: LeaseStep, previous?: object, target?: string): object => {
  const p = requestLeaseStep(x.lease, step, { ...(previous === undefined ? {} : { previous }), reading: x.next(), ...(target === undefined ? {} : { target }) });
  if (!p.ok) assert.fail(`${step}: ${p.rule}`);
  return p.permit;
};
const receiptOf = (p: object): object => {
  const c = completeLeaseStep(p, 'SUCCEEDED');
  if (!c.ok || c.receipt === undefined) assert.fail(JSON.stringify(c));
  return c.receipt;
};
// S3 and S4 done (their slots are not needed here); returns the S4 receipt.
const throughInspect = (x: W): object => receiptOf(permitFor(x, 'LIMA_INSPECTED', receiptOf(permitFor(x, 'TRANSPORT_READY'))));

test('positive: S5 binds the writer, S6 publishes once, S7 accepts the backend that uses exactly this lease writer', (t) => {
  const x = world(t);
  const p5 = permitFor(x, 'WRITER_OPENED', throughInspect(x));
  assert.deepEqual(bindConfigWriterToLease(x.writer, x.lease, p5, x.next()), { ok: true });
  assert.ok(configWriterLeaseIs(x.writer, x.lease));
  const p6 = permitFor(x, 'CONFIG_PUBLISHED', receiptOf(p5));
  assert.deepEqual(bindPublishPermit(x.writer, x.lease, p6, x.next), { ok: true });
  assert.equal(x.writer.write(x.file, x.text), 'WRITTEN');
  assert.equal(x.writer.publishedDigest(x.file), x.binding.digest);
  const p7 = permitFor(x, 'VM_CREATED', receiptOf(p6), VM);
  void p7;
  const backend = new LimaBackend({ transport: new FakeLimaTransport(), context: { ...CONTEXT, limactlPath: x.cli, limaHome: x.limaHome }, repositoryRoot: '/Users/op/src/phantom-repro', configDir: x.configs, imagePath: x.image,
    configWriter: x.writer, guest: new FakeGuest(), ledger: new MemoryLedgerStore(), clock: new FakeClock(0, 7), hostChecks: PASSING_HOST_CHECKS, configBinding: x.binding as InstanceConfigBinding });
  assert.deepEqual(checkPhaseBHostBinding(x.lease, backend, 'S7', x.writer), []);
  assert.equal(leaseView(x.lease)!.state, 'EXECUTION');
});

test('CW1 no binding without the S5 permit (its writer_open slot); a refused binding consumes nothing', (t) => {
  const x = world(t);
  const s4 = throughInspect(x);
  assert.deepEqual(bindConfigWriterToLease(x.writer, x.lease, undefined, x.next()), { ok: false, rule: 'permit_not_issued' });
  assert.deepEqual(bindConfigWriterToLease(x.writer, x.lease, s4, x.next()), { ok: false, rule: 'permit_not_issued' }, 'a receipt is not a permit');
  assert.equal(configWriterLeaseIs(x.writer, x.lease), false);
  const p5 = permitFor(x, 'WRITER_OPENED', s4);
  assert.deepEqual(bindConfigWriterToLease(x.writer, x.lease, p5, x.next()), { ok: true });
  assert.deepEqual(bindConfigWriterToLease(x.writer, x.lease, p5, x.next()), { ok: false, rule: 'writer_already_bound' });
  // A permit of another step has no writer_open slot.
  const y = world(t);
  const q4 = permitFor(y, 'LIMA_INSPECTED', receiptOf(permitFor(y, 'TRANSPORT_READY')));
  assert.deepEqual(bindConfigWriterToLease(y.writer, y.lease, q4, y.next()), { ok: false, rule: 'effect_out_of_order' });
});

test('CW2 one writer per lease and one lease per writer; another lease is refused', (t) => {
  const a = world(t);
  const b = world(t);
  const pa = permitFor(a, 'WRITER_OPENED', throughInspect(a));
  assert.deepEqual(bindConfigWriterToLease(b.writer, a.lease, permitFor(b, 'WRITER_OPENED', throughInspect(b)), a.next()), { ok: false, rule: 'permit_not_for_lease' });
  assert.deepEqual(bindConfigWriterToLease(a.writer, a.lease, pa, a.next()), { ok: true });
  assert.deepEqual(bindConfigWriterToLease(b.writer, a.lease, pa, a.next()), { ok: false, rule: 'lease_writer_already_bound' });
  assert.deepEqual(bindPublishPermit(a.writer, b.lease, {}, b.next), { ok: false, rule: 'writer_not_for_lease' });
  assert.equal(configWriterLeaseIs(a.writer, b.lease), false);
});

test('CW3 only a writer opened by the factory, never an APPROVED writer for a TEST lease (APPROVED: static)', (t) => {
  const x = world(t);
  const p5 = permitFor(x, 'WRITER_OPENED', throughInspect(x));
  for (const fake of [new FakeConfigWriter(), { ...x.writer }, new Proxy(x.writer, {}), Object.create(x.writer) as object, undefined])
    assert.deepEqual(bindConfigWriterToLease(fake, x.lease, p5, x.next()), { ok: false, rule: 'writer_not_opened_by_factory' });
  assert.deepEqual(bindConfigWriterToLease(x.writer, {}, p5, x.next()), { ok: false, rule: 'lease_not_test' });
  // An APPROVED writer needs the real private-root check, which a test root never passes; the rule is static here.
  assert.equal(isApprovedRuntimeValidationConfigWriter(x.writer), false);
  const src = fs.readFileSync(path.resolve(here, '../src/runtime-validation-config-writer.ts'), 'utf8');
  assert.ok(src.includes("if (APPROVED_RUNTIME_VALIDATION_WRITERS.has(writer)) return noBind('approved_writer_not_for_test_lease');"));
  // The refusals consumed nothing.
  assert.deepEqual(bindConfigWriterToLease(x.writer, x.lease, p5, x.next()), { ok: true });
});

test('CW4 a bound writer publishes once, only under the outstanding S6 permit', (t) => {
  const x = world(t);
  const p5 = permitFor(x, 'WRITER_OPENED', throughInspect(x));
  bindConfigWriterToLease(x.writer, x.lease, p5, x.next());
  assert.equal(x.writer.write(x.file, x.text), 'FAILED', 'no S6 permit');
  const p6 = permitFor(x, 'CONFIG_PUBLISHED', receiptOf(p5));
  assert.deepEqual(bindPublishPermit(x.writer, x.lease, p6, x.next), { ok: true });
  assert.deepEqual(bindPublishPermit(x.writer, x.lease, p6, x.next), { ok: false, rule: 'writer_publish_already_used' });
  assert.equal(x.writer.write(x.file, x.text), 'WRITTEN');
  assert.equal(x.writer.write(x.file, x.text), 'FAILED', 'a second write');
  // The writer refuses the second write itself (single-use mark): the lease is not asked again and stays executing.
  assert.equal(leaseView(x.lease)!.state, 'EXECUTION');
  assert.deepEqual(bindPublishPermit(x.writer, x.lease, p6, x.next), { ok: false, rule: 'writer_publish_already_used' });
  // A completed S6 permit gives no publication (the slot is consumed at the write).
  const y = world(t);
  const q5 = permitFor(y, 'WRITER_OPENED', throughInspect(y));
  bindConfigWriterToLease(y.writer, y.lease, q5, y.next());
  const q6 = permitFor(y, 'CONFIG_PUBLISHED', receiptOf(q5));
  bindPublishPermit(y.writer, y.lease, q6, y.next);
  // Stage 2B WP6-4B1 (HD-0009 B3): an S6 whose slot was not consumed cannot be SUCCEEDED; it is completed as FAILED.
  assert.deepEqual(completeLeaseStep(q6, 'SUCCEEDED'), { ok: false, rule: 'effects_incomplete' });
  assert.equal(y.writer.write(y.file, y.text), 'FAILED');
  assert.equal(leaseView(y.lease)!.state, 'CLEANUP_ONLY');
  // A revoked lease: no publication either.
  const z = world(t);
  const r5 = permitFor(z, 'WRITER_OPENED', throughInspect(z));
  bindConfigWriterToLease(z.writer, z.lease, r5, z.next());
  const r6 = permitFor(z, 'CONFIG_PUBLISHED', receiptOf(r5));
  bindPublishPermit(z.writer, z.lease, r6, z.next);
  assert.equal(revokeLeaseExecution(z.lease, 'operator_stop'), 'CLEANUP_ONLY');
  assert.equal(z.writer.write(z.file, z.text), 'FAILED');
});

test('CW5 an unbound writer and the existing factory authorities are unchanged', (t) => {
  const x = world(t);
  assert.equal(x.writer.write(x.file, x.text), 'WRITTEN', 'not bound: the WP2 behaviour');
  assert.equal(isApprovedRuntimeValidationConfigWriter(x.writer), false);
  const core = openRuntimeValidationConfigWriterCore({ privateDataRoot: 'relative', limaHome: x.limaHome, repositoryRoot, binding: x.binding }, ROOT_OK);
  assert.deepEqual(core, { ok: false, rules: ['private_root_or_lima_home_path_unsafe'] });
  const src = fs.readFileSync(path.resolve(here, '../src/runtime-validation-config-writer.ts'), 'utf8');
  const prod = src.slice(src.indexOf('export function openRuntimeValidationConfigWriter('), src.indexOf('export function isApprovedRuntimeValidationConfigWriter('));
  assert.ok(prod.includes('const r = open(input, checkPrivateRuntimeRoot, undefined);') && prod.includes('APPROVED_RUNTIME_VALIDATION_WRITERS.add(r.writer);'));
  assert.equal((src.match(/APPROVED_RUNTIME_VALIDATION_WRITERS\.add\(/g) ?? []).length, 1);
});
