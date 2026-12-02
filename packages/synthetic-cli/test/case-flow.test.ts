// HD-0023 T3: the CLI case flow (Case Intake -> Phantom Engine -> Four-Cell Plan) over the bundled synthetic case
// package. In-process only: no child process, no network. Nothing is executed; temporary directories are used only for
// the read-boundary negatives (symlinks, unexpected entries) and are removed after each test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { computeArtifactDigest } from '../../verifier-core/src/index.ts';
import { computeCandidateIntegrityManifest } from '../../runner-controller/src/candidate-integrity.ts';
import { executeCandidateRun } from '../../runner-controller/src/candidate-run-orchestrator.ts';
import { REAL_EXECUTION_ENABLED } from '../../runner-controller/src/execution-gate.ts';
import { sourceTreeDigest } from '../../candidate-generator/src/canonical-json.ts';
import {
  CASE_FLOW_LIMITS,
  CaseFlowReadError,
  readCaseFlowSources,
  readCaseFlowSourcesFrom,
  readRegularFile,
  runBundledCaseFlow,
  runCaseFlowFrom,
  readSourceDirectory,
  runCaseFlow,
  runOfflinePublicCaseFlow,
  type CaseFlowResult,
  type CaseFlowSources,
  type OfflinePublicCaseSources,
} from '../src/case-flow.ts';
import { PUBLIC_FORMAT, PUBLIC_FORMAT_LABEL, publicFormatInput } from '../../runner-controller/test/fixtures/case-intake/public-format-case.ts';
import { EXIT } from '../src/labels.ts';
import { cli, tempDir } from './support.ts';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const CANARY = 'PHANTOM-CANARY-T3';
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
type Json = Record<string, any>;

// Golden values of T1 (Case Digest, R0 / R1 bundles) and T2 (P0 / P1 Candidate digests) for candy-counter.
const GOLDEN = Object.freeze({
  caseDigest: 'sha256:7d32b01b215caccfb7aa3f082d9562c9a90bb3217cd25ed0a75bdf5a80441ba0',
  R0: 'sha256:a4e33732a3e7c5fdcccd4e2bef9f64760b20fa0f8bebf56aa7dd545e3cb94f4f',
  R1: 'sha256:00e9b4108fb85d91f21557f7f5dc6ac9164545f9c3c0c3bb4acab1487a787cab',
  P0: 'sha256:67ffc633fc4aa77de6af1d78535105e01a4dea69bd01682dce1c2273c78c8bb1',
  P1: 'sha256:7116763ee6bed0f2f98443a755b5c65d11fd82a5013c59343cc552ff12ab3737',
});

const sources = (): CaseFlowSources => readCaseFlowSources('candy-counter');
const pkgOf = (s: CaseFlowSources): Json => JSON.parse(new TextDecoder().decode(s.casePackage));
const withPackage = (edit: (p: Json) => void): CaseFlowSources => {
  const s = sources();
  const p = pkgOf(s);
  edit(p);
  return { ...s, casePackage: new TextEncoder().encode(JSON.stringify(p)) };
};
const seal = (a: Json): Json => {
  const r = computeArtifactDigest({ ...a, digest: `sha256:${'0'.repeat(64)}` });
  assert.ok(r.ok);
  return { ...a, digest: r.value };
};
// Replaces one case file consistently (text and manifest listing), so the change reaches the stage under test.
const putText = (p: Json, full: string, textValue: string): void => {
  const f = (p.files as Json[]).find((x) => x.path === full);
  if (f === undefined) p.files.push({ path: full, text: textValue });
  else f.text = textValue;
  const [part, rel] = full.startsWith('application/') ? ['application', full.slice('application/'.length)] : ['x', ''];
  if (part !== 'application') throw new Error('test helper: application files only');
  const list = p.manifest.application.files as Json[];
  const bytes = new TextEncoder().encode(textValue);
  const entry = { path: rel, sha256: sha(bytes), size: bytes.length };
  const i = list.findIndex((x) => x.path === rel);
  if (i < 0) list.push(entry);
  else list[i] = entry;
};

function rejected(r: CaseFlowResult, stage: string, code: string): void {
  assert.equal(r.ok, false, `expected ${stage} ${code}`);
  if (r.ok) return;
  assert.equal(r.stage, stage, JSON.stringify(r));
  assert.ok(r.errors.some((e) => e.code === code), `${code} not in ${JSON.stringify(r.errors)}`);
  assert.equal(Object.hasOwn(r, 'summary'), false, 'no partial result');
  const t = JSON.stringify(r.errors);
  assert.ok(!t.includes(CANARY) && !t.includes(REPO), 'an input value or a path leaked into an error');
}

// --- normal path ---------------------------------------------------------------------------------------------------

