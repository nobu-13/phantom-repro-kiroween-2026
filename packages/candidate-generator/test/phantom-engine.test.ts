// HD-0023 T2: the Phantom Engine (relation extraction, P0, P1 = P0 + ChangeSet, checks). Synthetic data only: the case is
// built from the existing candy-counter reference fixture and generation request (read as bytes). Nothing is executed,
// imported or evaluated; this test writes nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { validateCandidate } from '../../verifier-core/src/index.ts';
import {
  ENGINE_PROFILE,
  FAILURE_HINTS,
  applyChangeSetToP0,
  canonicalDigest,
  canonicalJson,
  generatePhantomPair,
  packageArtifactDigest,
  prettyCanonicalJson,
  referenceAppSnapshot,
  sha256Hex,
  targetArtifactManifest,
  verifyPhantomCandidate,
  verifyPhantomPair,
  type EngineFile,
  type FailureCode,
  type Outcome,
  type PhantomEngineCase,
  type PhantomPair,
} from '../src/index.ts';
import { CODE_DIGEST, PACKAGE_ROOT, policy, reference, requestJson, reseal } from './support.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();
const CANARY = 'PHANTOM-CANARY-T2';
const CASE_DIGEST = `sha256:${sha256Hex('synthetic case digest for the engine unit tests')}`;
const def = reference.definition;

type Mutable = { -readonly [K in keyof PhantomEngineCase]: any };

const filesOf = (dir: string): EngineFile[] =>
  reference.files.filter((f) => f.path.startsWith(`${dir}/`)).map((f) => ({ path: f.path.slice(dir.length + 1), bytes: new Uint8Array(f.bytes) }));

// The candy-counter case in the shape of a T1 Case Intake (plain data).
function candyCase(): Mutable {
  const req = requestJson();
  const appFiles = filesOf(def.consumer.directory);
  const dep = (i: 0 | 1) => {
    const p = def.packages[i]!;
    return { name: p.name, version: p.version, fixturePackageDigest: p.fixturePackageDigest, targetArtifactDigest: p.artifactDigest, files: filesOf(p.directory) };
  };
  return {
    caseId: 'candy-counter',
    caseDigest: CASE_DIGEST,
    profile: ENGINE_PROFILE,
    source: { kind: 'synthetic_fixture', referenceId: def.referenceId },
    reproContract: req.reproContract,
    changeSet: req.changeSet,
    dependencies: { before: dep(0), after: dep(1) },
    referenceApp: { referenceId: def.referenceId, snapshotDigest: referenceAppSnapshot(def.referenceId, appFiles), entry: def.consumer.runEntry, files: appFiles },
    scenarios: (req.scenarioInputs as { scenarioId: string; items: unknown[] }[]).map((s) => {
      const bytes = enc.encode(`${canonicalJson(s.items)}\n`);
      return { scenarioId: s.scenarioId, inputDigest: def.scenarios.find((x) => x.scenarioId === s.scenarioId)!.inputDigest, sha256: sha256Hex(bytes), bytes };
    }),
  };
}

const engine = (c: Mutable = candyCase()) => generatePhantomPair({ intake: c, policy, codeDigest: CODE_DIGEST });
const pairOf = (c?: Mutable): PhantomPair => {
  const r = engine(c);
  if (!r.ok) assert.fail(JSON.stringify(r.failures));
  return r.value;
};
const text = (b: Uint8Array) => dec.decode(b);
const fileOf = (list: readonly EngineFile[], p: string) => list.find((f) => f.path === p)!;

function refused(r: Outcome<unknown>, code: FailureCode): void {
  assert.equal(r.ok, false, `expected ${code}`);
  if (r.ok) return;
  assert.equal(Object.hasOwn(r, 'value'), false, 'no partial result');
  assert.ok(r.failures.some((f) => f.code === code), `${code} not in ${JSON.stringify(r.failures.map((f) => [f.code, f.location]))}`);
  assert.ok(!JSON.stringify(r.failures).includes(CANARY), 'an input value leaked into a failure');
  for (const f of r.failures) assert.equal(f.hint, FAILURE_HINTS[f.code]);
}

// Edits one application file and keeps the declared snapshot consistent (so the relation stage is reached).
function editApp(c: Mutable, file: string, edit: (s: string) => string): void {
  const list = c.referenceApp.files as EngineFile[];
  const i = list.findIndex((f) => f.path === file);
  if (i < 0) list.push({ path: file, bytes: enc.encode(edit('')) });
  else list[i] = { path: file, bytes: enc.encode(edit(text(list[i]!.bytes))) };
  c.referenceApp.snapshotDigest = referenceAppSnapshot(c.referenceApp.referenceId, list);
}

// Edits one dependency side and re-pins it consistently (fixture digest, TargetArtifactManifest, ChangeSet, contract).
function editDep(c: Mutable, side: 'before' | 'after', file: string, edit: (s: string) => string): void {
  const d = c.dependencies[side];
  const list = d.files as EngineFile[];
  const i = list.findIndex((f) => f.path === file);
  list[i] = { path: file, bytes: enc.encode(edit(text(list[i]!.bytes))) };
  d.fixturePackageDigest = packageArtifactDigest(d.name, d.version, list.map((f) => ({ path: f.path, sha256: sha256Hex(f.bytes) })));
  d.targetArtifactDigest = canonicalDigest(targetArtifactManifest(c.source.referenceId, d.name, d.version, d.fixturePackageDigest, list));
  c.changeSet = { ...c.changeSet, [side === 'before' ? 'beforeArtifactDigest' : 'afterArtifactDigest']: d.targetArtifactDigest };
  reseal(c.changeSet);
  if (side === 'before') {
    c.reproContract = structuredClone(c.reproContract);
    c.reproContract.targetDependencies[0].artifactDigest = d.targetArtifactDigest;
    reseal(c.reproContract);
  }
}

