// Stage 2B WP6-3 (HD-0005): Phase A readiness (items 7, 8, 10, 11, 13) from read-only host facts, without a Lima
// backend, a transport, a config writer or a Lima invocation. Synthetic and non-executing: a synthetic Lima CLI file,
// a synthetic image and Lima homes in fresh OS temporary directories (hardening fixtures), test keys and test-root
// registries. Pins needed by a positive case are synthetic and passed to the pure checks only; readiness itself uses the
// approved pins. Nothing runs Lima, touches a VM, a guest or the network.
import assert from 'node:assert/strict';
import { createHash, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter, type HostClockReading } from '../src/host-clock.ts';
import { instanceConfigDigest, renderInstanceConfig } from '../src/lima-command.ts';
import {
  LIMA_BINARY_SHA256_PIN, guestImageRules, instanceConfigIsolationRules, limaBinaryRules, limaHomeEntryRules, renderedInstanceConfigCheck, vmLimitRules,
} from '../src/lima-host-checks.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { GUEST_IMAGE_ARTIFACT } from '../src/runtime-guest-artifact.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, TRUSTED_OPERATION_KEYS, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import {
  EVIDENCE_WRITER_AVAILABLE, PREFLIGHT_ITEMS, collectPreflightEvidence, evaluateReadiness, isIssuedPreflightEvidence, verifyGuestImage, verifyLimaBinary, verifyNetworkIsolationConfig,
  verifyPrivateRoot, verifyVmLimit, type PhaseALimaHost, type PreflightContext,
} from '../src/runtime-validation-readiness.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, tempDir, testKey } from './support/hardening-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcText = (f: string) => fs.readFileSync(path.resolve(here, '../src', f), 'utf8');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const CLI_BYTES = Buffer.from('#!/bin/sh\n# synthetic Lima CLI for tests: never executed\n');
const IMAGE_BYTES = Buffer.from('synthetic guest image bytes (not an image)\n');
const PHASE_A = ['lima_binary', 'guest_image', 'lima_home', 'vm_limit', 'network_isolation_configured'] as const;

// A synthetic Lima CLI file, a synthetic image and an empty Lima home, in fresh OS temporary directories.
function host(t: TestContext, o: { cliMode?: number; cliName?: string } = {}) {
  const dir = tempDir(t, 'phantom-rc-phase-a-');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { mode: 0o700 });
  const cli = path.join(bin, o.cliName ?? 'limactl');
  fs.writeFileSync(cli, CLI_BYTES, { mode: 0o700 });
  fs.chmodSync(cli, o.cliMode ?? 0o700);
  const image = path.join(dir, 'guest.img');
  fs.writeFileSync(image, IMAGE_BYTES, { mode: 0o600 });
  const limaHome = tempDir(t, 'prl-');
  const lima: PhaseALimaHost = Object.freeze({ limaCliPath: cli, imagePath: image });
  return { dir, cli, image, limaHome, lima };
}

