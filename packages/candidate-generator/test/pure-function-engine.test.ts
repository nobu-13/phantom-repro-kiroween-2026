// HD-0025 T5-B3: the Phantom Engine on the dependency-pure-function/v1 shape (Case Package v3 intake view, authored
// harness). 公開形式を模したテスト: a made-up dependency "trim-final-cr", URLs under .invalid and made-up commit ids; a pass
// shows the code path only, not a verification against a real public repository. Nothing is executed, imported or
// evaluated; this test writes nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CASE_SHAPE_PURE_FUNCTION,
  ENGINE_PROFILE,
  FAILURE_HINTS,
  analyseCandidateFiles,
  applyChangeSetToP0,
  canonicalDigest,
  canonicalJson,
  extractPureFunctionRelation,
  generatePhantomPair,
  generatePurePhantomPair,
  publicPackageContentDigest,
  publicTargetArtifactManifest,
  referenceAppSnapshot,
  scenarioInputDigest,
  sha256Hex,
  verifyPhantomPair,
  type EngineFile,
  type FailureCode,
  type Outcome,
} from '../src/index.ts';
import { CODE_DIGEST, policy, requestJson, reseal } from './support.ts';

const LABEL = '公開形式を模したテスト';
const enc = new TextEncoder();
const dec = new TextDecoder();
const CANARY = 'PHANTOM-CANARY-T5B3';
const DEP = 'trim-final-cr';
const URL = 'https://git.example.invalid/phantom-fixtures/trim-final-cr';
const REF = 'trim-final-cr-harness';
const OBS = 'obs-output';
const SCENARIOS = [['bug-cr', 'abc\r'], ['ctl-lf', 'abc\n'], ['ctl-crlf', 'abc\r\n'], ['ctl-plain', 'abc']] as const;

const file = (path: string, text: string): EngineFile => ({ path, bytes: enc.encode(text) });
const pkg = (version: string, exportsValue: unknown) => file('package.json', `${JSON.stringify({ name: DEP, version, license: 'MIT', type: 'module', exports: exportsValue }, null, '\t')}\n`);
const LICENSE = file('license', 'MIT License\n\nCopyright (c) Synthetic Test Author\n');
const README = file('readme.md', '# trim-final-cr\n\n> Synthetic. Don\'t use it.\n');

function harness(driver = "import targetFunction from 'trim-final-cr';\n\nexport function callTarget(items) {\n  return { output: targetFunction(items[0].input) };\n}\n",
  entry = `import { readFileSync } from 'node:fs';\nimport { callTarget } from './call-target.js';\n\nconst [, , scenarioFile, ...extra] = process.argv;\nif (scenarioFile === undefined || extra.length > 0) {\n  process.exitCode = 64;\n} else {\n  const items = JSON.parse(readFileSync(scenarioFile, 'utf8'));\n  const result = callTarget(items);\n  process.stdout.write(JSON.stringify({ '${OBS}': result.output }) + '\\n');\n}\n`): EngineFile[] {
  return [file('call-target.js', driver), file('package.json', `${JSON.stringify({ name: 'h', version: '1.0.0', type: 'module', dependencies: { [DEP]: '1.0.0' } })}\n`), file('run-harness.js', entry)];
}

type Side = { version: string; commit: string; files: EngineFile[]; attachments: string[]; entry: string };
function sides(): { before: Side; after: Side } {
  return {
    before: { version: '1.0.0', commit: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00', entry: 'index.js', attachments: ['license', 'readme.md'],
      files: [file('index.js', "export default function trimFinalCr(input) {\n\tif (input.endsWith('\\r')) {\n\t\treturn input.slice(0, -1);\n\t}\n\treturn input;\n}\n"), LICENSE, pkg('1.0.0', './index.js'), README] },
    after: { version: '2.0.0', commit: 'c0ffee11c0ffee11c0ffee11c0ffee11c0ffee11', entry: 'index.js', attachments: ['index.d.ts', 'license', 'readme.md'],
      files: [file('index.d.ts', 'export default function trimFinalCr(input: string): string;\n'), file('index.js', 'export default function trimFinalCr(input) {\n\treturn input;\n}\n'), LICENSE,
        pkg('2.0.0', { types: './index.d.ts', default: './index.js' }), README] },
  };
}

