// Stage 2B Runtime Validation Readiness (code only, non-executing): resource enforcement contract (WP1), Lima copy /
// shell / bootstrap construction and the guest staging layout (WP2), the guest runtime artifact (WP3), the
// RUNTIME_VALIDATION_1VM authorization with durable single use (WP4) and the private runtime root (WP5). No VM, guest,
// Lima, process, network or runtime is run. Writes only into fresh OS temporary directories (hardening fixtures).
import assert from 'node:assert/strict';
import { createHash, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as agent from '../guest-agent/protocol.ts';
import { AGENT_TIMEOUT_MARGIN_MS } from '../src/candidate-executor.ts';
import { CPU_PERIOD_US, WORKING_MEMORY_MIB, checkTrialLimits } from '../src/candidate-guest-agent.ts';
import {
  BOOTSTRAP_AGENT_FILES, BOOTSTRAP_RUNTIME_ARCHIVE, argvIsShellInert, buildBootstrapDigestCommand, buildBootstrapInstallCommand, buildCopyInCommand,
  buildProvisionRuntimeCommand, guestStageDir, parseSha256sumLine,
} from '../src/candidate-lima-transfer.ts';
import { CANDIDATE_OPERATIONS_ENABLED, CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { GUEST_AGENT_FILE_NAMES, computeExecutionIntegrityManifest, guestAgentDigestOf, readGuestAgentTree } from '../src/code-integrity.ts';
import { TRUSTED_HUMAN_AUTHORIZATION_KEYS, TRUSTED_WALL_CLOCK_AVAILABLE } from '../src/human-authorization.ts';
import { checkPrivateRuntimeRoot } from '../src/lima-host-checks.ts';
import { PRIVATE_ROOT_LAYOUT, classifyPrivateRuntimeRoot, isOwnedCleanupTarget, type DirectoryFact, type PrivateRootFacts } from '../src/private-runtime-root.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { GUEST_RUNTIME_ARTIFACT, checkGuestRuntimeArtifact, runtimeArchiveReadiness } from '../src/runtime-guest-artifact.ts';
import { NODE_RUNTIME_PIN } from '../src/runtime-pin.ts';
import { HostClockAdapter, type HostClockReading } from '../src/host-clock.ts';
import {
  RUNTIME_VALIDATION_MAX_VALIDITY_MS, STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, TRUSTED_CLOCK_AVAILABLE, TRUSTED_OPERATION_KEYS, authorizeRuntimeValidation,
  authorizeRuntimeValidationCore, type NonceConsumptionRecord, type OperationScopedTrustAnchor, type RuntimeValidationExpected,
} from '../src/runtime-validation-authorization.ts';
import { TX, repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, tempDir, testKey } from './support/hardening-fixtures.ts';
import { verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const agentDir = path.resolve(here, '../guest-agent');
const read = (f: string) => fs.readFileSync(path.join(agentDir, f), 'utf8');
const H02 = { trialWallMs: 5000, graceMs: 1000, stdoutBytes: 65536, stderrBytes: 65536, memoryMiB: 512, pids: 128, diskMiB: 64, cpuPercent: 100 };
const VM = 'prc-0123456789abcdef';

// --- WP1 resource enforcement --------------------------------------------------------------------------------------------

test('WP1 the H-02 limits pass both sides; CPU is required and bounded; memory must hold the tmpfs plus working memory (T-B)', () => {
  assert.deepEqual(checkTrialLimits(H02), []);
  const rulesOf = (o: Record<string, unknown>) => checkTrialLimits({ ...H02, ...o });
  for (const cpuPercent of [0, 24, 101, 50.5, '100']) assert.ok(rulesOf({ cpuPercent }).includes('limit_cpu_out_of_range'), String(cpuPercent));
  const { cpuPercent: _c, ...noCpu } = H02;
  assert.deepEqual(checkTrialLimits(noCpu), ['limits_schema_invalid']);
  // EC-03's initial 128 MiB / 64 MiB is inconsistent under T-B (128 < 64 + 96): refused, never adjusted.
  assert.deepEqual(rulesOf({ memoryMiB: 128 }), ['limit_memory_below_tmpfs_plus_working_memory']);
  assert.deepEqual(rulesOf({ memoryMiB: 64 + WORKING_MEMORY_MIB }), []);
  assert.deepEqual(rulesOf({ memoryMiB: 64 }), ['limit_memory_not_above_disk']);
  assert.ok(rulesOf({ trialWallMs: 5001 }).includes('limit_trial_wall_out_of_range'));
  // The Agent applies the same rules to the request it receives.
  assert.equal(agent.WORKING_MEMORY_MIB, WORKING_MEMORY_MIB);
  assert.equal(agent.CPU_PERIOD_US, CPU_PERIOD_US);
  assert.equal(agent.cpuMaxValue(100), '100000 100000');
  assert.equal(agent.cpuMaxValue(25), '25000 100000');
  // The Stage 2B authorization limits are exactly H-02 plus one VM, one trial and the run budget.
  const { maxVms, maxTrials, runBudgetMs, ...trial } = STAGE_2B_APPROVED_LIMITS;
  assert.deepEqual(trial, H02);
  assert.deepEqual([maxVms, maxTrials, runBudgetMs], [1, 1, 900000]);
});

test('WP1 the Agent applies every control and reads it back before a unit is ready; output over the limit stops the target', () => {
  const main = read('main.ts');
  for (const s of ["fs.statfsSync('/sys/fs/cgroup').type !== CGROUP2_SUPER_MAGIC", "for (const c of ['cpu', 'memory', 'pids'])", "'+cpu +memory +pids'",
    "['memory.max', String(r.limits.memoryMiB * 1024 * 1024)]", "['memory.swap.max', '0']", "['memory.oom.group', '1']", "['pids.max', String(r.limits.pids)]",
    "['cpu.max', cpuMax]", 'const cpuMax = cpuMaxValue(r.limits.cpuPercent);', "if (cpuMax === undefined) throw new Error('cpu_limit_invalid');", "cgroup_readback_mismatch_", 'cgroup_controller_not_delegated_',
    'st.type !== TMPFS_MAGIC || st.blocks * st.bsize !== r.limits.diskMiB * 1024 * 1024', "`size=${r.limits.diskMiB}m,",
    'if (out.observed > out.limit) overflow();', 'if (err.observed > err.limit) overflow();', 'events.outputLimitHit = true; stop();',
    "fs.writeFileSync(`${cg}/cgroup.kill`, '1')", 'r.limits.trialWallMs', 'r.limits.graceMs'])
    assert.ok(main.includes(s), s);
  // A unit is ready only when every rule list is empty and network deny was verified.
  assert.ok(main.includes('return { network, prepared: rules.length === 0, trace, rules };'));
  assert.ok(main.includes('return reply(p.prepared && p.network, p.rules);'));
  // The wall clock starts when the target starts, inside the guest: VM boot and copy-in are outside it.
  assert.ok(main.indexOf('const wall = ') > main.indexOf('const child = '));
});

test('WP1 the Agent transport timeout must cover the trial wall, the grace period and a margin', () => {
  assert.equal(AGENT_TIMEOUT_MARGIN_MS, 30000);
  assert.ok(TX.timeoutsMs.agent >= H02.trialWallMs + H02.graceMs + AGENT_TIMEOUT_MARGIN_MS);
});

// --- WP2 Lima copy / shell / bootstrap ----------------------------------------------------------------------------------

const T = 'candidate-run-synthetic-p0-s1-t1';
function listing(over: (e: agent.StageEntry[]) => agent.StageEntry[] = (e) => e, files = 3) {
  const d = agent.stageDir(T);
  const dir = (p: string): agent.StageEntry => ({ path: p, kind: 'directory', uid: 501, mode: 0o755 });
  const file = (p: string): agent.StageEntry => ({ path: p, kind: 'file', uid: 501, mode: 0o644 });
  const e = [dir(d), dir(`${d}/files`), ...Array.from({ length: files }, (_, i) => file(agent.stagedFilePath(T, i))), file(agent.stagedScenarioPath(T)), file(agent.stagedRequestPath(T)),
    dir(`${d}/bootstrap`), ...agent.BOOTSTRAP_NAMES.map((n) => file(`${d}/bootstrap/${n}`))];
  return over(e);
}
const PARENT: agent.StageEntry = { path: '/tmp', kind: 'directory', uid: 0, mode: 0o1777 };
const stageRules = (e: agent.StageEntry[], parent = PARENT) => agent.validateStageListing(T, 3, 501, parent, e);

test('WP2 the guest staging layout is accepted only exactly; nested, linked, extra, missing, foreign or writable entries fail closed', () => {
  assert.deepEqual(stageRules(listing()), []);
  const d = agent.stageDir(T);
  const has = (e: agent.StageEntry[], rule: string, parent = PARENT) => assert.ok(stageRules(e, parent).includes(rule), `${rule}: ${JSON.stringify(stageRules(e, parent))}`);
  // A destination that already existed: scp -r nests the copy one level deeper.
  has(listing((e) => e.map((x) => (x.path === d ? x : { ...x, path: x.path.replace(d, `${d}/${T}`) })).concat([{ path: `${d}/${T}`, kind: 'directory', uid: 501, mode: 0o755 }])), 'stage_unexpected_entry');
  has(listing((e) => e.map((x) => (x.path === d ? x : { ...x, path: x.path.replace(d, `${d}/${T}`) }))), 'stage_entry_missing');
  has(listing((e) => e.map((x) => (x.path === agent.stagedRequestPath(T) ? { ...x, kind: 'symlink' } : x))), 'stage_link_present');
  has(listing((e) => e.map((x) => (x.path === `${d}/files` ? { ...x, kind: 'symlink' } : x))), 'stage_link_present');
  has(listing((e) => [...e, { path: `${d}/files/f003`, kind: 'file', uid: 501, mode: 0o644 }]), 'stage_unexpected_entry');
  has(listing((e) => [...e, { path: `${d}/evil`, kind: 'symlink', uid: 501, mode: 0o777 }]), 'stage_link_present');
  has(listing((e) => e.filter((x) => x.path !== agent.stagedScenarioPath(T))), 'stage_entry_missing');
  has(listing((e) => e.map((x) => (x.path === agent.stagedFilePath(T, 0) ? { ...x, uid: 0 } : x))), 'stage_entry_foreign_owner');
  has(listing((e) => e.map((x) => (x.path === agent.stagedFilePath(T, 1) ? { ...x, mode: 0o666 } : x))), 'stage_entry_group_or_other_writable');
  has(listing((e) => e.map((x) => (x.path === d ? { ...x, mode: 0o777 } : x))), 'stage_entry_group_or_other_writable');
  has(listing((e) => e.map((x) => (x.path === `${d}/bootstrap/main.ts` ? { ...x, kind: 'other' } : x))), 'stage_entry_type_mismatch');
  has(listing((e) => [...e, e[2]!]), 'stage_entry_duplicated');
  has(listing(), 'stage_parent_not_root_sticky', { ...PARENT, mode: 0o777 });
  has(listing(), 'stage_parent_not_root_sticky', { ...PARENT, uid: 501 });
  has(listing(), 'stage_parent_not_root_sticky', { ...PARENT, kind: 'symlink' });
  assert.deepEqual(agent.validateStageListing('../x', 3, 501, PARENT, listing()), ['stage_arguments_invalid']);
  assert.deepEqual(agent.validateStageListing(T, 3, 0, PARENT, listing()), ['stage_arguments_invalid']);
  // The Agent checks the layout before anything staged is used.
  const main = read('main.ts');
  assert.ok(main.indexOf('const stage = stageRules(r);') < main.indexOf('s.runtimeVerified = verifyRuntime();'));
  assert.ok(main.includes('Number(process.env.SUDO_UID)') && main.includes('fs.lstatSync(p)'));
});

test('WP2 copy-in is one recursive scp copy into a fresh /tmp directory; agent and bootstrap argv are closed and shell-inert', () => {
  const c = buildCopyInCommand(TX, { vmName: VM, trialId: T });
  assert.ok(c.ok);
  if (!c.ok) return;
  assert.deepEqual([...c.command.argv.slice(1)], ['copy', '--backend=scp', '-r', `${TX.stagingRoot}/${T}`, `${VM}:/tmp/phantom-stage-${T}`]);
  assert.equal(guestStageDir(T), agent.stageDir(T));
  for (const file of BOOTSTRAP_AGENT_FILES) {
    const i = buildBootstrapInstallCommand(TX, { vmName: VM, trialId: T, file });
    const d = buildBootstrapDigestCommand(TX, { vmName: VM, file });
    assert.ok(i.ok && d.ok, file);
    if (!i.ok || !d.ok) continue;
    const mode = file.endsWith('.ts') ? '0444' : '0555';
    assert.deepEqual([...i.command.argv.slice(5)], ['sudo', '-n', '/usr/bin/install', '-o', 'root', '-g', 'root', '-m', mode, '-D', `/tmp/phantom-stage-${T}/bootstrap/${file}`, `/opt/phantom/agent/${file}`]);
    assert.deepEqual([...d.command.argv.slice(5)], ['sudo', '-n', '/usr/bin/sha256sum', '--', `/opt/phantom/agent/${file}`]);
    assert.ok(argvIsShellInert(i.command.argv) && argvIsShellInert(d.command.argv));
  }
  const p = buildProvisionRuntimeCommand(TX, { vmName: VM, trialId: T });
  assert.ok(p.ok && p.command.argv.slice(5).join(' ') === `sudo -n /opt/phantom/agent/provision-runtime.sh /tmp/phantom-stage-${T}/bootstrap/${NODE_RUNTIME_PIN.archive}`);
  // Malicious argv, path substitution and open sets are refused before anything is built.
  assert.deepEqual(buildBootstrapInstallCommand(TX, { vmName: VM, trialId: T, file: '../../etc/sudoers' as never }), { ok: false, rule: 'bootstrap_file_unknown' });
  assert.deepEqual(buildBootstrapInstallCommand(TX, { vmName: VM, trialId: 'x;id', file: 'agent' }), { ok: false, rule: 'trial_id_invalid' });
  assert.deepEqual(buildBootstrapDigestCommand(TX, { vmName: VM, file: 'agent', path: '/etc/shadow' } as never), { ok: false, rule: 'arguments_not_closed' });
  assert.deepEqual(buildProvisionRuntimeCommand(TX, { vmName: VM, trialId: '$(reboot)' }), { ok: false, rule: 'trial_id_invalid' });
  assert.deepEqual(buildCopyInCommand(TX, { vmName: VM, trialId: 'x', rel: 'y' } as never), { ok: false, rule: 'arguments_not_closed' });
  assert.equal(buildCopyInCommand(TX, { vmName: `${VM}:/etc`, trialId: T }).ok, false);
});

test('WP2 sha256sum output is accepted only as one exact line for the expected path', () => {
  const h = 'a'.repeat(64);
  const p = '/opt/phantom/agent/agent';
  assert.equal(parseSha256sumLine(`${h}  ${p}\n`, p), h);
  for (const bad of [`${h}  ${p}`, `${h} ${p}\n`, `${h.toUpperCase()}  ${p}\n`, `${h}  /opt/phantom/agent/main.ts\n`, `${h}  ${p}\n${h}  ${p}\n`, `\\${h}  ${p}\n`, `${h}  ${p}\r\n`, 3, ''])
    assert.equal(parseSha256sumLine(bad, p), undefined, JSON.stringify(bad));
});

test('WP2 / WP3 the bootstrap set is closed and the same everywhere; the provisioning script is disabled and offline', () => {
  assert.deepEqual([...BOOTSTRAP_AGENT_FILES], [...GUEST_AGENT_FILE_NAMES]);
  assert.deepEqual([...agent.BOOTSTRAP_NAMES], [...BOOTSTRAP_AGENT_FILES, BOOTSTRAP_RUNTIME_ARCHIVE]);
  assert.equal(BOOTSTRAP_RUNTIME_ARCHIVE, NODE_RUNTIME_PIN.archive);
  const tree = readGuestAgentTree(repositoryRoot);
  assert.ok(tree.ok, JSON.stringify(tree));
  if (!tree.ok) return;
  assert.match(tree.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(guestAgentDigestOf([...tree.files].reverse()), undefined);
  assert.notEqual(guestAgentDigestOf(tree.files.map((f, i) => (i === 0 ? { ...f, bytes: new Uint8Array([...f.bytes, 10]) } : f))), tree.digest);
  const sh = read('provision-runtime.sh');
  assert.ok(sh.indexOf('[ "$PROVISION_ENABLED" = 1 ] || {') < sh.indexOf('sha256sum'));
  assert.match(sh, /^PROVISION_ENABLED=0$/m);
  assert.ok(sh.includes(`PIN_SHA256=${NODE_RUNTIME_PIN.sha256}`) && sh.includes(`PIN_ROOT=${NODE_RUNTIME_PIN.archiveRoot}`) && sh.includes(`PIN_VERSION=v${NODE_RUNTIME_PIN.version}`));
  for (const t of ['curl', 'wget', 'apt', 'snap ', 'pip', 'npm', 'http']) assert.ok(!sh.includes(t), t);
  for (const t of ['--no-same-owner', 'tar -tzf', 'provision:member_traversal', 'provision:link_escapes_root', 'provision:target_exists', 'provision:runtime_identity_mismatch'])
    assert.ok(sh.includes(t), t);
  const main = read('main.ts');
  assert.match(main, /^export const AGENT_EXECUTION_ENABLED = false;$/m);
});

// --- WP3 runtime artifact ------------------------------------------------------------------------------------------------

test('WP3 the guest runtime artifact is the approved pin; a missing archive is an unmet Human prerequisite, never a pass', () => {
  assert.deepEqual(checkGuestRuntimeArtifact(), []);
  const a = GUEST_RUNTIME_ARTIFACT;
  assert.deepEqual([a.version, a.platform, a.arch, a.archive, a.archiveFormat, a.sha256, a.guestInstallRoot, a.guestBinary],
    ['26.13.0', 'linux', 'arm64', 'node-v26.13.0-linux-arm64.tar.gz', 'tar+gzip', '439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791', '/opt/phantom/node', '/opt/phantom/node/bin/node']);
  assert.equal(a.provenance.archiveAcquisition, 'HUMAN_PREREQUISITE');
  assert.equal(a.provenance.pgpSignatureVerification, 'NOT_PERFORMED');
  assert.equal(a.guestCompatibility, 'NOT_PROVEN_UNTIL_RUN');
  assert.ok(checkGuestRuntimeArtifact({ ...a, sha256: 'f'.repeat(64) }).includes('archive_sha256_not_pin'));
  assert.ok(checkGuestRuntimeArtifact({ ...a, arch: 'x64' as never }).includes('guest_platform_not_linux_arm64'));
  assert.ok(checkGuestRuntimeArtifact({ ...a, guestBinary: '/usr/bin/node' as never }).includes('guest_binary_differs_from_invocation'));
  const syntheticProfile = verifiedSyntheticRuntime();
  assert.deepEqual(runtimeArchiveReadiness(undefined, syntheticProfile.runtimeProfile), { status: 'UNMET_HUMAN_PREREQUISITE', rule: 'runtime_archive_not_supplied' });
  assert.deepEqual(runtimeArchiveReadiness({ status: 'REJECTED', rules: ['archive_digest_mismatch'] }, syntheticProfile.runtimeProfile), { status: 'REJECTED', rules: ['archive_digest_mismatch'] });
  // A verification issued for a synthetic (untrusted) pin never makes the prerequisite MET.
  assert.equal(runtimeArchiveReadiness(syntheticProfile.verification as never, syntheticProfile.runtimeProfile).status, 'REJECTED');
});

// --- WP4 RUNTIME_VALIDATION_1VM authorization ---------------------------------------------------------------------------

const V2 = computeExecutionIntegrityManifest(repositoryRoot);
assert.ok(V2.ok);
const TREE = readGuestAgentTree(repositoryRoot);
assert.ok(TREE.ok);
const EXPECTED: RuntimeValidationExpected = {
  integrityManifestDigest: V2.ok ? V2.digest : '', guestAgentDigest: TREE.ok ? TREE.digest : '', workloadDigest: `sha256:${'9'.repeat(64)}`,
  guestImageSha256: '63a93bd5'.padEnd(64, '0'), privateDataRoot: '/Users/op/PhantomReproPrivate/stage2b', auditedCommitSha: 'a'.repeat(40),
};
// A reading issued by the host-clock adapter over a scripted source: two samples, wall and monotonic agreeing.
function readingAt(epochMs: number, bracketMs = 498): HostClockReading {
  const samples = [{ wallEpochMs: epochMs, monotonicNs: 10_000_000_000n }, { wallEpochMs: epochMs + bracketMs, monotonicNs: 10_000_000_000n + BigInt(bracketMs) * 1_000_000n }];
  const r = new HostClockAdapter({ sample: () => samples.shift() }).read();
  if (!r.ok) assert.fail(r.rule);
  return r.reading;
}
const CLOCK = readingAt(NOW);
const ANCHOR = `sha256:${'a'.repeat(64)}`;
const initState = (hw = NOW - 300_000) => ({ initialized: true as const, anchor: ANCHOR, highWaterEpochMs: hw, headSeq: 0, headDigest: ANCHOR });
function rvPayload(keyId: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId, role: 'human_maintainer' },
    auditedCommitSha: EXPECTED.auditedCommitSha, integrityManifestDigest: EXPECTED.integrityManifestDigest,
    runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: EXPECTED.guestImageSha256 }, limits: { ...STAGE_2B_APPROVED_LIMITS },
    privateDataRoot: EXPECTED.privateDataRoot, nonce: '1'.repeat(32), notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: EXPECTED.workloadDigest, guestAgentDigest: EXPECTED.guestAgentDigest, registryAnchor: ANCHOR, ...over,
  };
}
function scopedKey(operations: OperationScopedTrustAnchor['operations'] = ['RUNTIME_VALIDATION_1VM'], keyId = 'hd-stage2b-runtime-validation-1') {
  const k = testKey(keyId);
  return { anchor: { ...k.anchor, operations } as OperationScopedTrustAnchor, privateKey: k.privateKey };
}
const envelopeOf = (payload: Record<string, unknown>, key: ReturnType<typeof scopedKey>) =>
  ({ format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') });
function registry(t: TestContext) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  return { open: () => PrivateRunRegistry.open({ root, repositoryRoot: repo }) };
}

test('WP4 a scoped key, a trusted clock reading and the exact bindings authorize once; the nonce is consumed durably; execution is still not granted', (t) => {
  const key = scopedKey();
  const reg = registry(t);
  const r1 = reg.open();
  // Explicit first-run initialization of the durable clock; the anchor is what the human signs.
  const init = r1.initializeClock(readingAt(NOW - 300_000));
  assert.ok(init.ok, JSON.stringify(init));
  if (!init.ok) return;
  const env = envelopeOf(rvPayload(key.anchor.keyId, { registryAnchor: init.anchor }), key);
  const ok = authorizeRuntimeValidationCore(env, { anchors: [key.anchor], clock: CLOCK, record: r1, runId: 'rv-1', expected: EXPECTED });
  assert.equal(ok.status, 'AUTHORIZED_AND_CONSUMED', JSON.stringify(ok));
  assert.ok(ok.status === 'AUTHORIZED_AND_CONSUMED' && ok.executionPermission === 'NOT_GRANTED' && ok.liveGate === 'NOT_ENABLED');
  assert.ok(r1.consumedNonces().has('1'.repeat(32)));
  // Replay in the same session and after reopening the durable record.
  const again = authorizeRuntimeValidationCore(env, { anchors: [key.anchor], clock: CLOCK, record: r1, runId: 'rv-2', expected: EXPECTED });
  assert.ok(again.status === 'REFUSED' && again.rules.includes('nonce_replayed'), JSON.stringify(again));
  // Durable: a new session over the same root still sees the nonce and refuses the replay.
  r1.close();
  const r2 = reg.open();
  assert.ok(r2.consumedNonces().has('1'.repeat(32)));
  const later = authorizeRuntimeValidationCore(env, { anchors: [key.anchor], clock: CLOCK, record: r2, runId: 'rv-3', expected: EXPECTED });
  assert.ok(later.status === 'REFUSED' && later.rules.includes('nonce_replayed'));
  r2.close();
});

test('WP4 negatives: keys, scope, clock, validity, limits, runtime, integrity, Agent digest, operation and the consumption record', (t) => {
  const key = scopedKey();
  const memoryRecord = (): NonceConsumptionRecord => { const nonces = new Set<string>(); let hw = NOW - 300_000; return { consumedNonces: () => nonces, clockState: () => initState(hw), beginRun: (_r, n, c) => { nonces.add(n); hw = Math.max(hw, c.epochMs); return { ok: true }; } }; };
  const run = (env: unknown, o: Partial<Parameters<typeof authorizeRuntimeValidationCore>[1]> = {}) =>
    authorizeRuntimeValidationCore(env, { anchors: [key.anchor], clock: CLOCK, record: memoryRecord(), runId: 'rv-1', expected: EXPECTED, ...o });
  const refused = (env: unknown, rule: string, o: Partial<Parameters<typeof authorizeRuntimeValidationCore>[1]> = {}) => {
    const r = run(env, o);
    assert.ok(r.status === 'REFUSED' && r.rules.includes(rule as never) && r.consumed === false, `${rule}: ${JSON.stringify(r)}`);
  };
  const good = envelopeOf(rvPayload(key.anchor.keyId), key);
  assert.equal(run(good).status, 'AUTHORIZED_AND_CONSUMED');
  refused(good, 'operation_keys_absent', { anchors: [] });
  refused(good, 'key_unknown', { anchors: [scopedKey(['RUNTIME_VALIDATION_1VM'], 'another-key-0001').anchor] });
  const unscoped = scopedKey([]);
  refused(envelopeOf(rvPayload(unscoped.anchor.keyId), unscoped), 'key_not_scoped_to_operation', { anchors: [unscoped.anchor] });
  const both = scopedKey(['RUNTIME_VALIDATION_1VM', 'CANDIDATE_RUN']);
  refused(envelopeOf(rvPayload(both.anchor.keyId), both), 'key_scope_includes_candidate_run', { anchors: [both.anchor] });
  refused(good, 'key_validity_too_long', { anchors: [{ ...key.anchor, validFromEpochMs: NOW - 8 * 24 * HOUR }] });
  refused(good, 'key_not_valid_over_clock_bounds', { anchors: [{ ...key.anchor, validUntilEpochMs: NOW + 100 }] });
  refused(good, 'trusted_clock_reading_invalid', { clock: undefined });
  // A look-alike object (not issued by the adapter) is never a clock reading, whatever it says.
  refused(good, 'trusted_clock_reading_invalid', { clock: { ...CLOCK } });
  refused(good, 'trusted_clock_reading_invalid', { clock: { source: 'MACOS_HOST_CLOCK', trust: 'LOCAL_HOST_OPERATOR_ASSUMPTION', epochMs: NOW, uncertaintyMs: 0, monotonicNs: 0n } });
  refused(good, 'validity_window_outside_clock_bounds', { clock: readingAt(NOW - 59_800) });
  refused(good, 'not_yet_valid', { clock: readingAt(NOW - 90_000) });
  refused(good, 'clock_before_issuance', { clock: readingAt(NOW - 600_000) });
  refused(good, 'expired', { clock: readingAt(NOW + 2 * HOUR) });
  refused(envelopeOf(rvPayload(key.anchor.keyId, { issuedAtEpochMs: NOW - 30_000 }), key), 'validity_invalid');
  const { issuedAtEpochMs: _i, ...unissued } = rvPayload(key.anchor.keyId);
  refused(envelopeOf(unissued, key), 'payload_schema_invalid');
  refused(envelopeOf(rvPayload(key.anchor.keyId, { notAfterEpochMs: NOW - 60_000 + RUNTIME_VALIDATION_MAX_VALIDITY_MS + 1 }), key), 'validity_too_long_for_runtime_validation');
  for (const [k, v] of Object.entries({ memoryMiB: 1024, trialWallMs: 4000, cpuPercent: 50, stdoutBytes: 1048576, runBudgetMs: 1800000, pids: 256, diskMiB: 128 }))
    refused(envelopeOf(rvPayload(key.anchor.keyId, { limits: { ...STAGE_2B_APPROVED_LIMITS, [k]: v } }), key), 'limits_not_stage2b_approved');
  refused(envelopeOf(rvPayload(key.anchor.keyId, { runtime: { ...STAGE_2B_RUNTIME_IDENTITY, nodeArchiveSha256: 'f'.repeat(64), guestImageSha256: EXPECTED.guestImageSha256 } }), key), 'runtime_identity_not_pinned');
  refused(envelopeOf(rvPayload(key.anchor.keyId, { runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: 'e'.repeat(64) } }), key), 'runtime_identity_not_pinned');
  refused(envelopeOf(rvPayload(key.anchor.keyId, { guestAgentDigest: `sha256:${'7'.repeat(64)}` }), key), 'binding_mismatch');
  refused(envelopeOf(rvPayload(key.anchor.keyId, { integrityManifestDigest: `eim-v3:sha256:${'1'.repeat(64)}` }), key), 'integrity_manifest_version_confusion');
  refused(envelopeOf(rvPayload(key.anchor.keyId, { operation: 'CANDIDATE_RUN' }), key), 'payload_schema_invalid');
  refused({ ...good, signatureBase64: envelopeOf(rvPayload(key.anchor.keyId), scopedKey()).signatureBase64 }, 'signature_invalid');
  refused(good, 'expected_binding_invalid', { expected: { ...EXPECTED, integrityManifestDigest: 'sha256:x' } });
  refused(good, 'run_id_invalid', { runId: '../x' });
  // Durable clock: not initialized, a reading behind the cross-run high-water mark, another registry (anchor), a record
  // that consumed the nonce but did not advance the clock.
  refused(good, 'clock_not_initialized', { record: { consumedNonces: () => new Set(), clockState: () => ({ initialized: false }), beginRun: () => ({ ok: true }) } });
  refused(good, 'clock_rollback_detected', { record: { ...memoryRecord(), clockState: () => initState(NOW + 1001) } });
  // Exactly the tolerance behind the mark is still accepted (the mark itself is recorded, never an earlier time).
  assert.equal(run(good, { record: { ...memoryRecord(), clockState: () => initState(NOW + 1000) } }).status, 'AUTHORIZED_AND_CONSUMED');
  refused(good, 'binding_mismatch', { record: { ...memoryRecord(), clockState: () => ({ ...initState(), anchor: `sha256:${'b'.repeat(64)}` }) } });
  { const nonces = new Set<string>(); refused(good, 'clock_record_not_advanced', { record: { consumedNonces: () => nonces, clockState: () => initState(), beginRun: (_r, n) => { nonces.add(n); return { ok: true }; } } }); }
  // The consumption record: a refusal, an exception or a record that does not show the nonce afterwards refuses.
  refused(good, 'consumption_failed', { record: { consumedNonces: () => new Set(), clockState: () => initState(), beginRun: () => ({ ok: false, rules: ['registry_locked'] }) } });
  refused(good, 'consumption_failed', { record: { consumedNonces: () => new Set(), clockState: () => initState(), beginRun: () => { throw new Error('disk'); } } });
  refused(good, 'consumption_not_confirmed', { record: { consumedNonces: () => new Set(), clockState: () => initState(), beginRun: () => ({ ok: true }) } });
  refused(good, 'consumption_failed', { record: { consumedNonces: () => { throw new Error('unreadable'); }, clockState: () => initState(), beginRun: () => ({ ok: true }) } });
  // A refused authorization never consumes.
  let consumedCalls = 0;
  run(envelopeOf(rvPayload(key.anchor.keyId, { limits: { ...STAGE_2B_APPROVED_LIMITS, memoryMiB: 1024 } }), key), { record: { consumedNonces: () => new Set(), clockState: () => initState(), beginRun: () => { consumedCalls += 1; return { ok: true }; } } });
  assert.equal(consumedCalls, 0);
});

test('WP4 the production entry is refused and touches nothing; no key, no enabled operation (the host clock is bound by WP1a)', (t) => {
  const key = scopedKey();
  const r = authorizeRuntimeValidation(envelopeOf(rvPayload(key.anchor.keyId), key));
  assert.ok(r.status === 'REFUSED' && ['operation_keys_absent', 'operation_not_enabled'].every((x) => r.rules.includes(x as never)));
  assert.ok(r.status === 'REFUSED' && r.consumed === false);
  assert.deepEqual(TRUSTED_OPERATION_KEYS, []);
  assert.deepEqual(TRUSTED_HUMAN_AUTHORIZATION_KEYS, []);
  assert.equal(TRUSTED_CLOCK_AVAILABLE, true);
  assert.equal(TRUSTED_WALL_CLOCK_AVAILABLE, false);
  assert.equal(CANDIDATE_OPERATIONS_ENABLED, false);
  // No private key material anywhere in the package source.
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of [...walk(path.resolve(here, '../src')), ...walk(agentDir)]) assert.ok(!/BEGIN (?:ENCRYPTED )?PRIVATE KEY/.test(fs.readFileSync(f, 'utf8')), f);
  void t;
});

