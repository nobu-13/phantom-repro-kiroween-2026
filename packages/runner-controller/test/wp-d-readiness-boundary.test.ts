// HD-0034 WP-D Unified Readiness: static boundary of the eight readiness modules, their TEST support file and the one
// orchestrator addition. This test only reads source files; it writes nothing and starts nothing. "static:" results pin
// what flag-off code cannot reach dynamically; they are not dynamic evidence.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as runner from '../src/index.ts';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(PKG, 'src');
const REPO = path.resolve(PKG, '../..');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const codeOnly = (text: string) => text.split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/ .*$/, '')).join('\n');
const specifiers = (text: string) => [...new Set([...text.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] as string))].sort();
const all = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
const SOURCES = all(SRC).map((f) => ({ rel: path.relative(SRC, f).split(path.sep).join('/'), text: fs.readFileSync(f, 'utf8') }));
const callSites = (name: string) => Object.fromEntries(SOURCES.map((s) => [s.rel, codeOnly(s.text).split(`${name}(`).length - 1] as const).filter(([, n]) => n > 0));

const IMPORTS: Record<string, readonly string[]> = {
  'reference-probe-production-config.ts': ['./canonical-digest.ts', './lima-command.ts', 'node:crypto'],
  'reference-probe-runtime-archive.ts': ['./canonical-digest.ts', './runtime-pin.ts', 'node:crypto'],
  'reference-probe-trust-anchor.ts': ['./canonical-digest.ts', 'node:crypto'],
  'reference-probe-evidence-manifest.ts': ['./canonical-digest.ts', './ownership-journal.ts', 'node:crypto'],
  // HD-0035-A1: plus lima-command.ts (vmNameFor only, for the VM identity rule; lima-command.ts itself is unchanged).
  // HD-0036-B1: plus the executable identity core (its assessment, never a pass).
  'reference-probe-evidence-audit.ts': ['./canonical-digest.ts', './ledger.ts', './lima-command.ts', './ownership-journal.ts', './reference-probe-evidence-manifest.ts', './reference-probe-executable-identity.ts', 'node:crypto'],
  'reference-probe-recovery.ts': ['./ledger.ts', './ownership-journal.ts'],
  'reference-probe-watchdog.ts': ['./reference-probe-recovery.ts'],
  // HD-0036-B1: the six preflight steps moved to the shared Production Preflight (the archive, anchor and pin modules are
  // now the Preflight's imports).
  'reference-probe-execution-harness.ts': ['./ledger.ts', './reference-probe-evidence-audit.ts', './reference-probe-evidence-manifest.ts', './reference-probe-orchestrator.ts',
    './reference-probe-production-config.ts', './reference-probe-production-preflight.ts', 'node:crypto'],
  'testing/reference-probe-readiness-for-tests.ts': ['../reference-probe-execution-harness.ts', '../reference-probe-production-config.ts', '../reference-probe-watchdog.ts'],
  // HD-0036-A (WP-D Production Readiness Core): the seven new decision cores.
  'reference-probe-time-guard.ts': [],
  'reference-probe-heartbeat.ts': ['./canonical-digest.ts', 'node:crypto'],
  'reference-probe-evidence-store.ts': ['./canonical-digest.ts', './reference-probe-production-config.ts', 'node:crypto'],
  'reference-probe-runtime-attestation.ts': ['./canonical-digest.ts', './reference-probe-runtime-archive.ts', './runtime-pin.ts', 'node:crypto'],
  'reference-probe-authorization-inspect.ts': ['./canonical-digest.ts', 'node:crypto'],
  'reference-probe-process-identity.ts': ['./reference-probe-recovery.ts'],
  // HD-0036-B2-P1: plus the lifecycle core (the phase is derived from the replayed record).
  'reference-probe-watchdog-driver.ts': ['./reference-probe-heartbeat.ts', './reference-probe-lifecycle.ts', './reference-probe-process-identity.ts', './reference-probe-recovery.ts', './reference-probe-watchdog-ownership.ts', './reference-probe-watchdog.ts'],
  // HD-0036-B1 (Production Binding B1): the four new decision cores.
  'reference-probe-production-preflight.ts': ['./canonical-digest.ts', './reference-probe-evidence-manifest.ts', './reference-probe-production-config.ts', './reference-probe-runtime-archive.ts',
    './reference-probe-trust-anchor.ts', './runtime-pin.ts', 'node:crypto'],
  'reference-probe-executable-identity.ts': ['./canonical-digest.ts', './lima-command.ts', 'node:crypto'],
  'reference-probe-watchdog-ownership.ts': ['./ledger.ts', './lima-command.ts', './ownership-journal.ts', './reference-probe-evidence-audit.ts', 'node:crypto'],
  'reference-probe-process-identity-record.ts': ['./canonical-digest.ts', './ownership-journal.ts', './reference-probe-recovery.ts', 'node:crypto'],
  // HD-0036-B2-P1 (Production Binding B2-P1): the two new decision cores.
  'reference-probe-lifecycle.ts': ['./canonical-digest.ts', 'node:crypto'],
  'reference-probe-runner-identity.ts': ['./canonical-digest.ts', './reference-probe-heartbeat.ts', './reference-probe-process-identity-record.ts', './reference-probe-process-identity.ts',
    './reference-probe-watchdog-ownership.ts'],
  // HD-0036-B2-P2 (P2A): the three new decision cores (the file system binding imports node:fs and is not a readiness
  // module; its own static boundary is wp-d-evidence-fs-binding.test.ts).
  'reference-probe-lifecycle-writer.ts': ['./reference-probe-evidence-store.ts', './reference-probe-lifecycle.ts', 'node:crypto'],
  'reference-probe-heartbeat-writer.ts': ['./reference-probe-heartbeat.ts', './reference-probe-production-config.ts'],
  'reference-probe-production-facts.ts': ['./canonical-digest.ts', './lima-command.ts', './reference-probe-production-config.ts'],
  // HD-0036-B2-P2 (P2C): the facts adapter (pure; injected sources only).
  'reference-probe-production-facts-adapter.ts': ['./reference-probe-evidence-manifest.ts', './reference-probe-evidence-store.ts', './reference-probe-process-identity.ts',
    './reference-probe-production-config.ts', './reference-probe-production-facts.ts', './reference-probe-production-preflight.ts'],
  // HD-0036-B2-P3-B: the Handoff contract and the Start Decision Protocol (pure).
  'reference-probe-handoff.ts': ['./canonical-digest.ts', 'node:crypto'],
  'reference-probe-start-protocol.ts': ['./canonical-digest.ts', './reference-probe-handoff.ts', 'node:crypto'],
  // HD-0036-B2-P3-C1: the Start Authority Safety Contract (pure; re-exports the two P3-B constants only).
  'reference-probe-start-authority.ts': ['./canonical-digest.ts', './reference-probe-start-protocol.ts'],
};
const NEW = Object.keys(IMPORTS);
// Who may import each new module (the readiness modules among themselves and the one TEST support file only).
const USERS: Record<string, readonly string[]> = {
  // HD-0036-B1: the shared Production Preflight imports the config, archive, anchor and manifest modules.
  // HD-0036-B2-P2: plus the heartbeat writer and the production facts schema (the path form).
  'reference-probe-production-config.ts': ['reference-probe-evidence-store.ts', 'reference-probe-execution-harness.ts', 'reference-probe-production-preflight.ts', 'testing/reference-probe-readiness-for-tests.ts',
    'reference-probe-heartbeat-writer.ts', 'reference-probe-production-facts.ts', 'reference-probe-production-facts-adapter.ts'],
  'reference-probe-runtime-archive.ts': ['reference-probe-production-preflight.ts', 'reference-probe-runtime-attestation.ts'],
  'reference-probe-trust-anchor.ts': ['reference-probe-production-preflight.ts'],
  'reference-probe-evidence-manifest.ts': ['reference-probe-evidence-audit.ts', 'reference-probe-execution-harness.ts', 'reference-probe-production-preflight.ts', 'reference-probe-production-facts-adapter.ts'],
  'reference-probe-evidence-audit.ts': ['reference-probe-execution-harness.ts', 'reference-probe-watchdog-ownership.ts'],
  'reference-probe-recovery.ts': ['reference-probe-process-identity-record.ts', 'reference-probe-process-identity.ts', 'reference-probe-watchdog-driver.ts', 'reference-probe-watchdog.ts'],
  'reference-probe-watchdog.ts': ['reference-probe-watchdog-driver.ts', 'testing/reference-probe-readiness-for-tests.ts'],
  'reference-probe-execution-harness.ts': ['testing/reference-probe-readiness-for-tests.ts'],
  'testing/reference-probe-readiness-for-tests.ts': [],
  // HD-0036-A: no product module and not the package entry imports the new cores (only the driver composes three).
  'reference-probe-time-guard.ts': [],
  // HD-0036-B2-P1: plus the Runner identity core (the heartbeat session it compares).
  'reference-probe-heartbeat.ts': ['reference-probe-runner-identity.ts', 'reference-probe-watchdog-driver.ts', 'reference-probe-heartbeat-writer.ts'],
  // HD-0036-B2-P2: the store core by the lifecycle writer core and by the file system binding (P2B; not a readiness module).
  'reference-probe-evidence-store.ts': ['reference-probe-lifecycle-writer.ts', 'reference-probe-evidence-fs-binding.ts', 'reference-probe-production-facts-adapter.ts'],
  'reference-probe-runtime-attestation.ts': [],
  'reference-probe-authorization-inspect.ts': [],
  'reference-probe-process-identity.ts': ['reference-probe-runner-identity.ts', 'reference-probe-watchdog-driver.ts', 'reference-probe-production-facts-adapter.ts'],
  'reference-probe-watchdog-driver.ts': [],
  // HD-0036-B1: the Preflight by the harness and the orchestrator's production path only; the identity core by the audit
  // only; the ownership view by the driver only; the identity record by nothing (no writer, no product user yet).
  'reference-probe-production-preflight.ts': ['reference-probe-execution-harness.ts', 'reference-probe-orchestrator.ts', 'reference-probe-production-facts-adapter.ts'],
  'reference-probe-executable-identity.ts': ['reference-probe-evidence-audit.ts'],
  'reference-probe-watchdog-ownership.ts': ['reference-probe-runner-identity.ts', 'reference-probe-watchdog-driver.ts'],
  'reference-probe-process-identity-record.ts': ['reference-probe-runner-identity.ts'],
  // HD-0036-B2-P1: the lifecycle core by the driver only; the Runner identity core by nothing (no product user yet).
  'reference-probe-lifecycle.ts': ['reference-probe-watchdog-driver.ts', 'reference-probe-lifecycle-writer.ts'],
  'reference-probe-runner-identity.ts': [],
  // HD-0036-B2-P2 (P2A): the new decision cores have no product user yet.
  'reference-probe-lifecycle-writer.ts': [],
  'reference-probe-heartbeat-writer.ts': [],
  'reference-probe-production-facts.ts': ['reference-probe-production-facts-adapter.ts'],
  'reference-probe-production-facts-adapter.ts': [],
  // HD-0036-B2-P3-B: the protocol uses the handoff contract; nothing uses the protocol yet.
  'reference-probe-handoff.ts': ['reference-probe-start-protocol.ts'],
  // HD-0036-B2-P3-C1: the Start Authority reads the two P3-B constants of the protocol; nothing uses the Authority yet.
  'reference-probe-start-protocol.ts': ['reference-probe-start-authority.ts'],
  'reference-probe-start-authority.ts': [],
};

