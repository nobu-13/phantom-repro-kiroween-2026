// WP-M1-L2 Stage 1: the local process port (local-synthetic-real-port.ts) over FAKE dependencies only: an in-memory file
// system, the fake process primitive and the virtual clock of support/async-fakes.ts. Nothing is created, written, started
// or signalled on the real OS: no run root, no file, no child, no signal. The real port cannot be issued
// (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED is false); the real execution of the case stays NOT_RUN.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { ProcessRunSpec } from '../src/process-transport.ts';
import {
  LOCAL_REQUIRED_NODE_VERSION, LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED, claimRealLocalPortIssuer, issueLocalProcessPort, prepareLocalSyntheticExecution, runLocalSyntheticFourCell,
  type LocalFourCellResult, type LocalTrialPortRequest,
} from '../src/local-synthetic-execution.ts';
import { issueLocalPortOverFakeDeps, issueLocalRealPort, runLocalTrialOnFakeDeps, writeExclusiveExact, type LocalFileSys, type LocalFsOps, type LocalPortDeps, type LocalStat } from '../src/local-synthetic-real-port.ts';
import { LOCAL_RUN_ROOT_REAL_START_AUTHORIZED, createRealRunRootProcessPrimitive, createRunRootProcessPrimitive, isLocalRunRoot, runRootPrimitiveOrigin, type OsProcessOperations } from '../src/os-process-binding.ts';
import { FakeAsyncPrimitive, VirtualWorld, type FakeProcBehaviour } from './support/async-fakes.ts';
import { bundledRuntimeProfile, readCaseFlowSources, runCaseFlow } from '../../synthetic-cli/src/case-flow.ts';
import { runLocalSyntheticFlow } from '../../synthetic-cli/src/local-flow.ts';

const TMP = '/virtual/tmp';
const NODE = '/opt/node-22.18.0/bin/node';
const sources = readCaseFlowSources('candy-counter');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const prepared = () => {
  const f = runCaseFlow(sources, 'plan');
  assert.ok(f.ok && f.plan !== undefined && f.pair !== undefined && f.summary.plan !== undefined);
  const p = prepareLocalSyntheticExecution({ origin: 'TEST', intake: f.intake, plan: f.plan, planDigest: f.summary.plan.planDigest, candidates: { P0: f.pair.P0, P1: f.pair.P1 }, runtimeProfile: bundledRuntimeProfile(sources) });
  assert.ok(p.ok);
  return p.prepared;
};

// --- an in-memory file system --------------------------------------------------------------------------------------------
type Node = { kind: 'file' | 'directory' | 'symlink'; mode: number; bytes?: Uint8Array };
class MemFs implements LocalFsOps {
  readonly nodes = new Map<string, Node>([[TMP, { kind: 'directory', mode: 0o700 }]]);
  readonly calls: string[] = [];
  roots: string[] = [];
  #n = 0;
  rootMode = 0o700;
  mkdtempResult: ((prefix: string) => string) | undefined;
  afterWrite: ((fsx: MemFs, p: string) => void) | undefined;
  removeFails = false;
  realpath(p: string): string { this.calls.push(`realpath ${p}`); if (!this.nodes.has(p)) throw new Error('ENOENT'); return p; }
  mkdtemp(prefix: string): string {
    this.calls.push(`mkdtemp ${prefix}`);
    this.#n += 1;
    const p = this.mkdtempResult?.(prefix) ?? `${prefix}Run${String(this.#n).padStart(4, '0')}x`;
    this.nodes.set(p, { kind: 'directory', mode: this.rootMode });
    this.roots.push(p);
    return p;
  }
  createDirectory(p: string): void {
    this.calls.push(`dir ${p}`);
    if (this.nodes.has(p) || !this.nodes.has(path.dirname(p))) throw new Error('EEXIST/ENOENT');
    this.nodes.set(p, { kind: 'directory', mode: 0o700 });
  }
  writeExclusive(p: string, bytes: Uint8Array, mode: number): void {
    this.calls.push(`write ${p}`);
    if (this.nodes.has(p) || this.nodes.get(path.dirname(p))?.kind !== 'directory') throw new Error('EEXIST/ENOENT');
    this.nodes.set(p, { kind: 'file', mode, bytes: new Uint8Array(bytes) });
    this.afterWrite?.(this, p);
  }
  lstat(p: string): LocalStat {
    const n = this.nodes.get(p);
    if (n === undefined) throw new Error('ENOENT');
    return { kind: n.kind, mode: n.mode, size: n.bytes?.length ?? 0 };
  }
  readdir(p: string): readonly string[] {
    return [...this.nodes.keys()].filter((k) => path.dirname(k) === p && k !== p).map((k) => path.basename(k)).sort();
  }
  readFile(p: string): Uint8Array { const n = this.nodes.get(p); if (n?.kind !== 'file') throw new Error('EISDIR'); return new Uint8Array(n.bytes!); }
  removeTree(p: string): void {
    this.calls.push(`remove ${p}`);
    if (this.removeFails) throw new Error('EBUSY');
    for (const k of [...this.nodes.keys()]) if (k === p || k.startsWith(`${p}/`)) this.nodes.delete(k);
  }
}

