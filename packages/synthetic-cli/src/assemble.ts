// Synthetic four-cell assembly: expands the bundled fixture into the R0 / R1 / P0 / P1 RunRecords of every
// scenario and trial, binds them by digest to the contract, ChangeSet, RuntimeProfile, reference snapshot
// and Candidate (design.md §5.3 of Task A), and checks every artifact with the Task A validators.
//
// What this does NOT do: it runs no candidate or target code, observes nothing and records nothing. Every
// observation, engagement, provenance and execution value is copied from the fixture unchanged. The only
// values computed here are digests, the run identifiers and the binding fields required by Task A.
import {
  CELLS,
  TRUSTED_VERIFIER_IDENTITY,
  activeVerifierPolicyDigest,
  computeArtifactDigest,
  validateApprovalRecord,
  validateCandidate,
  validateChangeSet,
  validateProjectRequest,
  validateReproContract,
  validateRunRecord,
  validateRuntimeProfile,
  type ValidationResult,
} from '../../verifier-core/src/index.ts';
import type { Fixture, FixtureRun, JsonObject } from './cases.ts';

export interface AssembledInput {
  readonly projectRequest: JsonObject;
  readonly contract: JsonObject;
  readonly changeSet: JsonObject;
  readonly runtimeProfile: JsonObject;
  readonly candidate: JsonObject;
  readonly referenceSnapshotDigest: string;
  readonly runRecords: JsonObject[];
  readonly approvals: JsonObject[];
  readonly verifierContext: { readonly verifierId: string; readonly verifierVersion: string; readonly policyDigest: string };
}

export class AssemblyError extends Error {
  readonly issues: readonly string[];
  constructor(message: string, issues: readonly string[] = []) {
    super(message);
    this.issues = issues;
  }
}

// A producer identity that names a Runner would read as Runner evidence. Fixture producers must not.
const RUNNER_LIKE_PRODUCER = /runner/i;
// Fields a fixture run entry may contain. Anything else is refused rather than copied into a RunRecord.
const RUN_FIELDS: ReadonlySet<string> = new Set([
  'scenarioId', 'cell', 'trials', 'environment', 'initialState', 'executionStatus', 'observations', 'engagement',
  'changeApplication', 'targetSubstitution', 'evidenceClass', 'producerId', 'provenanceAssurance',
]);

// Sets the artifact's own digest to the recomputed digest (own digest field excluded).
export function seal(artifact: JsonObject): JsonObject {
  const draft = { ...artifact, digest: `sha256:${'0'.repeat(64)}` };
  const result = computeArtifactDigest(draft);
  if (!result.ok) throw new AssemblyError('artifact_not_digestible');
  draft.digest = result.value;
  return draft;
}

function check(name: string, result: ValidationResult<unknown>): void {
  if (!result.ok) throw new AssemblyError(`artifact_invalid:${name}`, result.issues.map((i) => `${name}${i.path} ${i.rule}`));
}

