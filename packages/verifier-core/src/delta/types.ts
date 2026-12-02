// A3 result model. Private verification state; holds delta vocabulary values, never observation values.
import type { Cell, DeltaPolicy, DeltaVocabulary } from '../contracts/enums.ts';
import type { AxisCorrespondenceStatus, BlockingGate, ObservableCorrespondenceStatus } from '../correspondence/types.ts';
import type { Detail, ReasonCode } from '../reasons/registry.ts';

export type DeltaEvidenceKind =
  | 'reference_outside_domain'
  | 'reference_delta_not_unique'
  | 'phantom_outside_domain'
  | 'phantom_delta_not_unique'
  | 'delta_undecidable'
  | 'delta_classification_differs';

export interface DeltaEvidence {
  readonly kind: DeltaEvidenceKind;
  readonly runIds: readonly string[];
}

export interface DeltaObservableResult {
  readonly axis: 'A3';
  readonly scenarioId: string;
  readonly observableId: string;
  readonly policy: DeltaPolicy;
  readonly referenceBeforeTrialIds: readonly string[];
  readonly referenceAfterTrialIds: readonly string[];
  readonly phantomBeforeTrialIds: readonly string[];
  readonly phantomAfterTrialIds: readonly string[];
  // R0 trials × R1 trials, and P0 trials × P1 trials (0 when that side was not evaluated).
  readonly referenceClassificationCount: number;
  readonly phantomClassificationCount: number;
  // The distinct classifications found on each side (closed vocabulary).
  readonly referenceClassifications: readonly DeltaVocabulary[];
  readonly phantomClassifications: readonly DeltaVocabulary[];
  readonly status: ObservableCorrespondenceStatus;
  readonly reasonCode?: ReasonCode;
  readonly detail?: Detail;
  readonly evidenceReferences: readonly DeltaEvidence[];
  readonly affectedCells: readonly Cell[];
  readonly limitations: readonly string[];
}

export interface DeltaAxisResult {
  readonly axis: 'A3';
  readonly status: AxisCorrespondenceStatus;
  readonly reasons: readonly { readonly reasonCode: ReasonCode; readonly detail?: Detail }[];
  readonly observableResults: readonly DeltaObservableResult[];
  readonly blockingGates: readonly BlockingGate[];
  readonly limitations: readonly string[];
}