test('T3 CLI plan: bundled case -> Case Intake -> Phantom Engine -> bound Four-Cell Plan; digests match T1 / T2; NOT_RUN', () => {
  const r = cli(['plan', '--case', 'candy-counter', '--format', 'json']);
  assert.equal(r.code, EXIT.COMPLETED, r.err);
  assert.equal(r.err, '');
  const s = JSON.parse(r.out) as Json;
  assert.deepEqual([s.format, s.stage, s.caseId, s.synthetic, s.executable, s.executionStatus, s.verdict], ['phantom-repro/cli-case-flow/v1', 'plan', 'candy-counter', true, false, 'NOT_RUN', 'NONE']);
  assert.equal(s.intake.caseDigest, GOLDEN.caseDigest);
  assert.deepEqual(s.intake.references, { R0: GOLDEN.R0, R1: GOLDEN.R1 });
  assert.equal(s.engine.P0.candidateDigest, GOLDEN.P0);
  assert.equal(s.engine.P1.candidateDigest, GOLDEN.P1);
  assert.deepEqual([s.engine.P0.derivation, s.engine.P1.derivation], ['generated_from_relation', 'apply_same_change_set_to_p0']);
  assert.deepEqual(s.engine.relation, { caseShape: 'dependency-feed-sequence/v1', driverModule: 'trick-or-treat-tally.js', driverExport: 'tallyBag', factoryExport: 'createCounter', feedMethod: 'add', totalMethod: 'total' });
  // Engine and Runner agree: the bound cells name the Engine's Candidates and the intake's reference bundles.
  const cells = Object.fromEntries((s.plan.cells as Json[]).map((c) => [c.cell, c]));
  assert.equal(cells.R0.bundleDigest, GOLDEN.R0);
  assert.equal(cells.R1.bundleDigest, GOLDEN.R1);
  assert.equal(cells.P0.candidateDigest, GOLDEN.P0);
  assert.equal(cells.P1.candidateDigest, GOLDEN.P1);
  assert.deepEqual([cells.P0.status, cells.P1.status], ['CANDIDATE_BOUND', 'CANDIDATE_BOUND']);
  assert.deepEqual(s.plan.totals, { trials: 24, vms: 24, trialsByCell: { R0: 6, R1: 6, P0: 6, P1: 6 } });
  assert.equal(s.plan.trials.length, 24);
  assert.ok((s.plan.trials as Json[]).every((t) => t.executionStatus === 'NOT_RUN' && /^prc-[0-9a-f]{16}$/.test(t.vmName)));
  // No verdict, no RunRecord, no report: a plan is not a verification result.
  assert.doesNotMatch(r.out, /overallVerdict|"PASS"|runRecord|"measured"|"executable": true/);
});

test('T3 CLI plan: text output names every digest and states NOT_RUN and no verdict; the same input gives the same output', () => {
  const a = cli(['plan', '--case', 'candy-counter']);
  const b = cli(['plan', '--case', 'candy-counter']);
  assert.equal(a.code, EXIT.COMPLETED, a.err);
  assert.equal(a.out, b.out);
  assert.equal(cli(['plan', '--case', 'candy-counter', '--format', 'json']).out, cli(['plan', '--case', 'candy-counter', '--format', 'json']).out);
  for (const line of ['SYNTHETIC CASE | NOT RUN | NOT REAL_OS VERIFIED', `case digest: ${GOLDEN.caseDigest}`, `candidate ${GOLDEN.P0}`, `candidate ${GOLDEN.P1}`, 'plan digest: sha256:',
    'executable: false  execution status: NOT_RUN  verdict: none (nothing ran; no RunRecord exists)'])
    assert.ok(a.out.includes(line), line);
  assert.equal((a.out.match(/ NOT_RUN$/gm) ?? []).length, 24);
  assert.doesNotMatch(a.out, /verdict: PASS|overall verdict/);
});

test('T3 CLI intake / generate: each step stops where it is asked to; help and the existing commands still work', () => {
  const i = JSON.parse(cli(['intake', '--case', 'candy-counter', '--format', 'json']).out) as Json;
  assert.equal(i.intake.caseDigest, GOLDEN.caseDigest);
  assert.equal(i.engine, undefined);
  assert.equal(i.plan, undefined);
  const g = JSON.parse(cli(['generate', '--case', 'candy-counter', '--format', 'json']).out) as Json;
  assert.equal(g.engine.P1.candidateDigest, GOLDEN.P1);
  assert.equal(g.plan, undefined);
  const h = cli(['help']);
  assert.equal(h.code, EXIT.COMPLETED);
  assert.match(h.out, /plan --case candy-counter/);
  assert.equal(cli(['--help']).code, EXIT.COMPLETED);
  // The existing commands: list is unchanged and the synthetic verification still gives its synthetic PASS.
  const l = cli(['list']);
  assert.equal(l.code, EXIT.PASS);
  assert.match(l.out, /case: candy-counter/);
});

