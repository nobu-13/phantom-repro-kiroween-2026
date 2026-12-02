// A3 Delta correspondence (design.md §4.7). Independent of A1/A2 results (TA-ACC-03).
// For each scenario × required observable:
//   C_R = classifications of all R0 trials × all R1 trials (reference first)
//   C_P = classifications of all P0 trials × all P1 trials
// No representative value, first trial, median, majority or best pair is used.
import type { DeltaSpec, ObservableSpec, RunRecord } from '../contracts/artifacts.ts';
import type { DeltaVocabulary } from '../contracts/enums.ts';
import { blockedByGlobalGate, blockingGates, byStatus, recordsFor, valueOf } from '../correspondence/shared.ts';
import type { BlockingGate } from '../correspondence/types.ts';
import type { GateLayerResult, VerificationInput } from '../gates/types.ts';
import type { Detail, ReasonCode } from '../reasons/registry.ts';
import { classifyDelta, inDeltaDomain, type DeltaClassification } from './classify.ts';
import type { DeltaAxisResult, DeltaEvidence, DeltaObservableResult } from './types.ts';

export function evaluateDeltaAxis(input: VerificationInput, gateLayer: GateLayerResult): DeltaAxisResult {
  const blocked = blockingGates('A3', gateLayer);
  if (blockedByGlobalGate(blocked)) return axisResult('NOT_EVALUATED', [], blocked, ['not evaluated: a global gate (S0–S5) is not clear']);
  const contract = input.contract;
  if (contract.mode.notApplicableAxes.some((entry) => entry.axis === 'A3'))
    return axisResult('NOT_APPLICABLE', [], [], ['declared NOT_APPLICABLE by the approved ReproContract']);
  if (!contract.mode.requiredAxes.includes('A3')) throw new Error('axis_mode_invariant_violated');
  if (blocked.length > 0)
    return axisResult('NOT_EVALUATED', [], blocked, ['not evaluated: a cell-scoped gate (S6/S7) finding affects this axis']);

  const results: DeltaObservableResult[] = [];
  for (const scenario of contract.scenarios) {
    const cells = {
      r0: recordsFor(input, scenario.scenarioId, 'R0'),
      r1: recordsFor(input, scenario.scenarioId, 'R1'),
      p0: recordsFor(input, scenario.scenarioId, 'P0'),
      p1: recordsFor(input, scenario.scenarioId, 'P1'),
    };
    if (Object.values(cells).some((records) => records.length === 0)) throw new Error('delta_records_invariant_violated');
    for (const observable of contract.observables) {
      if (!observable.required) continue;
      // S4 guarantees a deltaPolicy for every required observable when A3 is required.
      if (observable.delta === undefined) throw new Error('delta_policy_invariant_violated');
      results.push(evaluateObservableDelta(scenario.scenarioId, observable, observable.delta, cells));
    }
  }
  return axisResult(byStatus(results), results, [], []);
}

interface Side {
  readonly classifications: ReadonlySet<DeltaClassification>;
  readonly count: number;
  readonly undecidable: readonly DeltaEvidence[];
}

function classifySide(
  observable: ObservableSpec,
  delta: DeltaSpec,
  before: readonly RunRecord[],
  after: readonly RunRecord[],
): Side {
  const classifications = new Set<DeltaClassification>();
  const undecidable: DeltaEvidence[] = [];
  for (const b of before)
    for (const a of after) {
      const c = classifyDelta(observable, delta, valueOf(b, observable.observableId), valueOf(a, observable.observableId));
      classifications.add(c);
      if (c === 'unclassifiable') undecidable.push({ kind: 'delta_undecidable', runIds: [b.runId, a.runId] });
    }
  return { classifications, count: before.length * after.length, undecidable };
}

function outsideDomain(observable: ObservableSpec, delta: DeltaSpec, records: readonly RunRecord[]): string[] {
  return records.filter((r) => !inDeltaDomain(observable, delta, valueOf(r, observable.observableId))).map((r) => r.runId);
}

