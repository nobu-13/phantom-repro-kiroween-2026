// Axis layer: Gate Layer + A1/A2 correspondence + A3 delta + A4 control (Core-2 Stages 1–3).
// Each axis result is axis-local. No overall verdict and no VerificationReport are produced here.
import { CORRESPONDENCE_LIMITATIONS, evaluateCorrespondenceAxis } from './correspondence/a1-a2.ts';
import type { AxisCorrespondenceResult } from './correspondence/types.ts';
import { evaluateControlAxis } from './control/a4.ts';
import type { ControlAxisResult } from './control/types.ts';
import { evaluateDeltaAxis } from './delta/a3.ts';
import type { DeltaAxisResult } from './delta/types.ts';
import { runGateLayer } from './gates/run-gates.ts';
import type { GateLayerResult, VerificationInput } from './gates/types.ts';

export interface AxisLayerResult {
  readonly gateLayer: GateLayerResult;
  readonly correspondence: readonly [AxisCorrespondenceResult, AxisCorrespondenceResult];
  readonly delta: DeltaAxisResult;
  readonly control: ControlAxisResult;
  readonly limitations: readonly string[];
}

export function evaluateAxisLayer(raw: unknown): AxisLayerResult {
  const gateLayer = runGateLayer(raw);
  const input = raw as VerificationInput;
  return Object.freeze({
    gateLayer,
    correspondence: Object.freeze([evaluateCorrespondenceAxis('A1', input, gateLayer), evaluateCorrespondenceAxis('A2', input, gateLayer)] as const),
    delta: evaluateDeltaAxis(input, gateLayer),
    control: evaluateControlAxis(input, gateLayer),
    limitations: Object.freeze([...CORRESPONDENCE_LIMITATIONS, 'Axis results are axis-local; composing an overall verdict is not implemented.']),
  });
}
