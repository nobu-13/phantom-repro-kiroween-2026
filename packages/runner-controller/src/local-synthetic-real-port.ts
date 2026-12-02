// WP-M1-L2 Stage 1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY): the local process port of the
// LOCAL_SYNTHETIC_EXECUTION adapter for the bundled candy-counter case. It reuses the existing pieces only: the run-root
// start of os-process-binding.ts (the generic start with one fixed cwd), the monotonic clock and execution timer of
// os-clock-timer.ts and superviseProcessAsync of async-process-supervisor.ts (timeout -> TERM -> grace -> KILL, reap, group
// check, output limits). It adds the placement of one trial's files into a fresh run root, their read-back right before
// the start, the conversion of the supervisor's outcome into the adapter's answer form, and the removal of the run root.
//
// Execution permission: LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED (local-synthetic-execution.ts) is false. issueLocalRealPort
// refuses before anything is read or built, so no real port, no real file system placement and no real start exists;
// the real execution of the case stays NOT_RUN. The real dependencies (realLocalDeps) are built only past that check.
// Tests use the same trial logic (runLocalTrialOnDeps / issueLocalPortOverDeps) over fake file system, process primitive,
// timer and runtime dependencies: nothing is created, written, started or signalled by them.
//
// Per trial, in this order (any failure: nothing is started; never retried):
//   runtime     the node runtime must be exactly LOCAL_REQUIRED_NODE_VERSION (the pinned runtime profile's 22.18.0) at an
//               absolute path; any other runtime is refused (nothing is downloaded or installed)
//   run root    mkdtemp(<realpath(tmpdir)>/phantom-local-synthetic-): a directory, not a link, mode 0700, one segment
//   placement   every file created exclusively with its mode, parents 0700; no other file
//   read-back   the whole tree read again right before the start: exactly the expected files and their directories, no
//               link, each file's size, mode and SHA-256 equal to the request (READBACK_MISMATCH otherwise)
//   start       the run-root primitive (cwd = the run root, never the parent's), the pinned runtime, the two absolute
//               paths of the entry and the scenario, the environment exactly LOCAL_ENV, no shell, the plan's limits
//   answer      the supervisor's outcome; its output is the binding's UTF-8 text, re-encoded (outputCapture
//               UTF8_DECODED_TEXT, never raw bytes); a start that is neither confirmed nor excluded is UNKNOWN
//   cleanup     the run root removed; the result (removed / remove failed) is a note of the answer
//
// WP-M1-L2-A1 (execution boundary and cleanup closure). What the execution permission protects and what it does not:
//   protected   issueLocalRealPort (PRODUCTION refused, then LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED); the real
//               dependencies (realLocalDeps, module private, built only past that check); the real run-root start
//               (createRealRunRootProcessPrimitive, refused by the binding itself while LOCAL_RUN_ROOT_REAL_START_AUTHORIZED is
//               false); a REAL_LOCAL port (issueLocalProcessPort refuses it while the permission is false).
//   not by it   issueLocalPortOverFakeDeps / runLocalTrialOnFakeDeps: the caller's dependencies. At run time they refuse
//               the module's own real tables and any primitive of the binding with real operations (generic or run root),
//               so no real start is reachable through them; a caller's own file system table is not detectable at run
//               time and is excluded statically (src: the IO allowances; tests: the write-token check of boundary.test.ts).
// Cleanup: the run root is removed after every trial that created one, also when the supervisor throws; the result
// (REMOVED / REMOVE_FAILED) is part of the answer. The process residue is NONE only for no child, or a reaped child whose
// process group is GONE; anything else is UNKNOWN (the adapter then stops the run). Nothing is retried or recovered.
// Placement read-back fix (Stage 2B, after the first RUN-ONCE): a file created with a mode is reduced by the process umask
// (umask 077: 0o444 -> 0o400), and the read-back compares the mode exactly, so every trial failed before its start. A file
// is now created exclusively owner-only, written, given its exact mode with fchmod on the same descriptor and closed
// (writeExclusiveExact; the descriptor is always closed). A failed write, fchmod or close is a failed placement (nothing
// is started). The read-back is unchanged.
// Not proven: that nothing changes a file between the read-back and the runtime reading it (TOCTOU, same user); that the
// child does not reach the network or other files (same user, NOT isolated); that a child of a crashed parent is reaped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ProcessOwnershipRegistry, superviseProcessAsync, type AsyncProcessPrimitive, type ExecutionTimer } from './async-process-supervisor.ts';
import { LOCAL_ENV, LOCAL_REQUIRED_NODE_VERSION, LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED, claimRealLocalPortIssuer, issueLocalProcessPort, type LocalExecutionPort, type LocalTrialAnswer, type LocalTrialPortRequest } from './local-synthetic-execution.ts';
import { createExecutionTimer, createMonotonicClock } from './os-clock-timer.ts';
import { LOCAL_RUN_ROOT_PREFIX, LOCAL_RUN_ROOT_REAL_START_AUTHORIZED, bindingProvenanceOf, createRealRunRootProcessPrimitive, isLocalRunRoot, runRootPrimitiveOrigin } from './os-process-binding.ts';
import type { ProcessRunSpec } from './process-transport.ts';

export { LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED };
export const LOCAL_KILL_REAP_BOUND_MS = 1000;
// WP-M1-L2 Stage 2B prep: the one REAL_LOCAL issuer of the adapter, claimed when this module is loaded (no one else holds it).
const REAL_LOCAL_ISSUER = claimRealLocalPortIssuer();

// What the port needs from the file system (all synchronous; the real table is node:fs, the tests use a fake).
export interface LocalStat { readonly kind: 'file' | 'directory' | 'symlink' | 'other'; readonly mode: number; readonly size: number }
export interface LocalFsOps {
  realpath(p: string): string;
  mkdtemp(prefix: string): string;
  createDirectory(p: string): void;
  writeExclusive(p: string, bytes: Uint8Array, mode: number): void;
  lstat(p: string): LocalStat;
  readdir(p: string): readonly string[];
  readFile(p: string): Uint8Array;
  removeTree(p: string): void;
}
// The descriptor operations a placement needs (the real table is node:fs; the tests use a fake with a umask).
export interface LocalFileSys {
  // Creates the file exclusively (it must not exist) with this creation mode and opens it for writing.
  openExclusive(p: string, mode: number): number;
  writeAll(fd: number, bytes: Uint8Array): void;
  fchmod(fd: number, mode: number): void;
  close(fd: number): void;
}
// Creates p exclusively (owner-only while it is written), writes the bytes and sets the exact final mode on the same
// descriptor, whatever the umask. The descriptor is closed on every path; any failure throws (a failed placement).
export function writeExclusiveExact(sys: LocalFileSys, p: string, bytes: Uint8Array, mode: number): void {
  const fd = sys.openExclusive(p, 0o600);
  let failure: unknown;
  try {
    sys.writeAll(fd, bytes);
    sys.fchmod(fd, mode);
  } catch (error) {
    failure = error;
  }
  try {
    sys.close(fd);
  } catch (error) {
    failure ??= error;
  }
  if (failure !== undefined) throw failure;
}
export interface LocalPortDeps {
  readonly fs: LocalFsOps;
  readonly tmpdir: string;
  readonly runtime: { readonly nodeBinary: string; readonly version: string };
  readonly primitiveFor: (runRoot: string, tmpdir: string) => AsyncProcessPrimitive | undefined;
  readonly timer: ExecutionTimer;
}

const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const enc = new TextEncoder();
const empty = () => ({ bytes: new Uint8Array(), truncated: false });
const notStarted = (r: LocalTrialPortRequest, placement: LocalTrialAnswer['placement'], notes: string[]): LocalTrialAnswer => ({
  trialId: r.trialId, requestDigest: r.requestDigest, placement, started: false, exit: { kind: 'not_observed' }, timedOut: false, stdout: empty(), stderr: empty(),
  outputCapture: 'UTF8_DECODED_TEXT', notes: [...new Set(notes)].slice(0, 16), processResidue: 'NONE', outputOk: true, cleanup: 'NONE',
});
// The real tables built by realLocalDeps (never accepted by the fake entry).
const REAL_DEPS = new WeakSet<object>();
// A primitive of the binding that would start a real process (generic with the real operations, or a real run-root start).
const realPrimitive = (p: unknown) => bindingProvenanceOf(p)?.operations === 'REAL' || runRootPrimitiveOrigin(p) === 'REAL';
type Mode = 'FAKE_DEPS' | 'REAL';

// Every directory a file needs below the run root (sorted, parents first).
const dirsOf = (files: readonly { path: string }[]) => [...new Set(files.flatMap((f) => f.path.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))].sort();

