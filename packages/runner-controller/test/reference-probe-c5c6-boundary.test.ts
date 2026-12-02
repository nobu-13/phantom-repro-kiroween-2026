// HD-0031 WP-C C5 + C6: static boundary of the Gate / Permit / Admission / Orchestrator / Staging modules. This test only
// reads source files; it writes nothing and starts nothing.
//   - each new module imports exactly the reviewed modules; only the staging writer does file I/O (node:fs);
//   - the reviewed call sites of every issuer and consumer, counted per file: the permit is recorded only by the gate, the
//     production chain rule is called at exactly the three production chain sites with the switch, TEST capabilities are
//     issued only from src/testing/reference-probe-orchestrator-for-tests.ts;
//   - the orchestrator core names no TEST issuer; its production wiring has no clock, no approved adapter, no writer;
//   - the switches are literal false; the package entry exports none of the new modules;
//   - controller.ts, transport-authority.ts, transport-authority-view.ts, reference-probe-guest.ts and index.ts are left
//     unchanged by HD-0031 (their bytes are pinned below).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as runner from '../src/index.ts';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(PKG, 'src');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const codeOnly = (text: string) => text.split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/ .*$/, '')).join('\n');
const specifiers = (text: string) => [...new Set([...text.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] as string))].sort();
const all = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
const SOURCES = all(SRC).map((f) => ({ rel: path.relative(SRC, f).split(path.sep).join('/'), code: codeOnly(fs.readFileSync(f, 'utf8')) }));
const callSites = (name: string) => Object.fromEntries(SOURCES.map((s) => [s.rel, s.code.split(`${name}(`).length - 1] as const).filter(([, n]) => n > 0));

const IMPORTS: Record<string, readonly string[]> = {
  'reference-probe-admission.ts': ['./admission.ts', './canonical-digest.ts', './controller-core.ts', './numeric.ts', './policy.ts', './reasons.ts', './reference-probe-execution-binding.ts',
    './reference-probe-plan.ts', '@phantom-repro/verifier-core'],
  'reference-probe-gate.ts': ['./canonical-digest.ts', './reference-probe-admission.ts', './reference-probe-authorization-v2.ts', './reference-probe-authorization.ts', './reference-probe-execution-binding.ts',
    './reference-probe-integrity-observation.ts', './reference-probe-permit.ts', './run-registry.ts', 'node:crypto'],
  'reference-probe-permit.ts': ['./canonical-digest.ts'],
  'reference-probe-orchestrator.ts': ['./async-process-supervisor.ts', './async-process-transport.ts', './canonical-digest.ts', './controller-core.ts', './ledger-store.ts', './lima-backend.ts', './lima-command.ts',
    './lima-host-checks.ts', './private-ledger-store.ts', './reference-probe-admission.ts', './reference-probe-execution-binding.ts', './reference-probe-gate.ts', './reference-probe-guest.ts',
    './reference-probe-integrity-observation.ts', './reference-probe-permit.ts', './reference-probe-staging-writer.ts', './run-registry.ts', './runtime-pin.ts', './stepped-guest-agent.ts', './transfer-scope.ts',
    // HD-0036-B1-A1: the shared Production Preflight (one import, nothing else).
    './reference-probe-production-preflight.ts'],
  // HD-0032: the writer reads the issued permit's facts (origin, run id, staging trial id).
  'reference-probe-staging-writer.ts': ['./reference-probe-permit.ts', 'node:fs', 'node:os', 'node:path'],
  'testing/reference-probe-orchestrator-for-tests.ts': ['../async-process-supervisor.ts', '../async-process-transport.ts', '../controller-core.ts', '../lima-backend.ts', '../lima-command.ts',
    '../lima-host-checks.ts', '../reference-probe-admission.ts', '../reference-probe-gate.ts', '../reference-probe-guest.ts', '../reference-probe-orchestrator.ts', '../reference-probe-permit.ts',
    '../run-registry.ts', '../runtime-pin.ts', '../transport-authority.ts', './stepped-guest-for-tests.ts', './transfer-scope-for-tests.ts'],
};