test('static: each readiness module imports exactly the reviewed modules; no file, process, network, timer, clock or OS binding module; no dynamic import', () => {
  for (const [m, expected] of Object.entries(IMPORTS)) assert.deepEqual(specifiers(read(m)), [...expected].sort(), m);
  const forbidden = ['node:fs', 'node:fs/promises', 'node:child_process', 'node:net', 'node:http', 'node:https', 'node:os', 'node:path', 'node:timers', 'node:worker_threads', 'node:vm', 'node:zlib',
    './os-process-binding.ts', './os-clock-timer.ts', './vm-config-writer.ts', './host-clock-source.ts', './host-clock.ts', './run-registry.ts', './private-ledger-store.ts', './reference-probe-staging-writer.ts',
    './reference-probe-gate.ts', './reference-probe-permit.ts', './controller.ts', './controller-core.ts', './lima-backend.ts', './async-process-transport.ts', './transport-authority.ts',
    './reference-probe-authorization-v2.ts', './execution-gate.ts', './run-permit.ts', './measured-evidence.ts'];
  for (const m of NEW) {
    for (const f of forbidden) assert.ok(!specifiers(read(m)).includes(f) && !specifiers(read(m)).includes(f.replace('./', '../')), `${m}: ${f}`);
    assert.ok(!/\bimport\s*\(|\brequire\s*\(/.test(codeOnly(read(m))), `${m}: dynamic import`);
  }
});

test('static: who imports the readiness modules; the package entry exports none of them and does not reach them', () => {
  for (const [m, expected] of Object.entries(USERS)) {
    const users = SOURCES.filter((s) => s.rel !== m && specifiers(s.text).some((x) => path.posix.join(path.posix.dirname(s.rel), x) === m)).map((s) => s.rel).sort();
    assert.deepEqual(users, [...expected].sort(), m);
  }
  const exported = Object.keys(runner);
  for (const name of ['executeReferenceProbeHarness', 'runReferenceProbeHarnessCore', 'issueTestReferenceProbeHarnessPorts', 'checkProductionConfig', 'checkRuntimeArchiveOffline', 'checkTrustAnchorCandidate',
    'buildReferenceProbeEvidenceManifest', 'auditReferenceProbeEvidence', 'assessRecovery', 'decideWatchdogStep', 'referenceProbeProductionPreconditionRules']) assert.ok(!exported.includes(name), name);
  assert.ok(!/reference-probe/.test(read('index.ts')));
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(SRC, 'index.ts'))).digest('hex'), '0a0bcd7839d53fa331572443f6314f479710ded00a02d42633e42079459d896b');
});

