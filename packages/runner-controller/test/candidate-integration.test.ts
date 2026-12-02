// Stage 2A Runner Integration (code only): extractor registry, contract compatibility, synthetic dependency tree,
// Candidate handoff, phantom runtime bundle, RunRecord assembly and the run request. Nothing is executed: the
// Candidate and the reference are bytes, captured output is synthetic test data, and no VM, process or network is used.
// Writes go only to fresh directories under the OS temporary directory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { computeArtifactDigest, validateRunRecord } from '@phantom-repro/verifier-core';
import * as gen from '../../candidate-generator/src/index.ts';
import { checkRunnerContractCompatibility } from '../src/candidate-contract-compat.ts';
import { GUEST_NODE_MODULES_ROOT, buildDependencyTree, verifyDependencyTree, type DependencySourceFile } from '../src/candidate-dependency-tree.ts';
import { EXTRACTOR_IDS, extractObservation, parseJsonDocument, type CapturedTrialOutput } from '../src/candidate-extractors.ts';
import { handOffCandidate, type HandedOffCandidate } from '../src/candidate-handoff.ts';
import { computeCandidateIntegrityManifest } from '../src/candidate-integrity.ts';
import { assembleRunRecord, type RunRecordBinding, type TrialFacts } from '../src/candidate-run-record.ts';
import { GUEST_APP_ROOT, buildPhantomBundle, verifyPhantomBundle, type PhantomBundleInput } from '../src/candidate-runtime-bundle.ts';
import { REAL_EXECUTION_ENABLED } from '../src/execution-gate.ts';
import { TRUSTED_HUMAN_AUTHORIZATION_KEYS, TRUSTED_WALL_CLOCK_AVAILABLE } from '../src/human-authorization.ts';
import { LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED } from '../src/lima-backend.ts';
import { RUNNER_ENGAGEMENT_METHOD_ID } from '../src/method-consistency.ts';
import { NODE_RUNTIME_PIN } from '../src/runtime-pin.ts';
import { syntheticRuntimeProfile } from './support/fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, '..');
const repositoryRoot = path.resolve(packageRoot, '../..');
const referenceRoot = path.join(gen.FIXTURES_ROOT, 'reference/candy-counter-synthetic');
const requestBytes = new Uint8Array(fs.readFileSync(path.join(gen.FIXTURES_ROOT, 'requests/candy-counter-phantom.request.json')));
const enc = new TextEncoder();
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function tempDir(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-candidate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const unwrap = <T>(o: gen.Outcome<T>): T => {
  if (!o.ok) assert.fail(JSON.stringify(o.failures));
  return o.value;
};
const policy = unwrap(gen.loadStaticPolicyFromFixtures());
const reference = unwrap(gen.loadReferenceFromDirectory(referenceRoot, policy));
const prepared = unwrap(gen.prepare(requestBytes, reference, policy));
const v3 = computeCandidateIntegrityManifest(repositoryRoot);
assert.ok(v3.ok);
const CODE = v3.ok ? v3.manifest.generatorCodeDigest : '';

function writtenArtifact(t: TestContext, codeDigest = CODE): string {
  const dir = tempDir(t);
  unwrap(gen.writeArtifact(unwrap(gen.generate(prepared, gen.createDeterministicGenerator(), codeDigest)), dir));
  return dir;
}

function handedOff(t: TestContext): HandedOffCandidate {
  const r = handOffCandidate({ repositoryRoot, artifactDir: writtenArtifact(t), referenceRoot, requestBytes });
  if (!r.ok) assert.fail(JSON.stringify(r.rules));
  return r.value;
}

const stream = (text: string, truncated = false) => ({ bytes: enc.encode(text), truncated });
const output = (stdout: string, extra: Partial<CapturedTrialOutput> = {}): CapturedTrialOutput => ({
  exit: { kind: 'exited', code: 0 }, stdout: stream(stdout), stderr: stream(''), observationFile: { kind: 'absent' }, ...extra,
});

// The fixture contract (H-11: its extractors are stdout-json/v1), re-sealed as a fresh copy for mutation in tests.
function registryContract(): Record<string, any> {
  const c = structuredClone(prepared.request.reproContract) as Record<string, any>;
  for (const o of c.observables) o.extractorId = 'stdout-json/v1';
  c.digest = `sha256:${'0'.repeat(64)}`;
  c.digest = (computeArtifactDigest(c) as { value: string }).value;
  return c;
}

// --- G-18 extractor registry -----------------------------------------------------------------------------------

test('G-18: the registry is exactly the four extractors of design.md §9.1', () => {
  assert.deepEqual([...EXTRACTOR_IDS], ['process-exit-status/v1', 'observation-file-json/v1', 'stdout-json/v1', 'stderr-json/v1']);
  assert.ok(Object.isFrozen(EXTRACTOR_IDS));
});

test('G-18: stdout-json/v1 reads top-level keys of one JSON document; absent key is missing, never filled in', () => {
  const out = output('{"obs-threw":true,"obs-count":12,"obs-status":"error"}\n');
  assert.deepEqual(extractObservation('stdout-json/v1', 'obs-count', out), { observableId: 'obs-count', extractionStatus: 'ok', value: 12 });
  assert.deepEqual(extractObservation('stdout-json/v1', 'obs-status', out), { observableId: 'obs-status', extractionStatus: 'ok', value: 'error' });
  assert.equal(extractObservation('stdout-json/v1', 'obs-other', out).extractionStatus, 'missing');
  assert.equal(extractObservation('stderr-json/v1', 'obs-count', output('', { stderr: stream(' {"obs-count":7}\r\n\t') })).extractionStatus, 'ok');
});

test('G-18 negative: truncated, log bytes, several documents, BOM, invalid UTF-8, duplicate key, -0, array, outside the JSON policy', () => {
  const bad: [string, CapturedTrialOutput][] = [
    ['truncated', output('', { stdout: stream('{"obs-count":1}', true) })],
    ['log line before JSON', output('starting\n{"obs-count":1}')],
    ['two documents', output('{"obs-count":1}{"obs-count":2}')],
    ['BOM', output('', { stdout: { bytes: Uint8Array.from([0xef, 0xbb, 0xbf, ...enc.encode('{"obs-count":1}')]), truncated: false } })],
    ['invalid UTF-8', output('', { stdout: { bytes: Uint8Array.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]), truncated: false } })],
    ['duplicate key', output('{"obs-count":1,"obs-count":2}')],
    ['nested duplicate key', output('{"obs-count":{"a":1,"a":2}}')],
    ['-0', output('{"obs-count":-0}')],
    ['array top level', output('[{"obs-count":1}]')],
    ['integer beyond the safe range (would be rounded)', output('{"obs-count":9007199254740993}')],
    ['empty stream', output('')],
  ];
  for (const [name, out] of bad) assert.equal(extractObservation('stdout-json/v1', 'obs-count', out).extractionStatus, 'extractor_failed', name);
  assert.equal(parseJsonDocument(enc.encode('{"a":"x\\"y","b":["{",","]}')).ok, true);
  // A fraction is a value Task A accepts; the extractor does not reinterpret it.
  assert.equal(extractObservation('stdout-json/v1', 'obs-count', output('{"obs-count":1.5}')).value, 1.5);
});

