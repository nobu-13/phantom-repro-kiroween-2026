// Shared integer arithmetic for the B2-P1a pure functions.
// Every quantity (milliseconds, MiB, trial counts) is a safe integer. Arithmetic that leaves the safe
// integer range returns undefined instead of a rounded or infinite value (fail-closed overflow).

export function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

// Sum of non-negative safe integers. undefined when any term is not a non-negative safe integer or the
// sum leaves the safe integer range.
export function checkedSum(values: readonly unknown[]): number | undefined {
  let total = 0;
  for (const value of values) {
    if (!isNonNegativeSafeInteger(value)) return undefined;
    const next = total + value;
    if (!Number.isSafeInteger(next)) return undefined;
    total = next;
  }
  return total;
}

// Product of two non-negative safe integers. undefined on invalid input or overflow.
export function checkedProduct(a: unknown, b: unknown): number | undefined {
  if (!isNonNegativeSafeInteger(a) || !isNonNegativeSafeInteger(b)) return undefined;
  const product = a * b;
  return Number.isSafeInteger(product) ? product : undefined;
}