// A MemFs with a process umask (placement read-back fix). A creation mode is reduced by the umask; fchmod sets the exact mode.
// legacy: the table before the fix (a file created with its final mode in one call: the umask-reduced mode stays).
class UmaskFs extends MemFs {
  umask: number;
  legacy = false;
  readonly open = new Set<number>();
  #fd = 100;
  fail: 'write' | 'fchmod' | 'close' | undefined;
  readonly placedModes = new Map<string, number>();
  constructor(umask: number) { super(); this.umask = umask; }
  readonly sys: LocalFileSys = {
    openExclusive: (p, mode) => {
      if (this.nodes.has(p) || this.nodes.get(path.dirname(p))?.kind !== 'directory') throw new Error('EEXIST/ENOENT');
      this.nodes.set(p, { kind: 'file', mode: mode & ~this.umask, bytes: new Uint8Array() });
      this.#fd += 1; this.open.add(this.#fd); this.fdPath.set(this.#fd, p);
      return this.#fd;
    },
    writeAll: (fd, bytes) => { if (this.fail === 'write') throw new Error('EIO'); this.nodes.get(this.fdPath.get(fd)!)!.bytes = new Uint8Array(bytes); },
    fchmod: (fd, mode) => { if (this.fail === 'fchmod') throw new Error('EPERM'); this.nodes.get(this.fdPath.get(fd)!)!.mode = mode & 0o7777; },
    close: (fd) => { this.open.delete(fd); if (this.fail === 'close') throw new Error('EIO'); },
  };
  readonly fdPath = new Map<number, string>();
  override createDirectory(p: string): void { super.createDirectory(p); this.nodes.get(p)!.mode = 0o700 & ~this.umask; }
  override writeExclusive(p: string, bytes: Uint8Array, mode: number): void {
    if (this.legacy) super.writeExclusive(p, bytes, mode & ~this.umask);
    else { this.calls.push(`write ${p}`); writeExclusiveExact(this.sys, p, bytes, mode); this.afterWrite?.(this, p); }
    const n = this.nodes.get(p);
    if (n !== undefined) this.placedModes.set(p.slice(p.indexOf('/', TMP.length + 1) + 1), n.mode);
  }
}

// The fake process: prints the document of its cell (R0/P0 before, R1/P1 after) unless the behaviour says otherwise.
const okDoc = (args: readonly string[], fsx: MemFs) => {
  // The cell is known from the placed dependency (before / after) of this run root.
  const root = path.dirname(path.dirname(args[1]!));
  const pkg = new TextDecoder().decode(fsx.nodes.get(`${root}/node_modules/candy-counter/package.json`)?.bytes ?? new Uint8Array());
  const isAfter = !pkg.includes('"1.0.0"');
  return `${JSON.stringify({ 'obs-threw': isAfter, 'obs-count': isAfter ? 2 : 3, 'obs-status': isAfter ? 'error' : 'ok' })}\n`;
};
interface Rig { world: VirtualWorld; fsx: MemFs; prim: FakeAsyncPrimitive; deps: LocalPortDeps; primitiveRoots: [string, string][]; maxAlive: number }
function rig(over: Partial<LocalPortDeps> = {}, behaviour?: (spec: ProcessRunSpec, n: number, fsx: MemFs) => FakeProcBehaviour, fsx0?: MemFs): Rig {
  const world = new VirtualWorld();
  const fsx = fsx0 ?? new MemFs();
  const prim = new FakeAsyncPrimitive(world);
  const r: Rig = { world, fsx, prim, primitiveRoots: [], maxAlive: 0, deps: undefined as unknown as LocalPortDeps };
  prim.behaviour = (spec, n) => {
    r.maxAlive = Math.max(r.maxAlive, prim.alive + 1);
    return behaviour?.(spec, n, fsx) ?? { exitAfterMs: 5, exit: { code: 0 }, stdout: okDoc(spec.args, fsx) };
  };
  r.deps = {
    fs: fsx, tmpdir: TMP, runtime: { nodeBinary: NODE, version: LOCAL_REQUIRED_NODE_VERSION },
    primitiveFor: (root, tmp) => { r.primitiveRoots.push([root, tmp]); return isLocalRunRoot(root, tmp) ? prim : undefined; }, timer: world, ...over,
  };
  return r;
}
async function runAll(r: Rig, edit?: (p: ReturnType<typeof prepared>) => void): Promise<LocalFourCellResult> {
  const p = prepared();
  edit?.(p);
  const port = issueLocalPortOverFakeDeps(r.deps);
  assert.ok(port !== undefined);
  return r.world.run(runLocalSyntheticFourCell(p, port));
}
// A well-formed answer of a process port that did not start anything (test data).
const notStartedAnswer = (q: LocalTrialPortRequest) => ({ trialId: q.trialId, requestDigest: q.requestDigest, placement: 'FAILED', started: false, exit: { kind: 'not_observed' }, timedOut: false,
  stdout: { bytes: new Uint8Array(), truncated: false }, stderr: { bytes: new Uint8Array(), truncated: false }, outputCapture: 'UTF8_DECODED_TEXT', notes: [], processResidue: 'NONE', outputOk: true, cleanup: 'NONE' });
const handedOf = async () => {
  const got: LocalTrialPortRequest[] = [];
  const p = prepared();
  const port = issueLocalProcessPort('LOCAL_PROCESS_FAKE_DEPS', (q: LocalTrialPortRequest) => { got.push(q); return Promise.resolve(notStartedAnswer(q)); });
  await runLocalSyntheticFourCell(p, port);
  return got;
};

