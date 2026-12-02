// Stage 2B Final Gate Closure (code only, non-executing): the host-clock adapter (HP-03-a), CPU / resource limit
// consistency, the external artifact identities and directory classes, and the GO / NO-GO evaluator. No clock, VM,
// Lima, guest or runtime is touched: clock samples are scripted data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as agent from '../guest-agent/protocol.ts';
import { CPU_PERIOD_US, checkTrialLimits, cpuMaxFor } from '../src/candidate-guest-agent.ts';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, validateCandidateAuthorizationPayload } from '../src/candidate-run-authorization.ts';
import { HOST_CLOCK_SOURCE_BOUND, HOST_CLOCK_TOLERANCE_MS, HOST_CLOCK_TRUST, HostClockAdapter, isIssuedHostClockReading, type HostClockSample } from '../src/host-clock.ts';
import { LIMA_VERSION, renderInstanceConfig } from '../src/lima-command.ts';
import { DIRECTORY_CLASSES, LIMA_HOME_PATTERN, PRIVATE_ROOT_LAYOUT, classifyPrivateRuntimeRoot, type DirectoryFact, type PrivateRootFacts } from '../src/private-runtime-root.ts';
import { GUEST_IMAGE_ARTIFACT, LIMA_ARTIFACT, externalArtifactReadiness } from '../src/runtime-guest-artifact.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, TRUSTED_CLOCK_MAX_UNCERTAINTY_MS, checkStage2bTrialLimits } from '../src/runtime-validation-authorization.ts';
import { acceptRuntimeValidation } from '../src/runtime-validation-entry.ts';
import {
  EVIDENCE_WRITER_AVAILABLE, POST_EXECUTION_ITEMS, PREFLIGHT_ITEMS, collectPreflightEvidence, evaluateReadiness, isIssuedPreflightEvidence, issuePreflightEvidenceForTests,
  verifyNetworkIsolationConfig, verifyPolicyIdentity, verifyResourceControls, verifyWorkloadIdentity, type ItemCheck,
} from '../src/runtime-validation-readiness.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { plan } from './support/candidate-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const MS = 1_000_000n;

// --- WP1 host clock ------------------------------------------------------------------------------------------------------

const scripted = (samples: unknown[]) => ({ sample: () => { if (samples.length === 0) throw new Error('no sample'); return samples.shift(); } });
const s = (wallEpochMs: number, monoMs: number): HostClockSample => ({ wallEpochMs, monotonicNs: BigInt(monoMs) * MS });
const T0 = 1_800_000_000_000;

test('WP1 the host clock is a local trust assumption, never an attestation; the 1000 ms tolerance is the authorization budget', () => {
  assert.equal(HOST_CLOCK_TRUST.source, 'MACOS_HOST_CLOCK');
  assert.equal(HOST_CLOCK_TRUST.trust, 'LOCAL_HOST_OPERATOR_ASSUMPTION');
  assert.equal(HOST_CLOCK_TRUST.independentAttestation, 'NONE');
  assert.equal(HOST_CLOCK_TOLERANCE_MS, 1000);
  assert.equal(TRUSTED_CLOCK_MAX_UNCERTAINTY_MS, 1000);
  // WP1a: bound to the OS clocks in host-clock-source.ts; host-clock.ts itself stays pure.
  assert.equal(HOST_CLOCK_SOURCE_BOUND, true);
  const src = fs.readFileSync(path.resolve(here, '../src/host-clock.ts'), 'utf8');
  for (const t of ['Date', 'process.', 'performance.', 'hrtime']) assert.ok(!src.includes(t), t);
});

test('WP1 consistent readings succeed; elapsed time comes from the monotonic clock only', () => {
  const c = new HostClockAdapter(scripted([s(T0, 5000), s(T0 + 2, 5002), s(T0 + 10_000, 15_000), s(T0 + 10_001, 15_001)]));
  const a = c.read();
  const b = c.read();
  assert.ok(a.ok && b.ok, `${a.ok ? 'ok' : a.rule} / ${b.ok ? 'ok' : b.rule}`);
  if (!a.ok || !b.ok) return;
  assert.deepEqual([a.reading.epochMs, a.reading.uncertaintyMs], [T0, 3]);
  assert.equal(c.elapsedMs(a.reading, b.reading), 10_000);
  assert.equal(c.elapsedMs(b.reading, a.reading), undefined);
  assert.equal(c.elapsedMs({ ...a.reading }, b.reading), undefined);
  assert.ok(isIssuedHostClockReading(a.reading) && !isIssuedHostClockReading({ ...a.reading }));
});

