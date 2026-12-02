// Private Run Registry (B2 pre-smoke hardening). The completeness of earlier runs no longer depends on a list supplied by
// the caller: every run is registered durably BEFORE its directory exists, every run directory on disk must be
// registered, and every registered run must be closed with a ledger that replays to the recorded digest.
//
// Layout (private data root, owner-only, no symbolic link anywhere):
//   <root>/registry.lock    exclusive lock (O_CREAT | O_EXCL), one session at a time; never broken automatically
//   <root>/registry.jsonl   append-only, canonical JSON lines, SHA-256 chain (same discipline as the run ledger)
//   <root>/runs/<runId>/    one private ledger directory per run (run-ledger.jsonl + run-ledger.lock)
// Records: RUN_REGISTERED {runId, nonce} | RUN_CLOSED {runId, finalState, ledgerDigest} | RUN_RECOVERED {runId, finalState,
// ledgerDigest} (after a recovery of an unclosed or recovery_required run) | TAIL_REPAIRED {droppedBytes}.
//
// Audit (before every new run) refuses on: an orphan directory, a registered run whose directory is missing, a run
// ledger lock left behind (stale; never broken here), a missing / unreadable / corrupt ledger, a ledger that needs
// recovery, a run not closed, a run closed recovery_required, a ledger whose digest differs from the registry, an
// unexpected file. Run ids and authorization nonces are never reused.
// Process ownership (B2 durable ownership final safety): every run directory also holds an ownership journal
// (process-ownership.jsonl, src/ownership-journal.ts), created empty and durable by beginRun before any process can be
// started. closeRun / recordRecovery refuse while the journal is incomplete, corrupt or has an unresolved ownership;
// the audit reports the same for every earlier run (so the next run is refused), and a run closed cleaned whose journal
// shows an unresolved ownership is a registry / journal mismatch. unresolvedOwnership() reconstructs, read-only, what a
// crashed Controller left unresolved. Nothing here resolves an ownership: that needs evidence and a human gate.
// Process identity: a lock holds a random token only. The token cannot prove that its owner died (PIDs are reused and
// process start times are not recorded), so no lock is ever removed without an operator (breakStaleLedgerLock /
// breakStaleRegistryLock). A future liveness check (pid + process start time + boot session id) is design only.
//
// Durable clock high-water mark (Stage 2B, HP-03-a follow-up). The same chained registry also holds the clock records:
//   CLOCK_INITIALIZED {instance, source, uncertaintyMs, wallEpochMs}  explicit first-run step, at most once
//   CLOCK_ADVANCED {uncertaintyMs, wallEpochMs}                         an accepted observation without a run
//   RUN_REGISTERED_AT {nonce, runId, uncertaintyMs, wallEpochMs}        nonce consumption and clock record in ONE line
// The recorded wallEpochMs never decreases (an observation up to 1000 ms behind the high-water mark records the mark
// itself; further behind is a detected rollback and nothing is written). A head file clock-head-<seq> (O_EXCL, 0600,
// fsync'd) names the last clock-bearing record; a registry that lost that record (truncation, replacement) or a head that
// is missing / corrupt / foreign refuses to open. The CLOCK_INITIALIZED digest is the registry anchor that a
// RUNTIME_VALIDATION_1VM authorization signs, so a re-initialized (replaced) registry no longer matches any signature.
// Not provable under the host / operator trust assumption: a coordinated rewrite of the registry and the head by someone
// with the operator's file access, or a clock that was already wrong at initialization.
//
// Authorization: only a test root (<os tmpdir>/PRIVATE_ROOT_TEST_DIR_PREFIX...) can be opened in this scope;
// PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED is false.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { decideRecovery, replayLedgerText } from './ledger.ts';
import { LEDGER_FILE_NAME, LedgerStoreRefused, MAX_LEDGER_BYTES } from './ledger-store.ts';
import { LEDGER_LOCK_FILE_NAME, PRIVATE_ROOT_TEST_DIR_PREFIX, PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, openPrivateLedgerStore, type PrivateLedgerStore } from './private-ledger-store.ts';
import { HOST_CLOCK_SOURCE, HOST_CLOCK_TOLERANCE_MS, isIssuedHostClockReading, type HostClockReading } from './host-clock.ts';
import { DurableOwnershipJournal, OWNERSHIP_JOURNAL_FILE_NAME, OwnershipJournalRefused, readOwnershipJournalFile, replayOwnershipJournal, type ReplayedOwnership } from './ownership-journal.ts';

export const REGISTRY_FILE_NAME = 'registry.jsonl';
export const REGISTRY_LOCK_FILE_NAME = 'registry.lock';
export const RUNS_DIR_NAME = 'runs';
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
const NONCE = /^[0-9a-f]{32}$/;
const MAX_REGISTRY_BYTES = 4 * 1024 * 1024;
const GENESIS = 'GENESIS';
const OPEN_NEW = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW;

export type RegistryRecordKind = 'RUN_REGISTERED' | 'RUN_CLOSED' | 'RUN_RECOVERED' | 'TAIL_REPAIRED' | 'CLOCK_INITIALIZED' | 'CLOCK_ADVANCED' | 'RUN_REGISTERED_AT';
export const CLOCK_HEAD_PREFIX = 'clock-head-';
const CLOCK_HEAD_NAME = /^clock-head-(\d{12})$/;
const CLOCK_KINDS = new Set<string>(['CLOCK_INITIALIZED', 'CLOCK_ADVANCED', 'RUN_REGISTERED_AT']);