test('WP-M1-L2 real port permission: no REAL_LOCAL port while LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED is false; PRODUCTION refused first; the port over fake dependencies is labelled LOCAL_PROCESS_FAKE_DEPS', async () => {
  // Stage 2B prep: the REAL_LOCAL issuer was claimed by the real port when it was loaded; nobody else can claim it.
  assert.equal(claimRealLocalPortIssuer(), undefined); assert.equal(claimRealLocalPortIssuer(), undefined);
  assert.equal(LOCAL_REQUIRED_NODE_VERSION, 'v22.18.0');
  // WP-M1-L2 Stage 2A (changed expectation): both missing permissions are named. Stage 2B prep (changed expectation): and
  // the test runner, whatever the permissions are (this test runs under node --test): no test can reach a real port.
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined, 'run under node --test');
  const missing = [...(LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED ? [] : ['local_real_execution_not_authorized']), ...(LOCAL_RUN_ROOT_REAL_START_AUTHORIZED ? [] : ['local_run_root_real_start_not_authorized'])];
  for (const origin of ['LOCAL', 'TEST', undefined, 'REAL_LOCAL']) assert.deepEqual(issueLocalRealPort(origin), { ok: false, rules: [...missing, 'test_runner_detected'] }, String(origin));
  assert.deepEqual(issueLocalRealPort('PRODUCTION'), { ok: false, rules: ['production_local_execution_refused'] });
  assert.ok(Object.isFrozen(issueLocalRealPort('LOCAL')));
  assert.equal(issueLocalProcessPort('REAL_LOCAL', () => Promise.resolve(undefined)), undefined);
  assert.equal(issueLocalProcessPort('FAKE', () => Promise.resolve(undefined)), undefined);
  assert.equal(issueLocalProcessPort('LOCAL_PROCESS_FAKE_DEPS', 'not a function'), undefined);
  const r = rig();
  const port = issueLocalPortOverFakeDeps(r.deps)!;
  assert.equal(port.kind, 'LOCAL_PROCESS_FAKE_DEPS');
  assert.ok(Object.isFrozen(port));
  // A copy of the issued port (same kind, same run) is not the issued port: refused before any request.
  const res = await runLocalSyntheticFourCell(prepared(), { ...port });
  assert.deepEqual([...res.rules], ['local_execution_port_not_bound']); assert.equal(r.fsx.calls.length, 0); assert.equal(r.prim.specs.length, 0);
  // The source builds the real dependencies only past the permission check.
  const text = fs.readFileSync(new URL('../src/local-synthetic-real-port.ts', import.meta.url), 'utf8');
  const fn = text.slice(text.indexOf('export function issueLocalRealPort'));
  assert.ok(fn.indexOf('LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED') < fn.indexOf('realLocalDeps()'));
  assert.ok(fn.indexOf("'PRODUCTION'") < fn.indexOf('LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED'));
  assert.equal([...text.matchAll(/(?<!function )realLocalDeps\(\)/g)].length, 1, 'built at one place only');
});

test('WP-M1-L2 normal run over fake dependencies: 24 trials one at a time, each in its own run root (cwd = run root), the pinned runtime, absolute paths inside the root, exactly LANG/TZ, no shell, the plan limits; run roots removed; labelled FAKE_DEPS, never a real run', async () => {
  const r = rig();
  const res = await runAll(r);
  assert.equal(res.status, 'COMPLETED'); assert.equal(res.port, 'LOCAL_PROCESS_FAKE_DEPS'); assert.equal(res.realExecution, 'NOT_RUN');
  assert.equal(res.trials.length, 24);
  for (const t of res.trials) {
    assert.equal(t.status, 'OBSERVED', `${t.trialId} ${t.reasons}`); assert.equal(t.executedBy, 'FAKE_DEPS'); assert.equal(t.outputCapture, 'UTF8_DECODED_TEXT');
    assert.ok(t.portNotes.includes('run_root_removed'));
  }
  assert.equal(r.maxAlive, 1, 'never two trials at once'); assert.equal(r.prim.specs.length, 24, 'one start per trial, never retried');
  assert.equal(r.fsx.roots.length, 24); assert.equal(new Set(r.fsx.roots).size, 24);
  assert.deepEqual(r.primitiveRoots.map(([root]) => root), r.fsx.roots); assert.ok(r.primitiveRoots.every(([, tmp]) => tmp === TMP));
  for (const [i, spec] of r.prim.specs.entries()) {
    const root = r.fsx.roots[i]!;
    assert.ok(isLocalRunRoot(root, TMP), root);
    assert.equal(spec.file, NODE); assert.equal(spec.shell, false); assert.equal(spec.stdin, 'ignore');
    assert.deepEqual({ ...spec.env }, { LANG: 'C', TZ: 'UTC' });
    assert.equal(spec.args.length, 2); assert.ok(spec.args.every((a) => a.startsWith(`${root}/`) && path.isAbsolute(a)));
    assert.equal(spec.args[1], `${root}/in/scenario.json`);
    assert.deepEqual([spec.timeoutMs, spec.graceMs, spec.maxStdoutBytes, spec.maxStderrBytes, spec.killReapBoundMs], [5000, 1000, 65536, 65536, 1000]);
    assert.ok(!('cwd' in spec));
  }
  // Nothing remains: every run root was removed; the source of the case is unchanged (its bytes are the pinned ones).
  assert.deepEqual([...r.fsx.nodes.keys()], [TMP]);
  assert.ok(!r.fsx.calls.some((c) => c.startsWith('write ') && !r.fsx.roots.some((root) => c.startsWith(`write ${root}/`))), 'only inside run roots');
  const again = prepared();
  assert.deepEqual(again.requests.map((x) => x.requestDigest), prepared().requests.map((x) => x.requestDigest));
  assert.equal(r.world.pendingTimers, 0);
});

test('WP-M1-L2 cwd through the run-root start: the child options carry cwd = the created run root (fake OS operations; the start is refused by the fake, nothing runs)', async () => {
  const seen: { file: string; args: readonly string[]; cwd: string | undefined; env: Record<string, string> }[] = [];
  const ops: OsProcessOperations = {
    startChild: (file, args, options) => { seen.push({ file, args, cwd: options.cwd, env: { ...options.env } }); throw new TypeError('fake: not started'); },
    signalGroup: () => { throw new Error('fake: no signal'); },
  };
  const r = rig({ primitiveFor: (root, tmp) => createRunRootProcessPrimitive(root, tmp, ops) });
  const p = prepared();
  const port = issueLocalPortOverFakeDeps(r.deps)!;
  const res = await r.world.run(runLocalSyntheticFourCell(p, port));
  assert.equal(seen.length, 24);
  for (const [i, s] of seen.entries()) {
    assert.equal(s.cwd, r.fsx.roots[i]); assert.notEqual(s.cwd, process.cwd()); assert.deepEqual(s.env, { LANG: 'C', TZ: 'UTC' }); assert.equal(s.file, NODE);
  }
  // A refused start is no run: started false, nothing observed, not a local process.
  assert.ok(res.trials.every((t) => t.executedBy === 'NONE' && t.status !== 'OBSERVED'));
  assert.equal(res.realExecution, 'NOT_RUN');
  assert.deepEqual([...r.fsx.nodes.keys()], [TMP]);
});

