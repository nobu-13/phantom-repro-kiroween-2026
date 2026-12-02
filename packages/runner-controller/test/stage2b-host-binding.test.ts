// Stage 2B WP6-4A A2 (HD-0007): the Phase A host binding (issued by readiness only) and its Phase B comparison with
// the run's backend and the files. Synthetic and non-executing: a synthetic Lima CLI file (never run), a synthetic image,
// Lima homes and configuration directories in fresh OS temporary directories (hardening fixtures), TEST grants and
// test-root registries, a backend over the in-memory fake transport. No VERIFIER binding can be issued here (no Lima
// binary pin, HDR-07). Nothing runs Lima, touches a VM, a guest or the network.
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
import { instanceConfigDigest, renderInstanceConfig } from '../src/lima-command.ts';
import { ancestorDirectoryRules, hostFileIdentity } from '../src/lima-host-checks.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import { admitRuntimeValidationCore, beginRuntimeValidationRun, checkPhaseBHostBinding } from '../src/runtime-validation-entry.ts';
import { leaseView } from '../src/runtime-validation-lease.ts';
import { collectPreflightEvidence, hostBindingOfEvidence, isIssuedPhaseAHostBinding, phaseAHostBindingView } from '../src/runtime-validation-readiness.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { registerTestConfigWriter } from '../src/testing/transports-for-tests.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, tempDir, testKey } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, FakeLimaTransport, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeClock } from './support/p1bd-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcText = (f: string) => fs.readFileSync(path.resolve(here, '../src', f), 'utf8');

function reading(epochMs: number, monotonicNs: bigint): HostClockReading {
  const s = [{ wallEpochMs: epochMs, monotonicNs }, { wallEpochMs: epochMs + 1, monotonicNs: monotonicNs + 1_000_000n }];
  const r = new HostClockAdapter({ sample: () => s.shift() }).read();
  if (!r.ok) assert.fail(r.rule);
  return r.reading;
}
let nonceSeq = 0;
function grantFor(t: TestContext) {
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
  const nonce = `b1d0${nonceSeq.toString(16).padStart(28, '0')}`;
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
  return { g, reg, root, nonce };
}
// Synthetic host files in fresh OS temporary directories.
function hostFiles(t: TestContext) {
  const dir = tempDir(t, 'phantom-rc-host-binding-');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { mode: 0o700 });
  const cli = path.join(bin, 'limactl');
  fs.writeFileSync(cli, Buffer.from('#!/bin/sh\n# synthetic Lima CLI: never executed\n'), { mode: 0o700 });
  const image = path.join(dir, 'guest.img');
  fs.writeFileSync(image, Buffer.from('synthetic image bytes\n'), { mode: 0o600 });
  const limaHome = tempDir(t, 'prl-');
  const configDir = tempDir(t, 'phantom-rc-configs-');
  return { dir, bin, cli, image, limaHome, configDir, digest: instanceConfigDigest(renderInstanceConfig(image)!) };
}
type Host = ReturnType<typeof hostFiles>;
function backendFor(h: Host, over: { cli?: string; limaHome?: string; image?: string; configDir?: string } = {}) {
  const writer = new FakeConfigWriter();
  registerTestConfigWriter(writer);
  const image = over.image ?? h.image;
  const configDir = over.configDir ?? h.configDir;
  const backend = new LimaBackend({
    transport: new FakeLimaTransport(), context: { ...CONTEXT, limactlPath: over.cli ?? h.cli, limaHome: over.limaHome ?? h.limaHome }, repositoryRoot: '/Users/op/src/phantom-repro', configDir, imagePath: image,
    configWriter: writer, guest: new FakeGuest(), ledger: new MemoryLedgerStore(), clock: new FakeClock(0, 7), hostChecks: PASSING_HOST_CHECKS, configBinding: bindInstanceConfig(image, configDir) as InstanceConfigBinding,
  });
  return { backend, writer };
}
// A TEST run: evidence with a TEST host binding, a TEST admission, a TEST lease.
function run(t: TestContext, h: Host = hostFiles(t)) {
  const f = grantFor(t);
  const evidence = testPreflightEvidence('rv-1', {}, h.digest, { nonce: f.nonce, limaCliPath: h.cli, imagePath: h.image, limaHome: h.limaHome, configDir: h.configDir });
  const a = admitRuntimeValidationCore({ grant: f.g, evidence, privateDataRoot: f.root, limaHome: h.limaHome, repositoryRoot }, () => []);
  if (!a.ok) assert.fail(JSON.stringify(a));
  const r = beginRuntimeValidationRun(a.admission, { grant: f.g, registry: f.reg, reading: reading(NOW + 2_000, 3_000_000_000n) });
  if (!r.ok) assert.fail(JSON.stringify(r));
  return { ...f, h, evidence, admission: a.admission, lease: r.lease };
}
const state = (lease: object) => leaseView(lease)!.state;

