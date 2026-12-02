// Plain-language explanations for the Verifier's reason codes (closed registry in
// packages/verifier-core/src/reasons/registry.ts) and for the bundle reader's refusal codes
// (packages/synthetic-cli/src/bundle.ts). Text only: the codes themselves are always shown next to it so the UI
// and the CLI use the same meaning. An unknown code is shown as-is with a generic explanation.
import { REASON_CODES } from '../../../../packages/verifier-core/src/reasons/registry.ts';

const REASON_TEXT: Readonly<Record<string, string>> = Object.freeze({
  unsupported_runtime: 'The runtime profile is not supported, so the Verifier did not accept the run.',
  reference_not_reproducible: 'The reference (R0/R1) did not reproduce consistently.',
  observation_contract_missing: 'An observation required by the ReproContract is missing or outside its declared domain.',
  target_was_mocked: 'The phantom replaced the target with a mock, stub or replacement. It was rejected.',
  behavioral_mismatch: 'The phantom and the reference behave differently for at least one observable.',
  change_mismatch: 'P1 was not derived from P0 by the same ChangeSet.',
  external_dependency_unverified: 'An external dependency could not be verified.',
  disclosure_violation: 'Content that must not be disclosed was found.',
  disclosure_review_required: 'Disclosure needs a human review before sharing.',
  search_budget_exhausted: 'The candidate search budget ran out before a candidate was accepted.',
  approval_stale: 'An approval refers to content that has since changed.',
  evidence_incomplete: 'Some required evidence is missing. Missing evidence is never treated as PASS.',
  runtime_preflight_failed: 'The runtime preflight failed.',
  dependency_materialization_failed: 'Dependencies could not be materialized.',
  reference_unavailable: 'The reference is unavailable.',
  observation_provenance_insufficient: 'Observations are only claimed or have no provenance. They cannot support a verdict.',
  local_generator_unavailable: 'The local candidate generator is unavailable.',
  stale_input_snapshot: 'The input snapshot is stale.',
  share_policy_missing: 'No share policy exists for this content.',
  run_interrupted: 'A run was interrupted.',
  verifier_integrity_failure: 'The Verifier identity or policy does not match the trusted one.',
  contract_tampering_detected: 'The ReproContract or its approval was changed.',
  change_mapping_unsupported: 'The change cannot be mapped onto the phantom.',
  evidence_binding_mismatch: 'Evidence is bound to a different contract, ChangeSet or candidate.',
  artifact_invalid: 'An artifact failed schema validation.',
  target_artifact_mismatch: 'The target artifact does not match the ChangeSet.',
});

export function reasonText(code: string | null): string {
  if (code === null) return '';
  return REASON_TEXT[code] ?? 'Reason code reported by the Verifier.';
}

export function isKnownReasonCode(code: string): boolean {
  return (REASON_CODES as readonly string[]).includes(code);
}

// Bundle reader refusal codes: `name` or `name:detail`.
const REJECTION_TEXT: Readonly<Record<string, string>> = Object.freeze({
  bundle_directory_missing: 'The selected folder no longer exists.',
  bundle_not_a_directory: 'The selection is not a folder.',
  bundle_entries_unexpected: 'The folder must contain exactly manifest.json, verification-input.json and verification-report.json.',
  bundle_file_missing: 'A required bundle file is missing.',
  bundle_file_not_regular: 'A bundle file is not a regular file (symbolic links are refused).',
  bundle_file_too_large: 'A bundle file is larger than the 8 MiB limit.',
  bundle_file_not_json: 'A bundle file is not valid JSON.',
  bundle_manifest_invalid: 'manifest.json is not a JSON object.',
  bundle_manifest_labels_invalid: 'The manifest does not carry the required SYNTHETIC / NOT REAL_OS VERIFIED labels.',
  bundle_file_sha256_mismatch: 'A file does not match the SHA-256 recorded in the manifest. The bundle was changed.',
  bundle_input_invalid: 'verification-input.json does not have the expected shape.',
  bundle_contains_non_synthetic_records: 'The bundle contains records that are not synthetic. Studio reads synthetic bundles only.',
  bundle_artifact_invalid: 'An artifact failed Task A validation.',
  bundle_artifact_digest_mismatch: 'An artifact digest does not match its content.',
  bundle_artifact_digests_mismatch: 'The manifest artifact digests do not match the input.',
  bundle_not_verifiable: 'The Verifier could not produce a report from this input.',
  bundle_report_not_reproduced: 'The stored report differs from the report the Verifier produces again. The bundle was changed.',
  bundle_manifest_report_mismatch: 'The manifest verdict or report digest differs from the regenerated report.',
  bundle_changed_during_read: 'A bundle file changed while Studio was reading it. Open it again.',
  bundle_read_failed: 'The bundle could not be read.',
  bundle_session_unknown: 'This bundle is no longer open. Open it again.',
});

export function rejectionText(code: string): string {
  const base = code.split(':')[0] ?? code;
  return REJECTION_TEXT[base] ?? 'The bundle was refused by the reader.';
}