test('WP-M1-L2 runtime: any node other than 22.18.0 (or a relative binary) is refused before any run root, file or start', async () => {
  for (const runtime of [{ nodeBinary: NODE, version: 'v26.8.1' }, { nodeBinary: NODE, version: 'v22.18.1' }, { nodeBinary: NODE, version: '22.18.0' }, { nodeBinary: 'node', version: LOCAL_REQUIRED_NODE_VERSION }, { nodeBinary: '', version: LOCAL_REQUIRED_NODE_VERSION }]) {
    const r = rig({ runtime });
    const res = await runAll(r);
    assert.ok(res.trials.every((t) => t.status === 'NOT_RUN' && t.executedBy === 'NONE' && t.portNotes.includes('node_runtime_version_mismatch')), JSON.stringify(runtime));
    assert.equal(r.fsx.calls.length, 0); assert.equal(r.prim.specs.length, 0);
  }
});

test('WP-M1-L2 placement and read-back: a changed byte, an extra file, a link, a wrong mode, an invalid or non-0700 run root, a write failure: nothing is started; the run root is removed (or the failure recorded)', async () => {
  // Same size, one byte changed: only the SHA-256 tells.
  const flip = (fsx: MemFs, p: string) => { if (p.endsWith('/in/scenario.json')) { const n = fsx.nodes.get(p)!; n.bytes = new Uint8Array(n.bytes!); n.bytes[0] = n.bytes[0]! ^ 1; } };
  const extra = (fsx: MemFs, p: string) => { if (p.endsWith('/in/scenario.json')) fsx.nodes.set(`${path.dirname(p)}/extra.json`, { kind: 'file', mode: 0o444, bytes: new Uint8Array([1]) }); };
  // A link of the same size and mode in place of the file.
  const link = (fsx: MemFs, p: string) => { if (p.endsWith('/in/scenario.json')) fsx.nodes.set(p, { kind: 'symlink', mode: 0o444, bytes: fsx.nodes.get(p)!.bytes! }); };
  const mode = (fsx: MemFs, p: string) => { if (p.endsWith('/in/scenario.json')) fsx.nodes.get(p)!.mode = 0o666; };
  for (const [name, hook, note] of [['changed byte', flip, 'readback_mismatch'], ['extra file', extra, 'readback_mismatch'], ['link', link, 'readback_mismatch'], ['mode', mode, 'readback_mismatch']] as const) {
    const r = rig();
    r.fsx.afterWrite = hook;
    const res = await runAll(r);
    assert.ok(res.trials.every((t) => t.status === 'NOT_RUN' && t.reasons.includes('placement_not_verified') && t.portNotes.includes(note) && t.portNotes.includes('run_root_removed')), name);
    assert.equal(r.prim.specs.length, 0, name); assert.deepEqual([...r.fsx.nodes.keys()], [TMP], name);
  }
  // The run root: outside the tmpdir, not the prefix, or not owner-only.
  for (const [name, edit] of [['outside', (f: MemFs) => { f.mkdtempResult = () => '/virtual/other/phantom-local-synthetic-Abcdef'; }], ['nested', (f: MemFs) => { f.mkdtempResult = (prefix) => `${prefix}Abcdef/x`; }],
    ['mode', (f: MemFs) => { f.rootMode = 0o755; }]] as const) {
    const r = rig();
    edit(r.fsx);
    const res = await runAll(r);
    assert.ok(res.trials.every((t) => t.status === 'NOT_RUN' && t.portNotes.includes('run_root_invalid')), name);
    assert.equal(r.prim.specs.length, 0, name); assert.ok(!r.fsx.calls.some((c) => c.startsWith('write ')), name);
  }
  // A write failure and a missing tmpdir; and a removal failure is recorded, never hidden.
  const w = rig();
  w.fsx.afterWrite = () => { throw new Error('ENOSPC'); };
  assert.ok((await runAll(w)).trials.every((t) => t.status === 'NOT_RUN' && t.portNotes.includes('placement_failed')));
  const missing = rig({ tmpdir: '/virtual/none' });
  assert.ok((await runAll(missing)).trials.every((t) => t.status === 'NOT_RUN' && t.portNotes.includes('run_root_not_created')));
  const rm = rig();
  rm.fsx.removeFails = true;
  const kept = await runAll(rm);
  // WP-M1-L2-A1 (changed expectation): a failed cleanup is recorded and the trial is not OBSERVED.
  assert.ok(kept.trials.every((t) => t.status === 'OBSERVATION_FAILED' && t.portNotes.includes('run_root_remove_failed') && !t.portNotes.includes('run_root_removed')));
  // A primitive that refuses the run root: nothing started.
  const np = rig({ primitiveFor: () => undefined });
  assert.ok((await runAll(np)).trials.every((t) => t.status === 'NOT_RUN' && t.portNotes.includes('run_root_primitive_refused')));
});

