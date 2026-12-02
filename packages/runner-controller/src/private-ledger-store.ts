// Product write-ahead ledger store (B2-P1c Ledger Hardening; design.md §7.2・§9.5).
// The store lives in a dedicated private data directory OUTSIDE the repository:
//   - the directory path is absolute, normalized and contains no symbolic link anywhere (realpath(dir) === dir);
//   - the directory is a real directory owned by the current user with mode 0700, and is neither inside the
//     repository nor contains it;
//   - the ledger file and the lock file are regular files owned by the current user with mode 0600 (O_NOFOLLOW);
//   - one writer at a time: an exclusive lock file (O_CREAT | O_EXCL) holding a random token; a second writer is
//     refused (LEDGER_LOCKED). A lock left by a crashed writer is never broken automatically;
//   - every append is checked against the capacity limit before writing, written completely, fsync-ed, and its
//     resulting size is checked after writing; a new directory entry (ledger file, lock file) is made durable by
//     fsync-ing the directory.
// Authorization TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY denies `production_private_ledger_write`: openPrivateLedgerStore
// therefore opens only a dedicated child of the OS temporary directory (PRIVATE_LEDGER_TEST_DIR_PREFIX). Opening any
// other directory is refused before anything is created. Enabling the production directory needs a later Human Gate.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LEDGER_FILE_NAME, LedgerStoreRefused, MAX_LEDGER_BYTES, type LedgerStore } from './ledger-store.ts';

export const LEDGER_LOCK_FILE_NAME = 'run-ledger.lock';
export const PRIVATE_LEDGER_TEST_DIR_PREFIX = 'phantom-rc-private-ledger-';
// B2 pre-smoke hardening: a run ledger directory of a private run registry in a test root has exactly the shape
// <os tmpdir>/<PRIVATE_ROOT_TEST_DIR_PREFIX...>/runs/<run id>. Nothing else under a test root is accepted.
export const PRIVATE_ROOT_TEST_DIR_PREFIX = 'phantom-rc-private-root-';
const RUN_DIR_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
// B2-P1c: the production private data directory may not be written. A later Human Gate changes this constant.
export const PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false as const;

export class LedgerIntegrityError extends Error {
  readonly rule: string;
  constructor(rule: string) {
    super(`ledger_integrity_error:${rule}`);
    this.rule = rule;
  }
}

export interface PrivateLedgerOptions {
  readonly dataDir: string;
  readonly repositoryRoot: string;
  readonly maxBytes?: number;
}

const currentUid = (): number => os.userInfo().uid;
const isWithin = (child: string, parent: string): boolean => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);

function fsyncDirectory(dir: string): void {
  const fd = fs.openSync(dir, fs.constants.O_RDONLY);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function checkPrivateDirectory(dataDir: string, repositoryRoot: string): string {
  if (typeof dataDir !== 'string' || !path.isAbsolute(dataDir)) throw new LedgerStoreRefused('data_dir_not_absolute');
  if (path.normalize(dataDir) !== dataDir || dataDir.split(path.sep).includes('..') || dataDir.endsWith(path.sep)) throw new LedgerStoreRefused('data_dir_not_normalized');
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(dataDir);
  } catch {
    throw new LedgerStoreRefused('data_dir_missing');
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new LedgerStoreRefused('data_dir_not_plain_directory');
  // No symbolic link anywhere on the path (also catches /var -> /private/var style parents).
  if (fs.realpathSync(dataDir) !== dataDir) throw new LedgerStoreRefused('data_dir_path_has_symlink');
  if (stat.uid !== currentUid()) throw new LedgerStoreRefused('data_dir_not_owned_by_user');
  if ((stat.mode & 0o777) !== 0o700) throw new LedgerStoreRefused('data_dir_not_owner_only');
  if (typeof repositoryRoot !== 'string' || !path.isAbsolute(repositoryRoot)) throw new LedgerStoreRefused('repository_root_not_absolute');
  const repo = fs.realpathSync(repositoryRoot);
  if (isWithin(dataDir, repo) || isWithin(repo, dataDir)) throw new LedgerStoreRefused('data_dir_overlaps_repository');
  // Authorization gate (B2-P1c): only a dedicated child of the OS temporary directory.
  const tmpRoot = fs.realpathSync(os.tmpdir());
  const parts = path.relative(tmpRoot, dataDir).split(path.sep);
  const testDir =
    (path.dirname(dataDir) === tmpRoot && path.basename(dataDir).startsWith(PRIVATE_LEDGER_TEST_DIR_PREFIX)) ||
    (parts.length === 3 && (parts[0] as string).startsWith(PRIVATE_ROOT_TEST_DIR_PREFIX) && parts[1] === 'runs' && RUN_DIR_NAME.test(parts[2] as string));
  if (!testDir && !PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED) throw new LedgerStoreRefused('production_private_ledger_write_not_authorized');
  return dataDir;
}

function checkOwnedRegularFile(file: string, rule: string, maxBytes: number): fs.Stats | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new LedgerStoreRefused(`${rule}_not_regular`);
  if (stat.uid !== currentUid()) throw new LedgerStoreRefused(`${rule}_not_owned_by_user`);
  if ((stat.mode & 0o777) !== 0o600) throw new LedgerStoreRefused(`${rule}_not_owner_only`);
  if (stat.size > maxBytes) throw new LedgerStoreRefused(`${rule}_too_large`);
  return stat;
}