function reading(epochMs: number, monotonicNs: bigint): HostClockReading {
  const s = [{ wallEpochMs: epochMs, monotonicNs }, { wallEpochMs: epochMs + 1, monotonicNs: monotonicNs + 1_000_000n }];
  const r = new HostClockAdapter({ sample: () => s.shift() }).read();
  if (!r.ok) assert.fail(r.rule);
  return r.reading;
}
let nonceSeq = 0;
// A TEST grant consumed in a test-root registry (the same construction as the run-lease tests).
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
  const nonce = `9a5ea${nonceSeq.toString(16).padStart(27, '0')}`;
  const expected = { integrityManifestDigest: v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`, guestImageSha256: GUEST_IMAGE_ARTIFACT.sha256, privateDataRoot: root, auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: root, nonce, notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: init.anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: reading(NOW, 1_000_000_000n), record: reg, runId: 'rv-1', expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED');
  return { g, reg, root };
}
const ctx = (over: Partial<PreflightContext> = {}): PreflightContext => ({ repositoryRoot, grant: undefined, registry: undefined, backend: undefined, limaHome: '/private/tmp/prv2b-none', runtimeVerification: undefined, runtimeProfile: undefined, ...over });
const itemOf = (ev: { items: readonly { item: string; status: string; basis: string }[] }, item: string) => ev.items.find((c) => c.item === item)!;

test('PT4 no Lima binary pin exists (HDR-07): lima_binary is NOT_VERIFIED with lima_binary_pin_absent, also for a clean CLI file', (t) => {
  assert.equal(LIMA_BINARY_SHA256_PIN, undefined);
  const h = host(t);
  // The file itself is clean: with a synthetic pin of its own bytes the pure check has no rule.
  assert.deepEqual(limaBinaryRules(h.cli, sha(CLI_BYTES)), []);
  assert.deepEqual(limaBinaryRules(h.cli, undefined), ['lima_binary_pin_absent']);
  const c = verifyLimaBinary(undefined, h.lima);
  assert.deepEqual(c, { item: 'lima_binary', status: 'NOT_VERIFIED', basis: 'lima_binary_pin_absent' });
  assert.equal(itemOf(collectPreflightEvidence(ctx({ limaHost: h.lima, limaHome: h.limaHome })), 'lima_binary').basis, 'lima_binary_pin_absent');
  // Without the Lima host context the pinned basis stays.
  assert.equal(verifyLimaBinary(undefined).basis, 'no Lima backend');
});

test('PT5 Lima CLI path, links, mode and digest are refused (owner: static only, a file of another user cannot be made here)', (t) => {
  const pin = sha(CLI_BYTES);
  const h = host(t);
  assert.deepEqual(limaBinaryRules(h.cli, `${'0'.repeat(63)}1`), ['lima_binary_digest_mismatch']);
  assert.deepEqual(limaBinaryRules(h.cli, 'not-a-sha'), ['lima_binary_pin_invalid']);
  assert.deepEqual(limaBinaryRules('relative/limactl', pin), ['limactl_path_unsafe']);
  assert.deepEqual(limaBinaryRules(path.join(h.dir, 'bin', 'missing', 'limactl'), pin), ['limactl_missing']);
  assert.deepEqual(limaBinaryRules(host(t, { cliName: 'lima' }).cli, pin), ['limactl_path_unsafe']);
  assert.ok(limaBinaryRules(host(t, { cliMode: 0o722 }).cli, pin).includes('limactl_writable_by_others'));
  assert.ok(limaBinaryRules(host(t, { cliMode: 0o600 }).cli, pin).includes('limactl_not_executable'));
  // A link to a clean CLI is refused, and a CLI under a linked directory too.
  const linkDir = path.join(h.dir, 'linked');
  fs.mkdirSync(linkDir, { mode: 0o700 });
  fs.symlinkSync(h.cli, path.join(linkDir, 'limactl'));
  assert.deepEqual(limaBinaryRules(path.join(linkDir, 'limactl'), pin), ['limactl_not_regular_file']);
  fs.symlinkSync(path.join(h.dir, 'bin'), path.join(h.dir, 'binlink'));
  assert.ok(limaBinaryRules(path.join(h.dir, 'binlink', 'limactl'), pin).includes('limactl_path_has_symlink'));
  // A digest is never computed for a refused file (the digest rule appears only for a clean file).
  assert.ok(!limaBinaryRules(host(t, { cliMode: 0o722 }).cli, `${'0'.repeat(63)}1`).includes('lima_binary_digest_mismatch'));
  // The owner rule is the unchanged READ_ONLY_HOST_CHECKS.limactl branch.
  assert.ok(srcText('lima-host-checks.ts').includes("if (s.uid !== uid()) rules.push('limactl_not_owned_by_user');"));
});

test('PT6 guest image: pin and digest mismatches are refused; readiness uses the approved pin and the signed value only', (t) => {
  const h = host(t);
  assert.deepEqual(guestImageRules(h.image, sha(IMAGE_BYTES)), [], 'a synthetic pin of its own bytes');
  assert.deepEqual(guestImageRules(h.image, GUEST_IMAGE_ARTIFACT.sha256), ['image_digest_mismatch']);
  assert.deepEqual(guestImageRules(h.image, 'short'), ['image_pin_invalid']);
  assert.deepEqual(guestImageRules(path.join(h.dir, 'missing.img'), sha(IMAGE_BYTES)), ['image_missing']);
  const raw = path.join(h.dir, 'guest.raw');
  fs.writeFileSync(raw, IMAGE_BYTES, { mode: 0o600 });
  assert.deepEqual(guestImageRules(raw, sha(IMAGE_BYTES)), ['image_name_not_img']);
  fs.chmodSync(h.image, 0o666);
  assert.ok(guestImageRules(h.image, sha(IMAGE_BYTES)).includes('image_writable_by_others'));
  fs.chmodSync(h.image, 0o600);
  fs.symlinkSync(h.image, path.join(h.dir, 'link.img'));
  assert.deepEqual(guestImageRules(path.join(h.dir, 'link.img'), sha(IMAGE_BYTES)), ['image_not_regular_file']);
  // Readiness: the synthetic image is not the approved image (approved pin; no caller pin is accepted).
  const f = grantFor(t);
  assert.deepEqual(verifyGuestImage(undefined, f.g, h.lima), { item: 'guest_image', status: 'NOT_VERIFIED', basis: 'image_digest_mismatch' });
  assert.equal(verifyGuestImage(undefined, f.g).basis, 'no Lima backend');
  assert.equal(verifyGuestImage.length, 3);
  // The signed-value comparison follows the pin check (static: no file with the approved digest exists here).
  const r = srcText('runtime-validation-readiness.ts');
  const fn = r.slice(r.indexOf('export function verifyGuestImage('), r.indexOf('export function verifyPrivateRoot('));
  assert.ok(fn.indexOf('guestImageRules(host.imagePath, GUEST_IMAGE_ARTIFACT.sha256)') > 0 && fn.indexOf('expected.guestImageSha256 !== GUEST_IMAGE_ARTIFACT.sha256') > fn.indexOf('guestImageRules('));
});

test('PT7 Lima home: abnormal directories and a leftover instance are refused (file system only)', (t) => {
  const h = host(t);
  const f = grantFor(t);
  const lima = (l: string) => verifyPrivateRoot(f.g, l, repositoryRoot, undefined, h.lima)[1];
  // A temporary directory is not the designated Lima home (/private/tmp/prv2b[-id]); a leftover instance is refused.
  fs.mkdirSync(path.join(h.limaHome, 'prc-0123456789abcdef'));
  fs.mkdirSync(path.join(h.limaHome, 'other'));
  const b = lima(h.limaHome).basis.split(',');
  assert.ok(b.includes('lima_home_not_designated_temporary') && b.includes('lima_home_has_instance') && b.includes('lima_home_unexpected_entry'), b.join());
  assert.equal(lima(h.limaHome).status, 'NOT_VERIFIED');
  assert.deepEqual(limaHomeEntryRules(['_config', '_networks']), []);
  assert.deepEqual(limaHomeEntryRules(['prc-0123456789abcdef']), ['lima_home_has_instance']);
  assert.deepEqual(limaHomeEntryRules(['x']), ['lima_home_unexpected_entry']);
  // Mode, links and a missing home.
  const open = tempDir(t, 'prl-open-');
  fs.chmodSync(open, 0o755);
  assert.ok(lima(open).basis.includes('lima_home_not_owner_only'));
  fs.symlinkSync(open, path.join(h.dir, 'lima-link'));
  assert.ok(/lima_home_(path_has_symlink|not_plain_directory)/.test(lima(path.join(h.dir, 'lima-link')).basis));
  assert.match(verifyPrivateRoot(f.g, 'relative', repositoryRoot, undefined, h.lima)[1].basis, /private_root_or_lima_home_path_unsafe/);
  // Without the Lima host context: NOT_VERIFIED (no_lima_backend kept as the rule name).
  assert.match(verifyPrivateRoot(f.g, h.limaHome, repositoryRoot, undefined)[1].basis, /no_lima_backend/);
});

test('PT8 VM limit: one VM and one trial in code, and no leftover trial VM in the Lima home', (t) => {
  const h = host(t);
  assert.deepEqual([STAGE_2B_APPROVED_LIMITS.maxVms, STAGE_2B_APPROVED_LIMITS.maxTrials], [1, 1]);
  assert.deepEqual(vmLimitRules({ maxVms: 1, maxTrials: 1 }, h.limaHome), []);
  assert.deepEqual(verifyVmLimit(undefined, h.lima, h.limaHome), { item: 'vm_limit', status: 'VERIFIED', basis: 'one VM, one trial in code; the Lima home holds no trial VM' });
  assert.deepEqual(vmLimitRules({ maxVms: 2, maxTrials: 1 }, h.limaHome), ['vm_limit_not_one']);
  assert.deepEqual(vmLimitRules({ maxVms: 1, maxTrials: 2 }, h.limaHome), ['vm_limit_not_one']);
  fs.mkdirSync(path.join(h.limaHome, 'prc-00000000000000aa'));
  assert.deepEqual(vmLimitRules({ maxVms: 1, maxTrials: 1 }, h.limaHome), ['leftover_instance_present']);
  assert.deepEqual(verifyVmLimit(undefined, h.lima, h.limaHome), { item: 'vm_limit', status: 'NOT_VERIFIED', basis: 'leftover_instance_present' });
  // A missing Lima home is no evidence that no VM exists.
  assert.deepEqual(vmLimitRules({ maxVms: 1, maxTrials: 1 }, path.join(h.dir, 'absent')), ['lima_home_missing']);
  assert.equal(verifyVmLimit(undefined).basis, 'no Lima backend');
  assert.equal(verifyVmLimit(undefined, h.lima).basis, 'no Lima backend');
});

test('PT9 network isolation: a static mismatch of the configuration is refused; only a verified digest is carried', (t) => {
  const h = host(t);
  const text = renderInstanceConfig(h.image)!;
  assert.deepEqual(instanceConfigIsolationRules(text), []);
  assert.deepEqual(instanceConfigIsolationRules(text.replace('networks: []', 'networks:\n  - lima: shared')), ['isolation_line_missing:networks: []']);
  assert.deepEqual(instanceConfigIsolationRules(text.replace('mounts: []\n', '')), ['isolation_line_missing:mounts: []']);
  assert.deepEqual(instanceConfigIsolationRules(`${text}portForwards:\n  - guestPort: 22\n`), ['isolation_key_repeated:portForwards:']);
  assert.deepEqual(instanceConfigIsolationRules(text.replace('plain: true', 'plain: false')), ['isolation_line_missing:plain: true']);
  assert.deepEqual(instanceConfigIsolationRules(text.replace('propagateProxyEnv: false', 'propagateProxyEnv: true')), ['isolation_line_missing:propagateProxyEnv: false']);
  assert.deepEqual(renderedInstanceConfigCheck('relative.img'), { rules: ['instance_config_unrenderable'], digest: undefined });
  assert.deepEqual(renderedInstanceConfigCheck(path.join(h.dir, 'guest.raw')), { rules: ['instance_config_unrenderable'], digest: undefined });
  // Readiness: VERIFIED for the rendered configuration; the evidence carries exactly its digest, and nothing otherwise.
  const digest = instanceConfigDigest(text);
  assert.deepEqual(verifyNetworkIsolationConfig(undefined, undefined, h.lima), { item: 'network_isolation_configured', status: 'VERIFIED', basis: `rendered instance configuration ${digest}` });
  assert.equal(collectPreflightEvidence(ctx({ limaHost: h.lima, limaHome: h.limaHome })).vmConfigDigest, digest);
  const unrenderable = { limaCliPath: h.cli, imagePath: path.join(h.dir, 'guest.raw') };
  assert.deepEqual(verifyNetworkIsolationConfig(undefined, undefined, unrenderable), { item: 'network_isolation_configured', status: 'NOT_VERIFIED', basis: 'instance_config_unrenderable' });
  assert.equal(itemOf(collectPreflightEvidence(ctx({ limaHost: unrenderable, limaHome: h.limaHome })), 'network_isolation_configured').status, 'NOT_VERIFIED');
  assert.equal(collectPreflightEvidence(ctx({ limaHost: unrenderable, limaHome: h.limaHome })).vmConfigDigest, '');
  assert.equal(collectPreflightEvidence(ctx()).vmConfigDigest, '');
});

test('PT10 Phase A never reads the backend, the writer or a transport: a throwing backend changes nothing; no backend module is imported', (t) => {
  const h = host(t);
  const f = grantFor(t);
  const trap = new Proxy({}, { get: () => assert.fail('the backend was read'), has: () => assert.fail('the backend was read'), getPrototypeOf: () => assert.fail('the backend was read') });
  const writer = new Proxy({}, { get: () => assert.fail('the writer was read'), getPrototypeOf: () => assert.fail('the writer was read') });
  const base = { grant: f.g, registry: f.reg, limaHost: h.lima, limaHome: h.limaHome };
  const a = collectPreflightEvidence(ctx({ ...base, backend: undefined }));
  const b = collectPreflightEvidence(ctx({ ...base, backend: trap, configWriter: writer }));
  assert.deepEqual(b.items, a.items);
  assert.equal(b.vmConfigDigest, a.vmConfigDigest);
  for (const c of [verifyLimaBinary(trap, h.lima), verifyGuestImage(trap, f.g, h.lima), verifyVmLimit(trap, h.lima, h.limaHome), verifyNetworkIsolationConfig(trap, writer, h.lima), verifyPrivateRoot(f.g, h.limaHome, repositoryRoot, trap, h.lima)[1]])
    assert.notEqual(c.basis, 'verifier_failed', c.item);
  const imports = [...srcText('runtime-validation-readiness.ts').matchAll(/from '\.\/([a-z-]+)\.ts'/g)].map((m) => m[1]);
  for (const m of ['lima-backend', 'runtime-validation-config-writer', 'async-process-transport', 'process-transport', 'transport-authority', 'vm-config-writer', 'execution-gate'])
    assert.ok(!imports.includes(m), m);
});

test('PT11 the 15 items, the pinned exports and the pinned bases are unchanged', (t) => {
  assert.deepEqual(PREFLIGHT_ITEMS.map(([i]) => i), ['policy_identity', 'human_authorization', 'trusted_key', 'trusted_clock', 'nonce_registry', 'node_archive', 'lima_binary', 'guest_image', 'private_root',
    'lima_home', 'vm_limit', 'resource_controls_available', 'network_isolation_configured', 'workload_identity', 'evidence_collection_ready']);
  // The pinned admission test's context: backend undefined, no Lima host context.
  const f = grantFor(t);
  const ev = collectPreflightEvidence(ctx({ grant: f.g, registry: f.reg }));
  assert.ok(isIssuedPreflightEvidence(ev) && ev.origin === 'VERIFIER');
  for (const i of ['lima_binary', 'guest_image', 'vm_limit', 'network_isolation_configured']) assert.equal(itemOf(ev, i).basis, 'no Lima backend', i);
  assert.deepEqual(ev.items.map((c) => c.item), PREFLIGHT_ITEMS.map(([i]) => i));
  const r = srcText('runtime-validation-readiness.ts');
  assert.equal((r.match(/issue\('VERIFIER'/g) ?? []).length, 1);
  assert.equal((r.match(/ISSUED_EVIDENCE\.add\(/g) ?? []).length, 1);
  assert.ok(/readonly backend: unknown;/.test(r.slice(r.indexOf('export interface PreflightContext'))));
  // Every Phase A item stays NOT_VERIFIED without its host fact (fail closed).
  const none = collectPreflightEvidence(ctx());
  for (const i of PHASE_A) assert.equal(itemOf(none, i).status, 'NOT_VERIFIED', i);
});

test('PT12 readiness GO is unreachable while production authority is disabled, even with every Phase A host fact present', (t) => {
  const h = host(t);
  const f = grantFor(t);
  const ev = collectPreflightEvidence(ctx({ grant: f.g, registry: f.reg, limaHost: h.lima, limaHome: h.limaHome }));
  const r = evaluateReadiness(ev);
  assert.equal(r.decision, 'NO_GO');
  // Each of these blocks alone in the current state (constants, not inputs).
  assert.equal(TRUSTED_OPERATION_KEYS.length, 0);
  assert.equal(EVIDENCE_WRITER_AVAILABLE, false);
  assert.equal(LIMA_BINARY_SHA256_PIN, undefined);
  for (const i of ['trusted_key', 'trusted_clock', 'lima_binary', 'resource_controls_available', 'workload_identity', 'evidence_collection_ready']) assert.ok(r.blocking.includes(i as never), i);
  assert.equal(itemOf(ev, 'trusted_key').basis, 'TRUSTED_OPERATION_KEYS is empty');
  assert.equal(itemOf(ev, 'evidence_collection_ready').basis, 'no sanitized summary writer yet');
  // The Phase A facts that can hold here do hold (vm_limit, network isolation and its carried digest), and GO is still
  // unreachable: they never compensate for another item.
  assert.equal(itemOf(ev, 'vm_limit').status, 'VERIFIED');
  assert.equal(itemOf(ev, 'network_isolation_configured').status, 'VERIFIED');
  assert.match(ev.vmConfigDigest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(r.rules, []);
});