test('WP1 backward, discontinuous, slow and malformed observations are refused and fault the adapter', () => {
  const ruleOf = (samples: unknown[], reads = 1) => {
    const c = new HostClockAdapter(scripted(samples));
    let r = c.read();
    for (let i = 1; i < reads; i += 1) r = c.read();
    return r.ok ? 'OK' : r.rule;
  };
  assert.equal(ruleOf([s(T0, 100), s(T0 - 1, 101)]), 'wall_clock_backwards');
  assert.equal(ruleOf([s(T0, 100), s(T0 + 1, 99)]), 'monotonic_clock_backwards');
  assert.equal(ruleOf([s(T0, 100), s(T0 + 1001, 1101)]), 'clock_reading_too_slow');
  assert.equal(ruleOf([s(T0, 100), s(T0 + 1500, 101)]), 'clock_reading_too_slow');
  // Between readings: the wall clock jumped 5 s while 1 s passed, or went back.
  assert.equal(ruleOf([s(T0, 100), s(T0, 100), s(T0 + 5000, 1100), s(T0 + 5000, 1100)], 2), 'clock_discontinuity');
  assert.equal(ruleOf([s(T0, 100), s(T0, 100), s(T0 - 3000, 200), s(T0 - 3000, 200)], 2), 'wall_clock_backwards');
  assert.equal(ruleOf([s(T0, 100), s(T0, 100), s(T0 + 1, 50), s(T0 + 1, 50)], 2), 'monotonic_clock_backwards');
  assert.equal(ruleOf([s(T0, 100), s(T0, 100), s(T0 + 900, 100), s(T0 + 900, 100)], 2), 'OK');
  for (const bad of [{ wallEpochMs: T0 + 0.5, monotonicNs: 1n }, { wallEpochMs: T0, monotonicNs: 1 }, { wallEpochMs: -1, monotonicNs: 1n }, { wallEpochMs: T0, monotonicNs: -1n }, null, 'x'])
    assert.equal(ruleOf([bad, s(T0, 1)]), 'clock_sample_invalid', JSON.stringify(bad, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));
  assert.equal(ruleOf([]), 'clock_source_threw');
  const c = new HostClockAdapter(scripted([s(T0, 100), s(T0 - 1, 101), s(T0, 200), s(T0, 200)]));
  assert.equal(c.read().ok, false);
  const after = c.read();
  assert.ok(!after.ok && after.rule === 'clock_adapter_faulted' && c.faulted);
});

// --- WP2 CPU and resource consistency ----------------------------------------------------------------------------------

test('WP2 the requested cpuPercent and the applied cpu.max mean the same on both sides; no value is rounded or clamped', () => {
  for (let p = 25; p <= 100; p += 1) {
    assert.equal(cpuMaxFor(p), agent.cpuMaxValue(p), String(p));
    const [quota, period] = cpuMaxFor(p)!.split(' ').map(Number);
    assert.equal(period, CPU_PERIOD_US);
    assert.equal((quota! * 100) / period!, p);
  }
  assert.equal(cpuMaxFor(100), '100000 100000');
  for (const bad of [24, 101, 50.5, Number.NaN, 0, -100, '100', undefined]) {
    assert.equal(cpuMaxFor(bad), undefined, String(bad));
    if (typeof bad === 'number') assert.equal(agent.cpuMaxValue(bad), undefined, String(bad));
  }
  // 100 % is one CPU; the VM has 2, so the cgroup limit is a real limit and never above the VM.
  assert.ok(renderInstanceConfig('/x/y.img')?.includes('cpus: 2'));
  // Stage 2B: exactly the approved values; another valid value is not accepted silently.
  const { maxVms: _v, maxTrials: _t, runBudgetMs: _b, ...trial } = STAGE_2B_APPROVED_LIMITS;
  assert.deepEqual(checkTrialLimits(trial), []);
  assert.deepEqual(checkStage2bTrialLimits(trial), []);
  for (const [k, v] of Object.entries({ cpuPercent: 50, memoryMiB: 1024, diskMiB: 32, pids: 64, stdoutBytes: 1024, stderrBytes: 131072, trialWallMs: 4000, graceMs: 2000 })) {
    assert.deepEqual(checkStage2bTrialLimits({ ...trial, [k]: v }), ['limits_not_stage2b_approved'], k);
  }
  assert.deepEqual(checkStage2bTrialLimits({ ...trial, extra: 1 }), ['limits_not_stage2b_approved']);
});

