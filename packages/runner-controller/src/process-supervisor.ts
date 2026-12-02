// Source-only preparation of the real process adapter (B2 pre-smoke hardening). This module contains the supervision
// logic a real OS adapter needs (timeout -> SIGTERM -> grace -> SIGKILL -> bounded reap, bounded output, release of
// every resource) written against a ProcessPrimitive interface. src contains NO ProcessPrimitive implementation and no
// child process API: the operating-system binding is deliberately not written in this scope.
//
// Why the OS binding is not written (Blocker, documented): ProcessAdapter.run and the Controller / backend / transport
// chain are synchronous. A correct TERM -> grace -> KILL sequence needs to wait for a child with a deadline while the
// child may ignore TERM; Node's synchronous child API cannot escalate signals while waiting, and any blocking wait
// workaround (worker threads, an atomic blocking wait) is itself a design decision about the trust boundary. Making the chain
// asynchronous, or choosing the blocking mechanism, needs a Human Decision before the real adapter can be written.
import type { ProcessAdapter, ProcessOutcome, ProcessRunSpec } from './process-transport.ts';

export type PrimitiveExit = { readonly exited: true; readonly exit: { readonly code: number } | { readonly signal: string } } | { readonly exited: false };

// What an OS binding would have to provide. Every method is bounded by the deadline it is given.
export interface ProcessPrimitive {
  // Starts file + args with the exact environment, no shell, stdin closed, stdout / stderr piped. Never throws for a
  // start failure (ok: false).
  start(spec: ProcessRunSpec): { readonly ok: true; readonly handle: unknown } | { readonly ok: false };
  // Waits until the process exited or `untilElapsedMs` (since start) passed.
  waitForExit(handle: unknown, untilElapsedMs: number): PrimitiveExit;
  // Sends a signal to the process group. false when it could not be sent.
  signal(handle: unknown, signal: 'SIGTERM' | 'SIGKILL'): boolean;
  // Output collected so far; the primitive stops reading after the byte limits and reports truncation.
  output(handle: unknown): { readonly stdout: string; readonly stderr: string; readonly stdoutTruncated: boolean; readonly stderrTruncated: boolean };
  elapsedMs(handle: unknown): number;
  // Releases pipes, file descriptors and the handle. Called exactly once, also after errors.
  release(handle: unknown): void;
}

const truncate = (text: string, max: number): { text: string; truncated: boolean } => {
  const bytes = Buffer.from(text, 'utf8');
  return bytes.length <= max ? { text, truncated: false } : { text: bytes.subarray(0, max).toString('utf8'), truncated: true };
};

// Runs one command under supervision and reports the facts for classifyProcessOutcome. It never decides success.
export function superviseProcess(primitive: ProcessPrimitive, spec: ProcessRunSpec): ProcessOutcome {
  const started = primitive.start(spec);
  if (!started.ok)
    return Object.freeze({ started: false, exit: null, timedOut: false, termSent: false, killSent: false, reaped: false, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, elapsedMs: 0 });
  const h = started.handle;
  try {
    let timedOut = false;
    let termSent = false;
    let killSent = false;
    let w = primitive.waitForExit(h, spec.timeoutMs);
    if (!w.exited) {
      timedOut = true;
      termSent = primitive.signal(h, 'SIGTERM');
      w = primitive.waitForExit(h, spec.timeoutMs + spec.graceMs);
      if (!w.exited) {
        killSent = primitive.signal(h, 'SIGKILL');
        w = primitive.waitForExit(h, spec.timeoutMs + spec.graceMs + spec.killReapBoundMs);
      }
    }
    const out = primitive.output(h);
    // Bounded memory even if a primitive returned more than the limit.
    const stdout = truncate(out.stdout, spec.maxStdoutBytes);
    const stderr = truncate(out.stderr, spec.maxStderrBytes);
    return Object.freeze({
      started: true,
      exit: w.exited ? w.exit : null,
      timedOut,
      termSent,
      killSent,
      reaped: w.exited,
      stdout: stdout.text,
      stderr: stderr.text,
      stdoutTruncated: out.stdoutTruncated || stdout.truncated,
      stderrTruncated: out.stderrTruncated || stderr.truncated,
      elapsedMs: primitive.elapsedMs(h),
    });
  } finally {
    primitive.release(h);
  }
}

// The real adapter shape: supervision over a primitive. Without an OS primitive (none exists in src) it cannot start
// anything; the transport additionally accepts only registered adapters.
export class SupervisedProcessAdapter implements ProcessAdapter {
  readonly #primitive: ProcessPrimitive;
  constructor(primitive: ProcessPrimitive) {
    this.#primitive = primitive;
  }
  run(spec: ProcessRunSpec): ProcessOutcome {
    return superviseProcess(this.#primitive, spec);
  }
}
