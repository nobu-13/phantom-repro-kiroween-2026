// Real Lima transport over an injected process adapter (B2 real execution readiness, code only).
// Authorization TASK_B_B2_REAL_READINESS_CODE_ONLY: the transport logic exists, but nothing here can start a program.
// The process adapter (the only part that would call an operating-system process API) is an interface; src contains no
// implementation of it and imports no child process module. Only fake adapters registered by src/testing/ are accepted,
// and the synchronous production construction is retired (no gated synchronous transport can exist).
//
// Contract with the adapter (one command at a time, synchronous, no shell):
//   spec:    file (the validated limactl path), args, env (exact, never inherited), shell = false, stdin = ignore,
//            timeoutMs, graceMs, killReapBoundMs, maxStdoutBytes, maxStderrBytes.
//   stop:    at timeoutMs send SIGTERM; after graceMs send SIGKILL; then reap; the whole stop is bounded by
//            timeoutMs + graceMs + killReapBoundMs.
//   outcome: the adapter reports facts only (started, exit code or signal, timedOut, termSent, killSent, reaped,
//            output and truncation, elapsedMs). The transport checks them for consistency and classifies them into a
//            closed reason; contradictory or incomplete facts are an adapter contract violation (fail-closed).
import { isPlainDataRecord } from './canonical-digest.ts';
import { buildLimaCommand, LIMA_OPERATIONS, MAX_COMMAND_OUTPUT_BYTES, type LimaCommand, type LimaCommandContext, type LimaOperation, type TransportResult } from './lima-command.ts';
import { isTestProcessAdapter } from './transport-authority.ts';

export interface ProcessRunSpec {
  readonly file: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly shell: false;
  readonly stdin: 'ignore';
  readonly timeoutMs: number;
  readonly graceMs: number;
  readonly killReapBoundMs: number;
  readonly maxStdoutBytes: number;
  readonly maxStderrBytes: number;
}

export interface ProcessOutcome {
  readonly started: boolean;
  // How the process ended, when it was reaped: an exit code or a signal name. null when not reaped / never started.
  readonly exit: { readonly code: number } | { readonly signal: string } | null;
  readonly timedOut: boolean;
  readonly termSent: boolean;
  readonly killSent: boolean;
  readonly reaped: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
  readonly elapsedMs: number;
}

export interface ProcessAdapter {
  run(spec: ProcessRunSpec): unknown;
}

export const PROCESS_REASONS = Object.freeze([
  'EXITED_ZERO',
  'EXITED_NONZERO',
  'KILLED_BY_SIGNAL',
  'TIMED_OUT_TERMINATED',
  'TIMED_OUT_KILLED',
  'STOP_BOUND_EXCEEDED',
  'REAP_UNCONFIRMED',
  'OUTPUT_LIMIT_EXCEEDED',
  'START_FAILED',
  'ADAPTER_CONTRACT_VIOLATION',
  'ADAPTER_THREW',
  'COMMAND_REJECTED',
  'EXECUTION_NOT_AUTHORIZED',
  // B2 async boundary hardening: the run cancellation stopped the command (the child was reaped). Never a success.
  'CANCELLED',
  // B2 OS binding safety closure: process ownership. None of these is ever a success, and each one (with
  // REAP_UNCONFIRMED and ADAPTER_THREW) means a child may still exist or a resource may still be held.
  'CHILD_STATE_UNKNOWN',
  'GROUP_STATE_UNCONFIRMED',
  'RELEASE_FAILED',
  'OUTPUT_UNAVAILABLE',
] as const);
export type ProcessReason = (typeof PROCESS_REASONS)[number];

export interface ProcessClassification {
  readonly reason: ProcessReason;
  readonly result: TransportResult;
}

export const STOP_POLICY = Object.freeze({ graceMs: 2000, killReapBoundMs: 5000 });

const OUTCOME_FIELDS = 'elapsedMs,exit,killSent,reaped,started,stderr,stderrTruncated,stdout,stdoutTruncated,termSent,timedOut';
const failed = (reason: ProcessReason): ProcessClassification => Object.freeze({ reason, result: Object.freeze({ status: 'FAILED_TO_RUN' as const }) });
const timedOut = (reason: ProcessReason): ProcessClassification => Object.freeze({ reason, result: Object.freeze({ status: 'TIMED_OUT' as const }) });