const OPEN_NEW = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW;

// Stage 2B WP6-1d-B (HD-0003, N-P1-11): a TypeScript `private constructor` is not private at run time. This
// module-private construction token (never exported, not a Symbol.for key, never stored on an object) is the only value
// the constructor accepts; only PrivateLedgerStore.open holds it, after its unchanged checks. It is separate from the lock token. A
// construction without it throws before the constructor body assigns any state, and the object never escapes.
const CONSTRUCT = Symbol('private-ledger-store');

export class PrivateLedgerStore implements LedgerStore {
  readonly #dir: string;
  readonly #file: string;
  readonly #lock: string;
  readonly #token: string;
  readonly #maxBytes: number;
  #open = true;
  // HD-0033 (WP-D HA-1 P1): set once by sealWrites, never cleared. An in-process control only: it stops every later write
  // through THIS object; it is not a cross-process exclusion (another process is kept out only by the lock file).
  #sealed: string | undefined;

  private constructor(construct: symbol, dir: string, maxBytes: number, lockToken: string) {
    if (construct !== CONSTRUCT) throw new Error('private_ledger_store_constructed_outside_open');
    this.#dir = dir;
    this.#file = path.join(dir, LEDGER_FILE_NAME);
    this.#lock = path.join(dir, LEDGER_LOCK_FILE_NAME);
    this.#token = lockToken;
    this.#maxBytes = maxBytes;
  }