test('static: the harness never issues, signs or changes an Authorization, never opens a registry or a permit itself, and calls the execution once with no retry', () => {
  const h = codeOnly(read('reference-probe-execution-harness.ts'));
  for (const token of ['sign(', 'generateKeyPair', 'createPrivateKey', 'privateKey', 'signatureBase64', 'TRUSTED_REFERENCE_PROBE_KEYS', 'issueReferenceProbeRunPermit', 'evaluateReferenceProbeGate',
    'recordReferenceProbePermit', 'consumeReferenceProbeRunPermit', 'bindReferenceProbePermit', 'PrivateRunRegistry', 'beginRun', 'openRegistry', 'runReferenceProbeCore', 'ForTests', 'retry', 'while ('])
    assert.ok(!h.includes(token), token);
  assert.equal(h.split('p.execute(').length - 1, 1, 'one execution call site');
  const core = h.slice(h.indexOf('export async function runReferenceProbeHarnessCore('), h.indexOf('export function executeReferenceProbeHarness('));
  const exec = core.indexOf('await p.execute(run)');
  // Every preflight step returns before the execution; nothing that reads an artifact comes before it. HD-0036-B1: the
  // six steps after the precondition are the shared Production Preflight's (one call, its records copied, a refusal
  // returns); their order is pinned in that module.
  for (const s of ["step('HARNESS_PORTS'", "step('PRODUCTION_PRECONDITION'", 'evaluateReferenceProbePreflight(origin, request?.run, request?.evidenceRoot, p);',
    "if (!shared.ok) return done('PREFLIGHT_REFUSED');"])
    assert.ok(core.indexOf(s) > 0 && core.indexOf(s) < exec, s);
  const pf = codeOnly(read('reference-probe-production-preflight.ts'));
  const order = ["pass('POLICY');", "current = 'AUTHORIZATION_SCOPE';", "pass('AUTHORIZATION_SCOPE');", "current = 'ROOTS';", "pass('ROOTS');", "current = 'RUNTIME_ARCHIVE';", "pass('RUNTIME_ARCHIVE');",
    "current = 'TRUST_ANCHOR';", "pass('TRUST_ANCHOR');", "current = 'WATCHDOG';", "pass('WATCHDOG');"].map((x) => pf.indexOf(x));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1]!)), String(order));
  for (const s of ['p.artifact(', 'p.environment', 'p.commandsAfterSeal', 'p.timing', 'buildReferenceProbeEvidenceManifest(', 'auditReferenceProbeEvidence(']) assert.ok(core.indexOf(s) > exec, s);
  assert.ok(core.indexOf("if (origin === 'PRODUCTION') {") < core.indexOf('evaluateReferenceProbePreflight('), 'the production precondition comes first');
  // The production entry and its fixed ports.
  assert.ok(h.includes('export function executeReferenceProbeHarness(request: ReferenceProbeHarnessRequest): Promise<ReferenceProbeHarnessResult> {\n  return runReferenceProbeHarnessCore(request, PRODUCTION_HARNESS_PORTS);\n}'));
  const prod = h.slice(h.indexOf('const PRODUCTION_HARNESS_PORTS'), h.indexOf('function originOf'));
  for (const line of ['execute: (request: ReferenceProbeRunRequest) => executeReferenceProbe(request),', 'precondition: () => referenceProbeProductionPreconditionRules(),', 'configFacts: undefined,',
    'policy: () => undefined,', 'syntheticArchiveSha256: undefined,', 'anchors: () => [],', 'watchdog: undefined,', 'environment: () => undefined,']) assert.ok(prod.includes(line), line);
  assert.equal((h.match(/return 'PRODUCTION';/g) ?? []).length, 1);
  assert.ok(h.includes("if (ports === PRODUCTION_HARNESS_PORTS) return 'PRODUCTION';"));
  assert.ok(!/export\s+const\s+PRODUCTION_HARNESS_PORTS/.test(h));
  // HD-0036-B1: the archive check moved to the shared Preflight; production there always checks NODE_RUNTIME_PIN.
  assert.ok(h.includes("const pin = ") === false && !h.includes('NODE_RUNTIME_PIN,') && pf.includes("const pin = ") === false && pf.includes("pin: NODE_RUNTIME_PIN,"), 'production always checks NODE_RUNTIME_PIN');
  assert.ok(h.includes("evidenceClass: origin === 'TEST' ? 'SYNTHETIC_PIPELINE' : 'PRODUCTION_CANDIDATE',"));
  // TEST ports are issued only by the TEST support file.
  assert.deepEqual(callSites('issueTestReferenceProbeHarnessPorts'), { 'reference-probe-execution-harness.ts': 1, 'testing/reference-probe-readiness-for-tests.ts': 1 });
  assert.deepEqual(callSites('referenceProbeProductionPreconditionRules'), { 'reference-probe-execution-harness.ts': 1, 'reference-probe-orchestrator.ts': 1 });
  assert.deepEqual(callSites('executeReferenceProbeHarness'), { 'reference-probe-execution-harness.ts': 1 });
});

