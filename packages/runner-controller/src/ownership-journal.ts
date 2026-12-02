// Durable process ownership journal (B2 durable ownership final safety). SOURCE ONLY for production: the journal lives
// in a run directory of the private run registry, which can only be opened on a test root in this scope
// (PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false); writing a production journal is not authorized.
//
// File: <root>/runs/<runId>/process-ownership.jsonl, created EMPTY and durable by PrivateRunRegistry.beginRun (before any
// process can be started), owner-only (0600), no symbolic link. Append-only canonical JSON lines with a SHA-256 chain:
//   {v, seq, runId, session, recordId, attempt, event, [command], [pid], prev, digest}
// `session` is random per Controller process, so records of an earlier (crashed) Controller can never be confused with
// the current one. `command` is the program and its arguments (START_INTENT only; never the environment). `pid` is
// diagnostic only (START_CONFIRMED): after a crash it gives no right to signal anything (the id may have been reused).
//
// Order (supervisor): START_INTENT is appended and fsynced BEFORE the start is requested; a failed append means no start.
// Replay (fail-closed): a torn final line is INCOMPLETE (never repaired automatically: it may be a START_INTENT whose
// start was requested); a broken chain / digest / shape, another run id, events before an intent or after a resolution
// are CORRUPT. A record is resolved only by a RESOLVED entry that follows the evidence for it (NO_CHILD_CONFIRMED, or
// REAP_CONFIRMED + GROUP_GONE + HANDLE_RELEASED, with no watch failure); a RESOLVED entry without that evidence is
// INCONSISTENT. Every other record is an unresolved ownership: the run is not closed and the next run is refused.
// A recovery of an unresolved ownership needs verifiable evidence and a human gate; no API here resolves it.
//
// Limits (NOT_PROVEN): fsync durability depends on the file system (on macOS fsync does not flush the drive cache;
// F_FULLFSYNC is not available in Node.js). A process with the same user's rights can rewrite the file; the chain
// detects edits that are not a consistent rewrite of the whole chain, not a malicious full rewrite.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { OWNERSHIP_JOURNAL_EVENTS, type OwnershipJournal, type OwnershipJournalEntry, type OwnershipJournalEvent } from './async-process-supervisor.ts';

export const OWNERSHIP_JOURNAL_FILE_NAME = 'process-ownership.jsonl';
export const MAX_OWNERSHIP_JOURNAL_BYTES = 1024 * 1024;
const MAX_COMMAND_LENGTH = 4096;
const VERSION = 'ownership-journal/v1';
const GENESIS = 'GENESIS';
const SESSION = /^[0-9a-f]{16}$/;

// readback_read: between the identity check of a read-back and its read (fault injection only).
export const OWNERSHIP_JOURNAL_STEPS = Object.freeze(['append_write', 'append_fsync', 'readback_read'] as const);
export type OwnershipJournalStep = (typeof OWNERSHIP_JOURNAL_STEPS)[number];

export interface JournalLine {
  readonly v: typeof VERSION;
  readonly seq: number;
  readonly runId: string;
  readonly session: string;
  readonly recordId: number;
  readonly attempt: number;
  readonly event: OwnershipJournalEvent;
  readonly command?: string;
  readonly pid?: number;
  readonly prev: string;
  readonly digest: string;
}

export interface ReplayedOwnership {
  readonly session: string;
  readonly recordId: number;
  readonly attempt: number;
  readonly command: string;
  readonly events: readonly OwnershipJournalEvent[];
  readonly pid: number | undefined;
  readonly resolved: boolean;
}

export type JournalReplay =
  | { readonly ok: true; readonly records: readonly ReplayedOwnership[]; readonly unresolved: readonly ReplayedOwnership[]; readonly last: string; readonly count: number; readonly bytes: number }
  | { readonly ok: false; readonly rule: 'ownership_journal_incomplete' | 'ownership_journal_corrupt' | 'ownership_journal_run_mismatch' | 'ownership_journal_inconsistent' | 'ownership_journal_too_large' };

const digestOf = (r: Omit<JournalLine, 'digest'>) => `sha256:${createHash('sha256').update(canonicalJson(r) as string, 'utf8').digest('hex')}`;
const isCount = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;

// The evidence that a RESOLVED entry needs (in the record's own events, before the RESOLVED entry).
function resolutionProven(events: readonly OwnershipJournalEvent[]): boolean {
  if (events.includes('OWNERSHIP_WATCH_FAILED')) return false;
  if (events.includes('NO_CHILD_CONFIRMED')) return !events.includes('START_CONFIRMED');
  const reap = events.lastIndexOf('REAP_CONFIRMED');
  return reap >= 0 && events.indexOf('GROUP_GONE', reap) > reap && events.indexOf('HANDLE_RELEASED', reap) > reap && events.indexOf('GROUP_UNCONFIRMED', reap) < 0;
}