// Pure: classifies what the adapter reported for this spec into a closed reason and a TransportResult.
export function classifyProcessOutcome(spec: ProcessRunSpec, raw: unknown): ProcessClassification {
  if (!isPlainDataRecord(raw) || Object.keys(raw).sort().join(',') !== OUTCOME_FIELDS) return failed('ADAPTER_CONTRACT_VIOLATION');
  const o = raw as unknown as ProcessOutcome;
  const bools = [o.started, o.timedOut, o.termSent, o.killSent, o.reaped, o.stdoutTruncated, o.stderrTruncated];
  if (!bools.every((b) => typeof b === 'boolean')) return failed('ADAPTER_CONTRACT_VIOLATION');
  if (typeof o.stdout !== 'string' || typeof o.stderr !== 'string') return failed('ADAPTER_CONTRACT_VIOLATION');
  if (typeof o.elapsedMs !== 'number' || !Number.isSafeInteger(o.elapsedMs) || o.elapsedMs < 0) return failed('ADAPTER_CONTRACT_VIOLATION');
  let exitCode: number | undefined;
  let exitSignal: string | undefined;
  if (o.exit !== null) {
    if (!isPlainDataRecord(o.exit)) return failed('ADAPTER_CONTRACT_VIOLATION');
    const keys = Object.keys(o.exit).join(',');
    const e = o.exit as Record<string, unknown>;
    if (keys === 'code' && typeof e.code === 'number' && Number.isSafeInteger(e.code) && e.code >= 0 && e.code <= 255) exitCode = e.code;
    else if (keys === 'signal' && typeof e.signal === 'string' && /^SIG[A-Z0-9]{1,10}$/.test(e.signal)) exitSignal = e.signal;
    else return failed('ADAPTER_CONTRACT_VIOLATION');
  }
  if (!o.started) {
    // Nothing ran: every other fact must be empty.
    if (o.exit !== null || o.timedOut || o.termSent || o.killSent || o.reaped || o.stdout !== '' || o.stderr !== '') return failed('ADAPTER_CONTRACT_VIOLATION');
    return failed('START_FAILED');
  }
  if (o.killSent && !o.termSent) return failed('ADAPTER_CONTRACT_VIOLATION');
  if ((o.termSent || o.killSent) && !o.timedOut) return failed('ADAPTER_CONTRACT_VIOLATION');
  if (!o.reaped || o.exit === null) return o.reaped ? failed('ADAPTER_CONTRACT_VIOLATION') : failed('REAP_UNCONFIRMED');
  const stopBound = spec.timeoutMs + spec.graceMs + spec.killReapBoundMs;
  if (o.timedOut) {
    if (!o.termSent) return failed('ADAPTER_CONTRACT_VIOLATION');
    if (o.elapsedMs < spec.timeoutMs) return failed('ADAPTER_CONTRACT_VIOLATION');
    if (o.elapsedMs > stopBound) return failed('STOP_BOUND_EXCEEDED');
    if (o.killSent) return exitSignal === 'SIGKILL' || exitCode !== undefined ? timedOut('TIMED_OUT_KILLED') : failed('ADAPTER_CONTRACT_VIOLATION');
    return timedOut('TIMED_OUT_TERMINATED');
  }
  if (o.elapsedMs > spec.timeoutMs) return failed('ADAPTER_CONTRACT_VIOLATION');
  const outBytes = Buffer.byteLength(o.stdout, 'utf8');
  const errBytes = Buffer.byteLength(o.stderr, 'utf8');
  if (o.stdoutTruncated || o.stderrTruncated || outBytes > spec.maxStdoutBytes || errBytes > spec.maxStderrBytes) return failed('OUTPUT_LIMIT_EXCEEDED');
  if (exitSignal !== undefined) return failed('KILLED_BY_SIGNAL');
  const code = exitCode as number;
  return Object.freeze({
    reason: code === 0 ? ('EXITED_ZERO' as const) : ('EXITED_NONZERO' as const),
    result: Object.freeze({ status: 'EXITED' as const, exitCode: code, stdout: o.stdout, stderr: o.stderr }),
  });
}