// --- WP5 private runtime root -------------------------------------------------------------------------------------------

const HOME = '/Users/op';
const dirFact = (p: string, o: Partial<DirectoryFact> = {}): DirectoryFact => ({ path: p, exists: true, isDirectory: true, isSymbolicLink: false, realPath: p, uid: 501, mode: 0o700, ...o });
function rootFacts(o: Partial<PrivateRootFacts> = {}, root = `${HOME}/PhantomReproPrivate`): PrivateRootFacts {
  return { root: dirFact(root), entries: PRIVATE_ROOT_LAYOUT.map((n) => dirFact(`${root}/${n}`)), limaHome: dirFact('/private/tmp/prv2b'), limaHomeEntries: ['_config'],
    repositoryRealPath: `${HOME}/Desktop/AWS/phantom-repro`, homeDir: HOME, userTempDir: '/private/var/folders/xy/T', userUid: 501, ...o };
}

test('WP5 the private root and Lima home are accepted only outside the repository, cloud folders and shared places, owner-only, closed layout', () => {
  assert.deepEqual(classifyPrivateRuntimeRoot(rootFacts()), []);
  const has = (f: PrivateRootFacts, rule: string) => assert.ok(classifyPrivateRuntimeRoot(f).includes(rule), `${rule}: ${JSON.stringify(classifyPrivateRuntimeRoot(f))}`);
  const at = (root: string) => rootFacts({}, root);
  has(at(`${HOME}/Desktop/AWS/phantom-repro/private-data`), 'private_root_overlaps_repository');
  has(at(`${HOME}/Desktop/AWS`), 'private_root_overlaps_repository');
  for (const c of ['Desktop/private', 'Documents/p', 'Library/CloudStorage/OneDrive/p', 'Dropbox/p', 'OneDrive/p']) has(at(`${HOME}/${c}`), 'private_root_in_cloud_synchronized_folder');
  // A path with a space (iCloud Drive's "Mobile Documents") is not a safe path at all.
  has(at(`${HOME}/Library/Mobile Documents/com~apple~CloudDocs/p`), 'private_root_path_unsafe');
  has(at(HOME), 'private_root_is_or_contains_home');
  for (const s of ['/tmp/p', '/private/tmp/p', '/Users/Shared/p', '/private/var/folders/xy/T/p']) has(at(s), 'private_root_shared_or_temporary');
  has(rootFacts({ root: dirFact(`${HOME}/PhantomReproPrivate`, { mode: 0o755 }) }), 'private_root_not_owner_only');
  has(rootFacts({ root: dirFact(`${HOME}/PhantomReproPrivate`, { uid: 0 }) }), 'private_root_not_owned_by_user');
  has(rootFacts({ root: dirFact(`${HOME}/PhantomReproPrivate`, { realPath: '/Volumes/x/p' }) }), 'private_root_path_has_symlink');
  has(rootFacts({ root: dirFact(`${HOME}/PhantomReproPrivate`, { isSymbolicLink: true, isDirectory: false }) }), 'private_root_not_plain_directory');
  has(rootFacts({ root: dirFact(`${HOME}/PhantomReproPrivate`, { exists: false }) }), 'private_root_missing');
  has(at(`${HOME}/a/../PhantomReproPrivate`), 'private_root_path_unsafe');
  has(rootFacts({ entries: [...rootFacts().entries, dirFact(`${HOME}/PhantomReproPrivate/photos`)] }), 'private_root_unexpected_entry');
  has(rootFacts({ entries: rootFacts().entries.filter((e) => !e.path.endsWith('/ledger')) }), 'private_root_ledger_missing');
  has(rootFacts({ entries: rootFacts().entries.map((e) => (e.path.endsWith('/raw') ? { ...e, mode: 0o755 } : e)) }), 'private_root_raw_not_owner_only');
  has(rootFacts({ entries: rootFacts().entries.map((e) => (e.path.endsWith('/stage') ? { ...e, isSymbolicLink: true, isDirectory: false } : e)) }), 'private_root_stage_not_plain_directory');
  has(rootFacts({ limaHome: dirFact(`${HOME}/.lima`) }), 'lima_home_is_user_default');
  has(rootFacts({ limaHome: dirFact(`${HOME}/PhantomReproPrivate/lima`) }), 'lima_home_overlaps_private_root');
  has(rootFacts({ limaHome: dirFact(`${HOME}/Desktop/AWS/phantom-repro/lima`) }), 'lima_home_overlaps_repository');
  has(rootFacts({ limaHome: dirFact(`/private/tmp/${'x'.repeat(80)}`) }), 'lima_home_socket_path_too_long');
  has(rootFacts({ limaHome: dirFact('/private/tmp/prv2b', { mode: 0o755 }) }), 'lima_home_not_owner_only');
});

