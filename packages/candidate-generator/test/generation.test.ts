// Deterministic Candidate construction, artifact manifest, per-file SHA-256, provenance, dependency inventory,
// traceability, reproducibility (byte-identical output) and artifact identity under changed input.
import assert from 'node:assert/strict';
import test from 'node:test';
import { validateCandidate } from '../../verifier-core/src/index.ts';
import { admit, artifactTree, canonicalJson, generate, readArtifact, sha256Hex, writeArtifact } from '../src/index.ts';
import { CODE_DIGEST, generator, mutated, policy, prepared, readTreeBytes, reference, tempDir, text, unwrap } from './support.ts';

const build = (bytes?: Uint8Array, code = CODE_DIGEST) => unwrap(generate(prepared(bytes), generator, code));

// Golden values of the generated files and the Task A Candidate. They depend only on the templates and the fixture
// request; a change here is a change of generated output and must be reviewed.
// Generator 1.1.0 (H-11, H-12, 2026-11-09). Previous golden (1.0.0): package.json 792c33e9…, scenarios/scenario-plain-bag.json
// d922ba9b…, scenarios/scenario-wrapper-only-candy.json dee42bfa…, src/phantom-tally.mjs 4bd65f8a…, Candidate 900ac0d2….
// Reasons: the scenario files left the Candidate (the Runner supplies the input), the entry takes the scenario path as
// its only argument and prints top-level observable keys, and the reference snapshot (sourceInputSnapshotDigest) changed.
const GOLDEN_FILES = [
  ['package.json', '792c33e9376d60c1c5db4fea25f6447e7d0b78b3767de97229cbf7cb6194c0ed', 'generated'],
  ['src/phantom-tally.mjs', '997dca7b3ea8fe39ff87826dddbaaec78fb87b85e9cf20f9e877a4c9ffc3565a', 'generated'],
];
const GOLDEN_CANDIDATE_DIGEST = 'sha256:a400e3e56eb679571233643be14507d185841b44855e432d521fe17e4d5e671f';

test('the generated Candidate: two files with fixed SHA-256, a valid Task A Candidate with origin "generated"', () => {
  const a = build();
  assert.deepEqual(a.manifest.files.map((f) => [f.path, f.sha256, f.origin]), GOLDEN_FILES);
  for (const f of a.manifest.files) {
    const file = a.files.find((x) => x.path === f.path)!;
    assert.equal(sha256Hex(file.bytes), f.sha256);
    assert.equal(file.bytes.length, f.bytes);
    assert.equal(f.mode, '0644');
  }
  assert.equal(a.candidateDigest, GOLDEN_CANDIDATE_DIGEST);
  assert.equal(validateCandidate(a.candidate).ok, true);
  assert.equal(a.candidate.candidateOrigin, 'generated');
  assert.equal(a.candidate.generatorId, 'phantom-deterministic-template');
  assert.equal(a.candidate.sourceInputSnapshotDigest, reference.snapshotDigest);
  assert.deepEqual((a.candidate.files as { path: string; digest: string }[]).map((f) => [f.path, f.digest]), GOLDEN_FILES.map(([p, h]) => [p, `sha256:${h}`]));
});

test('same input gives byte-identical output (in memory, on disk, across two directories)', (t) => {
  const a = build();
  const b = build();
  assert.equal(a.manifestDigest, b.manifestDigest);
  assert.deepEqual(artifactTree(a), artifactTree(b));
  const d1 = tempDir(t);
  const d2 = tempDir(t);
  unwrap(writeArtifact(a, d1));
  unwrap(writeArtifact(b, d2));
  assert.deepEqual(readTreeBytes(d1), readTreeBytes(d2));
  assert.deepEqual([...readTreeBytes(d1).keys()], ['artifact-identity.json', 'candidate.json', 'files/package.json', 'files/src/phantom-tally.mjs', 'phantom-candidate-manifest.json']);
  // Read back: the recomputed manifest digest equals the recorded identity.
  const loaded = unwrap(readArtifact(d1, policy));
  assert.equal(loaded.artifact.manifestDigest, a.manifestDigest);
  assert.equal(loaded.recorded.manifestDigest, a.manifestDigest);
  assert.equal(loaded.recorded.candidateDigest, a.candidateDigest);
});

test('changed input changes the artifact identity, and an artifact is not admitted against another input', () => {
  const base = build();
  const variants = [
    ['status label', mutated((r) => { r.observableBindings[2].labels.completed = 'ok'; })],
    ['candidate id', mutated((r) => { r.candidateLayout.candidateId = 'candidate-candy-counter-phantom-other'; })],
    ['package name', mutated((r) => { r.candidateLayout.packageName = 'phantom-other-tally'; })],
    ['entrypoint', mutated((r) => { r.candidateLayout.entrypoint = 'src/phantom-other.mjs'; })],
    ['request id', mutated((r) => { r.requestId = 'generation-candy-counter-other'; })],
    ['notice text only', mutated((r) => { r.notice.push('An additional notice line.'); })],
  ] as const;
  for (const [name, bytes] of variants) {
    const v = build(bytes);
    assert.notEqual(v.manifestDigest, base.manifestDigest, name);
    // The base artifact checked against the changed input is rejected (provenance and reproducibility).
    const record = admit(prepared(bytes), base, generator, CODE_DIGEST);
    assert.equal(record.decision, 'REJECTED', name);
    assert.ok(record.failures.some((f) => f.code === 'generation_not_reproducible' || f.code === 'provenance_mismatch'), name);
  }
  // A different generator code digest changes the manifest (provenance) but not the generated file bytes.
  const other = build(undefined, `sha256:${'7'.repeat(64)}`);
  assert.notEqual(other.manifestDigest, base.manifestDigest);
  assert.deepEqual(other.files, base.files);
  assert.equal(admit(prepared(), other, generator, CODE_DIGEST).decision, 'REJECTED');
});

