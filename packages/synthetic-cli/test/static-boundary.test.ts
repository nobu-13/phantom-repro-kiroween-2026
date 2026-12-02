// AC7 / AC8 static boundary: the CLI source uses no network, no child process, no dynamic code execution,
// no Task B Runner and never writes the runner_recorded provenance value itself. A static scan of the source
// files only; it cannot prove the absence of every indirect path, it fixes what the source may import and call.
// HD-0023 T3 addendum (docs/design/core/stage2/decisions/HD-0023-T3-addendum.md, changed rule, reported): case-flow.ts
// alone may import exactly five pure product modules; every other Runner or Generator module stays refused.
// WP-M1-L1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY, changed rule, reported): local-flow.ts alone may import
// exactly the local synthetic execution adapter (one Runner module); it never imports the fixture loader (cases.ts), so no
// hand-written fixture observation can reach the local flow.
// WP-M1-L2 Stage 2A (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2A_CODE_ONLY, changed rule, reported): two more exact
// statements: local-flow.ts may import only issueLocalRealPort from the local process port (refused while either
// execution permission is false), and bundle.ts may import only compareLocalObservations from the adapter (to recompute
// the local comparison of a bundle). No other file and no other name; the CLI names no Runner module at all.
// WP-M1-L2 Stage 2B prep (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2B_PREP_CODE_ONLY, changed rule, reported): the
// statement that imports issueLocalRealPort moves from local-flow.ts to the new human entry local-real-run.ts (which may also
// import node:os, to list the run roots left in the OS tmpdir). No test file imports local-real-run.ts except for its pure
// localRealRunEntryRules; no npm script names it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC = new URL('../src/', import.meta.url);
const sources = fs.readdirSync(SRC).filter((f) => f.endsWith('.ts')).sort();
const text = (file: string): string => fs.readFileSync(new URL(file, SRC), 'utf8');

