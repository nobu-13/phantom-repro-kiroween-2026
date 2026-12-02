// SYNTHETIC REFERENCE FIXTURE (PHANTOM REPRO Stage 1, Human Decision D1, written by hand on 2026-11-09).
// trick-or-treat-tally is an invented consumer of the invented candy-counter package.
// This file is data: it is never executed, imported, required or evaluated.
import { createCounter } from 'candy-counter';

// Counts one bag. status is 'ok' when every item was added and 'error' when add() threw.
// count is total() after the loop finished or stopped.
export function tallyBag(bag) {
  const counter = createCounter();
  try {
    for (const item of bag) {
      counter.add(item);
    }
    return { threw: false, count: counter.total(), status: 'ok' };
  } catch (error) {
    return { threw: true, count: counter.total(), status: 'error' };
  }
}
