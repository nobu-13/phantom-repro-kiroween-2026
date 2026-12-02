// B2-P1a Authorization Migration (Human Decision B2_P1A_AUTHORIZATION_PROPOSAL_ACCEPTED_WITH_AMENDMENT,
// HD_B2P_14A_AUTHORIZED_POLICY_MIGRATION_ONLY, 2026-11-05). The live prep-policy.json was the B2-P1a scope (now the B2-P1b + P1d offline scope). The B2
// Entry Closure authorization is kept as a frozen, byte-identical fixture; the B2 Entry harness (unchanged) accepts only
// that exact scope, so with the live policy it refuses before any network or VM. No network, no Lima, no VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EXPECTED, checkScope } from '../lib/authorization.mjs';
import { loadPins } from '../lib/pins.mjs';
import { B2E, FROZEN_B2_ENTRY_POLICY, FROZEN_B2_ENTRY_POLICY_SHA256, ROOT, isDarwinArm, run, sha, tmp } from './support.mjs';

const live = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'prep-policy.json'), 'utf8'));
const frozen = () => JSON.parse(fs.readFileSync(FROZEN_B2_ENTRY_POLICY, 'utf8'));
const PINS = loadPins();

test('the frozen B2 Entry Closure authorization is the exact, unchanged B2 Entry scope', () => {
  assert.equal(sha(fs.readFileSync(FROZEN_B2_ENTRY_POLICY)), FROZEN_B2_ENTRY_POLICY_SHA256);
  const f = frozen();
  assert.equal(checkScope(f), 'SCOPE_OK');
  for (const k of Object.keys(EXPECTED)) assert.deepEqual(f[k], EXPECTED[k], k);
  assert.equal(f.implementationAllowed.length, 6); assert.equal(f.implementationDenied.length, 19);
  // Only the authorization fields differ from the live policy: baseline SHA, Node major and the MCP constraint are kept.
  const l = live();
  for (const k of ['schemaVersion', 'minimumNodeMajor', 'newWorkspaceMcpServersAllowed', 'baselineSha256']) assert.deepEqual(l[k], f[k], k);
});
// Updated by the B2-P1b + P1d, B2-P1c, B2 real readiness, B2 pre-smoke hardening, B2 async boundary hardening, B2 OS
// binding safety closure, B2 process ownership closure, B2 durable ownership final safety (2026-11-05), B2 limited OS
// harness preparation, B2 limited OS execution preparation, B2 HS-01 real OS safety closure, B2 HS-01 real OS wiring
// source-only, B2 HS-01 execution entry code-only, B2 HS-01 CWD preflight code-only, synthetic product E2E CLI code-only (2026-11-06), synthetic CLI CI integration code-only and Phantom Studio client UI code-only (2026-11-07) and Core Generator code-only (2026-11-09) and Runner Integration code-only (Stage 2A) and Runner Runtime Validation one-VM (Stage 2B) and MVP node-local four-cell code-only (HD-0023) migrations: the live policy is now the MVP node-local four-cell code-only scope. The B2 Entry harness still refuses it exactly as it refused the earlier scopes.
// WP-M1-L1-CODE-ONLY (2026-11-24): the live policy is the MVP local synthetic execution code-only scope.
// WP-M1-L2-STAGE1-CODE-ONLY (2026-11-24): the live policy is the MVP local process port code-only scope.
// STAGE2A_CODE_ONLY_GO (2026-11-25): the live policy is the MVP Stage 2A flow connection code-only scope.
// WP-M1-L2-STAGE2B-PREP (2026-11-25): the live policy is the MVP Stage 2B preparation code-only scope.
// STAGE2B-PLACEMENT-READBACK-FIX (2026-11-26): the live policy is the Stage 2B placement read-back fix code-only scope.
// PRODUCT-COMPLETION-WP1-20261126 (WP1-TEST-CLOSEOUT-20261126): the live policy is the Product Completion WP-1 Evidence
// display accuracy code-only scope.
// WP2-DOCUMENTATION-ALIGNMENT-20261126: the live policy is the Product Completion WP-2 Documentation Alignment code-only scope.
// WP3-SAFE-DEMO-PATH-CODE-ONLY-20261127: the live policy is the Product Completion WP-3 Safe Demo Path code-only scope.
// WP4-GUI-E2E-VALIDATION-20261127 (WP4-LOOPBACK-EXCEPTION-20261127): the live policy is the Product Completion WP-4 GUI E2E & demo validation scope.
// WP-5 Phase 0A Authorization Migration (Human Decision; no date or identifier supplied): the live policy is the Product Refinement WP-5 Studio UI code-only scope.
// WP5-CLOSURE-AMENDMENT-20261201: the same scope, its basis also records the closure amendment.
// WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201: the same scope, its basis also records the release compliance amendment.
// WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202: the same scope, its basis also records the evidence integrity amendment.
test('the live policy is the Product Refinement WP-5 Studio UI code-only scope and is not accepted by the B2 Entry harness (no fallback, no union)', () => {
  const l = live();
  assert.equal(l.phase, 'product-refinement-wp5-studio-ui-code-only'); assert.equal(l.implementationAuthorizationScope, 'PRODUCT_REFINEMENT_WP5_STUDIO_UI_CODE_ONLY');
  assert.deepEqual(l.implementationAuthorizationBasis, { productRefinementWp5BaselineCommit: '1ce865abcaec8bfbc9465c2ee9ecc41f30f14fcb', authorizedBy: 'human', approvalRecord: 'WP-5 Phase 0A Authorization Migration (Human Decision; no date or identifier supplied)', networkExceptionApprovalRecord: 'WP-5 Phase 0A Authorization Migration (Human Decision): loopback scope identical to WP4-LOOPBACK-EXCEPTION-20261127', closureAmendmentApprovalRecord: 'WP5-CLOSURE-AMENDMENT-20261201 (Human Decision: ReferencePanel ERROR display, root README and personal-path replacement in seven stage2 documents)', releaseComplianceAmendmentApprovalRecord: 'WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201 (Human Decision: Kiroween compliance ledger, development provenance supplement, Devpost submission draft and English demo script under docs/release; release baseline 0a502ec)', evidenceIntegrityAmendmentApprovalRecord: 'WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202 (Human Decision: incident record of the 2026-12-01 .kiroignore boundary violation, Kiro usage evidence from 2026-11-07, README evidence-source correction; release candidate 837c838)' });
  assert.equal(checkScope(l), 'PHASE_NOT_B2_ENTRY_CLOSURE');
  // Combining the two scopes, or relabelling one with the other's phase / scope, is never SCOPE_OK.
  const f = frozen();
  const union = [...new Set([...f.implementationAllowed, ...l.implementationAllowed])];
  assert.equal(checkScope({ ...f, implementationAllowed: union }), 'ALLOWED_MISMATCH');
  assert.equal(checkScope({ ...l, phase: f.phase }), 'SCOPE_MISMATCH');
  assert.equal(checkScope({ ...l, phase: f.phase, implementationAuthorizationScope: f.implementationAuthorizationScope }), 'BASIS_MISMATCH');
  assert.equal(checkScope({ ...f, implementationDenied: l.implementationDenied }), 'DENIED_MISMATCH');
  for (const d of ['runner_agent', 'measured_verification_enablement', 'vm_lifecycle_execution', 'lima_invocation', 'network_access', 'b2_entry_probe_execution']) assert.ok(l.implementationDenied.includes(d), d);
});

