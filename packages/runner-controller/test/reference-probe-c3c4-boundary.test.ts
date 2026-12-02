// HD-0030 WP-C C3 + C4: static boundary of the five new modules. This test only reads source files; it writes nothing
// and starts nothing.
//   - their runtime imports are node:crypto and relative product modules only; they never reach the C2 scope or stepped
//     guest module, the backend, a transport, the Controller, a Run Permit, a Gate, an orchestrator, a ledger / registry,
//     the guest Agent sources or src/testing/; only the Integrity Observation reads files (through code-integrity.ts);
//   - no other product module and not the package entry imports them, except the reviewed edges between them;
//   - there is no production issuer: the guest implementation is issued only through the existing TEST issuer, and the
//     synthetic-archive variant is called by no product module; no trust anchor, no enable switch;
//   - nothing of them reaches the Verifier, a RunRecord or measured evidence.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as exec from '../src/candidate-executor.ts';
import * as runner from '../src/index.ts';
import * as authV2 from '../src/reference-probe-authorization-v2.ts';
import * as execution from '../src/reference-probe-execution-binding.ts';
import * as guest from '../src/reference-probe-guest.ts';
import * as observation from '../src/reference-probe-integrity-observation.ts';
import * as request from '../src/reference-probe-request.ts';
import * as scope from '../src/transfer-scope.ts';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(PKG, '../..');
const SRC = path.join(PKG, 'src');
const MODULES = ['reference-probe-request.ts', 'reference-probe-guest.ts', 'reference-probe-execution-binding.ts', 'reference-probe-integrity-observation.ts', 'reference-probe-authorization-v2.ts'] as const;
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const codeOnly = (text: string) => text.split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/ .*$/, '')).join('\n');
function runtimeSpecifiers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(?:import|export)(?!\s+type\b)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)) out.push(m[1] as string);
  for (const m of text.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) out.push(m[1] as string);
  for (const m of text.matchAll(/\bimport\s*\(/g)) out.push(`dynamic@${m.index}`);
  for (const m of text.matchAll(/\brequire\s*\(/g)) out.push(`require@${m.index}`);
  return out;
}
const allSpecifiers = (text: string) => [...text.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] as string);
const all = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

// Every import of each new module, type imports included, exactly.
const IMPORTS: Record<(typeof MODULES)[number], readonly string[]> = {
  'reference-probe-request.ts': ['node:crypto', './canonical-digest.ts', './candidate-extractors.ts', './candidate-guest-agent.ts', './candidate-invocation.ts', './candidate-runtime-bundle.ts',
    './reference-probe-binding.ts', './reference-probe-plan.ts'],
  'reference-probe-execution-binding.ts': ['node:crypto', './canonical-digest.ts', './candidate-lima-transfer.ts', './candidate-runtime-bundle.ts', './code-integrity.ts', './lima-command.ts',
    './reference-probe-binding.ts', './reference-probe-plan.ts', './reference-probe-request.ts'],
  'reference-probe-integrity-observation.ts': ['node:crypto', './code-integrity.ts', './runtime-pin.ts'],
  'reference-probe-guest.ts': ['node:crypto', './candidate-guest-agent.ts', './candidate-lima-transfer.ts', './code-integrity.ts', './reference-probe-execution-binding.ts', './reference-probe-request.ts'],
  'reference-probe-authorization-v2.ts': ['node:crypto', './canonical-digest.ts', './host-clock.ts', './reference-probe-authorization.ts', './reference-probe-binding.ts',
    './reference-probe-execution-binding.ts', './reference-probe-integrity-observation.ts', './reference-probe-plan.ts'],
};
const FORBIDDEN = ['transfer-scope.ts', 'stepped-guest-agent.ts', 'lima-backend.ts', 'async-process-transport.ts', 'process-transport.ts', 'async-process-supervisor.ts', 'process-supervisor.ts',
  'controller.ts', 'controller-core.ts', 'run-permit.ts', 'execution-gate.ts', 'execution-orchestrator.ts', 'async-execution-orchestrator.ts', 'candidate-executor.ts', 'candidate-run-orchestrator.ts',
  'candidate-run-record.ts', 'measured-evidence.ts', 'human-authorization.ts', 'run-registry.ts', 'ledger-store.ts', 'private-ledger-store.ts', 'ownership-journal.ts', 'os-process-binding.ts',
  'vm-config-writer.ts', 'smoke-one-vm.ts', 'run-session.ts', 'runtime-validation-entry.ts', 'runtime-validation-rv-transport.ts', 'index.ts', 'case-intake.ts', 'four-cell-plan.ts'];

