// A1 Before correspondence (R0 ↔ P0) and A2 After correspondence (R1 ↔ P1). design.md §4.1, §4.5, §4.6.
// Runs only after the Gate Layer: A1/A2 never re-judge artifact validity, bindings, completeness or provenance.
// Every scenario × required observable is evaluated over all trials; no representative value is used.
import type { RunRecord } from '../contracts/artifacts.ts';
import type { Cell } from '../contracts/enums.ts';
import { runGateLayer } from '../gates/run-gates.ts';
import type { GateLayerResult, VerificationInput } from '../gates/types.ts';
import type { Detail, ReasonCode } from '../reasons/registry.ts';
import { compareObservableTrials } from './engine.ts';
import { blockedByGlobalGate, blockingGates, byStatus, recordsFor } from './shared.ts';
import type {
  AxisCorrespondenceResult,
  BlockingGate,
  CorrespondenceAxis,
  CorrespondenceLayerResult,
  ObservableCorrespondenceResult,
} from './types.ts';

const CELLS_BY_CORRESPONDENCE_AXIS: Readonly<Record<CorrespondenceAxis, { readonly reference: Cell; readonly phantom: Cell }>> = {
  A1: { reference: 'R0', phantom: 'P0' },
  A2: { reference: 'R1', phantom: 'P1' },
};

export const CORRESPONDENCE_LIMITATIONS = Object.freeze([
  'A1/A2 results are private verification state. No overall verdict and no VerificationReport are produced.',
  'Finite trials are evidence for the given ReproContract only, not a proof of program equivalence.',
  'The minimum of 3 trials is an empirical minimum and does not prove statistical confidence.',
  'Synthetic runner_recorded values are fixture states, not evidence produced by a real Runner.',
]);

export function evaluateCorrespondence(raw: unknown): CorrespondenceLayerResult {
  const gateLayer = runGateLayer(raw);
  const input = raw as VerificationInput;
  return Object.freeze({
    gateLayer,
    axes: Object.freeze([evaluateCorrespondenceAxis('A1', input, gateLayer), evaluateCorrespondenceAxis('A2', input, gateLayer)] as const),
    limitations: CORRESPONDENCE_LIMITATIONS,
  });
}

export function evaluateCorrespondenceAxis(axis: CorrespondenceAxis, input: VerificationInput, gateLayer: GateLayerResult): AxisCorrespondenceResult {
  const blocked = blockingGates(axis, gateLayer);
  // The contract (and so the axis mode) can only be read once the global gates are clear.
  if (blockedByGlobalGate(blocked))
    return axisResult(axis, 'NOT_EVALUATED', [], blocked, undefined, ['not evaluated: a global gate (S0–S5) is not clear']);
  const contract = input.contract;
  if (contract.mode.notApplicableAxes.some((entry) => entry.axis === axis))
    return axisResult(axis, 'NOT_APPLICABLE', [], [], undefined, ['declared NOT_APPLICABLE by the approved ReproContract']);
  if (!contract.mode.requiredAxes.includes(axis)) throw new Error('axis_mode_invariant_violated'); // S4 guarantees
  if (blocked.length > 0)
    return axisResult(axis, 'NOT_EVALUATED', [], blocked, undefined, ['not evaluated: a cell-scoped gate (S6/S7) finding affects this axis']);

  const cells = CELLS_BY_CORRESPONDENCE_AXIS[axis];
  const results: ObservableCorrespondenceResult[] = [];
  const used: RunRecord[] = [];
  for (const scenario of contract.scenarios) {
    const reference = recordsFor(input, scenario.scenarioId, cells.reference);
    const phantom = recordsFor(input, scenario.scenarioId, cells.phantom);
    // S6 guarantees at least the declared trials (>= 3) for required cells; anything else is a programming error.
    if (reference.length === 0 || phantom.length === 0) throw new Error('correspondence_records_invariant_violated');
    used.push(...reference, ...phantom);
    for (const observable of contract.observables)
      if (observable.required)
        results.push(
          Object.freeze({
            axis,
            scenarioId: scenario.scenarioId,
            observableId: observable.observableId,
            relation: observable.correspondence.relation,
            ...compareObservableTrials(observable, reference, phantom),
          }),
        );
  }
  const status = byStatus(results);
  const evidenceClass = used.every((record) => record.evidenceClass === 'measured') ? 'measured' : 'synthetic';
  return axisResult(axis, status, results, [], evidenceClass, []);
}

function axisResult(
  axis: CorrespondenceAxis,
  status: AxisCorrespondenceResult['status'],
  results: readonly ObservableCorrespondenceResult[],
  blockingGates: readonly BlockingGate[],
  evidenceClass: AxisCorrespondenceResult['evidenceClass'],
  limitations: readonly string[],
): AxisCorrespondenceResult {
  const reasons = new Map<string, { readonly reasonCode: ReasonCode; readonly detail?: Detail }>();
  for (const r of results)
    if (r.reasonCode !== undefined)
      reasons.set(`${r.reasonCode}/${r.detail ?? ''}`, Object.freeze({ reasonCode: r.reasonCode, ...(r.detail === undefined ? {} : { detail: r.detail }) }));
  return Object.freeze({
    axis,
    status,
    reasons: Object.freeze([...reasons.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v)),
    observableResults: Object.freeze([...results]),
    blockingGates: Object.freeze([...blockingGates]),
    ...(evidenceClass === undefined ? {} : { evidenceClass }),
    limitations: Object.freeze([...limitations]),
  });
}

