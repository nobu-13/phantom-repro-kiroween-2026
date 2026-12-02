// Shared helpers for the Gate Layer. Pure; no I/O, clock, randomness or environment access.
import type { ChangeSet, ReproContract } from '../contracts/artifacts.ts';
import {
  AXES,
  CELLS,
  CELLS_BY_AXIS,
  CELLS_BY_EVALUATION_PAIR,
  CONTROL_EVALUATION_PAIRS,
  type Axis,
  type Cell,
  type ControlEvaluationPair,
} from '../contracts/enums.ts';
import { checkReasonDetailPair, type Detail, type ReasonCode } from '../reasons/registry.ts';
import type { DigestString } from '../validation/primitives.ts';
import type {
  EvidenceReference,
  GateFinding,
  GateFindingKind,
  GateResult,
  GateScope,
  GateStage,
} from './types.ts';

const SCOPE_BY_STAGE: Readonly<Record<GateStage, GateScope>> = {
  S0: 'global',
  S1: 'global',
  S2: 'global',
  S3: 'global',
  S4: 'global',
  S5: 'global',
  S6: 'cell_scoped',
  S7: 'cell_scoped',
};

export interface FindingSpec {
  readonly kind?: GateFindingKind;
  readonly reasonCode: ReasonCode;
  readonly detail?: Detail;
  readonly cells: readonly Cell[];
  readonly references: readonly EvidenceReference[];
  readonly issueCategory?: GateFinding['issueCategory'];
}

export class FindingCollector {
  readonly stage: GateStage;
  // Cells a global finding affects: the contract's requiredCells (empty when unknown).
  readonly requiredCells: readonly Cell[];
  readonly #contract: ReproContract | undefined;
  readonly #findings: GateFinding[] = [];

  constructor(stage: GateStage, contract: ReproContract | undefined, requiredCells: readonly Cell[] = []) {
    this.stage = stage;
    this.#contract = contract;
    this.requiredCells = requiredCells;
  }

  add(spec: FindingSpec): void {
    // Registry pairing is enforced when a finding is created; a violation is a programming error.
    if (checkReasonDetailPair(spec.reasonCode, spec.detail) !== undefined) throw new Error('gate_reason_detail_unregistered');
    const cells = CELLS.filter((cell) => spec.cells.includes(cell));
    this.#findings.push(
      Object.freeze({
        stage: this.stage,
        kind: spec.kind ?? 'UNVERIFIED_CONDITION',
        reasonCode: spec.reasonCode,
        ...(spec.detail === undefined ? {} : { detail: spec.detail }),
        scope: SCOPE_BY_STAGE[this.stage],
        affectedCells: Object.freeze(cells),
        affectedAxes: Object.freeze(axesForCells(this.#contract, cells)),
        evidenceReferences: Object.freeze(spec.references.map((ref) => Object.freeze({ ...ref }))),
        ...(spec.issueCategory === undefined ? {} : { issueCategory: spec.issueCategory }),
      }),
    );
  }

  result(limitations: readonly string[] = []): GateResult {
    const findings = Object.freeze([...this.#findings]);
    const status = findings.some((f) => f.kind === 'FAIL_EVIDENCE')
      ? 'FAIL_EVIDENCE'
      : findings.length > 0
        ? 'UNVERIFIED_CONDITION'
        : 'CLEAR';
    return Object.freeze({ stage: this.stage, status, findings, limitations: Object.freeze([...limitations]) });
  }
}

export function notEvaluated(stage: GateStage, prerequisites: readonly GateStage[]): GateResult {
  return Object.freeze({
    stage,
    status: 'NOT_EVALUATED' as const,
    findings: Object.freeze([]),
    limitations: Object.freeze([`not evaluated: prerequisite gate(s) ${prerequisites.join(', ')} not clear`]),
  });
}

export function requiredAxesOf(contract: ReproContract | undefined): readonly Axis[] {
  if (contract === undefined) return [];
  return AXES.filter((axis) => contract.mode.requiredAxes.includes(axis));
}

// A4 cells come only from the controls' evaluationPairs (HD-A4-01).
export function a4CellsOf(contract: ReproContract): readonly Cell[] {
  const cells = new Set<Cell>();
  for (const control of contract.controls)
    for (const pair of control.evaluationPairs ?? [])
      if ((CONTROL_EVALUATION_PAIRS as readonly string[]).includes(pair))
        for (const cell of CELLS_BY_EVALUATION_PAIR[pair as ControlEvaluationPair]) cells.add(cell);
  return CELLS.filter((cell) => cells.has(cell));
}

// Required axes that depend on at least one of `cells` (design.md §4.2 dependency list).
export function axesForCells(contract: ReproContract | undefined, cells: readonly Cell[]): Axis[] {
  if (contract === undefined) return [];
  return requiredAxesOf(contract).filter((axis) => {
    const depends = axis === 'A4' ? a4CellsOf(contract) : CELLS_BY_AXIS[axis];
    return depends.some((cell) => cells.includes(cell));
  });
}

export function isReferenceCell(cell: Cell): boolean {
  return cell === 'R0' || cell === 'R1';
}

// HD-G-08: the authoritative target artifact digest per cell comes from the ChangeSet.
export function expectedTargetArtifactDigest(changeSet: ChangeSet, cell: Cell): DigestString {
  return cell === 'R0' || cell === 'P0' ? changeSet.beforeArtifactDigest : changeSet.afterArtifactDigest;
}
