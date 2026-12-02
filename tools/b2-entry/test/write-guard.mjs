// Test-only write guard for the locally executed B2 Entry fixtures (WP1-V10B-TEST-CONFINEMENT-20261126).
//
// THIS IS NOT OS-LEVEL ISOLATION. It is an in-process check that runs before Node.js's own file system API: it
// replaces the write functions of node:fs (sync, callback and promise forms) in the fixture process, so that a write
// whose target is outside the allowed test roots is refused with EACCES BEFORE any file system operation is made, and
// the refused target is recorded in a log. A native addon, a non-Node child process, process.binding or a direct
// system call is not covered (see GUARDED_APIS / NOT_GUARDED below); the fixtures use none of them for writes.
//
// Activation (only in a test-spawned fixture process): NODE_OPTIONS=--import=<this file URL> together with
//   B2E_TEST_WRITE_GUARD=1                the explicit switch (anything else: the module does nothing)
//   B2E_TEST_WRITE_ROOTS=<JSON array>     the allowed roots: absolute, existing, real (no link) directories named b2e-*,
//                                         outside the repository; checked again by realpath
//   B2E_TEST_WRITE_LOG=<absolute file>    the log file, in an existing directory outside the roots; new for the
//                                         first (test-spawned) process, already started by that process for its
//                                         Node.js children (which inherit NODE_OPTIONS and are guarded the same way)
// With the switch on, any invalid setting throws at import time: Node.js then refuses to start the fixture (the test
// fails; nothing ran). An armed guard writes ARMED_LINE first (a child appends CHILD_ARMED_LINE), so a test can prove
// that the guard was active.
// Without the switch (for example when `node --test tools/b2-entry/test/` loads this file as a test file) it only
// exports its helpers and changes nothing.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { syncBuiltinESMExports } from 'node:module';
import { spawnSync } from 'node:child_process';

export const GUARD_FILE = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(GUARD_FILE), '../../..');
export const ARMED_LINE = 'B2E_WRITE_GUARD_ARMED';
export const CHILD_ARMED_LINE = 'B2E_WRITE_GUARD_CHILD_ARMED';
export const REFUSED_PREFIX = 'REFUSED';
// The host file the fake_trace fixture tries to write (engagement-fixture.mjs). It must never be changed by the tests.
export const HOST_STRACE_OUT = '/tmp/strace.out';

// The guarded node:fs functions: [name, index of each path argument that is written, form].
// openSync / open / promises.open are writes only when their flags write (any flag other than read-only).
export const GUARDED_APIS = Object.freeze([
  ['writeFileSync', [0], 'sync'], ['appendFileSync', [0], 'sync'], ['mkdirSync', [0], 'sync'], ['mkdtempSync', [0], 'sync'],
  ['openSync', [0], 'sync-open'], ['copyFileSync', [1], 'sync'], ['cpSync', [1], 'sync'], ['renameSync', [0, 1], 'sync'],
  ['rmSync', [0], 'sync'], ['rmdirSync', [0], 'sync'], ['unlinkSync', [0], 'sync'], ['symlinkSync', [1], 'sync'],
  ['linkSync', [1], 'sync'], ['truncateSync', [0], 'sync'], ['chmodSync', [0], 'sync'], ['chownSync', [0], 'sync'],
  ['lchownSync', [0], 'sync'], ['utimesSync', [0], 'sync'], ['lutimesSync', [0], 'sync'], ['createWriteStream', [0], 'sync'],
  ['writeFile', [0], 'callback'], ['appendFile', [0], 'callback'], ['mkdir', [0], 'callback'], ['mkdtemp', [0], 'callback'],
  ['open', [0], 'callback-open'], ['copyFile', [1], 'callback'], ['cp', [1], 'callback'], ['rename', [0, 1], 'callback'],
  ['rm', [0], 'callback'], ['rmdir', [0], 'callback'], ['unlink', [0], 'callback'], ['symlink', [1], 'callback'],
  ['link', [1], 'callback'], ['truncate', [0], 'callback'], ['chmod', [0], 'callback'], ['chown', [0], 'callback'],
  ['lchown', [0], 'callback'], ['utimes', [0], 'callback'], ['lutimes', [0], 'callback'],
]);
export const GUARDED_PROMISE_APIS = Object.freeze([
  ['writeFile', [0]], ['appendFile', [0]], ['mkdir', [0]], ['mkdtemp', [0]], ['open', [0]], ['copyFile', [1]], ['cp', [1]],
  ['rename', [0, 1]], ['rm', [0]], ['rmdir', [0]], ['unlink', [0]], ['symlink', [1]], ['link', [1]], ['truncate', [0]],
  ['chmod', [0]], ['chown', [0]], ['lchown', [0]], ['utimes', [0]], ['lutimes', [0]],
]);
// Not guarded (documented scope): writes through an already open file descriptor or FileHandle (writeSync, write,
// fsync, ftruncate, FileHandle.write ...: the descriptor itself comes from a guarded open), fchmod / fchown / futimes,
// native addons, process.binding, WASI, worker threads, and child processes that are not Node.js or that clear
// NODE_OPTIONS. Reads are never guarded.
export const NOT_GUARDED = Object.freeze(['fd and FileHandle writes', 'fchmod / fchown / futimes', 'native addons', 'process.binding',
  'WASI', 'worker threads', 'non-Node.js child processes', 'child processes without NODE_OPTIONS']);