test('static: recovery and watchdog decide only: no signal, kill, VM command, lock break, recovery record, close or file operation', () => {
  for (const m of ['reference-probe-recovery.ts', 'reference-probe-watchdog.ts']) {
    const c = codeOnly(read(m));
    for (const token of ['kill(', '.kill', 'breakStale', 'recordRecovery', 'recoverRunAsync', 'openRunForRecovery', 'closeRun', 'deleteTrialVm', 'createTrialVm', 'rmSync', 'unlink', 'release(',
      'PrivateRunRegistry', 'sealWrites', 'buildLimaCommand', 'AsyncRealLimaTransport', '.run('])
      assert.ok(!c.includes(token), `${m}: ${token}`);
  }
  const r = read('reference-probe-recovery.ts');
  assert.ok(r.includes('export const TRUSTED_REAL_OS_OBSERVATION_AVAILABLE = false as const;'));
  assert.ok(r.includes("effectiveRoute: classification === 'AUTO_RECOVERABLE' && trusted ? 'OPERATOR_RECOVERY_ELIGIBLE' as const : 'HUMAN_GATE' as const,"));
  assert.ok(r.includes("actionsPerformed: 'NONE' as const,") && r.includes("lockRelease: 'OPERATOR_ONLY' as const,"));
  const w = read('reference-probe-watchdog.ts');
  assert.ok(w.includes('executed: false as const') && w.includes("osBinding: 'NOT_BOUND' as const") && w.includes("stopGuarantee: 'NOT_PROVEN' as const"));
});

