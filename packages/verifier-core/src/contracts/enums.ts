// Closed vocabularies fixed by the Task A Design Closure (design.md §2.6, §3, §4, §5.3).
// Values are data only. Nothing in this module decides a verdict.

export const SCHEMA_VERSION = '1';

export const ARTIFACT_TYPES = [
  'ProjectRequest',
  'RuntimeProfile',
  'ReproContract',
  'ChangeSet',
  'Candidate',
  'RunRecord',
  'VerificationReport',
  'ShareManifest',
  'ApprovalRecord',
  'PublicVerificationSummary',
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export const CELLS = ['R0', 'R1', 'P0', 'P1'] as const;
export type Cell = (typeof CELLS)[number];

export const AXES = ['A1', 'A2', 'A3', 'A4'] as const;
export type Axis = (typeof AXES)[number];

export const VERDICTS = ['PASS', 'FAIL', 'UNVERIFIED', 'NOT_APPLICABLE'] as const;
export type Verdict = (typeof VERDICTS)[number];

export const STAGES = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'] as const;
export type Stage = (typeof STAGES)[number];

// Four independent classifications (TA-REQ-16). They never share values.
export const CANDIDATE_ORIGINS = ['human', 'generated', 'fixture'] as const;
export type CandidateOrigin = (typeof CANDIDATE_ORIGINS)[number];

export const EVIDENCE_CLASSES = ['synthetic', 'measured'] as const;
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];

export const PROVENANCE_ASSURANCES = ['runner_recorded', 'claim', 'absent'] as const;
export type ProvenanceAssurance = (typeof PROVENANCE_ASSURANCES)[number];

export const INDEPENDENCE_VALUES = ['self_run_private', 'replayable_by_recipient', 'third_party_verified'] as const;
export type Independence = (typeof INDEPENDENCE_VALUES)[number];

// The only independence value the Task A Verifier may output (TA-REQ-26).
export const TASK_A_INDEPENDENCE = 'self_run_private' as const;

// Retired merged values (design.md §3). Always rejected.
export const DEPRECATED_CLASSIFICATION_VALUES = ['handmade', 'auto_generated', 'AUTH', 'CLAIM', 'ABSENT'] as const;

export const OBSERVABLE_TYPES = ['presence', 'numeric', 'categorical', 'structural'] as const;
export type ObservableType = (typeof OBSERVABLE_TYPES)[number];

export const CORRESPONDENCE_RELATIONS = ['EXACT', 'STRUCTURAL', 'ENUM_EQUIVALENCE', 'NUMERIC_TOLERANCE'] as const;
export type CorrespondenceRelation = (typeof CORRESPONDENCE_RELATIONS)[number];

export const DELTA_POLICIES = [
  'EXACT_CHANGE',
  'NUMERIC_DELTA_TOLERANCE',
  'EQUIVALENCE_CLASS_CHANGE',
  'STRUCTURAL_CHANGE',
] as const;
export type DeltaPolicy = (typeof DELTA_POLICIES)[number];

export const DELTA_VOCABULARY = ['UNCHANGED', 'APPEARED', 'DISAPPEARED', 'INCREASED', 'DECREASED', 'CHANGED'] as const;
export type DeltaVocabulary = (typeof DELTA_VOCABULARY)[number];

// design.md §4.1: allowed correspondenceRelation per observableType.
export const RELATIONS_BY_OBSERVABLE_TYPE: Readonly<Record<ObservableType, readonly CorrespondenceRelation[]>> = {
  presence: ['EXACT'],
  numeric: ['EXACT', 'NUMERIC_TOLERANCE'],
  categorical: ['EXACT', 'ENUM_EQUIVALENCE'],
  structural: ['STRUCTURAL', 'EXACT'],
};

// design.md §4.7 (and D-05): allowed deltaPolicy per observableType.
export const DELTA_POLICIES_BY_OBSERVABLE_TYPE: Readonly<Record<ObservableType, readonly DeltaPolicy[]>> = {
  presence: ['EXACT_CHANGE'],
  numeric: ['EXACT_CHANGE', 'NUMERIC_DELTA_TOLERANCE'],
  categorical: ['EXACT_CHANGE', 'EQUIVALENCE_CLASS_CHANGE'],
  structural: ['STRUCTURAL_CHANGE', 'EXACT_CHANGE'],
};

// design.md §4.7: delta vocabulary per observableType.
export const DELTA_VOCABULARY_BY_OBSERVABLE_TYPE: Readonly<Record<ObservableType, readonly DeltaVocabulary[]>> = {
  presence: ['UNCHANGED', 'APPEARED', 'DISAPPEARED'],
  numeric: ['UNCHANGED', 'INCREASED', 'DECREASED'],
  categorical: ['UNCHANGED', 'CHANGED'],
  structural: ['UNCHANGED', 'CHANGED'],
};

// Domain kinds: Core-1 internal vocabulary (approved in the Core-1 implementation review).
// It is not the future PHANTOM REPRO type system and may be revised by a later schema revision.
// exact_decimal is recognised only so that it can be rejected explicitly (FQ-03).
export const DOMAIN_KINDS = ['any_json', 'boolean', 'string', 'finite_number', 'safe_integer', 'integer_string'] as const;
export type DomainKind = (typeof DOMAIN_KINDS)[number];
export const UNSUPPORTED_V1_DOMAIN_KINDS = ['exact_decimal'] as const;