test('T3: synthetic verification and the plan stay separate results (the plan never reaches the Verifier or a run entry)', (t) => {
  const out = path.join(tempDir(t), 'bundle');
  const run = cli(['run', '--case', 'candy-counter', '--out', out]);
  assert.equal(run.code, EXIT.PASS, run.err);
  assert.match(run.out, /overall verdict: PASS \(SYNTHETIC, NOT REAL_OS VERIFIED\)/);
  assert.match(run.out, /Task B Runner: NOT_INTEGRATED/);
  const plan = cli(['plan', '--case', 'candy-counter']);
  assert.doesNotMatch(plan.out, /overall verdict|RunRecords verified/);
  // Execution stays refused whatever it is handed, and the gate constant is unchanged.
  const r = runCaseFlow(sources(), 'plan');
  assert.ok(r.ok && r.plan !== undefined);
  for (const a of [r.plan, r.summary, { plan: r.plan }]) assert.equal(executeCandidateRun(a).result, 'REFUSED');
  assert.equal(REAL_EXECUTION_ENABLED, false);
});

// --- static policy and engine code digest --------------------------------------------------------------------------

test('T3 code digest: the CLI digest is the generator sourceTreeDigest and equals the Runner integrity manifest generator code digest', () => {
  const r = runCaseFlow(sources(), 'generate');
  assert.ok(r.ok && r.summary.engine !== undefined);
  const integrity = computeCandidateIntegrityManifest(REPO);
  assert.ok(integrity.ok);
  assert.equal(r.summary.engine.codeDigest, integrity.manifest.generatorCodeDigest);
  const dir = path.join(REPO, 'packages/candidate-generator/src');
  const independent = sourceTreeDigest(fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => ({ path: `src/${f}`, bytes: new Uint8Array(fs.readFileSync(path.join(dir, f))) })));
  assert.equal(r.summary.engine.codeDigest, independent);
  assert.equal(r.summary.engine.staticPolicySha256, 'faf2788774e07ed3e4a4f244ad7b375140dd72cf6f568114457736ebce17006a');
});

test('T3 negative: a changed static policy, an injected policy object and a changed or reordered generator source are refused', () => {
  const s = sources();
  const flipped = new Uint8Array(s.staticPolicy);
  flipped[10] = flipped[10]! ^ 1;
  rejected(runCaseFlow({ ...s, staticPolicy: flipped }, 'generate'), 'static_policy', 'static_policy_mismatch');
  rejected(runCaseFlow({ ...s, staticPolicy: { sha256: 'faf2788774e07ed3e4a4f244ad7b375140dd72cf6f568114457736ebce17006a' } as never }, 'generate'), 'static_policy', 'static_policy_not_loaded');
  rejected(runCaseFlow({ ...s, staticPolicy: new TextEncoder().encode(`{"policyFormat":"${CANARY}"}`) }, 'plan'), 'static_policy', 'static_policy_mismatch');
  // The generator source changed while the flow ran (the recorded digest would not name the code that generated).
  const changed = s.generatorSources.map((f, i) => (i === 0 ? { path: f.path, bytes: new TextEncoder().encode(`${new TextDecoder().decode(f.bytes)}// edit\n`) } : f));
  rejected(runCaseFlow(s, 'generate', () => changed), 'engine_code_digest', 'engine_code_changed');
  assert.ok(runCaseFlow(s, 'generate', () => s.generatorSources).ok);
  // Listings the rule does not produce.
  for (const list of [[], [...s.generatorSources].reverse(), [...s.generatorSources, s.generatorSources[0]!], [{ path: 'src/../x.ts', bytes: new Uint8Array() }], [{ path: 'src/notes.md', bytes: new Uint8Array() }]])
    rejected(runCaseFlow({ ...s, generatorSources: list }, 'generate'), 'engine_code_digest', 'generator_source_listing_invalid');
});

// --- case package, contract, runtime, relation, mixing and limits --------------------------------------------------

test('T3 negative: invalid or tampered case packages are refused at the package or intake step', () => {
  rejected(runCaseFlow({ ...sources(), casePackage: new TextEncoder().encode(`{${CANARY}`) }, 'intake'), 'case_package', 'case_package_not_json');
  rejected(runCaseFlow(withPackage((p) => { p[CANARY] = 1; }), 'intake'), 'case_package', 'case_package_schema_invalid');
  rejected(runCaseFlow(withPackage((p) => { p.caseId = 'other-case'; }), 'intake'), 'case_package', 'case_package_id_mismatch');
  rejected(runCaseFlow(withPackage((p) => { p.synthetic = false; }), 'intake'), 'case_package', 'case_package_not_synthetic');
  rejected(runCaseFlow(withPackage((p) => { p.fixtureFormat = 'v2'; }), 'intake'), 'case_package', 'case_package_format_unsupported');
  rejected(runCaseFlow(withPackage((p) => { p.files[0].bytes = CANARY; }), 'intake'), 'case_package', 'case_package_schema_invalid');
  rejected(runCaseFlow({ ...sources(), casePackage: new Uint8Array(CASE_FLOW_LIMITS.maxCasePackageBytes + 1) }, 'intake'), 'case_package', 'case_package_too_large');
  // Digest mismatch: a file text changed without its listing.
  rejected(runCaseFlow(withPackage((p) => { p.files[0].text = `${p.files[0].text}// ${CANARY}\n`; }), 'intake'), 'case_intake', 'file_size_mismatch');
  // Path traversal and an undeclared file.
  rejected(runCaseFlow(withPackage((p) => { p.files.push({ path: 'application/../escape.js', text: CANARY }); }), 'intake'), 'case_intake', 'path_traversal');
  rejected(runCaseFlow(withPackage((p) => { p.files.push({ path: 'application/extra.js', text: CANARY }); }), 'intake'), 'case_intake', 'file_not_declared');
  // An invalid ChangeSet (changed without its seal) and a ChangeSet that does not match the dependency bytes.
  rejected(runCaseFlow(withPackage((p) => { p.manifest.changeSet.afterVersion = '1.2.0'; }), 'intake'), 'case_intake', 'change_set_invalid');
  rejected(runCaseFlow(withPackage((p) => { p.manifest.changeSet = seal({ ...p.manifest.changeSet, afterArtifactDigest: `sha256:${'1'.repeat(64)}` }); }), 'intake'), 'case_intake', 'change_set_digest_mismatch');
});