export function replayOwnershipJournal(text: string, runId: string): JournalReplay {
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_OWNERSHIP_JOURNAL_BYTES) return { ok: false, rule: 'ownership_journal_too_large' };
  if (text !== '' && !text.endsWith('\n')) return { ok: false, rule: 'ownership_journal_incomplete' };
  const records = new Map<string, { session: string; recordId: number; attempt: number; command: string; events: OwnershipJournalEvent[]; pid: number | undefined; resolved: boolean }>();
  let last = GENESIS;
  let count = 0;
  for (const line of text === '' ? [] : text.slice(0, -1).split('\n')) {
    let r: unknown;
    try {
      r = JSON.parse(line);
    } catch {
      return { ok: false, rule: 'ownership_journal_corrupt' };
    }
    if (!isPlainDataRecord(r) || canonicalJson(r) !== line) return { ok: false, rule: 'ownership_journal_corrupt' };
    const rec = r as unknown as JournalLine;
    const keys = Object.keys(rec).sort().join(',');
    const expected = ['attempt', 'digest', 'event', 'prev', 'recordId', 'runId', 'seq', 'session', 'v', ...(rec.event === 'START_INTENT' ? ['command'] : []), ...(rec.event === 'START_CONFIRMED' && 'pid' in rec ? ['pid'] : [])].sort().join(',');
    if (keys !== expected || rec.v !== VERSION || rec.seq !== count || rec.prev !== last) return { ok: false, rule: 'ownership_journal_corrupt' };
    if (typeof rec.session !== 'string' || !SESSION.test(rec.session) || !isCount(rec.recordId) || !isCount(rec.attempt) || !(OWNERSHIP_JOURNAL_EVENTS as readonly string[]).includes(rec.event))
      return { ok: false, rule: 'ownership_journal_corrupt' };
    if (rec.event === 'START_INTENT' && (typeof rec.command !== 'string' || rec.command.length === 0 || rec.command.length > MAX_COMMAND_LENGTH)) return { ok: false, rule: 'ownership_journal_corrupt' };
    if (rec.pid !== undefined && !isCount(rec.pid)) return { ok: false, rule: 'ownership_journal_corrupt' };
    const { digest, ...rest } = rec;
    if (digest !== digestOf(rest)) return { ok: false, rule: 'ownership_journal_corrupt' };
    if (rec.runId !== runId) return { ok: false, rule: 'ownership_journal_run_mismatch' };
    const key = `${rec.session}:${rec.recordId}`;
    const current = records.get(key);
    if (rec.event === 'START_INTENT') {
      if (current !== undefined) return { ok: false, rule: 'ownership_journal_corrupt' };
      records.set(key, { session: rec.session, recordId: rec.recordId, attempt: rec.attempt, command: rec.command as string, events: ['START_INTENT'], pid: undefined, resolved: false });
    } else {
      if (current === undefined || current.resolved || current.attempt !== rec.attempt) return { ok: false, rule: 'ownership_journal_corrupt' };
      if (rec.event === 'RESOLVED') {
        if (!resolutionProven(current.events)) return { ok: false, rule: 'ownership_journal_inconsistent' };
        current.resolved = true;
      }
      if (rec.event === 'START_CONFIRMED' && rec.pid !== undefined) current.pid = rec.pid;
      current.events.push(rec.event);
    }
    last = digest;
    count += 1;
  }
  const out = [...records.values()].map((r) => Object.freeze({ ...r, events: Object.freeze([...r.events]) }));
  return Object.freeze({ ok: true as const, records: Object.freeze(out), unresolved: Object.freeze(out.filter((r) => !r.resolved)), last, count, bytes });
}

// Reads a journal file safely: undefined = absent, null = present but unsafe (symbolic link, not a regular owner-only
// file, too large) or unreadable.
export function readOwnershipJournalFile(file: string, uid: number): string | undefined | null {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null;
  }
  if (st.isSymbolicLink() || !st.isFile() || st.uid !== uid || (st.mode & 0o777) !== 0o600 || st.size > MAX_OWNERSHIP_JOURNAL_BYTES) return null;
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      return fs.readFileSync(fd).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

export interface DurableJournalOptions {
  readonly directory: string;
  readonly runId: string;
  // The uid that must own the file (the private root's owner).
  readonly uid: number;
  // Fault injection seam for synthetic tests: called before each durable step; a throw makes that step fail.
  readonly fault?: (step: OwnershipJournalStep) => void;
}

