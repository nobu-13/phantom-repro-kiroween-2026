// Synthetic reference fixture: identity, versions, provenance, inventory, digests and input-root rules
// (path traversal, symlinks, sensitive names, roots outside the fixtures and the temporary directory).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  FIXTURES_ROOT,
  acceptInputRoot,
  loadReferenceFromDirectory,
  canonicalDigest,
  packageArtifactDigest,
  scenarioInputDigest,
  sha256Hex,
  targetArtifactManifest,
} from '../src/index.ts';
import { isSafeRelativePath } from '../src/fixture-io.ts';
import { PACKAGE_ROOT, REFERENCE_DIR, codesOf, copyTree, policy, reference, requestJson, tempDir } from './support.ts';

test('the reference is explicitly synthetic and names what it is not', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(REFERENCE_DIR, 'reference.json'), 'utf8'));
  assert.equal(raw.synthetic, true);
  assert.deepEqual([raw.provenance.isRealPackage, raw.provenance.isReproducedProductionDefect, raw.provenance.executed], [false, false, false]);
  assert.equal(raw.provenance.basisCommit, '9203039087e3af975669b3b23200adbd72d7feea');
  for (const file of reference.sourceFiles) {
    const content = new TextDecoder().decode(file.bytes);
    if (file.path.endsWith('.js')) assert.match(content, /^\/\/ SYNTHETIC REFERENCE FIXTURE/, file.path);
    else assert.match(JSON.parse(content).description, /^SYNTHETIC REFERENCE FIXTURE/, file.path);
  }
});

test('reference identity: candy-counter 1.0.0 (before) and 1.1.0 (after), consumer pinned to 1.0.0, digests reproducible', () => {
  const def = reference.definition;
  assert.equal(def.referenceId, 'candy-counter-synthetic');
  assert.deepEqual(def.packages.map((p) => [p.name, p.version, p.role]), [['candy-counter', '1.0.0', 'target_before'], ['candy-counter', '1.1.0', 'target_after']]);
  assert.deepEqual(def.consumer.dependencies, [{ name: 'candy-counter', version: '1.0.0' }]);
  for (const p of def.packages) {
    const files = p.files.map((f) => ({ path: f.path, sha256: sha256Hex(fs.readFileSync(path.join(REFERENCE_DIR, p.directory, f.path))) }));
    assert.equal(packageArtifactDigest(p.name, p.version, files), p.fixturePackageDigest);
    const bytes = p.files.map((f) => ({ path: f.path, bytes: new Uint8Array(fs.readFileSync(path.join(REFERENCE_DIR, p.directory, f.path))) }));
    assert.equal(canonicalDigest(targetArtifactManifest(def.referenceId, p.name, p.version, p.fixturePackageDigest, bytes)), p.artifactDigest);
    assert.deepEqual(p.files.map((f) => f.path), ['index.js', 'package.json']);
  }
  assert.notEqual(def.packages[0]!.artifactDigest, def.packages[1]!.artifactDigest);
  assert.equal(def.consumer.runEntry, 'run-scenario.js');
  // Fixed values: a change to any reference byte changes these and must be reviewed.
  // H-12 (2026-11-09) replaced: artifact 1.0.0 32edce1d… -> TargetArtifactManifest c1cc468e…, 1.1.0 aa4d3c9b… -> a0a52f9c…,
  // snapshot 44cefedf… -> ad6aa7f5… (package.json files and the reference entry point were added).
  assert.equal(def.packages[0]!.artifactDigest, 'sha256:c1cc468eb8eb9155f9e8f34ba64eff3e1b027d22162d57c387fd584e2b504e08');
  assert.equal(def.packages[1]!.artifactDigest, 'sha256:a0a52f9c57353859988124497518b57924cb59191b454494c1ec6b3de82bd746');
  assert.equal(def.packages[0]!.fixturePackageDigest, 'sha256:8407b140a331c0e4040f557d36384b802cf3d7a550b174b8bbd50df82d032379');
  assert.equal(def.packages[1]!.fixturePackageDigest, 'sha256:92eca79eb025726af2b362a52b066d053b02f1a11188da61dc2e7318c9853b62');
  assert.equal(reference.snapshotDigest, 'sha256:ad6aa7f511b342e777f8228ffe66e21766ed69808628a736371fa3a45e5ba91b');
});