test('WP2 the authorization limits pass exactly the Controller and Agent trial rules (no wider grace, stream, memory or CPU range)', () => {
  const payload = (limits: Record<string, unknown>) => ({
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: 'k-0000001', role: 'human_maintainer' },
    auditedCommitSha: 'a'.repeat(40), integrityManifestDigest: `eim-v2:sha256:${'1'.repeat(64)}`, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: GUEST_IMAGE_ARTIFACT.sha256 },
    limits, privateDataRoot: '/Users/op/PhantomReproPrivate', nonce: '1'.repeat(32), notBeforeEpochMs: T0, notAfterEpochMs: T0 + 3_600_000, issuedAtEpochMs: T0 - 1000,
    workloadDigest: `sha256:${'9'.repeat(64)}`, guestAgentDigest: `sha256:${'8'.repeat(64)}`, registryAnchor: `sha256:${'7'.repeat(64)}`,
  });
  assert.deepEqual(validateCandidateAuthorizationPayload(payload({ ...STAGE_2B_APPROVED_LIMITS }), 'k-0000001'), []);
  for (const [k, v] of Object.entries({ graceMs: 20000, stdoutBytes: 2 * 1024 * 1024, memoryMiB: 128, cpuPercent: 101, pids: 5000, cpuPercent2: 0 })) {
    const key = k === 'cpuPercent2' ? 'cpuPercent' : k;
    assert.ok(validateCandidateAuthorizationPayload(payload({ ...STAGE_2B_APPROVED_LIMITS, [key]: v }), 'k-0000001').includes('limits_invalid'), k);
  }
});

test('WP2 the Agent refuses requests whose limits break the same rules; memory, swap, disk, pids, output and deadline semantics are fixed', (t) => {
  const { p } = plan(t);
  const base = JSON.parse(new TextDecoder().decode(p.trials[0]!.agentRequestBytes)) as Record<string, any>;
  assert.deepEqual(agent.validateRequest(base), []);
  for (const [k, v] of Object.entries({ cpuPercent: 50.5, memoryMiB: 159, diskMiB: 0, pids: 0, stdoutBytes: 2 * 1024 * 1024, trialWallMs: 5001, graceMs: 10_001 }))
    assert.ok(agent.validateRequest({ ...base, limits: { ...base.limits, [k]: v } }).includes('limits_invalid'), k);
  assert.deepEqual(agent.validateRequest({ ...base, limits: { ...base.limits, memoryMiB: 160 } }), []);
  const main = fs.readFileSync(path.resolve(here, '../guest-agent/main.ts'), 'utf8');
  // memory.max is MiB x 1048576 bytes; swap 0; the single tmpfs is `size=<diskMiB>m` (MiB) and read back in bytes.
  for (const x of ['String(r.limits.memoryMiB * 1024 * 1024)', "['memory.swap.max', '0']", '`size=${r.limits.diskMiB}m,', 'r.limits.diskMiB * 1024 * 1024',
    "['pids.max', String(r.limits.pids)]", 'if (out.observed > out.limit) overflow();', '}, r.limits.trialWallMs);', '}, r.limits.graceMs);'])
    assert.ok(main.includes(x), x);
});

// --- WP3 external artifacts and directory classes ------------------------------------------------------------------------

