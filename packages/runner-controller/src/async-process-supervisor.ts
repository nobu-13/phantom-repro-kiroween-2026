// Asynchronous process supervision (B2 async boundary hardening; B2 OS binding safety closure: start ownership,
// cancellable timers; B2 process ownership closure: signal authority, late-start / unreaped ownership records, handle
// lifecycle). Code only, verified with fake primitives and a virtual timer.
// Event-driven: every wait is a promise (start ticket, child exit, timer, cancellation); nothing blocks, polls or
// busy-waits. Written against interfaces only:
//   AsyncProcessPrimitive / StartTicket / AsyncProcessHandle - what an operating-system binding provides
//                                                              (src/os-process-binding.ts, source only, unreachable);
//   ExecutionTimer / TimerWait                                - monotonic clock and disposable absolute deadlines.
//
// Signal authority (B2 process ownership closure). A signal to the child's process group is allowed only while the
// binding still holds the unreaped child (its exit was not observed yet): the kernel does not reuse a pid that is still
// held, so the group id cannot belong to an unrelated group at that moment. Once the exit was observed the authority is
// LOST for good: the supervisor sends no further signal, and a process group that is not proven gone (ESRCH) is
// reported for operator recovery. A successful existence check (signal 0) never proves that it is the same group
// (the id may have been reused); only "no such group" is trusted.
//
// Start ownership: requestStart() returns a StartTicket synchronously. A start that has not settled at its deadline, or
// a child that was not seen reaped, is NOT abandoned: it is recorded in the ProcessOwnershipRegistry as an unresolved
// ownership and watched (late start -> SIGKILL while authority is held -> bounded reap -> group probe -> release). A
// record becomes resolved only with a confirmed reap, a gone group and a released handle; until then it stays
// unresolved (the run that produced it is never cleaned). The registry is bounded: when it is full no further start is
// requested (START_REFUSED_UNRESOLVED_OWNERSHIP).
//
// Durable ownership (B2 durable ownership final safety). Every start first RESERVES a slot synchronously (so concurrent
// supervisors can never exceed the bound: reservation and the bound check happen in one synchronous step), then writes
// a START_INTENT to the ownership journal and only after that durable write requests the start. If the intent cannot be
// written durably, no start is requested (START_REFUSED_JOURNAL_UNAVAILABLE). Every later fact (start result,
// termination request, reap, group gone, handle released, unconfirmed ownership, watch failure, resolution) is appended
// too; a record becomes RESOLVED only after its RESOLVED entry was written. A journal failure after the start keeps the
// record unresolved for good (OWNERSHIP_JOURNAL_FAILED). After a Controller crash the in-memory registry is lost, but
// the journal is replayed by the private run registry (src/ownership-journal.ts, src/run-registry.ts): every record
// without a provable resolution is an unresolved ownership and the next run is refused. PID / PGID values in the journal
// are diagnostic only: they never give a right to signal anything after a crash.
//
// Handle lifecycle: ACTIVE -> EXIT_OBSERVED -> CLOSE_OBSERVED -> RELEASED; a handle released while its child was not
// seen reaped keeps its exit / error observers (OBSERVER_RETAINED) and only closes its pipes. Each signal is sent at
// most once; release is requested once; signal / output / release failures are recorded, never thrown, never success.
import type { ProcessOutcome, ProcessRunSpec } from './process-transport.ts';

export type ProcessExit = { readonly code: number } | { readonly signal: string };

// SENT: delivered to the group. FAILED: could not be sent. AUTHORITY_LOST: refused, the child's exit was already
// observed (the group id may belong to someone else). ALREADY_SENT: this signal was sent before (never twice).
export type SignalResult = 'SENT' | 'FAILED' | 'AUTHORITY_LOST' | 'ALREADY_SENT';
// GONE: no process has this group id (trusted). PRESENT_OR_REUSED: some process has it (members, or a reused id).
// UNKNOWN: the check itself failed.
export type GroupProbe = 'GONE' | 'PRESENT_OR_REUSED' | 'UNKNOWN';
// RELEASED: listeners and pipes released. OBSERVER_RETAINED: pipes closed, exit / error observers kept (child not seen
// reaped).
export type ReleaseResult = 'RELEASED' | 'OBSERVER_RETAINED';

export interface AsyncProcessHandle {
  // Resolves once the direct child has terminated and was reaped (exit code or terminating signal).
  readonly exited: Promise<ProcessExit>;
  // The ownership token of this handle. A signal request with another token is refused (AUTHORITY_LOST).
  readonly token: object;
  signalGroup(signal: 'SIGTERM' | 'SIGKILL', token: object): SignalResult;
  probeGroup(): GroupProbe;
  // Output collected so far. Throws when a pipe failed.
  output(): { readonly stdout: string; readonly stderr: string; readonly stdoutTruncated: boolean; readonly stderrTruncated: boolean };
  release(): ReleaseResult;
}

