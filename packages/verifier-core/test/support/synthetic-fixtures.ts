// Synthetic fixtures for Core-1 unit tests only (TA-REQ-31, design.md §3, §5.1).
// Every RunRecord here has evidenceClass "synthetic". The "runner_recorded" values stand for a
// hypothetical Runner output used to exercise validator branches. They are not Evidence produced by
// a real Runner, not measured Evidence, and not proof of Runner authenticity.
// Digest references to other artifacts are fixed labels hashed with node:crypto; they do not identify
// real artifacts. Each fixture's own digest is recomputed by seal().
import { createHash } from 'node:crypto';
import { REQUIRED_LIMITATION_STATEMENTS, type Cell } from '../../src/contracts/enums.ts';
import { computeArtifactDigest } from '../../src/digest/digest.ts';

export const FIXTURE_EVIDENCE_CLASS = 'synthetic' as const;

export function fakeDigest(label: string): string {
  return `sha256:${createHash('sha256').update(`phantom-repro-synthetic-fixture:${label}`, 'utf8').digest('hex')}`;
}

type Mutable = Record<string, unknown>;

// Sets the artifact's own digest to the recomputed envelope digest (own digest field excluded).
// Tests that change a fixture and still expect acceptance must call seal() again.
export function seal(artifact: Mutable): Mutable {
  const result = computeArtifactDigest(artifact);
  if (!result.ok) throw new Error(`fixture_not_digestible: ${JSON.stringify(result.issues)}`);
  artifact.digest = result.value;
  return artifact;
}

