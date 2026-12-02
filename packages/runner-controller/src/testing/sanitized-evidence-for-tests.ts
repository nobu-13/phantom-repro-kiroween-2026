// TEST-ONLY (Stage 2B WP5): builds and checks a sanitized summary from a TEST execution record
// (src/testing/acceptance-for-tests.ts). The result is always evidenceClass SYNTHETIC_TEST with executionClaim
// NO_REAL_EXECUTION_SYNTHETIC_RECORD; it is never production evidence and confers no authority. Nothing is written:
// file handling stays in the tests' own temporary directories.
import { buildSanitizedSummaryCore, verifySanitizedSummaryAgainstRecordCore, type SanitizedBuild, type SummaryRecordCheck } from '../runtime-validation-evidence.ts';

const opts = (repositoryRoot?: string) => ({ allowTest: true, ...(repositoryRoot === undefined ? {} : { repositoryRoot }) });
export function buildSanitizedSummaryForTests(record: unknown, repositoryRoot?: string): SanitizedBuild {
  return buildSanitizedSummaryCore(record, opts(repositoryRoot));
}
export function verifySanitizedSummaryAgainstRecordForTests(text: unknown, record: unknown, repositoryRoot?: string): SummaryRecordCheck {
  return verifySanitizedSummaryAgainstRecordCore(text, record, opts(repositoryRoot));
}