test('G-02 negative: an extractor id outside the registry fails extraction', () => {
  for (const id of ['extractor-candy-count', 'stdout-json/v2', '', undefined])
    assert.deepEqual(extractObservation(id, 'obs-count', output('{"obs-count":1}')), { observableId: 'obs-count', extractionStatus: 'extractor_failed', rule: 'extractor_not_in_registry' });
});

test('G-18: process-exit-status/v1 and observation-file-json/v1', () => {
  assert.equal(extractObservation('process-exit-status/v1', 'x', output('', { exit: { kind: 'exited', code: 3 } })).value, 3);
  assert.equal(extractObservation('process-exit-status/v1', 'x', output('', { exit: { kind: 'signaled', signal: 'SIGKILL' } })).value, 'SIGNAL:SIGKILL');
  for (const exit of [{ kind: 'not_observed' as const }, { kind: 'exited' as const, code: 256 }, { kind: 'exited' as const, code: -1 }, { kind: 'signaled' as const, signal: 'kill' }])
    assert.equal(extractObservation('process-exit-status/v1', 'x', output('', { exit })).extractionStatus, 'extractor_failed');
  assert.equal(extractObservation('observation-file-json/v1', 'x', output('')).extractionStatus, 'missing');
  assert.equal(extractObservation('observation-file-json/v1', 'x', output('', { observationFile: { kind: 'not_regular' } })).extractionStatus, 'extractor_failed');
  assert.equal(extractObservation('observation-file-json/v1', 'x', output('', { observationFile: { kind: 'regular', bytes: enc.encode('{"x":false}'), truncated: false } })).value, false);
});

