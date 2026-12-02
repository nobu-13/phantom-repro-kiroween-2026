// HD-0036-A WP-1 (WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY): the Heartbeat format of one Reference Probe run and its
// integrity check. Pure: the heartbeat text is passed in; nothing is read, written, timed or watched here. Writing the
// heartbeat (the Runner) and reading it (the external Watchdog) are bound to the host in HD-0036-B; neither exists here.
//
// Format phantom-repro/reference-probe-heartbeat/v1: one canonical JSON object per line, each line ending in "\n":
//   {v, runId, session, seq, monotonicMs, prev, digest}
//   v            the format id
//   runId        the probe run id (the same on every line)
//   session      32 lower-case hex, chosen by the Runner at its start; a different session in the middle of a file is a
//                restarted or a second writer (never accepted as the same run's liveness)
//   seq          0, 1, 2, ... without a gap
//   monotonicMs  the Runner's monotonic time when it wrote the line; never decreasing
//   prev         GENESIS for seq 0, otherwise the digest of the line before
//   digest       sha256 over the canonical JSON of the line without digest
// A torn final line (no newline) is reported, never read as a heartbeat.
//
// assessHeartbeat says what the text shows at the observer's monotonic time (the same observer's clock as the lines:
// the Runner and the Watchdog must share one monotonic clock, which only a host binding can make true; NOT_PROVEN
// here). Liveness is ALIVE only for a well-formed chain whose last line is younger than the timeout. A line that claims
// a time after the observer's time is FUTURE (a clock anomaly), never ALIVE. The chain proves integrity of the text
// against accidental change only; anyone who can write the file can write a valid chain (no authenticity).
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';

export const HEARTBEAT_FORMAT = 'phantom-repro/reference-probe-heartbeat/v1' as const;
export const MAX_HEARTBEAT_TEXT_BYTES = 1024 * 1024;
export interface HeartbeatRecord {
  readonly v: typeof HEARTBEAT_FORMAT;
  readonly runId: string;
  readonly session: string;
  readonly seq: number;
  readonly monotonicMs: number;
  readonly prev: string;
  readonly digest: string;
}
export const HEARTBEAT_RULES = Object.freeze([
  'heartbeat_text_invalid', 'heartbeat_text_too_large', 'heartbeat_line_not_json', 'heartbeat_line_not_canonical', 'heartbeat_fields_not_closed', 'heartbeat_format_unknown',
  'heartbeat_field_invalid', 'heartbeat_run_mismatch', 'heartbeat_session_changed', 'heartbeat_seq_gap', 'heartbeat_prev_mismatch', 'heartbeat_digest_mismatch',
  'heartbeat_monotonic_regression',
] as const);
export type HeartbeatRule = (typeof HEARTBEAT_RULES)[number];

const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const SESSION = /^[0-9a-f]{32}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const KEYS = 'digest,monotonicMs,prev,runId,seq,session,v';
const nonNeg = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const digestOf = (rest: Record<string, unknown>) => `sha256:${createHash('sha256').update(canonicalJson(rest) as string, 'utf8').digest('hex')}`;

// The next line of a heartbeat file (pure; for the future writer and the tests). Undefined for an invalid input.
export function nextHeartbeatLine(previous: HeartbeatRecord | undefined, input: { readonly runId: string; readonly session: string; readonly monotonicMs: number }): { readonly record: HeartbeatRecord; readonly line: string } | undefined {
  if (typeof input?.runId !== 'string' || !RUN_ID.test(input.runId) || typeof input.session !== 'string' || !SESSION.test(input.session) || !nonNeg(input.monotonicMs)) return undefined;
  if (previous !== undefined && (previous.runId !== input.runId || previous.session !== input.session || input.monotonicMs < previous.monotonicMs)) return undefined;
  const rest = { v: HEARTBEAT_FORMAT, runId: input.runId, session: input.session, seq: previous === undefined ? 0 : previous.seq + 1, monotonicMs: input.monotonicMs, prev: previous?.digest ?? 'GENESIS' };
  const record = Object.freeze({ ...rest, digest: digestOf(rest) });
  return Object.freeze({ record, line: `${canonicalJson(record) as string}\n` });
}

export type HeartbeatParse =
  | { readonly ok: true; readonly records: readonly HeartbeatRecord[]; readonly tailBytes: number }
  | { readonly ok: false; readonly rule: HeartbeatRule; readonly line: number };

