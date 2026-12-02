// Public entry points for the PHANTOM JSON value policy (design.md §2.6).
import { IssueCollector, type ValidationReasonCode, type ValidationResult } from './issues.ts';
import { checkJsonValue, type JsonValue } from './json-value.ts';
import { isCanonicalIntegerString } from './primitives.ts';

export function validateJsonValue(
  value: unknown,
  reasonCode: ValidationReasonCode = 'artifact_invalid',
): ValidationResult<JsonValue> {
  const issues = new IssueCollector(reasonCode);
  checkJsonValue(value, '', issues);
  return issues.result(value as JsonValue);
}

// Integers beyond Number.isSafeInteger are carried as canonical decimal strings (TA-ACC-27).
export function validateCanonicalIntegerString(value: unknown): ValidationResult<string> {
  const issues = new IssueCollector('artifact_invalid');
  if (!isCanonicalIntegerString(value)) issues.add('', 'non_canonical_integer_string');
  return issues.result(value as string);
}
