// A1 / A2 correspondence result model (Core-2 Stage 2). Private verification state.
// No overall verdict, no VerificationReport, no independence claim. Observation values are not copied.
import type { CorrespondenceRelation, EvidenceClass } from '../contracts/enums.ts';
import type { Detail, ReasonCode } from '../reasons/registry.ts';
import type { GateLayerResult, GateStage, GateStatus } from '../gates/types.ts';

export type CorrespondenceAxis = 'A1' | 'A2';
export type ObservableCorrespondenceStatus = 'PASS' | 'FAIL' | 'UNVERIFIED';

// NOT_EVALUATED: a prerequisite gate is not clear for this axis. The gate findings are referenced, not
// re-judged; turning them into an axis verdict is left to the (not yet authorized) verdict composition.
export type AxisCorrespondenceStatus = ObservableCorrespondenceStatus | 'NOT_APPLICABLE' | 'NOT_EVALUATED';

export type ComparisonEvidenceKind =
  | 'reference_outside_domain'
  | 'reference_unstable'
  | 'phantom_outside_domain'
  | 'relation_not_satisfied';

// Identifies the trials involved by runId only; values are not included.
export interface ComparisonEvidence {
  readonly kind: ComparisonEvidenceKind;
  readonly runIds: readonly string[];
}

export interface ObservableCorrespondenceResult {
  readonly axis: CorrespondenceAxis;
  readonly scenarioId: string;
  readonly observableId: string;
  readonly relation: CorrespondenceRelation;
  readonly referenceTrialIds: readonly string[];
  readonly phantomTrialIds: readonly string[];
  // Unordered pairs of distinct reference trials (n * (n - 1) / 2).
  readonly referenceStabilityComparisonCount: number;
  // Reference trials × phantom trials. 0 when the reference was not established.
  readonly comparisonCount: number;
  readonly status: ObservableCorrespondenceStatus;
  readonly reasonCode?: ReasonCode;
  readonly detail?: Detail;
  readonly evidenceReferences: readonly ComparisonEvidence[];
  readonly limitations: readonly string[];
}

export interface BlockingGate {
  readonly stage: GateStage;
  readonly status: GateStatus;
  readonly reasonCodes: readonly ReasonCode[];
  // Distinct (reasonCode, detail) pairs of the referenced findings, copied from the gate.
  readonly reasons: readonly { readonly reasonCode: ReasonCode; readonly detail?: Detail }[];
}

export interface AxisCorrespondenceResult {
  readonly axis: CorrespondenceAxis;
  readonly status: AxisCorrespondenceStatus;
  // Distinct (reasonCode, detail) pairs of the non-PASS observable results, in a fixed order.
  readonly reasons: readonly { readonly reasonCode: ReasonCode; readonly detail?: Detail }[];
  readonly observableResults: readonly ObservableCorrespondenceResult[];
  readonly blockingGates: readonly BlockingGate[];
  // synthetic unless every record used is measured (design.md §3: never strengthened).
  readonly evidenceClass?: EvidenceClass;
  readonly limitations: readonly string[];
}

export interface CorrespondenceLayerResult {
  readonly gateLayer: GateLayerResult;
  readonly axes: readonly [AxisCorrespondenceResult, AxisCorrespondenceResult];
  readonly limitations: readonly string[];
}
