// S7 Reference establishment and target artifact (design.md §4.2 S7, §4.3, §5.5; HD-G-06..08, HD-G-10).
// Implemented: reference availability, target artifact establishment against the ChangeSet,
// explicit reference engagement=false, positive target substitution evidence, change application evidence.
// NOT implemented: behaviour consistency across reference trials (needs the A1/A2 comparison engine).
// FAIL findings are raised only from healthy (completed, runner_recorded) records that are bound
// to this verification (no S3 binding finding).
import type { RunRecord } from '../contracts/artifacts.ts';
import { FindingCollector, expectedTargetArtifactDigest, isReferenceCell } from './common.ts';
import type { EvidenceReference, GateResult, VerificationInput } from './types.ts';

export const S7_LIMITATIONS = Object.freeze([
  'Reference stability across trials (behaviour consistency) is NOT_IMPLEMENTED: it needs the A1/A2 comparison engine.',
  'Phantom engagement=false is evaluated in A4 (behavioral_mismatch / target_not_engaged), not in S7.',
  'Substitution evidence that is not runner_recorded is not positive evidence and is ignored here.',
  'RunRecords with an S3 binding finding are skipped; S3 reports them as UNVERIFIED.',
]);

export function runS7(
  input: VerificationInput,
  collector: FindingCollector,
  unboundRecordIndexes: ReadonlySet<number> = new Set(),
): GateResult {
  const { contract, changeSet } = input;
  const requiredCells = collector.requiredCells;

  // HD-G-08: the Contract fixes the logical target; its pinned digest/version must match the ChangeSet before side.
  const pin = contract.targetDependencies.find((dep) => dep.name === changeSet.targetDependency.name);
  if (pin === undefined || pin.artifactDigest !== changeSet.beforeArtifactDigest || pin.version !== changeSet.beforeVersion)
    collector.add({
      reasonCode: 'evidence_binding_mismatch',
      cells: requiredCells,
      references: [{ source: 'contract', locator: '/targetDependencies', rule: 'contract_change_set_target_mismatch' }],
    });

  input.runRecords.forEach((record: RunRecord, index) => {
    const cell = record.cell;
    if (!requiredCells.includes(cell)) return;
    if (!contract.scenarios.some((s) => s.scenarioId === record.scenarioId)) return; // reported by S3
    if (unboundRecordIndexes.has(index)) return; // unbound evidence; reported by S3
    const ref = (locator: string, rule: string): EvidenceReference => ({ source: 'runRecords', index, runId: record.runId, locator, rule });
    const add = (spec: Parameters<FindingCollector['add']>[0]): void => collector.add(spec);
    const reference = isReferenceCell(cell);

    // HD-G-06
    if (reference && record.executionStatus === 'reference_unavailable') {
      add({ reasonCode: 'reference_unavailable', cells: [cell], references: [ref('/executionStatus', 'reference_unavailable')] });
      return;
    }
    const healthy = record.executionStatus === 'completed' && record.provenanceAssurance === 'runner_recorded';
    if (!healthy) return; // S6 reports why.

    // Target artifact establishment (HD-G-08): expected digest from the ChangeSet per cell.
    const expected = expectedTargetArtifactDigest(changeSet, cell);
    const recorded = record.environment.targetDependencies.find((dep) => dep.name === changeSet.targetDependency.name);
    if (recorded === undefined) {
      add({ reasonCode: 'external_dependency_unverified', cells: [cell], references: [ref('/environment/targetDependencies', 'target_dependency_not_recorded')] });
    } else if (recorded.artifactDigest !== expected) {
      const rule = 'target_artifact_digest_mismatch';
      if (reference) add({ reasonCode: 'reference_not_reproducible', cells: [cell], references: [ref('/environment/targetDependencies', rule)] });
      // P1: change_mismatch takes priority over target_artifact_mismatch (design.md §4.3).
      else if (cell === 'P1')
        add({ kind: 'FAIL_EVIDENCE', reasonCode: 'change_mismatch', cells: [cell], references: [ref('/environment/targetDependencies', rule)] });
      else
        add({ kind: 'FAIL_EVIDENCE', reasonCode: 'target_artifact_mismatch', cells: [cell], references: [ref('/environment/targetDependencies', rule)] });
    }

    // Reference engagement explicitly false (FQ-05). Missing engagement is S6.
    if (reference)
      record.engagement.forEach((engagement, at) => {
        if (engagement.extractionStatus === 'ok' && engagement.provenanceAssurance === 'runner_recorded' && engagement.value === false)
          add({
            reasonCode: 'reference_not_reproducible',
            detail: 'reference_target_not_engaged',
            cells: [cell],
            references: [ref(`/engagement/${at}/value`, 'reference_engagement_false')],
          });
      });

    // HD-G-07: positive substitution evidence for exactly the expected target artifact.
    // Reference cells: the reference is not established (UNVERIFIED), never target_was_mocked.
    const substitution = record.targetSubstitution;
    if (substitution !== undefined && substitution.provenanceAssurance === 'runner_recorded' && substitution.targetArtifactDigest === expected) {
      const references = [ref('/targetSubstitution', `target_substitution_${substitution.kind.toLowerCase()}`)];
      if (reference) add({ reasonCode: 'reference_not_reproducible', cells: [cell], references });
      else add({ kind: 'FAIL_EVIDENCE', reasonCode: 'target_was_mocked', cells: [cell], references });
    }

    // Change application evidence (design.md §5.5) for R1 / P1.
    if ('changeApplicationEvidence' in record) {
      const evidence = record.changeApplicationEvidence;
      if (evidence.provenanceAssurance !== 'runner_recorded' || evidence.mappingStatus !== 'SUPPORTED' || evidence.result !== 'applied') return;
      const before = 'referenceSnapshotDigest' in record ? record.referenceSnapshotDigest : record.candidateDigest;
      const wrong: string[] = [];
      if (evidence.beforeArtifactDigest !== before) wrong.push('change_application_before_mismatch');
      if (evidence.changeSetDigest !== changeSet.digest) wrong.push('change_application_change_set_mismatch');
      if (evidence.afterArtifactDigest !== changeSet.afterArtifactDigest) wrong.push('change_application_after_mismatch');
      for (const rule of wrong) {
        const references = [ref('/changeApplicationEvidence', rule)];
        // D-02: an R1 mismatch is a reference establishment failure, a P1 mismatch is change_mismatch.
        if (reference) add({ reasonCode: 'reference_not_reproducible', cells: [cell], references });
        else add({ kind: 'FAIL_EVIDENCE', reasonCode: 'change_mismatch', cells: [cell], references });
      }
    }
  });
  return collector.result(S7_LIMITATIONS);
}