export type ClockState =
  | { readonly initialized: false }
  | { readonly initialized: true; readonly anchor: string; readonly highWaterEpochMs: number; readonly headSeq: number; readonly headDigest: string };

export interface RegisteredRun {
  readonly runId: string;
  readonly nonce: string;
  readonly closed: { readonly finalState: string; readonly ledgerDigest: string } | undefined;
}

export const REGISTRY_AUDIT_RULES = Object.freeze([
  'unexpected_entry_in_root',
  'orphan_run_directory',
  'run_entry_not_plain_directory',
  'registered_run_directory_missing',
  'run_ledger_lock_present',
  'run_ledger_missing',
  'run_ledger_unreadable_or_corrupt',
  'run_needs_recovery',
  'run_not_closed',
  'run_closed_recovery_required',
  'registry_ledger_mismatch',
  // B2 durable ownership final safety.
  'ownership_journal_missing',
  'ownership_journal_unsafe',
  'ownership_journal_incomplete',
  'ownership_journal_corrupt',
  'ownership_unresolved',
  'registry_ownership_mismatch',
] as const);
export type RegistryAuditRule = (typeof REGISTRY_AUDIT_RULES)[number];

export interface RegistryProblem {
  readonly runId: string;
  readonly rule: RegistryAuditRule;
}

const uid = () => os.userInfo().uid;

