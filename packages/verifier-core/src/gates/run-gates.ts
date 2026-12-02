// Gate Layer orchestration (Core-2 Stage 1). Runs S0–S7 and returns one GateResult per stage.
// It does not evaluate A1–A4 and does not compose an overall verdict.
// Dependencies: S1–S3 need S0 clear; S5–S7 need S0 and S4 clear. S4 is reported from the same
// validation pass as S0. Global gates (S0–S5) and cell-scoped gates (S6–S7) are marked by scope.
import { FindingCollector, notEvaluated } from './common.ts';
import { runValidationGates } from './s0-s4-validation.ts';
import { runS1 } from './s1-protected.ts';
import { runS2 } from './s2-integrity.ts';
import { runS3 } from './s3-binding.ts';
import { runS5 } from './s5-support.ts';
import { runS6 } from './s6-completeness.ts';
import { runS7 } from './s7-establishment.ts';
import type { GateLayerResult, GateResult } from './types.ts';

export const GATE_LAYER_LIMITATIONS = Object.freeze([
  'The Gate Layer produces gate results only. It produces no axis verdict and no overall verdict.',
  'A1–A4 behaviour comparison, delta evaluation and overall aggregation are not implemented (Core-2 later stages).',
  'Input is JSON-compatible plain data; hardening against arbitrary JavaScript objects is not guaranteed.',
]);

export function runGateLayer(raw: unknown): GateLayerResult {
  const validation = runValidationGates(raw);
  const { s0, s4, input, contract, requiredCells } = validation;
  const collector = (stage: 'S1' | 'S2' | 'S3' | 'S5' | 'S6' | 'S7'): FindingCollector =>
    new FindingCollector(stage, contract, requiredCells);

  const s0Clear = s0.status === 'CLEAR';
  const s4Clear = s4.status === 'CLEAR';
  const gate = (stage: 'S1' | 'S2' | 'S3', run: () => GateResult): GateResult =>
    s0Clear && input !== undefined ? run() : notEvaluated(stage, ['S0']);
  const scopedGate = (stage: 'S5' | 'S6' | 'S7', run: () => GateResult): GateResult =>
    s0Clear && s4Clear && input !== undefined ? run() : notEvaluated(stage, s0Clear ? ['S4'] : s4Clear ? ['S0'] : ['S0', 'S4']);

  const s3 = gate('S3', () => runS3(input!, collector('S3')));
  // Records with an S3 binding finding are not bound to this verification; S7 must not derive
  // FAIL evidence from them (their UNVERIFIED reason is reported by S3).
  const unboundRecordIndexes = new Set<number>();
  for (const finding of s3.findings)
    for (const reference of finding.evidenceReferences)
      if (reference.source === 'runRecords' && reference.index !== undefined) unboundRecordIndexes.add(reference.index);

  const gates: GateResult[] = [
    s0,
    gate('S1', () => runS1(input!, collector('S1'))),
    gate('S2', () => runS2(input!, collector('S2'))),
    s3,
    s4,
    scopedGate('S5', () => runS5(input!, collector('S5'))),
    scopedGate('S6', () => runS6(input!, collector('S6'))),
    scopedGate('S7', () => runS7(input!, collector('S7'), unboundRecordIndexes)),
  ];
  return Object.freeze({
    gates: Object.freeze(gates),
    requiredCells: Object.freeze([...requiredCells]),
    limitations: GATE_LAYER_LIMITATIONS,
  });
}