test('positive: a TEST binding passes S4, S7 and S10 for the backend bound to exactly the Phase A facts; that backend becomes the lease backend', (t) => {
  const r = run(t);
  const { backend } = backendFor(r.h);
  assert.deepEqual(checkPhaseBHostBinding(r.lease, backend, 'S4'), []);
  assert.deepEqual(checkPhaseBHostBinding(r.lease, backend, 'S10'), []);
  assert.equal(state(r.lease), 'EXECUTION');
  // S7 also needs the writer bound to this lease (A4; the positive S7 case is in stage2b-config-writer-lease.test.ts).
  const s = run(t);
  const b = backendFor(s.h);
  assert.deepEqual(checkPhaseBHostBinding(s.lease, b.backend, 'S7', b.writer), ['config_writer_not_for_lease']);
});

test('HB1 the binding is issued only when its conditions hold; no VERIFIER binding exists without a Lima binary pin', (t) => {
  const h = hostFiles(t);
  const f = grantFor(t);
  // VERIFIER: item 7 cannot be VERIFIED (no pin), so the collection issues no binding.
  const ev = collectPreflightEvidence({ repositoryRoot, grant: f.g, registry: f.reg, backend: undefined, limaHome: h.limaHome, runtimeVerification: undefined, runtimeProfile: undefined, limaHost: { limaCliPath: h.cli, imagePath: h.image } });
  assert.equal(hostBindingOfEvidence(ev), undefined);
  // The VERIFIER conditions (static: they cannot all hold here).
  const r = srcText('runtime-validation-readiness.ts');
  const c = r.slice(r.indexOf("const evidence = issue('VERIFIER'"), r.indexOf('return evidence;', r.indexOf("const evidence = issue('VERIFIER'")));
  for (const s of ['bindings !== undefined', 'phaseA', "vmConfigDigest !== ''", 'sameIdentity(pre.cli, f.cli)', 'sameIdentity(pre.image, f.image)', 'sameIdentity(pre.home, f.home)', "origin: 'VERIFIER'"]) assert.ok(c.includes(s), s);
  // TEST: no host facts, a missing digest, a linked CLI or a writable ancestor give no binding.
  assert.equal(hostBindingOfEvidence(testPreflightEvidence('rv-1')), undefined);
  const facts = { nonce: f.nonce, limaCliPath: h.cli, imagePath: h.image, limaHome: h.limaHome, configDir: h.configDir };
  assert.equal(hostBindingOfEvidence(testPreflightEvidence('rv-1', {}, 'sha256:short', facts)), undefined);
  fs.symlinkSync(h.cli, path.join(h.dir, 'limactl'));
  assert.equal(hostBindingOfEvidence(testPreflightEvidence('rv-1', {}, h.digest, { ...facts, limaCliPath: path.join(h.dir, 'limactl') })), undefined);
  fs.chmodSync(h.bin, 0o777);
  assert.ok(ancestorDirectoryRules(h.cli).includes('ancestor_writable_by_others'));
  assert.equal(hostBindingOfEvidence(testPreflightEvidence('rv-1', {}, h.digest, facts)), undefined);
  fs.chmodSync(h.bin, 0o700);
  const ok = hostBindingOfEvidence(testPreflightEvidence('rv-1', {}, h.digest, facts));
  assert.ok(isIssuedPhaseAHostBinding(ok));
  const v = phaseAHostBindingView(ok)!;
  assert.equal(v.origin, 'TEST');
  assert.deepEqual(v.limaCliIdentity, hostFileIdentity(h.cli));
  assert.equal(v.vmConfigDigest, h.digest);
  assert.ok(Object.isFrozen(v) && Object.isFrozen(ok));
});

test('HB2 a hand-made binding, a copy, a Proxy or Object.create is no binding; the view is a frozen copy', (t) => {
  const r = run(t);
  const b = hostBindingOfEvidence(r.evidence)!;
  for (const fake of [{ hostBinding: 'PHASE_A' }, { ...b }, new Proxy(b, {}), Object.create(b) as object, undefined]) {
    assert.equal(isIssuedPhaseAHostBinding(fake), false);
    assert.equal(phaseAHostBindingView(fake), undefined);
  }
  // A look-alike evidence carries no binding.
  assert.equal(hostBindingOfEvidence({ ...r.evidence }), undefined);
  assert.equal(hostBindingOfEvidence(new Proxy(r.evidence, {})), undefined);
});

