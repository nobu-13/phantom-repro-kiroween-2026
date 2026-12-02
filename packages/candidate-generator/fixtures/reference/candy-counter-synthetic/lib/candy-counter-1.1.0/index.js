// SYNTHETIC REFERENCE FIXTURE (PHANTOM REPRO Stage 1, Human Decision D1, written by hand on 2026-11-09).
// candy-counter 1.1.0 is invented. It is not a real npm package and does not represent a real defect fix.
// This file is data: it is never executed, imported, required or evaluated.

// A bag item is { wrapper: string, candies?: string[] }.
// Fix (by design): a wrapper-only item counts as one candy instead of throwing.
export function createCounter() {
  let counted = 0;
  return {
    add(item) {
      counted += Array.isArray(item.candies) ? item.candies.length : 1;
    },
    total() {
      return counted;
    },
  };
}
