// B2P-ACC-50 (static boundary) and B2P-ACC-52 (Task A unchanged, no Task B field in Task A artifacts).
// This test only reads source files; it writes nothing and starts no process.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CURRENT_REPOSITORY_POLICY,
  DETAILS,
  REASON_CODES,
  validateRunRecord,
  validateRuntimeProfile,
  validateReproContract,
} from '@phantom-repro/verifier-core';
import * as runner from '../src/index.ts';
import { fakeDigest, gateRunRecord, seal, syntheticGateInput, syntheticReproContract, syntheticRuntimeProfile } from './support/fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, '..');
const srcDir = path.join(packageRoot, 'src');
const testDir = here;

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsFiles(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : [],
  );
}

const SRC = tsFiles(srcDir).map((file) => ({ file: path.relative(packageRoot, file), text: readFileSync(file, 'utf8') }));
const TESTS = tsFiles(testDir).map((file) => ({ file: path.relative(packageRoot, file), text: readFileSync(file, 'utf8') }));

function specifiers(text: string): string[] {
  const found: string[] = [];
  // Static import / export-from statements (also multi-line) and side-effect imports.
  for (const m of text.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)) found.push(m[1] as string);
  for (const m of text.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) found.push(m[1] as string);
  for (const m of text.matchAll(/\bimport\s*\(\s*['"]?([^'")]*)/g)) found.push(`dynamic:${m[1] as string}`);
  for (const m of text.matchAll(/\brequire\s*\(/g)) found.push(`require:${m.index}`);
  return found;
}

const FORBIDDEN_MODULES = ['child_process', 'net', 'http', 'https', 'http2', 'dgram', 'dns', 'tls', 'worker_threads', 'cluster', 'fs', 'fs/promises', 'timers', 'timers/promises', 'vm', 'inspector', 'process', 'os'];
const FORBIDDEN_TOKENS = [
  'Date.now',
  'new Date',
  'Date(',
  'performance.now',
  'performance.',
  'process.hrtime',
  'process.',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'fetch(',
  'XMLHttpRequest',
  'WebSocket',
  'eval(',
  'Function(',
  'globalThis',
  'Atomics.wait',
  'child_process',
  'spawn',
  'exec(',
  'limactl',
  'measuredPassEnabled',
  'measuredPassAllowed',
];

// B2-P1b + P1d (Authorization TASK_B_B2_P1BD_OFFLINE_ONLY): exactly these src files may use these extra modules.
// ledger-store.ts: ledger file I/O in a test temporary directory only. runtime-asset-file.ts: offline read of an
// acquired runtime asset. runtime-pin.ts: in-memory gunzip of that asset. Every other src file keeps the B2-P1a rule.
// B2-P1c: the test-only stores moved to src/testing/; the hardened product store and the read-only Lima host checks
// are added. No src file may import a process, network or timer module.
const IO_ALLOWANCES: Readonly<Record<string, readonly string[]>> = {
  'src/testing/test-ledger-stores.ts': ['node:fs', 'node:os', 'node:path'],
  'src/private-ledger-store.ts': ['node:fs', 'node:os', 'node:path'],
  'src/lima-host-checks.ts': ['node:fs', 'node:os', 'node:path'],
  'src/runtime-asset-file.ts': ['node:fs', 'node:path'],
  'src/runtime-pin.ts': ['node:zlib'],
  // B2 pre-smoke hardening: read-only HEAD / code digest, and the private run registry (test roots only).
  'src/code-integrity.ts': ['node:fs', 'node:path'],
  'src/run-registry.ts': ['node:fs', 'node:os', 'node:path'],
  // B2 OS binding safety closure (explicit, single-module exceptions; never reachable from production, see below).
  // B2 HS-01 real OS safety closure (changed rule, reported): read-only directory inspection (lstat / realpath) for the
  // HS-01 working-directory contract; checked usage by usage below.
  'src/os-process-binding.ts': ['node:child_process', 'node:fs'],
  'src/vm-config-writer.ts': ['node:fs', 'node:os', 'node:path'],
  // B2 durable ownership final safety: the run's ownership journal (inside the private run registry, test roots only).
  'src/ownership-journal.ts': ['node:fs', 'node:path'],
  // Stage 2A Runner Integration (changed rule, reported): the Candidate handoff is the only src module that may import
  // the Candidate Generator, and only its public entry. It reads the artifact as data; nothing is executed.
  'src/candidate-handoff.ts': ['../../candidate-generator/src/index.ts'],
  // HD-0031 C6 (changed rule, reported): the Reference Probe staging writer writes only under its own owner-only test
  // root (PRODUCTION_STAGING_WRITE_AUTHORIZED false); exclusive create, no link followed. Checked usage by usage below.
  'src/reference-probe-staging-writer.ts': ['node:fs', 'node:os', 'node:path'],
  // HD-0031 C5 (changed rule, reported; HD-0031-A1 limited): exactly one module may import exactly one module whose name
  // has a digit, the Reference Probe Authorization v2 (the general relative-name rule stays letters and hyphens only).
  'src/reference-probe-gate.ts': ['./reference-probe-authorization-v2.ts'],
  // HD-0036-B2-P2 P2B (changed rule, reported): the one file system binding of the Evidence Store port v3.1 over an
  // injected syscall table. Its node:fs table is reached only past REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED (false); node:os
  // only for the effective uid of that table. Checked usage by usage below; no src module imports it.
  'src/reference-probe-evidence-fs-binding.ts': ['node:fs', 'node:os'],
  // WP-M1-L2 Stage 1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY, changed rule, reported): the local
  // process port of the candy-counter case. Its node:fs / node:os table is built only past
  // LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED (false); no src module imports it (checked below).
  'src/local-synthetic-real-port.ts': ['node:fs', 'node:os', 'node:path'],
};
// Tokens that exactly one isolated, unreachable source module may contain (checked usage by usage further below).
const ISOLATED_TOKENS: Readonly<Record<string, readonly string[]>> = {
  'src/os-process-binding.ts': ['child_process', 'spawn', 'process.'],
  'src/os-clock-timer.ts': ['process.', 'process.hrtime', 'setTimeout'],
  // Stage 2B WP1a (HD-0001, trusted_wall_clock_enablement): the one binding of the macOS host clocks (HP-03-a).
  'src/host-clock-source.ts': ['Date.now', 'process.', 'process.hrtime'],
  // WP-M1-L2 Stage 1 (changed rule, reported): process.execPath / process.version of the real dependencies only.
  'src/local-synthetic-real-port.ts': ['process.'],
};
const ISOLATED_MODULES = ['src/os-process-binding.ts', 'src/os-clock-timer.ts', 'src/vm-config-writer.ts'];
const codeOnly = (text: string) => text.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
// Files that name limactl (command construction / backend / preflight) and the package entry's description.
// Stage 2B WP6-4A A2 (HD-0007, changed rule, reported): the Phase B host binding compares the backend's provenance
// field limactlPath with the Phase A binding (a read, no command).
const LIMA_FILES = new Set(['src/lima-command.ts', 'src/lima-backend.ts', 'src/lima-host-checks.ts', 'src/index.ts', 'src/process-transport.ts', 'src/smoke-one-vm.ts', 'src/execution-gate.ts', 'src/real-transport-entry.ts',
  'src/runtime-validation-host-binding.ts', 'src/runtime-validation-rv-transport.ts']);
const BASE_SPECIFIER = (spec: string, file = '') =>
  spec === '@phantom-repro/verifier-core' || spec === 'node:crypto' || /^\.\/[a-z-]+\.ts$/.test(spec) || (file.startsWith('src/testing/') && /^\.\.\/[a-z-]+\.ts$/.test(spec));

test('B2P-ACC-50 src imports only @phantom-repro/verifier-core, node:crypto and relative .ts modules (plus the listed I/O allowances)', () => {
  assert.ok(SRC.length >= 16);
  for (const file of Object.keys(IO_ALLOWANCES)) assert.ok(SRC.some((s) => s.file === file), file);
  for (const { file, text } of SRC) {
    const extra = IO_ALLOWANCES[file] ?? [];
    for (const spec of specifiers(text)) assert.ok(BASE_SPECIFIER(spec, file) || extra.includes(spec), `${file}: ${spec}`);
  }
});

test('B2P-ACC-50 src uses no forbidden module, clock, timer, network, process or measured-enable token', () => {
  for (const { file, text } of SRC) {
    const extra = IO_ALLOWANCES[file] ?? [];
    for (const mod of FORBIDDEN_MODULES) {
      if (extra.includes(`node:${mod}`)) continue;
      assert.ok(!text.includes(`'node:${mod}'`) && !text.includes(`"node:${mod}"`), `${file}: node:${mod}`);
      assert.ok(!text.includes(`'${mod}'`) || !new RegExp(`from\\s*'${mod}'`).test(text), `${file}: ${mod}`);
    }
    for (const token of FORBIDDEN_TOKENS) {
      if (token === 'limactl' && LIMA_FILES.has(file)) continue;
      if ((ISOLATED_TOKENS[file] ?? []).includes(token)) continue;
      assert.ok(!text.includes(token), `${file}: ${token}`);
    }
  }
});

test('B2P-ACC-50 (P1b/P1d) the I/O modules are narrow: no deletion, rename, mkdir, chmod or link; the asset reader never writes', () => {
  const ledgerStore = SRC.find((s) => s.file === 'src/testing/test-ledger-stores.ts')?.text ?? '';
  for (const token of ['mkdir', 'rmSync', 'rmdir', 'unlink', 'rename', 'copyFile', 'writeFile', 'appendFile', 'chmod', 'chown', 'symlink', 'link(', 'cpSync', 'createWriteStream'])
    assert.ok(!ledgerStore.includes(token), `ledger-store.ts: ${token}`);
  assert.ok(ledgerStore.includes('directory_not_in_os_tmpdir') && ledgerStore.includes('O_NOFOLLOW'));
  const reader = SRC.find((s) => s.file === 'src/runtime-asset-file.ts')?.text ?? '';
  for (const token of ['write', 'append', 'truncate', 'mkdir', 'rm', 'unlink', 'rename', 'copy', 'chmod', 'O_WRONLY', 'O_CREAT'])
    assert.ok(!reader.includes(token), `runtime-asset-file.ts: ${token}`);
  // B2 pre-smoke hardening: the code-integrity reader never writes and runs no git command; the registry never
  // deletes a run directory, renames, links or changes permissions of existing files.
  const integrity = SRC.find((s) => s.file === 'src/code-integrity.ts')?.text ?? '';
  for (const token of ['write', 'append', 'truncate', 'mkdir', 'rmSync', 'unlink', 'rename', 'copy', 'chmod', 'O_WRONLY', 'O_CREAT', 'rev-parse'])
    assert.ok(!integrity.includes(token), `code-integrity.ts: ${token}`);
  const registry = SRC.find((s) => s.file === 'src/run-registry.ts')?.text ?? '';
  for (const token of ['rmSync', 'rmdir', 'rename', 'symlinkSync', 'fs.linkSync', 'copyFile', 'cpSync', 'chown', 'writeFile'])
    assert.ok(!registry.includes(token), `run-registry.ts: ${token}`);
  assert.ok(registry.includes('O_EXCL') && registry.includes('O_NOFOLLOW') && registry.includes('production_private_ledger_write_not_authorized'));
  // B2-P1c: the production runtime pin override is gone. No src file has a runtimePin field; only src/testing/ chooses
  // a pin, through issuedVerificationMatchesPinForTests (checked in boundary-p1c.test.ts).
  for (const { file, text } of SRC) assert.ok(!text.includes('runtimePin'), file);
  // HD-0031 C6: the staging writer creates exclusively (O_EXCL | O_NOFOLLOW), never renames, links, changes ownership,
  // copies or truncates; its only removal is the confirmed cleanup of its own run directory.
  const staging = SRC.find((s) => s.file === 'src/reference-probe-staging-writer.ts')?.text ?? '';
  for (const token of ['rename', 'symlinkSync', 'linkSync', 'chown', 'copyFile', 'cpSync', 'truncate', 'writeFileSync', 'appendFile', 'createWriteStream'])
    assert.ok(!staging.includes(token), `reference-probe-staging-writer.ts: ${token}`);
  assert.ok(staging.includes('O_EXCL') && staging.includes('O_NOFOLLOW') && staging.includes('production_staging_write_not_authorized'));
  assert.ok(staging.includes('export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'));
  assert.equal((staging.match(/fs\.rmSync\(/g) ?? []).length, 1);
});

// Tests that write files: only into a fresh mkdtemp directory under the OS temporary directory.
const WRITING_TESTS = new Set([
  'test/ledger-store.test.ts',
  'test/runtime-asset.test.ts',
  'test/controller-file.test.ts',
  'test/private-ledger-store.test.ts',
  'test/lima-host-checks.test.ts',
  'test/execution-gate.test.ts',
  'test/run-session.test.ts',
  // B2 pre-smoke hardening.
  'test/support/hardening-fixtures.ts',
  'test/code-integrity.test.ts',
  'test/run-registry.test.ts',
  // B2 durable ownership final safety (fresh private test roots only).
  'test/durable-ownership.test.ts',
  'test/execution-orchestrator.test.ts',
  // B2 async boundary hardening.
  'test/async-orchestrator.test.ts',
  'test/execution-integrity.test.ts',
  // Stage 2B WP5 (changed rule, reported): test-only summary files in a fresh OS temporary directory (exclusive create).
  'test/stage2b-sanitized-evidence.test.ts',
  // B2 OS binding safety closure.
  'test/vm-config-writer.test.ts',
  'test/public-api-closure.test.ts',
  // Stage 2A Runner Integration: writes Stage 1 artifacts and fixture copies into fresh OS temporary directories only.
  'test/candidate-integration.test.ts',
  'test/candidate-execution-contracts.test.ts',
  // Stage 2B readiness: a test-root run registry (durable nonce consumption) and one symlink, in fresh OS temporary dirs.
  'test/stage2b-readiness.test.ts',
  // Stage 2B durable clock: test-root registry files are corrupted, truncated, replaced and restored on purpose.
  'test/stage2b-clock-registry.test.ts',
  // Stage 2B refusal boundary: a test-root run registry for the single-use grant.
  'test/stage2b-refusal-boundary.test.ts',
  // Stage 2B entry admission: a test-root run registry for the grant.
  'test/stage2b-entry-admission.test.ts',
  // Stage 2B WP2: test private roots with a configs directory, symlinks and replaced directories (fresh OS temporary dirs).
  'test/stage2b-config-writer.test.ts',
  // Stage 2B r7 security closure: a test-root run registry for the grants.
  'test/stage2b-identity-binding.test.ts',
  'test/stage2b-constructor-closure-io.test.ts', // Stage 2B WP6-1d-B (HD-0003): test roots and one descriptor in fresh OS temporary dirs.
  'test/stage2b-run-lease.test.ts', // R-L8 Stage 2B WP6-2 (HD-0004): test-root run registries in fresh OS temporary dirs.
  // Stage 2B WP6-3 (HD-0005): synthetic CLI / image / Lima-home files and test-root registries in fresh OS temporary dirs.
  'test/stage2b-phase-a-readiness.test.ts',
  'test/stage2b-host-precheck.test.ts',
  // Stage 2B WP6-4A (HD-0007): synthetic host files, configuration directories and test roots in fresh OS temporary dirs.
  'test/stage2b-host-binding.test.ts',
  'test/stage2b-config-writer-lease.test.ts',
  // Stage 2B WP6-4A A3: synthetic host files in fresh OS temporary dirs; one fresh empty mkdtemp Lima home in /private/tmp.
  'test/stage2b-rv-transport.test.ts',
  // Stage 2B WP6-4B1 (HD-0009): synthetic host files, configuration directories and test roots in fresh OS temporary dirs.
  'test/stage2b-phase-b-driver.test.ts',
  'test/stage2b-config-publication.test.ts',
  // HD-0031 C5 + C6: fresh registry and staging test roots (mkdtemp under os.tmpdir()) for the Reference Probe run.
  'test/support/reference-probe-c5c6-fixtures.ts',
  'test/reference-probe-staging-writer.test.ts',
  'test/reference-probe-production-refusal.test.ts',
]);
// A writing test either creates its own fresh OS temporary directory, or obtains every directory it writes into from
// the hardening fixtures (tempDir / privateRoot / fakeRepo), which themselves use only mkdtempSync under os.tmpdir().
const FRESH_TMPDIR = 'mkdtempSync(path.join(os.tmpdir(),';
const usesHardeningTempdirs = (text: string) => /from '\.\/support\/hardening-fixtures\.ts'/.test(text) && /\b(tempDir|privateRoot|fakeRepo)\(/.test(text);

test('B2P-ACC-50 tests use no network, process or timer; only the listed tests write, and only under a fresh OS tmpdir', () => {
  const allowedTestModules = new Set(['node:assert/strict', 'node:test', 'node:crypto', 'node:fs', 'node:path', 'node:url', 'node:os', 'node:zlib', '@phantom-repro/verifier-core']);
  for (const { file, text } of TESTS) {
    for (const spec of specifiers(text)) assert.ok(allowedTestModules.has(spec) || /^\.\.?\/[a-zA-Z0-9/.-]+\.ts$/.test(spec), `${file}: ${spec}`);
    // This file lists the tokens it forbids; skip self-matches of the list itself.
    if (file.endsWith('boundary.test.ts')) continue;
    // The binding's contract test names the 'spawn' event of its fake child; nothing else may mention it.
    const checked = file === 'test/os-process-binding.test.ts' ? text.replaceAll("'spawn'", '') : text;
    for (const token of ['setTimeout', 'setInterval', 'Date.now', 'performance.now', 'process.hrtime', 'child_process', 'fetch(', 'execPath', 'spawn'])
      assert.ok(!checked.includes(token), `${file}: ${token}`);
    const writes = ['writeFile', 'appendFile', 'mkdir', 'rmSync', 'unlink', 'createWriteStream', 'symlinkSync', 'truncateSync', 'ftruncateSync', 'writeSync', 'openSync', 'renameSync', 'copyFile', 'cpSync'].filter((t) => text.includes(t));
    if (!WRITING_TESTS.has(file)) assert.deepEqual(writes, [], file);
    else {
      assert.ok(text.includes(FRESH_TMPDIR) || usesHardeningTempdirs(text), file);
      assert.ok(!text.includes('.phantom-private') && !text.includes('docs/evidence'), file);
    }
  }
});

test('B2P-ACC-50 / B2P-ACC-52 private vocabularies are closed, frozen and disjoint from Task A reason codes', () => {
  const vocab = [
    ...runner.ADMISSION_REJECTION_REASONS,
    ...runner.ADMISSION_DECISIONS,
    ...runner.DEADLINE_DECISIONS,
    ...runner.TIMEOUT_SCOPES,
    ...runner.TRIAL_NOT_RUN_RECORDS,
    ...runner.TERMINATION_CAUSES,
    runner.NOT_COMPUTABLE,
    runner.VERIFY_ERROR,
    runner.NOT_ESTABLISHED,
  ];
  for (const set of [runner.ADMISSION_REJECTION_REASONS, runner.DEADLINE_DECISIONS, runner.TIMEOUT_SCOPES, runner.TRIAL_NOT_RUN_RECORDS, runner.TERMINATION_CAUSES])
    assert.ok(Object.isFrozen(set));
  const taskA = new Set<string>([...REASON_CODES, ...DETAILS]);
  for (const v of vocab) assert.ok(!taskA.has(v), v);
  assert.deepEqual([...runner.ADMISSION_REJECTION_REASONS], [
    'ESTIMATE_EXCEEDS_RUN_BUDGET',
    'TRIAL_WALL_OUT_OF_RANGE',
    'GRACE_OUT_OF_RANGE',
    'NO_TRIALS',
    'POLICY_INVALID',
    'ALLOWANCE_INVALID',
    'ARTIFACT_VALIDATION_FAILED',
    'ENGAGEMENT_METHOD_MISMATCH',
    'RESOURCE_POLICY_INCONSISTENT',
  ]);
});

test('B2P-ACC-52 Task A artifacts do not accept Task B private fields', () => {
  const base = syntheticGateInput();
  const record = gateRunRecord(base, 'R0', 'scenario-main', 1);
  assert.equal(validateRunRecord(record).ok, true);
  for (const field of ['timeoutScope', 'terminationCause', 'admissionDecision', 'policyDigest', 'trialOutcome'])
    assert.equal(validateRunRecord(seal({ ...record, [field]: 'TRIAL_WALL' })).ok, false, field);
  assert.equal(validateRunRecord(seal({ ...record, executionStatus: 'NOT_STARTED_RUN_DEADLINE' })).ok, false);
  assert.equal(validateRuntimeProfile(seal({ ...syntheticRuntimeProfile(), runnerPolicy: { policyVersion: 'runner-policy/v1' } })).ok, false);
  assert.equal(validateReproContract(seal({ ...syntheticReproContract(), trialWallMs: 5000 })).ok, false);
  assert.equal(validateRunRecord(seal({ ...record, digest: fakeDigest('x') })).ok, true);
});

test('B2P-ACC-21 / B2P-ACC-50 src has no code path that produces an ADOPTED status', () => {
  for (const { file, text } of SRC) {
    assert.ok(!/status:\s*'ADOPTED'/.test(text), file);
    assert.ok(!/'ADOPTED' as const/.test(text), file);
  }
});

test('B2P-ACC-52 Task A is the unchanged 0.5.0 package and Measured Verification stays disabled', () => {
  const taskAPackage = JSON.parse(readFileSync(path.resolve(packageRoot, '../verifier-core/package.json'), 'utf8')) as Record<string, unknown>;
  assert.equal(taskAPackage.version, '0.5.0');
  assert.deepEqual(taskAPackage.dependencies, { canonicalize: '5.1.0' });
  const ownPackage = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as Record<string, unknown>;
  assert.deepEqual(ownPackage.dependencies, { '@phantom-repro/verifier-core': '0.5.0' });
  assert.equal(ownPackage.devDependencies, undefined);
  assert.equal(CURRENT_REPOSITORY_POLICY.measuredPassAllowed, false);
});

// --- B2-P1c static trust boundary ------------------------------------------------------------------------
function importGraph(entryFile: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = SRC.find((s) => s.file === file)?.text ?? '';
    for (const spec of specifiers(text)) if (spec.startsWith('.')) visit(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
  };
  visit(entryFile);
  return seen;
}

test('B2-P1c no production module reaches src/testing/: the package entry import graph excludes it', () => {
  const graph = importGraph('src/index.ts');
  assert.ok(graph.has('src/controller.ts') && graph.has('src/lima-backend.ts') && graph.has('src/private-ledger-store.ts'));
  for (const f of graph) assert.ok(!f.startsWith('src/testing/'), f);
  for (const { file, text } of SRC) if (!file.startsWith('src/testing/')) assert.ok(!/testing\//.test(specifiers(text).join(' ')), file);
  // The synthetic-pin gate is used only by its definition and by src/testing/.
  for (const { file, text } of SRC)
    if (text.includes('issuedVerificationMatchesPinForTests')) assert.ok(file === 'src/runtime-pin.ts' || file.startsWith('src/testing/'), file);
  // Stage 2B r6 audit P0-1: TEST-origin readiness evidence is issued only for src/testing/; no production module names it.
  for (const { file, text } of SRC)
    if (text.includes('issuePreflightEvidenceForTests')) assert.ok(file === 'src/runtime-validation-readiness.ts' || file.startsWith('src/testing/'), file);
  // The production entry fixes the gate; it neither takes nor forwards a pin or a gate.
  const controller = SRC.find((s) => s.file === 'src/controller.ts')?.text ?? '';
  assert.ok(controller.includes('isRuntimeVerifiedOffline(verification, runtimeProfile)'));
  assert.ok(!/syntheticPin|issuedVerificationMatchesPin|RuntimeGate/.test(controller));
  const index = SRC.find((s) => s.file === 'src/index.ts')?.text ?? '';
  const indexSpecs = specifiers(index);
  assert.ok(!indexSpecs.some((x) => x.includes('controller-core') || x.includes('testing/')), indexSpecs.join());
  assert.ok(!index.includes("export * from './runtime-pin.ts'"));
});

test('B2-P1c nothing can execute limactl or write the production ledger: flags are false and no real transport exists', () => {
  assert.equal(runner.LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, false);
  assert.equal(runner.PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, false);
  for (const { file, text } of SRC) {
    assert.ok(!/kind:\s*'real'/.test(text), `${file}: a real transport object`);
    assert.ok(!/LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED\s*=\s*true|PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED\s*=\s*true/.test(text), file);
  }
  const pkg = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as { exports: Record<string, string> };
  assert.deepEqual(pkg.exports, { '.': './src/index.ts' });
});

// --- B2 real execution readiness static boundary ----------------------------------------------------------
// B2 pre-smoke hardening (changed rule, reported): src/process-supervisor.ts now contains SupervisedProcessAdapter, the
// supervision logic over a ProcessPrimitive interface. It is the only ProcessAdapter implementation outside src/testing/.
// There is still NO operating-system binding: no src file implements ProcessPrimitive, and no src file imports a child
// process module (checked above). Without a primitive the supervised adapter cannot start anything, and the transport
// accepts only adapters registered by src/testing/ or a production AUTHORIZED decision (impossible in this scope).
test('B2 readiness / pre-smoke: no OS process binding in src; the only ProcessAdapter outside src/testing/ is the supervised adapter over an interface', () => {
  const sup = SRC.find((s) => s.file === 'src/process-supervisor.ts')?.text ?? '';
  assert.equal((sup.match(/implements\s+ProcessAdapter/g) ?? []).length, 1);
  assert.ok(/export class SupervisedProcessAdapter implements ProcessAdapter/.test(sup));
  assert.deepEqual(specifiers(sup), ['./process-transport.ts']);
  assert.ok(/^import type \{[^}]*\} from '\.\/process-transport\.ts';$/m.test(sup), 'type-only import');
  for (const { file, text } of SRC) {
    assert.ok(!/implements\s+ProcessPrimitive/.test(text), `${file}: an OS process primitive`);
    if (!file.startsWith('src/testing/') && file !== 'src/process-supervisor.ts') assert.ok(!/implements\s+ProcessAdapter/.test(text), `${file}: a process adapter implementation`);
    // Stage 2B WP6-1a (changed rule, reported): recordTransportAuthority is gone (no src mentions it). The unchecked
    // TEST_DOUBLE record is called only by the view; the checked registration only by src/testing/; the private
    // transport authority is assigned only in the constructors of the two real transport classes.
    assert.ok(!text.includes('recordTransportAuthority'), `${file}: recordTransportAuthority`);
    if (text.includes('recordTestProcessAdapter(')) assert.ok(file === 'src/transport-authority.ts' || file.startsWith('src/testing/'), `${file}: recordTestProcessAdapter`);
    if (text.includes('recordTestTransportEntry(')) assert.ok(file === 'src/transport-authority.ts' || file === 'src/transport-authority-view.ts', `${file}: recordTestTransportEntry`);
    if (/\brecordTestTransport\(/.test(text)) assert.ok(file === 'src/transport-authority-view.ts' || file.startsWith('src/testing/'), `${file}: recordTestTransport`);
    if (/this\.#authority\s*=/.test(text)) assert.ok(file === 'src/process-transport.ts' || file === 'src/async-process-transport.ts', `${file}: #authority`);
    if (text.includes('withTestAdapter(')) assert.ok(file === 'src/process-transport.ts' || file === 'src/async-process-transport.ts' || file.startsWith('src/testing/'), file);
  }
  const index = SRC.find((s) => s.file === 'src/index.ts')?.text ?? '';
  const specs = specifiers(index);
  assert.ok(!specs.some((x) => x.includes('transport-authority')), 'registry not exported');
  assert.ok(!index.includes("export * from './process-transport.ts'") && !index.includes("export * from './execution-gate.ts'") && !index.includes("export * from './run-session.ts'"));
  for (const hidden of ['RealLimaTransport', 'bindPostRunCore', 'runSessionCore', 'recordTransportAuthority', 'transportAuthorityOf', 'recordTestTransport', 'recordTestTransportEntry', 'testTransportAuthorityOf'])
    assert.ok(!Object.keys(runner).includes(hidden), hidden);
  assert.equal(runner.REAL_EXECUTION_ENABLED, false);
  const gate = SRC.find((s) => s.file === 'src/execution-gate.ts')?.text ?? '';
  assert.ok(/export const REAL_EXECUTION_ENABLED = false as const;/.test(gate));
});

// --- B2 pre-smoke hardening static boundary ---------------------------------------------------------------
test('pre-smoke: no trust anchor, no trusted clock, cores and test verifiers not exported, flags unchanged', () => {
  const auth = SRC.find((s) => s.file === 'src/human-authorization.ts')?.text ?? '';
  assert.ok(/export const TRUSTED_HUMAN_AUTHORIZATION_KEYS: readonly TrustAnchor\[\] = Object\.freeze\(\[\]\);/.test(auth));
  assert.ok(/export const TRUSTED_WALL_CLOCK_AVAILABLE = false as const;/.test(auth));
  assert.ok(/trustedNowEpochMs: undefined,/.test(auth), 'production verification passes no clock');
  assert.equal(runner.TRUSTED_HUMAN_AUTHORIZATION_KEYS.length, 0);
  assert.equal(runner.TRUSTED_WALL_CLOCK_AVAILABLE, false);
  // No private key material anywhere in src.
  for (const { file, text } of SRC) assert.ok(!/PRIVATE KEY|generateKeyPair|createPrivateKey|\bsign\(/.test(text), file);
  for (const hidden of ['verifyHumanAuthorizationCore', 'isTestVerifiedAuthorization', 'evaluateExecutionGateCore', 'executeOneVmSmokeCore', 'bindPostRunCore', 'testOrchestratorCapabilities'])
    assert.ok(!Object.keys(runner).includes(hidden), hidden);
  // The test verifiers and cores are used only by their definition, the orchestrator core (gate/bind) and src/testing/.
  const users: Record<string, readonly string[]> = {
    verifyHumanAuthorizationCore: ['src/human-authorization.ts'],
    isTestVerifiedAuthorization: ['src/human-authorization.ts'],
    evaluateExecutionGateCore: ['src/execution-gate.ts'],
    executeOneVmSmokeCore: ['src/execution-orchestrator.ts'],
    bindPostRunCore: ['src/execution-gate.ts', 'src/execution-orchestrator.ts', 'src/async-execution-orchestrator.ts'],
  };
  for (const [fn, allowed] of Object.entries(users))
    for (const { file, text } of SRC) if (text.includes(fn)) assert.ok(allowed.includes(file) || file.startsWith('src/testing/'), `${file}: ${fn}`);
  // The production orchestrator wires only production capabilities.
  const orch = SRC.find((s) => s.file === 'src/execution-orchestrator.ts')?.text ?? '';
  const prod = orch.slice(orch.indexOf('export function executeOneVmSmoke('));
  for (const token of ['verifyHumanAuthorization,', 'gate: evaluateExecutionGate,', 'createTransport: createRealLimaTransport,', 'startRun,', 'guest: NO_GUEST_AGENT,', 'snapshot: snapshotExecutionContext,'])
    assert.ok(prod.includes(token), token);
  assert.ok(!/Core\(|ForTests|TEST_ANCHOR/.test(prod.replace('executeOneVmSmokeCore(', '')));
  assert.equal(runner.REAL_EXECUTION_ENABLED, false);
  assert.equal(runner.LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, false);
  assert.equal(runner.PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, false);
});

test('pre-smoke: smoke evidence is derived, never caller-declared', () => {
  const smoke = SRC.find((s) => s.file === 'src/smoke-one-vm.ts')?.text ?? '';
  assert.ok(smoke.includes('ISSUED_OBSERVATIONS.has(input)'));
  // B2 async boundary hardening (stricter): REAL_GATED is measured only with an issued ELIGIBLE assessment.
  assert.ok(/if \(authority === 'REAL_GATED'\) return isEligibleMeasuredAssessment\(measured\) \? 'measured' : 'unverified';/.test(smoke));
  assert.equal((smoke.match(/'measured'/g) ?? []).length, 2, 'measured appears only in the type and the REAL_GATED branch');
  assert.ok(!/evidenceClass:\s*'measured'/.test(smoke));
});

// --- B2 async boundary hardening static boundary ----------------------------------------------------------
const src = (f: string) => SRC.find((s) => s.file === f)?.text ?? '';

test('async boundary: no OS process primitive, timer or clock implementation in src; nothing approves an adapter or primitive', () => {
  for (const { file, text } of SRC) {
    if (file !== 'src/os-process-binding.ts') assert.ok(!/implements\s+(AsyncProcessPrimitive|ExecutionTimer|AsyncProcessHandle)/.test(text), `${file}: an OS primitive / timer`);
    assert.ok(!/APPROVED_PROCESS_(ADAPTERS|PRIMITIVES)\.add\(/.test(text), `${file}: approves an adapter / primitive`);
  }
  const authority = src('src/transport-authority.ts');
  assert.equal((authority.match(/new WeakSet<object>\(\)/g) ?? []).length, 3);
  // The supervisor imports only types from the transport (no child process, no timer: checked by the token rules).
  assert.deepEqual(specifiers(src('src/async-process-supervisor.ts')), ['./process-transport.ts']);
});

test('async boundary: the synchronous production path is retired; the async production wiring is fixed and data-only', () => {
  const pt = src('src/process-transport.ts');
  assert.ok(pt.includes("throw new Error('real_transport_not_authorized:sync_transport_retired');"));
  // Stage 2B WP6-1a (stricter): the synchronous transport has no REAL_GATED state at all.
  assert.ok(!pt.includes("'REAL_GATED'"), 'no gated synchronous transport');
  const so = src('src/execution-orchestrator.ts');
  assert.ok(so.includes("return refused('SYNC_PATH_RETIRED', ['sync_execution_path_retired']);"));
  const ao = src('src/async-execution-orchestrator.ts');
  const wiring = ao.slice(ao.indexOf('const PRODUCTION_CAPABILITIES'), ao.indexOf('export function executeOneVmSmokeAsync('));
  for (const token of ['snapshot: snapshotExecutionContext,', 'livePolicy: readLivePolicy,', 'verifyAuthorization: verifyHumanAuthorization,', 'gate: evaluateExecutionGate,', 'runtimeApproved: isRuntimeVerifiedOffline,', 'executionCapabilities: productionExecutionCapabilities,', 'startRun: startRunAsync,', 'guest: NO_GUEST_AGENT,'])
    assert.ok(wiring.includes(token), token);
  assert.ok(!/ForTests|testing\/|TEST/.test(wiring));
  // The production request type carries no implementation and no policy.
  const request = ao.slice(ao.indexOf('export interface AsyncSmokeRequest'), ao.indexOf('export interface AsyncOrchestratorCapabilities'));
  for (const field of ['processAdapter', 'hostChecks', 'configWriter', 'clock', 'livePolicy', 'transport', 'timer']) assert.ok(!new RegExp(`readonly ${field}\\??:`).test(request), field);
  // The production capability factory never succeeds in this scope.
  const tc = src('src/trusted-capabilities.ts');
  const factory = tc.slice(tc.indexOf('export function productionExecutionCapabilities'), tc.indexOf('export function issueTestExecutionCapabilities'));
  assert.ok(!/ok: true/.test(factory));
});

test('async boundary: issuing and marking capabilities, the async cores and the async test transport are confined', () => {
  const users: Record<string, readonly string[]> = {
    issueTestExecutionCapabilities: ['src/trusted-capabilities.ts'],
    markTestOrchestratorCapabilities: ['src/trusted-capabilities.ts'],
    executeOneVmSmokeAsyncCore: ['src/async-execution-orchestrator.ts'],
    runControllerAsync: ['src/controller-core.ts', 'src/controller.ts'],
    recoverCoreAsync: ['src/controller-core.ts', 'src/controller.ts'],
    // HD-0031 C5: the one-slot probe path of the Controller, used only by the probe entry (and the TEST wiring).
    runProbeControllerAsync: ['src/controller-core.ts', 'src/reference-probe-orchestrator.ts'],
  };
  for (const [fn, allowed] of Object.entries(users))
    for (const { file, text } of SRC) if (text.includes(fn)) assert.ok(allowed.includes(file) || file.startsWith('src/testing/'), `${file}: ${fn}`);
  for (const hidden of ['AsyncRealLimaTransport', 'executeOneVmSmokeAsyncCore', 'issueTestExecutionCapabilities', 'markTestOrchestratorCapabilities', 'markProductionOrchestratorCapabilities', 'runControllerAsync', 'recoverCoreAsync', 'commandMatchesContext', 'isApprovedProcessAdapter', 'isApprovedProcessPrimitive', 'lifecyclePrimitiveOf'])
    assert.ok(!Object.keys(runner).includes(hidden), hidden);
  // Stage 2B WP6-1a (added): no function can mark PRODUCTION; the production orchestrator wiring is one private, frozen
  // object recognised by identity in exactly one place; execution origins are written only as TEST.
  for (const { file, text } of SRC) assert.ok(!text.includes('markProductionOrchestratorCapabilities'), `${file}: markProductionOrchestratorCapabilities`);
  const aoText = src('src/async-execution-orchestrator.ts');
  assert.ok(!/export\s+const\s+PRODUCTION_CAPABILITIES/.test(aoText) && !/export\s*\{[^}]*PRODUCTION_CAPABILITIES/.test(aoText), 'PRODUCTION_CAPABILITIES exported');
  assert.ok(aoText.includes('const PRODUCTION_CAPABILITIES: AsyncOrchestratorCapabilities = Object.freeze({'));
  assert.equal((aoText.match(/return 'PRODUCTION';/g) ?? []).length, 1);
  assert.ok(aoText.includes("if (caps === PRODUCTION_CAPABILITIES) return 'PRODUCTION';"));
  assert.ok(aoText.includes('const origin = orchestratorOrigin(caps);'));
  const tcText = src('src/trusted-capabilities.ts');
  assert.equal((tcText.match(/EXECUTION_ORIGIN\.set\(/g) ?? []).length, 1);
  assert.ok(tcText.includes("EXECUTION_ORIGIN.set(frozen, 'TEST');"));
  assert.ok(!/\.set\([^)]*'PRODUCTION'\)/.test(tcText) && !/\.add\([^)]*PRODUCTION/.test(tcText), 'something records PRODUCTION');
  // The authority view: exactly its three imports, not exported from the package entry.
  assert.deepEqual(specifiers(src('src/transport-authority-view.ts')), ['./async-process-transport.ts', './process-transport.ts', './transport-authority.ts']);
  assert.ok(!specifiers(src('src/index.ts')).some((x) => x.includes('transport-authority')));
  // The Controller logic exists once: both drivers run controllerSteps; the backend logic exists once (LimaBackendLogic).
  const core = src('src/controller-core.ts');
  assert.equal((core.match(/function\* controllerSteps\(/g) ?? []).length, 1);
  assert.ok(core.includes('driveSync(controllerSteps(') && core.includes('driveAsync(controllerSteps('));
  const lb = src('src/lima-backend.ts');
  assert.equal((lb.match(/class LimaBackendLogic/g) ?? []).length, 1);
  assert.ok(!/class LimaBackend implements TrialVmBackend \{[^}]*#run\(/.test(lb));
  // Measured evidence is issued in exactly one place.
  const me = src('src/measured-evidence.ts');
  assert.equal((me.match(/ISSUED_ELIGIBLE\.add\(/g) ?? []).length, 1);
  for (const { file, text } of SRC) if (file !== 'src/measured-evidence.ts') assert.ok(!text.includes("status: 'ELIGIBLE'"), file);
});

// --- B2 OS binding safety closure static boundary ----------------------------------------------------------
test('OS binding closure: node:child_process, the process clock and timers exist only in their isolated modules, used exactly as reviewed', () => {
  for (const { file, text } of SRC) {
    if (file !== 'src/os-process-binding.ts') assert.ok(!text.includes('child_process'), `${file}: child_process`);
    if (file !== 'src/os-clock-timer.ts' && file !== 'src/host-clock-source.ts') assert.ok(!/process\.hrtime|setTimeout|clearTimeout/.test(text), `${file}: clock / timer`);
  }
  const binding = codeOnly(src('src/os-process-binding.ts'));
  // HS-01 wiring preparation (changed rule, reported): the binding reads the run's journal through ownership-journal.ts
  // (read-back of the durable START_INTENT for the trusted intent capability).
  assert.deepEqual(specifiers(binding), ['node:child_process', 'node:fs', './ownership-journal.ts', './async-process-supervisor.ts', './process-transport.ts']);
  assert.equal((binding.match(/child_process/g) ?? []).length, 1, 'only the import');
  assert.equal((binding.match(/\bspawn\(/g) ?? []).length, 1, 'one call site');
  assert.equal((binding.match(/process\./g) ?? []).length, 1, 'one process API use');
  assert.ok(binding.includes('process.kill(-pgid, signal);'), 'signals go to the negative process group id');
  // HS-01 safety closure (changed rule, reported): the cwd is passed only when the options carry one (HS-01 primitive).
  assert.ok(/spawn\(file, \[\.\.\.args\], \{ shell: options\.shell, detached: options\.detached, stdio: \[\.\.\.options\.stdio\], env: \{ \.\.\.options\.env \}, windowsHide: options\.windowsHide, \.\.\.\(options\.cwd !== undefined \? \{ cwd: options\.cwd \} : \{\}\) \}\)/.test(binding));
  assert.ok(binding.includes("Object.freeze({ shell: false, detached: true, stdio: Object.freeze(['ignore', 'pipe', 'pipe'] as const), env: Object.freeze({ ...spec.env }), windowsHide: true })"));
  // The real call sits inside the REAL_OPERATIONS object; nothing runs at import time.
  const real = binding.slice(binding.indexOf('const REAL_OPERATIONS'), binding.indexOf('});', binding.indexOf('const REAL_OPERATIONS')));
  assert.ok(real.includes('spawn(') && real.includes('process.kill('));
  for (const line of binding.split('\n')) if (/^[a-zA-Z]/.test(line)) assert.ok(/^(import|export|const|class|function|interface|type|\}|\)|\]|async)/.test(line), `top-level statement: ${line}`);
  const clock = codeOnly(src('src/os-clock-timer.ts'));
  assert.deepEqual(specifiers(clock), ['./async-process-supervisor.ts']);
  assert.equal((clock.match(/process\.hrtime\.bigint\(\)/g) ?? []).length, 1);
  assert.equal((clock.match(/process\./g) ?? []).length, 1);
  assert.equal((clock.match(/\bsetTimeout\(/g) ?? []).length, 1);
  assert.equal((clock.match(/\bclearTimeout\(/g) ?? []).length, 1);
  assert.ok(!/Date|performance/.test(clock), 'no wall clock');
});

test('Process ownership closure: the binding signals a group only while the child exit is unobserved; the writer never deletes a published file on failure', () => {
  const binding = codeOnly(src('src/os-process-binding.ts'));
  const signalGroup = binding.slice(binding.indexOf('  signalGroup(signal:'), binding.indexOf('\n  }\n', binding.indexOf('  signalGroup(signal:')));
  assert.ok(signalGroup.includes('if (token !== this.token) return \'AUTHORITY_LOST\';'), 'ownership token checked first');
  const authority = signalGroup.indexOf('if (this.#exitObserved || this.#child.exitCode !== null || this.#child.signalCode !== null)');
  const send = signalGroup.search(/this\.#ops\.signalGroup\(this\.#pid, signal\)/);
  assert.ok(authority >= 0 && send > authority, 'the exit check precedes the only signal send');
  assert.equal((binding.match(/\.signalGroup\(this\.#pid, signal\)/g) ?? []).length, 1, 'one signal send');
  // After the exit the group is only probed with signal 0 (never terminated by its number).
  assert.equal((binding.match(/\.signalGroup\(this\.#pid, 0\)/g) ?? []).length, 1, 'one existence probe');
  const writer = codeOnly(src('src/vm-config-writer.ts'));
  const failure = writer.slice(writer.indexOf('      if (published) {'), writer.indexOf('      let cleaned = true;'));
  assert.ok(failure.length > 0 && !/unlink|rm/.test(failure), 'no deletion after a publish');
  assert.ok(!/renameSync/.test(writer), 'publish by hard link only (rename would overwrite)');
});

test('Durable ownership: the slot is reserved and the START_INTENT journaled before the only start request; every fire-and-forget chain ends in a catch', () => {
  const sup = codeOnly(src('src/async-process-supervisor.ts'));
  const reserve = sup.indexOf('const record = ownership.reserve(command);');
  const intent = sup.indexOf("if (!ownership.log(record, 'START_INTENT', { command })) {");
  const start = sup.indexOf('ticket = primitive.requestStart(spec);');
  assert.ok(reserve > 0 && intent > reserve && start > intent, 'reserve -> intent -> start');
  assert.equal((sup.match(/primitive\.requestStart\(/g) ?? []).length, 1, 'one start request');
  // Every `void <promise>` chain is terminated by .catch(watchFailed(...)).
  const chains = sup.split(/\bvoid\s+(?=[a-zA-Z_])/).slice(1);
  assert.ok(chains.length >= 2);
  for (const c of chains) assert.ok(/^[\s\S]*?\.catch\(watchFailed\(ownership, record\)\);/.test(c.slice(0, 2500)), `unterminated chain: ${c.slice(0, 60)}`);
  const journal = codeOnly(src('src/ownership-journal.ts'));
  assert.ok(!/\bunlinkSync|\bftruncateSync|\btruncateSync|\brmSync|\brenameSync/.test(journal), 'the journal never deletes, truncates or replaces');
});

test('OS binding closure: the isolated modules are unreachable from production (no src import, not in the package entry graph, not in the capability factory)', () => {
  for (const mod of ISOLATED_MODULES) {
    const leaf = `./${path.posix.basename(mod)}`;
    // Stage 2B WP2 (HD-0001, production_vm_config_write): the reviewed runtime-validation factory is the one importer of
    // the configuration writer (and of no other isolated module).
    // WP-M1-L2 Stage 1 (changed rule, reported): the local process port is the one more importer of the process binding
    // and of the clock / timer binding; it is itself unreachable (checked below).
    const importer = (file: string) => file === mod || (mod === 'src/vm-config-writer.ts' && file === 'src/runtime-validation-config-writer.ts') ||
      ((mod === 'src/os-process-binding.ts' || mod === 'src/os-clock-timer.ts') && file === 'src/local-synthetic-real-port.ts');
    for (const { file, text } of SRC) if (!importer(file)) assert.ok(!specifiers(text).includes(leaf) && !text.includes(`'${leaf}'`), `${file} imports ${mod}`);
    assert.ok(!importGraph('src/index.ts').has(mod), `${mod} reachable from the package entry`);
  }
  // WP-M1-L2 Stage 1: the local process port itself: no src module imports it, the package entry does not reach it, and
  // it builds its real dependencies only past the execution permission (false).
  for (const { file, text } of SRC) if (file !== 'src/local-synthetic-real-port.ts') assert.ok(!codeOnly(text).includes('local-synthetic-real-port'), `${file} imports the local process port`);
  assert.ok(!importGraph('src/index.ts').has('src/local-synthetic-real-port.ts'));
  // WP-M1-L2 Stage 2B prep (changed rule, reported): the REAL_LOCAL issuer of the adapter is claimed once, by the real port
  // at its load; no other src module names it; a test may only show that a second claim gets nothing.
  for (const { file, text } of SRC) if (!['src/local-synthetic-execution.ts', 'src/local-synthetic-real-port.ts'].includes(file)) assert.ok(!text.includes('claimRealLocalPortIssuer'), file);
  assert.equal((codeOnly(src('src/local-synthetic-real-port.ts')).match(/claimRealLocalPortIssuer\(\)/g) ?? []).length, 1);
  assert.ok(src('src/local-synthetic-real-port.ts').includes('const REAL_LOCAL_ISSUER = claimRealLocalPortIssuer();'));
  assert.ok(!/issuePort\('REAL_LOCAL'/.test(src('src/local-synthetic-execution.ts').split('export function claimRealLocalPortIssuer')[0]!), 'REAL_LOCAL only inside the claimed issuer');
  for (const { file, text } of TESTS) {
    if (file === 'test/boundary.test.ts') continue;
    const calls = [...text.matchAll(/claimRealLocalPortIssuer\(\)/g)].length;
    const asserted = [...text.matchAll(/assert\.equal\(claimRealLocalPortIssuer\(\), undefined\)/g)].length;
    assert.equal(calls, asserted, `${file} claims the REAL_LOCAL issuer`);
  }
  const lp = codeOnly(src('src/local-synthetic-real-port.ts'));
  const issue = lp.slice(lp.indexOf('export function issueLocalRealPort'));
  assert.ok(issue.indexOf("if (origin === 'PRODUCTION')") >= 0 && issue.indexOf("if (origin === 'PRODUCTION')") < issue.indexOf('if (!(LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED as boolean))'));
  assert.ok(issue.indexOf('if (!(LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED as boolean))') < issue.indexOf('const deps = realLocalDeps();'));
  assert.equal((lp.match(/realLocalDeps\(\)/g) ?? []).length, 2, 'the definition and the one call past the permission');
  // WP-M1-L2 Stage 2B prep (changed rule, reported): and exactly the two test-runner markers of the refusal.
  assert.equal((lp.match(/\bprocess\.(\w+)(\.\w+)?/g) ?? []).sort().join(','), 'process.env.NODE_TEST_CONTEXT,process.env.VITEST,process.execPath,process.version');
  assert.ok(!/process\.(chdir|cwd|kill|argv|exit)|process\.env(?!\.(NODE_TEST_CONTEXT|VITEST) !== undefined)|spawn|child_process|setTimeout|Date\.now/.test(lp));
  assert.ok(issue.indexOf("if (process.env.NODE_TEST_CONTEXT !== undefined || process.env.VITEST !== undefined) denied.push('test_runner_detected');") > 0 &&
    issue.indexOf("denied.push('test_runner_detected');") < issue.indexOf('const deps = realLocalDeps();'));
  const tc = src('src/trusted-capabilities.ts');
  for (const name of ['createNodeProcessPrimitive', 'createMonotonicClock', 'createExecutionTimer', 'PrivateVmConfigWriter']) {
    assert.ok(!tc.includes(name), `factory references ${name}`);
    assert.ok(!Object.keys(runner).includes(name), `exported ${name}`);
  }
  const factory = tc.slice(tc.indexOf('export function productionExecutionCapabilities'), tc.indexOf('export function issueTestExecutionCapabilities'));
  assert.ok(!/ok: true/.test(factory));
});

test('OS binding closure: permits are issued only by the gated async orchestrator; the sync production entry is a constant refusal', () => {
  for (const { file, text } of SRC) {
    if (text.includes('issueProductionRunPermit(')) assert.ok(['src/run-permit.ts', 'src/async-execution-orchestrator.ts'].includes(file), file);
    if (text.includes('issueProductionRecoveryPermit(')) assert.ok(file === 'src/run-permit.ts', file);
    if (text.includes('consumePermit(')) assert.ok(['src/run-permit.ts', 'src/controller.ts'].includes(file), file);
  }
  const permit = src('src/run-permit.ts');
  assert.equal((permit.match(/ISSUED\.set\(/g) ?? []).length, 2);
  assert.ok(/if \(!REAL_EXECUTION_ENABLED \|\| !isExecutionDecisionAuthorized\(decision\)\) return undefined;/.test(permit));
  assert.ok(/if \(!REAL_EXECUTION_ENABLED \|\| capabilityOrigin\(capabilities\) !== 'PRODUCTION'\) return undefined;/.test(permit));
  // Static only (unreachable in this scope, no permit can be issued): single use, identity binding, and the production
  // orchestrator path that issues the permit for exactly the objects it passes to the Controller.
  assert.ok(permit.includes("if (issued.used) return 'permit_already_used';") && permit.includes('issued.used = true;'));
  assert.ok(permit.includes('keys.every((k) => issued.binding[k] === actual[k])'));
  const ao = src('src/async-execution-orchestrator.ts');
  assert.ok(/if \(origin === 'PRODUCTION'\) \{\n    permit = issueProductionRunPermit\(beforeRun, \{ runId: request\.runId, store: runEnv\.store, backend: runEnv\.backend, clock: runEnv\.clock, cancellation: runEnv\.cancellation \}\);\n    if \(permit === undefined\) return abandon\('GATE_BEFORE_RUN', \['run_permit_not_issued'\]\);/.test(ao));
  const controller = src('src/controller.ts');
  const sync = controller.slice(controller.indexOf('export function startRun('), controller.indexOf('export function startRunAsync('));
  assert.ok(sync.includes("return refuseRun('sync_execution_path_retired');") && !sync.includes('runController'));
  for (const fn of ['export function startRunAsync(', 'export function recoverRunAsync(', 'export function recoverRun(']) {
    const body = controller.slice(controller.indexOf(fn), controller.indexOf('\n}\n', controller.indexOf(fn)));
    assert.ok(/const permitRule = consumePermit\(/.test(body.split('\n').slice(0, 6).join('\n')), `${fn} checks the permit first`);
  }
  assert.ok(!controller.includes('runController,') && !controller.includes('runController('), 'the sync driver is not reachable from the production entry');
});

// --- B2 limited OS harness preparation static boundary (Authorization TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY)
// The test-only harness (test/os-lifecycle-harness/) must not be able to start or signal a real process, must not be
// reachable from the product, and must not be started implicitly by npm scripts or CI. Additive: no earlier rule changed.
const HARNESS_DIR = 'test/os-lifecycle-harness/';
const HARNESS = TESTS.filter((x) => x.file.startsWith(HARNESS_DIR));
const repoRoot = path.resolve(packageRoot, '../..');

test('limited OS harness: the harness modules import no OS binding, real timer, file-system or process module; only the reviewed src entry points', () => {
  // HS-01 execution entry (changed rule, reported): execution-context.ts and hs01-entry.ts are added; every rule below
  // applies to them unchanged.
  assert.deepEqual(HARNESS.map((x) => x.file).sort(), ['allowlist.ts', 'emergency-stop.ts', 'event-chain.ts', 'evidence.ts', 'execution-context.ts', 'gate.ts', 'harness.ts', 'hs01-entry.ts', 'isolation.ts', 'observer.ts', 'provenance.ts', 'real-entry.ts', 'real-os-evidence.ts', 'scenarios.ts'].map((f) => `${HARNESS_DIR}${f}`));
  const allowed = new Set(['node:path', 'node:os', 'node:crypto', '../../src/index.ts', '../../src/vm-config-writer.ts', '../../src/ownership-journal.ts']);
  for (const { file, text } of HARNESS) {
    // Final audit fix 2: only provenance.ts may import the synthetic fake (for its runtime brand check).
    // HS-01 safety closure (changed rule, reported): event-chain.ts may import the binding's read-only provenance / trace
    // accessors (bindingTraceOf, types). No harness module may name a factory or the real operations.
    for (const spec of specifiers(text)) assert.ok(allowed.has(spec) || /^\.\/[a-z-]+\.ts$/.test(spec) || (file === `${HARNESS_DIR}provenance.ts` && spec === '../support/async-fakes.ts') || (file === `${HARNESS_DIR}event-chain.ts` && spec === '../../src/os-process-binding.ts'), `${file}: ${spec}`);
    const code0 = codeOnly(text);
    // HS-01 CWD preflight (changed rule, reported; authorized hs01_primitive_trace_pairing_preflight): the read-only
    // pairing check bindingTracePairsWith is added to the exact import; no factory, no provenance-of-primitive accessor.
    if (file === `${HARNESS_DIR}event-chain.ts`) assert.ok(/^import \{ bindingTraceOf, bindingTracePairsWith, type BindingEvent, type BindingProvenance \} from '\.\.\/\.\.\/src\/os-process-binding\.ts';$/m.test(code0), 'read-only binding accessors only');
    const code = file === `${HARNESS_DIR}event-chain.ts` ? code0.replace("from '../../src/os-process-binding.ts'", '') : code0;
    for (const token of ['createHs01ProcessPrimitive', 'bindingProvenanceOf(', 'os-process-binding', 'os-clock-timer', 'createNodeProcessPrimitive', 'createExecutionTimer', 'createMonotonicClock', 'REAL_OPERATIONS', 'process.kill', 'process.env', 'process.argv', 'process.exit', 'process.cwd', 'node:fs', 'child_process', 'spawn', 'exec(', 'execFile', 'setTimeout', 'setInterval', 'Date.now', 'performance.now', 'process.hrtime', 'fetch(', 'testing/'])
      assert.ok(!code.includes(token), `${file}: ${token}`);
    // Signals go only through a supervised handle with its token: no numeric PID / PGID anywhere.
    assert.ok(!/signalGroup\(\s*-?\d|\.kill\(/.test(code), `${file}: numeric signal target`);
  }
});

test('limited OS harness: the real-OS entry is a constant refusal; the execution flag is a literal false; REAL_OS_VERIFIED is never produced', () => {
  const gate = codeOnly(HARNESS.find((x) => x.file === `${HARNESS_DIR}gate.ts`)?.text ?? '');
  assert.equal((gate.match(/OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED/g) ?? []).length, 2, 'declaration + one read');
  assert.ok(gate.includes('export const OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED = false as const;'));
  assert.ok(/export function runRealOsLifecycleHarness\(input: HarnessGateInput\): HarnessGateDecision \{\n  return evaluateHarnessGate\(input\);\n\}/.test(gate));
  assert.ok(/readonly decision: 'REFUSED';/.test(gate) && !/'AUTHORIZED'|'ALLOWED'|decision: 'OK'/.test(gate));
  assert.ok(gate.includes("reasons.add('real_os_binding_not_wired');"), 'unconditional refusal reason');
  for (const { file, text } of HARNESS) {
    const code = codeOnly(text);
    if (file !== `${HARNESS_DIR}gate.ts`) assert.ok(!code.includes('OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED'), file);
    if (file !== `${HARNESS_DIR}evidence.ts`) assert.ok(!code.includes("'REAL_OS_VERIFIED'"), `${file}: REAL_OS_VERIFIED`);
    assert.ok(!/verdict\s*[:=]\s*'REAL_OS_VERIFIED'/.test(code), `${file}: assigns REAL_OS_VERIFIED`);
    assert.ok(!/evidenceClass:\s*'measured'|productMeasuredEvidence:\s*true/.test(code), `${file}: product measured evidence`);
  }
  const ev = codeOnly(HARNESS.find((x) => x.file === `${HARNESS_DIR}evidence.ts`)?.text ?? '');
  assert.equal((ev.match(/'REAL_OS_VERIFIED'/g) ?? []).length, 2, 'vocabulary + the validator refusal only');
  assert.equal((ev.match(/ISSUED\.add\(/g) ?? []).length, 3, 'scenario, not-run and run summary issuance only');
});

test('limited OS harness: unreachable from the product and started by no npm script or CI workflow; only its own test drives it, with fakes', () => {
  for (const { file, text } of SRC) assert.ok(!text.includes('os-lifecycle-harness'), `${file} names the harness`);
  for (const f of importGraph('src/index.ts')) assert.ok(f.startsWith('src/'), f);
  const users = TESTS.filter((x) => !x.file.startsWith(HARNESS_DIR) && x.file !== 'test/boundary.test.ts' && x.text.includes('os-lifecycle-harness/'));
  // HS-01 safety closure (changed rule, reported): the binding's contract test also drives the event chain / evidence
  // with fake OS operations (it is the only test that may emit the fake child's start event).
  assert.deepEqual(users.map((x) => x.file).sort(), ['test/os-lifecycle-harness.test.ts', 'test/os-process-binding.test.ts']);
  const harnessTest = users[0]?.text ?? '';
  for (const spec of specifiers(harnessTest)) assert.ok(!/os-process-binding|os-clock-timer|testing\//.test(spec), spec);
  assert.ok(/primitive: fake,/.test(harnessTest) && /timer: world,/.test(harnessTest), 'the synthetic run gets the fake primitive and the virtual clock');
  // npm scripts: unchanged set, nothing names the harness or a real-OS switch.
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  assert.deepEqual(Object.keys(pkg.scripts).sort(), ['test', 'test:b1', 'test:b2-entry', 'typecheck']);
  for (const v of Object.values(pkg.scripts)) assert.ok(!/os-lifecycle|real-os|REAL_OS|PHANTOM_OS/i.test(v), v);
  // CI: verify.yml names no harness entry, real-OS switch or manual trigger. Execution preparation (changed rule,
  // reported): the inert os-lifecycle-harness.yml is the only other workflow; it is checked strictly below.
  const wfDir = path.join(repoRoot, '.github', 'workflows');
  assert.deepEqual(readdirSync(wfDir).sort(), ['os-lifecycle-harness.yml', 'verify.yml']);
  const wf = readFileSync(path.join(wfDir, 'verify.yml'), 'utf8');
  assert.ok(!/os-lifecycle|runRealOsLifecycleHarness|real-os|REAL_OS|PHANTOM_OS|workflow_dispatch|repository_dispatch|schedule:/i.test(wf));
});

test('limited OS harness final audit fix: provenance and identity precede the only forwarding start; every fire-and-forget promise is watched', () => {
  const observer = codeOnly(HARNESS.find((x) => x.file === `${HARNESS_DIR}observer.ts`)?.text ?? '');
  const body = observer.slice(observer.indexOf('  requestStart(spec: ProcessRunSpec): StartTicket {'));
  const forward = body.indexOf('ticket = this.#inner.requestStart(spec);');
  assert.equal((observer.match(/this\.#inner\.requestStart\(/g) ?? []).length, 1, 'one forwarding call');
  for (const guard of ['assessExecutableIdentity(this.#approved.executable, this.#o.executableProbe)', "refuse('executable_identity_changed', 'EXECUTABLE_IDENTITY_CHANGED')", 'if (!syntheticPrimitiveProvenance(this.#inner).ok)', "refuse('no_durable_intent_for_this_start'", 'checkCommandRequest('])
    assert.ok(body.indexOf(guard) > 0 && body.indexOf(guard) < forward, guard);
  assert.ok(observer.includes('requireSyntheticPrimitive(inner);'), 'the constructor requires the synthetic fake');
  const harness = codeOnly(HARNESS.find((x) => x.file === `${HARNESS_DIR}harness.ts`)?.text ?? '');
  const voids = harness.match(/\bvoid\s+[a-zA-Z_.]+\(/g) ?? [];
  assert.ok(voids.length >= 2 && voids.every((v) => v === 'void watched('), voids.join(','));
  assert.ok(!/\.requested\.then\(|\.fired\.then\(/.test(harness), 'no unguarded then on a monitored promise');
  const provenance = harness.indexOf('const provenance = syntheticPrimitiveProvenance(input.primitive);');
  assert.ok(provenance > 0 && provenance < harness.indexOf('new ObservingPrimitive('), 'provenance before the observer exists');
});

// --- B2 limited OS execution preparation static boundary (Authorization TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY)
test('limited OS execution preparation: verify.yml is byte-unchanged; the HS-01 workflow is manual-only, statically disabled, permission-less and runs nothing', () => {
  const wfDir = path.join(repoRoot, '.github', 'workflows');
  const verify = readFileSync(path.join(wfDir, 'verify.yml'));
  assert.equal(createHash('sha256').update(verify).digest('hex'), '162c1d5aa28c498515e65b1ed867af18f89a46be314af363852884cf7c8be9c9');
  const wf = readFileSync(path.join(wfDir, 'os-lifecycle-harness.yml'), 'utf8');
  const code = wf.split('\n').filter((l) => !/^\s*#/.test(l) && l.trim() !== '');
  const top = code.filter((l) => /^\S/.test(l));
  assert.deepEqual(top, ['name: os-lifecycle-harness', 'on:', 'permissions: {}', 'concurrency:', 'jobs:']);
  // Trigger: exactly workflow_dispatch, without inputs.
  const on = code.slice(code.indexOf('on:') + 1, code.indexOf('permissions: {}'));
  assert.deepEqual(on, ['  workflow_dispatch:']);
  for (const t of ['push', 'pull_request', 'schedule', 'workflow_run', 'repository_dispatch', 'workflow_call', 'inputs', 'release:', 'issue']) assert.ok(!code.some((l) => l.includes(t)), t);
  // One job, statically disabled, bounded, no permissions.
  const jobs = code.slice(code.indexOf('jobs:') + 1);
  assert.deepEqual(jobs.filter((l) => /^ {2}\S/.test(l)), ['  hs01-real-os:']);
  for (const line of ['    if: false', '    runs-on: ubuntu-24.04', '    timeout-minutes: 5', '    environment: phantom-os-lifecycle-hs01', '    permissions: {}']) assert.ok(jobs.includes(line), line);
  assert.equal(code.filter((l) => /^\s+if:/.test(l)).length, 1, 'no other condition');
  assert.ok(code.includes('  group: os-lifecycle-harness') && code.includes('  cancel-in-progress: false'));
  // Nothing is fetched, cached, interpolated or executed except the refusal.
  for (const t of ['uses:', 'secrets', 'cache', '${{', 'github.event', 'env:', 'npm', 'node', 'npx', 'checkout', 'os-lifecycle-harness/', 'run-real', 'curl', 'wget', 'bash -c', 'sh -c', 'eval', 'continue-on-error', 'persist-credentials: true'])
    assert.ok(!code.some((l) => l.includes(t)), t);
  const steps = jobs.slice(jobs.indexOf('    steps:') + 1);
  assert.deepEqual(steps, ['      - name: Refuse (not authorized in this scope)', '        run: |', '          echo "B2 limited OS execution is not authorized (TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY)."', '          exit 1']);
});

test('limited OS execution preparation: the HS-01 real-OS entry and the REAL_OS evidence issuer are constant refusals; no switch, binding or primitive exists', () => {
  const entry = codeOnly(HARNESS.find((x) => x.file === `${HARNESS_DIR}real-entry.ts`)?.text ?? '');
  assert.ok(/export function prepareRealOsHs01Execution\(request: unknown, monitors: unknown, livePolicy: unknown\): RealOsEntryDecision \{\n  const validation = validateRealOsHs01Request\(request, monitors, livePolicy\);\n  const reasons: RealOsEntryReason\[\] = \['real_os_execution_not_authorized_in_this_scope', 'real_os_binding_not_wired', \.\.\.validation\];/.test(entry));
  assert.ok(/readonly decision: 'REFUSED';/.test(entry) && !/decision: '(AUTHORIZED|ALLOWED|OK|ACCEPTED)'/.test(entry));
  const ev = codeOnly(HARNESS.find((x) => x.file === `${HARNESS_DIR}real-os-evidence.ts`)?.text ?? '');
  // HS-01 safety closure (changed rule, reported; stricter): issuance also adds the authenticity failures.
  assert.ok(/return Object\.freeze\(\{ status: 'REFUSED' as const, reasons: Object\.freeze\(\['real_os_verified_issuance_not_authorized_in_this_scope', \.\.\.a\.data\.failures, \.\.\.a\.failures\]\), contract: a\.data\.contract, authenticity: a\.authenticity \}\);/.test(ev));
  for (const { file, text } of HARNESS) {
    const c = codeOnly(text);
    // No execution switch: no new authorized / enabled constant, no environment / CLI read, no real primitive.
    assert.ok(!/export const [A-Z_]*(AUTHORIZED|ENABLED|ALLOWED)[A-Z_]* = true/.test(c), file);
    if (file !== `${HARNESS_DIR}gate.ts`) assert.ok(!/export const [A-Z_]*(AUTHORIZED|ENABLED)\b/.test(c), `${file}: a new flag`);
    assert.ok(!/status: 'REAL_OS_VERIFIED'|verdict: 'REAL_OS_VERIFIED'/.test(c), file);
  }
  for (const f of ['real-entry.ts', 'real-os-evidence.ts']) {
    const t = codeOnly(HARNESS.find((x) => x.file === `${HARNESS_DIR}${f}`)?.text ?? '');
    assert.ok(!/requestStart\(|superviseProcessAsync|ObservingPrimitive|runSyntheticHarness|FakeAsyncPrimitive|\.subscribe\(/.test(t), `${f} starts or subscribes nothing`);
  }
});

// --- B2 HS-01 real OS safety closure static boundary (Authorization TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY) ---
test('HS-01 safety closure: the binding reads directories only, sets a cwd only in the HS-01 primitive, exports no real operations and no PID-based API', () => {
  const binding = codeOnly(src('src/os-process-binding.ts'));
  // node:fs: exactly one lstat and one realpath, inside REAL_OPERATIONS.inspectDirectory; nothing that writes.
  assert.equal((binding.match(/\bfs\./g) ?? []).length, 2);
  assert.ok(binding.includes('const st = fs.lstatSync(p, { bigint: true });') && binding.includes('return { realpath: fs.realpathSync(p),'));
  for (const w of ['writeFile', 'appendFile', 'openSync', 'mkdir', 'rmSync', 'rmdir', 'unlink', 'rename', 'chmod', 'chown', 'symlink', 'link(', 'copyFile', 'cpSync', 'truncateSync', 'ftruncate', 'createWriteStream', 'utimes'])
    assert.ok(!binding.includes(w), w);
  const real = binding.slice(binding.indexOf('const REAL_OPERATIONS'), binding.indexOf('// --- provenance and the binding-issued event trace'));
  assert.ok(real.includes('fs.lstatSync(') && real.includes('fs.realpathSync('));
  // REAL_OPERATIONS is never exported; the HS-01 factory has no default operations.
  assert.ok(!/export\s+(const|\{[^}]*)\s*REAL_OPERATIONS/.test(binding) && !/export \{[^}]*REAL_OPERATIONS/.test(binding));
  // Final audit fix (changed rule, reported): a third required parameter, the durable intent source; still no default.
  // HS-01 wiring preparation (changed rule, reported): the intent source is a caller function (fake operations only) or
  // an issued journal capability; still no default operations.
  assert.ok(binding.includes('export function createHs01ProcessPrimitive(operations: Hs01OsOperations, contract: Hs01WorkingDirectoryContract, intentSource: Hs01IntentSource | object): Hs01PrimitiveResult {'));
  // The start is refused without a valid, unused durable intent, before the options are built.
  const hsStart = binding.slice(binding.indexOf('class Hs01ProcessPrimitive'), binding.indexOf('const FROZEN_PROTOTYPES'));
  assert.ok(hsStart.indexOf("return refuse('no_durable_intent');") > 0 && hsStart.indexOf("return refuse('no_durable_intent');") < hsStart.indexOf('const options: StartChildOptions'));
  // The only cwd in the module: the HS-01 options (the generic start options are unchanged). WP-M1-L2 Stage 1 (changed
  // rule, reported): and the run-root primitive's fixed run root; no other cwd, no process.chdir.
  assert.equal((binding.match(/cwd: this\.#contract\.path/g) ?? []).length, 1);
  assert.equal((binding.match(/cwd: this\.#root/g) ?? []).length, 1);
  assert.equal((binding.match(/\bcwd: this\./g) ?? []).length, 2, 'the start options set a cwd only from these two fields');
  assert.ok(!binding.includes('process.chdir'));
  const runRoot = binding.slice(binding.indexOf('class RunRootProcessPrimitive'), binding.indexOf('export function createRunRootProcessPrimitive'));
  assert.ok(runRoot.includes('cwd: this.#root') && runRoot.includes("Object.hasOwn(spec, 'cwd')"));
  assert.ok(binding.includes("Object.freeze({ shell: false, detached: true, stdio: Object.freeze(['ignore', 'pipe', 'pipe'] as const), env: Object.freeze({ LC_ALL: 'C' }), windowsHide: true, cwd: this.#contract.path })"));
  // HS-01 handles: PROBE_ONLY; the refusal precedes the only signal send.
  const sg = binding.slice(binding.indexOf('  signalGroup(signal:'), binding.indexOf('\n  }\n', binding.indexOf('  signalGroup(signal:')));
  assert.ok(sg.indexOf("if (this.#mode.signals === 'PROBE_ONLY') {") > 0 && sg.indexOf("if (this.#mode.signals === 'PROBE_ONLY') {") < sg.search(/this\.#ops\.signalGroup\(this\.#pid, signal\)/));
  assert.ok(binding.includes("signals: 'PROBE_ONLY' as const, maxProbes: HS01_MAX_GROUP_PROBES"));
  // No exported function takes a pid / pgid; signals only through handles.
  for (const m of binding.matchAll(/export function (\w+)\(([^)]*)\)/g)) assert.ok(!/pid|pgid/i.test(m[2] as string), `${m[1]} takes a pid`);
  // The HS-01 prefix is the private root test prefix.
  assert.ok(binding.includes(`export const HS01_ROOT_PREFIX = '${runner.PRIVATE_ROOT_TEST_DIR_PREFIX}';`));
  // Still unreachable: no src module imports the binding (checked above) and the factory refuses.
  assert.equal(runner.REAL_EXECUTION_ENABLED, false);
});

// --- HS-01 real OS wiring preparation static boundary (still Authorization TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY)
test('HS-01 wiring preparation: REAL operations accept only the journal capability; the capability reads, never writes; no real wiring exists', () => {
  const binding = codeOnly(src('src/os-process-binding.ts'));
  const start = binding.slice(binding.indexOf('class Hs01ProcessPrimitive'), binding.indexOf('const FROZEN_PROTOTYPES'));
  const realCheck = start.indexOf("if (this.#real && source !== 'JOURNAL_CAPABILITY') return refuse('intent_source_not_trusted');");
  assert.ok(realCheck > 0 && realCheck < start.indexOf('const options: StartChildOptions'), 'REAL operations need the capability, before the start');
  // The capability uses only read functions of the journal module.
  // Gate A fix (changed rule, reported): the capability reads only the journal's own file through readBack() (no path).
  const cap = binding.slice(binding.indexOf('export const HS01_INTENT_CAPABILITY_RULES'), binding.indexOf('export interface Hs01WorkingDirectoryContract'));
  assert.ok(cap.length > 500);
  assert.ok(cap.includes('export function issueHs01IntentCapability(journal: DurableOwnershipJournal)') && cap.includes('.readBack()') && !/readOwnershipJournalFile|directory|OWNERSHIP_JOURNAL_FILE_NAME/.test(cap));
  for (const w of ['.append(', 'DurableOwnershipJournal.open(', '.close(', 'fs.']) assert.ok(!cap.includes(w), w);
  // Still no real start: REAL_OPERATIONS is referenced only by its definition, the two provenance comparisons, the
  // generic default and (Gate A, changed rule 4 -> 5, reported) the read-only inspectDirectory delegation of
  // HS01_GATE_A_OPERATIONS; nothing creates an HS-01 primitive with it, nothing reaches its startChild / signalGroup.
  // WP-M1-L2 Stage 1 (changed rule 5 -> 6, reported). WP-M1-L2-A1 (changed rule, reported): the sixth reference is no
  // longer a default of the run-root factory (it has none) but the real run-root factory, refused by the binding's own
  // LOCAL_RUN_ROOT_REAL_START_AUTHORIZED (false) before the reference.
  const refs = binding.match(/REAL_OPERATIONS/g) ?? [];
  assert.equal(refs.length, 6, refs.join(','));
  assert.ok(binding.includes('export function createRunRootProcessPrimitive(runRoot: string, tmpdir: string, operations: OsProcessOperations): AsyncProcessPrimitive | undefined {'));
  assert.ok(binding.includes('export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;'));
  const realRoot = binding.slice(binding.indexOf('export function createRealRunRootProcessPrimitive'), binding.indexOf('export function runRootPrimitiveOrigin'));
  assert.ok(realRoot.indexOf('if (!(LOCAL_RUN_ROOT_REAL_START_AUTHORIZED as boolean)) return undefined;') > 0 && realRoot.indexOf('if (!(LOCAL_RUN_ROOT_REAL_START_AUTHORIZED as boolean)) return undefined;') < realRoot.indexOf('REAL_OPERATIONS'));
  const injectedRoot = binding.slice(binding.indexOf('export function createRunRootProcessPrimitive'), binding.indexOf('export function createRealRunRootProcessPrimitive'));
  assert.ok(!injectedRoot.includes('REAL_OPERATIONS'), 'the injected run-root start cannot reach the real operations');
  assert.equal((binding.match(/runRootPrimitive\(REAL_OPERATIONS,/g) ?? []).length, 1);
  // The real run-root factory has one importer: the local process port, past its own permission check.
  for (const { file, text } of SRC) if (file !== 'src/os-process-binding.ts' && file !== 'src/local-synthetic-real-port.ts') assert.ok(!text.includes('createRealRunRootProcessPrimitive'), file);
  assert.equal((binding.match(/REAL_OPERATIONS\.inspectDirectory\(p\)/g) ?? []).length, 1);
  assert.ok(!/REAL_OPERATIONS\s*(\.\s*(startChild|signalGroup)|\[)/.test(binding) && !/\.\.\.\s*REAL_OPERATIONS/.test(binding));
  assert.ok(!/createHs01ProcessPrimitive\(\s*REAL_OPERATIONS/.test(binding));
  for (const { file, text } of TESTS) assert.ok(!/REAL_OPERATIONS\b/.test(codeOnly(text).replace(/'[^']*REAL_OPERATIONS[^']*'/g, '')) || file === 'test/boundary.test.ts', `${file} names REAL_OPERATIONS`);
});

test('HS-01 real OS wiring Gate A: the real HS-01 path ends before the start; the Gate A operations cannot start or signal; nothing callable is released', () => {
  const binding = codeOnly(src('src/os-process-binding.ts'));
  // Static block 1: the Gate A operations only throw for startChild / signalGroup; only the read-only inspection is real.
  const ops = binding.slice(binding.indexOf('const HS01_GATE_A_OPERATIONS'), binding.indexOf('export const HS01_GATE_A_RULES'));
  assert.ok(ops.length > 200);
  assert.ok(/startChild: \(\): ChildLike => \{\s*throw new Error\('hs01_gate_a_start_refused'\);\s*\},/.test(ops), 'startChild only throws');
  assert.ok(/signalGroup: \(\): void => \{\s*throw new Error\('hs01_gate_a_signal_refused'\);\s*\},/.test(ops), 'signalGroup only throws');
  assert.ok(ops.includes('inspectDirectory: (p: string): DirectoryIdentity => REAL_OPERATIONS.inspectDirectory(p),'));
  for (const w of ['spawn', 'process.kill', '.startChild', '.signalGroup', 'child_process', 'exec']) assert.ok(!ops.includes(w), w);
  assert.ok(!/export\s+(const\s+)?HS01_GATE_A_OPERATIONS|export \{[^}]*HS01_GATE_A_OPERATIONS/.test(binding), 'the Gate A operations are not exported');
  assert.equal((binding.match(/HS01_GATE_A_OPERATIONS/g) ?? []).length, 3, 'definition, contract inspection, primitive construction');
  // Static block 2: the Gate A function returns only frozen report data (never the primitive, a trace or a function).
  const prep = binding.slice(binding.indexOf('export function prepareHs01RealPrimitive'), binding.indexOf('export function bindingProvenanceOf'));
  assert.ok(prep.length > 500 && prep.includes('): Hs01GateAReport {'));
  for (const w of ['requestStart', 'PROVENANCE.set', 'TRACES.set', 'REAL_OPERATIONS', 'createHs01ProcessPrimitive', 'launch(', '.append(', '.close('])
    assert.ok(!prep.includes(w), w);
  const returns = prep.match(/\breturn\b[^;]*;/g) ?? [];
  assert.ok(returns.length >= 5 && returns.every((r) => r.startsWith('return gateAReport(')), returns.join(' | '));
  assert.equal((prep.match(/new Hs01ProcessPrimitive\(HS01_GATE_A_OPERATIONS, /g) ?? []).length, 1);
  assert.equal((binding.match(/new Hs01ProcessPrimitive\(/g) ?? []).length, 2, 'the HS-01 factory (injected / provenance) and Gate A only');
  const report = binding.slice(binding.indexOf('export interface Hs01GateAReport'), binding.indexOf('const gateAReport'));
  assert.ok(report.includes("readonly status: 'REFUSED';") && report.includes('readonly startRequests: 0;'));
  for (const w of ['=>', 'AsyncProcessPrimitive', 'object', 'Hs01ProcessPrimitive', 'trace']) assert.ok(!report.includes(w), w);
  const make = binding.slice(binding.indexOf('const gateAReport'), binding.indexOf('export function prepareHs01RealPrimitive'));
  assert.ok(make.includes("status: 'REFUSED' as const") && !make.includes('ACCEPTED') && !/status: '(?!REFUSED)/.test(make));
  // Not reachable from the package entry or any other src module.
  assert.ok(!src('src/index.ts').includes('prepareHs01RealPrimitive') && !src('src/index.ts').includes('os-process-binding'));
});

// --- B2 HS-01 execution entry static boundary (Authorization TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY) ---------------
test('HS-01 execution entry: REAL_OS returns before any I/O, provider or start; the run path accepts INJECTED operations only; the context reads nothing itself', () => {
  const entry = codeOnly(HARNESS.find((x) => x.file === `${HARNESS_DIR}hs01-entry.ts`)?.text ?? '');
  assert.ok(entry.length > 2000);
  const fn = entry.slice(entry.indexOf('export async function runHs01ExecutionEntry'), entry.indexOf('export function assessHs01Cleanup'));
  // The REAL branch is the first statement after the pure checks and returns unconditionally.
  const realBranch = "  if (mode === 'REAL_OS') return refusedResult(mode, ['real_os_execution_not_authorized_in_this_scope', 'real_primitive_release_denied', ...pure.reasons], pure.contextDigest);";
  const at = fn.indexOf(realBranch);
  assert.ok(at > 0, 'constant REAL refusal');
  const before = fn.slice(0, at);
  assert.ok(!/provider|subscribe|assessHarnessRoot|assessExecutableIdentity|PrivateRunRegistry|requestStart|superviseProcessAsync|Probe\./.test(before), 'nothing before the REAL refusal touches I/O');
  const synthetic = fn.indexOf("  if (mode !== 'SYNTHETIC_INJECTED_OPERATIONS') return refusedResult(mode, ['mode_invalid', ...pure.reasons], pure.contextDigest);");
  assert.ok(synthetic > at, 'only the synthetic mode continues');
  // One provider call, one supervised start, after the provenance (INJECTED, fresh trace) and identity checks.
  assert.equal((fn.match(/i\.provider\(/g) ?? []).length, 1);
  assert.equal((fn.match(/superviseProcessAsync\(/g) ?? []).length, 1);
  assert.ok(!/requestStart\(/.test(entry), 'the entry never requests a start itself');
  const provide = fn.indexOf('made = i.provider(');
  // HS-01 CWD preflight (changed rule, reported; stricter): the fresh trace holds exactly the binding's creation record,
  // then the pairing, the CWD contract and the root identity are checked, all before the start.
  const provenance = fn.indexOf("state.provenance.factory !== 'HS01' || state.provenance.operations !== 'INJECTED' || state.events !== 1");
  const pairing = fn.indexOf("if (pre === undefined || !pre.paired) return abort(['primitive_trace_pairing_failed']");
  const contractCheck = fn.indexOf("if (bound.detail.cwd !== root.root) return abort(['cwd_contract_mismatch']");
  const replaced = fn.indexOf("if (!sameIdentity(rootBefore, rootAfter)) return abort(['root_replaced_during_provider']");
  const rootBefore = fn.indexOf('const rootBefore = identityOf(i.rootProbe, root.root);');
  assert.ok(rootBefore > 0 && rootBefore < fn.indexOf('made = i.provider('), 'the entry inspects the root before the provider runs');
  assert.ok(provenance < pairing && pairing < contractCheck && contractCheck < replaced && replaced < fn.indexOf("return abort(['root_identity_mismatch']"), 'provenance -> pairing -> cwd contract -> root identity');
  const identity = fn.indexOf('again.dev !== identity.dev || again.ino !== identity.ino');
  const start = fn.indexOf('run = await superviseProcessAsync(made.primitive, i.timer, spec, undefined, { ownership });');
  assert.ok(synthetic < provide && provide < provenance && fn.indexOf("return abort(['root_identity_mismatch']") < identity && identity < start, 'provider -> provenance -> pairing -> cwd -> root identity -> executable identity -> start');
  assert.ok(fn.includes('const ownership = new ProcessOwnershipRegistry(HS01_EXECUTION_CONTRACT.maxProcesses);'));
  assert.ok(fn.includes("const spec = specForCommand({ executable: 'TRUE', args: [] }, HS01_EXECUTION_CONTRACT.limits);"));
  // REAL is named only to label the evidence class after the run, never as a condition to run.
  assert.deepEqual(fn.match(/.{0,40}operations [!=]== 'REAL'/g), ["       evidenceClass: chain.provenance?.operations === 'REAL'"], 'the run path never accepts REAL operations');
  assert.deepEqual([...new Set(entry.match(/decision: '[A-Z_]+'/g) ?? [])].sort(), ["decision: 'RAN_WITH_INJECTED_OPERATIONS'", "decision: 'REFUSED'"]);
  assert.ok(!/isRealOs|ENABLE|enabled\s*[:=]\s*true|AUTHORIZED\s*=/.test(entry), 'no switch');
  // The context module is pure: it imports no I/O and reads no environment itself.
  const ctx = codeOnly(HARNESS.find((x) => x.file === `${HARNESS_DIR}execution-context.ts`)?.text ?? '');
  assert.deepEqual(specifiers(ctx), ['node:crypto', './real-entry.ts']);
  for (const w of ['process.', 'readFile', 'globalThis', ['im', 'port('].join('')]) assert.ok(!ctx.includes(w), w);
  // The binding is unchanged by this scope: still no released real primitive (Gate A checks above), no new export.
  const binding = codeOnly(src('src/os-process-binding.ts'));
  assert.ok(!/export function (release|run|execute)Hs01/.test(binding));
});

// --- B2 HS-01 CWD preflight static boundary (Authorization TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY) ---------------------
test('HS-01 CWD preflight: the binding records its own contract and identity once at creation; the pairing check only reads; nothing else changed', () => {
  const binding = codeOnly(src('src/os-process-binding.ts'));
  const factory = binding.slice(binding.indexOf('export function createHs01ProcessPrimitive'), binding.indexOf('function checkHs01Contract'));
  const record = factory.indexOf("observe('CWD_CONTRACT_BOUND', { cwd: c.path, dev: identity.dev, ino: identity.ino, uid: identity.uid });");
  assert.ok(record > factory.indexOf('const { c, identity } = checked;') && record < factory.indexOf('const primitive = new Hs01ProcessPrimitive(operations, c, identity, observe,'), 'from the checked contract, before the primitive exists');
  assert.equal((binding.match(/'CWD_CONTRACT_BOUND'/g) ?? []).length, 2, 'the vocabulary and the single record');
  // The start options' cwd is still the contract's path only.
  assert.equal((binding.match(/cwd: this\.#contract\.path/g) ?? []).length, 1);
  const pairs = binding.slice(binding.indexOf('export function bindingTracePairsWith'), binding.indexOf('export function bindingTraceOf'));
  assert.ok(pairs.includes('t.provenance === p') && pairs.includes('const p = bindingProvenanceOf(primitive);'));
  for (const w of ['.set(', 'requestStart', 'observe(', 'REAL_OPERATIONS', 'push(']) assert.ok(!pairs.includes(w), w);
  // Gate A boundaries unchanged: two Hs01ProcessPrimitive constructions; REAL_OPERATIONS 5 -> 6 (WP-M1-L2 Stage 1, changed
  // rule, reported; WP-M1-L2-A1: the gated real run-root factory instead of a default).
  assert.equal((binding.match(/REAL_OPERATIONS/g) ?? []).length, 6);
  assert.equal((binding.match(/new Hs01ProcessPrimitive\(/g) ?? []).length, 2);
});

test('Stage 2B WP1a: the host clocks are read only in host-clock-source.ts, exactly once each, and only on the runtime-validation path', () => {
  const source = codeOnly(src('src/host-clock-source.ts'));
  assert.deepEqual(specifiers(source), ['./host-clock.ts']);
  assert.equal((source.match(/Date\.now\(\)/g) ?? []).length, 1);
  assert.equal((source.match(/process\./g) ?? []).length, 1);
  assert.equal((source.match(/process\.hrtime\.bigint\(\)/g) ?? []).length, 1);
  assert.ok(!/setTimeout|setInterval|performance\.|new Date|Date\(/.test(source));
  // The real operations are called only through readProductionHostClock (nothing at import time).
  const real = source.slice(source.indexOf('const REAL_OS_CLOCK'), source.indexOf('});', source.indexOf('const REAL_OS_CLOCK')));
  assert.ok(real.includes('Date.now()') && real.includes('process.hrtime.bigint()'));
  assert.ok(!/export\s+(const|let)\s+REAL_OS_CLOCK/.test(source));
  // No other src module reads a wall clock; only the runtime-validation readiness imports the source.
  for (const { file, text } of SRC) {
    if (file !== 'src/host-clock-source.ts') assert.ok(!codeOnly(text).includes('Date.now'), `${file}: Date.now`);
    if (specifiers(text).includes('./host-clock-source.ts')) assert.ok(file === 'src/runtime-validation-readiness.ts', `${file} imports host-clock-source.ts`);
  }
  assert.ok(!importGraph('src/index.ts').has('src/host-clock-source.ts'), 'host-clock-source.ts reachable from the package entry');
  // B2 Smoke keeps its own clock capability disabled.
  assert.ok(src('src/human-authorization.ts').includes('export const TRUSTED_WALL_CLOCK_AVAILABLE = false'));
});

test('Stage 2B WP2 / WP6-1b / WP6-3: only the runtime-validation factory approves a config writer, after the real private-root check; only the entry reads it', () => {
  // Stage 2B WP6-1b (HDR-24 W-B', changed rule, reported): the APPROVED identity moved from config-writer-authority.ts
  // (package-entry reachable) into the factory's module-private set. The FACTORY label is only backend acceptance.
  for (const { file, text } of SRC) {
    assert.ok(!/recordApprovedConfigWriter|APPROVED_CONFIG_WRITERS/.test(text), `${file}: an APPROVED record outside the factory`);
    if (/APPROVED_RUNTIME_VALIDATION_WRITERS\.add\(/.test(text)) assert.equal(file, 'src/runtime-validation-config-writer.ts');
    if (/recordFactoryConfigWriter\(/.test(text)) assert.ok(file === 'src/config-writer-authority.ts' || file === 'src/runtime-validation-config-writer.ts', file);
    // Importers of the factory: the entry (the identity check only, at VM creation), and the test helper in src/testing/.
    // Stage 2B WP6-3 (HD-0005, changed rule, stricter): readiness (Phase A) no longer imports the factory.
    // Stage 2B WP6-4B1 (HD-0009, changed rule): also the TEST-only RV gate (published path) and the TEST-only driver.
    if (specifiers(text).includes('./runtime-validation-config-writer.ts'))
      assert.ok(['src/runtime-validation-entry.ts', 'src/runtime-validation-rv-transport.ts', 'src/runtime-validation-phase-b-driver.ts'].includes(file), `${file} imports the factory`);
    if (specifiers(text).includes('../runtime-validation-config-writer.ts')) assert.equal(file, 'src/testing/config-writer-for-tests.ts');
    if (/isApprovedRuntimeValidationConfigWriter\(/.test(text)) assert.ok(['src/runtime-validation-config-writer.ts', 'src/runtime-validation-entry.ts'].includes(file), file);
  }
  for (const f of ['src/runtime-validation-entry.ts']) {
    const line = src(f).split('\n').find((l) => l.includes("from './runtime-validation-config-writer.ts'"));
    // Stage 2B WP6-4A A4 (HD-0007, changed rule): plus the writer <-> lease identity check (a boolean, no writer).
    // Stage 2B WP6-4B1 (HD-0009, changed rule): plus the read-only view of the configuration published at S6.
    assert.equal(line, "import { configWriterLeaseIs, isApprovedRuntimeValidationConfigWriter, publishedConfigOfLease } from './runtime-validation-config-writer.ts';", `${f} imports only the identity checks`);
  }
  const factory = codeOnly(src('src/runtime-validation-config-writer.ts'));
  assert.equal((factory.match(/APPROVED_RUNTIME_VALIDATION_WRITERS\.add\(/g) ?? []).length, 1);
  assert.equal((factory.match(/recordFactoryConfigWriter\(/g) ?? []).length, 1);
  assert.ok(!/export\s+const\s+APPROVED_RUNTIME_VALIDATION_WRITERS/.test(factory));
  const prod = factory.slice(factory.indexOf('export function openRuntimeValidationConfigWriter('), factory.indexOf('export function isApprovedRuntimeValidationConfigWriter('));
  const check = prod.indexOf('const r = open(input, checkPrivateRuntimeRoot, undefined);');
  assert.ok(check > 0 && prod.indexOf('recordFactoryConfigWriter(r.writer);') > check && prod.indexOf('APPROVED_RUNTIME_VALIDATION_WRITERS.add(r.writer);') > check, 'the approval follows the real root check');
  assert.ok(prod.includes('if (r.ok) {'));
  assert.ok(!/testing\//.test(specifiers(factory).join(' ')));
  // Unreachable from the package entry (unchanged), and the package entry exposes neither the check nor the label.
  assert.ok(!importGraph('src/index.ts').has('src/runtime-validation-config-writer.ts'));
  for (const hidden of ['isApprovedRuntimeValidationConfigWriter', 'recordFactoryConfigWriter', 'recordTestConfigWriter', 'configWriterAuthorityOf', 'openRuntimeValidationConfigWriter'])
    assert.ok(!Object.keys(runner).includes(hidden), hidden);
  // The package-entry-reachable label module carries no APPROVED authority at all.
  assert.ok(!src('src/config-writer-authority.ts').includes("'APPROVED'"));
  // The backend never hands out its writer: an identity comparison that returns a boolean only.
  const lb = src('src/lima-backend.ts');
  assert.ok(lb.includes('export function limaBackendUsesConfigWriter(backend: unknown, writer: unknown): boolean {'));
  assert.ok(lb.includes('return typeof writer === \'object\' && writer !== null && writer === this.#o.configWriter;'));
  assert.ok(!/configWriter: this\.#o\.configWriter/.test(lb), 'the provenance carries no writer reference');
  // The generic production write stays unauthorized; the B2 capability factory does not reference either writer.
  assert.ok(src('src/vm-config-writer.ts').includes('export const PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false as const;'));
  assert.ok(!/RuntimeValidationConfigWriter|runtime-validation-config-writer/.test(src('src/trusted-capabilities.ts')));
});

// --- Stage 2B WP6-2 (HD-0004): the TEST-only run lease is a confined leaf ---------------------------------------------
test('Stage 2B WP6-2: R-L1-R-L7 the run lease is a leaf with four imports, issued only through the entry, never production, never connected to an effect', () => {
  const lease = src('src/runtime-validation-lease.ts');
  // R-L1: exactly the four reviewed imports (no entry, readiness, acceptance, factory, backend, transport, OS, testing, node:).
  assert.deepEqual([...new Set(specifiers(lease))].sort(), ['./host-clock.ts', './lima-command.ts', './run-registry.ts', './runtime-validation-authorization.ts']);
  for (const { file, text } of SRC) {
    // R-L2: only the entry imports the lease. Stage 2B WP6-4A (HD-0007, changed rule): also the TEST-only RV transport
    // and the config writer factory, to consume effect slots (R-B4).
    if (specifiers(text).includes('./runtime-validation-lease.ts'))
      assert.ok(['src/runtime-validation-entry.ts', 'src/runtime-validation-rv-transport.ts', 'src/runtime-validation-config-writer.ts', 'src/runtime-validation-phase-b-driver.ts'].includes(file), `${file} imports the lease`);
    // R-L4: the TEST issuer and the grant claim are called only by the entry (and defined in their own modules).
    if (/\bissueTestRuntimeValidationLease\(/.test(text)) assert.ok(file === 'src/runtime-validation-lease.ts' || file === 'src/runtime-validation-entry.ts', `${file}: issueTestRuntimeValidationLease`);
    if (/\bclaimRuntimeValidationGrant\(/.test(text)) assert.ok(file === 'src/runtime-validation-authorization.ts' || file === 'src/runtime-validation-entry.ts', `${file}: claimRuntimeValidationGrant`);
    // R-L5: nothing writes the production lease set.
    assert.ok(!text.includes('PRODUCTION_LEASES.add('), `${file}: PRODUCTION_LEASES.add(`);
    // R-L7: no src module requests or completes a lease step (permits have no effect in WP6-2).
    // Stage 2B WP6-4B1 (HD-0009, changed rule): the TEST-only Phase B driver is the only src module that requests and
    // completes lease steps.
    if (file !== 'src/runtime-validation-lease.ts' && file !== 'src/runtime-validation-phase-b-driver.ts') assert.ok(!/\b(requestLeaseStep|completeLeaseStep)\(/.test(text), `${file}: a lease step is used`);
  }
  assert.equal((codeOnly(lease).match(/\bissueTestRuntimeValidationLease\(/g) ?? []).length, 1, 'defined once');
  assert.equal((codeOnly(src('src/runtime-validation-entry.ts')).match(/\bissueTestRuntimeValidationLease\(/g) ?? []).length, 1, 'called once, by beginRuntimeValidationRun');
  // R-L3: not reachable from the package entry; the index names neither the lease nor the entry.
  assert.ok(!importGraph('src/index.ts').has('src/runtime-validation-lease.ts'));
  assert.ok(!specifiers(src('src/index.ts')).some((x) => x.includes('runtime-validation-lease')));
  for (const hidden of ['issueTestRuntimeValidationLease', 'beginRuntimeValidationRun', 'requestLeaseStep', 'completeLeaseStep', 'leaseView']) assert.ok(!Object.keys(runner).includes(hidden), hidden);
  // R-L6: no class, no constructor other than the module's WeakMap / WeakSet / Set, no runtime or clock access.
  const code = codeOnly(lease);
  assert.ok(!/\bclass\s/.test(code), 'no class');
  for (const m of code.matchAll(/\bnew\s+([A-Za-z]+)/g)) assert.ok(['WeakMap', 'WeakSet', 'Set'].includes(m[1] as string), `new ${m[1]}`);
  for (const token of ['process.', 'Date', 'setTimeout', "'node:", 'testing/']) assert.ok(!lease.includes(token), `lease: ${token}`);
});

// --- Stage 2B WP6-3 (HD-0005): Phase A readiness without a backend; the non-authorizing host precheck is a leaf -------
// The runtime import graph (type-only imports are erased at run time, verbatimModuleSyntax).
function runtimeSpecifiers(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(/^\s*(?:import|export)\b([^;]*?)\bfrom\s*['"]([^'"]+)['"]/gm)) if (!/^\s*type\b/.test(m[1] as string)) found.push(m[2] as string);
  return found;
}
function runtimeGraph(entryFile: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of runtimeSpecifiers(SRC.find((s) => s.file === file)?.text ?? '')) if (spec.startsWith('.')) visit(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
  };
  visit(entryFile);
  return seen;
}
// Modules that build, select or drive a backend, a transport, a config writer, an OS adapter or an execution.
const PHASE_A_UNREACHABLE = ['lima-backend', 'async-process-transport', 'process-transport', 'transport-authority', 'transport-authority-view', 'runtime-validation-config-writer',
  'vm-config-writer', 'config-writer-authority', 'execution-gate', 'controller-core', 'controller', 'os-process-binding', 'os-clock-timer', 'real-transport-entry', 'smoke-one-vm',
  'runtime-validation-entry', 'runtime-validation-lease', 'admission', 'trusted-capabilities'].map((m) => `src/${m}.ts`);

test('Stage 2B WP6-3: R-A1-R-A4 Phase A readiness reaches no backend, transport, writer or execution module and reads no backend', () => {
  const readiness = src('src/runtime-validation-readiness.ts');
  // R-A1: no direct import of a backend, transport, writer or execution module.
  for (const spec of specifiers(readiness)) assert.ok(!PHASE_A_UNREACHABLE.includes(`src/${spec.replace(/^\.\//, '')}`), `readiness imports ${spec}`);
  // R-A2: none of them is in the runtime import graph (the static graph reaches process-transport only through the
  // type-only ClockState import of the authorization and the registry's ownership journal; reported, unchanged).
  const graph = runtimeGraph('src/runtime-validation-readiness.ts');
  for (const m of PHASE_A_UNREACHABLE) assert.ok(!graph.has(m), `readiness reaches ${m}`);
  // R-A3: the code names no backend, transport or writer API. The PREFLIGHT_ITEMS method texts are excluded: they are
  // frozen by HD-0005 (unchanged, so they still describe the pre-WP6-3 verifiers; reported).
  const items = readiness.slice(readiness.indexOf('export const PREFLIGHT_ITEMS'), readiness.indexOf('export const POST_EXECUTION_ITEMS'));
  assert.ok(items.length > 0);
  const code = codeOnly(readiness.replace(items, ''));
  for (const token of ['limaBackend', 'LimaBackend', 'Transport', 'preflightProvenance', 'recheckLimaBackendCli', 'isApprovedRuntimeValidationConfigWriter', 'realTransport', 'configBinding'])
    assert.ok(!code.includes(token), `readiness: ${token}`);
  // R-A4: the issued-evidence paths are unchanged (one VERIFIER issuer, one WeakSet add).
  assert.equal((readiness.match(/issue\('VERIFIER'/g) ?? []).length, 1);
  assert.equal((readiness.match(/ISSUED_EVIDENCE\.add\(/g) ?? []).length, 1);
  // HDR-07: no Lima binary pin exists.
  assert.ok(src('src/lima-host-checks.ts').includes('export const LIMA_BINARY_SHA256_PIN: string | undefined = undefined;'));
});

test('Stage 2B WP6-3: R-P1-R-P6 the host precheck is a read-only leaf that no src module consumes and that issues nothing', () => {
  const precheck = src('src/runtime-validation-precheck.ts');
  // R-P1: exactly the reviewed imports (no node: module: every file read goes through lima-host-checks.ts).
  assert.deepEqual([...new Set(specifiers(precheck))].sort(), ['./lima-host-checks.ts', './private-runtime-root.ts', './runtime-guest-artifact.ts', './runtime-pin.ts', './runtime-validation-authorization.ts']);
  // R-P2: no readiness, registry, backend, transport, writer, entry, lease or testing module at run time.
  const graph = runtimeGraph('src/runtime-validation-precheck.ts');
  for (const m of [...PHASE_A_UNREACHABLE, 'src/runtime-validation-readiness.ts', 'src/run-registry.ts', 'src/private-ledger-store.ts', 'src/ownership-journal.ts', 'src/host-clock-source.ts'])
    assert.ok(!graph.has(m), `precheck reaches ${m}`);
  for (const f of graph) assert.ok(!f.startsWith('src/testing/'), f);
  // R-P3: no src module imports the precheck; the package entry neither reaches nor exports it.
  for (const { file, text } of SRC) assert.ok(!specifiers(text).some((s) => s.includes('runtime-validation-precheck')), `${file} imports the precheck`);
  assert.ok(!importGraph('src/index.ts').has('src/runtime-validation-precheck.ts'));
  for (const hidden of ['precheckRuntimeValidationHost', 'precheckRuntimeValidationHostCore', 'PRECHECK_ITEMS']) assert.ok(!Object.keys(runner).includes(hidden), hidden);
  // R-P4: it issues no evidence, admission, lease, permit or grant claim, and has no class or constructor.
  const code = codeOnly(precheck);
  for (const token of ['ISSUED_EVIDENCE', 'issue(', 'issuePreflightEvidence', 'evaluateReadiness', 'admit', 'Lease', 'Permit', 'claimRuntimeValidationGrant', 'authorizeRuntimeValidation', 'WeakSet', 'WeakMap'])
    assert.ok(!code.includes(token), `precheck: ${token}`);
  assert.ok(!/\bclass\s|\bnew\s/.test(code), 'no class, no constructor');
  // R-P5: the environment-taking core is named only by its own module in src.
  for (const { file, text } of SRC) if (/precheckRuntimeValidationHostCore\(/.test(text)) assert.equal(file, 'src/runtime-validation-precheck.ts', file);
  // R-P6: the readiness and the admission take no precheck result (no src module names the result kind).
  for (const { file, text } of SRC) if (file !== 'src/runtime-validation-precheck.ts') assert.ok(!/HOST_PRECHECK|PRECHECK_PASSED|HostPrecheckResult/.test(text), file);
});

// --- Stage 2B WP6-4A (HD-0007): the Phase A host binding, the Phase B comparison and the TEST-only RV transport ----------
test('Stage 2B WP6-4A: R-B5 / R-B7 only readiness issues host bindings; Phase A reaches neither the host-binding module nor a backend', () => {
  // R-B5: the binding store is written only by readiness; nothing else names it.
  for (const { file, text } of SRC) {
    if (/HOST_BINDINGS\.set\(|EVIDENCE_BINDINGS\.set\(/.test(text)) assert.equal(file, 'src/runtime-validation-readiness.ts', file);
    if (file !== 'src/runtime-validation-readiness.ts') assert.ok(!/\bHOST_BINDINGS\b|\bEVIDENCE_BINDINGS\b/.test(text), file);
  }
  const readiness = codeOnly(src('src/runtime-validation-readiness.ts'));
  assert.equal((readiness.match(/HOST_BINDINGS\.set\(/g) ?? []).length, 1);
  // R-B7: readiness reaches neither the Phase B module nor a backend, transport or writer (runtime graph).
  const graph = runtimeGraph('src/runtime-validation-readiness.ts');
  for (const m of ['src/runtime-validation-host-binding.ts', 'src/runtime-validation-rv-transport.ts', ...PHASE_A_UNREACHABLE]) assert.ok(!graph.has(m), `readiness reaches ${m}`);
  // The host-binding module imports only the backend view and the read-only host checks; it is not package-entry reachable.
  assert.deepEqual([...new Set(specifiers(src('src/runtime-validation-host-binding.ts')))].sort(), ['./lima-backend.ts', './lima-host-checks.ts']);
  assert.ok(!importGraph('src/index.ts').has('src/runtime-validation-host-binding.ts'));
  for (const { file, text } of SRC) if (specifiers(text).includes('./runtime-validation-host-binding.ts')) assert.equal(file, 'src/runtime-validation-entry.ts', file);
});

test('Stage 2B WP6-4A: R-B1-R-B4, R-B6, R-B8-R-B10 the RV gate is a TEST-only refusal layer; no new authority, no B2 change', () => {
  const rv = src('src/runtime-validation-rv-transport.ts');
  const rvCode = codeOnly(rv);
  // R-B1: exactly the reviewed imports, no node: module.
  assert.deepEqual([...new Set(specifiers(rv))].sort(), ['./lima-command.ts', './process-transport.ts', './runtime-validation-config-writer.ts', './runtime-validation-entry.ts', './runtime-validation-lease.ts', './transport-authority-view.ts']);
  // R-B2: neither the gate nor the host-binding module is reachable from or exported by the package entry; no src module
  // imports the gate.
  for (const m of ['src/runtime-validation-rv-transport.ts', 'src/runtime-validation-host-binding.ts']) assert.ok(!importGraph('src/index.ts').has(m), m);
  for (const hidden of ['RvLimaTransport', 'checkPhaseBHostBinding', 'phaseBHostBindingRules', 'consumeLeaseEffect', 'LEASE_EFFECT_PLAN', 'leaseHostBindingView', 'bindConfigWriterToLease', 'bindPublishPermit',
    'bindCreatePermit', 'publishedConfigOf', 'publishedConfigOfLease', 'isRvLimaTransport', 'rvTransportLeaseIs', 'rvTransportObservations', 'beginPhaseBForTests', 'createVmPhaseBForTests', 'deleteVmPhaseBForTests', 'registerRvGateForTests'])
    assert.ok(!Object.keys(runner).includes(hidden), hidden);
  // Stage 2B WP6-4B1 (HD-0009, changed rule): only the TEST-only driver and the src/testing/ registration import it.
  for (const { file, text } of SRC)
    if (specifiers(text).some((s) => s.includes('runtime-validation-rv-transport'))) assert.ok(['src/runtime-validation-phase-b-driver.ts', 'src/testing/rv-transport-for-tests.ts'].includes(file), `${file} imports the RV gate`);
  // R-B3: no OS binding, process primitive, real transport factory or test registration is named; one factory, TEST only.
  for (const token of ['os-process-binding', 'createNodeProcessPrimitive', 'SupervisedAsyncProcessAdapter', 'REAL_OPERATIONS', 'fromExecutionDecision', 'withTestAdapter', 'recordTestTransport', 'recordTestProcessAdapter', 'isApprovedProcessAdapter', "'REAL_GATED'", 'DELEGATED'])
    assert.ok(!rvCode.includes(token), `RV gate: ${token}`);
  assert.deepEqual([...rvCode.matchAll(/\bstatic\s+([A-Za-z]+)\s*\(/g)].map((m) => m[1]), ['forTestLease']);
  assert.ok(rvCode.includes("if (transportAuthorityOf(inner) !== 'TEST_DOUBLE' ||"));
  for (const m of rvCode.matchAll(/\bnew\s+([A-Za-z]+)/g)) assert.ok(['WeakSet', 'Error', 'RvLimaTransport'].includes(m[1] as string), `new ${m[1]}`);
  // R-B4: effect slots are consumed only by the lease's own definition, the RV gate and the config writer factory.
  for (const { file, text } of SRC)
    if (/\bconsumeLeaseEffect\(/.test(codeOnly(text))) assert.ok(['src/runtime-validation-lease.ts', 'src/runtime-validation-rv-transport.ts', 'src/runtime-validation-config-writer.ts'].includes(file), file);
  // R-B6: the B2 and shared transport / gate / capability modules name no WP6-4A module or symbol.
  for (const f of ['lima-backend.ts', 'transport-authority.ts', 'transport-authority-view.ts', 'async-process-transport.ts', 'process-transport.ts', 'execution-gate.ts', 'trusted-capabilities.ts', 'async-execution-orchestrator.ts', 'execution-orchestrator.ts', 'controller-core.ts'])
    assert.ok(!/runtime-validation-(rv-transport|host-binding|lease)|RvLimaTransport|consumeLeaseEffect|checkPhaseBHostBinding/.test(src(`src/${f}`)), f);
  // R-B8: the lease keeps its four imports (also R-L1).
  assert.deepEqual([...new Set(specifiers(src('src/runtime-validation-lease.ts')))].sort(), ['./host-clock.ts', './lima-command.ts', './run-registry.ts', './runtime-validation-authorization.ts']);
  // R-B9: no src module requests or completes a lease step (also R-L7), except the TEST-only driver (WP6-4B1).
  for (const { file, text } of SRC) if (file !== 'src/runtime-validation-lease.ts' && file !== 'src/runtime-validation-phase-b-driver.ts') assert.ok(!/\b(requestLeaseStep|completeLeaseStep)\(/.test(text), file);
  // R-B10: still three transport authority values (no DELEGATED or similar).
  assert.ok(src('src/transport-authority.ts').includes("export type TransportAuthority = 'TEST_DOUBLE' | 'REAL_WITH_TEST_ADAPTER' | 'REAL_GATED';"));
});

// --- Stage 2B WP6-4B1 (HD-0009): the TEST-only Phase B driver, the RV gate registration and C-BK ---------------------
test('Stage 2B WP6-4B1: R-D1-R-D7 one RV path to VM creation through the gates in order; TEST only; C-BK is one identity function', () => {
  const driver = src('src/runtime-validation-phase-b-driver.ts');
  const dcode = codeOnly(driver);
  // R-D1: among the RV modules only the driver calls createTrialVm / deleteTrialVm, once each.
  for (const { file, text } of SRC)
    if (file.startsWith('src/runtime-validation-') && file !== 'src/runtime-validation-phase-b-driver.ts') assert.ok(!/\.(createTrialVm|deleteTrialVm)\(/.test(codeOnly(text)), file);
  assert.equal((dcode.match(/\.createTrialVm\(/g) ?? []).length, 1);
  assert.equal((dcode.match(/\.deleteTrialVm\(/g) ?? []).length, 1);
  // R-D2: inside the creation, the gates come in order before createTrialVm and each returns on a rule.
  const create = dcode.slice(dcode.indexOf('export function createVmPhaseBForTests('), dcode.indexOf('export function deleteVmPhaseBForTests('));
  const at = (s: string) => create.indexOf(s);
  const g1 = at("const hb = checkPhaseBHostBinding(d.lease, backend, 'S7', writer);");
  const g2 = at('const vc = checkVmCreationBinding(d.admission, backend, writer);');
  const g3 = at("return no('VM_CREATED', 'published_config_mismatch');");
  const g4 = at("return no('VM_CREATED', 'lease_gate_mismatch');");
  const call = at('await backend.createTrialVm(');
  assert.ok(g1 > 0 && g2 > g1 && g3 > g2 && g4 > g3 && call > g4, 'host binding -> creation binding -> published configuration -> lease / gate -> create');
  assert.ok(create.includes("if (hb.length > 0) return no('VM_CREATED'") && create.includes("if (vc.length > 0) return no('VM_CREATED'"));
  // R-D3: neither the driver nor the gate registration is reachable from the package entry.
  for (const m of ['src/runtime-validation-phase-b-driver.ts', 'src/testing/rv-transport-for-tests.ts']) assert.ok(!importGraph('src/index.ts').has(m), m);
  // R-D4: the registration helper registers only brand-checked RV gates and names no OS module or real factory.
  const reg = codeOnly(src('src/testing/rv-transport-for-tests.ts'));
  assert.ok(reg.includes("if (!isRvLimaTransport(gate)) throw new Error('not_an_rv_gate');"));
  for (const token of ['os-process-binding', 'createNodeProcessPrimitive', 'fromExecutionDecision', 'withTestAdapter', 'recordTestProcessAdapter', 'instanceof']) assert.ok(!reg.includes(token), token);
  for (const { file, text } of SRC) if (/registerRvGateForTests/.test(text)) assert.equal(file, 'src/testing/rv-transport-for-tests.ts', file);
  // R-D5: the driver is TEST only: no production entry, evidence, acceptance or measured path; results carry origin TEST.
  for (const token of ['executeRuntimeValidation', 'acceptRuntimeValidation', 'admitRuntimeValidation(', 'evidence-writer', 'sanitized', 'measured', 'PRODUCTION', "origin: 'VERIFIER'", 'fromExecutionDecision', 'os-process-binding'])
    assert.ok(!dcode.includes(token), `driver: ${token}`);
  assert.ok(dcode.includes("origin: 'TEST' as const"));
  // R-D6: C-BK is the one new lima-backend function, an identity comparison returning a boolean.
  const lb = src('src/lima-backend.ts');
  const fn = lb.slice(lb.indexOf('export function limaBackendTransportIs('), lb.indexOf('}\n', lb.indexOf('export function limaBackendTransportIs(')) + 2);
  assert.equal(fn, "export function limaBackendTransportIs(backend: unknown, transport: unknown): boolean {\n  const v = viewOf(backend);\n  return v !== undefined && typeof transport === 'object' && transport !== null && v.transport === transport;\n}\n");
  // R-D7: the lease keeps its four imports and no new transport authority value exists.
  assert.deepEqual([...new Set(specifiers(src('src/runtime-validation-lease.ts')))].sort(), ['./host-clock.ts', './lima-command.ts', './run-registry.ts', './runtime-validation-authorization.ts']);
  assert.ok(src('src/transport-authority.ts').includes("export type TransportAuthority = 'TEST_DOUBLE' | 'REAL_WITH_TEST_ADAPTER' | 'REAL_GATED';"));
});

// HD-0036-B2-P2 P2B: the Evidence Store file system binding is narrow, refused in production and unreachable from the product.
test('HD-0036-B2-P2 the evidence file system binding uses only the reviewed node:fs / node:os calls, never deletes, renames, truncates, creates directories or changes modes, and no src module imports it', () => {
  const b = SRC.find((s) => s.file === 'src/reference-probe-evidence-fs-binding.ts')?.text ?? '';
  const code = codeOnly(b);
  // The contract status names (no_rename_truncate_or_delete, ...) are data; the token scan reads the code without them.
  const scanned = code.slice(0, code.indexOf('export const EVIDENCE_FS_BINDING_CONTRACT_STATUS')) + code.slice(code.indexOf('export const EVIDENCE_FS_BINDING_NOT_PROVEN'));
  assert.ok(scanned.length < code.length && scanned.includes('function portOver('));
  assert.deepEqual(specifiers(b).sort(), ['./reference-probe-evidence-store.ts', 'node:fs', 'node:os']);
  const fsCalls = [...new Set([...code.matchAll(/\bfs\.([A-Za-z_.]+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(fsCalls, ['BigIntStats', 'closeSync', 'constants', 'fstatSync', 'fsyncSync', 'lstatSync', 'openSync', 'readSync', 'realpathSync', 'realpathSync.native', 'writeSync'].sort());
  assert.deepEqual([...new Set([...code.matchAll(/\bos\.([A-Za-z_]+)/g)].map((m) => m[1]))], ['userInfo']);
  for (const token of ['unlink', 'rename', 'truncate', 'mkdir', 'rmdir', 'rmSync', 'chmod', 'chown', 'link(', 'linkSync', 'symlink', 'copyFile', 'cpSync', 'writeFile', 'appendFile', 'createWriteStream',
    'opendir', 'chdir', 'process', 'env', 'argv', 'child_process', 'spawn', 'exec(', 'execSync', 'execFile', 'Date', 'setTimeout', `${'imp'}ort(`])
    assert.ok(!scanned.includes(token), `binding: ${token}`);
  // The node:fs table is built in one place, past the literal-false authorization check of the production entry.
  assert.ok(code.includes('export const REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED = false as const;'));
  assert.equal(code.split('nodeFsSyscalls()').length - 1, 2, 'defined once and called once');
  const entry = code.slice(code.indexOf('export function openProductionEvidenceStorePortV31('));
  assert.ok(entry.indexOf("if (!authorized) return refused(['real_evidence_fs_execution_not_authorized', 'execution_permission_not_granted']);") > 0);
  assert.ok(entry.indexOf("if (!authorized) return refused(") < entry.indexOf('nodeFsSyscalls()'));
  assert.equal(code.split('REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED').length - 1, 2, 'declared once and read once');
  // TEST binds a table only after refusing one that hands in the node:fs functions themselves.
  const create = code.slice(code.indexOf('export function createEvidenceStorePortV31('), code.indexOf('function nodeFsSyscalls('));
  assert.ok(create.includes("if (origin === 'PRODUCTION') return refused(") && create.includes("real_fs_function_in_test_syscalls") && !create.includes('nodeFsSyscalls'));
  // Nothing in src imports the binding; the package entry does not reach it.
  for (const { file, text } of SRC) if (file !== 'src/reference-probe-evidence-fs-binding.ts') assert.ok(!codeOnly(text).includes('reference-probe-evidence-fs-binding'), `${file} imports the binding`);
  assert.ok(!importGraph('src/index.ts').has('src/reference-probe-evidence-fs-binding.ts'));
  assert.ok(!Object.keys(runner).some((k) => /EvidenceStorePortV31|EvidenceFs/.test(k)));
  // Its tests and their fake use no file system module (they never reach a real file).
  for (const f of ['test/wp-d-evidence-fs-binding.test.ts', 'test/support/evidence-fs-fake.ts']) {
    const t = TESTS.find((x) => x.file === f)?.text ?? '';
    assert.ok(t.length > 0, f);
    for (const m of ['node:fs', 'node:fs/promises', 'node:os', 'node:child_process']) assert.ok(!specifiers(t).includes(m), `${f}: ${m}`);
  }
});

// HD-0036-B2-P2 P2D: the real file system trial is prepared, never executable from here.
test('HD-0036-B2-P2 the real file system trial plan imports no file system, OS or process module, reads no argument or environment, refuses before the production port, and nothing runs it', () => {
  const plan = TESTS.find((x) => x.file === 'test/real-fs/real-fs-trial-plan.ts')?.text ?? '';
  assert.ok(plan.length > 0);
  const code = codeOnly(plan);
  for (const m of ['node:fs', 'node:fs/promises', 'node:os', 'node:child_process', 'node:process', 'node:worker_threads']) assert.ok(!specifiers(plan).includes(m), m);
  for (const token of ['process.', 'process[', '.argv', '.env', 'globalThis', `${'imp'}ort(`, `${'req'}uire(`, 'chdir', 'Sync('])
    assert.ok(!code.includes(token), `plan: ${token}`);
  assert.ok(code.includes('export const REAL_FS_TEST_AUTHORIZED = false as const;'));
  const entry = code.slice(code.indexOf('export function runRealFsTrial('));
  assert.ok(entry.indexOf('if (!authorized) return') > 0 && entry.indexOf('if (!authorized) return') < entry.indexOf('openProductionEvidenceStorePortV31()'));
  // Not a test file, run by no script or workflow; only its fake test imports it.
  const users = TESTS.filter((x) => x.file !== 'test/boundary.test.ts' && codeOnly(x.text).includes('real-fs-trial-plan')).map((x) => x.file);
  assert.deepEqual(users, ['test/wp-d-real-fs-trial-plan.test.ts']);
  const pkg = readFileSync(path.join(packageRoot, '..', '..', 'package.json'), 'utf8');
  assert.ok(!pkg.includes('real-fs'));
  for (const { file, text } of SRC) assert.ok(!text.includes('real-fs-trial-plan'), file);
  // The composite cases judge from the raw answers (a forced outcome is behaviour-equivalent on the fake; pinned here).
  for (const line of ["      const ok = a.persistence === 'PERSIST_FAILED' && reg.decision === 'REFUSED' && next.decision === 'HUMAN_GATE';",
    "      const ok = g.gatePersistence === 'GATE_PERSIST_FAILED' && g.operatorNotice === 'HUMAN_GATE_NOT_PERSISTED' && next.decision === 'HUMAN_GATE';",
    "      return Object.freeze({ outcome: r.state === 'RECEIPTED' && decoy ? 'NOT_DETECTED_RECEIPTED_WITH_DECOY_IDENTITY' : r.state, rules: r.rules, descriptorsLeft: c.openDescriptors(),"])
    assert.ok(plan.includes(line), line);
});
