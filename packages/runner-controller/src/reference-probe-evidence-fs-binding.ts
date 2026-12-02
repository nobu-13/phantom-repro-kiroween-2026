// HD-0036-B2-P2 (WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY, P2B): the file system binding of the Evidence Store port v3.1
// (reference-probe-evidence-store.ts). Every OS operation of the Evidence Writer is in this one module, as a mapping over
// an injected syscall table (EvidenceFsSyscalls):
//   TEST        createEvidenceStorePortV31('TEST', syscalls) binds the table it is given. HD-0036-B2-P2-A1 (P2): its only
//               check against real I/O is the identity of the functions: a table that hands in a node:fs function itself
//               is refused, but a callback that wraps one (or does any other I/O) cannot be told apart from a fake. That
//               a TEST table has no side effect is NOT_PROVEN (TEST_SYSCALL_TABLE_SIDE_EFFECTS); the tests keep their
//               tables free of file system modules by their own static boundary, which is not a property of this check
//   PRODUCTION  openProductionEvidenceStorePortV31() is REFUSED while REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED is false (a
//               literal false; no CLI argument, environment variable or caller value changes it). The node:fs table
//               (nodeFsSyscalls) is built only past that check, so no test and no product path reaches it. No production
//               writer is bound in reference-probe-evidence-store.ts either (PRODUCTION_EVIDENCE_STORE_WRITER_BOUND false).
// Importing this module has no side effect (it defines functions and constants only).
//
// What the binding does (path based; Node.js has no openat / fstatat / mkdirat, no O_NOFOLLOW_ANY, no F_FULLFSYNC
// constant; HD-0036-B2-P2-D0 section 8):
//   describeRoot   lstat of the root and of every ancestor, realpath; Root Fact v2 (kind, real path, owner, mode, dev, ino)
//   openRoot       open(root, O_RDONLY | O_DIRECTORY | O_NOFOLLOW), fstat: the root handle and its identity
//   entryStatus    lstat(root/key): PRESENT / ABSENT
//   createExclusive open(root/key, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600), fstat: identity and facts
//   write          writeSync in a loop over the short writes; ENOSPC DISK_FULL, EDQUOT QUOTA_EXCEEDED, no progress SHORT_WRITE
//   syncFile       fsyncSync(file fd) (which sync level libuv used is not observable: SYNC_REPORTED_BY_PORT only)
//   closeFile      closeSync once; a throw is UNKNOWN; a handle is never closed twice
//   syncDirectory  fsyncSync(root fd) (its effect on APFS is NOT_PROVEN)
//   readBack       a new fd open(root/key, O_RDONLY | O_NOFOLLOW), fstat, lstat(root/key), read up to the limit; that fd
//                  is closed exactly once inside the operation, also when the read fails (READ_FAILED), and the close
//                  is part of the answer
//   reverifyRoot   fstat(root fd), lstat(root) and realpath(root)
//   closeRoot      closeSync once
// Never: unlink, rename, truncate, mkdir, chmod, chown, link, symlink, copy, writeFile, appendFile, rm.
//
// The contract items this binding cannot meet with Node.js standard APIs stay NOT_MET (EVIDENCE_FS_BINDING_CONTRACT_STATUS):
// open_relative_to_verified_directory_handle_no_toctou is NOT_MET (every operation re-resolves the root path; the root fd
// is an identity anchor only). Path re-resolution TOCTOU, an ABA replacement of the root or of an ancestor, and tampering
// by a process of the same user stay NOT_PROVEN. No chdir-based anchoring is implemented.
import fs from 'node:fs';
import os from 'node:os';
import {
  MAX_EVIDENCE_ARTIFACT_BYTES, type EvidenceCloseAnswer, type EvidenceFileIdentity, type EvidenceReadBackAnswerV31, type EvidenceRootFactV2, type EvidenceStorePortV31,
  type EvidenceSyncAnswer, type EvidenceWriteAnswerV31,
} from './reference-probe-evidence-store.ts';