// A read-back of the journal's OWN file (B2 HS-01 wiring, trusted intent). There is no path parameter: the file is the
// one this journal opened. ok only when the journal is open and not broken, the file at its path is still the file
// (device / inode) it opened, before and after the read, and the bytes replay to exactly this journal's latest state
// (record count and last digest). The SHA-256 chain proves consistency with what this instance wrote, not authenticity.
export type JournalReadBack =
  | { readonly ok: true; readonly text: string; readonly replay: Extract<JournalReplay, { ok: true }>; readonly runId: string; readonly session: string; readonly dev: string; readonly ino: string }
  | { readonly ok: false; readonly rule: 'ownership_journal_closed' | 'ownership_journal_broken' | 'ownership_journal_unreadable' | 'ownership_journal_file_replaced' | 'ownership_journal_state_mismatch' | 'ownership_journal_not_replayable' };

export class OwnershipJournalRefused extends Error {
  readonly rule: string;
  constructor(rule: string) {
    super(`ownership_journal_refused:${rule}`);
    this.rule = rule;
  }
}

// Appends with O_APPEND | O_NOFOLLOW and fsync, re-checking before every append that the path is still the file this
// journal opened (device / inode) and that its size is what this journal wrote. Any failure breaks the journal for good:
// every later append returns false (the supervisor then requests no start and resolves nothing).
// Stage 2B WP6-1d-B (HD-0003, N-P1-11): a TypeScript `private constructor` is not private at run time. This
// module-private construction token (never exported, not a Symbol.for key, never stored on an object) is the only value
// the constructor accepts; only DurableOwnershipJournal.open holds it, after its unchanged checks. The check runs
// before the descriptor is stored, so a descriptor passed to a refused construction stays its caller's. A construction
// without it throws before the constructor body assigns any state, and the object never escapes.
const CONSTRUCT = Symbol('durable-ownership-journal');

export class DurableOwnershipJournal implements OwnershipJournal {
  readonly durable = true as const;
  readonly runId: string;
  readonly session: string;
  readonly #file: string;
  readonly #fault: ((step: OwnershipJournalStep) => void) | undefined;
  #fd: number | undefined;
  #dev: bigint;
  #ino: bigint;
  #size: number;
  #seq: number;
  #last: string;
  #broken = false;

  private constructor(construct: symbol, file: string, runId: string, fd: number, st: fs.BigIntStats, replay: Extract<JournalReplay, { ok: true }>, fault: DurableJournalOptions['fault']) {
    if (construct !== CONSTRUCT) throw new Error('durable_ownership_journal_constructed_outside_open');
    this.#file = file;
    this.runId = runId;
    this.#fd = fd;
    this.#dev = st.dev;
    this.#ino = st.ino;
    this.#size = replay.bytes;
    this.#seq = replay.count;
    this.#last = replay.last;
    this.#fault = fault;
    this.session = randomBytes(8).toString('hex');
  }

