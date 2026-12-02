// HD-0023 T1: Case Intake. Synthetic data only (the candy-counter synthetic reference fixture, read as bytes). This test
// reads files; it writes nothing and starts no process.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DETAILS, REASON_CODES } from '@phantom-repro/verifier-core';
import * as gen from '../../candidate-generator/src/index.ts';
import {
  CASE_INTAKE_LIMITS,
  CASE_INTAKE_REASONS,
  intakeCasePackage,
  isIssuedCaseIntake,
  type CaseIntakeReason,
  type CaseIntakeResult,
} from '../src/case-intake.ts';
import { buildDependencyTree } from '../src/candidate-dependency-tree.ts';
import { buildReferenceBundle, referenceAppSnapshotDigest } from '../src/candidate-runtime-bundle.ts';
import {
  CANARY,
  candyInput,
  candyIntake,
  editJsonFile,
  fileText,
  intake,
  putFile,
  repin,
  repositoryRoot,
  seal,
  sha256Hex,
  utf8,
  type CaseInput,
  type Json,
} from './fixtures/case-intake/candy-case.ts';
import { PUBLIC_FORMAT, PUBLIC_FORMAT_LABEL, publicFormatInput, putPublicFile, resealPublic } from './fixtures/case-intake/public-format-case.ts';
import { CASE_PART_PREFIXES } from '../src/case-intake.ts';

const GEN = path.join(repositoryRoot, 'packages/candidate-generator/fixtures');
const REQUEST = JSON.parse(fs.readFileSync(path.join(GEN, 'requests/candy-counter-phantom.request.json'), 'utf8')) as Json;
const REFERENCE = JSON.parse(fs.readFileSync(path.join(GEN, 'reference/candy-counter-synthetic/reference.json'), 'utf8')) as Json;

// Golden values of this intake rule (Case Digest v1 and the R0 / R1 bundles of the existing Stage 2A bundle rule).
const GOLDEN = Object.freeze({
  caseDigest: 'sha256:7d32b01b215caccfb7aa3f082d9562c9a90bb3217cd25ed0a75bdf5a80441ba0',
  referenceAppSnapshotDigest: 'sha256:9e3fc621886d5032a7601a605fcf7a8e43b8a432b32f25d3d3e0e4e4f07d1034',
  R0: 'sha256:a4e33732a3e7c5fdcccd4e2bef9f64760b20fa0f8bebf56aa7dd545e3cb94f4f',
  R1: 'sha256:00e9b4108fb85d91f21557f7f5dc6ac9164545f9c3c0c3bb4acab1487a787cab',
});

// A refusal: not ok, no intake, every error only {code, at[, rule]} from the closed vocabulary, nothing of the input.
function refused(r: CaseIntakeResult, ...codes: CaseIntakeReason[]): readonly { code: string; at: string; rule?: string }[] {
  assert.equal(r.ok, false, 'expected a refusal');
  if (r.ok) return [];
  assert.equal(Object.hasOwn(r, 'intake'), false);
  assert.ok(r.errors.length > 0);
  for (const e of r.errors) {
    assert.ok(Object.keys(e).every((k) => k === 'code' || k === 'at' || k === 'rule'), JSON.stringify(e));
    assert.ok((CASE_INTAKE_REASONS as readonly string[]).includes(e.code), e.code);
    assert.match(e.at, /^(\/[A-Za-z0-9]+)*$/);
    if (e.rule !== undefined) assert.match(e.rule, /^[a-z0-9_]{1,64}$/);
  }
  const text = JSON.stringify(r.errors);
  assert.ok(!text.includes(CANARY) && !text.includes('canary'), 'an input value leaked into an error');
  for (const code of codes) assert.ok(r.errors.some((e) => e.code === code), `${code} not in ${text}`);
  assert.ok(Object.isFrozen(r.errors) && r.errors.every((e) => Object.isFrozen(e)));
  return r.errors;
}

const edit = (f: (c: CaseInput) => void): CaseIntakeResult => {
  const c = candyInput();
  f(c);
  return intake(c);
};
const editContract = (f: (k: Json) => void) => edit((c) => { f(c.manifest.reproContract); c.manifest.reproContract = seal(c.manifest.reproContract); });
const editChangeSet = (f: (k: Json) => void) => edit((c) => { f(c.manifest.changeSet); c.manifest.changeSet = seal(c.manifest.changeSet); });

// --- normal path ---------------------------------------------------------------------------------------------------

test('T1 intake: the existing candy-counter fixture is taken in; every existing digest is reproduced', () => {
  const r = intake();
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
  const i = r.intake;
  assert.equal(i.format, 'phantom-repro/case-intake/v1');
  assert.equal(i.caseId, 'candy-counter');
  assert.equal(i.profile, 'node-local-process/v1');
  assert.equal(i.executionPermission, 'NOT_GRANTED');
  // TargetArtifactManifest digests of reference.json (H-12) and of the ChangeSet sides.
  const [before, after] = REFERENCE.packages as Json[];
  assert.equal(i.dependencies.before.targetArtifactDigest, before!.artifactDigest);
  assert.equal(i.dependencies.after.targetArtifactDigest, after!.artifactDigest);
  assert.equal(i.dependencies.before.fixturePackageDigest, before!.fixturePackageDigest);
  assert.equal(i.dependencies.after.fixturePackageDigest, after!.fixturePackageDigest);
  assert.equal(i.changeSet.beforeArtifactDigest, i.dependencies.before.targetArtifactDigest);
  assert.equal(i.changeSet.afterArtifactDigest, i.dependencies.after.targetArtifactDigest);
  // The sealed Task A artifacts of the generation request, unchanged.
  assert.equal(i.reproContractDigest, REQUEST.reproContract.digest);
  assert.equal(i.changeSetDigest, REQUEST.changeSet.digest);
  // Scenario input digests of the reference bug scenarios, in contract order.
  assert.deepEqual(i.scenarios.map((s) => s.scenarioId), ['scenario-wrapper-only-candy', 'scenario-plain-bag']);
  for (const s of i.scenarios) assert.equal(s.inputDigest, (REFERENCE.bugScenario.scenarios as Json[]).find((x) => x.scenarioId === s.scenarioId)!.inputDigest);
  // Source recorded as declared; nothing claims a verified licence or repository.
  assert.deepEqual(i.source.assurance, { repository: 'NOT_APPLICABLE', license: 'DECLARED_NOT_VERIFIED' });
  assert.equal(i.caseDigest, GOLDEN.caseDigest);
  assert.equal(i.referenceApp.snapshotDigest, GOLDEN.referenceAppSnapshotDigest);
  assert.equal(i.references.R0.bundleDigest, GOLDEN.R0);
  assert.equal(i.references.R1.bundleDigest, GOLDEN.R1);
  assert.ok(isIssuedCaseIntake(i));
});

test('T1 intake: R0 / R1 equal the bundles of the existing Stage 2A path built from the Generator-loaded reference', () => {
  const policy = gen.loadStaticPolicyFromFixtures();
  assert.ok(policy.ok);
  const ref = gen.loadReferenceFromDirectory(path.join(GEN, 'reference/candy-counter-synthetic'), policy.value);
  assert.ok(ref.ok, JSON.stringify(!ref.ok && ref.failures));
  const def = ref.value.definition;
  // The handoff's rules (candidate-handoff.ts): consumer directory files, fixture package trees, run entry.
  const consumerDir = `${def.consumer.directory}/`;
  const appFiles = ref.value.files.filter((f) => f.path.startsWith(consumerDir)).map((f) => ({ path: f.path.slice(consumerDir.length), bytes: f.bytes }));
  const snapshot = referenceAppSnapshotDigest(def.referenceId, appFiles);
  const i = candyIntake();
  assert.equal(i.referenceApp.snapshotDigest, snapshot);
  assert.equal(i.referenceApp.entry, def.consumer.runEntry);
  for (const [cell, pkg] of [['R0', def.packages[0]!], ['R1', def.packages[1]!]] as const) {
    const files = pkg.files.map((f) => ({ path: f.path, bytes: ref.value.files.find((x) => x.path === `${pkg.directory}/${f.path}`)!.bytes, executable: false }));
    const tree = buildDependencyTree({ packageName: pkg.name, packageVersion: pkg.version, source: { kind: 'synthetic_fixture', referenceId: def.referenceId, fixturePackageDigest: pkg.fixturePackageDigest }, files });
    assert.ok(tree.ok);
    const b = buildReferenceBundle({ cell, referenceApp: { snapshotDigest: snapshot!, files: appFiles, dependencyNames: ['candy-counter'] }, dependency: { manifest: tree.manifest, files },
      expected: { name: pkg.name, version: pkg.version, targetArtifactDigest: tree.targetArtifactDigest }, candidateExclusions: [] }, def.referenceId);
    assert.ok(b.ok);
    assert.equal(i.references[cell].bundleDigest, b.bundleDigest, cell);
    assert.deepEqual(i.references[cell].bundle, b.bundle);
  }
});

test('T1 intake: deterministic. File and listing order do not matter; equal inputs give equal results', () => {
  const a = candyIntake();
  const c = candyInput();
  c.files.reverse();
  c.manifest.application.files.reverse();
  c.manifest.dependencies.before.files.reverse();
  c.manifest.dependencies.after.files.reverse();
  // Key order of the manifest records does not matter either.
  c.manifest = Object.fromEntries(Object.entries(c.manifest).reverse());
  const b = candyIntake(c);
  assert.equal(b.caseDigest, a.caseDigest);
  assert.equal(b.references.R0.bundleDigest, a.references.R0.bundleDigest);
  assert.deepEqual(b, a);
  assert.notEqual(b, a, 'a fresh object per intake');
  // Same refusal for the same bad input.
  const bad = () => edit((x) => { x.manifest.caseId = 'Bad Id'; x.manifest.profile = 'node-local-process/v2'; });
  assert.deepEqual(refused(bad()), refused(bad()));
});

