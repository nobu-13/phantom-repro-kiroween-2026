// Preparation-only checks. No network, child processes, writes, or product execution.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_BYTES = 1024 * 1024;
const STEERING = [
  ['00-product.md', 'always'], ['01-boundaries.md', 'always'],
  ['10-engine-verifier.md', 'fileMatch'], ['20-security-release.md', 'fileMatch'],
  ['30-halloween-ui.md', 'fileMatch'], ['90-session-handoff.md', 'manual'],
];
const SKILL = '.kiro/skills/phantom-quality-workflow';
const BASELINES = [
  'docs/baseline/phantom-repro-product-quality-baseline-v1.md',
  'docs/baseline/phantom-repro-kiro-handoff-design-v1.1.md',
];
// Repository completeness: tracked documents only. `docs/worklog/current.md` is a local, internal-only
// worklog (gitignored, absent from a clean checkout). It is not part of this check, and CI must not
// generate it artificially (Human Decision, 2026-11-03).
export const REQUIRED_DOCS = Object.freeze([
  'START-HERE.md', 'docs/preparation/first-message.md',
  'docs/preparation/verification.md', 'docs/preparation/local-readiness.template.md',
  'docs/preparation/architecture-map.md', 'docs/preparation/mcp-and-permissions.md',
  'docs/preparation/official-sources.md', 'docs/preparation/ci-contract.md',
  '.kiro/specs/00-project-preparation/requirements.md',
  '.kiro/specs/00-project-preparation/design.md', '.kiro/specs/00-project-preparation/tasks.md',
]);
// The only product authorization this checker recognises. Widening it requires a reviewed checker change.
const CORE_1_AUTHORIZATION = {
  scope: 'TASK_A_CORE_1_ONLY',
  basis: {designClosureCommit: '41405774d6fc72c9c4d9acc3eae2083aace80863', authorizedBy: 'human', date: '2026-11-02'},
  allowed: ['package_toolchain_scaffold', 'domain_contract_typescript_definitions', 'pure_runtime_validation',
    'reason_code_detail_registry', 'artifact_digest_jcs_canonicalization', 'core_1_unit_tests',
    'synthetic_fixture_helpers', 'task_a_design_commit_record', 'kiro_development_evidence'],
  denied: ['a1_a4_correspondence_verifier', 'overall_verdict_algorithm', 'candidate_generator', 'runner',
    'target_code_execution', 'vm_container_isolation', 'ui', 'public_verification_summary_generation', 'sharing',
    'aws', 'github_integration', 'measured_pass', 'networked_product_behavior'],
};
// Core-2 Stage 1 (S0–S7 Gate Layer only). Every Core-1 denied item stays denied.
const CORE_2_GATES_AUTHORIZATION = {
  scope: 'TASK_A_CORE_2_GATES_ONLY',
  basis: {core1Commit: 'b087c055f15c10752cbb22ae52ffd11aa61d6f02', authorizedBy: 'human', date: '2026-11-02'},
  allowed: ['s0_input_validation_orchestration', 's1_protected_target_detection', 's2_verifier_policy_integrity',
    's3_artifact_binding_checks', 's4_contract_lint_orchestration', 's5_runtime_changeset_support_gates',
    's6_completeness_provenance_checks', 's7_reference_target_establishment', 'gate_result_types',
    'gate_reason_detail_assignment', 'schema_changes_from_core_2_gate_human_decisions', 'synthetic_fixture_helpers',
    'unit_tests', 'traceability_updates', 'kiro_development_evidence'],
  denied: ['a1_before_correspondence', 'a2_after_correspondence', 'a3_delta_correspondence',
    'a4_control_counterfactual_evaluation', 'overall_verdict_algorithm', 'verification_report_generation',
    'candidate_generator', 'runner', 'target_code_execution', 'vm_container_isolation', 'ui',
    'public_verification_summary_generation', 'sharing', 'aws', 'github_integration', 'measured_pass',
    'networked_product_behavior'],
};
// Core-2 Stage 2 (A1 / A2 correspondence only). Every Stage 1 denied item except A1/A2 stays denied.
const CORE_2_A1_A2_AUTHORIZATION = {
  scope: 'TASK_A_CORE_2_A1_A2_ONLY',
  basis: {gateLayerCommit: '68186fe66ca39842ca357c9f23f71d381b164a1d', authorizedBy: 'human', date: '2026-11-02'},
  allowed: ['correspondence_relation_evaluation', 'a1_evaluation', 'a2_evaluation', 'all_pairs_trial_comparison',
    'observable_level_results', 'axis_local_aggregation', 'reference_stability_for_a1_a2', 'synthetic_fixture_helpers',
    'unit_tests', 'traceability_updates', 'kiro_development_evidence'],
  denied: ['a3_delta_correspondence', 'delta_classification', 'delta_policy_evaluation',
    'a4_control_counterfactual_evaluation', 'overall_verdict_algorithm', 'verification_report_generation',
    'candidate_generator', 'runner', 'target_code_execution', 'vm_container_isolation', 'ui',
    'public_verification_summary_generation', 'sharing', 'aws', 'github_integration', 'measured_pass',
    'networked_product_behavior'],
};
// Core-2 Stage 3 (ENUM correction + A3 delta + A4 control). Overall verdict and report generation stay denied.
const CORE_2_A3_A4_AUTHORIZATION = {
  scope: 'TASK_A_CORE_2_A3_A4_ONLY',
  basis: {correspondenceCommit: '280272c28c63b4411462eb88680afaa9586f8b87', authorizedBy: 'human', date: '2026-11-02'},
  allowed: ['stage_2_enum_correction', 'a3_delta_correspondence', 'delta_classification', 'delta_policy_evaluation',
    'a4_control_counterfactual', 'engagement_evaluation', 'a3_a4_axis_local_aggregation', 'synthetic_fixture_helpers',
    'unit_tests', 'traceability_updates', 'kiro_development_evidence'],
  denied: ['overall_verdict_algorithm', 'verification_report_generation', 'candidate_generator', 'runner',
    'target_code_execution', 'vm_container_isolation', 'ui', 'public_verification_summary_generation', 'sharing', 'aws',
    'github_integration', 'measured_pass', 'networked_product_behavior'],
};
// Task A finalization (gate propagation, overall verdict, VerificationReport, acceptance). Runner and beyond stay denied.
const TASK_A_FINALIZATION_AUTHORIZATION = {
  scope: 'TASK_A_FINALIZATION_ONLY',
  basis: {deltaControlCommit: 'ac2e21fec807d9b866bdbd7bf96d4ac1b6e9fa53', authorizedBy: 'human', date: '2026-11-02'},
  allowed: ['gate_to_axis_propagation', 'axis_finalization', 'overall_verdict', 'verification_report_generation',
    'approval_record_check_version_validation', 'verification_report_self_consistency', 'task_a_acceptance_fixtures_tests',
    'adversarial_synthetic_fixtures', 'traceability_updates', 'documentation', 'kiro_development_evidence'],
  denied: ['runner', 'target_code_execution', 'candidate_generator', 'automatic_phantom_generation', 'vm_container_isolation',
    'ui', 'aws', 'github_integration', 'share_package_generation', 'public_verification_summary_generation', 'measured_pass',
    'real_world_measured_evidence', 'networked_product_behavior'],
};
// Task A 0.5.0 integrity amendment (initialState gate, identity uniqueness, report consistency, CI).
const TASK_A_INTEGRITY_AMENDMENT_AUTHORIZATION = {
  scope: 'TASK_A_INTEGRITY_AMENDMENT_ONLY',
  basis: {githubReviewCommit: '609094ebe3ec0b21a13919d9af71a7f091d63508', authorizedBy: 'human', date: '2026-11-03'},
  allowed: ['verifier_initial_state_recreation_gate', 'verifier_unique_identity_validation',
    'verifier_report_internal_consistency', 'verifier_version_0_5', 'task_a_acceptance_46_48', 'regression_tests',
    'specs_traceability', 'kiro_development_evidence', 'github_actions_verification_workflow'],
  denied: ['runner', 'target_code_execution', 'vm_container_isolation', 'lima_install', 'vm_image_download',
    'dependency_materialization_runtime', 'candidate_generator', 'automatic_phantom_generation', 'ui',
    'public_verification_summary_generation', 'sharing', 'aws', 'measured_pass', 'real_world_measured_evidence',
    'networked_product_behavior'],
};
// Task B B1 Isolation Proof (Lima + VZ probes, isolation scaffolds, B1 acceptance). No full Runner, no measured PASS.
const TASK_B_B1_ISOLATION_AUTHORIZATION = {
  scope: 'TASK_B_B1_ISOLATION_PROOF_ONLY',
  basis: {taskAIntegrityCommit: '632ea35cde4f7a25f058b08d126b3f89ca544db9', taskBDesignCommit: '609094ebe3ec0b21a13919d9af71a7f091d63508', authorizedBy: 'human', date: '2026-11-03'},
  allowed: ['lima_version_pin', 'lima_installation', 'disposable_linux_vm_probe', 'vz_backend_probe', 'isolation_configuration', 'runner_agent_isolation_scaffold', 'linux_namespace_probe', 'cgroup_v2_probe', 'filesystem_isolation_probe', 'network_isolation_probe', 'credential_canary_probe', 'host_socket_isolation_probe', 'trial_state_independence_probe', 'resource_limit_probe', 'lifecycle_cleanup_scaffold', 'recovery_ledger_scaffold', 'engagement_tracer_probe', 'b1_acceptance_tests', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['full_runner_execution_engine', 'production_target_execution', 'real_user_project_execution', 'candidate_generator', 'automatic_phantom_generation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'aws', 'github_integration_product_feature', 'measured_pass', 'measured_verification_enablement', 'public_verification_summary_generation', 'real_world_bug_e2e'],
};
// Task B B2 Entry Closure (Node.js runtime pin, engagement tracer comparison, resource policy measurement only).
// Not B2 product implementation: no Runner Agent, no engagement extractor, no measured PASS. Every B1 denied item stays denied.
const TASK_B_B2_ENTRY_CLOSURE_AUTHORIZATION = {
  scope: 'TASK_B_B2_ENTRY_CLOSURE_ONLY',
  basis: {b1MergeCommit: 'caf2253175e01b6f984773929f7aeb8e4e5db2a9', b1DocumentationClosureCommit: 'ca38c19cdd222dd659d824610ba7c1e364cda54a', authorizedBy: 'human', date: '2026-11-04'},
  allowed: ['node_runtime_pin', 'engagement_tracer_comparison_probe', 'resource_policy_measurement', 'b2_entry_acceptance_tests', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'production_target_execution', 'real_user_project_execution', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'aws', 'github_integration_product_feature', 'measured_pass', 'measured_verification_enablement', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_product_implementation'],
};
// Task B B2-P1a Runner Policy (Human Decision B2_P1A_AUTHORIZATION_PROPOSAL_ACCEPTED_WITH_AMENDMENT, HD_B2P_14A, 2026-11-05).
// Only pure Runner Policy / Admission / Run Deadline / trial outcome / resource invariant / methodId preflight /
// statistics functions and their unit tests. No VM, no network, no child process, no Runner Agent, no B2-P1b+.
// The B2 Entry Closure authorization above stays recognised only as its own exact phase (no fallback, no union).
// RETIRED on 2026-11-05 by the B2-P1b + P1d offline migration: kept below only in RETIRED_AUTHORIZATIONS_BY_PHASE.
const TASK_B_B2_P1A_RUNNER_POLICY_AUTHORIZATION = {
  scope: 'TASK_B_B2_P1A_RUNNER_POLICY_ONLY',
  basis: {b2p0DesignCommit: '7c6cfe31eeb71e2848f183d6ddaf6c36d83d390d', authorizedBy: 'human', date: '2026-11-05'},
  allowed: ['runner_policy_types', 'admission_estimate', 'run_deadline_decision', 'trial_outcome_classification', 'resource_policy_invariant', 'engagement_method_consistency_preflight', 'controller_statistics', 'b2_p1a_unit_tests', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'controller_state_machine_io', 'run_ledger_io', 'vm_lifecycle_backend', 'lima_invocation', 'network_access', 'child_process_spawn', 'node_runtime_download', 'b2_entry_probe_execution', 'production_target_execution', 'real_user_project_execution', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'aws', 'github_integration_product_feature', 'measured_pass', 'measured_verification_enablement', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_product_implementation_beyond_p1a'],
};
// Task B B2-P1b + P1d offline (Human Decision B2_P1A_ACCEPTED + B2_P1BD_OFFLINE_IMPLEMENTATION_AUTHORIZED, 2026-11-05,
// basis = accepted B2-P1a commit dc35f25). Controller state machine, write-ahead run ledger (I/O only in test temporary
// directories), fake VM backend interface, offline verification of an already-acquired Node.js runtime asset, synthetic
// tests. Still denied: Lima / VZ, real VMs, network / download, running Node.js, child processes, Runner Agent, real
// targets, B2-P1c and later, Measured Verification, generating or changing measured Evidence.
const TASK_B_B2_P1BD_OFFLINE_AUTHORIZATION = {
  scope: 'TASK_B_B2_P1BD_OFFLINE_ONLY',
  basis: {b2p1aAcceptedCommit: 'dc35f2548875cc962d8f3d7a41541f06895212fa', authorizedBy: 'human', date: '2026-11-05'},
  allowed: ['b2_p1a_code_reuse_and_fixes', 'controller_state_machine', 'write_ahead_run_ledger', 'test_tempdir_ledger_io', 'fake_vm_backend_interface', 'node_runtime_asset_offline_verification', 'b2_p1bd_synthetic_tests', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'run_ledger_io_outside_test_tempdir', 'vm_lifecycle_backend', 'lima_invocation', 'network_access', 'child_process_spawn', 'node_runtime_download', 'node_runtime_execution', 'b2_entry_probe_execution', 'production_target_execution', 'real_user_project_execution', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'aws', 'github_integration_product_feature', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_product_implementation_beyond_p1bd'],
};
// Task B B2-P1c offline backend (Human Decision B2_P1BD_OFFLINE_ACCEPTED_WITH_CONDITIONS + HD_B2P_17_APPROVED +
// B2_P1C_OFFLINE_IMPLEMENTATION_AUTHORIZED, 2026-11-05, basis = reviewed B2-P1b + P1d commit 2853fff). Runtime pin trust
// boundary, hardened private ledger store (written only in test temporary directories), Lima backend code with a fake
// transport, VM overhead segments, read-only offline check of the acquired runtime archive. Still denied: running
// limactl / Lima / VZ, any real VM lifecycle execution, a real transport, network / download, running Node.js, child
// processes, writing the production private data directory, Runner Agent, real targets, P2+, Measured Verification.
const TASK_B_B2_P1C_OFFLINE_BACKEND_AUTHORIZATION = {
  scope: 'TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY',
  basis: {b2p1bdReviewedCommit: '2853fffc51eb62469c902dd82cd4952a9cc6a137', authorizedBy: 'human', date: '2026-11-05'},
  allowed: ['b2_p1abd_code_reuse_and_fixes', 'runtime_pin_trust_boundary', 'private_ledger_store_implementation', 'test_tempdir_ledger_io', 'lima_backend_implementation', 'lima_command_builder', 'fake_lima_transport', 'vm_overhead_segment_recording', 'real_runtime_archive_offline_read', 'b2_p1c_synthetic_tests', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'production_private_ledger_write', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'child_process_spawn', 'node_runtime_download', 'node_runtime_execution', 'b2_entry_probe_execution', 'production_target_execution', 'real_user_project_execution', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'aws', 'github_integration_product_feature', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_product_implementation_beyond_p1c'],
};
// Task B B2 real execution readiness, code only (Human Decision B2_P1C_OFFLINE_ACCEPTED_WITH_CONDITIONS +
// B2_REAL_EXECUTION_READINESS_CODE_ONLY_AUTHORIZED, 2026-11-05, basis = reviewed B2-P1c commit e34e282). Real Lima
// transport code over an injected process adapter (tested with a fake adapter only), private ledger / Controller
// integration, the human-gated execution entry (code, never enabled) and the 1-VM smoke plan. Still denied: any process
// spawn, limactl / VM execution, enabling the execution gate, the smoke itself, guest execution, network, production
// ledger writes, Node.js execution, P2+, Measured Verification.
const TASK_B_B2_REAL_READINESS_AUTHORIZATION = {
  scope: 'TASK_B_B2_REAL_READINESS_CODE_ONLY',
  basis: {b2p1cReviewedCommit: 'e34e28258dcd0473037c3b1b9b819fe01225c4a2', authorizedBy: 'human', date: '2026-11-05'},
  allowed: ['b2_p1abcd_code_reuse_and_fixes', 'real_lima_transport_code', 'fake_process_adapter_tests', 'private_ledger_controller_integration', 'human_gated_execution_entry_code', 'one_vm_smoke_plan', 'test_tempdir_ledger_io', 'real_runtime_archive_offline_read', 'b2_real_readiness_synthetic_tests', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'production_private_ledger_write', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'child_process_spawn', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'guest_execution', 'network_access', 'node_runtime_download', 'node_runtime_execution', 'b2_entry_probe_execution', 'production_target_execution', 'real_user_project_execution', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'aws', 'github_integration_product_feature', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_product_implementation_beyond_real_readiness'],
};
// RETIRED on 2026-11-05 by the B2 async boundary hardening migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 pre-smoke hardening, code only (Human Decision B2_PRE_SMOKE_HARDENING_CODE_ONLY_AUTHORIZED, 2026-11-05,
// basis = reviewed B2 real execution readiness commit 3d4ba3d). Safety hardening before any real 1-VM smoke: human
// authorization verification, trusted execution context, HEAD / code integrity, private run registry, ledger / recovery
// hardening, the one-VM orchestration and source-only real process adapter preparation, all tested synthetically.
// Still denied: any process spawn, limactl / VM / guest / Node.js / target execution, network, production ledger writes,
// enabling the execution gate, the smoke and the full probe, Measured Verification, AWS, git push / merge, B2-P2+.
const TASK_B_B2_PRE_SMOKE_HARDENING_AUTHORIZATION = {
  scope: 'TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY',
  basis: {b2RealReadinessReviewedCommit: '3d4ba3d84e11b8873ad97c55691dedf9bb658a3d', authorizedBy: 'human', date: '2026-11-05'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'human_authorization_verification_code', 'trusted_execution_context_design', 'head_integrity_verification_code', 'private_run_registry_implementation', 'ledger_recovery_hardening', 'human_gate_integration_code', 'one_vm_execution_orchestration_code', 'real_process_adapter_source_only_preparation', 'fake_process_adapter_tests', 'evidence_provenance_hardening', 'test_tempdir_ledger_io', 'b2_pre_smoke_synthetic_tests', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features'],
};
// RETIRED on 2026-11-05 by the B2 OS binding safety closure migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 async execution boundary & trusted adapter hardening, code only (Human Decision
// B2_ASYNC_TRUSTED_BOUNDARY_CODE_ONLY_AUTHORIZED, 2026-11-05, basis = reviewed pre-smoke hardening commit 09f8655).
// Asynchronous Controller / transport / backend / process supervisor over fake process primitives, trusted adapter and
// production execution-path restriction, expanded code integrity, evidence provenance and registry correctness, all
// tested synthetically. Still denied: any process spawn and any OS process binding, limactl / VM / guest / Node.js /
// target execution, network, production ledger writes, enabling the execution gate, the smoke and the full probe,
// Measured Verification and measured Evidence, generating trust anchors or signing keys, AWS, git push / merge, B2-P2+.
const TASK_B_B2_ASYNC_BOUNDARY_HARDENING_AUTHORIZATION = {
  scope: 'TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY',
  basis: {b2PreSmokeHardeningReviewedCommit: '09f86557297dc10e0f4ccdfce2074585ecfc27d5', authorizedBy: 'human', date: '2026-11-05'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'async_controller_implementation', 'async_transport_backend_implementation', 'async_process_supervisor', 'process_primitive_interface_and_fakes', 'trusted_adapter_hardening', 'production_execution_path_restriction', 'code_integrity_scope_expansion', 'evidence_provenance_hardening', 'registry_correctness_fixes', 'test_tempdir_ledger_io', 'b2_async_synthetic_tests', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_implementation', 'trust_anchor_or_signing_key_generation'],
};
// RETIRED on 2026-11-05 by the B2 process ownership closure migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 OS binding & execution safety closure, code only (Human Decision
// B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED, 2026-11-05, basis = reviewed async boundary commit f4a1ecf).
// Source-only OS process binding (node:child_process imported by exactly one isolated module, never started),
// monotonic clock / execution timer / VM config writer source, startup ownership and supervisor hardening, the closure
// of the public production entries, all tested with fakes. Still denied: starting a process, delivering a signal,
// testing a real OS process lifecycle, registering an approved adapter, enabling production capabilities, limactl /
// VM / guest / target execution, network, production ledger writes, the gate, the smoke, measured, keys / anchors,
// AWS, push / merge, B2-P2+.
const TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_AUTHORIZATION = {
  scope: 'TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY',
  basis: {b2AsyncBoundaryHardeningReviewedCommit: 'f4a1ecf3f0e90e3c764c8bf69401e4947f199627', authorizedBy: 'human', date: '2026-11-05'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'execution_boundary_hardening', 'async_supervisor_hardening', 'os_process_binding_source_implementation', 'isolated_child_process_source_import', 'timer_monotonic_clock_source_implementation', 'config_writer_source_implementation', 'trusted_capability_factory_design', 'fake_os_primitive_tests', 'test_tempdir_ledger_io', 'b2_os_binding_synthetic_tests', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement'],
};
// RETIRED on 2026-11-05 by the B2 durable ownership final safety migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 process ownership & recovery safety closure, code only (Human Decision
// B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY_AUTHORIZED, 2026-11-05, basis = reviewed OS binding safety closure commit c192b5a).
// Process-group signal authority, late-start ownership and reap, handle / observer lifecycle, VM config writer crash
// consistency and orphan reconciliation, recovery invariants; synthetic only. Every earlier denied item stays denied;
// production VM config writes and enabling a trusted wall clock are denied as well.
const TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_AUTHORIZATION = {
  scope: 'TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY',
  basis: {b2OsBindingSafetyClosureReviewedCommit: 'c192b5a9c8dbb1baff4d638ee1076befe38801d9', authorizedBy: 'human', date: '2026-11-05'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'process_ownership_state_machine', 'process_group_signal_safety', 'late_start_ownership_hardening', 'handle_lifecycle_hardening', 'config_writer_crash_consistency', 'orphan_detection_reconciliation_design', 'recovery_invariant_hardening', 'fake_os_primitive_tests', 'test_tempdir_ledger_io', 'b2_process_ownership_synthetic_tests', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement', 'production_vm_config_write', 'trusted_wall_clock_enablement'],
};
// RETIRED on 2026-11-06 by the B2 limited OS harness preparation migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 durable ownership & final safety closure, code only (Human Decision
// B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY_AUTHORIZED, 2026-11-05, basis = reviewed process ownership closure commit 55ed4e8).
// Async ownership watcher closure, a durable process ownership journal (source only; test temporary directories only),
// private registry / recovery audit integration, file identity fail-closed handling, concurrent ownership reservation;
// synthetic only. Every earlier denied item stays denied; production ownership journal writes are denied as well.
const TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_AUTHORIZATION = {
  scope: 'TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY',
  basis: {b2ProcessOwnershipClosureReviewedCommit: '55ed4e8edbc6f8a0fd96aa7ec629f760dc1a36dd', authorizedBy: 'human', date: '2026-11-05'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'async_ownership_watcher_fix', 'durable_ownership_journal', 'private_registry_recovery_audit_integration', 'crash_consistency_design', 'file_identity_fail_closed', 'concurrent_ownership_reservation', 'synthetic_fault_injection', 'fake_os_primitive_tests', 'test_tempdir_ledger_io', 'b2_durable_ownership_synthetic_tests', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement', 'production_vm_config_write', 'trusted_wall_clock_enablement', 'production_ownership_journal_write'],
};
// RETIRED on 2026-11-06 by the B2 limited OS execution preparation migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 limited OS process lifecycle harness preparation, code only (Human Decision
// B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY_AUTHORIZED, 2026-11-06, basis = reviewed durable ownership final safety
// commit a9a6f17). An isolated, test-only harness (safety gate, fixed command allowlist, isolation / ownership checks,
// emergency stop, evidence schema) verified with fake primitives and a virtual clock only, plus the proposal for the next
// Human Gate. Every earlier denied item stays denied in the same order; enabling the harness execution and generating
// REAL_OS_VERIFIED evidence are denied as well.
const TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_AUTHORIZATION = {
  scope: 'TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY',
  basis: {b2DurableOwnershipFinalSafetyReviewedCommit: 'a9a6f17e7f7bf0b9f7b1e975a1cf03731ccba45d', authorizedBy: 'human', date: '2026-11-06'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'isolated_os_lifecycle_test_harness', 'harness_safety_gate_and_allowlist', 'durable_ownership_journal_test_integration', 'harness_evidence_schema', 'synthetic_process_lifecycle_tests', 'synthetic_fault_injection', 'fake_os_primitive_tests', 'test_tempdir_ledger_io', 'next_human_gate_proposal_documentation', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement', 'production_vm_config_write', 'trusted_wall_clock_enablement', 'production_ownership_journal_write', 'os_lifecycle_harness_execution_enablement', 'real_os_verified_evidence_generation'],
};
// RETIRED on 2026-11-06 by the B2 HS-01 real OS safety closure migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 limited OS execution preparation, code only (Human Decision
// B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY_AUTHORIZED, 2026-11-06, basis = reviewed limited OS harness preparation
// commit 5e89b5c). Fail-closed rejection monitor, a real-OS entry interface that always refuses, data validation of the
// future HS-01 execution conditions, an inert manual-dispatch CI workflow, REAL_OS_VERIFIED eligibility rules (never
// issued); fake primitives and the virtual clock only. Every earlier denied item stays denied in the same order; binding
// the real OS primitive, issuing REAL_OS_VERIFIED evidence, executing a real-OS CI job and enabling trusted human keys
// are denied as well.
const TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_AUTHORIZATION = {
  scope: 'TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY',
  basis: {b2LimitedOsHarnessPreparationReviewedCommit: '5e89b5cba9b419a6085f4741726480d53b76c084', authorizedBy: 'human', date: '2026-11-06'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'harness_entry_interface_preparation', 'execution_precondition_design', 'dedicated_inert_ci_workflow', 'evidence_eligibility_rules', 'fake_os_primitive_tests', 'synthetic_fault_injection', 'test_tempdir_ledger_io', 'next_human_gate_proposal_documentation', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement', 'production_vm_config_write', 'trusted_wall_clock_enablement', 'production_ownership_journal_write', 'os_lifecycle_harness_execution_enablement', 'real_os_verified_evidence_generation', 'real_os_binding_wiring', 'real_os_verified_evidence_issuance', 'ci_real_os_job_execution', 'trusted_human_key_enablement'],
};
// RETIRED on 2026-11-06 by the B2 HS-01 real OS wiring source-only migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 HS-01 real OS safety closure, code only (Human Decision B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED,
// 2026-11-06, basis = reviewed limited OS execution preparation commit 4bea0f4). Explicit child working directory
// contract, real binding provenance, binding-issued lifecycle event trace, process group / signal 0 probe boundary and
// evidence authenticity hardening, with fake OS operations and the virtual clock only. Every earlier denied item stays
// denied in the same order; an actual signal 0 probe and enabling the real binding execution are denied as well.
const TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_AUTHORIZATION = {
  scope: 'TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY',
  basis: {b2LimitedOsExecutionPreparationReviewedCommit: '4bea0f4585994fe4f5d64019398c3290ccb1369d', authorizedBy: 'human', date: '2026-11-06'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'narrow_os_binding_source_change', 'child_working_directory_contract', 'binding_provenance_design', 'observation_event_trace', 'real_os_evidence_eligibility_hardening', 'fake_os_primitive_tests', 'synthetic_fault_injection', 'test_tempdir_ledger_io', 'next_human_gate_proposal_documentation', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement', 'production_vm_config_write', 'trusted_wall_clock_enablement', 'production_ownership_journal_write', 'os_lifecycle_harness_execution_enablement', 'real_os_verified_evidence_generation', 'real_os_binding_wiring', 'real_os_verified_evidence_issuance', 'ci_real_os_job_execution', 'trusted_human_key_enablement', 'actual_signal_zero_probe', 'real_os_binding_execution_enablement'],
};
// RETIRED on 2026-11-06 by the B2 HS-01 execution entry code-only migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 HS-01 real OS wiring, SOURCE ONLY (Human Decision B2_HS01_REAL_OS_WIRING_SOURCE_ONLY_AUTHORIZED, approval
// AUTHORIZED_WITH_CONDITIONS, 2026-11-06, basis = reviewed HS-01 wiring preparation commit 5296bc6). Trusted journal
// identity and closed-journal fixes, and source-only wiring of the real operations into an HS-01 path that cannot start
// a process (no executable real primitive is released). Of the 52 earlier denied items only real_os_binding_wiring is
// narrowed to real_os_binding_wiring_source_only (allowed); all others stay denied in the same order, and releasing a
// real primitive is denied as well.
const TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY_AUTHORIZATION = {
  scope: 'TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY',
  basis: {b2Hs01WiringPreparationReviewedCommit: '5296bc6cc4f3c4ecb3a0ffe4eb8e4325c856c1a3', authorizedBy: 'human', date: '2026-11-06'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'trusted_intent_journal_identity_fix', 'closed_journal_fix', 'real_os_binding_wiring_source_only', 'fake_os_primitive_tests', 'synthetic_fault_injection', 'test_tempdir_ledger_io', 'next_human_gate_proposal_documentation', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement', 'production_vm_config_write', 'trusted_wall_clock_enablement', 'production_ownership_journal_write', 'os_lifecycle_harness_execution_enablement', 'real_os_verified_evidence_generation', 'real_os_verified_evidence_issuance', 'ci_real_os_job_execution', 'trusted_human_key_enablement', 'actual_signal_zero_probe', 'real_os_binding_execution_enablement', 'real_os_primitive_release'],
};
// RETIRED on 2026-11-06 by the B2 HS-01 CWD preflight code-only migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 HS-01 execution entry, CODE ONLY (Human Decision B2_HS01_EXECUTION_ENTRY_CODE_ONLY_AUTHORIZED, 2026-11-06,
// basis = reviewed Gate A commit 74d1636, CI 42194032600 SUCCESS). The HS-01 execution entry, the trusted execution
// context and the evidence pipeline, implemented and verified with fake operations only. Every one of the 53 earlier
// denied items stays denied in the same order (no real process start, no signal 0, no real-OS job, no production
// execution, no REAL_OS_VERIFIED issuance, no real primitive release); changing the repository settings is denied as well.
const TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY_AUTHORIZATION = {
  scope: 'TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY',
  basis: {b2Hs01RealOsWiringSourceOnlyReviewedCommit: '74d1636d3cfedf6ea0ca9469e4c5db0ac7461ff8', authorizedBy: 'human', date: '2026-11-06'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'hs01_execution_entry_code_only', 'trusted_execution_context_verification', 'real_os_evidence_pipeline_code_only', 'fake_os_primitive_tests', 'synthetic_fault_injection', 'test_tempdir_ledger_io', 'next_human_gate_proposal_documentation', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement', 'production_vm_config_write', 'trusted_wall_clock_enablement', 'production_ownership_journal_write', 'os_lifecycle_harness_execution_enablement', 'real_os_verified_evidence_generation', 'real_os_verified_evidence_issuance', 'ci_real_os_job_execution', 'trusted_human_key_enablement', 'actual_signal_zero_probe', 'real_os_binding_execution_enablement', 'real_os_primitive_release', 'repository_settings_change'],
};
// RETIRED on 2026-11-06 by the synthetic product E2E CLI code-only migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Task B B2 HS-01 CWD preflight, CODE ONLY (Human Decision B2_HS01_CWD_PREFLIGHT_CODE_ONLY_AUTHORIZED, 2026-11-06,
// basis = reviewed commit 9be4aaf, CI 42208938025 SUCCESS). The binding records its own CWD contract and directory
// identity in the HS-01 trace (CWD_CONTRACT_BOUND), the entry checks it and the primitive / trace pairing before the
// start. All 53 earlier denied items stay denied in the same order (no real process start, no signal, no real-OS job,
// no real primitive release, no repository settings change).
const TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY_AUTHORIZATION = {
  scope: 'TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY',
  basis: {b2Hs01ExecutionEntryReviewedCommit: '9be4aaff1bfb90464d1af9c49197b070263b8b72', authorizedBy: 'human', date: '2026-11-06'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'hs01_binding_cwd_contract_attestation_source_change', 'hs01_primitive_trace_pairing_preflight', 'hs01_event_chain_cwd_contract_update', 'fake_os_primitive_tests', 'synthetic_fault_injection', 'test_tempdir_ledger_io', 'next_human_gate_proposal_documentation', 'task_b_design_alignment', 'task_b_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement', 'production_vm_config_write', 'trusted_wall_clock_enablement', 'production_ownership_journal_write', 'os_lifecycle_harness_execution_enablement', 'real_os_verified_evidence_generation', 'real_os_verified_evidence_issuance', 'ci_real_os_job_execution', 'trusted_human_key_enablement', 'actual_signal_zero_probe', 'real_os_binding_execution_enablement', 'real_os_primitive_release', 'repository_settings_change'],
};
// RETIRED on 2026-11-07 by the synthetic CLI CI integration code-only migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Synthetic product E2E CLI, CODE ONLY (Human Decision ACCEPTED_WITH_CONDITIONS, 2026-11-06 JST, basis = reviewed
// commit 9e473d5). A synthetic verification demo CLI over the existing Verifier API with a bundled static fixture. Its
// runner_recorded values are Task A fixture values only; the CLI never mints them, never runs candidate / target code
// and never promotes synthetic evidence to measured. All 53 earlier denied items stay denied in the same order; six more
// are appended (CLI runner_recorded minting, candidate / target execution, Verifier or contract change, measured
// promotion, Task B runner-controller integration, CI workflow or root npm script integration).
const SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY_AUTHORIZATION = {
  scope: 'SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY',
  basis: {b2Hs01CwdPreflightReviewedCommit: '9e473d5a579f031d32b36f045225fcc470ca5407', authorizedBy: 'human', date: '2026-11-06'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'synthetic_cli_entry_code_only', 'synthetic_four_cell_fixture_authoring', 'synthetic_evidence_bundle_write_and_reload', 'verifier_core_public_api_consumption', 'synthetic_invalid_candidate_rejection', 'synthetic_bundle_tamper_rejection', 'synthetic_result_labelling', 'synthetic_cli_tests', 'synthetic_fault_injection', 'test_tempdir_ledger_io', 'next_human_gate_proposal_documentation', 'synthetic_cli_traceability', 'kiro_development_evidence'],
  denied: ['runner_agent', 'full_runner_execution_engine', 'child_process_spawn', 'lima_invocation', 'real_lima_transport_execution', 'vm_lifecycle_execution', 'network_access', 'guest_execution', 'node_runtime_download', 'node_runtime_execution', 'production_target_execution', 'real_user_project_execution', 'production_private_ledger_write', 'real_execution_gate_enablement', 'one_vm_smoke_execution', 'full_probe_execution', 'b2_entry_probe_execution', 'measured_pass', 'measured_verification_enablement', 'measured_evidence_generation_or_change', 'aws', 'git_push', 'pr_merge', 'candidate_generator', 'automatic_phantom_generation', 'engagement_extractor_implementation', 'observation_extractor_registry_implementation', 'runrecord_full_acquisition', 'dependency_materialization_pipeline', 'sharing', 'ui', 'github_integration_product_feature', 'public_verification_summary_generation', 'real_world_bug_e2e', 'b2_p2_and_later_execution_features', 'os_process_binding_execution', 'trust_anchor_or_signing_key_generation', 'actual_process_signal_delivery', 'actual_os_process_lifecycle_testing', 'approved_os_adapter_registration', 'production_capability_enablement', 'production_vm_config_write', 'trusted_wall_clock_enablement', 'production_ownership_journal_write', 'os_lifecycle_harness_execution_enablement', 'real_os_verified_evidence_generation', 'real_os_verified_evidence_issuance', 'ci_real_os_job_execution', 'trusted_human_key_enablement', 'actual_signal_zero_probe', 'real_os_binding_execution_enablement', 'real_os_primitive_release', 'repository_settings_change', 'cli_runner_recorded_minting', 'in_process_candidate_or_target_execution', 'task_a_verifier_or_contract_change', 'synthetic_evidence_promotion_to_measured', 'runner_controller_integration', 'ci_workflow_or_root_test_script_integration'],
};
// RETIRED on 2026-11-07 by the Phantom Studio client UI code-only migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Synthetic CLI CI integration, CODE ONLY (Human Decision ACCEPTED_WITH_CONDITIONS, 2026-11-07 JST, basis = reviewed
// commit e44d1bd). The synthetic CLI tests and type check join the existing root `test` and `typecheck` scripts, so the
// unchanged verify.yml runs them. All 59 earlier denied items stay in the same order, including
// ci_workflow_or_root_test_script_integration. Its only exception is recorded exactly in deniedExceptions: the two
// script values below (before -> after) and nothing else. Six denied items are appended that spell out what the
// denied item still covers (workflow change, script set change, any other script change, other package.json fields,
// dependency addition, package-lock change).
const SYNTHETIC_CLI_CI_INTEGRATION_DENIED_EXCEPTIONS = [{
  denied: 'ci_workflow_or_root_test_script_integration',
  deniedScope: 'Any CI workflow change and any root npm script change that adds tests or type checks to CI.',
  exceptionAllowed: ['root_npm_test_script_synthetic_cli_inclusion', 'root_typecheck_script_synthetic_cli_inclusion'],
  exceptionScope: 'Only these two value changes in package.json. Every other part of the denied item stays denied.',
  file: 'package.json',
  scriptChanges: [
    {script: 'test',
      before: 'node --test "packages/verifier-core/test/**/*.test.ts" "packages/runner-controller/test/**/*.test.ts"',
      after: 'node --test "packages/verifier-core/test/**/*.test.ts" "packages/runner-controller/test/**/*.test.ts" "packages/synthetic-cli/test/**/*.test.ts"'},
    {script: 'typecheck',
      before: 'tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json',
      after: 'tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json'},
  ],
  stillDenied: ['ci_workflow_change', 'root_npm_script_set_change', 'root_npm_script_change_beyond_synthetic_cli_inclusion', 'package_json_non_script_change', 'dependency_addition', 'package_lock_change'],
}];
const SYNTHETIC_CLI_CI_INTEGRATION_CODE_ONLY_AUTHORIZATION = {
  scope: 'SYNTHETIC_CLI_CI_INTEGRATION_CODE_ONLY',
  basis: {syntheticCliReadmeReviewedCommit: 'e44d1bd11d7b93c1bc322bd554922d11e237da63', authorizedBy: 'human', date: '2026-11-07'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'root_npm_test_script_synthetic_cli_inclusion', 'root_typecheck_script_synthetic_cli_inclusion', 'readme_verification_state_correction', 'synthetic_cli_tests', 'test_tempdir_ledger_io', 'next_human_gate_proposal_documentation', 'kiro_development_evidence'],
  denied: [...SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY_AUTHORIZATION.denied, 'ci_workflow_change', 'root_npm_script_set_change', 'root_npm_script_change_beyond_synthetic_cli_inclusion', 'package_json_non_script_change', 'dependency_addition', 'package_lock_change'],
  deniedExceptions: SYNTHETIC_CLI_CI_INTEGRATION_DENIED_EXCEPTIONS,
};
// RETIRED on 2026-11-09 by the Core Generator code-only migration: kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Phantom Studio client UI, CODE ONLY (Human Decision ACCEPTED_WITH_CONDITIONS, 2026-11-07 JST, basis = CI-verified
// commit f52cad0, Policy v2). The Electron + React client under apps/studio over the existing Verifier and the
// Synthetic Bundle format. All 65 earlier denied items stay in the same order and 16 are appended. Seven denied items
// get a narrow exception recorded exactly in deniedExceptions (ui, dependency_addition, package_lock_change,
// package_json_non_script_change, ci_workflow_or_root_test_script_integration,
// root_npm_script_change_beyond_synthetic_cli_inclusion, child_process_spawn). REAL_OS, VM, Runner, generator,
// measured PASS, network access, sharing, push and merge stay denied without exception.
const PHANTOM_STUDIO_CLIENT_UI_DENIED_EXCEPTIONS = [{"denied":"ui","deniedScope":"Any user interface.","exceptionAllowed":["studio_electron_main_process","studio_preload_typed_ipc","studio_react_renderer","studio_design_system","studio_screens","studio_approved_assets","studio_state_driven_animation","studio_local_settings_persistence","studio_visual_review_screenshots","studio_macos_packaging_local","studio_target_conditions_explicit_save"],"exceptionScope":"The Phantom Studio Electron client under apps/studio only. The renderer never decides a verdict; unavailable backend operations stay disabled with their reason.","paths":["apps/studio/**"]},{"denied":"dependency_addition","deniedScope":"Any new dependency.","exceptionAllowed":["approved_dependency_installation_by_human"],"exceptionScope":"Only these exact direct dependencies of apps/studio, installed by the human. Root dependencies are unchanged.","file":"apps/studio/package.json","dependencies":{"react":"19.3.1","react-dom":"19.3.1","@fontsource/cinzel-decorative":"5.3.0","@fontsource/cormorant-garamond":"5.3.0","@fontsource/inter":"5.3.0","@fontsource/jetbrains-mono":"5.3.0"},"devDependencies":{"electron":"45.2.3","@types/react":"19.3.0","@types/react-dom":"19.3.0","vite":"8.3.6","@vitejs/plugin-react":"6.2.1","vitest":"5.1.0","happy-dom":"21.0.4","@testing-library/react":"16.3.3","@testing-library/dom":"10.4.2","@testing-library/user-event":"14.6.8","@playwright/test":"1.65.0","axe-core":"4.14.0","electron-builder":"26.18.0"}},{"denied":"package_lock_change","deniedScope":"Any change to package-lock.json.","exceptionAllowed":["approved_dependency_installation_by_human"],"exceptionScope":"Only the change produced by installing the approved apps/studio dependencies. Every installed entry is resolved from the registry with an integrity hash.","file":"package-lock.json","registry":"https://registry.npmjs.org/"},{"denied":"package_json_non_script_change","deniedScope":"Any change to root package.json outside its scripts.","exceptionAllowed":["root_workspace_registration_apps_studio"],"exceptionScope":"Only appending apps/studio to the root workspaces.","file":"package.json","field":"workspaces","before":["packages/verifier-core","packages/runner-controller"],"after":["packages/verifier-core","packages/runner-controller","apps/studio"]},{"denied":"ci_workflow_or_root_test_script_integration","deniedScope":"Any CI workflow change and any root npm script change that adds tests or type checks to CI.","exceptionAllowed":["root_test_script_studio_inclusion","root_typecheck_script_studio_inclusion"],"exceptionScope":"Only these two script value changes in package.json. Workflows stay unchanged.","file":"package.json","scriptChanges":[{"script":"test","before":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\"","after":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\" && vitest run --root apps/studio"},{"script":"typecheck","before":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json","after":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json && tsc -p apps/studio/tsconfig.electron.json && tsc -p apps/studio/tsconfig.renderer.json"}]},{"denied":"root_npm_script_change_beyond_synthetic_cli_inclusion","deniedScope":"Any root npm script change other than the synthetic CLI inclusion.","exceptionAllowed":["root_test_script_studio_inclusion","root_typecheck_script_studio_inclusion"],"exceptionScope":"Only these two script value changes in package.json. The script set is unchanged.","file":"package.json","scriptChanges":[{"script":"test","before":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\"","after":"node --test \"packages/verifier-core/test/**/*.test.ts\" \"packages/runner-controller/test/**/*.test.ts\" \"packages/synthetic-cli/test/**/*.test.ts\" && vitest run --root apps/studio"},{"script":"typecheck","before":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json","after":"tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json && tsc -p apps/studio/tsconfig.electron.json && tsc -p apps/studio/tsconfig.renderer.json"}]},{"denied":"child_process_spawn","deniedScope":"Starting any child process.","exceptionAllowed":["studio_electron_launch_tests"],"exceptionScope":"Only Playwright under apps/studio/test/e2e launching Phantom Studio (unpackaged Electron or the locally packaged app), run by the human. Product code never starts a process.","paths":["apps/studio/test/e2e/**"]}];
const PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY_AUTHORIZATION = {
  scope: "PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY",
  basis: {"syntheticCliCiVerifiedCommit":"f52cad0dfe863fa520cb6dd9b0e60703529ffb31","authorizedBy":"human","date":"2026-11-07"},
  allowed: ["authorization_policy_migration","previous_policy_freezing","studio_electron_main_process","studio_preload_typed_ipc","studio_react_renderer","studio_design_system","studio_screens","studio_approved_assets","studio_state_driven_animation","studio_local_settings_persistence","synthetic_bundle_read_adapter","runner_adapter_interface_only","studio_unit_component_ipc_tests","studio_accessibility_tests","studio_electron_launch_tests","studio_visual_review_screenshots","studio_macos_packaging_local","root_workspace_registration_apps_studio","approved_dependency_installation_by_human","root_test_script_studio_inclusion","root_typecheck_script_studio_inclusion","studio_documentation","next_human_gate_proposal_documentation","kiro_development_evidence","test_tempdir_ledger_io","studio_target_conditions_explicit_save"],
  denied: [...SYNTHETIC_CLI_CI_INTEGRATION_CODE_ONLY_AUTHORIZATION.denied, ...["renderer_verdict_generation","renderer_evidence_mutation","renderer_node_integration","renderer_arbitrary_command_execution","ipc_unlisted_or_unvalidated_channel","external_navigation_or_remote_content","file_access_outside_user_selected_bundle_settings_or_saved_draft","runner_adapter_execution","ui_backend_operation_simulation","unapproved_or_generated_asset_substitution","auto_update","telemetry_or_crash_report_upload","developer_id_signing_or_notarization","installer_publication_or_release_upload","dependency_outside_approved_list","studio_ci_electron_e2e_without_workflow_gate"]],
  deniedExceptions: PHANTOM_STUDIO_CLIENT_UI_DENIED_EXCEPTIONS,
};
// RETIRED by the Runner Integration code-only migration (Stage 2A): kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
// Core Generator, CODE ONLY (Stage 1 of docs/design/core/policy-migration-proposal.md, Human Decision
// CORE_GENERATOR_CODE_ONLY_CONDITIONALLY_AUTHORIZED, 2026-11-09, basis = Stage 1 migration proposal commit 9203039;
// the design reviewed in 568fb59 is unchanged). A deterministic Candidate Generator under packages/candidate-generator: interface, input validation,
// deterministic transformation, artifact manifest, provenance, independence checks, admission decision, a hand-written
// synthetic reference fixture, unit tests and test temporary directories. All 81 earlier denied items stay in the same
// order and 13 are appended. Three denied items get a narrow exception recorded exactly in deniedExceptions
// (candidate_generator for packages/candidate-generator/** only, and the two root script items for one append each).
// The Phantom Studio exceptions are not carried over: apps/studio, dependencies, the lockfile, workspaces and every child
// process (including the Studio e2e launch) stay denied. Generated code is never executed, imported or evaluated.
const CORE_GENERATOR_TEST_BEFORE = 'node --test "packages/verifier-core/test/**/*.test.ts" "packages/runner-controller/test/**/*.test.ts" "packages/synthetic-cli/test/**/*.test.ts" && vitest run --root apps/studio';
const CORE_GENERATOR_TYPECHECK_BEFORE = 'tsc -p packages/verifier-core/tsconfig.json && tsc -p packages/runner-controller/tsconfig.json && tsc -p packages/synthetic-cli/tsconfig.json && tsc -p apps/studio/tsconfig.electron.json && tsc -p apps/studio/tsconfig.renderer.json';
const CORE_GENERATOR_SCRIPT_CHANGES = [
  {script: 'test', before: CORE_GENERATOR_TEST_BEFORE, after: `${CORE_GENERATOR_TEST_BEFORE} && node --test "packages/candidate-generator/test/**/*.test.ts"`},
  {script: 'typecheck', before: CORE_GENERATOR_TYPECHECK_BEFORE, after: `${CORE_GENERATOR_TYPECHECK_BEFORE} && tsc -p packages/candidate-generator/tsconfig.json`},
];
const CORE_GENERATOR_EXCEPTION_ITEMS = ['candidate_generator_interface', 'candidate_generator_input_validation',
  'candidate_generator_deterministic_transformation', 'candidate_generator_artifact_manifest',
  'candidate_generator_provenance', 'candidate_generator_independence_checks', 'candidate_generator_admission_decision',
  'candidate_reference_fixture_authoring', 'candidate_generator_unit_tests', 'generator_test_tempdir_io'];
const CORE_GENERATOR_DENIED_EXCEPTIONS = [
  {denied: 'candidate_generator', deniedScope: 'Any Candidate Generator.',
    exceptionAllowed: CORE_GENERATOR_EXCEPTION_ITEMS,
    exceptionScope: 'Deterministic Candidate Generator code under packages/candidate-generator only. Inputs are the hand-written synthetic fixtures under packages/candidate-generator/fixtures; outputs are written only to test temporary directories. Generated files and reference fixtures are data: never executed, imported, required or evaluated. No model, network, process, Runner, Lima or VM. Admission is a data decision and never a permission to execute.',
    paths: ['packages/candidate-generator/**']},
  {denied: 'ci_workflow_or_root_test_script_integration', deniedScope: 'Any CI workflow change and any root npm script change that adds tests or type checks to CI.',
    exceptionAllowed: ['root_test_script_generator_inclusion', 'root_typecheck_script_generator_inclusion'],
    exceptionScope: 'Only these two script value changes in package.json (append only). Workflows stay unchanged.',
    file: 'package.json', scriptChanges: CORE_GENERATOR_SCRIPT_CHANGES},
  {denied: 'root_npm_script_change_beyond_synthetic_cli_inclusion', deniedScope: 'Any root npm script change other than the synthetic CLI inclusion.',
    exceptionAllowed: ['root_test_script_generator_inclusion', 'root_typecheck_script_generator_inclusion'],
    exceptionScope: 'Only these two script value changes in package.json (append only). The script set is unchanged.',
    file: 'package.json', scriptChanges: CORE_GENERATOR_SCRIPT_CHANGES},
];
const CORE_GENERATOR_CODE_ONLY_AUTHORIZATION = {
  scope: 'CORE_GENERATOR_CODE_ONLY',
  basis: {coreDesignProposalCommit: '9203039087e3af975669b3b23200adbd72d7feea', authorizedBy: 'human', date: '2026-11-09'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', ...CORE_GENERATOR_EXCEPTION_ITEMS.slice(0, 8),
    'verifier_core_public_api_consumption', ...CORE_GENERATOR_EXCEPTION_ITEMS.slice(8),
    'root_test_script_generator_inclusion', 'root_typecheck_script_generator_inclusion',
    'candidate_generator_documentation', 'next_human_gate_proposal_documentation', 'kiro_development_evidence'],
  denied: [...PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY_AUTHORIZATION.denied, 'generated_candidate_execution',
    'generated_candidate_import_or_evaluation', 'reference_fixture_execution', 'generator_model_or_api_connectivity',
    'reference_source_copy_as_generated_candidate', 'independence_claim_from_digest_only',
    'generator_input_outside_declared_fixtures', 'generator_write_outside_test_tempdir',
    'candidate_admission_as_execution_permission', 'generated_candidate_promotion_to_verified_or_shareable',
    'apps_studio_change', 'packaging_or_distribution', 'protected_or_ignored_path_access'],
  deniedExceptions: CORE_GENERATOR_DENIED_EXCEPTIONS,
};
// Runner Integration, CODE ONLY (Stage 2A of docs/design/core/stage2/README.md; Human Decision H0 fixed the stage
// order; Stage 2A conditionally approved with H-06, H-09, H-10 and H-16 (basis = proposal commit a47ec50), 2026-11-09). Code and non-executing tests that connect the Stage 1 Candidate artifact to the existing B2
// Runner Controller: contract types, artifact handoff, runtime bundle assembly, fixture-only dependency
// materialization, closed Lima copy / shell argv construction (built, never run), guest Runner Agent and engagement
// observer source (never run), observation extraction and RunRecord assembly over synthetic facts, the schema of a
// candidate-run Human Authorization (verification stays REFUSED), and the generator / fixture alignment. All 94
// earlier denied items stay in the same order and 10 are appended. Seven denied items get a narrow exception recorded
// exactly in deniedExceptions. Nothing is executed: no Lima, VM, guest, process, network, Candidate or reference run,
// and the B2 execution constants (REAL_EXECUTION_ENABLED, LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED,
// TRUSTED_WALL_CLOCK_AVAILABLE, PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED and
// the empty trusted key list) stay unchanged. Stage 2B (isolated runtime validation), 2C (Candidate execution) and
// Stage 3 (measured evidence issuance) are separate migrations.
const RUNNER_INTEGRATION_RC_PATHS = ['packages/runner-controller/**'];
const RUNNER_INTEGRATION_CONTROLLER_ITEMS = ['runner_integration_contract_types', 'candidate_artifact_handoff',
  'candidate_runtime_bundle_assembly', 'lima_copy_shell_command_construction', 'candidate_run_authorization_schema',
  'runner_integration_unit_tests', 'test_tempdir_ledger_io'];
const RUNNER_INTEGRATION_DENIED_EXCEPTIONS = [
  {denied: 'candidate_generator', deniedScope: 'Any Candidate Generator.',
    exceptionAllowed: ['generator_runner_contract_alignment', 'candidate_reference_fixture_authoring', 'generator_test_tempdir_io'],
    exceptionScope: 'Only aligning the existing deterministic generator under packages/candidate-generator with the Runner contract (stdout-json/v1 observations, Runner-supplied scenario input, closed extractor and method ids), amending its hand-written synthetic fixtures (package manifests, a reference driver), and its tests writing to test temporary directories. Generated files and fixtures are data: never executed, imported, required or evaluated. No model, network, process, Runner, Lima or VM.',
    paths: ['packages/candidate-generator/**']},
  {denied: 'runner_agent', deniedScope: 'Any Runner Agent.',
    exceptionAllowed: ['guest_runner_agent_source'],
    exceptionScope: 'Only the source of the guest Runner Agent under packages/runner-controller, checked statically and with fake facts. It is never copied into a VM, started or executed.',
    paths: RUNNER_INTEGRATION_RC_PATHS},
  {denied: 'engagement_extractor_implementation', deniedScope: 'Any engagement extractor.',
    exceptionAllowed: ['engagement_observer_source'],
    exceptionScope: 'Only the engagement observer and trace parser source under packages/runner-controller, tested on synthetic trace text. No tracer is started.',
    paths: RUNNER_INTEGRATION_RC_PATHS},
  {denied: 'observation_extractor_registry_implementation', deniedScope: 'Any observation extractor registry.',
    exceptionAllowed: ['observation_extraction_code'],
    exceptionScope: 'Only the closed extractor registry of design.md 9.1 under packages/runner-controller, tested on synthetic bytes. No process output is read.',
    paths: RUNNER_INTEGRATION_RC_PATHS},
  {denied: 'runrecord_full_acquisition', deniedScope: 'Acquiring RunRecords from runs.',
    exceptionAllowed: ['runrecord_assembly_code'],
    exceptionScope: 'Only assembling Task A RunRecords from synthetic facts under packages/runner-controller, validated with the Task A public API. evidenceClass measured is never emitted.',
    paths: RUNNER_INTEGRATION_RC_PATHS},
  {denied: 'dependency_materialization_pipeline', deniedScope: 'Any dependency materialization.',
    exceptionAllowed: ['fixture_dependency_materialization_code'],
    exceptionScope: 'Only building the TargetArtifactManifest and the read-only dependency tree of a synthetic package from the generator fixtures, in memory or in test temporary directories. No registry, lockfile install, network or script.',
    paths: RUNNER_INTEGRATION_RC_PATHS},
  {denied: 'runner_controller_integration', deniedScope: 'Integrating the Runner Controller with other packages.',
    exceptionAllowed: RUNNER_INTEGRATION_CONTROLLER_ITEMS,
    exceptionScope: 'Only code and non-executing tests under packages/runner-controller connecting the Candidate artifact to the Controller (contract types, artifact handoff, runtime bundle, Lima copy / shell argv construction, candidate-run authorization schema). Every execution gate stays REFUSED and every execution constant stays unchanged.',
    paths: RUNNER_INTEGRATION_RC_PATHS},
];
// RETIRED by the Runner Runtime Validation one-VM migration (Stage 2B): kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
const RUNNER_INTEGRATION_CODE_ONLY_AUTHORIZATION = {
  scope: 'CORE_RUNNER_INTEGRATION_CODE_ONLY',
  basis: {stage2ProposalCommit: 'a47ec50f7fea20e3a00c570c37ca898fade7c548', authorizedBy: 'human', date: '2026-11-09'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'runner_integration_contract_types',
    'candidate_artifact_handoff', 'candidate_runtime_bundle_assembly', 'fixture_dependency_materialization_code',
    'lima_copy_shell_command_construction', 'guest_runner_agent_source', 'engagement_observer_source',
    'observation_extraction_code', 'runrecord_assembly_code', 'candidate_run_authorization_schema',
    'generator_runner_contract_alignment', 'candidate_reference_fixture_authoring', 'runner_integration_unit_tests',
    'generator_test_tempdir_io', 'test_tempdir_ledger_io', 'runner_integration_documentation',
    'next_human_gate_proposal_documentation', 'kiro_development_evidence'],
  denied: [...CORE_GENERATOR_CODE_ONLY_AUTHORIZATION.denied, 'runner_integration_execution_constant_change',
    'guest_agent_execution', 'registry_dependency_materialization', 'measured_runrecord_emission',
    'expected_observation_substitution', 'reference_snapshot_in_candidate_vm', 'candidate_run_authorization_enablement',
    'isolated_runtime_validation_execution', 'real_candidate_execution', 'measured_evidence_issuance'],
  deniedExceptions: RUNNER_INTEGRATION_DENIED_EXCEPTIONS,
};
// Runner Runtime Validation, ONE VM (Stage 2B of docs/design/core/stage2/README.md; decision package
// docs/design/core/stage2/stage2b-decision-package.md). Controlled isolation validation only: one fresh Lima 2.2.1 vz VM,
// one deterministic synthetic workload written for this purpose (never a generated Candidate, never the reference
// application), through the RUNTIME_VALIDATION_1VM operation, run by a human in a Terminal (H-05) with a signed,
// single-use Human Authorization (H-03). All 104 earlier denied items stay in the same order and 10 are appended. The
// execution-related denied items get exactly one exception each, scoped to that operation; Candidate / reference
// execution, CANDIDATE_RUN, network, downloads, measured evidence, sharing and the Task A contract keep no exception.
// Retires the Runner Integration code-only authorization (frozen fixture
// tools/prep/fixtures/core-runner-integration-code-only-prep-policy.json).
const RUNTIME_VALIDATION_RC_PATHS = ['packages/runner-controller/**'];
const RUNTIME_VALIDATION_HUMAN_RUN_SCOPE = 'Only the RUNTIME_VALIDATION_1VM operation, started by a human in a macOS Terminal with a signed single-use Human Authorization consumed in the durable registry: one fresh Lima 2.2.1 vz VM from the approved image, the pinned Node.js 26.13.0 linux-arm64 runtime from the human-acquired archive (SHA-256 checked on the host and in the guest), the guest Runner Agent bound by its digest and one deterministic synthetic runtime-validation workload under packages/runner-controller, with exactly the Stage 2B limits (STAGE_2B_APPROVED_LIMITS, CPU included) applied and read back, only after evaluateReadiness returned GO, with the repository-external private data root and the designated temporary LIMA_HOME /private/tmp/prv2b[-id]. Never a generated Candidate, never the reference application, never more than one VM, never network inside the unit, never by Kiro.';
const RUNTIME_VALIDATION_GATE_SCOPE = 'Only wiring the existing B2 gates, OS adapter and capability for the RUNTIME_VALIDATION_1VM operation under packages/runner-controller, with tests that the CANDIDATE_RUN entry, CANDIDATE_RUN in CANDIDATE_OPERATIONS_ENABLED and the B2_SMOKE_1VM operation stay refused.';
const RUNTIME_VALIDATION_EXCEPTION_TABLE = {
  runner_agent: [['guest_agent_runtime_validation_enablement'], 'Only enabling the guest Runner Agent source for the RUNTIME_VALIDATION_1VM operation (enumerated operations, fixed invocation, strace only when already present, no tool installation).', ['packages/runner-controller/guest-agent/**']],
  child_process_spawn: 'RUN', lima_invocation: 'RUN', real_lima_transport_execution: 'RUN', vm_lifecycle_execution: 'RUN', guest_execution: 'RUN', node_runtime_execution: 'RUN',
  production_private_ledger_write: [['private_data_root_configuration'], 'Only the run ledgers, the private run registry (consumed nonces and the durable clock high-water mark: explicit one-time CLOCK_INITIALIZED, forward-only clock records, the clock head file) and the ownership journals of RUNTIME_VALIDATION_1VM runs under the human-chosen private data root outside the repository and outside temporary and cloud-synchronized folders (owner-only 0700, no symlink, closed layout, H-04); append-only, never deleted or rewritten by the Runner. Kiro never reads it.', ['packages/runner-controller/src/private-ledger-store.ts', 'packages/runner-controller/src/run-registry.ts', 'packages/runner-controller/src/ownership-journal.ts']],
  real_execution_gate_enablement: 'GATE', b2_p2_and_later_execution_features: 'RUN', os_process_binding_execution: 'RUN', actual_process_signal_delivery: 'RUN',
  approved_os_adapter_registration: 'GATE', production_capability_enablement: 'GATE', production_vm_config_write: 'RUN',
  trusted_wall_clock_enablement: [['host_clock_adapter_binding'], 'Only binding the macOS host system clock (wall clock and monotonic clock) to the host-clock adapter of RUNTIME_VALIDATION_1VM authorizations, in one isolated source module, under the documented local host / operator trust assumption (HP-03-a). It is never claimed as an independent trusted-time attestation. The 1000 ms uncertainty bound, the backward / discontinuity checks and the signed issuance time stay enforced.', ['packages/runner-controller/src/host-clock.ts', 'packages/runner-controller/src/host-clock-source.ts', 'packages/runner-controller/src/runtime-validation-authorization.ts', 'packages/runner-controller/test/boundary.test.ts']],
  production_ownership_journal_write: 'RUN',
  trusted_human_key_enablement: [['trusted_public_key_registration'], 'Only adding the Ed25519 public key that the human generated and keeps outside the repository for Stage 2B (key id hd-stage2b-runtime-validation-1, key validity at most 7 days) to TRUSTED_OPERATION_KEYS with operations exactly [RUNTIME_VALIDATION_1VM]. TRUSTED_HUMAN_AUTHORIZATION_KEYS (B2_SMOKE_1VM) stays empty. No private key in the repository, the workspace or Kiro.', ['packages/runner-controller/src/runtime-validation-authorization.ts']],
  actual_signal_zero_probe: 'RUN', real_os_binding_execution_enablement: 'GATE',
  runner_controller_integration: [['runtime_validation_entry_code', 'runtime_validation_workload_authoring', 'runtime_validation_unit_tests', 'test_tempdir_ledger_io'], 'Only the RUNTIME_VALIDATION_1VM entry, its deterministic synthetic workload (written for this purpose; not a Candidate template, not the reference application) and non-executing tests under packages/runner-controller. The Candidate run entry stays REFUSED.', RUNTIME_VALIDATION_RC_PATHS],
  runner_integration_execution_constant_change: 'GATE', guest_agent_execution: 'RUN', isolated_runtime_validation_execution: 'RUN',
};
// One exception per listed denied item, in the order of the denied list.
const RUNTIME_VALIDATION_DENIED_EXCEPTIONS = RUNNER_INTEGRATION_CODE_ONLY_AUTHORIZATION.denied
  .filter((d) => Object.hasOwn(RUNTIME_VALIDATION_EXCEPTION_TABLE, d))
  .map((d) => {
    const v = RUNTIME_VALIDATION_EXCEPTION_TABLE[d];
    const [allowed, scope, paths] = v === 'RUN' ? [['human_terminal_runtime_validation_one_vm'], RUNTIME_VALIDATION_HUMAN_RUN_SCOPE, RUNTIME_VALIDATION_RC_PATHS]
      : v === 'GATE' ? [['runtime_validation_gate_wiring'], RUNTIME_VALIDATION_GATE_SCOPE, RUNTIME_VALIDATION_RC_PATHS] : v;
    return {denied: d, deniedScope: `The denied item ${d} outside this exception.`, exceptionAllowed: [...allowed], exceptionScope: scope, paths: [...paths]};
  });
// RETIRED by the MVP node-local four-cell code-only migration (HD-0023): kept only in RETIRED_AUTHORIZATIONS_BY_PHASE.
const RUNTIME_VALIDATION_ONE_VM_AUTHORIZATION = {
  scope: 'CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM',
  // The Human approval is NOT recorded yet: these placeholders make the proposal non-activatable (authorizationMatchesPolicy
  // refuses any PENDING_HUMAN_APPROVAL value). At approval they are replaced by the human's decision record only.
  basis: {stage2bAuditClosureCommit: '6189dfdc22d1ec61edc036237e7050df61ba9a8b', authorizedBy: 'human', date: '2026-11-10', approvalRecord: 'HD-0001'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'runtime_validation_entry_code',
    'runtime_validation_workload_authoring', 'runtime_validation_gate_wiring', 'guest_agent_runtime_validation_enablement',
    'trusted_public_key_registration', 'host_clock_adapter_binding', 'private_data_root_configuration',
    'runtime_validation_unit_tests', 'test_tempdir_ledger_io', 'human_terminal_runtime_validation_one_vm',
    'sanitized_runtime_validation_evidence', 'runtime_validation_documentation', 'next_human_gate_proposal_documentation',
    'kiro_development_evidence'],
  denied: [...RUNNER_INTEGRATION_CODE_ONLY_AUTHORIZATION.denied, 'candidate_or_reference_execution_in_runtime_validation',
    'runtime_validation_more_than_one_vm', 'kiro_initiated_execution', 'guest_image_or_tool_installation',
    'guest_network_enablement', 'raw_private_output_in_repository', 'runtime_validation_authorization_reuse',
    'candidate_run_operation_enablement', 'stage2b_limit_change', 'clock_high_water_override'],
  deniedExceptions: RUNTIME_VALIDATION_DENIED_EXCEPTIONS,
};
// MVP node-local four-cell, CODE ONLY (Human Decision HD-0023, docs/design/core/stage2/decisions/HD-0023.md, decided by
// the human on 2026-11-17 at audited baseline ea0cce6). MVP product code (T0-T4), synthetic tests and static checks only.
// All 114 earlier denied items stay in the same order; none is removed and none is added. The 24 Runtime Validation
// exceptions are all dropped; exactly five path-bound code exceptions are set, in denied-list order. Every execution
// (real Candidate, reference, Lima, VM, Guest), every execution flag and gate, Measured PASS, network, sharing and the
// Task A contract keep no exception. Retires the Runner Runtime Validation one-VM authorization (frozen fixture
// tools/prep/fixtures/core-runner-runtime-validation-one-vm-prep-policy.json).
// HD-0024 (OFFLINE_PUBLIC_CASE_CODE_ONLY, decided by the human on 2026-11-17 at baseline fd29605) extends this live MVP
// authorization in place: phase, scope, basis and the 114 denied items are unchanged; one allowed item
// (offline_public_case_code) is added and bound to the existing candidate_generator and runner_controller_integration
// exceptions; the runner exception paths gain candidate-dependency-tree.ts and its unit test. No execution exception,
// no network, Registry Dependency Materialization stays denied.
const MVP_CASE_INTAKE_PATHS = ['packages/runner-controller/src/case-intake.ts', 'packages/runner-controller/src/four-cell-plan.ts',
  'packages/runner-controller/src/candidate-dependency-tree.ts',
  'packages/runner-controller/test/case-intake.test.ts', 'packages/runner-controller/test/four-cell-plan.test.ts',
  'packages/runner-controller/test/candidate-dependency-tree.test.ts',
  'packages/runner-controller/test/fixtures/case-intake/**'];
// HD-0025 (REAL_OSS_OFFLINE_CASE_CODE_ONLY, decided by the human on 2026-11-17 at baseline fbedae6) extends it the same
// way: one allowed item (real_oss_offline_case_code), bound only to the same two exceptions, with its own scope text
// appended after the HD-0024 text. Phase, scope, basis, the 114 denied items and every path list are unchanged.
const MVP_REAL_OSS_SCOPE = " HD-0025 (REAL_OSS_OFFLINE_CASE_CODE_ONLY): also the dependency-pure-function/v1 relation, Case Package v3 with an authored harness and classified attachments, over caller-supplied real public source bytes with declared, not verified, provenance. No network, no fetch, no registry dependency materialization, no execution.";
const MVP_OFFLINE_PUBLIC_SCOPE = ' HD-0024 (OFFLINE_PUBLIC_CASE_CODE_ONLY): also offline public-source case data handling of caller-supplied bytes with declared, not verified, provenance. No network, no fetch, no registry dependency materialization, no execution.';
const MVP_GENERATOR_PATHS = ['packages/candidate-generator/**'];
const MVP_STUDIO_PATHS = ['apps/studio/src/**', 'apps/studio/test/**'];
const MVP_EXCEPTION_TABLE = {
  candidate_generator: [['mvp_engine_code', 'offline_public_case_code', 'real_oss_offline_case_code', 'mvp_unit_tests'], 'Only deterministic relation extraction and transformation code under packages/candidate-generator, with synthetic tests. P1 is made by applying the same ChangeSet to P0. No model, no external API, no execution of a Candidate or of the reference.' + MVP_OFFLINE_PUBLIC_SCOPE + MVP_REAL_OSS_SCOPE, MVP_GENERATOR_PATHS],
  automatic_phantom_generation: [['mvp_engine_code'], 'Only deterministic generation code under packages/candidate-generator. No model, no external API, no execution of a Candidate or of the reference.', MVP_GENERATOR_PATHS],
  ui: [['mvp_studio_code'], 'Only displaying Plan, NOT_RUN, Generate and Compare states in Phantom Studio from the shared contracts. Nothing that has not run is shown as a success. No dependency addition, no Electron launch or packaging by Kiro.', MVP_STUDIO_PATHS],
  runner_controller_integration: [['mvp_case_intake_code', 'mvp_four_cell_plan_code', 'offline_public_case_code', 'real_oss_offline_case_code', 'mvp_unit_tests'], 'Only pure Case Intake and Four-Cell Plan functions and their non-executing tests under packages/runner-controller. The existing static boundary test rules are unchanged; every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED).' + MVP_OFFLINE_PUBLIC_SCOPE + MVP_REAL_OSS_SCOPE, MVP_CASE_INTAKE_PATHS],
  apps_studio_change: [['mvp_studio_code'], 'Only displaying Plan, NOT_RUN, Generate and Compare states in Phantom Studio from the shared contracts. Nothing that has not run is shown as a success. No dependency addition, no Electron launch or packaging by Kiro.', MVP_STUDIO_PATHS],
};
const MVP_DENIED_EXCEPTIONS = RUNTIME_VALIDATION_ONE_VM_AUTHORIZATION.denied
  .filter((d) => Object.hasOwn(MVP_EXCEPTION_TABLE, d))
  .map((d) => {
    const [allowed, scope, paths] = MVP_EXCEPTION_TABLE[d];
    return {denied: d, deniedScope: `The denied item ${d} outside this exception.`, exceptionAllowed: [...allowed], exceptionScope: scope, paths: [...paths]};
  });
const MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY_AUTHORIZATION = {
  scope: 'MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY',
  basis: {mvpAuditedBaselineCommit: 'ea0cce638e05edf24be01420ac33005e595a649b', authorizedBy: 'human', date: '2026-11-17', approvalRecord: 'HD-0023'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'mvp_case_intake_code', 'mvp_four_cell_plan_code',
    'mvp_engine_code', 'mvp_cli_code', 'mvp_studio_code', 'offline_public_case_code', 'real_oss_offline_case_code', 'mvp_unit_tests', 'mvp_test_tempdir_io',
    'mvp_documentation', 'kiro_development_evidence'],
  denied: [...RUNTIME_VALIDATION_ONE_VM_AUTHORIZATION.denied],
  deniedExceptions: MVP_DENIED_EXCEPTIONS,
};
// WP-B Reference Probe core, CODE ONLY (Human Decision HD-0027, docs/design/core/stage2/decisions/HD-0027.md, decided by
// the human on 2026-11-18 at approved baseline ee7df15). Only three pure modules (plan, integrity binding, authorization
// schema / core) and their non-executing tests. All 114 earlier denied items stay in the same order; five are appended.
// None of the five MVP exceptions is carried over; exactly one path-bound code exception is set. Every execution
// (Reference, Candidate, Lima, VM, Guest, harness), every execution flag, gate, permit and the Controller keep no
// exception. Retires the MVP node-local four-cell code-only authorization (frozen fixture
// tools/prep/fixtures/mvp-node-local-four-cell-code-only-prep-policy.json).
const REFERENCE_PROBE_CORE_PATHS = ['packages/runner-controller/src/reference-probe-plan.ts',
  'packages/runner-controller/src/reference-probe-binding.ts',
  'packages/runner-controller/src/reference-probe-authorization.ts',
  'packages/runner-controller/test/reference-probe-*.test.ts'];
const REFERENCE_PROBE_CORE_CODE_ONLY_AUTHORIZATION = {
  scope: 'REFERENCE_PROBE_CORE_CODE_ONLY',
  basis: {referenceProbeBaselineCommit: 'ee7df153b08e7d8541f3c6ef693ec3211602948e', authorizedBy: 'human', date: '2026-11-18', approvalRecord: 'HD-0027'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'reference_probe_plan_code',
    'reference_probe_integrity_binding_code', 'reference_probe_authorization_schema_code', 'reference_probe_unit_tests',
    'reference_probe_static_boundary_tests', 'reference_probe_documentation', 'kiro_development_evidence'],
  denied: [...MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY_AUTHORIZATION.denied, 'reference_probe_execution',
    'reference_probe_operation_enablement', 'reference_probe_gate_or_permit_wiring', 'guest_reference_request_acceptance',
    'controller_trial_slot_source_change'],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['reference_probe_plan_code', 'reference_probe_integrity_binding_code', 'reference_probe_authorization_schema_code',
      'reference_probe_unit_tests', 'reference_probe_static_boundary_tests'],
    exceptionScope: 'HD-0027 (REFERENCE_PROBE_CORE_CODE_ONLY): only the pure Reference Probe Plan, Integrity Binding and Authorization Schema / Core modules under packages/runner-controller/src and their non-executing unit, static boundary and mutation tests, for the one fixed probe (real OSS strip-final-newline 3.0.0 -> 4.0.0, cell R1, scenario ctl-plain, trial 1, ENVIRONMENT_PROBE_ONLY). No executor, no Guest Agent, Controller, Run Permit or Gate change, no transport, no export from the package entry, no trust anchor, no clock. The production verifier is always REFUSED; every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED). Nothing is executed.',
    paths: REFERENCE_PROBE_CORE_PATHS,
  }],
};
// HD-0027-A1 (Reference Probe T1 Boundary Addendum, decided by the human on 2026-11-18 at Phase 1 commit b5240f0):
// the same scope and the same 119 denied items; one allowed item (reference_probe_t1_boundary_amendment) is added and
// bound only to the existing runner_controller_integration exception, whose paths gain exactly the Four-Cell Plan test
// (the T1 safety boundary: reference-probe-plan.ts becomes its only permitted importer). No execution exception.
// Retires the HD-0027 Phase 1 authorization (frozen fixture tools/prep/fixtures/reference-probe-core-code-only-prep-policy.json).
const REFERENCE_PROBE_CORE_A1_SCOPE = ' HD-0027-A1: also the limited T1 safety boundary change in packages/runner-controller/test/four-cell-plan.test.ts: reference-probe-plan.ts is the only module that may import case-intake.ts and four-cell-plan.ts, and only for the issued Case Intake check and the Four-Cell Plan Draft; every other module and the package entry stay refused, and the change is tested in both directions. No execution.';
const REFERENCE_PROBE_CORE_A1_AUTHORIZATION = {
  scope: 'REFERENCE_PROBE_CORE_CODE_ONLY',
  basis: {referenceProbeBaselineCommit: 'b5240f01fc0a3afffa996e7b6d077832ccdaae80', authorizedBy: 'human', date: '2026-11-18', approvalRecord: 'HD-0027-A1', parentApprovalRecord: 'HD-0027'},
  allowed: [...REFERENCE_PROBE_CORE_CODE_ONLY_AUTHORIZATION.allowed.slice(0, 7), 'reference_probe_t1_boundary_amendment', ...REFERENCE_PROBE_CORE_CODE_ONLY_AUTHORIZATION.allowed.slice(7)],
  denied: [...REFERENCE_PROBE_CORE_CODE_ONLY_AUTHORIZATION.denied],
  deniedExceptions: REFERENCE_PROBE_CORE_CODE_ONLY_AUTHORIZATION.deniedExceptions.map((e) => ({
    ...e,
    exceptionAllowed: [...e.exceptionAllowed, 'reference_probe_t1_boundary_amendment'],
    exceptionScope: e.exceptionScope + REFERENCE_PROBE_CORE_A1_SCOPE,
    paths: [...e.paths, 'packages/runner-controller/test/four-cell-plan.test.ts'],
  })),
};
// WP-C C1 (Human Decision HD-0028, docs/design/core/stage2/decisions/HD-0028.md, decided by the human on 2026-11-18 at
// baseline 8742711): the policy for the C2 transfer supervision code only. All 119 earlier denied items stay in order;
// five are appended. None of the WP-B paths (reference-probe-*, four-cell-plan.test.ts) is carried over; exactly one
// path-bound code exception (runner_controller_integration) for the C2 files. No execution exception. Retires the
// HD-0027-A1 authorization (frozen fixture tools/prep/fixtures/reference-probe-core-code-only-a1-prep-policy.json).
const REFERENCE_PROBE_C2_PATHS = ['packages/runner-controller/src/lima-backend.ts',
  'packages/runner-controller/src/async-process-transport.ts',
  'packages/runner-controller/src/transfer-scope.ts',
  'packages/runner-controller/src/stepped-guest-agent.ts',
  'packages/runner-controller/src/testing/transfer-scope-for-tests.ts',
  'packages/runner-controller/src/testing/stepped-guest-for-tests.ts',
  'packages/runner-controller/test/transfer-scope.test.ts',
  'packages/runner-controller/test/transfer-supervision.test.ts',
  'packages/runner-controller/test/stepped-guest-backend.test.ts',
  'packages/runner-controller/test/transfer-scope-mutation.test.ts'];
const REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_AUTHORIZATION = {
  scope: 'REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_CODE_ONLY',
  basis: {referenceProbeC2BaselineCommit: '8742711c845e5684b7896d9418d1710221957607', authorizedBy: 'human', date: '2026-11-18', approvalRecord: 'HD-0028'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'transfer_scope_code', 'stepped_guest_backend_code',
    'transfer_supervision_unit_tests', 'transfer_supervision_static_boundary_tests', 'transfer_supervision_documentation', 'kiro_development_evidence'],
  denied: [...REFERENCE_PROBE_CORE_A1_AUTHORIZATION.denied, 'reference_probe_production_transport_factory', 'transfer_command_free_form',
    'stepped_guest_production_issuance', 'candidate_executor_refactor', 'gate_permit_or_controller_change'],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['transfer_scope_code', 'stepped_guest_backend_code', 'transfer_supervision_unit_tests', 'transfer_supervision_static_boundary_tests'],
    exceptionScope: 'HD-0028 (REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_CODE_ONLY): only the C2 transfer supervision code under packages/runner-controller (the TransportStep widening and the issued stepped guest branch in lima-backend.ts, the transfer branch and attachTransferScope in async-process-transport.ts, transfer-scope.ts, stepped-guest-agent.ts and their src/testing/ issuers) and its non-executing unit, static boundary and mutation tests. A transfer scope attaches only to a transport over a registered test process adapter; REAL_GATED never accepts a transfer. No production transport factory, no production stepped guest issuance, no free-form transfer command, no change of the Candidate executor, NO_GUEST_AGENT, the synchronous GuestAgent, the Gate, the Run Permit, the Controller or the guest Agent, no export from the package entry and no change of an existing test. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED). Nothing is executed.',
    paths: REFERENCE_PROBE_C2_PATHS,
  }],
};
// WP-C C3+C4 (Human Decision HD-0030, docs/design/core/stage2/decisions/HD-0030.md, decided by the human on 2026-11-18 at
// baseline 7f39d22): the policy for the C3 Reference Probe guest path and the C4 Authorization v2 / Integrity Binding,
// code only. All 124 earlier denied items stay in order; seven are appended. Exactly two path-bound exceptions:
// runner_controller_integration for the five new modules, their tests and the WP-B boundary test, and runner_agent for
// exactly the two guest Agent source files. No C2 path, WP-B module path or execution exception is carried over.
// Retires the HD-0028 C2 authorization (frozen fixture
// tools/prep/fixtures/reference-probe-c2-transfer-supervision-code-only-prep-policy.json).
const REFERENCE_PROBE_C3C4_PATHS = ['packages/runner-controller/src/reference-probe-request.ts',
  'packages/runner-controller/src/reference-probe-guest.ts',
  'packages/runner-controller/src/reference-probe-execution-binding.ts',
  'packages/runner-controller/src/reference-probe-integrity-observation.ts',
  'packages/runner-controller/src/reference-probe-authorization-v2.ts',
  'packages/runner-controller/test/reference-probe-request.test.ts',
  'packages/runner-controller/test/reference-probe-guest.test.ts',
  'packages/runner-controller/test/reference-probe-guest-acceptance.test.ts',
  'packages/runner-controller/test/reference-probe-authorization-v2.test.ts',
  'packages/runner-controller/test/reference-probe-c3c4-boundary.test.ts',
  'packages/runner-controller/test/reference-probe-c3c4-mutation.test.ts',
  'packages/runner-controller/test/support/reference-probe-c3c4-fixtures.ts',
  'packages/runner-controller/test/reference-probe-boundary.test.ts'];
const REFERENCE_PROBE_C3C4_GUEST_PATHS = ['packages/runner-controller/guest-agent/main.ts',
  'packages/runner-controller/guest-agent/protocol.ts'];
const REFERENCE_PROBE_C3C4_AUTHORIZATION = {
  scope: 'REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY',
  basis: {referenceProbeC3C4BaselineCommit: '7f39d22ed2c5b641b78db66afcdbfbcfc10e0f8d', authorizedBy: 'human', date: '2026-11-18', approvalRecord: 'HD-0030'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'reference_probe_guest_path_code', 'reference_probe_request_protocol_code',
    'reference_probe_execution_binding_code', 'reference_probe_authorization_v2_code', 'reference_probe_integrity_observation_code',
    'reference_probe_c3c4_unit_tests', 'reference_probe_c3c4_static_boundary_tests', 'reference_probe_c3c4_mutation_tests', 'wp_b_boundary_test_amendment',
    'guest_agent_reference_probe_path_source', 'guest_agent_per_operation_acceptance_source', 'reference_probe_c3c4_documentation', 'kiro_development_evidence'],
  denied: [...REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_AUTHORIZATION.denied, 'reference_probe_trust_anchor_registration', 'reference_probe_trusted_clock_binding',
    'reference_probe_nonce_consumption_wiring', 'reference_probe_production_staging_writer', 'guest_agent_operation_acceptance_enablement',
    'guest_agent_candidate_path_change', 'wp_b_golden_or_v1_contract_change'],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['reference_probe_guest_path_code', 'reference_probe_request_protocol_code', 'reference_probe_execution_binding_code',
      'reference_probe_authorization_v2_code', 'reference_probe_integrity_observation_code', 'reference_probe_c3c4_unit_tests',
      'reference_probe_c3c4_static_boundary_tests', 'reference_probe_c3c4_mutation_tests', 'wp_b_boundary_test_amendment'],
    exceptionScope: 'HD-0030 (REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY): only the five new Reference Probe modules under packages/runner-controller/src (the fixed probe request and its strict response parsers, the host stepped guest implementation of the 19 C2 transfer commands with an injected staging writer, the Execution Binding of the Draft and Execution identities, the read-only Integrity Observation of the eim-v2 tree, the guest Agent bytes and a caller-supplied runtime archive, and Authorization v2 with its strict schema, canonical encoding and fail-closed trust anchor, trusted clock and nonce checks), their non-executing unit, static boundary and mutation tests and test support, and the WP-B boundary test limited to admitting the new modules and checking the recomputed guest Agent tree digest. The guest is issued only by the existing TEST issuers; no production issuer, staging writer, trust anchor, clock binding or nonce consumption. The production verifier is always REFUSED. No change of the C2 transfer scope, stepped guest, backend, transport, the v1 Reference Probe modules, the Candidate executor, the Gate, the Run Permit, the Controller, the package entry or any golden value. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED). Nothing is executed.',
    paths: REFERENCE_PROBE_C3C4_PATHS,
  }, {
    denied: 'runner_agent',
    deniedScope: 'The denied item runner_agent outside this exception.',
    exceptionAllowed: ['guest_agent_reference_probe_path_source', 'guest_agent_per_operation_acceptance_source'],
    exceptionScope: 'HD-0030 (REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY): only the guest Runner Agent source of guest-agent/main.ts and guest-agent/protocol.ts: the fixed Reference Probe request format, its strict validation and its closed path, and per-operation acceptance flags RV_REQUESTS_ACCEPTED and REFERENCE_PROBE_REQUESTS_ACCEPTED declared false. AGENT_EXECUTION_ENABLED and CANDIDATE_REQUESTS_ACCEPTED stay false; the RUNTIME_VALIDATION_1VM and Candidate bodies, the launcher and the shell scripts are unchanged; no request is accepted. The source is never copied into a VM and never run. Nothing is executed.',
    paths: REFERENCE_PROBE_C3C4_GUEST_PATHS,
  }],
};
// WP-C C5+C6 (Human Decision HD-0031 and its addendum HD-0031-A1, docs/design/core/stage2/decisions/HD-0031.md, decided
// by the human on 2026-11-18 at baseline e41f0f5): the policy for the C5 Reference Probe Gate / Permit / Admission /
// one-slot Controller path and the C6 production chain boundary (transport authority, production Transfer Scope and
// stepped guest issuers, staging writer, orchestrator, recovery), code only. All 131 earlier denied items stay in order;
// four are appended. Eight path-bound exceptions, in the order of the design section 5 (8 of its 9 candidates; no
// reference_probe_trusted_clock_binding, because no trusted clock is bound): runner_controller_integration for exactly the
// changed and new files, and one narrow exception each for controller_trial_slot_source_change,
// gate_permit_or_controller_change, reference_probe_gate_or_permit_wiring, stepped_guest_production_issuance,
// reference_probe_production_transport_factory, reference_probe_production_staging_writer and
// reference_probe_nonce_consumption_wiring (code only; in production always REFUSED). No C2 / C3+C4 exception, no guest Agent path and no execution
// exception is carried over. Retires the HD-0030 C3+C4 authorization (frozen fixture
// tools/prep/fixtures/reference-probe-c3c4-guest-path-authorization-v2-code-only-prep-policy.json).
const RC = 'packages/runner-controller/';
const REFERENCE_PROBE_C5C6_PATHS = [
  'src/reference-probe-admission.ts', 'src/reference-probe-gate.ts', 'src/reference-probe-permit.ts', 'src/reference-probe-orchestrator.ts',
  'src/reference-probe-staging-writer.ts', 'src/testing/reference-probe-orchestrator-for-tests.ts', 'src/controller-core.ts', 'src/async-process-transport.ts',
  'src/transfer-scope.ts', 'src/stepped-guest-agent.ts',
  'test/reference-probe-admission.test.ts', 'test/reference-probe-gate-permit.test.ts', 'test/reference-probe-controller.test.ts', 'test/reference-probe-orchestrator.test.ts',
  'test/reference-probe-staging-writer.test.ts', 'test/reference-probe-production-refusal.test.ts', 'test/reference-probe-c5c6-boundary.test.ts',
  'test/reference-probe-c5c6-mutation.test.ts', 'test/support/reference-probe-c5c6-fixtures.ts',
  'test/boundary.test.ts', 'test/transfer-scope.test.ts', 'test/reference-probe-boundary.test.ts', 'test/reference-probe-c3c4-boundary.test.ts',
  'test/stage2b-authority-closure.test.ts', 'test/transfer-supervision.test.ts'].map((p) => RC + p);
const C5C6_TAIL = ' Code only: in production this is always REFUSED. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED). Nothing is executed.';
const REFERENCE_PROBE_C5C6_AUTHORIZATION = {
  scope: 'REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY',
  basis: {referenceProbeC5C6BaselineCommit: 'e41f0f5c6f74e29a8a86bb1c3248b1f1347498e5', authorizedBy: 'human', date: '2026-11-18', approvalRecord: 'HD-0031', addendumRecord: 'HD-0031-A1'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'probe_trial_slot_source_code', 'probe_admission_code', 'probe_gate_code', 'probe_permit_code',
    'probe_orchestrator_code', 'probe_transport_authority_code', 'production_transfer_scope_issuer_code', 'production_stepped_guest_issuer_code',
    'production_staging_writer_code', 'probe_recovery_code', 'c5c6_unit_tests', 'c5c6_static_boundary_tests', 'c5c6_mutation_tests',
    'existing_boundary_rule_amendment', 'hd_0029_retroactive_record', 'c5c6_documentation', 'kiro_development_evidence'],
  denied: [...REFERENCE_PROBE_C3C4_AUTHORIZATION.denied, 'reference_probe_operation_flag_change', 'probe_staging_write_authorization_change',
    'probe_transport_authority_enablement', 'existing_controller_path_behavior_change'],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['probe_trial_slot_source_code', 'probe_admission_code', 'probe_gate_code', 'probe_permit_code', 'probe_orchestrator_code',
      'probe_transport_authority_code', 'production_transfer_scope_issuer_code', 'production_stepped_guest_issuer_code', 'production_staging_writer_code',
      'probe_recovery_code', 'c5c6_unit_tests', 'c5c6_static_boundary_tests', 'c5c6_mutation_tests', 'existing_boundary_rule_amendment'],
    exceptionScope: 'HD-0031 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): only the five new Reference Probe modules under packages/runner-controller/src (the one-trial probe Admission, the Gate and the only Permit issuer, the single-use Permit record, the orchestrator with the probe slot guard, the staging writer) and their one src/testing/ wiring file, the one-slot probe path in controller-core.ts, the REAL_GATED_PROBE branch and its third construction site in async-process-transport.ts, the production issuers in transfer-scope.ts and stepped-guest-agent.ts, their non-executing unit, static boundary and mutation tests and test support, and the limited amendments of the six approved existing tests (HD-0031 and HD-0031-A1). The production entry is always REFUSED; no production permit, transport, scope, guest or staging root can exist. controller.ts, transport-authority.ts, the guest path and the package entry are unchanged.' + C5C6_TAIL,
    paths: REFERENCE_PROBE_C5C6_PATHS,
  }, {
    denied: 'controller_trial_slot_source_change',
    deniedScope: 'The denied item controller_trial_slot_source_change outside this exception.',
    exceptionAllowed: ['probe_trial_slot_source_code'],
    exceptionScope: 'HD-0031 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): only the probe trial slot source: REFERENCE_PROBE_TRIAL_SLOT (trial index 0, R1, ctl-plain, trial 1) in reference-probe-admission.ts, the ProbeTrialSource of runProbeControllerAsync in controller-core.ts (exactly one slot, trial index 0, else no ledger record) and the probe slot guard in reference-probe-orchestrator.ts that refuses any other slot before the VM, the unit and the target. The existing 48-trial Controller path, the Contract, the Ledger Schema and the Smoke Golden Digest are unchanged; existing_controller_path_behavior_change stays denied.' + C5C6_TAIL,
    paths: ['src/controller-core.ts', 'src/reference-probe-admission.ts', 'src/reference-probe-orchestrator.ts'].map((p) => RC + p),
  }, {
    denied: 'gate_permit_or_controller_change',
    deniedScope: 'The denied item gate_permit_or_controller_change outside this exception.',
    exceptionAllowed: ['probe_trial_slot_source_code', 'probe_gate_code', 'probe_permit_code', 'probe_orchestrator_code'],
    exceptionScope: 'HD-0031 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): only the separate Reference Probe Gate and Permit (reference-probe-gate.ts, reference-probe-permit.ts), the probe Controller entry and slot guard (reference-probe-orchestrator.ts) and the added one-slot probe path runProbeControllerAsync in controller-core.ts, which runs exactly trial index 0. The existing 48-trial Controller path, controller.ts, run-permit.ts and execution-gate.ts are unchanged; existing_controller_path_behavior_change stays denied.' + C5C6_TAIL,
    paths: ['src/controller-core.ts', 'src/reference-probe-gate.ts', 'src/reference-probe-permit.ts', 'src/reference-probe-orchestrator.ts'].map((p) => RC + p),
  }, {
    denied: 'reference_probe_gate_or_permit_wiring',
    deniedScope: 'The denied item reference_probe_gate_or_permit_wiring outside this exception.',
    exceptionAllowed: ['probe_gate_code', 'probe_permit_code', 'probe_orchestrator_code'],
    exceptionScope: 'HD-0031 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): only the wiring of the Reference Probe to its own Gate and single-use Permit: reference-probe-gate.ts (the only Permit issuer), reference-probe-permit.ts (the Permit record) and reference-probe-orchestrator.ts (the fixed order Gate, durable consumption, Permit, chain, Controller). The existing run-permit.ts and execution-gate.ts are not wired to the probe and are unchanged. The production Gate refuses while REFERENCE_PROBE_OPERATION_ENABLED is false and no trust anchor exists, so no production Permit can be issued; reference_probe_operation_flag_change stays denied.' + C5C6_TAIL,
    paths: ['src/reference-probe-gate.ts', 'src/reference-probe-permit.ts', 'src/reference-probe-orchestrator.ts'].map((p) => RC + p),
  }, {
    denied: 'stepped_guest_production_issuance',
    deniedScope: 'The denied item stepped_guest_production_issuance outside this exception.',
    exceptionAllowed: ['production_transfer_scope_issuer_code', 'production_stepped_guest_issuer_code'],
    exceptionScope: 'HD-0031 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): only the production issuers issueProductionTransferScope and issueProductionSteppedGuest, which refuse while REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED is false and otherwise need an issued PRODUCTION permit, the exact Execution Identity and Transfer Plan Digest and a PRODUCTION scope bound to that permit; a TEST scope never reaches a production transport and a PRODUCTION scope never reaches a TEST transport.' + C5C6_TAIL,
    paths: ['src/transfer-scope.ts', 'src/stepped-guest-agent.ts'].map((p) => RC + p),
  }, {
    denied: 'reference_probe_production_transport_factory',
    deniedScope: 'The denied item reference_probe_production_transport_factory outside this exception.',
    exceptionAllowed: ['probe_transport_authority_code'],
    exceptionScope: 'HD-0031 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): only the REAL_GATED_PROBE factory fromReferenceProbePermit in async-process-transport.ts, which constructs nothing unless REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED (false), an issued PRODUCTION Reference Probe permit with no transport bound and an approved OS adapter; REAL_GATED and the TEST transport are unchanged. probe_transport_authority_enablement stays denied.' + C5C6_TAIL,
    paths: [RC + 'src/async-process-transport.ts'],
  }, {
    denied: 'reference_probe_production_staging_writer',
    deniedScope: 'The denied item reference_probe_production_staging_writer outside this exception.',
    exceptionAllowed: ['production_staging_writer_code'],
    exceptionScope: 'HD-0031 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): only the staging writer code of reference-probe-staging-writer.ts (own private root outside the registry, exclusive no-follow create, owner and mode checks, size limits, residue audit, confirmed removal). PRODUCTION_STAGING_WRITE_AUTHORIZED stays false: only a test root under the OS tmpdir can be opened; probe_staging_write_authorization_change stays denied.' + C5C6_TAIL,
    paths: [RC + 'src/reference-probe-staging-writer.ts'],
  }, {
    denied: 'reference_probe_nonce_consumption_wiring',
    deniedScope: 'The denied item reference_probe_nonce_consumption_wiring outside this exception.',
    exceptionAllowed: ['probe_gate_code', 'probe_orchestrator_code', 'probe_recovery_code'],
    exceptionScope: 'HD-0031 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): only the wiring of the durable nonce, probe run id and clock high-water consumption through the existing run registry (beginRun) before the Permit, its re-verification and the crash recovery rules, in reference-probe-gate.ts and reference-probe-orchestrator.ts; exercised only on test registry roots. The registry, its format and the trust anchors are unchanged; no trusted clock is bound.' + C5C6_TAIL,
    paths: ['src/reference-probe-gate.ts', 'src/reference-probe-orchestrator.ts'].map((p) => RC + p),
  }],
};
// WP-C C6 final hardening (Human Decision HD-0032, docs/design/core/stage2/decisions/HD-0032.md, decided by the human on
// 2026-11-18 at baseline e5becfa): the five independent audit findings of the C5+C6 boundary, code only (production
// precondition before any registry / file, the backend's own REAL_GATED_PROBE rule, the ownership hold, the staging
// origin binding, the two-stage run watchdog with the Execution Fence). All 135 earlier denied items stay in order;
// three are appended. Five path-bound exceptions (the design's five; code only, in production always REFUSED), and a
// sixth appended by HD-0032-A1 (gate_permit_or_controller_change, two files, three changes). No other exception is
// carried over. Retires the HD-0031 (+ HD-0031-A1, HD-0031-A2) authorization (frozen fixture
// tools/prep/fixtures/reference-probe-c5c6-gate-permit-boundary-code-only-prep-policy.json).
const REFERENCE_PROBE_C6H_PATHS = [
  'src/reference-probe-orchestrator.ts', 'src/reference-probe-gate.ts', 'src/reference-probe-staging-writer.ts', 'src/async-process-transport.ts', 'src/lima-backend.ts',
  'src/testing/reference-probe-orchestrator-for-tests.ts',
  'test/reference-probe-c6-hardening.test.ts', 'test/reference-probe-orchestrator.test.ts', 'test/reference-probe-production-refusal.test.ts',
  'test/reference-probe-staging-writer.test.ts', 'test/reference-probe-c5c6-boundary.test.ts', 'test/support/reference-probe-c5c6-fixtures.ts'].map((p) => RC + p);
const C6H_TAIL = ' Code only: in production this is always REFUSED. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED). Nothing is executed.';
const REFERENCE_PROBE_C6H_AUTHORIZATION = {
  scope: 'REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY',
  basis: {referenceProbeC6HardeningBaselineCommit: 'e5becfa32a2919e15a1ba6fd2742d1c3004a132d', authorizedBy: 'human', date: '2026-11-18', approvalRecord: 'HD-0032'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'probe_production_precondition_code', 'probe_backend_transport_rule_code', 'probe_ownership_hold_code',
    'probe_staging_origin_binding_code', 'probe_run_watchdog_code', 'c6_hardening_unit_tests', 'c6_hardening_static_boundary_tests', 'c6_hardening_mutation_tests',
    'c5c6_test_amendment', 'hd_0031_a2_record', 'c6_hardening_documentation', 'kiro_development_evidence'],
  denied: [...REFERENCE_PROBE_C5C6_AUTHORIZATION.denied, 'existing_backend_transport_rule_change', 'production_run_timer_binding', 'registry_test_root_rule_change'],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['probe_production_precondition_code', 'probe_backend_transport_rule_code', 'probe_ownership_hold_code', 'probe_staging_origin_binding_code',
      'probe_run_watchdog_code', 'c6_hardening_unit_tests', 'c6_hardening_static_boundary_tests', 'c6_hardening_mutation_tests', 'c5c6_test_amendment'],
    exceptionScope: 'HD-0032 (REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY): only the five audit fixes in the Reference Probe orchestrator, gate, staging writer and TEST wiring, the Execution Fence and the probe-only backend rule in async-process-transport.ts, the probe-only branch of the transport check in lima-backend.ts, the new dynamic and static hardening tests and the limited amendments of the HD-0031 probe tests and their test support. backendTransportRule, REAL_GATED, the TEST path, the Smoke provenance, the registry and its test-root rule, controller.ts, controller-core.ts, transport-authority.ts, the guest path and the package entry are unchanged.' + C6H_TAIL,
    paths: REFERENCE_PROBE_C6H_PATHS,
  }, {
    denied: 'reference_probe_gate_or_permit_wiring',
    deniedScope: 'The denied item reference_probe_gate_or_permit_wiring outside this exception.',
    exceptionAllowed: ['probe_production_precondition_code', 'probe_run_watchdog_code'],
    exceptionScope: 'HD-0032 (REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY): only the production precondition (referenceProbeProductionGateRules in reference-probe-gate.ts, a pure function of constants) checked by the orchestrator before any registry, ledger, staging, file read or integrity observation, and the hard deadline of the orchestrator, which spends an unused permit and seals the Execution Fence. The gate decision, the permit issuance and the permit record are unchanged.' + C6H_TAIL,
    paths: ['src/reference-probe-gate.ts', 'src/reference-probe-orchestrator.ts'].map((p) => RC + p),
  }, {
    denied: 'reference_probe_production_transport_factory',
    deniedScope: 'The denied item reference_probe_production_transport_factory outside this exception.',
    exceptionAllowed: ['probe_backend_transport_rule_code', 'probe_ownership_hold_code', 'probe_run_watchdog_code'],
    exceptionScope: 'HD-0032 (REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY): only the backend rule of a REAL_GATED_PROBE transport (referenceProbeBackendTransportRule, AsyncRealLimaTransport.probeBackendRule: the switch REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED (false), a PRODUCTION permit, an approved adapter, the bound transport), its own branch in front of the unchanged backendTransportRule in lima-backend.ts (asynchronous backend only), and the Execution Fence checked at command acceptance. The factories, their construction sites and probe_transport_authority_enablement stay as they are.' + C6H_TAIL,
    paths: ['src/async-process-transport.ts', 'src/lima-backend.ts'].map((p) => RC + p),
  }, {
    denied: 'reference_probe_production_staging_writer',
    deniedScope: 'The denied item reference_probe_production_staging_writer outside this exception.',
    exceptionAllowed: ['probe_staging_origin_binding_code', 'probe_ownership_hold_code'],
    exceptionScope: 'HD-0032 (REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY): only the origin binding of the staging writer (opened for an issued permit; TEST only for a test root, PRODUCTION only while PRODUCTION_STAGING_WRITE_AUTHORIZED (false) and never for a test root), its seal without removal, and the orchestrator keeping the staging while an ownership is unconfirmed or after the hard deadline. probe_staging_write_authorization_change stays denied.' + C6H_TAIL,
    paths: ['src/reference-probe-staging-writer.ts', 'src/reference-probe-orchestrator.ts'].map((p) => RC + p),
  }, {
    denied: 'reference_probe_nonce_consumption_wiring',
    deniedScope: 'The denied item reference_probe_nonce_consumption_wiring outside this exception.',
    exceptionAllowed: ['probe_ownership_hold_code', 'probe_run_watchdog_code'],
    exceptionScope: 'HD-0032 (REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY): only the fail-closed handling of a registered run in reference-probe-orchestrator.ts: with an unconfirmed ownership or after the hard deadline the run is not closed and the registry lock is not released (the open run and the ownership journal stay durable for the existing operator recovery); exercised only on test registry roots. The registry, its format and its test-root rule are unchanged.' + C6H_TAIL,
    paths: [RC + 'src/reference-probe-orchestrator.ts'],
  }, {
    // HD-0032-A1 (decided by the human on 2026-11-18 after the HD-0032 implementation commit a862498; not approved in
    // advance): the sixth exception, appended; the five above are unchanged.
    denied: 'gate_permit_or_controller_change',
    deniedScope: 'The denied item gate_permit_or_controller_change outside this exception.',
    exceptionAllowed: ['probe_production_precondition_code', 'probe_ownership_hold_code', 'probe_run_watchdog_code'],
    exceptionScope: 'HD-0032-A1 (REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY): only three changes: the pure production precondition before any execution (referenceProbeProductionGateRules in reference-probe-gate.ts), the Execution Fence check of ProbeSlotGuardBackend, and the execution control of the ownership hold and the run watchdog in reference-probe-orchestrator.ts. controller.ts, controller-core.ts, reference-probe-permit.ts, run-permit.ts and execution-gate.ts are not changed; the gate decision, the permit issuance and startProbeRunAsync are unchanged. Added after the HD-0032 implementation commit a862498; it was not approved in advance.' + C6H_TAIL,
    paths: ['src/reference-probe-gate.ts', 'src/reference-probe-orchestrator.ts'].map((p) => RC + p),
  }],
};
// WP-D HA-1 P1 / P2 final safety closure (Human Decision HD-0033, docs/design/core/stage2/decisions/HD-0033.md, decided by
// the human on 2026-11-18 at baseline 3cc1f0d): P1, at the hard deadline the run's ledger store is sealed for writes
// (read allowed, lock kept) and the run's ownership journal is closed; P2, a REAL_GATED_PROBE transport is refused by the
// backend and at command acceptance without an attached Execution Fence, and the orchestrator checks that the guard and
// the transport hold the same fence instance as its watchdog. All 138 earlier denied items stay in order; two are
// appended. Three path-bound exceptions (code only, in production always REFUSED). No other exception is carried over.
// Retires the HD-0032 (+ HD-0032-A1) authorization (frozen fixture
// tools/prep/fixtures/reference-probe-c6-final-hardening-code-only-prep-policy.json).
const WP_D_HA1_PATHS = [
  'src/private-ledger-store.ts', 'src/reference-probe-orchestrator.ts', 'src/async-process-transport.ts',
  'test/wp-d-ha1-safety-closure.test.ts', 'test/reference-probe-c6-hardening.test.ts'].map((p) => RC + p);
const HA1_TAIL = ' Code only: in production this is always REFUSED. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED). Nothing is executed.';
const WP_D_HA1_AUTHORIZATION = {
  scope: 'WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY',
  basis: {wpDP1P2SafetyClosureBaselineCommit: '3cc1f0d6718570927d49d0641297615c8ef62188', authorizedBy: 'human', date: '2026-11-18', approvalRecord: 'HD-0033'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'probe_ledger_write_seal_code', 'probe_journal_close_code', 'probe_fence_attachment_code',
    'probe_fence_identity_code', 'ha1_unit_tests', 'ha1_static_boundary_tests', 'ha1_mutation_tests', 'ha1_test_amendment', 'hd_0033_record', 'ha1_documentation',
    'kiro_development_evidence'],
  denied: [...REFERENCE_PROBE_C6H_AUTHORIZATION.denied, 'ownership_journal_format_or_rule_change', 'private_ledger_store_change_outside_write_seal'],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['probe_ledger_write_seal_code', 'probe_journal_close_code', 'probe_fence_attachment_code', 'probe_fence_identity_code', 'ha1_unit_tests',
      'ha1_static_boundary_tests', 'ha1_mutation_tests', 'ha1_test_amendment'],
    exceptionScope: 'HD-0033 (WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY): only the write seal of PrivateLedgerStore (sealWrites: append and truncateTo refused as store_sealed, read allowed, idempotent, never lifted, close of a sealed store keeps the lock), the hard deadline of the Reference Probe orchestrator sealing the run ledger and closing the run ownership journal, the Execution Fence attachment rule of a REAL_GATED_PROBE transport, the fence identity check of the orchestrator, the new dynamic and static tests and the limited amendment of the HD-0032 hardening test. The ownership journal, its format and rules, the registry, controller.ts, controller-core.ts, transport-authority.ts, reference-probe-permit.ts, lima-backend.ts, backendTransportRule, REAL_GATED, the TEST path and the Smoke provenance are unchanged. The seal is an in-process control, never a cross-process exclusion.' + HA1_TAIL,
    paths: WP_D_HA1_PATHS,
  }, {
    denied: 'reference_probe_production_transport_factory',
    deniedScope: 'The denied item reference_probe_production_transport_factory outside this exception.',
    exceptionAllowed: ['probe_fence_attachment_code', 'probe_fence_identity_code'],
    exceptionScope: 'HD-0033 (WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY): only the Execution Fence condition of a REAL_GATED_PROBE transport in async-process-transport.ts: referenceProbeBackendTransportRule refuses without an attached fence or with a sealed one, the command acceptance of a REAL_GATED_PROBE transport requires an attached fence, and the transport answers whether it holds exactly a given fence. The factories, their construction sites, REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED (false) and probe_transport_authority_enablement stay as they are.' + HA1_TAIL,
    paths: [RC + 'src/async-process-transport.ts'],
  }, {
    denied: 'gate_permit_or_controller_change',
    deniedScope: 'The denied item gate_permit_or_controller_change outside this exception.',
    exceptionAllowed: ['probe_ledger_write_seal_code', 'probe_journal_close_code', 'probe_fence_identity_code'],
    exceptionScope: 'HD-0033 (WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY): only the run watchdog and the probe slot guard in reference-probe-orchestrator.ts: the hard deadline seals, in one synchronous step and in this order, the Execution Fence, the staging writer, the run ledger store and the run ownership journal (closed), then requests the cancellation and spends an unused permit; the guard and the transport must hold the same fence instance as the watchdog before the backend, the preflight and the Controller. controller.ts, controller-core.ts, reference-probe-permit.ts, run-permit.ts, execution-gate.ts, the gate decision, the permit issuance and startProbeRunAsync are unchanged.' + HA1_TAIL,
    paths: [RC + 'src/reference-probe-orchestrator.ts'],
  }],
};
// WP-D Unified Readiness (Human Decision HD-0034, docs/design/core/stage2/decisions/HD-0034.md, decided by the human on
// 2026-11-18 at baseline a79bbbb): the readiness cores of the Reference Probe pipeline, code only (production root
// layout check, offline runtime archive pin check, trust anchor candidate check, the single-trial Execution Harness core,
// Evidence Manifest v1, the Automated Evidence Audit, the Recovery and Watchdog decision cores), their Fake / VirtualWorld
// tests and one read-only export of the orchestrator's production precondition. All 140 earlier denied items stay in
// order; eight are appended. Two path-bound exceptions (code only, in production always REFUSED); no clock, timer,
// staging, adapter, trust anchor or execution exception. Retires the HD-0033 (+ HD-0033-A1) authorization (frozen
// fixture tools/prep/fixtures/wp-d-p1-p2-safety-closure-code-only-prep-policy.json).
const WP_D_UR_NEW_SRC = ['production-config', 'runtime-archive', 'trust-anchor', 'execution-harness', 'evidence-manifest', 'evidence-audit', 'recovery', 'watchdog'].map((m) => `src/reference-probe-${m}.ts`);
const WP_D_UR_PATHS = [...WP_D_UR_NEW_SRC, 'src/testing/reference-probe-readiness-for-tests.ts', 'src/reference-probe-orchestrator.ts',
  ...['production-config', 'runtime-archive', 'trust-anchor', 'execution-harness', 'evidence-manifest', 'evidence-audit', 'recovery-watchdog', 'readiness-boundary'].map((m) => `test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts', 'test/reference-probe-c3c4-boundary.test.ts', 'test/reference-probe-c5c6-boundary.test.ts'].map((p) => RC + p);
const UR_TAIL = ' Code only: in production this is always REFUSED. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED). Nothing is executed.';
const WP_D_UR_AUTHORIZATION = {
  scope: 'WP_D_UNIFIED_READINESS_CODE_ONLY',
  basis: {wpDUnifiedReadinessBaselineCommit: 'a79bbbbff2ae264790c9ac85b1e10760a6af81c4', authorizedBy: 'human', date: '2026-11-18', approvalRecord: 'HD-0034'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'probe_production_config_code', 'probe_runtime_archive_offline_check_code', 'probe_trust_anchor_validation_code',
    'probe_execution_harness_core_code', 'probe_evidence_manifest_code', 'probe_evidence_audit_code', 'probe_recovery_state_machine_code', 'probe_watchdog_decision_code', 'readiness_unit_tests',
    'readiness_static_boundary_tests', 'readiness_mutation_tests', 'readiness_test_amendment', 'hd_0034_record', 'readiness_documentation', 'kiro_development_evidence'],
  denied: [...WP_D_HA1_AUTHORIZATION.denied, 'production_binding_last_mile', 'isolated_module_rule_change', 'execution_harness_cli', 'external_watchdog_os_binding',
    'automatic_recovery_with_unverified_ownership', 'reference_probe_evidence_promotion_to_measured', 'evidence_publication', 'guest_reference_probe_flag_change'],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['probe_production_config_code', 'probe_runtime_archive_offline_check_code', 'probe_trust_anchor_validation_code', 'probe_execution_harness_core_code', 'probe_evidence_manifest_code',
      'probe_evidence_audit_code', 'probe_recovery_state_machine_code', 'probe_watchdog_decision_code', 'readiness_unit_tests', 'readiness_static_boundary_tests', 'readiness_mutation_tests', 'readiness_test_amendment'],
    exceptionScope: 'HD-0034 (WP_D_UNIFIED_READINESS_CODE_ONLY): only the eight new pure readiness modules (the production root layout check over a read-only fact port, the offline runtime archive pin check over bytes passed in, the trust anchor candidate check and its text proposal, the single-trial Execution Harness core whose production entry calls executeReferenceProbe once, Evidence Manifest v1, the Automated Evidence Audit with PASS / FAIL / NOT_PROVEN, the Recovery and Watchdog decision cores), their one TEST support file, the read-only export of the orchestrator production precondition, the new Fake / VirtualWorld and static tests, and the new module names added to three static allowlists. No real clock, timer, adapter, VM config writer, fact port, staging write, signal, kill, VM deletion, lock release, trust anchor or key is bound, registered or generated; the registry, the ownership journal, the ledger store, controller.ts, controller-core.ts, transport-authority.ts, reference-probe-gate.ts, reference-probe-permit.ts, lima-backend.ts, the guest Agent, boundary.test.ts and the package entry are unchanged. Evidence of a TEST run is SYNTHETIC_PIPELINE, never Measured; the Human Final Review is never completed by code.' + UR_TAIL,
    paths: WP_D_UR_PATHS,
  }, {
    denied: 'gate_permit_or_controller_change',
    deniedScope: 'The denied item gate_permit_or_controller_change outside this exception.',
    exceptionAllowed: ['probe_production_config_code', 'probe_execution_harness_core_code'],
    exceptionScope: 'HD-0034 (WP_D_UNIFIED_READINESS_CODE_ONLY): only the read-only export referenceProbeProductionPreconditionRules in reference-probe-orchestrator.ts, which returns the existing production precondition of the production wiring (the same rules executeReferenceProbe refuses on) for the harness preflight, and reads no registry, ledger, staging, file, clock or observation. runReferenceProbeCore, executeReferenceProbe, the production capabilities, the gate decision, the permit issuance, startProbeRunAsync, controller.ts, controller-core.ts, reference-probe-gate.ts, reference-probe-permit.ts, run-permit.ts and execution-gate.ts are unchanged.' + UR_TAIL,
    paths: [RC + 'src/reference-probe-orchestrator.ts'],
  }],
};
// WP-D Evidence & Trust Boundary Closure (Human Decision HD-0035 with HD-0035-A1, docs/design/core/stage2/decisions/
// HD-0035.md and HD-0035-A1.md, decided by the human on 2026-11-19 at baseline f153f8e): the four findings of the HD-0034
// independent audit, code only: P1-1 an exception of the harness execution is recorded as EXECUTION_ERROR (never
// retried, never PASS), P1-2 the audit compares the authorized VM name with the ledger and the journal, P2-1 the trust
// anchor validity validFrom <= reference < validUntil, P2-2 the registration proposal is bound to the checked
// candidate's digest. All 148 earlier denied items stay unchanged and in order; none is appended. One path-bound
// exception (code only, in production always REFUSED). Retires the HD-0034 authorization (frozen fixture
// tools/prep/fixtures/wp-d-unified-readiness-code-only-prep-policy.json).
const WP_D_ETB_PATHS = [...['execution-harness', 'evidence-manifest', 'evidence-audit', 'trust-anchor'].map((m) => `src/reference-probe-${m}.ts`),
  ...['execution-harness', 'evidence-manifest', 'evidence-audit', 'trust-anchor', 'readiness-boundary'].map((m) => `test/wp-d-${m}.test.ts`)].map((p) => RC + p);
const WP_D_ETB_AUTHORIZATION = {
  scope: 'WP_D_EVIDENCE_TRUST_BOUNDARY_CLOSURE_CODE_ONLY',
  basis: {wpDEvidenceTrustBoundaryClosureBaselineCommit: 'f153f8e4461db51908a53e27e0a378648361ee01', authorizedBy: 'human', date: '2026-11-19', approvalRecord: 'HD-0035'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'probe_execution_error_evidence_code', 'probe_vm_identity_audit_code', 'probe_trust_anchor_validity_code',
    'probe_trust_anchor_candidate_binding_code', 'evidence_trust_closure_tests', 'evidence_trust_closure_mutation_tests', 'evidence_trust_closure_test_amendment', 'hd_0035_record',
    'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['probe_execution_error_evidence_code', 'probe_vm_identity_audit_code', 'probe_trust_anchor_validity_code', 'probe_trust_anchor_candidate_binding_code',
      'evidence_trust_closure_tests', 'evidence_trust_closure_mutation_tests', 'evidence_trust_closure_test_amendment'],
    exceptionScope: 'HD-0035 (WP_D_EVIDENCE_TRUST_BOUNDARY_CLOSURE_CODE_ONLY): only the four audit fixes: an exception of the harness execution is recorded as EXECUTION_ERROR in the harness and in Evidence Manifest v1 (one result value, its closed schema rule and the unconfirmed ownership; never retried, no message kept, the process state UNKNOWN, the recovery OPERATOR_REQUIRED, every run artifact tried and a missing one kept MISSING, the audit never PASS), the audit comparison of the authorized VM name with the VM names derived from the ledger (vmNameFor of lima-command.ts, imported only) and found in the journal commands, the trust anchor validity validFrom <= reference < validUntil, and the registration proposal bound to the digest of the checked candidate; with their dynamic and static tests. HD-0035-A1 (decided after the stop, not in advance) added the manifest file, the harness test expectation for an exception and the one import entry of the boundary test. lima-command.ts, the orchestrator, the registry, the ownership journal, the ledger store, the gate, the permit, the Controller, boundary.test.ts and the package entry are unchanged; no trust anchor is registered and no key is generated.' + UR_TAIL,
    paths: WP_D_ETB_PATHS,
  }],
};
// WP-D Production Readiness Core (Human Decision HD-0036-A with HD-0036-A1, docs/design/core/stage2/decisions/
// HD-0036-A.md, decided by the human on 2026-11-19 at baseline 3db4dd4): WP-0 Evidence Boundary Closure, WP-1 Time /
// Heartbeat / Evidence Store core, WP-3 Runtime Attestation, WP-4 Trust Anchor preparation, WP-5 OS identity / Watchdog
// decision; pure decision code and fakes only (WP-2, the production bindings, is HD-0036-B and is not part of it). All
// 148 earlier denied items stay unchanged and in order; none is appended. One path-bound exception (code only, in
// production always REFUSED). Retires the HD-0035 authorization (frozen fixture
// tools/prep/fixtures/wp-d-evidence-trust-boundary-closure-code-only-prep-policy.json).
const WP_D_PRC_PATHS = [...['evidence-audit', 'execution-harness', 'production-config', 'runtime-archive', 'trust-anchor', 'recovery', 'watchdog', 'time-guard', 'heartbeat', 'evidence-store',
  'runtime-attestation', 'authorization-inspect', 'process-identity', 'watchdog-driver'].map((m) => `src/reference-probe-${m}.ts`),
  ...['p2-closure', 'time-guard', 'heartbeat', 'evidence-store', 'runtime-attestation', 'authorization-inspect', 'process-identity', 'watchdog-driver', 'readiness-boundary'].map((m) => `test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts',
  // HD-0036-A3 (decided after the HD-0036-A2 stop, not in advance): the two existing tests whose A10 PASS expectation the
  // Executable Provenance Closure makes stricter. Paths only; the exception, its items and its scope are unchanged.
  'test/wp-d-evidence-audit.test.ts', 'test/wp-d-execution-harness.test.ts'].map((p) => RC + p);
const WP_D_PRC_AUTHORIZATION = {
  scope: 'WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY',
  basis: {wpDProductionReadinessCoreBaselineCommit: '3db4dd498b9d1b5d3ce0a7353eadfc50961c8dbd', authorizedBy: 'human', date: '2026-11-19', approvalRecord: 'HD-0036-A'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'probe_evidence_boundary_closure_code', 'probe_time_guard_core_code', 'probe_heartbeat_core_code',
    'probe_evidence_store_core_code', 'probe_root_rule_deduplication_code', 'probe_runtime_attestation_code', 'probe_trust_anchor_preparation_code', 'probe_authorization_inspect_code',
    'probe_os_identity_decision_code', 'probe_watchdog_driver_decision_code', 'production_readiness_core_tests', 'production_readiness_core_mutation_tests',
    'production_readiness_core_test_amendment', 'hd_0036_a_record', 'production_readiness_core_documentation', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['probe_evidence_boundary_closure_code', 'probe_time_guard_core_code', 'probe_heartbeat_core_code', 'probe_evidence_store_core_code', 'probe_root_rule_deduplication_code',
      'probe_runtime_attestation_code', 'probe_trust_anchor_preparation_code', 'probe_authorization_inspect_code', 'probe_os_identity_decision_code', 'probe_watchdog_driver_decision_code',
      'production_readiness_core_tests', 'production_readiness_core_mutation_tests', 'production_readiness_core_test_amendment'],
    exceptionScope: 'HD-0036-A with HD-0036-A1 (WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY): pure decision code over injected ports and fakes only: WP-0 the closed journal command forms of the audit (an unknown operation or form is NOT_PROVEN, never skipped), the audit never passing after an internal error, the harness collection result separate from the execution result (evidenceStatus, fixed post-execution codes, the closed degraded record); WP-1 the Time Guard over caller readings with stated provisional thresholds, the Heartbeat format and its check, the Evidence Store state machine with write once, digest and read back over an injected port and its receipt, the shared root rules; WP-3 the Runtime Attestation record and its offline check (real archive, PGP and runtime NOT_PROVEN); WP-4 key rotation and revocation proposals and the pre-signing inspection (text only); WP-5 the process identity parse, the Watchdog driver over a fake operations port (a VM stop is NOT_IMPLEMENTED and goes to the Human Gate), the VM / host agent residue and crash recovery decisions; with their dynamic and static tests, the readiness import allowlist and the module names of the WP-B boundary test. lima-command.ts, the orchestrator, the registry, the ownership journal, the ledger store, the gate, the permit, the Controller, boundary.test.ts and the package entry are unchanged; no production binding, no file system writer, no clock or timer binding, no OS operation, no trust anchor registration and no key generation; WP-2 is HD-0036-B.' + UR_TAIL,
    paths: WP_D_PRC_PATHS,
  }],
};
// WP-D Production Binding B1 (Human Decision HD-0036-B1 with HD-0036-B1-A1, docs/design/core/stage2/decisions/
// HD-0036-B1.md, decided by the human on 2026-11-19 at baseline 54d1f82): code-only Production Binding preparation (the
// shared Production Preflight, the A10 minimum command set, the Lima Executable Identity core, the plain-data Watchdog
// fake, the VerifiedOwnershipView, the Process Identity Record schema, the Evidence Store port v2); pure decision code
// and fakes only (B2 to B4 are not authorized). All 148 earlier denied items stay unchanged and in order; none is
// appended. One path-bound exception (code only, in production always REFUSED). HD-0036-B1-A1 (decided before the
// development, after the B1 stop) added the C5 / C6 boundary test path for the one orchestrator import. Retires the
// HD-0036-A authorization (frozen fixture tools/prep/fixtures/wp-d-production-readiness-core-code-only-prep-policy.json).
const WP_D_PB1_PATHS = [...['production-preflight', 'executable-identity', 'watchdog-ownership', 'process-identity-record', 'orchestrator', 'execution-harness', 'evidence-audit', 'evidence-store',
  'watchdog-driver'].map((m) => `src/reference-probe-${m}.ts`),
  ...['production-preflight', 'executable-identity', 'watchdog-ownership', 'process-identity-record', 'evidence-audit', 'evidence-store', 'watchdog-driver', 'execution-harness',
    'readiness-boundary'].map((m) => `test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts',
  // HD-0036-B1-A1: the orchestrator import allowlist of the C5 / C6 boundary test (one entry).
  'test/reference-probe-c5c6-boundary.test.ts'].map((p) => RC + p);
const WP_D_PB1_AUTHORIZATION = {
  scope: 'WP_D_PRODUCTION_BINDING_B1_CODE_ONLY',
  basis: {wpDProductionBindingB1BaselineCommit: '54d1f8289986b7f1a77381a0b256dd859c79a89d', authorizedBy: 'human', date: '2026-11-19', approvalRecord: 'HD-0036-B1'},
  allowed: ['authorization_policy_migration', 'previous_policy_freezing', 'probe_production_preflight_unification_code', 'probe_executable_identity_core_code', 'probe_evidence_store_port_v2_code', 'probe_watchdog_capability_separation_code', 'probe_watchdog_verified_ownership_code', 'probe_process_identity_record_core_code', 'probe_audit_executable_identity_code', 'probe_audit_minimum_command_code', 'production_binding_b1_tests', 'production_binding_b1_mutation_tests', 'production_binding_b1_test_amendment', 'hd_0036_b1_record', 'production_binding_b1_documentation', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: ['probe_production_preflight_unification_code', 'probe_executable_identity_core_code', 'probe_evidence_store_port_v2_code', 'probe_watchdog_capability_separation_code', 'probe_watchdog_verified_ownership_code', 'probe_process_identity_record_core_code', 'probe_audit_executable_identity_code', 'probe_audit_minimum_command_code', 'production_binding_b1_tests', 'production_binding_b1_mutation_tests', 'production_binding_b1_test_amendment'],
    exceptionScope: "HD-0036-B1 with HD-0036-B1-A1 (WP_D_PRODUCTION_BINDING_B1_CODE_ONLY): code-only Production Binding preparation over pure decision code, injected ports and plain-data fakes only: the shared Production Preflight (the orchestrator production path runs it after the unchanged PRODUCTION_PRECONDITION and before any registry, ledger, staging or file; the harness uses the same function), the A10 minimum journal command set derived from the stage and the existing command builders (an executed run with no journal command is FAIL, an uncertain one NOT_PROVEN), the pure Lima Executable Identity core (LIMA_EXECUTABLE_PIN null, no trusted independent identity issued, spawn target identity NOT_PROVEN), the plain-data Watchdog fake and the TEST / PRODUCTION origin separation, the VerifiedOwnershipView derived from the registry, ledger and journal (replay is not authenticity), the Process Identity Record schema and its binding to the journal (no writer, Ownership Journal v1 and Manifest v1 unchanged), the Evidence Store port v2 with separate file and directory sync results and root / file identity checks (no real file system writer); with their dynamic and static tests, the readiness import allowlist, the four module names of the WP-B boundary test and the one orchestrator import of the C5 / C6 boundary test (HD-0036-B1-A1). lima-command.ts, the registry, the ownership journal, the ledger store, the manifest, the gate, the permit, the Controller, boundary.test.ts, src/testing and the package entry are unchanged; no production binding, no adapter, no file system writer, no clock or timer binding, no OS operation, no ISOLATED rule or IO allowance change, no trust anchor registration and no key generation; B2 to B4 are not authorized." + UR_TAIL,
    paths: WP_D_PB1_PATHS,
  }],
};
// WP-D Production Binding B2-P1 (Human Decision HD-0036-B2-P1, docs/design/core/stage2/decisions/HD-0036-B2.md, decided
// by the human at baseline 3e3d4a4 after the HD-0036-B2-D0 design answer): code-only Lifecycle / Identity decision core of
// Architecture C (Human Gate centred): the lifecycle record core, the Runner identity core, the lifecycle-derived Watchdog
// step, the Evidence Store port v3 state machine and the ROOT_OWNED executable placement judgement; pure decision code
// and fakes only (B2-P2, B2-P3, B3 and B4 are not authorized). Allowed: exactly the P1 candidates of HD-0036-B2-D0 section
// 13. All 148 earlier denied items stay unchanged and in order; none is appended. One path-bound exception (code only, in
// production always REFUSED) over the 5 product files and the 8 test files of HD-0036-B2-P1 section 8. Retires the
// HD-0036-B1 authorization (frozen fixture tools/prep/fixtures/wp-d-production-binding-b1-code-only-prep-policy.json).
const WP_D_PB2P1_PATHS = [...['lifecycle', 'runner-identity', 'watchdog-driver', 'evidence-store', 'executable-identity'].map((m) => `src/reference-probe-${m}.ts`),
  ...['lifecycle', 'runner-identity', 'watchdog-driver', 'watchdog-ownership', 'evidence-store', 'executable-identity', 'readiness-boundary'].map((m) => `test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts'].map((p) => RC + p);
const WP_D_PB2P1_EXCEPTION_ALLOWED = ['probe_lifecycle_provenance_core_code', 'probe_runner_identity_decision_core_code', 'probe_watchdog_lifecycle_derivation_code',
  'probe_evidence_store_port_v3_code', 'probe_executable_identity_root_placement_code', 'production_binding_b2_p1_tests', 'production_binding_b2_p1_mutation_tests',
  'production_binding_b2_p1_test_amendment'];
const WP_D_PB2P1_AUTHORIZATION = {
  scope: 'WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY',
  basis: {wpDProductionBindingB2P1BaselineCommit: '3e3d4a4ba8ce00767decaaffc6f34ddd837a80bc', authorizedBy: 'human', date: '2026-11-20', approvalRecord: 'HD-0036-B2-P1'},
  allowed: [...WP_D_PB2P1_EXCEPTION_ALLOWED, 'hd_0036_b2_record', 'production_binding_b2_documentation', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: WP_D_PB2P1_EXCEPTION_ALLOWED,
    exceptionScope: "HD-0036-B2-P1 (WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY): code-only Lifecycle / Identity decision core of Architecture C (Human Gate centred) over pure decision code, injected ports and plain-data fakes only: the Lifecycle Event v1 closed schema, its replay, the phase derivation (NOT_STARTED, MONITORING, HUMAN_GATE, END_OBSERVED_PENDING_HUMAN; no DONE) and the restart decision (no writer, no directory); the Runner identity decision core (signal authority always NONE, RUNNER_IDENTITY_SOURCE_AVAILABLE false); the lifecycle-derived Watchdog step (the heartbeat sequence advance on the Watchdog's own clock, provisional limits only, no signal, no VM operation, no DONE); the Evidence Store port v3 state machine with separate file, read back and root closes (no receipt without them, no real file system writer); the ROOT_OWNED Lima executable placement judgement (FAIL or NOT_PROVEN only, LIMA_EXECUTABLE_PIN null, the existing Lima host check unchanged); with their dynamic and static tests, the readiness import allowlist and the two module names of the WP-B boundary test. lima-command.ts, lima-host-checks.ts, the heartbeat, the registry, the ownership journal, the ledger store, the manifest, the audit, the preflight, the orchestrator, the harness, the gate, the permit, the Controller, boundary.test.ts, src/testing and the package entry are unchanged; no production binding, no adapter, no file system writer, no clock or timer binding, no OS operation, no signal, no ISOLATED rule or IO allowance change, no trust anchor registration and no key generation; B2-P2, B2-P3, B3 and B4 are not authorized." + UR_TAIL,
    paths: WP_D_PB2P1_PATHS,
  }],
};
// WP-D Production Binding B2-P2 (Human Decision HD-0036-B2-P2-OVERNIGHT-CODE-ONLY, docs/design/core/stage2/decisions/HD-0036-B2.md,
// decided by the human at baseline d61f34c after the HD-0036-B2-P2-D0 design answer): code-only P2A (Evidence Store port
// v3.1, Lifecycle / Heartbeat Writer decision cores, Production Facts schema), P2B (the path-based file system binding of
// port v3.1 over an injected syscall table; the handle-relative contract item stays NOT_MET; the production table is never
// reached: REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED false), P2C (the Production Facts Adapter over injected TEST sources;
// BOOT_SESSION_SOURCE_AVAILABLE false, no issuer) and P2D (the real file system trial code and plan, never executed:
// REAL_FS_TEST_AUTHORIZED false). All 148 earlier denied items stay unchanged and in order; none is appended. One
// path-bound exception (code only, in production always REFUSED) over the 7 product files and the 13 test files of the
// four work packages; one IO allowance (node:fs, node:os) for the one binding module, the ISOLATED rules unchanged.
// Retires the HD-0036-B2-P1 authorization (frozen fixture tools/prep/fixtures/wp-d-production-binding-b2-p1-code-only-prep-policy.json).
const WP_D_PB2P2_PATHS = [...['evidence-store', 'lifecycle', 'lifecycle-writer', 'heartbeat-writer', 'production-facts', 'evidence-fs-binding', 'production-facts-adapter'].map((m) => `src/reference-probe-${m}.ts`),
  ...['evidence-store', 'lifecycle-writer', 'heartbeat-writer', 'production-facts', 'evidence-fs-binding', 'production-facts-adapter', 'real-fs-trial-plan', 'readiness-boundary'].map((m) => `test/wp-d-${m}.test.ts`),
  'test/reference-probe-boundary.test.ts', 'test/boundary.test.ts', 'test/support/evidence-store-v31-fake.ts', 'test/support/evidence-fs-fake.ts', 'test/real-fs/real-fs-trial-plan.ts'].map((p) => RC + p);
const WP_D_PB2P2_EXCEPTION_ALLOWED = ['probe_evidence_store_port_v3_1_code', 'probe_lifecycle_writer_decision_core_code', 'probe_heartbeat_writer_decision_core_code',
  'probe_production_facts_schema_code', 'probe_evidence_fs_binding_isolated_code', 'probe_production_facts_adapter_code', 'real_fs_trial_preparation_code_not_executed',
  'production_binding_b2_p2_tests', 'production_binding_b2_p2_mutation_tests', 'production_binding_b2_p2_test_amendment', 'production_binding_b2_p2_fs_binding_io_allowance'];
const WP_D_PB2P2_AUTHORIZATION = {
  scope: 'WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY',
  basis: {wpDProductionBindingB2P2BaselineCommit: 'd61f34cb92eb9f7e6f9462bcb5281d940efb0056', authorizedBy: 'human', date: '2026-11-21', approvalRecord: 'HD-0036-B2-P2-OVERNIGHT-CODE-ONLY'},
  allowed: [...WP_D_PB2P2_EXCEPTION_ALLOWED, 'hd_0036_b2_record', 'production_binding_b2_documentation', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: WP_D_PB2P2_EXCEPTION_ALLOWED,
    exceptionScope: "HD-0036-B2-P2-OVERNIGHT (WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY): code-only B2-P2A to B2-P2D of Architecture C (Human Gate centred): the Evidence Store port v3.1 (Root Fact v2 identity, write outcomes, read back answers and closes stated; no receipt without every close), the Lifecycle Writer decision core (directory fact, no production start, gate decision kept apart from gate persistence, registration only after a WATCH_STARTED receipt, TEST only), the Heartbeat Writer decision core (heartbeat v1 unchanged, one write per line, a stopped writer never restarts), the Production Facts closed schema (no TRUSTED status, no issuer), the path-based file system binding of port v3.1 over an injected syscall table in one module (node:fs and node:os by one IO allowance; the handle-relative contract item NOT_MET; path re-resolution TOCTOU, ABA replacement and same-user tampering NOT_PROVEN; REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED false, the production table never reached), the Production Facts Adapter over injected TEST sources (BOOT_SESSION_SOURCE_AVAILABLE false, PRODUCTION_PREFLIGHT_FACTS_BOUND false, no issuer) and the real file system trial code and plan (REAL_FS_TEST_AUTHORIZED false, never executed, no CLI or environment switch); with their dynamic, failure injection, mutation and static tests over fakes only. No real file system operation, no real file system test, no production binding, no production capability, no Boot Session or Runner identity source, no child process, no native helper, no signal, no Lima, VM or guest, no clock, no network, no ISOLATED rule change, no trust anchor registration and no key generation; B2-P3, B3 and B4 are not authorized." + UR_TAIL,
    paths: WP_D_PB2P2_PATHS,
  }],
};
// WP-D Production Binding B2-P3-B (Human Decision HD-0036-B2-P3-B-CODE-ONLY, docs/design/core/stage2/decisions/HD-0036-B2.md,
// decided by the human at baseline 1506f0c after the HD-0036-B2-P3-D1 / D1-R1 design answers): code-only Handoff contract
// (01 watch-started, 02 start-decision as the run's one exclusive decision slot, 99 human-gate) and the Watchdog / Runner
// Start Decision Protocol as pure state machines; fakes only. Architecture D stays a design candidate (no adoption). All 148
// earlier denied items stay unchanged and in order; none is appended. One path-bound exception (code only, in production
// always REFUSED) over the 2 product files and the 5 test files. IO allowances and ISOLATED rules unchanged. Retires the
// HD-0036-B2-P2-OVERNIGHT authorization (frozen fixture tools/prep/fixtures/wp-d-production-binding-b2-p2-code-only-prep-policy.json).
const WP_D_PB2P3B_PATHS = ['src/reference-probe-handoff.ts', 'src/reference-probe-start-protocol.ts', 'test/wp-d-handoff.test.ts', 'test/wp-d-start-protocol.test.ts',
  'test/support/handoff-fixtures.ts', 'test/wp-d-readiness-boundary.test.ts', 'test/reference-probe-boundary.test.ts'].map((p) => RC + p);
const WP_D_PB2P3B_EXCEPTION_ALLOWED = ['probe_handoff_contract_code', 'probe_start_decision_protocol_code', 'production_binding_b2_p3b_tests', 'production_binding_b2_p3b_mutation_tests',
  'production_binding_b2_p3b_test_amendment'];
const WP_D_PB2P3B_AUTHORIZATION = {
  scope: 'WP_D_PRODUCTION_BINDING_B2_P3B_CODE_ONLY',
  basis: {wpDProductionBindingB2P3BBaselineCommit: '1506f0c340890733e3c12a138b416b5a2297728f', authorizedBy: 'human', date: '2026-11-23', approvalRecord: 'HD-0036-B2-P3-B-CODE-ONLY'},
  allowed: [...WP_D_PB2P3B_EXCEPTION_ALLOWED, 'hd_0036_b2_record', 'production_binding_b2_documentation', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: WP_D_PB2P3B_EXCEPTION_ALLOWED,
    exceptionScope: "HD-0036-B2-P3-B (WP_D_PRODUCTION_BINDING_B2_P3B_CODE_ONLY): code-only Handoff contract and Start Decision Protocol of Architecture C (Human Gate centred) over pure decision code and plain-data fakes only: the closed schemas of 01-watch-started, 02-start-decision (the run's one exclusive decision slot: START_GRANT or BEFORE_START_GRANT_GATE, never both, never changed) and 99-human-gate (AFTER_START_GRANT does not mean that the Runner started), their verification (canonical, closed, digest, sequence, prev chain, run / nonce / authorization / boot session binding, replay) and the Watchdog and Runner state machines (registry claims stay RUNNER_CLAIM_NOT_VERIFIED, unknown persistence, crash and timeout are the Human Gate or a refusal, START_ELIGIBLE_TEST_ONLY is not a start permission); issuer, root binding, OS durability and exclusivity on a real file system NOT_PROVEN. No native helper, no file system, child process, network or process operation, no signal, no Lima, VM or guest, no production capability or binding, no real file system trial, no ISOLATED rule or IO allowance change, no trust anchor registration and no key generation; Architecture D is not adopted; B2-P3-C and later, B3 and B4 are not authorized." + UR_TAIL,
    paths: WP_D_PB2P3B_PATHS,
  }],
};
// WP-D Production Binding B2-P3-C1 (Human Decision HD-0036-B2-P3-C1-CODE-ONLY, docs/design/core/stage2/decisions/HD-0036-B2.md,
// decided by the human at baseline 71a7cbe on 2026-11-24 after the HD-0036-B2-P3-C0 design answer): the code-only Start
// Authority Safety Contract of Architecture A+F as a pure state machine; fakes only. A+F stays the first candidate (no
// production adoption). All 148 earlier denied items stay unchanged and in order; none is appended. One path-bound exception
// (code only, in production always REFUSED) over the 1 new product file, the 1 new test file and the 2 static boundary
// tests. IO allowances and ISOLATED rules unchanged. Retires the HD-0036-B2-P3-B authorization (frozen fixture
// tools/prep/fixtures/wp-d-production-binding-b2-p3b-code-only-prep-policy.json).
const WP_D_PB2P3C1_PATHS = ['src/reference-probe-start-authority.ts', 'test/wp-d-start-authority.test.ts', 'test/wp-d-readiness-boundary.test.ts', 'test/reference-probe-boundary.test.ts'].map((p) => RC + p);
const WP_D_PB2P3C1_EXCEPTION_ALLOWED = ['probe_start_authority_contract_code', 'production_binding_b2_p3c1_tests', 'production_binding_b2_p3c1_mutation_tests', 'production_binding_b2_p3c1_test_amendment'];
const WP_D_PB2P3C1_AUTHORIZATION = {
  scope: 'WP_D_PRODUCTION_BINDING_B2_P3C1_CODE_ONLY',
  basis: {wpDProductionBindingB2P3C1BaselineCommit: '71a7cbec2fb24b6bee8af8865ca61a2f88838d12', authorizedBy: 'human', date: '2026-11-24', approvalRecord: 'HD-0036-B2-P3-C1-CODE-ONLY'},
  allowed: [...WP_D_PB2P3C1_EXCEPTION_ALLOWED, 'hd_0036_b2_record', 'production_binding_b2_documentation', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: WP_D_PB2P3C1_EXCEPTION_ALLOWED,
    exceptionScope: "HD-0036-B2-P3-C1 (WP_D_PRODUCTION_BINDING_B2_P3C1_CODE_ONLY): code-only Start Authority Safety Contract of Architecture A+F (one Start Authority serialises the Human Gate and the start; a fencing epoch per Authority incarnation) over pure decision code and plain-data fakes only: the closed event schemas and the Authority state machine (COMMIT_REQUESTED, COMMIT_PERSISTED_PER_FAKE_PORT, GO_ELIGIBLE_TEST_ONLY, GO_REQUESTED_TEST_ONLY, GO_DELIVERY_UNKNOWN and RUNNER_START_CLAIMED_TEST_ONLY are never a start), a gate before the commit refuses it, a commit answered FAILED or UNKNOWN never leads to a GO, a gate after the commit and before the GO keeps the commit START_UNCONFIRMED without a GO, after the GO request the workload start is UNKNOWN and nothing is retried, an Authority crash is the Human Gate on restart; a GO is a message, not an OS enforcement (Runner GO bypass prevention NOT_PROVEN; the start capability holder AUTHORITY_UID_ONLY is a requirement, not bound); single writer, lock, peer identity, journal durability and the real start / gate race NOT_PROVEN; the real workload start NOT_RUN. No native helper, no file system, child process, network or process operation, no signal, no Lima, VM or guest, no OS user, permission or launchd change, no production capability or binding, no real file system trial, no ISOLATED rule or IO allowance change; the P3-B product code is unchanged; Architecture A+F is not adopted for production; B2-P3-C2 and later, B3 and B4 are not authorized." + UR_TAIL,
    paths: WP_D_PB2P3C1_PATHS,
  }],
};
// MVP WP-M1-L1 (Human Decision WP-M1-L1-CODE-ONLY, docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md,
// decided by the human at baseline 023ef26 after the WP-M1 Preflight): the code-only LOCAL_SYNTHETIC_EXECUTION adapter of
// the bundled candy-counter case over an in-memory FAKE port; no real execution port exists. All 148 earlier denied items stay
// unchanged and in order; none is appended (the execution denials stay in force). One path-bound exception (code only, in
// production always REFUSED) over the new adapter, the RunRecord assembler (one new claim-level fact origin) and the new
// adapter test; the synthetic CLI flow, its boundary test and its new test are allowed items. IO allowances and ISOLATED
// rules unchanged. Retires the HD-0036-B2-P3-C1 authorization (frozen fixture
// tools/prep/fixtures/wp-d-production-binding-b2-p3c1-code-only-prep-policy.json).
const MVP_M1L1_PATHS = ['src/local-synthetic-execution.ts', 'src/candidate-run-record.ts', 'test/wp-m1-local-synthetic-execution.test.ts'].map((p) => RC + p);
const MVP_M1L1_EXCEPTION_ALLOWED = ['local_synthetic_adapter_code', 'local_synthetic_run_record_origin_code', 'local_synthetic_tests', 'local_synthetic_mutation_tests'];
const MVP_M1L1_AUTHORIZATION = {
  scope: 'MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY',
  basis: {mvpLocalSyntheticExecutionBaselineCommit: '023ef2682e2c239451d1f938230b421cfd1aba74', authorizedBy: 'human', date: '2026-11-24', approvalRecord: 'WP-M1-L1-CODE-ONLY'},
  allowed: [...MVP_M1L1_EXCEPTION_ALLOWED, 'local_synthetic_cli_flow_code', 'local_synthetic_boundary_test_amendment', 'wp_m1_record', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: MVP_M1L1_EXCEPTION_ALLOWED,
    exceptionScope: "WP-M1-L1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY): code-only LOCAL_SYNTHETIC_EXECUTION adapter of the bundled candy-counter case over pure decision code and an in-memory FAKE port only: the allowlisted case and its pinned case, contract, ChangeSet, runtime profile, plan, Candidate and bundle digests, the four cell layouts from bytes already checked, one closed trial request per planned trial (fixed argv, no shell, the exact environment, no inheritance, the plan's limits, never retried, nothing written back), the closed answer form of a port, claim-level synthetic RunRecords with the fact origin local_synthetic_execution (provenance claim, engagement absent, no fresh VM claim) and a local observation comparison that is never a Verifier verdict; the Task A Verifier, S6, A4 and the provenance rules are unchanged and its verdict over these records is UNVERIFIED. No real execution port, factory or binding: no child process is started and no generated or reference code is loaded or run (real execution NOT_RUN); a local run would not be isolated. No native helper, no file system trial, no network, no signal, no Lima, VM or guest, no production capability or binding, no ISOLATED rule or IO allowance change; the Verifier, the P3-C1 Start Authority and the production code are unchanged; the execution denials stay in force." + UR_TAIL,
    paths: MVP_M1L1_PATHS,
  }],
};
// MVP WP-M1-L2 Stage 1 (Human Decision WP-M1-L2-STAGE1-CODE-ONLY, docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md
// section WP-M1-L2 Stage 1, decided by the human at baseline 1053632 after the WP-M1-L2 Preflight): the code-only local
// process port of the bundled candy-counter case (placement into a fresh run root, read-back, the run-root start with cwd =
// that run root, the pinned node 22.18.0, the existing supervisor and clock / timer), refused while
// LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED is false; tests over fake dependencies only. All 148 earlier denied items stay
// unchanged and in order; none is appended. Four path-bound exceptions: runner_controller_integration over the changed
// runner-controller files, and three code-only exceptions (code reference, import and static contract only; no real OS
// operation) of os_process_binding_execution (the run-root cwd), isolated_module_rule_change (the boundary rules of the new
// module) and real_os_primitive_release (the real port module's reference to the run-root start and the OS clock / timer).
// Every child process, node runtime, generated Candidate and reference fixture execution denial and kiro_initiated_execution
// stay in force. Retires the WP-M1-L1 authorization (frozen fixture
// tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-code-only-prep-policy.json).
const MVP_M1L2_RC_PATHS = ['src/local-synthetic-execution.ts', 'src/local-synthetic-real-port.ts', 'src/os-process-binding.ts', 'test/wp-m1-local-synthetic-execution.test.ts',
  'test/wp-m1-local-real-port.test.ts', 'test/os-process-binding.test.ts', 'test/boundary.test.ts'].map((p) => RC + p);
const MVP_M1L2_EXCEPTION_ALLOWED = ['local_synthetic_adapter_code', 'local_synthetic_process_port_code', 'local_run_root_cwd_code', 'local_synthetic_tests', 'local_synthetic_mutation_tests'];
const MVP_M1L2_NO_OS = ' Code only: a code reference, an import and a static contract; no real OS operation: no run root is created, no file is placed, no process is started, no signal is sent, no runtime is downloaded or installed (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED false).';
const MVP_M1L2_AUTHORIZATION = {
  scope: 'MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY',
  basis: {mvpLocalSyntheticRealPortBaselineCommit: '105363292c04e0a4656bed3862e2379f37bb61a4', authorizedBy: 'human', date: '2026-11-24', approvalRecord: 'WP-M1-L2-STAGE1-CODE-ONLY'},
  allowed: [...MVP_M1L2_EXCEPTION_ALLOWED, 'local_synthetic_boundary_test_amendment', 'local_synthetic_cli_flow_code', 'wp_m1_record', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: MVP_M1L2_EXCEPTION_ALLOWED,
    exceptionScope: "WP-M1-L2 Stage 1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY): code-only local process port of the LOCAL_SYNTHETIC_EXECUTION adapter for the bundled candy-counter case: an asynchronous port awaited trial by trial (24 trials, no parallel trial, never retried), the port kinds FAKE, LOCAL_PROCESS_FAKE_DEPS and REAL_LOCAL told apart in the result and in every trial, a prepared run used once, the request bytes kept privately and re-checked against the request digest before each hand-over, a non-zero exit never OBSERVED, a start neither confirmed nor excluded START_UNKNOWN and never taken as run; per trial the pinned node 22.18.0 only (any other runtime refused), a fresh owner-only run root under the OS tmpdir, exclusive placement and read-back of exactly the request's files, the run-root start (cwd = the run root, never the parent's), the environment exactly LANG / TZ, no shell, the plan's wall, grace and output limits through the existing supervisor, the binding's UTF-8 text labelled UTF8_DECODED_TEXT (never raw bytes), the run root removed and the result recorded; the network is not blocked and a local run is not isolated; TOCTOU NOT_PROVEN. A REAL_LOCAL port is refused while LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED is false and always for PRODUCTION; tests use fake file system, process and clock dependencies only; the CLI local-run command is refused before anything is placed, started or written. The Task A Verifier is unchanged and its verdict stays UNVERIFIED; the real 24 trials stay NOT_RUN. No native helper, no new runner, Start Authority or supervisor, no Lima, VM or guest, no production capability or binding; the execution denials stay in force." + UR_TAIL,
    paths: MVP_M1L2_RC_PATHS,
  }, {
    denied: 'os_process_binding_execution',
    deniedScope: 'The denied item os_process_binding_execution outside this exception.',
    exceptionAllowed: ['local_run_root_cwd_code'],
    exceptionScope: 'WP-M1-L2 Stage 1: the run-root start of os-process-binding.ts (createRunRootProcessPrimitive, isLocalRunRoot): the generic start with one fixed child cwd, exactly <tmpdir>/phantom-local-synthetic-<suffix>; a spec with its own cwd or an argument outside the run root is refused; the generic and the HS-01 primitives are unchanged; process.chdir is never used.' + MVP_M1L2_NO_OS + UR_TAIL,
    paths: ['src/os-process-binding.ts', 'test/os-process-binding.test.ts'].map((p) => RC + p),
  }, {
    denied: 'isolated_module_rule_change',
    deniedScope: 'The denied item isolated_module_rule_change outside this exception.',
    exceptionAllowed: ['local_synthetic_boundary_test_amendment'],
    exceptionScope: 'WP-M1-L2 Stage 1: the boundary rules of local-synthetic-real-port.ts: its node:fs / node:os / node:path allowance, its process.execPath / process.version token, its import of the process binding and the clock / timer binding, the REAL_OPERATIONS count 5 -> 6 (the run-root default) and the second fixed cwd; the module itself is unreachable (no src import, not in the package entry graph) and builds its real dependencies only past the execution permission.' + MVP_M1L2_NO_OS + UR_TAIL,
    paths: [RC + 'test/boundary.test.ts'],
  }, {
    denied: 'real_os_primitive_release',
    deniedScope: 'The denied item real_os_primitive_release outside this exception.',
    exceptionAllowed: ['local_synthetic_process_port_code'],
    exceptionScope: 'WP-M1-L2 Stage 1: local-synthetic-real-port.ts references the run-root start, createMonotonicClock and createExecutionTimer for its real dependencies, built only past LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED (false) and never for PRODUCTION; nothing releases a real primitive to a caller.' + MVP_M1L2_NO_OS + UR_TAIL,
    paths: [RC + 'src/local-synthetic-real-port.ts'],
  }],
};
// MVP WP-M1-L2 Stage 2A (Human Decision STAGE2A_CODE_ONLY_GO, docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md
// section WP-M1-L2 Stage 2A, decided by the human at baseline 79570da after accepting WP-M1-L2-A1): the code-only connection
// of the MVP local execution flow (local-flow.ts over the real local port, cli.ts local-run to the flow and the bundle
// writer, bundle.ts / labels.ts local process Evidence with the closed localExecution block). Code approval only: both
// execution permissions (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED, LOCAL_RUN_ROOT_REAL_START_AUTHORIZED) stay false, so
// local-run is refused and the real 24 trials stay NOT_RUN. All 148 earlier denied items stay unchanged and in order; none
// is appended. Four path-bound exceptions, code only (no real OS operation): runner_controller_integration (result origin,
// the second permission check of the real port, their tests), execution_harness_cli (the local-run connection),
// real_os_primitive_release (local-flow.ts names issueLocalRealPort) and isolated_module_rule_change (the two exact new
// statements of the synthetic CLI static boundary). Retires the WP-M1-L2 Stage 1 authorization (frozen fixture
// tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-real-port-code-only-prep-policy.json).
const SC = 'packages/synthetic-cli/';
const MVP_M1S2A_RC_PATHS = ['src/local-synthetic-execution.ts', 'src/local-synthetic-real-port.ts', 'test/wp-m1-local-synthetic-execution.test.ts', 'test/wp-m1-local-real-port.test.ts'].map((p) => RC + p);
const MVP_M1S2A_CLI_PATHS = ['src/cli.ts', 'src/bin.ts', 'src/local-flow.ts', 'test/cli.test.ts', 'test/local-flow.test.ts', 'test/local-real-flow.test.ts', 'test/support.ts'].map((p) => SC + p);
const MVP_M1S2A_RC_ALLOWED = ['local_synthetic_result_origin_code', 'local_synthetic_process_port_code', 'local_synthetic_tests', 'local_synthetic_mutation_tests'];
const MVP_M1S2A_NO_OS = ' Code only: a code connection and a static contract; no real OS operation: no run root is created, no file is placed, no process is started, no signal is sent, no runtime is downloaded or installed, no execution permission is given (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false).';
const MVP_M1S2A_AUTHORIZATION = {
  scope: 'MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2A_CODE_ONLY',
  basis: {mvpLocalSyntheticStage2aBaselineCommit: '79570da1872efef7d75e740b5dc93fa0818fb4fe', authorizedBy: 'human', date: '2026-11-25', approvalRecord: 'STAGE2A_CODE_ONLY_GO'},
  allowed: [...MVP_M1S2A_RC_ALLOWED, 'local_synthetic_cli_flow_code', 'local_synthetic_bundle_code', 'local_synthetic_boundary_test_amendment', 'wp_m1_record', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: MVP_M1S2A_RC_ALLOWED,
    exceptionScope: 'WP-M1-L2 Stage 2A: localResultPortOf in local-synthetic-execution.ts (the port kind of a result the adapter itself returned; a copy, a relabelled or a hand-built result has none) and the second permission check of issueLocalRealPort in local-synthetic-real-port.ts (refused while LOCAL_RUN_ROOT_REAL_START_AUTHORIZED is false, both missing permissions named, before the real dependencies are built), with their tests. Recorded correction of the WP-M1-L2 Stage 1 policy text: since WP-M1-L2-A1 the sixth REAL_OPERATIONS reference of os-process-binding.ts is the gated real run-root factory createRealRunRootProcessPrimitive (refused by the binding itself while LOCAL_RUN_ROOT_REAL_START_AUTHORIZED is false, before the reference); createRunRootProcessPrimitive has no default operations. os-process-binding.ts is unchanged here.' + MVP_M1S2A_NO_OS + UR_TAIL,
    paths: MVP_M1S2A_RC_PATHS,
  }, {
    denied: 'execution_harness_cli',
    deniedScope: 'The denied item execution_harness_cli outside this exception.',
    exceptionAllowed: ['local_synthetic_cli_flow_code'],
    exceptionScope: 'WP-M1-L2 Stage 2A: the CLI local-run command of the bundled candy-counter case connected to runLocalRealFlow and the bundle writer (mainAsync; the synchronous main never runs it). After the argument and output checks the real local port is asked first; while either execution permission is false local-run is refused before anything is read, placed, started or written (exit 3). A STOPPED, refused or partial run is shown and never written as a bundle; the test entry localRunOverFakeDepsForTest accepts a LOCAL_PROCESS_FAKE_DEPS port only. The Task A Verifier is unchanged and its verdict stays UNVERIFIED; the local comparison is never a verdict.' + MVP_M1S2A_NO_OS + UR_TAIL,
    paths: MVP_M1S2A_CLI_PATHS,
  }, {
    denied: 'real_os_primitive_release',
    deniedScope: 'The denied item real_os_primitive_release outside this exception.',
    exceptionAllowed: ['local_synthetic_cli_flow_code'],
    exceptionScope: 'WP-M1-L2 Stage 2A: local-flow.ts imports exactly issueLocalRealPort of local-synthetic-real-port.ts (no other name; no other synthetic CLI file names the module); issueLocalRealPort refuses PRODUCTION and refuses while either execution permission is false, before anything is built; nothing releases a real primitive to a caller.' + MVP_M1S2A_NO_OS + UR_TAIL,
    paths: [SC + 'src/local-flow.ts'],
  }, {
    denied: 'isolated_module_rule_change',
    deniedScope: 'The denied item isolated_module_rule_change outside this exception.',
    exceptionAllowed: ['local_synthetic_boundary_test_amendment'],
    exceptionScope: 'WP-M1-L2 Stage 2A: two exact statements added to the synthetic CLI static boundary: local-flow.ts may import only issueLocalRealPort from the local process port, bundle.ts only compareLocalObservations from the adapter; any other name, file or Runner module stays refused and cli.ts names no Runner module. The runner-controller boundary rules are unchanged.' + MVP_M1S2A_NO_OS + UR_TAIL,
    paths: [SC + 'test/static-boundary.test.ts'],
  }],
};
// MVP WP-M1-L2 Stage 2B prep (Human Decision WP-M1-L2-STAGE2B-PREP, docs/design/core/stage2/wp-m1-local-synthetic-execution-implementation.md
// section WP-M1-L2 Stage 2B prep, decided by the human at baseline 35d6fd3 after accepting Stage 2A-A1): code, policy and test
// preparation of the one-time real local run only. Both execution permissions stay false; no real trial, child process,
// file system placement or network. The test suite is separated from the real port (the real issuer refuses under a test
// runner; a REAL_LOCAL port only from the issuer the real port claims once; the general CLI refuses local-run; the one real
// entry is local-real-run.ts run directly by a human). All 148 earlier denied items stay unchanged and in order; none is
// appended. Five path-bound code-only exceptions. The execution scope (child_process_spawn, node_runtime_execution, ...) is a
// separate, unapplied proposal for the human. Retires the WP-M1-L2 Stage 2A authorization (frozen fixture
// tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-stage2a-code-only-prep-policy.json).
const MVP_M1S2B_RC_PATHS = ['src/local-synthetic-execution.ts', 'src/local-synthetic-real-port.ts', 'test/wp-m1-local-synthetic-execution.test.ts', 'test/wp-m1-local-real-port.test.ts', 'test/os-process-binding.test.ts', 'test/boundary.test.ts'].map((p) => RC + p);
const MVP_M1S2B_CLI_PATHS = ['src/cli.ts', 'src/local-flow.ts', 'src/local-real-run.ts', 'test/cli.test.ts', 'test/local-real-flow.test.ts'].map((p) => SC + p);
const MVP_M1S2B_RC_ALLOWED = ['local_synthetic_process_port_code', 'local_synthetic_tests', 'local_synthetic_mutation_tests'];
const MVP_M1S2B_NO_OS = ' Code only: no real OS operation: no run root is created, no file is placed, no process is started, no signal is sent, no runtime is downloaded or installed, no execution permission is given (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false); the human entry is not run.';
const MVP_M1S2B_AUTHORIZATION = {
  scope: 'MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2B_PREP_CODE_ONLY',
  basis: {mvpLocalSyntheticStage2bPrepBaselineCommit: '35d6fd340dabecc6083b0bbcddc5e1f8023e31b0', authorizedBy: 'human', date: '2026-11-25', approvalRecord: 'WP-M1-L2-STAGE2B-PREP'},
  allowed: [...MVP_M1S2B_RC_ALLOWED, 'local_synthetic_cli_flow_code', 'local_synthetic_human_entry_code', 'local_synthetic_boundary_test_amendment', 'wp_m1_record', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: MVP_M1S2B_RC_ALLOWED,
    exceptionScope: 'WP-M1-L2 Stage 2B prep: issueLocalRealPort also refuses under a test runner (NODE_TEST_CONTEXT / VITEST, whatever the permissions); issueLocalProcessPort never issues REAL_LOCAL; the one REAL_LOCAL issuer (claimRealLocalPortIssuer) is claimed once by local-synthetic-real-port.ts at its load and refuses while LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED is false; the package tests no longer pin the permission values (the policy check does) and never start a real primitive.' + MVP_M1S2B_NO_OS + UR_TAIL,
    paths: MVP_M1S2B_RC_PATHS,
  }, {
    denied: 'os_process_binding_execution',
    deniedScope: 'The denied item os_process_binding_execution outside this exception.',
    exceptionAllowed: ['local_synthetic_tests'],
    exceptionScope: 'WP-M1-L2 Stage 2B prep: the run-root test of os-process-binding.test.ts follows the binding permission (false: no primitive; true: a real primitive that is never started). os-process-binding.ts is unchanged.' + MVP_M1S2B_NO_OS + UR_TAIL,
    paths: [RC + 'test/os-process-binding.test.ts'],
  }, {
    denied: 'isolated_module_rule_change',
    deniedScope: 'The denied item isolated_module_rule_change outside this exception.',
    exceptionAllowed: ['local_synthetic_boundary_test_amendment'],
    exceptionScope: 'WP-M1-L2 Stage 2B prep: boundary.test.ts lets local-synthetic-real-port.ts read exactly process.env.NODE_TEST_CONTEXT and process.env.VITEST (presence only) and closes claimRealLocalPortIssuer to the adapter and the real port; static-boundary.test.ts moves the one issueLocalRealPort statement from local-flow.ts to the new human entry local-real-run.ts (which may also import node:os) and lets test files import only its pure localRealRunEntryRules.' + MVP_M1S2B_NO_OS + UR_TAIL,
    paths: [RC + 'test/boundary.test.ts', SC + 'test/static-boundary.test.ts'],
  }, {
    denied: 'execution_harness_cli',
    deniedScope: 'The denied item execution_harness_cli outside this exception.',
    exceptionAllowed: ['local_synthetic_cli_flow_code', 'local_synthetic_human_entry_code'],
    exceptionScope: 'WP-M1-L2 Stage 2B prep: the general CLI local-run checks its arguments and output and is refused (local_real_entry_required); localRunWithIssuer runs the flow over an issued port of the declared kind (the real port only with --confirm LOCAL_PROCESS_NOT_ISOLATED), asks the issuer before any source is read and hashes the inputs before and after; local-real-run.ts is the one human entry of the bundled candy-counter case (it runs only as the process entry, asks issueLocalRealPort, prints the run log and the run roots left in the OS tmpdir, never inspects or ends processes, never retries).' + MVP_M1S2B_NO_OS + UR_TAIL,
    paths: MVP_M1S2B_CLI_PATHS,
  }, {
    denied: 'real_os_primitive_release',
    deniedScope: 'The denied item real_os_primitive_release outside this exception.',
    exceptionAllowed: ['local_synthetic_human_entry_code'],
    exceptionScope: 'WP-M1-L2 Stage 2B prep: local-real-run.ts is the one synthetic CLI file that imports issueLocalRealPort (local-flow.ts no longer does); the real port refuses PRODUCTION, either execution permission that is false and any test runner, before anything is built.' + MVP_M1S2B_NO_OS + UR_TAIL,
    paths: [SC + 'src/local-real-run.ts'],
  }],
};
// MVP WP-M1-L2 Stage 2B placement read-back fix (Human Decision CODE_ONLY_FIX_GO after the first RUN-ONCE of 2026-11-26,
// decided by the human at baseline 2ca67f4): a placed file gets its exact mode with fchmod whatever the process umask (the
// first RUN-ONCE ran under umask 077 and every trial failed at the exact read-back), and the CLI trial lines name the port
// notes. Code only: both execution permissions stay false. All 148 earlier denied items stay unchanged and in order; none is
// appended. Two path-bound code-only exceptions. Retires the Stage 2B prep authorization (frozen fixture
// tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only-prep-policy.json).
const MVP_M1S2P_RC_ALLOWED = ['local_synthetic_process_port_code', 'local_synthetic_tests', 'local_synthetic_mutation_tests'];
const MVP_M1S2P_NO_OS = ' Code only: no real OS operation: no run root is created, no file is placed, no process is started, no execution permission is given (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false); the tests use an in-memory file system with a umask.';
const MVP_M1S2P_AUTHORIZATION = {
  scope: 'MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2B_PLACEMENT_FIX_CODE_ONLY',
  basis: {mvpLocalSyntheticStage2bPlacementFixBaselineCommit: '2ca67f43c61cfc26b1333b942ec36f61af89f1ac', authorizedBy: 'human', date: '2026-11-26', approvalRecord: 'STAGE2B-PLACEMENT-READBACK-FIX'},
  allowed: [...MVP_M1S2P_RC_ALLOWED, 'local_synthetic_cli_flow_code', 'wp_m1_record', 'kiro_development_evidence'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'runner_controller_integration',
    deniedScope: 'The denied item runner_controller_integration outside this exception.',
    exceptionAllowed: MVP_M1S2P_RC_ALLOWED,
    exceptionScope: 'WP-M1-L2 Stage 2B placement read-back fix: local-synthetic-real-port.ts creates every placed file exclusively owner-only, writes it, sets its exact mode with fchmod on the same descriptor and always closes it (writeExclusiveExact); a failed write, fchmod or close is a failed placement (NOT_RUN, nothing started, the run root removed); the exact read-back, the 0700 run root and the path rules are unchanged; with its tests.' + MVP_M1S2P_NO_OS + UR_TAIL,
    paths: ['src/local-synthetic-real-port.ts', 'test/wp-m1-local-real-port.test.ts'].map((p) => RC + p),
  }, {
    denied: 'execution_harness_cli',
    deniedScope: 'The denied item execution_harness_cli outside this exception.',
    exceptionAllowed: ['local_synthetic_cli_flow_code'],
    exceptionScope: 'WP-M1-L2 Stage 2B placement read-back fix: the CLI trial lines of a run without a bundle also name the port notes (notes=..., closed tokens such as readback_mismatch, placement_failed, run_root_invalid); the reasons and the Verifier are unchanged; with its test.' + MVP_M1S2P_NO_OS + UR_TAIL,
    paths: ['src/cli.ts', 'test/local-real-flow.test.ts'].map((p) => SC + p),
  }],
};
// Product Completion WP-1 Evidence display accuracy (Human Decision PRODUCT-COMPLETION-WP1-20261126, decided by the human
// at baseline bba37fb after the Stage 2B RUN-ONCE): the CLI and Phantom Studio show what a verified bundle records (its
// origin, trial counts, local comparison, isolation, provenance and known limitations) instead of fixed fixture texts. Display
// only: the Verifier, the Evidence Bundle format (bundle.ts, labels.ts), every execution gate and both execution permissions
// are unchanged. All 148 earlier denied items stay unchanged and in order; none is appended. Three path-bound display-only
// exceptions. Retires the Stage 2B placement read-back fix authorization (frozen fixture
// tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-stage2b-placement-fix-code-only-prep-policy.json).
// WP1-TEST-CLOSEOUT-20261126 (Human Decision within this scope; phase, basis, allowed and denied unchanged): the Studio
// exceptions also name test/renderer/layout-components.test.tsx (its fixture expectations state the FIXTURE origin), and the
// migration companion test tools/b2-entry/test/authorization-migration.test.mjs names the live scope (authorization_policy_migration;
// no exception, as in every earlier migration).
// WP1-V10B-TEST-CONFINEMENT-20261126 (Human Decision within this scope, plan A; phase, scope, basis, the 148 denied items
// and the three exceptions unchanged): one allowed item, probe_harness_test_confinement, appended. It covers only the six
// B1 / B2 Entry test files below: network stubs (curl / wget first on PATH) for the B1 bootstrap / run tests, and the
// test-only write guard (an in-process node:fs check, not OS isolation) with B2E_OUT for the locally executed B2 Entry
// fixtures. No production script, guest fixture, harness library, configuration or product code; no exception.
export const PC_WP1_V10B_TEST_FILES = Object.freeze([
  'tools/b1/test/harness.test.mjs',
  'tools/b2-entry/test/engagement.test.mjs',
  'tools/b2-entry/test/root-cause.test.mjs',
  'tools/b2-entry/test/resource.test.mjs',
  'tools/b2-entry/test/write-guard.mjs',
  'tools/b2-entry/test/write-confinement.test.mjs',
]);
const PC_WP1_STUDIO_ALLOWED = ['evidence_display_studio_code', 'evidence_display_tests'];
const PC_WP1_TAIL = ' Display only: the Verifier, the Evidence Bundle format (packages/synthetic-cli/src/bundle.ts and labels.ts) and every reader check are unchanged; no trial is run, no file is placed, no process is started, no execution permission is given (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false); the tests use synthetic or in-memory data and temporary directories under the OS tmpdir.' + UR_TAIL;
const PC_WP1_STUDIO_SCOPE = 'Product Completion WP-1 Evidence display accuracy: Phantom Studio shows the Evidence origin, trial counts, local comparison, isolation, provenance and known limitations of a bundle the reader accepted, from closed display constants selected by the verified origin and port; LOCAL_MATCH is never shown as a Verifier verdict; an unknown origin or port is refused (no verdict); unverified manifest text is not shown. The renderer never decides a verdict or changes Evidence; no IPC channel, dependency, Electron launch or packaging; with its tests. WP1-TEST-CLOSEOUT-20261126: also test/renderer/layout-components.test.tsx, only to state the FIXTURE origin its fixture expectations assume.' + PC_WP1_TAIL;
const PC_WP1_STUDIO_PATHS = ['src/main/bundle-adapter.ts', 'src/shared/bundle-view.ts', 'src/shared/status.ts',
  'src/renderer/components/evidence/EvidenceViews.tsx', 'src/renderer/components/evidence/EvidencePanel.tsx',
  'src/renderer/components/evidence/ReferencePanel.tsx', 'src/renderer/screens/EvidenceScreen.tsx', 'src/renderer/styles/screens.css',
  'test/main/bundle-adapter.test.ts', 'test/renderer/studio.test.tsx', 'test/renderer/screens.test.tsx', 'test/renderer/a11y.test.tsx',
  'test/shared/status.test.ts', 'test/support/bundles.ts', 'test/renderer/layout-components.test.tsx'].map((p) => 'apps/studio/' + p);
const PC_WP1_AUTHORIZATION = {
  scope: 'PRODUCT_COMPLETION_WP1_EVIDENCE_DISPLAY_ACCURACY_CODE_ONLY',
  basis: {productCompletionWp1BaselineCommit: 'bba37fb6c9591527e020644793850396eceff624', authorizedBy: 'human', date: '2026-11-26', approvalRecord: 'PRODUCT-COMPLETION-WP1-20261126'},
  allowed: ['evidence_display_cli_code', 'evidence_display_studio_code', 'evidence_display_tests', 'authorization_policy_migration', 'previous_policy_freezing', 'kiro_development_evidence', 'probe_harness_test_confinement'],
  denied: [...WP_D_UR_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'ui',
    deniedScope: 'The denied item ui outside this exception.',
    exceptionAllowed: PC_WP1_STUDIO_ALLOWED,
    exceptionScope: PC_WP1_STUDIO_SCOPE,
    paths: PC_WP1_STUDIO_PATHS,
  }, {
    denied: 'apps_studio_change',
    deniedScope: 'The denied item apps_studio_change outside this exception.',
    exceptionAllowed: PC_WP1_STUDIO_ALLOWED,
    exceptionScope: PC_WP1_STUDIO_SCOPE,
    paths: PC_WP1_STUDIO_PATHS,
  }, {
    denied: 'execution_harness_cli',
    deniedScope: 'The denied item execution_harness_cli outside this exception.',
    exceptionAllowed: ['evidence_display_cli_code', 'evidence_display_tests'],
    exceptionScope: 'Product Completion WP-1 Evidence display accuracy: only the display functions of cli.ts (the run / verify header, outcome, local summary and notices) select their texts by the verified origin and port of the bundle; a fixture bundle prints exactly what it printed before; LOCAL_MATCH is never printed as a Verifier verdict; the local-run flow, its entry (local-real-run.ts) and every exit code are unchanged; with its tests.' + PC_WP1_TAIL,
    paths: ['src/cli.ts', 'test/cli.test.ts', 'test/local-real-flow.test.ts'].map((p) => SC + p),
  }],
};
// Product Completion WP-2 Documentation Alignment (Human Decision WP2-DOCUMENTATION-ALIGNMENT-20261126, decided by the
// human at baseline a3384e2 after the WP-1 local commit): the user-facing documents are aligned with the implementation
// and the recorded verification. Documents only: no code, test (other than this migration's own), configuration, asset,
// package.json or CI change. All 148 denied items stay unchanged and in order (the WP-1 list); none is appended. One
// path-bound exception (apps_studio_change, the seven Studio documents). Retires the WP-1 authorization (frozen fixture
// tools/prep/fixtures/product-completion-wp1-evidence-display-accuracy-code-only-prep-policy.json).
export const PC_WP2_DOC_FILES = Object.freeze([
  'README.md',
  'START-HERE.md',
  'SECURITY.md',
  'packages/synthetic-cli/README.md',
  'apps/studio/README.md',
  'apps/studio/docs/known-limitations.md',
  'apps/studio/docs/architecture.md',
  'apps/studio/docs/gui-acceptance.md',
  'apps/studio/docs/review-checklists.md',
  'apps/studio/docs/requirements-traceability.md',
  'apps/studio/docs/next-human-gate.md',
  'docs/compliance/kiroween-2026-compliance.md',
  'docs/compliance/development-provenance.md',
]);
const PC_WP2_STUDIO_DOCS = PC_WP2_DOC_FILES.filter((f) => f.startsWith('apps/studio/'));
const PC_WP2_AUTHORIZATION = {
  scope: 'PRODUCT_COMPLETION_WP2_DOCUMENTATION_ALIGNMENT_CODE_ONLY',
  basis: {productCompletionWp2BaselineCommit: 'a3384e220cb33ce88f7fd3d0f76e8925d66686b5', authorizedBy: 'human', date: '2026-11-26', approvalRecord: 'WP2-DOCUMENTATION-ALIGNMENT-20261126'},
  allowed: ['documentation_alignment', 'authorization_policy_migration', 'previous_policy_freezing'],
  denied: [...PC_WP1_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'apps_studio_change',
    deniedScope: 'The denied item apps_studio_change outside this exception.',
    exceptionAllowed: ['documentation_alignment'],
    exceptionScope: 'Product Completion WP-2 Documentation Alignment: only the seven listed Phantom Studio Markdown documents are aligned with the implementation and the recorded verification (features, Evidence origins, verification state, known limitations). Documents only: no source, test, configuration, build script, asset or dependency change; nothing is launched, packaged or executed. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED); LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false.',
    paths: [...PC_WP2_STUDIO_DOCS],
  }],
};
// Product Completion WP-3 Safe Demo Path (Human Decision WP3-SAFE-DEMO-PATH-CODE-ONLY-20261127, decided by the human at
// baseline 4af1a9b after the WP-2 local commit): a synthetic-fixture demo guide (docs/safe-demo-path.md, new) and the
// links, temporary-directory examples and demo script outline that point to it. Documents only: no code, test (other than
// this migration's own), test harness, GUI, configuration, asset, package.json or CI change; gui-acceptance.md is
// deferred to WP-4. All 148 denied items stay unchanged and in order (the WP-2 list); none is appended. One path-bound
// exception (apps_studio_change, two Studio documents). Retires the WP-2 authorization (frozen fixture
// tools/prep/fixtures/product-completion-wp2-documentation-alignment-code-only-prep-policy.json).
export const PC_WP3_DOC_FILES = Object.freeze([
  'docs/safe-demo-path.md',
  'README.md',
  'START-HERE.md',
  'packages/synthetic-cli/README.md',
  'apps/studio/README.md',
  'apps/studio/docs/review-checklists.md',
  'docs/compliance/development-provenance.md',
]);
const PC_WP3_STUDIO_DOCS = PC_WP3_DOC_FILES.filter((f) => f.startsWith('apps/studio/'));
const PC_WP3_AUTHORIZATION = {
  scope: 'PRODUCT_COMPLETION_WP3_SAFE_DEMO_PATH_CODE_ONLY',
  basis: {productCompletionWp3BaselineCommit: '4af1a9b6f2095acb65268b0d2db848cb4e1a0c21', authorizedBy: 'human', date: '2026-11-27', approvalRecord: 'WP3-SAFE-DEMO-PATH-CODE-ONLY-20261127'},
  allowed: ['safe_demo_path_documentation', 'authorization_policy_migration', 'previous_policy_freezing'],
  denied: [...PC_WP2_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'apps_studio_change',
    deniedScope: 'The denied item apps_studio_change outside this exception.',
    exceptionAllowed: ['safe_demo_path_documentation'],
    exceptionScope: 'Product Completion WP-3 Safe Demo Path: only the two listed Phantom Studio Markdown documents link to the synthetic-fixture demo guide docs/safe-demo-path.md, write their example bundles outside the repository and carry the current demo script outline. Documents only: no source, test, configuration, build script, asset or dependency change; nothing is built, launched, packaged or executed. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED); LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false.',
    paths: [...PC_WP3_STUDIO_DOCS],
  }],
};
// Product Completion WP-4 GUI E2E & demo validation (Human Decisions WP4-GUI-E2E-VALIDATION-20261127 and
// WP4-LOOPBACK-EXCEPTION-20261127, decided by the human at baseline ea78b24 after the WP-3 local commit): the human runs
// the Studio build, the E2E workspace preparation, the Playwright GUI E2E and the safe demo rehearsal; the agent aligns
// the demo guide and the GUI acceptance runbook and later records the human's reported results. No product code, test,
// E2E harness, configuration, asset, package.json or CI change. All 148 denied items stay unchanged and in order (the
// WP-3 list); none is appended. Three path-bound exceptions: child_process_spawn (human-run entry commands only),
// network_access (loopback to the debugging endpoints of the Electron the human-run Playwright launched, only) and
// apps_studio_change (two Studio documents). Retires the WP-3 authorization (frozen fixture
// tools/prep/fixtures/product-completion-wp3-safe-demo-path-code-only-prep-policy.json).
export const PC_WP4_DOC_FILES = Object.freeze([
  'docs/safe-demo-path.md',
  'apps/studio/docs/gui-acceptance.md',
  'README.md',
  'apps/studio/README.md',
  'docs/compliance/development-provenance.md',
]);
const PC_WP4_AUTHORIZATION = {
  scope: 'PRODUCT_COMPLETION_WP4_GUI_E2E_DEMO_VALIDATION',
  basis: {productCompletionWp4BaselineCommit: 'ea78b242f85ce2106922a0e2e3030c04eeb3323e', authorizedBy: 'human', date: '2026-11-27', approvalRecord: 'WP4-GUI-E2E-VALIDATION-20261127', networkExceptionApprovalRecord: 'WP4-LOOPBACK-EXCEPTION-20261127'},
  allowed: ['gui_e2e_human_execution', 'safe_demo_rehearsal_human_execution', 'gui_acceptance_documentation', 'authorization_policy_migration', 'previous_policy_freezing'],
  denied: [...PC_WP3_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: "child_process_spawn",
    deniedScope: "The denied item child_process_spawn outside this exception.",
    exceptionAllowed: ["gui_e2e_human_execution","safe_demo_rehearsal_human_execution"],
    exceptionScope: "Product Completion WP-4 GUI E2E and demo validation, run by the human only, never by the agent: only the processes started by these entry commands in apps/studio: node scripts/build.mjs and node scripts/verify-build.mjs (Studio build and its check), node test/e2e/prepare-workspace.ts (synthetic E2E workspace under the OS temporary directory), npx --no-install playwright test -c test/e2e/playwright.config.ts (the GUI E2E; Playwright starts one unpackaged Electron per test) and npx --no-install electron . --phantom-studio-test-user-data=<marked directory under the OS temporary directory> (the manual launch of the safe demo and the runbook). Child processes: the Playwright test runner and worker, Electron and its helper processes, and any process the build tool starts itself. Purpose: GUI acceptance and the synthetic demo rehearsal. Product code, the CLI and the Runner never start a process; no packaged app; no local-run; every execution constant stays false.",
    paths: ["apps/studio/test/e2e/**","apps/studio/scripts/build.mjs","apps/studio/scripts/verify-build.mjs"],
  }, {
    denied: "network_access",
    deniedScope: "The denied item network_access outside this exception.",
    exceptionAllowed: ["gui_e2e_human_execution"],
    exceptionScope: "Product Completion WP-4 limited loopback exception (WP4-LOOPBACK-EXCEPTION-20261127), run by the human only: only during the approved Playwright GUI E2E command (npx --no-install playwright test -c test/e2e/playwright.config.ts in apps/studio), the Playwright test runner may connect to the debugging endpoints of the Electron process it launched itself (Node inspector --inspect=0 and Chromium --remote-debugging-port=0) on 127.0.0.1 or ::1 only, on ports assigned at run time, for the duration of that run only. Forbidden: any external IP address, external DNS lookup, download or upload, listening on 0.0.0.0 or any non-loopback address, network access by the agent, any use by product code, the CLI or the manual demo rehearsal. The Chromium listening address is not verified statically and must be checked during the run; a non-loopback listener or connection stops the run. This exception is a procedural record, not an OS-level network control.",
    paths: ["apps/studio/test/e2e/**"],
  }, {
    denied: "apps_studio_change",
    deniedScope: "The denied item apps_studio_change outside this exception.",
    exceptionAllowed: ["gui_acceptance_documentation"],
    exceptionScope: "Product Completion WP-4 GUI acceptance documentation: only the two listed Phantom Studio Markdown documents are aligned with the current GUI E2E suite and the WP-4 run plan, and later record the human\'s reported results. Documents only: no source, test, E2E harness, configuration, build script, asset or dependency change. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED); LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false.",
    paths: ["apps/studio/docs/gui-acceptance.md","apps/studio/README.md"],
  }],
};
// Product Refinement WP-5 Phantom Studio UI (Human Decision "WP-5 Phase 0A Authorization Migration", decided by the human
// at baseline 1ce865a on the WP-5 Phase B design and the Phase 0 proposal; the decision supplies no date or identifier, so
// none is recorded): the renderer-only four-item navigation, Studio UX, five state characters and Prepare layout, for
// Phases 1 to 5. All 148 denied items stay unchanged and in order (the WP-4 list); none is appended. Four path-bound
// exceptions: ui and apps_studio_change (the listed renderer, display mapping, stylesheet, asset copy, build check, test
// and Studio document files only; no main, preload, IPC, packages or dependency change), child_process_spawn (the
// human-run WP-4 entry commands, and agent commands that start no child process) and network_access (the WP-4 loopback
// scope, human-run Playwright only). Retires the WP-4 authorization (frozen fixture
// tools/prep/fixtures/product-completion-wp4-gui-e2e-demo-validation-prep-policy.json).
// WP-5 Phase 0C amendment (Human Decisions HD-C1 and HD-C2; no date or identifier supplied): the Studio file list grows from
// 44 to 46 with test/main/e2e-workspace.test.ts and test/static/boundary.test.ts, only for their screen-structure
// assertions (menu count, screen labels and headings, the start screen, where the Evidence detail lives, scrolling). Every
// workspace, user-data, launch, network, PASS-artwork, renderer-verdict and security assertion stays. Allowed, Denied,
// basis, exception kinds and exception texts are unchanged.
// WP-5 Phase 1 correction (Human Decision; no date or identifier supplied): 46 to 47 with
// src/renderer/components/ErrorBoundary.tsx, only so that its button says where it goes ("Back to Prepare"); its catching,
// reset and no-telemetry behaviour stay. Allowed, Denied, basis, exception kinds and texts are unchanged.
export const PC_WP5_STUDIO_CODE_FILES = Object.freeze([
  "apps/studio/src/renderer/App.tsx",
  "apps/studio/src/renderer/state/store.tsx",
  "apps/studio/src/renderer/state/actions.ts",
  "apps/studio/src/renderer/components/layout/Sidebar.tsx",
  "apps/studio/src/renderer/screens/StudioScreen.tsx",
  "apps/studio/src/renderer/screens/EvidenceScreen.tsx",
  "apps/studio/src/renderer/screens/SettingsScreen.tsx",
  "apps/studio/src/renderer/components/evidence/EvidencePanel.tsx",
  "apps/studio/src/renderer/components/evidence/VerificationPanel.tsx",
  "apps/studio/src/renderer/components/characters/Characters.tsx",
  "apps/studio/src/renderer/components/ui/Badges.tsx",
  // WP-5 Phase 1 correction (Human Decision; no date or identifier supplied): only the ErrorBoundary button text.
  "apps/studio/src/renderer/components/ErrorBoundary.tsx",
  "apps/studio/src/renderer/styles/screens.css",
  "apps/studio/src/renderer/styles/components.css",
  "apps/studio/src/renderer/styles/layout.css",
  "apps/studio/src/shared/status.ts",
  "apps/studio/src/renderer/assets/characters/PROVENANCE.json",
  "apps/studio/scripts/verify-build.mjs",
  "apps/studio/test/renderer/screens.test.tsx",
  "apps/studio/test/renderer/a11y.test.tsx",
  "apps/studio/test/renderer/compare.test.tsx",
  "apps/studio/test/renderer/target.test.tsx",
  "apps/studio/test/renderer/studio.test.tsx",
  "apps/studio/test/renderer/store.test.ts",
  "apps/studio/test/renderer/layout-components.test.tsx",
  "apps/studio/test/renderer/harness.tsx",
  "apps/studio/test/shared/status.test.ts",
  "apps/studio/test/static/assets-package.test.ts",
  "apps/studio/test/e2e/fixtures.ts",
  "apps/studio/test/e2e/studio.e2e.ts",
  // WP-5 Phase 0C (HD-C1, HD-C2): the two static tests whose screen-structure assertions follow the four-item layout.
  "apps/studio/test/main/e2e-workspace.test.ts",
  "apps/studio/test/static/boundary.test.ts",
  "apps/studio/src/renderer/screens/PrepareScreen.tsx",
  "apps/studio/src/renderer/components/prepare/ConditionsDraft.tsx",
  "apps/studio/src/renderer/components/prepare/SamplePhantom.tsx",
  "apps/studio/src/renderer/components/evidence/ShareReadiness.tsx",
  "apps/studio/src/renderer/components/settings/CapabilityList.tsx",
  "apps/studio/src/renderer/assets/characters/verification-fail.png",
  "apps/studio/src/renderer/assets/characters/verification-not-run.png",
  "apps/studio/src/renderer/assets/characters/verification-unverified.png",
  "apps/studio/src/renderer/assets/characters/verification-rejected.png",
  "apps/studio/test/renderer/prepare.test.tsx",
  "apps/studio/src/renderer/screens/HomeScreen.tsx",
  "apps/studio/src/renderer/screens/ImportScreen.tsx",
  "apps/studio/src/renderer/screens/TargetScreen.tsx",
  "apps/studio/src/renderer/screens/CompareScreen.tsx",
  "apps/studio/src/renderer/screens/ShareReviewScreen.tsx",
  // WP5-CLOSURE-AMENDMENT-20261201 (Human Decision): ReferencePanel shows bundle_read_failed as ERROR through the existing
  // isInternalReadFailure(); a reader refusal stays "Bundle refused". No other display logic changes.
  "apps/studio/src/renderer/components/evidence/ReferencePanel.tsx",
]);
export const PC_WP5_NEW_FILES = Object.freeze([
  "apps/studio/src/renderer/screens/PrepareScreen.tsx",
  "apps/studio/src/renderer/components/prepare/ConditionsDraft.tsx",
  "apps/studio/src/renderer/components/prepare/SamplePhantom.tsx",
  "apps/studio/src/renderer/components/evidence/ShareReadiness.tsx",
  "apps/studio/src/renderer/components/settings/CapabilityList.tsx",
  "apps/studio/src/renderer/assets/characters/verification-fail.png",
  "apps/studio/src/renderer/assets/characters/verification-not-run.png",
  "apps/studio/src/renderer/assets/characters/verification-unverified.png",
  "apps/studio/src/renderer/assets/characters/verification-rejected.png",
  "apps/studio/test/renderer/prepare.test.tsx",
]);
export const PC_WP5_DELETED_FILES = Object.freeze([
  "apps/studio/src/renderer/screens/HomeScreen.tsx",
  "apps/studio/src/renderer/screens/ImportScreen.tsx",
  "apps/studio/src/renderer/screens/TargetScreen.tsx",
  "apps/studio/src/renderer/screens/CompareScreen.tsx",
  "apps/studio/src/renderer/screens/ShareReviewScreen.tsx",
]);
export const PC_WP5_STUDIO_DOC_FILES = Object.freeze([
  "apps/studio/README.md",
  "apps/studio/docs/gui-acceptance.md",
  "apps/studio/docs/visual-review.md",
  "apps/studio/docs/requirements-traceability.md",
  "apps/studio/docs/known-limitations.md",
  "apps/studio/docs/architecture.md",
]);
// WP5-CLOSURE-AMENDMENT-20261201 (Human Decision): submission documentation only. The root README (four screens, latest
// verification state, Judge Quick Start, Generate scope, Synthetic / Measured, macOS source launch; unverified steps are
// NOT_PROVEN) and the seven stage2 documents whose personal home path is replaced by ~ or $HOME (meaning of every command,
// decision, date, signature and technical conclusion unchanged; HD-0023 and HD-0025 carry an editorial note). Git history
// is not rewritten. No denied item covers these files; the item wp5_closure_documentation names them explicitly.
export const PC_WP5_CLOSURE_DOC_FILES = Object.freeze([
  "README.md",
  "docs/design/core/stage2/decisions/HD-0023.md",
  "docs/design/core/stage2/decisions/HD-0025.md",
  "docs/design/core/stage2/stage2b-final-authorization-package.md",
  "docs/design/core/stage2/stage2b-policy-final-package.md",
  "docs/design/core/stage2/stage2b-r9-human-approval-procedure.md",
  "docs/design/core/stage2/stage2b-readiness-closure.md",
  "docs/design/core/stage2/stage2b-wp6-0-r4-final-human-review.md",
]);
// WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201 (Human Decision): Kiroween 2026 submission preparation on the release baseline
// 0a502ec, documentation only. The compliance ledger and the development provenance record are appended to (earlier
// entries are not rewritten); docs/release holds the English Devpost submission draft and the demo script. Nothing is
// committed, pushed or published under this item. No denied item covers these files; the item
// wp5_release_compliance_documentation names them explicitly.
export const PC_WP5_RELEASE_DOC_FILES = Object.freeze([
  "docs/compliance/kiroween-2026-compliance.md",
  "docs/compliance/development-provenance.md",
  "docs/release/devpost-submission.md",
  "docs/release/demo-script.md",
]);
// WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202 (Human Decision): documentation only, on the release candidate 837c838. A new
// incident record for the 2026-12-01 recurrence of the .kiroignore boundary violation (the 2026-11-07 record under
// apps/studio/docs is not changed: apps_studio_change stays denied outside its exception), Kiro usage evidence appended
// from 2026-11-07 (earlier entries are not rewritten), and the root README Electron note corrected so that it no longer
// rests on the boundary violation. No denied item covers these files; the item wp5_evidence_integrity_documentation
// names them explicitly.
export const PC_WP5_EVIDENCE_INTEGRITY_DOC_FILES = Object.freeze([
  "docs/development/agent-boundary-incident-2026-12-01.md",
  "docs/development/kiro-usage-evidence.md",
  "README.md",
]);
export const PC_WP5_PROVENANCE_FILES = Object.freeze([
  "docs/design/references/PROVENANCE.md",
]);
export const PC_WP5_AGENT_COMMANDS = Object.freeze([
  "node tools/prep/check.mjs",
  "node --test --test-isolation=none --test-skip-pattern='hook command fails nonzero|concurrent checks are read-only' tools/prep/check.test.mjs",
  "node --test --test-isolation=none --test-name-pattern='frozen B2 Entry Closure authorization|the live policy is' tools/b2-entry/test/authorization-migration.test.mjs",
  "node node_modules/typescript/bin/tsc -p apps/studio/tsconfig.electron.json",
  "node node_modules/typescript/bin/tsc -p apps/studio/tsconfig.renderer.json",
  "node node_modules/typescript/bin/tsc -p apps/studio/tsconfig.e2e.json",
]);
const PC_WP5_AGENT_COMMAND_PATHS = Object.freeze([
  "tools/prep/check.mjs",
  "tools/prep/check.test.mjs",
  "tools/b2-entry/test/authorization-migration.test.mjs",
  "apps/studio/tsconfig.electron.json",
  "apps/studio/tsconfig.renderer.json",
  "apps/studio/tsconfig.e2e.json",
]);
const PC_WP5_AUTHORIZATION = {
  scope: 'PRODUCT_REFINEMENT_WP5_STUDIO_UI_CODE_ONLY',
  basis: {"productRefinementWp5BaselineCommit": "1ce865abcaec8bfbc9465c2ee9ecc41f30f14fcb", "authorizedBy": "human", "approvalRecord": "WP-5 Phase 0A Authorization Migration (Human Decision; no date or identifier supplied)", "networkExceptionApprovalRecord": "WP-5 Phase 0A Authorization Migration (Human Decision): loopback scope identical to WP4-LOOPBACK-EXCEPTION-20261127", "closureAmendmentApprovalRecord": "WP5-CLOSURE-AMENDMENT-20261201 (Human Decision: ReferencePanel ERROR display, root README and personal-path replacement in seven stage2 documents)", "releaseComplianceAmendmentApprovalRecord": "WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201 (Human Decision: Kiroween compliance ledger, development provenance supplement, Devpost submission draft and English demo script under docs/release; release baseline 0a502ec)", "evidenceIntegrityAmendmentApprovalRecord": "WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202 (Human Decision: incident record of the 2026-12-01 .kiroignore boundary violation, Kiro usage evidence from 2026-11-07, README evidence-source correction; release candidate 837c838)"},
  allowed: ["wp5_studio_renderer_code", "wp5_studio_tests", "wp5_character_asset_identical_copy", "wp5_asset_provenance_record", "wp5_studio_documentation", "wp5_agent_static_verification", "gui_e2e_human_execution", "authorization_policy_migration", "previous_policy_freezing", "wp5_closure_documentation", "wp5_release_compliance_documentation", "wp5_evidence_integrity_documentation"],
  denied: [...PC_WP4_AUTHORIZATION.denied],
  deniedExceptions: [{
    denied: 'ui',
    deniedScope: 'The denied item ui outside this exception.',
    exceptionAllowed: ["wp5_studio_renderer_code", "wp5_studio_tests", "wp5_character_asset_identical_copy"],
    exceptionScope: "Product Refinement WP-5 Phantom Studio UI (Human Decision 'WP-5 Phase 0A Authorization Migration' on the WP-5 Phase B design, HD-B1 to HD-B5 and U-1 to U-8): only the listed renderer, display mapping (src/shared/status.ts), stylesheet, character asset copy, build check and test files under apps/studio, for WP-5 Phases 1 to 5 in this order: the four-item navigation (Prepare, Phantom Studio, Evidence, Settings) with every existing feature moved, not removed; the Studio action row and Evidence summary; the five approved state characters; the Prepare information layout. New files only: src/renderer/screens/PrepareScreen.tsx, src/renderer/components/prepare/ConditionsDraft.tsx, src/renderer/components/prepare/SamplePhantom.tsx, src/renderer/components/evidence/ShareReadiness.tsx, src/renderer/components/settings/CapabilityList.tsx, src/renderer/assets/characters/verification-fail.png, src/renderer/assets/characters/verification-not-run.png, src/renderer/assets/characters/verification-unverified.png, src/renderer/assets/characters/verification-rejected.png, test/renderer/prepare.test.tsx. Deleted files only, after their content is moved: src/renderer/screens/HomeScreen.tsx, src/renderer/screens/ImportScreen.tsx, src/renderer/screens/TargetScreen.tsx, src/renderer/screens/CompareScreen.tsx, src/renderer/screens/ShareReviewScreen.tsx. The renderer never decides or changes a verdict or Evidence: PASS, FAIL and UNVERIFIED are copied from the Verifier's report of a reader-accepted synthetic bundle; REJECTED only for a bundle the reader refused, shown with its code (an unknown refusal code stays REJECTED); bundle_read_failed and IPC failures are ERROR; an unknown verdict or a non-synthetic class is UNKNOWN; none of them is shown as a success, and the PASS artwork only for a Verifier PASS. The Verifier, the reader and every Integrity check, safety control and approval gate are unchanged. No change to src/main, src/preload, src/shared/ipc.ts or any other shared contract, packages, package.json, package-lock.json, electron-builder.json, vite.config.ts or the Playwright configuration; no new IPC channel, dependency, remote content, packaging or Electron launch by the agent. Character assets: only byte-identical copies (same SHA-256) of the five originals in docs/design/references that are recorded in PROVENANCE.md (the three new originals only after the separately approved Phase 0B provenance record), each recorded in src/renderer/assets/characters/PROVENANCE.json with its original's SHA-256; the originals are never edited, overwritten, re-encoded or resized, and no derivative or substitute image is made. No commit or push is authorized by this policy. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED); LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false; Gate3 stays NO-GO, Production Binding and Measured verification stay disabled; no trial, REAL_LOCAL run or Runner operation. Code only: in production this is always REFUSED.",
    paths: [...PC_WP5_STUDIO_CODE_FILES],
  }, {
    denied: 'apps_studio_change',
    deniedScope: 'The denied item apps_studio_change outside this exception.',
    exceptionAllowed: ["wp5_studio_renderer_code", "wp5_studio_tests", "wp5_character_asset_identical_copy", "wp5_studio_documentation"],
    exceptionScope: "Product Refinement WP-5 Phantom Studio UI (Human Decision 'WP-5 Phase 0A Authorization Migration' on the WP-5 Phase B design, HD-B1 to HD-B5 and U-1 to U-8): only the listed renderer, display mapping (src/shared/status.ts), stylesheet, character asset copy, build check and test files under apps/studio, for WP-5 Phases 1 to 5 in this order: the four-item navigation (Prepare, Phantom Studio, Evidence, Settings) with every existing feature moved, not removed; the Studio action row and Evidence summary; the five approved state characters; the Prepare information layout. New files only: src/renderer/screens/PrepareScreen.tsx, src/renderer/components/prepare/ConditionsDraft.tsx, src/renderer/components/prepare/SamplePhantom.tsx, src/renderer/components/evidence/ShareReadiness.tsx, src/renderer/components/settings/CapabilityList.tsx, src/renderer/assets/characters/verification-fail.png, src/renderer/assets/characters/verification-not-run.png, src/renderer/assets/characters/verification-unverified.png, src/renderer/assets/characters/verification-rejected.png, test/renderer/prepare.test.tsx. Deleted files only, after their content is moved: src/renderer/screens/HomeScreen.tsx, src/renderer/screens/ImportScreen.tsx, src/renderer/screens/TargetScreen.tsx, src/renderer/screens/CompareScreen.tsx, src/renderer/screens/ShareReviewScreen.tsx. The renderer never decides or changes a verdict or Evidence: PASS, FAIL and UNVERIFIED are copied from the Verifier's report of a reader-accepted synthetic bundle; REJECTED only for a bundle the reader refused, shown with its code (an unknown refusal code stays REJECTED); bundle_read_failed and IPC failures are ERROR; an unknown verdict or a non-synthetic class is UNKNOWN; none of them is shown as a success, and the PASS artwork only for a Verifier PASS. The Verifier, the reader and every Integrity check, safety control and approval gate are unchanged. No change to src/main, src/preload, src/shared/ipc.ts or any other shared contract, packages, package.json, package-lock.json, electron-builder.json, vite.config.ts or the Playwright configuration; no new IPC channel, dependency, remote content, packaging or Electron launch by the agent. Character assets: only byte-identical copies (same SHA-256) of the five originals in docs/design/references that are recorded in PROVENANCE.md (the three new originals only after the separately approved Phase 0B provenance record), each recorded in src/renderer/assets/characters/PROVENANCE.json with its original's SHA-256; the originals are never edited, overwritten, re-encoded or resized, and no derivative or substitute image is made. No commit or push is authorized by this policy. Every execution gate, execution constant and the Candidate run entry stay as they are (REFUSED); LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED stay false; Gate3 stays NO-GO, Production Binding and Measured verification stay disabled; no trial, REAL_LOCAL run or Runner operation. Code only: in production this is always REFUSED. Documents: only the six listed Phantom Studio Markdown documents are aligned with the four-item navigation, the state characters and the GUI E2E plan, and later record the human's reported results.",
    paths: [...PC_WP5_STUDIO_CODE_FILES, ...PC_WP5_STUDIO_DOC_FILES],
  }, {
    denied: 'child_process_spawn',
    deniedScope: 'The denied item child_process_spawn outside this exception.',
    exceptionAllowed: ["gui_e2e_human_execution", "wp5_agent_static_verification"],
    exceptionScope: "Product Refinement WP-5 test execution. Human only, never the agent: only the processes started by these entry commands in apps/studio: node scripts/build.mjs and node scripts/verify-build.mjs (Studio build and its check), node test/e2e/prepare-workspace.ts (synthetic E2E workspace under the OS temporary directory), npx --no-install playwright test -c test/e2e/playwright.config.ts (the GUI E2E; Playwright starts one unpackaged Electron per test) and npx --no-install electron . --phantom-studio-test-user-data=<marked directory under the OS temporary directory> (manual launch). Child processes: the Playwright test runner and worker, Electron and its helper processes, and any process the build tool starts itself. Agent: only these commands from the repository root, each statically checked to start no child process: node tools/prep/check.mjs; node --test --test-isolation=none --test-skip-pattern='hook command fails nonzero|concurrent checks are read-only' tools/prep/check.test.mjs; node --test --test-isolation=none --test-name-pattern='frozen B2 Entry Closure authorization|the live policy is' tools/b2-entry/test/authorization-migration.test.mjs; node node_modules/typescript/bin/tsc -p apps/studio/tsconfig.electron.json; node node_modules/typescript/bin/tsc -p apps/studio/tsconfig.renderer.json; node node_modules/typescript/bin/tsc -p apps/studio/tsconfig.e2e.json. Any other command, including vitest, npm or npx scripts, node --test with process isolation, the build, Playwright and Electron, is not run by the agent (NOT_RUN) until the human decides. Product code, the CLI and the Runner never start a process; no packaged app; no local-run; every execution constant stays false.",
    paths: ['apps/studio/test/e2e/**', 'apps/studio/scripts/build.mjs', 'apps/studio/scripts/verify-build.mjs', ...PC_WP5_AGENT_COMMAND_PATHS],
  }, {
    denied: 'network_access',
    deniedScope: 'The denied item network_access outside this exception.',
    exceptionAllowed: ["gui_e2e_human_execution"],
    exceptionScope: "Product Refinement WP-5 limited loopback exception (the same scope as WP4-LOOPBACK-EXCEPTION-20261127, approved again by the WP-5 Phase 0A Human Decision), run by the human only: only during the approved Playwright GUI E2E command (npx --no-install playwright test -c test/e2e/playwright.config.ts in apps/studio), the Playwright test runner may connect to the debugging endpoints of the Electron process it launched itself (Node inspector --inspect=0 and Chromium --remote-debugging-port=0) on 127.0.0.1 or ::1 only, on ports assigned at run time, for the duration of that run only. Forbidden: any external IP address, external DNS lookup, download or upload, listening on 0.0.0.0 or any non-loopback address, network access by the agent, any use by product code, the CLI or the manual demo rehearsal. The Chromium listening address is not verified statically and must be checked during the run; a non-loopback listener or connection stops the run. This exception is a procedural record, not an OS-level network control.",
    paths: ['apps/studio/test/e2e/**'],
  }],
};
const AUTHORIZATIONS_BY_PHASE = {'task-a-core-1': CORE_1_AUTHORIZATION, 'task-a-core-2-gates': CORE_2_GATES_AUTHORIZATION,
  'task-a-core-2-correspondence': CORE_2_A1_A2_AUTHORIZATION, 'task-a-core-2-delta-control': CORE_2_A3_A4_AUTHORIZATION,
  'task-a-finalization': TASK_A_FINALIZATION_AUTHORIZATION,
  'task-a-integrity-amendment': TASK_A_INTEGRITY_AMENDMENT_AUTHORIZATION,
  'task-b-b1-isolation': TASK_B_B1_ISOLATION_AUTHORIZATION,
  'task-b-b2-entry-closure': TASK_B_B2_ENTRY_CLOSURE_AUTHORIZATION,
  'product-refinement-wp5-studio-ui-code-only': PC_WP5_AUTHORIZATION};
