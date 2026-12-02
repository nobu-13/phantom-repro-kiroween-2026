// Task A public surface: contracts, pure validation, reason registry, digest, Gate Layer (S0–S7),
// axis evaluation (A1–A4), finalization (overall verdict), VerificationReport generation and the
// Public Summary boundary check. Pure functions only: no Runner, no I/O, no Public Summary generation.
export * from './contracts/enums.ts';
export type * from './contracts/artifacts.ts';
export * from './reasons/registry.ts';
export type { IssueCategory, ValidationIssue, ValidationReasonCode, ValidationResult } from './validation/issues.ts';
export type { JsonValue } from './validation/json-value.ts';
export type { DigestString } from './validation/primitives.ts';
export { isCanonicalIntegerString, isDigestString } from './validation/primitives.ts';
export { validateCanonicalIntegerString, validateJsonValue } from './validation/json-policy.ts';
export { CORE_1_SUPPORTS_NORMALIZATION, deriveRequiredCells, validateReproContract } from './validation/repro-contract.ts';
export {
  CURRENT_REPOSITORY_POLICY,
  checkRuntimeProfileUsability,
  type RepositoryPolicy,
  type RuntimeProfileUsability,
} from './policy/repository-policy.ts';
export { validateRunRecord } from './validation/run-record.ts';
export {
  validateApprovalRecord,
  validateCandidate,
  validateChangeSet,
  validateProjectRequest,
  validatePublicVerificationSummary,
  validateRuntimeProfile,
  validateShareManifest,
  validateVerificationReport,
} from './validation/artifacts.ts';
export {
  ACTIVE_VERIFIER_POLICY,
  TRUSTED_APPROVAL_CHECK_VERSION,
  TRUSTED_VERIFIER_IDENTITY,
  activeVerifierPolicyDigest,
  type TrustedVerifierIdentity,
} from './policy/verifier-policy.ts';
export type * from './gates/types.ts';
export { GATE_STAGES, VERIFICATION_INPUT_FIELDS } from './gates/types.ts';
export { GATE_LAYER_LIMITATIONS, runGateLayer } from './gates/run-gates.ts';
export { checkReportSelfConsistency } from './gates/s2-integrity.ts';
export { PROTECTED_NAMESPACES, protectedTargetOf } from './gates/s1-protected.ts';
export type * from './correspondence/types.ts';
export { CORRESPONDENCE_LIMITATIONS, evaluateCorrespondence, evaluateCorrespondenceAxis } from './correspondence/a1-a2.ts';
export { compareObservableTrials, type ObservableComparison } from './correspondence/engine.ts';
export type * from './delta/types.ts';
export { classifyDelta, inDeltaDomain, type DeltaClassification } from './delta/classify.ts';
export { evaluateDeltaAxis } from './delta/a3.ts';
export type * from './control/types.ts';
export { evaluateControlAxis } from './control/a4.ts';
export { evaluateAxisLayer, type AxisLayerResult } from './axis-layer.ts';
export type * from './finalize/types.ts';
export { finalizeAxes } from './finalize/finalize.ts';
export { REPORT_LIMITATIONS, generateVerificationReport, type ReportGeneration } from './report/generate.ts';
export { checkPublicSummaryBoundary, type PublicBoundaryResult } from './report/public-boundary.ts';
export {
  equivalenceClassOf,
  exactEqual,
  inDeclaredDomain,
  inObservableDomain,
  relationHolds,
  sameShape,
  withinAbsoluteTolerance,
  withinTolerance,
} from './correspondence/relations.ts';
export { validateDigestString } from './digest/format.ts';
export { buildDigestEnvelope, type DigestEnvelope } from './digest/envelope.ts';
export { computeArtifactDigest } from './digest/digest.ts';