// Rebuilds the command from its own arguments and requires an exact match, so only commands that buildLimaCommand
// would produce for this context reach the adapter.
export function commandMatchesContext(context: LimaCommandContext, command: unknown): boolean {
  if (!isPlainDataRecord(command) || Object.keys(command).sort().join(',') !== 'argv,env,op,timeoutMs') return false;
  const c = command as unknown as LimaCommand;
  if (!(LIMA_OPERATIONS as readonly unknown[]).includes(c.op) || !Array.isArray(c.argv) || !c.argv.every((a) => typeof a === 'string')) return false;
  const op = c.op as LimaOperation;
  const args = op === 'create' ? { vmName: c.argv[4], configPath: c.argv[5] } : op === 'start' || op === 'delete' ? { vmName: c.argv[3] } : {};
  const rebuilt = buildLimaCommand(context, op, args as { vmName?: string; configPath?: string });
  if (!rebuilt.ok) return false;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return same(rebuilt.command.argv, c.argv) && same(rebuilt.command.env, c.env) && rebuilt.command.timeoutMs === c.timeoutMs && isPlainDataRecord(c.env);
}

// Stage 2B WP6-1c (N-P1-11): module-private construction token (see async-process-transport.ts). Only withTestAdapter
// holds it; a construction without it throws before any authority is assigned.
const CONSTRUCT = Symbol('real-lima-transport');

export class RealLimaTransport {
  readonly kind = 'real' as const;
  readonly #adapter: ProcessAdapter;
  readonly #context: LimaCommandContext;
  readonly classifications: ProcessClassification[] = [];
  // Stage 2B WP6-1a: the only authority of this class is a private field (REAL_WITH_TEST_ADAPTER). A copy, a Proxy or
  // an Object.create(prototype) look-alike has no authority; no gated synchronous transport can be built.
  readonly #authority: 'REAL_WITH_TEST_ADAPTER';

  private constructor(token: symbol, adapter: ProcessAdapter, context: LimaCommandContext, authority: 'REAL_WITH_TEST_ADAPTER') {
    if (token !== CONSTRUCT) throw new Error('real_lima_transport_constructed_outside_factory');
    this.#adapter = adapter;
    this.#context = context;
    this.#authority = authority;
  }

  // Production construction of the SYNCHRONOUS transport: RETIRED (B2 async boundary hardening). A synchronous adapter
  // cannot supervise a child process correctly, so no gated synchronous transport is ever built, whatever the flags
  // and the decision. The real transport is AsyncRealLimaTransport (async-process-transport.ts).
  static fromExecutionDecision(_adapter: ProcessAdapter, _context: LimaCommandContext, _decision: unknown): RealLimaTransport {
    throw new Error('real_transport_not_authorized:sync_transport_retired');
  }

  // Internal: the real transport logic over a registered fake adapter (src/testing/ only).
  static withTestAdapter(adapter: ProcessAdapter, context: LimaCommandContext): RealLimaTransport {
    if (!isTestProcessAdapter(adapter)) throw new Error('process_adapter_not_registered_for_tests');
    return new RealLimaTransport(CONSTRUCT, adapter, context, 'REAL_WITH_TEST_ADAPTER');
  }

  // Brand-checked read of the private authority (undefined for anything not constructed by this class).
  static authorityOf(t: unknown): 'REAL_WITH_TEST_ADAPTER' | undefined {
    return typeof t === 'object' && t !== null && #authority in t ? (t as RealLimaTransport).#authority : undefined;
  }

  #executionPermitted(): boolean {
    return this.#authority === 'REAL_WITH_TEST_ADAPTER' && isTestProcessAdapter(this.#adapter);
  }

  run(command: LimaCommand): TransportResult {
    const record = (c: ProcessClassification) => {
      this.classifications.push(c);
      return c.result;
    };
    if (!this.#executionPermitted()) return record(failed('EXECUTION_NOT_AUTHORIZED'));
    if (!commandMatchesContext(this.#context, command)) return record(failed('COMMAND_REJECTED'));
    const spec: ProcessRunSpec = Object.freeze({
      file: command.argv[0] as string,
      args: Object.freeze(command.argv.slice(1)),
      env: Object.freeze({ ...command.env }),
      shell: false as const,
      stdin: 'ignore' as const,
      timeoutMs: command.timeoutMs,
      graceMs: STOP_POLICY.graceMs,
      killReapBoundMs: STOP_POLICY.killReapBoundMs,
      maxStdoutBytes: MAX_COMMAND_OUTPUT_BYTES,
      maxStderrBytes: MAX_COMMAND_OUTPUT_BYTES,
    });
    let raw: unknown;
    try {
      raw = this.#adapter.run(spec);
    } catch {
      return record(failed('ADAPTER_THREW'));
    }
    return record(classifyProcessOutcome(spec, raw));
  }
}