test('provenance records the generator, policy, request, contract, ChangeSet, reference and spec; no reference text reached the generator', () => {
  const p = prepared();
  const a = build();
  const prov = a.manifest.provenance;
  assert.deepEqual(prov.generator, { generatorId: 'phantom-deterministic-template', generatorVersion: '1.1.0', kind: 'deterministic_template', codeDigest: CODE_DIGEST });
  assert.equal(prov.staticPolicySha256, policy.sha256);
  assert.equal(prov.requestDigest, p.requestDigest);
  assert.equal(prov.reproContractDigest, p.request.reproContract.digest);
  assert.equal(prov.changeSetDigest, p.request.changeSet.digest);
  assert.equal(prov.projectRequestDigest, p.request.projectRequest.digest);
  assert.equal(prov.referenceSnapshotDigest, reference.snapshotDigest);
  assert.equal(prov.specDigest, p.specDigest);
  assert.equal(prov.referenceTextPassedToGenerator, false);
  assert.deepEqual(prov.referenceReads, p.referenceReads);
  // The spec the generator receives holds names and contract data only: no line of reference source.
  const spec = canonicalJson(p.spec);
  for (const file of reference.sourceFiles)
    for (const line of text(file.bytes).split('\n').map((l) => l.trim()).filter((l) => l.length > 12))
      assert.ok(!spec.includes(line), `reference line in spec: ${file.path}`);
});

test('dependency inventory and traceability: one pinned, not vendored dependency; every file traced to rules, spec items and contract items', () => {
  const p = prepared();
  const a = build();
  assert.deepEqual(a.manifest.dependencies, [{
    name: 'candy-counter', version: '1.0.0', artifactDigest: p.spec.dependency.artifactDigest, declaredIn: 'package.json',
    pinSource: 'reproContract.targetDependencies', changeSetAfter: { version: '1.1.0', artifactDigest: p.spec.dependency.afterArtifactDigest }, vendored: false,
  }]);
  assert.deepEqual(a.manifest.builtinModules, ['node:fs', 'node:url']);
  const pkg = JSON.parse(text(a.files.find((f) => f.path === 'package.json')!.bytes));
  assert.deepEqual(pkg.dependencies, { 'candy-counter': '1.0.0' });
  assert.equal(Object.hasOwn(pkg, 'scripts'), false);
  const refs = new Set(a.manifest.files.flatMap((f) => f.trace.contractRefs));
  for (const id of p.spec.contract.scenarioIds) assert.ok(refs.has(`scenario:${id}`), id);
  for (const o of p.spec.observables) assert.ok(refs.has(`observable:${o.observableId}`), o.observableId);
  for (const f of a.manifest.files) assert.ok(f.trace.ruleId.length > 0 && f.trace.specItems.length > 0, f.path);
  // H-11: scenario inputs are not part of the Candidate; the Runner supplies them.
  assert.ok(a.manifest.files.every((f) => f.origin === 'generated' && !f.path.startsWith('scenarios/')));
});

test('the entry module follows the H-11 invocation contract and reads the observables through the spec interaction only', () => {
  const entry = text(build().files.find((f) => f.path === 'src/phantom-tally.mjs')!.bytes);
  // Invocation: exactly one argument (the scenario path); the entry names no path of its own.
  assert.ok(entry.includes('if (argv.length !== 3) {'));
  assert.ok(entry.includes('items = readScenario(argv[2]);'));
  assert.ok(!entry.includes('scenarios/') && !entry.includes('/phantom/'));
  // Output: one stdout-json/v1 document of the observed object (top-level observable keys), newline-terminated.
  assert.equal(entry.split('process.stdout.write(').length, 2);
  assert.ok(entry.includes("process.stdout.write(JSON.stringify(observeScenario(items)) + '\\n');"));
  // Diagnostics only on stderr, with fixed texts; the scenario limits are the published contract values.
  assert.ok(entry.includes("process.stderr.write('scenario input rejected\\n');"));
  assert.ok(entry.includes('const MAX_SCENARIO_BYTES = 65536;') && entry.includes('const MAX_SCENARIO_ITEMS = 256;'));
  assert.match(entry, /^\/\/ GENERATED PHANTOM CANDIDATE \(synthetic\)/);
  assert.match(entry, /import \{ createCounter \} from "candy-counter";/);
  for (const id of ['obs-threw', 'obs-count', 'obs-status']) assert.ok(entry.includes(`observed["${id}"]`), id);
  assert.ok(entry.includes('stopped ? "error" : "OK"'));
  assert.ok(entry.endsWith('\n') && !entry.includes('\r'));
});