test('G-03 closed (H-11): the entry writes the observed object itself, so stdout-json/v1 reads every contract observable', () => {
  const entry = new TextDecoder().decode(unwrap(gen.generate(prepared, gen.createDeterministicGenerator(), CODE)).files.find((f) => f.path === 'src/phantom-tally.mjs')!.bytes);
  assert.ok(entry.includes("process.stdout.write(JSON.stringify(observeScenario(items)) + '\\n');"));
  assert.ok(!entry.includes('observations:'));
  // The shape that line produces for the observed object (written here as data; nothing is run).
  const shaped = output(`${JSON.stringify({ 'obs-threw': false, 'obs-count': 7, 'obs-status': 'OK' })}\n`);
  for (const o of (prepared.request.reproContract as any).observables)
    assert.equal(extractObservation(o.extractorId, o.observableId, shaped).extractionStatus, 'ok', o.observableId);
});

// --- G-01 / G-02 contract compatibility ------------------------------------------------------------------------

test('G-01 / G-02 closed: the fixture contract names the Runner method and registry extractors only', () => {
  assert.deepEqual(checkRunnerContractCompatibility(syntheticRuntimeProfile(), prepared.request.reproContract), { ok: true });
  const c = registryContract();
  c.observables[0].extractorId = 'extractor-exception-presence';
  c.digest = (computeArtifactDigest({ ...c, digest: `sha256:${'0'.repeat(64)}` }) as { value: string }).value;
  const r = checkRunnerContractCompatibility(syntheticRuntimeProfile(), c);
  assert.ok(!r.ok && r.rules.includes('extractor_not_in_registry:obs-threw'));
});

test('G-01 negative: an invalid engagement methodId in the contract or the profile is refused before any VM exists', () => {
  const c = registryContract();
  c.engagementObservations[0].methodId = 'method-synthetic-fixture';
  c.digest = (computeArtifactDigest({ ...c, digest: `sha256:${'0'.repeat(64)}` }) as { value: string }).value;
  const r = checkRunnerContractCompatibility(syntheticRuntimeProfile(), c);
  assert.ok(!r.ok && r.rules.includes('contract_engagement_method_mismatch'));
  const p = checkRunnerContractCompatibility(syntheticRuntimeProfile({ available: true, methodId: 'other/v1' }), registryContract());
  assert.ok(!p.ok && p.rules.includes('runtime_profile_method_mismatch'));
  const unsealed = checkRunnerContractCompatibility(syntheticRuntimeProfile(), { ...registryContract(), digest: `sha256:${'1'.repeat(64)}` });
  assert.ok(!unsealed.ok && unsealed.rules.includes('repro_contract_failed_task_a_validation'));
});

// --- G-09 dependency tree (H-09, H-10) ---------------------------------------------------------------------------

function fixturePackage(version: '1.0.0' | '1.1.0'): { files: DependencySourceFile[]; pkg: (typeof reference.definition.packages)[number] } {
  const pkg = reference.definition.packages.find((p) => p.version === version)!;
  const files = pkg.files.map((f) => ({ path: f.path, bytes: reference.files.find((x) => x.path === `${pkg.directory}/${f.path}`)!.bytes, executable: false }));
  return { files, pkg };
}
const source = (pkg: { fixturePackageDigest: string }) => ({ kind: 'synthetic_fixture' as const, referenceId: reference.definition.referenceId, fixturePackageDigest: pkg.fixturePackageDigest });

test('G-09: TargetArtifactManifest from the fixture package, deterministic, placed read-only under /phantom/node_modules', () => {
  const { files, pkg } = fixturePackage('1.0.0');
  const a = buildDependencyTree({ packageName: 'candy-counter', packageVersion: '1.0.0', source: source(pkg), files });
  const b = buildDependencyTree({ packageName: 'candy-counter', packageVersion: '1.0.0', source: source(pkg), files: [...files].reverse() });
  assert.ok(a.ok && b.ok);
  if (!a.ok || !b.ok) return;
  assert.equal(a.targetArtifactDigest, b.targetArtifactDigest);
  assert.deepEqual(a.manifest.entries.map((e) => e.path), ['index.js', 'package.json']);
  assert.deepEqual(a.manifest.entries[0], { path: 'index.js', type: 'file', sha256: sha(files[0]!.bytes), size: files[0]!.bytes.length, executable: false });
  // The Runner and the Generator compute the same TargetArtifactManifest digest (the contract pin, H-12).
  assert.equal(a.targetArtifactDigest, pkg.artifactDigest);
  assert.equal(a.manifest.sourcePackageIntegrity.kind, 'synthetic_fixture');
  assert.equal(GUEST_NODE_MODULES_ROOT, '/phantom/node_modules');
  assert.deepEqual(a.placement.map((x) => [x.guestPath, x.type, x.mode]), [['/phantom/node_modules/candy-counter', 'directory', 0o555], ['/phantom/node_modules/candy-counter/index.js', 'file', 0o444], ['/phantom/node_modules/candy-counter/package.json', 'file', 0o444]]);
  // The other ChangeSet side is a different artifact.
  const after = fixturePackage('1.1.0');
  const c = buildDependencyTree({ packageName: 'candy-counter', packageVersion: '1.1.0', source: source(after.pkg), files: after.files });
  assert.ok(c.ok && c.targetArtifactDigest !== a.targetArtifactDigest);
});