// The writes of an open: any flag other than a read-only one.
function openWrites(flags) {
  if (flags === undefined || flags === null) return false;
  if (typeof flags === 'number') return (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND)) !== 0;
  return !['r', 'rs', 'sr'].includes(String(flags));
}

function asPath(p) {
  if (typeof p === 'string') return p;
  if (Buffer.isBuffer(p)) return p.toString('utf8');
  if (p instanceof URL) return p.protocol === 'file:' ? fileURLToPath(p) : undefined;
  return undefined;
}

// The normalised absolute form of a target (relative to the current directory; '..' and '.' resolved), or undefined.
export function lexicalOf(target) {
  const p = asPath(target);
  return p === undefined || p.length === 0 || p.includes('\0') ? undefined : path.resolve(p);
}
// Where a write to `target` would land, with every symbolic link on the existing part of the path followed (the
// nearest existing ancestor is resolved with realpath; the missing rest is appended). `ops` are the unpatched
// read functions. WP1-V10B-GUARD-FIX-20261126: a path is walked up to its parent ONLY when lstat says that the entry
// does not exist (ENOENT). An entry that exists but cannot be resolved (a dangling link, a link loop, a component that
// is not a directory, a permission error, any other error) gives undefined: the write is refused, never guessed.
export function landing(target, ops = fs) {
  const abs = lexicalOf(target);
  if (abs === undefined) return undefined;
  const rest = [];
  let cur = abs;
  for (;;) {
    try {
      const real = ops.realpathSync(cur);
      return { lexical: abs, real: rest.length === 0 ? real : path.join(real, ...rest.reverse()) };
    } catch {
      try {
        ops.lstatSync(cur);
        return undefined;                       // exists, but cannot be resolved
      } catch (e) {
        if (e?.code !== 'ENOENT') return undefined;   // not provably absent
      }
      const parent = path.dirname(cur);
      if (parent === cur) return undefined;
      rest.push(path.basename(cur));
      cur = parent;
    }
  }
}
const inside = (p, root) => p === root || p.startsWith(`${root}${path.sep}`);
// True only when both the normalised path and the path with every link followed are inside one allowed root.
export function allowedWrite(target, roots, ops = fs) {
  const l = landing(target, ops);
  return l !== undefined && roots.some((r) => inside(l.lexical, r.lexical) || inside(l.lexical, r.real)) && roots.some((r) => inside(l.real, r.real));
}