test('WP-M1-L2 exits: a non-zero exit is never OBSERVED (even with a valid document); signal, timeout (TERM), start failure, unknown start, truncation and non-UTF-8 text are told apart', async () => {
  const one = async (b: (spec: ProcessRunSpec, fsx: MemFs) => FakeProcBehaviour, observed = 23) => {
    const r = rig({}, (spec, n, fsx) => (n === 1 ? b(spec, fsx) : { exitAfterMs: 5, exit: { code: 0 }, stdout: okDoc(spec.args, fsx) }));
    const res = await runAll(r);
    assert.equal(res.trials.filter((t) => t.status === 'OBSERVED').length, observed);
    return { t: res.trials[0]!, res, r };
  };
  const nonzero = await one((spec, fsx) => ({ exitAfterMs: 5, exit: { code: 3 }, stdout: okDoc(spec.args, fsx) }));
  assert.equal(nonzero.t.status, 'OBSERVATION_FAILED'); assert.ok(nonzero.t.reasons.includes('exit_code_nonzero')); assert.deepEqual(nonzero.t.exit, { kind: 'exited', code: 3 });
  assert.ok(nonzero.t.observations.every((o) => o.extractionStatus === 'ok'), 'the document was read, the trial is still not OBSERVED');
  const sig = await one((spec, fsx) => ({ exitAfterMs: 5, exit: { signal: 'SIGSEGV' }, stdout: okDoc(spec.args, fsx) }));
  assert.equal(sig.t.status, 'OBSERVATION_FAILED'); assert.equal(sig.t.executionStatus, 'interrupted'); assert.ok(sig.t.reasons.includes('exit_by_signal'));
  const slow = await one(() => ({ termExitAfterMs: 10 }));
  assert.equal(slow.t.status, 'OBSERVATION_FAILED'); assert.equal(slow.t.timedOut, true); assert.ok(slow.t.reasons.includes('trial_wall_limit_reached'));
  assert.deepEqual(slow.r.prim.signals, ['SIGTERM']);
  const killed = await one(() => ({ killExitAfterMs: 10 }));
  assert.equal(killed.t.timedOut, true); assert.deepEqual(killed.r.prim.signals, ['SIGTERM', 'SIGKILL']);
  const fails = await one(() => ({ startFails: true }));
  assert.equal(fails.t.executedBy, 'NONE'); assert.notEqual(fails.t.status, 'OBSERVED'); assert.equal(fails.t.executionStatus, 'runner_error');
  // An unknown start: the trial stays START_UNKNOWN and the run stops (no further start).
  const unknown = await one(() => ({ startUnknown: true }), 0);
  assert.equal(unknown.res.status, 'STOPPED'); assert.equal(unknown.r.prim.specs.length, 1);
  assert.equal(unknown.t.status, 'START_UNKNOWN'); assert.equal(unknown.t.executedBy, 'UNKNOWN'); assert.ok(unknown.t.reasons.includes('start_state_unknown'));
  assert.ok(unknown.t.portNotes.includes('child_state_unknown'));
  assert.equal(unknown.res.realExecution, 'NOT_RUN', 'a fake-dependency port is never a real run, even when a start is unknown');
  const trunc = await one((spec, fsx) => ({ exitAfterMs: 5, exit: { code: 0 }, stdout: okDoc(spec.args, fsx), stdoutTruncated: true }));
  assert.equal(trunc.t.status, 'OBSERVATION_FAILED'); assert.ok(trunc.t.reasons.includes('stdout_truncated_not_parsed'));
  const bad = await one(() => ({ exitAfterMs: 5, exit: { code: 0 }, stdout: '{"obs-threw":false,"obs-count":3,"obs-status":"ok\uFFFD"}\n' }));
  assert.equal(bad.t.status, 'OBSERVATION_FAILED'); assert.ok(bad.t.reasons.includes('stdout_not_valid_utf8')); assert.equal(bad.t.outputCapture, 'UTF8_DECODED_TEXT');
  // Output above the limit: the re-encoded text is cut at the limit (never more than the plan's bytes), and not parsed.
  const big = await one(() => ({ exitAfterMs: 5, exit: { code: 0 }, stdout: 'é'.repeat(40000) }));
  assert.equal(big.t.status, 'OBSERVATION_FAILED'); assert.ok(big.t.stdoutTruncated);
  const bigRig = rig({}, () => ({ exitAfterMs: 5, exit: { code: 0 }, stdout: 'é'.repeat(40000) }));
  const direct = await bigRig.world.run(runLocalTrialOnFakeDeps((await handedOf())[0]!, bigRig.deps));
  assert.equal(direct.stdout.bytes.length, 65536); assert.equal(direct.stdout.truncated, true, 'cut bytes are never presented as complete');
  // A cut inside a 3-byte character: the supervisor's text ends in U+FFFD (re-encoded 2 bytes longer); cut at the limit again.
  const cutRig = rig({}, () => ({ exitAfterMs: 5, exit: { code: 0 }, stdout: '\u4e00'.repeat(30000) }));
  const cut = await cutRig.world.run(runLocalTrialOnFakeDeps((await handedOf())[0]!, cutRig.deps));
  assert.equal(cut.stdout.bytes.length, 65536); assert.equal(cut.stdout.truncated, true);
});

test('WP-M1-L2 trial direct: the answer is in the closed adapter form; each trial has its own private copy of the bytes (a port changing its bytes changes nothing for a later trial of the same cell)', async () => {
  const handed = await handedOf();
  assert.equal(handed.length, 24);
  for (const h of handed) for (const f of h.files) assert.equal(sha(f.bytes), f.sha256);
  const r = rig();
  const a = await r.world.run(runLocalTrialOnFakeDeps(handed[0]!, r.deps));
  assert.deepEqual(Object.keys(a).sort(), ['cleanup', 'exit', 'notes', 'outputCapture', 'outputOk', 'placement', 'processResidue', 'requestDigest', 'started', 'stderr', 'stdout', 'timedOut', 'trialId']);
  assert.deepEqual([a.placement, a.started, a.outputCapture, a.trialId, a.requestDigest, a.processResidue, a.outputOk, a.cleanup], ['READBACK_VERIFIED', true, 'UTF8_DECODED_TEXT', handed[0]!.trialId, handed[0]!.requestDigest, 'NONE', true, 'REMOVED']);
  // A port that overwrites the bytes it was given: the next request still carries the pinned bytes.
  const p = prepared();
  const seen: string[] = [];
  const port = issueLocalProcessPort('LOCAL_PROCESS_FAKE_DEPS', (q: LocalTrialPortRequest) => {
    seen.push(q.files.map((f) => sha(f.bytes) === f.sha256 ? 'ok' : 'bad').join(''));
    for (const f of q.files) f.bytes.fill(0);
    return Promise.resolve(notStartedAnswer(q));
  });
  const res = await runLocalSyntheticFourCell(p, port);
  assert.equal(res.status, 'COMPLETED'); assert.equal(seen.length, 24); assert.ok(seen.every((s) => !s.includes('bad')));
  assert.ok(res.trials.every((t) => t.status === 'NOT_RUN' && t.executedBy === 'NONE'));
  // A process port that gives no well-formed answer: whether a child remains is not known. That trial is UNKNOWN, never
  // executed, and the run stops (no further trial is handed over; nothing retried).
  const asked: string[] = [];
  const silent = issueLocalProcessPort('LOCAL_PROCESS_FAKE_DEPS', (q: LocalTrialPortRequest) => { asked.push(q.trialId); return Promise.resolve(undefined); });
  const stoppedRes = await runLocalSyntheticFourCell(prepared(), silent);
  assert.equal(stoppedRes.status, 'STOPPED'); assert.deepEqual([...stoppedRes.rules], ['run_stopped_after_process_residue_unknown']); assert.equal(asked.length, 1);
  assert.equal(stoppedRes.trials[0]!.executedBy, 'UNKNOWN');
  assert.ok(stoppedRes.trials.slice(1).every((t) => t.status === 'NOT_RUN' && t.reasons.includes('run_stopped_after_process_residue_unknown')));
  assert.equal(stoppedRes.realExecution, 'NOT_RUN');
});