test('HB3 the admission refuses a binding of another Lima home or of another grant', (t) => {
  const h = hostFiles(t);
  const f = grantFor(t);
  const facts = { nonce: f.nonce, limaCliPath: h.cli, imagePath: h.image, limaHome: h.limaHome, configDir: h.configDir };
  const a = admitRuntimeValidationCore({ grant: f.g, evidence: testPreflightEvidence('rv-1', {}, h.digest, facts), privateDataRoot: f.root, limaHome: '/private/tmp/prv2b', repositoryRoot }, () => []);
  assert.deepEqual(a, { ok: false, stage: 'READINESS', rules: ['host_binding_not_for_evidence'] });
  const b = admitRuntimeValidationCore({ grant: f.g, evidence: testPreflightEvidence('rv-1', {}, h.digest, { ...facts, nonce: 'f'.repeat(32) }), privateDataRoot: f.root, limaHome: h.limaHome, repositoryRoot }, () => []);
  assert.deepEqual(b, { ok: false, stage: 'READINESS', rules: ['host_binding_not_for_grant'] });
});

test('HB4 (static only) a production admission without a VERIFIER binding is refused; no production admission can be built here', () => {
  const e = srcText('runtime-validation-entry.ts');
  assert.ok(e.includes("} else if (production) return refused('READINESS', ['host_binding_absent']);"));
  assert.ok(e.includes('if (hb.origin !== readiness.origin'));
});

test('HB5 a binding is admitted once', (t) => {
  const r = run(t);
  const again = admitRuntimeValidationCore({ grant: r.g, evidence: r.evidence, privateDataRoot: r.root, limaHome: r.h.limaHome, repositoryRoot }, () => []);
  assert.deepEqual(again, { ok: false, stage: 'READINESS', rules: ['host_binding_already_admitted'] });
});

test('HB6 a backend with another CLI path, Lima home, image, configuration directory or binding is refused; the lease shrinks', (t) => {
  for (const [label, over, rule] of [
    ['cli', { cli: '/opt/phantom/tools/lima-2.2.1/bin/limactl' }, 'backend_lima_cli_path_mismatch'],
    ['limaHome', { limaHome: '/private/tmp/prv2b' }, 'backend_lima_home_mismatch'],
    ['configDir', { configDir: '/Users/op/PhantomReproPrivate/configs' }, 'backend_config_dir_mismatch'],
  ] as const) {
    const r = run(t);
    const { backend } = backendFor(r.h, over);
    assert.ok(checkPhaseBHostBinding(r.lease, backend, 'S4').includes(rule), label);
    assert.equal(state(r.lease), 'CLEANUP_ONLY', label);
  }
  const r = run(t);
  const other = path.join(r.h.dir, 'other.img');
  fs.copyFileSync(r.h.image, other);
  const rules = checkPhaseBHostBinding(r.lease, backendFor(r.h, { image: other }).backend, 'S4');
  assert.ok(rules.includes('backend_image_path_mismatch') && rules.includes('backend_config_not_bound_to_host_binding'), rules.join());
  assert.deepEqual(checkPhaseBHostBinding(r.lease, {}, 'S4'), ['backend_not_lima']);
});

test('HB7 a file replaced at the same path (same content) changes its identity and is refused', (t) => {
  const r = run(t);
  const { backend } = backendFor(r.h);
  const tmp = `${r.h.cli}.new`;
  fs.copyFileSync(r.h.cli, tmp);
  fs.chmodSync(tmp, 0o700);
  fs.renameSync(tmp, r.h.cli);
  assert.ok(checkPhaseBHostBinding(r.lease, backend, 'S4').includes('lima_cli_identity_changed'));
  assert.equal(state(r.lease), 'CLEANUP_ONLY');
  const s = run(t);
  const img = `${s.h.image}.new`;
  fs.copyFileSync(s.h.image, img);
  fs.renameSync(img, s.h.image);
  const rules = checkPhaseBHostBinding(s.lease, backendFor(s.h).backend, 'S7', undefined);
  assert.ok(rules.includes('image_identity_changed'), rules.join());
});

