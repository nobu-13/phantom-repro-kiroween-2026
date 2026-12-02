// B2 OS binding safety closure WP6: the SOURCE-ONLY monotonic clock and execution timer, driven with FAKE clock and
// timer operations (no real timer is created, no process clock is read).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_TIMER_STEP_MS, createExecutionTimer, createMonotonicClock, type ClockTimerOperations } from '../src/os-clock-timer.ts';

class FakeOps implements ClockTimerOperations {
  ns = 1_000_000_000n;
  throwOnRead = false;
  readonly timers = new Map<number, { fn: () => void; ms: number }>();
  cleared: number[] = [];
  #id = 0;
  monotonicNs(): bigint {
    if (this.throwOnRead) throw new Error('clock unavailable');
    return this.ns;
  }
  setTimer(fn: () => void, ms: number): unknown {
    const id = (this.#id += 1);
    this.timers.set(id, { fn, ms });
    return id;
  }
  clearTimer(handle: unknown): void {
    this.cleared.push(handle as number);
    this.timers.delete(handle as number);
  }
  advanceMs(ms: number) {
    this.ns += BigInt(ms) * 1_000_000n;
  }
  // Fires every armed timer whose delay has elapsed since it was armed (simplified: fires all, in order).
  fireAll() {
    const due = [...this.timers.entries()];
    this.timers.clear();
    for (const [, t] of due) t.fn();
  }
}

test('WP6 monotonic clock: milliseconds from creation, safe integers, nondecreasing; a regression or failure faults it permanently', () => {
  const ops = new FakeOps();
  const clock = createMonotonicClock(ops);
  assert.equal(clock.now(), 0);
  ops.advanceMs(1500);
  assert.equal(clock.now(), 1500);
  ops.ns += 999_999n;
  assert.equal(clock.now(), 1500, 'sub-millisecond steps do not round up');
  assert.equal(clock.deadlineAfter(500), 2000);
  assert.equal(clock.deadlineAfter(Number.MAX_SAFE_INTEGER), undefined, 'overflow rejected');
  assert.equal(clock.deadlineAfter(-1), undefined);
  assert.equal(clock.deadlineAfter(1.5), undefined);
  ops.ns -= 10_000_000n;
  assert.equal(clock.now(), -1, 'a decreasing reading faults the clock');
  assert.equal(clock.faulted, true);
  ops.advanceMs(100_000);
  assert.equal(clock.now(), -1, 'the fault is permanent');
  assert.equal(clock.deadlineAfter(1), undefined);
  const broken = new FakeOps();
  const c2 = createMonotonicClock(broken);
  broken.throwOnRead = true;
  assert.equal(c2.now(), -1);
  const huge = new FakeOps();
  const c3 = createMonotonicClock(huge);
  huge.ns += BigInt(Number.MAX_SAFE_INTEGER) * 2_000_000n;
  assert.equal(c3.now(), -1, 'beyond a safe integer faults');
});

test('WP6 execution timer: absolute deadlines, single resolution, disposal clears the handle, no lingering timer', async () => {
  const ops = new FakeOps();
  const clock = createMonotonicClock(ops);
  const timer = createExecutionTimer(clock, ops);
  let fired = 0;
  const w = timer.until(1000);
  void w.fired.then(() => (fired += 1));
  assert.equal(timer.pending, 1);
  assert.equal([...ops.timers.values()][0]?.ms, 1000);
  ops.advanceMs(1000);
  ops.fireAll();
  await Promise.resolve();
  assert.equal(fired, 1);
  assert.equal(timer.pending, 0);
  w.dispose();
  assert.equal(ops.cleared.length, 0, 'disposing a fired wait clears nothing');
  // Disposal before the deadline: handle cleared, never resolves.
  const d = timer.until(5000);
  let late = 0;
  void d.fired.then(() => (late += 1));
  d.dispose();
  d.dispose();
  assert.equal(ops.cleared.length, 1);
  assert.equal(ops.timers.size, 0, 'no lingering timer');
  ops.advanceMs(10_000);
  ops.fireAll();
  await Promise.resolve();
  assert.equal(late, 0);
  assert.equal(timer.pending, 0);
});

test('WP6 execution timer: an early wake-up (drift) is detected and re-armed; past deadlines and a faulted clock end the wait at once', async () => {
  const ops = new FakeOps();
  const clock = createMonotonicClock(ops);
  const timer = createExecutionTimer(clock, ops);
  let fired = 0;
  const w = timer.until(1000);
  void w.fired.then(() => (fired += 1));
  ops.advanceMs(400);
  ops.fireAll();
  await Promise.resolve();
  assert.equal(fired, 0, 'not before the deadline');
  assert.equal(timer.driftEvents, 1);
  assert.equal([...ops.timers.values()][0]?.ms, 600, 're-armed for the remainder');
  ops.advanceMs(600);
  ops.fireAll();
  await Promise.resolve();
  assert.equal(fired, 1);
  const past = timer.until(0);
  await past.fired;
  assert.equal(timer.pending, 0);
  // Long waits are split into host-sized steps.
  const long = timer.until(clock.now() + MAX_TIMER_STEP_MS * 3);
  assert.equal([...ops.timers.values()][0]?.ms, MAX_TIMER_STEP_MS);
  long.dispose();
  ops.ns -= 1n * 1_000_000_000n;
  const faulted = timer.until(clock.now() + 1000);
  await faulted.fired;
  assert.equal(clock.faulted, true);
  assert.equal(timer.pending, 0);
});