export const REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED = false as const;
export const EVIDENCE_FS_BINDING_CONTRACT_STATUS = Object.freeze({
  exclusive_create_never_replace_existing: 'IMPLEMENTED_O_CREAT_O_EXCL',
  no_symbolic_link_followed_in_any_component: 'NOT_MET_LAST_COMPONENT_ONLY',
  open_relative_to_verified_directory_handle_no_toctou: 'NOT_MET',
  owner_only_permissions: 'CHECKED_MODE_BITS_ACL_NOT_VISIBLE',
  file_sync_before_close: 'IMPLEMENTED_SYNC_LEVEL_NOT_OBSERVABLE',
  directory_sync_after_create: 'IMPLEMENTED_EFFECT_NOT_PROVEN',
  no_rename_truncate_or_delete: 'IMPLEMENTED',
  read_back_digest_after_sync: 'IMPLEMENTED',
} as const);
export const EVIDENCE_FS_BINDING_NOT_PROVEN = Object.freeze(['path_re_resolution_toctou', 'aba_replacement', 'same_uid_tampering', 'real_os_durability', 'acl_and_file_flags',
  'test_syscall_table_side_effects'] as const);
// HD-0036-B2-P2-A1 (P2): what the TEST binding knows about the callbacks it binds.
export const TEST_SYSCALL_TABLE_SIDE_EFFECTS = 'NOT_PROVEN' as const;
export const TEST_SYSCALL_TABLE_CHECK = 'DIRECT_NODE_FS_FUNCTION_IDENTITY_ONLY' as const;

export interface EvidenceFsStat {
  readonly kind: 'DIRECTORY' | 'FILE' | 'SYMLINK' | 'OTHER';
  readonly dev: number;
  readonly ino: number;
  readonly uid: number;
  readonly mode: number;
  readonly nlink: number;
}
// The injected syscall table. Every member may throw an error with a string `code` (ENOENT, EEXIST, ELOOP, ENOSPC, ...).
export interface EvidenceFsSyscalls {
  readonly lstat: (path: string) => EvidenceFsStat;
  readonly realpath: (path: string) => string;
  readonly open: (path: string, flags: number, mode: number) => number;
  readonly fstat: (fd: number) => EvidenceFsStat;
  readonly write: (fd: number, buffer: Uint8Array, offset: number, length: number) => number;
  readonly fsync: (fd: number) => void;
  readonly close: (fd: number) => void;
  readonly read: (fd: number, buffer: Uint8Array, offset: number, length: number, position: number) => number;
  readonly euid: () => number;
  readonly flags: { readonly O_RDONLY: number; readonly O_WRONLY: number; readonly O_CREAT: number; readonly O_EXCL: number; readonly O_NOFOLLOW: number; readonly O_DIRECTORY: number };
}
export const EVIDENCE_FS_SYSCALLS = Object.freeze(['lstat', 'realpath', 'open', 'fstat', 'write', 'fsync', 'close', 'read', 'euid'] as const);
export const EVIDENCE_FS_FLAGS = Object.freeze(['O_RDONLY', 'O_WRONLY', 'O_CREAT', 'O_EXCL', 'O_NOFOLLOW', 'O_DIRECTORY'] as const);
export type EvidenceFsBinding =
  | { readonly status: 'BOUND'; readonly origin: 'TEST'; readonly port: EvidenceStorePortV31; readonly sideEffects: typeof TEST_SYSCALL_TABLE_SIDE_EFFECTS; readonly check: typeof TEST_SYSCALL_TABLE_CHECK }
  | { readonly status: 'REFUSED'; readonly rules: readonly string[] };

const codeOf = (e: unknown) => (typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string' ? (e as { code: string }).code : 'UNKNOWN');
const refused = (rules: readonly string[]): EvidenceFsBinding => Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze([...rules]) });
const ident = (s: EvidenceFsStat): EvidenceFileIdentity => Object.freeze({ dev: s.dev, ino: s.ino });

