// Stage 2A contract closure (H-11, H-12, H-14, H-15, G-15) without execution: eim-v3, invocation and scenario input,
// Lima copy / shell argv, guest Agent protocol, candidate operation authorization, reference bundles, the Candidate run
// plan and its disabled entry, synthetic RunRecords, and the run request. No VM, process, network or Candidate /
// reference program is run: Agent responses and signatures are test data. Writes only under fresh OS temporary dirs.
import assert from 'node:assert/strict';
import { createHash, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CELLS, validateRunRecord, type Cell } from '@phantom-repro/verifier-core';
import * as gen from '../../candidate-generator/src/index.ts';
import { computeExecutionIntegrityManifest } from '../src/code-integrity.ts';
import { AGENT_RESPONSE_FORMAT, buildAgentRequest, checkTrialLimits, parseAgentResponse, type AgentRequest } from '../src/candidate-guest-agent.ts';
import { handOffCandidate, type HandedOffCandidate } from '../src/candidate-handoff.ts';
import { computeCandidateIntegrityManifest, generatorSourceTreeDigest, parseCandidateIntegrityDigest, verifyCandidateIntegrity } from '../src/candidate-integrity.ts';
import { GUEST_NODE_BINARY, GUEST_SCENARIO_PATH, INVOCATION_ENV, buildInvocation, buildScenarioFile, scenarioInputDigestOf, validateInvocation, validateScenarioBytes } from '../src/candidate-invocation.ts';
import { GUEST_AGENT_PATH, argvIsShellInert, buildAgentCommand, buildCopyInCommand, type TransferContext } from '../src/candidate-lima-transfer.ts';
import { CANDIDATE_OPERATIONS_ENABLED, CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes, verifyCandidateAuthorization, verifyCandidateAuthorizationCore, type CandidateOperation } from '../src/candidate-run-authorization.ts';
import { assembleSyntheticTrialRecords, buildTrialCommands, executeCandidateRun, planCandidateRun, type AuthorizedLimits, type CandidateRunPlan, type PlannedTrial } from '../src/candidate-run-orchestrator.ts';
import type { RunRecordBinding } from '../src/candidate-run-record.ts';
import { CANDIDATE_RUN_REQUEST_FORMAT, candidateRunReadiness, validateCandidateRunRequest } from '../src/candidate-run-request.ts';
import { buildPhantomBundle, buildReferenceBundle, referenceAppSnapshotDigest, type PhantomBundle, type ReferenceBundle } from '../src/candidate-runtime-bundle.ts';
import { EXECUTION_OPERATION, REAL_EXECUTION_ENABLED } from '../src/execution-gate.ts';
import { AUTHORIZED_OPERATION, TRUSTED_HUMAN_AUTHORIZATION_KEYS, TRUSTED_WALL_CLOCK_AVAILABLE } from '../src/human-authorization.ts';
import { LIMA_OPERATIONS, VM_NAME_PATTERN, type LimaCommandContext } from '../src/lima-command.ts';
import { NODE_RUNTIME_PIN } from '../src/runtime-pin.ts';
import { syntheticRuntimeProfile } from './support/fixtures.ts';
import { HOUR, NOW, fakeRepo, tempDir, testKey } from './support/hardening-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, '..');
const repositoryRoot = path.resolve(packageRoot, '../..');
const referenceRoot = path.join(gen.FIXTURES_ROOT, 'reference/candy-counter-synthetic');
const requestBytes = new Uint8Array(fs.readFileSync(path.join(gen.FIXTURES_ROOT, 'requests/candy-counter-phantom.request.json')));
const enc = new TextEncoder();
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const unwrap = <T>(o: gen.Outcome<T>): T => { if (!o.ok) assert.fail(JSON.stringify(o.failures)); return o.value; };
const policy = unwrap(gen.loadStaticPolicyFromFixtures());
const reference = unwrap(gen.loadReferenceFromDirectory(referenceRoot, policy));
const prepared = unwrap(gen.prepare(requestBytes, reference, policy));
const V3 = computeCandidateIntegrityManifest(repositoryRoot);
assert.ok(V3.ok, JSON.stringify(V3));
const CODE = V3.ok ? V3.manifest.generatorCodeDigest : '';

function handedOff(t: TestContext): HandedOffCandidate {
  const dir = tempDir(t, 'phantom-rc-candidate-');
  unwrap(gen.writeArtifact(unwrap(gen.generate(prepared, gen.createDeterministicGenerator(), CODE)), dir));
  const r = handOffCandidate({ repositoryRoot, artifactDir: dir, referenceRoot, requestBytes });
  if (!r.ok) assert.fail(JSON.stringify(r.rules));
  return r.value;
}

type Bundles = Record<Cell, { bundle: PhantomBundle | ReferenceBundle; bundleDigest: string }>;
function bundles(h: HandedOffCandidate): Bundles {
  const dep = (after: boolean) => h.dependencies.find((d) => d.side === (after ? 'after' : 'before'))!;
  const out = {} as Bundles;
  for (const cell of CELLS) {
    const d = dep(cell === 'R1' || cell === 'P1');
    const expected = { name: d.name, version: d.version, targetArtifactDigest: d.targetArtifactDigest };
    const r = cell === 'P0' || cell === 'P1'
      ? buildPhantomBundle({ cell, candidate: { manifestDigest: h.manifestDigest, candidateDigest: h.candidateDigest, files: h.files, manifestFiles: h.manifestFiles, dependencyNames: h.dependencyNames },
        dependency: { manifest: d.manifest, files: d.files }, expected, referenceExclusions: h.referenceExclusions })
      : buildReferenceBundle({ cell, referenceApp: h.referenceApp, dependency: { manifest: d.manifest, files: d.files }, expected, candidateExclusions: h.candidateExclusions }, h.referenceId);
    if (!r.ok) assert.fail(`${cell}: ${JSON.stringify(r.rules)}`);
    out[cell] = { bundle: r.bundle, bundleDigest: r.bundleDigest };
  }
  return out;
}

const LIMITS: AuthorizedLimits = { trialWallMs: 5000, graceMs: 1000, stdoutBytes: 65536, stderrBytes: 65536, memoryMiB: 512, pids: 128, diskMiB: 64, cpuPercent: 100, maxVms: 24, maxTrials: 24, runBudgetMs: 144000 };

function plan(t: TestContext, limits = LIMITS): { h: HandedOffCandidate; b: Bundles; p: CandidateRunPlan } {
  const h = handedOff(t);
  const b = bundles(h);
  const r = planCandidateRun({ runId: 'candidate-run-synthetic', handoff: h, bundles: b, limits });
  if (!r.ok) assert.fail(JSON.stringify(r.rules));
  return { h, b, p: r.plan };
}