test('T1 intake: the result is frozen, carries no function and does not share the caller buffers', () => {
  const c = candyInput();
  const i = candyIntake(c);
  const walk = (v: unknown, at: string): void => {
    assert.notEqual(typeof v, 'function', at);
    if (typeof v !== 'object' || v === null || ArrayBuffer.isView(v)) return;
    assert.ok(Object.isFrozen(v), at);
    for (const [k, x] of Object.entries(v)) walk(x, `${at}/${k}`);
  };
  walk(i, '');
  const before = i.caseDigest;
  for (const f of c.files) f.bytes.fill(0);
  c.manifest.caseId = 'changed';
  const app = i.referenceApp.files.find((f) => f.path === 'package.json')!;
  assert.equal(sha256Hex(app.bytes), (c.manifest.application.files as Json[]).find((f) => f.path === 'package.json')!.sha256);
  assert.equal(i.caseDigest, before);
  assert.equal(i.caseId, 'candy-counter');
});

test('T1 intake: a different case gives a different Case Digest (every bound input counts)', () => {
  const base = candyIntake().caseDigest;
  const digests = new Set([base]);
  const variants: ((c: CaseInput) => void)[] = [
    (c) => { c.manifest.caseId = 'candy-counter-2'; },
    (c) => { c.manifest.source.license.spdx = 'MIT'; },
    (c) => { putFile(c, 'application/extra.js', utf8('export const x = 1;\n')); },
  ];
  for (const v of variants) {
    const c = candyInput();
    v(c);
    const d = candyIntake(c).caseDigest;
    assert.ok(!digests.has(d));
    digests.add(d);
  }
});

// --- structure, profile and source ---------------------------------------------------------------------------------

test('T1 intake negative: the manifest must be JSON data (no function, accessor, class, cycle, NaN, -0, sparse array)', () => {
  const cases: ((m: Json) => void)[] = [
    (m) => { m.source.license.spdx = () => CANARY; },
    (m) => { Object.defineProperty(m, 'caseId', { get: () => CANARY, enumerable: true }); },
    (m) => { m.scenarios[0].items = new Map([[CANARY, 1]]); },
    (m) => { m.application.self = m; },
    (m) => { m.scenarios[0].items[0].weight = Number.NaN; },
    (m) => { m.scenarios[0].items[0].weight = -0; },
    (m) => { m.scenarios[0].items = [1, , 3]; },
    (m) => { m.scenarios[0].items[0].weight = 10n; },
    (m) => { m.scenarios[0].items[0][Symbol('x')] = 1; },
  ];
  for (const f of cases) {
    const c = candyInput();
    f(c.manifest);
    refused(intake(c), 'manifest_not_data');
  }
  refused(intakeCasePackage({ manifest: null, files: [] }), 'field_type_invalid');
  refused(intakeCasePackage(null as never), 'field_type_invalid');
  refused(intakeCasePackage({ manifest: [], files: [] }), 'field_type_invalid');
  // Deep nesting and huge strings are refused before they are walked further.
  let deep: Json = {};
  const root = deep;
  for (let n = 0; n < CASE_INTAKE_LIMITS.maxJsonDepth + 2; n += 1) { deep.x = {}; deep = deep.x; }
  refused(edit((c) => { c.manifest.scenarios[0].items[0].deep = root; }), 'manifest_not_data');
  refused(edit((c) => { c.manifest.reproContract.limitations = ['x'.repeat(CASE_INTAKE_LIMITS.maxJsonStringChars + 1)]; }), 'manifest_not_data');
});

test('T1 intake negative: missing, extra and wrongly typed fields; unsupported format, case id and profile', () => {
  refused(edit((c) => { delete c.manifest.profile; }), 'field_missing');
  refused(edit((c) => { c.manifest[CANARY] = 1; }), 'field_not_allowed');
  refused(edit((c) => { c.manifest.application[CANARY] = true; }), 'field_not_allowed');
  refused(edit((c) => { c.manifest.dependencies.before.files[0][CANARY] = 1; }), 'field_not_allowed');
  refused(edit((c) => { c.manifest.application = [CANARY]; }), 'field_type_invalid');
  refused(edit((c) => { c.manifest.format = `${CANARY}/v1`; }), 'format_unsupported');
  refused(edit((c) => { c.manifest.format = 'phantom-repro/case-package/v4'; }), 'format_unsupported');
  // HD-0025: v3 exists only for a real OSS case with an authored harness; a v1 package relabelled v3 is refused.
  refused(edit((c) => { c.manifest.format = 'phantom-repro/case-package/v3'; }), 'case_shape_unsupported', 'field_missing', 'field_not_allowed');
  // HD-0024: v2 exists only for an offline public case; a synthetic v1 package relabelled v2 is refused, never read as v1.
  refused(edit((c) => { c.manifest.format = 'phantom-repro/case-package/v2'; }), 'source_kind_unsupported');
  for (const id of ['', 'Candy', '-candy', 'candy_counter', 'c'.repeat(65), `${CANARY}`, 'candy/../x'])
    refused(edit((c) => { c.manifest.caseId = id; }), 'case_id_invalid');
  assert.ok(edit((c) => { c.manifest.caseId = 'c'.repeat(64); }).ok, 'boundary: 64 characters');
  for (const p of ['node-local-process/v2', 'node-local-process', 'python-local/v1', '', 1, null])
    refused(edit((c) => { c.manifest.profile = p; }), 'profile_unsupported');
});

test('T1 intake negative: public source and licence information are checked and never claimed as verified', () => {
  const pub = (c: CaseInput) => {
    c.manifest.source = { kind: 'public_repository', synthetic: false, referenceId: 'candy-counter-synthetic', license: { spdx: 'MIT', file: 'LICENSE' },
      repository: { url: 'https://github.com/example-org/candy-counter', commit: 'a'.repeat(40) } };
    c.files.push({ path: 'source/LICENSE', bytes: utf8('MIT License (synthetic test text)\n') });
  };
  // A well-formed public source passes every source check; the Runner has no public dependency source identity
  // (only synthetic_fixture, registry materialization is denied), so the intake stops there.
  assert.deepEqual(refused(edit(pub), 'dependency_source_identity_unsupported').map((e) => e.code), ['dependency_source_identity_unsupported']);
  for (const url of ['http://github.com/a/b', `https://${CANARY}:x@github.com/a/b`, 'https://github.com/a/b?x=1', 'https://github.com/a/b#x', 'https://github.com:8443/a/b', 'https://github.com', 'https://localhost/a', 'ftp://github.com/a/b', 'https://github.com/a/../b'])
    refused(edit((c) => { pub(c); c.manifest.source.repository.url = url; }), 'source_repository_url_invalid');
  refused(edit((c) => { pub(c); c.manifest.source.repository.commit = 'main'; }), 'source_commit_invalid');
  refused(edit((c) => { pub(c); delete c.manifest.source.repository; }), 'source_repository_required');
  refused(edit((c) => { pub(c); delete c.manifest.source.license.file; c.files.pop(); }), 'license_file_required');
  refused(edit((c) => { pub(c); c.files.pop(); }), 'license_file_missing');
  refused(edit((c) => { pub(c); c.manifest.source.license.file = '../LICENSE'; }), 'path_traversal');
  refused(edit((c) => { pub(c); c.manifest.source.synthetic = true; }), 'source_synthetic_flag_mismatch');
  for (const spdx of ['GPL-3.0-only', 'UNLICENSED', 'mit', '', CANARY])
    refused(edit((c) => { c.manifest.source.license.spdx = spdx; }), 'license_not_allowed');
  refused(edit((c) => { c.manifest.source.kind = 'private_upload'; }), 'source_kind_unsupported');
  refused(edit((c) => { c.manifest.source.synthetic = false; }), 'source_synthetic_flag_mismatch');
  refused(edit((c) => { c.manifest.source.repository = { url: 'https://github.com/a/b', commit: 'a'.repeat(40) }; }), 'source_repository_not_allowed');
  refused(edit((c) => { c.manifest.source.referenceId = 'Bad Ref'; }), 'reference_id_invalid');
});

// --- paths, inventory, digests and limits --------------------------------------------------------------------------

test('T1 intake negative: invalid, absolute and traversing paths; node_modules and native add-ons', () => {
  const bad: [string, CaseIntakeReason][] = [
    [`/${CANARY}/x.js`, 'path_absolute'],
    ['C:/x.js', 'path_absolute'],
    [`../${CANARY}.js`, 'path_traversal'],
    ['src/../../x.js', 'path_traversal'],
    ['./x.js', 'path_traversal'],
    ['src//x.js', 'path_invalid'],
    ['src/x.js/', 'path_invalid'],
    ['src\\x.js', 'path_invalid'],
    ['x\u0000.js', 'path_invalid'],
    ['x\n.js', 'path_invalid'],
    ['', 'path_invalid'],
    ['a'.repeat(CASE_INTAKE_LIMITS.maxPathLength + 1), 'path_invalid'],
    [Array.from({ length: CASE_INTAKE_LIMITS.maxPathDepth + 1 }, () => 'd').join('/'), 'path_invalid'],
    ['\ud800.js', 'path_invalid'],
    ['node_modules/candy-counter/index.js', 'node_modules_not_allowed'],
    ['lib/Node_Modules/x.js', 'node_modules_not_allowed'],
    ['build/addon.node', 'native_addon_not_supported'],
    ['binding.gyp', 'native_addon_not_supported'],
  ];
  for (const [p, code] of bad) {
    // In the manifest listing ...
    refused(edit((c) => { c.manifest.application.files.push({ path: p, sha256: '0'.repeat(64), size: 0 }); }), code);
    // ... and in the supplied files (the part-relative path, under the same rule).
    refused(edit((c) => { c.files.push({ path: `application/${p}`, bytes: new Uint8Array() }); }), code);
  }
  refused(edit((c) => { c.files.push({ path: '/etc/passwd', bytes: new Uint8Array() }); }), 'path_absolute');
  refused(edit((c) => { c.files.push({ path: 'C:/x.js', bytes: new Uint8Array() }); }), 'path_absolute');
  refused(edit((c) => { c.files.push({ path: `elsewhere/${CANARY}.js`, bytes: new Uint8Array() }); }), 'path_part_unknown');
  refused(edit((c) => { c.files.push({ path: 'application/', bytes: new Uint8Array() }); }), 'path_invalid');
  // Boundaries: the longest and deepest allowed path is accepted.
  const longest = `${'a'.repeat(CASE_INTAKE_LIMITS.maxPathLength - 3)}.js`;
  const deepest = `${Array.from({ length: CASE_INTAKE_LIMITS.maxPathDepth - 1 }, () => 'd').join('/')}/x.js`;
  for (const p of [longest, deepest]) assert.ok(edit((c) => putFile(c, `application/${p}`, utf8('export {};\n'))).ok, p);
});

