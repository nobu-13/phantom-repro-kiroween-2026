// Final axis results and overall verdict (design.md §4.2, §4.4). Private verification state.
import type { Axis, Stage } from '../contracts/enums.ts';
import type { Detail, ReasonCode } from '../reasons/registry.ts';
import type { AxisLayerResult } from '../axis-layer.ts';

export type FinalAxisStatus = 'PASS' | 'FAIL' | 'UNVERIFIED' | 'NOT_APPLICABLE';
export type OverallVerdict = 'PASS' | 'FAIL' | 'UNVERIFIED';

// One input to an axis' final status. Gate contributions copy the GateResult finding (never rewritten);
// axis contributions copy the A1–A4 local result. stage S8 = axis-local evaluation.
export interface AxisContribution {
  readonly source: 'gate' | 'axis';
  readonly stage: Stage;
  readonly status: 'PASS' | 'FAIL' | 'UNVERIFIED';
  readonly reasonCode?: ReasonCode;
  readonly detail?: Detail;
  readonly runIds: readonly string[];
  readonly observableId?: string;
}

export interface FinalAxisResult {
  readonly axis: Axis;
  readonly status: FinalAxisStatus;
  readonly contributions: readonly AxisContribution[];
}

export interface FinalVerdict {
  readonly axisLayer: AxisLayerResult;
  // Contract schema and lint valid: only then are NOT_APPLICABLE declarations trusted.
  readonly contractValid: boolean;
  readonly requiredAxes: readonly Axis[];
  readonly axes: readonly FinalAxisResult[];
  readonly overallVerdict: OverallVerdict;
  // True when S1 found positive protected-target tampering (overall FAIL regardless of the axes).
  readonly tamperingDetected: boolean;
}
