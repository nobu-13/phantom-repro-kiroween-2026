// OS process binding for the asynchronous supervisor (B2 OS binding safety closure). SOURCE ONLY.
// This is the only src module that imports node:child_process. In this scope it must never start a process:
//   - no src module imports this file, it is not exported from the package entry, the production capability factory
//     does not reference it and the approved adapter / primitive sets stay empty (checked by test/boundary.test.ts);
//   - nothing runs at import time; a primitive is created only by an explicit createNodeProcessPrimitive() call;
//   - the tests drive the binding logic only with injected fake operations (no real start, no real signal).
// Its real behaviour on an operating system is NOT_RUN.
//
// Target: Node.js >= 22 on POSIX (macOS / Linux).
// Start:  spawn(file, args, { shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: <exactly spec.env>,
//         windowsHide: true }). shell: false = no shell parsing; env is a fresh copy of the approved environment (nothing
//         inherited from this process: no credentials beyond what the caller approved); detached: true = the child
//         leads a NEW process group (setsid), so the whole group can be signalled with a negative pid.
// Start outcome (ticket, settles once):
//   'spawn' event                         -> STARTED (the child exists, pid known)
//   'error' before 'spawn', no pid         -> NO_CHILD (libuv could not create or exec the child; it reaps a child that
//                                            failed exec itself)
//   synchronous throw of an argument / validation error (ERR_INVALID_*, TypeError) -> NO_CHILD (thrown before any
//                                            system call)
//   any other synchronous throw, or 'error' with a pid -> CHILD_STATE_UNKNOWN
// Exit:   'exit' = the direct child terminated and libuv reaped it (waitpid in its SIGCHLD handling): resolves exited
//         with the code or the signal. 'close' (stdio closed) is NOT used as the exit: daemonized group members can keep
//         the pipes open long after the child exited; they are what groupGone() checks.
// Signals: process.kill(-pgid, sig) to the whole group, ONLY while the child's exit was not observed (B2 process
//         ownership closure): Node.js sets exitCode / signalCode and emits 'exit' in the same step after libuv reaped
//         the child, and that step cannot interleave with synchronous JavaScript, so a pid whose exit is not observed is
//         still held by the kernel and its group id cannot have been reused. After the exit the authority is lost:
//         every signal is refused (AUTHORITY_LOST). This argument rests on libuv / Node.js behaviour and is NOT_PROVEN
//         on a real OS. Each signal at most once (ALREADY_SENT); a request with another handle's token is refused.
// Group:  probeGroup() sends signal 0: ESRCH -> GONE (trusted); success / EPERM -> PRESENT_OR_REUSED (members, or an
//         unrelated group that reused the id: never taken as "the same group"); anything else -> UNKNOWN.
// Events: 'error' is listened to for the whole life of the child (never unhandled); 'exit' and 'close' are separate;
//         duplicates are ignored. release() closes the pipes; it removes the listeners only after the exit was observed,
//         otherwise the observers stay (OBSERVER_RETAINED) and the release completes when the exit arrives.
// Output: bounded collection; reading continues after the limit (so the child never blocks on a full pipe) but bytes
//         beyond the limit are discarded and the truncation is reported.
// Release: removes listeners and destroys the pipes; idempotent.
//
// Limits (Threat Model, b2-async-execution-boundary.md):
//   - PID / PGID reuse: after every member of a group died, its pgid can be reused by an unrelated group. groupGone()
//     can then answer false (alive): safe direction (unconfirmed), never a false "gone". A signal sent long after the
//     group died could reach an unrelated group; the supervisor signals only while it still owns an unreaped child or
//     right after its exit.
//   - detached: true means a child is NOT killed when this process dies. A Controller crash leaves the group running;
//     the run stays unclosed in the registry and needs operator recovery (recovery_required).
//   - Node.js cannot prove that every process the group ever created was reaped by someone; the binding reports only
//     what it observed (direct child reaped by libuv, group empty by ESRCH).
//
// B2 HS-01 real OS safety closure (narrow, SOURCE ONLY; nothing here is reachable from production or enabled):
//   - createHs01ProcessPrimitive(operations, contract): the only factory that sets a child working directory. It accepts
//     exactly the HS-01 command (/usr/bin/true, [], { LC_ALL: 'C' }), one start, and an approved test root
//     (<tmpdir>/phantom-rc-private-root-*, canonical, 0700, owned, not a link, outside the repository, not
//     .phantom-private). The root identity (device / inode / owner / mode / realpath) is taken when the primitive is
//     created and checked again right before the start; any difference refuses the start (NO_CHILD, nothing called).
//     The generic createNodeProcessPrimitive is unchanged (no cwd).
//   - The HS-01 handle has PROBE_ONLY signal authority: SIGTERM / SIGKILL are refused before any system call; signal 0
//     goes only to its own group, at most HS01_MAX_GROUP_PROBES times, never after the release.
//   - Provenance: every primitive made here is recorded with its factory and whether it uses the module's own
//     operations (REAL) or injected ones (INJECTED). REAL_OPERATIONS is not exported and createHs01ProcessPrimitive has
//     no default, so no REAL HS-01 primitive can exist in this scope. A brand is not evidence of a real run: provenance,
//     the binding-issued event trace and the journal are assessed separately (by the test-only harness evidence).
//   - Start identity (final audit fix): every HS-01 start is bound to the durable START_INTENT (journal session,
//     record id, command) reported by the caller's intent source right before the start; no valid, unused intent ->
//     no start. The binding records the identity (START_INTENT_BOUND) and puts the intent record id and the pid into
//     START_CONFIRMED; the HS-01 handle exposes its pid, so the supervisor's journal START_CONFIRMED carries it too. The
//     source is caller-supplied: the event chain cross-checks it against the replayed journal (consistency, not
//     authentication).
//   - Trusted intent (HS-01 wiring preparation, WP1; Gate A P1 fixes): issueHs01IntentCapability(journal) is issued only
//     for a live, open, not broken DurableOwnershipJournal (private-field brand), fixed to its run, session and file
//     identity. At each start it READS BACK the journal's own file (readBack: no caller path) and replays it: the last durable
//     line must be the START_INTENT of this session / run for /usr/bin/true with no later event (the append returned only
//     after fsync). The intent is bound with its line digest. With REAL operations only such a capability is accepted; a
//     caller function is accepted only with injected (fake) operations and is recorded as CALLER_FUNCTION.
//   - Event trace: the HS-01 primitive records what it observed (start request, group / cwd configuration, start, exit,
//     reap, close, group probes, refused signals, release) in an opaque trace with a monotonic order; only this module
//     appends to it, callers read copies (bindingTraceOf).
// Real behaviour (cwd applied by the OS, group formation, probe results) stays NOT_PROVEN until a real run.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DurableOwnershipJournal } from './ownership-journal.ts';
import type { AsyncProcessHandle, AsyncProcessPrimitive, GroupProbe, ProcessExit, ReleaseResult, SignalResult, StartOutcome, StartTicket } from './async-process-supervisor.ts';
import type { ProcessRunSpec } from './process-transport.ts';