test('the new modules import exactly the reviewed modules; nothing reaches the C2 scope, stepped guest, backend, transport, Controller, Permit, Gate, ledger, guest sources or src/testing', () => {
  for (const m of MODULES) {
    const text = read(m);
    assert.deepEqual([...new Set(allSpecifiers(text))].sort(), [...IMPORTS[m]].sort(), m);
    for (const s of runtimeSpecifiers(text)) assert.ok(s === 'node:crypto' || /^\.\/[a-z0-9-]+\.ts$/.test(s), `${m}: ${s}`);
    for (const f of FORBIDDEN) assert.ok(!allSpecifiers(text).includes(`./${f}`), `${m} imports ${f}`);
    assert.ok(!/guest-agent\/|\.\/testing\/|\.\.\//.test(codeOnly(text)), m);
  }
});

test('only the Integrity Observation reads files; the binding and authorization use code-integrity only for the pure tree digest', () => {
  const readers = ['snapshotExecutionContext', 'readGuestAgentTree', 'computeExecutionIntegrityManifest', 'verifyExecutionIntegrity', 'readLivePolicy', 'readRuntimeValidationWorkload'];
  for (const m of MODULES) {
    const code = codeOnly(read(m));
    const used = readers.filter((r) => code.includes(r));
    assert.deepEqual(used, m === 'reference-probe-integrity-observation.ts' ? ['snapshotExecutionContext', 'readGuestAgentTree'] : [], m);
  }
  for (const m of ['reference-probe-execution-binding.ts', 'reference-probe-guest.ts']) assert.match(read(m), /import \{ guestAgentDigestOf \} from '\.\/code-integrity\.ts';/, m);
});

test('the module graph: only the reviewed edges between the new modules; no other product module and not the package entry imports them', () => {
  const users = new Map<string, string[]>();
  for (const file of all(SRC)) {
    const rel = path.relative(SRC, file);
    for (const s of allSpecifiers(fs.readFileSync(file, 'utf8'))) {
      const target = s.replace(/^\.\.?\//, '').replace(/^\.\//, '');
      if ((MODULES as readonly string[]).includes(target)) users.set(target, [...(users.get(target) ?? []), rel]);
    }
  }
  // HD-0031 (C5 + C6, limited amendment): the admission, the gate and the orchestrator are the only further importers.
  assert.deepEqual(Object.fromEntries([...users].map(([k, v]) => [k, v.sort()])), {
    'reference-probe-request.ts': ['reference-probe-execution-binding.ts', 'reference-probe-guest.ts'],
    'reference-probe-execution-binding.ts': ['reference-probe-admission.ts', 'reference-probe-authorization-v2.ts', 'reference-probe-gate.ts', 'reference-probe-guest.ts', 'reference-probe-orchestrator.ts'],
    'reference-probe-integrity-observation.ts': ['reference-probe-authorization-v2.ts', 'reference-probe-gate.ts', 'reference-probe-orchestrator.ts'],
    'reference-probe-authorization-v2.ts': ['reference-probe-gate.ts'],
    'reference-probe-guest.ts': ['reference-probe-orchestrator.ts', 'testing/reference-probe-orchestrator-for-tests.ts'],
  });
  assert.ok(!/reference-probe/.test(read('index.ts')));
  const names = Object.keys(runner);
  for (const mod of [request, execution, observation, guest, authV2]) for (const k of Object.keys(mod)) assert.ok(!names.includes(k), `index.ts exports ${k}`);
  // No new file in src/testing; the guest is issued only by the existing TEST issuer.
  // HD-0031: exactly the one probe TEST wiring file (the orchestrator's), none for the C3 / C4 modules themselves.
  // HD-0034: plus the WP-D readiness TEST support file (new module name only).
  assert.deepEqual(fs.readdirSync(path.join(SRC, 'testing')).filter((f) => /probe|c3|c4/.test(f)), ['reference-probe-orchestrator-for-tests.ts', 'reference-probe-readiness-for-tests.ts']);
  // It names exactly one C3 / C4 module: the guest, for the synthetic-archive variant (TEST runs only).
  assert.deepEqual([...fs.readFileSync(path.join(SRC, 'testing/reference-probe-orchestrator-for-tests.ts'), 'utf8').matchAll(/reference-probe-(request|guest|execution-binding|integrity-observation|authorization-v2)\.ts/g)].map((m) => m[0]), ['reference-probe-guest.ts']);
  for (const m of MODULES) for (const t of ['issueTestSteppedGuest', 'issueTestTransferScope', 'attachTransferScope', 'reserveTransfer']) assert.ok(!codeOnly(read(m)).includes(t), `${m}: ${t}`);
});

test('no production issuer, enable switch, trust anchor or execution API; the synthetic-archive guest is called by no product module', () => {
  const tokens = ['REAL_EXECUTION_ENABLED', 'LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED', 'issueProductionRunPermit', 'consumePermit', 'startRun', 'recoverRun', 'evaluateExecutionGate',
    'executeOneVmSmoke', 'createRealLimaTransport', 'LimaBackend', 'CandidateGuestAgent', 'assembleRunRecord', 'validateRunRecord', 'assessMeasuredEvidence', 'evidenceClass',
    'TRUSTED_HUMAN_AUTHORIZATION_KEYS', 'TRUSTED_WALL_CLOCK_AVAILABLE', 'TRUSTED_OPERATION_KEYS', 'beginRun', 'appendFileSync', 'writeFileSync', 'node:fs', 'Date', 'globalThis', 'limactl'];
  for (const m of MODULES) {
    const code = codeOnly(read(m));
    for (const t of tokens) assert.ok(!code.includes(t), `${m}: ${t}`);
  }
  for (const file of all(SRC)) {
    const rel = path.relative(SRC, file);
    if (rel === 'reference-probe-guest.ts') continue;
    // HD-0031: the production orchestrator wiring creates the pinned guest only; the synthetic-archive variant is
    // created only by the one TEST wiring file.
    if (rel === 'reference-probe-orchestrator.ts') {
      const code = codeOnly(fs.readFileSync(file, 'utf8'));
      assert.ok(!code.includes('createReferenceProbeGuestWithSyntheticRuntimeArchive'));
      assert.equal((code.match(/createReferenceProbeGuest\(/g) ?? []).length, 1);
      continue;
    }
    if (rel === 'testing/reference-probe-orchestrator-for-tests.ts') {
      const code = codeOnly(fs.readFileSync(file, 'utf8'));
      assert.equal((code.match(/createReferenceProbeGuestWithSyntheticRuntimeArchive\(/g) ?? []).length, 1);
      assert.ok(!/createReferenceProbeGuest\(/.test(code));
      continue;
    }
    assert.ok(!fs.readFileSync(file, 'utf8').includes('createReferenceProbeGuest'), rel);
  }
  const v2 = read('reference-probe-authorization-v2.ts');
  assert.ok(v2.includes('export const TRUSTED_REFERENCE_PROBE_KEYS: readonly ReferenceProbeTrustAnchorV2[] = Object.freeze([]);'));
  assert.ok(v2.includes('export const REVOKED_REFERENCE_PROBE_KEY_IDS: readonly string[] = Object.freeze([]);'));
  assert.ok(v2.includes('export const REVOKED_REFERENCE_PROBE_DECISION_IDS: readonly string[] = Object.freeze([]);'));
  assert.ok(!/_ENABLED\s*=\s*true|_ACCEPTED\s*=\s*true|_AUTHORIZED\s*=\s*true/.test(MODULES.map(read).join('\n')));
  // The production verifier never reaches the core.
  const prod = v2.slice(v2.indexOf('export function verifyReferenceProbeAuthorizationV2(envelopeBytes'));
  assert.ok(!prod.includes('verifyReferenceProbeAuthorizationV2Core(') && !prod.includes('verify(null'));
});

test('the exported surface of each new module is exactly the reviewed one', () => {
  assert.deepEqual(Object.keys(request).sort(), ['REFERENCE_PROBE_REQUEST_FORMAT', 'REFERENCE_PROBE_REQUEST_PIN', 'REFERENCE_PROBE_REQUEST_RULES', 'REFERENCE_PROBE_RESPONSE_FORMAT',
    'buildReferenceProbeRequest', 'parseReferenceProbeOperationResponse', 'parseReferenceProbeTrialResponse', 'probeTrialLimits', 'referenceProbeAgentView']);
  assert.deepEqual(Object.keys(execution).sort(), ['REFERENCE_PROBE_AGENT_TIMEOUT_MARGIN_MS', 'REFERENCE_PROBE_EXECUTION_BINDING_FORMAT', 'REFERENCE_PROBE_EXECUTION_BINDING_RULES',
    'REFERENCE_PROBE_TRANSFER_COMMAND_COUNT', 'REFERENCE_PROBE_TRANSFER_PLAN_FORMAT', 'bindReferenceProbeExecution', 'isIssuedReferenceProbeExecution', 'referenceProbeExecutionIdentity',
    'referenceProbeTransferPlanDigest', 'referenceProbeTransferSteps', 'verifyReferenceProbeExecutionBinding']);
  assert.deepEqual(Object.keys(observation).sort(), ['REFERENCE_PROBE_INTEGRITY_OBSERVATION_FORMAT', 'isIssuedReferenceProbeIntegrityObservation', 'observeReferenceProbeIntegrity']);
  assert.deepEqual(Object.keys(guest).sort(), ['createReferenceProbeGuest', 'createReferenceProbeGuestWithSyntheticRuntimeArchive']);
  assert.deepEqual(Object.keys(authV2).sort(), ['MAX_REFERENCE_PROBE_AUTHORIZATION_V2_VALIDITY_MS', 'MAX_REFERENCE_PROBE_CLOCK_UNCERTAINTY_MS', 'MAX_REFERENCE_PROBE_ENVELOPE_BYTES',
    'MAX_REFERENCE_PROBE_KEY_VALIDITY_MS', 'REFERENCE_PROBE_AUTHORIZATION_V2_FORMAT', 'REFERENCE_PROBE_AUTHORIZATION_V2_RULES', 'REVOKED_REFERENCE_PROBE_DECISION_IDS',
    'REVOKED_REFERENCE_PROBE_KEY_IDS', 'TRUSTED_REFERENCE_PROBE_KEYS', 'expectedReferenceProbeAuthorizationV2', 'isIssuedReferenceProbeAuthorizationV2',
    'referenceProbeAuthorizationV2EnvelopeBytes', 'referenceProbeAuthorizationV2SigningBytes', 'validateReferenceProbeAuthorizationV2Payload', 'verifyReferenceProbeAuthorizationV2',
    'verifyReferenceProbeAuthorizationV2Core']);
  assert.equal(authV2.MAX_REFERENCE_PROBE_AUTHORIZATION_V2_VALIDITY_MS, 24 * 60 * 60 * 1000);
  assert.equal(authV2.MAX_REFERENCE_PROBE_KEY_VALIDITY_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(execution.REFERENCE_PROBE_TRANSFER_COMMAND_COUNT, 19);
});

test('the margin and the identity rule agree with C2 and the Candidate executor; nothing of C3 / C4 reaches the Verifier or the record modules', () => {
  assert.equal(execution.REFERENCE_PROBE_AGENT_TIMEOUT_MARGIN_MS, scope.TRANSFER_AGENT_TIMEOUT_MARGIN_MS);
  assert.equal(execution.REFERENCE_PROBE_AGENT_TIMEOUT_MARGIN_MS, exec.AGENT_TIMEOUT_MARGIN_MS);
  for (const id of ['rp-ctl-plain-0001', 'a', 'x'.repeat(48)]) assert.deepEqual(execution.referenceProbeExecutionIdentity(id, 'draft-run'), scope.probeExecutionIdentity(id), id);
  for (const f of all(path.join(REPO, 'packages/verifier-core/src'))) assert.ok(!/reference-probe|REFERENCE_PROBE/.test(fs.readFileSync(f, 'utf8')), f);
  for (const f of ['candidate-run-record.ts', 'measured-evidence.ts', 'runtime-validation-evidence.ts']) assert.ok(!/reference-probe|REFERENCE_PROBE/.test(read(f)), f);
});