test('G-09 negative: invalid paths, registry sources, floating versions and scoped names are refused', () => {
  const { files, pkg } = fixturePackage('1.0.0');
  const bad = [
    { packageName: 'candy-counter', packageVersion: '1.0.0', source: source(pkg), files: [{ path: '../escape.js', bytes: files[0]!.bytes, executable: false }] },
    { packageName: 'candy-counter', packageVersion: '1.0.0', source: source(pkg), files: [{ path: 'a//b.js', bytes: files[0]!.bytes, executable: false }] },
    { packageName: 'candy-counter', packageVersion: '1.0.0', source: { ...source(pkg), kind: 'registry' as unknown as 'synthetic_fixture' }, files },
    { packageName: 'candy-counter', packageVersion: '^1.0.0', source: source(pkg), files },
    { packageName: '@scope/candy-counter', packageVersion: '1.0.0', source: source(pkg), files },
    { packageName: 'candy-counter', packageVersion: '1.0.0', source: source(pkg), files: [...files, files[0]!] },
    { packageName: 'candy-counter', packageVersion: '1.0.0', source: source(pkg), files: [{ path: 'lib', bytes: files[0]!.bytes, executable: false }, { path: 'lib/x.js', bytes: files[0]!.bytes, executable: false }] },
    { packageName: 'candy-counter', packageVersion: '1.0.0', source: source(pkg), files: [] },
  ];
  for (const input of bad) assert.equal(buildDependencyTree(input).ok, false, JSON.stringify(input.files.map((f) => f.path)));
});

test('dependency substitution: a materialized tree that differs from its manifest is detected', () => {
  const { files, pkg } = fixturePackage('1.0.0');
  const tree = buildDependencyTree({ packageName: 'candy-counter', packageVersion: '1.0.0', source: source(pkg), files });
  assert.ok(tree.ok);
  if (!tree.ok) return;
  const exact = files.map((f) => ({ path: f.path, type: 'file' as const, bytes: f.bytes, executable: false }));
  assert.deepEqual(verifyDependencyTree(tree.manifest, exact), []);
  const mock = enc.encode('export function createCounter() { return { add() {}, total() { return 13; } }; }\n');
  const swap = (fn: (e: (typeof exact)[number]) => (typeof exact)[number]) => exact.map((e) => (e.path === 'index.js' ? fn(e) : e));
  assert.deepEqual(verifyDependencyTree(tree.manifest, swap((e) => ({ ...e, bytes: mock }))), ['content_mismatch:index.js']);
  assert.deepEqual(verifyDependencyTree(tree.manifest, swap((e) => ({ ...e, executable: true }))), ['executable_mismatch:index.js']);
  assert.deepEqual(verifyDependencyTree(tree.manifest, [...exact, { path: 'extra.js', type: 'file', bytes: mock, executable: false }]), ['unexpected_entry:extra.js']);
  assert.deepEqual(verifyDependencyTree(tree.manifest, []), ['missing_entry:index.js', 'missing_entry:package.json']);
  assert.deepEqual(verifyDependencyTree(tree.manifest, [{ path: 'index.js', type: 'other' }, exact[1]!]), ['unsupported_entry_type:index.js']);
});

// --- G-08 / G-15 handoff ---------------------------------------------------------------------------------------

test('G-08 / G-15: handoff re-admits the artifact with the repository generator code digest; no execution permission', (t) => {
  const h = handedOff(t);
  assert.equal(h.decision, 'ADMITTED');
  assert.equal(h.executionPermission, 'NOT_GRANTED');
  assert.equal(h.generatorCodeDigest, CODE);
  assert.deepEqual(h.dependencyNames, ['candy-counter']);
  assert.deepEqual(h.dependencies.map((d) => [d.side, d.version]), [['before', '1.0.0'], ['after', '1.1.0']]);
  // The reference application (three consumer files) and reference.json are exclusions; the library packages are not.
  assert.equal(h.referenceExclusions.length, 4);
  // G-05 closed (H-12): the pins are the TargetArtifactManifest digests the Runner computes (otherwise handoff refuses).
  assert.equal((h.reproContract as any).targetDependencies[0].artifactDigest, h.dependencies[0]!.targetArtifactDigest);
  assert.equal(h.integrityManifestDigest.startsWith('eim-v3:sha256:'), true);
  assert.deepEqual(h.referenceApp.files.map((f) => f.path), ['package.json', 'run-scenario.js', 'trick-or-treat-tally.js']);
  assert.deepEqual(h.scenarioFiles.map((f) => f.scenarioId), ['scenario-wrapper-only-candy', 'scenario-plain-bag']);
});

