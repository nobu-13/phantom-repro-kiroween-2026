// Stage 2B WP6-4B1 (HD-0009 B1, design C): the S6 publication and the S7 verification of the lease-bound writer.
// Synthetic and non-executing: test private roots, configuration directories and synthetic host files in fresh OS
// temporary directories (hardening fixtures; one fresh empty mkdtemp Lima home in /private/tmp for the socket path), the
// test-registered runtime-validation writer (TEST_DOUBLE, injected root check), TEST grants and leases. Nothing runs
// Lima, touches a VM, a guest or the network.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter, type HostClockReading } from '../src/host-clock.ts';
import { LimaBackend, bindInstanceConfig, type InstanceConfigBinding } from '../src/index.ts';
import { renderInstanceConfig } from '../src/lima-command.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import {
  bindConfigWriterToLease, bindCreatePermit, bindPublishPermit, publishedConfigOf, publishedConfigOfLease,
} from '../src/runtime-validation-config-writer.ts';
import { admitRuntimeValidationCore, beginRuntimeValidationRun, checkPhaseBHostBinding } from '../src/runtime-validation-entry.ts';
import { completeLeaseStep, consumeLeaseEffect, leaseView, requestLeaseStep, type LeaseStep } from '../src/runtime-validation-lease.ts';
import { openTestRuntimeValidationConfigWriter } from '../src/testing/config-writer-for-tests.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, tempDir, testKey } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeGuest, FakeLimaTransport, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeClock } from './support/p1bd-fixtures.ts';