test('T3 negative: unsupported runtime, plan limits, unsupported relation and reference mixing are refused before any plan', () => {
  rejected(runCaseFlow(withPackage((p) => { p.runtimeProfile = seal({ ...p.runtimeProfile, runtime: { kind: 'python', version: '3.12.0' } }); }), 'plan'), 'plan_draft', 'runtime_not_supported');
  rejected(runCaseFlow(withPackage((p) => { p.runtimeProfile = { ...p.runtimeProfile, supportStatus: 'unsupported' }; }), 'plan'), 'plan_draft', 'runtime_profile_invalid');
  rejected(runCaseFlow(withPackage((p) => { p.runnerLimits.maxTrials = 23; }), 'plan'), 'plan_draft', 'plan_exceeds_authorized_trials');
  rejected(runCaseFlow(withPackage((p) => { p.runnerLimits.runBudgetMs = 143999; }), 'plan'), 'plan_draft', 'plan_exceeds_run_budget');
  rejected(runCaseFlow(withPackage((p) => { p.runnerLimits[CANARY] = 1; }), 'plan'), 'plan_draft', 'limits_invalid');
  // A driver with logic beyond the relation is not converted (Case Intake accepts it, the Engine refuses).
  const driver = (p: Json) => (p.files as Json[]).find((f) => f.path === 'application/trick-or-treat-tally.js')!.text as string;
  rejected(runCaseFlow(withPackage((p) => putText(p, 'application/trick-or-treat-tally.js', driver(p).replace('counter.add(item);', 'if (item.skip) continue;\n      counter.add(item);'))), 'generate'),
    'phantom_engine', 'relation_shape_unsupported');
  // The reference holds what the template would generate: the Candidate would copy reference content -> refused.
  const ok = runCaseFlow(sources(), 'generate');
  assert.ok(ok.ok && ok.pair !== undefined);
  const entry = new TextDecoder().decode(ok.pair.P0.files.find((f) => f.path === 'src/phantom-entry.mjs')!.bytes);
  const mixed = runCaseFlow(withPackage((p) => putText(p, 'application/notes.txt', entry)), 'plan');
  rejected(mixed, 'phantom_engine', 'engine_candidate_invalid');
  rejected(mixed, 'phantom_engine', 'reference_file_copy');
});

// --- the read boundary ---------------------------------------------------------------------------------------------

test('T3 read boundary: regular files only, no symlink (file or directory), no unexpected entry, size limits', (t) => {
  const base = fs.realpathSync(tempDir(t));
  const file = path.join(base, 'a.ts');
  fs.writeFileSync(file, 'export {};\n');
  assert.equal(new TextDecoder().decode(readRegularFile(file, 64, 'x')), 'export {};\n');
  const expectCode = (fn: () => unknown, code: string) => assert.throws(fn, (e: unknown) => e instanceof CaseFlowReadError && e.code === code, code);
  fs.symlinkSync(file, path.join(base, 'link.ts'));
  expectCode(() => readRegularFile(path.join(base, 'link.ts'), 64, 'x'), 'x:symlink');
  expectCode(() => readRegularFile(file, 4, 'x'), 'x:too_large');
  expectCode(() => readRegularFile(path.join(base, 'missing.ts'), 64, 'x'), 'x:unreadable');
  expectCode(() => readRegularFile(base, 64, 'x'), 'x:not_a_file');
  fs.symlinkSync(base, path.join(path.dirname(base), `${path.basename(base)}-linkdir`));
  t.after(() => fs.rmSync(path.join(path.dirname(base), `${path.basename(base)}-linkdir`), { force: true }));
  expectCode(() => readRegularFile(path.join(path.dirname(base), `${path.basename(base)}-linkdir`, 'a.ts'), 64, 'x'), 'x:link_on_path');
  // The source directory rule: a link, a sub-directory or a non-.ts file refuses the whole read.
  const src = path.join(base, 'src');
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, 'one.ts'), 'export const one = 1;\n');
  assert.deepEqual(readSourceDirectory(src).map((f) => f.path), ['src/one.ts']);
  fs.symlinkSync(path.join(src, 'one.ts'), path.join(src, 'two.ts'));
  expectCode(() => readSourceDirectory(src), 'generator_source:symlink');
  fs.rmSync(path.join(src, 'two.ts'));
  fs.mkdirSync(path.join(src, 'nested'));
  expectCode(() => readSourceDirectory(src), 'generator_source:unexpected_entry');
  fs.rmSync(path.join(src, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(src, 'notes.md'), 'x');
  expectCode(() => readSourceDirectory(src), 'generator_source:unexpected_entry');
  expectCode(() => readSourceDirectory(path.join(path.dirname(base), `${path.basename(base)}-linkdir`)), 'generator_source:link_or_not_directory');
  expectCode(() => readCaseFlowSources(`../${CANARY}` as never), 'case_package:unknown');
});

