// VM configuration writer (B2 OS binding safety closure; B2 process ownership closure: crash consistency, file identity,
// orphan reconciliation). SOURCE ONLY for production: no production directory is created or written in this scope
// (PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false) and the production capability factory does not use this writer.
//
// Directory: absolute, normalized, owner-only (0700), owned by the user, no symbolic link on the path, outside the
// repository; only a test temporary directory (<os tmpdir>/VM_CONFIG_TEST_DIR_PREFIX...) in this scope. Its identity
// (device, inode) is recorded at open and checked before every operation: a replaced directory refuses everything.
//
// Write protocol for `prc-<16 hex>.yaml` (each step durable before the next; nothing is ever overwritten):
//   0. temporary file .<name>.tmp-<random> created EMPTY             O_CREAT|O_EXCL|O_NOFOLLOW 0600; its descriptor is
//                     held open until the write ends, and its identity {dev, ino, birth} is taken by fstat(fd)
//   1. intent record  .<name>.intent  {name, sha256, tmp, dev, ino, birth}   O_EXCL 0600, fsync, dir fsync
//   2. the text is written through the held descriptor, fsync
//   3. publish        hard link tmp -> <name>                        fails if <name> exists (no overwrite race); the
//                     published name must be the inode of the held descriptor (lstat(<name>) == fstat(fd))
//   4. owned record   .<name>.owned  {name, sha256, dev, ino, birth} O_EXCL 0600, fsync, dir fsync
//   5. remove the temporary file and the intent record, dir fsync
// Inode reuse (B2 process ownership closure CI fix): file systems such as ext4 / tmpfs reuse a freed inode number at
// once, so an identity taken by lstat on a NAME after the descriptor was closed proves nothing (a substituted file can
// get the same dev / ino). While the descriptor is open the inode cannot be freed, so its number cannot be reused by
// another file: every live comparison is against fstat(fd). After a crash the descriptor is gone; the recorded birth
// time is then an additional discriminator (only where the file system reports one; see Limits).
// File identity fail-closed (B2 durable ownership final safety): after a successful write the descriptor of the
// published inode stays open in this writer (at most MAX_LIVE_DESCRIPTORS), so verify() / removeOwned() in the same
// session compare against fstat(fd) (LIVE_FD_IDENTITY_VERIFIED). Without a descriptor (after a restart) a file is the
// owned one only when its recorded birth time was STABLE (non-zero and unchanged by the link) and still matches
// (RECORDED_IDENTITY_VERIFIED). A birth time that is unavailable (0) or unstable (changed by the link, e.g. a change
// time reported as birth time) makes the identity unverifiable: dev / ino alone never prove ownership after a restart;
// such a file is REPLACED (owned record) or ORPHAN_PUBLISHED (intent) and is never deleted.
// Ownership is registered in memory only after the owned record is durable. A failure BEFORE the publish removes the
// temporary file and the intent (best effort); a failure AFTER the publish never deletes the published file: the
// writer marks itself recovery-required and reconcile() decides.
//
// reconcile() (also run by open(), i.e. after a restart) classifies every entry of the directory:
//   owned record + file with the same device / inode and content       -> OWNED (leftover tmp / intent removed)
//   owned record, file missing                                          -> stale record removed (cleanup interrupted)
//   owned record, file with another identity or content                 -> REPLACED (problem, never deleted)
//   intent, no file                                                     -> abandoned before publish: tmp + intent removed
//   intent + file + its tmp that is the SAME inode as the file           -> published, adopted (owned record written)
//   intent + file, identity not provable                                -> ORPHAN_PUBLISHED (problem, never deleted)
//   file without any record / tmp without intent / anything else        -> UNTRACKED / UNEXPECTED (problem)
// Content (SHA-256) alone never proves ownership: a file with the same content but another inode is REPLACED.
// removeOwned() deletes a file only after re-checking its device / inode and content against the owned record.
// While any problem is unresolved, recoveryRequired() is true and the run that used this writer is not cleaned.
//
// A crash between step 0 and a durable intent leaves an empty temporary file without an intent: UNEXPECTED (never
// deleted, recovery required). A temporary file whose identity is not the recorded one is never deleted.
// Limits (documented, NOT_PROVEN on a real file system): after a crash, an inode number reused for a file with the same
// content and the same reported birth time is indistinguishable (no inode generation number in Node.js); where the
// file system or kernel reports no birth time (0) only dev / ino remain; where it reports the change time instead,
// identities taken before the link no longer match after it (fail-closed: ORPHAN_PUBLISHED / REPLACED). The durability of fsync and directory fsync depends on the
// file system (APFS / ext4 semantics); link + unlink is not one atomic step (the owned record and the reconcile cover
// the gap); a process with the same user's rights can still replace files between a check and an unlink.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canonicalJson } from './canonical-digest.ts';
import { VM_NAME_PATTERN } from './lima-command.ts';
import type { ConfigWriter } from './lima-backend.ts';

