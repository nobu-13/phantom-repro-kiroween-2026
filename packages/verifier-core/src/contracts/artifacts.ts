// TypeScript shapes of the Task A domain contracts (requirements.md §3.1–3.10).
// Types alone are not runtime validation: every artifact must pass its validator
// in ../validation before it is trusted.
import type { Detail, ReasonCode } from '../reasons/registry.ts';
import type { DigestString } from '../validation/primitives.ts';
import type { JsonValue } from '../validation/json-value.ts';
import type {
  ApprovalKind,
  Axis,
  CandidateOrigin,
  Cell,
  ChangeApplicationResult,
  ChangeMappingStatus,
  ComparisonResult,
  ControlEvaluationPair,
  ControlKind,
  CorrespondenceRelation,
  DeltaVocabulary,
  DisclosureCheckStatus,
  DisclosureClass,
  EntryKind,
  EvidenceClass,
  ExecutionStatus,
  ExtractionStatus,
  Independence,
  ObservableType,
  ProvenanceAssurance,
  Stage,
  SupportStatus,
  TargetSubstitutionKind,
  UsageKind,
  Verdict,
} from './enums.ts';

export interface ArtifactEnvelope<T extends string> {
  readonly artifactType: T;
  readonly schemaVersion: '1';
  // Excluded from its own digest computation (design.md §2.6).
  readonly digest: DigestString;
}

export interface DependencyPin {
  readonly name: string;
  readonly version: string;
  readonly artifactDigest: DigestString;
}

// §3.1
export interface ProjectRequest extends ArtifactEnvelope<'ProjectRequest'> {
  readonly requestId: string;
  readonly entry: EntryKind;
  readonly usage: UsageKind;
  readonly allowedInputRefs: readonly string[];
  readonly runtimeProfileId: string;
  readonly inputSnapshotDigest: DigestString;
}

// §3.2
export interface RuntimeProfile extends ArtifactEnvelope<'RuntimeProfile'> {
  readonly profileId: string;
  readonly profileVersion: string;
  readonly os: string;
  readonly cpu: string;
  readonly runtime: { readonly kind: string; readonly version: string };
  readonly supportedFeatures: readonly string[];
  readonly dependencyAcquisition: string;
  readonly isolationDeclaration: string;
  readonly supportStatus: SupportStatus;
  readonly capabilities: {
    readonly engagementObservation: { readonly available: boolean; readonly methodId?: string };
    readonly changeApplicationEvidence: boolean;
  };
  readonly minimumTrials: number;
  // Structurally boolean. Usability of `true` is decided by the repository policy (src/policy/).
  readonly measuredPassEnabled: boolean;
}

// §3.3
export interface EquivalenceClass {
  readonly classId: string;
  readonly members: readonly JsonValue[];
}

export type CorrespondenceSpec =
  | { readonly relation: 'EXACT' }
  | { readonly relation: 'STRUCTURAL' }
  | { readonly relation: 'ENUM_EQUIVALENCE'; readonly classes: readonly EquivalenceClass[] }
  | { readonly relation: 'NUMERIC_TOLERANCE'; readonly absTol?: number; readonly relTol?: number };

export type DeltaSpec =
  | { readonly policy: 'EXACT_CHANGE' }
  | { readonly policy: 'NUMERIC_DELTA_TOLERANCE'; readonly deltaAbsTol?: number; readonly deltaRelTol?: number }
  | { readonly policy: 'EQUIVALENCE_CLASS_CHANGE'; readonly classes: readonly EquivalenceClass[] }
  | { readonly policy: 'STRUCTURAL_CHANGE' };

export type DomainSpec =
  | { readonly kind: 'any_json' }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'string' }
  | { readonly kind: 'finite_number'; readonly min?: number; readonly max?: number }
  | { readonly kind: 'safe_integer'; readonly min?: number; readonly max?: number }
  | { readonly kind: 'integer_string' };

export interface ObservableSpec {
  readonly observableId: string;
  readonly observableType: ObservableType;
  readonly required: boolean;
  // True when the observable is the exception message string (message-only lint, TA-ACC-07).
  readonly isExceptionMessage: boolean;
  readonly correspondence: CorrespondenceSpec;
  // Required for every required observable when A3 is a required axis.
  readonly delta?: DeltaSpec;
  readonly domain: DomainSpec;
  readonly extractorId: string;
  readonly disclosure: DisclosureClass;
}