// The whole tree below `root`, read again: relative path -> stat (links are not followed).
function readTree(fsx: LocalFsOps, root: string): Map<string, LocalStat> {
  const out = new Map<string, LocalStat>();
  const walk = (rel: string) => {
    for (const name of fsx.readdir(rel === '' ? root : path.join(root, rel))) {
      const r = rel === '' ? name : `${rel}/${name}`;
      const st = fsx.lstat(path.join(root, r));
      out.set(r, st);
      if (st.kind === 'directory') walk(r);
    }
  };
  walk('');
  return out;
}

// One trial over the given dependencies (FAKE_DEPS: the caller's; REAL: realLocalDeps only).
async function runTrial(r: LocalTrialPortRequest, deps: LocalPortDeps, mode: Mode): Promise<LocalTrialAnswer> {
  const notes: string[] = [];
  if (mode === 'FAKE_DEPS' && (REAL_DEPS.has(deps) || REAL_DEPS.has(deps.fs) || REAL_DEPS.has(deps.timer))) return notStarted(r, 'FAILED', ['real_dependency_refused']);
  if (deps.runtime.version !== LOCAL_REQUIRED_NODE_VERSION || typeof deps.runtime.nodeBinary !== 'string' || !path.isAbsolute(deps.runtime.nodeBinary))
    return notStarted(r, 'FAILED', ['node_runtime_version_mismatch']);
  let root: string;
  let tmp: string;
  try {
    tmp = deps.fs.realpath(deps.tmpdir);
    root = deps.fs.mkdtemp(path.join(tmp, LOCAL_RUN_ROOT_PREFIX));
  } catch {
    return notStarted(r, 'FAILED', ['run_root_not_created']);
  }
  const finish = (a: LocalTrialAnswer): LocalTrialAnswer => {
    let cleanup: LocalTrialAnswer['cleanup'];
    try {
      deps.fs.removeTree(root);
      cleanup = 'REMOVED';
      notes.push('run_root_removed');
    } catch {
      cleanup = 'REMOVE_FAILED';
      notes.push('run_root_remove_failed');
    }
    return { ...a, cleanup, notes: [...new Set([...a.notes, ...notes])].slice(0, 16) };
  };
  try {
    const st = deps.fs.lstat(root);
    if (!isLocalRunRoot(root, tmp) || st.kind !== 'directory' || (st.mode & 0o777) !== 0o700 || deps.fs.realpath(root) !== root) return finish(notStarted(r, 'FAILED', ['run_root_invalid']));
    // Placement: exactly the request's files (parents 0700, files created exclusively with their mode).
    for (const d of dirsOf(r.files)) deps.fs.createDirectory(path.join(root, d));
    for (const f of r.files) deps.fs.writeExclusive(path.join(root, f.path), f.bytes, f.mode);
  } catch {
    return finish(notStarted(r, 'FAILED', ['placement_failed']));
  }
  // Read-back right before the start: the exact tree, no link, each file as requested.
  try {
    const tree = readTree(deps.fs, root);
    const want = new Map<string, { mode: number; size: number; sha256?: string }>([...dirsOf(r.files).map((d) => [d, { mode: 0o700, size: -1 }] as const), ...r.files.map((f) => [f.path, { mode: f.mode, size: f.size, sha256: f.sha256 }] as const)]);
    let ok = tree.size === want.size;
    for (const [rel, w] of want) {
      const st = tree.get(rel);
      if (st === undefined || (st.mode & 0o777) !== w.mode) { ok = false; break; }
      if (w.sha256 === undefined) { if (st.kind !== 'directory') ok = false; continue; }
      if (st.kind !== 'file' || st.size !== w.size || sha256Hex(deps.fs.readFile(path.join(root, rel))) !== w.sha256) { ok = false; break; }
    }
    if (!ok) return finish(notStarted(r, 'READBACK_MISMATCH', ['readback_mismatch']));
  } catch {
    return finish(notStarted(r, 'READBACK_MISMATCH', ['readback_failed']));
  }
  let primitive: AsyncProcessPrimitive | undefined;
  try {
    primitive = deps.primitiveFor(root, tmp);
  } catch {
    primitive = undefined;
  }
  if (primitive === undefined) return finish(notStarted(r, 'FAILED', ['run_root_primitive_refused']));
  // The fake entry never starts through a real primitive; the real entry only through the real run-root start.
  if (mode === 'FAKE_DEPS' && realPrimitive(primitive)) return finish(notStarted(r, 'FAILED', ['real_dependency_refused']));
  if (mode === 'REAL' && runRootPrimitiveOrigin(primitive) !== 'REAL') return finish(notStarted(r, 'FAILED', ['run_root_primitive_refused']));
  const spec: ProcessRunSpec = {
    file: deps.runtime.nodeBinary, args: [path.join(root, r.argv[1]), path.join(root, r.argv[2])], env: { ...LOCAL_ENV }, shell: false, stdin: 'ignore',
    timeoutMs: r.limits.trialWallMs, graceMs: r.limits.graceMs, killReapBoundMs: LOCAL_KILL_REAP_BOUND_MS, maxStdoutBytes: r.limits.stdoutBytes, maxStderrBytes: r.limits.stderrBytes,
  };
  let run: Awaited<ReturnType<typeof superviseProcessAsync>>;
  try {
    run = await superviseProcessAsync(primitive, deps.timer, spec, undefined, { ownership: new ProcessOwnershipRegistry(1) });
  } catch {
    // The supervisor failed: whether a child was started or remains is not known. The run root is still removed.
    return finish({
      trialId: r.trialId, requestDigest: r.requestDigest, placement: 'READBACK_VERIFIED', started: 'UNKNOWN', exit: { kind: 'not_observed' }, timedOut: false, stdout: empty(), stderr: empty(),
      outputCapture: 'UTF8_DECODED_TEXT', notes: ['supervisor_error'], processResidue: 'UNKNOWN', outputOk: false, cleanup: 'NONE',
    });
  }
  const o = run.outcome;
  const started: LocalTrialAnswer['started'] = o.started ? true : run.childState === 'NO_CHILD' ? false : 'UNKNOWN';
  if (run.groupState !== 'GONE' && run.groupState !== 'NOT_APPLICABLE') notes.push(`process_group_${run.groupState.toLowerCase()}`);
  if (!run.outputOk) notes.push('output_pipe_failed');
  if (run.childState === 'UNKNOWN') notes.push('child_state_unknown');
  // The binding decodes the captured bytes as UTF-8; this is that text re-encoded, not the raw bytes. The supervisor already
  // cuts the text at the limit and marks it truncated; a cut inside a character re-encodes up to 2 bytes longer (U+FFFD), so
  // the re-encoded bytes are cut at the limit again (the flag stays the supervisor's: truncated).
  const capped = (text: string, limit: number, truncated: boolean) => ({ bytes: enc.encode(text).subarray(0, limit), truncated });
  // No residue only for no child, or a reaped child whose process group is GONE.
  const processResidue: LocalTrialAnswer['processResidue'] = started === false ? 'NONE' : started === true && run.childState === 'REAPED' && run.groupState === 'GONE' ? 'NONE' : 'UNKNOWN';
  const exit: LocalTrialAnswer['exit'] = o.exit === null ? { kind: 'not_observed' } : 'code' in o.exit ? { kind: 'exited', code: o.exit.code } : { kind: 'signaled', signal: o.exit.signal };
  return finish({
    trialId: r.trialId, requestDigest: r.requestDigest, placement: 'READBACK_VERIFIED', started, exit: started === true ? exit : { kind: 'not_observed' }, timedOut: o.timedOut,
    stdout: capped(o.stdout, r.limits.stdoutBytes, o.stdoutTruncated), stderr: capped(o.stderr, r.limits.stderrBytes, o.stderrTruncated),
    outputCapture: 'UTF8_DECODED_TEXT', notes: [], processResidue, outputOk: run.outputOk, cleanup: 'NONE',
  });
}

