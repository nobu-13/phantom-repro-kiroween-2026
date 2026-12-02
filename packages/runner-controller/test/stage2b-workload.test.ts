// Stage 2B WP3 (static and non-executing): the synthetic runtime-validation workload v1 and its contract. The workload
// file is only READ here (bytes, digest, static inspection); it is never imported, evaluated or started. The expected
// values are recomputed by this test's own code from the contract's description, independently of the workload.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RUNTIME_VALIDATION_WORKLOAD_FILE, RUNTIME_VALIDATION_WORKLOAD_SOURCE_FILE, readRuntimeValidationWorkload, readRuntimeValidationWorkloadSource } from '../src/code-integrity.ts';
import { STAGE_2B_APPROVED_LIMITS } from '../src/runtime-validation-authorization.ts';
import { executeRuntimeValidation } from '../src/runtime-validation-entry.ts';
import { verifyWorkloadIdentity } from '../src/runtime-validation-readiness.ts';
import {
  RUNTIME_VALIDATION_WORKLOAD, RUNTIME_VALIDATION_WORKLOAD_BUDGET, RUNTIME_VALIDATION_WORKLOAD_EXPECTED, RUNTIME_VALIDATION_WORKLOAD_PHASES, WORKLOAD_FAILURE_TOKENS,
  checkRuntimeValidationWorkloadBytes, checkWorkloadBudget, classifyWorkloadOutcome,
} from '../src/runtime-validation-workload.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest();
// Tokens that the test-boundary rules forbid in test files are spelled in parts: this test only names them.
const t = (...parts: string[]) => parts.join('');
const WORKLOAD = readRuntimeValidationWorkloadSource(repositoryRoot);
const TEXT = WORKLOAD.ok ? WORKLOAD.bytes.toString('utf8') : '';
// Code lines only (comment lines removed), for the token checks.
const CODE = TEXT.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

test('WP3 identity: the workload file is exactly the reviewed bytes; the contract digest, id and path agree', () => {
  assert.ok(WORKLOAD.ok, WORKLOAD.ok ? '' : WORKLOAD.rule);
  if (!WORKLOAD.ok) return;
  assert.equal(RUNTIME_VALIDATION_WORKLOAD.path, RUNTIME_VALIDATION_WORKLOAD_SOURCE_FILE);
  assert.equal(WORKLOAD.digest, RUNTIME_VALIDATION_WORKLOAD.digest);
  assert.equal(RUNTIME_VALIDATION_WORKLOAD.digest, `sha256:${RUNTIME_VALIDATION_WORKLOAD.sha256}`);
  assert.equal(sha(WORKLOAD.bytes).toString('hex'), RUNTIME_VALIDATION_WORKLOAD.sha256);
  assert.deepEqual(checkRuntimeValidationWorkloadBytes(WORKLOAD.bytes), []);
  assert.ok(TEXT.includes(`const WORKLOAD_ID = '${RUNTIME_VALIDATION_WORKLOAD.id}';`));
  assert.ok(Object.isFrozen(RUNTIME_VALIDATION_WORKLOAD) && Object.isFrozen(RUNTIME_VALIDATION_WORKLOAD_EXPECTED));
  // A plain, owner-writable-only regular file, not a link.
  const st = fs.lstatSync(path.join(repositoryRoot, RUNTIME_VALIDATION_WORKLOAD_SOURCE_FILE));
  assert.ok(st.isFile() && !st.isSymbolicLink() && (st.mode & 0o022) === 0);
});

test('WP3 modified or unexpected workload content is refused', () => {
  if (!WORKLOAD.ok) assert.fail('workload');
  const flipped = Buffer.from(WORKLOAD.bytes);
  flipped[100] = flipped[100]! ^ 1;
  for (const b of [flipped, Buffer.concat([WORKLOAD.bytes, Buffer.from('\n')]), WORKLOAD.bytes.subarray(1), Buffer.from(TEXT.replace('100000', '100001')), Buffer.alloc(0)])
    assert.notDeepEqual(checkRuntimeValidationWorkloadBytes(b), []);
  for (const v of [undefined, null, TEXT, [1, 2, 3], {}]) assert.deepEqual(checkRuntimeValidationWorkloadBytes(v), ['workload_bytes_absent']);
  // A look-alike that only carries the right id is not the workload.
  assert.deepEqual(checkRuntimeValidationWorkloadBytes(Buffer.from(`const WORKLOAD_ID = '${RUNTIME_VALIDATION_WORKLOAD.id}';\n`)), ['workload_digest_mismatch']);
});