const DRIVER = 'trick-or-treat-tally.js';
const ENTRY = 'run-scenario.js';

// --- normal path ---------------------------------------------------------------------------------------------------

test('T2 engine: the candy-counter case gives a relation, P0 and P1; nothing grants execution', () => {
  const pair = pairOf();
  assert.equal(pair.executionPermission, 'NOT_GRANTED');
  assert.equal(pair.caseDigest, CASE_DIGEST);
  const rel = pair.relation;
  assert.equal(rel.caseShape, 'dependency-feed-sequence/v1');
  assert.equal(rel.driverModule, DRIVER);
  assert.equal(rel.driverExport, 'tallyBag');
  assert.deepEqual(rel.interaction, { factoryExport: 'createCounter', feedMethod: 'add', totalMethod: 'total' });
  assert.deepEqual(rel.observables, [
    { observableId: 'obs-threw', probe: 'feed_threw' },
    { observableId: 'obs-count', probe: 'total_after_feed' },
    { observableId: 'obs-status', probe: 'status_label', labels: { completed: 'ok', threw: 'error' } },
  ]);
  // Every read is a line range of a file the case holds, bound by its SHA-256.
  const all = new Map<string, Uint8Array>([
    ...(candyCase().referenceApp.files as EngineFile[]).map((f) => [`application/${f.path}`, f.bytes] as const),
    ...(['before', 'after'] as const).flatMap((s) => (candyCase().dependencies[s].files as EngineFile[]).map((f) => [`dependencies/${s}/${f.path}`, f.bytes] as const)),
  ]);
  for (const r of rel.reads) assert.equal(sha256Hex(all.get(r.path)!), r.sha256, r.path);
  // P0 pins the before side, P1 the after side.
  const [before, after] = def.packages;
  assert.deepEqual([pair.P0.manifest.dependency.version, pair.P0.manifest.dependency.artifactDigest], [before!.version, before!.artifactDigest]);
  assert.deepEqual([pair.P1.manifest.dependency.version, pair.P1.manifest.dependency.artifactDigest], [after!.version, after!.artifactDigest]);
  assert.deepEqual(pair.P0.manifest.derivation, { rule: 'generated_from_relation', relationDigest: pair.relationDigest });
  assert.equal(pair.P0.manifest.provenance.referenceTextPassedToGenerator, false);
  for (const c of [pair.P0, pair.P1]) {
    assert.deepEqual(verifyPhantomCandidate(c), []);
    assert.ok(validateCandidate(c.candidate).ok);
    assert.equal(c.candidate.candidateOrigin, 'generated');
    assert.equal(c.manifestDigest, canonicalDigest(c.manifest));
  }
});

test('T2 engine: P1 is P0 + ChangeSet (only the dependency version in package.json changes); P1 is never generated on its own', () => {
  const { P0, P1 } = pairOf();
  assert.deepEqual(P1.files.map((f) => f.path), P0.files.map((f) => f.path));
  for (const f of P0.files) {
    const g = fileOf(P1.files, f.path);
    if (f.path === 'package.json') {
      const a = JSON.parse(text(f.bytes));
      const b = JSON.parse(text(g.bytes));
      assert.deepEqual(a.dependencies, { 'candy-counter': '1.0.0' });
      assert.deepEqual(b.dependencies, { 'candy-counter': '1.1.0' });
      assert.deepEqual({ ...a, dependencies: null }, { ...b, dependencies: null });
    } else assert.deepEqual(g.bytes, f.bytes, f.path);
  }
  // The derivation is the pure function of P0 and the ChangeSet, and the manifest records exactly that source.
  const derived = applyChangeSetToP0(P0, { name: 'candy-counter', beforeVersion: '1.0.0', afterVersion: '1.1.0' });
  assert.deepEqual(P1.files.map((f) => f.bytes), derived);
  assert.deepEqual(P1.manifest.derivation, {
    rule: 'apply_same_change_set_to_p0', fromCell: 'P0', fromManifestDigest: P0.manifestDigest, fromCandidateDigest: P0.candidateDigest,
    changeSetDigest: requestJson().changeSet.digest, changedFiles: ['package.json'],
  });
  assert.notEqual(P1.candidateDigest, P0.candidateDigest);
  // A P0 that does not pin the ChangeSet before version cannot be derived.
  assert.throws(() => applyChangeSetToP0(P0, { name: 'candy-counter', beforeVersion: '0.9.0', afterVersion: '1.1.0' }), (e: any) => e.failure?.code === 'p1_derivation_invalid');
  assert.throws(() => applyChangeSetToP0(P0, { name: 'other', beforeVersion: '1.0.0', afterVersion: '1.1.0' }), (e: any) => e.failure?.code === 'p1_derivation_invalid');
});