// Retired authorizations: recorded exactly (frozen fixture tools/prep/fixtures/b2-p1a-runner-policy-prep-policy.json) but
// never accepted again as a live policy. B2-P1a was superseded by the P1b + P1d offline scope; re-enabling it, falling back
// to it or combining it with the current scope is rejected.
// B2-P1b + P1d was retired the same way on 2026-11-05 by the B2-P1c offline backend migration (frozen fixture
// tools/prep/fixtures/b2-p1bd-offline-prep-policy.json).
// B2-P1c was retired the same way by the B2 real execution readiness migration (frozen fixture
// tools/prep/fixtures/b2-p1c-offline-backend-prep-policy.json).
const RETIRED_AUTHORIZATIONS_BY_PHASE = {'task-b-b2-p1a-runner-policy': TASK_B_B2_P1A_RUNNER_POLICY_AUTHORIZATION,
  // Retired by the Product Refinement WP-5 migration (frozen fixture tools/prep/fixtures/product-completion-wp4-gui-e2e-demo-validation-prep-policy.json).
  'product-completion-wp4-gui-e2e-demo-validation': PC_WP4_AUTHORIZATION,
  // Retired by the Product Completion WP-4 migration (frozen fixture tools/prep/fixtures/product-completion-wp3-safe-demo-path-code-only-prep-policy.json).
  'product-completion-wp3-safe-demo-path-code-only': PC_WP3_AUTHORIZATION,
  // Retired by the Product Completion WP-3 migration (frozen fixture tools/prep/fixtures/product-completion-wp2-documentation-alignment-code-only-prep-policy.json).
  'product-completion-wp2-documentation-alignment-code-only': PC_WP2_AUTHORIZATION,
  // Retired by the Product Completion WP-2 migration (frozen fixture tools/prep/fixtures/product-completion-wp1-evidence-display-accuracy-code-only-prep-policy.json).
  'product-completion-wp1-evidence-display-accuracy-code-only': PC_WP1_AUTHORIZATION,
  // Retired by the Product Completion WP-1 migration (frozen fixture tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-stage2b-placement-fix-code-only-prep-policy.json).
  'mvp-local-synthetic-execution-candy-counter-stage2b-placement-fix-code-only': MVP_M1S2P_AUTHORIZATION,
  // Retired by the Stage 2B placement read-back fix migration (frozen fixture tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only-prep-policy.json).
  'mvp-local-synthetic-execution-candy-counter-stage2b-prep-code-only': MVP_M1S2B_AUTHORIZATION,
  // Retired by the WP-M1-L2 Stage 2B prep migration (frozen fixture tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-stage2a-code-only-prep-policy.json).
  'mvp-local-synthetic-execution-candy-counter-stage2a-code-only': MVP_M1S2A_AUTHORIZATION,
  // Retired by the WP-M1-L2 Stage 2A migration (frozen fixture tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-real-port-code-only-prep-policy.json).
  'mvp-local-synthetic-execution-candy-counter-real-port-code-only': MVP_M1L2_AUTHORIZATION,
  // Retired by the WP-M1-L2 Stage 1 migration (frozen fixture tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-code-only-prep-policy.json).
  'mvp-local-synthetic-execution-candy-counter-code-only': MVP_M1L1_AUTHORIZATION,
  'task-b-b2-p1bd-offline': TASK_B_B2_P1BD_OFFLINE_AUTHORIZATION,
  'task-b-b2-p1c-offline-backend': TASK_B_B2_P1C_OFFLINE_BACKEND_AUTHORIZATION,
  // Retired by the B2 pre-smoke hardening migration (frozen fixture tools/prep/fixtures/b2-real-readiness-prep-policy.json).
  'task-b-b2-real-readiness': TASK_B_B2_REAL_READINESS_AUTHORIZATION,
  // Retired by the B2 async boundary hardening migration (frozen fixture tools/prep/fixtures/b2-pre-smoke-hardening-prep-policy.json).
  'task-b-b2-pre-smoke-hardening': TASK_B_B2_PRE_SMOKE_HARDENING_AUTHORIZATION,
  // Retired by the B2 OS binding safety closure migration (frozen fixture tools/prep/fixtures/b2-async-boundary-hardening-prep-policy.json).
  'task-b-b2-async-boundary-hardening': TASK_B_B2_ASYNC_BOUNDARY_HARDENING_AUTHORIZATION,
  // Retired by the B2 process ownership closure migration (frozen fixture tools/prep/fixtures/b2-os-binding-safety-closure-prep-policy.json).
  'task-b-b2-os-binding-safety-closure': TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_AUTHORIZATION,
  // Retired by the B2 durable ownership final safety migration (frozen fixture tools/prep/fixtures/b2-process-ownership-closure-prep-policy.json).
  'task-b-b2-process-ownership-closure': TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_AUTHORIZATION,
  // Retired by the B2 limited OS harness preparation migration (frozen fixture tools/prep/fixtures/b2-durable-ownership-final-safety-prep-policy.json).
  'task-b-b2-durable-ownership-final-safety': TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_AUTHORIZATION,
  // Retired by the B2 limited OS execution preparation migration (frozen fixture tools/prep/fixtures/b2-limited-os-harness-preparation-prep-policy.json).
  'task-b-b2-limited-os-harness-preparation': TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_AUTHORIZATION,
  // Retired by the B2 HS-01 real OS safety closure migration (frozen fixture tools/prep/fixtures/b2-limited-os-execution-preparation-prep-policy.json).
  'task-b-b2-limited-os-execution-preparation': TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_AUTHORIZATION,
  // Retired by the B2 HS-01 real OS wiring source-only migration (frozen fixture tools/prep/fixtures/b2-hs01-real-os-safety-closure-prep-policy.json).
  'task-b-b2-hs01-real-os-safety-closure': TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_AUTHORIZATION,
  // Retired by the B2 HS-01 execution entry code-only migration (frozen fixture tools/prep/fixtures/b2-hs01-real-os-wiring-source-only-prep-policy.json).
  'task-b-b2-hs01-real-os-wiring-source-only': TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY_AUTHORIZATION,
  // Retired by the B2 HS-01 CWD preflight code-only migration (frozen fixture tools/prep/fixtures/b2-hs01-execution-entry-code-only-prep-policy.json).
  'task-b-b2-hs01-execution-entry-code-only': TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY_AUTHORIZATION,
  // Retired by the synthetic product E2E CLI code-only migration (frozen fixture tools/prep/fixtures/b2-hs01-cwd-preflight-code-only-prep-policy.json).
  'task-b-b2-hs01-cwd-preflight-code-only': TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY_AUTHORIZATION,
  // Retired by the synthetic CLI CI integration code-only migration (frozen fixture tools/prep/fixtures/synthetic-product-e2e-cli-code-only-prep-policy.json).
  'synthetic-product-e2e-cli-code-only': SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY_AUTHORIZATION,
  // Retired by the Phantom Studio client UI code-only migration (frozen fixture tools/prep/fixtures/synthetic-cli-ci-integration-code-only-prep-policy.json).
  'synthetic-cli-ci-integration-code-only': SYNTHETIC_CLI_CI_INTEGRATION_CODE_ONLY_AUTHORIZATION,
  // Retired by the Core Generator code-only migration (frozen fixture tools/prep/fixtures/phantom-studio-client-ui-code-only-prep-policy.json).
  'phantom-studio-client-ui-code-only': PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY_AUTHORIZATION,
  // Retired by the Runner Integration code-only migration (frozen fixture tools/prep/fixtures/core-generator-code-only-prep-policy.json).
  'core-generator-code-only': CORE_GENERATOR_CODE_ONLY_AUTHORIZATION,
  // Retired by the Runner Runtime Validation one-VM migration (frozen fixture tools/prep/fixtures/core-runner-integration-code-only-prep-policy.json).
  'core-runner-integration-code-only': RUNNER_INTEGRATION_CODE_ONLY_AUTHORIZATION,
  // Retired by the MVP node-local four-cell code-only migration, HD-0023 (frozen fixture tools/prep/fixtures/core-runner-runtime-validation-one-vm-prep-policy.json).
  'core-runner-runtime-validation-one-vm': RUNTIME_VALIDATION_ONE_VM_AUTHORIZATION,
  // Retired by the WP-B Reference Probe core code-only migration, HD-0027 (frozen fixture tools/prep/fixtures/mvp-node-local-four-cell-code-only-prep-policy.json).
  'mvp-node-local-four-cell-code-only': MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY_AUTHORIZATION,
  // Retired by the HD-0027-A1 T1 boundary addendum (frozen fixture tools/prep/fixtures/reference-probe-core-code-only-prep-policy.json).
  'reference-probe-core-code-only': REFERENCE_PROBE_CORE_CODE_ONLY_AUTHORIZATION,
  // Retired by the WP-C C1 migration, HD-0028 (frozen fixture tools/prep/fixtures/reference-probe-core-code-only-a1-prep-policy.json).
  'reference-probe-core-code-only-a1': REFERENCE_PROBE_CORE_A1_AUTHORIZATION,
  // Retired by the WP-C C3+C4 migration, HD-0030 (frozen fixture tools/prep/fixtures/reference-probe-c2-transfer-supervision-code-only-prep-policy.json).
  'reference-probe-c2-transfer-supervision-code-only': REFERENCE_PROBE_C2_TRANSFER_SUPERVISION_AUTHORIZATION,
  // Retired by the WP-C C5+C6 migration, HD-0031 (frozen fixture tools/prep/fixtures/reference-probe-c3c4-guest-path-authorization-v2-code-only-prep-policy.json).
  'reference-probe-c3c4-guest-path-authorization-v2-code-only': REFERENCE_PROBE_C3C4_AUTHORIZATION,
  // Retired by the WP-C C6 final hardening migration, HD-0032 (frozen fixture tools/prep/fixtures/reference-probe-c5c6-gate-permit-boundary-code-only-prep-policy.json).
  'reference-probe-c5c6-gate-permit-boundary-code-only': REFERENCE_PROBE_C5C6_AUTHORIZATION,
  // Retired by the WP-D HA-1 P1 / P2 safety closure migration, HD-0033 (frozen fixture tools/prep/fixtures/reference-probe-c6-final-hardening-code-only-prep-policy.json).
  'reference-probe-c6-final-hardening-code-only': REFERENCE_PROBE_C6H_AUTHORIZATION,
  // Retired by the WP-D Unified Readiness migration, HD-0034 (frozen fixture tools/prep/fixtures/wp-d-p1-p2-safety-closure-code-only-prep-policy.json).
  'wp-d-p1-p2-safety-closure-code-only': WP_D_HA1_AUTHORIZATION,
  // Retired by the WP-D Evidence & Trust Boundary Closure migration, HD-0035 (frozen fixture tools/prep/fixtures/wp-d-unified-readiness-code-only-prep-policy.json).
  'wp-d-unified-readiness-code-only': WP_D_UR_AUTHORIZATION,
  // Retired by the WP-D Production Readiness Core migration, HD-0036-A (frozen fixture tools/prep/fixtures/wp-d-evidence-trust-boundary-closure-code-only-prep-policy.json).
  'wp-d-evidence-trust-boundary-closure-code-only': WP_D_ETB_AUTHORIZATION,
  // Retired by the WP-D Production Binding B1 migration, HD-0036-B1 (frozen fixture tools/prep/fixtures/wp-d-production-readiness-core-code-only-prep-policy.json).
  'wp-d-production-readiness-core-code-only': WP_D_PRC_AUTHORIZATION,
  // Retired by the WP-D Production Binding B2-P1 migration, HD-0036-B2-P1 (frozen fixture tools/prep/fixtures/wp-d-production-binding-b1-code-only-prep-policy.json).
  'wp-d-production-binding-b1-code-only': WP_D_PB1_AUTHORIZATION,
  // Retired by the WP-D Production Binding B2-P2 migration, HD-0036-B2-P2-OVERNIGHT-CODE-ONLY (frozen fixture tools/prep/fixtures/wp-d-production-binding-b2-p1-code-only-prep-policy.json).
  'wp-d-production-binding-b2-p1-code-only': WP_D_PB2P1_AUTHORIZATION,
  // Retired by the WP-D Production Binding B2-P3-B migration, HD-0036-B2-P3-B-CODE-ONLY (frozen fixture tools/prep/fixtures/wp-d-production-binding-b2-p2-code-only-prep-policy.json).
  'wp-d-production-binding-b2-p2-code-only': WP_D_PB2P2_AUTHORIZATION,
  // Retired by the WP-D Production Binding B2-P3-C1 migration, HD-0036-B2-P3-C1-CODE-ONLY (frozen fixture tools/prep/fixtures/wp-d-production-binding-b2-p3b-code-only-prep-policy.json).
  'wp-d-production-binding-b2-p3b-code-only': WP_D_PB2P3B_AUTHORIZATION,
  // Retired by the MVP WP-M1-L1 migration, WP-M1-L1-CODE-ONLY (frozen fixture tools/prep/fixtures/wp-d-production-binding-b2-p3c1-code-only-prep-policy.json).
  'wp-d-production-binding-b2-p3c1-code-only': WP_D_PB2P3C1_AUTHORIZATION};