// v1: every scenario in a contract is required. There is no optional scenario.
// trials must cover every cell in requiredCells (>= 3); other cells may be omitted (HD-A4-01).
export interface ScenarioSpec {
  readonly scenarioId: string;
  readonly trials: Readonly<Partial<Record<Cell, number>>>;
}

export interface ReproContract extends ArtifactEnvelope<'ReproContract'> {
  readonly contractId: string;
  readonly contractVersion: string;
  readonly mode: {
    readonly entry: EntryKind;
    readonly requiredAxes: readonly Axis[];
    readonly notApplicableAxes: readonly { readonly axis: Axis; readonly rationale: string }[];
  };
  readonly scenarios: readonly ScenarioSpec[];
  readonly observables: readonly ObservableSpec[];
  // Core-1 supported subset: [] only (non-empty is unsupported_in_core_1).
  readonly normalizationRules: readonly string[];
  readonly controls: readonly {
    readonly controlId: string;
    readonly kind: ControlKind;
    readonly scenarioId: string;
    // Required for every control when A4 is a required axis (HD-A4-01).
    readonly evaluationPairs?: readonly ControlEvaluationPair[];
  }[];
  readonly engagementObservations: readonly {
    readonly engagementId: string;
    readonly required: boolean;
    readonly methodId: string;
  }[];
  readonly targetDependencies: readonly DependencyPin[];
  readonly limitations: readonly string[];
  readonly approvalRef: string;
}

// §3.4
export interface ChangeSet extends ArtifactEnvelope<'ChangeSet'> {
  readonly changeSetId: string;
  readonly targetDependency: { readonly name: string };
  readonly beforeVersion: string;
  readonly beforeArtifactDigest: DigestString;
  readonly afterVersion: string;
  readonly afterArtifactDigest: DigestString;
  // Optional additional evidence; never a substitute for the before/after artifact digests.
  readonly patchDigest?: DigestString;
  readonly applicationScope: readonly string[];
  readonly derivationRule: 'apply_same_change_set_to_p0';
}

// §3.5
export interface Candidate extends ArtifactEnvelope<'Candidate'> {
  readonly candidateId: string;
  readonly files: readonly { readonly path: string; readonly digest: DigestString }[];
  readonly transformationRecord: readonly string[];
  readonly remainingConstraints: readonly string[];
  readonly candidateOrigin: CandidateOrigin;
  readonly generatorId: string;
  // HD-G-04: the input snapshot the Candidate was built from. Compared with
  // ProjectRequest.inputSnapshotDigest (S3). Not the same thing as referenceSnapshotDigest.
  readonly sourceInputSnapshotDigest: DigestString;
}

// §3.6 / §5.5
export interface ChangeApplicationEvidence {
  readonly beforeArtifactDigest: DigestString;
  readonly changeSetDigest: DigestString;
  readonly afterArtifactDigest: DigestString;
  // HD-G-05: UNSUPPORTED means the ChangeSet could not be mapped; it is not the same as a failed application.
  readonly mappingStatus: ChangeMappingStatus;
  readonly result: ChangeApplicationResult;
  readonly producerId: string;
  readonly provenanceAssurance: ProvenanceAssurance;
}

export interface ObservationRecord {
  readonly observableId: string;
  readonly extractionStatus: ExtractionStatus;
  readonly provenanceAssurance: ProvenanceAssurance;
  // Present only when extractionStatus is "ok" (value / missing / invalid are distinct states).
  readonly value?: JsonValue;
}

// HD-G-07: positive evidence that the target artifact was substituted. Absent unless recorded.
export interface TargetSubstitutionEvidence {
  readonly targetArtifactDigest: DigestString;
  readonly kind: TargetSubstitutionKind;
  readonly provenanceAssurance: ProvenanceAssurance;
}

export interface EngagementRecord {
  readonly engagementId: string;
  readonly extractionStatus: ExtractionStatus;
  readonly provenanceAssurance: ProvenanceAssurance;
  readonly value?: boolean;
}

