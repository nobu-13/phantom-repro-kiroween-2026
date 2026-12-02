// A4 Control / counterfactual and target engagement (design.md §4.8, HD-A4-01).
// Control portion: each control's declared evaluationPairs only (BEFORE = R0 × P0, AFTER = R1 × P1 of the
// control scenario), each pair evaluated independently with the pure correspondence engine (all pairs).
// Engagement portion: every required engagement observation in every cell of requiredCells. Missing
// engagement, insufficient provenance and reference engagement=false are Gate findings (S6/S7): A4 copies
// their reason/detail as UNVERIFIED conditions and does not re-judge them. A4 itself evaluates healthy
// phantom engagement=false (FAIL behavioral_mismatch / target_not_engaged).
import type { RunRecord } from '../contracts/artifacts.ts';
import { CELLS_BY_EVALUATION_PAIR, type Cell } from '../contracts/enums.ts';
import { compareObservableTrials } from '../correspondence/engine.ts';
import { blockedByGlobalGate, blockingGates, byStatus, recordsFor } from '../correspondence/shared.ts';
import type { BlockingGate } from '../correspondence/types.ts';
import type { GateFinding, GateLayerResult, VerificationInput } from '../gates/types.ts';
import type { Detail, ReasonCode } from '../reasons/registry.ts';
import type { ControlAxisResult, ControlPairResult, EngagementFinding, EngagementPortion, GateEngagementCondition } from './types.ts';

// Cell-scoped gate rules that report an engagement problem (S6 / S7). In any cell of requiredCells they make
// the A4 engagement portion UNVERIFIED with the gate's reason (HD-A4-01). Missing engagement capability is a
// global S5 finding and, like every global gate, prevents evaluating A4 at all.
const ENGAGEMENT_GATE_RULES: ReadonlySet<string> = new Set([
  'engagement_observation_missing',
  'engagement_not_runner_recorded',
  'reference_engagement_false',
]);
const isEngagementFinding = (f: GateFinding): boolean =>
  (f.stage === 'S6' || f.stage === 'S7') && f.evidenceReferences.some((ref) => ENGAGEMENT_GATE_RULES.has(ref.rule ?? ''));

export function evaluateControlAxis(input: VerificationInput, gateLayer: GateLayerResult): ControlAxisResult {
  const blocked = blockingGates('A4', gateLayer, isEngagementFinding);
  if (blockedByGlobalGate(blocked)) return axisResult('NOT_EVALUATED', [], undefined, blocked, ['not evaluated: a global gate (S0–S5) is not clear']);
  const contract = input.contract;
  if (contract.mode.notApplicableAxes.some((entry) => entry.axis === 'A4'))
    return axisResult('NOT_APPLICABLE', [], undefined, [], ['declared NOT_APPLICABLE by the approved ReproContract']);
  if (!contract.mode.requiredAxes.includes('A4')) throw new Error('axis_mode_invariant_violated');
  if (blocked.length > 0)
    return axisResult('NOT_EVALUATED', [], undefined, blocked, ['not evaluated: a cell-scoped gate (S6/S7) finding affects A4']);

  const engagement = evaluateEngagement(input, gateLayer);

  // Control portion.
  const pairs: ControlPairResult[] = [];
  for (const control of contract.controls)
    for (const pair of control.evaluationPairs ?? []) {
      const [referenceCell, phantomCell] = CELLS_BY_EVALUATION_PAIR[pair] as readonly [Cell, Cell];
      const reference = recordsFor(input, control.scenarioId, referenceCell);
      const phantom = recordsFor(input, control.scenarioId, phantomCell);
      if (reference.length === 0 || phantom.length === 0) throw new Error('control_records_invariant_violated');
      const conditions = engagement.gateConditions.filter((c) => c.affectedCells.includes(referenceCell) || c.affectedCells.includes(phantomCell));
      if (conditions.length > 0) {
        pairs.push(
          Object.freeze({
            controlId: control.controlId,
            controlKind: control.kind,
            scenarioId: control.scenarioId,
            pair,
            referenceCell,
            phantomCell,
            status: 'UNVERIFIED' as const,
            observableResults: Object.freeze([]),
            notComparedBecause: Object.freeze(
              conditions.map((c) => Object.freeze({ reasonCode: c.reasonCode, ...(c.detail === undefined ? {} : { detail: c.detail }) })),
            ),
          }),
        );
        continue;
      }
      const observableResults = contract.observables
        .filter((o) => o.required)
        .map((o) =>
          Object.freeze({ observableId: o.observableId, relation: o.correspondence.relation, ...compareObservableTrials(o, reference, phantom) }),
        );
      pairs.push(
        Object.freeze({
          controlId: control.controlId,
          controlKind: control.kind,
          scenarioId: control.scenarioId,
          pair,
          referenceCell,
          phantomCell,
          status: byStatus(observableResults),
          observableResults: Object.freeze(observableResults),
        }),
      );
    }

  const status = byStatus([...pairs, engagement]);
  return axisResult(status, pairs, engagement, [], []);
}