// --- G-15 eim-v3 -------------------------------------------------------------------------------------------------

test('eim-v3: binds eim-v2, the generator code digest (same rule as the generator) and every generation fixture', () => {
  if (!V3.ok) return assert.fail();
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  assert.ok(v2.ok);
  assert.equal(V3.manifest.baseManifestDigest, v2.ok ? v2.digest : '');
  assert.match(V3.digest, /^eim-v3:sha256:[0-9a-f]{64}$/);
  const src = fs.readdirSync(path.join(repositoryRoot, 'packages/candidate-generator/src')).sort().map((f) => ({ path: `src/${f}`, bytes: new Uint8Array(fs.readFileSync(path.join(repositoryRoot, 'packages/candidate-generator/src', f))) }));
  assert.equal(V3.manifest.generatorCodeDigest, gen.sourceTreeDigest(src));
  assert.equal(generatorSourceTreeDigest(src), gen.sourceTreeDigest(src));
  const paths = V3.manifest.generationFiles.map((f) => f.path);
  for (const p of ['packages/candidate-generator/fixtures/requests/candy-counter-phantom.request.json', 'packages/candidate-generator/fixtures/config/candidate-static-policy.v1.json',
    'packages/candidate-generator/fixtures/reference/candy-counter-synthetic/reference.json', 'packages/candidate-generator/fixtures/reference/candy-counter-synthetic/consumer/run-scenario.js'])
    assert.ok(paths.includes(p), p);
  const again = computeCandidateIntegrityManifest(repositoryRoot);
  assert.ok(again.ok && again.digest === V3.digest);
  assert.deepEqual(verifyCandidateIntegrity(repositoryRoot, V3.digest), { ok: true });
});

test('eim-v3 negatives: version confusion, malformed digests, mismatch; no fallback to v2', () => {
  assert.deepEqual(parseCandidateIntegrityDigest(`eim-v2:sha256:${'1'.repeat(64)}`), { ok: false, rule: 'integrity_manifest_version_confusion' });
  for (const v of [`sha256:${'1'.repeat(64)}`, `eim-v3:sha256:${'1'.repeat(63)}`, `eim-v4:sha256:${'1'.repeat(64)}`, '', 3, undefined])
    assert.deepEqual(parseCandidateIntegrityDigest(v), { ok: false, rule: 'integrity_digest_malformed' });
  assert.deepEqual(verifyCandidateIntegrity(repositoryRoot, `eim-v3:sha256:${'1'.repeat(64)}`), { ok: false, rule: 'integrity_manifest_mismatch' });
  if (!V3.ok) return assert.fail();
  assert.deepEqual(verifyCandidateIntegrity(repositoryRoot, V3.manifest.baseManifestDigest), { ok: false, rule: 'integrity_manifest_version_confusion' });
});