test('T1 intake negative: duplicate and case-colliding paths, in the listing and in the supplied files', () => {
  refused(edit((c) => { c.manifest.application.files.push({ ...c.manifest.application.files[0] }); }), 'path_duplicate');
  refused(edit((c) => { c.manifest.application.files.push({ ...c.manifest.application.files[0], path: 'PACKAGE.json' }); }), 'path_case_collision');
  refused(edit((c) => { c.files.push({ ...c.files[0]! }); }), 'path_duplicate');
  refused(edit((c) => { c.files.push({ path: c.files[0]!.path.toUpperCase().replace('APPLICATION/', 'application/'), bytes: c.files[0]!.bytes }); }), 'path_case_collision');
});

test('T1 intake negative: SHA-256, size and inventory mismatches (tampered, missing and undeclared files)', () => {
  // Tampered bytes, listing unchanged.
  const replaceBytes = (c: CaseInput, full: string, f: (b: Uint8Array) => Uint8Array) => {
    const k = c.files.findIndex((x) => x.path === full);
    c.files[k] = { path: full, bytes: f(new Uint8Array(c.files[k]!.bytes)) };
  };
  refused(edit((c) => replaceBytes(c, 'application/run-scenario.js', (b) => { b[0] = b[0]! ^ 1; return b; })), 'file_sha256_mismatch');
  refused(edit((c) => replaceBytes(c, 'dependencies/after/index.js', () => utf8(CANARY))), 'file_size_mismatch');
  refused(edit((c) => { c.manifest.dependencies.before.files[0].sha256 = 'f'.repeat(64); }), 'file_sha256_mismatch');
  refused(edit((c) => { c.manifest.application.files[0].size += 1; }), 'file_size_mismatch');
  for (const sha of ['F'.repeat(64), 'a'.repeat(63), `sha256:${'a'.repeat(64)}`, CANARY, 1])
    refused(edit((c) => { c.manifest.application.files[0].sha256 = sha; }), 'digest_format_invalid');
  for (const size of [-1, 1.5, '12', null]) refused(edit((c) => { c.manifest.application.files[0].size = size; }), 'size_invalid');
  refused(edit((c) => { c.files = c.files.filter((f) => f.path !== 'dependencies/after/index.js'); }), 'file_missing');
  refused(edit((c) => { c.files.push({ path: `application/${CANARY}.js`, bytes: utf8(CANARY) }); }), 'file_not_declared');
  refused(edit((c) => { c.files.push({ path: 'source/NOTICE', bytes: utf8(CANARY) }); }), 'file_not_declared');
  refused(edit((c) => { c.files[0] = { path: c.files[0]!.path, bytes: [1, 2, 3] as never }; }), 'field_type_invalid');
  refused(edit((c) => { c.files[0] = { ...c.files[0]!, extra: CANARY } as never; }), 'field_type_invalid');
  refused(edit((c) => { c.files = {} as never; }), 'field_type_invalid');
  refused(edit((c) => { c.manifest.application.files = []; }), 'field_type_invalid');
  refused(edit((c) => { c.manifest.dependencies.before.fixturePackageDigest = 'sha256:abc'; }), 'digest_format_invalid');
});

test('T1 intake limits: file count, file size and total size at the limit and one above', () => {
  const extra = (n: number) => (c: CaseInput) => { for (let k = 0; k < n; k += 1) putFile(c, `application/extra/f${k}.js`, utf8(`export const v${k} = ${k};\n`)); };
  const appCount = candyInput().manifest.application.files.length;
  assert.ok(edit(extra(CASE_INTAKE_LIMITS.maxFilesPerPart - appCount)).ok, 'exactly maxFilesPerPart application files');
  refused(edit(extra(CASE_INTAKE_LIMITS.maxFilesPerPart - appCount + 1)), 'too_many_files');
  refused(edit((c) => { for (let k = 0; k <= CASE_INTAKE_LIMITS.maxFiles; k += 1) c.files.push({ path: `application/u${k}.js`, bytes: new Uint8Array() }); }), 'too_many_files');
  const big = (n: number) => (c: CaseInput) => putFile(c, 'application/big.bin', new Uint8Array(n).fill(0x61));
  assert.ok(edit(big(CASE_INTAKE_LIMITS.maxFileBytes)).ok, 'exactly maxFileBytes');
  refused(edit(big(CASE_INTAKE_LIMITS.maxFileBytes + 1)), 'file_too_large');
  refused(edit((c) => { c.files.push({ path: 'application/big.bin', bytes: new Uint8Array(CASE_INTAKE_LIMITS.maxFileBytes + 1) }); }), 'file_too_large');
  const n = Math.floor(CASE_INTAKE_LIMITS.maxTotalBytes / CASE_INTAKE_LIMITS.maxFileBytes) + 1;
  refused(edit((c) => { for (let k = 0; k < n; k += 1) c.files.push({ path: `application/t${k}.bin`, bytes: new Uint8Array(CASE_INTAKE_LIMITS.maxFileBytes) }); }), 'total_size_exceeded');
  // Scenarios: the limit, one above, and none.
  const scen = (count: number) => (c: CaseInput) => {
    const s0 = c.manifest.scenarios[0];
    const k0 = c.manifest.reproContract.scenarios[0];
    c.manifest.scenarios = Array.from({ length: count }, (_, i) => ({ ...s0, scenarioId: `scenario-${i}` }));
    c.manifest.reproContract.scenarios = Array.from({ length: count }, (_, i) => ({ ...k0, scenarioId: `scenario-${i}` }));
    c.manifest.reproContract.controls = c.manifest.reproContract.controls.map((x: Json) => ({ ...x, scenarioId: 'scenario-0' }));
    c.manifest.reproContract = seal(c.manifest.reproContract);
  };
  assert.ok(edit(scen(CASE_INTAKE_LIMITS.maxScenarios)).ok, 'exactly maxScenarios');
  refused(edit(scen(CASE_INTAKE_LIMITS.maxScenarios + 1)), 'too_many_scenarios');
  refused(edit((c) => { c.manifest.scenarios = []; }), 'field_type_invalid');
});

// --- package.json and execution form -------------------------------------------------------------------------------

test('T1 intake negative: application package.json, run entry and dependency declaration', () => {
  const app = (f: (j: Json) => void) => edit((c) => editJsonFile(c, 'application/package.json', f));
  refused(app((j) => { j.type = 'commonjs'; }), 'module_type_not_supported');
  refused(app((j) => { delete j.type; }), 'module_type_not_supported');
  for (const s of ['preinstall', 'install', 'postinstall', 'prepare']) refused(app((j) => { j.scripts = { [s]: `curl ${CANARY}` }; }), 'lifecycle_script_not_allowed');
  assert.ok(app((j) => { j.scripts = { test: 'not run by the Runner' }; }).ok, 'a non-lifecycle script is data');
  refused(app((j) => { j.gypfile = true; }), 'native_addon_not_supported');
  for (const spec of ['^1.0.0', '~1.0.0', '1.x', 'latest', '*', 'file:../x', 'git+https://github.com/a/b', 'https://example.com/x.tgz', 'npm:other@1.0.0', '1.0.0-beta.1'])
    refused(app((j) => { j.dependencies['candy-counter'] = spec; }), 'dependency_spec_not_pinned');
  refused(app((j) => { j.dependencies['candy-counter'] = '1.1.0'; }), 'dependency_set_mismatch');
  refused(app((j) => { j.dependencies[CANARY] = '1.0.0'; }), 'dependency_set_mismatch');
  refused(app((j) => { j.dependencies = {}; }), 'dependency_set_mismatch');
  refused(app((j) => { j.peerDependencies = { other: '1.0.0' }; }), 'dependency_set_mismatch');
  refused(app((j) => { j.optionalDependencies = { other: '1.0.0' }; }), 'dependency_set_mismatch');
  refused(app((j) => { j.name = CANARY; }), 'package_identity_mismatch');
  refused(app((j) => { j.version = '^1.0.0'; }), 'package_identity_mismatch');
  refused(edit((c) => putFile(c, 'application/package.json', utf8(`{"name": "${CANARY}",`))), 'package_json_invalid');
  refused(edit((c) => putFile(c, 'application/package.json', utf8('[]'))), 'package_json_invalid');
  refused(edit((c) => putFile(c, 'application/package.json', new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]))), 'package_json_invalid');
  refused(edit((c) => putFile(c, 'application/package.json', new Uint8Array([0x7b, 0xff, 0x7d]))), 'package_json_invalid');
  refused(edit((c) => putFile(c, 'application/package.json', undefined)), 'package_json_missing');
  // Run entry: the fixed Node invocation only (candidate-invocation.ts entry rule), and a listed file.
  for (const entry of ['run.sh', 'run.ts', '../run-scenario.js', '/run-scenario.js', 'Run-Scenario.js', 'bin/run', CANARY, 'node_modules/x.js'])
    refused(edit((c) => { c.manifest.application.runEntry = entry; }), 'run_entry_not_allowed');
  refused(edit((c) => { c.manifest.application.runEntry = 'missing-entry.js'; }), 'run_entry_missing');
});

