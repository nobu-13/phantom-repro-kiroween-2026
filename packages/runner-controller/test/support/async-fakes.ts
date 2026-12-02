// Fakes for the B2 async boundary hardening tests. Nothing here starts a program, uses a real timer or touches the
// network. Time is VIRTUAL and advances only in VirtualWorld.run(): it lets every pending promise reaction run
// (a bounded number of microtask turns), then fires the earliest scheduled event (a timer, a fake process exit or a
// scheduled cancellation), in time order and, for equal times, in scheduling order. A run with nothing left to fire
// that has not settled is reported as a deadlock instead of hanging.
import type { AsyncProcessHandle, AsyncProcessPrimitive, AsyncTrialVmBackend, ExecutionTimer, LimaCommand, ProcessExit, ProcessRunSpec, StartOutcome, StartTicket, TargetProbe, TimerWait, TrialSlot } from '../../src/index.ts';
import type { AsyncLimaTransport } from '../../src/lima-backend.ts';
import { registerAsyncTestTransport } from '../../src/testing/async-transports-for-tests.ts';
import { FakeLimaTransport, type FakeLimaScript } from './lima-fakes.ts';
import type { FakeBackend } from './p1bd-fixtures.ts';

interface Event {
  readonly id: number;
  readonly at: number;
  readonly fire: () => void;
}

const DRAIN_TURNS = 2000;