type Case = Record<string, any>;
function dependency(s: Side): Case {
  const repo = { url: URL, commit: s.commit };
  return {
    name: DEP, version: s.version, provenance: { kind: 'public_repository', repository: repo, assurance: 'DECLARED_NOT_VERIFIED_OFFLINE' },
    packageContentDigest: publicPackageContentDigest(DEP, s.version, s.files),
    targetArtifactDigest: canonicalDigest(publicTargetArtifactManifest(REF, DEP, s.version, { repositoryUrl: URL, commit: s.commit }, s.files)),
    files: s.files, attachmentPaths: s.attachments, license: { spdx: 'MIT', file: 'license' }, entry: s.entry,
  };
}
// Re-pins both sides from their bytes (content digest, manifest, ChangeSet, contract pin).
function repin(c: Case): void {
  for (const side of ['before', 'after'] as const) {
    const d = c.dependencies[side];
    d.packageContentDigest = publicPackageContentDigest(DEP, d.version, d.files);
    d.targetArtifactDigest = canonicalDigest(publicTargetArtifactManifest(REF, DEP, d.version, { repositoryUrl: d.provenance.repository.url, commit: d.provenance.repository.commit }, d.files));
  }
  c.changeSet = { ...c.changeSet, beforeArtifactDigest: c.dependencies.before.targetArtifactDigest, afterArtifactDigest: c.dependencies.after.targetArtifactDigest };
  reseal(c.changeSet);
  c.reproContract.targetDependencies[0].artifactDigest = c.dependencies.before.targetArtifactDigest;
  reseal(c.reproContract);
}

function pureCase(): Case {
  const req = requestJson();
  const s = sides();
  const appFiles = harness();
  const contract: Case = {
    ...req.reproContract, contractId: 'contract-trim-final-cr', contractVersion: '1.0.0',
    scenarios: SCENARIOS.map(([id]) => ({ scenarioId: id, trials: { R0: 3, R1: 3, P0: 3, P1: 3 } })),
    observables: [{ observableId: OBS, observableType: 'categorical', required: true, isExceptionMessage: false, correspondence: { relation: 'EXACT' }, delta: { policy: 'EXACT_CHANGE' }, domain: { kind: 'string' }, extractorId: 'stdout-json/v1', disclosure: 'safe' }],
    controls: SCENARIOS.slice(1).map(([id]) => ({ controlId: `control-${id}`, kind: 'neutral', scenarioId: id, evaluationPairs: ['BEFORE', 'AFTER'] })),
    engagementObservations: [{ engagementId: 'engagement-trim', required: true, methodId: 'node-external-file-access-trace/v1' }],
    targetDependencies: [{ name: DEP, version: '1.0.0', artifactDigest: `sha256:${'0'.repeat(64)}` }],
  };
  const c: Case = {
    caseId: 'trim-final-cr-public-format', caseDigest: `sha256:${sha256Hex('synthetic v3 case digest')}`, profile: ENGINE_PROFILE, caseShape: CASE_SHAPE_PURE_FUNCTION,
    source: { kind: 'authored_harness', synthetic: false, referenceId: REF, license: { spdx: 'Apache-2.0' }, authorship: { kind: 'authored_harness', authoredBy: 'agent', notice: 'test harness' }, assurance: { repository: 'NOT_APPLICABLE', license: 'DECLARED_NOT_VERIFIED' } },
    reproContract: contract,
    changeSet: { ...req.changeSet, changeSetId: 'changeset-trim-2.0.0', targetDependency: { name: DEP }, beforeVersion: '1.0.0', afterVersion: '2.0.0', applicationScope: [`node_modules/${DEP}`] },
    dependencies: { before: dependency(s.before), after: dependency(s.after) },
    referenceApp: { referenceId: REF, snapshotDigest: referenceAppSnapshot(REF, appFiles), entry: 'run-harness.js', files: appFiles },
    scenarios: SCENARIOS.map(([scenarioId, input]) => {
      const items = [{ input }];
      const bytes = enc.encode(`${canonicalJson(items)}\n`);
      return { scenarioId, inputDigest: scenarioInputDigest(items), sha256: sha256Hex(bytes), bytes };
    }),
  };
  repin(c);
  return c;
}