  // Opens an existing journal file (created by the registry). Refused when it is unsafe, incomplete or corrupt.
  static open(options: DurableJournalOptions): DurableOwnershipJournal {
    const file = path.join(options.directory, OWNERSHIP_JOURNAL_FILE_NAME);
    const text = readOwnershipJournalFile(file, options.uid);
    if (text === undefined) throw new OwnershipJournalRefused('ownership_journal_missing');
    if (text === null) throw new OwnershipJournalRefused('ownership_journal_unsafe');
    const replay = replayOwnershipJournal(text, options.runId);
    if (!replay.ok) throw new OwnershipJournalRefused(replay.rule);
    const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW);
    const st = fs.fstatSync(fd, { bigint: true });
    if (Number(st.size) !== replay.bytes) {
      fs.closeSync(fd);
      throw new OwnershipJournalRefused('ownership_journal_changed_while_opening');
    }
    return new DurableOwnershipJournal(CONSTRUCT, file, options.runId, fd, st, replay, options.fault);
  }

  get broken(): boolean {
    return this.#broken;
  }

  // True while the append descriptor is open (close() makes it false for good).
  get open(): boolean {
    return this.#fd !== undefined;
  }

  readBack(): JournalReadBack {
    if (this.#fd === undefined) return { ok: false, rule: 'ownership_journal_closed' };
    if (this.#broken) return { ok: false, rule: 'ownership_journal_broken' };
    let fd: number;
    try {
      fd = fs.openSync(this.#file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    } catch {
      return { ok: false, rule: 'ownership_journal_unreadable' };
    }
    try {
      const before = fs.fstatSync(fd, { bigint: true });
      if (!before.isFile() || before.dev !== this.#dev || before.ino !== this.#ino) return { ok: false, rule: 'ownership_journal_file_replaced' };
      try {
        this.#fault?.('readback_read');
      } catch {
        return { ok: false, rule: 'ownership_journal_unreadable' };
      }
      const text = fs.readFileSync(fd).toString('utf8');
      const after = fs.fstatSync(fd, { bigint: true });
      let atPath: fs.BigIntStats;
      try {
        atPath = fs.lstatSync(this.#file, { bigint: true });
      } catch {
        return { ok: false, rule: 'ownership_journal_file_replaced' };
      }
      if (after.dev !== this.#dev || after.ino !== this.#ino || atPath.isSymbolicLink() || atPath.dev !== this.#dev || atPath.ino !== this.#ino) return { ok: false, rule: 'ownership_journal_file_replaced' };
      if (Buffer.byteLength(text, 'utf8') !== this.#size || Number(after.size) !== this.#size) return { ok: false, rule: 'ownership_journal_state_mismatch' };
      const replay = replayOwnershipJournal(text, this.runId);
      if (!replay.ok) return { ok: false, rule: 'ownership_journal_not_replayable' };
      if (replay.count !== this.#seq || replay.last !== this.#last) return { ok: false, rule: 'ownership_journal_state_mismatch' };
      // The state may have changed while reading (closed / broken by another call).
      if (this.#fd === undefined) return { ok: false, rule: 'ownership_journal_closed' };
      if (this.#broken) return { ok: false, rule: 'ownership_journal_broken' };
      return Object.freeze({ ok: true as const, text, replay, runId: this.runId, session: this.session, dev: String(this.#dev), ino: String(this.#ino) });
    } catch {
      return { ok: false, rule: 'ownership_journal_unreadable' };
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // read-only descriptor
      }
    }
  }

  #unchanged(): boolean {
    try {
      const st = fs.lstatSync(this.#file, { bigint: true });
      return !st.isSymbolicLink() && st.isFile() && st.dev === this.#dev && st.ino === this.#ino && Number(st.size) === this.#size;
    } catch {
      return false;
    }
  }

  append(entry: OwnershipJournalEntry): boolean {
    if (this.#broken || this.#fd === undefined) return false;
    try {
      if (!isPlainDataRecord(entry) || !isCount(entry.recordId) || !isCount(entry.attempt) || !(OWNERSHIP_JOURNAL_EVENTS as readonly string[]).includes(entry.event)) throw new Error('entry_invalid');
      if ((entry.event === 'START_INTENT') !== (entry.command !== undefined)) throw new Error('entry_invalid');
      if (entry.command !== undefined && (typeof entry.command !== 'string' || entry.command.length === 0 || entry.command.length > MAX_COMMAND_LENGTH)) throw new Error('entry_invalid');
      if (entry.pid !== undefined && (entry.event !== 'START_CONFIRMED' || !isCount(entry.pid))) throw new Error('entry_invalid');
      if (!this.#unchanged()) throw new Error('journal_replaced_or_changed');
      const base: Omit<JournalLine, 'digest'> = {
        v: VERSION,
        seq: this.#seq,
        runId: this.runId,
        session: this.session,
        recordId: entry.recordId,
        attempt: entry.attempt,
        event: entry.event,
        ...(entry.command !== undefined ? { command: entry.command } : {}),
        ...(entry.pid !== undefined ? { pid: entry.pid } : {}),
        prev: this.#last,
      };
      const digest = digestOf(base);
      const bytes = Buffer.from(`${canonicalJson({ ...base, digest }) as string}\n`, 'utf8');
      if (this.#size + bytes.length > MAX_OWNERSHIP_JOURNAL_BYTES) throw new Error('journal_capacity_exceeded');
      this.#fault?.('append_write');
      let off = 0;
      while (off < bytes.length) off += fs.writeSync(this.#fd, bytes, off, bytes.length - off);
      this.#fault?.('append_fsync');
      fs.fsyncSync(this.#fd);
      const after = fs.fstatSync(this.#fd, { bigint: true });
      if (Number(after.size) !== this.#size + bytes.length || after.ino !== this.#ino) throw new Error('journal_size_mismatch');
      this.#size += bytes.length;
      this.#seq += 1;
      this.#last = digest;
      return true;
    } catch {
      // The entry may be partly on disk (torn line): the journal is INCOMPLETE and the run's audit refuses.
      this.#broken = true;
      return false;
    }
  }

  close(): void {
    if (this.#fd === undefined) return;
    try {
      fs.closeSync(this.#fd);
    } catch {
      this.#broken = true;
    }
    this.#fd = undefined;
  }
}