test('WP3 the guest image and Lima identities are exactly the human-recorded pins; artifact readiness needs an exact human report', () => {
  const pins = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tools/b1/config/pins.json'), 'utf8'));
  assert.equal(pins.decidedBy, 'human');
  assert.deepEqual([GUEST_IMAGE_ARTIFACT.file, GUEST_IMAGE_ARTIFACT.sha256, GUEST_IMAGE_ARTIFACT.snapshot, GUEST_IMAGE_ARTIFACT.arch], [pins.image.file, pins.image.sha256, pins.image.snapshot, pins.image.arch]);
  assert.deepEqual([LIMA_ARTIFACT.version, LIMA_ARTIFACT.archive, LIMA_ARTIFACT.url, LIMA_ARTIFACT.sha256], [pins.lima.version, pins.lima.archive, pins.lima.url, pins.lima.sha256]);
  assert.equal(LIMA_ARTIFACT.version, LIMA_VERSION);
  assert.equal(STAGE_2B_RUNTIME_IDENTITY.limaVersion, LIMA_ARTIFACT.version);
  const good = { archiveSha256: '439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791', imageSha256: GUEST_IMAGE_ARTIFACT.sha256, limaArchiveSha256: LIMA_ARTIFACT.sha256, limaVersionLine: 'limactl version 2.2.1' };
  assert.equal(externalArtifactReadiness(undefined).status, 'UNMET_HUMAN_PREREQUISITE');
  const { archiveSha256: _a, ...noArchive } = good;
  assert.deepEqual(externalArtifactReadiness(noArchive), { status: 'UNMET_HUMAN_PREREQUISITE', rules: ['node_archive_sha256_not_reported'] });
  assert.equal(externalArtifactReadiness({ ...good, imageSha256: 'f'.repeat(64) }).status, 'MISMATCH');
  assert.equal(externalArtifactReadiness({ ...good, limaVersionLine: 'limactl version 2.3.0' }).status, 'MISMATCH');
  assert.equal(externalArtifactReadiness(good).status, 'REPORTED_MATCHING');
});

const HOME = '/Users/op';
const dirFact = (p: string, o: Partial<DirectoryFact> = {}): DirectoryFact => ({ path: p, exists: true, isDirectory: true, isSymbolicLink: false, realPath: p, uid: 501, mode: 0o700, ...o });
const facts = (o: Partial<PrivateRootFacts> = {}): PrivateRootFacts => ({ root: dirFact(`${HOME}/PhantomReproPrivate`), entries: PRIVATE_ROOT_LAYOUT.map((n) => dirFact(`${HOME}/PhantomReproPrivate/${n}`)),
  limaHome: dirFact('/private/tmp/prv2b'), limaHomeEntries: [], repositoryRealPath: `${HOME}/Desktop/AWS/phantom-repro`, homeDir: HOME, userTempDir: '/private/var/folders/xy/T', userUid: 501, ...o });

test('WP3 the private data root and the temporary LIMA_HOME are separate classes with separate location, lifecycle and cleanup rules', () => {
  assert.deepEqual(classifyPrivateRuntimeRoot(facts()), []);
  assert.deepEqual(classifyPrivateRuntimeRoot(facts({ limaHome: dirFact('/private/tmp/prv2b-run1'), limaHomeEntries: ['_config', '_networks'] })), []);
  const has = (f: PrivateRootFacts, rule: string) => assert.ok(classifyPrivateRuntimeRoot(f).includes(rule), `${rule}: ${JSON.stringify(classifyPrivateRuntimeRoot(f))}`);
  // The data root may not be temporary; the Lima home must be the designated temporary directory.
  has(facts({ root: dirFact('/private/tmp/prv2b-data'), entries: PRIVATE_ROOT_LAYOUT.map((n) => dirFact(`/private/tmp/prv2b-data/${n}`)) }), 'private_root_shared_or_temporary');
  for (const lh of [`${HOME}/lima-2b`, '/private/tmp/other', '/tmp/prv2b', '/private/tmp/prv2b/sub', '/private/tmp/prv2b-UPPER'])
    has(facts({ limaHome: dirFact(lh) }), 'lima_home_not_designated_temporary');
  // A Lima home that already holds an instance, or foreign data, is refused at the preflight.
  has(facts({ limaHomeEntries: ['_config', 'prc-0123456789abcdef'] }), 'lima_home_has_instance');
  has(facts({ limaHomeEntries: ['default'] }), 'lima_home_unexpected_entry');
  has(facts({ limaHome: dirFact('/private/tmp/prv2b', { uid: 502 }) }), 'lima_home_not_owned_by_user');
  has(facts({ limaHome: dirFact('/private/tmp/prv2b', { mode: 0o1777 }) }), 'lima_home_not_owner_only');
  assert.ok(LIMA_HOME_PATTERN.test('/private/tmp/prv2b') && !LIMA_HOME_PATTERN.test('/private/tmp/prv2b/'));
  assert.match(DIRECTORY_CLASSES.PRIVATE_DATA_ROOT.cleanup, /never deleted by the Runner/);
  assert.match(DIRECTORY_CLASSES.LIMA_HOME.cleanup, /only the VM instances it created and recorded/);
});