test('T1 intake negative: target dependency sides (identity, transitive dependencies, scripts, no real change)', () => {
  refused(edit((c) => { c.manifest.dependencies.after.name = 'other-counter'; }), 'dependency_name_mismatch');
  refused(edit((c) => { c.manifest.dependencies.before.name = 'Candy'; }), 'dependency_name_invalid');
  for (const v of ['1.0', '^1.1.0', '1.1.0-rc.1', '01.1.0', CANARY]) refused(edit((c) => { c.manifest.dependencies.after.version = v; }), 'dependency_version_invalid');
  refused(edit((c) => { c.manifest.dependencies.after.version = '1.0.0'; }), 'dependency_versions_identical');
  const dep = (side: 'before' | 'after', f: (j: Json) => void) => edit((c) => editJsonFile(c, `dependencies/${side}/package.json`, f));
  refused(dep('after', (j) => { j.version = '9.9.9'; }), 'package_identity_mismatch');
  refused(dep('before', (j) => { j.name = CANARY; }), 'package_identity_mismatch');
  refused(dep('after', (j) => { j.dependencies = { 'left-pad': '1.3.0' }; }), 'transitive_dependency_not_supported');
  refused(dep('before', (j) => { j.peerDependencies = { other: '1.0.0' }; }), 'transitive_dependency_not_supported');
  refused(dep('after', (j) => { j.bundleDependencies = ['x']; }), 'transitive_dependency_not_supported');
  refused(dep('after', (j) => { j.scripts = { postinstall: CANARY }; }), 'lifecycle_script_not_allowed');
  assert.ok(edit((c) => { editJsonFile(c, 'dependencies/after/package.json', (j) => { j.dependencies = {}; }); repin(c); }).ok, 'an empty dependency list is no dependency');
  refused(edit((c) => putFile(c, 'dependencies/after/package.json', undefined)), 'package_json_missing');
  refused(edit((c) => putFile(c, 'dependencies/after/lib/binding.node', new Uint8Array(4))), 'native_addon_not_supported');
  refused(edit((c) => { c.manifest.dependencies.after.fixturePackageDigest = c.manifest.dependencies.before.fixturePackageDigest; }), 'fixture_package_digest_mismatch');
  // The after side differs from the before side only in its version label: no change.
  const noChange = edit((c) => {
    for (const f of [...c.manifest.dependencies.after.files]) putFile(c, `dependencies/after/${f.path}`, undefined);
    for (const f of c.manifest.dependencies.before.files) {
      const text = fileText(c, `dependencies/before/${f.path}`);
      putFile(c, `dependencies/after/${f.path}`, utf8(f.path === 'package.json' ? text.replace('"1.0.0"', '"1.1.0"') : text));
    }
  });
  refused(noChange, 'dependency_change_without_difference');
  // A package.json-only change in a field other than the version is a change (it can change module resolution).
  const exportsChange = edit((c) => {
    for (const f of [...c.manifest.dependencies.after.files]) putFile(c, `dependencies/after/${f.path}`, undefined);
    for (const f of c.manifest.dependencies.before.files) {
      const text = fileText(c, `dependencies/before/${f.path}`);
      putFile(c, `dependencies/after/${f.path}`, utf8(f.path === 'package.json' ? text.replace('"1.0.0"', '"1.1.0"').replace('"./index.js"', '{".": "./index.js"}') : text));
    }
    repin(c);
  });
  assert.ok(exportsChange.ok, 'an exports change is a difference');
});

// --- ChangeSet, Repro Contract and scenarios -----------------------------------------------------------------------

test('T1 intake negative: the ChangeSet must be valid, sealed and exactly the package change', () => {
  refused(edit((c) => { c.manifest.changeSet.afterVersion = '1.2.0'; }), 'change_set_invalid');
  refused(editChangeSet((k) => { k.afterVersion = '1.2.0'; }), 'change_set_version_mismatch');
  refused(editChangeSet((k) => { k.beforeVersion = '0.9.0'; }), 'change_set_version_mismatch');
  refused(editChangeSet((k) => { k.targetDependency = { name: 'other-counter' }; }), 'change_set_target_mismatch');
  refused(editChangeSet((k) => { k.afterArtifactDigest = `sha256:${'1'.repeat(64)}`; }), 'change_set_digest_mismatch');
  refused(editChangeSet((k) => { k.beforeArtifactDigest = `sha256:${'2'.repeat(64)}`; }), 'change_set_digest_mismatch');
  refused(editChangeSet((k) => { k.applicationScope = ['lib']; }), 'change_set_scope_not_supported');
  refused(editChangeSet((k) => { k.applicationScope = ['node_modules/candy-counter', 'node_modules/other']; }), 'change_set_scope_not_supported');
  refused(editChangeSet((k) => { k.patchDigest = `sha256:${'3'.repeat(64)}`; }), 'change_set_patch_not_supported');
  const same = refused(editChangeSet((k) => { k.afterArtifactDigest = k.beforeArtifactDigest; }), 'change_set_invalid');
  assert.ok(same.some((e) => e.rule === 'change_set_without_difference'));
  refused(editChangeSet((k) => { k.derivationRule = 'independent_p1'; }), 'change_set_invalid');
  refused(editChangeSet((k) => { k.expectedP1 = CANARY; }), 'change_set_invalid');
});

test('T1 intake negative: the Repro Contract must be valid, sealed and consistent with the package', () => {
  refused(edit((c) => { c.manifest.reproContract.contractVersion = '9.9.9'; }), 'repro_contract_invalid');
  refused(edit((c) => { c.manifest.reproContract = { artifactType: 'ReproContract', note: CANARY }; }), 'repro_contract_invalid');
  refused(editContract((k) => { k.targetDependencies[0].version = '1.1.0'; }), 'contract_pin_mismatch');
  refused(editContract((k) => { k.targetDependencies[0].artifactDigest = `sha256:${'4'.repeat(64)}`; }), 'contract_pin_mismatch');
  refused(editContract((k) => { k.targetDependencies.push({ name: 'other', version: '1.0.0', artifactDigest: `sha256:${'5'.repeat(64)}` }); }), 'contract_pin_mismatch');
  refused(editContract((k) => { k.observables[0].extractorId = 'custom-extractor/v1'; }), 'extractor_not_supported');
  refused(editContract((k) => { k.engagementObservations[0].methodId = 'method-synthetic-fixture'; }), 'engagement_method_not_supported');
  // Missing engagement or observation definitions: the Task A contract lint refuses them first (its rule is passed on).
  const rules = (r: CaseIntakeResult) => refused(r, 'repro_contract_invalid').map((e) => e.rule);
  assert.ok(rules(editContract((k) => { k.engagementObservations[0].required = false; })).includes('engagement_declaration_missing'));
  assert.ok(rules(editContract((k) => { k.observables = []; })).includes('no_required_observable'));
  assert.ok(rules(editContract((k) => { for (const o of k.observables) o.required = false; })).includes('no_required_observable'));
  assert.ok(rules(editContract((k) => { k.engagementObservations = []; })).length > 0);
  // A Verifier rule name is passed on, never a value.
  const issue = refused(editContract((k) => { k.scenarios[0].trials.P1 = 2; }), 'repro_contract_invalid');
  assert.ok(issue.some((e) => e.rule === 'trials_below_minimum' && e.at.startsWith('/reproContract/scenarios/0/trials')));
});

test('T1 intake negative: scenarios must match the contract and their declared input digests', () => {
  refused(edit((c) => { c.manifest.scenarios.pop(); }), 'contract_scenario_mismatch');
  refused(edit((c) => { c.manifest.scenarios.push({ ...c.manifest.scenarios[0], scenarioId: 'scenario-extra' }); }), 'contract_scenario_mismatch');
  refused(edit((c) => { c.manifest.scenarios.push({ ...c.manifest.scenarios[0] }); }), 'scenario_duplicate');
  refused(edit((c) => { c.manifest.scenarios[0].items[0].wrapper = CANARY; }), 'scenario_input_digest_mismatch');
  refused(edit((c) => { c.manifest.scenarios[0].inputDigest = `sha256:${'6'.repeat(64)}`; }), 'scenario_input_digest_mismatch');
  refused(edit((c) => { c.manifest.scenarios[0].inputDigest = CANARY; }), 'digest_format_invalid');
  refused(edit((c) => { c.manifest.scenarios[0].items = { [CANARY]: 1 }; }), 'scenario_input_invalid');
  refused(edit((c) => { c.manifest.scenarios[0].items = [CANARY]; }), 'scenario_input_invalid');
  refused(edit((c) => { c.manifest.scenarios[0].items = [{ weight: 1.5 }]; }), 'scenario_input_invalid');
  refused(edit((c) => { c.manifest.scenarios[0].items = Array.from({ length: 257 }, () => ({})); }), 'scenario_input_invalid');
  for (const id of ['Scenario', '', 'scenario one', CANARY]) refused(edit((c) => { c.manifest.scenarios[0].scenarioId = id; }), 'scenario_id_invalid');
  refused(edit((c) => { delete c.manifest.scenarios[0].inputDigest; }), 'field_missing');
});

// --- vocabulary and safety -----------------------------------------------------------------------------------------

test('T1 intake: the reason vocabulary is closed, frozen, unique and disjoint from Task A reason codes', () => {
  assert.ok(Object.isFrozen(CASE_INTAKE_REASONS) && Object.isFrozen(CASE_INTAKE_LIMITS));
  assert.equal(new Set(CASE_INTAKE_REASONS).size, CASE_INTAKE_REASONS.length);
  const taskA = new Set<string>([...REASON_CODES, ...DETAILS]);
  for (const code of CASE_INTAKE_REASONS) {
    assert.match(code, /^[a-z0-9_]+$/);
    assert.ok(!taskA.has(code), code);
  }
});

test('T1 intake: an intake look-alike is not an issued intake', () => {
  const i = candyIntake();
  assert.equal(isIssuedCaseIntake({ ...i }), false);
  assert.equal(isIssuedCaseIntake(structuredClone(i)), false);
  assert.equal(isIssuedCaseIntake(null), false);
  assert.equal(isIssuedCaseIntake(i), true);
});

// --- HD-0024 T5-A: offline public case, Case Package v2 (公開形式を模したテスト) -------------------------------------
// Synthetic bytes in the public format: every repository URL is under .invalid and every commit id is made up. A pass
// shows the public-format code path only. It is not a verification against a real public repository.

const pubEdit = (f: (c: CaseInput) => void, reseal = true): CaseIntakeResult => {
  const c = publicFormatInput();
  f(c);
  if (reseal) resealPublic(c);
  return intake(c);
};

