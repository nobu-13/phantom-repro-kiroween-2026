// Artifact write / read / admission: manipulated manifests and files, consistent rewrites, symlinks and path
// traversal in artifacts, and refused output locations.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { computeArtifactDigest } from '../../verifier-core/src/index.ts';
import {
  CANDIDATE_FILE,
  IDENTITY_FILE,
  MANIFEST_FILE,
  admit,
  assembleCandidateArtifact,
  generate,
  manifestDigestOf,
  prettyCanonicalJson,
  readArtifact,
  sha256Hex,
  writeArtifact,
  type CandidateGenerator,
} from '../src/index.ts';
import { CODE_DIGEST, PACKAGE_ROOT, codesOf, generator, policy, prepared, tempDir, unwrap } from './support.ts';

const p = prepared();
const fresh = () => unwrap(generate(p, generator, CODE_DIGEST));

function written(t: TestContext): string {
  const dir = tempDir(t);
  unwrap(writeArtifact(fresh(), dir));
  return dir;
}

const readJson = (dir: string, name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const writeJson = (dir: string, name: string, value: unknown) => fs.writeFileSync(path.join(dir, name), prettyCanonicalJson(value));

function admitDir(dir: string) {
  const loaded = readArtifact(dir, policy);
  if (!loaded.ok) return { loadCodes: codesOf(loaded), record: null };
  return { loadCodes: [] as string[], record: admit(p, loaded.value, generator, CODE_DIGEST) };
}

test('write -> read -> admit: ADMITTED, executionPermission NOT_GRANTED, runtime and behaviour NOT_PROVEN', (t) => {
  const { loadCodes, record } = admitDir(written(t));
  assert.deepEqual(loadCodes, []);
  assert.equal(record!.decision, 'ADMITTED');
  assert.deepEqual(record!.failures, []);
  assert.equal(record!.executionPermission, 'NOT_GRANTED');
  assert.deepEqual(Object.fromEntries(Object.entries(record!.properties).map(([k, v]) => [k, v.status])), {
    artifactIntegrity: 'ESTABLISHED', generationReproducibility: 'ESTABLISHED', structuralIndependence: 'ESTABLISHED',
    runtimeIndependence: 'NOT_PROVEN', behavioralEquivalence: 'NOT_PROVEN',
  });
  assert.equal(record!.nextHumanGate, 'RUNNER_INTEGRATION_AUTHORIZATION');
});

test('manipulated file content, extra, missing or renamed files are rejected', (t) => {
  const cases: [string, (dir: string) => void, string][] = [
    ['changed byte', (d) => fs.appendFileSync(path.join(d, 'files/src/phantom-tally.mjs'), '// x\n'), 'digest_mismatch'],
    ['changed package manifest', (d) => fs.writeFileSync(path.join(d, 'files/package.json'), '{}\n'), 'digest_mismatch'],
    ['extra candidate file', (d) => fs.writeFileSync(path.join(d, 'files/src/extra.mjs'), 'export const a = 1;\n'), 'file_set_mismatch'],
    ['missing candidate file', (d) => fs.rmSync(path.join(d, 'files/package.json')), 'file_set_mismatch'],
    ['renamed file', (d) => fs.renameSync(path.join(d, 'files/src/phantom-tally.mjs'), path.join(d, 'files/src/phantom-renamed.mjs')), 'file_set_mismatch'],
  ];
  for (const [name, fn, code] of cases) {
    const dir = written(t);
    fn(dir);
    const { record } = admitDir(dir);
    assert.equal(record!.decision, 'REJECTED', name);
    assert.ok(record!.failures.some((f) => f.code === code), `${name}: ${JSON.stringify(record!.failures.map((f) => f.code))}`);
    assert.equal(record!.properties.artifactIntegrity.status, 'FAILED', name);
    assert.equal(record!.properties.structuralIndependence.status, 'NOT_ASSESSED', name);
  }
});

test('manipulated manifest: edited digest, edited provenance, unknown field, wrong format, extra metadata file', (t) => {
  const edit = (fn: (m: any, dir: string) => void) => { const dir = written(t); const m = readJson(dir, MANIFEST_FILE); fn(m, dir); writeJson(dir, MANIFEST_FILE, m); return admitDir(dir); };
  // A manifest digest no longer matching the identity file.
  let r = edit((m) => { m.files[0].trace.ruleId = 'edited'; });
  assert.ok(r.record!.failures.some((f) => f.code === 'manifest_mismatch'));
  // Provenance edited to claim another generator code: identity mismatch and provenance mismatch.
  r = edit((m) => { m.provenance.generator.codeDigest = `sha256:${'9'.repeat(64)}`; });
  assert.ok(r.record!.failures.some((f) => f.code === 'manifest_mismatch'));
  assert.ok(r.record!.failures.some((f) => f.code === 'provenance_mismatch'));
  // A file entry pointing at a manipulated sha256.
  r = edit((m) => { m.files[1].sha256 = 'f'.repeat(64); });
  assert.ok(r.record!.failures.some((f) => f.code === 'digest_mismatch'));
  // Structure errors stop the load.
  assert.deepEqual(edit((m) => { m.extra = true; }).loadCodes, ['manifest_invalid']);
  assert.deepEqual(edit((m) => { m.manifestFormat = 'other/v1'; }).loadCodes, ['manifest_invalid']);
  assert.deepEqual(edit((m) => { m.files[0].path = '../escape.mjs'; }).loadCodes, ['manifest_invalid']);
  assert.deepEqual(edit((m) => { m.files[0].origin = 'reference'; }).loadCodes, ['manifest_invalid']);
  assert.deepEqual(edit((m) => { m.provenance.referenceTextPassedToGenerator = true; }).loadCodes, ['manifest_invalid']);
  assert.deepEqual(edit((m) => { m.dependencies[0].vendored = true; }).loadCodes, ['manifest_invalid']);
  const extra = written(t);
  fs.writeFileSync(path.join(extra, 'notes.json'), '{}\n');
  assert.deepEqual(admitDir(extra).loadCodes, ['file_set_mismatch']);
  const noIdentity = written(t);
  fs.rmSync(path.join(noIdentity, IDENTITY_FILE));
  assert.deepEqual(admitDir(noIdentity).loadCodes, ['manifest_invalid']);
});

test('a manipulated Task A Candidate is rejected', (t) => {
  const dir = written(t);
  const c = readJson(dir, CANDIDATE_FILE);
  c.candidateOrigin = 'human';
  writeJson(dir, CANDIDATE_FILE, c);
  assert.ok(admitDir(dir).record!.failures.some((f) => f.code === 'candidate_contract_invalid'));
});

test('a consistent rewrite (file, manifest, Candidate and identity all updated) passes integrity but is REJECTED: not reproducible', (t) => {
  const dir = written(t);
  const target = path.join(dir, 'files/src/phantom-tally.mjs');
  fs.appendFileSync(target, 'export const injected = 1;\n');
  const bytes = fs.readFileSync(target);
  const m = readJson(dir, MANIFEST_FILE);
  const entry = m.files.find((f: { path: string }) => f.path === 'src/phantom-tally.mjs');
  entry.sha256 = sha256Hex(bytes);
  entry.bytes = bytes.length;
  const c = readJson(dir, CANDIDATE_FILE);
  c.files.find((f: { path: string }) => f.path === 'src/phantom-tally.mjs').digest = `sha256:${entry.sha256}`;
  c.digest = `sha256:${'0'.repeat(64)}`;
  c.digest = (computeArtifactDigest(c) as { value: string }).value;
  m.candidateDigest = c.digest;
  writeJson(dir, CANDIDATE_FILE, c);
  writeJson(dir, MANIFEST_FILE, m);
  writeJson(dir, IDENTITY_FILE, { identityFormat: 'phantom-repro/candidate-artifact-identity/v1', manifestDigest: manifestDigestOf(m), candidateDigest: c.digest });
  const { record } = admitDir(dir);
  assert.equal(record!.properties.artifactIntegrity.status, 'ESTABLISHED');
  assert.equal(record!.properties.generationReproducibility.status, 'FAILED');
  assert.equal(record!.decision, 'REJECTED');
  assert.ok(record!.failures.some((f) => f.code === 'generation_not_reproducible'));
});

test('symlinks inside an artifact directory are refused', (t) => {
  const dir = written(t);
  fs.rmSync(path.join(dir, 'files/package.json'));
  fs.symlinkSync(path.join(PACKAGE_ROOT, 'tsconfig.json'), path.join(dir, 'files/package.json'));
  assert.deepEqual(admitDir(dir).loadCodes, ['symlink_rejected']);
  const linkedDir = written(t);
  fs.symlinkSync(os.tmpdir(), path.join(linkedDir, 'files/tmp-link'));
  assert.deepEqual(admitDir(linkedDir).loadCodes, ['symlink_rejected']);
});

test('path traversal in a generated source set is refused before anything is written', () => {
  const bad: CandidateGenerator = {
    identity: generator.identity,
    generate: (spec) => {
      const base = generator.generate(spec);
      return { ...base, files: [...base.files, { path: '../outside.mjs', text: 'export const a = 1;\n', origin: 'generated', trace: { ruleId: 't', specItems: ['t'], contractRefs: [] } }] };
    },
  };
  assert.throws(() => assembleCandidateArtifact(p, bad.generate(p.spec), bad.identity, CODE_DIGEST), (e: any) => e.failure?.code === 'unsafe_path');
  for (const evil of ['/abs.mjs', 'a/../../b.mjs', 'a\\b.mjs']) {
    const g: CandidateGenerator = { identity: generator.identity, generate: (spec) => ({ ...generator.generate(spec), files: [{ path: evil, text: '', origin: 'generated', trace: { ruleId: 't', specItems: [], contractRefs: [] } }] }) };
    assert.throws(() => assembleCandidateArtifact(p, g.generate(p.spec), g.identity, CODE_DIGEST), (e: any) => e.failure?.code === 'unsafe_path', evil);
  }
});

test('output locations: only an existing, empty, non-symlink directory inside the temporary directory', (t) => {
  const artifact = fresh();
  const nonEmpty = tempDir(t);
  fs.writeFileSync(path.join(nonEmpty, 'keep.txt'), 'x');
  const holder = tempDir(t);
  const target = tempDir(t);
  fs.symlinkSync(target, path.join(holder, 'link'));
  for (const dir of [nonEmpty, path.join(holder, 'link'), path.join(os.tmpdir(), 'phantom-generator-test-does-not-exist'), 'relative/out', PACKAGE_ROOT,
    path.join(PACKAGE_ROOT, 'fixtures'), path.resolve(PACKAGE_ROOT, '../..'), '/', os.tmpdir()])
    assert.deepEqual(codesOf(writeArtifact(artifact, dir)), ['output_location_refused'], dir);
  assert.equal(fs.readdirSync(target).length, 0);
  assert.equal(fs.readFileSync(path.join(nonEmpty, 'keep.txt'), 'utf8'), 'x');
  // A second write into the same (now non-empty) directory is refused: nothing is overwritten.
  const once = tempDir(t);
  unwrap(writeArtifact(artifact, once));
  assert.deepEqual(codesOf(writeArtifact(artifact, once)), ['output_location_refused']);
});

test('generated files are written without any executable bit', (t) => {
  const dir = written(t);
  for (const rel of ['files/src/phantom-tally.mjs', 'files/package.json', MANIFEST_FILE]) {
    const mode = fs.statSync(path.join(dir, rel)).mode & 0o777;
    assert.equal(mode & 0o111, 0, rel);
  }
});
