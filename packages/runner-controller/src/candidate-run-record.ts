// Stage 2A (G-19): assembling a Task A RunRecord from the facts of one trial (design.md §9.3).
//   - Observations come only from the closed extractor registry over captured output. One record per contract
//     observable; nothing is filled in. Hand-derived expected values are never an input (expected_observation_substitution
//     is denied): the facts schema is closed and has no field for them.
//   - In Stage 2A the only accepted facts are synthetic test facts. Their records are evidenceClass "synthetic", the
//     producer id must start with "synthetic-", and provenanceAssurance is "claim" (no Runner recorded them). A
//     runner_recorded fact source and evidenceClass "measured" are refused (measured_runrecord_emission is denied).
//   - Engagement: the strace observer exists (candidate-engagement.ts, H-13), but every Stage 2A observation is synthetic,
//     so every engagement entry is extractor_failed with provenance "absent" (engagementRecordForStage2A). It is never
//     set to true or false here.
//   - Every binding (cell, scenario, bundle, Candidate or reference snapshot, placed dependency) is checked against
//     the run binding; a mismatch refuses the record instead of being corrected.
// The record must pass Task A validateRunRecord. Task A semantics are not changed.
// WP-M1-L1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY): a second fact origin, local_synthetic_execution, for the
// facts the local synthetic execution adapter (local-synthetic-execution.ts) collects. Its records are the same claim-level
// synthetic records (evidenceClass synthetic, provenanceAssurance claim, engagement absent): never runner_recorded, never
// measured. It requires the producer synthetic-local-execution and no fresh-VM claim (nothing runs in a VM).
import { CELLS, EXECUTION_STATUSES, computeArtifactDigest, validateReproContract, validateRunRecord, type Cell } from '@phantom-repro/verifier-core';
import { engagementRecordForStage2A } from './candidate-engagement.ts';
import { extractObservation, type CapturedTrialOutput } from './candidate-extractors.ts';

export const SYNTHETIC_FACT_ORIGIN = 'synthetic_test' as const;
export const LOCAL_SYNTHETIC_FACT_ORIGIN = 'local_synthetic_execution' as const;
export const LOCAL_SYNTHETIC_PRODUCER_ID = 'synthetic-local-execution' as const;
const FACT_ORIGINS: readonly unknown[] = [SYNTHETIC_FACT_ORIGIN, LOCAL_SYNTHETIC_FACT_ORIGIN];
const FACT_KEYS = ['factOrigin', 'runId', 'cell', 'scenarioId', 'trialNumber', 'bundleDigest', 'placedDependency', 'freshVmConfirmed', 'initialStateRecordRef', 'executionStatus', 'output', 'changeApplication'];
const BINDING_KEYS = ['reproContract', 'changeSet', 'contractDigest', 'changeSetDigest', 'runtimeProfileDigest', 'producerId', 'evidenceClass', 'cellBindings'];

export interface TrialFacts {
  readonly factOrigin: typeof SYNTHETIC_FACT_ORIGIN | typeof LOCAL_SYNTHETIC_FACT_ORIGIN;
  readonly runId: string;
  readonly cell: Cell;
  readonly scenarioId: string;
  readonly trialNumber: number;
  readonly bundleDigest: string;
  readonly placedDependency: { readonly name: string; readonly version: string; readonly targetArtifactDigest: string };
  readonly freshVmConfirmed: boolean;
  readonly initialStateRecordRef: string;
  readonly executionStatus: string;
  readonly output: CapturedTrialOutput;
  readonly changeApplication?: { readonly mappingStatus: 'SUPPORTED' | 'UNSUPPORTED'; readonly result: 'applied' | 'failed' | 'not_applicable' };
}

export interface CellBinding {
  readonly bundleDigest: string;
  readonly candidateDigest?: string;
  readonly referenceSnapshotDigest?: string;
}

export interface RunRecordBinding {
  readonly reproContract: unknown;
  readonly changeSet: { readonly afterArtifactDigest: string; readonly beforeVersion: string; readonly afterVersion: string; readonly targetDependency: { readonly name: string } };
  readonly contractDigest: string;
  readonly changeSetDigest: string;
  readonly runtimeProfileDigest: string;
  readonly producerId: string;
  readonly evidenceClass: 'synthetic';
  readonly cellBindings: Readonly<Partial<Record<Cell, CellBinding>>>;
}

export type RunRecordResult = { readonly ok: true; readonly record: Record<string, unknown> } | { readonly ok: false; readonly rules: readonly string[] };

const refuse = (rules: string[]): RunRecordResult => Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });
const exactKeys = (v: unknown, allowed: readonly string[]) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((k) => allowed.includes(k));