// True only for an exact copy of a retired authorization. Used to verify frozen fixtures; never grants anything.
export function retiredAuthorizationMatches(policy) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const expected = Object.hasOwn(RETIRED_AUTHORIZATIONS_BY_PHASE, policy.phase) ? RETIRED_AUTHORIZATIONS_BY_PHASE[policy.phase] : undefined;
  return expected !== undefined && policy.productImplementationAuthorized === true &&
    policy.implementationAuthorizationScope === expected.scope &&
    same(policy.implementationAuthorizationBasis, expected.basis) &&
    same(policy.implementationAllowed, expected.allowed) &&
    same(policy.implementationDenied, expected.denied) &&
    deniedExceptionsMatch(policy, expected);
}
// A denied-item exception is accepted only exactly as fixed here for that phase; an authorization without one must
// not carry the field at all (no exception can be added to, or carried into, any other scope).
function deniedExceptionsMatch(policy, expected) {
  if (expected.deniedExceptions === undefined) return !Object.hasOwn(policy, 'implementationDeniedExceptions');
  return JSON.stringify(policy.implementationDeniedExceptions) === JSON.stringify(expected.deniedExceptions);
}
const AUTHORIZATION_KEYS = ['implementationAuthorizationScope', 'implementationAuthorizationBasis',
  'implementationAllowed', 'implementationDenied', 'implementationDeniedExceptions'];