test(`T5-A intake (${PUBLIC_FORMAT_LABEL}): a v2 public case is accepted with separate, declared-not-verified provenances`, () => {
  const r = intake(publicFormatInput());
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.errors));
  if (!r.ok) return;
  const i = r.intake;
  assert.ok(isIssuedCaseIntake(i));
  assert.equal(i.executionPermission, 'NOT_GRANTED');
  // The reference application's source.
  assert.equal(i.source.kind, 'public_repository');
  assert.equal(i.source.synthetic, false);
  assert.deepEqual(i.source.repository, { url: PUBLIC_FORMAT.app.url, commit: PUBLIC_FORMAT.app.commit });
  assert.deepEqual(i.source.assurance, { repository: 'DECLARED_NOT_VERIFIED_OFFLINE', license: 'DECLARED_NOT_VERIFIED' });
  // Each dependency side: its own provenance and content digest, never the application's, no synthetic fixture digest.
  for (const side of ['before', 'after'] as const) {
    const d = i.dependencies[side];
    assert.equal(Object.hasOwn(d, 'fixturePackageDigest'), false, side);
    assert.deepEqual(d.provenance, { kind: 'public_repository', repository: { url: PUBLIC_FORMAT.dependency.url, commit: PUBLIC_FORMAT.dependency[side] }, assurance: 'DECLARED_NOT_VERIFIED_OFFLINE' });
    assert.notDeepEqual(d.provenance?.repository, i.source.repository);
    assert.equal(d.manifest.sourcePackageIntegrity.kind, 'public_repository');
    assert.equal((d.manifest.sourcePackageIntegrity as { packageContentDigest: string }).packageContentDigest, d.packageContentDigest);
    assert.equal(i.changeSet[side === 'before' ? 'beforeArtifactDigest' : 'afterArtifactDigest'], d.targetArtifactDigest);
  }
  assert.equal(i.reproContract.targetDependencies[0]!.artifactDigest, i.dependencies.before.targetArtifactDigest);
  // The application snapshot holds only application files (no dependency or source/ file).
  assert.ok(i.referenceApp.files.every((f) => !f.path.startsWith('dependencies/') && !f.path.startsWith('source/') && !f.path.includes('node_modules')));
  // Nothing is claimed as verified.
  assert.ok(!/"VERIFIED"|VERIFIED_ONLINE|"verified":true/.test(JSON.stringify(i, (_k, v) => (v instanceof Uint8Array ? undefined : v))));
  // Its own Case Digest rule (v2): deterministic and different from the synthetic v1 golden, which is unchanged.
  const again = intake(publicFormatInput());
  assert.ok(again.ok && again.intake.caseDigest === i.caseDigest);
  assert.notEqual(i.caseDigest, GOLDEN.caseDigest);
  assert.equal(candyIntake().caseDigest, GOLDEN.caseDigest);
  // The provenance is bound by the Case Digest: another declared commit is another case.
  const other = pubEdit((c) => { c.manifest.dependencies.after.provenance.repository.commit = 'c'.repeat(40); });
  assert.ok(other.ok && other.intake.caseDigest !== i.caseDigest);
  const otherApp = pubEdit((c) => { c.manifest.source.repository.commit = 'd'.repeat(40); });
  assert.ok(otherApp.ok && otherApp.intake.caseDigest !== i.caseDigest);
});

test(`T5-A intake negative (${PUBLIC_FORMAT_LABEL}): version, source kind, provenance kind, URL and commit`, () => {
  // v1 keeps its meaning: a public source in v1 is still refused (no dependency provenance in v1).
  refused(pubEdit((c) => { c.manifest.format = 'phantom-repro/case-package/v1'; }, false), 'field_not_allowed');
  // v2 is only for a public source.
  refused(pubEdit((c) => { c.manifest.source.kind = 'synthetic_fixture'; c.manifest.source.synthetic = true; delete c.manifest.source.repository; }, false), 'source_kind_unsupported');
  for (const kind of ['registry', 'npm_registry', 'git', '', CANARY]) refused(pubEdit((c) => { c.manifest.source.kind = kind; }, false), 'source_kind_unsupported');
  for (const kind of ['registry', 'npm_registry', 'synthetic_fixture', 'public_registry_tarball', CANARY])
    refused(pubEdit((c) => { c.manifest.dependencies.before.provenance.kind = kind; }, false), 'dependency_provenance_kind_unsupported');
  for (const url of ['http://git.example.invalid/a/b', `https://${CANARY}:x@git.example.invalid/a/b`, 'https://git.example.invalid/a/b?x=1', 'https://git.example.invalid:8443/a/b', 'https://localhost/a', 'https://git.example.invalid/a/../b', 'file:///tmp/x'])
    refused(pubEdit((c) => { c.manifest.dependencies.after.provenance.repository.url = url; }, false), 'source_repository_url_invalid');
  for (const commit of ['main', 'HEAD', 'a'.repeat(39), 'A'.repeat(40), `${CANARY}`])
    refused(pubEdit((c) => { c.manifest.dependencies.before.provenance.repository.commit = commit; }, false), 'source_commit_invalid');
  refused(pubEdit((c) => { c.manifest.source.repository.commit = 'main'; }, false), 'source_commit_invalid');
  // Shape: no synthetic fixture digest in v2, provenance and content digest are required, no extra field.
  refused(pubEdit((c) => { c.manifest.dependencies.before.fixturePackageDigest = `sha256:${'0'.repeat(64)}`; }, false), 'field_not_allowed');
  refused(pubEdit((c) => { delete c.manifest.dependencies.after.provenance; }, false), 'field_missing');
  refused(pubEdit((c) => { delete c.manifest.dependencies.after.packageContentDigest; }, false), 'field_missing');
  refused(pubEdit((c) => { c.manifest.dependencies.before.provenance.assurance = 'VERIFIED'; }, false), 'field_not_allowed');
  refused(pubEdit((c) => { c.manifest.dependencies.before.packageContentDigest = 'sha256:abc'; }, false), 'digest_format_invalid');
  // The licence file of the public application source stays required.
  refused(pubEdit((c) => { delete c.manifest.source.license.file; c.files = c.files.filter((f) => !f.path.startsWith('source/')); }, false), 'license_file_required');
});

test(`T5-A intake negative (${PUBLIC_FORMAT_LABEL}): before / after source mismatch and reference mixing`, () => {
  refused(pubEdit((c) => { c.manifest.dependencies.after.provenance.repository.url = 'https://git.example.invalid/other-org/candy-feed'; }), 'dependency_provenance_mismatch');
  refused(pubEdit((c) => { c.manifest.dependencies.after.provenance.repository.commit = PUBLIC_FORMAT.dependency.before; }), 'dependency_provenance_commit_identical');
  // A dependency side declared as the reference application's own source (same repository and commit).
  refused(pubEdit((c) => {
    c.manifest.dependencies.before.provenance.repository = { url: PUBLIC_FORMAT.app.url, commit: PUBLIC_FORMAT.app.commit };
    c.manifest.dependencies.after.provenance.repository = { url: PUBLIC_FORMAT.app.url, commit: 'e'.repeat(40) };
  }), 'dependency_provenance_is_reference_source');
  // A dependency file placed in the application part is refused (no node_modules in the application, set mismatch).
  refused(pubEdit((c) => { putPublicFile(c, `${CASE_PART_PREFIXES.application}node_modules/candy-counter/index.js`, utf8('export {};\n')); }), 'node_modules_not_allowed');
  // A synthetic fixture TargetArtifactManifest pinned in a public case: the ChangeSet does not name the public artifact.
  refused(pubEdit((c) => {
    const s = candyInput();
    c.manifest.changeSet = s.manifest.changeSet;
    c.manifest.reproContract = s.manifest.reproContract;
  }, false), 'change_set_digest_mismatch', 'contract_pin_mismatch');
});

test(`T5-A intake negative (${PUBLIC_FORMAT_LABEL}): tampering, digest mismatch, traversal, runtime and dependency mismatch`, () => {
  const idx = (prefix: string) => (c: CaseInput) => c.files.findIndex((f) => f.path.startsWith(prefix) && f.path.endsWith('index.js'));
  // A changed byte without a matching listing.
  refused(pubEdit((c) => { const i = idx(CASE_PART_PREFIXES.after)(c); const b = new Uint8Array(c.files[i]!.bytes); b[0] = b[0]! ^ 1; c.files[i] = { ...c.files[i]!, bytes: b }; }, false), 'file_sha256_mismatch');
  // A changed byte with a matching listing, but the declared content digest of the old bytes.
  refused(pubEdit((c) => {
    const p = c.files[idx(CASE_PART_PREFIXES.after)(c)]!.path;
    const before = c.manifest.dependencies.after.packageContentDigest;
    putPublicFile(c, p, utf8(`${fileText(c, p)}// edited\n`));
    c.manifest.dependencies.after.packageContentDigest = before;
  }, false), 'package_content_digest_mismatch');
  // The content digest of the other side.
  refused(pubEdit((c) => { c.manifest.dependencies.after.packageContentDigest = c.manifest.dependencies.before.packageContentDigest; }, false), 'package_content_digest_mismatch');
  // The ChangeSet naming the after artifact of another declared commit (digest mismatch with the bytes and provenance).
  refused(pubEdit((c) => {
    c.manifest.dependencies.after.provenance.repository.commit = 'c'.repeat(40);
    resealPublic(c);
    c.manifest.dependencies.after.provenance.repository.commit = PUBLIC_FORMAT.dependency.after;
  }, false), 'change_set_digest_mismatch');
  // Traversal and absolute paths in a dependency listing or the licence path.
  refused(pubEdit((c) => { c.manifest.dependencies.before.files[0].path = '../escape.js'; }, false), 'path_traversal');
  refused(pubEdit((c) => { c.manifest.dependencies.before.files[0].path = '/abs.js'; }, false), 'path_absolute');
  refused(pubEdit((c) => { c.manifest.source.license.file = '../../LICENSE'; }, false), 'path_traversal');
  refused(pubEdit((c) => { c.files.push({ path: 'dependencies/before/../../x', bytes: utf8('x') }); }, false), 'path_traversal');
  // Unsupported runtime: a CommonJS application, a lifecycle script in a dependency side.
  refused(pubEdit((c) => { editJsonFile(c, `${CASE_PART_PREFIXES.application}package.json`, (j) => { j.type = 'commonjs'; }); for (const s of ['before', 'after'] as const) delete c.manifest.dependencies[s].fixturePackageDigest; }), 'module_type_not_supported');
  refused(pubEdit((c) => { editJsonFile(c, `${CASE_PART_PREFIXES.after}package.json`, (j) => { j.scripts = { postinstall: 'node x.js' }; }); for (const s of ['before', 'after'] as const) delete c.manifest.dependencies[s].fixturePackageDigest; }), 'lifecycle_script_not_allowed');
  // Dependency mismatch: another dependency name on one side, or a transitive dependency.
  refused(pubEdit((c) => { c.manifest.dependencies.after.name = 'candy-counter-two'; editJsonFile(c, `${CASE_PART_PREFIXES.after}package.json`, (j) => { j.name = 'candy-counter-two'; }); for (const s of ['before', 'after'] as const) delete c.manifest.dependencies[s].fixturePackageDigest; }), 'dependency_name_mismatch');
  refused(pubEdit((c) => { editJsonFile(c, `${CASE_PART_PREFIXES.before}package.json`, (j) => { j.dependencies = { 'left-pad': '1.3.0' }; }); for (const s of ['before', 'after'] as const) delete c.manifest.dependencies[s].fixturePackageDigest; }), 'transitive_dependency_not_supported');
  // No input value is echoed (checked by refused) even with the canary in a URL.
  const r = pubEdit((c) => { c.manifest.dependencies.before.provenance.repository.url = `https://${CANARY.toLowerCase()}.invalid/x/y`; c.manifest.dependencies.after.provenance.repository.url = 'https://git.example.invalid/z/y'; });
  refused(r, 'dependency_provenance_mismatch');
  assert.ok(!JSON.stringify(r).toLowerCase().includes(CANARY.toLowerCase()));
});