// --- WP5 GO / NO-GO ------------------------------------------------------------------------------------------------------

test('WP5 / P0-1 GO only for issued evidence with every preflight item VERIFIED exactly once; self-reported facts are never evidence', () => {
  assert.equal(PREFLIGHT_ITEMS.length, 15);
  assert.equal(POST_EXECUTION_ITEMS.length, 5);
  for (const [, method] of [...PREFLIGHT_ITEMS, ...POST_EXECUTION_ITEMS]) assert.ok(method.length > 20);
  const names = PREFLIGHT_ITEMS.map(([i]) => i as string);
  assert.equal(evaluateReadiness(testPreflightEvidence('rv-1'), { allowTestOrigin: true }).decision, 'GO');
  // TEST evidence is not accepted by default (the production admission never sets allowTestOrigin).
  const strict = evaluateReadiness(testPreflightEvidence('rv-1'));
  assert.ok(strict.decision === 'NO_GO' && strict.rules.includes('evidence_origin_not_verifier'));
  // A plain object, even with every item VERIFIED in the old facts shape or in the issued shape, is not evidence.
  const plainFacts = Object.fromEntries(names.map((i) => [i, { status: 'VERIFIED', basis: 'self-reported' }]));
  const plainSet = { origin: 'VERIFIER', runId: 'rv-1', items: names.map((item) => ({ item, status: 'VERIFIED', basis: 'self-reported' })) };
  for (const forged of [plainFacts, plainSet, Object.freeze({ ...testPreflightEvidence('rv-1') }), {}, undefined, null]) {
    for (const allowTestOrigin of [false, true]) {
      const r = evaluateReadiness(forged, { allowTestOrigin });
      assert.ok(r.decision === 'NO_GO' && r.rules[0] === 'evidence_not_issued' && r.blocking.length === 15 && r.origin === 'NONE', JSON.stringify(forged));
    }
  }
  for (const i of names) {
    const nv = evaluateReadiness(testPreflightEvidence('rv-1', { [i]: { item: i, status: 'NOT_VERIFIED', basis: 'x' } }), { allowTestOrigin: true });
    assert.deepEqual([...nv.blocking], [i]);
    const missing = evaluateReadiness(testPreflightEvidence('rv-1', { [i]: null }), { allowTestOrigin: true });
    assert.ok(missing.decision === 'NO_GO' && missing.items.find((x) => x.item === i)!.status === 'MISSING', i);
    assert.equal(evaluateReadiness(testPreflightEvidence('rv-1', { [i]: { item: i, status: 'VERIFIED', basis: '' } }), { allowTestOrigin: true }).decision, 'NO_GO', i);
    assert.equal(evaluateReadiness(testPreflightEvidence('rv-1', { [i]: { item: i, status: 'PASS' as 'VERIFIED', basis: 'x' } }), { allowTestOrigin: true }).decision, 'NO_GO', i);
  }
  const extra = evaluateReadiness(testPreflightEvidence('rv-1', { extra_item: { item: 'extra_item', status: 'VERIFIED', basis: 'x' } }), { allowTestOrigin: true });
  assert.ok(extra.decision === 'NO_GO' && extra.rules.includes('evidence_item_unknown'));
  const dup = issuePreflightEvidenceForTests('rv-1', [...names.map((item) => ({ item, status: 'VERIFIED' as const, basis: 'x' })), { item: 'trusted_key', status: 'VERIFIED', basis: 'again' }]);
  assert.ok(evaluateReadiness(dup, { allowTestOrigin: true }).rules.includes('evidence_item_duplicated'));
  // The issued set and its items are frozen: a holder cannot turn NOT_VERIFIED into VERIFIED afterwards.
  const ev = testPreflightEvidence('rv-1', { trusted_key: { item: 'trusted_key', status: 'NOT_VERIFIED', basis: 'x' } });
  assert.throws(() => { (ev.items[2] as { status: string }).status = 'VERIFIED'; });
  assert.throws(() => { (ev.items as ItemCheck[]).push({ item: 'x', status: 'VERIFIED', basis: 'x' }); });
});

