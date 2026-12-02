// Digest string format validation (design.md §2.6). Independent of canonicalization.
import { IssueCollector, type ValidationResult } from '../validation/issues.ts';
import { digestFormatRule, type DigestString } from '../validation/primitives.ts';

export function validateDigestString(value: unknown): ValidationResult<DigestString> {
  const issues = new IssueCollector('artifact_invalid');
  const rule = digestFormatRule(value);
  if (rule !== undefined) issues.add('', rule);
  return issues.result(value as DigestString);
}