test('T3 CLI arguments: only bundled case ids, known formats and known flags; errors print codes, never values', () => {
  for (const argv of [['plan'], ['plan', '--case'], ['plan', '--case', 'candy-counter', '--format', 'xml'], ['plan', '--case', 'candy-counter', '--out', '/tmp/x'],
    ['plan', '--case', 'candy-counter', '--execute', 'yes'], ['plan', '--case', 'candy-counter', '--case', 'candy-counter'], ['intake', '--policy', '/etc/passwd'], ['help', 'extra']])
    assert.equal(cli(argv).code, EXIT.USAGE, argv.join(' '));
  for (const id of ['../fixtures/candy-counter.case-package.json', '/etc/passwd', `candy-counter/${CANARY}`, 'Candy-Counter']) {
    const r = cli(['plan', '--case', id]);
    assert.equal(r.code, EXIT.USAGE, id);
    assert.ok(!r.err.includes(CANARY) && !r.out.includes(CANARY));
  }
});

// --- HD-0023 T4: the same flow under an explicit repository root ----------------------------------------------------

test('T4 case flow from a repository root: the same sources and the same result as the CLI entry', () => {
  const a = readCaseFlowSources('candy-counter');
  const b = readCaseFlowSourcesFrom(REPO, 'candy-counter');
  assert.deepEqual(b, a);
  const x = runBundledCaseFlow('candy-counter', 'plan');
  const y = runCaseFlowFrom(REPO, 'candy-counter', 'plan');
  assert.ok(x.ok && y.ok);
  assert.deepEqual(y.summary, x.summary);
  assert.equal(y.summary.plan?.planDigest, x.summary.plan?.planDigest);
});

test('T4 negative: a relative, missing, linked or incomplete repository root is refused before anything is read', (t) => {
  const code = (fn: () => unknown, c: string) => assert.throws(fn, (e: unknown) => e instanceof CaseFlowReadError && e.code === c, c);
  code(() => readCaseFlowSourcesFrom('packages/..', 'candy-counter'), 'repository_root:not_absolute');
  code(() => readCaseFlowSourcesFrom('', 'candy-counter'), 'repository_root:not_absolute');
  code(() => readCaseFlowSourcesFrom(REPO, `../${CANARY}` as never), 'case_package:unknown');
  const base = fs.realpathSync(tempDir(t));
  code(() => readCaseFlowSourcesFrom(path.join(base, 'missing'), 'candy-counter'), 'repository_root:layout_missing');
  code(() => readCaseFlowSourcesFrom(base, 'candy-counter'), 'repository_root:layout_missing');
  // A root that is a symbolic link to the repository.
  const link = path.join(base, 'repo-link');
  fs.symlinkSync(REPO, link);
  code(() => readCaseFlowSourcesFrom(link, 'candy-counter'), 'repository_root:link_or_not_directory');
  // A root whose layout directories are links (the case packages pointing elsewhere).
  const fake = path.join(base, 'fake');
  for (const d of ['packages/synthetic-cli', 'packages/candidate-generator/fixtures/config', 'packages/candidate-generator/src']) fs.mkdirSync(path.join(fake, d), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'packages/synthetic-cli/fixtures'), path.join(fake, 'packages/synthetic-cli/fixtures'));
  code(() => readCaseFlowSourcesFrom(fake, 'candy-counter'), 'repository_root:layout_invalid');
  // A complete but empty layout: the files are missing -> refused by the file reader.
  fs.rmSync(path.join(fake, 'packages/synthetic-cli/fixtures'));
  fs.mkdirSync(path.join(fake, 'packages/synthetic-cli/fixtures'));
  code(() => readCaseFlowSourcesFrom(fake, 'candy-counter'), 'case_package:unreadable');
  const r = (() => { try { return runCaseFlowFrom(fake, 'candy-counter', 'plan'); } catch (e) { return e; } })();
  assert.ok(r instanceof CaseFlowReadError && !r.code.includes(base));
});

// --- HD-0024 T5-A: the case flow on an offline public case supplied in memory (公開形式を模したテスト) -----------------
// The candy-counter bytes in the Case Package v2 public format, repository URLs under .invalid and made-up commit ids.
// A pass shows the public-format code path only; it is not a verification against a real public repository.