test('P0-2 post-execution items are never preflight evidence and are never VERIFIED before execution', () => {
  for (const [post] of POST_EXECUTION_ITEMS) {
    assert.ok(!PREFLIGHT_ITEMS.some(([i]) => (i as string) === post), post);
    const r = evaluateReadiness(testPreflightEvidence('rv-1', { [post]: { item: post, status: 'VERIFIED', basis: 'claimed before any run' } }), { allowTestOrigin: true });
    assert.ok(r.decision === 'NO_GO' && r.rules.includes('post_execution_evidence_in_preflight'), post);
  }
  // The pre-execution items name what can hold before a VM exists; the old effect items are gone from the preflight.
  for (const old of ['resource_limits', 'network_denial', 'cleanup_ownership', 'evidence_collection']) assert.ok(!PREFLIGHT_ITEMS.some(([i]) => i === old), old);
  for (const item of ['resource_controls_available', 'network_isolation_configured', 'workload_identity', 'evidence_collection_ready']) assert.ok(PREFLIGHT_ITEMS.some(([i]) => i === item), item);
  // Acceptance needs an execution record that only the (refusing) production entry could issue.
  for (const record of [undefined, {}, { runId: 'rv-1', executed: true }]) {
    const a = acceptRuntimeValidation(record, testPreflightEvidence('rv-1'));
    assert.equal(a.decision, 'NOT_ACCEPTED');
    assert.deepEqual(a.rules, ['execution_record_absent']);
    assert.deepEqual(a.items.map((x) => x.item), POST_EXECUTION_ITEMS.map(([i]) => i));
    assert.ok(a.items.every((x) => x.status === 'NOT_RUN'));
  }
});

test('WP5 / P0-1 the current repository state is NO-GO through the approved verifiers: nothing is VERIFIED without its real input', () => {
  const ev = collectPreflightEvidence({ repositoryRoot: repoRoot, grant: undefined, registry: undefined, backend: undefined, limaHome: '/private/tmp/prv2b', runtimeVerification: undefined, runtimeProfile: undefined });
  assert.ok(isIssuedPreflightEvidence(ev) && ev.origin === 'VERIFIER' && ev.runId === '');
  const r = evaluateReadiness(ev);
  assert.equal(r.decision, 'NO_GO');
  // No verified configuration digest exists, so the evidence carries none.
  assert.deepEqual(r.rules, ['vm_config_digest_absent']);
  assert.equal(ev.vmConfigDigest, '');
  // Every item blocks. Without a signed grant the Policy identity cannot be bound (r7 audit P0).
  assert.deepEqual([...r.blocking], PREFLIGHT_ITEMS.map(([i]) => i));
  const basis = (i: string) => r.items.find((x) => x.item === i)!.basis;
  assert.equal(basis('policy_identity'), 'no issued grant: the approved Policy SHA-256 is bound by its signed eim-v2 digest');
  assert.equal(basis('network_isolation_configured'), 'no Lima backend');
  assert.equal(basis('trusted_key'), 'TRUSTED_OPERATION_KEYS is empty');
  assert.equal(basis('trusted_clock'), 'no issued reading within 1000 ms');
  assert.equal(basis('node_archive'), 'runtime_archive_not_supplied');
  assert.equal(basis('evidence_collection_ready'), 'no sanitized summary writer yet');
  // The verifiers themselves: the Agent is not enabled; the workload does not exist.
  assert.equal(verifyNetworkIsolationConfig(undefined).status, 'NOT_VERIFIED');
  assert.equal(verifyWorkloadIdentity(repoRoot, undefined).basis, 'workload_absent_or_linked');
  assert.equal(verifyResourceControls(repoRoot, undefined).status, 'NOT_VERIFIED');
  assert.equal(verifyPolicyIdentity(repoRoot, undefined).status, 'NOT_VERIFIED');
  assert.equal(EVIDENCE_WRITER_AVAILABLE, false);
});