export type StartOutcome = { readonly kind: 'STARTED'; readonly handle: AsyncProcessHandle } | { readonly kind: 'NO_CHILD' } | { readonly kind: 'CHILD_STATE_UNKNOWN' };

export interface StartTicket {
  // Settles exactly once. It may settle long after the supervisor stopped waiting (late start).
  readonly outcome: Promise<StartOutcome>;
}

export interface AsyncProcessPrimitive {
  // Must return synchronously: the ticket is the ownership of the start.
  requestStart(spec: ProcessRunSpec): StartTicket;
}

export interface TimerWait {
  readonly fired: Promise<void>;
  dispose(): void;
}

export interface ExecutionTimer {
  now(): number;
  until(deadlineMs: number): TimerWait;
}

export interface SupervisorCancellation {
  isRequested(): boolean;
  readonly requested: Promise<void>;
}

export interface SupervisorPolicy {
  readonly startTimeoutMs: number;
  readonly lateStartBoundMs: number;
  // After the child's exit: how long, and how many times, the group is checked (no signal) before it is reported.
  readonly groupSettleMs: number;
  readonly groupProbeAttempts: number;
}

export const DEFAULT_SUPERVISOR_POLICY: SupervisorPolicy = Object.freeze({ startTimeoutMs: 10_000, lateStartBoundMs: 5_000, groupSettleMs: 500, groupProbeAttempts: 3 });

export const SUPERVISOR_STATES = Object.freeze([
  'START_REQUESTED',
  'SPEC_REJECTED',
  'START_REFUSED_UNRESOLVED_OWNERSHIP',
  'CANCELLED_BEFORE_START',
  'START_PENDING',
  'START_CONFIRMED',
  'START_FAILED_NO_CHILD',
  'START_STATE_UNKNOWN',
  'START_TIMEOUT_UNKNOWN',
  'CANCEL_REQUESTED_DURING_START',
  'LATE_START_CONFIRMED',
  'RUNNING',
  'EXITED',
  'TIMEOUT',
  'CANCEL_REQUESTED',
  'TERMINATION_REQUESTED',
  'SIGTERM_REQUESTED',
  'SIGTERM_FAILED',
  'GRACE_WAIT',
  'SIGKILL_REQUESTED',
  'SIGKILL_FAILED',
  'SIGNAL_AUTHORITY_LOST',
  'REAP_WAIT',
  'REAP_CONFIRMED',
  'GROUP_MEMBERS_PRESENT',
  'GROUP_IDENTITY_UNCONFIRMED',
  'GROUP_GONE',
  'OPERATOR_RECOVERY_REQUIRED',
  'CHILD_STATE_UNCONFIRMED',
  'OUTPUT_FAILED',
  'HANDLE_RELEASED',
  'OBSERVER_RETAINED',
  'RELEASE_FAILED',
  'OWNERSHIP_RECORDED',
  'START_REFUSED_JOURNAL_UNAVAILABLE',
] as const);
export type SupervisorState = (typeof SUPERVISOR_STATES)[number];

export type ChildState = 'NO_CHILD' | 'REAPED' | 'UNKNOWN';
export type GroupState = 'GONE' | 'ALIVE' | 'UNKNOWN' | 'NOT_APPLICABLE';
export type HandleState = 'RELEASED' | 'OBSERVER_RETAINED' | 'RELEASE_FAILED' | 'NOT_APPLICABLE';

export interface SupervisedRun {
  readonly outcome: ProcessOutcome;
  readonly cancelled: boolean;
  readonly childState: ChildState;
  readonly groupState: GroupState;
  readonly outputOk: boolean;
  readonly handleState: HandleState;
  readonly trace: readonly SupervisorState[];
}

// --- unresolved ownership ---------------------------------------------------------------------------------------
export const OWNERSHIP_STATES = Object.freeze([
  'START_TIMEOUT_UNKNOWN',
  'CHILD_STATE_UNCONFIRMED',
  'LATE_START_CONFIRMED',
  'TERMINATION_REQUESTED',
  'SIGNAL_DELIVERY_FAILED',
  'SIGNAL_AUTHORITY_LOST',
  'REAP_CONFIRMED',
  'GROUP_GONE',
  'GROUP_IDENTITY_UNCONFIRMED',
  'NO_CHILD_CONFIRMED',
  'OBSERVER_RETAINED',
  'HANDLE_RELEASED',
  // The watcher itself failed (timer, malformed start outcome, ...): ownership stays unknown, never resolved.
  'OWNERSHIP_WATCH_FAILED',
  // A journal entry could not be written durably: the record can never be resolved in this session.
  'OWNERSHIP_JOURNAL_FAILED',
  'RESOLVED',
] as const);
export type OwnershipState = (typeof OWNERSHIP_STATES)[number];

