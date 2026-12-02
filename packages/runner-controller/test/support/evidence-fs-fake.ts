// HD-0036-B2-P2 (P2B) TEST support: an in-memory file system behind the EvidenceFsSyscalls table of
// reference-probe-evidence-fs-binding.ts. Nothing here touches a real file: inodes are objects in a Map, a descriptor is
// a number in a table. It follows POSIX path rules closely enough for the binding's contract: an intermediate symbolic link
// is followed, O_NOFOLLOW refuses only a final link (ELOOP), O_CREAT | O_EXCL refuses any existing final entry (EEXIST,
// also a dangling link). Injections: a hook before every call (races: replace, swap back, create competing entries) and
// per-call failures. Every answer is the fake's; it is never a real-OS result.
import type { EvidenceFsStat, EvidenceFsSyscalls } from '../../src/reference-probe-evidence-fs-binding.ts';

export const FAKE_FLAGS = Object.freeze({ O_RDONLY: 0, O_WRONLY: 1, O_CREAT: 0x200, O_EXCL: 0x800, O_NOFOLLOW: 0x100, O_DIRECTORY: 0x100000 });
type Kind = 'DIRECTORY' | 'FILE' | 'SYMLINK';
interface Inode { kind: Kind; uid: number; mode: number; nlink: number; data: Uint8Array; entries: Map<string, number>; target: string }
export type FakeOp = 'lstat' | 'realpath' | 'open' | 'fstat' | 'write' | 'fsync' | 'close' | 'read' | 'euid';
export interface FakeInjection {
  // Throw this error code on the n-th call (1-based) of an operation; 'every' throws on every call.
  readonly fail?: Partial<Record<FakeOp, { readonly code: string; readonly nth?: number | 'every'; readonly path?: string }>>;
  // Short writes: at most this many bytes per write call; 0 means no progress.
  readonly maxWrite?: number;
  // ENOSPC / EDQUOT once this many bytes are written in total.
  readonly spaceLeft?: number;
  readonly quotaLeft?: number;
  // A read returns at most this many bytes, then throws EIO (a read failure in the middle).
  readonly readFailAfter?: number;
  // close throws EIO (the descriptor is released anyway, as on macOS).
  readonly closeThrows?: 'file' | 'root' | 'read' | 'all';
  // fsync on a directory: ENOTSUP, EIO.
  readonly dirSyncCode?: string;
}
export const DEV = 16777230;
export const UID = 501;
export function fakeFs(injection: FakeInjection = {}) {
  const inodes = new Map<number, Inode>();
  let nextIno = 2;
  const mk = (kind: Kind, mode: number, uid = UID): number => { const ino = nextIno++; inodes.set(ino, { kind, uid, mode, nlink: 1, data: new Uint8Array(), entries: new Map(), target: '' }); return ino; };
  const ROOT_INO = mk('DIRECTORY', 0o40755, 0);
  const fds = new Map<number, { ino: number; closed: boolean; kind: 'file' | 'root' | 'read' }>();
  let nextFd = 3;
  const calls: string[] = [];
  const counts = new Map<string, number>();
  let written = 0;
  let hook: ((op: FakeOp, args: readonly unknown[]) => void) | undefined;
  const err = (code: string, msg = code) => Object.assign(new Error(`${msg} /Users/op secret`), { code });
  const split = (p: string) => { if (!p.startsWith('/')) throw err('EINVAL'); return p.split('/').filter((x) => x !== ''); };
  // Resolves a path; the final component is followed only when followLast. Returns the inode, its parent and name.
  const resolve = (p: string, followLast: boolean, depth = 0): { ino: number | undefined; parent: number; name: string; real: string[] } => {
    if (depth > 8) throw err('ELOOP');
    const parts = split(p);
    let cur = ROOT_INO;
    const real: string[] = [];
    for (let i = 0; i < parts.length; i += 1) {
      const name = parts[i]!;
      const dir = inodes.get(cur)!;
      if (dir.kind !== 'DIRECTORY') throw err('ENOTDIR');
      const child = dir.entries.get(name);
      const last = i === parts.length - 1;
      if (child === undefined) { if (last) return { ino: undefined, parent: cur, name, real: [...real, name] }; throw err('ENOENT'); }
      const node = inodes.get(child)!;
      if (node.kind === 'SYMLINK' && (!last || followLast)) {
        const r = resolve(`${node.target}${parts.slice(i + 1).length > 0 ? `/${parts.slice(i + 1).join('/')}` : ''}`, followLast, depth + 1);
        return r;
      }
      if (last) return { ino: child, parent: cur, name, real: [...real, name] };
      real.push(name);
      cur = child;
    }
    return { ino: ROOT_INO, parent: ROOT_INO, name: '', real: [] };
  };
  const statOf = (ino: number): EvidenceFsStat => { const n = inodes.get(ino)!; return Object.freeze({ kind: n.kind, dev: DEV, ino, uid: n.uid, mode: n.mode, nlink: n.nlink }); };
  const enter = (op: FakeOp, args: readonly unknown[], fdKind?: string) => {
    calls.push(op);
    hook?.(op, args);
    const n = (counts.get(op) ?? 0) + 1;
    counts.set(op, n);
    const f = injection.fail?.[op];
    if (f !== undefined && (f.nth === 'every' || (f.nth ?? 1) === n) && (f.path === undefined || f.path === args[0] || f.path === fdKind)) throw err(f.code);
  };
  const fdOf = (fd: number) => { const x = fds.get(fd); if (x === undefined || x.closed) throw err('EBADF'); return x; };
  const syscalls: EvidenceFsSyscalls = {
    lstat: (p) => { enter('lstat', [p]); const r = resolve(p, false); if (r.ino === undefined) throw err('ENOENT'); return statOf(r.ino); },
    realpath: (p) => { enter('realpath', [p]); const r = resolve(p, true); if (r.ino === undefined) throw err('ENOENT'); return `/${r.real.join('/')}`; },
    open: (p, flags, mode) => {
      const kind = (flags & FAKE_FLAGS.O_DIRECTORY) !== 0 ? 'root' : (flags & FAKE_FLAGS.O_CREAT) !== 0 ? 'file' : 'read';
      enter('open', [p, flags, mode], kind);
      const r = resolve(p, false);
      const create = (flags & FAKE_FLAGS.O_CREAT) !== 0;
      if (r.ino !== undefined && create && (flags & FAKE_FLAGS.O_EXCL) !== 0) throw err('EEXIST');
      let ino = r.ino;
      if (ino !== undefined && inodes.get(ino)!.kind === 'SYMLINK') {
        if ((flags & FAKE_FLAGS.O_NOFOLLOW) !== 0) throw err('ELOOP');
        ino = resolve(p, true).ino;
      }
      if (ino === undefined) {
        if (!create) throw err('ENOENT');
        const parent = inodes.get(r.parent)!;
        ino = mk('FILE', 0o100000 | (mode & 0o777));
        parent.entries.set(r.name, ino);
      }
      if ((flags & FAKE_FLAGS.O_DIRECTORY) !== 0 && inodes.get(ino)!.kind !== 'DIRECTORY') throw err('ENOTDIR');
      const fd = nextFd++;
      fds.set(fd, { ino, closed: false, kind });
      return fd;
    },
    fstat: (fd) => { enter('fstat', [fd]); return statOf(fdOf(fd).ino); },
    write: (fd, b, off, len) => {
      enter('write', [fd]);
      const x = fdOf(fd);
      let n = Math.min(len, injection.maxWrite ?? len);
      if (injection.spaceLeft !== undefined && written + n > injection.spaceLeft) { n = injection.spaceLeft - written; if (n <= 0) throw err('ENOSPC'); }
      if (injection.quotaLeft !== undefined && written + n > injection.quotaLeft) { n = injection.quotaLeft - written; if (n <= 0) throw err('EDQUOT'); }
      const node = inodes.get(x.ino)!;
      const next = new Uint8Array(node.data.length + n); next.set(node.data); next.set(b.subarray(off, off + n), node.data.length); node.data = next;
      written += n;
      return n;
    },
    fsync: (fd) => {
      const x = fdOf(fd);
      enter('fsync', [fd], x.kind);
      if (x.kind === 'root' && injection.dirSyncCode !== undefined) throw err(injection.dirSyncCode);
    },
    close: (fd) => {
      const x = fds.get(fd);
      enter('close', [fd], x?.kind);
      if (x === undefined || x.closed) throw err('EBADF');
      x.closed = true;
      if (injection.closeThrows === 'all' || injection.closeThrows === x.kind) throw err('EIO');
    },
    read: (fd, b, off, len, pos) => {
      enter('read', [fd]);
      const node = inodes.get(fdOf(fd).ino)!;
      if (injection.readFailAfter !== undefined && pos >= injection.readFailAfter) throw err('EIO');
      const n = Math.max(0, Math.min(len, node.data.length - pos, injection.readFailAfter !== undefined ? injection.readFailAfter - pos : len));
      b.set(node.data.subarray(pos, pos + n), off);
      return n;
    },
    euid: () => { enter('euid', []); return UID; },
    flags: FAKE_FLAGS,
  };
  // Test-side manipulation of the fake tree (never part of the syscall table).
  const tree = {
    makeDir: (p: string, mode = 0o40700, uid = UID) => { const r = resolve(p, false); if (r.ino !== undefined) throw err('EEXIST'); const ino = mk('DIRECTORY', mode, uid); inodes.get(r.parent)!.entries.set(r.name, ino); return ino; },
    symlink: (target: string, p: string) => { const r = resolve(p, false); if (r.ino !== undefined) throw err('EEXIST'); const ino = mk('SYMLINK', 0o120755); inodes.get(ino)!.target = target; inodes.get(r.parent)!.entries.set(r.name, ino); return ino; },
    putFile: (p: string, data: Uint8Array, mode = 0o100600) => { const r = resolve(p, false); const ino = mk('FILE', mode); inodes.get(ino)!.data = data; inodes.get(r.parent)!.entries.set(r.name, ino); return ino; },
    rename: (from: string, to: string) => { const a = resolve(from, false); const b = resolve(to, false); if (a.ino === undefined) throw err('ENOENT'); inodes.get(b.parent)!.entries.set(b.name, a.ino); inodes.get(a.parent)!.entries.delete(a.name); },
    remove: (p: string) => { const r = resolve(p, false); inodes.get(r.parent)!.entries.delete(r.name); },
    read: (p: string) => { const r = resolve(p, true); return r.ino === undefined ? undefined : inodes.get(r.ino)!.data.slice(); },
    flip: (p: string) => { const r = resolve(p, true); const n = inodes.get(r.ino!)!; n.data = Uint8Array.from(n.data, (x, i) => (i === 0 ? x ^ 1 : x)); },
    chmod: (p: string, mode: number) => { const r = resolve(p, false); inodes.get(r.ino!)!.mode = mode; },
    names: (p: string) => { const r = resolve(p, true); return [...inodes.get(r.ino!)!.entries.keys()].sort(); },
  };
  const openFds = () => [...fds.values()].filter((x) => !x.closed).length;
  const closeCalls = () => calls.filter((c) => c === 'close').length;
  return { syscalls, tree, calls, openFds, closeCalls, setHook: (h: typeof hook) => { hook = h; } };
}