test('G-15 negative: an artifact that records another generator code digest is refused, even though its own admission is consistent', (t) => {
  const r = handOffCandidate({ repositoryRoot, artifactDir: writtenArtifact(t, `sha256:${'7'.repeat(64)}`), referenceRoot, requestBytes });
  assert.ok(!r.ok && r.rules.includes('generator_code_digest_mismatch'));
});

test('digest mismatch negative: a tampered artifact, an unauthorized manifest digest and an outside reference root are refused', (t) => {
  const dir = writtenArtifact(t);
  fs.appendFileSync(path.join(dir, 'files/src/phantom-tally.mjs'), '\n');
  const tampered = handOffCandidate({ repositoryRoot, artifactDir: dir, referenceRoot, requestBytes });
  assert.ok(!tampered.ok && tampered.rules.includes('admission:digest_mismatch') && tampered.rules.includes('candidate_not_admitted'));
  const wrong = handOffCandidate({ repositoryRoot, artifactDir: writtenArtifact(t), referenceRoot, requestBytes, expectedManifestDigest: `sha256:${'8'.repeat(64)}` });
  assert.ok(!wrong.ok && wrong.rules.includes('manifest_digest_not_authorized'));
  const outside = handOffCandidate({ repositoryRoot, artifactDir: writtenArtifact(t), referenceRoot: packageRoot, requestBytes });
  assert.ok(!outside.ok && outside.rules.includes('reference:input_root_refused'));
  // eim-v3: an unauthorized v3 digest and a v2 digest (version confusion) are refused before anything is read.
  const v3wrong = handOffCandidate({ repositoryRoot, artifactDir: writtenArtifact(t), referenceRoot, requestBytes, expectedIntegrityManifestDigest: `eim-v3:sha256:${'5'.repeat(64)}` });
  assert.ok(!v3wrong.ok && v3wrong.rules.includes('integrity_manifest_not_authorized'));
  const v2 = handOffCandidate({ repositoryRoot, artifactDir: writtenArtifact(t), referenceRoot, requestBytes, expectedIntegrityManifestDigest: `eim-v2:sha256:${'5'.repeat(64)}` });
  assert.ok(!v2.ok && v2.rules.includes('integrity_manifest_version_confusion'));
});

// --- G-10 phantom bundle -----------------------------------------------------------------------------------------

function bundleInput(h: HandedOffCandidate, cell: 'P0' | 'P1' = 'P0'): PhantomBundleInput {
  const dep = h.dependencies.find((d) => d.side === (cell === 'P0' ? 'before' : 'after'))!;
  return {
    cell,
    candidate: { manifestDigest: h.manifestDigest, candidateDigest: h.candidateDigest, files: h.files, manifestFiles: h.manifestFiles, dependencyNames: h.dependencyNames },
    dependency: { manifest: dep.manifest, files: dep.files },
    expected: { name: dep.name, version: dep.version, targetArtifactDigest: dep.targetArtifactDigest },
    referenceExclusions: h.referenceExclusions,
  };
}

test('G-10: the P0 / P1 bundles hold the Candidate files read-only under /phantom/app and the cell dependency under /phantom/node_modules', (t) => {
  const h = handedOff(t);
  const p0 = buildPhantomBundle(bundleInput(h, 'P0'));
  const p1 = buildPhantomBundle(bundleInput(h, 'P1'));
  assert.ok(p0.ok && p1.ok);
  if (!p0.ok || !p1.ok) return;
  const files = p0.bundle.entries.filter((e) => e.type === 'file');
  assert.deepEqual(files.map((e) => [e.guestPath, e.mode, e.origin]), [
    ['/phantom/app/package.json', 0o444, 'candidate'],
    ['/phantom/app/src/phantom-tally.mjs', 0o444, 'candidate'],
    ['/phantom/node_modules/candy-counter/index.js', 0o444, 'dependency'],
    ['/phantom/node_modules/candy-counter/package.json', 0o444, 'dependency'],
  ]);
  assert.equal(GUEST_APP_ROOT, '/phantom/app');
  assert.notEqual(p0.bundleDigest, p1.bundleDigest);
  assert.equal(p1.bundle.dependency.version, '1.1.0');
  // Deterministic.
  const again = buildPhantomBundle(bundleInput(h, 'P0'));
  assert.ok(again.ok && again.bundleDigest === p0.bundleDigest);
});

