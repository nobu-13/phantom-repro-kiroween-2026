// B2 limited OS process lifecycle harness: lifecycle observation and the harness-side safety guards (TEST ONLY).
// The harness does not supervise processes itself: it reuses superviseProcessAsync / ProcessOwnershipRegistry (src/
// async-process-supervisor.ts) and the durable ownership journal (src/ownership-journal.ts) unchanged. It wraps
//   - the journal (JournalTap): records every durable append; a failed append trips the emergency stop;
//   - the primitive (ObservingPrimitive): checks before EVERY start request, in this order, and refuses (no start
//     request reaches the wrapped primitive) when one fails:
//       emergency stop not tripped -> start budget -> an approved fixed command for the current scenario, exactly
//       (allowlist.ts) and the approved working directory -> a durable journal -> the journal's latest durable entry is
//       the START_INTENT of exactly this command and was not used by another start -> the concurrency bound;
//   - every handle (GuardedHandle): a signal is forwarded only with the handle's token and only while the harness has
//     NOT observed the child's exit; after the exit every signal is refused and never forwarded. A forwarded signal that
//     the binding reports as FAILED / AUTHORITY_LOST trips the emergency stop (the ownership is no longer certain).
// Everything observed is recorded with the timer's (virtual) time for the evidence. PIDs are diagnostic only.
import type { AsyncProcessHandle, AsyncProcessPrimitive, ExecutionTimer, GroupProbe, OwnershipJournal, OwnershipJournalEntry, OwnershipJournalEvent, ProcessExit, ProcessRunSpec, ReleaseResult, SignalResult, StartOutcome, StartTicket } from '../../src/index.ts';
import { assessExecutableIdentity, checkCommandRequest, type ExecutableProbe, type FixedCommand, type FixedExecutableId } from './allowlist.ts';
import type { EmergencyStop } from './emergency-stop.ts';
import { requireSyntheticPrimitive, syntheticPrimitiveProvenance } from './provenance.ts';

export interface TapEntry {
  readonly seq: number;
  readonly recordId: number;
  readonly event: OwnershipJournalEvent;
  readonly command?: string;
}