// --- HD-0025 T5-B3: Case Package v3 (公開形式を模したテスト) ---------------------------------------------------------
// The synthetic "trim-final-cr" dependency (URLs under .invalid, made-up commits) with an authored harness. A pass
// shows the v3 code path only; it is not a verification against a real public repository.
import { REAL_OSS_CASE_PACKAGE_FORMAT, REAL_OSS_CASE_DIGEST_FORMAT } from '../src/case-intake.ts';
import { HARNESS_NOTICE, SYNTHETIC_V3_LABEL, resealV3, syntheticV3Input } from './fixtures/case-intake/real-oss-case.ts';
import * as genV3 from '../../candidate-generator/src/index.ts';
import { bindCandidatesToPlan, planFourCellDraft } from '../src/four-cell-plan.ts';
import { syntheticRuntimeProfile } from './support/fixtures.ts';
import { GENERATOR_CODE_DIGEST as GENERATOR_CODE_DIGEST_V3, LIMITS } from './fixtures/case-intake/candy-case.ts';
const RUNTIME_PROFILE_V3 = syntheticRuntimeProfile();

const v3 = (f: (c: CaseInput) => void, reseal = true): CaseIntakeResult => {
  const c = syntheticV3Input();
  f(c);
  if (reseal) resealV3(c);
  return intake(c);
};
const fileOf = (c: CaseInput, p: string) => c.files.find((x) => x.path === p)!;
// Replaces one dependency file's bytes and its listing entry (in files or attachments).
const putV3 = (c: CaseInput, side: 'before' | 'after', p: string, bytes: Uint8Array) => {
  const d = c.manifest.dependencies[side];
  for (const list of [d.files, d.attachments] as Json[][]) { const e = list.find((x) => x.path === p); if (e !== undefined) { e.sha256 = sha256Hex(bytes); e.size = bytes.length; } }
  const full = `${side === 'before' ? CASE_PART_PREFIXES.before : CASE_PART_PREFIXES.after}${p}`;
  const i = c.files.findIndex((x) => x.path === full);
  if (i >= 0) c.files[i] = { path: full, bytes };
};
const moveV3 = (c: CaseInput, side: 'before' | 'after', p: string, to: 'files' | 'attachments') => {
  const d = c.manifest.dependencies[side];
  const from = to === 'files' ? d.attachments : d.files;
  const i = (from as Json[]).findIndex((x) => x.path === p);
  d[to].push(...from.splice(i, 1));
};

test(`T5-B3 intake (${SYNTHETIC_V3_LABEL}): a v3 case is accepted with an authored harness and classified attachments`, () => {
  const r = intake(syntheticV3Input());
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.errors));
  if (!r.ok) return;
  const i = r.intake;
  assert.ok(isIssuedCaseIntake(i));
  assert.equal(i.executionPermission, 'NOT_GRANTED');
  assert.equal(i.caseShape, 'dependency-pure-function/v1');
  assert.deepEqual(i.source, { kind: 'authored_harness', synthetic: false, referenceId: 'trim-final-cr-harness', license: { spdx: 'Apache-2.0' },
    authorship: { kind: 'authored_harness', authoredBy: 'agent', notice: HARNESS_NOTICE }, assurance: { repository: 'NOT_APPLICABLE', license: 'DECLARED_NOT_VERIFIED' } });
  assert.equal(Object.hasOwn(i.source, 'repository'), false);
  assert.deepEqual(i.dependencies.before.attachmentPaths, ['license', 'readme.md']);
  assert.deepEqual(i.dependencies.after.attachmentPaths, ['index.d.ts', 'license', 'readme.md']);
  assert.deepEqual(i.dependencies.after.license, { spdx: 'MIT', file: 'license' });
  assert.equal(i.dependencies.after.entry, 'index.js');
  assert.equal(i.dependencies.after.provenance?.assurance, 'DECLARED_NOT_VERIFIED_OFFLINE');
  // Every file (runtime and attachment) is in the TargetArtifactManifest; the Generator computes the same digest.
  for (const side of ['before', 'after'] as const) {
    const d = i.dependencies[side];
    assert.deepEqual(d.manifest.entries.filter((e) => e.type === 'file').map((e) => e.path), d.files.map((f) => f.path).sort());
    assert.equal(genV3.canonicalDigest(genV3.publicTargetArtifactManifest(i.source.referenceId, d.name, d.version, { repositoryUrl: d.provenance!.repository.url, commit: d.provenance!.repository.commit }, d.files)), d.targetArtifactDigest);
    assert.equal(genV3.publicPackageContentDigest(d.name, d.version, d.files), d.packageContentDigest);
  }
  // The harness is only application files; nothing of it is a dependency file.
  assert.deepEqual(i.referenceApp.files.map((f) => f.path), ['call-target.js', 'package.json', 'run-harness.js']);
  // v3 has its own Case Digest rule; the v1 / v2 goldens are unchanged.
  assert.notEqual(i.caseDigest, GOLDEN.caseDigest);
  assert.equal(candyIntake().caseDigest, GOLDEN.caseDigest);
  assert.equal(REAL_OSS_CASE_DIGEST_FORMAT, 'phantom-repro/case-digest/v3');
  const again = intake(syntheticV3Input());
  assert.ok(again.ok && again.intake.caseDigest === i.caseDigest);
  // The class of a file is part of the Case Digest (a valid reclassification is another case): readme as runtime is
  // refused, so the check uses the licence spdx text instead, which is bound as well.
  const relicensed = v3((c) => { c.manifest.application.license.spdx = 'MIT'; });
  assert.ok(relicensed.ok && relicensed.intake.caseDigest !== i.caseDigest);
});

test(`T5-B3 intake negative (${SYNTHETIC_V3_LABEL}): format, case shape, harness provenance and licences`, () => {
  refused(v3((c) => { c.manifest.caseShape = 'dependency-feed-sequence/v1'; }, false), 'case_shape_unsupported');
  refused(v3((c) => { delete c.manifest.caseShape; }, false), 'field_missing');
  refused(v3((c) => { c.manifest.source = { kind: 'public_repository' }; }, false), 'field_not_allowed');
  refused(v3((c) => { c.manifest.format = 'phantom-repro/case-package/v2'; }, false), 'field_missing');
  for (const p of [{ kind: 'public_repository', authoredBy: 'agent', notice: 'x' }, { kind: 'authored_harness', authoredBy: 'sindresorhus', notice: 'x' }])
    refused(v3((c) => { c.manifest.application.provenance = p; }, false), 'harness_provenance_invalid');
  refused(v3((c) => { c.manifest.application.provenance.repository = { url: 'https://git.example.invalid/a/b', commit: 'a'.repeat(40) }; }, false), 'field_not_allowed');
  refused(v3((c) => { c.manifest.application.provenance.notice = ''; }, false), 'text_invalid');
  refused(v3((c) => { c.manifest.application.license.spdx = 'GPL-3.0-only'; }, false), 'license_not_allowed');
  refused(v3((c) => { c.manifest.dependencies.after.license.spdx = 'UNLICENSED'; }, false), 'license_not_allowed');
  refused(v3((c) => { c.manifest.dependencies.after.license.file = 'readme.md'; }, false), 'dependency_license_invalid');
  refused(v3((c) => { c.manifest.dependencies.after.license.file = 'missing-license'; }, false), 'dependency_license_invalid');
  refused(v3((c) => { c.manifest.dependencies.before.fixturePackageDigest = `sha256:${'0'.repeat(64)}`; }, false), 'field_not_allowed');
  refused(v3((c) => { c.manifest.dependencies.after.provenance.repository.url = 'https://git.example.invalid/x/other'; }), 'dependency_provenance_mismatch');
  refused(v3((c) => { c.manifest.dependencies.after.provenance.repository.commit = c.manifest.dependencies.before.provenance.repository.commit; }), 'dependency_provenance_commit_identical');
  refused(v3((c) => { c.manifest.dependencies.before.provenance.kind = 'npm_registry'; }, false), 'dependency_provenance_kind_unsupported');
  assert.equal(REAL_OSS_CASE_PACKAGE_FORMAT, 'phantom-repro/case-package/v3');
});