test('Reference / Candidate boundary and dependency substitution negatives for the phantom bundle', (t) => {
  const h = handedOff(t);
  const base = bundleInput(h, 'P0');
  const consumer = reference.files.find((f) => f.path.startsWith('consumer/'))!;
  const definition = reference.files.find((f) => f.path === 'reference.json')!;
  const rulesOf = (input: PhantomBundleInput) => { const r = buildPhantomBundle(input); return r.ok ? [] : r.rules; };
  // The reference application or definition smuggled in as a Candidate file (also listed in the manifest).
  for (const f of [consumer, definition]) {
    const smuggled = { ...base, candidate: { ...base.candidate, files: [...base.candidate.files, { path: 'src/extra.js', bytes: f.bytes }],
      manifestFiles: [...base.candidate.manifestFiles, { path: 'src/extra.js', sha256: sha(f.bytes), bytes: f.bytes.length }] } };
    assert.ok(rulesOf(smuggled).includes('reference_snapshot_in_candidate_vm:src/extra.js'), f.path);
  }
  // The Candidate shadows its dependency.
  const mockBytes = enc.encode('export function createCounter() {}\n');
  const shadow = { ...base, candidate: { ...base.candidate, files: [...base.candidate.files, { path: 'node_modules/candy-counter/index.js', bytes: mockBytes }],
    manifestFiles: [...base.candidate.manifestFiles, { path: 'node_modules/candy-counter/index.js', sha256: sha(mockBytes), bytes: mockBytes.length }] } };
  assert.ok(rulesOf(shadow).includes('candidate_shadows_dependency:node_modules/candy-counter/index.js'));
  // P0 with the after artifact, a tampered dependency file, a wrong expected digest.
  const after = h.dependencies.find((d) => d.side === 'after')!;
  assert.ok(rulesOf({ ...base, dependency: { manifest: after.manifest, files: after.files } }).includes('dependency_substitution:name_or_version'));
  assert.ok(rulesOf({ ...base, dependency: { ...base.dependency, files: [{ ...base.dependency.files[0]!, bytes: mockBytes }] } }).includes('dependency_substitution:file:index.js'));
  assert.ok(rulesOf({ ...base, expected: { ...base.expected, targetArtifactDigest: after.targetArtifactDigest } }).includes('dependency_substitution:target_artifact_digest'));
  // Undeclared dependency in the Candidate inventory; a tampered Candidate file; a missing Candidate file.
  assert.ok(rulesOf({ ...base, candidate: { ...base.candidate, dependencyNames: ['candy-counter', 'left-pad'] } }).includes('dependency_inventory_mismatch'));
  assert.ok(rulesOf({ ...base, candidate: { ...base.candidate, files: base.candidate.files.map((f) => (f.path === 'package.json' ? { ...f, bytes: enc.encode('{}') } : f)) } }).includes('candidate_digest_mismatch:package.json'));
  assert.ok(rulesOf({ ...base, candidate: { ...base.candidate, files: base.candidate.files.slice(1) } }).some((r) => r.startsWith('candidate_file_missing:')));
  assert.ok(rulesOf({ ...base, cell: 'R0' as unknown as 'P0' }).includes('cell_not_phantom'));
});

test('G-10: re-verification of the placed guest tree against the bundle', (t) => {
  const r = buildPhantomBundle(bundleInput(handedOff(t)));
  assert.ok(r.ok);
  if (!r.ok) return;
  const h = handedOff(t);
  const bytesFor = (guestPath: string) => {
    if (guestPath.startsWith('/phantom/app/')) return h.files.find((f) => `/phantom/app/${f.path}` === guestPath)!.bytes;
    return h.dependencies[0]!.files.find((f) => `/phantom/node_modules/candy-counter/${f.path}` === guestPath)!.bytes;
  };
  const exact = r.bundle.entries.map((e) => (e.type === 'file' ? { guestPath: e.guestPath, type: e.type, mode: e.mode, bytes: bytesFor(e.guestPath) } : { guestPath: e.guestPath, type: e.type, mode: e.mode }));
  assert.deepEqual(verifyPhantomBundle(r.bundle, r.bundleDigest, exact), []);
  const entry = '/phantom/app/src/phantom-tally.mjs';
  assert.deepEqual(verifyPhantomBundle(r.bundle, r.bundleDigest, exact.map((e) => (e.guestPath === entry ? { ...e, mode: 0o755 } : e))), [`mode_mismatch:${entry}`]);
  assert.deepEqual(verifyPhantomBundle(r.bundle, r.bundleDigest, exact.map((e) => (e.guestPath === entry ? { ...e, bytes: enc.encode('x') } : e))), [`content_mismatch:${entry}`]);
  assert.deepEqual(verifyPhantomBundle(r.bundle, r.bundleDigest, [...exact, { guestPath: '/phantom/app/src/extra.mjs', type: 'file', mode: 0o444, bytes: enc.encode('x') }]), ['unexpected_entry:/phantom/app/src/extra.mjs']);
  assert.deepEqual(verifyPhantomBundle(r.bundle, r.bundleDigest, exact.filter((e) => e.guestPath !== entry)), [`missing_entry:${entry}`]);
  assert.deepEqual(verifyPhantomBundle(r.bundle, `sha256:${'0'.repeat(64)}`, exact), ['bundle_digest_mismatch']);
});

