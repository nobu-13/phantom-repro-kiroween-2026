// Closed private vocabularies of the Task B Runner Controller (B2-P1a).
// These values belong to the private ExecutionEvidence / AdmissionDecision only (design.md §9.4,
// b2-p0-design-closure.md §3.2.3・§3.2.5). They are not Task A reason codes and are never added to the
// Task A reason code registry or to a Task A artifact.

// Recorded in place of a value that could not be computed. A value is never estimated or filled in.
export const NOT_COMPUTABLE = 'NOT_COMPUTABLE' as const;
export type NotComputable = typeof NOT_COMPUTABLE;

// b2-p0 §3.2.3: closed rejection reasons of the run-wide Admission. Order is the canonical report order.
// ARTIFACT_VALIDATION_FAILED (Human Review B2_P1A_CHANGES_REQUIRED, P1-1): a RuntimeProfile or ReproContract
// failed Task A's own validator. ENGAGEMENT_METHOD_MISMATCH is used only after both artifacts passed Task A
// validation; the two reasons never appear together.
export const ADMISSION_REJECTION_REASONS = Object.freeze([
  'ESTIMATE_EXCEEDS_RUN_BUDGET',
  'TRIAL_WALL_OUT_OF_RANGE',
  'GRACE_OUT_OF_RANGE',
  'NO_TRIALS',
  'POLICY_INVALID',
  'ALLOWANCE_INVALID',
  'ARTIFACT_VALIDATION_FAILED',
  'ENGAGEMENT_METHOD_MISMATCH',
  'RESOURCE_POLICY_INCONSISTENT',
] as const);
export type AdmissionRejectionReason = (typeof ADMISSION_REJECTION_REASONS)[number];

export const ADMISSION_DECISIONS = Object.freeze(['ADMITTED', 'ADMISSION_REJECTED'] as const);
export type AdmissionDecisionKind = (typeof ADMISSION_DECISIONS)[number];

// b2-p0 §3.2.4: closed outputs of the Run Deadline decision. CANCELLED is a user cancellation and is
// never an output of a deadline decision.
export const DEADLINE_DECISIONS = Object.freeze([
  'START_TRIAL',
  'DO_NOT_START',
  'CONTINUE',
  'STOP_RUNNING_TARGET',
  'DEADLINE_INPUT_INVALID',
] as const);
export type DeadlineDecisionKind = (typeof DEADLINE_DECISIONS)[number];

// b2-p0 §3.2.4 step 4 / §3.2.6: the run ends cleaned only when the collection was confirmed.
export const CLEANUP_OUTCOMES = Object.freeze(['cleaned', 'recovery_required'] as const);
export type CleanupOutcome = (typeof CLEANUP_OUTCOMES)[number];

// b2-p0 §3.2.5: timeoutScope of a started trial that ended in TIMEOUT.
export const TIMEOUT_SCOPES = Object.freeze(['TRIAL_WALL', 'RUN_DEADLINE'] as const);
export type TimeoutScope = (typeof TIMEOUT_SCOPES)[number];

// b2-p0 §3.2.5: per-trial private records for trials that never started the target.
export const TRIAL_NOT_RUN_RECORDS = Object.freeze(['NOT_STARTED_RUN_DEADLINE', 'STOPPED_BEFORE_TARGET_RUN_DEADLINE'] as const);
export type TrialNotRunRecord = (typeof TRIAL_NOT_RUN_RECORDS)[number];

// design.md §9.4: closed terminationCause vocabulary (private ExecutionEvidence).
export const TERMINATION_CAUSES = Object.freeze([
  'NETWORK_POLICY_DENIED',
  'RESOURCE_LIMIT',
  'TIMEOUT',
  'CANCELLED',
  'RUNNER_FAILURE',
] as const);
export type TerminationCause = (typeof TERMINATION_CAUSES)[number];

// b2-p0 §4.2: a trial's VM overhead that cannot be established is VERIFY_ERROR and is excluded from
// statistics. Statistics that lack enough values are NOT_ESTABLISHED.
export const VERIFY_ERROR = 'VERIFY_ERROR' as const;
export const NOT_ESTABLISHED = 'NOT_ESTABLISHED' as const;

export function isMemberOf<T extends string>(set: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (set as readonly string[]).includes(value);
}