export const DOMAINS_BY_OBSERVABLE_TYPE: Readonly<Record<ObservableType, readonly DomainKind[]>> = {
  presence: ['boolean'],
  numeric: ['finite_number', 'safe_integer', 'integer_string'],
  categorical: ['string', 'any_json'],
  structural: ['any_json'],
};

export const EXECUTION_STATUSES = [
  'completed',
  'runtime_preflight_failed',
  'dependency_materialization_failed',
  'interrupted',
  'runner_error',
  // HD-G-06: the reference execution could not be started (reference cells only).
  'reference_unavailable',
] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

export const EXTRACTION_STATUSES = ['ok', 'extractor_failed', 'missing'] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

export const CHANGE_APPLICATION_RESULTS = ['applied', 'failed', 'not_applicable'] as const;
export type ChangeApplicationResult = (typeof CHANGE_APPLICATION_RESULTS)[number];

// HD-G-05: explicit mapping result, separate from the application result.
export const CHANGE_MAPPING_STATUSES = ['SUPPORTED', 'UNSUPPORTED'] as const;
export type ChangeMappingStatus = (typeof CHANGE_MAPPING_STATUSES)[number];

// HD-G-07: positive target substitution evidence recorded by the Runner.
export const TARGET_SUBSTITUTION_KINDS = ['MOCK', 'STUB', 'REPLACEMENT'] as const;
export type TargetSubstitutionKind = (typeof TARGET_SUBSTITUTION_KINDS)[number];

export const DISCLOSURE_CLASSES = ['private', 'safe'] as const;
export type DisclosureClass = (typeof DISCLOSURE_CLASSES)[number];

export const CONTROL_KINDS = ['counterfactual', 'neutral'] as const;
export type ControlKind = (typeof CONTROL_KINDS)[number];

// Human Decision HD-A4-01 (APPROVED, 2026-11-02): the state pairs an A4 control evaluates.
// BEFORE = R0 + P0, AFTER = R1 + P1. No single cells and no cross-state pairs.
export const CONTROL_EVALUATION_PAIRS = ['BEFORE', 'AFTER'] as const;
export type ControlEvaluationPair = (typeof CONTROL_EVALUATION_PAIRS)[number];
export const CELLS_BY_EVALUATION_PAIR: Readonly<Record<ControlEvaluationPair, readonly Cell[]>> = {
  BEFORE: ['R0', 'P0'],
  AFTER: ['R1', 'P1'],
};

// design.md §4.2: cells each axis depends on. A4 cells come only from the controls' evaluationPairs.
export const CELLS_BY_AXIS: Readonly<Record<'A1' | 'A2' | 'A3', readonly Cell[]>> = {
  A1: ['R0', 'P0'],
  A2: ['R1', 'P1'],
  A3: ['R0', 'R1', 'P0', 'P1'],
};

export const SUPPORT_STATUSES = ['supported', 'unsupported', 'unverified'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const ENTRY_KINDS = ['bug_reproduction', 'change_comparison'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const USAGE_KINDS = ['local_only', 'shareable'] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

export const APPROVAL_KINDS = ['contract_approval', 'share_approval'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export const COMPARISON_RESULTS = ['match', 'mismatch', 'not_compared'] as const;
export type ComparisonResult = (typeof COMPARISON_RESULTS)[number];

export const DISCLOSURE_CHECK_STATUSES = ['passed', 'violation', 'review_required'] as const;
export type DisclosureCheckStatus = (typeof DISCLOSURE_CHECK_STATUSES)[number];

export const MINIMUM_TRIALS = 3;

// design.md §5.3: per-cell binding shape. Value equality (S3) is not part of Core-1.
export type BindingRule = 'required' | 'forbidden';
export const CELL_BINDING_FIELDS = ['referenceSnapshotDigest', 'candidateDigest', 'changeApplicationEvidence'] as const;
export type CellBindingField = (typeof CELL_BINDING_FIELDS)[number];
export const CELL_BINDING_RULES: Readonly<Record<Cell, Readonly<Record<CellBindingField, BindingRule>>>> = {
  R0: { referenceSnapshotDigest: 'required', candidateDigest: 'forbidden', changeApplicationEvidence: 'forbidden' },
  R1: { referenceSnapshotDigest: 'required', candidateDigest: 'forbidden', changeApplicationEvidence: 'required' },
  P0: { referenceSnapshotDigest: 'forbidden', candidateDigest: 'required', changeApplicationEvidence: 'forbidden' },
  P1: { referenceSnapshotDigest: 'forbidden', candidateDigest: 'required', changeApplicationEvidence: 'required' },
};

// TA-REQ-11 / design.md §4.10: statements every VerificationReport must carry.
export const REQUIRED_LIMITATION_STATEMENTS = [
  '有限個のtestは、指定されたReproContractに対するEvidenceであり、プログラム全体のequivalence証明ではない',
  '最小3試行は経験的な最小値であり、統計的な信頼度を証明しない',
] as const;
