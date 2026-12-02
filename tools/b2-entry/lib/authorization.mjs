#!/usr/bin/env node
// Preflight of the actual host run: the repository authorization (prep-policy.json) must be EXACTLY the
// B2 Entry Closure authorization — phase, productImplementationAuthorized, scope, basis, the allowed list and the
// denied list, element for element and in order. This is not a subset check: one extra, missing or altered item,
// a reordered list, or a changed basis commit is SCOPE_MISMATCH. Confirming the scope is not the authorization to
// run actual probes: that is a separate Human Authorization, given by running with --authorized-actual-run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The exact committed authorization (prep-policy.json, Human Decision 2026-11-04, commit 5bcd222). Order matters.
export const EXPECTED = Object.freeze({
  phase: 'task-b-b2-entry-closure',
  productImplementationAuthorized: true,
  implementationAuthorizationScope: 'TASK_B_B2_ENTRY_CLOSURE_ONLY',
  implementationAuthorizationBasis: {
    b1MergeCommit: 'caf2253175e01b6f984773929f7aeb8e4e5db2a9',
    b1DocumentationClosureCommit: 'ca38c19cdd222dd659d824610ba7c1e364cda54a',
    authorizedBy: 'human',
    date: '2026-11-04',
  },
  implementationAllowed: ['node_runtime_pin', 'engagement_tracer_comparison_probe', 'resource_policy_measurement',
    'b2_entry_acceptance_tests', 'task_b_traceability', 'kiro_development_evidence'],
  implementationDenied: ['runner_agent', 'full_runner_execution_engine', 'production_target_execution',
    'real_user_project_execution', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation',
    'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline',
    'sharing', 'ui', 'aws', 'github_integration_product_feature', 'measured_pass', 'measured_verification_enablement',
    'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_product_implementation'],
});

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// SCOPE_OK only when the policy equals EXPECTED exactly. Any deviation is a specific fail-closed token; no subset.
export function checkScope(policy) {
  if (!policy || typeof policy !== 'object') return 'POLICY_UNREADABLE';
  if (policy.phase !== EXPECTED.phase) return 'PHASE_NOT_B2_ENTRY_CLOSURE';
  if (policy.productImplementationAuthorized !== true) return 'SCOPE_NOT_AUTHORIZED';
  if (policy.implementationAuthorizationScope !== EXPECTED.implementationAuthorizationScope) return 'SCOPE_MISMATCH';
  if (!eq(policy.implementationAuthorizationBasis, EXPECTED.implementationAuthorizationBasis)) return 'BASIS_MISMATCH';
  if (!Array.isArray(policy.implementationAllowed) || !eq(policy.implementationAllowed, EXPECTED.implementationAllowed)) return 'ALLOWED_MISMATCH';
  if (!Array.isArray(policy.implementationDenied) || !eq(policy.implementationDenied, EXPECTED.implementationDenied)) return 'DENIED_MISMATCH';
  return 'SCOPE_OK';
}

// Main-module detection through realpath (a /var -> /private/var style symlink must not silently skip the CLI).
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  let policy;
  try { policy = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); } catch { policy = undefined; }
  const r = checkScope(policy);
  console.log(r);
  process.exit(r === 'SCOPE_OK' ? 0 : 1);
}