// TEST: one trial over the caller's (fake) dependencies. Refuses the real tables and real primitives (see above).
export function runLocalTrialOnFakeDeps(r: LocalTrialPortRequest, deps: LocalPortDeps): Promise<LocalTrialAnswer> {
  return runTrial(r, deps, 'FAKE_DEPS');
}

// TEST: the local process port over the caller's (fake) dependencies, labelled LOCAL_PROCESS_FAKE_DEPS. The real tables
// are refused here; a real primitive is refused per trial.
export function issueLocalPortOverFakeDeps(deps: LocalPortDeps): LocalExecutionPort | undefined {
  if (typeof deps !== 'object' || deps === null || REAL_DEPS.has(deps) || REAL_DEPS.has(deps.fs) || REAL_DEPS.has(deps.timer) || typeof deps.primitiveFor !== 'function') return undefined;
  return issueLocalProcessPort('LOCAL_PROCESS_FAKE_DEPS', (r: LocalTrialPortRequest) => runTrial(r, deps, 'FAKE_DEPS'));
}

// The real dependencies: node:fs, the OS tmpdir, this runtime, the run-root start and the OS clock. Built only past the
// execution permission (never in this scope).
const REAL_FILE_SYS: LocalFileSys = Object.freeze({
  openExclusive: (p: string, mode: number) => fs.openSync(p, 'wx', mode),
  writeAll: (fd: number, bytes: Uint8Array) => fs.writeFileSync(fd, bytes),
  fchmod: (fd: number, mode: number) => fs.fchmodSync(fd, mode),
  close: (fd: number) => fs.closeSync(fd),
});
function realLocalDeps(): LocalPortDeps {
  const kindOf = (st: fs.Stats): LocalStat['kind'] => (st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'directory' : st.isFile() ? 'file' : 'other');
  const realFs: LocalFsOps = {
    realpath: (p) => fs.realpathSync(p),
    mkdtemp: (prefix) => fs.mkdtempSync(prefix),
    createDirectory: (p) => fs.mkdirSync(p, { mode: 0o700 }),
    writeExclusive: (p, bytes, mode) => writeExclusiveExact(REAL_FILE_SYS, p, bytes, mode),
    lstat: (p) => { const st = fs.lstatSync(p); return { kind: kindOf(st), mode: st.mode, size: st.size }; },
    readdir: (p) => fs.readdirSync(p),
    readFile: (p) => new Uint8Array(fs.readFileSync(p)),
    removeTree: (p) => fs.rmSync(p, { recursive: true, force: false }),
  };
  const timer = createExecutionTimer(createMonotonicClock());
  const deps: LocalPortDeps = {
    fs: realFs, tmpdir: os.tmpdir(), runtime: { nodeBinary: process.execPath, version: process.version },
    primitiveFor: (runRoot, tmpdir) => createRealRunRootProcessPrimitive(runRoot, tmpdir), timer,
  };
  for (const o of [deps, realFs, timer]) REAL_DEPS.add(o);
  return deps;
}

