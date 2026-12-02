// RunRecord shape and per-cell binding shape (design.md §5.3, TA-REQ-30, D-04).
// Covers TA-ACC-35 and the shape-level cases of TA-ACC-37. Value equality (TA-ACC-36, S3) is not Core-1.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CELLS } from '../src/contracts/enums.ts';
import { validateRunRecord } from '../src/validation/run-record.ts';
import { assertAccepted, assertRejected } from './support/assert-result.ts';
import { FIXTURE_EVIDENCE_CLASS, fakeDigest, syntheticRunRecord } from './support/synthetic-fixtures.ts';

const CODE = 'artifact_invalid';

test('positive: R0 / R1 / P0 / P1 with their required bindings are accepted', () => {
  for (const cell of CELLS) assertAccepted(validateRunRecord(syntheticRunRecord(cell)));
});

test('fixtures are synthetic evidence only', () => {
  for (const cell of CELLS) assert.equal(syntheticRunRecord(cell).evidenceClass, FIXTURE_EVIDENCE_CLASS);
});

test('TA-ACC-35: R0 / R1 without candidateDigest are valid binding shapes', () => {
  for (const cell of ['R0', 'R1'] as const) {
    const record = syntheticRunRecord(cell);
    assert.equal(Object.hasOwn(record, 'candidateDigest'), false);
    assertAccepted(validateRunRecord(record));
  }
});

test('TA-ACC-35: R0 / R1 carrying candidateDigest are artifact_invalid', () => {
  for (const cell of ['R0', 'R1'] as const)
    assertRejected(validateRunRecord({ ...syntheticRunRecord(cell), candidateDigest: fakeDigest('candidate') }), 'cell_binding_forbidden_present', CODE);
});

test('TA-ACC-37: P0 / P1 carrying referenceSnapshotDigest are artifact_invalid', () => {
  for (const cell of ['P0', 'P1'] as const)
    assertRejected(
      validateRunRecord({ ...syntheticRunRecord(cell), referenceSnapshotDigest: fakeDigest('reference-snapshot') }),
      'cell_binding_forbidden_present',
      CODE,
    );
});

test('TA-ACC-37: P0 / P1 binding the reference snapshot in place of a candidate are artifact_invalid', () => {
  for (const cell of ['P0', 'P1'] as const) {
    const record = syntheticRunRecord(cell);
    delete record.candidateDigest;
    record.referenceSnapshotDigest = fakeDigest('reference-snapshot');
    const result = validateRunRecord(record);
    assertRejected(result, 'cell_binding_required_missing', CODE);
    assertRejected(result, 'cell_binding_forbidden_present', CODE);
  }
});

test('TA-ACC-37: R0 / P0 carrying changeApplicationEvidence are artifact_invalid', () => {
  for (const cell of ['R0', 'P0'] as const) {
    const withEvidence = syntheticRunRecord(cell === 'R0' ? 'R1' : 'P1').changeApplicationEvidence;
    assertRejected(validateRunRecord({ ...syntheticRunRecord(cell), changeApplicationEvidence: withEvidence }), 'cell_binding_forbidden_present', CODE);
  }
});

test('TA-ACC-37: R1 / P1 without changeApplicationEvidence are artifact_invalid', () => {
  for (const cell of ['R1', 'P1'] as const) {
    const record = syntheticRunRecord(cell);
    delete record.changeApplicationEvidence;
    assertRejected(validateRunRecord(record), 'cell_binding_required_missing', CODE);
  }
});

test('R0 / R1 without referenceSnapshotDigest and P0 / P1 without candidateDigest are artifact_invalid', () => {
  for (const cell of CELLS) {
    const record = syntheticRunRecord(cell);
    delete record[cell.startsWith('R') ? 'referenceSnapshotDigest' : 'candidateDigest'];
    assertRejected(validateRunRecord(record), 'cell_binding_required_missing', CODE);
  }
});

test('common bindings are required for every cell', () => {
  for (const cell of CELLS)
    for (const key of ['contractDigest', 'changeSetDigest', 'runtimeProfileDigest']) {
      const record = syntheticRunRecord(cell);
      delete record[key];
      assertRejected(validateRunRecord(record), 'required_field_missing', CODE);
    }
});

test('binding digests must be lowercase sha256', () => {
  const record = { ...syntheticRunRecord('P0'), candidateDigest: fakeDigest('candidate').toUpperCase().replace('SHA256', 'sha256') };
  assertRejected(validateRunRecord(record), 'digest_uppercase_hex', CODE);
});

test('unknown cell is rejected', () => {
  assertRejected(validateRunRecord({ ...syntheticRunRecord('R0'), cell: 'R2' }), 'unknown_enum_value', CODE);
});

test('observation three states: value only with extractionStatus ok', () => {
  const missingValue = syntheticRunRecord('R0');
  missingValue.observations = [{ observableId: 'o', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded' }];
  assertRejected(validateRunRecord(missingValue), 'observation_value_missing_for_ok', CODE);
  const valueWithoutOk = syntheticRunRecord('R0');
  valueWithoutOk.observations = [{ observableId: 'o', extractionStatus: 'extractor_failed', provenanceAssurance: 'runner_recorded', value: 1 }];
  assertRejected(validateRunRecord(valueWithoutOk), 'observation_value_without_ok', CODE);
  const nonBooleanEngagement = syntheticRunRecord('R0');
  nonBooleanEngagement.engagement = [{ engagementId: 'e', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: 'yes' }];
  assertRejected(validateRunRecord(nonBooleanEngagement), 'expected_boolean', CODE);
});

test('classification mixing and retired values are rejected (TA-ACC-13, RunRecord part)', () => {
  assertRejected(validateRunRecord({ ...syntheticRunRecord('R0'), evidenceClass: 'fixture' }), 'classification_mixing', CODE);
  assertRejected(validateRunRecord({ ...syntheticRunRecord('R0'), provenanceAssurance: 'AUTH' }), 'deprecated_classification_value', CODE);
  assertRejected(validateRunRecord({ ...syntheticRunRecord('R0'), provenanceAssurance: 'synthetic' }), 'classification_mixing', CODE);
});

test('verdicts cannot be carried by a RunRecord', () => {
  assertRejected(validateRunRecord({ ...syntheticRunRecord('R0'), verdict: 'PASS' }), 'forbidden_field', CODE);
});