// Defence in depth that no dynamic input reaches alone: an exact Ed25519 SPKI prefix already implies the Ed25519 key
// type, so the key-type check after the structural check cannot fail by itself. Pinned here.
test('static: the trust anchor check keeps both the structural Ed25519 SPKI check and the key-type check', () => {
  const a = read('reference-probe-trust-anchor.ts');
  assert.equal(a.split("    else if (der.length !== 44 || !startsWith(der, ED25519_SPKI_PREFIX)) rules.push('public_key_not_ed25519_spki');\n").length - 1, 1);
  assert.equal(a.split("      if (type !== 'ed25519') rules.push('public_key_not_ed25519_spki');\n").length - 1, 1);
  assert.ok(!/TRUSTED_REFERENCE_PROBE_KEYS/.test(codeOnly(a)), 'the check never names the trusted key list');
});

test('static: evidence is never Measured, never authenticated by its digest, and the Human Final Review is never completed', () => {
  const m = codeOnly(read('reference-probe-evidence-manifest.ts'));
  assert.ok(m.includes("export const EVIDENCE_CLASSES = Object.freeze(['SYNTHETIC_PIPELINE', 'PRODUCTION_CANDIDATE'] as const);"));
  assert.ok(m.includes('productMeasuredEvidence: false as const,') && m.includes("humanFinalReview: 'PENDING' as const,"));
  assert.ok(!/'MEASURED'|'COMPLETED'|'APPROVED'|'VERIFIED'/.test(m));
  const a = codeOnly(read('reference-probe-evidence-audit.ts'));
  assert.ok(a.includes("measured: false as const, productionAuthenticity: 'NOT_PROVEN' as const, realOsProof: 'NOT_PROVEN' as const,"));
  assert.ok(a.includes("humanFinalReview: 'PENDING' as const, executionPermission: 'NOT_GRANTED' as const,"));
  assert.ok(!/humanFinalReview: '(COMPLETED|APPROVED|DONE)'/.test(a));
  for (const f of NEW) assert.ok(!/(_ENABLED|_ACCEPTED|_AUTHORIZED|_GRANTED|_AVAILABLE)\s*=\s*true/.test(read(f)), f);
  const h = read('reference-probe-execution-harness.ts');
  assert.ok(h.includes('export const REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED = false as const;'));
  for (const s of SOURCES) for (const name of ['REFERENCE_PROBE_HARNESS_EXECUTION_GRANTED', 'TRUSTED_REAL_OS_OBSERVATION_AVAILABLE'])
    assert.ok(!new RegExp(`\\b${name}\\s*=[^=]`).test(codeOnly(s.text).replace(`export const ${name} = false as const;`, '')), `${s.rel}: ${name}`);
});