test('WP3 deterministic input / output: no input at all; the expected values recomputed independently equal the contract and the workload', () => {
  assert.deepEqual(RUNTIME_VALIDATION_WORKLOAD.argv, []);
  assert.deepEqual(RUNTIME_VALIDATION_WORKLOAD.env, {});
  assert.equal(RUNTIME_VALIDATION_WORKLOAD.stdin, 'none');
  for (const token of ['process.argv', 'process.env', 'process.stdin', 'readline', 'Date', 'Math.random', 'randomBytes', 'randomUUID', 'getRandomValues', 'performance', 'hrtime', t('setTim', 'eout'), t('setInt', 'erval'), 'setImmediate'])
    assert.ok(!CODE.includes(token), token);
  // compute: chained SHA-256 from the seed.
  let h = sha(Buffer.from(RUNTIME_VALIDATION_WORKLOAD_PHASES.compute.seed, 'utf8'));
  for (let i = 0; i < RUNTIME_VALIDATION_WORKLOAD_PHASES.compute.rounds; i += 1) h = sha(h);
  assert.equal(h.toString('hex'), RUNTIME_VALIDATION_WORKLOAD_PHASES.compute.sha256);
  // memory: the 256-byte pattern of 8 chained digests, repeated over 64 MiB; disk: its first 8 MiB.
  const pattern = Buffer.alloc(256);
  let p = sha(Buffer.from(RUNTIME_VALIDATION_WORKLOAD_PHASES.memory.patternSeed, 'utf8'));
  for (let i = 0; i < 8; i += 1) { p.copy(pattern, i * 32); p = sha(p); }
  const mem = Buffer.alloc(RUNTIME_VALIDATION_WORKLOAD_PHASES.memory.bytes);
  mem.fill(pattern);
  assert.equal(sha(mem).toString('hex'), RUNTIME_VALIDATION_WORKLOAD_PHASES.memory.sha256);
  assert.equal(sha(mem.subarray(0, RUNTIME_VALIDATION_WORKLOAD_PHASES.disk.bytes)).toString('hex'), RUNTIME_VALIDATION_WORKLOAD_PHASES.disk.sha256);
  // The workload embeds the same expected values and sizes.
  for (const [k, v] of [['compute', RUNTIME_VALIDATION_WORKLOAD_PHASES.compute.sha256], ['memory', RUNTIME_VALIDATION_WORKLOAD_PHASES.memory.sha256], ['disk', RUNTIME_VALIDATION_WORKLOAD_PHASES.disk.sha256]] as const)
    assert.ok(TEXT.includes(`  ${k}: '${v}',`), k);
  assert.ok(TEXT.includes('const COMPUTE_ROUNDS = 100000;') && TEXT.includes('const MEMORY_BYTES = 64 * 1024 * 1024;') && TEXT.includes('const DISK_BYTES = 8 * 1024 * 1024;'));
  assert.ok(TEXT.includes(`const DISK_PATH = '${RUNTIME_VALIDATION_WORKLOAD_PHASES.disk.path}';`));
  // The PASS line: byte-exact, one line, its digest recorded.
  const line = RUNTIME_VALIDATION_WORKLOAD_EXPECTED.stdout;
  assert.equal(sha(line).toString('hex'), RUNTIME_VALIDATION_WORKLOAD_EXPECTED.stdoutSha256);
  assert.equal(line.indexOf('\n'), line.length - 1);
  const parsed = JSON.parse(line);
  assert.equal(parsed.status, 'PASS');
  assert.deepEqual(parsed.failures, []);
  assert.deepEqual(parsed.phases.network.interfaces, ['lo']);
  assert.deepEqual(Object.keys(parsed), ['format', 'workload', 'status', 'phases', 'failures']);
  // The failure tokens are exactly the ones the workload can emit.
  for (const token of WORKLOAD_FAILURE_TOKENS) assert.ok(TEXT.includes(`failures.push('${token}')`), token);
  assert.equal((TEXT.match(/failures\.push\(/g) ?? []).length, WORKLOAD_FAILURE_TOKENS.length);
});

test('WP3 no network, no external dependency, no process, no Candidate / reference code, no AWS', () => {
  const imports = [...CODE.matchAll(/^import\s+\{([^}]*)\}\s+from\s+'([^']+)';$/gm)].map((m) => [m[2], m[1]!.split(',').map((x) => x.trim()).sort().join(',')]);
  assert.deepEqual(imports, [['node:crypto', 'createHash'], ['node:fs', ['closeSync', 'fsyncSync', t('open', 'Sync'), 'readFileSync', t('unl', 'inkSync'), t('wri', 'teSync')].join(',')], ['node:os', 'networkInterfaces']]);
  assert.deepEqual(imports.map(([m]) => m), RUNTIME_VALIDATION_WORKLOAD.builtinModules.map((m) => `node:${m}`));
  assert.equal((CODE.match(/\bimport\b/g) ?? []).length, 3, 'no other or dynamic import');
  // (require / dynamic import spelled in parts so that this test itself has neither)
  for (const token of [['requ', 'ire('].join(''), ['imp', 'ort('].join(''), 'eval(', 'Function(', 'node:net', 'node:http', 'node:https', 'node:http2', 'node:dns', 'node:dgram', 'node:tls', t('node:child', '_process'), t('child', '_process'), 'worker_threads',
    'node:cluster', 'node:vm', t('fet', 'ch('), 'WebSocket', 'XMLHttpRequest', 'connect(', 'listen(', t('spa', 'wn'), 'exec', 'fork', 'process.kill', 'process.exit(', 'AWS', 'aws-', 'credentials', 'candidate', 'Candidate',
    'reference', 'fixture', '..', 'process.cwd', '__dirname', 'import.meta'])
    assert.ok(!CODE.includes(token), token);
  // The only file it touches is its fixed tmpfs path; the only output is one stdout write per outcome.
  assert.equal((CODE.match(new RegExp(t('open', 'Sync\\('), 'g')) ?? []).length, 1);
  assert.ok(CODE.includes(t('open', "Sync(DISK_PATH, 'wx', 0o600)")), 'exclusive creation, never an existing file');
  assert.equal((CODE.match(/process\.stdout\.write\(/g) ?? []).length, 2);
  assert.ok(!CODE.includes('process.stderr'));
  assert.equal((CODE.match(/process\./g) ?? []).length, 4, 'process.stdout.write x2 and process.exitCode x2 only');
  // An error reports a bounded code only (no message, path or stack).
  assert.ok(CODE.includes("/^[A-Z0-9_]{1,32}$/.test(code) ? code : 'exception'") && !CODE.includes('.message') && !CODE.includes('.stack'));
});

test('WP3 resource limits and timeout: the workload budget fits the approved Stage 2B limits without raising any', () => {
  assert.deepEqual(checkWorkloadBudget(), []);
  const b = RUNTIME_VALIDATION_WORKLOAD_BUDGET;
  assert.equal(b.wallMs, 5000);
  assert.equal(b.graceMs, 1000);
  assert.ok(b.memoryMiB <= STAGE_2B_APPROVED_LIMITS.memoryMiB && RUNTIME_VALIDATION_WORKLOAD_PHASES.memory.bytes / 1024 / 1024 < b.memoryMiB);
  assert.ok(b.diskMiB <= STAGE_2B_APPROVED_LIMITS.diskMiB && RUNTIME_VALIDATION_WORKLOAD_PHASES.disk.bytes / 1024 / 1024 === b.diskMiB);
  assert.ok(b.maxThreads <= STAGE_2B_APPROVED_LIMITS.pids && b.stdoutBytes <= STAGE_2B_APPROVED_LIMITS.stdoutBytes && b.stderrBytes === 0);
  assert.equal(RUNTIME_VALIDATION_WORKLOAD_EXPECTED.stdout.length, b.stdoutBytes);
  // Tighter limits are reported, not silently accepted.
  assert.ok(checkWorkloadBudget({ ...STAGE_2B_APPROVED_LIMITS, memoryMiB: 128 }).includes('workload_memory_over_limit'));
  assert.ok(checkWorkloadBudget({ ...STAGE_2B_APPROVED_LIMITS, diskMiB: 4 }).includes('workload_disk_over_limit'));
  assert.ok(checkWorkloadBudget({ ...STAGE_2B_APPROVED_LIMITS, trialWallMs: 1000 }).includes('workload_wall_over_limit'));
  assert.ok(checkWorkloadBudget({ ...STAGE_2B_APPROVED_LIMITS, pids: 8 }).includes('workload_threads_over_limit'));
  assert.ok(checkWorkloadBudget({ ...STAGE_2B_APPROVED_LIMITS, stdoutBytes: 100 }).includes('workload_output_over_limit'));
});

test('WP3 outcome contract: success, failure, error, timeout and invalid facts', () => {
  const ok = { exitCode: 0, signal: null, timedOut: false, stdout: RUNTIME_VALIDATION_WORKLOAD_EXPECTED.stdout, stderr: '', stdoutTruncated: false, stderrTruncated: false };
  assert.deepEqual(classifyWorkloadOutcome(ok), { outcome: 'SUCCESS', rules: [] });
  const fail = JSON.stringify({ format: 'phantom-repro/runtime-validation-workload-result/v1', workload: RUNTIME_VALIDATION_WORKLOAD.id, status: 'FAIL', phases: {}, failures: ['network_interfaces_not_loopback_only'] });
  assert.deepEqual(classifyWorkloadOutcome({ ...ok, exitCode: 1, stdout: `${fail}\n` }), { outcome: 'FAILURE', rules: ['network_interfaces_not_loopback_only'] });
  const err = JSON.stringify({ format: 'phantom-repro/runtime-validation-workload-result/v1', workload: RUNTIME_VALIDATION_WORKLOAD.id, status: 'ERROR', failures: ['error:EEXIST'] });
  assert.equal(classifyWorkloadOutcome({ ...ok, exitCode: 2, stdout: `${err}\n` }).outcome, 'ERROR');
  assert.deepEqual(classifyWorkloadOutcome({ ...ok, timedOut: true, exitCode: null, signal: 'SIGKILL', stdout: '' }), { outcome: 'TIMEOUT', rules: ['wall_limit_reached'] });
  assert.deepEqual(classifyWorkloadOutcome({ ...ok, timedOut: true }).outcome, 'TIMEOUT', 'a timeout is never success, whatever the output');
  assert.deepEqual(classifyWorkloadOutcome({ ...ok, exitCode: null, signal: 'SIGSEGV', stdout: '' }), { outcome: 'ERROR', rules: ['terminated_by_signal:SIGSEGV'] });
  const invalid: [Record<string, unknown>, string][] = [
    [{ ...ok, stdout: ok.stdout.replace('PASS', 'PASS ') }, 'stdout_not_expected'],
    [{ ...ok, stdout: `${ok.stdout}${ok.stdout}` }, 'stdout_not_expected'],
    [{ ...ok, stderr: 'warning' }, 'stderr_not_empty'],
    [{ ...ok, stdoutTruncated: true }, 'output_truncated'],
    [{ ...ok, exitCode: 1, stdout: `${fail.replace('network_interfaces_not_loopback_only', 'made_up')}\n` }, 'failures_not_contract_tokens'],
    [{ ...ok, exitCode: 1, stdout: `${fail.replace('"failures":["network_interfaces_not_loopback_only"]', '"failures":[]')}\n` }, 'failures_not_contract_tokens'],
    [{ ...ok, exitCode: 1, stdout: ok.stdout }, 'exit_or_output_not_contract'],
    [{ ...ok, exitCode: 3 }, 'exit_or_output_not_contract'],
    [{ ...ok, exitCode: 1.5 }, 'facts_invalid'],
    [{ ...ok, timedOut: 'no' }, 'facts_invalid'],
    [{}, 'facts_invalid'],
  ];
  for (const [facts, rule] of invalid) {
    const r = classifyWorkloadOutcome(facts);
    assert.ok(r.outcome === 'INVALID' && r.rules[0] === rule, `${rule}: ${JSON.stringify(r)}`);
  }
  assert.equal(classifyWorkloadOutcome(null).outcome, 'INVALID');
});

test('WP3 no unintended execution: nothing imports or starts the workload; readiness still reads its own path (HG-WP3-1); the entry is REFUSED', () => {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const files = [...walk(path.resolve(here, '../src')), ...walk(path.resolve(here, '../guest-agent')), ...walk(here)].filter((f) => f.endsWith('.ts'));
  for (const f of files.filter((x) => !x.endsWith('stage2b-workload.test.ts'))) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!/import\s*\(?[^;]*workload-v1\.mjs/.test(text), `${f} imports the workload`);
    // WP4: the guest path of the installed copy is named by the Agent protocol and its Controller mirror (data only).
    if (text.includes('workload-v1.mjs')) assert.ok(['src/code-integrity.ts', 'src/runtime-validation-workload.ts', 'src/runtime-validation-guest.ts', 'guest-agent/protocol.ts'].some((x) => f.endsWith(x)), f);
  }
  // Readiness still reads RUNTIME_VALIDATION_WORKLOAD_FILE, which does not exist; binding the authored workload there
  // is a reviewed follow-up (the pinned entry-admission test asserts the absence, HG-WP3-1).
  assert.notEqual(RUNTIME_VALIDATION_WORKLOAD_FILE, RUNTIME_VALIDATION_WORKLOAD_SOURCE_FILE);
  assert.deepEqual(readRuntimeValidationWorkload(repositoryRoot), { ok: false, rule: 'workload_absent_or_linked' });
  assert.equal(verifyWorkloadIdentity(repositoryRoot, undefined).status, 'NOT_VERIFIED');
  assert.equal(executeRuntimeValidation({}).result, 'REFUSED');
});