const EXPECTED_SOURCES = ['assemble.ts', 'bin.ts', 'bundle.ts', 'case-flow.ts', 'cases.ts', 'cli.ts', 'labels.ts', 'local-flow.ts', 'local-real-run.ts', 'verify.ts'];
const M1_IMPORTER = 'local-flow.ts';
const M1_IMPORT = '../../runner-controller/src/local-synthetic-execution.ts';
const M2_REAL_IMPORT = '../../runner-controller/src/local-synthetic-real-port.ts';
// The exact Stage 2A statements (file -> statement).
const M2_STATEMENTS: Readonly<Record<string, string>> = Object.freeze({
  'local-real-run.ts': `import { issueLocalRealPort } from '${M2_REAL_IMPORT}';`,
  'bundle.ts': `import { compareLocalObservations } from '${M1_IMPORT}';`,
});
const ALLOWED_IMPORTS = new Set(['node:fs', 'node:path', 'node:crypto', '../../verifier-core/src/index.ts']);
// HD-0023 T3 addendum §2: these exact specifiers, in case-flow.ts only.
const T3_IMPORTS = new Set([
  '../../runner-controller/src/case-intake.ts',
  '../../runner-controller/src/four-cell-plan.ts',
  '../../candidate-generator/src/phantom-engine.ts',
  '../../candidate-generator/src/static-policy.ts',
  '../../candidate-generator/src/canonical-json.ts',
]);
const T3_IMPORTER = 'case-flow.ts';
const T3_RUNNER_IMPORTS = [...T3_IMPORTS].filter((s) => s.includes('runner-controller/'));
const FORBIDDEN = [
  /child_process/, /node:(net|http|https|http2|dgram|dns|tls|vm|worker_threads|cluster|inspector)\b/, /\bfetch\s*\(/,
  /\bimport\s*\(/, /\beval\s*\(/, /new\s+Function\b/, /\bWebSocket\b/, /\bXMLHttpRequest\b/, /\brequire\s*\(/,
  /process\.env/, /\bspawn\b|\bexecFile\b|\bexecSync\b|\bfork\s*\(/, /limactl|\blima\b/i,
  /runner_recorded/, /'measured'/, /setTimeout|setInterval/,
  // Execution gates, flags and measured evidence are never named by the CLI.
  /REAL_EXECUTION_ENABLED|executeCandidateRun|execution-gate|measured-evidence|candidate-executor|lima-backend/,
];

const specifiersOf = (source: string): string[] => [...source.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'([^']+)'/gm)].map((m) => m[1]!);

// Every rule of this boundary for one source file; an empty list means the file is inside the boundary.
function violations(file: string, source0: string): string[] {
  const out: string[] = [];
  // The one Stage 2A statement of this file (exactly as written, at the start of a line) is taken out before every rule.
  const m2 = M2_STATEMENTS[file];
  const source = m2 === undefined ? source0 : source0.split('\n').filter((l) => l !== m2).join('\n');
  for (const specifier of specifiersOf(source)) {
    const t3 = file === T3_IMPORTER && T3_IMPORTS.has(specifier);
    const m1 = file === M1_IMPORTER && specifier === M1_IMPORT;
    const entryOs = file === 'local-real-run.ts' && specifier === 'node:os';
    if (!ALLOWED_IMPORTS.has(specifier) && !/^\.\/[a-z-]+\.ts$/.test(specifier) && !t3 && !m1 && !entryOs) out.push(`import:${specifier}`);
    // The local flow may name only a type of cases.ts (erased); a value import would reach the fixture loader.
    if (file === M1_IMPORTER && specifier === './cases.ts' && !/^\s*import\s+type\s[^;]*from\s+'\.\/cases\.ts'/m.test(source)) out.push('local_flow_imports_fixture_loader');
  }
  for (const pattern of FORBIDDEN) if (pattern.test(source)) out.push(String(pattern));
  // The Runner is named only by the two approved import statements of case-flow.ts (the former /runner-controller\//
  // rule, with exactly these two exceptions).
  let rest = source;
  if (file === T3_IMPORTER) for (const s of T3_RUNNER_IMPORTS) rest = rest.split(`from '${s}';`).join('');
  if (file === M1_IMPORTER) rest = rest.split(`from '${M1_IMPORT}';`).join('');
  if (/runner-controller\//.test(rest)) out.push('runner-controller/');
  return out;
}

test('the CLI source files are the expected ones (HD-0023 T3: case-flow.ts added; WP-M1-L1: local-flow.ts added)', () => {
  assert.deepEqual(sources, EXPECTED_SOURCES);
});

test('AC7: imports are limited to node:fs, node:path, node:crypto, the CLI\'s own modules, the Verifier public API and the five T3 modules in case-flow.ts', () => {
  for (const file of sources) assert.deepEqual(violations(file, text(file)).filter((v) => v.startsWith('import:')), [], file);
  // case-flow.ts imports exactly the five approved modules (and node built-ins); no other file imports any of them.
  const flow = specifiersOf(text(T3_IMPORTER)).filter((s) => !s.startsWith('node:'));
  assert.deepEqual(flow.sort(), [...T3_IMPORTS].sort());
  for (const file of sources.filter((f) => f !== T3_IMPORTER)) assert.ok(!specifiersOf(text(file)).some((s) => T3_IMPORTS.has(s)), file);
  // WP-M1-L1: local-flow.ts imports the adapter exactly once; no other file imports it (Stage 2A: except the one
  // compareLocalObservations statement of bundle.ts).
  assert.equal(specifiersOf(text(M1_IMPORTER)).filter((s) => s === M1_IMPORT).length, 1);
  for (const file of sources.filter((f) => f !== M1_IMPORTER)) assert.equal(specifiersOf(text(file)).filter((s) => s === M1_IMPORT).length, file === 'bundle.ts' ? 1 : 0, file);
  // Stage 2A: each exact statement appears once in its file; the real port is imported by local-flow.ts only.
  for (const [file, statement] of Object.entries(M2_STATEMENTS)) assert.equal(text(file).split('\n').filter((l) => l === statement).length, 1, file);
  for (const file of sources.filter((f) => f !== 'local-real-run.ts')) assert.ok(!text(file).split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').includes('local-synthetic-real-port'), file);
  // Stage 2B prep: no source file imports the human entry; test files import only its pure entry rule.
  for (const file of sources) assert.ok(!specifiersOf(text(file)).includes('./local-real-run.ts'), file);
  const TEST_DIR = new URL('./', import.meta.url);
  for (const f of fs.readdirSync(TEST_DIR).filter((x) => x.endsWith('.ts'))) {
    const tx = fs.readFileSync(new URL(f, TEST_DIR), 'utf8');
    for (const m of tx.matchAll(/^\s*import\s+([^;]*?)\s+from\s+'\.\.\/src\/local-real-run\.ts';/gm)) assert.equal(m[1], '{ localRealRunEntryRules }', f);
  }
  assert.ok(!/runner-controller\//.test(text('cli.ts').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')), 'the CLI names no Runner module');
  // The local flow never loads the hand-written fixture (only a type may be named from cases.ts).
  assert.ok(!/^\s*import\s+\{[^}]*\b(loadFixture|applyVariant)\b/m.test(text(M1_IMPORTER)));
});

test('AC7: no network, child process, dynamic code, timer, environment, execution gate or measured evidence; AC8: no other Runner import', () => {
  for (const file of sources) assert.deepEqual(violations(file, text(file)), [], file);
});

test('T3 boundary negatives: unapproved Runner / Generator modules, other importers, process, network and dynamic loading are refused', () => {
  const bad: [string, string][] = [
    [T3_IMPORTER, "import { executeCandidateRun } from '../../runner-controller/src/candidate-run-orchestrator.ts';"],
    [T3_IMPORTER, "import { x } from '../../runner-controller/src/candidate-executor.ts';"],
    [T3_IMPORTER, "import { LimaBackend } from '../../runner-controller/src/lima-backend.ts';"],
    [T3_IMPORTER, "import { REAL_EXECUTION_ENABLED } from '../../runner-controller/src/execution-gate.ts';"],
    [T3_IMPORTER, "import * as runner from '../../runner-controller/src/index.ts';"],
    [T3_IMPORTER, "import * as runner from '@phantom-repro/runner-controller';"],
    [T3_IMPORTER, "import { startRunAsync } from '../../runner-controller/src/controller.ts';"],
    [T3_IMPORTER, "import { lifecycle } from '../../runner-controller/src/candidate-dependency-tree.ts';"],
    [T3_IMPORTER, "import * as gen from '../../candidate-generator/src/index.ts';"],
    [T3_IMPORTER, "import { writeTree } from '../../candidate-generator/src/fixture-io.ts';"],
    [T3_IMPORTER, "import { admit } from '../../candidate-generator/src/pipeline.ts';"],
    [T3_IMPORTER, "import { spawn } from 'node:child_process';"],
    [T3_IMPORTER, "import net from 'node:net';"],
    [T3_IMPORTER, "import { Worker } from 'node:worker_threads';"],
    [T3_IMPORTER, "import os from 'node:os';"],
    [T3_IMPORTER, "const m = await import('../../runner-controller/src/case-intake.ts');"],
    [T3_IMPORTER, "const r = await fetch('https://example.invalid/');"],
    [T3_IMPORTER, "const k = process.env.SECRET;"],
    [T3_IMPORTER, "const v = 'measured';"],
    [T3_IMPORTER, "const path = '../../runner-controller/src/lima-command.ts';"],
    // The approved modules from any other file.
    ['cli.ts', "import { intakeCasePackage } from '../../runner-controller/src/case-intake.ts';"],
    ['bundle.ts', "import { generatePhantomPair } from '../../candidate-generator/src/phantom-engine.ts';"],
    ['cases.ts', "import { loadStaticPolicy } from '../../candidate-generator/src/static-policy.ts';"],
  ];
  // WP-M1-L1: the adapter from any other file, another Runner module or the fixture loader from the local flow.
  bad.push(
    ['cli.ts', `import { runLocalSyntheticFourCell } from '${M1_IMPORT}';`],
    ['case-flow.ts', `import { runLocalSyntheticFourCell } from '${M1_IMPORT}';`],
    ['bundle.ts', `import { issueFakeLocalExecutionPort } from '${M1_IMPORT}';`],
    [M1_IMPORTER, "import { assembleRunRecord } from '../../runner-controller/src/candidate-run-record.ts';"],
    [M1_IMPORTER, "import { createNodeProcessPrimitive } from '../../runner-controller/src/os-process-binding.ts';"],
    [M1_IMPORTER, "import { loadFixture } from './cases.ts';"],
    [M1_IMPORTER, "import { spawn } from 'node:child_process';"],
    [M1_IMPORTER, "const v = 'runner_recorded';"],
    // Stage 2A: any other name or file for the two new statements.
    [M1_IMPORTER, `import { issueLocalPortOverFakeDeps } from '${M2_REAL_IMPORT}';`],
    [M1_IMPORTER, `import { issueLocalRealPort } from '${M2_REAL_IMPORT}';`],
    ['local-real-run.ts', `import { issueLocalRealPort, runLocalTrialOnFakeDeps } from '${M2_REAL_IMPORT}';`],
    ['local-real-run.ts', "import { spawn } from 'node:child_process';"],
    ['local-real-run.ts', "const k = process.env.HOME;"],
    ['cli.ts', "import os from 'node:os';"],
    ['cli.ts', `import { issueLocalRealPort } from '${M2_REAL_IMPORT}';`],
    ['bundle.ts', `import { issueLocalRealPort } from '${M2_REAL_IMPORT}';`],
    ['bundle.ts', `import { compareLocalObservations, runLocalSyntheticFourCell } from '${M1_IMPORT}';`],
    ['cli.ts', `import { compareLocalObservations } from '${M1_IMPORT}';`],
  );
  assert.deepEqual(violations('bundle.ts', M2_STATEMENTS['bundle.ts']!), []);
  assert.deepEqual(violations('local-real-run.ts', M2_STATEMENTS['local-real-run.ts']!), []);
  for (const [file, source] of bad) assert.ok(violations(file, source).length > 0, `${file}: ${source}`);
  assert.deepEqual(violations(M1_IMPORTER, `import { runLocalSyntheticFourCell } from '${M1_IMPORT}';\nimport type { JsonObject } from './cases.ts';`), []);
  // The five approved statements are accepted in case-flow.ts.
  for (const s of T3_IMPORTS) assert.deepEqual(violations(T3_IMPORTER, `import { x } from '${s}';`), [], s);
  // An unapproved source file breaks the source allowlist.
  assert.notDeepEqual([...EXPECTED_SOURCES, 'runner-bridge.ts'].sort(), sources);
});

test('T3: the case flow reads only its three fixed locations; the CLI hands it no path', () => {
  const flow = text(T3_IMPORTER);
  // HD-0023 T4 addendum (changed rule, reported): the three locations are a fixed layout under a repository root; the
  // CLI's root is this source tree, computed when called (one URL, inside a function: nothing at module initialisation).
  const urls = [...flow.matchAll(/new URL\(([^)]*)\)/g)].map((m) => m[1]!);
  assert.deepEqual(urls, ["'../../..', import.meta.url"]);
  assert.equal((flow.match(/import\.meta/g) ?? []).length, 1);
  assert.match(flow, /function sourceRepositoryRoot\(\): string \{\n  return path\.resolve\(pathOf\(new URL\('\.\.\/\.\.\/\.\.', import\.meta\.url\)\)\);\n\}/);
  assert.match(flow, /export const CASE_FLOW_LAYOUT = Object\.freeze\(\{\n  casePackages: 'packages\/synthetic-cli\/fixtures',\n  staticPolicy: `packages\/candidate-generator\/fixtures\/\$\{STATIC_POLICY_FILE\}`,\n  generatorSource: 'packages\/candidate-generator\/src',\n\} as const\);/);
  // Read only: no write, delete, rename, link or permission call.
  assert.doesNotMatch(flow, /fs\.(write|append|mkdir|mkdtemp|rm|unlink|rename|symlink|link|chmod|chown|copyFile|cp|truncate|ftruncate|utimes|createWriteStream)|O_WRONLY|O_RDWR|O_CREAT|O_TRUNC/);
  // Every fs call of the flow is one of the read-only calls.
  assert.deepEqual([...new Set([...flow.matchAll(/\bfs\.([a-zA-Z]+)/g)].map((m) => m[1]!))].sort(), ['Dirent', 'closeSync', 'constants', 'fstatSync', 'lstatSync', 'openSync', 'readFileSync', 'readdirSync', 'realpathSync']);
  assert.match(flow, /O_NOFOLLOW/);
  const cli = text('cli.ts');
  assert.ok(!/readRegularFile|readSourceDirectory|readCaseFlowSources|runCaseFlow\(/.test(cli), 'the CLI calls only runBundledCaseFlow(caseId, stage)');
  assert.match(cli, /if \(!isCasePackageId\(options\.case\)\) \{/);
  // The static policy is loaded with its pinned SHA-256 only (no expected value is passed).
  assert.match(flow, /policy = loadStaticPolicy\(sources\.staticPolicy\);/);
  assert.equal((flow.match(/loadStaticPolicy\(/g) ?? []).length, 1);
});

test('the bundled fixtures are the only fixtures and are JSON data only', () => {
  const dir = new URL('../fixtures/', import.meta.url);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['candy-counter.case-package.json', 'candy-counter.fixture.json']);
  const raw = fs.readFileSync(new URL('candy-counter.fixture.json', dir), 'utf8');
  const fixture = JSON.parse(raw) as { runs: { evidenceClass: string; producerId: string }[] };
  assert.ok(fixture.runs.every((r) => r.evidenceClass === 'synthetic' && !/runner/i.test(r.producerId)));
  assert.doesNotMatch(raw, /"evidenceClass":\s*"measured"/);
  // HD-0023 T3: the case package is synthetic data; it carries no RunRecord, no verdict and no measured evidence.
  const rawCase = fs.readFileSync(new URL('candy-counter.case-package.json', dir), 'utf8');
  const pkg = JSON.parse(rawCase) as { synthetic: boolean; files: { path: string }[]; runtimeProfile: { measuredPassEnabled: boolean } };
  assert.equal(pkg.synthetic, true);
  assert.equal(pkg.runtimeProfile.measuredPassEnabled, false);
  assert.ok(pkg.files.every((f) => /^(application|dependencies\/before|dependencies\/after)\/[a-z0-9][a-z0-9.-]*$/.test(f.path)), 'part paths only');
  assert.doesNotMatch(rawCase, /"evidenceClass"|"overallVerdict"|"runs"|runner_recorded/);
  // The package is not a workspace and declares no dependency: there is no package.json to install from.
  assert.equal(fs.existsSync(path.join(new URL('..', import.meta.url).pathname, 'package.json')), false);
});