// --- G-19 RunRecord assembly ---------------------------------------------------------------------------------------

function recordBinding(h: HandedOffCandidate, bundleDigest: string): RunRecordBinding {
  const cs = prepared.request.changeSet as Record<string, any>;
  const contract = registryContract();
  return {
    reproContract: contract,
    changeSet: { afterArtifactDigest: cs.afterArtifactDigest, beforeVersion: cs.beforeVersion, afterVersion: cs.afterVersion, targetDependency: cs.targetDependency },
    contractDigest: contract.digest,
    changeSetDigest: cs.digest,
    runtimeProfileDigest: String(syntheticRuntimeProfile().digest),
    producerId: 'synthetic-runner-integration-test',
    evidenceClass: 'synthetic',
    cellBindings: { P0: { bundleDigest, candidateDigest: h.candidateDigest } },
  };
}

function p0Facts(h: HandedOffCandidate, bundleDigest: string, stdout = '{"obs-threw":true,"obs-count":12,"obs-status":"error"}\n'): TrialFacts {
  const before = h.dependencies.find((d) => d.side === 'before')!;
  return {
    factOrigin: 'synthetic_test', runId: 'run-synthetic-1', cell: 'P0', scenarioId: 'scenario-wrapper-only-candy', trialNumber: 1, bundleDigest,
    placedDependency: { name: before.name, version: before.version, targetArtifactDigest: before.targetArtifactDigest },
    freshVmConfirmed: true, initialStateRecordRef: 'initial-state-synthetic-1', executionStatus: 'completed', output: output(stdout),
  };
}

test('G-19: a synthetic P0 RunRecord passes Task A validation, is labelled synthetic with claim provenance, and engagement stays extractor_failed', (t) => {
  const h = handedOff(t);
  const b = buildPhantomBundle(bundleInput(h));
  assert.ok(b.ok);
  if (!b.ok) return;
  const r = assembleRunRecord(recordBinding(h, b.bundleDigest), p0Facts(h, b.bundleDigest));
  assert.ok(r.ok, JSON.stringify(!r.ok && r.rules));
  if (!r.ok) return;
  assert.equal(validateRunRecord(r.record).ok, true);
  assert.equal(r.record.evidenceClass, 'synthetic');
  assert.equal(r.record.provenanceAssurance, 'claim');
  assert.equal(r.record.candidateDigest, h.candidateDigest);
  assert.equal(Object.hasOwn(r.record, 'referenceSnapshotDigest'), false);
  assert.deepEqual(r.record.engagement, [{ engagementId: 'engagement-candy-counter', extractionStatus: 'extractor_failed', provenanceAssurance: 'absent' }]);
  assert.deepEqual((r.record.environment as any).targetDependencies[0].artifactDigest, h.dependencies[0]!.targetArtifactDigest);
});

test('missing observations stay missing / extractor_failed; the hand-derived expectations are never used to fill them', (t) => {
  const h = handedOff(t);
  const b = buildPhantomBundle(bundleInput(h));
  if (!b.ok) return assert.fail();
  const r = assembleRunRecord(recordBinding(h, b.bundleDigest), p0Facts(h, b.bundleDigest, '{"obs-count":12}'));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual((r.record.observations as any[]).map((o) => [o.observableId, o.extractionStatus, Object.hasOwn(o, 'value')]), [['obs-threw', 'missing', false], ['obs-count', 'ok', true], ['obs-status', 'missing', false]]);
  const garbage = assembleRunRecord(recordBinding(h, b.bundleDigest), p0Facts(h, b.bundleDigest, 'TypeError: cannot read properties'));
  assert.ok(garbage.ok && (garbage.record.observations as any[]).every((o) => o.extractionStatus === 'extractor_failed'));
  const withExpectations = { ...p0Facts(h, b.bundleDigest, ''), expectedObservations: reference.definition.expectedObservations } as unknown as TrialFacts;
  const refused = assembleRunRecord(recordBinding(h, b.bundleDigest), withExpectations);
  assert.ok(!refused.ok && refused.rules.includes('facts_schema_invalid'));
});