test('T2 engine: deterministic. The same case gives the same P0 / P1; a different case gives different digests', () => {
  const a = pairOf();
  const b = pairOf();
  assert.deepEqual(b, a);
  assert.equal(a.P0.candidateDigest, b.P0.candidateDigest);
  // Golden Candidate digests of this engine version for the candy-counter case (with the unit test case digest). The
  // Task A Candidate does not include the generator code digest, so these hold across unrelated source edits.
  assert.equal(a.P0.candidateDigest, 'sha256:2be2f68240e099a96eeef405cf99983a4f31c26ce4d8f263bd26769449aa7d06');
  assert.equal(a.P1.candidateDigest, 'sha256:a5e1c77efc28ce41f4ad5c71f96604a8ff4e5db90005b3a1118a2a8f6d64ea11');
  const other = candyCase();
  other.caseDigest = `sha256:${'1'.repeat(64)}`;
  const c = pairOf(other);
  assert.notEqual(c.P0.manifestDigest, a.P0.manifestDigest);
  assert.deepEqual(c.P0.files, a.P0.files, 'the Candidate files depend on the relation and contract, not on the case digest label');
  assert.deepEqual(verifyPhantomPair({ intake: candyCase(), policy, codeDigest: CODE_DIGEST }, a), []);
});

test('T2 engine: the phantom replaces the application logic; no reference file, token run or identity reaches a Candidate', () => {
  const c = candyCase();
  const pair = pairOf(c);
  const refHashes = new Set([...(c.referenceApp.files as EngineFile[]), ...c.dependencies.before.files, ...c.dependencies.after.files].map((f: EngineFile) => sha256Hex(f.bytes)));
  for (const k of [pair.P0, pair.P1]) {
    for (const f of k.files) {
      assert.ok(!refHashes.has(sha256Hex(f.bytes)), f.path);
      const t = text(f.bytes);
      for (const name of ['tallyBag', 'trick-or-treat-tally', 'run-scenario', 'readFileSync(scenarioFile', 'counter.add(item)', 'bag'])
        assert.ok(!t.includes(name), `${k.cell} ${f.path}: ${name}`);
      // The reference id appears only as part of the contract id in the header comment, never in code or data.
      const code = t.split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
      assert.ok(!code.includes('candy-counter-synthetic'), `${k.cell} ${f.path}`);
    }
    assert.deepEqual(k.files.map((f) => f.path), ['package.json', 'src/phantom-entry.mjs']);
  }
  // The driver of the real dependency is there: the factory and the two methods, nothing of the application.
  const entry = text(fileOf(pair.P0.files, 'src/phantom-entry.mjs').bytes);
  assert.ok(entry.includes('import { createCounter } from "candy-counter";') && entry.includes('subject.add(items[position]);') && entry.includes('subject.total()'));
  // No line of the application logic is in a Candidate (import statements of built-ins are boilerplate, not logic).
  const appLines = (c.referenceApp.files as EngineFile[]).flatMap((f) => text(f.bytes).split('\n').map((l) => l.trim()).filter((l) => l.length > 24 && !l.startsWith('//') && !l.startsWith('import ')));
  for (const k of [pair.P0, pair.P1]) for (const f of k.files) for (const l of appLines) assert.ok(!text(f.bytes).includes(l), l);
});

test('T2 engine: the engine loads no module at run time (no reference, dependency or Candidate is imported or evaluated)', () => {
  const resolved: string[] = [];
  const hooks = registerHooks({ resolve(specifier, context, nextResolve) { const r = nextResolve(specifier, context); resolved.push(r.url); return r; } });
  try {
    const c = candyCase();
    const r = engine(c);
    assert.ok(r.ok);
    assert.deepEqual(verifyPhantomPair({ intake: c, policy, codeDigest: CODE_DIGEST }, r.value), []);
  } finally {
    hooks.deregister();
  }
  assert.deepEqual(resolved, []);
});

// --- input integrity -----------------------------------------------------------------------------------------------

test('T2 engine negative: changed input bytes are detected against the case digests', () => {
  const flip = (list: EngineFile[], p: string) => { const i = list.findIndex((f) => f.path === p); const b = new Uint8Array(list[i]!.bytes); b[0] = b[0]! ^ 1; list[i] = { path: p, bytes: b }; };
  refused(engine((() => { const c = candyCase(); flip(c.dependencies.after.files, 'index.js'); return c; })()), 'case_dependency_digest_mismatch');
  refused(engine((() => { const c = candyCase(); flip(c.dependencies.before.files, 'package.json'); return c; })()), 'case_dependency_digest_mismatch');
  refused(engine((() => { const c = candyCase(); c.dependencies.before.files.push({ path: 'extra.js', bytes: enc.encode(CANARY) }); return c; })()), 'case_dependency_digest_mismatch');
  refused(engine((() => { const c = candyCase(); flip(c.referenceApp.files, DRIVER); return c; })()), 'case_reference_snapshot_mismatch');
  refused(engine((() => { const c = candyCase(); c.scenarios[0].bytes = enc.encode(`${JSON.stringify([{ wrapper: CANARY }])}\n`); return c; })()), 'case_scenario_mismatch');
  // Same items, not the canonical bytes (pretty-printed): two readers could disagree, so it is refused.
  refused(engine((() => { const c = candyCase(); const s = c.scenarios[0]; s.bytes = enc.encode(JSON.stringify(requestJson().scenarioInputs[0].items, null, 2)); s.sha256 = sha256Hex(s.bytes); return c; })()), 'case_scenario_mismatch');
  refused(engine((() => { const c = candyCase(); c.scenarios.reverse(); return c; })()), 'case_scenario_mismatch');
  // The ChangeSet or the contract pin naming another artifact than the bytes.
  refused(engine((() => { const c = candyCase(); c.changeSet = { ...c.changeSet, afterArtifactDigest: `sha256:${'2'.repeat(64)}` }; reseal(c.changeSet); return c; })()), 'case_dependency_digest_mismatch');
  refused(engine((() => { const c = candyCase(); c.reproContract.targetDependencies[0].artifactDigest = `sha256:${'3'.repeat(64)}`; reseal(c.reproContract); return c; })()), 'case_contract_mismatch');
});

