// Monotonic clock and execution timer (B2 OS binding safety closure). SOURCE ONLY.
// The only src module that reads a process clock or creates a timer. In this scope it is never used to run anything:
// no src module imports it, it is not exported from the package entry, and the production capability factory does not
// reference it (checked by test/boundary.test.ts). The tests drive it only with injected fake clock / timer operations.
//
// MonotonicClock: milliseconds since the clock was created, from a monotonic nanosecond source (process.hrtime.bigint).
//   Readings are safe integers and never decrease. A reading that would decrease, or that is not a safe integer, puts
//   the clock into a permanent FAULT: every later reading is -1, which the Controller treats as an invalid clock
//   (CLOCK_INVALID / DEADLINE_INPUT_INVALID, fail-closed). It is NOT a wall clock: it cannot measure a human
//   authorization's validity window (that needs the trusted wall clock, TRUSTED_WALL_CLOCK_AVAILABLE = false).
// ExecutionTimer: until(deadline) waits for an absolute monotonic deadline. A wait is disposable (clears the timer
//   handle, never resolves afterwards), resolves at most once, and re-arms when a timer fires before the deadline
//   (drift: counted). A deadline that is not a safe integer is rejected. Disposing a wait does not stop a child.
import type { ExecutionTimer, TimerWait } from './async-process-supervisor.ts';

export interface ClockTimerOperations {
  monotonicNs(): bigint;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

const REAL_OPERATIONS: ClockTimerOperations = Object.freeze({
  monotonicNs: () => process.hrtime.bigint(),
  setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimer: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
});

// The longest single timer the host accepts (2^31 - 1 ms); longer waits are re-armed in steps.
export const MAX_TIMER_STEP_MS = 2_147_483_647;

export class MonotonicClockFault extends Error {
  constructor() {
    super('monotonic_clock_fault');
  }
}

export interface MonotonicClockSource {
  now(): number;
  readonly faulted: boolean;
  // now() + ms as a safe integer, or undefined (overflow / fault / invalid ms).
  deadlineAfter(ms: number): number | undefined;
}

export function createMonotonicClock(ops: ClockTimerOperations = REAL_OPERATIONS): MonotonicClockSource {
  let origin: bigint;
  try {
    origin = ops.monotonicNs();
  } catch {
    origin = -1n;
  }
  let last = 0;
  let faulted = origin < 0n;
  const read = (): number => {
    if (faulted) return -1;
    let ns: bigint;
    try {
      ns = ops.monotonicNs();
    } catch {
      faulted = true;
      return -1;
    }
    const ms = (ns - origin) / 1_000_000n;
    if (ms < 0n || ms > BigInt(Number.MAX_SAFE_INTEGER)) {
      faulted = true;
      return -1;
    }
    const v = Number(ms);
    if (v < last) {
      faulted = true;
      return -1;
    }
    last = v;
    return v;
  };
  return {
    now: read,
    get faulted() {
      return faulted;
    },
    deadlineAfter(ms: number) {
      if (!Number.isSafeInteger(ms) || ms < 0) return undefined;
      const now = read();
      if (now < 0) return undefined;
      const d = now + ms;
      return Number.isSafeInteger(d) ? d : undefined;
    },
  };
}

export interface ExecutionTimerSource extends ExecutionTimer {
  // Waits neither fired nor disposed (leak detection).
  readonly pending: number;
  readonly driftEvents: number;
}

export function createExecutionTimer(clock: MonotonicClockSource, ops: ClockTimerOperations = REAL_OPERATIONS): ExecutionTimerSource {
  let pending = 0;
  let driftEvents = 0;
  return {
    now: () => clock.now(),
    get pending() {
      return pending;
    },
    get driftEvents() {
      return driftEvents;
    },
    until(deadlineMs: number): TimerWait {
      let resolve: () => void = () => undefined;
      const fired = new Promise<void>((r) => {
        resolve = r;
      });
      let handle: unknown;
      let done = false;
      const settle = () => {
        if (done) return;
        done = true;
        pending -= 1;
        resolve();
      };
      pending += 1;
      const arm = () => {
        if (done) return;
        const now = clock.now();
        // A faulted clock or an invalid deadline ends the wait at once (the caller then sees the fault / its own check).
        if (now < 0 || !Number.isSafeInteger(deadlineMs)) return settle();
        if (now >= deadlineMs) return settle();
        handle = ops.setTimer(() => {
          handle = undefined;
          if (!done && clock.now() < deadlineMs) driftEvents += 1;
          arm();
        }, Math.min(deadlineMs - now, MAX_TIMER_STEP_MS));
      };
      arm();
      return {
        fired,
        dispose() {
          if (done) return;
          done = true;
          pending -= 1;
          if (handle !== undefined) ops.clearTimer(handle);
          handle = undefined;
        },
      };
    },
  };
}