// The minimal shape of a child the binding needs (Node's ChildProcess satisfies it).
export interface PipeLike {
  on(event: 'data', fn: (chunk: Buffer) => void): unknown;
  on(event: 'error', fn: (error: Error) => void): unknown;
  destroy(): unknown;
  removeAllListeners(): unknown;
}
export interface ChildLike {
  readonly pid?: number | undefined;
  // Set by Node.js in the same step that emits 'exit' (after libuv reaped the child).
  readonly exitCode: number | null;
  readonly signalCode: string | null;
  readonly stdout: PipeLike | null;
  readonly stderr: PipeLike | null;
  on(event: 'spawn', fn: () => void): unknown;
  on(event: 'error', fn: (error: Error) => void): unknown;
  on(event: 'exit', fn: (code: number | null, signal: string | null) => void): unknown;
  on(event: 'close', fn: () => void): unknown;
  removeAllListeners(): unknown;
}

export interface StartChildOptions {
  readonly shell: false;
  readonly detached: true;
  readonly stdio: readonly ['ignore', 'pipe', 'pipe'];
  readonly env: Readonly<Record<string, string>>;
  readonly windowsHide: true;
  // HS-01 only (createHs01ProcessPrimitive): the approved test root. The generic primitive never sets it.
  readonly cwd?: string;
}

// What the HS-01 contract reads about a directory (read only: lstat + realpath).
export interface DirectoryIdentity {
  readonly realpath: string;
  readonly dev: string;
  readonly ino: string;
  readonly uid: number;
  readonly mode: number;
  readonly isDirectory: boolean;
  readonly isSymbolicLink: boolean;
}

// The two operating-system operations. Injected so that tests can verify the binding with fakes.
export interface OsProcessOperations {
  startChild(file: string, args: readonly string[], options: StartChildOptions): ChildLike;
  // Sends `signal` (or 0 for an existence check) to the process group led by `pgid`. Throws like process.kill.
  signalGroup(pgid: number, signal: 'SIGTERM' | 'SIGKILL' | 0): void;
}

// The HS-01 primitive also inspects its working directory (read only).
export interface Hs01OsOperations extends OsProcessOperations {
  inspectDirectory(path: string): DirectoryIdentity;
}

const REAL_OPERATIONS: Hs01OsOperations = Object.freeze({
  startChild: (file: string, args: readonly string[], options: StartChildOptions) =>
    spawn(file, [...args], { shell: options.shell, detached: options.detached, stdio: [...options.stdio], env: { ...options.env }, windowsHide: options.windowsHide, ...(options.cwd !== undefined ? { cwd: options.cwd } : {}) }) as unknown as ChildLike,
  signalGroup: (pgid: number, signal: 'SIGTERM' | 'SIGKILL' | 0) => {
    process.kill(-pgid, signal);
  },
  inspectDirectory: (p: string): DirectoryIdentity => {
    const st = fs.lstatSync(p, { bigint: true });
    return { realpath: fs.realpathSync(p), dev: String(st.dev), ino: String(st.ino), uid: Number(st.uid), mode: Number(st.mode), isDirectory: st.isDirectory(), isSymbolicLink: st.isSymbolicLink() };
  },
});

// --- provenance and the binding-issued event trace (B2 HS-01 real OS safety closure) --------------------------------
export type BindingFactory = 'GENERIC' | 'HS01';
export type BindingOperationsKind = 'REAL' | 'INJECTED';
export interface BindingProvenance {
  readonly factory: BindingFactory;
  readonly operations: BindingOperationsKind;
  readonly primitiveId: number;
}
export const BINDING_EVENT_TYPES = Object.freeze([
  // B2 HS-01 CWD preflight: the HS-01 factory's own working-directory contract and the directory identity it inspected,
  // recorded when the primitive is created (before any start). A record of what the binding holds, not proof that the
  // operating system applied it.
  'CWD_CONTRACT_BOUND',
  'START_REQUESTED',
  'START_REFUSED',
  'START_INTENT_BOUND',
  'PROCESS_GROUP_CONFIGURED',
  'CHILD_CWD_CONFIGURED',
  'START_CONFIRMED',
  'START_FAILED',
  'EXIT_OBSERVED',
  'REAP_CONFIRMED',
  'CLOSE_OBSERVED',
  'GROUP_PROBE_RESULT',
  'SIGNAL_REFUSED',
  'ERROR_AFTER_START',
  'OBSERVER_RETAINED',
  'HANDLE_RELEASED',
] as const);
export type BindingEventType = (typeof BINDING_EVENT_TYPES)[number];
export interface BindingEvent {
  // Monotonic per primitive (observation order, not time).
  readonly order: number;
  readonly type: BindingEventType;
  readonly primitiveId: number;
  readonly detail: Readonly<Record<string, string | number | boolean>>;
}
const PROVENANCE = new WeakMap<object, BindingProvenance>();
const TRACES = new WeakMap<object, { readonly provenance: BindingProvenance; readonly events: BindingEvent[] }>();
const COUNTER = { next: 0 };
// session:recordId of every intent an HS-01 start was bound to (process-wide, never removed).
const BOUND_INTENTS = new Set<string>();
type Observe = (type: BindingEventType, detail?: Readonly<Record<string, string | number | boolean>>) => void;
const errnoClass = (e: unknown): string => {
  const c = errnoOf(e);
  return c === 'ESRCH' || c === 'EPERM' ? c : 'OTHER';
};

