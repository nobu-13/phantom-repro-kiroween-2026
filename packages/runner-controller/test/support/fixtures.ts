// Synthetic fixtures for the B2-P1a tests. Every value is invented for testing. None of them is a Human
// Policy value, a measured value or a product default. Task A artifacts are built and sealed through
// Task A's public API only (computeArtifactDigest); evidenceClass is always "synthetic".
import { createHash } from 'node:crypto';
import {
  CELLS,
  TRUSTED_VERIFIER_IDENTITY,
  activeVerifierPolicyDigest,
  computeArtifactDigest,
  type Cell,
} from '@phantom-repro/verifier-core';
import { RUNNER_ENGAGEMENT_METHOD_ID } from '../../src/method-consistency.ts';

export type Mutable = Record<string, unknown>;

export function fakeDigest(label: string): string {
  return `sha256:${createHash('sha256').update(`phantom-repro-b2p1a-synthetic:${label}`, 'utf8').digest('hex')}`;
}

export function seal(artifact: Mutable): Mutable {
  const result = computeArtifactDigest(artifact);
  if (!result.ok) throw new Error('fixture_not_digestible');
  artifact.digest = result.value;
  return artifact;
}

// Synthetic Runner Policy. trialBound = 180000 + 10000 + 5000 + 1000 + 2000 + 7000 = 205000 ms.
export function syntheticPolicy(): Mutable {
  return {
    policyVersion: 'runner-policy/v1',
    trialModel: 'FRESH_VM_PER_TRIAL',
    vmParallelism: 1,
    time: {
      trialWallMs: 5000,
      trialWallUserRangeMinMs: 1000,
      trialWallUserRangeMaxMs: 5000,
      trialWallHardMaxMs: 5000,
      graceMs: 1000,
      killReapBoundMs: 2000,
      reapBoundMs: 7000,
      runBudgetMs: 7_200_000,
      runningCheckIntervalMs: 1000,
      suspendSkewThresholdMs: 5000,
    },
    allowances: {
      unitSetupAllowanceMs: 10_000,
      vmOverheadAllowanceMs: 180_000,
      preflightAllowanceMs: 30_000,
      materializationAllowanceMs: 600_000,
      finalCleanupAllowanceMs: 60_000,
    },
    resources: { tmpfsLayout: 'SINGLE_TMPFS_BIND_MOUNTS', memoryMaxMiB: 256, diskLimitMiB: 64, workingMemoryMiB: 96 },
  };
}

export const SYNTHETIC_TRIAL_BOUND_MS = 205_000;

export function policyWith(edit: (p: Mutable & { time: Mutable; allowances: Mutable; resources: Mutable }) => void): Mutable {
  const p = syntheticPolicy() as Mutable & { time: Mutable; allowances: Mutable; resources: Mutable };
  edit(p);
  return p;
}

export function syntheticRuntimeProfile(engagement: Mutable = { available: true, methodId: RUNNER_ENGAGEMENT_METHOD_ID }): Mutable {
  return seal({
    artifactType: 'RuntimeProfile',
    schemaVersion: '1',
    digest: fakeDigest('runtime-self'),
    profileId: 'node-local-process-v1',
    profileVersion: '1.0.0',
    os: 'synthetic-os',
    cpu: 'synthetic-cpu',
    runtime: { kind: 'node', version: '26.13.0' },
    supportedFeatures: ['esm'],
    dependencyAcquisition: 'lockfile-only',
    isolationDeclaration: 'not-isolated-synthetic',
    supportStatus: 'supported',
    capabilities: { engagementObservation: engagement, changeApplicationEvidence: true },
    minimumTrials: 3,
    measuredPassEnabled: false,
  });
}

