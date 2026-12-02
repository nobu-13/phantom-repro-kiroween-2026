// SYNTHETIC REFERENCE FIXTURE (PHANTOM REPRO Stage 1, Human Decision D1, written by hand on 2026-11-09).
// candy-counter 1.0.0 is invented. It is not a real npm package and does not represent a real defect.
// This file is data: it is never executed, imported, required or evaluated.

// A bag item is { wrapper: string, candies?: string[] }.
// Defect (by design): a wrapper-only item has no candies list, so reading its length throws a TypeError.
// The running count keeps the value it had before the failing item.
export function createCounter() {
  let counted = 0;
  return {
    add(item) {
      counted += item.candies.length;
    },
    total() {
      return counted;
    },
  };
}
