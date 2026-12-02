// Stage 2B WP6-3 (HD-0005): the non-authorizing host precheck. Synthetic and non-executing: synthetic Lima CLI, image
// and Lima-home files in fresh OS temporary directories (hardening fixtures), synthetic pins passed only to the
// environment-taking core. The approved precheck is run only on these temporary files, never on a real Lima home, CLI,
// image or archive. Nothing runs Lima, touches a VM, a guest or the network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PRIVATE_ROOT_TEST_DIR_PREFIX } from '../src/index.ts';
import { issueTestRuntimeValidationLease } from '../src/runtime-validation-lease.ts';
import { admitRuntimeValidationCore, beginRuntimeValidationRun } from '../src/runtime-validation-entry.ts';
import { PRECHECK_ITEMS, precheckRuntimeValidationHost, precheckRuntimeValidationHostCore, type HostPrecheckContext, type PrecheckEnvironment } from '../src/runtime-validation-precheck.ts';
import { evaluateReadiness, isIssuedPreflightEvidence } from '../src/runtime-validation-readiness.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { tempDir } from './support/hardening-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const CLI_BYTES = Buffer.from('#!/bin/sh\n# synthetic Lima CLI for tests: never executed\n');
const IMAGE_BYTES = Buffer.from('synthetic guest image bytes (not an image)\n');

// Synthetic environment: synthetic pins of the synthetic files, a test Lima-home designation, a synthetic archive gate.
function syntheticEnv(over: Partial<PrecheckEnvironment> = {}): PrecheckEnvironment {
  return {
    limaBinarySha256: sha(CLI_BYTES), guestImageSha256: sha(IMAGE_BYTES), nodeArchive: (v) => (v === undefined ? { ok: false, basis: 'runtime_archive_not_supplied' } : { ok: true, basis: 'synthetic archive' }),
    designatedLimaHome: (d) => path.basename(d).startsWith('prl-'), limits: { maxVms: 1, maxTrials: 1 }, ...over,
  };
}
const SYNTHETIC_VERIFICATION = { status: 'VERIFIED_OFFLINE' } as never;
function hostFiles(t: TestContext) {
  const dir = tempDir(t, 'phantom-rc-precheck-');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { mode: 0o700 });
  const cli = path.join(bin, 'limactl');
  fs.writeFileSync(cli, CLI_BYTES, { mode: 0o700 });
  const image = path.join(dir, 'guest.img');
  fs.writeFileSync(image, IMAGE_BYTES, { mode: 0o600 });
  const limaHome = tempDir(t, 'prl-');
  const ctx: HostPrecheckContext = { repositoryRoot, limaCliPath: cli, imagePath: image, limaHome, runtimeVerification: SYNTHETIC_VERIFICATION, runtimeProfile: undefined };
  return { dir, cli, image, limaHome, ctx };
}
const item = (r: { items: readonly { item: string; status: string; basis: string }[] }, i: string) => r.items.find((x) => x.item === i)!;

test('PT1 the precheck passes for clean synthetic host files with synthetic pins, and each item refuses on its own', (t) => {
  const h = hostFiles(t);
  const ok = precheckRuntimeValidationHostCore(h.ctx, syntheticEnv());
  assert.equal(ok.status, 'PRECHECK_PASSED', JSON.stringify(ok.items));
  assert.equal(ok.environment, 'SYNTHETIC');
  assert.equal(ok.authorizes, 'NOTHING');
  assert.equal(ok.kind, 'HOST_PRECHECK');
  assert.deepEqual(ok.items.map((i) => i.item), [...PRECHECK_ITEMS]);
  assert.ok(Object.isFrozen(ok) && Object.isFrozen(ok.items) && ok.items.every((i) => Object.isFrozen(i)));
  // One broken input at a time: exactly that item fails.
  const cases: [string, Partial<HostPrecheckContext>, Partial<PrecheckEnvironment>][] = [
    ['node_archive', { runtimeVerification: undefined }, {}],
    ['lima_binary', {}, { limaBinarySha256: `${'0'.repeat(63)}1` }],
    ['guest_image', {}, { guestImageSha256: `${'0'.repeat(63)}1` }],
    ['lima_home', {}, { designatedLimaHome: () => false }],
    ['vm_limit', {}, { limits: { maxVms: 2, maxTrials: 1 } }],
  ];
  for (const [name, c, e] of cases) {
    const r = precheckRuntimeValidationHostCore({ ...h.ctx, ...c }, syntheticEnv(e));
    assert.equal(r.status, 'PRECHECK_FAILED', name);
    assert.deepEqual(r.items.filter((i) => i.status !== 'VERIFIED').map((i) => i.item), [name], name);
  }
  // A configuration that cannot be rendered fails both the image and the isolation items.
  const raw = path.join(h.dir, 'guest.raw');
  fs.writeFileSync(raw, IMAGE_BYTES, { mode: 0o600 });
  const r = precheckRuntimeValidationHostCore({ ...h.ctx, imagePath: raw }, syntheticEnv());
  assert.deepEqual(item(r, 'network_isolation_configured'), { item: 'network_isolation_configured', status: 'NOT_VERIFIED', basis: 'instance_config_unrenderable' });
  assert.equal(item(r, 'guest_image').basis, 'image_name_not_img');
  // Absent or malformed inputs fail closed; a throwing environment is precheck_failed, never a pass.
  const empty = precheckRuntimeValidationHostCore({} as HostPrecheckContext, syntheticEnv());
  assert.equal(empty.status, 'PRECHECK_FAILED');
  assert.ok(empty.items.every((i) => i.status === 'NOT_VERIFIED'));
  const thrown = precheckRuntimeValidationHostCore(h.ctx, syntheticEnv({ nodeArchive: () => { throw new Error('x'); } }));
  assert.equal(item(thrown, 'node_archive').basis, 'precheck_failed');
});