test('eim-v3 in a synthetic repository: generator and fixture changes move v3 only; links, extra entries and missing trees refuse', (t) => {
  const make = () => {
    const r = fakeRepo(t);
    const w = (rel: string, text: string) => { const f = path.join(r.repo, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
    w('packages/candidate-generator/src/index.ts', 'export const g = 1;\n');
    w('packages/candidate-generator/fixtures/requests/r.json', '{}\n');
    w('packages/candidate-generator/fixtures/reference/x/reference.json', '{}\n');
    return { r, w };
  };
  const { r, w } = make();
  const a = computeCandidateIntegrityManifest(r.repo);
  assert.ok(a.ok, JSON.stringify(a));
  if (!a.ok) return;
  w('packages/candidate-generator/src/index.ts', 'export const g = 2;\n');
  const b = computeCandidateIntegrityManifest(r.repo);
  assert.ok(b.ok && b.digest !== a.digest && b.manifest.generatorCodeDigest !== a.manifest.generatorCodeDigest && b.manifest.baseManifestDigest === a.manifest.baseManifestDigest);
  w('packages/candidate-generator/fixtures/reference/x/reference.json', '{"changed":true}\n');
  const c = computeCandidateIntegrityManifest(r.repo);
  assert.ok(c.ok && b.ok && c.digest !== b.digest && c.manifest.generatorCodeDigest === b.manifest.generatorCodeDigest);
  const linked = make();
  fs.symlinkSync('/etc/hosts', path.join(linked.r.repo, 'packages/candidate-generator/fixtures/reference/x/link.json'));
  assert.deepEqual(computeCandidateIntegrityManifest(linked.r.repo), { ok: false, rule: 'generation_tree_has_link' });
  const dirLink = make();
  fs.rmSync(path.join(dirLink.r.repo, 'packages/candidate-generator/fixtures/requests'), { recursive: true });
  fs.symlinkSync(path.join(dirLink.r.repo, 'packages/candidate-generator/fixtures/reference'), path.join(dirLink.r.repo, 'packages/candidate-generator/fixtures/requests'));
  assert.equal(computeCandidateIntegrityManifest(dirLink.r.repo).ok, false);
  const extra = make();
  extra.w('packages/candidate-generator/src/nested/x.ts', 'export {};\n');
  assert.deepEqual(computeCandidateIntegrityManifest(extra.r.repo), { ok: false, rule: 'generation_tree_unexpected_entry' });
  const noFixtures = make();
  fs.rmSync(path.join(noFixtures.r.repo, 'packages/candidate-generator/fixtures'), { recursive: true });
  assert.equal(computeCandidateIntegrityManifest(noFixtures.r.repo).ok, false);
});

test('generation inputs must be the audited bytes: a changed request or a changed reference copy is refused at handoff', (t) => {
  const dir = tempDir(t, 'phantom-rc-candidate-');
  unwrap(gen.writeArtifact(unwrap(gen.generate(prepared, gen.createDeterministicGenerator(), CODE)), dir));
  const r = JSON.parse(new TextDecoder().decode(requestBytes));
  r.notice.push('changed');
  const other = handOffCandidate({ repositoryRoot, artifactDir: dir, referenceRoot, requestBytes: enc.encode(JSON.stringify(r)) });
  assert.ok(!other.ok && other.rules.includes('generation_request_not_audited'));
  const copy = tempDir(t, 'phantom-rc-candidate-');
  fs.cpSync(referenceRoot, copy, { recursive: true });
  fs.appendFileSync(path.join(copy, 'consumer/run-scenario.js'), '\n');
  const sub = handOffCandidate({ repositoryRoot, artifactDir: dir, referenceRoot: copy, requestBytes });
  assert.equal(sub.ok, false);
});

// --- H-11 invocation and scenario input ------------------------------------------------------------------------------

test('H-11: the invocation is exactly [node, /phantom/app/<entry>, /phantom/in/scenario.json] with the closed environment', (t) => {
  const { b, h } = plan(t);
  const inv = buildInvocation(h.candidateEntry);
  assert.ok(inv.ok);
  if (!inv.ok) return;
  assert.deepEqual([...inv.invocation.argv], [GUEST_NODE_BINARY, '/phantom/app/src/phantom-tally.mjs', GUEST_SCENARIO_PATH]);
  assert.deepEqual(inv.invocation.env, INVOCATION_ENV);
  const files = b.P0.bundle.entries.filter((e) => e.type === 'file').map((e) => e.guestPath);
  assert.deepEqual(validateInvocation(inv.invocation, files), []);
  const ref = buildInvocation(h.referenceApp.entry);
  assert.ok(ref.ok && ref.invocation.argv[1] === '/phantom/app/run-scenario.js');
});

test('H-11 negatives: invalid argv, scenario paths, injection characters, environment and entries outside the bundle', (t) => {
  const { b, h } = plan(t);
  const inv = buildInvocation(h.candidateEntry);
  if (!inv.ok) return assert.fail();
  const files = b.P0.bundle.entries.filter((e) => e.type === 'file').map((e) => e.guestPath);
  const base = inv.invocation;
  const cases: [string, unknown, string][] = [
    ['extra argument', { ...base, argv: [...base.argv, '--inspect'] }, 'argv_shape_invalid'],
    ['command substitution', { ...base, argv: [base.argv[0], base.argv[1], '$(id)'] }, 'argv_unsafe_characters'],
    ['shell separator', { ...base, argv: [base.argv[0], `${base.argv[1]};rm`, base.argv[2]] }, 'argv_unsafe_characters'],
    ['backtick', { ...base, argv: [base.argv[0], base.argv[1], '`id`'] }, 'argv_unsafe_characters'],
    ['space', { ...base, argv: [base.argv[0], base.argv[1], '/phantom/in/a b'] }, 'argv_unsafe_characters'],
    ['other runtime', { ...base, argv: ['/usr/bin/node', base.argv[1], base.argv[2]] }, 'argv_runtime_not_pinned'],
    ['other scenario path', { ...base, argv: [base.argv[0], base.argv[1], '/etc/passwd'] }, 'argv_scenario_path_not_fixed'],
    ['scenario traversal', { ...base, argv: [base.argv[0], base.argv[1], '/phantom/in/../../etc/passwd'] }, 'argv_scenario_path_not_fixed'],
    ['entry outside the bundle', { ...base, argv: [base.argv[0], '/phantom/app/src/other.mjs', base.argv[2]] }, 'argv_entry_not_in_bundle'],
    ['entry is the dependency', { ...base, argv: [base.argv[0], '/phantom/node_modules/candy-counter/index.js', base.argv[2]] }, 'argv_entry_not_in_bundle'],
    ['cwd', { ...base, cwd: '/' }, 'cwd_not_fixed'],
    ['NODE_OPTIONS', { ...base, env: { ...base.env, NODE_OPTIONS: '--require=/tmp/x.js' } }, 'env_not_allowlist'],
    ['extra field', { ...base, shell: true }, 'invocation_schema_invalid'],
  ];
  for (const [name, v, rule] of cases) assert.ok(validateInvocation(v, files).includes(rule), `${name}: ${JSON.stringify(validateInvocation(v, files))}`);
  for (const entry of ['../x.mjs', 'src/a;b.mjs', '/abs.mjs', 'src/x.ts', 'src/./x.mjs', 'SRC/x.mjs', ''])
    assert.equal(buildInvocation(entry).ok, false, entry);
});

test('H-11 scenario input: canonical, digest-bound, identical for both sides; malformed input is refused', (t) => {
  const { h } = plan(t);
  const req = prepared.request;
  const def = reference.definition;
  for (const s of req.scenarioInputs) {
    const d = def.scenarios.find((x) => x.scenarioId === s.scenarioId)!;
    assert.equal(scenarioInputDigestOf(s.items), gen.scenarioInputDigest(s.items));
    const f = h.scenarioFiles.find((x) => x.scenarioId === s.scenarioId)!;
    assert.equal(f.inputDigest, d.inputDigest);
    assert.deepEqual(validateScenarioBytes(f.bytes, d.inputDigest), []);
  }
  const f = h.scenarioFiles[0]!;
  const want = def.scenarios[0]!.inputDigest;
  const text = new TextDecoder().decode(f.bytes);
  assert.deepEqual(validateScenarioBytes(Uint8Array.from([0xef, 0xbb, 0xbf, ...f.bytes]), want), ['scenario_bom']);
  assert.deepEqual(validateScenarioBytes(enc.encode(JSON.stringify(JSON.parse(text), null, 1)), want), ['scenario_not_canonical']);
  assert.deepEqual(validateScenarioBytes(Uint8Array.from([0x5b, 0xff, 0x5d]), want), ['scenario_not_utf8_json']);
  assert.ok(validateScenarioBytes(enc.encode('{"a":1}\n'), want).includes('scenario_not_array'));
  assert.ok(validateScenarioBytes(enc.encode('[1,2]\n'), want).includes('scenario_item_not_object'));
  assert.ok(validateScenarioBytes(enc.encode('[{"wrapper":"foil"}]\n'), want).includes('scenario_input_digest_mismatch'));
  assert.deepEqual(validateScenarioBytes(new Uint8Array(65537), want), ['scenario_too_large']);
  assert.equal(buildScenarioFile('x', Array.from({ length: 257 }, () => ({})), want).ok, false);
  assert.equal(buildScenarioFile('x', [{ a: null }], want).ok, false);
});

// --- H-14 Lima copy / shell --------------------------------------------------------------------------------------------

const LIMA_CTX: LimaCommandContext = {
  limactlPath: '/opt/phantom/lima/bin/limactl', limaHome: '/private/tmp/prc-501', homeDir: '/private/tmp/prc-501-home',
  timeoutsMs: Object.fromEntries(LIMA_OPERATIONS.map((op) => [op, 60000])) as LimaCommandContext['timeoutsMs'],
};
const TX: TransferContext = { lima: LIMA_CTX, stagingRoot: '/private/tmp/prc-501-stage', timeoutsMs: { 'copy-in': 60000, agent: 120000 } };
const VM = 'prc-0123456789abcdef';

test('H-14: copy-in and agent argv are fixed, host -> guest only, with the B2 environment', () => {
  const c = buildCopyInCommand(TX, { vmName: VM, trialId: 'trial-1' });
  assert.ok(c.ok);
  if (!c.ok) return;
  assert.deepEqual([...c.command.argv], ['/opt/phantom/lima/bin/limactl', 'copy', '--backend=scp', '-r', '/private/tmp/prc-501-stage/trial-1', `${VM}:/tmp/phantom-stage-trial-1`]);
  assert.deepEqual(c.command.env, { LIMA_HOME: '/private/tmp/prc-501', HOME: '/private/tmp/prc-501-home', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C' });
  const a = buildAgentCommand(TX, { vmName: VM, operation: 'run-trial', trialId: 'trial-1' });
  assert.ok(a.ok);
  if (!a.ok) return;
  assert.deepEqual([...a.command.argv], ['/opt/phantom/lima/bin/limactl', 'shell', '--workdir', '/', VM, 'sudo', '-n', GUEST_AGENT_PATH, 'run-trial', '/tmp/phantom-stage-trial-1/agent-request.json']);
  assert.equal(a.command.timeoutMs, 120000);
  assert.ok(argvIsShellInert(c.command.argv) && argvIsShellInert(a.command.argv));
});

test('H-14 negatives: traversal, absolute and injected paths, unknown operations, extra arguments, unsafe CLI path', () => {
  for (const trialId of ['../x', '/etc/passwd', 'a/../b', 'a b', 'a;b', '$(id)', '`id`', 'a|b', 'a/b', 'A-b', '', '-r', 'x\nid', 'a'.repeat(97)])
    assert.equal(buildCopyInCommand(TX, { vmName: VM, trialId }).ok, false, trialId);
  assert.deepEqual(buildCopyInCommand(TX, { vmName: 'my-vm; id', trialId: 'a' }), { ok: false, rule: 'vm_name_invalid' });
  assert.deepEqual(buildCopyInCommand(TX, { vmName: VM, trialId: 'a', guestFile: '/etc/shadow' } as never), { ok: false, rule: 'arguments_not_closed' });
  assert.deepEqual(buildAgentCommand(TX, { vmName: VM, operation: 'exec' as never, trialId: 'a' }), { ok: false, rule: 'agent_operation_unknown' });
  assert.deepEqual(buildAgentCommand(TX, { vmName: VM, operation: 'run-trial', trialId: 'a.sh' }), { ok: false, rule: 'agent_request_path_unsafe' });
  assert.deepEqual(buildAgentCommand(TX, { vmName: VM, operation: 'run-trial', trialId: 'a;id' }), { ok: false, rule: 'agent_request_path_unsafe' });
  assert.deepEqual(buildCopyInCommand({ ...TX, stagingRoot: '/private/tmp/../etc' }, { vmName: VM, trialId: 'a' }), { ok: false, rule: 'staging_root_unsafe' });
  assert.deepEqual(buildCopyInCommand({ ...TX, lima: { ...LIMA_CTX, limactlPath: '/usr/bin/sh' } }, { vmName: VM, trialId: 'a' }), { ok: false, rule: 'limactl_path_unsafe' });
  assert.deepEqual(buildCopyInCommand({ ...TX, timeoutsMs: { 'copy-in': 0, agent: 1 } }, { vmName: VM, trialId: 'a' }), { ok: false, rule: 'timeout_invalid' });
  assert.equal(argvIsShellInert(['/x', 'a;b']), false);
});

// --- guest Agent protocol --------------------------------------------------------------------------------------------

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
function response(t: PlannedTrial, over: Record<string, unknown> = {}, stdout = '{"obs-threw":false,"obs-count":7,"obs-status":"ok"}\n'): Uint8Array {
  return enc.encode(JSON.stringify({
    format: AGENT_RESPONSE_FORMAT, trialId: t.trialId, requestDigest: t.agentRequestDigest, bundleVerified: true, runtimeVerified: true, scenarioVerified: true,
    networkDenyVerified: true, started: true, exit: { kind: 'exited', code: 0 },
    stdout: { base64: b64(stdout), observedBytes: enc.encode(stdout).length, truncated: false }, stderr: { base64: '', observedBytes: 0, truncated: false },
    events: { cancelled: false, diskFull: false, egressAttempts: 0, oomKilled: false, outputLimitHit: false, pidsLimitHit: false, timedOut: false }, cleanup: { unitRemoved: true },
    engagement: { method: 'strace', available: false, started: false, exitClean: false, trace: { base64: '', observedBytes: 0, truncated: false } }, ...over,
  }));
}
const parse = (t: PlannedTrial, bytes: Uint8Array) => parseAgentResponse(bytes, t.agentRequest as AgentRequest, t.agentRequestDigest);

test('Agent protocol: a well-formed response gives the captured output; extractors read stdout-json/v1 from it', (t) => {
  const { p } = plan(t);
  const tr = p.trials[0]!;
  const r = parse(tr, response(tr));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.result.executionStatus, 'completed');
  assert.equal(r.result.terminationCause, null);
  assert.equal(new TextDecoder().decode(r.result.output.stdout.bytes), '{"obs-threw":false,"obs-count":7,"obs-status":"ok"}\n');
  assert.equal(tr.agentRequest.network, 'deny');
  assert.equal(tr.agentRequest.scenario.sha256, tr.scenarioSha256);
});

test('Agent protocol negatives: untrusted stdout, malformed evidence, forged identity, counts and limits', (t) => {
  const { p } = plan(t);
  const tr = p.trials[0]!;
  const big = 'x'.repeat(65537);
  const cases: [string, Uint8Array, string][] = [
    ['wrong trial', response(tr, { trialId: p.trials[1]!.trialId }), 'response_trial_mismatch'],
    ['wrong request digest', response(tr, { requestDigest: `sha256:${'0'.repeat(64)}` }), 'response_request_digest_mismatch'],
    ['extra field', response(tr, { verdict: 'PASS' }), 'response_schema_invalid'],
    ['stdout over the limit', response(tr, { stdout: { base64: b64(big), observedBytes: 65537, truncated: true } }), 'stdout_exceeds_limit'],
    ['count lies', response(tr, { stdout: { base64: b64('{}'), observedBytes: 500, truncated: false } }), 'stdout_counts_inconsistent'],
    ['truncation flag lies', response(tr, { stdout: { base64: b64('{}'), observedBytes: 2, truncated: true } }), 'stdout_counts_inconsistent'],
    ['not base64', response(tr, { stdout: { base64: '!!!!', observedBytes: 3, truncated: false } }), 'stdout_not_base64'],
    ['exit code out of range', response(tr, { exit: { kind: 'exited', code: 300 } }), 'response_exit_invalid'],
    ['egress count negative', response(tr, { events: { cancelled: false, diskFull: false, egressAttempts: -1, oomKilled: false, outputLimitHit: false, pidsLimitHit: false, timedOut: false } }), 'response_event_egress_invalid'],
    ['output without start', response(tr, { started: false }), 'response_output_without_start'],
  ];
  for (const [name, bytes, rule] of cases) {
    const r = parse(tr, bytes);
    assert.ok(!r.ok && r.rules.includes(rule), `${name}: ${JSON.stringify(r)}`);
  }
  for (const raw of ['not json', '[]', '{"a":1}{"a":1}', '\u{feff}{}'])
    assert.equal(parse(tr, enc.encode(raw)).ok, false, raw);
  assert.equal(parse(tr, Uint8Array.from([0xef, 0xbb, 0xbf, ...response(tr)])).ok, false);
});

test('Agent lifecycle: termination priority, preflight in the guest (unsupported runtime), cleanup -> recovery', (t) => {
  const { p } = plan(t);
  const tr = p.trials[0]!;
  const ev = (o: Record<string, unknown>) => ({ events: { cancelled: false, diskFull: false, egressAttempts: 0, oomKilled: false, outputLimitHit: false, pidsLimitHit: false, timedOut: false, ...o } });
  const result = (o: Record<string, unknown>) => { const r = parse(tr, response(tr, o)); if (!r.ok) assert.fail(JSON.stringify(r.rules)); return r.result; };
  assert.deepEqual([result(ev({ egressAttempts: 1 })).executionStatus, result(ev({ egressAttempts: 1 })).terminationCause], ['interrupted', 'NETWORK_POLICY_DENIED']);
  assert.equal(result(ev({ oomKilled: true })).terminationCause, 'RESOURCE_LIMIT');
  assert.equal(result(ev({ timedOut: true })).terminationCause, 'TIMEOUT');
  const all = result(ev({ egressAttempts: 2, oomKilled: true, timedOut: true, cancelled: true }));
  assert.deepEqual([all.terminationCause, ...all.observedCauses], ['NETWORK_POLICY_DENIED', 'NETWORK_POLICY_DENIED', 'RESOURCE_LIMIT', 'TIMEOUT', 'CANCELLED']);
  const lost = parse(tr, response(tr, { exit: { kind: 'not_observed' } }, ''));
  assert.ok(lost.ok && lost.result.executionStatus === 'runner_error' && lost.result.terminationCause === 'RUNNER_FAILURE');
  for (const k of ['runtimeVerified', 'bundleVerified', 'scenarioVerified', 'networkDenyVerified']) {
    const r = parse(tr, response(tr, { [k]: false }));
    assert.ok(r.ok && r.result.executionStatus === 'runtime_preflight_failed', k);
  }
  assert.equal(result({ cleanup: { unitRemoved: false } }).recoveryRequired, true);
});

test('resource limit violations are refused when building trials and plans', (t) => {
  const ok = { trialWallMs: 5000, graceMs: 1000, stdoutBytes: 1024, stderrBytes: 1024, memoryMiB: 512, pids: 64, diskMiB: 64, cpuPercent: 100 };
  assert.deepEqual(checkTrialLimits(ok), []);
  assert.ok(checkTrialLimits({ ...ok, trialWallMs: 6000 }).includes('limit_trial_wall_out_of_range'));
  assert.ok(checkTrialLimits({ ...ok, memoryMiB: 64, diskMiB: 64 }).includes('limit_memory_not_above_disk'));
  assert.ok(checkTrialLimits({ ...ok, stdoutBytes: 2 * 1024 * 1024 }).includes('limit_stream_out_of_range'));
  assert.ok(checkTrialLimits({ ...ok, extra: 1 }).includes('limits_schema_invalid'));
  const h = handedOff(t);
  const b = bundles(h);
  const rulesOf = (limits: AuthorizedLimits) => { const r = planCandidateRun({ runId: 'candidate-run-synthetic', handoff: h, bundles: b, limits }); return r.ok ? [] : r.rules; };
  assert.ok(rulesOf({ ...LIMITS, maxVms: 23 }).includes('plan_exceeds_authorized_vms'));
  assert.ok(rulesOf({ ...LIMITS, maxTrials: 4 }).includes('plan_exceeds_authorized_trials'));
  assert.ok(rulesOf({ ...LIMITS, runBudgetMs: 1000 }).includes('plan_exceeds_run_budget'));
  assert.ok(rulesOf({ ...LIMITS, trialWallMs: 6000 }).includes('limit_trial_wall_out_of_range'));
});

// --- reference bundle (H-12) -----------------------------------------------------------------------------------------

test('H-12: R0 / R1 bundles hold the reference application and the cell dependency; snapshot and boundary negatives', (t) => {
  const h = handedOff(t);
  const b = bundles(h);
  const r0 = b.R0.bundle as ReferenceBundle;
  assert.equal(r0.side, 'reference');
  assert.equal(r0.referenceAppSnapshotDigest, referenceAppSnapshotDigest(h.referenceId, h.referenceApp.files));
  assert.deepEqual(r0.entries.filter((e) => e.type === 'file').map((e) => e.guestPath), ['/phantom/app/package.json', '/phantom/app/run-scenario.js', '/phantom/app/trick-or-treat-tally.js',
    '/phantom/node_modules/candy-counter/index.js', '/phantom/node_modules/candy-counter/package.json']);
  assert.equal((b.R1.bundle as ReferenceBundle).dependency.version, '1.1.0');
  assert.notEqual(b.R0.bundleDigest, b.P0.bundleDigest);
  const d = h.dependencies[0]!;
  const base = { cell: 'R0' as const, referenceApp: h.referenceApp, dependency: { manifest: d.manifest, files: d.files }, expected: { name: d.name, version: d.version, targetArtifactDigest: d.targetArtifactDigest }, candidateExclusions: h.candidateExclusions };
  const rulesOf = (i: typeof base) => { const r = buildReferenceBundle(i, h.referenceId); return r.ok ? [] : r.rules; };
  const entry = h.files.find((f) => f.path === 'src/phantom-tally.mjs')!;
  assert.ok(rulesOf({ ...base, referenceApp: { ...h.referenceApp, files: [...h.referenceApp.files, { path: 'x.mjs', bytes: entry.bytes }] } }).includes('reference_snapshot_digest_mismatch'));
  const withCandidate = [...h.referenceApp.files, { path: 'x.mjs', bytes: entry.bytes }];
  assert.ok(rulesOf({ ...base, referenceApp: { ...h.referenceApp, files: withCandidate, snapshotDigest: referenceAppSnapshotDigest(h.referenceId, withCandidate)! } }).includes('candidate_file_in_reference_vm:x.mjs'));
  const shadow = [...h.referenceApp.files, { path: 'node_modules/candy-counter/index.js', bytes: enc.encode('export {};\n') }];
  assert.ok(rulesOf({ ...base, referenceApp: { ...h.referenceApp, files: shadow, snapshotDigest: referenceAppSnapshotDigest(h.referenceId, shadow)! } }).some((r) => r.startsWith('reference_shadows_dependency')));
  const after = h.dependencies[1]!;
  assert.ok(rulesOf({ ...base, dependency: { manifest: after.manifest, files: after.files } }).includes('dependency_substitution:name_or_version'));
  assert.ok(rulesOf({ ...base, cell: 'P0' as never }).includes('cell_not_reference'));
});

// --- orchestrator (G-16) --------------------------------------------------------------------------------------------------

test('G-16: the plan has one fresh VM per trial in contract order (2 scenarios x 4 cells x 3 trials) and a fixed command order', (t) => {
  const { p, b } = plan(t);
  assert.equal(p.trials.length, 24);
  assert.equal(new Set(p.trials.map((x) => x.vmName)).size, 24);
  for (const tr of p.trials) assert.match(tr.vmName, VM_NAME_PATTERN);
  assert.deepEqual(p.trials.slice(0, 4).map((x) => [x.cell, x.scenarioId, x.trialNumber]), [['R0', 'scenario-wrapper-only-candy', 1], ['R0', 'scenario-wrapper-only-candy', 2], ['R0', 'scenario-wrapper-only-candy', 3], ['R1', 'scenario-wrapper-only-candy', 1]]);
  for (const tr of p.trials) assert.equal(tr.bundleDigest, b[tr.cell].bundleDigest);
  const again = planCandidateRun({ runId: 'candidate-run-synthetic', handoff: plan(t).h, bundles: b, limits: LIMITS });
  assert.ok(again.ok);
  const tr = p.trials.find((x) => x.cell === 'P1')!;
  const c = buildTrialCommands(TX, tr, '/private/tmp/prc-501-stage/vm.yaml');
  assert.ok(c.ok, JSON.stringify(c));
  if (!c.ok) return;
  const ops = c.commands.map((x) => x.op);
  const files = b.P1.bundle.entries.filter((e) => e.type === 'file').length;
  assert.deepEqual(ops, ['create', 'start', 'copy-in', 'agent', 'agent', 'agent', 'agent', 'agent', 'delete']);
  assert.ok(files > 0);
  for (const x of c.commands) assert.ok(argvIsShellInert(x.argv), JSON.stringify(x.argv));
  assert.equal(buildTrialCommands(TX, tr, '/private/tmp/../etc/vm.yaml').ok, false);
});

test('G-16 negatives: swapped or tampered bundles are refused; the product entry is always REFUSED', (t) => {
  const h = handedOff(t);
  const b = bundles(h);
  const rulesOf = (bb: Bundles) => { const r = planCandidateRun({ runId: 'candidate-run-synthetic', handoff: h, bundles: bb, limits: LIMITS }); return r.ok ? [] : r.rules; };
  assert.ok(rulesOf({ ...b, R0: b.P0 }).includes('bundle_invalid:R0'));
  assert.ok(rulesOf({ ...b, P0: { ...b.P0, bundleDigest: b.P1.bundleDigest } }).includes('bundle_invalid:P0'));
  assert.ok(rulesOf({ ...b }).length === 0);
  const r = executeCandidateRun(undefined);
  assert.equal(r.result, 'REFUSED');
  for (const rule of ['trust_anchor_absent', 'trusted_clock_absent', 'operation_not_enabled', 'candidate_run_executor_not_implemented']) assert.ok(r.rules.includes(rule), rule);
});

function recordBinding(h: HandedOffCandidate, b: Bundles): RunRecordBinding {
  const cs = h.changeSet as Record<string, any>;
  const contract = h.reproContract as Record<string, any>;
  return {
    reproContract: contract,
    changeSet: { afterArtifactDigest: cs.afterArtifactDigest, beforeVersion: cs.beforeVersion, afterVersion: cs.afterVersion, targetDependency: cs.targetDependency },
    contractDigest: contract.digest, changeSetDigest: cs.digest, runtimeProfileDigest: String(syntheticRuntimeProfile().digest),
    producerId: 'synthetic-runner-integration-test', evidenceClass: 'synthetic',
    cellBindings: {
      R0: { bundleDigest: b.R0.bundleDigest, referenceSnapshotDigest: h.referenceApp.snapshotDigest }, R1: { bundleDigest: b.R1.bundleDigest, referenceSnapshotDigest: h.referenceApp.snapshotDigest },
      P0: { bundleDigest: b.P0.bundleDigest, candidateDigest: h.candidateDigest }, P1: { bundleDigest: b.P1.bundleDigest, candidateDigest: h.candidateDigest },
    },
  };
}

test('synthetic end to end: 24 synthetic Agent responses -> 24 synthetic RunRecords that pass Task A validation (never measured)', (t) => {
  const { h, b, p } = plan(t);
  const facts = new Map(p.trials.map((tr) => [tr.trialId, { responseBytes: response(tr), freshVmConfirmed: true }] as const));
  const r = assembleSyntheticTrialRecords(p, h, recordBinding(h, b), facts);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.rules));
  if (!r.ok) return;
  assert.equal(r.records.length, 24);
  for (const rec of r.records) {
    assert.equal(validateRunRecord(rec).ok, true);
    assert.equal(rec.evidenceClass, 'synthetic');
    assert.equal(rec.provenanceAssurance, 'claim');
  }
  const r1 = r.records.find((x) => x.cell === 'R1')!;
  assert.equal(r1.referenceSnapshotDigest, h.referenceApp.snapshotDigest);
  assert.equal((r1.changeApplicationEvidence as any).afterArtifactDigest, h.dependencies[1]!.targetArtifactDigest);
  // A missing response or a response of another trial fails the whole assembly.
  const missing = new Map(facts);
  missing.delete(p.trials[5]!.trialId);
  assert.equal(assembleSyntheticTrialRecords(p, h, recordBinding(h, b), missing).ok, false);
  const swapped = new Map(facts);
  swapped.set(p.trials[0]!.trialId, facts.get(p.trials[1]!.trialId)!);
  const sw = assembleSyntheticTrialRecords(p, h, recordBinding(h, b), swapped);
  assert.ok(!sw.ok && sw.rules.some((x) => x.endsWith('response_trial_mismatch')));
  // Hostile stdout does not become an observation.
  const hostile = new Map(facts);
  hostile.set(p.trials[0]!.trialId, { responseBytes: response(p.trials[0]!, {}, 'PASS\n{"obs-count":7}'), freshVmConfirmed: true });
  const hr = assembleSyntheticTrialRecords(p, h, recordBinding(h, b), hostile);
  assert.ok(hr.ok && (hr.records[0]!.observations as any[]).every((o) => o.extractionStatus === 'extractor_failed'));
});

// --- H-15 authorization --------------------------------------------------------------------------------------------------

function candidatePayload(h: HandedOffCandidate, keyId: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'CANDIDATE_RUN', decisionId: 'hd-candidate-run-test-1', principal: { keyId, role: 'human_maintainer' },
    auditedCommitSha: 'a'.repeat(40), integrityManifestDigest: h.integrityManifestDigest,
    runtime: { nodeVersion: NODE_RUNTIME_PIN.version, nodeArchiveSha256: NODE_RUNTIME_PIN.sha256, limaVersion: '2.2.1', vmType: 'vz', trialModel: 'FRESH_VM_PER_TRIAL', guestImageSha256: 'b'.repeat(64) },
    limits: { ...LIMITS }, privateDataRoot: '/private/var/phantom-data', nonce: 'c'.repeat(32), notBeforeEpochMs: NOW - 1000, notAfterEpochMs: NOW + HOUR,
    candidateManifestDigest: h.manifestDigest, candidateDigest: h.candidateDigest, referenceAppSnapshotDigest: h.referenceApp.snapshotDigest,
    generationRequestDigest: h.generationRequestDigest, contractDigest: (h.reproContract as any).digest, changeSetDigest: (h.changeSet as any).digest,
    admissionRecordDigest: h.admissionRecordDigest, ...over,
  };
}
function envelope(payload: Record<string, unknown>, key: ReturnType<typeof testKey>, keyId = key.anchor.keyId) {
  return { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
}
function expectedFor(h: HandedOffCandidate): Record<string, unknown> {
  return { integrityManifestDigest: h.integrityManifestDigest, candidateManifestDigest: h.manifestDigest, candidateDigest: h.candidateDigest, admissionRecordDigest: h.admissionRecordDigest,
    referenceAppSnapshotDigest: h.referenceApp.snapshotDigest, generationRequestDigest: h.generationRequestDigest, limits: LIMITS };
}
const ctx = (operation: CandidateOperation, anchors: readonly ReturnType<typeof testKey>['anchor'][], expected: Record<string, unknown>, consumed: ReadonlySet<string> = new Set(), now = NOW) =>
  ({ operation, anchors, nowEpochMs: now, consumedNonces: consumed, expected });

test('H-15: a signed CANDIDATE_RUN payload verifies with a test anchor, but never grants execution; production is REFUSED', (t) => {
  const h = handedOff(t);
  const key = testKey();
  const env = envelope(candidatePayload(h, key.anchor.keyId), key);
  const v = verifyCandidateAuthorizationCore(env, ctx('CANDIDATE_RUN', [key.anchor], expectedFor(h)));
  assert.equal(v.status, 'SIGNATURE_AND_BINDING_VALID');
  assert.ok(v.status === 'SIGNATURE_AND_BINDING_VALID' && v.executionPermission === 'NOT_GRANTED' && v.liveGate === 'NOT_ENABLED');
  const prod = verifyCandidateAuthorization(env, 'CANDIDATE_RUN');
  assert.ok(prod.status === 'REFUSED' && ['trust_anchor_absent', 'trusted_clock_absent', 'operation_not_enabled'].every((x) => prod.rules.includes(x as never)));
  assert.equal(executeCandidateRun(env).result, 'REFUSED');
});

test('H-15 negatives: missing, forged, expired, replayed, swapped operation, version confusion, limits, binding', (t) => {
  const h = handedOff(t);
  const key = testKey();
  const other = testKey('test-key-2');
  const exp = expectedFor(h);
  const refusedWith = (env: unknown, rule: string, c = ctx('CANDIDATE_RUN', [key.anchor], exp)) => {
    const v = verifyCandidateAuthorizationCore(env, c);
    assert.ok(v.status === 'REFUSED' && v.rules.includes(rule as never), `${rule}: ${JSON.stringify(v)}`);
  };
  refusedWith(undefined, 'envelope_schema_invalid');
  refusedWith({}, 'envelope_schema_invalid');
  const good = envelope(candidatePayload(h, key.anchor.keyId), key);
  refusedWith({ ...good, signatureBase64: envelope(candidatePayload(h, key.anchor.keyId), other).signatureBase64 }, 'signature_invalid');
  refusedWith({ ...good, payload: { ...good.payload, maxVmsNote: 1 } }, 'payload_schema_invalid');
  refusedWith({ ...good, payload: { ...good.payload, candidateDigest: `sha256:${'d'.repeat(64)}` } }, 'signature_invalid');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { candidateDigest: `sha256:${'d'.repeat(64)}` }), key), 'binding_mismatch');
  refusedWith(good, 'key_unknown', ctx('CANDIDATE_RUN', [other.anchor], exp));
  refusedWith(good, 'trust_anchor_absent', ctx('CANDIDATE_RUN', [], exp));
  refusedWith(good, 'expired', ctx('CANDIDATE_RUN', [key.anchor], exp, new Set(), NOW + HOUR));
  refusedWith(good, 'not_yet_valid', ctx('CANDIDATE_RUN', [key.anchor], exp, new Set(), NOW - 2000));
  refusedWith(good, 'nonce_replayed', ctx('CANDIDATE_RUN', [key.anchor], exp, new Set(['c'.repeat(32)])));
  refusedWith(good, 'operation_unknown', ctx('RUNTIME_VALIDATION_1VM', [key.anchor], exp));
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { principal: { keyId: 'someone-else', role: 'human_maintainer' } }), key), 'principal_key_mismatch');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { integrityManifestDigest: `eim-v2:sha256:${'1'.repeat(64)}` }), key), 'integrity_manifest_version_confusion');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { limits: { ...LIMITS, maxVms: 25, maxTrials: 25 } }), key), 'limit_vm_count_out_of_range');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { limits: { ...LIMITS, maxTrials: 12 } }), key), 'limit_trials_not_vms');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { limits: { ...LIMITS, runBudgetMs: 1000 } }), key), 'limit_run_budget_too_small');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { limits: { ...LIMITS, trialWallMs: 6000 } }), key), 'limit_trial_wall_out_of_range');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { notAfterEpochMs: NOW + 25 * HOUR }), key), 'validity_too_long');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { nonce: 'short' }), key), 'nonce_invalid');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { privateDataRoot: '/private/../etc' }), key), 'private_root_unsafe');
  refusedWith(envelope(candidatePayload(h, key.anchor.keyId, { runtime: { nodeVersion: '22.18.0', nodeArchiveSha256: 'x', limaVersion: '2.2.1', vmType: 'qemu', trialModel: 'SHARED_VM', guestImageSha256: 'b'.repeat(64) } }), key), 'runtime_identity_invalid');
  refusedWith(good, 'binding_mismatch', ctx('CANDIDATE_RUN', [key.anchor], { ...exp, admissionRecordDigest: `sha256:${'e'.repeat(64)}` }));
});