// Reservation lifecycle of one ownership slot (B2 durable ownership final safety, concurrent reservation).
export const OWNERSHIP_SLOT_STATES = Object.freeze([
  'RESERVED',
  'START_REQUESTED',
  'START_CONFIRMED',
  'NO_CHILD_CONFIRMED',
  'OWNERSHIP_UNCONFIRMED',
  'REAP_CONFIRMED',
  'GROUP_GONE',
  'RELEASE_CONFIRMED',
  'RESOLVED',
] as const);
export type OwnershipSlotState = (typeof OWNERSHIP_SLOT_STATES)[number];

// Durable ownership journal (interface; the durable implementation is src/ownership-journal.ts).
export const OWNERSHIP_JOURNAL_EVENTS = Object.freeze([
  'START_INTENT',
  'START_CONFIRMED',
  'NO_CHILD_CONFIRMED',
  'START_STATE_UNKNOWN',
  'TERMINATION_REQUESTED',
  'REAP_CONFIRMED',
  'GROUP_GONE',
  'GROUP_UNCONFIRMED',
  'HANDLE_RELEASED',
  'OWNERSHIP_UNCONFIRMED',
  'OWNERSHIP_WATCH_FAILED',
  'RESOLVED',
] as const);
export type OwnershipJournalEvent = (typeof OWNERSHIP_JOURNAL_EVENTS)[number];

export interface OwnershipJournalEntry {
  readonly recordId: number;
  readonly attempt: number;
  readonly event: OwnershipJournalEvent;
  // START_INTENT only: the program and its arguments (never the environment).
  readonly command?: string;
  // START_CONFIRMED only, when the binding reports it: diagnostic, never a signal authority after a crash.
  readonly pid?: number;
}

export interface OwnershipJournal {
  // True only for a journal whose appends are durable (fsync) and replayed after a crash.
  readonly durable: boolean;
  // Returns true only after the entry was written durably. False (or a throw) = not recorded.
  append(entry: OwnershipJournalEntry): boolean;
}

export interface OwnershipRecord {
  readonly id: number;
  readonly command: string;
  readonly states: readonly OwnershipState[];
  readonly resolved: boolean;
  readonly slot: OwnershipSlotState;
}

interface MutableRecord {
  id: number;
  command: string;
  states: OwnershipState[];
  resolved: boolean;
  slot: OwnershipSlotState;
  journalFailed: boolean;
}

const snapshot = (r: MutableRecord): OwnershipRecord => Object.freeze({ id: r.id, command: r.command, states: Object.freeze([...r.states]), resolved: r.resolved, slot: r.slot });

