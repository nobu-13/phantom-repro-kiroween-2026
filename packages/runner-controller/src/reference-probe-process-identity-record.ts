// HD-0036-B1 (WP_D_PRODUCTION_BINDING_B1_CODE_ONLY): the schema of the Process Identity Record and its binding to the
// ownership journal. Pure: no writer exists (a future artifact, written by the Runner right after a start is confirmed;
// HD-0036-B0 section 7.2); this module builds and reads text only. Ownership Journal v1 and Manifest v1 are unchanged:
// the record is a separate artifact that names journal records by (session, recordId, attempt).
//
// Format phantom-repro reference-probe-process-identity/v1: one canonical JSON line per started process,
//   {v, seq, runId, session, recordId, attempt, pid, pgid, startTimeToken, bootSessionId, prev, digest}
// seq from 0 without gaps, prev GENESIS or the previous digest, digest the SHA-256 of the line without digest. The
// identity is (pid, start time, boot session); a pid alone identifies nothing. The start time comes from the process
// table at one second resolution (reference-probe-process-identity.ts): a pid reused within the same second cannot be
// told apart (pidReuseWithinOneSecond NOT_PROVEN). A detached child leads its own process group (pgid = pid).
//
// bindProcessIdentityRecords:
//   BOUND         every journal record with a confirmed start has exactly one identity line with the same pid, and every
//                 identity line names such a record
//   NOT_PROVEN    an identity is missing for a confirmed start, the record text has a torn final line, the journal does
//                 not replay, or the boot sessions differ between lines
//   INCONSISTENT  a broken chain, another run, a line without a confirmed journal start, a pid that is not the journal's,
//                 a group that is not led by the process, a duplicated line
// Even BOUND authorizes nothing: signalEligible is always false (no automatic signal from this record), the writer's
// authenticity is NOT_PROVEN (the same user can write a consistent record and journal).
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { replayOwnershipJournal } from './ownership-journal.ts';
import type { ProcessIdentity } from './reference-probe-recovery.ts';

