// A4 result model. Private verification state; observation values are not copied.
import type { Cell, ControlEvaluationPair, ControlKind, CorrespondenceRelation } from '../contracts/enums.ts';
import type { ObservableComparison } from '../correspondence/engine.ts';
import type { AxisCorrespondenceStatus, BlockingGate, ObservableCorrespondenceStatus } from '../correspondence/types.ts';
import type { Detail, ReasonCode } from '../reasons/registry.ts';

export interface ControlObservableResult extends ObservableComparison {
  readonly observableId: string;
  readonly relation: CorrespondenceRelation;
}

export interface ControlPairResult {
  readonly controlId: string;
  readonly controlKind: ControlKind;
  readonly scenarioId: string;
  readonly pair: ControlEvaluationPair;
  readonly referenceCell: Cell;
  readonly phantomCell: Cell;
  readonly status: ObservableCorrespondenceStatus;
  readonly observableResults: readonly ControlObservableResult[];
  // Present when a gate engagement condition affects one of the pair's cells: the pair is UNVERIFIED and
  // its trials are not compared, so that a phantom is never compared with an unestablished reference.
  readonly notComparedBecause?: readonly { readonly reasonCode: ReasonCode; readonly detail?: Detail }[];
}

// A healthy (ok, runner_recorded) phantom engagement observation whose value is false (design.md §4.8).
export interface EngagementFinding {
  readonly runId: string;
  readonly cell: Cell;
  readonly scenarioId: string;
  readonly engagementId: string;
  readonly status: 'FAIL';
  readonly reasonCode: 'behavioral_mismatch';
  readonly detail: 'target_not_engaged';
}

// An engagement problem already reported by a gate (S6: missing / provenance, S7: reference
// engagement=false) for a cell in requiredCells. Copied from the gate finding, not re-judged.
export interface GateEngagementCondition {
  readonly stage: 'S6' | 'S7';
  readonly status: 'UNVERIFIED';
  readonly reasonCode: ReasonCode;
  readonly detail?: Detail;
  readonly affectedCells: readonly Cell[];
}

export interface EngagementPortion {
  readonly status: ObservableCorrespondenceStatus;
  readonly checkedCells: readonly Cell[];
  readonly checkedRecordCount: number;
  readonly findings: readonly EngagementFinding[];
  readonly gateConditions: readonly GateEngagementCondition[];
}

export interface ControlAxisResult {
  readonly axis: 'A4';
  readonly status: AxisCorrespondenceStatus;
  readonly reasons: readonly { readonly reasonCode: ReasonCode; readonly detail?: Detail }[];
  readonly controlPairResults: readonly ControlPairResult[];
  readonly engagement?: EngagementPortion;
  readonly blockingGates: readonly BlockingGate[];
  readonly limitations: readonly string[];
}