// The port over a syscall table. Handles are opaque objects; the descriptor behind each is kept here.
function portOver(sys: EvidenceFsSyscalls): EvidenceStorePortV31 {
  const handles = new WeakMap<object, { fd: number; path: string; closed: boolean }>();
  const F = sys.flags;
  const entryPath = (root: string, key: string) => `${root}/${key}`;
  const handleOf = (h: object) => {
    const x = handles.get(h);
    if (x === undefined) throw Object.assign(new Error('handle not issued by this port'), { code: 'EBADF' });
    return x;
  };
  // One close per descriptor: a second request never reaches the OS (the descriptor may already be reused).
  const closeOnce = (h: object): EvidenceCloseAnswer => {
    const x = handles.get(h);
    if (x === undefined || x.closed) return 'UNKNOWN';
    x.closed = true;
    try { sys.close(x.fd); return 'CLOSED'; } catch { return 'UNKNOWN'; }
  };
  const syncOf = (fd: number): EvidenceSyncAnswer => {
    try { sys.fsync(fd); return 'SYNCED'; } catch (e) { return ['ENOTSUP', 'EOPNOTSUPP', 'EINVAL'].includes(codeOf(e)) ? 'NOT_SUPPORTED' : 'FAILED'; }
  };
  const kindOf = (k: EvidenceFsStat['kind']): EvidenceRootFactV2['kind'] => (k === 'DIRECTORY' ? 'DIRECTORY' : k === 'SYMLINK' ? 'SYMLINK' : k === 'FILE' ? 'FILE' : 'OTHER');
  return Object.freeze({
    describeRoot: (root: string): EvidenceRootFactV2 | undefined => {
      let st: EvidenceFsStat;
      try { st = sys.lstat(root); } catch (e) {
        return codeOf(e) === 'ENOENT' ? { kind: 'MISSING', realPath: undefined, ownerUid: undefined, mode: undefined, ancestorHasLink: undefined, dev: -1, ino: -1 } : undefined;
      }
      let realPath: string | undefined;
      try { realPath = sys.realpath(root); } catch { realPath = undefined; }
      let ancestorHasLink: boolean | undefined = false;
      const parts = root.split('/').filter((x) => x !== '');
      for (let i = 1; i < parts.length && ancestorHasLink === false; i += 1) {
        try { if (sys.lstat(`/${parts.slice(0, i).join('/')}`).kind === 'SYMLINK') ancestorHasLink = true; } catch { ancestorHasLink = undefined; }
      }
      return { kind: kindOf(st.kind), realPath, ownerUid: st.uid, mode: st.mode, ancestorHasLink, dev: st.dev, ino: st.ino };
    },
    effectiveUid: () => { try { const u = sys.euid(); return Number.isSafeInteger(u) && u >= 0 ? u : undefined; } catch { return undefined; } },
    openRoot: (root: string) => {
      let fd: number;
      try { fd = sys.open(root, F.O_RDONLY | F.O_DIRECTORY | F.O_NOFOLLOW, 0); } catch { return undefined; }
      const handle = Object.freeze({ evidenceRootHandle: true });
      handles.set(handle, { fd, path: root, closed: false });
      let st: EvidenceFsStat | undefined;
      try { st = sys.fstat(fd); } catch { st = undefined; }
      // A handle is returned even when its identity is unknown: the core closes it once (port_open_root_answer_invalid).
      return st === undefined || st.kind !== 'DIRECTORY' ? { handle, root: undefined as never } : { handle, root: ident(st) };
    },
    entryStatus: (root: object, key: string) => {
      const r = handleOf(root);
      try { sys.lstat(entryPath(r.path, key)); return 'PRESENT'; } catch (e) { if (codeOf(e) === 'ENOENT') return 'ABSENT'; throw e; }
    },
    createExclusive: (root: object, key: string) => {
      const r = handleOf(root);
      let fd: number;
      try { fd = sys.open(entryPath(r.path, key), F.O_WRONLY | F.O_CREAT | F.O_EXCL | F.O_NOFOLLOW, 0o600); } catch (e) {
        if (codeOf(e) === 'EEXIST') return { status: 'EXISTS' as const };
        throw e;
      }
      const file = Object.freeze({ evidenceFileHandle: true });
      handles.set(file, { fd, path: entryPath(r.path, key), closed: false });
      let st: EvidenceFsStat | undefined;
      try { st = sys.fstat(fd); } catch { st = undefined; }
      if (st === undefined) return { status: 'CREATED' as const, file, identity: undefined as never, facts: undefined as never };
      return { status: 'CREATED' as const, file, identity: ident(st), facts: Object.freeze({ regular: st.kind === 'FILE', nlink: st.nlink, uid: st.uid, mode: st.mode }) };
    },
    write: (file: object, bytes: Uint8Array): EvidenceWriteAnswerV31 => {
      const f = handleOf(file);
      let off = 0;
      // At most one request per byte plus one: a table that never progresses cannot loop forever.
      for (let n = 0; off < bytes.length && n <= bytes.length; n += 1) {
        let w: number;
        try { w = sys.write(f.fd, bytes, off, bytes.length - off); } catch (e) {
          const c = codeOf(e);
          if (c === 'ENOSPC') return { status: 'DISK_FULL', bytesWritten: off };
          if (c === 'EDQUOT') return { status: 'QUOTA_EXCEEDED', bytesWritten: off };
          throw e;
        }
        if (!Number.isSafeInteger(w) || w < 0 || w > bytes.length - off) throw Object.assign(new Error('write answer invalid'), { code: 'EIO' });
        if (w === 0) return { status: 'SHORT_WRITE', bytesWritten: off };
        off += w;
      }
      return { status: off === bytes.length ? 'WRITTEN' : 'SHORT_WRITE', bytesWritten: off };
    },
    syncFile: (file: object) => syncOf(handleOf(file).fd),
    closeFile: (file: object) => closeOnce(file),
    syncDirectory: (root: object) => syncOf(handleOf(root).fd),
    readBack: (root: object, key: string): EvidenceReadBackAnswerV31 => {
      const r = handleOf(root);
      const p = entryPath(r.path, key);
      let fd: number;
      try { fd = sys.open(p, F.O_RDONLY | F.O_NOFOLLOW, 0); } catch { return { status: 'OPEN_FAILED' }; }
      const h = Object.freeze({ evidenceReadHandle: true });
      handles.set(h, { fd, path: p, closed: false });
      let answer: { bytes: Uint8Array; file: EvidenceFileIdentity; entry: EvidenceFileIdentity } | undefined;
      try {
        const file = ident(sys.fstat(fd));
        const entry = ident(sys.lstat(p));
        // One byte more than the limit: a longer entry is a mismatch, never truncated into a match.
        const buf = new Uint8Array(MAX_EVIDENCE_ARTIFACT_BYTES + 1);
        let len = 0;
        for (let n = 0; len < buf.length && n <= buf.length; n += 1) {
          const got = sys.read(fd, buf, len, buf.length - len, len);
          if (!Number.isSafeInteger(got) || got < 0 || got > buf.length - len) throw Object.assign(new Error('read answer invalid'), { code: 'EIO' });
          if (got === 0) break;
          len += got;
        }
        answer = { bytes: buf.slice(0, len), file, entry };
      } catch { answer = undefined; }
      const close = closeOnce(h);
      return answer === undefined ? { status: 'READ_FAILED', close } : { status: 'READ', ...answer, close };
    },
    reverifyRoot: (root: object) => {
      const r = handleOf(root);
      let handle: EvidenceFileIdentity;
      try { handle = ident(sys.fstat(r.fd)); } catch { return undefined; }
      let path: EvidenceFileIdentity | undefined;
      try {
        const st = sys.lstat(r.path);
        path = st.kind === 'DIRECTORY' && sys.realpath(r.path) === r.path ? ident(st) : undefined;
      } catch { path = undefined; }
      return { handle, path: path as EvidenceFileIdentity };
    },
    closeRoot: (root: object) => closeOnce(root),
  });
}