test(`T5-B3 intake negative (${SYNTHETIC_V3_LABEL}): attachment tampering, class spoofing and the exports rule`, () => {
  // Tampering: an attachment byte changed without its listing, or with its listing but not the content digest.
  refused(v3((c) => { const i = c.files.findIndex((x) => x.path === 'dependencies/after/readme.md'); const b = new Uint8Array(c.files[i]!.bytes); b[0] = b[0]! ^ 1; c.files[i] = { path: c.files[i]!.path, bytes: b }; }, false), 'file_sha256_mismatch');
  refused(v3((c) => { putV3(c, 'after', 'license', utf8('Changed licence text\n')); }, false), 'package_content_digest_mismatch');
  refused(v3((c) => { putV3(c, 'after', 'index.d.ts', utf8('export default function x(): void;\n')); }, false), 'package_content_digest_mismatch');
  // Class spoofing: code listed as an attachment, an attachment listed as runtime, an unknown attachment name.
  refused(v3((c) => moveV3(c, 'before', 'index.js', 'attachments')), 'dependency_attachment_invalid');
  refused(v3((c) => moveV3(c, 'after', 'readme.md', 'files')), 'dependency_file_class_invalid');
  refused(v3((c) => moveV3(c, 'after', 'index.d.ts', 'files')), 'dependency_file_class_invalid');
  refused(v3((c) => { c.manifest.dependencies.after.attachments.push({ ...c.manifest.dependencies.after.files[0], path: 'helper.js.md' }); c.files.push({ path: 'dependencies/after/helper.js.md', bytes: fileOf(c, `dependencies/after/${c.manifest.dependencies.after.files[0].path}`).bytes }); }), 'dependency_attachment_invalid');
  refused(v3((c) => { const d = c.manifest.dependencies.after; d.attachments.push({ ...d.attachments.find((x: Json) => x.path === 'license') }); }, false), 'path_duplicate');
  refused(v3((c) => { const d = c.manifest.dependencies.after; d.attachments.push({ ...d.files.find((x: Json) => x.path === 'index.js') }); }, false), 'path_duplicate');
  // exports of the after side.
  const exportsAfter = (value: unknown) => (c: CaseInput) => {
    const j = JSON.parse(new TextDecoder().decode(fileOf(c, 'dependencies/after/package.json').bytes)) as Json;
    if (value === undefined) delete j.exports; else j.exports = value;
    putV3(c, 'after', 'package.json', utf8(JSON.stringify(j)));
  };
  const fixListing = (_c: CaseInput) => {};
  for (const value of [{ require: './index.js' }, { '.': { default: './index.js' } }, ['./index.js'], { import: './index.js', default: './other.js' }, { types: './missing.d.ts', default: './index.js' }, { default: './index.d.ts' }, undefined])
    refused(v3((c) => { exportsAfter(value)(c); fixListing(c); }), 'dependency_exports_unsupported');
  assert.ok(v3((c) => { exportsAfter({ import: './index.js', types: './index.d.ts' })(c); fixListing(c); }).ok);
  // A licence in the runtime list, or attachments under a directory, are refused.
  refused(v3((c) => { const d = c.manifest.dependencies.after; const lic = d.attachments.find((x: Json) => x.path === 'license'); d.attachments.push({ ...lic, path: 'docs/readme.md' }); c.files.push({ path: 'dependencies/after/docs/readme.md', bytes: fileOf(c, 'dependencies/after/license').bytes }); }), 'dependency_attachment_invalid');
});

test(`T5-B3 (${SYNTHETIC_V3_LABEL}): the v3 intake drives the pure-function engine and binds to a NOT_RUN plan`, () => {
  const r = intake(syntheticV3Input());
  assert.ok(r.ok);
  if (!r.ok) return;
  const pol = genV3.loadStaticPolicyFromFixtures();
  assert.ok(pol.ok);
  if (!pol.ok) return;
  const pair = genV3.generatePurePhantomPair({ intake: r.intake, policy: pol.value, codeDigest: GENERATOR_CODE_DIGEST_V3 });
  assert.ok(pair.ok, pair.ok ? '' : JSON.stringify(pair.failures.map((f) => [f.code, f.location])));
  if (!pair.ok) return;
  assert.equal(pair.value.relation.caseShape, 'dependency-pure-function/v1');
  const draft = planFourCellDraft({ runId: 'v3-synthetic', intake: r.intake, runtimeProfile: RUNTIME_PROFILE_V3, limits: { ...LIMITS, maxTrials: 48, maxVms: 48, runBudgetMs: 288000 } });
  assert.ok(draft.ok, draft.ok ? '' : JSON.stringify(draft.errors));
  if (!draft.ok) return;
  const bound = bindCandidatesToPlan({ draft: draft.plan, draftDigest: draft.planDigest, intake: r.intake, candidates: { P0: pair.value.P0, P1: pair.value.P1 } });
  assert.ok(bound.ok, bound.ok ? '' : JSON.stringify(bound.errors));
  if (!bound.ok) return;
  assert.equal(bound.plan.executable, false);
  assert.equal(bound.plan.executionStatus, 'NOT_RUN');
  assert.equal(bound.plan.totals.trials, 48);
  assert.ok(bound.plan.trials.every((t) => t.executionStatus === 'NOT_RUN'));
});

// --- HD-0025 T5-B3: the real strip-final-newline source (offline; nothing executed) ----------------------------------
// The 9 copied files of the public repository (MIT) at the two fixed commits, with the authored harness. These tests
// check digests and the offline case flow only. The R0 / R1 values in evidence.json are predictions, never measured.
import { createHash } from 'node:crypto';
import { REAL_STRIP, REAL_STRIP_DIR, realStripHarness, realStripInput, storageName } from './fixtures/case-intake/real-oss-case.ts';