// A throwaway repository root with the unchanged harness and the LIVE (current, Phantom Studio client UI code-only) policy.
function liveRoot(t) {
  const root = tmp(t, 'b2e-live-root-');
  for (const p of ['tools/b1', 'tools/b2-entry', 'prep-policy.json', '.gitignore']) fs.cpSync(path.join(ROOT, p), path.join(root, p), { recursive: true });
  run('git', ['init', '-q', root]);
  for (const [k, v] of [['gc.auto', '0'], ['maintenance.auto', 'false']]) run('git', ['-C', root, 'config', k, v]);
  run('git', ['-C', root, 'add', '-A']);
  run('git', ['-C', root, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '-m', 'fixture', '--no-gpg-sign']);
  return root;
}
function curlStub(t) {
  const d = tmp(t, 'b2e-curl-'), bin = path.join(d, 'bin'), log = path.join(d, 'calls');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/sh\necho "$*" >> '${log}'\nexit 22\n`, { mode: 0o755 });
  return { bin, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []) };
}
const head = (root) => run('git', ['-C', root, 'rev-parse', 'HEAD']).stdout.trim();

test('with the live (current) policy, the B2 Entry bootstrap refuses before any network or private directory', (t) => {
  assert.equal(PINS.measuredVerification, 'DISABLED');
  for (const mode of ['--authorized-actual-run', '--authorized-smoke-run']) {
    const root = liveRoot(t), stub = curlStub(t);
    const r = run('bash', [path.join(root, 'tools/b2-entry/bootstrap-node.sh'), mode, '--authorized-commit', head(root)], { env: { PATH: `${stub.bin}:${process.env.PATH}`, HOME: root } });
    assert.equal(r.status, 1, mode); assert.match(r.stderr, /not exactly the B2 Entry Closure scope \(PHASE_NOT_B2_ENTRY_CLOSURE\)/, mode);
    assert.deepEqual(stub.calls(), [], mode);
    assert.equal(fs.existsSync(path.join(root, '.phantom-private')), false, mode);
  }
});
test('with the live (current) policy, the B2 Entry runner refuses before any VM or raw evidence', (t) => {
  for (const mode of ['--authorized-actual-run', '--authorized-smoke-run']) {
    const root = liveRoot(t);
    const r = run('bash', [path.join(root, 'tools/b2-entry/run-entry-probes.sh'), mode, '--authorized-commit', head(root)], { env: { HOME: root } });
    assert.equal(r.status, 3, mode);
    if (isDarwinArm) assert.match(r.stderr, /prep-policy\.json is not exactly the B2 Entry Closure scope \(PHASE_NOT_B2_ENTRY_CLOSURE\)/, mode);
    assert.equal(fs.existsSync(path.join(root, '.phantom-private/b2-entry/raw')), false, mode);
    assert.equal(fs.existsSync(path.join(root, '.phantom-private/b2-entry/smoke')), false, mode);
  }
  // The harness itself is unchanged by the migration: it still reads the repository policy and requires SCOPE_OK.
  for (const f of ['bootstrap-node.sh', 'run-entry-probes.sh']) {
    const sh = fs.readFileSync(path.join(B2E, f), 'utf8');
    assert.match(sh, /node "\$HERE\/lib\/authorization\.mjs" "\$ROOT\/prep-policy\.json"/, f); assert.match(sh, /\[ "\$scope" = SCOPE_OK \]/, f);
  }
});