test('bug scenario: inputs are bound by digest; expected observations are hand-derived for both versions', () => {
  const def = reference.definition;
  const req = requestJson();
  for (const s of def.scenarios) {
    const input = req.scenarioInputs.find((x: { scenarioId: string }) => x.scenarioId === s.scenarioId);
    assert.equal(scenarioInputDigest(input.items), s.inputDigest);
    assert.equal(input.items.length, s.itemCount);
  }
  const expected = Object.fromEntries(def.expectedObservations.map((e) => [`${e.scenarioId}@${e.dependencyVersion}`, e.values]));
  assert.deepEqual(expected['scenario-wrapper-only-candy@1.0.0'], { 'obs-threw': true, 'obs-count': 12, 'obs-status': 'error' });
  assert.deepEqual(expected['scenario-wrapper-only-candy@1.1.0'], { 'obs-threw': false, 'obs-count': 13, 'obs-status': 'ok' });
  assert.deepEqual(expected['scenario-plain-bag@1.0.0'], { 'obs-threw': false, 'obs-count': 7, 'obs-status': 'ok' });
  assert.deepEqual(expected['scenario-plain-bag@1.1.0'], { 'obs-threw': false, 'obs-count': 7, 'obs-status': 'ok' });
  // The scenario arithmetic the expectations rely on (data only; nothing is executed).
  const wrapperOnly = req.scenarioInputs[0].items as { candies?: string[] }[];
  const before = wrapperOnly.findIndex((i) => !Array.isArray(i.candies));
  assert.equal(wrapperOnly.slice(0, before).reduce((n, i) => n + i.candies!.length, 0), 12);
  assert.equal(wrapperOnly.reduce((n, i) => n + (Array.isArray(i.candies) ? i.candies.length : 1), 0), 13);
});

test('inventory: an extra, a missing or a modified reference file is rejected', (t) => {
  const extra = copyTree(t, REFERENCE_DIR);
  fs.writeFileSync(path.join(extra, 'consumer/extra.js'), '// extra\n');
  assert.deepEqual(codesOf(loadReferenceFromDirectory(extra, policy)), ['reference_inventory_mismatch']);
  const missing = copyTree(t, REFERENCE_DIR);
  fs.rmSync(path.join(missing, 'lib/candy-counter-1.1.0/index.js'));
  assert.deepEqual(codesOf(loadReferenceFromDirectory(missing, policy)), ['reference_inventory_mismatch']);
  const modified = copyTree(t, REFERENCE_DIR);
  fs.appendFileSync(path.join(modified, 'consumer/trick-or-treat-tally.js'), '\n');
  assert.deepEqual(codesOf(loadReferenceFromDirectory(modified, policy)), ['reference_digest_mismatch']);
  const noDefinition = copyTree(t, REFERENCE_DIR);
  fs.rmSync(path.join(noDefinition, 'reference.json'));
  assert.deepEqual(codesOf(loadReferenceFromDirectory(noDefinition, policy)), ['reference_invalid']);
});

test('reference.json is strict: provenance flags are fixed and listed paths cannot traverse', (t) => {
  const edit = (fn: (r: any) => void) => {
    const dir = copyTree(t, REFERENCE_DIR);
    const p = path.join(dir, 'reference.json');
    const r = JSON.parse(fs.readFileSync(p, 'utf8'));
    fn(r);
    fs.writeFileSync(p, JSON.stringify(r));
    return codesOf(loadReferenceFromDirectory(dir, policy));
  };
  assert.deepEqual(edit((r) => { r.provenance.isRealPackage = true; }), ['reference_invalid']);
  assert.deepEqual(edit((r) => { r.provenance.executed = true; }), ['reference_invalid']);
  assert.deepEqual(edit((r) => { r.synthetic = false; }), ['reference_invalid']);
  assert.deepEqual(edit((r) => { r.consumer.files[0].path = '../../outside.js'; }), ['reference_invalid']);
  assert.deepEqual(edit((r) => { r.consumer.directory = '/etc'; }), ['reference_invalid']);
  assert.deepEqual(edit((r) => { r.packages[0].artifactDigest = `sha256:${'e'.repeat(64)}`; }), ['reference_digest_mismatch']);
  assert.deepEqual(edit((r) => { r.unknown = 1; }), ['reference_invalid']);
});