test('H-15: RUNTIME_VALIDATION_1VM is its own operation: one VM, eim-v2, a workload digest and no Candidate fields', (t) => {
  const key = testKey();
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  if (!v2.ok) return assert.fail();
  const p: Record<string, unknown> = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: 'a'.repeat(40), integrityManifestDigest: v2.digest,
    runtime: { nodeVersion: NODE_RUNTIME_PIN.version, nodeArchiveSha256: NODE_RUNTIME_PIN.sha256, limaVersion: '2.2.1', vmType: 'vz', trialModel: 'FRESH_VM_PER_TRIAL', guestImageSha256: 'b'.repeat(64) },
    limits: { ...LIMITS, maxVms: 1, maxTrials: 1, runBudgetMs: 6000 }, privateDataRoot: '/private/var/phantom-data', nonce: 'f'.repeat(32), notBeforeEpochMs: NOW - 1000, notAfterEpochMs: NOW + HOUR,
    workloadDigest: `sha256:${'9'.repeat(64)}`, guestAgentDigest: `sha256:${'8'.repeat(64)}`, issuedAtEpochMs: NOW - 2000, registryAnchor: `sha256:${'7'.repeat(64)}`,
  };
  const ok = verifyCandidateAuthorizationCore(envelope(p, key), ctx('RUNTIME_VALIDATION_1VM', [key.anchor], { workloadDigest: p.workloadDigest }));
  assert.equal(ok.status, 'SIGNATURE_AND_BINDING_VALID');
  const bad = (o: Record<string, unknown>, rule: string) => {
    const v = verifyCandidateAuthorizationCore(envelope({ ...p, ...o }, key), ctx('RUNTIME_VALIDATION_1VM', [key.anchor], {}));
    assert.ok(v.status === 'REFUSED' && v.rules.includes(rule as never), `${rule}: ${JSON.stringify(v)}`);
  };
  bad({ limits: { ...LIMITS, maxVms: 2, maxTrials: 2 } }, 'limit_vm_count_out_of_range');
  bad({ integrityManifestDigest: `eim-v3:sha256:${'1'.repeat(64)}` }, 'integrity_manifest_version_confusion');
  bad({ candidateDigest: `sha256:${'1'.repeat(64)}` }, 'payload_schema_invalid');
  assert.equal(verifyCandidateAuthorization(envelope(p, key), 'RUNTIME_VALIDATION_1VM').status, 'REFUSED');
});