// HD-0036-A: defence in depth that no dynamic input reaches alone. Every collection failure that leaves a manifest also
// leaves an audit NOT_PROVEN (an UNREADABLE artifact, an unobserved fence), so the extra conditions of the evidence
// verdict cannot fail by themselves (mutation M14). Pinned here; "static:" is not dynamic evidence.
test('static: the harness evidence verdict needs a complete collection, no code, a manifest, an audit, no degraded record and an issued result', () => {
  const h = codeOnly(read('reference-probe-execution-harness.ts'));
  assert.equal(h.split("  if (result.evidenceStatus !== 'COMPLETE' || !Array.isArray(codes) || codes.length > 0 || result.manifest === undefined || audit === undefined || result.degradedEvidence !== undefined)\n").length - 1, 1);
  assert.equal(h.split("  if (!isRecord(result) || !ISSUED_RESULTS.has(result)) return 'NOT_PROVEN';\n").length - 1, 1);
  assert.ok(h.includes("evidenceStatus: unique.length === 0 ? 'COMPLETE' : 'COLLECTION_ERROR',"));
});

test('static: the only HD-0034 change of the orchestrator is the read-only precondition export, and the only HD-0036-B1 changes are the five Preflight additions (removing them gives back the baseline bytes)', () => {
  const o = read('reference-probe-orchestrator.ts');
  const block = `// HD-0034 (WP-D Unified Readiness): the production precondition of the production wiring, as data only, for the
// readiness harness's Automated Preflight. The same rules executeReferenceProbe refuses on; reading them grants and
// starts nothing (no registry, ledger, staging, file, clock or observation).
export function referenceProbeProductionPreconditionRules(): readonly string[] {
  return productionPreconditionRules(PRODUCTION_CAPABILITIES);
}

`;
  assert.equal(o.split(block).length - 1, 1);
  // HD-0036-B1: the five additions of the shared Production Preflight (each removable as a whole; nothing else changed).
  const b1 = [
    "// HD-0036-B1: the one shared Preflight (the same function as the execution harness's), for the production path only.\nimport { evaluateReferenceProbePreflight } from './reference-probe-production-preflight.ts';\n",
    "\n  // HD-0036-B1: the shared Preflight of the production path (after PRODUCTION_PRECONDITION, before everything else).\n  | 'PRODUCTION_PREFLIGHT'",
    "  // HD-0036-B1: the facts port of the shared Preflight on the production path. PRODUCTION: none in this scope (refused);\n  // TEST: not used (the TEST path has no production preflight).\n  readonly preflightFacts?: unknown;\n",
    "  // HD-0036-B1: no production facts port is bound (the shared Preflight refuses).\n  preflightFacts: undefined,\n",
    "    // HD-0036-B1: the shared Preflight, after the unchanged precondition and before any registry, ledger, staging, file,\n    // clock or observation. The production evidence root is not part of a run request: absent here, the Preflight refuses.\n    const preflight = evaluateReferenceProbePreflight('PRODUCTION', request, undefined, caps.preflightFacts);\n    if (!preflight.ok) return refused('PRODUCTION_PREFLIGHT', preflight.rules);\n",
  ];
  for (const x of b1) assert.equal(o.split(x).length - 1, 1, x.slice(0, 60));
  const baseline = b1.reduce((t, x) => t.replace(x, ''), o.replace(block, ''));
  assert.equal(createHash('sha256').update(baseline).digest('hex'), '7ff9e6c6a3991240a0946e4605deb4b57240c3f781a103f2488c8a7e2267e4bf', 'baseline a79bbbb bytes');
});