test('T2 engine negative: invalid case, profile, source identity, contract, ChangeSet, policy and code digest', () => {
  refused(generatePhantomPair(null as never), 'engine_input_invalid');
  refused(engine({ ...candyCase(), dependencies: null }), 'engine_input_invalid');
  refused(engine({ ...candyCase(), caseId: `Bad ${CANARY}` }), 'engine_input_invalid');
  refused(engine({ ...candyCase(), profile: 'node-local-process/v2' }), 'engine_profile_unsupported');
  refused(engine({ ...candyCase(), source: { kind: 'public_repository', referenceId: def.referenceId } }), 'dependency_source_identity_unsupported');
  refused(engine((() => { const c = candyCase(); c.reproContract.contractVersion = '9.9.9'; return c; })()), 'contract_invalid');
  refused(engine((() => { const c = candyCase(); c.changeSet.afterVersion = '1.2.0'; return c; })()), 'change_set_invalid');
  refused(engine((() => { const c = candyCase(); c.changeSet.applicationScope = ['lib']; reseal(c.changeSet); return c; })()), 'engine_change_set_unsupported');
  refused(engine((() => { const c = candyCase(); c.changeSet.patchDigest = `sha256:${'4'.repeat(64)}`; reseal(c.changeSet); return c; })()), 'engine_change_set_unsupported');
  refused(engine((() => { const c = candyCase(); c.reproContract.observables[0].extractorId = 'stderr-json/v1'; reseal(c.reproContract); return c; })()), 'unsupported_extractor');
  refused(engine((() => { const c = candyCase(); c.dependencies.before.files.push({ path: 'node_modules/x/index.js', bytes: enc.encode('') }); return c; })()), 'engine_input_invalid');
  refused(engine((() => { const c = candyCase(); c.referenceApp.files[0] = { path: '../escape.js', bytes: enc.encode('') }; return c; })()), 'engine_input_invalid');
  refused(generatePhantomPair({ intake: candyCase(), policy: { ...policy }, codeDigest: CODE_DIGEST }), 'engine_policy_not_loaded');
  refused(generatePhantomPair({ intake: candyCase(), policy, codeDigest: CANARY }), 'engine_code_digest_invalid');
});

// --- relation extraction: unsupported structures are refused, never guessed ----------------------------------------

test('T2 relation negative: imports of the target dependency (alias, namespace, default, several importers, run-time loading)', () => {
  const driver = (f: (s: string) => string) => engine((() => { const c = candyCase(); editApp(c, DRIVER, f); return c; })());
  refused(driver((s) => s.replace('import { createCounter }', 'import { createCounter as make }').replace('= createCounter()', '= make()')), 'relation_import_unsupported');
  refused(driver((s) => s.replace("import { createCounter } from 'candy-counter';", "import * as cc from 'candy-counter';").replace('= createCounter()', '= cc.createCounter()')), 'relation_import_unsupported');
  refused(driver((s) => s.replace('import { createCounter }', 'import createCounter')), 'relation_import_unsupported');
  refused(engine((() => { const c = candyCase(); editApp(c, 'second.js', () => "import { createCounter } from 'candy-counter';\nexport const x = createCounter;\n"); return c; })()), 'relation_import_unsupported');
  const load = ['im', 'port('].join('');
  refused(driver((s) => `${s}\nexport const later = () => ${load}'candy-counter');\n`), 'relation_dynamic_load_unsupported');
  const req = ['req', 'uire('].join('');
  refused(driver((s) => `${s}\nexport const legacy = () => ${req}'candy-counter');\n`), 'relation_dynamic_load_unsupported');
  refused(engine((() => { const c = candyCase(); editApp(c, DRIVER, (s) => s.replace("from 'candy-counter'", "from 'other-lib'")); return c; })()), 'relation_import_unsupported');
});