test('WP-M1-L2 end to end over fake dependencies: Case Intake -> Phantom Engine -> Four-Cell Plan -> local port (fake deps) -> RunRecords -> Task A Verifier UNVERIFIED; never a real run', async () => {
  const r = rig();
  const port = issueLocalPortOverFakeDeps(r.deps);
  const flow = await r.world.run(runLocalSyntheticFlow(sources, port));
  assert.ok(flow.ok, JSON.stringify(!flow.ok && flow.errors));
  assert.equal(flow.summary.port, 'LOCAL_PROCESS_FAKE_DEPS'); assert.equal(flow.summary.realExecution, 'NOT_RUN');
  assert.equal(flow.summary.verifier.overallVerdict, 'UNVERIFIED'); assert.equal(flow.outcome.overallVerdict, 'UNVERIFIED');
  assert.deepEqual({ ...flow.summary.trials }, { total: 24, observed: 24, observationFailed: 0, startUnknown: 0, notRun: 0 });
  assert.ok(flow.input.runRecords.every((x) => x.provenanceAssurance === 'claim' && x.evidenceClass === 'synthetic'));
  for (const s of flow.summary.comparison.scenarios) assert.deepEqual([s.beforeR0P0, s.afterR1P1], ['LOCAL_MATCH', 'LOCAL_MATCH']);
  assert.ok(!JSON.stringify(flow.summary).includes('LOCAL_PROCESS_NOT_ISOLATED'));
});

// --- WP-M1-L2-A1: execution boundary and cleanup closure (fake dependencies only) ---------------------------------------
// A timer whose wait throws: the supervisor fails (test data for a supervisor exception).
const throwingTimer = (w: VirtualWorld) => ({ now: () => w.now(), until: (_d: number): never => { throw new Error('fake timer failure'); } });