test('static: the execution switches, the trust anchors, the guest flags and the production wiring stay as they are', () => {
  const lines: [string, string][] = [
    ['packages/runner-controller/guest-agent/main.ts', 'export const AGENT_EXECUTION_ENABLED = false;'],
    ['packages/runner-controller/guest-agent/main.ts', 'export const REFERENCE_PROBE_REQUESTS_ACCEPTED = false;'],
    ['packages/runner-controller/src/execution-gate.ts', 'export const REAL_EXECUTION_ENABLED = false as const;'],
    ['packages/runner-controller/src/reference-probe-authorization.ts', 'export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['packages/runner-controller/src/reference-probe-permit.ts', 'export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['packages/runner-controller/src/reference-probe-staging-writer.ts', 'export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['packages/runner-controller/src/private-ledger-store.ts', 'export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;'],
    ['packages/runner-controller/src/lima-backend.ts', 'export const LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false as const;'],
    ['packages/runner-controller/src/vm-config-writer.ts', 'export const PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false as const;'],
    ['packages/runner-controller/src/reference-probe-authorization-v2.ts', 'export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'],
    ['packages/runner-controller/src/human-authorization.ts', 'export const TRUSTED_HUMAN_AUTHORIZATION_KEYS: readonly TrustAnchor[] = Object.freeze([]);'],
    ['packages/runner-controller/src/reference-probe-orchestrator.ts', '  readClock: () => undefined,'],
    ['packages/runner-controller/src/reference-probe-orchestrator.ts', '  timer: undefined,'],
    ['packages/runner-controller/src/reference-probe-orchestrator.ts', 'const NO_APPROVED_ADAPTER = Object.freeze({}) as unknown as AsyncProcessAdapter;'],
  ];
  for (const [f, line] of lines) assert.ok(fs.readFileSync(path.join(REPO, f), 'utf8').includes(line), `${f}: ${line}`);
  assert.equal(runner.REAL_EXECUTION_ENABLED, false);
});

// HD-0036-B2-P2 P2B: a TEST syscall table that hands in a node:fs function itself is refused. The functions are passed as
// references and never called; no file is touched. HD-0036-B2-P2-A1 (P2): this is an identity check only; a callback that
// wraps a node:fs function is bound (shown below, never called): that a TEST table has no side effect is NOT_PROVEN.
import { createEvidenceStorePortV31 } from '../src/reference-probe-evidence-fs-binding.ts';
test('B2-P2 fs binding: the identity check refuses a TEST table that hands in a node:fs function itself; a wrapping callback passes it (NOT_PROVEN, never called)', () => {
  const fake = { lstat: () => { throw new Error('x'); }, realpath: () => '', open: () => 3, fstat: () => { throw new Error('x'); }, write: () => 0, fsync: () => undefined, close: () => undefined,
    read: () => 0, euid: () => 501, flags: { O_RDONLY: 0, O_WRONLY: 1, O_CREAT: 2, O_EXCL: 4, O_NOFOLLOW: 8, O_DIRECTORY: 16 } };
  assert.equal(createEvidenceStorePortV31('TEST', fake).status, 'BOUND');
  for (const [k, real] of [['open', fs.openSync], ['write', fs.writeSync], ['close', fs.closeSync], ['lstat', fs.lstatSync], ['realpath', fs.realpathSync], ['fsync', fs.fsyncSync], ['read', fs.readSync], ['fstat', fs.fstatSync]] as const) {
    const b = createEvidenceStorePortV31('TEST', { ...fake, [k]: real });
    assert.equal(b.status, 'REFUSED', k); assert.deepEqual([...(b as { readonly rules: readonly string[] }).rules], ['real_fs_function_in_test_syscalls'], k);
  }
  // A wrapper around the real function passes the identity check. It is bound and never called here (no port operation).
  const wrapped = createEvidenceStorePortV31('TEST', { ...fake, open: (p: string, f: number, m: number) => fs.openSync(p, f, m) });
  assert.equal(wrapped.status, 'BOUND'); assert.equal((wrapped as { sideEffects: string }).sideEffects, 'NOT_PROVEN');
});

test('static: HD-0036-B2-P2 P2C the run facts are taken from the envelope (auth.), never from the caller request (r.)', () => {
  assert.ok(read('reference-probe-production-facts-adapter.ts').includes("    run: { ...meta('AUTHORIZATION_ENVELOPE', 'PREFLIGHT'), runId: auth.probeRunId, nonceDigest: auth.nonceDigest, vmName: auth.executionVmName, signature: 'NOT_VERIFIED_HERE' },"));
});

test('static: HD-0036-B2-P2-A1 P1-2 the registration checks both the append record and the receipt against the expected root and key, and an append is persisted only when its receipt names its location (defence in depth)', () => {
  const w = read('reference-probe-lifecycle-writer.ts');
  for (const line of ["  if (rec.lifecycleRoot !== root || ap.receipt!.rootDigest !== rootDigestOf(root)) rules.push('watch_started_root_not_expected');",
    "  if (rec.key !== key || ap.receipt!.key !== key) rules.push('watch_started_key_not_expected');",
    "  const located = store.receipt !== undefined && store.receipt.rootDigest === rootDigestOf(r.lifecycleRoot as string) && store.receipt.key === file.name;",
    "  if (store.state === 'RECEIPTED' && evidenceStoreReceiptV31Matches(store.receipt, bytes) && located) return done('PERSISTED_PER_PORT', [], ev, store, record);"])
    assert.ok(w.includes(line), line);
});