export class ProcessOwnershipRegistry {
  readonly #records: MutableRecord[] = [];
  readonly maxUnresolved: number;
  #seq = 0;
  #journal: OwnershipJournal | undefined;
  constructor(maxUnresolved = 16) {
    if (!Number.isSafeInteger(maxUnresolved) || maxUnresolved < 1) throw new Error('ownership_registry_bound_invalid');
    this.maxUnresolved = maxUnresolved;
  }
  // Every slot that is not resolved counts: reserved, starting, running and unresolved ones alike.
  get full(): boolean {
    return this.#records.filter((r) => !r.resolved).length >= this.maxUnresolved;
  }
  // Attaches the journal of the run once, before any reservation. Refused otherwise (never swapped mid-run).
  attachJournal(journal: OwnershipJournal): boolean {
    if (this.#journal !== undefined || this.#seq !== 0 || typeof journal?.append !== 'function') return false;
    this.#journal = journal;
    return true;
  }
  // True only while a durable journal is attached.
  get durable(): boolean {
    return this.#journal?.durable === true;
  }
  // Reserves a slot synchronously; undefined when the bound is reached (no start may be requested).
  reserve(command: string): MutableRecord | undefined {
    if (this.full) return undefined;
    const r: MutableRecord = { id: (this.#seq += 1), command, states: [], resolved: false, slot: 'RESERVED', journalFailed: false };
    this.#records.push(r);
    return r;
  }
  // Releases a reservation for which no start was requested (no intent written, or the intent write failed).
  discard(r: MutableRecord): void {
    if (r.slot !== 'RESERVED') return;
    const i = this.#records.indexOf(r);
    if (i >= 0) this.#records.splice(i, 1);
  }
  // Appends a journal entry for the record. Without a journal (volatile, test-only use) nothing is written. A failed
  // write marks the record: it can never be resolved in this session.
  log(r: MutableRecord, event: OwnershipJournalEvent, extra: { readonly command?: string; readonly pid?: number } = {}): boolean {
    if (this.#journal === undefined) return true;
    let ok = false;
    try {
      ok = this.#journal.append(Object.freeze({ recordId: r.id, attempt: r.id, event, ...extra })) === true;
    } catch {
      ok = false;
    }
    if (!ok && !r.journalFailed) {
      r.journalFailed = true;
      r.states.push('OWNERSHIP_JOURNAL_FAILED');
    }
    return ok;
  }
  // Marks the record unresolved with its first problem state (kept until a confirmed resolution).
  unconfirmed(r: MutableRecord, first: OwnershipState): MutableRecord {
    r.slot = 'OWNERSHIP_UNCONFIRMED';
    r.states.unshift(first);
    return r;
  }
  // A confirmed resolution: written to the journal first; only then the slot is released. A command that finished
  // cleanly in time leaves no record in memory; a late resolution keeps its (resolved) record until pruned.
  resolve(r: MutableRecord, keep: boolean): boolean {
    if (r.journalFailed || !this.log(r, 'RESOLVED')) return false;
    r.slot = 'RESOLVED';
    r.resolved = true;
    if (keep) r.states.push('RESOLVED');
    else {
      const i = this.#records.indexOf(r);
      if (i >= 0) this.#records.splice(i, 1);
    }
    return true;
  }
  unresolved(): readonly OwnershipRecord[] {
    return Object.freeze(this.#records.filter((r) => !r.resolved).map(snapshot));
  }
  all(): readonly OwnershipRecord[] {
    return Object.freeze(this.#records.map(snapshot));
  }
  // Resolved records are dropped only when explicitly pruned (bounded memory, nothing unresolved is ever dropped).
  pruneResolved(): number {
    let n = 0;
    for (let i = this.#records.length - 1; i >= 0; i -= 1)
      if ((this.#records[i] as MutableRecord).resolved) {
        this.#records.splice(i, 1);
        n += 1;
      }
    return n;
  }
}

// Lifecycle records issued by superviseProcessAsync; the value is the primitive used.
const ISSUED_LIFECYCLE = new WeakMap<object, object>();

export function lifecyclePrimitiveOf(run: unknown): object | undefined {
  return typeof run === 'object' && run !== null ? ISSUED_LIFECYCLE.get(run) : undefined;
}

const truncate = (text: string, max: number): { text: string; truncated: boolean } => {
  const bytes = Buffer.from(text, 'utf8');
  return bytes.length <= max ? { text, truncated: false } : { text: bytes.subarray(0, max).toString('utf8'), truncated: true };
};

const isBound = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const never = new Promise<never>(() => undefined);
type Output = ReturnType<AsyncProcessHandle['output']>;
const EMPTY: Output = Object.freeze({ stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false });
type StartEv = { readonly kind: 'START'; readonly value: StartOutcome };
type CancelEv = { readonly kind: 'CANCEL' };
type ExitEv = { readonly kind: 'EXIT'; readonly value: ProcessExit } | { readonly kind: 'EXIT_UNKNOWN' };

async function raceUntil<T>(timer: ExecutionTimer, deadline: number, contenders: readonly Promise<T>[]): Promise<T | { readonly kind: 'DEADLINE' }> {
  const wait = timer.until(deadline);
  try {
    return await Promise.race([...contenders, wait.fired.then(() => ({ kind: 'DEADLINE' as const }))]);
  } finally {
    wait.dispose();
  }
}

const sleep = async (timer: ExecutionTimer, ms: number) => {
  const w = timer.until(timer.now() + ms);
  try {
    await w.fired;
  } finally {
    w.dispose();
  }
};

const exitEventOf = (h: AsyncProcessHandle): Promise<ExitEv> =>
  h.exited.then(
    (exit) => ({ kind: 'EXIT' as const, value: exit }),
    () => ({ kind: 'EXIT_UNKNOWN' as const }),
  );

function safeSignal(h: AsyncProcessHandle, sig: 'SIGTERM' | 'SIGKILL'): SignalResult {
  try {
    const r = h.signalGroup(sig, h.token);
    return r === 'SENT' || r === 'AUTHORITY_LOST' || r === 'ALREADY_SENT' ? r : 'FAILED';
  } catch {
    return 'FAILED';
  }
}

function safeProbe(h: AsyncProcessHandle): GroupProbe {
  try {
    const p = h.probeGroup();
    return p === 'GONE' || p === 'PRESENT_OR_REUSED' ? p : 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
}

function safeRelease(h: AsyncProcessHandle): HandleState {
  try {
    const r = h.release();
    return r === 'RELEASED' ? 'RELEASED' : r === 'OBSERVER_RETAINED' ? 'OBSERVER_RETAINED' : 'RELEASE_FAILED';
  } catch {
    return 'RELEASE_FAILED';
  }
}

// After the child's exit: checks the group without signalling (authority is lost), a bounded number of times.
async function settleGroup(h: AsyncProcessHandle, timer: ExecutionTimer, policy: SupervisorPolicy): Promise<GroupProbe> {
  let p = safeProbe(h);
  for (let i = 1; i < policy.groupProbeAttempts && p !== 'GONE'; i += 1) {
    await sleep(timer, Math.max(1, Math.floor(policy.groupSettleMs / Math.max(1, policy.groupProbeAttempts - 1))));
    p = safeProbe(h);
  }
  return p;
}

// Watches a child the supervisor could not confirm (late start, or not reaped): terminate while authority is held,
// wait for the reap (bounded), check the group, release. Resolved only when all of that is confirmed.
// Every asynchronous path ends in a catch: a failure records OWNERSHIP_WATCH_FAILED and leaves the record unresolved
// (it is never an unhandled rejection, and never a resolution). Timer waits are disposed by raceUntil / sleep.
function watchFailed(ownership: ProcessOwnershipRegistry, record: MutableRecord): () => void {
  return () => {
    try {
      if (record.resolved || record.states.includes('OWNERSHIP_WATCH_FAILED')) return;
      record.states.push('OWNERSHIP_WATCH_FAILED');
      ownership.log(record, 'OWNERSHIP_WATCH_FAILED');
    } catch {
      // Recording the failure itself failed: the record stays unresolved in any case.
    }
  };
}

// After a confirmed reap (late): group check, release, resolution only when all are confirmed and durably recorded.
async function finishLate(ownership: ProcessOwnershipRegistry, record: MutableRecord, h: AsyncProcessHandle, timer: ExecutionTimer, policy: SupervisorPolicy): Promise<void> {
  const push = (st: OwnershipState) => record.states.push(st);
  push('REAP_CONFIRMED');
  record.slot = 'REAP_CONFIRMED';
  ownership.log(record, 'REAP_CONFIRMED');
  const g = await settleGroup(h, timer, policy);
  push(g === 'GONE' ? 'GROUP_GONE' : 'GROUP_IDENTITY_UNCONFIRMED');
  ownership.log(record, g === 'GONE' ? 'GROUP_GONE' : 'GROUP_UNCONFIRMED');
  if (g === 'GONE') record.slot = 'GROUP_GONE';
  const rel = safeRelease(h);
  if (rel === 'RELEASED') {
    push('HANDLE_RELEASED');
    ownership.log(record, 'HANDLE_RELEASED');
    if (g === 'GONE') record.slot = 'RELEASE_CONFIRMED';
  }
  if (g === 'GONE' && rel === 'RELEASED') ownership.resolve(record, true);
}

// Keeps observing a child whose exit was not seen in time; the exit, if it ever comes, completes the record.
function observeLateExit(ownership: ProcessOwnershipRegistry, record: MutableRecord, h: AsyncProcessHandle, exitEvent: Promise<ExitEv>, timer: ExecutionTimer, policy: SupervisorPolicy): void {
  void exitEvent
    .then(async (e) => {
      if (e.kind !== 'EXIT') return;
      await finishLate(ownership, record, h, timer, policy);
    })
    .catch(watchFailed(ownership, record));
}

// Watches a child the supervisor could not confirm (late start): terminate while authority is held, wait for the reap
// (bounded), check the group, release. Resolved only when all of that is confirmed.
function watchUnresolved(ownership: ProcessOwnershipRegistry, record: MutableRecord, handleOrStart: Promise<AsyncProcessHandle | 'NO_CHILD' | 'UNKNOWN'>, timer: ExecutionTimer, spec: ProcessRunSpec, policy: SupervisorPolicy): void {
  const push = (st: OwnershipState) => record.states.push(st);
  void handleOrStart
    .then(async (h) => {
      if (h === 'NO_CHILD') {
        push('NO_CHILD_CONFIRMED');
        ownership.log(record, 'NO_CHILD_CONFIRMED');
        record.slot = 'NO_CHILD_CONFIRMED';
        ownership.resolve(record, true);
        return;
      }
      if (h === 'UNKNOWN') return;
      if (record.states[0] === 'START_TIMEOUT_UNKNOWN') push('LATE_START_CONFIRMED');
      ownership.log(record, 'START_CONFIRMED', pidOf(h));
      const exitEvent = exitEventOf(h);
      push('TERMINATION_REQUESTED');
      ownership.log(record, 'TERMINATION_REQUESTED');
      const kill = safeSignal(h, 'SIGKILL');
      if (kill === 'FAILED') push('SIGNAL_DELIVERY_FAILED');
      if (kill === 'AUTHORITY_LOST') push('SIGNAL_AUTHORITY_LOST');
      const reap = await raceUntil<ExitEv>(timer, timer.now() + spec.killReapBoundMs, [exitEvent]);
      if (reap.kind !== 'EXIT') {
        push('CHILD_STATE_UNCONFIRMED');
        // Keep observing: the exit, if it ever comes, completes the record (no signal is sent any more).
        if (safeRelease(h) === 'OBSERVER_RETAINED') push('OBSERVER_RETAINED');
        observeLateExit(ownership, record, h, exitEvent, timer, policy);
        return;
      }
      await finishLate(ownership, record, h, timer, policy);
    })
    .catch(watchFailed(ownership, record));
}

// The binding's pid when it reports one (diagnostic only).
function pidOf(h: AsyncProcessHandle): { readonly pid?: number } {
  try {
    const pid = (h as { readonly pid?: unknown }).pid;
    return typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 ? { pid } : {};
  } catch {
    return {};
  }
}

function outcomeOf(f: { started: boolean; exit: ProcessExit | null; timedOut: boolean; termSent: boolean; killSent: boolean; out: Output; elapsedMs: number }, spec: ProcessRunSpec): ProcessOutcome {
  const stdout = truncate(f.out.stdout, spec.maxStdoutBytes);
  const stderr = truncate(f.out.stderr, spec.maxStderrBytes);
  return Object.freeze({
    started: f.started,
    exit: f.exit,
    timedOut: f.timedOut,
    termSent: f.termSent,
    killSent: f.killSent,
    reaped: f.exit !== null,
    stdout: f.started ? stdout.text : '',
    stderr: f.started ? stderr.text : '',
    stdoutTruncated: f.started && (f.out.stdoutTruncated || stdout.truncated),
    stderrTruncated: f.started && (f.out.stderrTruncated || stderr.truncated),
    elapsedMs: Math.max(0, f.elapsedMs),
  });
}

export interface SupervisorOptions {
  readonly policy?: SupervisorPolicy;
  readonly ownership?: ProcessOwnershipRegistry;
}

// Supervises one command. Never throws for primitive failures: they become recorded, non-successful states.
export async function superviseProcessAsync(
  primitive: AsyncProcessPrimitive,
  timer: ExecutionTimer,
  spec: ProcessRunSpec,
  cancellation?: SupervisorCancellation,
  options: SupervisorOptions = {},
): Promise<SupervisedRun> {
  const policy = options.policy ?? DEFAULT_SUPERVISOR_POLICY;
  const ownership = options.ownership ?? new ProcessOwnershipRegistry();
  const command = [spec.file, ...spec.args].join(' ');
  const trace: SupervisorState[] = ['START_REQUESTED'];
  const t0 = timer.now();
  const finish = (r: Omit<SupervisedRun, 'trace'>): SupervisedRun => {
    const run: SupervisedRun = Object.freeze({ ...r, trace: Object.freeze([...trace]) });
    ISSUED_LIFECYCLE.set(run, primitive);
    return run;
  };
  const notStarted = (cancelled: boolean, childState: ChildState): SupervisedRun =>
    finish({
      outcome: outcomeOf({ started: false, exit: null, timedOut: false, termSent: false, killSent: false, out: EMPTY, elapsedMs: timer.now() - t0 }, spec),
      cancelled,
      childState,
      groupState: 'NOT_APPLICABLE',
      outputOk: true,
      handleState: 'NOT_APPLICABLE',
    });
  if (
    spec.shell !== false ||
    spec.stdin !== 'ignore' ||
    !isBound(spec.timeoutMs) ||
    !isBound(spec.graceMs) ||
    !isBound(spec.killReapBoundMs) ||
    !isBound(spec.maxStdoutBytes) ||
    !isBound(spec.maxStderrBytes) ||
    !isBound(policy.startTimeoutMs) ||
    !isBound(policy.lateStartBoundMs) ||
    !isBound(policy.groupSettleMs) ||
    !isBound(policy.groupProbeAttempts)
  ) {
    trace.push('SPEC_REJECTED');
    return notStarted(false, 'NO_CHILD');
  }
  // --- reservation and durable intent (before any start) -------------------------------------------------------
  const record = ownership.reserve(command);
  if (record === undefined) {
    trace.push('START_REFUSED_UNRESOLVED_OWNERSHIP');
    return notStarted(false, 'NO_CHILD');
  }
  if (cancellation?.isRequested() === true) {
    ownership.discard(record);
    trace.push('CANCELLED_BEFORE_START');
    return notStarted(true, 'NO_CHILD');
  }
  if (!ownership.log(record, 'START_INTENT', { command })) {
    // Nothing was started. The journal may hold a torn line: the run's audit then refuses (fail-closed).
    ownership.discard(record);
    trace.push('START_REFUSED_JOURNAL_UNAVAILABLE');
    return notStarted(false, 'NO_CHILD');
  }
  record.slot = 'START_REQUESTED';
  const unknownStart = (first: OwnershipState): void => {
    ownership.unconfirmed(record, first);
    ownership.log(record, 'START_STATE_UNKNOWN');
  };
  // --- start (owned from the first moment) -------------------------------------------------------------------
  let ticket: StartTicket;
  try {
    ticket = primitive.requestStart(spec);
  } catch {
    // A throw does not prove that no child exists. Nothing can be watched: the ownership stays unresolved.
    trace.push('START_STATE_UNKNOWN', 'OWNERSHIP_RECORDED');
    unknownStart('CHILD_STATE_UNCONFIRMED');
    return notStarted(false, 'UNKNOWN');
  }
  trace.push('START_PENDING');
  const startEvent: Promise<StartEv> = ticket.outcome.then(
    (o) => ({ kind: 'START' as const, value: o }),
    () => ({ kind: 'START' as const, value: { kind: 'CHILD_STATE_UNKNOWN' as const } as StartOutcome }),
  );
  const cancelEvent = (cancellation?.requested ?? never).then(() => ({ kind: 'CANCEL' as const }));
  let cancelled = false;
  let first = await raceUntil<StartEv | CancelEv>(timer, t0 + policy.startTimeoutMs, [startEvent, cancelEvent]);
  if (first.kind === 'CANCEL') {
    cancelled = true;
    trace.push('CANCEL_REQUESTED_DURING_START');
    first = await raceUntil<StartEv | CancelEv>(timer, timer.now() + policy.lateStartBoundMs, [startEvent]);
  }
  if (first.kind === 'DEADLINE') {
    trace.push('START_TIMEOUT_UNKNOWN', 'OWNERSHIP_RECORDED');
    unknownStart('START_TIMEOUT_UNKNOWN');
    watchUnresolved(
      ownership,
      record,
      startEvent.then((e) => (e.value.kind === 'STARTED' ? e.value.handle : e.value.kind === 'NO_CHILD' ? 'NO_CHILD' : 'UNKNOWN')), // a throw here is caught by the watcher
      timer,
      spec,
      policy,
    );
    return notStarted(cancelled, 'UNKNOWN');
  }
  const start = (first as StartEv).value;
  if (start.kind === 'NO_CHILD') {
    trace.push('START_FAILED_NO_CHILD');
    ownership.log(record, 'NO_CHILD_CONFIRMED');
    record.slot = 'NO_CHILD_CONFIRMED';
    ownership.resolve(record, false);
    return notStarted(cancelled, 'NO_CHILD');
  }
  if (start.kind !== 'STARTED') {
    trace.push('START_STATE_UNKNOWN', 'OWNERSHIP_RECORDED');
    unknownStart('CHILD_STATE_UNCONFIRMED');
    return notStarted(cancelled, 'UNKNOWN');
  }
  const h = start.handle;
  trace.push(cancelled ? 'LATE_START_CONFIRMED' : 'START_CONFIRMED');
  record.slot = 'START_CONFIRMED';
  ownership.log(record, 'START_CONFIRMED', pidOf(h));
  const tStart = timer.now();
  // --- running ----------------------------------------------------------------------------------------------
  const exitEvent = exitEventOf(h);
  let timedOut = false;
  let termSent = false;
  let killSent = false;
  let exit: ProcessExit | null = null;
  const signal = (sig: 'SIGTERM' | 'SIGKILL'): boolean => {
    trace.push(sig === 'SIGTERM' ? 'SIGTERM_REQUESTED' : 'SIGKILL_REQUESTED');
    const r = safeSignal(h, sig);
    if (r === 'AUTHORITY_LOST') trace.push('SIGNAL_AUTHORITY_LOST');
    else if (r === 'FAILED') trace.push(sig === 'SIGTERM' ? 'SIGTERM_FAILED' : 'SIGKILL_FAILED');
    return r === 'SENT' || r === 'ALREADY_SENT';
  };
  const escalate = async (): Promise<boolean> => {
    trace.push('TERMINATION_REQUESTED');
    ownership.log(record, 'TERMINATION_REQUESTED');
    termSent = signal('SIGTERM');
    trace.push('GRACE_WAIT');
    const g = await raceUntil(timer, timer.now() + spec.graceMs, [exitEvent]);
    if (g.kind === 'EXIT') {
      exit = g.value;
      return true;
    }
    if (g.kind === 'EXIT_UNKNOWN') return false;
    killSent = signal('SIGKILL');
    trace.push('REAP_WAIT');
    const k = await raceUntil(timer, timer.now() + spec.killReapBoundMs, [exitEvent]);
    if (k.kind === 'EXIT') {
      exit = k.value;
      return true;
    }
    return false;
  };
  let reaped: boolean;
  if (cancelled || cancellation?.isRequested() === true) {
    cancelled = true;
    if (!trace.includes('CANCEL_REQUESTED_DURING_START')) trace.push('CANCEL_REQUESTED');
    reaped = await escalate();
  } else {
    trace.push('RUNNING');
    const ev = await raceUntil<ExitEv | CancelEv>(timer, tStart + spec.timeoutMs, [exitEvent, cancelEvent]);
    if (ev.kind === 'EXIT') {
      exit = ev.value;
      trace.push('EXITED');
      reaped = true;
    } else if (ev.kind === 'EXIT_UNKNOWN') reaped = false;
    else {
      if (ev.kind === 'DEADLINE') {
        timedOut = true;
        trace.push('TIMEOUT');
      } else {
        cancelled = true;
        trace.push('CANCEL_REQUESTED');
      }
      reaped = await escalate();
    }
  }
  const tEnd = timer.now();
  // --- process group: no signal after the exit (authority lost); only "gone" is trusted -----------------------
  let groupState: GroupState;
  if (reaped) {
    trace.push('REAP_CONFIRMED');
    record.slot = 'REAP_CONFIRMED';
    ownership.log(record, 'REAP_CONFIRMED');
    const g = await settleGroup(h, timer, policy);
    if (g === 'GONE') {
      trace.push('GROUP_GONE');
      groupState = 'GONE';
      record.slot = 'GROUP_GONE';
      ownership.log(record, 'GROUP_GONE');
    } else {
      ownership.log(record, 'GROUP_UNCONFIRMED');
      trace.push(g === 'PRESENT_OR_REUSED' ? 'GROUP_MEMBERS_PRESENT' : 'GROUP_IDENTITY_UNCONFIRMED', 'SIGNAL_AUTHORITY_LOST', 'OPERATOR_RECOVERY_REQUIRED');
      groupState = g === 'PRESENT_OR_REUSED' ? 'ALIVE' : 'UNKNOWN';
    }
  } else {
    trace.push('CHILD_STATE_UNCONFIRMED');
    groupState = 'UNKNOWN';
  }
  // --- output and release -------------------------------------------------------------------------------------
  let out: Output = EMPTY;
  let outputOk = true;
  try {
    out = h.output();
  } catch {
    outputOk = false;
    trace.push('OUTPUT_FAILED');
  }
  const handleState = safeRelease(h);
  trace.push(handleState === 'RELEASED' ? 'HANDLE_RELEASED' : handleState === 'OBSERVER_RETAINED' ? 'OBSERVER_RETAINED' : 'RELEASE_FAILED');
  if (handleState === 'RELEASED') {
    ownership.log(record, 'HANDLE_RELEASED');
    if (reaped && groupState === 'GONE') record.slot = 'RELEASE_CONFIRMED';
  }
  if (!reaped) {
    // Keep the ownership: if the exit ever comes, the record completes (no further signal).
    trace.push('OWNERSHIP_RECORDED');
    ownership.unconfirmed(record, 'CHILD_STATE_UNCONFIRMED');
    if (handleState === 'OBSERVER_RETAINED') record.states.push('OBSERVER_RETAINED');
    ownership.log(record, 'OWNERSHIP_UNCONFIRMED');
    observeLateExit(ownership, record, h, exitEvent, timer, policy);
  } else if (groupState !== 'GONE' || handleState !== 'RELEASED') {
    trace.push('OWNERSHIP_RECORDED');
    ownership.unconfirmed(record, groupState !== 'GONE' ? 'GROUP_IDENTITY_UNCONFIRMED' : 'CHILD_STATE_UNCONFIRMED');
    record.states.push('REAP_CONFIRMED');
    ownership.log(record, 'OWNERSHIP_UNCONFIRMED');
  } else if (!ownership.resolve(record, false)) {
    // Confirmed in time, but the resolution could not be written durably: the ownership stays unresolved.
    trace.push('OWNERSHIP_RECORDED');
  }
  return finish({
    outcome: outcomeOf({ started: true, exit, timedOut, termSent, killSent, out, elapsedMs: tEnd - tStart }, spec),
    cancelled,
    childState: reaped ? 'REAPED' : 'UNKNOWN',
    groupState,
    outputOk,
    handleState,
  });
}

export interface AsyncProcessAdapter {
  run(spec: ProcessRunSpec, cancellation?: SupervisorCancellation): Promise<unknown>;
}

// The asynchronous process adapter: supervision over a primitive and a timer, with one ownership registry for every
// command it ran. Without an OS primitive it cannot start anything.
export class SupervisedAsyncProcessAdapter implements AsyncProcessAdapter {
  readonly #primitive: AsyncProcessPrimitive;
  readonly #timer: ExecutionTimer;
  readonly #policy: SupervisorPolicy;
  readonly ownership: ProcessOwnershipRegistry;
  constructor(primitive: AsyncProcessPrimitive, timer: ExecutionTimer, policy: SupervisorPolicy = DEFAULT_SUPERVISOR_POLICY, ownership: ProcessOwnershipRegistry = new ProcessOwnershipRegistry()) {
    this.#primitive = primitive;
    this.#timer = timer;
    this.#policy = policy;
    this.ownership = ownership;
  }
  get primitive(): AsyncProcessPrimitive {
    return this.#primitive;
  }
  run(spec: ProcessRunSpec, cancellation?: SupervisorCancellation): Promise<SupervisedRun> {
    return superviseProcessAsync(this.#primitive, this.#timer, spec, cancellation, { policy: this.#policy, ownership: this.ownership });
  }
}
