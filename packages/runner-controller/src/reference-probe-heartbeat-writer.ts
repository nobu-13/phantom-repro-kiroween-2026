// HD-0036-B2-P2 (WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY, P2A): the Heartbeat Writer decision core of the Runner. Pure:
// every file operation goes through an injected append port (TEST: a fake); no production writer is bound
// (HEARTBEAT_WRITER_BOUND false; PRODUCTION is REFUSED before the port is asked). Heartbeat v1 (reference-probe-heartbeat.ts)
// is unchanged: the lines are nextHeartbeatLine's canonical JSON lines, written as they are.
//
// The writing contract:
//   - the file is created exclusively at the Runner's start (never replaced, truncated or renamed; an existing file is a
//     refusal: a restarted Runner never continues another session's chain)
//   - one session per writer, fixed at open; seq 0, 1, 2, ... only through nextHeartbeatLine (monotonic, chained)
//   - one line = one write request; any answer but all the line's bytes stops the writer for good (STOPPED): a partial
//     line stays a torn tail for the Watchdog to see (assessHeartbeat TORN_TAIL, a Human Gate), it is never completed,
//     retried or followed by another line. A stopped writer never restarts by itself.
//   - one close attempt (never repeated).
// What a line proves stays unchanged: integrity of the text against accidental change only. Anyone who can write the file
// can write a valid chain (authenticity NOT_PROVEN). Heartbeat v1 has no end declaration: nothing here declares, observes
// or proves the Runner's end (runnerEnd NOT_PROVEN). The heartbeat file path has no approved contract yet
// (HEARTBEAT_PATH_CONTRACT null; a normalized absolute path is required; HD-0036-B2-P2-D0 HD-4).
import { nextHeartbeatLine, type HeartbeatRecord } from './reference-probe-heartbeat.ts';
import { isNormalizedAbsolutePath } from './reference-probe-production-config.ts';

export const HEARTBEAT_WRITER_BOUND = false as const;
export const HEARTBEAT_PATH_CONTRACT = null;
export type HeartbeatCloseAnswer = 'CLOSED' | 'FAILED' | 'UNKNOWN';
export interface HeartbeatAppendPort {
  // Exclusive creation (O_CREAT | O_EXCL | O_NOFOLLOW | O_APPEND, owner-only, in production); the open handle.
  readonly createExclusive: (path: string) => { readonly status: 'CREATED'; readonly handle: object } | { readonly status: 'EXISTS' } | { readonly status: 'FAILED' };
  // One write request of exactly these bytes (no loop: a short write is a torn line).
  readonly writeOnce: (handle: object, bytes: Uint8Array) => { readonly status: 'WRITTEN' | 'DISK_FULL' | 'QUOTA_EXCEEDED' | 'FAILED'; readonly bytesWritten: number };
  readonly close: (handle: object) => HeartbeatCloseAnswer;
}
export interface HeartbeatWriterOpenRequest {
  readonly origin: unknown;
  readonly path: unknown;
  readonly runId: unknown;
  // 32 lower-case hex chosen by the Runner at its start (fixed for this writer).
  readonly session: unknown;
}
export type HeartbeatWriterStatus = 'OPEN' | 'STOPPED' | 'CLOSED';
export interface HeartbeatWriterResult {
  readonly status: 'OPEN' | 'WRITTEN' | 'STOPPED' | 'REFUSED' | 'CLOSED';
  readonly rules: readonly string[];
  readonly seq: number | undefined;
  // Bytes of a partial line the writer left behind (never completed).
  readonly tornTailPossible: boolean;
  readonly retry: 'NONE';
  readonly autoRestart: 'NONE';
  readonly authenticity: 'NOT_PROVEN';
  readonly runnerEnd: 'NOT_PROVEN';
}
export interface HeartbeatWriter { readonly heartbeatWriter: true }
interface WriterState { port: HeartbeatAppendPort; handle: object; runId: string; session: string; previous: HeartbeatRecord | undefined; status: HeartbeatWriterStatus; torn: boolean; closeAnswer: HeartbeatCloseAnswer | undefined }
const STATES = new WeakMap<object, WriterState>();
const SESSION = /^[0-9a-f]{32}$/;
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const PORT_OPS = ['createExclusive', 'writeOnce', 'close'] as const;
const result = (status: HeartbeatWriterResult['status'], rules: readonly string[], seq?: number, torn = false): HeartbeatWriterResult => Object.freeze({
  status, rules: Object.freeze([...new Set(rules)]), seq, tornTailPossible: torn, retry: 'NONE' as const, autoRestart: 'NONE' as const, authenticity: 'NOT_PROVEN' as const, runnerEnd: 'NOT_PROVEN' as const,
});