  static open(options: PrivateLedgerOptions): PrivateLedgerStore {
    const maxBytes = options.maxBytes ?? MAX_LEDGER_BYTES;
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > MAX_LEDGER_BYTES) throw new LedgerStoreRefused('max_bytes_invalid');
    const dir = checkPrivateDirectory(options.dataDir, options.repositoryRoot);
    // Existing files are checked before taking the lock, so a refused open leaves nothing behind.
    checkOwnedRegularFile(path.join(dir, LEDGER_FILE_NAME), 'ledger_file', maxBytes);
    const token = randomUUID();
    let fd: number;
    try {
      fd = fs.openSync(path.join(dir, LEDGER_LOCK_FILE_NAME), OPEN_NEW, 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new LedgerStoreRefused('ledger_locked');
      throw new LedgerStoreRefused('lock_create_failed');
    }
    try {
      fs.writeSync(fd, `${token}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    const store = new PrivateLedgerStore(CONSTRUCT, dir, maxBytes, token);
    try {
      if (checkOwnedRegularFile(store.#file, 'ledger_file', maxBytes) === undefined) {
        const created = fs.openSync(store.#file, OPEN_NEW, 0o600);
        try {
          fs.fsyncSync(created);
        } finally {
          fs.closeSync(created);
        }
      }
      // Durability of the new directory entries (lock file, and the ledger file when it was created).
      fsyncDirectory(dir);
    } catch (error) {
      store.close();
      throw error;
    }
    return store;
  }

  #assertHeld(): void {
    if (!this.#open) throw new LedgerStoreRefused('store_closed');
    const lock = checkOwnedRegularFile(this.#lock, 'lock_file', 1024);
    if (lock === undefined) throw new LedgerIntegrityError('lock_lost');
    if (fs.readFileSync(this.#lock, 'utf8') !== `${this.#token}\n`) throw new LedgerIntegrityError('lock_taken_by_other_writer');
  }

  #size(): number {
    const stat = checkOwnedRegularFile(this.#file, 'ledger_file', this.#maxBytes);
    if (stat === undefined) throw new LedgerIntegrityError('ledger_file_missing');
    return stat.size;
  }

  read(): string {
    this.#assertHeld();
    this.#size();
    const fd = fs.openSync(this.#file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const bytes = fs.readFileSync(fd);
      if (bytes.length > this.#maxBytes) throw new LedgerStoreRefused('ledger_file_too_large');
      return bytes.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  }

  append(text: string): void {
    if (this.#sealed !== undefined) throw new LedgerStoreRefused('store_sealed');
    this.#assertHeld();
    const bytes = Buffer.from(text, 'utf8');
    const before = this.#size();
    // Capacity is checked before anything is written; a refused append writes nothing.
    if (before + bytes.length > this.#maxBytes) throw new LedgerStoreRefused('ledger_capacity_exceeded');
    const fd = fs.openSync(this.#file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW);
    try {
      let offset = 0;
      while (offset < bytes.length) offset += fs.writeSync(fd, bytes, offset, bytes.length - offset);
      fs.fsyncSync(fd);
      // After the write: the file grew by exactly this record (another writer or a short write is detected).
      if (fs.fstatSync(fd).size !== before + bytes.length) throw new LedgerIntegrityError('ledger_size_mismatch_after_append');
    } finally {
      fs.closeSync(fd);
    }
  }

  truncateTo(byteLength: number): void {
    if (this.#sealed !== undefined) throw new LedgerStoreRefused('store_sealed');
    this.#assertHeld();
    const size = this.#size();
    if (!Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > size) throw new Error('ledger_truncate_out_of_range');
    const fd = fs.openSync(this.#file, fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW);
    try {
      fs.ftruncateSync(fd, byteLength);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  // HD-0033 (WP-D HA-1 P1): seals the store for writes, for good (idempotent; the first reason is kept). Afterwards
  // append and truncateTo are refused (store_sealed) before anything is touched, read still works, and close() keeps the
  // lock file (the run stays visibly locked until the operator breaks the lock with its token). In-process only.
  sealWrites(reason: string): void {
    if (this.#sealed === undefined) this.#sealed = typeof reason === 'string' && reason.length > 0 ? reason : 'sealed';
  }

  // The reason of the write seal, or undefined while the store is not sealed.
  get writesSealed(): string | undefined {
    return this.#sealed;
  }

  // Releases the lock. The store cannot be used afterwards. A write-sealed store keeps its lock (HD-0033).
  close(): void {
    if (!this.#open) return;
    this.#open = false;
    if (this.#sealed !== undefined) return;
    try {
      if (fs.readFileSync(this.#lock, 'utf8') === `${this.#token}\n`) fs.unlinkSync(this.#lock);
      fsyncDirectory(this.#dir);
    } catch {
      // A lock that cannot be read or removed stays; the next open is refused (fail-closed).
    }
  }

  // True while this store is open and the lock file still holds this store's token.
  isHeld(): boolean {
    try {
      this.#assertHeld();
      return true;
    } catch {
      return false;
    }
  }

  get directory(): string {
    return this.#dir;
  }
}

export function openPrivateLedgerStore(options: PrivateLedgerOptions): PrivateLedgerStore {
  return PrivateLedgerStore.open(options);
}

// Removes a lock left by a crashed writer. Never automatic: the operator reads the token from the lock file, makes
// sure no Controller is running, and passes the exact token. The same directory checks and authorization gate apply.
export function breakStaleLedgerLock(options: PrivateLedgerOptions & { readonly lockToken: string }): void {
  const dir = checkPrivateDirectory(options.dataDir, options.repositoryRoot);
  const lock = path.join(dir, LEDGER_LOCK_FILE_NAME);
  if (checkOwnedRegularFile(lock, 'lock_file', 1024) === undefined) throw new LedgerStoreRefused('lock_missing');
  if (typeof options.lockToken !== 'string' || fs.readFileSync(lock, 'utf8') !== `${options.lockToken}\n`) throw new LedgerStoreRefused('lock_token_mismatch');
  fs.unlinkSync(lock);
  fsyncDirectory(dir);
}