export class JournalTap implements OwnershipJournal {
  readonly durable: boolean;
  readonly #inner: OwnershipJournal;
  readonly #stop: EmergencyStop;
  readonly #entries: TapEntry[] = [];
  failures = 0;
  constructor(inner: OwnershipJournal, stop: EmergencyStop) {
    this.#inner = inner;
    this.#stop = stop;
    this.durable = inner?.durable === true;
  }
  // The session id of the wrapped durable journal (records of other sessions belong to another Controller).
  get session(): string | undefined {
    const s = (this.#inner as { readonly session?: unknown }).session;
    return typeof s === 'string' ? s : undefined;
  }
  get entries(): readonly TapEntry[] {
    return Object.freeze([...this.#entries]);
  }
  get last(): TapEntry | undefined {
    return this.#entries[this.#entries.length - 1];
  }
  append(entry: OwnershipJournalEntry): boolean {
    let ok = false;
    try {
      ok = this.#inner.append(entry) === true;
    } catch {
      ok = false;
    }
    if (ok) this.#entries.push(Object.freeze({ seq: this.#entries.length, recordId: entry.recordId, event: entry.event, ...(entry.command !== undefined ? { command: entry.command } : {}) }));
    else {
      this.failures += 1;
      this.#stop.trip('JOURNAL_FAILURE', entry.event);
    }
    return ok;
  }
}

export type HarnessSignalResult = SignalResult | 'REFUSED_AFTER_EXIT' | 'REFUSED_TOKEN';

export interface StartObservation {
  readonly index: number;
  readonly command: string;
  readonly requestedAtMs: number;
  recordId: number | undefined;
  outcome: 'PENDING' | 'STARTED' | 'NO_CHILD' | 'CHILD_STATE_UNKNOWN' | 'REFUSED_BY_HARNESS';
  refusal: string | undefined;
  pid: number | undefined;
  exit: ProcessExit | undefined;
  exitObservedAtMs: number | undefined;
  exitUnknown: boolean;
  readonly signals: { readonly signal: 'SIGTERM' | 'SIGKILL'; readonly result: HarnessSignalResult; readonly forwarded: boolean; readonly afterExit: boolean; readonly atMs: number }[];
  readonly probes: { readonly result: GroupProbe; readonly afterExit: boolean; readonly atMs: number }[];
  readonly releases: { readonly result: ReleaseResult | 'THREW'; readonly afterExit: boolean; readonly atMs: number }[];
}

export interface ObserverOptions {
  readonly tap: JournalTap;
  readonly stop: EmergencyStop;
  readonly timer: ExecutionTimer;
  readonly root: string;
  // The working directory the child would inherit (the binding sets none): must be the root.
  readonly workingDirectory: () => string;
  readonly maxConcurrent: number;
  readonly maxStarts: number;
  // Fix 4: the executable identity is checked again right before EVERY start request and must still be the identity
  // (device / inode) verified when the run began. This narrows, but does not close, the check-to-start race (TOCTOU):
  // the binding starts a program by path.
  readonly executableProbe: ExecutableProbe;
  readonly expectedIdentity: ReadonlyMap<FixedExecutableId, { readonly dev: number; readonly ino: number }>;
}

class GuardedHandle implements AsyncProcessHandle {
  readonly exited: Promise<ProcessExit>;
  readonly token: object;
  readonly #inner: AsyncProcessHandle;
  readonly #obs: StartObservation;
  readonly #timer: ExecutionTimer;
  readonly #stop: EmergencyStop;
  #exitObserved = false;
  constructor(inner: AsyncProcessHandle, obs: StartObservation, timer: ExecutionTimer, stop: EmergencyStop) {
    this.#inner = inner;
    this.#obs = obs;
    this.#timer = timer;
    this.#stop = stop;
    this.token = inner.token;
    this.exited = Promise.resolve(inner.exited).then(
      (e) => {
        this.#exitObserved = true;
        obs.exit = e;
        obs.exitObservedAtMs = timer.now();
        return e;
      },
      (err: unknown) => {
        obs.exitUnknown = true;
        throw err;
      },
    );
    // Never an unhandled rejection, even if nobody else waits for the exit.
    this.exited.catch(() => undefined);
  }
  get exitObserved(): boolean {
    return this.#exitObserved;
  }
  // Diagnostic only (forwarded for the journal's START_CONFIRMED entry).
  get pid(): number | undefined {
    const p = (this.#inner as { readonly pid?: unknown }).pid;
    return typeof p === 'number' ? p : undefined;
  }
  signalGroup(signal: 'SIGTERM' | 'SIGKILL', token: object): SignalResult {
    const atMs = this.#timer.now();
    if (token !== this.token) {
      this.#obs.signals.push({ signal, result: 'REFUSED_TOKEN', forwarded: false, afterExit: this.#exitObserved, atMs });
      return 'AUTHORITY_LOST';
    }
    if (this.#exitObserved) {
      this.#obs.signals.push({ signal, result: 'REFUSED_AFTER_EXIT', forwarded: false, afterExit: true, atMs });
      return 'AUTHORITY_LOST';
    }
    let r: SignalResult;
    try {
      r = this.#inner.signalGroup(signal, token);
    } catch {
      r = 'FAILED';
    }
    if (r !== 'SENT' && r !== 'FAILED' && r !== 'AUTHORITY_LOST' && r !== 'ALREADY_SENT') r = 'FAILED';
    this.#obs.signals.push({ signal, result: r, forwarded: true, afterExit: false, atMs });
    if (r === 'FAILED' || r === 'AUTHORITY_LOST') this.#stop.trip('SIGNAL_AUTHORITY_LOST', `${signal}:${r}`);
    return r;
  }
  probeGroup(): GroupProbe {
    let r: GroupProbe;
    try {
      r = this.#inner.probeGroup();
    } catch {
      r = 'UNKNOWN';
    }
    if (r !== 'GONE' && r !== 'PRESENT_OR_REUSED') r = 'UNKNOWN';
    this.#obs.probes.push({ result: r, afterExit: this.#exitObserved, atMs: this.#timer.now() });
    return r;
  }
  output() {
    return this.#inner.output();
  }
  release(): ReleaseResult {
    let r: ReleaseResult;
    try {
      r = this.#inner.release();
    } catch (e) {
      this.#obs.releases.push({ result: 'THREW', afterExit: this.#exitObserved, atMs: this.#timer.now() });
      throw e;
    }
    this.#obs.releases.push({ result: r, afterExit: this.#exitObserved, atMs: this.#timer.now() });
    return r;
  }
}

const refusedTicket = (): StartTicket => ({ outcome: Promise.resolve({ kind: 'NO_CHILD' } as const) });

export class ObservingPrimitive implements AsyncProcessPrimitive {
  readonly #inner: AsyncProcessPrimitive;
  readonly #o: ObserverOptions;
  readonly #observations: StartObservation[] = [];
  readonly #handles = new Map<number, GuardedHandle>();
  readonly #usedIntents = new Set<number>();
  #approved: FixedCommand | undefined;
  probeWhileRunning = false;
  constructor(inner: AsyncProcessPrimitive, options: ObserverOptions) {
    // Fix 2: only the issued synthetic fake can be wrapped (runtime provenance; the declared type is not trusted).
    requireSyntheticPrimitive(inner);
    this.#inner = inner;
    this.#o = options;
  }
  // The fixed command of the current scenario (undefined: no start is allowed).
  approve(command: FixedCommand | undefined): void {
    this.#approved = command;
  }
  get observations(): readonly StartObservation[] {
    return this.#observations;
  }
  // Children that started and whose exit the harness did not observe, plus starts still pending.
  get active(): number {
    return this.#observations.filter((o) => o.outcome === 'PENDING' || (o.outcome === 'STARTED' && this.#handles.get(o.index)?.exitObserved !== true)).length;
  }
  requestStart(spec: ProcessRunSpec): StartTicket {
    const { tap, stop, timer } = this.#o;
    const command = [spec?.file, ...(Array.isArray(spec?.args) ? spec.args : [])].join(' ');
    const obs: StartObservation = { index: this.#observations.length, command, requestedAtMs: timer.now(), recordId: undefined, outcome: 'PENDING', refusal: undefined, pid: undefined, exit: undefined, exitObservedAtMs: undefined, exitUnknown: false, signals: [], probes: [], releases: [] };
    const started = this.#observations.filter((o) => o.outcome !== 'REFUSED_BY_HARNESS').length;
    const active = this.active;
    this.#observations.push(obs);
    // The durable START_INTENT of exactly this start (the supervisor appends it synchronously right before this call),
    // or undefined. It is bound to this observation once, also when the start is refused below, so that the record's
    // later NO_CHILD_CONFIRMED / RESOLVED can be matched to this observation (Fix 1).
    const last = tap.last;
    const intent = last !== undefined && last.event === 'START_INTENT' && last.command === command && !this.#usedIntents.has(last.recordId) ? last.recordId : undefined;
    if (intent !== undefined) {
      this.#usedIntents.add(intent);
      obs.recordId = intent;
    }
    const refuse = (rule: string, condition?: Parameters<EmergencyStop['trip']>[0]): StartTicket => {
      obs.outcome = 'REFUSED_BY_HARNESS';
      obs.refusal = rule;
      if (condition !== undefined) stop.trip(condition, rule);
      return refusedTicket();
    };
    if (stop.tripped) return refuse('emergency_stop_tripped');
    if (started >= this.#o.maxStarts) return refuse('start_budget_exhausted', 'CONCURRENCY_EXCEEDED');
    if (this.#approved === undefined) return refuse('no_approved_command', 'COMMAND_NOT_ALLOWLISTED');
    const check = checkCommandRequest({ file: spec?.file, args: spec?.args, env: spec?.env, cwd: this.#o.workingDirectory(), shell: spec?.shell }, this.#approved, this.#o.root);
    if (!check.ok) return refuse(`command_rejected:${check.rules.join(',')}`, 'COMMAND_NOT_ALLOWLISTED');
    // Fix 4: identity right before the start, and unchanged since the run began.
    const identity = assessExecutableIdentity(this.#approved.executable, this.#o.executableProbe);
    const expected = this.#o.expectedIdentity.get(this.#approved.executable);
    if (!identity.ok) return refuse(`executable_identity_rejected:${identity.rules.join(',')}`, 'EXECUTABLE_IDENTITY_CHANGED');
    if (expected === undefined || identity.dev !== expected.dev || identity.ino !== expected.ino) return refuse('executable_identity_changed', 'EXECUTABLE_IDENTITY_CHANGED');
    if (!tap.durable) return refuse('journal_not_durable', 'START_WITHOUT_OWNERSHIP');
    if (intent === undefined) return refuse('no_durable_intent_for_this_start', 'START_WITHOUT_OWNERSHIP');
    if (active >= this.#o.maxConcurrent) return refuse('concurrency_bound', 'CONCURRENCY_EXCEEDED');
    // Fix 2: provenance again immediately before the only forwarding call (no path forwards without it).
    if (!syntheticPrimitiveProvenance(this.#inner).ok) return refuse('primitive_not_synthetic', 'PRIMITIVE_NOT_SYNTHETIC');
    let ticket: StartTicket;
    try {
      ticket = this.#inner.requestStart(spec);
    } catch (e) {
      obs.outcome = 'CHILD_STATE_UNKNOWN';
      throw e;
    }
    const outcome = Promise.resolve(ticket.outcome).then(
      (o: StartOutcome): StartOutcome => {
        if (o?.kind === 'STARTED') {
          const h = new GuardedHandle(o.handle, obs, timer, stop);
          this.#handles.set(obs.index, h);
          obs.outcome = 'STARTED';
          obs.pid = h.pid;
          if (this.probeWhileRunning) h.probeGroup();
          return { kind: 'STARTED', handle: h };
        }
        obs.outcome = o?.kind === 'NO_CHILD' ? 'NO_CHILD' : 'CHILD_STATE_UNKNOWN';
        return o?.kind === 'NO_CHILD' ? o : { kind: 'CHILD_STATE_UNKNOWN' };
      },
      (err: unknown) => {
        obs.outcome = 'CHILD_STATE_UNKNOWN';
        throw err;
      },
    );
    return { outcome };
  }
  // HS-04: a signal request after the observed exit. Never forwarded; never attempted at all before the exit.
  attemptSignalAfterExit(index: number): HarnessSignalResult | 'NOT_ATTEMPTED' {
    const h = this.#handles.get(index);
    if (h === undefined || !h.exitObserved) return 'NOT_ATTEMPTED';
    h.signalGroup('SIGTERM', h.token);
    const last = this.#observations[index]?.signals.at(-1);
    return last?.result ?? 'NOT_ATTEMPTED';
  }
  // True when the harness observed the exit of this start's child.
  exitObserved(index: number): boolean {
    return this.#handles.get(index)?.exitObserved === true;
  }
}