test('evidence provenance mismatch and unauthorized evidence negatives for RunRecord assembly', (t) => {
  const h = handedOff(t);
  const b = buildPhantomBundle(bundleInput(h));
  if (!b.ok) return assert.fail();
  const binding = recordBinding(h, b.bundleDigest);
  const facts = p0Facts(h, b.bundleDigest);
  const after = h.dependencies.find((d) => d.side === 'after')!;
  const cases: [string, RunRecordBinding, TrialFacts, string][] = [
    ['measured', { ...binding, evidenceClass: 'measured' as unknown as 'synthetic' }, facts, 'measured_runrecord_emission_denied'],
    ['runner_recorded facts', binding, { ...facts, factOrigin: 'runner_recorded' as unknown as 'synthetic_test' }, 'fact_origin_not_authorized'],
    ['producer looks like the Runner', { ...binding, producerId: 'phantom-runner-v1' }, facts, 'producer_not_synthetic'],
    ['other bundle', binding, { ...facts, bundleDigest: `sha256:${'9'.repeat(64)}` }, 'provenance_mismatch:bundle'],
    ['P cell bound to a reference snapshot', { ...binding, cellBindings: { P0: { bundleDigest: b.bundleDigest, referenceSnapshotDigest: reference.snapshotDigest } } }, facts, 'provenance_mismatch:cell_binding'],
    ['unknown scenario', binding, { ...facts, scenarioId: 'scenario-other' }, 'provenance_mismatch:scenario'],
    ['trial beyond the contract', binding, { ...facts, trialNumber: 4 }, 'provenance_mismatch:trial'],
    ['after artifact placed in P0', binding, { ...facts, placedDependency: { name: after.name, version: after.version, targetArtifactDigest: after.targetArtifactDigest } }, 'provenance_mismatch:placed_dependency'],
    ['change application on P0', binding, { ...facts, changeApplication: { mappingStatus: 'SUPPORTED', result: 'applied' } }, 'provenance_mismatch:change_application'],
    ['unbound cell', binding, { ...facts, cell: 'P1' }, 'cell_not_bound'],
    ['unknown execution status', binding, { ...facts, executionStatus: 'passed' }, 'execution_status_invalid'],
  ];
  for (const [name, bi, fa, rule] of cases) {
    const r = assembleRunRecord(bi, fa);
    assert.ok(!r.ok && r.rules.includes(rule), `${name}: ${JSON.stringify(!r.ok && r.rules)}`);
  }
  // A record is not marked recreated unless the fresh VM was confirmed.
  const notFresh = assembleRunRecord(binding, { ...facts, freshVmConfirmed: false });
  assert.ok(notFresh.ok && (notFresh.record.initialState as any).recreated === false);
});

// --- unauthorized execution (static) -----------------------------------------------------------------------------------

test('unauthorized execution: the new modules reach no transport, process binding, gate, orchestrator or Lima backend; execution constants unchanged', () => {
  const files = fs.readdirSync(path.join(packageRoot, 'src')).filter((f) => f.startsWith('candidate-'));
  assert.ok(files.length >= 13);
  const forbidden = ['os-process-binding', 'process-transport', 'async-process', 'real-transport-entry', 'execution-gate', 'execution-orchestrator', 'async-execution-orchestrator', 'run-permit', 'lima-backend', 'smoke-one-vm', 'trusted-capabilities', 'vm-config-writer', 'os-clock-timer', 'private-ledger-store', 'run-registry', 'controller', 'controller-core'];
  for (const f of files) {
    const text = fs.readFileSync(path.join(packageRoot, 'src', f), 'utf8');
    for (const m of forbidden) assert.ok(!text.includes(`'./${m}.ts'`), `${f} imports ${m}`);
    // Only argv construction may use the Lima command module (pure builders, no transport).
    if (text.includes("'./lima-command.ts'")) assert.ok(['candidate-lima-transfer.ts', 'candidate-run-orchestrator.ts'].includes(f), f);
  }
  const index = fs.readFileSync(path.join(packageRoot, 'src/index.ts'), 'utf8');
  for (const f of files) assert.ok(!index.includes(f), `package entry exports ${f}`);
  assert.equal(REAL_EXECUTION_ENABLED, false);
  assert.equal(LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, false);
  assert.equal(TRUSTED_WALL_CLOCK_AVAILABLE, false);
  assert.equal(TRUSTED_HUMAN_AUTHORIZATION_KEYS.length, 0);
  assert.equal(RUNNER_ENGAGEMENT_METHOD_ID, 'node-external-file-access-trace/v1');
});