export const VM_CONFIG_TEST_DIR_PREFIX = 'phantom-rc-private-config-';
export const PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false as const;
const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_RECORD_BYTES = 4096;
const OPEN_NEW = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW;
const INTENT_FORMAT = 'phantom-repro/vm-config-intent/v2';
const OWNED_FORMAT = 'phantom-repro/vm-config-owned/v3';
const MAX_LIVE_DESCRIPTORS = 16;

export const CONFIG_IDENTITY_STATUSES = Object.freeze(['LIVE_FD_IDENTITY_VERIFIED', 'RECORDED_IDENTITY_VERIFIED', 'BIRTH_TIME_UNAVAILABLE', 'BIRTH_TIME_UNSTABLE', 'IDENTITY_MISMATCH', 'IDENTITY_UNVERIFIABLE'] as const);
export type ConfigIdentityStatus = (typeof CONFIG_IDENTITY_STATUSES)[number];
type BirthStatus = 'STABLE' | 'UNAVAILABLE' | 'UNSTABLE';

export const CONFIG_WRITE_STEPS = Object.freeze([
  'tmp_create',
  'intent_write',
  'intent_fsync',
  'dir_fsync_intent',
  'tmp_write',
  'tmp_fsync',
  'publish_link',
  'owned_write',
  'owned_fsync',
  'dir_fsync_owned',
  'tmp_unlink',
  'intent_unlink',
  'dir_fsync_final',
  'remove_unlink',
  'owned_unlink',
] as const);
export type ConfigWriteStep = (typeof CONFIG_WRITE_STEPS)[number];

export const CONFIG_PROBLEMS = Object.freeze(['ORPHAN_PUBLISHED', 'REPLACED', 'UNTRACKED', 'UNEXPECTED', 'CLEANUP_FAILED', 'DIRECTORY_REPLACED', 'RECORD_MALFORMED'] as const);
export type ConfigProblemRule = (typeof CONFIG_PROBLEMS)[number];

export interface ConfigProblem {
  readonly name: string;
  readonly rule: ConfigProblemRule;
}

export interface ReconcileReport {
  readonly status: 'CLEAN' | 'RECOVERY_REQUIRED';
  readonly owned: readonly string[];
  readonly adopted: readonly string[];
  readonly removedLeftovers: readonly string[];
  readonly problems: readonly ConfigProblem[];
}

export class VmConfigWriterRefused extends Error {
  readonly rule: string;
  constructor(rule: string) {
    super(`vm_config_writer_refused:${rule}`);
    this.rule = rule;
  }
}

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

interface Identity {
  readonly dev: string;
  readonly ino: string;
  readonly birth: string;
}

const identityFromStats = (st: fs.BigIntStats): Identity => ({ dev: st.dev.toString(), ino: st.ino.toString(), birth: st.birthtimeNs.toString() });

function identityOf(file: string): Identity | undefined {
  try {
    const st = fs.lstatSync(file, { bigint: true });
    if (st.isSymbolicLink()) return undefined;
    return identityFromStats(st);
  } catch {
    return undefined;
  }
}

// Live comparison against a held descriptor: dev / ino suffice (the inode cannot be reused while it is open).
const sameInode = (a: Identity | undefined, b: Identity | undefined) => a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino;
// Comparison against a recorded identity (no descriptor held, e.g. after a restart): the birth time too.
const sameRecorded = (a: Identity | undefined, b: Identity | undefined) => sameInode(a, b) && (a as Identity).birth === (b as Identity).birth;
const isIdentityField = (v: unknown) => typeof v === 'string' && /^[0-9]{1,40}$/.test(v);