const EVIDENCE = JSON.parse(fs.readFileSync(path.join(REAL_STRIP_DIR, 'evidence.json'), 'utf8')) as Json;
const gitBlobId = (b: Uint8Array) => createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${b.length}\0`), Buffer.from(b)])).digest('hex');

test('T5-B3 real source: the 9 copied files equal the evidence (SHA-256, Git blob id, class), the licence and versions', () => {
  assert.equal(EVIDENCE.evidenceClass, 'declared_input');
  assert.equal(EVIDENCE.assurance.productContract, 'DECLARED_NOT_VERIFIED_OFFLINE');
  assert.equal(EVIDENCE.assurance.localGitObjectMatch.state, 'LOCAL_GIT_OBJECT_MATCH');
  assert.equal(EVIDENCE.prediction.status, 'PREDICTED_NOT_MEASURED');
  assert.equal(EVIDENCE.publicSource.repositoryUrl, REAL_STRIP.url);
  let count = 0;
  for (const side of ['before', 'after'] as const) {
    const ev = EVIDENCE.publicSource[side];
    assert.equal(ev.commit, REAL_STRIP[side].commit);
    const onDisk = fs.readdirSync(path.join(REAL_STRIP_DIR, side)).sort();
    assert.deepEqual(onDisk, (ev.files as Json[]).map((f) => f.storedAs).sort(), `${side}: no other file`);
    for (const f of ev.files as Json[]) {
      assert.equal(f.storedAs, storageName(f.path));
      const st = fs.lstatSync(path.join(REAL_STRIP_DIR, side, f.storedAs));
      assert.ok(st.isFile() && !st.isSymbolicLink(), f.path);
      const b = new Uint8Array(fs.readFileSync(path.join(REAL_STRIP_DIR, side, f.storedAs)));
      assert.equal(sha256Hex(b), f.sha256, `${side}/${f.path} sha256`);
      assert.equal(b.length, f.size, `${side}/${f.path} size`);
      assert.equal(gitBlobId(b), f.gitBlobId, `${side}/${f.path} blob`);
      assert.equal(f.class === 'attachment', REAL_STRIP[side].attachments.includes(f.path), `${side}/${f.path} class`);
      count += 1;
    }
  }
  assert.equal(count, 9);
  // index.d.ts only after; the licence identical on both sides and MIT; the package versions.
  assert.ok(!fs.existsSync(path.join(REAL_STRIP_DIR, 'before', storageName('index.d.ts'))) && fs.existsSync(path.join(REAL_STRIP_DIR, 'after', storageName('index.d.ts'))));
  const lic = (s: string) => fs.readFileSync(path.join(REAL_STRIP_DIR, s, 'license'));
  assert.ok(lic('before').equals(lic('after')) && lic('before').toString('utf8').startsWith('MIT License\n'));
  const pj = (s: string) => JSON.parse(fs.readFileSync(path.join(REAL_STRIP_DIR, s, 'package.json'), 'utf8')) as Json;
  assert.equal(pj('before').version, '3.0.0');
  assert.equal(pj('after').version, '4.0.0');
  assert.equal(pj('before').license, 'MIT');
  // The harness is the authored one recorded in the evidence, not a repository file.
  const h = realStripHarness();
  assert.deepEqual((EVIDENCE.harness.files as Json[]).map((f) => [f.path, f.sha256]).sort(), Object.entries(h).map(([p, b]) => [p, sha256Hex(b)]).sort());
  assert.equal(EVIDENCE.harness.notFromPublicRepository, true);
});

test('T5-B3 real source: Case Intake -> TargetArtifactManifest -> relation -> P0 -> P1 -> Four-Cell Plan (offline, NOT_RUN)', () => {
  const r = intake(realStripInput());
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.errors));
  if (!r.ok) return;
  const i = r.intake;
  const flow = EVIDENCE.offlineCaseFlow;
  assert.equal(i.caseDigest, flow.caseDigest);
  assert.equal(i.source.kind, 'authored_harness');
  for (const side of ['before', 'after'] as const) {
    const d = i.dependencies[side];
    assert.equal(d.targetArtifactDigest, flow.targetArtifactDigests[side]);
    assert.equal(d.packageContentDigest, flow.packageContentDigests[side]);
    assert.equal(d.provenance?.assurance, 'DECLARED_NOT_VERIFIED_OFFLINE');
    assert.deepEqual(d.attachmentPaths, [...REAL_STRIP[side].attachments].sort());
    assert.equal(d.entry, 'index.js');
    // Runner and Generator compute the same identities independently.
    assert.equal(genV3.canonicalDigest(genV3.publicTargetArtifactManifest(i.source.referenceId, d.name, d.version, { repositoryUrl: REAL_STRIP.url, commit: REAL_STRIP[side].commit }, d.files)), d.targetArtifactDigest);
    assert.equal(genV3.publicPackageContentDigest(d.name, d.version, d.files), d.packageContentDigest);
  }
  assert.equal(i.references.R0.bundleDigest, flow.referenceBundles.R0);
  assert.equal(i.references.R1.bundleDigest, flow.referenceBundles.R1);
  const pol = genV3.loadStaticPolicyFromFixtures();
  assert.ok(pol.ok);
  if (!pol.ok) return;
  const g = genV3.generatePurePhantomPair({ intake: i, policy: pol.value, codeDigest: GENERATOR_CODE_DIGEST_V3 });
  assert.ok(g.ok, g.ok ? '' : JSON.stringify(g.failures.map((f) => [f.code, f.location])));
  if (!g.ok) return;
  const pair = g.value;
  assert.equal(pair.executionPermission, 'NOT_GRANTED');
  assert.equal(pair.relationDigest, flow.relationDigest);
  assert.equal(pair.P0.candidateDigest, flow.candidates.P0);
  assert.equal(pair.P1.candidateDigest, flow.candidates.P1);
  assert.deepEqual(pair.P1.files.map((f) => f.bytes), genV3.applyChangeSetToP0(pair.P0, { name: 'strip-final-newline', beforeVersion: '3.0.0', afterVersion: '4.0.0' }));
  assert.deepEqual(genV3.analyseCandidateFiles(pair.P0.files, pol.value, new Map([['strip-final-newline', '3.0.0']])).failures, []);
  assert.deepEqual(genV3.analyseCandidateFiles(pair.P1.files, pol.value, new Map([['strip-final-newline', '4.0.0']])).failures, []);
  // No text of the public source reaches the Candidate.
  const p0 = new TextDecoder().decode(pair.P0.files[1]!.bytes);
  for (const s of ['stripFinalNewline', 'charCodeAt', 'BYTES_PER_ELEMENT', 'Sindre', 'callTarget', 'targetFunction']) assert.ok(!p0.includes(s), s);
  const draft = planFourCellDraft({ runId: 'real-strip-final-newline', intake: i, runtimeProfile: RUNTIME_PROFILE_V3, limits: { ...LIMITS, maxTrials: 48, maxVms: 48, runBudgetMs: 288000 } });
  assert.ok(draft.ok, draft.ok ? '' : JSON.stringify(draft.errors));
  if (!draft.ok) return;
  const bound = bindCandidatesToPlan({ draft: draft.plan, draftDigest: draft.planDigest, intake: i, candidates: { P0: pair.P0, P1: pair.P1 } });
  assert.ok(bound.ok, bound.ok ? '' : JSON.stringify(bound.errors));
  if (!bound.ok) return;
  assert.equal(bound.plan.executable, false);
  assert.equal(bound.plan.executionStatus, 'NOT_RUN');
  assert.ok(bound.plan.trials.every((t) => t.executionStatus === 'NOT_RUN'));
  assert.deepEqual(bound.plan.trials.map((t) => t.scenarioId).filter((x, k, a) => a.indexOf(x) === k), ['bug-cr', 'ctl-lf', 'ctl-crlf', 'ctl-plain']);
});

test('T5-B3 real source negative: tampering, class spoofing and the v1 / v2 formats are refused', () => {
  const real = (f: (c: CaseInput) => void, reseal = true) => { const c = realStripInput(); f(c); if (reseal) resealV3(c); return intake(c); };
  // One changed byte of the real after/index.js (listing unchanged).
  refused(real((c) => { const k = c.files.findIndex((x) => x.path === 'dependencies/after/index.js'); const b = new Uint8Array(c.files[k]!.bytes); b[b.length - 2] = b[b.length - 2]! ^ 1; c.files[k] = { path: c.files[k]!.path, bytes: b }; }, false), 'file_sha256_mismatch');
  // The real index.js declared an attachment; the real readme declared runtime.
  refused(real((c) => moveV3(c, 'after', 'index.js', 'attachments')), 'dependency_attachment_invalid');
  refused(real((c) => moveV3(c, 'before', 'readme.md', 'files')), 'dependency_file_class_invalid');
  // The real licence replaced by other text with a matching listing: the content digest no longer matches.
  refused(real((c) => putV3(c, 'before', 'license', utf8('Not the MIT licence\n')), false), 'package_content_digest_mismatch');
  // v3-only content cannot be read as v1 or v2.
  refused(real((c) => { c.manifest.format = 'phantom-repro/case-package/v2'; }, false), 'field_missing');
  refused(real((c) => { c.manifest.format = 'phantom-repro/case-package/v1'; }, false), 'field_missing');
});

// --- HD-0026 WP-A: contract revision of the real case; the harness review of HD-0026-a in the evidence ---------------
import { HARNESS_NOTICE as SYNTHETIC_HARNESS_NOTICE, REAL_CONTRACT_REVISION, REAL_HARNESS_NOTICE } from './fixtures/case-intake/real-oss-case.ts';

test('HD-0026 WP-A: the real case contract is change_comparison 1.1.0 with the added limitation; the synthetic one is unchanged', () => {
  const real = intake(realStripInput());
  assert.ok(real.ok);
  if (!real.ok) return;
  const k = real.intake.reproContract;
  assert.equal(k.mode.entry, 'change_comparison');
  assert.equal(k.contractVersion, '1.1.0');
  assert.deepEqual(k.mode.requiredAxes, ['A1', 'A2', 'A3', 'A4']);
  assert.ok(k.limitations.includes(REAL_CONTRACT_REVISION.addedLimitations[0]!));
  assert.ok(k.limitations.some((l) => /not established that either version is a bug/.test(l)));
  // Controls and the observable are unchanged by the revision.
  assert.deepEqual(k.controls.map((c) => [c.scenarioId, c.kind, c.evaluationPairs]), [['ctl-lf', 'neutral', ['BEFORE', 'AFTER']], ['ctl-crlf', 'neutral', ['BEFORE', 'AFTER']], ['ctl-plain', 'neutral', ['BEFORE', 'AFTER']]]);
  assert.deepEqual(k.observables.map((o) => [o.observableId, o.correspondence.relation, o.delta?.policy]), [['obs-output', 'EXACT', 'EXACT_CHANGE']]);
  assert.equal(real.intake.reproContractDigest, EVIDENCE.contract.reproContractDigest);
  assert.notEqual(real.intake.reproContractDigest, EVIDENCE.contract.previous.reproContractDigest);
  assert.equal(real.intake.changeSetDigest, EVIDENCE.contract.changeSetDigest);
  assert.equal(EVIDENCE.contract.modeEntry, 'change_comparison');
  assert.equal(EVIDENCE.contract.contractVersion, '1.1.0');
  // The synthetic v3 case keeps its contract and harness notice.
  const syn = intake(syntheticV3Input());
  assert.ok(syn.ok);
  if (!syn.ok) return;
  assert.equal(syn.intake.reproContract.mode.entry, 'bug_reproduction');
  assert.equal(syn.intake.reproContract.contractVersion, '1.0.0');
  assert.ok(!syn.intake.reproContract.limitations.some((l) => /not established that either version is a bug/.test(l)));
  assert.equal(syn.intake.source.authorship?.notice, SYNTHETIC_HARNESS_NOTICE);
});

test('HD-0026 WP-A: the real case records the HD-0026-a harness review without raising authorship, provenance or execution', () => {
  const r = intake(realStripInput());
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.intake.source.authorship?.authoredBy, 'agent');
  assert.equal(r.intake.source.authorship?.notice, REAL_HARNESS_NOTICE);
  assert.ok(/HD-0026-a/.test(REAL_HARNESS_NOTICE) && /not an execution permission/.test(REAL_HARNESS_NOTICE) && !/pending human review/.test(REAL_HARNESS_NOTICE));
  assert.equal(r.intake.executionPermission, 'NOT_GRANTED');
  const h = EVIDENCE.harness;
  assert.equal(h.authoredBy, 'agent');
  assert.equal(h.humanReview.decisionId, 'HD-0026-a');
  assert.equal(h.humanReview.result, 'ACCEPTED_LIMITED');
  assert.equal(h.humanReview.grantsExecution, false);
  assert.ok(!JSON.stringify(EVIDENCE).includes('pending human review'), 'no stale review state in the evidence');
  // The reviewed bytes are unchanged.
  assert.deepEqual((h.files as Json[]).map((f) => [f.path, f.sha256]), [
    ['package.json', '8f5cabb93776661696485cbb3f1c21469521dd485fbac638646d5aa622069bb1'],
    ['call-target.js', 'a457b49752dbfed9261a1ad7879ba4374b556ebd194555a0500bf408eb3d66ad'],
    ['run-harness.js', '8c9462c244000322c40e74fa008ebf4fbfedf7c28977a3a1b75163861d0f3d44'],
  ]);
  for (const [p, b] of Object.entries(realStripHarness())) assert.equal(sha256Hex(b), (h.files as Json[]).find((f) => f.path === p)!.sha256, p);
  // The assurance states are not raised.
  assert.equal(EVIDENCE.assurance.productContract, 'DECLARED_NOT_VERIFIED_OFFLINE');
  assert.equal(EVIDENCE.prediction.status, 'PREDICTED_NOT_MEASURED');
  assert.equal(EVIDENCE.offlineCaseFlow.executionStatus, 'NOT_RUN');
  assert.equal(EVIDENCE.offlineCaseFlow.verdict, 'NONE');
});

test('HD-0026 WP-A: the case acceptance table is kept independently of the Verifier and is not judged', () => {
  const a = EVIDENCE.caseAcceptance;
  assert.equal(a.decisionId, 'HD-0026-a');
  assert.equal(a.status, 'PREDICTED_NOT_MEASURED');
  assert.equal(a.independentOfVerifier, true);
  assert.deepEqual((a.expected as Json[]).map((x) => [x.scenarioId, x.classification]), [['bug-cr', 'CHANGED'], ['ctl-lf', 'UNCHANGED'], ['ctl-crlf', 'UNCHANGED'], ['ctl-plain', 'UNCHANGED']]);
  assert.ok(!JSON.stringify(a).includes('"PASS"'));
  // The same order and ids as the contract scenarios.
  const r = intake(realStripInput());
  assert.ok(r.ok && JSON.stringify(r.intake.reproContract.scenarios.map((s) => s.scenarioId)) === JSON.stringify((a.expected as Json[]).map((x) => x.scenarioId)));
});
