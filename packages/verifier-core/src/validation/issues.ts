// Explicit validation results for untrusted artifacts.
// Validators return these and do not throw for invalid input.
// Exceptions are reserved for programming errors (broken invariants inside this package).

// design.md §4.3 / TA-REQ-25: an invalid contract is observation_contract_missing,
// any other invalid artifact is artifact_invalid. Either way the artifact cannot support a PASS.
export type ValidationReasonCode = 'artifact_invalid' | 'observation_contract_missing';

// "invalid": the input violates the Design Closure.
// "unsupported_in_core_1": the input uses a feature the Core-1 subset does not implement
// (for example a non-empty normalizationRules list). It is not a judgement that the content is wrong.
export type IssueCategory = 'invalid' | 'unsupported_in_core_1';

export interface ValidationIssue {
  readonly reasonCode: ValidationReasonCode;
  readonly category: IssueCategory;
  // JSON-Pointer-like location built from schema field names and array indexes only.
  // Untrusted keys and values are never copied into issues.
  readonly path: string;
  readonly rule: string;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export class IssueCollector {
  readonly reasonCode: ValidationReasonCode;
  readonly #issues: ValidationIssue[] = [];
  readonly #seen = new Set<string>();

  constructor(reasonCode: ValidationReasonCode) {
    this.reasonCode = reasonCode;
  }

  add(path: string, rule: string, category: IssueCategory = 'invalid'): void {
    const key = `${path}\u0000${rule}`;
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    this.#issues.push(Object.freeze({ reasonCode: this.reasonCode, category, path, rule }));
  }

  get size(): number {
    return this.#issues.length;
  }

  result<T>(value: T): ValidationResult<T> {
    if (this.#issues.length === 0) return Object.freeze({ ok: true as const, value });
    return Object.freeze({ ok: false as const, issues: Object.freeze([...this.#issues]) });
  }
}