// Closed phases: no implementation is authorized. "task-a-complete" records that Task A was approved
// at the human final review (commit 03ec439c041afd8550b0e35d4e8212e5e64471ae). "task-b-design" is the
// Task B Design Closure (design documents only, no product implementation). New implementation work
// needs a new human authorization.
const CLOSED_PHASES = ['preparation', 'task-a-complete', 'task-b-design'];

// A closed phase with authorization false and no scope fields, or a scoped implementation phase
// with authorization true and exactly the scope this checker fixes for that phase.
export function authorizationMatchesPolicy(policy) {
  // A proposal whose Human approval is not recorded is never an authorization (r4 audit, item 3).
  if (JSON.stringify(policy?.implementationAuthorizationBasis ?? null).includes('PENDING_HUMAN_APPROVAL')) return false;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (policy.productImplementationAuthorized === false)
    return CLOSED_PHASES.includes(policy.phase) && AUTHORIZATION_KEYS.every(key => !Object.hasOwn(policy, key));
  const expected = Object.hasOwn(AUTHORIZATIONS_BY_PHASE, policy.phase) ? AUTHORIZATIONS_BY_PHASE[policy.phase] : undefined;
  return expected !== undefined && policy.productImplementationAuthorized === true &&
    policy.implementationAuthorizationScope === expected.scope &&
    same(policy.implementationAuthorizationBasis, expected.basis) &&
    same(policy.implementationAllowed, expected.allowed) &&
    same(policy.implementationDenied, expected.denied) &&
    deniedExceptionsMatch(policy, expected);
}

