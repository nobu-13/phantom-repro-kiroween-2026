// Helpers shared by the axis evaluators (A1–A4). Pure; they never re-judge gate findings.
import type { RunRecord } from '../contracts/artifacts.ts';
import type { Axis, Cell } from '../contracts/enums.ts';
import type { GateFinding, GateLayerResult, VerificationInput } from '../gates/types.ts';
import type { BlockingGate } from './types.ts';

export const GLOBAL_GATES = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5'] as const;

// Gates that prevent evaluating `axis`: any global gate (S0–S5) that is not CLEAR, and any cell-scoped
// gate (S6/S7) that is NOT_EVALUATED or has a finding affecting the axis. Findings are referenced, not re-judged.
// `exclude` removes cell-scoped findings that an axis handles itself (A4 engagement findings).
export function blockingGates(axis: Axis, gateLayer: GateLayerResult, exclude: (finding: GateFinding) => boolean = () => false): BlockingGate[] {
  const blocking: BlockingGate[] = [];
  for (const gate of gateLayer.gates) {
    const global = (GLOBAL_GATES as readonly string[]).includes(gate.stage);
    const relevant = global ? gate.findings : gate.findings.filter((finding) => finding.affectedAxes.includes(axis) && !exclude(finding));
    const notClear = global ? gate.status !== 'CLEAR' : gate.status === 'NOT_EVALUATED' || relevant.length > 0;
    if (notClear) blocking.push(toBlockingGate(gate.stage, gate.status, relevant));
  }
  return blocking;
}

export function toBlockingGate(stage: BlockingGate['stage'], status: BlockingGate['status'], findings: readonly GateFinding[]): BlockingGate {
  const reasons = new Map<string, BlockingGate['reasons'][number]>();
  for (const f of findings)
    reasons.set(`${f.reasonCode}/${f.detail ?? ''}`, Object.freeze({ reasonCode: f.reasonCode, ...(f.detail === undefined ? {} : { detail: f.detail }) }));
  return Object.freeze({
    stage,
    status,
    reasonCodes: Object.freeze([...new Set(findings.map((f) => f.reasonCode))]),
    reasons: Object.freeze([...reasons.values()]),
  });
}

export function blockedByGlobalGate(blocking: readonly BlockingGate[]): boolean {
  return blocking.some((gate) => (GLOBAL_GATES as readonly string[]).includes(gate.stage));
}

// Records of one scenario and cell, ordered by runId so that input order never matters (TA-ACC-23).
export function recordsFor(input: VerificationInput, scenarioId: string, cell: Cell): RunRecord[] {
  return input.runRecords
    .filter((record) => record.scenarioId === scenarioId && record.cell === cell)
    .sort((a, b) => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0));
}

export function valueOf(record: RunRecord, observableId: string): unknown {
  const observation = record.observations.find((o) => o.observableId === observableId);
  // S6 guarantees every required observation is present, extracted (ok) and runner_recorded.
  if (observation === undefined || observation.extractionStatus !== 'ok' || !('value' in observation))
    throw new Error('observation_invariant_violated');
  return observation.value;
}

export function byStatus<T extends { readonly status: string }>(results: readonly T[]): 'PASS' | 'FAIL' | 'UNVERIFIED' {
  if (results.some((r) => r.status === 'FAIL')) return 'FAIL';
  if (results.some((r) => r.status === 'UNVERIFIED' || r.status === 'NOT_EVALUATED')) return 'UNVERIFIED';
  return 'PASS';
}