export class VirtualWorld implements ExecutionTimer {
  #now = 0;
  #seq = 0;
  #events: Event[] = [];
  readonly waits: number[] = [];
  fired = 0;
  now(): number {
    return this.#now;
  }
  schedule(at: number, fire: () => void): number {
    const id = (this.#seq += 1);
    this.#events.push({ id, at, fire });
    return id;
  }
  cancelEvent(id: number | undefined): void {
    this.#events = this.#events.filter((e) => e.id !== id);
  }
  // Disposable absolute-deadline wait. `pendingTimers` counts the waits that are neither fired nor disposed (leaks).
  until(deadlineMs: number): TimerWait {
    this.waits.push(deadlineMs - this.#now);
    let id: number | undefined;
    let settled = false;
    const fired = new Promise<void>((resolve) => {
      id = this.schedule(deadlineMs, () => {
        settled = true;
        this.#timers.delete(wait);
        resolve();
      });
    });
    const wait: TimerWait = {
      fired,
      dispose: () => {
        if (settled) return;
        settled = true;
        this.disposed += 1;
        this.cancelEvent(id);
        this.#timers.delete(wait);
      },
    };
    this.#timers.add(wait);
    return wait;
  }
  readonly #timers = new Set<TimerWait>();
  disposed = 0;
  get pendingTimers(): number {
    return this.#timers.size;
  }
  async run<T>(work: Promise<T>): Promise<T> {
    let state: { done: false } | { done: true; ok: true; value: T } | { done: true; ok: false; error: unknown } = { done: false };
    work.then(
      (value) => (state = { done: true, ok: true, value }),
      (error: unknown) => (state = { done: true, ok: false, error }),
    );
    for (;;) {
      for (let i = 0; i < DRAIN_TURNS; i += 1) await Promise.resolve();
      if (state.done) break;
      const next = [...this.#events].sort((x, y) => x.at - y.at || x.id - y.id)[0];
      if (next === undefined) throw new Error('virtual_world_deadlock');
      this.#events = this.#events.filter((e) => e !== next);
      this.#now = Math.max(this.#now, next.at);
      this.fired += 1;
      next.fire();
    }
    const s = state as { done: true; ok: true; value: T } | { done: true; ok: false; error: unknown };
    if (!s.ok) throw s.error;
    return s.value;
  }
}

// A cancellation that becomes requested at a virtual time (or immediately with request()). Idempotent.
export class VirtualCancellation {
  #requested = false;
  #resolve: () => void = () => undefined;
  readonly requested: Promise<void>;
  requests = 0;
  constructor(world?: VirtualWorld, at?: number) {
    this.requested = new Promise<void>((r) => {
      this.#resolve = r;
    });
    if (world !== undefined && at !== undefined) world.schedule(at, () => this.request());
  }
  request(): void {
    this.requests += 1;
    if (this.#requested) return;
    this.#requested = true;
    this.#resolve();
  }
  isRequested(): boolean {
    return this.#requested;
  }
}

export interface FakeProcBehaviour {
  // Start: settles after startDelayMs (default 0, i.e. at once); never settles with startNever.
  readonly startDelayMs?: number;
  readonly startNever?: boolean;
  readonly startFails?: boolean;
  // The start failed but a child may exist (the primitive cannot tell).
  readonly startUnknown?: boolean;
  readonly startThrows?: boolean;
  // Exits by itself after this many ms after the start (undefined = never).
  readonly exitAfterMs?: number;
  readonly exit?: ProcessExit;
  // Exits this many ms after SIGTERM / SIGKILL (undefined = ignores the signal).
  readonly termExitAfterMs?: number;
  readonly killExitAfterMs?: number;
  readonly signalFails?: boolean;
  readonly signalThrows?: boolean;
  // Group members survive the child's exit: 'always', or for this many ms after the exit.
  readonly groupSurvives?: 'always' | number;
  readonly groupUnknown?: boolean;
  // The group id is reused by an unrelated group right after the child's exit (PID / PGID reuse simulation).
  readonly groupReusedAfterExit?: boolean;
  // The exit is observed only this many ms after the child died (delayed reap notification).
  readonly exitNoticeDelayMs?: number;
  readonly stdout?: string;
  readonly stdoutTruncated?: boolean;
  readonly outputThrows?: boolean;
  readonly releaseThrows?: boolean;
  // Requests this cancellation while the program is starting.
  readonly cancelDuringStart?: VirtualCancellation;
}

const opOf = (args: readonly string[]) => (args[0] === '--version' ? 'version' : args[0]) as 'version' | 'list' | 'create' | 'start' | 'delete';

// A fake process primitive. By default it answers like limactl through the in-memory Lima simulation. Every started
// child is tracked: `live` counts handles not released, `alive` counts children not reaped.
export class FakeAsyncPrimitive implements AsyncProcessPrimitive {
  // Runtime provenance (limited OS harness, Fix 2): only objects built by this constructor carry the private brand.
  // A brand check cannot be forged by a plain object, Object.create(prototype) or a Proxy; subclasses are refused by the
  // provenance check of the limited OS harness, and the prototype is frozen below.
  readonly #synthetic = true;
  static isIssued(value: unknown): boolean {
    return typeof value === 'object' && value !== null && #synthetic in value;
  }
  readonly world: VirtualWorld;
  readonly sim: FakeLimaTransport;
  readonly specs: ProcessRunSpec[] = [];
  readonly signals: string[] = [];
  released = 0;
  releaseCalls = 0;
  live = 0;
  alive = 0;
  lateStarts = 0;
  probes = 0;
  retained = 0;
  behaviour: ((spec: ProcessRunSpec, n: number) => FakeProcBehaviour | undefined) | undefined;
  constructor(world: VirtualWorld, script: FakeLimaScript = {}) {
    this.world = world;
    this.sim = new FakeLimaTransport(script);
  }
  ops(op: string): number {
    return this.specs.filter((s) => opOf(s.args) === op).length;
  }
  #default(spec: ProcessRunSpec): FakeProcBehaviour {
    const r = this.sim.run({ op: opOf(spec.args), argv: [spec.file, ...spec.args], env: spec.env, timeoutMs: spec.timeoutMs }) as Record<string, unknown>;
    if (r.status === 'EXITED') return { exitAfterMs: 5, exit: { code: r.exitCode as number }, stdout: r.stdout as string };
    if (r.status === 'TIMED_OUT') return { termExitAfterMs: 10 };
    return { startFails: true };
  }
  requestStart(spec: ProcessRunSpec): StartTicket {
    this.specs.push(spec);
    const b = this.behaviour?.(spec, this.specs.length) ?? this.#default(spec);
    if (b.startThrows === true) throw new Error('primitive start exploded');
    const world = this.world;
    let settle: (o: StartOutcome) => void = () => undefined;
    const outcome = new Promise<StartOutcome>((r) => {
      settle = r;
    });
    const doStart = () => {
      b.cancelDuringStart?.request();
      if (b.startFails === true) return settle({ kind: 'NO_CHILD' });
      if (b.startUnknown === true) return settle({ kind: 'CHILD_STATE_UNKNOWN' });
      settle({ kind: 'STARTED', handle: this.#child(b) });
    };
    if (b.startNever === true) return { outcome };
    if (b.startDelayMs === undefined) doStart();
    else world.schedule(world.now() + b.startDelayMs, () => {
      this.lateStarts += 1;
      doStart();
    });
    return { outcome };
  }
  #child(b: FakeProcBehaviour): AsyncProcessHandle {
    const world = this.world;
    this.live += 1;
    this.alive += 1;
    let resolveExit: (e: ProcessExit) => void = () => undefined;
    const exited = new Promise<ProcessExit>((r) => {
      resolveExit = r;
    });
    let done = false;
    let pending: number | undefined;
    let groupUntil = Number.POSITIVE_INFINITY;
    let releasedOnce = false;
    const sent = new Set<string>();
    const token = Object.freeze({});
    const exitAt = (ms: number, e: ProcessExit) => {
      world.cancelEvent(pending);
      pending = world.schedule(world.now() + ms + (b.exitNoticeDelayMs ?? 0), () => {
        if (done) return;
        done = true;
        this.alive -= 1;
        groupUntil = b.groupSurvives === undefined ? world.now() : b.groupSurvives === 'always' ? Number.POSITIVE_INFINITY : world.now() + b.groupSurvives;
        resolveExit(e);
        // Duplicate exit notifications are ignored by the promise.
        resolveExit(e);
      });
    };
    if (b.exitAfterMs !== undefined) exitAt(b.exitAfterMs, b.exit ?? { code: 0 });
    const self = this;
    return {
      exited,
      token,
      signalGroup(signal, t) {
        if (t !== token) return 'AUTHORITY_LOST';
        if (done) return 'AUTHORITY_LOST';
        if (sent.has(signal)) return 'ALREADY_SENT';
        sent.add(signal);
        self.signals.push(signal);
        if (b.signalThrows === true) throw new Error('primitive signal exploded');
        if (b.signalFails === true) return 'FAILED';
        const after = signal === 'SIGTERM' ? b.termExitAfterMs : b.killExitAfterMs;
        if (after !== undefined) exitAt(after, { signal });
        return 'SENT';
      },
      probeGroup() {
        self.probes += 1;
        if (b.groupUnknown === true) return 'UNKNOWN';
        if (!done) return 'PRESENT_OR_REUSED';
        if (b.groupReusedAfterExit === true) return 'PRESENT_OR_REUSED';
        return world.now() >= groupUntil ? 'GONE' : 'PRESENT_OR_REUSED';
      },
      output() {
        if (b.outputThrows === true) throw new Error('output exploded');
        return { stdout: b.stdout ?? '', stderr: '', stdoutTruncated: b.stdoutTruncated ?? false, stderrTruncated: false };
      },
      release() {
        self.releaseCalls += 1;
        if (b.releaseThrows === true) throw new Error('release exploded');
        if (!done) {
          self.retained += 1;
          return 'OBSERVER_RETAINED';
        }
        if (!releasedOnce) {
          releasedOnce = true;
          self.released += 1;
          self.live -= 1;
        }
        return 'RELEASED';
      },
    };
  }
}

// The fake's methods cannot be replaced (no prototype patching; an assignment on an instance throws in strict mode).
Object.freeze(FakeAsyncPrimitive.prototype);

// The sync FakeBackend behind an async interface (each call resolves on a later microtask).
export class AsyncFakeBackend implements AsyncTrialVmBackend {
  readonly inner: FakeBackend;
  constructor(inner: FakeBackend) {
    this.inner = inner;
  }
  async createTrialVm(resourceId: string, trial: TrialSlot) {
    await Promise.resolve();
    return this.inner.createTrialVm(resourceId, trial);
  }
  async prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    await Promise.resolve();
    return this.inner.prepareTrialUnit(resourceId, trial, probe);
  }
  async runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    await Promise.resolve();
    return this.inner.runTarget(resourceId, trial, probe);
  }
  async deleteTrialVm(resourceId: string) {
    await Promise.resolve();
    return this.inner.deleteTrialVm(resourceId);
  }
}

// The in-memory Lima simulation behind the async transport interface (registered test double).
export class AsyncFakeLimaTransport implements AsyncLimaTransport {
  readonly kind = 'fake' as const;
  readonly sim: FakeLimaTransport;
  constructor(script: FakeLimaScript = {}) {
    this.sim = new FakeLimaTransport(script);
    registerAsyncTestTransport(this);
  }
  async run(command: LimaCommand): Promise<unknown> {
    await Promise.resolve();
    return this.sim.run(command);
  }
}