export function parseHeartbeatText(text: unknown, runId: string): HeartbeatParse {
  const bad = (rule: HeartbeatRule, line: number): HeartbeatParse => Object.freeze({ ok: false as const, rule, line });
  if (typeof text !== 'string') return bad('heartbeat_text_invalid', -1);
  if (new TextEncoder().encode(text).length > MAX_HEARTBEAT_TEXT_BYTES) return bad('heartbeat_text_too_large', -1);
  const nl = text.lastIndexOf('\n');
  const complete = nl < 0 ? '' : text.slice(0, nl);
  const tailBytes = new TextEncoder().encode(text.slice(nl + 1)).length;
  const records: HeartbeatRecord[] = [];
  const lines = complete === '' ? [] : complete.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] as string;
    let r: unknown;
    try {
      r = JSON.parse(raw);
    } catch {
      return bad('heartbeat_line_not_json', i);
    }
    if (!isPlainDataRecord(r) || canonicalJson(r) !== raw) return bad('heartbeat_line_not_canonical', i);
    if (Object.keys(r).sort().join(',') !== KEYS) return bad('heartbeat_fields_not_closed', i);
    if (r.v !== HEARTBEAT_FORMAT) return bad('heartbeat_format_unknown', i);
    if (typeof r.runId !== 'string' || typeof r.session !== 'string' || !SESSION.test(r.session) || !nonNeg(r.seq) || !nonNeg(r.monotonicMs) || typeof r.prev !== 'string' ||
      typeof r.digest !== 'string' || !DIGEST.test(r.digest)) return bad('heartbeat_field_invalid', i);
    if (r.runId !== runId) return bad('heartbeat_run_mismatch', i);
    const before = records[records.length - 1];
    if (before !== undefined && r.session !== before.session) return bad('heartbeat_session_changed', i);
    if (r.seq !== records.length) return bad('heartbeat_seq_gap', i);
    if (r.prev !== (before?.digest ?? 'GENESIS')) return bad('heartbeat_prev_mismatch', i);
    const { digest, ...rest } = r;
    if (digest !== digestOf(rest)) return bad('heartbeat_digest_mismatch', i);
    if (before !== undefined && (r.monotonicMs as number) < before.monotonicMs) return bad('heartbeat_monotonic_regression', i);
    records.push(Object.freeze(r as unknown as HeartbeatRecord));
  }
  return Object.freeze({ ok: true as const, records: Object.freeze(records), tailBytes });
}

export interface HeartbeatAssessmentInput {
  readonly text: unknown;
  readonly runId: string;
  // The session the Watchdog recorded at the Runner's start (absent: not recorded, liveness UNVERIFIABLE).
  readonly expectedSession: unknown;
  readonly nowMonotonicMs: unknown;
  readonly timeoutMs: unknown;
}
export interface HeartbeatAssessment {
  readonly liveness: 'ALIVE' | 'NOT_ALIVE' | 'UNVERIFIABLE';
  readonly status: 'ALIVE' | 'STALE' | 'ABSENT' | 'INVALID' | 'FUTURE' | 'TORN_TAIL' | 'SESSION_UNKNOWN' | 'INPUT_INVALID';
  readonly rules: readonly string[];
  readonly lastSeq: number | undefined;
  readonly ageMs: number | undefined;
  // The Watchdog escalates on anything but ALIVE.
  readonly escalate: boolean;
  readonly authenticity: 'NOT_PROVEN';
  readonly sharedMonotonicClock: 'NOT_PROVEN';
}

export function assessHeartbeat(input: HeartbeatAssessmentInput): HeartbeatAssessment {
  const out = (liveness: HeartbeatAssessment['liveness'], status: HeartbeatAssessment['status'], rules: readonly string[], lastSeq?: number, ageMs?: number): HeartbeatAssessment => Object.freeze({
    liveness, status, rules: Object.freeze([...rules]), lastSeq, ageMs, escalate: liveness !== 'ALIVE', authenticity: 'NOT_PROVEN' as const, sharedMonotonicClock: 'NOT_PROVEN' as const,
  });
  if (!nonNeg(input?.nowMonotonicMs) || !(typeof input.timeoutMs === 'number' && Number.isSafeInteger(input.timeoutMs) && input.timeoutMs > 0) || typeof input.runId !== 'string' || !RUN_ID.test(input.runId))
    return out('UNVERIFIABLE', 'INPUT_INVALID', ['heartbeat_assessment_input_invalid']);
  if (input.text === undefined) return out('NOT_ALIVE', 'ABSENT', ['heartbeat_absent']);
  const parsed = parseHeartbeatText(input.text, input.runId);
  if (!parsed.ok) return out('UNVERIFIABLE', 'INVALID', [parsed.rule]);
  const last = parsed.records[parsed.records.length - 1];
  if (last === undefined) return out(parsed.tailBytes > 0 ? 'UNVERIFIABLE' : 'NOT_ALIVE', parsed.tailBytes > 0 ? 'TORN_TAIL' : 'ABSENT', [parsed.tailBytes > 0 ? 'heartbeat_torn_tail' : 'heartbeat_absent']);
  if (typeof input.expectedSession !== 'string' || !SESSION.test(input.expectedSession)) return out('UNVERIFIABLE', 'SESSION_UNKNOWN', ['heartbeat_expected_session_unknown'], last.seq);
  if (last.session !== input.expectedSession) return out('UNVERIFIABLE', 'INVALID', ['heartbeat_session_not_expected'], last.seq);
  // A torn tail after complete lines: the writer was interrupted mid-line; the complete lines are kept, but liveness is
  // not proven by a partial write.
  if (parsed.tailBytes > 0) return out('UNVERIFIABLE', 'TORN_TAIL', ['heartbeat_torn_tail'], last.seq);
  const now = input.nowMonotonicMs;
  if (last.monotonicMs > now) return out('UNVERIFIABLE', 'FUTURE', ['heartbeat_after_observer_time'], last.seq);
  const age = now - last.monotonicMs;
  if (age >= input.timeoutMs) return out('NOT_ALIVE', 'STALE', ['heartbeat_stale'], last.seq, age);
  return out('ALIVE', 'ALIVE', [], last.seq, age);
}