export function syntheticReproContract(): Mutable {
  return seal({
    artifactType: 'ReproContract',
    schemaVersion: '1',
    digest: fakeDigest('contract-self'),
    contractId: 'contract-synthetic-1',
    contractVersion: '1.0.0',
    mode: { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A3', 'A4'], notApplicableAxes: [] },
    scenarios: [
      { scenarioId: 'scenario-main', trials: { R0: 3, R1: 3, P0: 3, P1: 3 } },
      { scenarioId: 'scenario-neutral', trials: { R0: 3, R1: 3, P0: 3, P1: 3 } },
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
      {
        observableId: 'obs-category',
        observableType: 'categorical',
        required: true,
        isExceptionMessage: false,
        correspondence: {
          relation: 'ENUM_EQUIVALENCE',
          classes: [
            { classId: 'class-ok', members: ['ok', 'OK'] },
            { classId: 'class-error', members: ['error'] },
          ],
        },
        delta: {
          policy: 'EQUIVALENCE_CLASS_CHANGE',
          classes: [
            { classId: 'delta-ok', members: ['ok'] },
            { classId: 'delta-other', members: ['OK', 'error'] },
          ],
        },
        domain: { kind: 'string' },
        extractorId: 'extractor-category',
        disclosure: 'private',
      },
      {
        observableId: 'obs-shape',
        observableType: 'structural',
        required: false,
        isExceptionMessage: false,
        correspondence: { relation: 'STRUCTURAL' },
        delta: { policy: 'STRUCTURAL_CHANGE' },
        domain: { kind: 'any_json' },
        extractorId: 'extractor-shape',
        disclosure: 'safe',
      },
    ],
    normalizationRules: [],
    controls: [
      { controlId: 'control-counterfactual', kind: 'counterfactual', scenarioId: 'scenario-main', evaluationPairs: ['BEFORE'] },
      { controlId: 'control-neutral', kind: 'neutral', scenarioId: 'scenario-neutral', evaluationPairs: ['BEFORE', 'AFTER'] },
    ],
    engagementObservations: [{ engagementId: 'engagement-target', required: true, methodId: 'method-synthetic' }],
    targetDependencies: [{ name: 'synthetic-lib', version: '1.0.0', artifactDigest: fakeDigest('dep-before') }],
    limitations: ['合成fixture。実測ではない。'],
    approvalRef: 'approval-contract-1',
  });
}

function changeApplicationEvidence(before: string): Mutable {
  return {
    beforeArtifactDigest: before,
    changeSetDigest: fakeDigest('changeset'),
    afterArtifactDigest: fakeDigest('dep-after'),
    mappingStatus: 'SUPPORTED',
    result: 'applied',
    producerId: 'runner-synthetic',
    provenanceAssurance: 'runner_recorded',
  };
}

export function syntheticRunRecord(cell: Cell): Mutable {
  const record: Mutable = {
    artifactType: 'RunRecord',
    schemaVersion: '1',
    digest: fakeDigest(`run-${cell}-self`),
    runId: `run-${cell}-1`,
    cell,
    trialNumber: 1,
    scenarioId: 'scenario-main',
    contractDigest: fakeDigest('contract'),
    changeSetDigest: fakeDigest('changeset'),
    runtimeProfileDigest: fakeDigest('runtime-profile'),
    environment: { targetDependencies: [{ name: 'synthetic-lib', version: '1.0.0', artifactDigest: fakeDigest('dep-before') }] },
    initialState: { recreated: true, recordRef: `init-${cell}-1` },
    executionStatus: 'completed',
    observations: [
      { observableId: 'obs-threw', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: true },
      { observableId: 'obs-count', extractionStatus: 'missing', provenanceAssurance: 'runner_recorded' },
    ],
    engagement: [{ engagementId: 'engagement-target', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: true }],
    evidenceClass: FIXTURE_EVIDENCE_CLASS,
    producerId: 'runner-synthetic',
    provenanceAssurance: 'runner_recorded',
  };
  if (cell === 'R0' || cell === 'R1') record.referenceSnapshotDigest = fakeDigest('reference-snapshot');
  if (cell === 'P0' || cell === 'P1') record.candidateDigest = fakeDigest('candidate');
  if (cell === 'R1') record.changeApplicationEvidence = changeApplicationEvidence(fakeDigest('reference-snapshot'));
  if (cell === 'P1') record.changeApplicationEvidence = changeApplicationEvidence(fakeDigest('candidate'));
  return seal(record);
}

export function syntheticProjectRequest(): Mutable {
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

export function syntheticRuntimeProfile(): Mutable {
  return seal({
    artifactType: 'RuntimeProfile',
    schemaVersion: '1',
    digest: fakeDigest('runtime-self'),
    profileId: 'node-local-process-v1',
    profileVersion: '1.0.0',
    os: 'synthetic-os',
    cpu: 'synthetic-cpu',
    runtime: { kind: 'node', version: '22.18.0' },
    supportedFeatures: ['esm'],
    dependencyAcquisition: 'lockfile-only',
    isolationDeclaration: 'not-isolated-synthetic',
    supportStatus: 'unverified',
    capabilities: { engagementObservation: { available: false }, changeApplicationEvidence: false },
    minimumTrials: 3,
    measuredPassEnabled: false,
  });
}

export function syntheticChangeSet(): Mutable {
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

export function syntheticCandidate(): Mutable {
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

export function syntheticVerificationReport(): Mutable {
  return seal({
    artifactType: 'VerificationReport',
    schemaVersion: '1',
    digest: fakeDigest('report-self'),
    boundDigests: {
      contractDigest: fakeDigest('contract'),
      changeSetDigest: fakeDigest('changeset'),
      runtimeProfileDigest: fakeDigest('runtime-profile'),
      referenceSnapshotDigest: fakeDigest('reference-snapshot'),
      candidateDigest: fakeDigest('candidate'),
      runRecordDigests: [fakeDigest('run-R0')],
      approvalDigests: [fakeDigest('approval')],
    },
    verifier: { verifierId: 'verifier-core', verifierVersion: '0.5.0', policyDigest: fakeDigest('policy') },
    axes: [
      { axis: 'A1', verdict: 'UNVERIFIED', reasonCode: 'evidence_incomplete', stage: 'S6', evidenceRefs: [{ runId: 'run-R0-1', trialNumber: 1 }] },
      { axis: 'A4', verdict: 'UNVERIFIED', reasonCode: 'unsupported_runtime', detail: 'engagement_observation_unavailable', stage: 'S5', evidenceRefs: [] },
    ],
    comparisons: [{ scenarioId: 'scenario-main', observableId: 'obs-threw', relation: 'EXACT', result: 'not_compared' }],
    overallVerdict: 'UNVERIFIED',
    evidenceClass: FIXTURE_EVIDENCE_CLASS,
    candidateOrigin: 'fixture',
    independence: 'self_run_private',
    unverifiedScope: ['契約外の入力'],
    limitations: [...REQUIRED_LIMITATION_STATEMENTS],
  });
}

export function syntheticShareManifest(): Mutable {
  return seal({
    artifactType: 'ShareManifest',
    schemaVersion: '1',
    digest: fakeDigest('manifest-self'),
    files: [{ path: 'phantom/src/index.js', digest: fakeDigest('shared-file') }],
    dependencies: [{ name: 'synthetic-lib', version: '1.0.0', license: 'Apache-2.0' }],
    publicVerificationSummaryDigest: fakeDigest('public-summary'),
    disclosureCheck: { status: 'review_required' },
    constraints: [],
  });
}

export function syntheticApprovalRecord(): Mutable {
  return seal({
    artifactType: 'ApprovalRecord',
    schemaVersion: '1',
    digest: fakeDigest('approval-self'),
    approvalId: 'approval-contract-1',
    kind: 'contract_approval',
    targetDigest: fakeDigest('contract'),
    contractVersion: '1.0.0',
    checkVersion: 'approval-check/v1',
    verifierVersion: '0.5.0',
    userAction: { actionId: 'user-action-1', kind: 'explicit_user_action' },
  });
}

export function syntheticPublicVerificationSummary(): Mutable {
  return seal({
    artifactType: 'PublicVerificationSummary',
    schemaVersion: '1',
    digest: fakeDigest('public-summary-self'),
    axes: [{ axis: 'A1', verdict: 'UNVERIFIED', reasonCode: 'evidence_incomplete' }],
    overallVerdict: 'UNVERIFIED',
    evidenceClass: FIXTURE_EVIDENCE_CLASS,
    candidateOrigin: 'fixture',
    independence: 'self_run_private',
    limitations: [...REQUIRED_LIMITATION_STATEMENTS],
    unverifiedScope: ['契約外の入力'],
    sharedArtifactDigests: [{ name: 'phantom/src/index.js', digest: fakeDigest('shared-file') }],
    verifierVersion: '0.5.0',
  });
}