export function syntheticReproContract(
  engagementObservations: Mutable[] = [{ engagementId: 'engagement-target', required: true, methodId: RUNNER_ENGAGEMENT_METHOD_ID }],
  trials: Mutable = { R0: 3, R1: 3, P0: 3, P1: 3 },
): Mutable {
  return seal({
    artifactType: 'ReproContract',
    schemaVersion: '1',
    digest: fakeDigest('contract-self'),
    contractId: 'contract-synthetic-1',
    contractVersion: '1.0.0',
    mode: { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A3', 'A4'], notApplicableAxes: [] },
    scenarios: [
      { scenarioId: 'scenario-main', trials: { ...trials } },
      { scenarioId: 'scenario-neutral', trials: { ...trials } },
    ],
    observables: [
      {
        observableId: 'obs-threw',
        observableType: 'presence',
        required: true,
        isExceptionMessage: false,
        correspondence: { relation: 'EXACT' },
        delta: { policy: 'EXACT_CHANGE' },
        domain: { kind: 'boolean' },
        extractorId: 'extractor-exception-presence',
        disclosure: 'safe',
      },
      {
        observableId: 'obs-count',
        observableType: 'numeric',
        required: true,
        isExceptionMessage: false,
        correspondence: { relation: 'NUMERIC_TOLERANCE', absTol: 10 },
        delta: { policy: 'NUMERIC_DELTA_TOLERANCE', deltaAbsTol: 0 },
        domain: { kind: 'safe_integer', min: 0, max: 1000 },
        extractorId: 'extractor-count',
        disclosure: 'safe',
      },
    ],
    normalizationRules: [],
    controls: [
      { controlId: 'control-counterfactual', kind: 'counterfactual', scenarioId: 'scenario-main', evaluationPairs: ['BEFORE'] },
      { controlId: 'control-neutral', kind: 'neutral', scenarioId: 'scenario-neutral', evaluationPairs: ['BEFORE', 'AFTER'] },
    ],
    engagementObservations,
    targetDependencies: [{ name: 'synthetic-lib', version: '1.0.0', artifactDigest: fakeDigest('dep-before') }],
    limitations: ['合成fixture。実測ではない。'],
    approvalRef: 'approval-contract-1',
  });
}

// --- Task A Gate Layer input (synthetic, B2P-ACC-09 / 35 integration) -----------------------------
export const REFERENCE_SNAPSHOT = fakeDigest('reference-snapshot');
export const SCENARIOS = ['scenario-main', 'scenario-neutral'] as const;
export const TRIALS = [1, 2, 3] as const;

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

function syntheticChangeSet(): Mutable {
  return seal({
    artifactType: 'ChangeSet',
    schemaVersion: '1',
    digest: fakeDigest('changeset-self'),
    changeSetId: 'changeset-1',
    targetDependency: { name: 'synthetic-lib' },
    beforeVersion: '1.0.0',
    beforeArtifactDigest: fakeDigest('dep-before'),
    afterVersion: '1.1.0',
    afterArtifactDigest: fakeDigest('dep-after'),
    applicationScope: ['node_modules/synthetic-lib'],
    derivationRule: 'apply_same_change_set_to_p0',
  });
}

function syntheticCandidate(): Mutable {
  return seal({
    artifactType: 'Candidate',
    schemaVersion: '1',
    digest: fakeDigest('candidate-self'),
    candidateId: 'candidate-1',
    files: [{ path: 'src/index.js', digest: fakeDigest('candidate-file') }],
    transformationRecord: ['合成fixtureの変換記録'],
    remainingConstraints: [],
    candidateOrigin: 'fixture',
    generatorId: 'fixture-author',
    sourceInputSnapshotDigest: fakeDigest('input-snapshot'),
  });
}

function syntheticProjectRequest(): Mutable {
  return seal({
    artifactType: 'ProjectRequest',
    schemaVersion: '1',
    digest: fakeDigest('request-self'),
    requestId: 'request-1',
    entry: 'change_comparison',
    usage: 'local_only',
    allowedInputRefs: ['input-1'],
    runtimeProfileId: 'node-local-process-v1',
    inputSnapshotDigest: fakeDigest('input-snapshot'),
  });
}

export function gateRunRecord(input: Pick<GateInput, 'contract' | 'changeSet' | 'runtimeProfile' | 'candidate'>, cell: Cell, scenarioId: string, trial: number, executionStatus = 'completed'): Mutable {
  const after = cell === 'R1' || cell === 'P1';
  const { changeSet } = input;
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
        { name: 'synthetic-lib', version: after ? '1.1.0' : '1.0.0', artifactDigest: after ? changeSet.afterArtifactDigest : changeSet.beforeArtifactDigest },
      ],
    },
    initialState: { recreated: true, recordRef: `init-${scenarioId}-${cell}-${trial}` },
    executionStatus,
    observations: [
      { observableId: 'obs-threw', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: true },
      { observableId: 'obs-count', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: 7 },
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

// A complete synthetic Gate Layer input. runRecordFor decides, per trial, which RunRecord exists
// (undefined = no RunRecord was created for that trial).
export function syntheticGateInput(
  runRecordFor: (base: Pick<GateInput, 'contract' | 'changeSet' | 'runtimeProfile' | 'candidate'>, cell: Cell, scenarioId: string, trial: number) => Mutable | undefined = (base, cell, s, t) =>
    gateRunRecord(base, cell, s, t),
): GateInput {
  const contract = syntheticReproContract();
  const base = { contract, changeSet: syntheticChangeSet(), runtimeProfile: syntheticRuntimeProfile(), candidate: syntheticCandidate() };
  const runRecords: Mutable[] = [];
  for (const scenarioId of SCENARIOS)
    for (const cell of CELLS)
      for (const trial of TRIALS) {
        const record = runRecordFor(base, cell, scenarioId, trial);
        if (record !== undefined) runRecords.push(record);
      }
  return {
    projectRequest: syntheticProjectRequest(),
    ...base,
    referenceSnapshotDigest: REFERENCE_SNAPSHOT,
    runRecords,
    approvals: [
      seal({
        artifactType: 'ApprovalRecord',
        schemaVersion: '1',
        digest: fakeDigest('approval-self'),
        approvalId: 'approval-contract-1',
        kind: 'contract_approval',
        targetDigest: contract.digest,
        contractVersion: '1.0.0',
        checkVersion: 'approval-check/v1',
        verifierVersion: '0.5.0',
        userAction: { actionId: 'user-action-1', kind: 'explicit_user_action' },
      }),
    ],
    verifierContext: { ...TRUSTED_VERIFIER_IDENTITY, policyDigest: activeVerifierPolicyDigest() },
  };
}