const bundledPlanning = () => {
  const j = JSON.parse(new TextDecoder().decode(sources().casePackage)) as Json;
  return { runtimeProfile: j.runtimeProfile, runnerLimits: j.runnerLimits };
};
const publicSources = (edit?: (c: { manifest: Json; files: { path: string; bytes: Uint8Array }[] }) => void): OfflinePublicCaseSources => {
  const c = publicFormatInput();
  edit?.(c);
  const s = sources();
  return { casePackage: { manifest: c.manifest, files: c.files, ...bundledPlanning() }, staticPolicy: s.staticPolicy, generatorSources: s.generatorSources };
};

test(`T5-A public flow (${PUBLIC_FORMAT_LABEL}): intake, generate and plan on caller-supplied bytes; declared, not verified; NOT_RUN`, () => {
  const plan = runOfflinePublicCaseFlow(publicSources(), 'plan');
  assert.ok(plan.ok, plan.ok ? '' : JSON.stringify(plan.errors));
  if (!plan.ok) return;
  const s = plan.summary;
  assert.equal(s.synthetic, false);
  assert.equal(s.executable, false);
  assert.equal(s.executionStatus, 'NOT_RUN');
  assert.equal(s.verdict, 'NONE');
  assert.equal(s.intake.source.kind, 'public_repository');
  assert.equal(s.intake.source.repositoryAssurance, 'DECLARED_NOT_VERIFIED_OFFLINE');
  assert.deepEqual(s.provenance, {
    assurance: 'DECLARED_NOT_VERIFIED_OFFLINE',
    application: { url: PUBLIC_FORMAT.app.url, commit: PUBLIC_FORMAT.app.commit },
    dependencies: { before: { url: PUBLIC_FORMAT.dependency.url, commit: PUBLIC_FORMAT.dependency.before }, after: { url: PUBLIC_FORMAT.dependency.url, commit: PUBLIC_FORMAT.dependency.after } },
  });
  assert.equal(s.engine!.relation.caseShape, 'dependency-feed-sequence/v1');
  assert.equal(s.engine!.P1.derivation, 'apply_same_change_set_to_p0');
  assert.ok(s.plan!.trials.every((t) => t.executionStatus === 'NOT_RUN'));
  assert.equal(plan.plan!.executable, false);
  // Not the synthetic case: other digests; the synthetic goldens stay as they are.
  assert.notEqual(s.intake.caseDigest, GOLDEN.caseDigest);
  assert.notEqual(s.engine!.P0.candidateDigest, GOLDEN.P0);
  assert.equal(runCaseFlow(sources(), 'plan').ok && (runCaseFlow(sources(), 'plan') as Extract<CaseFlowResult, { ok: true }>).summary.engine!.P0.candidateDigest, GOLDEN.P0);
  // Deterministic, and each stage stops where asked.
  const again = runOfflinePublicCaseFlow(publicSources(), 'plan');
  assert.ok(again.ok && again.summary.plan!.planDigest === s.plan!.planDigest);
  const i = runOfflinePublicCaseFlow(publicSources(), 'intake');
  assert.ok(i.ok && i.summary.engine === undefined && i.summary.plan === undefined && i.summary.intake.caseDigest === s.intake.caseDigest);
  const g = runOfflinePublicCaseFlow(publicSources(), 'generate');
  assert.ok(g.ok && g.summary.engine!.P1.candidateDigest === s.engine!.P1.candidateDigest && g.summary.plan === undefined);
  // The summary holds no file bytes or source text.
  assert.ok(!JSON.stringify(s).includes('createCounter('));
});