export function assembleRunRecord(binding: RunRecordBinding, facts: TrialFacts): RunRecordResult {
  const rules: string[] = [];
  if (!exactKeys(binding, BINDING_KEYS)) rules.push('binding_schema_invalid');
  if (!exactKeys(facts, FACT_KEYS)) rules.push('facts_schema_invalid');
  if ((binding as { evidenceClass?: unknown }).evidenceClass !== 'synthetic') rules.push('measured_runrecord_emission_denied');
  if (!FACT_ORIGINS.includes((facts as { factOrigin?: unknown }).factOrigin)) rules.push('fact_origin_not_authorized');
  if ((facts as { factOrigin?: unknown }).factOrigin === LOCAL_SYNTHETIC_FACT_ORIGIN &&
    (binding.producerId !== LOCAL_SYNTHETIC_PRODUCER_ID || facts.freshVmConfirmed !== false)) rules.push('local_synthetic_origin_binding_invalid');
  if (typeof binding.producerId !== 'string' || !/^synthetic-[a-z0-9-]{1,64}$/.test(binding.producerId)) rules.push('producer_not_synthetic');
  const contract = validateReproContract(binding.reproContract);
  if (!contract.ok) rules.push('contract_invalid');
  if (!(CELLS as readonly unknown[]).includes(facts.cell)) rules.push('cell_invalid');
  if (!(EXECUTION_STATUSES as readonly unknown[]).includes(facts.executionStatus)) rules.push('execution_status_invalid');
  if (rules.length > 0) return refuse(rules);
  const c = contract.ok ? contract.value : undefined;
  const cell = facts.cell;
  const cellBinding = binding.cellBindings[cell];
  if (cellBinding === undefined) return refuse(['cell_not_bound']);
  // Provenance bindings.
  if (facts.bundleDigest !== cellBinding.bundleDigest) rules.push('provenance_mismatch:bundle');
  const phantom = cell === 'P0' || cell === 'P1';
  if (phantom && (cellBinding.candidateDigest === undefined || cellBinding.referenceSnapshotDigest !== undefined)) rules.push('provenance_mismatch:cell_binding');
  if (!phantom && (cellBinding.referenceSnapshotDigest === undefined || cellBinding.candidateDigest !== undefined)) rules.push('provenance_mismatch:cell_binding');
  const scenario = c!.scenarios.find((s) => s.scenarioId === facts.scenarioId);
  if (scenario === undefined) rules.push('provenance_mismatch:scenario');
  else if (!Number.isSafeInteger(facts.trialNumber) || facts.trialNumber < 1 || facts.trialNumber > (scenario.trials[cell] ?? 0)) rules.push('provenance_mismatch:trial');
  const after = cell === 'R1' || cell === 'P1';
  const wantVersion = after ? binding.changeSet.afterVersion : binding.changeSet.beforeVersion;
  if (facts.placedDependency.name !== binding.changeSet.targetDependency.name || facts.placedDependency.version !== wantVersion) rules.push('provenance_mismatch:placed_dependency');
  if (after !== (facts.changeApplication !== undefined)) rules.push('provenance_mismatch:change_application');
  if (rules.length > 0) return refuse(rules);

  const observations = c!.observables.map((o) => {
    const x = extractObservation(o.extractorId, o.observableId, facts.output);
    return x.extractionStatus === 'ok'
      ? { observableId: o.observableId, extractionStatus: 'ok', provenanceAssurance: 'claim', value: x.value }
      : { observableId: o.observableId, extractionStatus: x.extractionStatus, provenanceAssurance: 'claim' };
  });
  const engagement = c!.engagementObservations.map((e) => engagementRecordForStage2A(e.engagementId, undefined));
  const record: Record<string, unknown> = {
    artifactType: 'RunRecord',
    schemaVersion: '1',
    digest: `sha256:${'0'.repeat(64)}`,
    runId: facts.runId,
    cell,
    trialNumber: facts.trialNumber,
    scenarioId: facts.scenarioId,
    contractDigest: binding.contractDigest,
    changeSetDigest: binding.changeSetDigest,
    runtimeProfileDigest: binding.runtimeProfileDigest,
    // The artifact that was actually placed, even if it is not the expected one (Task A S7 decides).
    environment: { targetDependencies: [{ name: facts.placedDependency.name, version: facts.placedDependency.version, artifactDigest: facts.placedDependency.targetArtifactDigest }] },
    initialState: { recreated: facts.freshVmConfirmed === true, recordRef: facts.initialStateRecordRef },
    executionStatus: facts.executionStatus,
    observations,
    engagement,
    evidenceClass: 'synthetic',
    producerId: binding.producerId,
    provenanceAssurance: 'claim',
  };
  if (phantom) record.candidateDigest = cellBinding.candidateDigest;
  else record.referenceSnapshotDigest = cellBinding.referenceSnapshotDigest;
  if (after) {
    record.changeApplicationEvidence = {
      beforeArtifactDigest: phantom ? cellBinding.candidateDigest : cellBinding.referenceSnapshotDigest,
      changeSetDigest: binding.changeSetDigest,
      afterArtifactDigest: binding.changeSet.afterArtifactDigest,
      mappingStatus: facts.changeApplication!.mappingStatus,
      result: facts.changeApplication!.result,
      producerId: binding.producerId,
      provenanceAssurance: 'claim',
    };
  }
  const digest = computeArtifactDigest(record);
  if (!digest.ok) return refuse(['record_not_digestible']);
  record.digest = digest.value;
  if (!validateRunRecord(record).ok) return refuse(['record_failed_task_a_validation']);
  return Object.freeze({ ok: true as const, record });
}
