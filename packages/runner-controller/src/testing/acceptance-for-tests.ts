// TEST-ONLY (Stage 2B WP7): the isolated test verifier path. It issues TEST execution records and judges them with
// TEST records allowed. A TEST record is never a production record: the production acceptance (acceptRuntimeValidation)
// refuses it (execution_record_not_production), and an accepted TEST record has productionAcceptance false.
import {
  evaluateRuntimeValidationAcceptance, issueTestExecutionRecordForTests, type RuntimeValidationAcceptance, type RuntimeValidationExecutionRecord, type RuntimeValidationExecutionRecordInput,
} from '../runtime-validation-acceptance.ts';

export function issueTestExecutionRecord(input: RuntimeValidationExecutionRecordInput): RuntimeValidationExecutionRecord {
  return issueTestExecutionRecordForTests(input);
}
export function acceptRuntimeValidationForTests(record: unknown, repositoryRoot?: string): RuntimeValidationAcceptance {
  return evaluateRuntimeValidationAcceptance(record, { allowTest: true, ...(repositoryRoot === undefined ? {} : { repositoryRoot }) });
}