export const PROCESS_IDENTITY_RECORD_VERSION = 'reference-probe-process-identity/v1' as const;
const GENESIS = 'GENESIS';
export interface ProcessIdentityLine {
  readonly v: typeof PROCESS_IDENTITY_RECORD_VERSION;
  readonly seq: number;
  readonly runId: string;
  readonly session: string;
  readonly recordId: number;
  readonly attempt: number;
  readonly pid: number;
  readonly pgid: number;
  readonly startTimeToken: string;
  readonly bootSessionId: string;
  readonly prev: string;
  readonly digest: string;
}
export type ProcessIdentityFields = Pick<ProcessIdentityLine, 'runId' | 'session' | 'recordId' | 'attempt' | 'pid' | 'pgid' | 'startTimeToken' | 'bootSessionId'>;
export interface ProcessIdentityBindingEntry {
  readonly session: string;
  readonly recordId: number;
  readonly attempt: number;
  readonly pid: number;
  readonly identity: ProcessIdentity | undefined;
  readonly status: 'BOUND' | 'IDENTITY_MISSING';
}
export interface ProcessIdentityBinding {
  readonly status: 'BOUND' | 'NOT_PROVEN' | 'INCONSISTENT';
  readonly rules: readonly string[];
  readonly bindings: readonly ProcessIdentityBindingEntry[];
  readonly startTimeResolution: 'ONE_SECOND';
  readonly pidReuseWithinOneSecond: 'NOT_PROVEN';
  readonly authenticity: 'NOT_PROVEN';
  readonly signalEligible: false;
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const SESSION = /^[0-9a-f]{16}$/;
const TOKEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const BOOT = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
const KEYS = 'attempt,bootSessionId,digest,pgid,pid,prev,recordId,runId,seq,session,startTimeToken,v';
const MAX_BYTES = 1024 * 1024;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
const digestOf = (r: Omit<ProcessIdentityLine, 'digest'>) => `sha256:${createHash('sha256').update(canonicalJson({ ...r }) as string, 'utf8').digest('hex')}`;
function fieldsValid(f: Partial<ProcessIdentityFields>): boolean {
  return typeof f.runId === 'string' && RUN_ID.test(f.runId) && typeof f.session === 'string' && SESSION.test(f.session) && positive(f.recordId) && positive(f.attempt) &&
    positive(f.pid) && positive(f.pgid) && typeof f.startTimeToken === 'string' && TOKEN.test(f.startTimeToken) && typeof f.bootSessionId === 'string' && BOOT.test(f.bootSessionId);
}

// The next line of a record (for tests and a future writer). undefined: a field is outside the schema.
export function nextProcessIdentityLine(previous: ProcessIdentityLine | undefined, fields: ProcessIdentityFields): { readonly line: string; readonly record: ProcessIdentityLine } | undefined {
  if (!fieldsValid(fields)) return undefined;
  const body = {
    v: PROCESS_IDENTITY_RECORD_VERSION, seq: previous === undefined ? 0 : previous.seq + 1, runId: fields.runId, session: fields.session, recordId: fields.recordId, attempt: fields.attempt,
    pid: fields.pid, pgid: fields.pgid, startTimeToken: fields.startTimeToken, bootSessionId: fields.bootSessionId, prev: previous === undefined ? GENESIS : previous.digest,
  };
  const record = Object.freeze({ ...body, digest: digestOf(body) });
  return Object.freeze({ line: `${canonicalJson(record)}\n`, record });
}

export type ProcessIdentityRecordParse =
  | { readonly ok: true; readonly lines: readonly ProcessIdentityLine[]; readonly tornTail: boolean }
  | { readonly ok: false; readonly rule: 'record_too_large' | 'record_line_malformed' | 'record_chain_broken' | 'record_digest_mismatch' | 'record_run_mismatch' };
export function parseProcessIdentityRecordText(text: unknown, runId: string): ProcessIdentityRecordParse {
  if (typeof text !== 'string') return { ok: false, rule: 'record_line_malformed' };
  if (new TextEncoder().encode(text).length > MAX_BYTES) return { ok: false, rule: 'record_too_large' };
  const nl = text.lastIndexOf('\n');
  const complete = nl < 0 ? '' : text.slice(0, nl);
  const tornTail = text.slice(nl + 1).length > 0;
  const lines: ProcessIdentityLine[] = [];
  let prev = GENESIS;
  for (const raw of complete === '' ? [] : complete.split('\n')) {
    let r: unknown;
    try { r = JSON.parse(raw); } catch { return { ok: false, rule: 'record_line_malformed' }; }
    if (!isPlainDataRecord(r) || Object.keys(r).sort().join(',') !== KEYS || canonicalJson(r) !== raw || r.v !== PROCESS_IDENTITY_RECORD_VERSION || !fieldsValid(r as Partial<ProcessIdentityFields>))
      return { ok: false, rule: 'record_line_malformed' };
    if (r.seq !== lines.length || r.prev !== prev) return { ok: false, rule: 'record_chain_broken' };
    const { digest, ...body } = r as unknown as ProcessIdentityLine;
    if (digest !== digestOf(body)) return { ok: false, rule: 'record_digest_mismatch' };
    if (r.runId !== runId) return { ok: false, rule: 'record_run_mismatch' };
    lines.push(r as unknown as ProcessIdentityLine);
    prev = digest;
  }
  return { ok: true, lines, tornTail };
}

export function bindProcessIdentityRecords(input: { readonly recordText: unknown; readonly journalText: unknown; readonly runId: unknown }): ProcessIdentityBinding {
  const inconsistent = new Set<string>();
  const unproven = new Set<string>();
  const bindings: ProcessIdentityBindingEntry[] = [];
  const out = (): ProcessIdentityBinding => Object.freeze({
    status: inconsistent.size > 0 ? 'INCONSISTENT' as const : unproven.size > 0 ? 'NOT_PROVEN' as const : 'BOUND' as const,
    rules: Object.freeze([...inconsistent, ...unproven].sort()), bindings: Object.freeze(bindings.map((b) => Object.freeze({ ...b }))),
    startTimeResolution: 'ONE_SECOND' as const, pidReuseWithinOneSecond: 'NOT_PROVEN' as const, authenticity: 'NOT_PROVEN' as const, signalEligible: false as const,
  });
  const runId = input?.runId;
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) { unproven.add('run_id_invalid'); return out(); }
  if (typeof input.journalText !== 'string') { unproven.add('journal_not_available'); return out(); }
  const journal = replayOwnershipJournal(input.journalText, runId);
  if (!journal.ok) { unproven.add(`journal_not_replayable:${journal.rule}`); return out(); }
  const parsed = input.recordText === undefined ? undefined : parseProcessIdentityRecordText(input.recordText, runId);
  if (parsed !== undefined && !parsed.ok) { inconsistent.add(`identity_record_${parsed.rule.replace('record_', '')}`); return out(); }
  if (parsed === undefined) unproven.add('identity_record_not_available');
  if (parsed?.tornTail === true) unproven.add('identity_record_torn_tail');
  const lines = parsed?.ok === true ? parsed.lines : [];
  const key = (s: string, r: number, a: number) => `${s}/${r}/${a}`;
  const started = new Map(journal.records.filter((r) => r.events.includes('START_CONFIRMED') && typeof r.pid === 'number').map((r) => [key(r.session, r.recordId, r.attempt), r]));
  const seen = new Map<string, ProcessIdentityLine>();
  for (const l of lines) {
    const k = key(l.session, l.recordId, l.attempt);
    if (seen.has(k)) { inconsistent.add('identity_record_duplicated'); continue; }
    seen.set(k, l);
    const j = started.get(k);
    if (j === undefined) inconsistent.add('identity_record_without_journal_start');
    else if (j.pid !== l.pid) inconsistent.add('identity_record_pid_not_journal_pid');
    if (l.pgid !== l.pid) inconsistent.add('pgid_not_process_group_leader');
  }
  if (new Set(lines.map((l) => l.bootSessionId.toUpperCase())).size > 1) unproven.add('boot_session_differs_between_records');
  for (const [k, j] of started) {
    const l = seen.get(k);
    if (l === undefined) unproven.add('identity_record_missing');
    bindings.push({ session: j.session, recordId: j.recordId, attempt: j.attempt, pid: j.pid as number,
      identity: l === undefined || l.pid !== j.pid ? undefined : Object.freeze({ pid: l.pid, startTimeToken: l.startTimeToken, bootSessionId: l.bootSessionId }),
      status: l === undefined || l.pid !== j.pid ? 'IDENTITY_MISSING' : 'BOUND' });
  }
  return out();
}