test('PT4 (precheck) the approved precheck has no Lima binary pin: lima_binary NOT_VERIFIED, the result PRECHECK_FAILED', (t) => {
  const h = hostFiles(t);
  const r = precheckRuntimeValidationHost(h.ctx);
  assert.equal(r.environment, 'APPROVED');
  assert.equal(r.status, 'PRECHECK_FAILED');
  assert.deepEqual(item(r, 'lima_binary'), { item: 'lima_binary', status: 'NOT_VERIFIED', basis: 'lima_binary_pin_absent' });
  // The synthetic image is not the approved image; the archive verification is not one for the approved pin; a
  // temporary directory is not the designated Lima home.
  assert.equal(item(r, 'guest_image').basis, 'image_digest_mismatch');
  assert.equal(item(r, 'node_archive').status, 'NOT_VERIFIED');
  assert.match(item(r, 'lima_home').basis, /lima_home_not_designated_temporary/);
  // A copy of an environment is never the approved one.
  assert.equal(precheckRuntimeValidationHostCore(h.ctx, { ...syntheticEnv(), limaBinarySha256: undefined }).environment, 'SYNTHETIC');
});

test('PT2 a precheck result never becomes readiness GO: it is not issued evidence', (t) => {
  const h = hostFiles(t);
  const ok = precheckRuntimeValidationHostCore(h.ctx, syntheticEnv());
  assert.equal(ok.status, 'PRECHECK_PASSED');
  assert.equal(isIssuedPreflightEvidence(ok), false);
  for (const options of [{}, { allowTestOrigin: true }]) {
    const r = evaluateReadiness(ok, options);
    assert.equal(r.decision, 'NO_GO');
    assert.ok(r.rules.includes('evidence_not_issued'));
    assert.equal(r.origin, 'NONE');
  }
  // A look-alike built from its items, a Proxy and a copy are no evidence either.
  for (const fake of [{ origin: 'VERIFIER', runId: 'rv-1', vmConfigDigest: `sha256:${'a'.repeat(64)}`, items: ok.items.map((i) => ({ ...i })) }, new Proxy(ok, {}), { ...ok }])
    assert.ok(evaluateReadiness(fake, { allowTestOrigin: true }).rules.includes('evidence_not_issued'));
});

test('PT3 a precheck result gives no admission, lease or permit', (t) => {
  const h = hostFiles(t);
  const ok = precheckRuntimeValidationHostCore(h.ctx, syntheticEnv());
  const root = tempDir(t, PRIVATE_ROOT_TEST_DIR_PREFIX);
  const a = admitRuntimeValidationCore({ grant: ok, evidence: ok, privateDataRoot: root, limaHome: h.limaHome, repositoryRoot }, () => []);
  assert.equal(a.ok, false);
  const a2 = admitRuntimeValidationCore({ grant: undefined, evidence: ok, privateDataRoot: root, limaHome: h.limaHome, repositoryRoot }, () => []);
  assert.equal(a2.ok, false);
  assert.deepEqual(beginRuntimeValidationRun(ok, { grant: ok, registry: undefined, reading: undefined }), { ok: false, rules: ['admission_absent'] });
  assert.deepEqual(issueTestRuntimeValidationLease({ grant: ok, runId: 'rv-1', nonce: 'a'.repeat(32), privateDataRoot: root, limaHome: h.limaHome, vmConfigDigest: `sha256:${'a'.repeat(64)}`, registry: undefined, reading: undefined }),
    { ok: false, rules: ['grant_not_claimed'] });
  // The precheck module names no issuer of evidence, admission, lease or permit (static; see also boundary R-P4).
  const text = fs.readFileSync(path.resolve(here, '../src/runtime-validation-precheck.ts'), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const token of ['ISSUED_EVIDENCE', 'issuePreflightEvidence', 'admitRuntimeValidation', 'issueTestRuntimeValidationLease', 'requestLeaseStep', 'claimRuntimeValidationGrant']) assert.ok(!text.includes(token), token);
});

