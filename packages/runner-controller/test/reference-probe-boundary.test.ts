// HD-0027 WP-B: static boundary of the three Reference Probe core modules. This test only reads source files; it
// writes nothing and starts nothing.
//   - their runtime import graph is pure (node:crypto, verifier-core and relative pure modules; node:zlib only through
//     runtime-pin.ts) and never reaches an executor, the Guest Agent, a transport, the Controller, a Run Permit, a Gate,
//     an orchestrator, a ledger / registry, a file-reading module or src/testing/;
//   - no other product module and not the package entry imports them; there is no test-only factory for them;
//   - they produce no RunRecord, no measured evidence and nothing for the Verifier;
//   - every execution constant stays false and the guest Agent tree is the reviewed one (HD-0030: recomputed after the
//     additive guest source change; the baseline value is kept as evidence below).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as runner from '../src/index.ts';
import { readGuestAgentTree } from '../src/code-integrity.ts';
import * as authorization from '../src/reference-probe-authorization.ts';
import * as binding from '../src/reference-probe-binding.ts';
import * as plan from '../src/reference-probe-plan.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(here, '..');
const REPO = path.resolve(PKG, '../..');
const SRC = path.join(PKG, 'src');
const MODULES = ['reference-probe-plan.ts', 'reference-probe-binding.ts', 'reference-probe-authorization.ts'] as const;
// HD-0030 (WP-C C3 + C4): the only other src modules allowed to name the probe core. They have their own static boundary
// test (reference-probe-c3c4-boundary.test.ts); none of them is in the pure core above, and the core never imports them.
const HD_0030_MODULES = ['reference-probe-request.ts', 'reference-probe-guest.ts', 'reference-probe-execution-binding.ts', 'reference-probe-integrity-observation.ts',
  'reference-probe-authorization-v2.ts'] as const;
// HD-0031 (+ HD-0031-A1; WP-B boundary test amendment, limited): exactly these further src files may name the probe
// modules: the five C5 / C6 modules, the one TEST wiring file, and the four shared modules that read a probe permit or
// take the probe's one-slot source (they import only reference-probe-permit.ts, a leaf, or name it in a comment).
const HD_0031_MODULES = ['reference-probe-admission.ts', 'reference-probe-gate.ts', 'reference-probe-permit.ts', 'reference-probe-orchestrator.ts', 'reference-probe-staging-writer.ts',
  'testing/reference-probe-orchestrator-for-tests.ts', 'async-process-transport.ts', 'transfer-scope.ts', 'stepped-guest-agent.ts', 'controller-core.ts'] as const;
const HD_0031_TESTING_FILE = 'reference-probe-orchestrator-for-tests.ts';
// HD-0034 (WP-D Unified Readiness; WP-B boundary test amendment, limited to the new module names): the eight readiness
// modules and their one TEST support file. They have their own static boundary test (wp-d-readiness-boundary.test.ts);
// the pure core above never imports them.
const HD_0034_MODULES = ['reference-probe-production-config.ts', 'reference-probe-runtime-archive.ts', 'reference-probe-trust-anchor.ts', 'reference-probe-execution-harness.ts',
  'reference-probe-evidence-manifest.ts', 'reference-probe-evidence-audit.ts', 'reference-probe-recovery.ts', 'reference-probe-watchdog.ts', 'testing/reference-probe-readiness-for-tests.ts'] as const;