test('T2 relation negative: a driver with other logic, other result expressions or an unknown construct is not converted', () => {
  const driver = (f: (s: string) => string) => engine((() => { const c = candyCase(); editApp(c, DRIVER, f); return c; })());
  // Business logic beyond the relation (a filter, a second counter, a transformed item, an extra statement).
  refused(driver((s) => s.replace('counter.add(item);', 'if (item.skip) continue;\n      counter.add(item);')), 'relation_shape_unsupported');
  refused(driver((s) => s.replace('counter.add(item);', 'counter.add({ ...item });')), 'relation_shape_unsupported');
  refused(driver((s) => s.replace('const counter = createCounter();', 'const counter = createCounter();\n  const spare = createCounter();')), 'relation_shape_unsupported');
  refused(driver((s) => s.replace("return { threw: false, count: counter.total(), status: 'ok' };", "const n = counter.total();\n    return { threw: false, count: n, status: 'ok' };")), 'relation_shape_unsupported');
  refused(driver((s) => s.replace('count: counter.total(), status: \'ok\'', 'count: counter.total() + 1, status: \'ok\'')), 'relation_shape_unsupported');
  refused(driver((s) => s.replace('for (const item of bag)', 'for (const item of bag.slice(1))')), 'relation_shape_unsupported');
  refused(driver((s) => s.replace('const counter = createCounter();', 'const counter = createCounter(10);')), 'relation_shape_unsupported');
  // Result fields that are none of the three probes.
  refused(driver((s) => s.replace("status: 'error'", "status: 'ok'")), 'relation_result_unsupported');
  refused(driver((s) => s.replace('return { threw: false', 'return { threw: true')), 'relation_result_unsupported');
  refused(driver((s) => s.replace("status: 'error' }", "status: 'error', extra: 'x' }")), 'relation_result_unsupported');
  refused(driver((s) => s.replace("status: 'error'", "status: 'not a label!'")), 'relation_result_unsupported');
  // No exported driver at all, and a file the tokenizer cannot read (a regular expression literal).
  refused(driver((s) => s.replace('export function tallyBag', 'function tallyBag')), 'relation_driver_not_found');
  refused(driver((s) => `${s}\nexport const pattern = /ok/;\n`), 'relation_source_unreadable');
});

test('T2 relation negative: the run entry must read the scenario, call the driver once and map every observable', () => {
  const entry = (f: (s: string) => string) => engine((() => { const c = candyCase(); editApp(c, ENTRY, f); return c; })());
  refused(entry((s) => s.replace("    'obs-status': result.status,\n", '')), 'relation_observable_unmapped');
  refused(entry((s) => s.replace("'obs-count': result.count", "'obs-count': result.status")), 'relation_observable_unmapped');
  refused(entry((s) => s.replace("'obs-threw': result.threw,", "'obs-threw': result.threw,\n    'obs-threw': result.threw,")), 'relation_observable_unmapped');
  refused(entry((s) => s.replace("process.stdout.write(JSON.stringify(document) + '\\n');", 'void document;')), 'relation_entry_unsupported');
  refused(entry((s) => s.replace('const result = tallyBag(bag);', 'const result = tallyBag(bag);\n  const again = tallyBag(bag);')), 'relation_entry_unsupported');
  refused(entry((s) => s.replace("JSON.parse(readFileSync(scenarioFile, 'utf8'))", '[]')), 'relation_entry_unsupported');
  refused(entry((s) => s.replace("'obs-count': result.count,", "'obs-count': result.count,\n    'debug': result,")), 'relation_entry_unsupported');
  // The driver in the run entry itself, or a run entry that is not a listed file.
  refused(engine((() => { const c = candyCase(); c.referenceApp.entry = DRIVER; return c; })()), 'relation_entry_unsupported');
  refused(engine((() => { const c = candyCase(); c.referenceApp.entry = 'missing.js'; return c; })()), 'engine_input_invalid');
});

test('T2 relation negative: both dependency sides must keep the relation; the runtime must be ES modules', () => {
  refused(engine((() => { const c = candyCase(); editDep(c, 'after', 'index.js', (s) => s.replace('total() {', 'sum() {')); return c; })()), 'change_breaks_relation');
  refused(engine((() => { const c = candyCase(); editDep(c, 'after', 'index.js', (s) => s.replace('export function createCounter', 'export function makeCounter')); return c; })()), 'change_breaks_relation');
  refused(engine((() => { const c = candyCase(); editDep(c, 'before', 'index.js', (s) => s.replace('add(item) {', 'push(item) {')); return c; })()), 'relation_not_in_dependency');
  refused(engine((() => { const c = candyCase(); editDep(c, 'after', 'package.json', (s) => s.replace('"type": "module"', '"type": "commonjs"')); return c; })()), 'engine_runtime_unsupported');
  refused(engine((() => { const c = candyCase(); editDep(c, 'after', 'package.json', (s) => s.replace('"exports": "./index.js"', '"exports": "./missing.js"')); return c; })()), 'engine_runtime_unsupported');
  refused(engine((() => { const c = candyCase(); editApp(c, 'package.json', (s) => s.replace('"type": "module"', '"type": "commonjs"')); return c; })()), 'engine_runtime_unsupported');
  // A behaviour change inside a method body keeps the relation: the after side is still accepted.
  assert.ok(engine((() => { const c = candyCase(); editDep(c, 'after', 'index.js', (s) => s.replace(': 1;', ': 2;')); return c; })()).ok);
});

test('T2 engine fail-closed: a generated Candidate that would copy reference content is not returned', () => {
  // The reference application already holds the text the template would generate (a copy of the phantom entry): the
  // generated P0 / P1 would be byte copies of a reference file, so the engine refuses and returns nothing.
  const entry = fileOf(pairOf().P0.files, 'src/phantom-entry.mjs');
  const c = candyCase();
  editApp(c, 'notes.txt', () => text(entry.bytes));
  const r = engine(c);
  refused(r, 'engine_candidate_invalid');
  refused(r, 'reference_file_copy');
});

// --- verification of handed-over pairs -----------------------------------------------------------------------------

