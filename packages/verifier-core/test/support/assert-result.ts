import assert from 'node:assert/strict';
import type { ValidationReasonCode, ValidationResult } from '../../src/validation/issues.ts';

export function assertAccepted<T>(result: ValidationResult<T>): void {
  assert.equal(result.ok, true, result.ok ? '' : JSON.stringify(result.issues));
}

export function assertRejected<T>(result: ValidationResult<T>, rule: string, reasonCode: ValidationReasonCode): void {
  assert.equal(result.ok, false, `expected rejection with ${rule}`);
  if (result.ok) return;
  assert.ok(
    result.issues.some((issue) => issue.rule === rule),
    `expected rule ${rule}, got ${JSON.stringify(result.issues.map((issue) => issue.rule))}`,
  );
  for (const issue of result.issues) assert.equal(issue.reasonCode, reasonCode);
}