const HD_0034_TESTING_FILE = 'reference-probe-readiness-for-tests.ts';
// HD-0036-A (WP-D Production Readiness Core; the same limited amendment, new module names only): the seven new decision
// cores. Their own static boundary is wp-d-readiness-boundary.test.ts; the pure core above never imports them.
const HD_0036_MODULES = ['reference-probe-time-guard.ts', 'reference-probe-heartbeat.ts', 'reference-probe-evidence-store.ts', 'reference-probe-runtime-attestation.ts',
  'reference-probe-authorization-inspect.ts', 'reference-probe-process-identity.ts', 'reference-probe-watchdog-driver.ts',
  // HD-0036-B1 (the same limited amendment, the four new module names only).
  'reference-probe-production-preflight.ts', 'reference-probe-executable-identity.ts', 'reference-probe-watchdog-ownership.ts', 'reference-probe-process-identity-record.ts',
  // HD-0036-B2-P1 (the same limited amendment, the two new module names only).
  'reference-probe-lifecycle.ts', 'reference-probe-runner-identity.ts',
  // HD-0036-B2-P2 (the same limited amendment, the new module names only).
  'reference-probe-lifecycle-writer.ts', 'reference-probe-heartbeat-writer.ts', 'reference-probe-production-facts.ts', 'reference-probe-evidence-fs-binding.ts', 'reference-probe-production-facts-adapter.ts',
  // HD-0036-B2-P3-B (the same limited amendment, the two new module names only).
  'reference-probe-handoff.ts', 'reference-probe-start-protocol.ts',
  // HD-0036-B2-P3-C1 (the same limited amendment, the one new module name only).
  'reference-probe-start-authority.ts'] as const;
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const codeOnly = (text: string) => text.split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/ .*$/, '')).join('\n');
const sha = (file: string) => createHash('sha256').update(fs.readFileSync(path.join(REPO, file))).digest('hex');

