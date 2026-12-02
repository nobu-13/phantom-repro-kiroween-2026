// Synthetic VerificationInput for Gate Layer tests (Core-2 Stage 1).
// All values are invented. "runner_recorded" and "supported" are fixture states standing for a
// hypothetical Runner / RuntimeProfile; they are not real Runner evidence or measured results.
import { CELLS, type Cell } from '../../src/contracts/enums.ts';
import { TRUSTED_VERIFIER_IDENTITY, activeVerifierPolicyDigest } from '../../src/policy/verifier-policy.ts';
import type { GateLayerResult, GateResult, GateStage } from '../../src/gates/types.ts';
import {
  fakeDigest,
  seal,
  syntheticApprovalRecord,
  syntheticCandidate,
  syntheticChangeSet,
  syntheticProjectRequest,
  syntheticReproContract,
  syntheticRuntimeProfile,
} from './synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;

export interface GateInput extends Mutable {
  projectRequest: Mutable;
  contract: Mutable;
  changeSet: Mutable;
  runtimeProfile: Mutable;
  candidate: Mutable;
  referenceSnapshotDigest: string;
  runRecords: Mutable[];
  approvals: Mutable[];
  verifierContext: Mutable;
}

export const REFERENCE_SNAPSHOT = fakeDigest('reference-snapshot');

export function gateRunRecord(input: Pick<GateInput, 'contract' | 'changeSet' | 'runtimeProfile' | 'candidate'>, cell: Cell, scenarioId: string, trial: number): Mutable {
  const after = cell === 'R1' || cell === 'P1';
  const changeSet = input.changeSet;
  const record: Mutable = {
    artifactType: 'RunRecord',
    schemaVersion: '1',
    digest: fakeDigest('placeholder'),
    runId: `run-${scenarioId}-${cell}-${trial}`,
    cell,
    trialNumber: trial,
    scenarioId,
    contractDigest: input.contract.digest,
    changeSetDigest: changeSet.digest,
    runtimeProfileDigest: input.runtimeProfile.digest,
    environment: {
      targetDependencies: [
        {
          name: 'synthetic-lib',
          version: after ? '1.1.0' : '1.0.0',
          artifactDigest: after ? changeSet.afterArtifactDigest : changeSet.beforeArtifactDigest,
        },
      ],
    },
    initialState: { recreated: true, recordRef: `init-${scenarioId}-${cell}-${trial}` },
    executionStatus: 'completed',
    observations: [
      { observableId: 'obs-threw', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: true },
      { observableId: 'obs-count', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: 7 },
      { observableId: 'obs-category', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: 'ok' },
    ],
    engagement: [{ engagementId: 'engagement-target', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: true }],
    evidenceClass: 'synthetic',
    producerId: 'runner-synthetic',
    provenanceAssurance: 'runner_recorded',
  };
  if (cell === 'R0' || cell === 'R1') record.referenceSnapshotDigest = REFERENCE_SNAPSHOT;
  else record.candidateDigest = input.candidate.digest;
  if (after)
    record.changeApplicationEvidence = {
      beforeArtifactDigest: cell === 'R1' ? REFERENCE_SNAPSHOT : input.candidate.digest,
      changeSetDigest: changeSet.digest,
      afterArtifactDigest: changeSet.afterArtifactDigest,
      mappingStatus: 'SUPPORTED',
      result: 'applied',
      producerId: 'runner-synthetic',
      provenanceAssurance: 'runner_recorded',
    };
  return seal(record);
}

// Every gate is CLEAR for this input (A1–A4 required, so requiredCells = all four cells).
export function syntheticGateInput(): GateInput {
  const contract = syntheticReproContract();
  const changeSet = syntheticChangeSet();
  const runtimeProfile = seal({
    ...syntheticRuntimeProfile(),
    supportStatus: 'supported',
    capabilities: { engagementObservation: { available: true, methodId: 'method-synthetic' }, changeApplicationEvidence: true },
  });
  const candidate = syntheticCandidate();
  const base = { contract, changeSet, runtimeProfile, candidate };
  const runRecords: Mutable[] = [];
  for (const scenarioId of ['scenario-main', 'scenario-neutral'])
    for (const cell of CELLS) for (const trial of [1, 2, 3]) runRecords.push(gateRunRecord(base, cell, scenarioId, trial));
  return {
    projectRequest: syntheticProjectRequest(),
    ...base,
    referenceSnapshotDigest: REFERENCE_SNAPSHOT,
    runRecords,
    approvals: [seal({ ...syntheticApprovalRecord(), targetDigest: contract.digest })],
    verifierContext: { ...TRUSTED_VERIFIER_IDENTITY, policyDigest: activeVerifierPolicyDigest() },
  };
}

export function gate(result: GateLayerResult, stage: GateStage): GateResult {
  const found = result.gates.find((g) => g.stage === stage);
  if (found === undefined) throw new Error(`gate ${stage} missing`);
  return found;
}

export function rules(result: GateResult): string[] {
  return result.findings.flatMap((f) => f.evidenceReferences.map((r) => r.rule ?? ''));
}

export function reasons(result: GateResult): string[] {
  return result.findings.map((f) => (f.detail === undefined ? f.reasonCode : `${f.reasonCode}/${f.detail}`));
}

// Re-seal one run record after editing it.
export function editRun(input: GateInput, predicate: (r: Mutable) => boolean, edit: (r: Mutable) => void): void {
  input.runRecords = input.runRecords.map((record) => {
    if (!predicate(record)) return record;
    const copy = structuredClone(record);
    edit(copy);
    return seal(copy);
  });
}

export const isRun = (cell: Cell, scenarioId = 'scenario-main', trial?: number) => (r: Mutable): boolean =>
  r.cell === cell && r.scenarioId === scenarioId && (trial === undefined || r.trialNumber === trial);