// The real local port. Refused while LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED is false (always, in this scope), and
// always for PRODUCTION. WP-M1-L2 Stage 2A: also refused while the binding's LOCAL_RUN_ROOT_REAL_START_AUTHORIZED is false
// (both are needed; each missing permission is named), so that no run root is created for a start the binding refuses.
// WP-M1-L2 Stage 2B prep: also refused inside a test runner, so that no test can reach a real port even in a build whose
// permissions are true; the human entry is packages/synthetic-cli/src/local-real-run.ts run directly.
export function issueLocalRealPort(origin: unknown): { readonly ok: true; readonly port: LocalExecutionPort } | { readonly ok: false; readonly rules: readonly string[] } {
  if (origin === 'PRODUCTION') return Object.freeze({ ok: false as const, rules: Object.freeze(['production_local_execution_refused']) });
  const denied: string[] = [];
  if (!(LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED as boolean)) denied.push('local_real_execution_not_authorized');
  if (!(LOCAL_RUN_ROOT_REAL_START_AUTHORIZED as boolean)) denied.push('local_run_root_real_start_not_authorized');
  // WP-M1-L2 Stage 2B prep: never under a test runner, whatever the permissions (node --test sets NODE_TEST_CONTEXT in every
  // test process, vitest sets VITEST). Only these two variables are read; their values are not used.
  if (process.env.NODE_TEST_CONTEXT !== undefined || process.env.VITEST !== undefined) denied.push('test_runner_detected');
  if (denied.length > 0) return Object.freeze({ ok: false as const, rules: Object.freeze(denied) });
  if (origin !== 'LOCAL') return Object.freeze({ ok: false as const, rules: Object.freeze(['origin_invalid']) });
  const deps = realLocalDeps();
  const port = REAL_LOCAL_ISSUER?.((r: LocalTrialPortRequest) => runTrial(r, deps, 'REAL'));
  return port === undefined ? Object.freeze({ ok: false as const, rules: Object.freeze(['local_real_port_not_issued']) }) : Object.freeze({ ok: true as const, port });
}