const VM = 'prc-0123456789abcdef';
const OTHER_VM = 'prc-fedcba9876543210';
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
// test-registered writer opened for that directory (the same setup as stage2b-config-writer-lease.test.ts).
function world(t: TestContext) {
  const dir = tempDir(t, 'phantom-rc-cp-');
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
  const nonce = `c0f2${nonceSeq.toString(16).padStart(28, '0')}`;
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
// S3 to S6 done: the writer is bound and has published <configs>/<VM>.yaml once. Returns the S6 receipt.
function published(x: W): object {
  const s4 = receiptOf(permitFor(x, 'LIMA_INSPECTED', receiptOf(permitFor(x, 'TRANSPORT_READY'))));
  const p5 = permitFor(x, 'WRITER_OPENED', s4);
  assert.deepEqual(bindConfigWriterToLease(x.writer, x.lease, p5, x.next()), { ok: true });
  const p6 = permitFor(x, 'CONFIG_PUBLISHED', receiptOf(p5));
  assert.deepEqual(bindPublishPermit(x.writer, x.lease, p6, x.next), { ok: true });
  assert.equal(x.writer.write(x.file, x.text), 'WRITTEN');
  return receiptOf(p6);
}
// The S7 permit for the published VM, given to the writer for its one config_verify; its first slot (list, the RV
// gate's pre-create listing in the driver) is consumed here so that config_verify is next in the plan.
function createPermit(x: W, s6: object, target = VM): object {
  const p7 = permitFor(x, 'VM_CREATED', s6, target);
  assert.deepEqual(bindCreatePermit(x.writer, x.lease, p7, x.next), { ok: true });
  assert.ok(consumeLeaseEffect(p7, x.lease, 'list', { reading: x.next() }).ok);
  return p7;
}
const backendOf = (x: W) => new LimaBackend({ transport: new FakeLimaTransport(), context: { ...CONTEXT, limactlPath: x.cli, limaHome: x.limaHome }, repositoryRoot: '/Users/op/src/phantom-repro', configDir: x.configs, imagePath: x.image,
  configWriter: x.writer, guest: new FakeGuest(), ledger: new MemoryLedgerStore(), clock: new FakeClock(0, 7), hostChecks: PASSING_HOST_CHECKS, configBinding: x.binding as InstanceConfigBinding });
const yamlFiles = (x: W) => fs.readdirSync(x.configs).filter((f) => f.endsWith('.yaml'));

test('CP1 S6 publishes once and records the path, VM name and digest; S7 verifies without writing again', (t) => {
  const x = world(t);
  const s6 = published(x);
  const pub = { path: x.file, vmName: VM, digest: x.binding.digest };
  assert.deepEqual(publishedConfigOf(x.writer), pub);
  assert.deepEqual(publishedConfigOfLease(x.lease), pub);
  assert.ok(Object.isFrozen(publishedConfigOf(x.writer)));
  const before = fs.lstatSync(x.file, { bigint: true });
  assert.deepEqual(bindPublishPermit(x.writer, x.lease, {}, x.next), { ok: false, rule: 'writer_publish_already_used' }, 'no republication');
  assert.deepEqual(checkPhaseBHostBinding(x.lease, backendOf(x), 'S7', x.writer), []);
  const p7 = createPermit(x, s6);
  assert.deepEqual(bindCreatePermit(x.writer, x.lease, p7, x.next), { ok: false, rule: 'create_permit_already_bound' });
  // The S7 write call is a verification: WRITTEN, the same inode and mtime, no other file.
  assert.equal(x.writer.write(x.file, x.text), 'WRITTEN');
  const after = fs.lstatSync(x.file, { bigint: true });
  assert.equal(after.ino, before.ino);
  assert.equal(after.mtimeNs, before.mtimeNs);
  assert.deepEqual(yamlFiles(x), [`${VM}.yaml`]);
  // The config_verify slot was consumed once; a second verification has no permit.
  assert.equal(x.writer.write(x.file, x.text), 'FAILED');
  assert.equal(leaseView(x.lease)!.state, 'EXECUTION');
});

test('CP2 no S7 verification without a publication; a bound writer without S6 cannot take a create permit', (t) => {
  const x = world(t);
  const s4 = receiptOf(permitFor(x, 'LIMA_INSPECTED', receiptOf(permitFor(x, 'TRANSPORT_READY'))));
  const p5 = permitFor(x, 'WRITER_OPENED', s4);
  bindConfigWriterToLease(x.writer, x.lease, p5, x.next());
  assert.deepEqual(bindCreatePermit(x.writer, x.lease, {}, x.next), { ok: false, rule: 'config_not_published' });
  assert.equal(publishedConfigOfLease(x.lease), undefined);
  assert.ok(checkPhaseBHostBinding(x.lease, backendOf(x), 'S7', x.writer).includes('config_not_published'));
  // Another lease's writer is not this lease's writer.
  const y = world(t);
  published(y);
  assert.deepEqual(bindCreatePermit(y.writer, x.lease, {}, x.next), { ok: false, rule: 'writer_not_for_lease' });
});

test('CP3 a replaced published file (same content, another inode) fails the verification and the S7 check', (t) => {
  const x = world(t);
  const s6 = published(x);
  const tmp = path.join(x.configs, 'replacement.tmp');
  fs.writeFileSync(tmp, x.text, { mode: 0o600 });
  fs.renameSync(tmp, x.file);
  assert.equal(fs.readFileSync(x.file, 'utf8'), x.text, 'the content is identical');
  createPermit(x, s6);
  assert.equal(x.writer.write(x.file, x.text), 'FAILED');
  assert.ok(checkPhaseBHostBinding(x.lease, backendOf(x), 'S7', x.writer).includes('published_config_changed'));
  assert.equal(leaseView(x.lease)!.state, 'CLEANUP_ONLY', 'a failed S7 check revokes the lease');
  // Nothing was rewritten: the replacement is still there (never deleted, never overwritten by the writer).
  assert.equal(fs.readFileSync(x.file, 'utf8'), x.text);
});

test('CP4 a changed or deleted published file fails; the writer never republishes it', (t) => {
  const x = world(t);
  const s6 = published(x);
  fs.chmodSync(x.file, 0o600);
  fs.appendFileSync(x.file, '# changed\n');
  createPermit(x, s6);
  assert.equal(x.writer.write(x.file, x.text), 'FAILED');
  assert.ok(checkPhaseBHostBinding(x.lease, backendOf(x), 'S7', x.writer).includes('published_config_changed'));
  const y = world(t);
  const t6 = published(y);
  fs.rmSync(y.file);
  createPermit(y, t6);
  assert.equal(y.writer.write(y.file, y.text), 'FAILED');
  assert.ok(checkPhaseBHostBinding(y.lease, backendOf(y), 'S7', y.writer).includes('published_config_changed'));
  assert.equal(fs.existsSync(y.file), false, 'not republished');
  assert.equal(y.writer.write(y.file, y.text), 'FAILED', 'no permit left');
  assert.equal(fs.existsSync(y.file), false);
  assert.deepEqual(bindPublishPermit(y.writer, y.lease, {}, y.next), { ok: false, rule: 'writer_publish_already_used' });
});

test('CP5 a verification of another path or VM name fails and uses up the bound create permit', (t) => {
  const x = world(t);
  const s6 = published(x);
  const p7 = createPermit(x, s6);
  assert.equal(x.writer.write(`${x.configs}/${OTHER_VM}.yaml`, x.text), 'FAILED');
  assert.equal(fs.existsSync(`${x.configs}/${OTHER_VM}.yaml`), false, 'nothing written for another VM');
  assert.equal(x.writer.write(x.file, x.text), 'FAILED', 'the permit is gone after a wrong call');
  assert.deepEqual(yamlFiles(x), [`${VM}.yaml`]);
  // The wrong path was refused before the config_verify slot: the slot is still the next one of the S7 plan.
  assert.ok(consumeLeaseEffect(p7, x.lease, 'config_verify', { reading: x.next() }).ok);
  // Other bound text (not the bound rendering) fails before the permit is looked at.
  const y = world(t);
  const t6 = published(y);
  createPermit(y, t6);
  assert.equal(y.writer.write(y.file, `${y.text}# extra\n`), 'FAILED');
  assert.equal(y.writer.write(y.file, y.text), 'WRITTEN', 'the permit survived a refused text');
  assert.equal(publishedConfigOf(y.writer)!.vmName, VM);
});

test('CP6 an unbound writer keeps the WP2 behaviour and records no publication', (t) => {
  const x = world(t);
  assert.equal(x.writer.write(x.file, x.text), 'WRITTEN');
  assert.equal(publishedConfigOf(x.writer), undefined);
  assert.equal(publishedConfigOfLease(x.lease), undefined);
  assert.deepEqual(bindCreatePermit(x.writer, x.lease, {}, x.next), { ok: false, rule: 'writer_not_for_lease' });
  assert.equal(x.writer.publishedDigest(x.file), x.binding.digest);
});