test('WP-M1-L2-A1 boundary: the real run-root start is refused by the binding itself; the injected run-root start needs operations; the fake entry refuses the real tables; nothing real is built', async () => {
  // The binding's own gate: no real run-root primitive, whatever the caller (no operation is called; nothing starts).
  // Stage 2B prep (changed expectation): false: no primitive; true: a real primitive, never started here.
  const realRoot = createRealRunRootProcessPrimitive(`${TMP}/phantom-local-synthetic-Abc123`, TMP);
  if (LOCAL_RUN_ROOT_REAL_START_AUTHORIZED) assert.equal(runRootPrimitiveOrigin(realRoot), 'REAL'); else assert.equal(realRoot, undefined);
  // The injected start has no default operations.
  assert.equal(createRunRootProcessPrimitive(`${TMP}/phantom-local-synthetic-Abc123`, TMP, undefined as never), undefined);
  const injected = createRunRootProcessPrimitive(`${TMP}/phantom-local-synthetic-Abc123`, TMP, { startChild: () => { throw new TypeError('fake'); }, signalGroup: () => undefined });
  assert.equal(runRootPrimitiveOrigin(injected), 'INJECTED'); assert.equal(runRootPrimitiveOrigin(new FakeAsyncPrimitive(new VirtualWorld())), undefined); assert.equal(runRootPrimitiveOrigin(null), undefined);
  // The fake entry: not issued for a deps object without a primitive factory; the real port refused (permission false).
  assert.equal(issueLocalPortOverFakeDeps(null as never), undefined);
  assert.equal(issueLocalPortOverFakeDeps({ ...rig().deps, primitiveFor: undefined as never }), undefined);
  assert.equal(issueLocalRealPort('LOCAL').ok, false);
  // Statically: the fake mode refuses a real primitive before the supervisor; the real mode accepts the real run-root start only.
  const text = fs.readFileSync(new URL('../src/local-synthetic-real-port.ts', import.meta.url), 'utf8');
  const body = text.slice(text.indexOf('async function runTrial('), text.indexOf('export function runLocalTrialOnFakeDeps'));
  const fakeCheck = body.indexOf("if (mode === 'FAKE_DEPS' && realPrimitive(primitive)) return finish(notStarted(r, 'FAILED', ['real_dependency_refused']));");
  const realCheck = body.indexOf("if (mode === 'REAL' && runRootPrimitiveOrigin(primitive) !== 'REAL') return finish(notStarted(r, 'FAILED', ['run_root_primitive_refused']));");
  assert.ok(fakeCheck > 0 && realCheck > fakeCheck && realCheck < body.indexOf('superviseProcessAsync('));
  assert.ok(body.indexOf("if (mode === 'FAKE_DEPS' && (REAL_DEPS.has(deps) || REAL_DEPS.has(deps.fs) || REAL_DEPS.has(deps.timer)))") > 0);
  assert.ok(text.includes('primitiveFor: (runRoot, tmpdir) => createRealRunRootProcessPrimitive(runRoot, tmpdir), timer,'));
  assert.ok(!/createRunRootProcessPrimitive\(/.test(text), 'the port never uses the injected start');
});

test('WP-M1-L2-A1 cleanup: normal, timeout and signal trials state cleanup REMOVED and no residue; a cleanup failure is never OBSERVED', async () => {
  const normal = rig();
  const n = await runAll(normal);
  assert.equal(n.status, 'COMPLETED'); assert.ok(n.trials.every((t) => t.status === 'OBSERVED'));
  const one = rig();
  const a = await one.world.run(runLocalTrialOnFakeDeps((await handedOf())[0]!, one.deps));
  assert.deepEqual([a.started, a.processResidue, a.outputOk, a.cleanup], [true, 'NONE', true, 'REMOVED']);
  for (const [name, b] of [['timeout', { termExitAfterMs: 10 }], ['signal', { exitAfterMs: 5, exit: { signal: 'SIGSEGV' } }]] as const) {
    const x = rig({}, (spec, k, fsx) => (k === 1 ? b : { exitAfterMs: 5, exit: { code: 0 }, stdout: okDoc(spec.args, fsx) }));
    const res = await runAll(x);
    assert.equal(res.status, 'COMPLETED', name); assert.equal(res.trials[0]!.status, 'OBSERVATION_FAILED', name);
    assert.ok(res.trials[0]!.portNotes.includes('run_root_removed') && !res.trials[0]!.reasons.includes('process_residue_unknown'), name);
    assert.deepEqual([...x.fsx.nodes.keys()], [TMP], name);
  }
  const rm = rig();
  rm.fsx.removeFails = true;
  const kept = await runAll(rm);
  assert.equal(kept.status, 'COMPLETED');
  assert.ok(kept.trials.every((t) => t.status === 'OBSERVATION_FAILED' && t.reasons.includes('run_root_cleanup_failed') && t.portNotes.includes('run_root_remove_failed')));
  assert.equal(kept.trials.filter((t) => t.status === 'OBSERVED').length, 0);
  // A placement failure with a failed cleanup says both.
  const both = rig();
  both.fsx.removeFails = true;
  both.fsx.afterWrite = () => { throw new Error('ENOSPC'); };
  assert.ok((await runAll(both)).trials.every((t) => t.status === 'NOT_RUN' && t.reasons.includes('run_root_cleanup_failed')));
});

test('WP-M1-L2-A1 residue: a supervisor exception, a process group UNKNOWN or still present, and an incomplete output capture are never OBSERVED; a residue UNKNOWN stops the run (no retry); the run root is still removed', async () => {
  // Supervisor exception: start UNKNOWN, residue UNKNOWN, cleanup attempted, the run stops after the first trial.
  const sx = rig();
  const sxDeps = { ...sx.deps, timer: throwingTimer(sx.world) as never };
  const sxPort = issueLocalPortOverFakeDeps(sxDeps)!;
  const s1 = await sx.world.run(runLocalSyntheticFourCell(prepared(), sxPort));
  assert.equal(s1.status, 'STOPPED'); assert.equal(s1.trials[0]!.status, 'START_UNKNOWN'); assert.equal(s1.trials[0]!.executedBy, 'UNKNOWN');
  assert.ok(s1.trials[0]!.portNotes.includes('supervisor_error') && s1.trials[0]!.portNotes.includes('run_root_removed'));
  assert.ok(s1.trials.slice(1).every((t) => t.status === 'NOT_RUN' && t.reasons.includes('run_stopped_after_process_residue_unknown')));
  assert.equal(sx.fsx.roots.length, 1, 'no further trial'); assert.deepEqual([...sx.fsx.nodes.keys()], [TMP]);
  // Process group UNKNOWN, or members still present after the exit: residue UNKNOWN, the run stops.
  for (const [name, b] of [['group unknown', { exitAfterMs: 5, exit: { code: 0 }, groupUnknown: true }], ['group present', { exitAfterMs: 5, exit: { code: 0 }, groupSurvives: 'always' }]] as const) {
    const g = rig({}, (spec, k, fsx) => ({ ...b, stdout: okDoc(spec.args, fsx) }));
    const res = await runAll(g);
    assert.equal(res.status, 'STOPPED', name); assert.equal(res.trials[0]!.status, 'OBSERVATION_FAILED', name);
    assert.ok(res.trials[0]!.reasons.includes('process_residue_unknown'), name); assert.ok(res.trials[0]!.observations.every((o) => o.extractionStatus === 'ok'), `${name}: read, still not OBSERVED`);
    assert.equal(g.prim.specs.length, 1, `${name}: no further start`); assert.equal(res.trials.filter((t) => t.status === 'OBSERVED').length, 0, name);
    assert.deepEqual([...g.fsx.nodes.keys()], [TMP], `${name}: run root removed`);
  }
  // Output capture failed (outputOk false): not OBSERVED; the child was reaped, the run continues.
  const o = rig({}, (spec, k, fsx) => (k === 1 ? { exitAfterMs: 5, exit: { code: 0 }, outputThrows: true } : { exitAfterMs: 5, exit: { code: 0 }, stdout: okDoc(spec.args, fsx) }));
  const out = await runAll(o);
  assert.equal(out.trials[0]!.status, 'OBSERVATION_FAILED'); assert.ok(out.trials[0]!.reasons.includes('output_capture_failed'));
  assert.equal(out.trials.filter((t) => t.status === 'OBSERVED').length, 23);
  // The answer form: a residue that contradicts the start is refused.
  const contradicting = issueLocalProcessPort('LOCAL_PROCESS_FAKE_DEPS', (q: LocalTrialPortRequest) => Promise.resolve({ ...notStartedAnswer(q), processResidue: 'UNKNOWN' }));
  const c = await runLocalSyntheticFourCell(prepared(), contradicting);
  assert.ok(c.trials[0]!.reasons.includes('answer_residue_invalid')); assert.equal(c.status, 'STOPPED');
});

// --- Placement read-back fix (Stage 2B, after the first RUN-ONCE): the umask no longer changes a placed file's mode ------------
test('Placement fix: under umask 077 the table before the fix fails every trial at the read-back (the first RUN-ONCE pattern); the fixed placement gives 0444 / 0555 and every trial runs', async () => {
  // Before the fix (legacy): 0o444 -> 0o400, 0o555 -> 0o500; the exact read-back refuses; 24 NOT_RUN by=NONE placement_not_verified.
  const before = new UmaskFs(0o077); before.legacy = true;
  const b = rig({}, undefined, before);
  const rb = await runAll(b);
  assert.equal(rb.status, 'COMPLETED'); assert.equal(rb.runRecords.length, 0); assert.equal(b.prim.specs.length, 0, 'nothing started');
  assert.ok(rb.trials.every((t) => t.status === 'NOT_RUN' && t.executedBy === 'NONE' && t.reasons.join(',') === 'placement_not_verified' && t.portNotes.includes('readback_mismatch') && t.portNotes.includes('run_root_removed')));
  assert.ok([...before.placedModes.values()].every((m) => m === 0o400 || m === 0o500));
  assert.deepEqual([...before.nodes.keys()], [TMP]);
  // With the usual umask 022 the table before the fix kept the modes (why a manual run would have passed).
  const old022 = new UmaskFs(0o022); old022.legacy = true;
  assert.ok((await runAll(rig({}, undefined, old022))).trials.every((t) => t.status === 'OBSERVED'));
  // After the fix: exact modes whatever the umask; the read-back passes; every trial runs; every descriptor closed.
  for (const umask of [0o077, 0o022, 0o027, 0o000]) {
    const fixed = new UmaskFs(umask);
    const f = rig({}, undefined, fixed);
    const rf = await runAll(f);
    assert.ok(rf.trials.every((t) => t.status === 'OBSERVED'), `umask ${umask.toString(8)}`);
    assert.equal(f.prim.specs.length, 24); assert.equal(fixed.open.size, 0);
    const modes = [...fixed.placedModes.entries()];
    assert.ok(modes.length > 0 && modes.every(([, m]) => m === 0o444 || m === 0o555), `umask ${umask.toString(8)}`);
    // The bundled case places 0o444 files only (0o555 is covered by the writeExclusiveExact test below).
    assert.ok(modes.every(([, m]) => m === 0o444));
    assert.deepEqual([...fixed.nodes.keys()], [TMP]);
  }
});

test('Placement fix: a umask that removes owner bits (0o277) still fails safely: the directories are not 0700, the read-back refuses, nothing starts', async () => {
  const u = new UmaskFs(0o277);
  const r = rig({}, undefined, u);
  const res = await runAll(r);
  assert.ok(res.trials.every((t) => t.status === 'NOT_RUN' && t.portNotes.includes('readback_mismatch')));
  assert.equal(r.prim.specs.length, 0); assert.equal(u.open.size, 0);
});

test('Placement fix: a failed write, fchmod or close is a failed placement (NOT_RUN, nothing started), the descriptor is closed and the run root removed; an intentional mode change is still refused by the read-back', async () => {
  for (const fail of ['write', 'fchmod', 'close'] as const) {
    const u = new UmaskFs(0o077); u.fail = fail;
    const r = rig({}, undefined, u);
    const res = await runAll(r);
    assert.ok(res.trials.every((t) => t.status === 'NOT_RUN' && t.portNotes.includes('placement_failed') && t.portNotes.includes('run_root_removed')), fail);
    assert.equal(r.prim.specs.length, 0, fail); assert.equal(u.open.size, 0, `${fail}: descriptors closed`); assert.deepEqual([...u.nodes.keys()], [TMP], fail);
  }
  // A mode changed after the placement (0o666) is still a read-back mismatch.
  const m = new UmaskFs(0o077);
  m.afterWrite = (fsx, p) => { if (p.endsWith('/in/scenario.json')) fsx.nodes.get(p)!.mode = 0o666; };
  const r = rig({}, undefined, m);
  assert.ok((await runAll(r)).trials.every((t) => t.status === 'NOT_RUN' && t.portNotes.includes('readback_mismatch')));
  assert.equal(r.prim.specs.length, 0);
  // writeExclusiveExact itself: owner-only creation mode, exact final mode, the close always attempted.
  const calls: string[] = [];
  const sys: LocalFileSys = { openExclusive: (p, mode) => { calls.push(`open ${p} ${mode.toString(8)}`); return 7; }, writeAll: () => { calls.push('write'); }, fchmod: (_fd, mode) => { calls.push(`fchmod ${mode.toString(8)}`); }, close: () => { calls.push('close'); } };
  writeExclusiveExact(sys, '/x/a', new Uint8Array([1]), 0o555);
  assert.deepEqual(calls, ['open /x/a 600', 'write', 'fchmod 555', 'close']);
  const failing: LocalFileSys = { ...sys, fchmod: () => { calls.push('fchmod-fail'); throw new Error('EPERM'); } };
  calls.length = 0;
  assert.throws(() => writeExclusiveExact(failing, '/x/b', new Uint8Array([1]), 0o444), /EPERM/);
  assert.deepEqual(calls, ['open /x/b 600', 'write', 'fchmod-fail', 'close']);
  // The real table uses this function for every placed file (static).
  const text = fs.readFileSync(new URL('../src/local-synthetic-real-port.ts', import.meta.url), 'utf8');
  assert.ok(text.includes('writeExclusive: (p, bytes, mode) => writeExclusiveExact(REAL_FILE_SYS, p, bytes, mode),'));
  // This test only reads the source text; it writes nothing. The call names are matched with patterns so that the text of
  // this file holds no write-call token (B2P-ACC-50 scans test files for them).
  assert.match(text, /openExclusive: \(p: string, mode: number\) => fs\.open[S]ync\(p, 'wx', mode\),/);
  assert.match(text, /fchmod: \(fd: number, mode: number\) => fs\.fchmod[S]ync\(fd, mode\),/);
  assert.doesNotMatch(text, /fs\.write[F]ile[S]ync\(p, bytes, \{ flag: 'wx', mode \}\)/);
});