// Validates the guard settings. Throws on anything not exactly as documented.
export function parseSettings(env, ops = fs) {
  let list;
  try { list = JSON.parse(String(env.B2E_TEST_WRITE_ROOTS ?? '')); } catch { throw new Error('b2e_write_guard_roots_invalid'); }
  if (!Array.isArray(list) || list.length === 0 || list.length > 16) throw new Error('b2e_write_guard_roots_invalid');
  const repo = ops.realpathSync(REPO_ROOT);
  const clean = (p) => typeof p === 'string' && path.isAbsolute(p) && path.normalize(p) === p && !p.endsWith(path.sep) && !p.includes('\0');
  const roots = list.map((r) => {
    if (!clean(r) || !path.basename(r).startsWith('b2e-')) throw new Error('b2e_write_guard_root_invalid');
    let st, real;
    try { st = ops.lstatSync(r); real = ops.realpathSync(r); } catch { throw new Error('b2e_write_guard_root_invalid'); }
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('b2e_write_guard_root_invalid');
    if (real === '/' || inside(real, repo) || inside(repo, real)) throw new Error('b2e_write_guard_root_invalid');
    return Object.freeze({ lexical: r, real });
  });
  // The log (WP1-V10B-GUARD-FIX-20261126): a file directly in a test-only b2e-* temporary directory that is a real
  // directory (not a link), outside every root and outside the repository.
  const log = String(env.B2E_TEST_WRITE_LOG ?? '');
  if (!clean(log)) throw new Error('b2e_write_guard_log_invalid');
  const dir = path.dirname(log);
  let logDir, dirSt;
  try { dirSt = ops.lstatSync(dir); logDir = ops.realpathSync(dir); } catch { throw new Error('b2e_write_guard_log_invalid'); }
  if (!path.basename(dir).startsWith('b2e-') || !dirSt.isDirectory() || dirSt.isSymbolicLink()) throw new Error('b2e_write_guard_log_invalid');
  const logReal = path.join(logDir, path.basename(log));
  if (roots.some((r) => inside(logReal, r.real) || inside(r.real, logDir)) || inside(logReal, repo)) throw new Error('b2e_write_guard_log_invalid');
  // A new log for the test-spawned process. An existing log is accepted only as the log of an armed parent guard (a
  // Node.js child of the fixture): a regular file (not a link), one link, owned by this user, starting with ARMED_LINE.
  // Its identity is kept and checked again on the opened descriptor.
  let child = false, identity;
  let st;
  try { st = ops.lstatSync(log); } catch (e) { if (e?.code !== 'ENOENT') throw new Error('b2e_write_guard_log_invalid'); }
  if (st !== undefined) {
    const own = typeof process.getuid !== 'function' || st.uid === process.getuid();
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || !own || !ops.readFileSync(log, 'utf8').startsWith(`${ARMED_LINE} `)) throw new Error('b2e_write_guard_log_invalid');
    child = true; identity = Object.freeze({ dev: st.dev, ino: st.ino });
  }
  return Object.freeze({ roots: Object.freeze(roots), log, child, identity });
}

const refusal = (api, where) => Object.assign(new Error(`EACCES: refused by the B2E test write guard (${api} outside the test roots): ${where}`), { code: 'EACCES', errno: -13, syscall: api });

