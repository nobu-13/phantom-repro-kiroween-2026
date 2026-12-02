// UI TEST DATA (synthetic): a hand-written BundleView for renderer and mapping tests. It is not produced by the
// Verifier and is never mixed with bundle evidence; main-process tests use real CLI bundles instead.
import type { BundleView, CellId } from '../../src/shared/bundle-view.ts';

const D = (n: number) => `sha256:${n.toString(16).padStart(64, '0')}`;
const CELLS: readonly CellId[] = ['R0', 'R1', 'P0', 'P1'];

export function makeView(overrides: Partial<BundleView> = {}): BundleView {
  const scenarios = ['scenario-a', 'scenario-b'];
  const trials = scenarios.flatMap((scenarioId) => CELLS.map((cell) => ({ scenarioId, cell, planned: 3, recorded: 3 })));
  return {
    sessionId: 'bundle-00000000000000000000000000000001',
    directoryName: 'ui-test-bundle',
    loadedAtIso: '2026-11-07T00:00:00.000Z',
    bundleFormat: 'phantom-repro-synthetic-bundle/v1',
    labels: { synthetic: 'SYNTHETIC', realOs: 'NOT REAL_OS VERIFIED', runnerIntegration: 'NOT_INTEGRATED' },
    evidenceClass: 'synthetic',
    independence: 'self_run_private',
    candidateOrigin: 'fixture',
    candidateId: 'candidate-ui-test',
    generatorId: 'fixture-author-human',
    producer: { cliId: 'phantom-repro-synthetic-cli', cliVersion: '0.1.0' },
    caseId: 'ui-test-case',
    variant: null,
    verifier: { verifierId: 'phantom-repro-verifier-core', verifierVersion: '0.5.0', policyDigest: D(1) },
    overallVerdict: 'PASS',
    reportDigest: D(2),
    manifestSha256: D(3),
    axes: ['A1', 'A2', 'A3', 'A4'].map((axis) => ({ axis, verdict: 'PASS' as const, reasonCode: null, detail: null, stage: 'S8', evidenceRefCount: 2, evidenceRefs: [{ runId: `run-a-P0-1`, trialNumber: 1, observableId: 'obs-x' }, { runId: `run-a-R0-1`, trialNumber: 1, observableId: 'obs-x' }] })),
    comparisons: [{ scenarioId: 'scenario-a', observableId: 'obs-x', relation: 'EXACT', result: 'match', deltaVocabulary: 'UNCHANGED' }],
    contract: { contractId: 'contract-ui', contractVersion: '1.0.0', entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A3', 'A4'], scenarioIds: scenarios, observables: [{ observableId: 'obs-x', observableType: 'presence', relation: 'EXACT', required: true }] },
    changeSet: { changeSetId: 'cs-ui', targetDependency: 'ui-dep', beforeVersion: '1.0.0', afterVersion: '1.1.0', applicationScope: ['node_modules/ui-dep'], derivationRule: 'apply_same_change_set_to_p0' },
    runtimeProfile: { profileId: 'p', os: 'synthetic-os', cpu: 'synthetic-cpu', runtime: 'node 22.18.0', isolationDeclaration: 'not-isolated-synthetic', supportStatus: 'supported', measuredPassEnabled: false, minimumTrials: 3 },
    trials,
    plannedTrialsTotal: 24,
    recordedTrialsTotal: 24,
    records: { total: 24, byExecutionStatus: { completed: 24 }, byProvenance: { runner_recorded: 24 }, observationsTotal: 24, observationsNotOk: 0, producerIds: ['fixture-ui'] },
    runRecords: [{ runId: 'run-a-R0-1', cell: 'R0', scenarioId: 'scenario-a', trialNumber: 1, declaredExecutionStatus: 'completed', provenanceAssurance: 'runner_recorded', observations: [{ observableId: 'obs-x', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: 'true' }], digest: D(4) }],
    files: [
      { name: 'manifest.json', bytes: 3100, sha256: '3'.repeat(64), role: 'manifest' },
      { name: 'verification-input.json', bytes: 12400, sha256: '4'.repeat(64), role: 'input' },
      { name: 'verification-report.json', bytes: 9000, sha256: '5'.repeat(64), role: 'report' },
    ],
    artifactDigests: [{ name: 'contract', digest: D(5) }],
    integrityChecks: [{ id: 'sha256', label: 'SHA-256 match', status: 'checked' }],
    limitations: ['Limitation text.'],
    unverifiedScope: ['Unverified scope text.'],
    notices: ['SYNTHETIC notice.'],
    ...overrides,
  };
}
