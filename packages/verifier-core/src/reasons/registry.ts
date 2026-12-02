// Closed reason-code and detail registries (TA-REQ-07, design.md §7).
// The registry records names, sources and allowed pairings only.
// It carries no verdict and is not used to decide one.

export type ReasonCodeSource = 'baseline_v1.0_section_8' | 'baseline_v1.1_section_3' | 'human_decision';

export interface ReasonCodeEntry {
  readonly code: string;
  readonly source: ReasonCodeSource;
}

const REASON_CODE_ENTRIES = [
  // baseline v1.0 §8 (12)
  { code: 'unsupported_runtime', source: 'baseline_v1.0_section_8' },
  { code: 'reference_not_reproducible', source: 'baseline_v1.0_section_8' },
  { code: 'observation_contract_missing', source: 'baseline_v1.0_section_8' },
  { code: 'target_was_mocked', source: 'baseline_v1.0_section_8' },
  { code: 'behavioral_mismatch', source: 'baseline_v1.0_section_8' },
  { code: 'change_mismatch', source: 'baseline_v1.0_section_8' },
  { code: 'external_dependency_unverified', source: 'baseline_v1.0_section_8' },
  { code: 'disclosure_violation', source: 'baseline_v1.0_section_8' },
  { code: 'disclosure_review_required', source: 'baseline_v1.0_section_8' },
  { code: 'search_budget_exhausted', source: 'baseline_v1.0_section_8' },
  { code: 'approval_stale', source: 'baseline_v1.0_section_8' },
  { code: 'evidence_incomplete', source: 'baseline_v1.0_section_8' },
  // baseline v1.1 §3 (8)
  { code: 'runtime_preflight_failed', source: 'baseline_v1.1_section_3' },
  { code: 'dependency_materialization_failed', source: 'baseline_v1.1_section_3' },
  { code: 'reference_unavailable', source: 'baseline_v1.1_section_3' },
  { code: 'observation_provenance_insufficient', source: 'baseline_v1.1_section_3' },
  { code: 'local_generator_unavailable', source: 'baseline_v1.1_section_3' },
  { code: 'stale_input_snapshot', source: 'baseline_v1.1_section_3' },
  { code: 'share_policy_missing', source: 'baseline_v1.1_section_3' },
  { code: 'run_interrupted', source: 'baseline_v1.1_section_3' },
  // adopted by human decision (6), design.md §7.2
  { code: 'verifier_integrity_failure', source: 'human_decision' },
  { code: 'contract_tampering_detected', source: 'human_decision' },
  { code: 'change_mapping_unsupported', source: 'human_decision' },
  { code: 'evidence_binding_mismatch', source: 'human_decision' },
  { code: 'artifact_invalid', source: 'human_decision' },
  { code: 'target_artifact_mismatch', source: 'human_decision' },
] as const satisfies readonly ReasonCodeEntry[];

type ReasonCodeRegistryEntry = (typeof REASON_CODE_ENTRIES)[number];
export type ReasonCode = ReasonCodeRegistryEntry['code'];

export const REASON_CODE_REGISTRY: readonly ReasonCodeRegistryEntry[] = Object.freeze(
  REASON_CODE_ENTRIES.map((entry) => Object.freeze({ ...entry })),
);

export const REASON_CODES: readonly ReasonCode[] = Object.freeze(REASON_CODE_REGISTRY.map((entry) => entry.code));

export interface DetailEntry {
  readonly detail: string;
  readonly reasonCode: ReasonCode;
}

// design.md §7.3: each detail pairs with exactly one reason code.
const DETAIL_ENTRIES = [
  { detail: 'reference_domain_mismatch', reasonCode: 'observation_contract_missing' },
  { detail: 'target_not_engaged', reasonCode: 'behavioral_mismatch' },
  { detail: 'engagement_observation_unavailable', reasonCode: 'unsupported_runtime' },
  { detail: 'measured_pass_disabled', reasonCode: 'unsupported_runtime' },
  { detail: 'reference_target_not_engaged', reasonCode: 'reference_not_reproducible' },
] as const satisfies readonly DetailEntry[];

type DetailRegistryEntry = (typeof DETAIL_ENTRIES)[number];
export type Detail = DetailRegistryEntry['detail'];

export const DETAIL_REGISTRY: readonly DetailRegistryEntry[] = Object.freeze(
  DETAIL_ENTRIES.map((entry) => Object.freeze({ ...entry })),
);

export const DETAILS: readonly Detail[] = Object.freeze(DETAIL_REGISTRY.map((entry) => entry.detail));

const REASON_SET: ReadonlySet<string> = new Set(REASON_CODES);
const DETAIL_PAIR: ReadonlyMap<string, ReasonCode> = new Map(
  DETAIL_REGISTRY.map((entry) => [entry.detail, entry.reasonCode] as const),
);

export function isReasonCode(value: unknown): value is ReasonCode {
  return typeof value === 'string' && REASON_SET.has(value);
}

export function isDetail(value: unknown): value is Detail {
  return typeof value === 'string' && DETAIL_PAIR.has(value);
}

export type ReasonDetailRule = 'unknown_reason_code' | 'unknown_detail' | 'invalid_reason_detail_pair';

// Checks one (reasonCode, detail) occurrence. `detail === undefined` means "absent".
// Returns the rule that failed, or undefined when the pair is registered.
export function checkReasonDetailPair(reasonCode: unknown, detail: unknown): ReasonDetailRule | undefined {
  if (!isReasonCode(reasonCode)) return 'unknown_reason_code';
  if (detail === undefined) return undefined;
  if (!isDetail(detail)) return 'unknown_detail';
  return DETAIL_PAIR.get(detail) === reasonCode ? undefined : 'invalid_reason_detail_pair';
}