// TEST: binds the given syscall table. A table that is not closed, or that hands in a node:fs function itself, is refused;
// a wrapping callback is not detected (sideEffects NOT_PROVEN on every bound result).
export function createEvidenceStorePortV31(origin: unknown, syscalls: unknown): EvidenceFsBinding {
  if (origin === 'PRODUCTION') return refused(['production_evidence_fs_binding_not_bound', 'use_the_production_entry']);
  if (origin !== 'TEST') return refused(['evidence_fs_binding_origin_invalid']);
  if (typeof syscalls !== 'object' || syscalls === null || Object.keys(syscalls).sort().join(',') !== [...EVIDENCE_FS_SYSCALLS, 'flags'].sort().join(','))
    return refused(['evidence_fs_syscalls_not_closed']);
  const s = syscalls as Record<string, unknown>;
  if (EVIDENCE_FS_SYSCALLS.some((k) => typeof s[k] !== 'function')) return refused(['evidence_fs_syscalls_not_closed']);
  const real = new Set<unknown>([fs.lstatSync, fs.realpathSync, fs.realpathSync.native, fs.openSync, fs.fstatSync, fs.writeSync, fs.fsyncSync, fs.closeSync, fs.readSync, os.userInfo]);
  if (EVIDENCE_FS_SYSCALLS.some((k) => real.has(s[k]))) return refused(['real_fs_function_in_test_syscalls']);
  const fl = s.flags as Record<string, unknown> | null;
  if (typeof fl !== 'object' || fl === null || Object.keys(fl).sort().join(',') !== [...EVIDENCE_FS_FLAGS].sort().join(',') ||
    EVIDENCE_FS_FLAGS.some((k) => !Number.isSafeInteger(fl[k]) || (fl[k] as number) < 0)) return refused(['evidence_fs_flags_invalid']);
  return Object.freeze({ status: 'BOUND' as const, origin: 'TEST' as const, port: portOver(syscalls as EvidenceFsSyscalls), sideEffects: TEST_SYSCALL_TABLE_SIDE_EFFECTS,
    check: TEST_SYSCALL_TABLE_CHECK });
}