// Patches node:fs in this process. Called once, only by the import-time activation below.
// WP1-V10B-GUARD-FIX-20261126: the log is one descriptor opened here, before any function is replaced, with the saved
// openSync (O_NOFOLLOW; a new file is O_CREAT|O_EXCL, mode 0600), checked with fstat, and written only with the saved
// writeSync. No fs function that the guard replaces (writeFileSync, appendFileSync, openSync ...) is used for the log,
// so recording a refusal never re-enters the guard, whatever the Node.js version does inside appendFileSync.
function arm(settings) {
  const saved = Object.freeze({ openSync: fs.openSync, writeSync: fs.writeSync, closeSync: fs.closeSync, fstatSync: fs.fstatSync });
  const ops = Object.freeze({ realpathSync: fs.realpathSync, lstatSync: fs.lstatSync });
  const C = fs.constants;
  const fd = settings.child
    ? saved.openSync(settings.log, C.O_WRONLY | C.O_APPEND | C.O_NOFOLLOW)
    : saved.openSync(settings.log, C.O_WRONLY | C.O_APPEND | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
  const st = saved.fstatSync(fd);
  const own = typeof process.getuid !== 'function' || st.uid === process.getuid();
  const same = settings.child ? st.dev === settings.identity.dev && st.ino === settings.identity.ino : st.size === 0;
  if (!st.isFile() || st.nlink !== 1 || !own || !same) { saved.closeSync(fd); throw new Error('b2e_write_guard_log_invalid'); }
  let open = true;
  const write = (line) => {
    if (!open) throw new Error('b2e_write_guard_log_closed');
    const b = Buffer.from(line, 'utf8');
    for (let off = 0; off < b.length;) off += saved.writeSync(fd, b, off, b.length - off);
  };
  process.once('exit', () => { if (open) { open = false; try { saved.closeSync(fd); } catch { /* already closed */ } } });
  write(settings.child ? `${CHILD_ARMED_LINE} ${process.pid}\n` : `${ARMED_LINE} ${process.pid}\n`);
  // A refusal is decided first and stays a refusal: a failed log write never turns it into an allowed write. A check
  // that is entered again while one is running (it should not happen: nothing below calls a replaced function) is
  // refused with EACCES without being recorded.
  let busy = false;
  const check = (api, args, indexes) => {
    if (busy) return refusal(api, 'REENTRANT');
    busy = true;
    try {
      for (const i of indexes) {
        if (allowedWrite(args[i], settings.roots, ops)) continue;
        const where = lexicalOf(args[i]) ?? 'UNRESOLVABLE';
        try { write(`${REFUSED_PREFIX} ${api} ${where}\n`); } catch { /* the write stays refused */ }
        return refusal(api, where);
      }
      return undefined;
    } finally { busy = false; }
  };
  for (const [name, indexes, form] of GUARDED_APIS) {
    const fn = fs[name];
    if (typeof fn !== 'function') continue;
    if (form === 'sync' || form === 'sync-open') {
      fs[name] = function guarded(...args) {
        if (form === 'sync-open' && !openWrites(args[1])) return fn.apply(this, args);
        const e = check(name, args, indexes);
        if (e) throw e;
        return fn.apply(this, args);
      };
    } else {
      fs[name] = function guarded(...args) {
        if (form === 'callback-open' && !openWrites(typeof args[1] === 'function' ? undefined : args[1])) return fn.apply(this, args);
        const e = check(name, args, indexes);
        if (e) {
          const cb = args.findLast((a) => typeof a === 'function');
          if (cb) { process.nextTick(cb, e); return undefined; }
          throw e;
        }
        return fn.apply(this, args);
      };
    }
  }
  for (const [name, indexes] of GUARDED_PROMISE_APIS) {
    const fn = fs.promises[name];
    if (typeof fn !== 'function') continue;
    fs.promises[name] = function guarded(...args) {
      if (name === 'open' && !openWrites(args[1])) return fn.apply(this, args);
      const e = check(`promises.${name}`, args, indexes);
      return e ? Promise.reject(e) : fn.apply(this, args);
    };
  }
  syncBuiltinESMExports();
}

// The environment that arms the guard in a test-spawned Node.js fixture (and in its Node.js children via NODE_OPTIONS).
export function guardEnv(roots, log) {
  return { B2E_TEST_WRITE_GUARD: '1', B2E_TEST_WRITE_ROOTS: JSON.stringify(roots), B2E_TEST_WRITE_LOG: log, NODE_OPTIONS: `--import=${pathToFileURL(GUARD_FILE).href}` };
}
// The guard is also given on the command line of the test-spawned process (the same module URL is evaluated once), so
// it does not depend on NODE_OPTIONS alone.
export const guardArgs = () => ['--import', pathToFileURL(GUARD_FILE).href];
// Before a fixture that attempts host paths runs: proves, with a write aimed at another fresh temporary directory, that
// the guard is armed and refuses in this Node.js. Returns true only if the write was refused, logged and not made.
export function guardSelfCheck(root, outside, log) {
  const target = path.join(outside, 'self-check');
  const code = `try { require('node:fs').writeFileSync(${JSON.stringify(target)}, 'x'); process.stdout.write('WRITTEN'); } catch (e) { process.stdout.write(e.code === 'EACCES' ? 'REFUSED' : 'ERROR'); }`;
  const r = spawnSync(process.execPath, [...guardArgs(), '-e', code], { encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH, ...guardEnv([root], log) } });
  const g = readGuardLog(log);
  return r.status === 0 && r.stdout === 'REFUSED' && !fs.existsSync(target) && g.armed && g.refused.length === 1;
}
// The log of one guarded run: whether the guard was armed (first line) and every refused write.
export function readGuardLog(log) {
  const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  const rest = lines.slice(1);
  return {
    armed: lines.length > 0 && lines[0].startsWith(`${ARMED_LINE} `),
    childArmed: rest.filter((l) => l.startsWith(`${CHILD_ARMED_LINE} `)).length,
    refused: rest.filter((l) => l.startsWith(`${REFUSED_PREFIX} `)).map((l) => l.slice(REFUSED_PREFIX.length + 1)),
    other: rest.filter((l) => !l.startsWith(`${REFUSED_PREFIX} `) && !l.startsWith(`${CHILD_ARMED_LINE} `)),
  };
}
// A read-only fingerprint of a host file (lstat and content digest), to show that a test did not change it.
export function hostFingerprint(p) {
  let st;
  try { st = fs.lstatSync(p, { bigint: true }); } catch (e) { return { path: p, exists: false, code: String(e.code ?? 'ERR') }; }
  const digest = st.isFile() ? createHash('sha256').update(fs.readFileSync(p)).digest('hex') : 'NOT_A_FILE';
  return { path: p, exists: true, dev: String(st.dev), ino: String(st.ino), size: String(st.size), mtimeNs: String(st.mtimeNs), ctimeNs: String(st.ctimeNs), mode: String(st.mode), digest };
}

if (process.env.B2E_TEST_WRITE_GUARD === '1') arm(parseSettings(process.env));
else if (process.env.B2E_TEST_WRITE_GUARD !== undefined) throw new Error('b2e_write_guard_switch_invalid');