test('PT5 / PT6 (precheck) CLI and image refusals: link, mode, name and digest', (t) => {
  const h = hostFiles(t);
  fs.chmodSync(h.cli, 0o722);
  assert.ok(item(precheckRuntimeValidationHostCore(h.ctx, syntheticEnv()), 'lima_binary').basis.includes('limactl_writable_by_others'));
  fs.chmodSync(h.cli, 0o600);
  assert.ok(item(precheckRuntimeValidationHostCore(h.ctx, syntheticEnv()), 'lima_binary').basis.includes('limactl_not_executable'));
  fs.chmodSync(h.cli, 0o700);
  const link = path.join(h.dir, 'linked');
  fs.mkdirSync(link, { mode: 0o700 });
  fs.symlinkSync(h.cli, path.join(link, 'limactl'));
  assert.equal(item(precheckRuntimeValidationHostCore({ ...h.ctx, limaCliPath: path.join(link, 'limactl') }, syntheticEnv()), 'lima_binary').basis, 'limactl_not_regular_file');
  assert.equal(item(precheckRuntimeValidationHostCore({ ...h.ctx, limaCliPath: '' }, syntheticEnv()), 'lima_binary').basis, 'lima_cli_path_absent');
  fs.writeFileSync(h.image, Buffer.from('changed'), { mode: 0o600 });
  assert.equal(item(precheckRuntimeValidationHostCore(h.ctx, syntheticEnv()), 'guest_image').basis, 'image_digest_mismatch');
});

test('PT7 / PT8 (precheck) the Lima home: mode, link, missing, leftover instance and unexpected entry; one VM, one trial', (t) => {
  const h = hostFiles(t);
  const lima = (c: Partial<HostPrecheckContext>, e: Partial<PrecheckEnvironment> = {}) => precheckRuntimeValidationHostCore({ ...h.ctx, ...c }, syntheticEnv(e));
  fs.chmodSync(h.limaHome, 0o755);
  assert.ok(item(lima({}), 'lima_home').basis.includes('lima_home_not_owner_only'));
  fs.chmodSync(h.limaHome, 0o700);
  const missing = path.join(h.dir, 'prl-absent');
  assert.equal(item(lima({ limaHome: missing }), 'lima_home').basis, 'lima_home_missing');
  assert.equal(item(lima({ limaHome: missing }), 'vm_limit').basis, 'lima_home_missing');
  fs.symlinkSync(h.limaHome, path.join(h.dir, 'prl-link'));
  assert.equal(item(lima({ limaHome: path.join(h.dir, 'prl-link') }), 'lima_home').basis, 'lima_home_not_plain_directory');
  assert.match(item(lima({ limaHome: path.join(repositoryRoot, 'packages') }), 'lima_home').basis, /lima_home_overlaps_repository/);
  fs.mkdirSync(path.join(h.limaHome, '_config'));
  assert.equal(lima({}).status, 'PRECHECK_PASSED', 'Lima own entries are expected');
  fs.mkdirSync(path.join(h.limaHome, 'prc-0123456789abcdef'));
  const r = lima({});
  assert.equal(item(r, 'lima_home').basis, 'lima_home_has_instance');
  assert.equal(item(r, 'vm_limit').basis, 'leftover_instance_present');
  fs.rmSync(path.join(h.limaHome, 'prc-0123456789abcdef'), { recursive: true });
  fs.mkdirSync(path.join(h.limaHome, 'stray'));
  assert.equal(item(lima({}), 'lima_home').basis, 'lima_home_unexpected_entry');
  assert.equal(item(lima({}), 'vm_limit').status, 'VERIFIED', 'a stray entry is not a VM');
  assert.equal(item(lima({}, { limits: { maxVms: 1, maxTrials: 3 } }), 'vm_limit').basis, 'vm_limit_not_one');
});

test('PT9 (precheck) network isolation: the configuration that would be rendered, nothing written', (t) => {
  const h = hostFiles(t);
  const before = fs.readdirSync(h.dir).sort();
  const r = precheckRuntimeValidationHostCore(h.ctx, syntheticEnv());
  assert.match(item(r, 'network_isolation_configured').basis, /^rendered instance configuration sha256:[0-9a-f]{64}$/);
  assert.equal(item(precheckRuntimeValidationHostCore({ ...h.ctx, imagePath: 'relative.img' }, syntheticEnv()), 'network_isolation_configured').basis, 'instance_config_unrenderable');
  assert.deepEqual(fs.readdirSync(h.dir).sort(), before, 'the precheck writes nothing');
  assert.deepEqual(fs.readdirSync(h.limaHome), []);
});