// This is a parser for this kit's restricted frontmatter, not a general YAML parser.
export function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) throw new Error('frontmatter_missing');
  const out = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const field = /^([A-Za-z][A-Za-z0-9]*):\s*(.+)$/.exec(line);
    if (!field || Object.hasOwn(out, field[1])) throw new Error('frontmatter_invalid');
    const [ , key, raw ] = field;
    if (raw.startsWith('[') || raw.startsWith('"')) out[key] = JSON.parse(raw);
    else {
      if (!/^[A-Za-z0-9-]+$/.test(raw)) throw new Error('frontmatter_invalid');
      out[key] = raw;
    }
  }
  return out;
}

export function checkPreparation(directory = ROOT) {
  const root = path.resolve(directory);
  const issues = [];
  let checks = 0;
  const fail = (code, file = '') => issues.push({code, file});
  const expect = (condition, code, file) => { checks++; if (!condition) fail(code, file); };
  const safePath = (relative) => {
    if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.split('/').includes('..'))
      throw new Error('unsafe_path');
    let current = root;
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error('symlink_rejected');
    for (const part of relative.split('/')) {
      current = path.join(current, part);
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error('symlink_rejected');
    }
    return current;
  };
  const text = (relative) => {
    const file = safePath(relative);
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('file_shape');
    return fs.readFileSync(file, 'utf8');
  };
  // Never print parser errors or input values: configuration may contain sensitive text.
  const attempt = (code, file, fn) => {
    try { return fn(); }
    catch { fail(code, file); return null; }
  };
  expect(Number(process.versions.node.split('.')[0]) >= 22, 'node_version', 'runtime');
  const policy = attempt('policy_unreadable', 'prep-policy.json', () => JSON.parse(text('prep-policy.json')));
  if (policy) {
    expect(policy.schemaVersion === 1, 'policy_version', 'prep-policy.json');
    expect(authorizationMatchesPolicy(policy), 'preparation_scope_changed', 'prep-policy.json');
    expect(policy.minimumNodeMajor === 22 && policy.newWorkspaceMcpServersAllowed === false,
      'policy_changed', 'prep-policy.json');
    expect(policy.baselineSha256 && Object.keys(policy.baselineSha256).length === 2,
      'baseline_manifest', 'prep-policy.json');
    for (const relative of BASELINES) {
      attempt('baseline_unreadable', relative, () => {
        const data = text(relative);
        const actual = createHash('sha256').update(data).digest('hex');
        expect(actual === policy.baselineSha256?.[relative], 'baseline_changed', relative);
      });
    }
  }
  let alwaysBytes = 0;
  for (const [name, mode] of STEERING) {
    const relative = `.kiro/steering/${name}`;
    attempt('steering_unreadable', relative, () => {
      const data = text(relative), front = parseFrontmatter(data);
      expect(front.inclusion === mode, 'steering_mode', relative);
      if (mode === 'fileMatch') expect(Array.isArray(front.fileMatchPattern) &&
        front.fileMatchPattern.length > 0 && front.fileMatchPattern.every(x => typeof x === 'string'),
        'steering_patterns', relative);
      if (mode === 'always') alwaysBytes += Buffer.byteLength(data);
      expect(Buffer.byteLength(data) < 12000, 'steering_too_large', relative);
    });
  }
  expect(alwaysBytes > 0 && alwaysBytes <= 6500, 'always_context_budget', '.kiro/steering');
  attempt('unexpected_steering', '.kiro/steering', () => {
    const actual = fs.readdirSync(safePath('.kiro/steering')).filter(x => x.endsWith('.md')).sort();
    expect(JSON.stringify(actual) === JSON.stringify(STEERING.map(x => x[0]).sort()),
      'unreviewed_steering', '.kiro/steering');
  });
  attempt('skill_unreadable', `${SKILL}/SKILL.md`, () => {
    const data = text(`${SKILL}/SKILL.md`), front = parseFrontmatter(data);
    expect(front.name === 'phantom-quality-workflow', 'skill_name', `${SKILL}/SKILL.md`);
    expect(typeof front.description === 'string' && front.description.length > 30 &&
      front.description.length <= 1024, 'skill_description', `${SKILL}/SKILL.md`);
    expect(data.split('\n').length < 150, 'skill_too_large', `${SKILL}/SKILL.md`);
    for (const item of ['case-intake', 'four-cell', 'evidence-audit', 'ui-state']) {
      expect(data.includes(`references/${item}.md`), 'skill_reference_missing', `${SKILL}/SKILL.md`);
      expect(text(`${SKILL}/references/${item}.md`).length > 100, 'skill_reference_empty', `${SKILL}/references`);
    }
    expect(text(`${SKILL}/agents/openai.yaml`).includes('display_name:'), 'skill_metadata', `${SKILL}/agents/openai.yaml`);
  });
  attempt('skill_fixture_invalid', `${SKILL}/assets/synthetic-review.json`, () => {
    const f=JSON.parse(text(`${SKILL}/assets/synthetic-review.json`));
    expect(f.kind === 'synthetic_fixture' && f.isActualProductEvidence === false &&
      f.cells?.P1 === null && f.currentManifestDigest !== f.approvalManifestDigest,
      'synthetic_fixture_changed', `${SKILL}/assets/synthetic-review.json`);
  });
  attempt('hooks_invalid', '.kiro/hooks/preparation-check.json', () => {
    const h = JSON.parse(text('.kiro/hooks/preparation-check.json'));
    expect(h.version === 'v1' && Array.isArray(h.hooks) && h.hooks.length === 2, 'hook_shape', '.kiro/hooks');
    const triggers = new Set(), names = new Set();
    for (const hook of h.hooks ?? []) {
      expect(typeof hook.name === 'string' && !names.has(hook.name), 'hook_name', '.kiro/hooks');
      names.add(hook.name);
      expect(['PostFileSave', 'PostFileCreate'].includes(hook.trigger) && !triggers.has(hook.trigger),
        'hook_trigger', '.kiro/hooks');
      triggers.add(hook.trigger);
      expect(!Object.hasOwn(hook, 'when') && !Object.hasOwn(hook, 'then'), 'legacy_hook_shape', '.kiro/hooks');
      expect(hook.action?.type === 'command' && hook.action?.command === 'node tools/prep/check.mjs --hook',
        'hook_command', '.kiro/hooks');
      expect(Number.isInteger(hook.timeout) && hook.timeout > 0 && hook.timeout <= 15, 'hook_timeout', '.kiro/hooks');
      expect(typeof hook.enabled === 'boolean', 'hook_enabled', '.kiro/hooks');
      expect(typeof hook.matcher === 'string', 'hook_matcher', '.kiro/hooks');
      const regex = new RegExp(hook.matcher);
      for (const example of ['.kiro/steering/00-product.md', 'tools/prep/check.mjs', 'docs/preparation/smoke/probe.json',
        'C:\\repo\\docs\\preparation\\smoke\\probe.json'])
        expect(regex.test(example), 'hook_matcher_coverage', '.kiro/hooks');
      for (const example of ['docs/preparation/local-readiness.md', 'docs/worklog/current.md', 'apps/studio/example.tsx'])
        expect(!regex.test(example), 'hook_matcher_too_broad', '.kiro/hooks');
    }
    expect(triggers.size === 2, 'hook_trigger_coverage', '.kiro/hooks');
    const actual = fs.readdirSync(safePath('.kiro/hooks')).filter(x => x.endsWith('.json'));
    expect(actual.length === 1 && actual[0] === 'preparation-check.json', 'unreviewed_hook', '.kiro/hooks');
  });
  attempt('mcp_invalid', '.kiro/settings/mcp.json', () => {
    const m = JSON.parse(text('.kiro/settings/mcp.json'));
    expect(m.mcpServers && typeof m.mcpServers === 'object' && !Array.isArray(m.mcpServers) &&
      Object.keys(m.mcpServers).length === 0 && Object.keys(m).length === 1,
      'workspace_mcp_requires_review', '.kiro/settings/mcp.json');
  });
  attempt('sandbox_invalid', '.kiro/settings/sandbox.json', () => {
    const s = JSON.parse(text('.kiro/settings/sandbox.json'));
    expect(s.enabled === true && s.networkAccess === 'DEFAULT_BLOCKED' && s.mcpSandboxing === true,
      'sandbox_policy_changed', '.kiro/settings/sandbox.json');
  });
  attempt('editor_ignore_invalid', '.vscode/settings.json', () => {
    const s=JSON.parse(text('.vscode/settings.json'));
    expect(Array.isArray(s['kiroAgent.agentIgnoreFiles']) && s['kiroAgent.agentIgnoreFiles'].includes('.kiroignore'),
      'ignore_not_configured', '.vscode/settings.json');
  });
  for (const file of ['.gitignore', '.kiroignore']) {
    attempt('ignore_unreadable', file, () => {
      const lines=text(file).split(/\r?\n/);
      for (const rule of ['.env', '.env.*', '*.pem', '.phantom-private/', '.prep-private/'])
        expect(lines.includes(rule), 'ignore_required_rule', file);
      expect(!lines.includes('.kiro/'), 'kiro_tree_ignored', file);
    });
  }
  for (const file of REQUIRED_DOCS) attempt('document_missing', file, () => expect(text(file).length > 80, 'document_empty', file));
  attempt('smoke_probe_invalid', 'docs/preparation/smoke/probe.json', () => {
    const f=JSON.parse(text('docs/preparation/smoke/probe.json'));
    expect(f.kind === 'prep-smoke' && f.synthetic === true && f.valid === true, 'smoke_probe_changed', 'docs/preparation/smoke/probe.json');
  });
  return {ok: issues.length === 0, checks, issues, alwaysSteeringBytes: alwaysBytes,
    productTests: 'NOT_RUN', ideIntegration: 'NOT_RUN', securityCertification: 'NOT_PERFORMED'};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2);
  if (args.some(arg=>arg!=='--hook')) {
    console.error('PREP_USAGE_ERROR'); process.exitCode=2;
  } else {
    const result=checkPreparation();
    if (result.ok) console.log(`PREP_STATIC_OK checks=${result.checks}; product=NOT_RUN; IDE=NOT_RUN`);
    else {
      console.error(`PREP_STATIC_FAIL issues=${result.issues.length}; codes=${[...new Set(result.issues.map(x=>x.code))].slice(0,8).join(',')}`);
      process.exitCode=1;
    }
  }
}