// Runtime imports only (`import type` is erased and is not an edge).
function runtimeSpecifiers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(?:import|export)(?!\s+type\b)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)) out.push(m[1] as string);
  for (const m of text.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) out.push(m[1] as string);
  for (const m of text.matchAll(/\bimport\s*\(/g)) out.push(`dynamic@${m.index}`);
  for (const m of text.matchAll(/\brequire\s*\(/g)) out.push(`require@${m.index}`);
  return out;
}
function closure(): { modules: Set<string>; external: Map<string, Set<string>> } {
  const modules = new Set<string>();
  const external = new Map<string, Set<string>>();
  const visit = (f: string) => {
    if (modules.has(f)) return;
    modules.add(f);
    for (const s of runtimeSpecifiers(read(f))) {
      if (/^\.\/[a-z0-9-]+\.ts$/.test(s)) visit(s.slice(2));
      else external.set(f, new Set([...(external.get(f) ?? []), s]));
    }
  };
  for (const m of MODULES) visit(m);
  return { modules, external };
}

// Modules a probe core module must never reach at run time.
const FORBIDDEN_REACH = [
  'candidate-executor.ts', 'candidate-handoff.ts', 'candidate-run-orchestrator.ts', 'candidate-run-record.ts', 'candidate-run-authorization.ts', 'candidate-guest-execution.ts',
  'lima-backend.ts', 'lima-host-checks.ts', 'process-transport.ts', 'async-process-transport.ts', 'process-supervisor.ts', 'async-process-supervisor.ts', 'real-transport-entry.ts',
  'transport-authority.ts', 'transport-authority-view.ts', 'trusted-capabilities.ts', 'controller.ts', 'controller-core.ts', 'run-permit.ts', 'execution-gate.ts',
  'execution-orchestrator.ts', 'async-execution-orchestrator.ts', 'smoke-one-vm.ts', 'run-session.ts', 'human-authorization.ts', 'code-integrity.ts', 'ledger-store.ts',
  'private-ledger-store.ts', 'run-registry.ts', 'ownership-journal.ts', 'os-process-binding.ts', 'os-clock-timer.ts', 'host-clock.ts', 'host-clock-source.ts', 'vm-config-writer.ts',
  'measured-evidence.ts', 'runtime-validation-entry.ts', 'runtime-validation-authorization.ts', 'runtime-validation-guest.ts', 'runtime-validation-rv-transport.ts', 'index.ts',
];

test('the probe core runtime import graph is pure and reaches no executor, Guest, transport, Controller, Permit, Gate, ledger or file I/O module', () => {
  const { modules, external } = closure();
  for (const m of MODULES) assert.ok(modules.has(m), m);
  for (const f of FORBIDDEN_REACH) assert.ok(!modules.has(f), `reaches ${f}`);
  for (const m of modules) assert.ok(!m.startsWith('testing/') && fs.existsSync(path.join(SRC, m)), m);
  for (const [file, specs] of external)
    for (const s of specs) assert.ok(s === 'node:crypto' || s === '@phantom-repro/verifier-core' || (file === 'runtime-pin.ts' && s === 'node:zlib'), `${file}: ${s}`);
  // The three modules themselves: node:crypto, verifier-core and relative modules only; no guest-agent path, no testing path.
  for (const m of MODULES) {
    const text = read(m);
    for (const s of runtimeSpecifiers(text)) assert.ok(s === 'node:crypto' || s === '@phantom-repro/verifier-core' || /^\.\/[a-z0-9-]+\.ts$/.test(s), `${m}: ${s}`);
    assert.ok(!/guest-agent\/|\.\/testing\/|\.\.\//.test(text), m);
  }
});

test('the probe core modules name no execution entry, transport, permit, gate, Agent, RunRecord or measured evidence API', () => {
  const tokens = ['REAL_EXECUTION_ENABLED', 'issueProductionRunPermit', 'consumePermit', 'startRun', 'recoverRun', 'evaluateExecutionGate', 'executeOneVmSmoke', 'CandidateGuestAgent',
    'TransferTransport', 'StagingWriter', 'createRealLimaTransport', 'LimaBackend', 'buildLimaCommand', 'buildAgentCommand', 'buildCopyInCommand', 'buildAgentRequest', 'limactl',
    'assembleRunRecord', 'validateRunRecord', 'assessMeasuredEvidence', 'evidenceClass', 'measured', 'TRUSTED_HUMAN_AUTHORIZATION_KEYS', 'TRUSTED_WALL_CLOCK_AVAILABLE',
    // (process, timer, clock, network and run-time code tokens are refused for every src file by boundary.test.ts B2P-ACC-50)
    'Date', 'globalThis', 'node:fs', 'node:net', 'readFileSync'];
  for (const m of MODULES) {
    const code = codeOnly(read(m));
    for (const t of tokens) assert.ok(!code.includes(t), `${m}: ${t}`);
  }
});

test('the package entry does not export the probe core, no product module imports it, and no test-only factory exists for it', () => {
  const entry = read('index.ts');
  assert.ok(!/reference-probe/.test(entry));
  const names = Object.keys(runner);
  for (const mod of [plan, binding, authorization]) for (const k of Object.keys(mod)) assert.ok(!names.includes(k) || ['canonicalJson'].includes(k), `index.ts exports ${k}`);
  const all = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
  for (const file of all(SRC)) {
    const rel = path.relative(SRC, file);
    if ((MODULES as readonly string[]).includes(rel)) continue;
    // HD-0030 (WP-B boundary test amendment, limited): exactly the five C3 / C4 modules may name the probe core.
    if ((HD_0030_MODULES as readonly string[]).includes(rel)) continue;
    if ((HD_0031_MODULES as readonly string[]).includes(rel)) continue;
    if ((HD_0034_MODULES as readonly string[]).includes(rel)) continue;
    if ((HD_0036_MODULES as readonly string[]).includes(rel)) continue;
    assert.ok(!fs.readFileSync(file, 'utf8').includes('reference-probe'), `${rel} references the probe core`);
  }
  for (const m of [...HD_0030_MODULES, ...HD_0031_MODULES, ...HD_0034_MODULES, ...HD_0036_MODULES]) assert.ok(fs.existsSync(path.join(SRC, m)), m);
  // The shared modules reach the probe only through the permit leaf (never the plan, binding or authorization core).
  for (const m of ['async-process-transport.ts', 'transfer-scope.ts', 'stepped-guest-agent.ts'])
    assert.deepEqual([...read(m).matchAll(/from '\.\/(reference-probe-[a-z0-9-]+)\.ts'/g)].map((x) => x[1]), ['reference-probe-permit'], m);
  assert.ok(!/from '\.\/reference-probe-/.test(read('controller-core.ts')), 'controller-core.ts imports no probe module');
  // HD-0031: exactly one TEST wiring file for the probe run (HD-0031-A1 section 3); HD-0034: plus the one readiness TEST support file.
  assert.deepEqual(fs.readdirSync(path.join(SRC, 'testing')).filter((f) => /probe/.test(f)), [HD_0031_TESTING_FILE, HD_0034_TESTING_FILE]);
  // Imports between the three: plan <- binding <- authorization (and authorization -> plan), never the other way.
  assert.ok(!/from '\.\/reference-probe-(binding|authorization)\.ts'/.test(read('reference-probe-plan.ts')));
  assert.ok(!/from '\.\/reference-probe-authorization\.ts'/.test(read('reference-probe-binding.ts')));
});

test('the exported surface of each probe core module is exactly the reviewed one (no executor, factory, permit or enable switch)', () => {
  assert.deepEqual(Object.keys(plan).sort(), ['HD_0026_A_HARNESS_ACCEPTANCE', 'REFERENCE_PROBE_MAX_TRIALS', 'REFERENCE_PROBE_MAX_VMS', 'REFERENCE_PROBE_PLAN_FORMAT', 'REFERENCE_PROBE_PLAN_RULES',
    'REFERENCE_PROBE_PURPOSE', 'REFERENCE_PROBE_TARGET', 'checkReferenceProbeLimits', 'checkReferenceProbePlan', 'isIssuedReferenceProbePlan', 'planReferenceProbe']);
  assert.deepEqual(Object.keys(binding).sort(), ['REFERENCE_PROBE_BINDING_FORMAT', 'REFERENCE_PROBE_BINDING_RULES', 'REFERENCE_PROBE_OPERATION', 'REFERENCE_PROBE_RUNTIME_PIN', 'bindReferenceProbe',
    'checkProbeIntegrityDigest', 'verifyReferenceProbeBinding']);
  assert.deepEqual(Object.keys(authorization).sort(), ['MAX_REFERENCE_PROBE_AUTHORIZATION_VALIDITY_MS', 'REFERENCE_PROBE_AUTHORIZATION_FORMAT', 'REFERENCE_PROBE_AUTHORIZATION_RULES',
    'REFERENCE_PROBE_AUTHORIZED_PROBE', 'REFERENCE_PROBE_OPERATION_ENABLED', 'expectedReferenceProbeAuthorization', 'referenceProbeAuthorizationSigningBytes',
    'validateReferenceProbeAuthorizationPayload', 'verifyReferenceProbeAuthorization', 'verifyReferenceProbeAuthorizationCore']);
  assert.ok(read('reference-probe-authorization.ts').includes('export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'));
  // The plan record can only say NOT_RUN / NOT_GRANTED / NONE (literal types in the source).
  const p = read('reference-probe-plan.ts');
  for (const line of ["readonly executable: false;", "readonly executionStatus: 'NOT_RUN';", "readonly executionPermission: 'NOT_GRANTED';", "readonly verdict: 'NONE';"]) assert.ok(p.includes(line), line);
});

test('existing execution constants stay false / refused, the guest Agent tree and the reviewed case files are unchanged', () => {
  const constants: [string, string][] = [
    ['packages/runner-controller/guest-agent/main.ts', 'export const AGENT_EXECUTION_ENABLED = false;'],
    ['packages/runner-controller/guest-agent/main.ts', 'export const CANDIDATE_REQUESTS_ACCEPTED = false;'],
    ['packages/runner-controller/src/execution-gate.ts', 'export const REAL_EXECUTION_ENABLED = false as const;'],
    ['packages/runner-controller/src/execution-gate.ts', "export const EXECUTION_OPERATION = 'B2_SMOKE_1VM' as const;"],
    ['packages/runner-controller/src/candidate-run-authorization.ts', 'export const CANDIDATE_OPERATIONS_ENABLED = false as const;'],
    ['packages/runner-controller/src/candidate-run-authorization.ts', "export const CANDIDATE_OPERATIONS = Object.freeze(['RUNTIME_VALIDATION_1VM', 'CANDIDATE_RUN'] as const);"],
    ['packages/runner-controller/src/human-authorization.ts', 'export const TRUSTED_HUMAN_AUTHORIZATION_KEYS: readonly TrustAnchor[] = Object.freeze([]);'],
    ['packages/runner-controller/src/human-authorization.ts', 'export const TRUSTED_WALL_CLOCK_AVAILABLE = false as const;'],
    ['packages/runner-controller/src/lima-backend.ts', 'export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['packages/runner-controller/src/private-ledger-store.ts', 'export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['packages/runner-controller/src/vm-config-writer.ts', 'export const PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false as const;'],
  ];
  for (const [f, line] of constants) assert.ok(fs.readFileSync(path.join(REPO, f), 'utf8').includes(line), `${f}: ${line}`);
  assert.equal(runner.REAL_EXECUTION_ENABLED, false);
  assert.ok(read('candidate-run-orchestrator.ts').includes("rules.push('candidate_run_executor_not_implemented');"));
  assert.ok(read('runtime-validation-entry.ts').includes("'runtime_validation_entry_not_implemented'"));
  // Guest Agent: the same six files. HD-0030 (WP-B boundary test amendment, limited): the tree digest and the main.ts /
  // protocol.ts SHA-256 are the values recomputed from the bytes after the HD-0030 guest source change. Baseline Evidence:
  // until 7f39d22 (and since ee7df15) they were tree sha256:c95eeee369bc460c1734a2edc70ce5ab337324b463b56879aadedb75633ff028,
  // main.ts d2ccb817691c282f926c4d57636fd3c48298de265520f0e5b9df764a0b8896c8, protocol.ts
  // 438b29956d5b3826b5b1e2263e96bc0c05e7a4c93188b815da882675fc800cfc (reference-probe-guest-acceptance.test.ts checks that
  // removing exactly the HD-0030 additions gives back those baseline bytes).
  const g = readGuestAgentTree(REPO);
  assert.ok(g.ok);
  assert.equal((g as { digest: string }).digest, 'sha256:5ae12921fd0cc0e3845eab3eeb99526c3e042d3bd8d0c15ea07aa2a3f9b3c1bc');
  assert.notEqual((g as { digest: string }).digest, 'sha256:c95eeee369bc460c1734a2edc70ce5ab337324b463b56879aadedb75633ff028');
  assert.equal(sha('packages/runner-controller/guest-agent/main.ts'), '9f46ad092739e2840a918be882bca59b4439d6eab8e1a433ecf48ddbf16770b4');
  assert.equal(sha('packages/runner-controller/guest-agent/protocol.ts'), 'aeede7d8f45e42efebc8441c47133b687c0954b1e2e6fa22081da8f2ab6a28a1');
  // The reviewed real case (evidence with its golden values, and the fixture that builds it) and the package entry.
  assert.equal(sha('packages/runner-controller/test/fixtures/case-intake/real-oss/strip-final-newline/evidence.json'), 'ddbb9b4a05972ed9f8fd4418fab757752ab113288562af15140e968e5fd870f2');
  assert.equal(sha('packages/runner-controller/test/fixtures/case-intake/real-oss-case.ts'), 'b8efe59a6592a20050d9fa75a331e66af090b1b32fec4d04e215888605a19d0f');
  assert.equal(sha('packages/runner-controller/src/index.ts'), '0a0bcd7839d53fa331572443f6314f479710ded00a02d42633e42079459d896b');
});

test('nothing of the probe reaches the Verifier: verifier-core and the Runner record / evidence modules do not know it', () => {
  const vc = path.join(REPO, 'packages/verifier-core/src');
  const all = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const f of all(vc)) assert.ok(!/reference-probe|REFERENCE_PROBE|ENVIRONMENT_PROBE_ONLY/.test(fs.readFileSync(f, 'utf8')), path.relative(REPO, f));
  for (const f of ['candidate-run-record.ts', 'measured-evidence.ts', 'runtime-validation-evidence.ts']) assert.ok(!/reference-probe|REFERENCE_PROBE/.test(read(f)), f);
});