function regularOwnerFile(file: string): boolean {
  try {
    const st = fs.lstatSync(file);
    return !st.isSymbolicLink() && st.isFile() && st.uid === os.userInfo().uid && (st.mode & 0o777) === 0o600;
  } catch {
    return false;
  }
}

function checkDirectory(dir: string, repositoryRoot: string, runtimeValidationConfigs: boolean): void {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || path.normalize(dir) !== dir || dir.endsWith(path.sep)) throw new VmConfigWriterRefused('config_dir_not_normalized_absolute');
  let st: fs.Stats;
  try {
    st = fs.lstatSync(dir);
  } catch {
    throw new VmConfigWriterRefused('config_dir_missing');
  }
  if (st.isSymbolicLink() || !st.isDirectory()) throw new VmConfigWriterRefused('config_dir_not_plain_directory');
  if (fs.realpathSync(dir) !== dir) throw new VmConfigWriterRefused('config_dir_path_has_symlink');
  if (st.uid !== os.userInfo().uid) throw new VmConfigWriterRefused('config_dir_not_owned_by_user');
  if ((st.mode & 0o777) !== 0o700) throw new VmConfigWriterRefused('config_dir_not_owner_only');
  const repo = fs.realpathSync(repositoryRoot);
  if (dir === repo || dir.startsWith(`${repo}${path.sep}`) || repo.startsWith(`${dir}${path.sep}`)) throw new VmConfigWriterRefused('config_dir_overlaps_repository');
  // Stage 2B WP2: the runtime-validation configs directory `<private root>/configs`. Only
  // runtime-validation-config-writer.ts may request this mode, after checkPrivateRuntimeRoot accepted the root (the only
  // src importer of this module, checked by test/boundary.test.ts). The parent must be a plain 0700 directory of the user.
  if (runtimeValidationConfigs) {
    if (path.basename(dir) !== 'configs') throw new VmConfigWriterRefused('config_dir_not_runtime_validation_configs');
    let parent: fs.Stats;
    try {
      parent = fs.lstatSync(path.dirname(dir));
    } catch {
      throw new VmConfigWriterRefused('private_root_missing');
    }
    if (parent.isSymbolicLink() || !parent.isDirectory() || parent.uid !== os.userInfo().uid || (parent.mode & 0o777) !== 0o700) throw new VmConfigWriterRefused('private_root_not_owner_only_directory');
    return;
  }
  const tmpRoot = fs.realpathSync(os.tmpdir());
  const testDir = path.dirname(dir) === tmpRoot && path.basename(dir).startsWith(VM_CONFIG_TEST_DIR_PREFIX);
  if (!testDir && !PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED) throw new VmConfigWriterRefused('production_config_write_not_authorized');
}

const isConfigName = (base: string) => base.endsWith('.yaml') && VM_NAME_PATTERN.test(base.slice(0, -5));

interface OwnedRecord {
  readonly format: typeof OWNED_FORMAT;
  readonly name: string;
  readonly sha256: string;
  readonly dev: string;
  readonly ino: string;
  readonly birth: string;
  readonly birthStatus: BirthStatus;
}

export interface VmConfigWriterOptions {
  readonly configDir: string;
  readonly repositoryRoot: string;
  // Fault injection seam for synthetic tests: called before each durable step; a throw makes that step fail.
  readonly fault?: (step: ConfigWriteStep, name: string) => void;
  // Synthetic tests only: maps every observed birth time (to simulate a file system without a usable birth time). It can
  // only make identities less verifiable.
  readonly observeBirth?: (birthNs: string) => string;
  // Stage 2B WP2: set only by runtime-validation-config-writer.ts (see checkDirectory).
  readonly runtimeValidationConfigs?: true;
}

// Stage 2B WP6-1d-A (HD-0002, N-P1-11): a TypeScript `private constructor` is not private at run time. This
// module-private token (never exported, not a Symbol.for key, never stored on an object) is the only value the
// constructor accepts; only PrivateVmConfigWriter.open below holds it, after its unchanged directory checks. A
// construction without it throws before the constructor body assigns any state, and the object never escapes.
const CONSTRUCT = Symbol('private-vm-config-writer');