test(`T5-A public flow negative (${PUBLIC_FORMAT_LABEL}): kind separation, shape, tampering, policy and stage`, () => {
  const codes = (r: { ok: boolean; errors?: readonly { code: string }[] }) => (r.ok ? [] : r.errors!.map((e) => e.code));
  // The public flow refuses the synthetic case; the bundled flow refuses a public one.
  const syn = JSON.parse(new TextDecoder().decode(sources().casePackage)) as Json;
  const synFiles = (syn.files as Json[]).map((f) => ({ path: f.path, bytes: new TextEncoder().encode(f.text) }));
  const s = sources();
  assert.deepEqual(codes(runOfflinePublicCaseFlow({ casePackage: { manifest: syn.manifest, files: synFiles, runtimeProfile: syn.runtimeProfile, runnerLimits: syn.runnerLimits }, staticPolicy: s.staticPolicy, generatorSources: s.generatorSources }, 'intake')), ['case_package_not_public']);
  const pub = publicFormatInput();
  const asBundled = { ...syn, manifest: pub.manifest, files: pub.files.map((f) => ({ path: f.path, text: new TextDecoder().decode(f.bytes) })) };
  assert.deepEqual(codes(runCaseFlow({ ...s, casePackage: new TextEncoder().encode(JSON.stringify(asBundled)) }, 'intake')), ['case_package_not_synthetic']);
  // Shape: no path or URL in place of bytes, no extra field.
  for (const bad of [{ ...publicSources().casePackage, files: [{ path: 'application/package.json', bytes: 'x' }] }, { ...publicSources().casePackage, url: 'https://git.example.invalid/a/b' }, { ...publicSources().casePackage, files: [] }, null])
    assert.deepEqual(codes(runOfflinePublicCaseFlow({ ...publicSources(), casePackage: bad as never }, 'intake')), ['case_package_schema_invalid']);
  assert.deepEqual(codes(runOfflinePublicCaseFlow(publicSources(), 'run' as never)), ['stage_unknown']);
  // Tampering after sealing: one changed dependency byte.
  const t = runOfflinePublicCaseFlow(publicSources((c) => { const i = c.files.findIndex((f) => f.path.startsWith('dependencies/after/') && f.path.endsWith('.js')); const b = new Uint8Array(c.files[i]!.bytes); b[0] = b[0]! ^ 1; c.files[i] = { ...c.files[i]!, bytes: b }; }), 'generate');
  assert.ok(!t.ok && t.stage === 'case_intake' && codes(t).includes('file_sha256_mismatch'));
  // A changed static policy or generator source is refused as in the bundled flow.
  const changedPolicy = runOfflinePublicCaseFlow({ ...publicSources(), staticPolicy: new Uint8Array([...publicSources().staticPolicy, 0x20]) }, 'generate');
  assert.ok(!changedPolicy.ok && changedPolicy.stage === 'static_policy');
  const changedSource = runOfflinePublicCaseFlow(publicSources(), 'generate', () => publicSources().generatorSources.map((f, i) => (i === 0 ? { ...f, bytes: new Uint8Array([...f.bytes, 0x20]) } : f)));
  assert.ok(!changedSource.ok && codes(changedSource).includes('engine_code_changed'));
  // The caller's buffers are copied: editing them afterwards does not change a returned intake.
  const src = publicSources();
  const r = runOfflinePublicCaseFlow(src, 'intake');
  { const b0 = src.casePackage.files[0]!.bytes as Uint8Array; b0[0] = b0[0]! ^ 1; }
  assert.ok(r.ok && r.intake.referenceApp.files.every((f) => f.bytes !== src.casePackage.files[0]!.bytes));
  // No value is echoed.
  const leak = runOfflinePublicCaseFlow(publicSources((c) => { c.manifest.dependencies.before.provenance.repository.url = `https://${CANARY.toLowerCase()}.invalid/a/b`; }), 'intake');
  assert.ok(!leak.ok && !JSON.stringify(leak).toLowerCase().includes(CANARY.toLowerCase()));
});

// --- HD-0025 T5-B3: the real OSS offline flow (Case Package v3) on the synthetic v3 case (公開形式を模したテスト) -------
import { runRealOssOfflineCaseFlow } from '../src/case-flow.ts';
import { SYNTHETIC_V3_LABEL, syntheticV3Input } from '../../runner-controller/test/fixtures/case-intake/real-oss-case.ts';

const v3Limits = () => ({ ...bundledPlanning().runnerLimits, maxTrials: 48, maxVms: 48, runBudgetMs: 288000 });
const v3Sources = (edit?: (c: { manifest: Json; files: { path: string; bytes: Uint8Array }[] }) => void): OfflinePublicCaseSources => {
  const c = syntheticV3Input();
  edit?.(c);
  const s = sources();
  return { casePackage: { manifest: c.manifest, files: c.files, runtimeProfile: bundledPlanning().runtimeProfile, runnerLimits: v3Limits() }, staticPolicy: s.staticPolicy, generatorSources: s.generatorSources };
};

test(`T5-B3 real OSS flow (${SYNTHETIC_V3_LABEL}): intake, generate and plan; authored harness declared; NOT_RUN, verdict NONE`, () => {
  const r = runRealOssOfflineCaseFlow(v3Sources(), 'plan');
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.errors));
  if (!r.ok) return;
  const s = r.summary;
  assert.equal(s.synthetic, false);
  assert.equal(s.executable, false);
  assert.equal(s.executionStatus, 'NOT_RUN');
  assert.equal(s.verdict, 'NONE');
  assert.equal(s.intake.source.kind, 'authored_harness');
  assert.equal(s.provenance.assurance, 'DECLARED_NOT_VERIFIED_OFFLINE');
  assert.equal(s.provenance.harness.authoredBy, 'agent');
  assert.deepEqual(s.provenance.dependencies.after.attachments, ['index.d.ts', 'license', 'readme.md']);
  assert.deepEqual(s.engine!.relation, { caseShape: 'dependency-pure-function/v1', driverModule: 'call-target.js', driverExport: 'callTarget', importForm: 'default', inputKey: 'input', resultField: 'output' });
  assert.equal(s.engine!.P1.derivation, 'apply_same_change_set_to_p0');
  assert.equal(s.plan!.trials.length, 48);
  assert.ok(s.plan!.trials.every((t) => t.executionStatus === 'NOT_RUN'));
  assert.equal(r.plan!.executable, false);
  const again = runRealOssOfflineCaseFlow(v3Sources(), 'plan');
  assert.ok(again.ok && again.summary.plan!.planDigest === s.plan!.planDigest);
  // Each stage stops where it is asked to.
  const i = runRealOssOfflineCaseFlow(v3Sources(), 'intake');
  assert.ok(i.ok && i.summary.engine === undefined && i.summary.plan === undefined);
});