interface RunRecordBase extends ArtifactEnvelope<'RunRecord'> {
  readonly runId: string;
  readonly trialNumber: number;
  readonly scenarioId: string;
  readonly contractDigest: DigestString;
  readonly changeSetDigest: DigestString;
  readonly runtimeProfileDigest: DigestString;
  readonly environment: { readonly targetDependencies: readonly DependencyPin[] };
  readonly initialState: { readonly recreated: boolean; readonly recordRef: string };
  readonly executionStatus: ExecutionStatus;
  readonly observations: readonly ObservationRecord[];
  readonly engagement: readonly EngagementRecord[];
  readonly evidenceClass: EvidenceClass;
  readonly producerId: string;
  readonly provenanceAssurance: ProvenanceAssurance;
  readonly targetSubstitution?: TargetSubstitutionEvidence;
}

// design.md §5.3: binding shape differs by cell.
export type RunRecord =
  | (RunRecordBase & { readonly cell: 'R0'; readonly referenceSnapshotDigest: DigestString })
  | (RunRecordBase & {
      readonly cell: 'R1';
      readonly referenceSnapshotDigest: DigestString;
      readonly changeApplicationEvidence: ChangeApplicationEvidence;
    })
  | (RunRecordBase & { readonly cell: 'P0'; readonly candidateDigest: DigestString })
  | (RunRecordBase & {
      readonly cell: 'P1';
      readonly candidateDigest: DigestString;
      readonly changeApplicationEvidence: ChangeApplicationEvidence;
    });

// §3.7
export interface AxisResult {
  readonly axis: Axis;
  readonly verdict: Verdict;
  readonly reasonCode?: ReasonCode;
  readonly detail?: Detail;
  readonly stage?: Stage;
  readonly evidenceRefs: readonly { readonly runId: string; readonly trialNumber: number; readonly observableId?: string }[];
}

export interface ComparisonRecord {
  readonly scenarioId: string;
  readonly observableId: string;
  readonly relation: CorrespondenceRelation;
  readonly result: ComparisonResult;
  readonly deltaVocabulary?: DeltaVocabulary;
}

export interface VerificationReport extends ArtifactEnvelope<'VerificationReport'> {
  readonly boundDigests: {
    readonly contractDigest: DigestString;
    readonly changeSetDigest: DigestString;
    readonly runtimeProfileDigest: DigestString;
    readonly referenceSnapshotDigest: DigestString;
    readonly candidateDigest: DigestString;
    readonly runRecordDigests: readonly DigestString[];
    readonly approvalDigests: readonly DigestString[];
  };
  readonly verifier: { readonly verifierId: string; readonly verifierVersion: string; readonly policyDigest: DigestString };
  readonly axes: readonly AxisResult[];
  readonly comparisons: readonly ComparisonRecord[];
  readonly overallVerdict: Verdict;
  readonly evidenceClass: EvidenceClass;
  readonly candidateOrigin: CandidateOrigin;
  readonly independence: 'self_run_private';
  readonly unverifiedScope: readonly string[];
  readonly limitations: readonly string[];
}

// §3.8
export interface ShareManifest extends ArtifactEnvelope<'ShareManifest'> {
  readonly files: readonly { readonly path: string; readonly digest: DigestString }[];
  readonly dependencies: readonly { readonly name: string; readonly version: string; readonly license: string }[];
  readonly publicVerificationSummaryDigest: DigestString;
  readonly disclosureCheck: { readonly status: DisclosureCheckStatus };
  readonly constraints: readonly string[];
}

// §3.9
export interface ApprovalRecord extends ArtifactEnvelope<'ApprovalRecord'> {
  readonly approvalId: string;
  readonly kind: ApprovalKind;
  readonly targetDigest: DigestString;
  readonly contractVersion: string;
  readonly checkVersion: string;
  readonly verifierVersion: string;
  readonly userAction: { readonly actionId: string; readonly kind: 'explicit_user_action' };
}

// §3.10 (validation of shape only; generation is out of Task A scope)
export interface PublicVerificationSummary extends ArtifactEnvelope<'PublicVerificationSummary'> {
  readonly axes: readonly { readonly axis: Axis; readonly verdict: Verdict; readonly reasonCode?: ReasonCode; readonly detail?: Detail }[];
  readonly overallVerdict: Verdict;
  readonly evidenceClass: EvidenceClass;
  readonly candidateOrigin: CandidateOrigin;
  readonly independence: Independence;
  readonly limitations: readonly string[];
  readonly unverifiedScope: readonly string[];
  readonly sharedArtifactDigests: readonly { readonly name: string; readonly digest: DigestString }[];
  readonly reproContractDigest?: DigestString;
  readonly verifierVersion: string;
}