test('T2 engine: a tampered or substituted pair fails verification (integrity, derivation or reproducibility)', () => {
  const c = candyCase();
  const pair = pairOf(c);
  const input = { intake: c, policy, codeDigest: CODE_DIGEST };
  const codes = (p: PhantomPair) => verifyPhantomPair(input, p).map((f) => f.code);
  // A changed file byte.
  const tamperedFiles = pair.P0.files.map((f) => (f.path === 'src/phantom-entry.mjs' ? { path: f.path, bytes: enc.encode(`${text(f.bytes)}// extra\n`) } : f));
  assert.ok(codes({ ...pair, P0: { ...pair.P0, files: tamperedFiles } }).includes('digest_mismatch'));
  // A consistent rewrite (file, manifest, Task A Candidate and digests all recomputed) is caught by regeneration.
  const rewritten = (() => {
    const files = pair.P1.files.map((f) => (f.path === 'src/phantom-entry.mjs' ? { path: f.path, bytes: enc.encode(`${text(f.bytes)}// independently generated P1\n`) } : f));
    const mfiles = pair.P1.manifest.files.map((m) => { const f = files.find((x) => x.path === m.path)!; return { ...m, sha256: sha256Hex(f.bytes), bytes: f.bytes.length }; });
    const candidate: Record<string, any> = { ...pair.P1.candidate, files: mfiles.map((m) => ({ path: m.path, digest: `sha256:${m.sha256}` })) };
    reseal(candidate);
    const manifest = { ...pair.P1.manifest, files: mfiles, candidateDigest: candidate.digest };
    return { ...pair, P1: { ...pair.P1, files, manifest, manifestDigest: canonicalDigest(manifest), candidate, candidateDigest: candidate.digest } };
  })();
  assert.deepEqual(verifyPhantomCandidate(rewritten.P1), [], 'the rewrite is internally consistent');
  assert.ok(codes(rewritten).includes('engine_candidate_not_reproducible'));
  // Swapped cells.
  assert.ok(codes({ ...pair, P0: pair.P1, P1: pair.P0 }).length > 0);
  // The pair of another case.
  const other = candyCase();
  other.caseDigest = `sha256:${'5'.repeat(64)}`;
  assert.ok(codes(pairOf(other)).includes('engine_candidate_not_reproducible'));
});