test('each C5 / C6 module imports exactly the reviewed modules; no process, network or child module; only the staging writer touches files', () => {
  for (const [m, expected] of Object.entries(IMPORTS)) assert.deepEqual(specifiers(read(m)), [...expected].sort(), m);
  for (const m of Object.keys(IMPORTS)) {
    const s = specifiers(read(m));
    for (const bad of ['node:child_process', 'node:net', 'node:http', 'node:https', 'node:dgram', 'node:worker_threads', 'node:vm']) assert.ok(!s.includes(bad), `${m}: ${bad}`);
    if (m !== 'reference-probe-staging-writer.ts') assert.ok(!s.includes('node:fs') && !s.includes('node:fs/promises'), m);
    assert.ok(!/\bimport\s*\(|\brequire\s*\(/.test(codeOnly(read(m))), `${m}: dynamic import`);
  }
});

test('who imports the new modules: only the reviewed modules; the package entry exports none of them', () => {
  const users = (m: string) => SOURCES.filter((s) => s.rel !== m && specifiers(fs.readFileSync(path.join(SRC, s.rel), 'utf8')).some((x) => path.posix.join(path.posix.dirname(s.rel), x) === m)).map((s) => s.rel).sort();
  assert.deepEqual(users('reference-probe-admission.ts'), ['reference-probe-gate.ts', 'reference-probe-orchestrator.ts', 'testing/reference-probe-orchestrator-for-tests.ts']);
  assert.deepEqual(users('reference-probe-gate.ts'), ['reference-probe-orchestrator.ts', 'testing/reference-probe-orchestrator-for-tests.ts']);
  assert.deepEqual(users('reference-probe-permit.ts'), ['async-process-transport.ts', 'reference-probe-gate.ts', 'reference-probe-orchestrator.ts', 'reference-probe-staging-writer.ts',
    'stepped-guest-agent.ts', 'testing/reference-probe-orchestrator-for-tests.ts', 'transfer-scope.ts']);
  // HD-0034: plus the WP-D readiness harness (its production entry calls executeReferenceProbe; new module name only).
  assert.deepEqual(users('reference-probe-orchestrator.ts'), ['reference-probe-execution-harness.ts', 'testing/reference-probe-orchestrator-for-tests.ts']);
  assert.deepEqual(users('reference-probe-staging-writer.ts'), ['reference-probe-orchestrator.ts']);
  assert.deepEqual(users('testing/reference-probe-orchestrator-for-tests.ts'), []);
  const exported = Object.keys(runner);
  for (const name of ['executeReferenceProbe', 'runReferenceProbeCore', 'evaluateReferenceProbeGate', 'issueReferenceProbeRunPermit', 'recordReferenceProbePermit', 'decideReferenceProbeAdmission',
    'ReferenceProbeStagingWriter', 'ProbeSlotGuardBackend', 'startProbeRunAsync', 'runProbeControllerAsync', 'issueProductionTransferScope', 'issueProductionSteppedGuest']) assert.ok(!exported.includes(name), name);
});

test('the reviewed call sites of every issuer and consumer, counted per file (the definition included)', () => {
  const expect: Record<string, Record<string, number>> = {
    recordReferenceProbePermit: { 'reference-probe-gate.ts': 1, 'reference-probe-permit.ts': 1 },
    referenceProbeProductionChainRule: { 'async-process-transport.ts': 1, 'reference-probe-permit.ts': 1, 'stepped-guest-agent.ts': 1, 'transfer-scope.ts': 1 },
    issueTestReferenceProbeGateCapabilities: { 'reference-probe-gate.ts': 1, 'testing/reference-probe-orchestrator-for-tests.ts': 1 },
    issueTestReferenceProbeOrchestratorCapabilities: { 'reference-probe-orchestrator.ts': 1, 'testing/reference-probe-orchestrator-for-tests.ts': 1 },
    runReferenceProbeCore: { 'reference-probe-orchestrator.ts': 2, 'testing/reference-probe-orchestrator-for-tests.ts': 1 },
    evaluateReferenceProbeGate: { 'reference-probe-gate.ts': 1, 'reference-probe-orchestrator.ts': 1 },
    issueReferenceProbeRunPermit: { 'reference-probe-gate.ts': 1, 'reference-probe-orchestrator.ts': 1 },
    runProbeControllerAsync: { 'controller-core.ts': 1, 'reference-probe-orchestrator.ts': 1, 'testing/reference-probe-orchestrator-for-tests.ts': 1 },
    fromReferenceProbePermit: { 'async-process-transport.ts': 1, 'reference-probe-orchestrator.ts': 1 },
    issueProductionTransferScope: { 'reference-probe-orchestrator.ts': 1, 'transfer-scope.ts': 1 },
    issueProductionSteppedGuest: { 'reference-probe-orchestrator.ts': 1, 'stepped-guest-agent.ts': 1 },
    'ReferenceProbeStagingWriter.open': { 'reference-probe-orchestrator.ts': 1 },
    // HD-0032: the second orchestrator site is the hard deadline, which spends a permit the Controller has not consumed.
    consumeReferenceProbeRunPermit: { 'reference-probe-orchestrator.ts': 2, 'reference-probe-permit.ts': 1, 'testing/reference-probe-orchestrator-for-tests.ts': 1 },
    bindReferenceProbePermit: { 'async-process-transport.ts': 1, 'reference-probe-orchestrator.ts': 1, 'reference-probe-permit.ts': 1, 'stepped-guest-agent.ts': 1, 'transfer-scope.ts': 1 },
  };
  for (const [name, sites] of Object.entries(expect)) assert.deepEqual(callSites(name), sites, name);
  // The three production chain sites pass the switch itself, never a literal.
  for (const f of ['async-process-transport.ts', 'stepped-guest-agent.ts', 'transfer-scope.ts'])
    assert.ok(codeOnly(read(f)).includes('referenceProbeProductionChainRule({ enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, permit'), f);
});

test('the orchestrator core names no TEST issuer; its production wiring has no trusted clock, no approved adapter, no config writer and no host checks', () => {
  const core = codeOnly(read('reference-probe-orchestrator.ts'));
  for (const token of ['ForTests', 'withTestAdapter', 'issueTransferScope(', 'issueSteppedGuest(', 'createReferenceProbeGuestWithSyntheticRuntimeArchive', "'./testing/", 'recordTestProcessAdapter',
    'issueTestReferenceProbeGateCapabilities']) assert.ok(!core.includes(token), token);
  const prod = core.slice(core.indexOf('const PRODUCTION_CAPABILITIES'), core.indexOf('function originOf'));
  assert.ok(prod.length > 0);
  for (const line of ['gate: productionReferenceProbeGateCapabilities(),', 'readClock: () => undefined,', 'AsyncRealLimaTransport.fromReferenceProbePermit(NO_APPROVED_ADAPTER, context, permit)',
    'issueProductionTransferScope(input, permit)', 'issueProductionSteppedGuest(scope, impl, permit)', 'configWriter: undefined,', 'hostChecks: undefined,', 'startProbeRunAsync(input, env)', 'checkpoint: () => undefined,'])
    assert.ok(prod.includes(line), line);
  assert.ok(core.includes('export function executeReferenceProbe(request: ReferenceProbeRunRequest): Promise<ReferenceProbeRunReport> {\n  return runReferenceProbeCore(request, PRODUCTION_CAPABILITIES);\n}'));
});

test('the switches are literal false and are not reassigned', () => {
  const flags: [string, string][] = [
    ['reference-probe-permit.ts', 'export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;'],
    ['reference-probe-staging-writer.ts', 'export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;'],
    ['reference-probe-authorization.ts', 'export const REFERENCE_PROBE_OPERATION_ENABLED = false as const;'],
    ['execution-gate.ts', 'export const REAL_EXECUTION_ENABLED = false as const;'],
  ];
  for (const [f, line] of flags) assert.ok(read(f).includes(line), `${f}: ${line}`);
  for (const s of SOURCES) for (const name of ['REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED', 'PRODUCTION_STAGING_WRITE_AUTHORIZED', 'REFERENCE_PROBE_OPERATION_ENABLED'])
    assert.ok(!new RegExp(`\\b${name}\\s*=[^=]`).test(s.code.replace(`export const ${name} = false as const;`, '')), `${s.rel}: ${name}`);
});

test('the staging writer: exclusive no-follow create, owner-only modes, the origin gate (HD-0032) before anything else', () => {
  const w = codeOnly(read('reference-probe-staging-writer.ts'));
  assert.ok(w.includes('fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW'));
  // The origin decides, never the name alone: TEST only for a test root, PRODUCTION only while authorized and never a test root.
  assert.ok(w.includes("if (origin === 'TEST') return hasTestRootName(root) ? undefined : 'test_origin_requires_test_root';"));
  assert.ok(w.includes("if (!PRODUCTION_STAGING_WRITE_AUTHORIZED) return 'production_staging_write_not_authorized';\n    return hasTestRootName(root) ? 'test_root_in_production' : undefined;"));
  assert.ok(w.includes("return 'staging_origin_invalid';"));
  const check = w.slice(w.indexOf('function checkRoot('), w.indexOf('\n}\n', w.indexOf('function checkRoot(')));
  assert.ok(check.indexOf('originRule(root, origin)') > 0 && check.indexOf('originRule(root, origin)') < check.indexOf('fs.realpathSync(root)') && check.indexOf('fs.realpathSync(root)') < check.indexOf('checkDir(root);'));
  assert.ok(w.includes("if (facts === undefined || facts.state !== 'ISSUED') throw new ReferenceProbeStagingRefused('staging_permit_required');"));
  assert.ok(w.includes('const r = checkRoot(root, facts.origin);'));
  for (const bad of ['writeFileSync', 'appendFileSync', 'copyFileSync', 'renameSync', 'symlinkSync', 'linkSync', 'force: true', 'process.env', 'homedir']) assert.ok(!w.includes(bad), bad);
});

test('HD-0031 left the pinned Controller, transport authority, guest and package entry files byte-identical', () => {
  const pinned: Record<string, string> = {
    'controller.ts': 'eed3298fa895766b3c129f63564be2c971802dd404ffd8cb20b7af6ac4e03f7b',
    'transport-authority.ts': '1ad1ca9da1a1bb775ecaf2c4ef61d2d66a24d24cc0030ec575ce97d9dd8e28d8',
    'transport-authority-view.ts': '1371af821cd944492136da7a0b7b9d19f44fc7987a788802a91edd109cb517cd',
    'reference-probe-guest.ts': 'ef9f928ec55c864c8c19f5b7c6dc76cdd177c1338bc121c7720985a0ae7c195f',
    'index.ts': '0a0bcd7839d53fa331572443f6314f479710ded00a02d42633e42079459d896b',
  };
  for (const [f, sha] of Object.entries(pinned)) assert.equal(createHash('sha256').update(fs.readFileSync(path.join(SRC, f))).digest('hex'), sha, f);
});

// Defence in depth: guards that no issued input reaches today, because an earlier check refuses first (the Execution
// Binding refuses probeRunId == draftRunId; Authorization v2 binds HEAD, eim-v2, the guest Agent and the archive pin; the
// contract digest is bound to the plan; lstat refuses a link before realpath matters) or because the switch is false (no
// PRODUCTION scope, gate or permit exists). A dynamic test cannot fail when one is removed, so they are pinned here.
test('defence-in-depth guards that no issued input reaches today are present', () => {
  const pins: [string, string][] = [
    ['reference-probe-gate.ts', "  if (id.probeRunId === d.draftRunId) return no(['probe_run_id_equals_draft_run_id']);\n"],
    ['reference-probe-gate.ts', "(ob.runtimeArchive.status === 'OBSERVED' ? ob.runtimeArchive.sha256 : '') !== d.observed.runtimeArchiveSha256) return no(['observed_bytes_changed_before_permit']);"],
    ['reference-probe-gate.ts', "if (ob.headSha !== d.observed.headSha || ob.integrityManifestDigest !== d.observed.integrityManifestDigest || ob.guestAgent.guestAgentDigest !== d.observed.guestAgentDigest ||"],
    ['reference-probe-admission.ts', "if (totalTrials !== REFERENCE_PROBE_CONTRACT_TRIALS) { rules.add('contract_trials_not_48'); reasons.add('ARTIFACT_VALIDATION_FAILED'); }"],
    ['reference-probe-orchestrator.ts', "  if (decision.origin !== origin) { registry.close(); return refused('GATE', ['gate_origin_mismatch']); }\n"],
    ['reference-probe-orchestrator.ts', "  if (!begun.ok) { registry.close(); return refused('RUN_REGISTRATION', begun.rules); }\n"],
    ['reference-probe-staging-writer.ts', "  if (st.isSymbolicLink()) throw new ReferenceProbeStagingRefused('staging_path_has_link');\n"],
    ['reference-probe-staging-writer.ts', "  if (real !== root) throw new ReferenceProbeStagingRefused('staging_path_has_link');\n"],
    ['stepped-guest-agent.ts', "  if (transferScopeOrigin(scope) !== origin) return Object.freeze({ ok: false as const, rule: 'scope_origin_mismatch' });\n"],
    ['stepped-guest-agent.ts', "  const scopeFact = transferScopeOrigin(scope) !== 'PRODUCTION' ? 'production_scope_required'"],
  ];
  for (const [f, line] of pins) assert.equal(read(f).split(line).length - 1, 1, `${f}: ${line.trim()}`);
});