test('HB8 a changed content is refused by its digest (the identity changes too)', (t) => {
  const r = run(t);
  fs.writeFileSync(r.h.image, Buffer.from('changed image bytes!!\n'));
  const rules = checkPhaseBHostBinding(r.lease, backendFor(r.h).backend, 'S4');
  assert.ok(rules.includes('image_digest_changed') && rules.includes('image_identity_changed'), rules.join());
  const s = run(t);
  fs.writeFileSync(s.h.cli, Buffer.from('#!/bin/sh\n# other synthetic CLI\n'));
  assert.ok(checkPhaseBHostBinding(s.lease, backendFor(s.h).backend, 'S4').includes('lima_cli_digest_changed'));
});

test('HB9 an ancestor directory that others can write is refused at S4', (t) => {
  const r = run(t);
  fs.chmodSync(r.h.bin, 0o777);
  const rules = checkPhaseBHostBinding(r.lease, backendFor(r.h).backend, 'S4');
  fs.chmodSync(r.h.bin, 0o700);
  assert.ok(rules.includes('ancestor_writable_by_others'), rules.join());
  assert.equal(state(r.lease), 'CLEANUP_ONLY');
});

test('HB10 one backend per lease, one lease per backend', (t) => {
  const r = run(t);
  const first = backendFor(r.h).backend;
  assert.deepEqual(checkPhaseBHostBinding(r.lease, first, 'S4'), []);
  assert.deepEqual(checkPhaseBHostBinding(r.lease, backendFor(r.h).backend, 'S7'), ['backend_not_bound_to_lease']);
  assert.equal(state(r.lease), 'CLEANUP_ONLY');
  const a = run(t);
  const b = run(t, a.h);
  const shared = backendFor(a.h).backend;
  void b;
  assert.deepEqual(checkPhaseBHostBinding(a.lease, shared, 'S4'), []);
  const c = run(t);
  assert.ok(checkPhaseBHostBinding(c.lease, shared, 'S4').includes('backend_bound_to_other_lease'));
});

test('HB11 at S10 a changed CLI or Lima home is RECOVERY_REQUIRED (no deletion with an unverified CLI)', (t) => {
  const r = run(t);
  const { backend } = backendFor(r.h);
  assert.deepEqual(checkPhaseBHostBinding(r.lease, backend, 'S4'), []);
  fs.writeFileSync(r.h.cli, Buffer.from('#!/bin/sh\n# replaced\n'));
  assert.ok(checkPhaseBHostBinding(r.lease, backend, 'S10').includes('lima_cli_identity_changed'));
  assert.equal(state(r.lease), 'RECOVERY_REQUIRED');
  assert.match(leaseView(r.lease)!.recovery!, /^host_binding_/);
});

test('HB12 Phase A stays backend-free: readiness imports no backend or host-binding module; a throwing backend changes nothing', (t) => {
  const imports = [...srcText('runtime-validation-readiness.ts').matchAll(/from '\.\/([a-z-]+)\.ts'/g)].map((m) => m[1]);
  for (const m of ['lima-backend', 'runtime-validation-host-binding', 'runtime-validation-config-writer', 'runtime-validation-rv-transport']) assert.ok(!imports.includes(m), m);
  const h = hostFiles(t);
  const trap = new Proxy({}, { get: () => assert.fail('backend read'), getPrototypeOf: () => assert.fail('backend read') });
  const ctx = { repositoryRoot, grant: undefined, registry: undefined, limaHome: h.limaHome, runtimeVerification: undefined, runtimeProfile: undefined, limaHost: { limaCliPath: h.cli, imagePath: h.image } };
  assert.deepEqual(collectPreflightEvidence({ ...ctx, backend: trap }).items, collectPreflightEvidence({ ...ctx, backend: undefined }).items);
});

test('HB13 a TEST admission without a binding is unchanged; Phase B refuses its lease (host_binding_absent)', (t) => {
  const f = grantFor(t);
  const a = admitRuntimeValidationCore({ grant: f.g, evidence: testPreflightEvidence('rv-1'), privateDataRoot: f.root, limaHome: '/private/tmp/prv2b', repositoryRoot }, () => []);
  assert.ok(a.ok);
  if (!a.ok) return;
  const r = beginRuntimeValidationRun(a.admission, { grant: f.g, registry: f.reg, reading: reading(NOW + 2_000, 3_000_000_000n) });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(checkPhaseBHostBinding(r.lease, {}, 'S4'), ['host_binding_absent']);
  assert.equal(state(r.lease), 'CLEANUP_ONLY');
  assert.deepEqual(checkPhaseBHostBinding({}, {}, 'S4'), ['lease_not_issued']);
});