const isValidationError = (e: unknown): boolean =>
  e instanceof TypeError || (typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string' && ((e as { code: string }).code.startsWith('ERR_INVALID') || (e as { code: string }).code === 'ERR_OUT_OF_RANGE'));

const errnoOf = (e: unknown): string | undefined => (typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string' ? (e as { code: string }).code : undefined);

function validSpec(spec: ProcessRunSpec): boolean {
  return (
    spec.shell === false &&
    spec.stdin === 'ignore' &&
    typeof spec.file === 'string' &&
    spec.file.startsWith('/') &&
    Array.isArray(spec.args) &&
    spec.args.every((a) => typeof a === 'string' && !a.includes('\0')) &&
    typeof spec.env === 'object' &&
    spec.env !== null &&
    Object.entries(spec.env).every(([k, v]) => /^[A-Z_][A-Z0-9_]*$/.test(k) && typeof v === 'string' && !v.includes('\0'))
  );
}

class Collector {
  #chunks: Buffer[] = [];
  #bytes = 0;
  truncated = false;
  readonly #max: number;
  constructor(max: number) {
    this.#max = max;
  }
  add(chunk: Buffer): void {
    const room = this.#max - this.#bytes;
    if (room <= 0) {
      this.truncated = true;
      return;
    }
    const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
    if (part.length < chunk.length) this.truncated = true;
    this.#chunks.push(Buffer.from(part));
    this.#bytes += part.length;
  }
  text(): string {
    return Buffer.concat(this.#chunks).toString('utf8');
  }
}

// Process-group ownership as observed by this handle (B2 process ownership closure).
export type GroupOwnershipState =
  | 'OWNED_CHILD_RUNNING'
  | 'CHILD_EXITED'
  | 'GROUP_MEMBERS_PRESENT'
  | 'GROUP_IDENTITY_UNCONFIRMED'
  | 'GROUP_GONE'
  | 'SIGNAL_AUTHORITY_LOST'
  | 'OPERATOR_RECOVERY_REQUIRED';
// Handle lifecycle.
export type HandleLifecycleState = 'ACTIVE' | 'EXIT_OBSERVED' | 'CLOSE_OBSERVED' | 'OWNERSHIP_UNCONFIRMED' | 'OBSERVER_RETAINED' | 'RELEASED';

// Signal authority of a handle: the generic handle may terminate its group (while the child is unreaped); the HS-01
// handle may only probe it (signal 0), a bounded number of times, and never after its release.
interface HandleMode {
  readonly signals: 'TERMINATION' | 'PROBE_ONLY';
  readonly maxProbes: number;
  readonly observe: Observe;
}
const GENERIC_MODE: HandleMode = Object.freeze({ signals: 'TERMINATION' as const, maxProbes: Number.POSITIVE_INFINITY, observe: () => undefined });
export const HS01_MAX_GROUP_PROBES = 4;

class NodeChildHandle implements AsyncProcessHandle {
  readonly exited: Promise<ProcessExit>;
  readonly token: object = Object.freeze({ ownership: 'node-child' });
  readonly #mode: HandleMode;
  #probes = 0;
  readonly #child: ChildLike;
  readonly #ops: OsProcessOperations;
  readonly #pid: number;
  readonly #out: Collector;
  readonly #err: Collector;
  readonly #sent = new Set<string>();
  #exitObserved = false;
  #closeObserved = false;
  #pipeFailed = false;
  #errors = 0;
  #release: ReleaseResult | undefined;
  readonly groupStates: GroupOwnershipState[] = ['OWNED_CHILD_RUNNING'];
  readonly lifecycle: HandleLifecycleState[] = ['ACTIVE'];
  constructor(child: ChildLike, ops: OsProcessOperations, pid: number, spec: ProcessRunSpec, exited: Promise<ProcessExit>, exitSeen: boolean, mode: HandleMode = GENERIC_MODE) {
    this.#mode = mode;
    this.#child = child;
    this.#ops = ops;
    this.#pid = pid;
    this.#out = new Collector(spec.maxStdoutBytes);
    this.#err = new Collector(spec.maxStderrBytes);
    child.stdout?.on('data', (c) => this.#out.add(c));
    child.stderr?.on('data', (c) => this.#err.add(c));
    // A pipe error must never become an unhandled 'error' event; it makes the output unavailable.
    child.stdout?.on('error', () => (this.#pipeFailed = true));
    child.stderr?.on('error', () => (this.#pipeFailed = true));
    this.exited = exited;
    if (exitSeen) this.noteExit();
  }
  // HS-01 only: the pid (diagnostic; never a signal authority outside this handle). Undefined for generic handles.
  get pid(): number | undefined {
    return this.#mode.signals === 'PROBE_ONLY' ? this.#pid : undefined;
  }
  get errorsAfterStart(): number {
    return this.#errors;
  }
  noteError(): void {
    this.#errors += 1;
  }
  noteExit(): void {
    if (this.#exitObserved) return;
    this.#exitObserved = true;
    this.lifecycle.push('EXIT_OBSERVED');
    this.groupStates.push('CHILD_EXITED', 'SIGNAL_AUTHORITY_LOST');
    // A handle whose observer was retained completes its release now.
    if (this.#release === 'OBSERVER_RETAINED') this.#finishRelease();
  }
  noteClose(): void {
    if (this.#closeObserved) return;
    this.#closeObserved = true;
    this.lifecycle.push('CLOSE_OBSERVED');
  }
  // The authority to signal the group: this token, the child's exit not observed (also not by Node.js), each signal once.
  signalGroup(signal: 'SIGTERM' | 'SIGKILL', token: object): SignalResult {
    if (token !== this.token) return 'AUTHORITY_LOST';
    // PROBE_ONLY (HS-01): no termination authority at all; refused before any system call.
    if (this.#mode.signals === 'PROBE_ONLY') {
      this.#mode.observe('SIGNAL_REFUSED', { signal });
      return 'AUTHORITY_LOST';
    }
    if (this.#exitObserved || this.#child.exitCode !== null || this.#child.signalCode !== null) {
      if (!this.#exitObserved) this.noteExit();
      return 'AUTHORITY_LOST';
    }
    if (this.#sent.has(signal)) return 'ALREADY_SENT';
    this.#sent.add(signal);
    try {
      this.#ops.signalGroup(this.#pid, signal);
      return 'SENT';
    } catch {
      return 'FAILED';
    }
  }
  // Existence check by signal 0 (delivers nothing). Only ESRCH is trusted: success or EPERM may be members of this
  // group or an unrelated group that reused the id.
  probeGroup(): GroupProbe {
    // PROBE_ONLY (HS-01): only the own group, bounded, never after the release (no probe during a later recovery).
    if (this.#mode.signals === 'PROBE_ONLY' && (this.#release === 'RELEASED' || this.#probes >= this.#mode.maxProbes)) {
      this.#mode.observe('GROUP_PROBE_RESULT', { result: 'UNKNOWN', errno: 'NOT_ATTEMPTED', afterExit: this.#exitObserved });
      return 'UNKNOWN';
    }
    this.#probes += 1;
    const afterExit = this.#exitObserved;
    let errno = 'NONE';
    let result: GroupProbe;
    try {
      this.#ops.signalGroup(this.#pid, 0);
      result = 'PRESENT_OR_REUSED';
    } catch (e) {
      errno = errnoClass(e);
      result = errno === 'ESRCH' ? 'GONE' : errno === 'EPERM' ? 'PRESENT_OR_REUSED' : 'UNKNOWN';
    }
    this.#mode.observe('GROUP_PROBE_RESULT', { result, errno, afterExit });
    if (result === 'GONE') {
      if (this.#exitObserved) this.groupStates.push('GROUP_GONE');
      return 'GONE';
    }
    if (result === 'UNKNOWN') {
      this.groupStates.push('GROUP_IDENTITY_UNCONFIRMED');
      return 'UNKNOWN';
    }
    this.groupStates.push(this.#exitObserved ? 'GROUP_IDENTITY_UNCONFIRMED' : 'GROUP_MEMBERS_PRESENT');
    if (this.#exitObserved) this.groupStates.push('OPERATOR_RECOVERY_REQUIRED');
    return 'PRESENT_OR_REUSED';
  }
  output() {
    if (this.#pipeFailed) throw new Error('pipe_failed');
    return { stdout: this.#out.text(), stderr: this.#err.text(), stdoutTruncated: this.#out.truncated, stderrTruncated: this.#err.truncated };
  }
  #finishRelease(): void {
    this.#child.removeAllListeners();
    this.#child.stdout?.removeAllListeners();
    this.#child.stderr?.removeAllListeners();
    // One absorbing 'error' listener each stays, so that a late error can never become an unhandled event.
    this.#child.on('error', () => undefined);
    this.#child.stdout?.on('error', () => undefined);
    this.#child.stderr?.on('error', () => undefined);
    // HS-01: 'close' (stdio closed) usually follows the release; keep observing it so the lifecycle can be complete.
    if (this.#mode.signals === 'PROBE_ONLY' && !this.#closeObserved) this.#child.on('close', () => this.#mode.observe('CLOSE_OBSERVED', { afterExit: true, afterRelease: true }));
    this.#release = 'RELEASED';
    this.lifecycle.push('RELEASED');
    this.#mode.observe('HANDLE_RELEASED');
  }
  // Pipes are always closed. Listeners are removed only once the child was seen reaped; otherwise the exit / error
  // observers stay (OBSERVER_RETAINED) so a later exit is still observed and a later error is still handled.
  release(): ReleaseResult {
    if (this.#release !== undefined) return this.#release;
    this.#child.stdout?.destroy();
    this.#child.stderr?.destroy();
    if (this.#exitObserved) {
      this.#finishRelease();
      return 'RELEASED';
    }
    this.#release = 'OBSERVER_RETAINED';
    this.lifecycle.push('OWNERSHIP_UNCONFIRMED', 'OBSERVER_RETAINED');
    this.#mode.observe('OBSERVER_RETAINED');
    return 'OBSERVER_RETAINED';
  }
}

// Starts one child with the given options and watches it (shared by the generic and the HS-01 primitive).
// `liveProbe`: probe the group once right after the start was confirmed (HS-01: group formation, NOT_PROVEN alone).
function launch(ops: OsProcessOperations, spec: ProcessRunSpec, options: StartChildOptions, mode: HandleMode, liveProbe: boolean, startDetail: Readonly<Record<string, string | number | boolean>> = {}): StartTicket {
  const observe = mode.observe;
  let child: ChildLike;
  try {
    child = ops.startChild(spec.file, Object.freeze([...spec.args]), options);
  } catch (e) {
    observe('START_FAILED', { thrown: true });
    return { outcome: Promise.resolve(isValidationError(e) ? ({ kind: 'NO_CHILD' } as const) : ({ kind: 'CHILD_STATE_UNKNOWN' } as const)) };
  }
  let resolveExit: (e: ProcessExit) => void = () => undefined;
  const exited = new Promise<ProcessExit>((r) => {
    resolveExit = r;
  });
  let handle: NodeChildHandle | undefined;
  let exitSeen = false;
  // Listeners for the whole life of the child, installed before anything can be emitted. Duplicates are ignored.
  child.on('exit', (code, signal) => {
    if (exitSeen) return;
    exitSeen = true;
    observe('EXIT_OBSERVED', signal !== null ? { signal } : { code: code ?? 255 });
    // Node.js sets the codes in the same step after libuv reaped the child.
    if (child.exitCode !== null || child.signalCode !== null) observe('REAP_CONFIRMED');
    resolveExit(signal !== null ? { signal } : { code: code ?? 255 });
    handle?.noteExit();
  });
  child.on('close', () => {
    observe('CLOSE_OBSERVED', { afterExit: exitSeen });
    handle?.noteClose();
  });
  const outcome = new Promise<StartOutcome>((settle) => {
    let settled = false;
    const once = (o: StartOutcome) => {
      if (settled) return;
      settled = true;
      settle(o);
    };
    child.on('spawn', () => {
      if (settled) return;
      const pid = child.pid;
      if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 1) {
        observe('START_FAILED', { pidValid: false });
        return once({ kind: 'CHILD_STATE_UNKNOWN' });
      }
      handle = new NodeChildHandle(child, ops, pid, spec, exited, exitSeen, mode);
      observe('START_CONFIRMED', { exitAlreadySeen: exitSeen, pid, ...startDetail });
      if (liveProbe) handle.probeGroup();
      once({ kind: 'STARTED', handle });
    });
    // Persistent: an 'error' must always have a listener (an unhandled one would crash the Controller).
    child.on('error', () => {
      if (handle !== undefined) {
        observe('ERROR_AFTER_START');
        return handle.noteError();
      }
      observe('START_FAILED', { pidKnown: child.pid !== undefined });
      once(child.pid === undefined ? { kind: 'NO_CHILD' } : { kind: 'CHILD_STATE_UNKNOWN' });
    });
  });
  return { outcome };
}

class NodeProcessPrimitive implements AsyncProcessPrimitive {
  readonly #ops: OsProcessOperations;
  constructor(ops: OsProcessOperations) {
    this.#ops = ops;
  }
  requestStart(spec: ProcessRunSpec): StartTicket {
    if (!validSpec(spec)) return { outcome: Promise.resolve({ kind: 'NO_CHILD' as const }) };
    return launch(this.#ops, spec, Object.freeze({ shell: false, detached: true, stdio: Object.freeze(['ignore', 'pipe', 'pipe'] as const), env: Object.freeze({ ...spec.env }), windowsHide: true }), GENERIC_MODE, false);
  }
}

// --- HS-01 narrow contract -----------------------------------------------------------------------------------------
export const HS01_ROOT_PREFIX = 'phantom-rc-private-root-';
export const HS01_COMMAND = Object.freeze({ file: '/usr/bin/true', args: Object.freeze([] as string[]), env: Object.freeze({ LC_ALL: 'C' }) });

// The durable START_INTENT of the start about to be requested (journal session, record id, command).
export interface Hs01IntentIdentity {
  readonly session: string;
  readonly recordId: number;
  readonly command: string;
}
export type Hs01IntentSource = () => Hs01IntentIdentity | undefined;

// --- trusted intent capability (journal-backed) ----------------------------------------------------------------------
// Gate A fix (P1): the capability is bound to the journal OBJECT only. The file read back is the journal's own file
// (DurableOwnershipJournal.readBack: no path from the caller, device / inode checked before and after the read, bytes
// equal to the journal's latest state). The device / inode seen at issuance must stay the same at every start. A closed
// or broken journal neither issues nor serves a capability (fail-closed: no start without a writable durable journal).
export const HS01_INTENT_CAPABILITY_RULES = Object.freeze(['journal_not_issued_durable_journal', 'journal_closed', 'journal_broken', 'journal_readback_failed'] as const);
export type Hs01IntentCapabilityRule = (typeof HS01_INTENT_CAPABILITY_RULES)[number];
interface CapabilityState {
  readonly journal: DurableOwnershipJournal;
  readonly runId: string;
  readonly session: string;
  readonly dev: string;
  readonly ino: string;
}
const CAPABILITIES = new WeakMap<object, CapabilityState>();
// The bound identity of a capability read (journal-backed).
interface TrustedIntent extends Hs01IntentIdentity {
  readonly runId: string;
  readonly intentDigest: string;
}

function isLiveDurableJournal(j: unknown): j is DurableOwnershipJournal {
  if (!(j instanceof DurableOwnershipJournal)) return false;
  try {
    // Private-field access: throws for Object.create(prototype), proxies and other look-alikes.
    return typeof j.broken === 'boolean' && typeof j.open === 'boolean' && j.durable === true;
  } catch {
    return false;
  }
}

export function issueHs01IntentCapability(journal: DurableOwnershipJournal): { readonly ok: true; readonly capability: object } | { readonly ok: false; readonly rule: Hs01IntentCapabilityRule } {
  if (!isLiveDurableJournal(journal)) return { ok: false, rule: 'journal_not_issued_durable_journal' };
  if (!journal.open) return { ok: false, rule: 'journal_closed' };
  if (journal.broken) return { ok: false, rule: 'journal_broken' };
  const rb = journal.readBack();
  if (!rb.ok) return { ok: false, rule: rb.rule === 'ownership_journal_closed' ? 'journal_closed' : rb.rule === 'ownership_journal_broken' ? 'journal_broken' : 'journal_readback_failed' };
  const capability = Object.freeze({});
  CAPABILITIES.set(capability, Object.freeze({ journal, runId: rb.runId, session: rb.session, dev: rb.dev, ino: rb.ino }));
  return Object.freeze({ ok: true as const, capability });
}

// True only while the capability's journal is open, not broken and still the same file.
function capabilityLive(capability: object): boolean {
  const c = CAPABILITIES.get(capability);
  if (c === undefined) return false;
  try {
    return c.journal.open && !c.journal.broken;
  } catch {
    return false;
  }
}

// Reads back the durable START_INTENT of the start about to be requested. undefined = no trusted intent.
function trustedIntent(capability: object): TrustedIntent | undefined {
  const c = CAPABILITIES.get(capability);
  if (c === undefined || !capabilityLive(capability)) return undefined;
  const rb = c.journal.readBack();
  if (!rb.ok || rb.dev !== c.dev || rb.ino !== c.ino || rb.session !== c.session || rb.runId !== c.runId || rb.text === '') return undefined;
  const last = JSON.parse(rb.text.slice(0, -1).split('\n').pop() as string) as { event?: unknown; session?: unknown; recordId?: unknown; command?: unknown; digest?: unknown; runId?: unknown };
  if (last.event !== 'START_INTENT' || last.session !== c.session || last.runId !== c.runId || last.command !== HS01_COMMAND.file || typeof last.recordId !== 'number' || typeof last.digest !== 'string') return undefined;
  if (last.digest !== rb.replay.last) return undefined;
  const rec = rb.replay.records.find((x) => x.session === c.session && x.recordId === last.recordId);
  if (rec === undefined || rec.events.length !== 1) return undefined;
  return Object.freeze({ session: c.session, recordId: last.recordId, command: HS01_COMMAND.file, runId: c.runId, intentDigest: last.digest });
}

export interface Hs01WorkingDirectoryContract {
  // The approved test root: absolute, canonical, directly inside `tmpdir`.
  readonly path: string;
  // realpath(os.tmpdir()) of the run (the binding does not read the environment).
  readonly tmpdir: string;
  readonly repositoryRoot: string;
  // The uid that must own the root.
  readonly uid: number;
}

export const HS01_CONTRACT_RULES = Object.freeze([
  'contract_invalid',
  'operations_invalid',
  'intent_source_invalid',
  'root_not_absolute',
  'root_path_traversal',
  'root_not_in_tmpdir',
  'root_not_test_root',
  'root_inside_private_evidence',
  'root_overlaps_repository',
  'root_unverifiable',
  'root_not_canonical',
  'root_symbolic_link',
  'root_not_directory',
  'root_not_owner',
  'root_not_owner_only',
] as const);
export type Hs01ContractRule = (typeof HS01_CONTRACT_RULES)[number];

const isNormalAbsolute = (p: unknown): p is string => typeof p === 'string' && p.startsWith('/') && p.length > 1 && !p.endsWith('/') && !p.includes('\0') && p.split('/').slice(1).every((seg) => seg !== '' && seg !== '.' && seg !== '..');
const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const within = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

function rootRules(c: Hs01WorkingDirectoryContract, id: DirectoryIdentity | undefined): Hs01ContractRule[] {
  const rules: Hs01ContractRule[] = [];
  if (id === undefined) return ['root_unverifiable'];
  if (id.realpath !== c.path) rules.push('root_not_canonical');
  if (id.isSymbolicLink) rules.push('root_symbolic_link');
  if (!id.isDirectory) rules.push('root_not_directory');
  if (id.uid !== c.uid) rules.push('root_not_owner');
  if ((id.mode & 0o777) !== 0o700) rules.push('root_not_owner_only');
  return rules;
}

function inspect(ops: Hs01OsOperations, path: string): DirectoryIdentity | undefined {
  try {
    const id = ops.inspectDirectory(path);
    return typeof id === 'object' && id !== null && typeof id.dev === 'string' && typeof id.ino === 'string' ? Object.freeze({ ...id }) : undefined;
  } catch {
    return undefined;
  }
}

function hs01Spec(spec: ProcessRunSpec): boolean {
  if (!validSpec(spec) || typeof spec !== 'object' || spec === null) return false;
  const keys = Object.keys(spec).sort().join(',');
  const env = spec.env as Record<string, string>;
  return (
    keys === 'args,env,file,graceMs,killReapBoundMs,maxStderrBytes,maxStdoutBytes,shell,stdin,timeoutMs' &&
    spec.file === HS01_COMMAND.file &&
    spec.args.length === 0 &&
    Object.keys(env).join(',') === 'LC_ALL' &&
    env.LC_ALL === 'C'
  );
}

class Hs01ProcessPrimitive implements AsyncProcessPrimitive {
  readonly #ops: Hs01OsOperations;
  readonly #contract: Hs01WorkingDirectoryContract;
  readonly #identity: DirectoryIdentity;
  readonly #observe: Observe;
  readonly #intent: Hs01IntentSource | object;
  readonly #real: boolean;
  #started = false;
  constructor(ops: Hs01OsOperations, contract: Hs01WorkingDirectoryContract, identity: DirectoryIdentity, observe: Observe, intent: Hs01IntentSource | object, real: boolean) {
    this.#real = real;
    this.#ops = ops;
    this.#contract = contract;
    this.#identity = identity;
    this.#observe = observe;
    this.#intent = intent;
  }
  requestStart(spec: ProcessRunSpec): StartTicket {
    const refuse = (reason: string): StartTicket => {
      this.#observe('START_REFUSED', { reason });
      return { outcome: Promise.resolve({ kind: 'NO_CHILD' as const }) };
    };
    this.#observe('START_REQUESTED');
    if (this.#started) return refuse('start_count_exceeded');
    if (!hs01Spec(spec)) return refuse('spec_not_hs01');
    // The root right before the start: same identity as when the primitive was created.
    const now = inspect(this.#ops, this.#contract.path);
    const rules = rootRules(this.#contract, now);
    if (rules.length > 0) return refuse(`root_rejected:${rules.join(',')}`);
    if (now === undefined || now.dev !== this.#identity.dev || now.ino !== this.#identity.ino) return refuse('root_identity_changed');
    // The durable START_INTENT of exactly this start, used once.
    let intent: Hs01IntentIdentity | undefined;
    let trusted: TrustedIntent | undefined;
    const source = typeof this.#intent === 'function' ? 'CALLER_FUNCTION' : 'JOURNAL_CAPABILITY';
    // REAL operations accept only the journal-backed capability (never a caller function).
    if (this.#real && source !== 'JOURNAL_CAPABILITY') return refuse('intent_source_not_trusted');
    try {
      if (typeof this.#intent === 'function') {
        const i = (this.#intent as Hs01IntentSource)();
        intent = typeof i === 'object' && i !== null ? Object.freeze({ session: i.session, recordId: i.recordId, command: i.command }) : undefined;
      } else {
        trusted = trustedIntent(this.#intent);
        intent = trusted;
      }
    } catch {
      intent = undefined;
    }
    if (intent === undefined || typeof intent.session !== 'string' || !/^[0-9a-f]{16}$/.test(intent.session) || !Number.isSafeInteger(intent.recordId) || intent.recordId < 1 || intent.command !== HS01_COMMAND.file)
      return refuse('no_durable_intent');
    const intentKey = `${intent.session}:${intent.recordId}`;
    // Unique across every HS-01 primitive of this process: one durable intent authorises at most one start.
    if (BOUND_INTENTS.has(intentKey)) return refuse('intent_already_used');
    BOUND_INTENTS.add(intentKey);
    this.#started = true;
    // The journal must still be writable right before the start (closed / broken after the intent: no start).
    if (source === 'JOURNAL_CAPABILITY' && !capabilityLive(this.#intent as object)) return refuse('journal_not_writable');
    this.#observe('START_INTENT_BOUND', { session: intent.session, recordId: intent.recordId, command: intent.command, source, ...(trusted !== undefined ? { runId: trusted.runId, intentDigest: trusted.intentDigest } : {}) });
    const options: StartChildOptions = Object.freeze({ shell: false, detached: true, stdio: Object.freeze(['ignore', 'pipe', 'pipe'] as const), env: Object.freeze({ LC_ALL: 'C' }), windowsHide: true, cwd: this.#contract.path });
    this.#observe('PROCESS_GROUP_CONFIGURED', { detached: options.detached });
    this.#observe('CHILD_CWD_CONFIGURED', { cwd: options.cwd ?? '' });
    return launch(this.#ops, spec, options, Object.freeze({ signals: 'PROBE_ONLY' as const, maxProbes: HS01_MAX_GROUP_PROBES, observe: this.#observe }), true, Object.freeze({ intentSession: intent.session, intentRecordId: intent.recordId }));
  }
}

// Creates the binding. Default operations are the real ones (never called in this scope); tests inject fakes.
export function createNodeProcessPrimitive(operations: OsProcessOperations = REAL_OPERATIONS): AsyncProcessPrimitive {
  const p = new NodeProcessPrimitive(operations);
  PROVENANCE.set(p, Object.freeze({ factory: 'GENERIC' as const, operations: operations === REAL_OPERATIONS ? ('REAL' as const) : ('INJECTED' as const), primitiveId: (COUNTER.next += 1) }));
  return p;
}

// WP-M1-L2 Stage 1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY): the generic start with one fixed working
// directory, the run root of one local synthetic trial. The generic primitive above and the HS-01 primitive are unchanged.
// The run root must be exactly <tmpdir>/phantom-local-synthetic-<suffix> (absolute, one segment below the given tmpdir, no
// '.', '..', empty segment or NUL); anything else gives no primitive. The caller (local-synthetic-real-port.ts) creates and
// checks that directory itself; the child gets it as its cwd, the parent's working directory is never changed.
//
// WP-M1-L2-A1 (execution boundary): two factories, no default operations.
//   createRunRootProcessPrimitive(root, tmpdir, operations)  the caller's operations only (tests: fake operations). It
//       cannot reach REAL_OPERATIONS; a real start would need the caller's own process module (statically excluded:
//       only this module imports node:child_process).
//   createRealRunRootProcessPrimitive(root, tmpdir)           the real operations, refused while
//       LOCAL_RUN_ROOT_REAL_START_AUTHORIZED is false (here, in the module that holds the real operations, whatever the
//       caller is). The local process port additionally refuses before it asks (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED).
// runRootPrimitiveOrigin tells a run-root primitive of this module (REAL / INJECTED) from anything else.
export const LOCAL_RUN_ROOT_PREFIX = 'phantom-local-synthetic-';
export const LOCAL_RUN_ROOT_REAL_START_AUTHORIZED = false as const;
const RUN_ROOT_SUFFIX = /^[A-Za-z0-9]{6,32}$/;
const cleanAbsolute = (p: string) => typeof p === 'string' && p.startsWith('/') && p.length > 1 && !p.includes('\0') && !p.endsWith('/') && p.slice(1).split('/').every((x) => x !== '' && x !== '.' && x !== '..');
export function isLocalRunRoot(runRoot: string, tmpdir: string): boolean {
  if (!cleanAbsolute(runRoot) || !cleanAbsolute(tmpdir) || !runRoot.startsWith(`${tmpdir}/${LOCAL_RUN_ROOT_PREFIX}`)) return false;
  const rest = runRoot.slice(tmpdir.length + 1);
  return !rest.includes('/') && RUN_ROOT_SUFFIX.test(rest.slice(LOCAL_RUN_ROOT_PREFIX.length));
}
const RUN_ROOT_ORIGINS = new WeakMap<object, 'REAL' | 'INJECTED'>();
class RunRootProcessPrimitive implements AsyncProcessPrimitive {
  readonly #ops: OsProcessOperations;
  readonly #root: string;
  constructor(ops: OsProcessOperations, root: string) {
    this.#ops = ops;
    this.#root = root;
  }
  // The generic checks, no cwd of the spec's own, and every argument an absolute path inside the run root.
  requestStart(spec: ProcessRunSpec): StartTicket {
    if (!validSpec(spec) || Object.hasOwn(spec, 'cwd') || !spec.args.every((a) => a.startsWith(`${this.#root}/`) && cleanAbsolute(a))) return { outcome: Promise.resolve({ kind: 'NO_CHILD' as const }) };
    return launch(this.#ops, spec, Object.freeze({ shell: false, detached: true, stdio: Object.freeze(['ignore', 'pipe', 'pipe'] as const), env: Object.freeze({ ...spec.env }), windowsHide: true, cwd: this.#root }), GENERIC_MODE, false);
  }
}
const runRootPrimitive = (operations: OsProcessOperations, runRoot: string, origin: 'REAL' | 'INJECTED'): AsyncProcessPrimitive => {
  const p = new RunRootProcessPrimitive(operations, runRoot);
  RUN_ROOT_ORIGINS.set(p, origin);
  return p;
};
export function createRunRootProcessPrimitive(runRoot: string, tmpdir: string, operations: OsProcessOperations): AsyncProcessPrimitive | undefined {
  if (!isLocalRunRoot(runRoot, tmpdir) || typeof operations !== 'object' || operations === null) return undefined;
  return runRootPrimitive(operations, runRoot, 'INJECTED');
}
export function createRealRunRootProcessPrimitive(runRoot: string, tmpdir: string): AsyncProcessPrimitive | undefined {
  if (!(LOCAL_RUN_ROOT_REAL_START_AUTHORIZED as boolean)) return undefined;
  if (!isLocalRunRoot(runRoot, tmpdir)) return undefined;
  return runRootPrimitive(REAL_OPERATIONS, runRoot, 'REAL');
}
export function runRootPrimitiveOrigin(primitive: unknown): 'REAL' | 'INJECTED' | undefined {
  if (typeof primitive !== 'object' || primitive === null) return undefined;
  const o = RUN_ROOT_ORIGINS.get(primitive);
  return o !== undefined && Object.getPrototypeOf(primitive) === RunRootProcessPrimitive.prototype && Object.isFrozen(RunRootProcessPrimitive.prototype) && !Object.hasOwn(primitive, 'requestStart') ? o : undefined;
}

const FROZEN_PROTOTYPES = Object.freeze([Object.freeze(NodeProcessPrimitive.prototype), Object.freeze(Hs01ProcessPrimitive.prototype), Object.freeze(RunRootProcessPrimitive.prototype)]);

export type Hs01PrimitiveResult = { readonly ok: true; readonly primitive: AsyncProcessPrimitive; readonly trace: object } | { readonly ok: false; readonly rules: readonly Hs01ContractRule[] };

// HS-01 only. No default operations: REAL_OPERATIONS is not exported, so in this scope every HS-01 primitive uses
// injected (fake) operations and its provenance is INJECTED. The returned trace is an opaque token (bindingTraceOf).
export function createHs01ProcessPrimitive(operations: Hs01OsOperations, contract: Hs01WorkingDirectoryContract, intentSource: Hs01IntentSource | object): Hs01PrimitiveResult {
  // A caller function (fake operations only, recorded as CALLER_FUNCTION) or an issued journal capability.
  if (typeof intentSource !== 'function' && !(typeof intentSource === 'object' && intentSource !== null && CAPABILITIES.has(intentSource))) return { ok: false, rules: ['intent_source_invalid'] };
  if (typeof operations !== 'object' || operations === null || typeof operations.startChild !== 'function' || typeof operations.signalGroup !== 'function' || typeof operations.inspectDirectory !== 'function')
    return { ok: false, rules: ['operations_invalid'] };
  const checked = checkHs01Contract(operations, contract);
  if (!checked.ok) return checked;
  const { c, identity } = checked;
  const provenance: BindingProvenance = Object.freeze({ factory: 'HS01' as const, operations: (operations as unknown) === REAL_OPERATIONS ? ('REAL' as const) : ('INJECTED' as const), primitiveId: (COUNTER.next += 1) });
  const events: BindingEvent[] = [];
  const observe: Observe = (type, detail = {}) => {
    events.push(Object.freeze({ order: events.length + 1, type, primitiveId: provenance.primitiveId, detail: Object.freeze({ ...detail }) }));
  };
  // The first event of every HS-01 trace: the contract and identity this primitive will check and use as the child cwd.
  observe('CWD_CONTRACT_BOUND', { cwd: c.path, dev: identity.dev, ino: identity.ino, uid: identity.uid });
  const primitive = new Hs01ProcessPrimitive(operations, c, identity, observe, intentSource, provenance.operations === 'REAL');
  const trace = Object.freeze({});
  PROVENANCE.set(primitive, provenance);
  TRACES.set(trace, Object.freeze({ provenance, events }));
  return Object.freeze({ ok: true as const, primitive, trace });
}

// The narrow working-directory contract of HS-01 (shared by both HS-01 factories; identical rules and order).
function checkHs01Contract(operations: Hs01OsOperations, contract: Hs01WorkingDirectoryContract): { readonly ok: true; readonly c: Hs01WorkingDirectoryContract; readonly identity: DirectoryIdentity } | { readonly ok: false; readonly rules: readonly Hs01ContractRule[] } {
  if (typeof contract !== 'object' || contract === null || typeof contract.uid !== 'number' || !isNormalAbsolute(contract.tmpdir) || !isNormalAbsolute(contract.repositoryRoot)) return { ok: false, rules: ['contract_invalid'] };
  const c: Hs01WorkingDirectoryContract = Object.freeze({ path: contract.path, tmpdir: contract.tmpdir, repositoryRoot: contract.repositoryRoot, uid: contract.uid });
  const rules: Hs01ContractRule[] = [];
  if (typeof c.path !== 'string' || !c.path.startsWith('/')) return { ok: false, rules: ['root_not_absolute'] };
  if (!isNormalAbsolute(c.path)) rules.push('root_path_traversal');
  if (parentOf(c.path) !== c.tmpdir) rules.push('root_not_in_tmpdir');
  if (!baseOf(c.path).startsWith(HS01_ROOT_PREFIX)) rules.push('root_not_test_root');
  if (c.path.split('/').includes('.phantom-private')) rules.push('root_inside_private_evidence');
  if (within(c.path, c.repositoryRoot)) rules.push('root_overlaps_repository');
  const identity = rules.length === 0 ? inspect(operations, c.path) : undefined;
  if (rules.length === 0) rules.push(...rootRules(c, identity));
  if (rules.length > 0 || identity === undefined) return { ok: false, rules: Object.freeze(HS01_CONTRACT_RULES.filter((x) => rules.includes(x))) };
  return { ok: true, c, identity };
}

// --- HS-01 real OS wiring, Gate A (source only; Authorization TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY) ------------
// The real HS-01 path is wired up to (and excluding) the start: the real read-only directory inspection, the narrow
// contract, the journal-backed capability (WP1 / WP2 checks, the same as at a start) and the construction of the
// HS-01 primitive. Gate A blocks the start twice:
//   - statically: the primitive is built on HS01_GATE_A_OPERATIONS, whose startChild / signalGroup only throw (they
//     never reference the real start or signal); only inspectDirectory delegates to the real read-only inspection;
//   - dynamically: the primitive never leaves this function (the report is frozen data: no primitive, no function, no
//     trace), requestStart is never called and the capability is not consumed.
// The report is always REFUSED. A later gate (Gate B, separate human approval) is needed for any real start.
const HS01_GATE_A_OPERATIONS: Hs01OsOperations = Object.freeze({
  startChild: (): ChildLike => {
    throw new Error('hs01_gate_a_start_refused');
  },
  signalGroup: (): void => {
    throw new Error('hs01_gate_a_signal_refused');
  },
  inspectDirectory: (p: string): DirectoryIdentity => REAL_OPERATIONS.inspectDirectory(p),
});

export const HS01_GATE_A_RULES = Object.freeze(['gate_a_source_only', 'capability_invalid', 'capability_not_live', 'capability_readback_failed', 'contract_rejected'] as const);
export type Hs01GateARule = (typeof HS01_GATE_A_RULES)[number];
export interface Hs01GateAReport {
  readonly status: 'REFUSED';
  readonly gate: 'A';
  readonly rule: Hs01GateARule;
  readonly contractRules: readonly Hs01ContractRule[];
  readonly wiring: Readonly<{ capability: 'VERIFIED' | 'REJECTED'; contract: 'VERIFIED' | 'REJECTED' | 'NOT_CHECKED'; primitive: 'BUILT_NOT_RELEASED' | 'NOT_BUILT'; start: 'BLOCKED'; signals: 'BLOCKED' }>;
  readonly startRequests: 0;
}

const gateAReport = (rule: Hs01GateARule, capability: 'VERIFIED' | 'REJECTED', contract: 'VERIFIED' | 'REJECTED' | 'NOT_CHECKED', primitive: 'BUILT_NOT_RELEASED' | 'NOT_BUILT', contractRules: readonly Hs01ContractRule[] = []): Hs01GateAReport =>
  Object.freeze({ status: 'REFUSED' as const, gate: 'A' as const, rule, contractRules: Object.freeze([...contractRules]), wiring: Object.freeze({ capability, contract, primitive, start: 'BLOCKED' as const, signals: 'BLOCKED' as const }), startRequests: 0 as const });

// Never returns a primitive or anything callable; never starts, never signals. Always REFUSED in Gate A.
export function prepareHs01RealPrimitive(contract: Hs01WorkingDirectoryContract, capability: object): Hs01GateAReport {
  if (typeof capability !== 'object' || capability === null || !CAPABILITIES.has(capability)) return gateAReport('capability_invalid', 'REJECTED', 'NOT_CHECKED', 'NOT_BUILT');
  if (!capabilityLive(capability)) return gateAReport('capability_not_live', 'REJECTED', 'NOT_CHECKED', 'NOT_BUILT');
  const c0 = CAPABILITIES.get(capability) as CapabilityState;
  const rb = c0.journal.readBack();
  if (!rb.ok || rb.dev !== c0.dev || rb.ino !== c0.ino || rb.session !== c0.session || rb.runId !== c0.runId) return gateAReport('capability_readback_failed', 'REJECTED', 'NOT_CHECKED', 'NOT_BUILT');
  const checked = checkHs01Contract(HS01_GATE_A_OPERATIONS, contract);
  if (!checked.ok) return gateAReport('contract_rejected', 'VERIFIED', 'REJECTED', 'NOT_BUILT', checked.rules);
  // Built (real = true: only the journal capability is accepted) and dropped here; no provenance / trace is recorded.
  const built = new Hs01ProcessPrimitive(HS01_GATE_A_OPERATIONS, checked.c, checked.identity, () => undefined, capability, true);
  return gateAReport('gate_a_source_only', 'VERIFIED', 'VERIFIED', built instanceof Hs01ProcessPrimitive ? 'BUILT_NOT_RELEASED' : 'NOT_BUILT');
}

// Runtime provenance of a primitive made by this module: undefined for anything else (plain objects, Object.create of
// the prototype, proxies, subclasses, objects with an own requestStart, unfrozen prototypes).
export function bindingProvenanceOf(primitive: unknown): BindingProvenance | undefined {
  if (typeof primitive !== 'object' || primitive === null) return undefined;
  const p = PROVENANCE.get(primitive);
  if (p === undefined) return undefined;
  const proto = Object.getPrototypeOf(primitive);
  if (!FROZEN_PROTOTYPES.includes(proto) || !Object.isFrozen(proto) || Object.hasOwn(primitive, 'requestStart')) return undefined;
  return p;
}

// B2 HS-01 CWD preflight: true only when `trace` is the binding-issued trace of exactly this HS-01 primitive (the same
// provenance record: factory HS01, primitive id and operations kind). Look-alikes, proxies, copies, a generic primitive
// or another primitive's trace are false. Read-only.
export function bindingTracePairsWith(trace: unknown, primitive: unknown): boolean {
  if (typeof trace !== 'object' || trace === null) return false;
  const t = TRACES.get(trace);
  const p = bindingProvenanceOf(primitive);
  return t !== undefined && p !== undefined && t.provenance === p && p.factory === 'HS01' && t.provenance.primitiveId === p.primitiveId && t.provenance.operations === p.operations;
}

// A copy of a binding-issued trace (undefined for any object this module did not issue).
export function bindingTraceOf(trace: unknown): { readonly provenance: BindingProvenance; readonly events: readonly BindingEvent[] } | undefined {
  if (typeof trace !== 'object' || trace === null) return undefined;
  const t = TRACES.get(trace);
  return t === undefined ? undefined : Object.freeze({ provenance: t.provenance, events: Object.freeze([...t.events]) });
}