const engine = (c: Case = pureCase()) => generatePurePhantomPair({ intake: c as never, policy, codeDigest: CODE_DIGEST });
function refused(r: Outcome<unknown>, code: FailureCode): void {
  assert.equal(r.ok, false, `expected ${code}`);
  if (r.ok) return;
  assert.ok(r.failures.some((f) => f.code === code), `${code} not in ${JSON.stringify(r.failures.map((f) => [f.code, f.location]))}`);
  assert.ok(!JSON.stringify(r.failures).includes(CANARY), 'an input value leaked into a failure');
  for (const f of r.failures) assert.equal(f.hint, FAILURE_HINTS[f.code]);
}
const withCase = (f: (c: Case) => void, pin = false) => engine((() => { const c = pureCase(); f(c); if (pin) repin(c); return c; })());
const setApp = (c: Case, path: string, text: string) => {
  const list = c.referenceApp.files as EngineFile[];
  const i = list.findIndex((x) => x.path === path);
  list[i] = file(path, text);
  c.referenceApp.snapshotDigest = referenceAppSnapshot(REF, list);
};
const setDep = (c: Case, side: 'before' | 'after', path: string, text: string | undefined) => {
  const list = c.dependencies[side].files as EngineFile[];
  const i = list.findIndex((x) => x.path === path);
  if (text === undefined) list.splice(i, 1);
  else if (i < 0) list.push(file(path, text));
  else list[i] = file(path, text);
  list.sort((a, b) => (a.path < b.path ? -1 : 1));
};

test(`T5-B3 engine (${LABEL}): an authored-harness case gives P0, P1 = P0 + ChangeSet; verified; NOT_GRANTED`, () => {
  const c = pureCase();
  const r = engine(c);
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.failures.map((f) => [f.code, f.location])));
  if (!r.ok) return;
  const pair = r.value;
  assert.equal(pair.executionPermission, 'NOT_GRANTED');
  assert.deepEqual({ ...pair.relation, reads: undefined }, {
    format: 'phantom-repro/relation/dependency-pure-function/v1', caseShape: 'dependency-pure-function/v1', dependency: DEP, driverModule: 'call-target.js', driverExport: 'callTarget',
    interaction: { importForm: 'default', inputKey: 'input' }, resultField: 'output', observables: [{ observableId: OBS, probe: 'return_string' }], reads: undefined,
  });
  assert.ok(pair.relation.reads.every((x) => /^(application|dependencies\/(before|after))\//.test(x.path) && /^[0-9a-f]{64}$/.test(x.sha256)));
  assert.equal(pair.P0.manifest.provenance.template.generatorId, 'phantom-pure-function-template');
  assert.equal(pair.P0.manifest.provenance.referenceTextPassedToGenerator, false);
  assert.deepEqual(pair.P0.files.map((f) => f.path), ['package.json', 'src/phantom-entry.mjs']);
  // P1 is P0 with the ChangeSet applied: only package.json differs, and it pins the after version.
  assert.deepEqual(pair.P1.files.map((f) => f.bytes), applyChangeSetToP0(pair.P0, { name: DEP, beforeVersion: '1.0.0', afterVersion: '2.0.0' }));
  assert.equal(pair.P1.manifest.derivation.rule, 'apply_same_change_set_to_p0');
  assert.deepEqual(pair.P0.files.filter((f, i) => sha256Hex(f.bytes) !== sha256Hex(pair.P1.files[i]!.bytes)).map((f) => f.path), ['package.json']);
  assert.deepEqual(JSON.parse(dec.decode(pair.P1.files[0]!.bytes)).dependencies, { [DEP]: '2.0.0' });
  assert.deepEqual(verifyPhantomPair({ intake: c as never, policy, codeDigest: CODE_DIGEST }, pair), []);
  // Deterministic.
  const again = engine();
  assert.ok(again.ok && again.value.P0.candidateDigest === pair.P0.candidateDigest && again.value.P1.candidateDigest === pair.P1.candidateDigest);
  // The static reader accepts the generated Candidate: one default import of the pinned dependency and two built-ins.
  const sa = analyseCandidateFiles(pair.P0.files, policy, new Map([[DEP, '1.0.0']]));
  assert.deepEqual(sa.failures, []);
  assert.deepEqual(sa.packages, [DEP]);
  assert.deepEqual(sa.builtins, ['node:fs', 'node:url']);
  const entry = dec.decode(pair.P0.files[1]!.bytes);
  assert.match(entry, /^import subjectFunction from "trim-final-cr";$/m);
  assert.ok(!entry.includes('callTarget') && !entry.includes('targetFunction') && !entry.includes(REF) && !entry.includes('endsWith'));
  // The feed-sequence entry point refuses this shape; this entry point refuses a feed case.
  refused(generatePhantomPair({ intake: c as never, policy, codeDigest: CODE_DIGEST }), 'unsupported_case_shape');
});

