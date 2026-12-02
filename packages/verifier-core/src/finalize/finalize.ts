// Gate findings → axis results, axis finalization and overall verdict (design.md §4.2, §4.4; HD-F-02).
// GateResults are the authoritative source for gate reasons: reason codes and details are copied, never
// rewritten. Precedence inside an axis: FAIL > UNVERIFIED > PASS. Overall: tampering or any required
// FAIL → FAIL; otherwise any required UNVERIFIED → UNVERIFIED; otherwise PASS. No majority, no averaging.
import { AXES, type Axis, type Stage } from '../contracts/enums.ts';
import type { AxisLayerResult } from '../axis-layer.ts';
import type { GateFinding, VerificationInput } from '../gates/types.ts';
import { GLOBAL_GATES } from '../correspondence/shared.ts';
import type { AxisContribution, FinalAxisResult, FinalAxisStatus, FinalVerdict, OverallVerdict } from './types.ts';

const RANK: Readonly<Record<AxisContribution['status'], number>> = { FAIL: 2, UNVERIFIED: 1, PASS: 0 };

export function finalizeAxes(raw: unknown, layer: AxisLayerResult): FinalVerdict {
  const { gateLayer } = layer;
  const s0 = gateLayer.gates.find((g) => g.stage === 'S0');
  const s4 = gateLayer.gates.find((g) => g.stage === 'S4');
  const contractFindingInS0 = (s0?.findings ?? []).some((f) => f.evidenceReferences.some((r) => r.source === 'contract'));
  const contractValid = s0 !== undefined && s4 !== undefined && !contractFindingInS0 && s4.status === 'CLEAR';
  // Without a valid contract its axis applicability cannot be trusted: every axis is treated as required.
  // With a valid contract, only its pre-approved NOT_APPLICABLE declarations are honoured.
  const notApplicable = new Set<Axis>(contractValid ? (raw as VerificationInput).contract.mode.notApplicableAxes.map((e) => e.axis) : []);
  const requiredAxes = AXES.filter((axis) => !notApplicable.has(axis));

  const globalFindings = gateLayer.gates.filter((g) => (GLOBAL_GATES as readonly string[]).includes(g.stage)).flatMap((g) => g.findings);
  const cellFindings = gateLayer.gates.filter((g) => g.stage === 'S6' || g.stage === 'S7').flatMap((g) => g.findings);
  const tamperingDetected = globalFindings.some((f) => f.stage === 'S1' && f.kind === 'FAIL_EVIDENCE' && f.reasonCode === 'contract_tampering_detected');

  const axes: FinalAxisResult[] = AXES.map((axis) => {
    if (notApplicable.has(axis)) return Object.freeze({ axis, status: 'NOT_APPLICABLE' as const, contributions: Object.freeze([]) });
    const contributions = dedupe([
      // S0–S5: a global inability or invalidity affects every required axis (design.md §4.2).
      ...globalFindings.map(fromFinding),
      // S6/S7: only the axes the finding names.
      ...cellFindings.filter((f) => f.affectedAxes.includes(axis)).map(fromFinding),
      ...localContributions(axis, layer),
    ]);
    if (contributions.length === 0) throw new Error('axis_finalization_invariant_violated');
    const status = contributions.reduce<AxisContribution['status']>((worst, c) => (RANK[c.status] > RANK[worst] ? c.status : worst), 'PASS');
    return Object.freeze({ axis, status: status as FinalAxisStatus, contributions: Object.freeze(contributions) });
  });

  const required = axes.filter((a) => a.status !== 'NOT_APPLICABLE');
  const overallVerdict: OverallVerdict = tamperingDetected || required.some((a) => a.status === 'FAIL')
    ? 'FAIL'
    : required.some((a) => a.status === 'UNVERIFIED')
      ? 'UNVERIFIED'
      : 'PASS';
  return Object.freeze({ axisLayer: layer, contractValid, requiredAxes: Object.freeze(requiredAxes), axes: Object.freeze(axes), overallVerdict, tamperingDetected });
}