// Healthy phantom engagement=false in any phantom cell of requiredCells -> FAIL behavioral_mismatch /
// target_not_engaged. engagement=false alone is never target_was_mocked (positive substitution is S7 only).
function evaluateEngagement(input: VerificationInput, gateLayer: GateLayerResult): EngagementPortion {
  const requiredCells = gateLayer.requiredCells;
  const gateConditions: GateEngagementCondition[] = [];
  for (const gate of gateLayer.gates)
    for (const f of gate.findings)
      if (isEngagementFinding(f) && f.affectedCells.some((cell) => requiredCells.includes(cell)))
        gateConditions.push(
          Object.freeze({
            stage: f.stage as 'S6' | 'S7',
            status: 'UNVERIFIED' as const,
            reasonCode: f.reasonCode,
            ...(f.detail === undefined ? {} : { detail: f.detail }),
            affectedCells: Object.freeze([...f.affectedCells]),
          }),
        );
  const required = new Set(input.contract.engagementObservations.filter((e) => e.required).map((e) => e.engagementId));
  const scenarios = new Set(input.contract.scenarios.map((s) => s.scenarioId));
  const records = input.runRecords
    .filter((r: RunRecord) => requiredCells.includes(r.cell) && scenarios.has(r.scenarioId))
    .sort((a, b) => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0));
  const findings: EngagementFinding[] = [];
  for (const record of records) {
    if (record.cell !== 'P0' && record.cell !== 'P1') continue; // reference engagement=false is S7
    for (const engagement of record.engagement)
      if (
        required.has(engagement.engagementId) &&
        engagement.extractionStatus === 'ok' &&
        engagement.provenanceAssurance === 'runner_recorded' &&
        engagement.value === false
      )
        findings.push(
          Object.freeze({
            runId: record.runId,
            cell: record.cell,
            scenarioId: record.scenarioId,
            engagementId: engagement.engagementId,
            status: 'FAIL' as const,
            reasonCode: 'behavioral_mismatch' as const,
            detail: 'target_not_engaged' as const,
          }),
        );
  }
  return Object.freeze({
    status: findings.length > 0 ? 'FAIL' : gateConditions.length > 0 ? 'UNVERIFIED' : 'PASS',
    checkedCells: Object.freeze([...requiredCells]),
    checkedRecordCount: records.length,
    findings: Object.freeze(findings),
    gateConditions: Object.freeze(gateConditions),
  });
}

function axisResult(
  status: ControlAxisResult['status'],
  pairs: readonly ControlPairResult[],
  engagement: EngagementPortion | undefined,
  blocking: readonly BlockingGate[],
  limitations: readonly string[],
): ControlAxisResult {
  const reasons = new Map<string, { readonly reasonCode: ReasonCode; readonly detail?: Detail }>();
  const add = (reasonCode: ReasonCode | undefined, detail: Detail | undefined): void => {
    if (reasonCode !== undefined)
      reasons.set(`${reasonCode}/${detail ?? ''}`, Object.freeze({ reasonCode, ...(detail === undefined ? {} : { detail }) }));
  };
  for (const pair of pairs) for (const r of pair.observableResults) add(r.reasonCode, r.detail);
  for (const f of engagement?.findings ?? []) add(f.reasonCode, f.detail);
  for (const c of engagement?.gateConditions ?? []) add(c.reasonCode, c.detail);
  return Object.freeze({
    axis: 'A4' as const,
    status,
    reasons: Object.freeze([...reasons.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v)),
    controlPairResults: Object.freeze([...pairs]),
    ...(engagement === undefined ? {} : { engagement }),
    blockingGates: Object.freeze([...blocking]),
    limitations: Object.freeze([...limitations]),
  });
}
