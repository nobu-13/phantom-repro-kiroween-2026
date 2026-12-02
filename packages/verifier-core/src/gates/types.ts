// Gate Layer types (Core-2 Stage 1, S0–S7). design.md §4.2, §9.7.
// A GateResult describes the outcome of one gate evaluation. It is not an axis verdict and
// not an overall verdict; the Gate Layer never produces either.
import type {
  ApprovalRecord,
  Candidate,
  ChangeSet,
  ProjectRequest,
  ReproContract,
  RunRecord,
  RuntimeProfile,
} from '../contracts/artifacts.ts';
import type { Axis, Cell } from '../contracts/enums.ts';
import type { Detail, ReasonCode } from '../reasons/registry.ts';
import type { IssueCategory } from '../validation/issues.ts';
import type { DigestString } from '../validation/primitives.ts';

export const GATE_STAGES = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'] as const;
export type GateStage = (typeof GATE_STAGES)[number];

// S0–S5 are global gates; S6–S7 are cell-scoped gates (design.md §4.2).
export type GateScope = 'global' | 'cell_scoped';

// Finding kinds:
// - UNVERIFIED_CONDITION: the gate found a condition under which the affected axes cannot be decided.
// - FAIL_EVIDENCE: the gate found positive, healthy evidence of a candidate-side failure
//   (contract_tampering_detected, target_artifact_mismatch, target_was_mocked, change_mismatch).
export type GateFindingKind = 'UNVERIFIED_CONDITION' | 'FAIL_EVIDENCE';

// Gate status:
// - CLEAR: no finding. This is not a PASS of any axis.
// - NOT_EVALUATED: a prerequisite gate was not clear, so this gate did not run.
export type GateStatus = 'CLEAR' | GateFindingKind | 'NOT_EVALUATED';

export type EvidenceSource =
  | 'verificationInput'
  | 'projectRequest'
  | 'contract'
  | 'changeSet'
  | 'runtimeProfile'
  | 'candidate'
  | 'referenceSnapshotDigest'
  | 'runRecords'
  | 'approvals'
  | 'verifierContext'
  | 'verificationReport'
  | 'trustedConfiguration';

// Locators are schema paths, indexes and identifiers only. Untrusted values are not copied,
// except S1's subjectPath: the original path that fell inside the reserved namespace.
export interface EvidenceReference {
  readonly source: EvidenceSource;
  readonly index?: number;
  readonly runId?: string;
  readonly locator: string;
  readonly rule?: string;
  // S1 only: the original manifest path that matched a reserved namespace.
  readonly subjectPath?: string;
}

export interface GateFinding {
  readonly stage: GateStage;
  readonly kind: GateFindingKind;
  readonly reasonCode: ReasonCode;
  readonly detail?: Detail;
  readonly scope: GateScope;
  readonly affectedCells: readonly Cell[];
  readonly affectedAxes: readonly Axis[];
  readonly evidenceReferences: readonly EvidenceReference[];
  // Present when the finding comes from a Core-1 issue marked unsupported_in_core_1.
  readonly issueCategory?: IssueCategory;
}

export interface GateResult {
  readonly stage: GateStage;
  readonly status: GateStatus;
  readonly findings: readonly GateFinding[];
  readonly limitations: readonly string[];
}

// Recorded claim about the Verifier that produced or will produce a report. Untrusted.
export interface VerifierContext {
  readonly verifierId: string;
  readonly verifierVersion: string;
  readonly policyDigest: DigestString;
}

// HD-G-02: VerificationInput. Expected verifier identity / version / policy are NOT part of it.
export interface VerificationInput {
  readonly projectRequest: ProjectRequest;
  readonly contract: ReproContract;
  readonly changeSet: ChangeSet;
  readonly runtimeProfile: RuntimeProfile;
  readonly candidate: Candidate;
  readonly referenceSnapshotDigest: DigestString;
  readonly runRecords: readonly RunRecord[];
  readonly approvals: readonly ApprovalRecord[];
  readonly verifierContext: VerifierContext;
}

export const VERIFICATION_INPUT_FIELDS = [
  'projectRequest',
  'contract',
  'changeSet',
  'runtimeProfile',
  'candidate',
  'referenceSnapshotDigest',
  'runRecords',
  'approvals',
  'verifierContext',
] as const;

export interface GateLayerResult {
  // One result per stage, in order S0..S7. No overall verdict.
  readonly gates: readonly GateResult[];
  readonly requiredCells: readonly Cell[];
  readonly limitations: readonly string[];
}