// --- run request ----------------------------------------------------------------------------------------------------------

test('G-13: the run request binds integrity, Candidate, four bundles, the fixed invocation and a CANDIDATE_RUN envelope; readiness stays false', (t) => {
  const h = handedOff(t);
  const b = bundles(h);
  const key = testKey();
  const inv = buildInvocation(h.candidateEntry);
  if (!inv.ok) return assert.fail();
  const req: Record<string, unknown> = {
    format: CANDIDATE_RUN_REQUEST_FORMAT, runId: 'candidate-run-synthetic-1', runtimeProfile: syntheticRuntimeProfile(), reproContract: h.reproContract, changeSet: h.changeSet,
    guestRuntime: { version: NODE_RUNTIME_PIN.version, platform: NODE_RUNTIME_PIN.platform, arch: NODE_RUNTIME_PIN.arch, archiveSha256: NODE_RUNTIME_PIN.sha256 },
    integrityManifestDigest: h.integrityManifestDigest, candidate: { manifestDigest: h.manifestDigest, candidateDigest: h.candidateDigest, entry: h.candidateEntry },
    bundles: CELLS.map((cell) => ({ cell, bundleDigest: b[cell].bundleDigest })), invocation: inv.invocation, authorization: envelope(candidatePayload(h, key.anchor.keyId), key),
  };
  assert.deepEqual(validateCandidateRunRequest(req), { ok: true });
  const ready = candidateRunReadiness(req);
  assert.ok(ready.requestValid && ready.ready === false && ready.executionPermission === 'NOT_GRANTED');
  assert.deepEqual([...ready.heldBy], ['H-13', 'TRUST_ANCHOR', 'TRUSTED_CLOCK', 'STAGE_2B', 'STAGE_2C']);
  const rulesOf = (o: Record<string, unknown>) => { const v = validateCandidateRunRequest({ ...req, ...o }); return v.ok ? [] : v.rules; };
  assert.ok(rulesOf({ invocation: { ...inv.invocation, env: { ...inv.invocation.env, NODE_OPTIONS: '-r x' } } }).includes('invocation_not_canonical'));
  assert.ok(rulesOf({ integrityManifestDigest: `eim-v2:sha256:${'1'.repeat(64)}` }).includes('integrity_manifest_version_confusion'));
  assert.ok(rulesOf({ authorization: envelope(candidatePayload(h, key.anchor.keyId, { candidateDigest: `sha256:${'d'.repeat(64)}` }), key) }).includes('authorization_not_bound_to_request'));
  assert.ok(rulesOf({ authorization: undefined }).includes('authorization_envelope_invalid'));
  assert.ok(rulesOf({ bundles: [...(req.bundles as unknown[])].reverse() }).includes('bundles_invalid'));
  assert.ok(rulesOf({ guestRuntime: { version: '22.18.0', platform: 'linux', arch: 'arm64', archiveSha256: NODE_RUNTIME_PIN.sha256 } }).includes('unsupported_guest_runtime'));
  assert.ok(rulesOf({ extra: 1 }).includes('unknown_field:extra'));
});

// --- unchanged execution boundary -------------------------------------------------------------------------------------------

test('execution stays disabled: constants, the live gate operation and the package entry are unchanged', () => {
  assert.equal(CANDIDATE_OPERATIONS_ENABLED, false);
  assert.equal(REAL_EXECUTION_ENABLED, false);
  assert.equal(TRUSTED_WALL_CLOCK_AVAILABLE, false);
  assert.equal(TRUSTED_HUMAN_AUTHORIZATION_KEYS.length, 0);
  assert.equal(EXECUTION_OPERATION, 'B2_SMOKE_1VM');
  assert.equal(AUTHORIZED_OPERATION, 'B2_SMOKE_1VM');
  const index = fs.readFileSync(path.join(packageRoot, 'src/index.ts'), 'utf8');
  assert.ok(!/candidate-/.test(index));
  const gate = fs.readFileSync(path.join(packageRoot, 'src/execution-gate.ts'), 'utf8');
  assert.ok(!gate.includes('candidate-run-authorization') && !gate.includes('CANDIDATE_RUN'));
});