function evaluateObservableDelta(
  scenarioId: string,
  observable: ObservableSpec,
  delta: DeltaSpec,
  cells: { readonly r0: RunRecord[]; readonly r1: RunRecord[]; readonly p0: RunRecord[]; readonly p1: RunRecord[] },
): DeltaObservableResult {
  const ids = (records: readonly RunRecord[]) => Object.freeze(records.map((r) => r.runId));
  const base = {
    axis: 'A3' as const,
    scenarioId,
    observableId: observable.observableId,
    policy: delta.policy,
    referenceBeforeTrialIds: ids(cells.r0),
    referenceAfterTrialIds: ids(cells.r1),
    phantomBeforeTrialIds: ids(cells.p0),
    phantomAfterTrialIds: ids(cells.p1),
  };
  const finish = (
    status: DeltaObservableResult['status'],
    reference: Side | undefined,
    phantom: Side | undefined,
    evidence: readonly DeltaEvidence[],
    affectedCells: DeltaObservableResult['affectedCells'],
    reasonCode?: ReasonCode,
    detail?: Detail,
    limitations: readonly string[] = [],
  ): DeltaObservableResult =>
    Object.freeze({
      ...base,
      referenceClassificationCount: reference?.count ?? 0,
      phantomClassificationCount: phantom?.count ?? 0,
      referenceClassifications: vocabulary(reference),
      phantomClassifications: vocabulary(phantom),
      status,
      ...(reasonCode === undefined ? {} : { reasonCode }),
      ...(detail === undefined ? {} : { detail }),
      evidenceReferences: Object.freeze(evidence.map((e) => Object.freeze({ kind: e.kind, runIds: Object.freeze([...e.runIds]) }))),
      affectedCells: Object.freeze([...affectedCells]),
      limitations: Object.freeze([...limitations]),
    });

  // Reference first (FQ-04). Healthy reference values outside the delta/declared domain (§4.7).
  const refOutside = [...outsideDomain(observable, delta, cells.r0), ...outsideDomain(observable, delta, cells.r1)];
  if (refOutside.length > 0)
    return finish(
      'UNVERIFIED',
      undefined,
      undefined,
      refOutside.map((runId) => ({ kind: 'reference_outside_domain', runIds: [runId] })),
      ['R0', 'R1'],
      'observation_contract_missing',
      'reference_domain_mismatch',
      ['reference not established: the phantom delta was not evaluated'],
    );
  const reference = classifySide(observable, delta, cells.r0, cells.r1);
  if (reference.classifications.size !== 1 || reference.classifications.has('unclassifiable'))
    return finish(
      'UNVERIFIED',
      reference,
      undefined,
      reference.undecidable.length > 0 ? reference.undecidable : [{ kind: 'reference_delta_not_unique', runIds: [...base.referenceBeforeTrialIds, ...base.referenceAfterTrialIds] }],
      ['R0', 'R1'],
      'reference_not_reproducible',
      undefined,
      ['reference delta not unique: the phantom delta was not evaluated'],
    );

  // Phantom side: outside the domain, not unique, or different from the reference -> change_mismatch.
  const phOutside = [...outsideDomain(observable, delta, cells.p0), ...outsideDomain(observable, delta, cells.p1)];
  if (phOutside.length > 0)
    return finish('FAIL', reference, undefined, phOutside.map((runId) => ({ kind: 'phantom_outside_domain', runIds: [runId] })), ['P0', 'P1'], 'change_mismatch');
  const phantom = classifySide(observable, delta, cells.p0, cells.p1);
  if (phantom.classifications.size !== 1 || phantom.classifications.has('unclassifiable'))
    return finish(
      'FAIL',
      reference,
      phantom,
      phantom.undecidable.length > 0 ? phantom.undecidable : [{ kind: 'phantom_delta_not_unique', runIds: [...base.phantomBeforeTrialIds, ...base.phantomAfterTrialIds] }],
      ['P0', 'P1'],
      'change_mismatch',
    );
  const [r] = [...reference.classifications];
  const [p] = [...phantom.classifications];
  if (r !== p)
    return finish('FAIL', reference, phantom, [{ kind: 'delta_classification_differs', runIds: [] }], ['R0', 'R1', 'P0', 'P1'], 'change_mismatch');
  return finish('PASS', reference, phantom, [], []);
}

function vocabulary(side: Side | undefined): readonly DeltaVocabulary[] {
  if (side === undefined) return Object.freeze([]);
  return Object.freeze([...side.classifications].filter((c): c is DeltaVocabulary => c !== 'unclassifiable').sort());
}

function axisResult(
  status: DeltaAxisResult['status'],
  results: readonly DeltaObservableResult[],
  blocking: readonly BlockingGate[],
  limitations: readonly string[],
): DeltaAxisResult {
  const reasons = new Map<string, { readonly reasonCode: ReasonCode; readonly detail?: Detail }>();
  for (const r of results)
    if (r.reasonCode !== undefined)
      reasons.set(`${r.reasonCode}/${r.detail ?? ''}`, Object.freeze({ reasonCode: r.reasonCode, ...(r.detail === undefined ? {} : { detail: r.detail }) }));
  return Object.freeze({
    axis: 'A3' as const,
    status,
    reasons: Object.freeze([...reasons.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v)),
    observableResults: Object.freeze([...results]),
    blockingGates: Object.freeze([...blocking]),
    limitations: Object.freeze([...limitations]),
  });
}