// The production table over node:fs. Reached only past the authorization check of the production entry.
function nodeFsSyscalls(): EvidenceFsSyscalls {
  const st = (s: fs.BigIntStats): EvidenceFsStat => {
    const n = (v: bigint) => { if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < 0n) throw Object.assign(new Error('stat value out of range'), { code: 'EOVERFLOW' }); return Number(v); };
    return Object.freeze({ kind: s.isDirectory() ? 'DIRECTORY' : s.isSymbolicLink() ? 'SYMLINK' : s.isFile() ? 'FILE' : 'OTHER', dev: n(s.dev), ino: n(s.ino), uid: n(s.uid), mode: n(s.mode), nlink: n(s.nlink) });
  };
  const c = fs.constants;
  return Object.freeze({
    lstat: (p: string) => st(fs.lstatSync(p, { bigint: true })),
    realpath: (p: string) => fs.realpathSync(p),
    open: (p: string, flags: number, mode: number) => fs.openSync(p, flags, mode),
    fstat: (fd: number) => st(fs.fstatSync(fd, { bigint: true })),
    write: (fd: number, b: Uint8Array, off: number, len: number) => fs.writeSync(fd, b, off, len),
    fsync: (fd: number) => fs.fsyncSync(fd),
    close: (fd: number) => fs.closeSync(fd),
    read: (fd: number, b: Uint8Array, off: number, len: number, pos: number) => fs.readSync(fd, b, off, len, pos),
    euid: () => os.userInfo().uid,
    flags: Object.freeze({ O_RDONLY: c.O_RDONLY, O_WRONLY: c.O_WRONLY, O_CREAT: c.O_CREAT, O_EXCL: c.O_EXCL, O_NOFOLLOW: c.O_NOFOLLOW, O_DIRECTORY: c.O_DIRECTORY }),
  });
}

// PRODUCTION: REFUSED (REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED false). Nothing is opened, read or asked before the refusal.
export function openProductionEvidenceStorePortV31(): EvidenceFsBinding | { readonly status: 'BOUND_PRODUCTION'; readonly port: EvidenceStorePortV31 } {
  const authorized: boolean = REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED;
  if (!authorized) return refused(['real_evidence_fs_execution_not_authorized', 'execution_permission_not_granted']);
  return Object.freeze({ status: 'BOUND_PRODUCTION' as const, port: portOver(nodeFsSyscalls()) });
}