test(`T5-B3 engine negative (${LABEL}): source kind, case shape, provenance and scenario form`, () => {
  refused(withCase((c) => { c.caseShape = 'dependency-feed-sequence/v1'; }), 'unsupported_case_shape');
  refused(withCase((c) => { delete c.caseShape; }), 'unsupported_case_shape');
  refused(withCase((c) => { c.caseShape = CANARY; }), 'unsupported_case_shape');
  refused(withCase((c) => { c.source.kind = 'public_repository'; }), 'unsupported_case_shape');
  refused(withCase((c) => { c.source.authorship.authoredBy = 'public_repository'; }), 'engine_input_invalid');
  refused(withCase((c) => { delete c.source.authorship; }), 'engine_input_invalid');
  refused(withCase((c) => { c.source.repository = { url: URL, commit: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00' }; }), 'dependency_source_identity_unsupported');
  refused(withCase((c) => { c.dependencies.before.fixturePackageDigest = `sha256:${'1'.repeat(64)}`; }), 'dependency_source_identity_unsupported');
  refused(withCase((c) => { c.dependencies.after.provenance.assurance = 'VERIFIED'; }), 'provenance_mismatch');
  refused(withCase((c) => { c.dependencies.after.provenance.repository.url = 'https://git.example.invalid/other/trim-final-cr'; }, true), 'provenance_mismatch');
  refused(withCase((c) => { c.dependencies.after.provenance.repository.commit = c.dependencies.before.provenance.repository.commit; }, true), 'provenance_mismatch');
  // One item {"input": <well-formed string <= 4096>} per scenario.
  const scenario = (items: unknown) => (c: Case) => {
    const bytes = enc.encode(`${canonicalJson(items)}\n`);
    c.scenarios[0] = { scenarioId: 'bug-cr', inputDigest: scenarioInputDigest(items), sha256: sha256Hex(bytes), bytes };
  };
  for (const items of [[], [{ input: 'a' }, { input: 'b' }], [{ input: 1 }], [{ input: 'a', extra: 1 }], [{ text: 'a' }], [{ input: 'x'.repeat(4097) }], [{ input: '\ud800' }]])
    refused(withCase(scenario(items)), 'pure_function_scenario_unsupported');
  assert.ok(withCase(scenario([{ input: 'x'.repeat(4096) }])).ok, 'boundary: 4096 code units');
});

test(`T5-B3 engine negative (${LABEL}): tampering, attachment classes and the limited exports rule`, () => {
  // A changed byte (digests not recomputed), in a runtime file or in an attachment.
  refused(withCase((c) => setDep(c, 'after', 'index.js', 'export default function trimFinalCr(input) {\n\treturn input + "";\n}\n')), 'case_dependency_digest_mismatch');
  refused(withCase((c) => setDep(c, 'after', 'readme.md', '# changed\n')), 'case_dependency_digest_mismatch');
  refused(withCase((c) => setDep(c, 'before', 'license', 'Other License\n')), 'case_dependency_digest_mismatch');
  // Class spoofing: code declared an attachment, an attachment declared runtime, an unknown attachment name.
  refused(withCase((c) => { c.dependencies.before.attachmentPaths = ['index.js', 'license', 'readme.md']; }, true), 'dependency_attachment_invalid');
  refused(withCase((c) => { c.dependencies.before.attachmentPaths = ['license']; }, true), 'dependency_attachment_invalid');
  refused(withCase((c) => { setDep(c, 'before', 'helper.js.md', 'export const x = 1;\n'); c.dependencies.before.attachmentPaths = ['helper.js.md', 'license', 'readme.md']; }, true), 'dependency_attachment_invalid');
  refused(withCase((c) => { setDep(c, 'before', 'lib.cjs', 'module.exports = 1;\n'); c.dependencies.before.attachmentPaths = ['lib.cjs', 'license', 'readme.md']; }, true), 'dependency_attachment_invalid');
  refused(withCase((c) => { c.dependencies.before.attachmentPaths = ['license', 'readme.md', 'nothing.d.ts']; }, true), 'dependency_attachment_invalid');
  refused(withCase((c) => { c.dependencies.after.license = { spdx: 'MIT', file: 'readme.md' }; }, true), 'dependency_attachment_invalid');
  // exports: nested, arrays, other conditions, disagreeing import / default, types not an attachment, entry not runtime.
  const exportsOf = (side: 'before' | 'after', value: unknown) => (c: Case) => setDep(c, side, 'package.json', dec.decode(pkg(c.dependencies[side].version, value).bytes));
  for (const value of [{ '.': { default: './index.js' } }, ['./index.js'], { require: './index.js' }, { node: './index.js', default: './index.js' }, { import: './index.js', default: './other.js' },
    { types: './index.js', default: './index.js' }, { types: './missing.d.ts', default: './index.js' }, { default: './index.d.ts' }, { default: '../index.js' }, { default: 'index.js' }, { './sub': './index.js' }, {}, null])
    refused(withCase(exportsOf('after', value), true), 'dependency_exports_unsupported');
  refused(withCase((c) => { c.dependencies.after.entry = 'other.js'; }, true), 'dependency_exports_unsupported');
  assert.ok(withCase(exportsOf('after', { import: './index.js', default: './index.js', types: './index.d.ts' }), true).ok);
  assert.ok(withCase(exportsOf('before', { '.': './index.js' }), true).ok);
});

test(`T5-B3 relation negative (${LABEL}): unsupported structures are refused, never guessed`, () => {
  const driver = (text: string) => withCase((c) => setApp(c, 'call-target.js', text));
  refused(driver("import { targetFunction } from 'trim-final-cr';\nexport function callTarget(items) {\n  return { output: targetFunction(items[0].input) };\n}\n"), 'relation_shape_unsupported');
  refused(driver("import * as t from 'trim-final-cr';\nexport function callTarget(items) {\n  return { output: t(items[0].input) };\n}\n"), 'relation_shape_unsupported');
  refused(driver("import targetFunction from 'trim-final-cr';\nexport function callTarget(items) {\n  return { output: targetFunction(targetFunction(items[0].input)) };\n}\n"), 'relation_shape_unsupported');
  refused(driver("import targetFunction from 'trim-final-cr';\nexport function callTarget(items) {\n  return { output: targetFunction(items[1].input) };\n}\n"), 'relation_shape_unsupported');
  refused(driver("import targetFunction from 'trim-final-cr';\nexport function callTarget(items) {\n  return { output: targetFunction(items[0].input), extra: 1 };\n}\n"), 'relation_shape_unsupported');
  refused(driver("import targetFunction from 'trim-final-cr';\nexport function callTarget(items) {\n  return { output: targetFunction(items[0].input) };\n}\nexport const other = 1;\n"), 'relation_shape_unsupported');
  // Run-time module loading (test text built as in the T2 feed-sequence relation tests: the scanners forbid the literal).
  const load = ['im', 'port('].join('');
  const req = ['req', 'uire('].join('');
  refused(driver(`import targetFunction from 'trim-final-cr';\nexport function callTarget(items) {\n  return { output: targetFunction(items[0].input) };\n}\nexport const later = () => ${load}'trim-final-cr');\n`), 'relation_dynamic_load_unsupported');
  refused(withCase((c) => setApp(c, 'run-harness.js', `${dec.decode((c.referenceApp.files as EngineFile[]).find((x) => x.path === 'run-harness.js')!.bytes)}const legacy = () => ${req}'node:fs');\n`)), 'relation_dynamic_load_unsupported');
  refused(driver("export function callTarget(items) {\n  return { output: items[0].input };\n}\n"), 'relation_import_unsupported');
  refused(driver("import Reflect from 'trim-final-cr';\nexport function callTarget(items) {\n  return { output: Reflect(items[0].input) };\n}\n"), 'relation_import_unsupported');
  // Entry: another output form, a second driver call, an unmapped observable.
  const entry = (f: (s: string) => string) => withCase((c) => setApp(c, 'run-harness.js', f(dec.decode((c.referenceApp.files as EngineFile[]).find((x) => x.path === 'run-harness.js')!.bytes))));
  refused(entry((s) => s.replace("'obs-output': result.output", "'obs-other': result.output")), 'relation_observable_unmapped');
  refused(entry((s) => s.replace('const result = callTarget(items);', 'const result = callTarget(items);\n  callTarget(items);')), 'relation_entry_unsupported');
  refused(entry((s) => s.replace('process.stdout.write(', 'console.log(')), 'relation_entry_unsupported');
  // Dependency sides: no default-exported function (before), or the after side removing it.
  refused(withCase((c) => setDep(c, 'before', 'index.js', 'export function trimFinalCr(input) {\n\treturn input;\n}\n'), true), 'relation_not_in_dependency');
  refused(withCase((c) => setDep(c, 'after', 'index.js', 'const f = (input) => input;\nexport default f;\n'), true), 'change_breaks_relation');
  // Observable binding: return_string needs a string observable compared EXACT.
  refused(withCase((c) => { c.reproContract.observables[0].correspondence = { relation: 'ENUM_EQUIVALENCE', classes: [{ classId: 'a', members: ['abc'] }] }; c.reproContract.observables[0].delta = { policy: 'EQUIVALENCE_CLASS_CHANGE', classes: [{ classId: 'a', members: ['abc'] }] }; reseal(c.reproContract); }), 'relation_observable_unmapped');
  // The extractor is pure data reading and exported for review.
  assert.equal(typeof extractPureFunctionRelation, 'function');
});

test(`T5-B3 engine (${LABEL}): reference independence covers code and readable attachments; prose attachments by byte identity`, () => {
  const c = pureCase();
  const r = engine(c);
  assert.ok(r.ok);
  if (!r.ok) return;
  // A Candidate file byte-identical to a prose attachment (unreadable by the static reader) is still a copy.
  const readmeBytes = (c.dependencies.before.files as EngineFile[]).find((f) => f.path === 'readme.md')!.bytes;
  const pkgBytes = r.value.P0.files[0]!.bytes;
  const c2 = pureCase();
  setDep(c2, 'before', 'readme.md', dec.decode(pkgBytes));
  repin(c2);
  const copy = engine(c2);
  refused(copy, 'reference_file_copy');
  assert.ok(readmeBytes.length > 0);
  // A readable attachment (the type declarations) stays in the token checks: declaring code as an attachment cannot
  // remove it from them (and code is never accepted as an attachment class).
  const c3 = pureCase();
  setDep(c3, 'after', 'index.d.ts', `${dec.decode(r.value.P0.files[1]!.bytes)}// not byte-identical\n`);
  repin(c3);
  refused(engine(c3), 'reference_token_copy');
});

// --- HD-0025 T5-B3.1: the run entry must be the supported file as a whole ----------------------------------------
test(`T5-B3.1 run entry (${LABEL}): the supported entry is accepted; every extra or changed statement is refused`, () => {
  // 1. The supported harness entry (the same form as the real-source harness) passes.
  assert.ok(engine().ok);
  const entryText = dec.decode((pureCase().referenceApp.files as EngineFile[]).find((x) => x.path === 'run-harness.js')!.bytes);
  const entry = (f: (s: string) => string) => withCase((c) => setApp(c, 'run-harness.js', f(entryText)));
  const swap = (from: string, to: string) => (s: string) => { assert.ok(s.includes(from), from); return s.replace(from, to); };
  // Comments and layout are not tokens: the same statements with other comments and spacing still pass.
  assert.ok(entry((s) => `// another comment\n${s.replace('const result = callTarget(items);', 'const result   =   callTarget( items );')}`).ok);
  // 2. Extra statements anywhere.
  for (const f of [
    (s: string) => `const unused = 1;\n${s}`,
    (s: string) => `${s}const after = 1;\n`,
    swap('  const result = callTarget(items);', '  const spare = 2;\n  const result = callTarget(items);'),
    swap('  process.exitCode = 64;', '  process.exitCode = 64;\n  process.exitCode = 65;'),
    swap('if (scenarioFile === undefined || extra.length > 0) {', 'if (scenarioFile === undefined || extra.length > 0 || false) {'),
  ]) refused(entry(f), 'relation_entry_unsupported');
  // 3. The scenario from anywhere but argv[2].
  for (const f of [
    swap('const [, , scenarioFile, ...extra] = process.argv;', "const [, , scenarioFile, ...extra] = ['node', 'entry', 'fixed.json'];"),
    swap('const [, , scenarioFile, ...extra] = process.argv;', 'const [, , , scenarioFile, ...extra] = process.argv;'),
    swap("readFileSync(scenarioFile, 'utf8')", "readFileSync('other-scenario.json', 'utf8')"),
    swap("readFileSync(scenarioFile, 'utf8')", "readFileSync(scenarioFile, 'latin1')"),
    swap("JSON.parse(readFileSync(scenarioFile, 'utf8'))", "JSON.parse(readFileSync(scenarioFile, 'utf8')).slice(0)"),
  ]) refused(entry(f), 'relation_entry_unsupported');
  // 4. Environment access (test text built as in the T2 relation tests: the package scanner forbids the literal).
  const env = ['process', 'env'].join('.');
  for (const f of [
    swap('  const result = callTarget(items);', `  const home = ${env}.HOME;\n  const result = callTarget(items);`),
    swap("readFileSync(scenarioFile, 'utf8')", `readFileSync(${env}.SCENARIO, 'utf8')`),
  ]) refused(entry(f), 'relation_entry_unsupported');
  // 5. Changed output.
  for (const f of [
    swap("result.output })", "result.output.trim() })"),
    swap("result.output })", "result.output, extra: 1 })"),
    swap("+ '\\n')", "+ '\\r\\n')"),
    swap("JSON.stringify({ 'obs-output': result.output })", "JSON.stringify({ 'obs-output': result.output + 'x' })"),
    swap("process.stdout.write(JSON.stringify({ 'obs-output': result.output }) + '\\n');", "process.stdout.write(JSON.stringify({ 'obs-output': result.output }) + '\\n');\n  process.stdout.write('again\\n');"),
    swap('callTarget(items)', 'callTarget(items.reverse())'),
  ]) refused(entry(f), 'relation_entry_unsupported');
  // 6. Other imports, file access and calls, and the earlier forbidden forms (still refused).
  for (const f of [
    swap("import { readFileSync } from 'node:fs';", "import { readFileSync, writeFileSync } from 'node:fs';"),
    swap("import { readFileSync } from 'node:fs';", "import { readFileSync } from 'node:fs';\nimport { env } from 'node:process';"),
    swap("import { callTarget } from './call-target.js';", "import { callTarget } from './call-target.js';\nimport './side-effect.js';"),
    swap('  const result = callTarget(items);', "  readFileSync('/etc/hosts', 'utf8');\n  const result = callTarget(items);"),
    swap('const result = callTarget(items);', 'const result = callTarget(items);\n  callTarget(items);'),
    swap('process.stdout.write(', 'console.log('),
    swap("import { callTarget } from './call-target.js';", "import { callTarget } from './elsewhere.js';"),
  ]) refused(entry(f), 'relation_entry_unsupported');
  const req = ['req', 'uire('].join('');
  refused(entry((s) => `${s}const legacy = () => ${req}'node:fs');\n`), 'relation_dynamic_load_unsupported');
  // The observable must be the contract observable mapped to the driver result field.
  refused(entry(swap("'obs-output'", "'obs-other'")), 'relation_observable_unmapped');
  refused(entry(swap('result.output', 'result.value')), 'relation_observable_unmapped');
  // Free names must be distinct identifiers.
  refused(entry((s) => s.replaceAll('items', 'scenarioFile')), 'relation_entry_unsupported');
});