test(`T5-B3 real OSS flow negative (${SYNTHETIC_V3_LABEL}): kind separation between the three flows, shape and tampering`, () => {
  const codes = (r: { ok: boolean; errors?: readonly { code: string }[] }) => (r.ok ? [] : r.errors!.map((e) => e.code));
  // A v3 case is refused by the bundled and the v2 flows; a v2 or synthetic case by the v3 flow.
  assert.deepEqual(codes(runOfflinePublicCaseFlow(v3Sources(), 'intake')), ['case_package_not_public']);
  const pub = publicSources();
  assert.deepEqual(codes(runRealOssOfflineCaseFlow(pub, 'intake')), ['case_package_not_real_oss']);
  const syn = JSON.parse(new TextDecoder().decode(sources().casePackage)) as Json;
  const s = sources();
  assert.deepEqual(codes(runRealOssOfflineCaseFlow({ casePackage: { manifest: syn.manifest, files: (syn.files as Json[]).map((f) => ({ path: f.path, bytes: new TextEncoder().encode(f.text) })), runtimeProfile: syn.runtimeProfile, runnerLimits: syn.runnerLimits }, staticPolicy: s.staticPolicy, generatorSources: s.generatorSources }, 'intake')), ['case_package_not_real_oss']);
  const c = syntheticV3Input();
  const asBundled = { ...syn, manifest: c.manifest, files: c.files.map((f) => ({ path: f.path, text: new TextDecoder().decode(f.bytes) })) };
  assert.deepEqual(codes(runCaseFlow({ ...s, casePackage: new TextEncoder().encode(JSON.stringify(asBundled)) }, 'intake')), ['case_package_not_synthetic']);
  // Shape and tampering.
  assert.deepEqual(codes(runRealOssOfflineCaseFlow({ ...v3Sources(), casePackage: { ...v3Sources().casePackage, url: 'https://git.example.invalid/a/b' } as never }, 'intake')), ['case_package_schema_invalid']);
  const t = runRealOssOfflineCaseFlow(v3Sources((x) => { const k = x.files.findIndex((f) => f.path === 'dependencies/after/license'); const b = new Uint8Array(x.files[k]!.bytes); b[0] = b[0]! ^ 1; x.files[k] = { ...x.files[k]!, bytes: b }; }), 'generate');
  assert.ok(!t.ok && t.stage === 'case_intake' && codes(t).includes('file_sha256_mismatch'));
  const changedSource = runRealOssOfflineCaseFlow(v3Sources(), 'generate', () => v3Sources().generatorSources.map((f, k) => (k === 0 ? { ...f, bytes: new Uint8Array([...f.bytes, 0x20]) } : f)));
  assert.ok(!changedSource.ok && codes(changedSource).includes('engine_code_changed'));
  assert.deepEqual(codes(runRealOssOfflineCaseFlow(v3Sources(), 'run' as never)), ['stage_unknown']);
});

// --- HD-0025 T5-B3: the real strip-final-newline source through the real OSS offline flow (nothing executed) ---------
import { REAL_STRIP, realStripInput } from '../../runner-controller/test/fixtures/case-intake/real-oss-case.ts';

test('T5-B3 real source flow: plan bound, NOT_RUN, verdict NONE; provenance declared, not verified', () => {
  const c = realStripInput();
  const s = sources();
  const r = runRealOssOfflineCaseFlow({ casePackage: { manifest: c.manifest, files: c.files, runtimeProfile: bundledPlanning().runtimeProfile, runnerLimits: v3Limits() }, staticPolicy: s.staticPolicy, generatorSources: s.generatorSources }, 'plan');
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.errors));
  if (!r.ok) return;
  assert.equal(r.summary.executionStatus, 'NOT_RUN');
  assert.equal(r.summary.verdict, 'NONE');
  assert.equal(r.summary.executable, false);
  assert.equal(r.summary.provenance.assurance, 'DECLARED_NOT_VERIFIED_OFFLINE');
  assert.deepEqual(r.summary.provenance.dependencies.before, { url: REAL_STRIP.url, commit: REAL_STRIP.before.commit, license: 'MIT', attachments: ['license', 'readme.md'] });
  assert.deepEqual(r.summary.provenance.dependencies.after, { url: REAL_STRIP.url, commit: REAL_STRIP.after.commit, license: 'MIT', attachments: ['index.d.ts', 'license', 'readme.md'] });
  assert.equal(r.summary.provenance.harness.kind, 'authored_harness');
  assert.equal(r.summary.plan!.status, 'CANDIDATES_BOUND');
  assert.ok(r.summary.plan!.trials.every((t) => t.executionStatus === 'NOT_RUN'));
  assert.ok(!JSON.stringify(r.summary).includes('stripFinalNewline('), 'no dependency source text in the summary');
});
