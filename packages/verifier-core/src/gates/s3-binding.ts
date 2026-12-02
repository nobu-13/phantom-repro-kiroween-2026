// S3 Artifact binding (design.md §4.2 S3, §5.3; HD-G-04).
// Value checks of references between artifacts. Self-digest mismatches are S0 (artifact validity),
// never evidence_binding_mismatch.
import type { RunRecord } from '../contracts/artifacts.ts';
import { TRUSTED_APPROVAL_CHECK_VERSION, TRUSTED_VERIFIER_IDENTITY } from '../policy/verifier-policy.ts';
import { FindingCollector, isReferenceCell } from './common.ts';
import type { GateResult, VerificationInput } from './types.ts';

export function runS3(input: VerificationInput, collector: FindingCollector): GateResult {
  const { contract, changeSet, runtimeProfile, candidate, projectRequest } = input;
  const all = collector.requiredCells;

  const scenarioIds = new Set(contract.scenarios.map((scenario) => scenario.scenarioId));
  input.runRecords.forEach((record: RunRecord, index) => {
    const cells = [record.cell];
    // A schema-valid record whose scenario is not in the Contract has no semantic binding to it.
    if (!scenarioIds.has(record.scenarioId))
      collector.add({
        reasonCode: 'evidence_binding_mismatch',
        cells,
        references: [{ source: 'runRecords', index, runId: record.runId, locator: '/scenarioId', rule: 'unknown_scenario_reference' }],
      });
    const mismatch = (locator: string, rule: string): void =>
      collector.add({
        reasonCode: 'evidence_binding_mismatch',
        cells,
        references: [{ source: 'runRecords', index, runId: record.runId, locator, rule }],
      });
    // Common bindings (all cells).
    if (record.contractDigest !== contract.digest) mismatch('/contractDigest', 'contract_digest_mismatch');
    if (record.changeSetDigest !== changeSet.digest) mismatch('/changeSetDigest', 'change_set_digest_mismatch');
    if (record.runtimeProfileDigest !== runtimeProfile.digest) mismatch('/runtimeProfileDigest', 'runtime_profile_digest_mismatch');
    // Cell-specific bindings (TA-REQ-30). The shape was already checked in S0.
    if (isReferenceCell(record.cell)) {
      if ('referenceSnapshotDigest' in record && record.referenceSnapshotDigest !== input.referenceSnapshotDigest)
        mismatch('/referenceSnapshotDigest', 'reference_snapshot_digest_mismatch');
    } else if ('candidateDigest' in record && record.candidateDigest !== candidate.digest) {
      mismatch('/candidateDigest', 'candidate_digest_mismatch');
    }
  });

  // ProjectRequest refers to the RuntimeProfile by id.
  if (projectRequest.runtimeProfileId !== runtimeProfile.profileId)
    collector.add({
      reasonCode: 'evidence_binding_mismatch',
      cells: all,
      references: [{ source: 'projectRequest', locator: '/runtimeProfileId', rule: 'runtime_profile_id_mismatch' }],
    });

  // HD-G-04: the Candidate's source input snapshot vs the ProjectRequest's input snapshot.
  // referenceSnapshotDigest is only for R0/R1 bindings and is not compared here.
  if (candidate.sourceInputSnapshotDigest !== projectRequest.inputSnapshotDigest)
    collector.add({
      reasonCode: 'stale_input_snapshot',
      cells: all,
      references: [{ source: 'candidate', locator: '/sourceInputSnapshotDigest', rule: 'source_input_snapshot_mismatch' }],
    });

  // Contract approval: the approval named by contract.approvalRef must bind the current contract.
  const approvalIndex = input.approvals.findIndex((a) => a.kind === 'contract_approval' && a.approvalId === contract.approvalRef);
  if (approvalIndex < 0) {
    // Evidence that must exist is absent: incomplete, not a mismatch between two present artifacts.
    collector.add({
      reasonCode: 'evidence_incomplete',
      cells: all,
      references: [{ source: 'contract', locator: '/approvalRef', rule: 'referenced_approval_not_supplied' }],
    });
  } else {
    const approval = input.approvals[approvalIndex];
    const stale = (locator: string, rule: string): void =>
      collector.add({ reasonCode: 'approval_stale', cells: all, references: [{ source: 'approvals', index: approvalIndex, locator, rule }] });
    if (approval !== undefined) {
      if (approval.targetDigest !== contract.digest) stale('/targetDigest', 'approval_target_mismatch');
      if (approval.contractVersion !== contract.contractVersion) stale('/contractVersion', 'approval_contract_version_mismatch');
      if (approval.verifierVersion !== TRUSTED_VERIFIER_IDENTITY.verifierVersion)
        stale('/verifierVersion', 'approval_verifier_version_mismatch');
      // HD-F-01: checkVersion is required by the schema (S0); here only its value is compared.
      if (approval.checkVersion !== TRUSTED_APPROVAL_CHECK_VERSION) stale('/checkVersion', 'approval_check_version_mismatch');
    }
  }
  return collector.result([
    'ApprovalRecord.checkVersion is compared with TRUSTED_APPROVAL_CHECK_VERSION (HD-F-01).',
    'Share approvals are outside Task A and are not evaluated.',
  ]);
}