export function openHeartbeatWriter(request: HeartbeatWriterOpenRequest, port: HeartbeatAppendPort): { readonly result: HeartbeatWriterResult; readonly writer: HeartbeatWriter | undefined } {
  const r = (typeof request === 'object' && request !== null ? request : {}) as Partial<HeartbeatWriterOpenRequest>;
  const refuse = (rules: readonly string[]) => Object.freeze({ result: result('REFUSED', rules), writer: undefined });
  if (r.origin === 'PRODUCTION') return refuse(['production_heartbeat_writer_not_bound']);
  if (r.origin !== 'TEST') return refuse(['heartbeat_writer_origin_invalid']);
  const rules: string[] = [];
  if (!isNormalizedAbsolutePath(r.path)) rules.push('heartbeat_path_not_normalized_absolute');
  if (typeof r.runId !== 'string' || !RUN_ID.test(r.runId)) rules.push('heartbeat_run_id_invalid');
  if (typeof r.session !== 'string' || !SESSION.test(r.session)) rules.push('heartbeat_session_invalid');
  if (typeof port !== 'object' || port === null || PORT_OPS.some((k) => typeof (port as unknown as Record<string, unknown>)[k] !== 'function')) rules.push('heartbeat_port_absent');
  if (rules.length > 0) return refuse(rules);
  let c: unknown;
  try { c = port.createExclusive(r.path as string); } catch { return refuse(['heartbeat_create_threw']); }
  const a = c as Record<string, unknown>;
  if (a?.status === 'EXISTS' && Object.keys(a).length === 1) return refuse(['heartbeat_file_exists_never_replaced']);
  if (a?.status !== 'CREATED' || Object.keys(a).sort().join(',') !== 'handle,status' || typeof a.handle !== 'object' || a.handle === null) return refuse(['heartbeat_create_failed']);
  const writer: HeartbeatWriter = Object.freeze({ heartbeatWriter: true as const });
  STATES.set(writer, { port, handle: a.handle as object, runId: r.runId as string, session: r.session as string, previous: undefined, status: 'OPEN', torn: false, closeAnswer: undefined });
  return Object.freeze({ result: result('OPEN', []), writer });
}

// One heartbeat line at the Runner's monotonic time. A writer that is not OPEN writes nothing.
export function writeHeartbeatLine(writer: unknown, monotonicMs: unknown): HeartbeatWriterResult {
  const s = typeof writer === 'object' && writer !== null ? STATES.get(writer) : undefined;
  if (s === undefined) return result('REFUSED', ['heartbeat_writer_not_issued']);
  if (s.status !== 'OPEN') return result('REFUSED', [s.status === 'STOPPED' ? 'heartbeat_writer_stopped' : 'heartbeat_writer_closed'], s.previous?.seq, s.torn);
  const stop = (rules: readonly string[], torn: boolean) => { s.status = 'STOPPED'; s.torn = s.torn || torn; return result('STOPPED', rules, s.previous?.seq, s.torn); };
  const next = typeof monotonicMs === 'number' ? nextHeartbeatLine(s.previous, { runId: s.runId, session: s.session, monotonicMs }) : undefined;
  if (next === undefined) return stop(['heartbeat_line_invalid'], false);
  const bytes = new TextEncoder().encode(next.line);
  let w: unknown;
  try { w = s.port.writeOnce(s.handle, bytes); } catch { return stop(['heartbeat_write_threw'], true); }
  const a = w as Record<string, unknown>;
  const ok = typeof a === 'object' && a !== null && Object.keys(a).sort().join(',') === 'bytesWritten,status' && typeof a.bytesWritten === 'number' &&
    Number.isSafeInteger(a.bytesWritten) && a.bytesWritten >= 0 && a.bytesWritten <= bytes.length && ['WRITTEN', 'DISK_FULL', 'QUOTA_EXCEEDED', 'FAILED'].includes(a.status as string);
  if (!ok) return stop(['heartbeat_write_answer_invalid'], true);
  const n = a.bytesWritten as number;
  if (a.status === 'DISK_FULL') return stop(['heartbeat_disk_full'], n > 0);
  if (a.status === 'QUOTA_EXCEEDED') return stop(['heartbeat_quota_exceeded'], n > 0);
  if (a.status === 'FAILED') return stop(['heartbeat_write_failed'], n > 0);
  if (n !== bytes.length) return stop(['heartbeat_partial_write'], n > 0);
  s.previous = next.record;
  return result('WRITTEN', [], next.record.seq);
}

// The one close attempt (never repeated). A writer is closed once, whatever its status.
export function closeHeartbeatWriter(writer: unknown): HeartbeatWriterResult {
  const s = typeof writer === 'object' && writer !== null ? STATES.get(writer) : undefined;
  if (s === undefined) return result('REFUSED', ['heartbeat_writer_not_issued']);
  if (s.closeAnswer !== undefined) return result('REFUSED', ['heartbeat_writer_close_already_attempted'], s.previous?.seq, s.torn);
  let a: unknown;
  try { a = s.port.close(s.handle); } catch { a = 'UNKNOWN'; }
  s.closeAnswer = a === 'CLOSED' || a === 'FAILED' ? a : 'UNKNOWN';
  s.status = 'CLOSED';
  return result('CLOSED', s.closeAnswer === 'CLOSED' ? [] : [`heartbeat_close_${s.closeAnswer === 'FAILED' ? 'failed' : 'unknown'}`], s.previous?.seq, s.torn);
}