export class PrivateVmConfigWriter implements ConfigWriter {
  readonly #dir: string;
  readonly #repositoryRoot: string;
  readonly #dirIdentity: Identity;
  readonly #runtimeValidationConfigs: boolean;
  readonly #fault: ((step: ConfigWriteStep, name: string) => void) | undefined;
  readonly #observeBirth: ((birthNs: string) => string) | undefined;
  readonly #owned = new Map<string, OwnedRecord>();
  // Descriptors of published inodes written in this session (the inode cannot be freed or its number reused).
  readonly #live = new Map<string, number>();
  #problems: ConfigProblem[] = [];
  #dirty = false;

  private constructor(construct: symbol, dir: string, repositoryRoot: string, identity: Identity, fault: VmConfigWriterOptions['fault'], observeBirth: VmConfigWriterOptions['observeBirth'], runtimeValidationConfigs: boolean) {
    if (construct !== CONSTRUCT) throw new Error('private_vm_config_writer_constructed_outside_open');
    this.#runtimeValidationConfigs = runtimeValidationConfigs;
    this.#dir = dir;
    this.#repositoryRoot = repositoryRoot;
    this.#dirIdentity = identity;
    this.#fault = fault;
    this.#observeBirth = observeBirth;
  }

  #fromStats(st: fs.BigIntStats): Identity {
    const id = identityFromStats(st);
    return this.#observeBirth === undefined ? id : { ...id, birth: this.#observeBirth(id.birth) };
  }

  #identityOf(file: string): Identity | undefined {
    const id = identityOf(file);
    return id === undefined || this.#observeBirth === undefined ? id : { ...id, birth: this.#observeBirth(id.birth) };
  }

  // Identity of an owned file: live descriptor first, otherwise the recorded identity (only with a stable birth time).
  #identityStatus(final: string, rec: { readonly name: string; readonly dev: string; readonly ino: string; readonly birth: string; readonly birthStatus: BirthStatus }): ConfigIdentityStatus {
    const now = this.#identityOf(final);
    const fd = this.#live.get(rec.name);
    if (fd !== undefined) {
      let held: Identity | undefined;
      try {
        held = this.#fromStats(fs.fstatSync(fd, { bigint: true }));
      } catch {
        held = undefined;
      }
      if (held === undefined || now === undefined) return 'IDENTITY_UNVERIFIABLE';
      return sameInode(now, held) && sameInode(held, rec) ? 'LIVE_FD_IDENTITY_VERIFIED' : 'IDENTITY_MISMATCH';
    }
    if (now === undefined) return 'IDENTITY_UNVERIFIABLE';
    if (rec.birthStatus === 'UNAVAILABLE' || rec.birth === '0' || now.birth === '0') return 'BIRTH_TIME_UNAVAILABLE';
    if (rec.birthStatus !== 'STABLE') return 'BIRTH_TIME_UNSTABLE';
    return sameRecorded(now, rec) ? 'RECORDED_IDENTITY_VERIFIED' : 'IDENTITY_MISMATCH';
  }

  // Diagnostic: the identity status of a file this writer owns (IDENTITY_UNVERIFIABLE for any other file).
  identityStatus(file: string): ConfigIdentityStatus {
    const name = this.#nameOf(file);
    const rec = name === undefined ? undefined : this.#owned.get(name);
    return rec === undefined ? 'IDENTITY_UNVERIFIABLE' : this.#identityStatus(path.join(this.#dir, rec.name), rec);
  }

  // Closes the live descriptors (later comparisons use the recorded identity only).
  close(): void {
    for (const [name, fd] of this.#live) {
      try {
        fs.closeSync(fd);
      } catch {
        this.#dirty = true;
      }
      this.#live.delete(name);
    }
  }

  // Opens the directory and reconciles it (restart path): durable owned records are loaded, leftovers handled.
  static open(options: VmConfigWriterOptions): PrivateVmConfigWriter {
    const rv = options.runtimeValidationConfigs === true;
    checkDirectory(options.configDir, options.repositoryRoot, rv);
    const identity = identityOf(options.configDir);
    if (identity === undefined) throw new VmConfigWriterRefused('config_dir_identity_unavailable');
    const w = new PrivateVmConfigWriter(CONSTRUCT, options.configDir, options.repositoryRoot, identity, options.fault, options.observeBirth, rv);
    w.reconcile();
    return w;
  }

  get directory(): string {
    return this.#dir;
  }

  #step(step: ConfigWriteStep, name: string): void {
    this.#fault?.(step, name);
  }

  #dirUnchanged(): boolean {
    try {
      checkDirectory(this.#dir, this.#repositoryRoot, this.#runtimeValidationConfigs);
    } catch {
      return false;
    }
    const id = identityOf(this.#dir);
    return id !== undefined && id.dev === this.#dirIdentity.dev && id.ino === this.#dirIdentity.ino;
  }

  #fsyncDir(step: ConfigWriteStep, name: string): void {
    this.#step(step, name);
    const fd = fs.openSync(this.#dir, fs.constants.O_RDONLY);
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  #writeFd(fd: number, bytes: Buffer, fsyncStep: ConfigWriteStep, name: string): void {
    let off = 0;
    while (off < bytes.length) off += fs.writeSync(fd, bytes, off, bytes.length - off);
    this.#step(fsyncStep, name);
    fs.fsyncSync(fd);
  }

  #writeNew(file: string, bytes: Buffer, writeStep: ConfigWriteStep, fsyncStep: ConfigWriteStep, name: string): void {
    this.#step(writeStep, name);
    const fd = fs.openSync(file, OPEN_NEW, 0o600);
    try {
      this.#writeFd(fd, bytes, fsyncStep, name);
    } finally {
      fs.closeSync(fd);
    }
  }

  #record(name: string, kind: 'intent' | 'owned'): string {
    return path.join(this.#dir, `.${name}.${kind}`);
  }

  #nameOf(file: string): string | undefined {
    if (typeof file !== 'string' || path.dirname(file) !== this.#dir) return undefined;
    const base = path.basename(file);
    return isConfigName(base) ? base : undefined;
  }

  write(file: string, text: string): 'WRITTEN' | 'FAILED' {
    const name = this.#nameOf(file);
    if (name === undefined || typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BYTES) return 'FAILED';
    if (!this.#dirUnchanged()) {
      this.#problem(name, 'DIRECTORY_REPLACED');
      return 'FAILED';
    }
    const final = path.join(this.#dir, name);
    const intentFile = this.#record(name, 'intent');
    const ownedFile = this.#record(name, 'owned');
    if ([final, intentFile, ownedFile].some((f) => fs.existsSync(f) || identityOf(f) !== undefined)) return 'FAILED';
    if (this.#live.size >= MAX_LIVE_DESCRIPTORS) return 'FAILED';
    const bytes = Buffer.from(text, 'utf8');
    const digest = sha256(bytes);
    const tmpBase = `.${name}.tmp-${randomBytes(8).toString('hex')}`;
    const tmp = path.join(this.#dir, tmpBase);
    let published = false;
    let fd: number | undefined;
    let tmpId: Identity | undefined;
    let intentCreated = false;
    let keepFd = false;
    try {
      // The temporary file is created first and its descriptor is held: its identity comes from fstat, never from a
      // name, and its inode cannot be freed (nor its number reused) until the descriptor is closed.
      this.#step('tmp_create', name);
      fd = fs.openSync(tmp, OPEN_NEW, 0o600);
      tmpId = this.#fromStats(fs.fstatSync(fd, { bigint: true }));
      const intent = { format: INTENT_FORMAT, name, sha256: digest, tmp: tmpBase, dev: tmpId.dev, ino: tmpId.ino, birth: tmpId.birth };
      this.#step('intent_write', name);
      const intentFd = fs.openSync(intentFile, OPEN_NEW, 0o600);
      intentCreated = true; // created by this O_EXCL open: this writer's own
      try {
        this.#writeFd(intentFd, Buffer.from(`${canonicalJson(intent) as string}\n`, 'utf8'), 'intent_fsync', name);
      } finally {
        fs.closeSync(intentFd);
      }
      this.#fsyncDir('dir_fsync_intent', name);
      this.#step('tmp_write', name);
      this.#writeFd(fd, bytes, 'tmp_fsync', name);
      this.#step('publish_link', name);
      fs.linkSync(tmp, final);
      published = true;
      // The published name must be the inode of the held descriptor (not merely a file with the same number).
      const id = this.#identityOf(final);
      const afterLink = this.#fromStats(fs.fstatSync(fd, { bigint: true }));
      if (!sameInode(id, tmpId) || !sameInode(afterLink, tmpId)) throw new Error('published_file_identity_mismatch');
      // The birth time is usable after a restart only when the file system reports one and the link did not change it.
      const birthStatus: BirthStatus = tmpId.birth === '0' ? 'UNAVAILABLE' : afterLink.birth === tmpId.birth && (id as Identity).birth === tmpId.birth ? 'STABLE' : 'UNSTABLE';
      const owned: OwnedRecord = { format: OWNED_FORMAT, name, sha256: digest, dev: tmpId.dev, ino: tmpId.ino, birth: tmpId.birth, birthStatus };
      this.#writeNew(ownedFile, Buffer.from(`${canonicalJson(owned) as string}\n`, 'utf8'), 'owned_write', 'owned_fsync', name);
      this.#fsyncDir('dir_fsync_owned', name);
      // Durable ownership: only now in memory, with the live descriptor of the published inode.
      this.#owned.set(name, owned);
      this.#live.set(name, fd);
      keepFd = true;
      this.#step('tmp_unlink', name);
      fs.unlinkSync(tmp);
      this.#step('intent_unlink', name);
      fs.unlinkSync(intentFile);
      this.#fsyncDir('dir_fsync_final', name);
      return 'WRITTEN';
    } catch {
      if (published) {
        // Never delete a published file here: reconcile() decides (it may adopt it, or report an orphan).
        this.#dirty = true;
        return 'FAILED';
      }
      let cleaned = true;
      // The temporary name is removed only while it is still the held descriptor's inode; a substituted file stays.
      try {
        const now = this.#identityOf(tmp);
        if (now !== undefined) {
          if (sameInode(now, tmpId)) fs.unlinkSync(tmp);
          else cleaned = false;
        }
      } catch {
        cleaned = false;
      }
      try {
        if (intentCreated && identityOf(intentFile) !== undefined) fs.unlinkSync(intentFile);
      } catch {
        cleaned = false;
      }
      if (!cleaned) this.#dirty = true;
      return 'FAILED';
    } finally {
      if (fd !== undefined && !keepFd) {
        try {
          fs.closeSync(fd);
        } catch {
          this.#dirty = true;
        }
      }
    }
  }

  #problem(name: string, rule: ConfigProblemRule): void {
    if (!this.#problems.some((p) => p.name === name && p.rule === rule)) this.#problems.push(Object.freeze({ name, rule }));
  }

  #readRecord(file: string): Record<string, unknown> | undefined {
    if (!regularOwnerFile(file)) return undefined;
    try {
      const text = fs.readFileSync(file, 'utf8');
      if (Buffer.byteLength(text, 'utf8') > MAX_RECORD_BYTES) return undefined;
      const v: unknown = JSON.parse(text);
      return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  }

  #fileMatches(final: string, rec: { name: string; sha256: string; dev: string; ino: string; birth: string; birthStatus: BirthStatus }): boolean {
    if (!regularOwnerFile(final)) return false;
    const status = this.#identityStatus(final, rec);
    if (status !== 'LIVE_FD_IDENTITY_VERIFIED' && status !== 'RECORDED_IDENTITY_VERIFIED') return false;
    try {
      return sha256(fs.readFileSync(final)) === rec.sha256;
    } catch {
      return false;
    }
  }

  // Classifies every entry of the directory and repairs only what is provably this writer's own leftover.
  reconcile(): ReconcileReport {
    const owned: string[] = [];
    const adopted: string[] = [];
    const removed: string[] = [];
    this.#problems = [];
    this.#owned.clear();
    if (!this.#dirUnchanged()) {
      this.#problem('-', 'DIRECTORY_REPLACED');
      this.#dirty = true;
      return this.#report(owned, adopted, removed);
    }
    let entries: string[];
    try {
      entries = fs.readdirSync(this.#dir);
    } catch {
      this.#problem('-', 'UNEXPECTED');
      return this.#report(owned, adopted, removed);
    }
    const names = new Set<string>();
    const claimed = new Set<string>();
    for (const e of entries) {
      const m = e.match(/^(?:(prc-[0-9a-f]{16}\.yaml)|\.(prc-[0-9a-f]{16}\.yaml)\.(?:intent|owned|tmp-[0-9a-f]{16}))$/);
      const base = m === null ? undefined : (m[1] ?? m[2]);
      if (base === undefined || !isConfigName(base)) this.#problem(e, 'UNEXPECTED');
      else names.add(base);
    }
    const remove = (base: string): boolean => {
      try {
        fs.unlinkSync(path.join(this.#dir, base));
        removed.push(base);
        claimed.add(base);
        return true;
      } catch {
        this.#problem(base, 'CLEANUP_FAILED');
        return false;
      }
    };
    for (const name of [...names].sort()) {
      const final = path.join(this.#dir, name);
      const hasFinal = this.#identityOf(final) !== undefined;
      const ownedBase = `.${name}.owned`;
      const intentBase = `.${name}.intent`;
      const ownedRec = entries.includes(ownedBase) ? this.#readRecord(path.join(this.#dir, ownedBase)) : undefined;
      const intentRec = entries.includes(intentBase) ? this.#readRecord(path.join(this.#dir, intentBase)) : undefined;
      const validIdentity = (rec: Record<string, unknown>) => typeof rec.sha256 === 'string' && /^[0-9a-f]{64}$/.test(rec.sha256) && isIdentityField(rec.dev) && isIdentityField(rec.ino) && isIdentityField(rec.birth);
      const validBirthStatus = (rec: Record<string, unknown>) => rec.birthStatus === 'STABLE' || rec.birthStatus === 'UNAVAILABLE' || rec.birthStatus === 'UNSTABLE';
      if (entries.includes(ownedBase) && (ownedRec === undefined || ownedRec.format !== OWNED_FORMAT || ownedRec.name !== name || !validIdentity(ownedRec) || !validBirthStatus(ownedRec))) {
        this.#problem(name, 'RECORD_MALFORMED');
        claimed.add(ownedBase);
        continue;
      }
      if (entries.includes(intentBase) && (intentRec === undefined || intentRec.format !== INTENT_FORMAT || intentRec.name !== name || !validIdentity(intentRec))) {
        this.#problem(name, 'RECORD_MALFORMED');
        claimed.add(intentBase);
        continue;
      }
      const intentTmp = typeof intentRec?.tmp === 'string' && /^\.prc-[0-9a-f]{16}\.yaml\.tmp-[0-9a-f]{16}$/.test(intentRec.tmp) ? intentRec.tmp : undefined;
      // The identity the writer took from its held descriptor (fstat) before anything was written.
      const intentId: Identity | undefined = intentRec === undefined ? undefined : { dev: String(intentRec.dev), ino: String(intentRec.ino), birth: String(intentRec.birth) };
      // After a restart dev / ino alone are not enough: the recorded birth time must be available and still match.
      const tmpIsOwn = (): boolean =>
        intentTmp !== undefined && entries.includes(intentTmp) && intentId !== undefined && intentId.birth !== '0' && sameRecorded(this.#identityOf(path.join(this.#dir, intentTmp)), intentId);
      // Removes the recorded temporary file only when it is provably the writer's own; otherwise it stays (problem).
      const removeOwnTmp = (): boolean => {
        if (intentTmp === undefined || !entries.includes(intentTmp)) return true;
        claimed.add(intentTmp);
        if (!tmpIsOwn()) {
          this.#problem(intentTmp, 'UNEXPECTED');
          return false;
        }
        return remove(intentTmp);
      };
      if (ownedRec !== undefined) {
        claimed.add(ownedBase);
        const rec = ownedRec as unknown as OwnedRecord;
        if (!hasFinal) {
          remove(ownedBase);
        } else if (this.#fileMatches(final, rec)) {
          this.#owned.set(name, Object.freeze({ ...rec }));
          owned.push(name);
          claimed.add(name);
        } else {
          this.#problem(name, 'REPLACED');
          claimed.add(name);
        }
        if (intentRec !== undefined) {
          claimed.add(intentBase);
          if (removeOwnTmp()) remove(intentBase);
        }
        continue;
      }
      if (intentRec !== undefined) {
        claimed.add(intentBase);
        const tmpPresent = intentTmp !== undefined && entries.includes(intentTmp);
        if (tmpPresent) claimed.add(intentTmp as string);
        if (!hasFinal) {
          // Abandoned before the publish: the writer's own tmp (recorded identity) and intent are removed; a tmp with
          // another identity is never deleted and the intent stays with it as evidence.
          if (removeOwnTmp()) remove(intentBase);
          continue;
        }
        claimed.add(name);
        const own = intentId as Identity;
        if (tmpIsOwn() && this.#fileMatches(final, { name, sha256: String(intentRec.sha256), ...own, birthStatus: 'STABLE' })) {
          // Provably this writer's publish: the final name and the temporary file are both the inode recorded from the
          // held descriptor (dev / ino / birth), with the intended content. Adopt it durably.
          const rec: OwnedRecord = { format: OWNED_FORMAT, name, sha256: String(intentRec.sha256), dev: own.dev, ino: own.ino, birth: own.birth, birthStatus: 'STABLE' };
          try {
            this.#writeNew(path.join(this.#dir, ownedBase), Buffer.from(`${canonicalJson(rec) as string}\n`, 'utf8'), 'owned_write', 'owned_fsync', name);
            this.#fsyncDir('dir_fsync_owned', name);
            this.#owned.set(name, rec);
            adopted.push(name);
            remove(intentTmp as string);
            remove(intentBase);
          } catch {
            this.#problem(name, 'ORPHAN_PUBLISHED');
          }
        } else this.#problem(name, 'ORPHAN_PUBLISHED');
        continue;
      }
      if (hasFinal) {
        this.#problem(name, 'UNTRACKED');
        claimed.add(name);
      }
    }
    for (const e of entries) if (!claimed.has(e) && !this.#problems.some((p) => p.name === e) && !removed.includes(e) && /\.tmp-/.test(e)) this.#problem(e, 'UNEXPECTED');
    this.#dirty = false;
    return this.#report(owned, adopted, removed);
  }

  #report(owned: string[], adopted: string[], removed: string[]): ReconcileReport {
    return Object.freeze({
      status: this.#problems.length === 0 ? ('CLEAN' as const) : ('RECOVERY_REQUIRED' as const),
      owned: Object.freeze([...owned]),
      adopted: Object.freeze([...adopted]),
      removedLeftovers: Object.freeze([...removed]),
      problems: Object.freeze([...this.#problems]),
    });
  }

  // True while a problem is unresolved or a failure after a publish was not reconciled yet.
  recoveryRequired(): boolean {
    return this.#dirty || this.#problems.length > 0;
  }

  ownedFiles(): readonly string[] {
    return Object.freeze([...this.#owned.keys()].map((n) => path.join(this.#dir, n)));
  }

  // True only when the file is one this writer durably owns and its identity and content are unchanged.
  verify(file: string): boolean {
    const name = this.#nameOf(file);
    const rec = name === undefined ? undefined : this.#owned.get(name);
    return rec !== undefined && this.#fileMatches(path.join(this.#dir, rec.name), rec);
  }

  // Stage 2B r7 audit P1: the content digest of a file this writer published and still owns (identity and content
  // re-checked); undefined otherwise.
  publishedDigest(file: string): string | undefined {
    const name = this.#nameOf(file);
    const rec = name === undefined ? undefined : this.#owned.get(name);
    return rec !== undefined && this.#fileMatches(path.join(this.#dir, rec.name), rec) ? `sha256:${rec.sha256}` : undefined;
  }

  // Removes the files this writer durably owns, each only after its device / inode and content were re-checked.
  // Returns the files that were not removed (they keep the writer recovery-required).
  removeOwned(): readonly string[] {
    const left: string[] = [];
    if (!this.#dirUnchanged()) {
      this.#problem('-', 'DIRECTORY_REPLACED');
      return Object.freeze([...this.#owned.keys()].map((n) => path.join(this.#dir, n)));
    }
    for (const [name, rec] of [...this.#owned.entries()]) {
      const final = path.join(this.#dir, name);
      if (!this.#fileMatches(final, rec)) {
        this.#problem(name, 'REPLACED');
        left.push(final);
        continue;
      }
      try {
        this.#step('remove_unlink', name);
        fs.unlinkSync(final);
      } catch {
        this.#problem(name, 'CLEANUP_FAILED');
        left.push(final);
        continue;
      }
      this.#owned.delete(name);
      const fd = this.#live.get(name);
      if (fd !== undefined) {
        this.#live.delete(name);
        try {
          fs.closeSync(fd);
        } catch {
          this.#dirty = true;
        }
      }
      try {
        this.#fsyncDir('dir_fsync_final', name);
        this.#step('owned_unlink', name);
        fs.unlinkSync(this.#record(name, 'owned'));
        this.#fsyncDir('dir_fsync_final', name);
      } catch {
        // The file is gone; the stale owned record is removed by the next reconcile().
        this.#dirty = true;
      }
    }
    return Object.freeze(left);
  }
}