function runRecord(bound: Omit<AssembledInput, 'runRecords' | 'verifierContext'>, run: FixtureRun, trial: number): JsonObject {
  for (const key of Object.keys(run)) if (!RUN_FIELDS.has(key)) throw new AssemblyError(`fixture_run_field_not_allowed:${key}`);
  if (!(CELLS as readonly string[]).includes(run.cell)) throw new AssemblyError('fixture_run_cell_invalid');
  // The demo never produces measured evidence (denied: synthetic_evidence_promotion_to_measured).
  if (run.evidenceClass !== 'synthetic') throw new AssemblyError('fixture_run_not_synthetic');
  if (typeof run.producerId !== 'string' || RUNNER_LIKE_PRODUCER.test(run.producerId)) throw new AssemblyError('fixture_producer_names_a_runner');
  const reference = run.cell === 'R0' || run.cell === 'R1';
  const after = run.cell === 'R1' || run.cell === 'P1';
  const runId = `run-${run.scenarioId}-${run.cell}-${trial}`;
  const initialState = run.initialState as JsonObject | undefined;
  const record: JsonObject = {
    artifactType: 'RunRecord',
    schemaVersion: '1',
    digest: `sha256:${'0'.repeat(64)}`,
    runId,
    cell: run.cell,
    trialNumber: trial,
    scenarioId: run.scenarioId,
    contractDigest: bound.contract.digest,
    changeSetDigest: bound.changeSet.digest,
    runtimeProfileDigest: bound.runtimeProfile.digest,
    environment: structuredClone(run.environment),
    initialState: { recreated: initialState?.recreated, recordRef: `fixture-initial-state-${runId}` },
    executionStatus: run.executionStatus,
    observations: structuredClone(run.observations),
    engagement: structuredClone(run.engagement),
    evidenceClass: run.evidenceClass,
    producerId: run.producerId,
    provenanceAssurance: run.provenanceAssurance,
  };
  if (run.targetSubstitution !== undefined) record.targetSubstitution = structuredClone(run.targetSubstitution);
  if (reference) record.referenceSnapshotDigest = bound.referenceSnapshotDigest;
  else record.candidateDigest = bound.candidate.digest;
  if (after) {
    const application = run.changeApplication as JsonObject | undefined;
    if (application === undefined) throw new AssemblyError('fixture_change_application_missing');
    if (typeof application.producerId !== 'string' || RUNNER_LIKE_PRODUCER.test(application.producerId))
      throw new AssemblyError('fixture_producer_names_a_runner');
    record.changeApplicationEvidence = {
      beforeArtifactDigest: reference ? bound.referenceSnapshotDigest : bound.candidate.digest,
      changeSetDigest: bound.changeSet.digest,
      afterArtifactDigest: bound.changeSet.afterArtifactDigest,
      mappingStatus: application.mappingStatus,
      result: application.result,
      producerId: application.producerId,
      provenanceAssurance: application.provenanceAssurance,
    };
  } else if (run.changeApplication !== undefined) throw new AssemblyError('fixture_change_application_not_allowed');
  return seal(record);
}

// Builds the VerificationInput. Throws AssemblyError if any artifact is not valid for Task A; in that case no
// Evidence Bundle is written.
export function assemble(fixture: Fixture): AssembledInput {
  const contract = seal(fixture.contract);
  const changeSet = seal(fixture.changeSet);
  const runtimeProfile = seal(fixture.runtimeProfile);
  const candidate = seal(fixture.candidate);
  const projectRequest = seal(fixture.projectRequest);
  // The fixture's contract approval is bound to the contract it names (a fixture state, not a human approval).
  const approvals = fixture.approvals.map((approval) =>
    seal({ ...approval, ...(approval.kind === 'contract_approval' ? { targetDigest: contract.digest } : {}) }),
  );
  const referenceSnapshotDigest = fixture.referenceSnapshotDigest;
  const bound = { projectRequest, contract, changeSet, runtimeProfile, candidate, referenceSnapshotDigest, approvals };

  check('projectRequest', validateProjectRequest(projectRequest));
  check('contract', validateReproContract(contract));
  check('changeSet', validateChangeSet(changeSet));
  check('runtimeProfile', validateRuntimeProfile(runtimeProfile));
  check('candidate', validateCandidate(candidate));
  approvals.forEach((approval, i) => check(`approvals/${i}`, validateApprovalRecord(approval)));

  const runRecords: JsonObject[] = [];
  for (const run of fixture.runs) for (const trial of run.trials) runRecords.push(runRecord(bound, run, trial));
  runRecords.sort((a, b) => (String(a.runId) < String(b.runId) ? -1 : String(a.runId) > String(b.runId) ? 1 : 0));
  const ids = new Set(runRecords.map((r) => r.runId));
  if (ids.size !== runRecords.length) throw new AssemblyError('fixture_run_duplicated');
  runRecords.forEach((record) => check(`runRecords/${String(record.runId)}`, validateRunRecord(record)));

  return Object.freeze({
    ...bound,
    runRecords,
    verifierContext: Object.freeze({
      verifierId: TRUSTED_VERIFIER_IDENTITY.verifierId,
      verifierVersion: TRUSTED_VERIFIER_IDENTITY.verifierVersion,
      policyDigest: activeVerifierPolicyDigest(),
    }),
  });
}