test('input trees: symlinks (file, directory, root), special names and sensitive names are refused', (t) => {
  const fileLink = copyTree(t, REFERENCE_DIR);
  fs.symlinkSync(path.join(PACKAGE_ROOT, 'src/index.ts'), path.join(fileLink, 'consumer/link.js'));
  assert.deepEqual(codesOf(loadReferenceFromDirectory(fileLink, policy)), ['symlink_rejected']);
  const dirLink = copyTree(t, REFERENCE_DIR);
  fs.symlinkSync(os.tmpdir(), path.join(dirLink, 'lib/escape'));
  assert.deepEqual(codesOf(loadReferenceFromDirectory(dirLink, policy)), ['symlink_rejected']);
  const holder = tempDir(t);
  fs.symlinkSync(REFERENCE_DIR, path.join(holder, 'root-link'));
  assert.deepEqual(codesOf(loadReferenceFromDirectory(path.join(holder, 'root-link'), policy)), ['input_root_refused']);
  for (const name of ['.env.local', 'deploy.pem', 'node_modules']) {
    const dir = copyTree(t, REFERENCE_DIR);
    if (name === 'node_modules') fs.mkdirSync(path.join(dir, name));
    else fs.writeFileSync(path.join(dir, name), 'fictional\n');
    assert.deepEqual(codesOf(loadReferenceFromDirectory(dir, policy)), ['sensitive_path_in_input'], name);
  }
  const odd = copyTree(t, REFERENCE_DIR);
  fs.writeFileSync(path.join(odd, 'consumer/bad name.js'), '');
  assert.deepEqual(codesOf(loadReferenceFromDirectory(odd, policy)), ['unsafe_path']);
});

test('input roots: only the fixtures directory or the temporary directory; never the package, the repository or the filesystem root', () => {
  assert.equal(acceptInputRoot(FIXTURES_ROOT), fs.realpathSync(FIXTURES_ROOT));
  for (const root of [PACKAGE_ROOT, path.join(PACKAGE_ROOT, 'src'), path.resolve(PACKAGE_ROOT, '../verifier-core'), path.resolve(PACKAGE_ROOT, '../..'), os.tmpdir(), 'relative/dir', '/'])
    assert.throws(() => acceptInputRoot(root), (e: any) => e.failure?.code === 'input_root_refused', root);
});

test('relative path rules: traversal, absolute, backslash, empty and dot segments are unsafe', () => {
  for (const bad of ['../x', 'a/../b', '/abs', 'a\\b', 'a//b', './a', 'a/.', '', 'a/ b'])
    assert.equal(isSafeRelativePath(bad), false, bad);
  for (const good of ['a', 'src/phantom-tally.mjs', 'lib/candy-counter-1.0.0/index.js', 'scenarios/scenario-plain-bag.json'])
    assert.equal(isSafeRelativePath(good), true, good);
});

test('H-12: each package.json fixes "type": "module" and the declared identity; a missing or changed manifest is refused', (t) => {
  for (const p of [...reference.definition.packages.map((x) => x.directory), 'consumer']) {
    const pj = JSON.parse(fs.readFileSync(path.join(REFERENCE_DIR, p, 'package.json'), 'utf8'));
    assert.equal(pj.type, 'module', p);
    assert.equal(Object.hasOwn(pj, 'scripts'), false, p);
  }
  const edit = (rel: string, fn: (pj: any) => void, relist = true) => {
    const dir = copyTree(t, REFERENCE_DIR);
    const file = path.join(dir, rel);
    const pj = JSON.parse(fs.readFileSync(file, 'utf8'));
    fn(pj);
    fs.writeFileSync(file, JSON.stringify(pj));
    if (relist) {
      // Re-list the new SHA-256 so that only the package.json rule can fail.
      const refFile = path.join(dir, 'reference.json');
      const r = JSON.parse(fs.readFileSync(refFile, 'utf8'));
      const [d, name] = [rel.slice(0, rel.lastIndexOf('/')), 'package.json'];
      const owner = d === 'consumer' ? r.consumer : r.packages.find((x: any) => x.directory === d);
      owner.files.find((f: any) => f.path === name).sha256 = sha256Hex(fs.readFileSync(file));
      if (d !== 'consumer') owner.fixturePackageDigest = packageArtifactDigest(owner.name, owner.version, owner.files);
      fs.writeFileSync(refFile, JSON.stringify(r));
    }
    return codesOf(loadReferenceFromDirectory(dir, policy));
  };
  assert.deepEqual(edit('lib/candy-counter-1.0.0/package.json', (pj) => { pj.type = 'commonjs'; }), ['reference_invalid']);
  assert.deepEqual(edit('consumer/package.json', (pj) => { pj.version = '2.0.0'; }), ['reference_invalid']);
  assert.deepEqual(edit('consumer/package.json', (pj) => { pj.dependencies['candy-counter'] = '1.1.0'; }), ['reference_invalid']);
  // A package.json change without a new TargetArtifactManifest digest is refused (the pin no longer matches).
  assert.deepEqual(edit('lib/candy-counter-1.1.0/package.json', (pj) => { pj.description += ' changed'; }), ['reference_digest_mismatch']);
});