function fromFinding(f: GateFinding): AxisContribution {
  return Object.freeze({
    source: 'gate' as const,
    stage: f.stage,
    status: f.kind === 'FAIL_EVIDENCE' ? ('FAIL' as const) : ('UNVERIFIED' as const),
    reasonCode: f.reasonCode,
    ...(f.detail === undefined ? {} : { detail: f.detail }),
    runIds: Object.freeze([...new Set(f.evidenceReferences.flatMap((r) => (r.runId === undefined ? [] : [r.runId])))].sort()),
  });
}

function local(
  status: 'PASS' | 'FAIL' | 'UNVERIFIED',
  runIds: readonly string[],
  reasonCode?: AxisContribution['reasonCode'],
  detail?: AxisContribution['detail'],
  observableId?: string,
  stage: Stage = 'S8',
): AxisContribution {
  return Object.freeze({
    source: stage === 'S8' ? ('axis' as const) : ('gate' as const),
    stage,
    status,
    ...(reasonCode === undefined ? {} : { reasonCode }),
    ...(detail === undefined ? {} : { detail }),
    runIds: Object.freeze([...new Set(runIds)].sort()),
    ...(observableId === undefined ? {} : { observableId }),
  });
}

// Axis-local results. NOT_EVALUATED / NOT_APPLICABLE contribute nothing: the gates cover them.
function localContributions(axis: Axis, layer: AxisLayerResult): AxisContribution[] {
  if (axis === 'A1' || axis === 'A2') {
    const result = layer.correspondence[axis === 'A1' ? 0 : 1];
    if (result.status === 'NOT_EVALUATED' || result.status === 'NOT_APPLICABLE') return [];
    return result.observableResults.map((r) =>
      r.status === 'PASS'
        ? local('PASS', [...r.referenceTrialIds, ...r.phantomTrialIds], undefined, undefined, r.observableId)
        : local(r.status, r.evidenceReferences.flatMap((e) => e.runIds), r.reasonCode, r.detail, r.observableId),
    );
  }
  if (axis === 'A3') {
    const result = layer.delta;
    if (result.status === 'NOT_EVALUATED' || result.status === 'NOT_APPLICABLE') return [];
    return result.observableResults.map((r) => {
      const all = [...r.referenceBeforeTrialIds, ...r.referenceAfterTrialIds, ...r.phantomBeforeTrialIds, ...r.phantomAfterTrialIds];
      if (r.status === 'PASS') return local('PASS', all, undefined, undefined, r.observableId);
      const ids = r.evidenceReferences.flatMap((e) => e.runIds);
      return local(r.status, ids.length > 0 ? ids : all, r.reasonCode, r.detail, r.observableId);
    });
  }
  const result = layer.control;
  if (result.status === 'NOT_EVALUATED' || result.status === 'NOT_APPLICABLE') return [];
  const out: AxisContribution[] = [];
  for (const pair of result.controlPairResults) {
    for (const r of pair.observableResults)
      out.push(
        r.status === 'PASS'
          ? local('PASS', [...r.referenceTrialIds, ...r.phantomTrialIds], undefined, undefined, r.observableId)
          : local(r.status, r.evidenceReferences.flatMap((e) => e.runIds), r.reasonCode, r.detail, r.observableId),
      );
    for (const reason of pair.notComparedBecause ?? []) out.push(local('UNVERIFIED', [], reason.reasonCode, reason.detail));
  }
  for (const f of result.engagement?.findings ?? []) out.push(local('FAIL', [f.runId], f.reasonCode, f.detail));
  for (const c of result.engagement?.gateConditions ?? []) out.push(local('UNVERIFIED', [], c.reasonCode, c.detail, undefined, c.stage));
  if (out.length === 0 && result.engagement?.status === 'PASS') out.push(local('PASS', []));
  return out;
}

function dedupe(items: readonly AxisContribution[]): AxisContribution[] {
  const seen = new Map<string, AxisContribution>();
  for (const c of items) {
    const key = JSON.stringify([c.source, c.stage, c.status, c.reasonCode ?? '', c.detail ?? '', c.observableId ?? '', c.runIds]);
    if (!seen.has(key)) seen.set(key, c);
  }
  return [...seen.values()];
}