test('WP5 the read-only collector refuses a temporary-directory root and a linked root; it lists nothing outside the two paths', (t) => {
  const { repo } = fakeRepo(t);
  const base = tempDir(t, 'phantom-rc-private-root-');
  const lima = tempDir(t, 'prl-');
  assert.ok(checkPrivateRuntimeRoot(base, lima, repo).includes('private_root_shared_or_temporary'));
  const link = path.join(base, 'link');
  fs.symlinkSync(lima, link);
  assert.ok(checkPrivateRuntimeRoot(link, lima, repo).some((r) => r === 'private_root_path_has_symlink' || r === 'private_root_not_plain_directory'));
  assert.deepEqual(checkPrivateRuntimeRoot('relative/root', lima, repo), ['private_root_or_lima_home_path_unsafe']);
  const host = fs.readFileSync(path.resolve(here, '../src/lima-host-checks.ts'), 'utf8');
  const collector = host.slice(host.indexOf('export function checkPrivateRuntimeRoot'));
  for (const token of ['rmSync', 'unlink', 'writeFile', 'mkdir', 'rename', 'chmod', 'chown']) assert.ok(!host.includes(token), token);
  assert.equal((collector.match(/readdirSync\(/g) ?? []).length, 2);
});

test('WP5 cleanup is restricted to explicitly owned VMs and paths strictly inside the run root or its Lima home', () => {
  const owned = { root: '/Users/op/PhantomReproPrivate', limaHome: '/private/tmp/prv2b', vmNames: new Set([VM]) };
  assert.equal(isOwnedCleanupTarget({ kind: 'vm', name: VM }, owned), true);
  assert.equal(isOwnedCleanupTarget({ kind: 'path', path: '/Users/op/PhantomReproPrivate/stage/rv-1' }, owned), true);
  assert.equal(isOwnedCleanupTarget({ kind: 'path', path: '/private/tmp/prv2b/prc-0123456789abcdef' }, owned), true);
  for (const target of [{ kind: 'vm' as const, name: 'prc-fedcba9876543210' }, { kind: 'vm' as const, name: 'default' }, { kind: 'path' as const, path: owned.root },
    { kind: 'path' as const, path: '/private/tmp/other' }, { kind: 'path' as const, path: '/private/tmp/prv2b-other/x' }, { kind: 'path' as const, path: '/Users/op/PhantomReproPrivate/../x' },
    { kind: 'path' as const, path: '/Users/op/.lima/default' }, { kind: 'path' as const, path: 'stage/x' }])
    assert.equal(isOwnedCleanupTarget(target, owned), false, JSON.stringify(target));
  assert.ok(createHash('sha256').update('x').digest('hex').length === 64);
});