function fsyncDir(dir: string): void {
  const fd = fs.openSync(dir, fs.constants.O_RDONLY);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function ownerOnlyDir(dir: string): string | undefined {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(dir);
  } catch {
    return 'missing';
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return 'not_plain_directory';
  if (st.uid !== uid()) return 'not_owned_by_user';
  if ((st.mode & 0o777) !== 0o700) return 'not_owner_only';
  return undefined;
}

function checkRoot(root: string, repositoryRoot: string): void {
  if (typeof root !== 'string' || !path.isAbsolute(root) || path.normalize(root) !== root || root.endsWith(path.sep)) throw new LedgerStoreRefused('root_not_normalized_absolute');
  const problem = ownerOnlyDir(root);
  if (problem !== undefined) throw new LedgerStoreRefused(`root_${problem}`);
  if (fs.realpathSync(root) !== root) throw new LedgerStoreRefused('root_path_has_symlink');
  const repo = fs.realpathSync(repositoryRoot);
  if (root === repo || root.startsWith(`${repo}${path.sep}`) || repo.startsWith(`${root}${path.sep}`)) throw new LedgerStoreRefused('root_overlaps_repository');
  const tmpRoot = fs.realpathSync(os.tmpdir());
  const testRoot = path.dirname(root) === tmpRoot && path.basename(root).startsWith(PRIVATE_ROOT_TEST_DIR_PREFIX);
  if (!testRoot && !PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED) throw new LedgerStoreRefused('production_private_ledger_write_not_authorized');
}

function readOwnerFile(file: string, max: number): string | undefined | null {
  // undefined = absent; null = present but unsafe / unreadable.
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null;
  }
  if (st.isSymbolicLink() || !st.isFile() || st.uid !== uid() || (st.mode & 0o777) !== 0o600 || st.size > max) return null;
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    return fs.readFileSync(fd).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

interface ChainRecord {
  readonly v: 'run-registry/v1';
  readonly seq: number;
  readonly kind: RegistryRecordKind;
  readonly data: Record<string, unknown>;
  readonly prev: string;
  readonly digest: string;
}

const digestOf = (r: Omit<ChainRecord, 'digest'>) => `sha256:${createHash('sha256').update(canonicalJson(r) as string, 'utf8').digest('hex')}`;

type Replay = { ok: true; runs: Map<string, RegisteredRun>; nonces: Set<string>; last: string; count: number; tail: number; clock: ClockState; clockRecords: Map<number, string> } | { ok: false; rule: string };
const safeMs = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const safeU = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= HOST_CLOCK_TOLERANCE_MS;

function replayRegistry(text: string): Replay {
  const nl = text.lastIndexOf('\n');
  const complete = nl < 0 ? '' : text.slice(0, nl);
  const tail = Buffer.byteLength(text.slice(nl + 1), 'utf8');
  const runs = new Map<string, RegisteredRun>();
  const nonces = new Set<string>();
  let last = GENESIS;
  let count = 0;
  let clock: ClockState = { initialized: false };
  const clockRecords = new Map<number, string>();
  for (const line of complete === '' ? [] : complete.split('\n')) {
    let r: unknown;
    try {
      r = JSON.parse(line);
    } catch {
      return { ok: false, rule: 'registry_line_not_json' };
    }
    if (canonicalJson(r) !== line || !isPlainDataRecord(r) || Object.keys(r).sort().join(',') !== 'data,digest,kind,prev,seq,v') return { ok: false, rule: 'registry_line_malformed' };
    const rec = r as unknown as ChainRecord;
    if (rec.v !== 'run-registry/v1' || rec.seq !== count || rec.prev !== last || !isPlainDataRecord(rec.data)) return { ok: false, rule: 'registry_chain_broken' };
    const { digest, ...rest } = rec;
    if (digest !== digestOf(rest)) return { ok: false, rule: 'registry_digest_mismatch' };
    const d = rec.data;
    if (CLOCK_KINDS.has(rec.kind)) {
      clockRecords.set(rec.seq, digest);
      // Clock records: initialization first and once; the recorded time never decreases.
      if (rec.kind === 'CLOCK_INITIALIZED') {
        if (Object.keys(d).sort().join(',') !== 'instance,source,uncertaintyMs,wallEpochMs' || d.source !== HOST_CLOCK_SOURCE || typeof d.instance !== 'string' || !/^[0-9a-f-]{36}$/.test(d.instance) ||
          !safeMs(d.wallEpochMs) || !safeU(d.uncertaintyMs)) return { ok: false, rule: 'registry_record_malformed' };
        if (clock.initialized) return { ok: false, rule: 'registry_clock_reinitialized' };
        clock = { initialized: true, anchor: digest, highWaterEpochMs: d.wallEpochMs, headSeq: rec.seq, headDigest: digest };
      } else {
        const keys = rec.kind === 'CLOCK_ADVANCED' ? 'uncertaintyMs,wallEpochMs' : 'nonce,runId,uncertaintyMs,wallEpochMs';
        if (Object.keys(d).sort().join(',') !== keys || !safeMs(d.wallEpochMs) || !safeU(d.uncertaintyMs)) return { ok: false, rule: 'registry_record_malformed' };
        if (!clock.initialized) return { ok: false, rule: 'registry_clock_not_initialized' };
        if (d.wallEpochMs < clock.highWaterEpochMs) return { ok: false, rule: 'registry_clock_regressed' };
        if (rec.kind === 'RUN_REGISTERED_AT') {
          if (typeof d.runId !== 'string' || !RUN_ID.test(d.runId) || typeof d.nonce !== 'string' || !NONCE.test(d.nonce)) return { ok: false, rule: 'registry_record_malformed' };
          if (runs.has(d.runId)) return { ok: false, rule: 'registry_run_id_reused' };
          if (nonces.has(d.nonce)) return { ok: false, rule: 'registry_nonce_reused' };
          runs.set(d.runId, { runId: d.runId, nonce: d.nonce, closed: undefined });
          nonces.add(d.nonce);
        }
        const anchor: string = (clock as Extract<ClockState, { initialized: true }>).anchor;
        clock = { initialized: true, anchor, highWaterEpochMs: d.wallEpochMs, headSeq: rec.seq, headDigest: digest };
      }
    } else if (rec.kind === 'RUN_REGISTERED') {
      if (Object.keys(d).sort().join(',') !== 'nonce,runId' || typeof d.runId !== 'string' || !RUN_ID.test(d.runId) || typeof d.nonce !== 'string' || !NONCE.test(d.nonce)) return { ok: false, rule: 'registry_record_malformed' };
      if (runs.has(d.runId)) return { ok: false, rule: 'registry_run_id_reused' };
      if (nonces.has(d.nonce)) return { ok: false, rule: 'registry_nonce_reused' };
      runs.set(d.runId, { runId: d.runId, nonce: d.nonce, closed: undefined });
      nonces.add(d.nonce);
    } else if (rec.kind === 'RUN_CLOSED' || rec.kind === 'RUN_RECOVERED') {
      if (Object.keys(d).sort().join(',') !== 'finalState,ledgerDigest,runId' || typeof d.runId !== 'string' || typeof d.finalState !== 'string' || typeof d.ledgerDigest !== 'string') return { ok: false, rule: 'registry_record_malformed' };
      if (d.finalState !== 'cleaned' && d.finalState !== 'recovery_required') return { ok: false, rule: 'registry_record_malformed' };
      const run = runs.get(d.runId);
      if (run === undefined) return { ok: false, rule: 'registry_close_out_of_order' };
      // RUN_CLOSED only once; RUN_RECOVERED only for a run that is not closed cleaned.
      if (rec.kind === 'RUN_CLOSED' ? run.closed !== undefined : run.closed?.finalState === 'cleaned') return { ok: false, rule: 'registry_close_out_of_order' };
      runs.set(d.runId, { ...run, closed: { finalState: d.finalState, ledgerDigest: d.ledgerDigest } });
    } else if (rec.kind === 'TAIL_REPAIRED') {
      if (Object.keys(d).join(',') !== 'droppedBytes' || typeof d.droppedBytes !== 'number') return { ok: false, rule: 'registry_record_malformed' };
    } else return { ok: false, rule: 'registry_unknown_kind' };
    last = digest;
    count += 1;
  }
  return { ok: true, runs, nonces, last, count, tail, clock, clockRecords };
}

// The clock head files of a root: names, parsed content, and the problem (if any) relative to the replayed registry.
// head content: "clock-head/v1 <anchor> <seq> <digest>\n", 0600, owner only.
interface ClockHead { readonly name: string; readonly seq: number; readonly anchor: string; readonly digest: string }
type HeadCheck = { readonly ok: true; readonly heads: readonly ClockHead[]; readonly current: ClockHead | undefined } | { readonly ok: false; readonly rule: string };
// mode 'strict': the head names exactly the last clock record. 'repair' (under the lock, before a head write): the head
// may lag behind (a crash between the append and the head write). 'init': additionally no head yet, only right after
// this session appended CLOCK_INITIALIZED. A missing head on an initialized registry is never repaired at open.
type HeadMode = 'strict' | 'repair' | 'init';
function checkClockHeads(root: string, replay: Extract<Replay, { ok: true }>, mode: HeadMode = 'strict'): HeadCheck {
  const heads: ClockHead[] = [];
  for (const name of fs.readdirSync(root).filter((n) => n.startsWith(CLOCK_HEAD_PREFIX)).sort()) {
    const m = name.match(CLOCK_HEAD_NAME);
    const text = m === null ? null : readOwnerFile(path.join(root, name), 1024);
    const c = typeof text === 'string' ? text.match(/^clock-head\/v1 (sha256:[0-9a-f]{64}) (\d{1,12}) (sha256:[0-9a-f]{64})\n$/) : null;
    if (m === null || c === null || Number(c[2]) !== Number(m[1])) return { ok: false, rule: 'clock_head_corrupt' };
    heads.push({ name, seq: Number(c[2]), anchor: c[1] as string, digest: c[3] as string });
  }
  if (!replay.clock.initialized) return heads.length === 0 ? { ok: true, heads, current: undefined } : { ok: false, rule: 'clock_registry_state_missing' };
  if (heads.length === 0) return mode === 'init' && replay.clock.headSeq === replay.count - 1 ? { ok: true, heads, current: undefined } : { ok: false, rule: 'clock_head_missing' };
  if (heads.length > 2) return { ok: false, rule: 'clock_head_ambiguous' };
  for (const h of heads) {
    if (h.anchor !== replay.clock.anchor) return { ok: false, rule: 'clock_registry_replaced' };
    // A head that names a record the registry no longer has (or another record) means the registry lost clock records.
    if (h.seq > replay.clock.headSeq) return { ok: false, rule: 'clock_registry_truncated' };
    if (replay.clockRecords.get(h.seq) !== h.digest) return { ok: false, rule: 'clock_head_mismatch' };
  }
  const current = heads[heads.length - 1]!;
  if (mode === 'strict' && current.seq !== replay.clock.headSeq) return { ok: false, rule: 'clock_head_lagging' };
  // A crash between an append and its head write leaves at most ONE clock record after the head.
  if ([...replay.clockRecords.keys()].filter((seq) => seq > current.seq).length > 1) return { ok: false, rule: 'clock_head_lagging' };
  return { ok: true, heads, current };
}

export interface RunHandle {
  readonly runId: string;
  readonly store: PrivateLedgerStore;
  readonly directory: string;
  // The run's durable process ownership journal (appends by the supervising adapter of this run).
  readonly journal: DurableOwnershipJournal;
}

type JournalState = { readonly rule: RegistryAuditRule } | { readonly rule: undefined; readonly unresolved: readonly ReplayedOwnership[] };

// Replays a run's ownership journal from disk (never from memory). Fail-closed on every defect.
function journalState(dir: string, runId: string): JournalState {
  const text = readOwnershipJournalFile(path.join(dir, OWNERSHIP_JOURNAL_FILE_NAME), uid());
  if (text === undefined) return { rule: 'ownership_journal_missing' };
  if (text === null) return { rule: 'ownership_journal_unsafe' };
  const replay = replayOwnershipJournal(text, runId);
  if (!replay.ok) return { rule: replay.rule === 'ownership_journal_incomplete' ? 'ownership_journal_incomplete' : 'ownership_journal_corrupt' };
  return { rule: undefined, unresolved: replay.unresolved };
}

// Throws unless the journal replays and every ownership in it is resolved.
function assertOwnershipResolved(dir: string, runId: string, unresolvedRule: string): void {
  const j = journalState(dir, runId);
  if (j.rule !== undefined) throw new LedgerStoreRefused(j.rule);
  if (j.unresolved.length > 0) throw new LedgerStoreRefused(unresolvedRule);
}

function openJournal(dir: string, runId: string): DurableOwnershipJournal {
  try {
    return DurableOwnershipJournal.open({ directory: dir, runId, uid: uid() });
  } catch (e) {
    if (e instanceof OwnershipJournalRefused) throw new LedgerStoreRefused(e.rule);
    throw e;
  }
}

// Stage 2B WP6-1d-B (HD-0003, N-P1-11): a TypeScript `private constructor` is not private at run time. This
// module-private construction token (never exported, not a Symbol.for key, never stored on an object) is the only value
// the constructor accepts; only PrivateRunRegistry.open holds it, after its unchanged checks. It is separate from the lock token. A
// construction without it throws before the constructor body assigns any state, and the object never escapes.
const CONSTRUCT = Symbol('private-run-registry');

export class PrivateRunRegistry {
  readonly #root: string;
  readonly #repositoryRoot: string;
  readonly #token: string;
  #open = true;
  // The run this session registered and has not closed yet (at most one per session).
  #active: string | undefined;

  private constructor(construct: symbol, root: string, repositoryRoot: string, lockToken: string) {
    if (construct !== CONSTRUCT) throw new Error('private_run_registry_constructed_outside_open');
    this.#root = root;
    this.#repositoryRoot = repositoryRoot;
    this.#token = lockToken;
  }

  static open(options: { readonly root: string; readonly repositoryRoot: string }): PrivateRunRegistry {
    checkRoot(options.root, options.repositoryRoot);
    const token = randomUUID();
    let fd: number;
    try {
      fd = fs.openSync(path.join(options.root, REGISTRY_LOCK_FILE_NAME), OPEN_NEW, 0o600);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new LedgerStoreRefused('registry_locked');
      throw new LedgerStoreRefused('registry_lock_create_failed');
    }
    try {
      fs.writeSync(fd, `${token}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    const reg = new PrivateRunRegistry(CONSTRUCT, options.root, options.repositoryRoot, token);
    try {
      const file = path.join(options.root, REGISTRY_FILE_NAME);
      const text = readOwnerFile(file, MAX_REGISTRY_BYTES);
      if (text === null) throw new LedgerStoreRefused('registry_file_unsafe');
      if (text === undefined) {
        // A missing registry next to clock heads lost its initialized state: never silently recreated.
        if (fs.readdirSync(options.root).some((n) => n.startsWith(CLOCK_HEAD_PREFIX))) throw new LedgerStoreRefused('clock_registry_state_missing');
        fs.closeSync(fs.openSync(file, OPEN_NEW, 0o600));
      } else {
        const replay = replayRegistry(text);
        if (!replay.ok) throw new LedgerStoreRefused(replay.rule);
        // A torn final line is an uncommitted append (crash). RUN_REGISTERED is written before the run directory is
        // created, so dropping it can never hide an existing run; the repair itself is recorded.
        if (replay.tail > 0) {
          const fd2 = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW);
          try {
            fs.ftruncateSync(fd2, Buffer.byteLength(text, 'utf8') - replay.tail);
            fs.fsyncSync(fd2);
          } finally {
            fs.closeSync(fd2);
          }
          reg.#append('TAIL_REPAIRED', { droppedBytes: replay.tail });
        }
      }
      reg.#syncClockHead();
      const runs = path.join(options.root, RUNS_DIR_NAME);
      if (!fs.existsSync(runs)) fs.mkdirSync(runs, { mode: 0o700 });
      const problem = ownerOnlyDir(runs);
      if (problem !== undefined) throw new LedgerStoreRefused(`runs_dir_${problem}`);
      fsyncDir(options.root);
    } catch (e) {
      reg.close();
      throw e;
    }
    return reg;
  }

  #assertHeld(): void {
    if (!this.#open) throw new LedgerStoreRefused('registry_closed');
    const lock = readOwnerFile(path.join(this.#root, REGISTRY_LOCK_FILE_NAME), 1024);
    if (lock !== `${this.#token}\n`) throw new LedgerStoreRefused('registry_lock_lost_or_taken');
  }

  #replay(): Extract<Replay, { ok: true }> {
    const text = readOwnerFile(path.join(this.#root, REGISTRY_FILE_NAME), MAX_REGISTRY_BYTES);
    if (typeof text !== 'string') throw new LedgerStoreRefused('registry_file_unsafe');
    const r = replayRegistry(text);
    if (!r.ok) throw new LedgerStoreRefused(r.rule);
    if (r.tail > 0) throw new LedgerStoreRefused('registry_torn_tail');
    return r;
  }

  #append(kind: RegistryRecordKind, data: Record<string, unknown>): void {
    const file = path.join(this.#root, REGISTRY_FILE_NAME);
    const text = readOwnerFile(file, MAX_REGISTRY_BYTES);
    if (typeof text !== 'string') throw new LedgerStoreRefused('registry_file_unsafe');
    const r = replayRegistry(text);
    if (!r.ok || r.tail > 0) throw new LedgerStoreRefused('registry_not_appendable');
    const base = { v: 'run-registry/v1' as const, seq: r.count, kind, data, prev: r.last };
    const line = `${canonicalJson({ ...base, digest: digestOf(base) }) as string}\n`;
    const bytes = Buffer.from(line, 'utf8');
    if (Buffer.byteLength(text, 'utf8') + bytes.length > MAX_REGISTRY_BYTES) throw new LedgerStoreRefused('registry_capacity_exceeded');
    const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW);
    try {
      let off = 0;
      while (off < bytes.length) off += fs.writeSync(fd, bytes, off, bytes.length - off);
      fs.fsyncSync(fd);
      if (fs.fstatSync(fd).size !== Buffer.byteLength(text, 'utf8') + bytes.length) throw new LedgerStoreRefused('registry_size_mismatch_after_append');
    } finally {
      fs.closeSync(fd);
    }
  }

  // --- durable clock -------------------------------------------------------------------------------------------------

  #clockState(mode: HeadMode = 'strict'): { replay: Extract<Replay, { ok: true }>; heads: Extract<HeadCheck, { ok: true }> } {
    const replay = this.#replay();
    const heads = checkClockHeads(this.#root, replay, mode);
    if (!heads.ok) throw new LedgerStoreRefused(heads.rule);
    return { replay, heads };
  }

  // At open (under the lock): a head that lags behind the registry (a crash between the append and the head) is moved
  // forward; a superseded second head (a crash before its removal) is removed. A head ahead of the registry refuses.
  #syncClockHead(): void {
    const { replay, heads } = this.#clockState('repair');
    if (!replay.clock.initialized) return;
    if (heads.current !== undefined && heads.current.seq < replay.clock.headSeq) this.#writeClockHead('repair');
    else if (heads.heads.length === 2) this.#removeHead(heads.heads[0]!.name);
  }

  #writeClockHead(mode: 'repair' | 'init' = 'repair'): void {
    const { replay, heads } = this.#clockState(mode);
    if (!replay.clock.initialized) throw new LedgerStoreRefused('clock_not_initialized');
    const c = replay.clock;
    const name = `${CLOCK_HEAD_PREFIX}${String(c.headSeq).padStart(12, '0')}`;
    if (heads.current?.seq !== c.headSeq) {
      const fd = fs.openSync(path.join(this.#root, name), OPEN_NEW, 0o600);
      try {
        const bytes = Buffer.from(`clock-head/v1 ${c.anchor} ${c.headSeq} ${c.headDigest}\n`, 'utf8');
        let off = 0;
        while (off < bytes.length) off += fs.writeSync(fd, bytes, off, bytes.length - off);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fsyncDir(this.#root);
    }
    for (const h of heads.heads) if (h.name !== name) this.#removeHead(h.name);
  }

  #removeHead(name: string): void {
    fs.unlinkSync(path.join(this.#root, name));
    fsyncDir(this.#root);
  }

  // The rollback rule, checked against the state re-read from disk right before the append (no stale write).
  #clockCheck(r: Extract<Replay, { ok: true }>, reading: unknown): { ok: true; wallEpochMs: number } | { ok: false; rule: string } {
    if (!isIssuedHostClockReading(reading)) return { ok: false, rule: 'clock_reading_not_issued' };
    const heads = checkClockHeads(this.#root, r);
    if (!heads.ok) return { ok: false, rule: heads.rule };
    if (!r.clock.initialized) return { ok: false, rule: 'clock_not_initialized' };
    if (reading.epochMs + HOST_CLOCK_TOLERANCE_MS < r.clock.highWaterEpochMs) return { ok: false, rule: 'clock_rollback_detected' };
    // Never record an earlier time than the mark: an observation inside the tolerance records the mark itself.
    return { ok: true, wallEpochMs: Math.max(reading.epochMs, r.clock.highWaterEpochMs) };
  }

  clockState(): ClockState {
    this.#assertHeld();
    return this.#clockState().replay.clock;
  }

  // Explicit first-run step: records the first accepted time and a random registry instance. Returns the anchor (the
  // CLOCK_INITIALIZED digest) that RUNTIME_VALIDATION_1VM authorizations bind. Refused on an initialized registry.
  initializeClock(reading: unknown): { readonly ok: true; readonly anchor: string } | { readonly ok: false; readonly rule: string } {
    this.#assertHeld();
    if (!isIssuedHostClockReading(reading)) return { ok: false, rule: 'clock_reading_not_issued' };
    const { replay } = this.#clockState();
    if (replay.clock.initialized) return { ok: false, rule: 'clock_already_initialized' };
    this.#append('CLOCK_INITIALIZED', { instance: randomUUID(), source: HOST_CLOCK_SOURCE, wallEpochMs: reading.epochMs, uncertaintyMs: reading.uncertaintyMs });
    this.#writeClockHead('init');
    const c = this.#clockState().replay.clock;
    if (!c.initialized) throw new LedgerStoreRefused('clock_initialization_not_confirmed');
    return { ok: true, anchor: c.anchor };
  }

  // An accepted observation without a run (for example a refused authorization attempt): the mark only moves forward.
  observeClock(reading: unknown): { readonly ok: true; readonly highWaterEpochMs: number } | { readonly ok: false; readonly rule: string } {
    this.#assertHeld();
    const r = this.#replay();
    const c = this.#clockCheck(r, reading);
    if (!c.ok) return c;
    this.#append('CLOCK_ADVANCED', { wallEpochMs: c.wallEpochMs, uncertaintyMs: (reading as HostClockReading).uncertaintyMs });
    this.#writeClockHead();
    return { ok: true, highWaterEpochMs: c.wallEpochMs };
  }

  get root(): string {
    return this.#root;
  }

  // True while this session still holds the registry lock (the lock file still carries this session's token).
  isHeld(): boolean {
    try {
      this.#assertHeld();
      return true;
    } catch {
      return false;
    }
  }

  get activeRunId(): string | undefined {
    return this.#active;
  }

  consumedNonces(): ReadonlySet<string> {
    this.#assertHeld();
    return new Set(this.#replay().nonces);
  }

  runs(): readonly RegisteredRun[] {
    this.#assertHeld();
    return Object.freeze([...this.#replay().runs.values()]);
  }

  // Full audit of the root against the registry. Empty = every earlier run is complete and closed cleaned. The one run
  // this session itself registered and still holds open (activeRunId) is not an earlier run and is not audited.
  audit(): readonly RegistryProblem[] {
    this.#assertHeld();
    const r = this.#replay();
    const problems: RegistryProblem[] = [];
    const add = (runId: string, rule: RegistryAuditRule) => problems.push(Object.freeze({ runId, rule }));
    for (const name of fs.readdirSync(this.#root)) if (![REGISTRY_FILE_NAME, REGISTRY_LOCK_FILE_NAME, RUNS_DIR_NAME].includes(name) && !CLOCK_HEAD_NAME.test(name)) add('-', 'unexpected_entry_in_root');
    const runsDir = path.join(this.#root, RUNS_DIR_NAME);
    const onDisk = new Set(fs.readdirSync(runsDir));
    for (const name of onDisk) {
      if (name === this.#active) continue;
      if (!r.runs.has(name)) add(name, 'orphan_run_directory');
      else if (ownerOnlyDir(path.join(runsDir, name)) !== undefined) add(name, 'run_entry_not_plain_directory');
    }
    for (const run of r.runs.values()) {
      if (run.runId === this.#active) continue;
      const dir = path.join(runsDir, run.runId);
      if (!onDisk.has(run.runId)) {
        add(run.runId, 'registered_run_directory_missing');
        continue;
      }
      if (ownerOnlyDir(dir) !== undefined) continue;
      if (readOwnerFile(path.join(dir, LEDGER_LOCK_FILE_NAME), 1024) !== undefined) add(run.runId, 'run_ledger_lock_present');
      // Ownership journal: replayed from disk for every earlier run, independently of the ledger.
      const journal = journalState(dir, run.runId);
      if (journal.rule !== undefined) add(run.runId, journal.rule);
      else if (journal.unresolved.length > 0) add(run.runId, run.closed?.finalState === 'cleaned' ? 'registry_ownership_mismatch' : 'ownership_unresolved');
      const ledger = readOwnerFile(path.join(dir, LEDGER_FILE_NAME), MAX_LEDGER_BYTES);
      // B2 async boundary hardening: beginRun creates the (empty) ledger file durably, so a missing file is always an
      // integrity failure, also for a run closed as NO_LEDGER_RECORDS (that record is accepted only together with an
      // existing, empty ledger file).
      if (ledger === undefined) {
        add(run.runId, 'run_ledger_missing');
        continue;
      }
      if (ledger === '') {
        // A registered run without any ledger record created nothing (write-ahead), but it must still be closed.
        if (run.closed === undefined) add(run.runId, 'run_not_closed');
        else if (run.closed.ledgerDigest !== 'NO_LEDGER_RECORDS' || run.closed.finalState !== 'cleaned') add(run.runId, 'registry_ledger_mismatch');
        continue;
      }
      if (ledger === null) {
        add(run.runId, 'run_ledger_unreadable_or_corrupt');
        continue;
      }
      const replay = replayLedgerText(ledger);
      if (!replay.ok) {
        add(run.runId, 'run_ledger_unreadable_or_corrupt');
        continue;
      }
      if (decideRecovery(replay).action !== 'NONE') add(run.runId, 'run_needs_recovery');
      if (run.closed === undefined) add(run.runId, 'run_not_closed');
      else {
        if (run.closed.finalState === 'recovery_required') add(run.runId, 'run_closed_recovery_required');
        if (run.closed.ledgerDigest !== replay.view.lastDigest || run.closed.finalState !== replay.view.state) add(run.runId, 'registry_ledger_mismatch');
      }
    }
    return Object.freeze(problems);
  }

  // Registers a new run durably, THEN creates its private directory and opens its ledger.
  beginRun(runId: string, nonce: string, clockRecord?: HostClockReading): { readonly ok: true; readonly handle: RunHandle } | { readonly ok: false; readonly rules: readonly string[] } {
    this.#assertHeld();
    if (typeof runId !== 'string' || !RUN_ID.test(runId)) return { ok: false, rules: ['run_id_invalid'] };
    if (typeof nonce !== 'string' || !NONCE.test(nonce)) return { ok: false, rules: ['nonce_invalid'] };
    if (this.#active !== undefined) return { ok: false, rules: ['session_run_already_active'] };
    const problems = this.audit();
    if (problems.length > 0) return { ok: false, rules: Object.freeze([...new Set(problems.map((p) => p.rule))]) };
    const r = this.#replay();
    if (r.runs.has(runId)) return { ok: false, rules: ['run_id_reused'] };
    if (r.nonces.has(nonce)) return { ok: false, rules: ['authorization_replayed'] };
    if (clockRecord === undefined) this.#append('RUN_REGISTERED', { runId, nonce });
    else {
      // One line: the nonce is consumed and the clock advanced together, or neither (a torn line is dropped at open).
      const c = this.#clockCheck(r, clockRecord);
      if (!c.ok) return { ok: false, rules: [c.rule] };
      this.#append('RUN_REGISTERED_AT', { runId, nonce, wallEpochMs: c.wallEpochMs, uncertaintyMs: clockRecord.uncertaintyMs });
      this.#writeClockHead();
    }
    this.#active = runId;
    const dir = path.join(this.#root, RUNS_DIR_NAME, runId);
    fs.mkdirSync(dir, { mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    // The empty ledger file and the empty ownership journal exist from the start (durable), before any process can be
    // started, so their later absence is always detected.
    for (const name of [LEDGER_FILE_NAME, OWNERSHIP_JOURNAL_FILE_NAME]) {
      const fd = fs.openSync(path.join(dir, name), OPEN_NEW, 0o600);
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    }
    fsyncDir(dir);
    fsyncDir(path.join(this.#root, RUNS_DIR_NAME));
    const journal = openJournal(dir, runId);
    const store = openPrivateLedgerStore({ dataDir: dir, repositoryRoot: this.#repositoryRoot });
    return { ok: true, handle: Object.freeze({ runId, store, directory: dir, journal }) };
  }

  // Closes a run: binds the final state to the ledger digest in the registry, then releases the run ledger lock.
  closeRun(handle: RunHandle): { readonly finalState: string; readonly ledgerDigest: string } {
    this.#assertHeld();
    // Only the run this session began can be closed, exactly once (a second RUN_CLOSED would corrupt the registry).
    if (handle.runId !== this.#active) throw new LedgerStoreRefused('run_not_active_in_session');
    if (readOwnerFile(path.join(handle.directory, LEDGER_FILE_NAME), MAX_LEDGER_BYTES) === undefined) throw new LedgerStoreRefused('run_ledger_missing_at_close');
    const text = handle.store.read();
    const replay = text === '' ? undefined : replayLedgerText(text);
    if (replay !== undefined && !replay.ok) throw new LedgerStoreRefused('run_ledger_corrupt_at_close');
    const closed =
      replay === undefined ? { finalState: 'cleaned', ledgerDigest: 'NO_LEDGER_RECORDS' } : { finalState: replay.view.state, ledgerDigest: replay.view.lastDigest };
    if (closed.finalState !== 'cleaned' && closed.finalState !== 'recovery_required') throw new LedgerStoreRefused('run_not_in_a_final_state_at_close');
    // No run is closed while its ownership journal is incomplete / corrupt or holds an unresolved ownership.
    assertOwnershipResolved(handle.directory, handle.runId, 'process_ownership_unresolved');
    this.#append('RUN_CLOSED', { runId: handle.runId, ...closed });
    if (this.#active === handle.runId) this.#active = undefined;
    handle.journal.close();
    handle.store.close();
    return closed;
  }

  // Opens a registered, unclosed run's ledger for recovery. A stale ledger lock is reported, never broken.
  openRunForRecovery(runId: string): { readonly ok: true; readonly handle: RunHandle } | { readonly ok: false; readonly rule: string } {
    this.#assertHeld();
    const run = this.#replay().runs.get(runId);
    if (run === undefined) return { ok: false, rule: 'run_not_registered' };
    if (run.closed !== undefined && run.closed.finalState === 'cleaned') return { ok: false, rule: 'run_already_closed_cleaned' };
    const dir = path.join(this.#root, RUNS_DIR_NAME, runId);
    try {
      const journal = openJournal(dir, runId);
      let store: PrivateLedgerStore;
      try {
        store = openPrivateLedgerStore({ dataDir: dir, repositoryRoot: this.#repositoryRoot });
      } catch (e) {
        journal.close();
        throw e;
      }
      return { ok: true, handle: Object.freeze({ runId, store, directory: dir, journal }) };
    } catch (e) {
      if (e instanceof LedgerStoreRefused) return { ok: false, rule: e.rule === 'ledger_locked' ? 'stale_run_ledger_lock' : e.rule };
      throw e;
    }
  }

  // Records the outcome of a recovery (RUN_RECOVERED), bound to the ledger digest, then releases the run ledger lock.
  recordRecovery(handle: RunHandle): { readonly finalState: string; readonly ledgerDigest: string } {
    this.#assertHeld();
    const run = this.#replay().runs.get(handle.runId);
    if (run === undefined || run.closed?.finalState === 'cleaned' || handle.runId === this.#active) throw new LedgerStoreRefused('run_not_recoverable');
    if (readOwnerFile(path.join(handle.directory, LEDGER_FILE_NAME), MAX_LEDGER_BYTES) === undefined) throw new LedgerStoreRefused('run_ledger_missing_at_recovery');
    const text = handle.store.read();
    const replay = text === '' ? undefined : replayLedgerText(text);
    if (replay !== undefined && !replay.ok) throw new LedgerStoreRefused('run_ledger_corrupt_at_recovery');
    const outcome =
      replay === undefined ? { finalState: 'cleaned', ledgerDigest: 'NO_LEDGER_RECORDS' } : { finalState: replay.view.state, ledgerDigest: replay.view.lastDigest };
    if (outcome.finalState !== 'cleaned' && outcome.finalState !== 'recovery_required') throw new LedgerStoreRefused('run_not_recovered_to_a_final_state');
    // An unresolved ownership of the crashed Controller is never resolved by this API (evidence and a human gate).
    assertOwnershipResolved(handle.directory, handle.runId, 'process_ownership_unresolved_requires_human_gate');
    this.#append('RUN_RECOVERED', { runId: handle.runId, ...outcome });
    handle.journal.close();
    handle.store.close();
    return outcome;
  }

  // Read-only reconstruction of a registered run's ownership journal (for example after a Controller crash): every
  // record without a proven resolution. PID values are diagnostic only (never a signal authority).
  unresolvedOwnership(runId: string): { readonly ok: true; readonly unresolved: readonly ReplayedOwnership[] } | { readonly ok: false; readonly rule: string } {
    this.#assertHeld();
    if (!this.#replay().runs.has(runId)) return { ok: false, rule: 'run_not_registered' };
    const j = journalState(path.join(this.#root, RUNS_DIR_NAME, runId), runId);
    return j.rule !== undefined ? { ok: false, rule: j.rule } : { ok: true, unresolved: j.unresolved };
  }

  close(): void {
    if (!this.#open) return;
    this.#open = false;
    try {
      if (readOwnerFile(path.join(this.#root, REGISTRY_LOCK_FILE_NAME), 1024) === `${this.#token}\n`) fs.unlinkSync(path.join(this.#root, REGISTRY_LOCK_FILE_NAME));
      fsyncDir(this.#root);
    } catch {
      // Leaves the lock: the next open is refused (fail-closed).
    }
  }
}

// Operator action only: removes a registry lock left by a crashed session after the operator confirmed no session runs.
export function breakStaleRegistryLock(options: { readonly root: string; readonly repositoryRoot: string; readonly lockToken: string }): void {
  checkRoot(options.root, options.repositoryRoot);
  const lock = path.join(options.root, REGISTRY_LOCK_FILE_NAME);
  if (readOwnerFile(lock, 1024) !== `${options.lockToken}\n`) throw new LedgerStoreRefused('lock_token_mismatch');
  fs.unlinkSync(lock);
  fsyncDir(options.root);
}