test('T2 engine: static boundary of the engine modules (no file system, process, network or module loading)', () => {
  for (const f of ['phantom-engine.ts', 'relation.ts']) {
    const src = fs.readFileSync(path.join(PACKAGE_ROOT, 'src', f), 'utf8');
    const specs = [...src.matchAll(/^\s*import\s[^'";]*?from\s+'([^']+)'/gm)].map((m) => m[1]!);
    for (const s of specs) assert.ok(/^\.\/[a-z-]+\.ts$/.test(s) || s === '../../verifier-core/src/index.ts' || s === 'node:path', `${f}: ${s}`);
    // Code only (comments and string literals removed: the relation names 'readFileSync' and 'process' as tokens to find).
    const code = src.replace(/^\s*\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
    assert.ok(!/\bfs\.|\bos\.|\bprocess\.|readFileSync\(|writeFile/.test(code), f);
  }
  // A P0 whose package.json the engine did not write cannot be derived (pretty canonical JSON is the template form).
  const { P0 } = pairOf();
  assert.equal(text(fileOf(P0.files, 'package.json').bytes), prettyCanonicalJson(JSON.parse(text(fileOf(P0.files, 'package.json').bytes))));
});

// --- HD-0024 T5-A: offline public case (公開形式を模したテスト) ------------------------------------------------------
// The candy-counter bytes in the public-format intake shape. Every repository URL is under .invalid and every commit id
// is made up; a pass shows the code path only, not a verification against a real public repository.

const PUB_LABEL = '公開形式を模したテスト';
const PUB = Object.freeze({
  app: { url: 'https://git.example.invalid/phantom-fixtures/candy-counter-app', commit: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b' },
  dep: 'https://git.example.invalid/phantom-fixtures/candy-feed',
  commits: { before: 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0', after: 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1' },
});

// The public identity rules (HD-0024), restated here independently of reference.ts: content digest of the bytes, and
// the TargetArtifactManifest with the declared, not verified, repository and commit.
const byUtf8 = (a: { path: string }, b: { path: string }) => Buffer.compare(Buffer.from(a.path, 'utf8'), Buffer.from(b.path, 'utf8'));
function publicPackageContentDigest(name: string, version: string, list: readonly EngineFile[]): string {
  const files = list.map((f) => ({ path: f.path, sha256: sha256Hex(f.bytes), size: f.bytes.length, executable: false })).sort(byUtf8);
  return canonicalDigest({ format: 'phantom-repro/public-package-content/v1', name, version, files });
}
function publicTargetArtifactManifest(referenceId: string, name: string, version: string, p: { repositoryUrl: string; commit: string }, list: readonly EngineFile[]): unknown {
  const dirs = new Set<string>();
  for (const f of list) { const parts = f.path.split('/'); for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/')); }
  const entries = [...[...dirs].map((d) => ({ path: d, type: 'directory' })), ...list.map((f) => ({ path: f.path, type: 'file', sha256: sha256Hex(f.bytes), size: f.bytes.length, executable: false }))].sort(byUtf8);
  return {
    formatVersion: 'phantom-repro/target-artifact-manifest/v1', packageName: name, packageVersion: version,
    sourcePackageIntegrity: { kind: 'public_repository', referenceId, repositoryUrl: p.repositoryUrl, commit: p.commit, packageContentDigest: publicPackageContentDigest(name, version, list), assurance: 'DECLARED_NOT_VERIFIED_OFFLINE' },
    entries,
  };
}

// Re-pins every public side from its bytes and provenance (content digest, TargetArtifactManifest, ChangeSet, contract).
function repinPublic(c: Mutable): void {
  for (const side of ['before', 'after'] as const) {
    const d = c.dependencies[side];
    d.packageContentDigest = publicPackageContentDigest(d.name, d.version, d.files);
    d.targetArtifactDigest = canonicalDigest(publicTargetArtifactManifest(c.source.referenceId, d.name, d.version, { repositoryUrl: d.provenance.repository.url, commit: d.provenance.repository.commit }, d.files));
  }
  c.changeSet = { ...c.changeSet, beforeArtifactDigest: c.dependencies.before.targetArtifactDigest, afterArtifactDigest: c.dependencies.after.targetArtifactDigest };
  reseal(c.changeSet);
  c.reproContract = structuredClone(c.reproContract);
  c.reproContract.targetDependencies[0].artifactDigest = c.dependencies.before.targetArtifactDigest;
  reseal(c.reproContract);
}

function publicCase(): Mutable {
  const c = candyCase();
  c.caseId = 'candy-counter-public-format';
  c.source = { kind: 'public_repository', referenceId: def.referenceId, repository: { ...PUB.app }, assurance: { repository: 'DECLARED_NOT_VERIFIED_OFFLINE', license: 'DECLARED_NOT_VERIFIED' } };
  for (const side of ['before', 'after'] as const) {
    const { fixturePackageDigest: _f, ...rest } = c.dependencies[side];
    c.dependencies[side] = { ...rest, provenance: { kind: 'public_repository', repository: { url: PUB.dep, commit: PUB.commits[side] }, assurance: 'DECLARED_NOT_VERIFIED_OFFLINE' } };
  }
  repinPublic(c);
  return c;
}
const pubWith = (f: (c: Mutable) => void, repin = false) => engine((() => { const c = publicCase(); f(c); if (repin) repinPublic(c); return c; })());

test(`T5-A engine (${PUB_LABEL}): a public case gives P0 and P1 = P0 + ChangeSet, verified, NOT_GRANTED`, () => {
  const c = publicCase();
  const pair = pairOf(c);
  assert.equal(pair.executionPermission, 'NOT_GRANTED');
  assert.equal(pair.relation.caseShape, 'dependency-feed-sequence/v1');
  assert.equal(pair.P0.manifest.dependency.artifactDigest, c.dependencies.before.targetArtifactDigest);
  assert.equal(pair.P1.manifest.dependency.artifactDigest, c.dependencies.after.targetArtifactDigest);
  // P1 is P0 with the ChangeSet applied: only package.json differs.
  const derived = applyChangeSetToP0(pair.P0, { name: 'candy-counter', beforeVersion: '1.0.0', afterVersion: '1.1.0' });
  assert.deepEqual(pair.P1.files.map((f) => f.bytes), derived);
  assert.equal(pair.P1.manifest.derivation.rule, 'apply_same_change_set_to_p0');
  assert.equal(pair.P1.manifest.derivation.fromCandidateDigest, pair.P0.candidateDigest);
  assert.equal(pair.P1.manifest.derivation.changeSetDigest, c.changeSet.digest);
  assert.deepEqual(pair.P0.files.filter((f, i) => sha256Hex(f.bytes) !== sha256Hex(pair.P1.files[i]!.bytes)).map((f) => f.path), ['package.json']);
  assert.deepEqual(verifyPhantomPair({ intake: c, policy, codeDigest: CODE_DIGEST }, pair), []);
  // Deterministic; and the public artifact identity differs from the synthetic one, whose golden P0 / P1 stay as they are.
  const again = pairOf(publicCase());
  assert.equal(again.P0.candidateDigest, pair.P0.candidateDigest);
  assert.equal(again.P1.candidateDigest, pair.P1.candidateDigest);
  assert.notEqual(c.dependencies.before.targetArtifactDigest, def.packages[0]!.artifactDigest);
  const synthetic = pairOf();
  assert.equal(synthetic.P0.candidateDigest, 'sha256:2be2f68240e099a96eeef405cf99983a4f31c26ce4d8f263bd26769449aa7d06');
  assert.equal(synthetic.P1.candidateDigest, 'sha256:a5e1c77efc28ce41f4ad5c71f96604a8ff4e5db90005b3a1118a2a8f6d64ea11');
  // The P1 of another declared after commit is another candidate (the provenance reaches the artifact identity).
  const other = pubWith((x) => { x.dependencies.after.provenance.repository.commit = 'c'.repeat(40); }, true);
  assert.ok(other.ok && other.value.P1.candidateDigest !== pair.P1.candidateDigest);
});

test(`T5-A engine negative (${PUB_LABEL}): source kind, identity mixing, provenance and assurance`, () => {
  for (const kind of ['registry', 'npm_registry', 'git', CANARY]) refused(pubWith((c) => { c.source.kind = kind; }), 'dependency_source_identity_unsupported');
  // A synthetic dependency identity in a public case, a public one in a synthetic case.
  refused(pubWith((c) => { c.dependencies.before.fixturePackageDigest = def.packages[0]!.fixturePackageDigest; }), 'dependency_source_identity_unsupported');
  refused(pubWith((c) => { delete c.dependencies.after.provenance; delete c.dependencies.after.packageContentDigest; c.dependencies.after.fixturePackageDigest = def.packages[1]!.fixturePackageDigest; }), 'dependency_source_identity_unsupported');
  refused(engine((() => { const c = candyCase(); c.dependencies.before.provenance = { kind: 'public_repository', repository: { url: PUB.dep, commit: PUB.commits.before }, assurance: 'DECLARED_NOT_VERIFIED_OFFLINE' }; return c; })()), 'dependency_source_identity_unsupported');
  refused(engine((() => { const c = candyCase(); c.source = { ...c.source, repository: { ...PUB.app } }; return c; })()), 'dependency_source_identity_unsupported');
  for (const kind of ['registry', 'synthetic_fixture', CANARY]) refused(pubWith((c) => { c.dependencies.before.provenance.kind = kind; }), 'dependency_source_identity_unsupported');
  // Only DECLARED_NOT_VERIFIED_OFFLINE: a claimed verification is refused, not trusted.
  for (const a of ['VERIFIED', 'VERIFIED_ONLINE', 'NOT_APPLICABLE']) {
    refused(pubWith((c) => { c.dependencies.after.provenance.assurance = a; }), 'provenance_mismatch');
    refused(pubWith((c) => { c.source.assurance = { ...c.source.assurance, repository: a }; }), 'provenance_mismatch');
  }
  // Malformed repository URL or commit.
  for (const url of ['http://git.example.invalid/a/b', `https://${CANARY}:x@git.example.invalid/a`, 'https://git.example.invalid:1/a', 'https://localhost/a'])
    refused(pubWith((c) => { c.dependencies.before.provenance.repository.url = url; }), 'engine_input_invalid');
  for (const commit of ['main', 'a'.repeat(39), 'A'.repeat(40)]) refused(pubWith((c) => { c.dependencies.before.provenance.repository.commit = commit; }), 'engine_input_invalid');
  refused(pubWith((c) => { c.source.repository = { ...c.source.repository, extra: 'x' }; }), 'engine_input_invalid');
  // Before / after source mismatch, the same commit for two versions, and a side declared as the application's source.
  refused(pubWith((c) => { c.dependencies.after.provenance.repository.url = 'https://git.example.invalid/other/candy-feed'; }, true), 'provenance_mismatch');
  refused(pubWith((c) => { c.dependencies.after.provenance.repository.commit = PUB.commits.before; }, true), 'provenance_mismatch');
  refused(pubWith((c) => {
    c.dependencies.before.provenance.repository = { ...PUB.app };
    c.dependencies.after.provenance.repository = { url: PUB.app.url, commit: 'e'.repeat(40) };
  }, true), 'provenance_mismatch');
});

test(`T5-A engine negative (${PUB_LABEL}): tampering, digest mismatch, runtime, relation and P1 derivation`, () => {
  // A changed byte (digests not recomputed), and a declared content digest of the other side.
  refused(pubWith((c) => { const f = c.dependencies.after.files[0]; c.dependencies.after.files[0] = { ...f, bytes: enc.encode(`${text(f.bytes)}\n`) }; }), 'case_dependency_digest_mismatch');
  refused(pubWith((c) => { c.dependencies.after.packageContentDigest = c.dependencies.before.packageContentDigest; }), 'case_dependency_digest_mismatch');
  // The ChangeSet pinned to the synthetic fixture artifacts.
  refused(pubWith((c) => { c.changeSet = { ...c.changeSet, beforeArtifactDigest: def.packages[0]!.artifactDigest, afterArtifactDigest: def.packages[1]!.artifactDigest }; reseal(c.changeSet); }), 'case_dependency_digest_mismatch');
  // Traversal in a dependency side.
  refused(pubWith((c) => { c.dependencies.before.files.push({ path: '../escape.js', bytes: enc.encode('') }); }), 'engine_input_invalid');
  // Unsupported runtime: a CommonJS dependency side (consistently re-pinned).
  refused(pubWith((c) => {
    const list = c.dependencies.after.files as EngineFile[];
    const i = list.findIndex((f) => f.path === 'package.json');
    const pj = JSON.parse(text(list[i]!.bytes));
    pj.type = 'commonjs';
    list[i] = { path: 'package.json', bytes: enc.encode(JSON.stringify(pj)) };
  }, true), 'engine_runtime_unsupported');
  // Unsupported relation: an aliased import of the target dependency (only dependency-feed-sequence/v1 exists).
  refused(pubWith((c) => { editApp(c, DRIVER, (s) => s.replace('import { createCounter }', 'import { createCounter as make }').replace('= createCounter()', '= make()')); }), 'relation_import_unsupported');
  // P1 derivation: a P1 not derived from P0 is refused at verification.
  const c = publicCase();
  const pair = pairOf(c);
  const codes = verifyPhantomPair({ intake: c, policy, codeDigest: CODE_DIGEST }, { ...pair, P1: pair.P0 }).map((f) => f.code);
  assert.ok(codes.length > 0, 'P1 = P0 is not a derivation');
  assert.throws(() => applyChangeSetToP0(pair.P0, { name: 'candy-counter', beforeVersion: '0.9.0', afterVersion: '1.1.0' }), (e: any) => e.failure?.code === 'p1_derivation_invalid');
});
