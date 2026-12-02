// WP-M1-L2 Stage 2A: the connected local process flow (local-flow.ts runLocalRealFlow, cli.ts local-run, bundle.ts local
// process bundles) over FAKE dependencies only: an in-memory file system, the fake process primitive and the virtual clock
// of the runner-controller test support. Nothing is placed or started on the real OS; the real port stays refused
// (LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED and LOCAL_RUN_ROOT_REAL_START_AUTHORIZED are false). Only the Evidence Bundle
// of the fake-dependency run is written, under a fresh temporary directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LOCAL_REQUIRED_NODE_VERSION, LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED, type LocalExecutionPort } from '../../runner-controller/src/local-synthetic-execution.ts';
import { issueLocalPortOverFakeDeps, type LocalFsOps, type LocalPortDeps, type LocalStat } from '../../runner-controller/src/local-synthetic-real-port.ts';
import { LOCAL_RUN_ROOT_REAL_START_AUTHORIZED, isLocalRunRoot } from '../../runner-controller/src/os-process-binding.ts';
import type { ProcessRunSpec } from '../../runner-controller/src/process-transport.ts';
import { FakeAsyncPrimitive, VirtualWorld, type FakeProcBehaviour } from '../../runner-controller/test/support/async-fakes.ts';
import { BundleError, MANIFEST_FILE, readBundle } from '../src/bundle.ts';
import { CaseFlowReadError } from '../src/case-flow.ts';
import { evidenceOriginOf, mainAsync } from '../src/cli.ts';
import { readCaseFlowSources } from '../src/case-flow.ts';
import { localRunWithIssuer } from '../src/cli.ts';
import { EXIT, LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL, LOCAL_PROCESS_FAKE_DEPS_NOTICES, LOCAL_PROCESS_FLOW_LABEL, LOCAL_REAL_NOTICES, LOCAL_SYNTHETIC_FLOW_LABEL, LOCAL_SYNTHETIC_ORIGIN } from '../src/labels.ts';
import { runLocalFlowWithIssuedPort, runLocalSyntheticFlow, writeLocalSyntheticBundle } from '../src/local-flow.ts';
import { issueLocalRealPort } from '../../runner-controller/src/local-synthetic-real-port.ts';
import { localRealRunEntryRules } from '../src/local-real-run.ts';
import { cli, cliAsync, readJson, tempDir, writeJson } from './support.ts';

const TMP = '/virtual/tmp';
const NODE = '/opt/node-22.18.0/bin/node';
const REPO = path.resolve(new URL('../../..', import.meta.url).pathname);

// --- an in-memory file system and the fake process (test data only) -----------------------------------------------------
type Node = { kind: 'file' | 'directory' | 'symlink'; mode: number; bytes?: Uint8Array };
class MemFs implements LocalFsOps {
  readonly nodes = new Map<string, Node>([[TMP, { kind: 'directory', mode: 0o700 }]]);
  #n = 0;
  failWrites = 0;
  // Placement diagnostics: files written with a reduced mode (as under umask 077 before the fix); the run root's mode.
  reducedMode = false;
  rootMode = 0o700;
  realpath(p: string): string { if (!this.nodes.has(p)) throw new Error('ENOENT'); return p; }
  mkdtemp(prefix: string): string { this.#n += 1; const p = `${prefix}Run${String(this.#n).padStart(4, '0')}x`; this.nodes.set(p, { kind: 'directory', mode: this.rootMode }); return p; }
  createDirectory(p: string): void { if (this.nodes.has(p)) throw new Error('EEXIST'); this.nodes.set(p, { kind: 'directory', mode: 0o700 }); }
  writeExclusive(p: string, bytes: Uint8Array, mode: number): void {
    if (this.failWrites > 0) { this.failWrites -= 1; throw new Error('ENOSPC'); }
    if (this.nodes.has(p)) throw new Error('EEXIST');
    this.nodes.set(p, { kind: 'file', mode: this.reducedMode ? mode & ~0o077 : mode, bytes: new Uint8Array(bytes) });
  }
  lstat(p: string): LocalStat { const n = this.nodes.get(p); if (n === undefined) throw new Error('ENOENT'); return { kind: n.kind, mode: n.mode, size: n.bytes?.length ?? 0 }; }
  readdir(p: string): readonly string[] { return [...this.nodes.keys()].filter((k) => path.dirname(k) === p && k !== p).map((k) => path.basename(k)).sort(); }
  readFile(p: string): Uint8Array { const n = this.nodes.get(p); if (n?.kind !== 'file') throw new Error('EISDIR'); return new Uint8Array(n.bytes!); }
  removeTree(p: string): void { for (const k of [...this.nodes.keys()]) if (k === p || k.startsWith(`${p}/`)) this.nodes.delete(k); }
}
// The document a run of the cell prints: the cell is known from the placed dependency (before 1.0.0 / after).
const docOf = (args: readonly string[], fsx: MemFs) => {
  const root = path.dirname(path.dirname(args[1]!));
  const pkg = new TextDecoder().decode(fsx.nodes.get(`${root}/node_modules/candy-counter/package.json`)?.bytes ?? new Uint8Array());
  const after = !pkg.includes('"1.0.0"');
  return `${JSON.stringify({ 'obs-threw': after, 'obs-count': after ? 2 : 3, 'obs-status': after ? 'error' : 'ok' })}\n`;
};
function rig(behaviour?: (spec: ProcessRunSpec, n: number, fsx: MemFs) => FakeProcBehaviour | undefined) {
  const world = new VirtualWorld();
  const fsx = new MemFs();
  const prim = new FakeAsyncPrimitive(world);
  prim.behaviour = (spec, n) => behaviour?.(spec, n, fsx) ?? { exitAfterMs: 5, exit: { code: 0 }, stdout: docOf(spec.args, fsx) };
  const deps: LocalPortDeps = { fs: fsx, tmpdir: TMP, runtime: { nodeBinary: NODE, version: LOCAL_REQUIRED_NODE_VERSION }, primitiveFor: (root, tmp) => (isLocalRunRoot(root, tmp) ? prim : undefined), timer: world };
  const port = issueLocalPortOverFakeDeps(deps) as LocalExecutionPort;
  assert.ok(port !== undefined);
  return { world, fsx, prim, port };
}
// SHA-256 of every file of the bundled case package and the static policy (the inputs of the flow).
const inputTree = () => {
  const out: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(`${path.relative(REPO, p)} ${createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`); } };
  for (const d of ['packages/synthetic-cli/fixtures', 'packages/candidate-generator/fixtures']) walk(path.join(REPO, d));
  return out.join('\n');
};
// The local-run path over a fake-dependency issuer (Stage 2B prep: localRunWithIssuer; nothing real is issued).
type Io2 = { out: (l: string) => void; err: (l: string) => void };
const fakeRun = (args: readonly string[], io: Io2, port: LocalExecutionPort, load?: () => ReturnType<typeof readCaseFlowSources>) =>
  localRunWithIssuer(args, io, () => ({ ok: true as const, port }), 'LOCAL_PROCESS_FAKE_DEPS', load);
const runCli = (r: ReturnType<typeof rig>, out: string) => r.world.run(captured((io) => fakeRun(['--case', 'candy-counter', '--out', out], io, r.port)));
async function captured(fn: (io: { out: (l: string) => void; err: (l: string) => void }) => Promise<number>) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await fn({ out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('WP-M1-L2 Stage 2A permission: both execution permissions are false; the real flow and local-run are refused before anything is read, placed, started or written', async (t) => {
  // Stage 2B prep: the permission values are pinned by the policy check, not here; the refusal names the missing ones and
  // always the test runner.
  const missing = [...(LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED ? [] : ['local_real_execution_not_authorized']), ...(LOCAL_RUN_ROOT_REAL_START_AUTHORIZED ? [] : ['local_run_root_real_start_not_authorized'])];
  // Stage 2A-A1: the sources are a loader; a refusal never calls it. Stage 2B prep (changed expectation): the issuer is a
  // parameter; the real issuer refuses here (permissions false and the test runner), so the flow is refused.
  let loads = 0;
  const r = await runLocalFlowWithIssuedPort(() => issueLocalRealPort('LOCAL'), () => { loads += 1; throw new Error('sources read'); });
  assert.equal(loads, 0, 'no case package or generator source is read');
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.stage === 'local_real_port');
  assert.deepEqual(!r.ok && r.errors.map((e) => e.code), [...missing, 'test_runner_detected']);
  const dir = tempDir(t);
  const out = path.join(dir, 'evidence');
  const c = await cliAsync(['local-run', '--case', 'candy-counter', '--out', out]);
  assert.equal(c.code, EXIT.REJECTED); assert.match(c.err, /REFUSED: local_real_entry_required/); assert.match(c.err, /nothing was read, placed, started or written/); assert.equal(c.out, '');
  assert.deepEqual(fs.readdirSync(dir), []);
  // An issued port of another kind than declared is refused before any source is read.
  const fakeKind = await captured((io) => localRunWithIssuer(['--case', 'candy-counter', '--out', out], io, () => ({ ok: true as const, port: { kind: 'REAL_LOCAL', run: () => Promise.resolve(undefined) } as never }), 'LOCAL_PROCESS_FAKE_DEPS', () => { throw new Error('read'); }));
  assert.equal(fakeKind.code, EXIT.REJECTED); assert.match(fakeKind.err, /issued_port_kind_mismatch/); assert.deepEqual(fs.readdirSync(dir), []);
});

test('WP-M1-L2 Stage 2A fake E2E: Case Intake -> Phantom Engine -> Four-Cell Plan -> local port (fake deps, 24 trials) -> RunRecords -> Verifier UNVERIFIED + local comparison -> Evidence Bundle, reloaded and re-verified; the case package unchanged', async (t) => {
  const before = inputTree();
  const r = rig();
  const out = path.join(tempDir(t), 'evidence');
  const c = await runCli(r, out);
  assert.equal(c.code, EXIT.UNVERIFIED, c.err);
  assert.equal(r.prim.specs.length, 24); assert.deepEqual([...r.fsx.nodes.keys()], [TMP], 'every run root removed');
  const loaded = readBundle(out);
  const m = loaded.manifest;
  const le = m.localExecution as Record<string, any>;
  assert.equal(loaded.outcome.overallVerdict, 'UNVERIFIED'); assert.equal(m.overallVerdict, 'UNVERIFIED'); assert.equal(m.label, 'SYNTHETIC'); assert.equal(m.evidenceClass, 'synthetic');
  assert.equal(m.executionLabel, LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL); assert.deepEqual(m.notices, [...LOCAL_PROCESS_FAKE_DEPS_NOTICES]);
  assert.deepEqual([le.port, le.realExecution, le.runStatus, le.isolation, le.network, le.outputCapture, le.toctou, le.provenanceAssurance, le.engagement, le.verifierVerdict, le.localComparisonIsVerdict],
    ['LOCAL_PROCESS_FAKE_DEPS', 'NOT_RUN', 'COMPLETED', 'NONE_NOT_ISOLATED', 'NOT_REQUIRED_NOT_BLOCKED', 'UTF8_DECODED_TEXT', 'NOT_PROVEN', 'claim', 'absent', 'UNVERIFIED', false]);
  assert.deepEqual(le.counts, { total: 24, observed: 24, observationFailed: 0 });
  assert.ok(le.trials.every((x: any) => x.executedBy === 'FAKE_DEPS' && x.status === 'OBSERVED'));
  // The Verifier's verdict and the local comparison are separate: UNVERIFIED vs LOCAL_MATCH, never PASS / FAIL.
  assert.equal(le.localComparison.notAVerifierVerdict, true);
  for (const s of le.localComparison.scenarios) assert.deepEqual([s.beforeR0P0, s.afterR1P1, s.changeSameInBoth], ['LOCAL_MATCH', 'LOCAL_MATCH', 'LOCAL_MATCH']);
  assert.ok(!/"(PASS|FAIL)"/.test(JSON.stringify(le)));
  assert.match(c.out, /Verifier verdict: UNVERIFIED/); assert.match(c.out, /local comparison \(not a Verifier verdict\):/); assert.match(c.out, /port: LOCAL_PROCESS_FAKE_DEPS {2}real execution: NOT_RUN/);
  assert.ok(!c.out.includes('LOCAL_PROCESS_NOT_ISOLATED'), 'a fake-dependency run is never shown as a real run');
  // The real labels exist and differ from the fake-dependency labels.
  assert.notEqual(LOCAL_PROCESS_FLOW_LABEL, LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL);
  for (const w of ['SYNTHETIC', 'LOCAL_PROCESS_NOT_ISOLATED', 'NONE_NOT_ISOLATED', 'NOT_REQUIRED_NOT_BLOCKED', 'UTF8_DECODED_TEXT', 'TOCTOU NOT_PROVEN']) assert.ok(LOCAL_PROCESS_FLOW_LABEL.includes(w), w);
  assert.ok(LOCAL_REAL_NOTICES.join(' ').includes('provenanceAssurance claim') && LOCAL_REAL_NOTICES.join(' ').includes('engagement is absent'));
  assert.equal(inputTree(), before, 'the case package and the static policy are unchanged');
});

test('WP-M1-L2 Stage 2A failures: a STOPPED run (group UNKNOWN), a partial run (a trial not started) and a refused output are never a bundle; observation failures of started trials are counted, never OBSERVED', async (t) => {
  const dir = tempDir(t);
  // STOPPED: the process group of the first trial is UNKNOWN; the run stops, nothing is written, the trials are shown.
  const g = rig((spec, n, fsx) => ({ exitAfterMs: 5, exit: { code: 0 }, stdout: docOf(spec.args, fsx), groupUnknown: n === 1 }));
  const stopped = await runCli(g, path.join(dir, 'stopped'));
  assert.equal(stopped.code, EXIT.REJECTED); assert.match(stopped.err, /REJECTED at local_execution: run_stopped_after_process_residue_unknown/);
  assert.match(stopped.err, /status: STOPPED/); assert.match(stopped.err, /no Evidence Bundle was written/);
  assert.equal(g.prim.specs.length, 1); assert.equal(fs.existsSync(path.join(dir, 'stopped')), false);
  // Partial: the first trial's placement fails (not started); the run completes but is not complete for evidence.
  const p = rig();
  p.fsx.failWrites = 1;
  const partial = await runCli(p, path.join(dir, 'partial'));
  assert.equal(partial.code, EXIT.REJECTED); assert.match(partial.err, /run_not_complete_for_evidence/); assert.equal(fs.existsSync(path.join(dir, 'partial')), false);
  // Every trial started, one with a non-zero exit: a bundle that counts the observation failure; the comparison is incomplete.
  const nz = rig((spec, n, fsx) => ({ exitAfterMs: 5, exit: { code: n === 1 ? 3 : 0 }, stdout: docOf(spec.args, fsx) }));
  const failed = await runCli(nz, path.join(dir, 'nonzero'));
  assert.equal(failed.code, EXIT.UNVERIFIED, failed.err);
  const le = readBundle(path.join(dir, 'nonzero')).manifest.localExecution as Record<string, any>;
  assert.deepEqual(le.counts, { total: 24, observed: 23, observationFailed: 1 });
  assert.ok(le.trials[0].status === 'OBSERVATION_FAILED' && le.trials[0].reasons.includes('exit_code_nonzero'));
  assert.ok(le.localComparison.scenarios.some((s: any) => s.beforeR0P0 === 'LOCAL_INCOMPLETE'));
  // The output directory exists already: refused before any trial.
  fs.mkdirSync(path.join(dir, 'exists'));
  const ex = rig();
  const refused = await runCli(ex, path.join(dir, 'exists'));
  assert.equal(refused.code, EXIT.OUTPUT_REFUSED); assert.equal(ex.prim.specs.length, 0); assert.deepEqual(fs.readdirSync(path.join(dir, 'exists')), []);
});

test('WP-M1-L2 Stage 2A provenance: a copied, relabelled or hand-built result is never written; a bundle whose local block, labels, trials, counts or comparison were changed is refused by the reader', async (t) => {
  const r = rig();
  const flow = await r.world.run(runLocalSyntheticFlow(readCaseFlowSources('candy-counter'), r.port));
  assert.ok(flow.ok);
  const dir = tempDir(t);
  // The writer: only the adapter's own result, in its own kind.
  for (const forged of [{ ...flow, local: { ...flow.local } }, { ...flow, local: { ...flow.local, port: 'REAL_LOCAL', realExecution: 'LOCAL_PROCESS_NOT_ISOLATED' } }, { ...flow, summary: { ...flow.summary, port: 'REAL_LOCAL' } }]) {
    assert.throws(() => writeLocalSyntheticBundle(path.join(dir, 'forged'), forged as never), (e: unknown) => e instanceof BundleError && e.message === 'bundle_manifest_labels_invalid');
    assert.equal(fs.existsSync(path.join(dir, 'forged')), false);
  }
  const out = path.join(dir, 'b');
  writeLocalSyntheticBundle(out, flow);
  assert.equal(readBundle(out).outcome.overallVerdict, 'UNVERIFIED');
  const m = readJson(path.join(out, MANIFEST_FILE));
  const le = m.localExecution as Record<string, any>;
  const edits: [string, (x: Record<string, any>) => void][] = [
    ['port relabelled', (x) => { x.localExecution.port = 'REAL_LOCAL'; }],
    ['real execution claimed', (x) => { x.localExecution.realExecution = 'LOCAL_PROCESS_NOT_ISOLATED'; }],
    ['label of the real port', (x) => { x.executionLabel = LOCAL_PROCESS_FLOW_LABEL; }],
    ['notices of the real port', (x) => { x.notices = [...LOCAL_REAL_NOTICES]; }],
    ['port, label, notices and real execution of the real port (trials still FAKE_DEPS)', (x) => { x.localExecution.port = 'REAL_LOCAL'; x.localExecution.realExecution = 'LOCAL_PROCESS_NOT_ISOLATED'; x.executionLabel = LOCAL_PROCESS_FLOW_LABEL; x.notices = [...LOCAL_REAL_NOTICES]; }],
    ['isolation claimed', (x) => { x.localExecution.isolation = 'ISOLATED'; }],
    ['network claimed blocked', (x) => { x.localExecution.network = 'BLOCKED'; }],
    ['raw bytes claimed', (x) => { x.localExecution.outputCapture = 'RAW_BYTES'; }],
    ['TOCTOU claimed', (x) => { x.localExecution.toctou = 'PROVEN'; }],
    ['provenance promoted', (x) => { x.localExecution.provenanceAssurance = 'runner_recorded'; }],
    ['verdict claimed', (x) => { x.localExecution.verifierVerdict = 'PASS'; }],
    ['comparison claimed a verdict', (x) => { x.localExecution.localComparisonIsVerdict = true; }],
    ['STOPPED run', (x) => { x.localExecution.runStatus = 'STOPPED'; }],
    ['trial status', (x) => { x.localExecution.trials[0].status = 'OBSERVATION_FAILED'; }],
    ['trial not run', (x) => { x.localExecution.trials[0].status = 'NOT_RUN'; }],
    ['trial start unknown', (x) => { x.localExecution.trials[0].executedBy = 'UNKNOWN'; }],
    ['trial dropped', (x) => { x.localExecution.trials.pop(); }],
    ['trial reordered', (x) => { x.localExecution.trials.reverse(); }],
    ['counts', (x) => { x.localExecution.counts.observed = 23; }],
    ['comparison', (x) => { x.localExecution.localComparison.scenarios[0].beforeR0P0 = 'LOCAL_DIFFER'; }],
    ['comparison values', (x) => { x.localExecution.localComparison.scenarios[0].cells.R0.values['obs-count'] = 9; }],
    ['extra key', (x) => { x.localExecution.residue = 'NONE'; }],
    ['block removed', (x) => { delete x.localExecution; }],
    ['origin removed', (x) => { delete x.origin; }],
  ];
  for (const [name, edit] of edits) {
    const copy = structuredClone(m) as Record<string, any>;
    edit(copy);
    writeJson(path.join(out, MANIFEST_FILE), copy);
    assert.throws(() => readBundle(out), (e: unknown) => e instanceof BundleError && /^bundle_manifest_(labels_invalid|report_mismatch)$/.test(e.message), name);
  }
  writeJson(path.join(out, MANIFEST_FILE), m);
  assert.equal(readBundle(out).outcome.overallVerdict, 'UNVERIFIED');
  void le;
});

// --- WP-M1-L2 Stage 2A-A1: no source read before the permission; no unhandled error in the asynchronous CLI ------------
test('WP-M1-L2 Stage 2A-A1 P1: the flow asks the issuer before any source is read; the bundled-case loader is the one reader; a refusal reads nothing', async () => {
  const text = fs.readFileSync(new URL('../src/local-flow.ts', import.meta.url), 'utf8');
  const fn = text.slice(text.indexOf('export async function runLocalFlowWithIssuedPort('), text.indexOf('export const loadBundledCase'));
  assert.ok(fn.indexOf('const issued = issue();') > 0 && fn.indexOf("if (!issued.ok) return fail('local_real_port', issued.rules);") < fn.indexOf('loadSources()'));
  // readCaseFlowSources is called at exactly one place: the loader (called only after a port was issued).
  assert.equal([...text.matchAll(/readCaseFlowSources\(/g)].length, 1);
  assert.ok(text.includes("export const loadBundledCase = (): CaseFlowSources => readCaseFlowSources('candy-counter');"));
  let loads = 0;
  for (let i = 0; i < 3; i += 1) {
    const r = await runLocalFlowWithIssuedPort(() => issueLocalRealPort('LOCAL'), () => { loads += 1; return readCaseFlowSources('candy-counter'); });
    assert.ok(!r.ok && r.stage === 'local_real_port');
    const f = await runLocalFlowWithIssuedPort(() => ({ ok: false, rules: ['refused_by_test'] }), () => { loads += 1; return readCaseFlowSources('candy-counter'); });
    assert.ok(!f.ok && f.errors[0]!.code === 'refused_by_test');
  }
  assert.equal(loads, 0);
});

test('WP-M1-L2 Stage 2A-A1 P2: known errors of the asynchronous local-run are REJECTED, unknown errors INTERNAL_ERROR (never 0) with a diagnostic; the residue is never denied once the flow was asked; nothing is retried', async (t) => {
  const dir = tempDir(t);
  // A known read error of the case package (after the flow was asked): REJECTED; the fake port started nothing real.
  const k = rig();
  const known = await k.world.run(captured((io) => fakeRun(['--case', 'candy-counter', '--out', path.join(dir, 'k')], io, k.port, () => { throw new CaseFlowReadError('case_package_unreadable'); })));
  assert.equal(known.code, EXIT.REJECTED); assert.match(known.err, /REJECTED at read: case_package_unreadable/); assert.match(known.err, /process residue: NONE_REAL/);
  assert.equal(k.prim.specs.length, 0); assert.equal(fs.existsSync(path.join(dir, 'k')), false);
  // An unknown error: INTERNAL_ERROR with its class and message, never 0, no stack.
  const u = rig();
  const unknown = await u.world.run(captured((io) => fakeRun(['--case', 'candy-counter', '--out', path.join(dir, 'u')], io, u.port, () => { throw new TypeError('loader exploded\n  at secret/path.ts:1:1'); })));
  assert.equal(unknown.code, EXIT.INTERNAL_ERROR); assert.notEqual(EXIT.INTERNAL_ERROR, 0);
  assert.match(unknown.err, /INTERNAL ERROR at FLOW_STARTED: TypeError: loader exploded at secret\/path\.ts:1:1/);
  assert.equal(unknown.err.split('\n').filter((l) => l.startsWith('INTERNAL ERROR')).length, 1);
  // An error after the 24 trials (the output stream fails): INTERNAL_ERROR at FLOW_RETURNED; each trial was started once.
  const a = rig();
  let outs = 0;
  const err: string[] = [];
  const after = await a.world.run(fakeRun(['--case', 'candy-counter', '--out', path.join(dir, 'a')], { out: () => { outs += 1; throw new Error('stdout closed'); }, err: (l: string) => err.push(l) }, a.port));
  assert.equal(after, EXIT.INTERNAL_ERROR); assert.equal(outs, 1); assert.equal(a.prim.specs.length, 24, 'nothing retried');
  assert.ok(err.some((l) => l === 'INTERNAL ERROR at FLOW_RETURNED: Error: stdout closed'));
  // The real port's path (declared REAL_LOCAL): an error once the flow was asked keeps the residue UNKNOWN (never denied).
  // The issuer here throws (test data); nothing real is issued.
  const realErr: string[] = [];
  const real = await localRunWithIssuer(['--case', 'candy-counter', '--out', path.join(dir, 'r'), '--confirm', 'LOCAL_PROCESS_NOT_ISOLATED'], { out: () => undefined, err: (l) => realErr.push(l) }, () => { throw new Error('issuer exploded'); }, 'REAL_LOCAL');
  assert.equal(real, EXIT.INTERNAL_ERROR);
  assert.ok(realErr.some((l) => l.startsWith('process residue: UNKNOWN (the local run failed at FLOW_STARTED; a local trial may have started).')));
  assert.ok(realErr.includes('INTERNAL ERROR at FLOW_STARTED: Error: issuer exploded'));
  assert.equal(fs.existsSync(path.join(dir, 'r')), false);
  // The REAL_LOCAL path needs the exact confirmation; without it (or with another value) it is a usage error.
  for (const extra of [[], ['--confirm', 'yes'], ['--confirm', 'local_process_not_isolated']]) {
    let issued = 0;
    const c = await localRunWithIssuer(['--case', 'candy-counter', '--out', path.join(dir, 'c'), ...extra], { out: () => undefined, err: () => undefined }, () => { issued += 1; return { ok: false, rules: ['x'] }; }, 'REAL_LOCAL');
    assert.equal(c, EXIT.USAGE, extra.join(' ')); assert.equal(issued, 0);
  }
  // A usage error stays synchronous in shape and is not an error path.
  assert.equal(await mainAsync(['local-run', '--case', 'other'], { out: () => undefined, err: () => undefined }), EXIT.USAGE);
  // The command-line entry handles a rejection of mainAsync (INTERNAL_ERROR, never 0).
  const bin = fs.readFileSync(new URL('../src/bin.ts', import.meta.url), 'utf8');
  assert.match(bin, /\}\)\.then\(\n {2}\(code\) => \{\n {4}process\.exitCode = code;\n {2}\},\n {2}\(error: unknown\) => \{/);
  assert.ok(bin.includes('process.exitCode = EXIT.INTERNAL_ERROR;'));
});

test('WP-M1-L2 Stage 2B prep: no test reaches the real port: the real issuer refuses under the test runner whatever the permissions; the human entry runs only as the process entry; the general CLI refuses local-run', async (t) => {
  // node --test sets NODE_TEST_CONTEXT in this process: the real issuer names test_runner_detected (also with permissions true).
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined);
  const r = issueLocalRealPort('LOCAL');
  assert.ok(!r.ok && r.rules.includes('test_runner_detected'));
  // The human entry was imported by this test and did nothing: it is not the process entry.
  assert.deepEqual(localRealRunEntryRules(process.argv[1], path.join(REPO, 'packages/synthetic-cli/src/local-real-run.ts')), ['local_real_run_not_the_process_entry']);
  assert.deepEqual(localRealRunEntryRules(undefined, '/x/local-real-run.ts'), ['local_real_run_not_the_process_entry']);
  assert.deepEqual(localRealRunEntryRules('/x/local-real-run.ts', '/x/local-real-run.ts'), []);
  assert.deepEqual(localRealRunEntryRules('/x/other.ts', '/x/local-real-run.ts'), ['local_real_run_not_the_process_entry']);
  const entry = fs.readFileSync(path.join(REPO, 'packages/synthetic-cli/src/local-real-run.ts'), 'utf8');
  assert.ok(entry.includes('if (localRealRunEntryRules(process.argv[1], self).length === 0) {'));
  assert.equal([...entry.matchAll(/issueLocalRealPort\('LOCAL'\)/g)].length, 1);
  assert.ok(entry.indexOf("localRunWithIssuer(argv, io, () => issueLocalRealPort('LOCAL'), 'REAL_LOCAL')") > entry.indexOf('async function runAsHumanEntry'));
  // The general CLI never runs the flow: local-run is refused after its argument and output checks.
  const dir = tempDir(t);
  for (const argv of [['local-run', '--case', 'candy-counter', '--out', path.join(dir, 'x')], ['local-run', '--case', 'candy-counter', '--out', path.join(dir, 'x'), '--confirm', 'LOCAL_PROCESS_NOT_ISOLATED']]) {
    const c = await cliAsync(argv);
    assert.ok(c.code === EXIT.REJECTED || c.code === EXIT.USAGE, argv.join(' '));
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  // The human entry's own path (localRunWithIssuer with the real issuer and the confirmation): refused under the test
  // runner before anything is read, placed, started or written.
  let realOut = '';
  const realErr: string[] = [];
  const viaReal = await localRunWithIssuer(['--case', 'candy-counter', '--out', path.join(dir, 'real'), '--confirm', 'LOCAL_PROCESS_NOT_ISOLATED'], { out: (l) => { realOut += l; }, err: (l) => realErr.push(l) }, () => issueLocalRealPort('LOCAL'), 'REAL_LOCAL');
  assert.equal(viaReal, EXIT.REJECTED); assert.equal(realOut, '');
  assert.ok(realErr[0]!.startsWith('REFUSED: ') && realErr[0]!.endsWith('test_runner_detected'), String(realErr[0]));
  assert.equal(realErr[1], 'nothing was read, placed, started or written; the real execution is NOT_RUN.');
  assert.deepEqual(fs.readdirSync(dir), []);
  // npm test runs only test files; the entry is not a test file and no script names it.
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  assert.ok(!Object.values(pkg.scripts).some((v) => v.includes('local-real-run')));
});

test('Stage 2B final fix: the inputs are compared after the trials and before the Evidence Bundle is written; a change refuses the bundle (nothing written, nothing retried); unchanged inputs keep the normal path; UNVERIFIED stays', async (t) => {
  const dir = tempDir(t);
  const lines: string[] = [];
  const io = { out: (l: string) => lines.push(`out ${l}`), err: (l: string) => lines.push(`err ${l}`) };
  // Unchanged: the comparison is reported before the bundle is written; the bundle re-verifies UNVERIFIED.
  const ok = rig();
  const okCode = await ok.world.run(fakeRun(['--case', 'candy-counter', '--out', path.join(dir, 'ok')], io, ok.port));
  assert.equal(okCode, EXIT.UNVERIFIED);
  const cmp = lines.findIndex((l) => /^err inputs sha256 .* unchanged yes$/.test(l));
  const written = lines.findIndex((l) => l.startsWith('out written to '));
  assert.ok(cmp >= 0 && written > cmp, 'compared before writing');
  assert.equal(lines.filter((l) => l.includes('inputs sha256')).length, 1);
  assert.equal(readBundle(path.join(dir, 'ok')).outcome.overallVerdict, 'UNVERIFIED');
  // Changed between the load and the end of the trials (a later load returns another case package byte): REJECTED, no bundle.
  let loads = 0;
  const changing = () => {
    loads += 1;
    const s = readCaseFlowSources('candy-counter');
    if (loads === 1) return s;
    const pkg = new Uint8Array(s.casePackage);
    pkg[pkg.length - 1] = pkg[pkg.length - 1]! ^ 1;
    return { ...s, casePackage: pkg };
  };
  const ch = rig();
  const err: string[] = [];
  const code = await ch.world.run(fakeRun(['--case', 'candy-counter', '--out', path.join(dir, 'changed')], { out: () => undefined, err: (l) => err.push(l) }, ch.port, changing));
  assert.equal(code, EXIT.REJECTED);
  assert.ok(err.some((l) => / unchanged NO$/.test(l))); assert.ok(err.includes('REJECTED at evidence: inputs_changed_during_run'));
  assert.ok(err.includes('no Evidence Bundle was written; the trials that ran are not retried.'));
  assert.equal(fs.existsSync(path.join(dir, 'changed')), false);
  assert.equal(ch.prim.specs.length, 24, 'each trial started once, none retried'); assert.equal(loads, 2);
  // A run that ends without a bundle (STOPPED) is still compared and reported, once.
  const st = rig((spec, n, fsx) => ({ exitAfterMs: 5, exit: { code: 0 }, stdout: docOf(spec.args, fsx), groupUnknown: n === 1 }));
  const stErr: string[] = [];
  assert.equal(await st.world.run(fakeRun(['--case', 'candy-counter', '--out', path.join(dir, 'stopped')], { out: () => undefined, err: (l) => stErr.push(l) }, st.port)), EXIT.REJECTED);
  assert.equal(stErr.filter((l) => / unchanged yes$/.test(l)).length, 1);
  assert.equal(fs.existsSync(path.join(dir, 'stopped')), false);
});

test('Placement diagnostics: the run log names the port notes of a trial that did not start (readback_mismatch, placement_failed, run_root_invalid); the reasons are unchanged', async (t) => {
  const dir = tempDir(t);
  for (const [name, setup, note] of [
    ['readback', (f: MemFs) => { f.reducedMode = true; }, 'readback_mismatch'],
    ['placement', (f: MemFs) => { f.failWrites = 1_000_000; }, 'placement_failed'],
    ['rootmode', (f: MemFs) => { f.rootMode = 0o755; }, 'run_root_invalid'],
  ] as const) {
    const r = rig();
    setup(r.fsx);
    const err: string[] = [];
    const code = await r.world.run(fakeRun(['--case', 'candy-counter', '--out', path.join(dir, name)], { out: () => undefined, err: (l) => err.push(l) }, r.port));
    assert.equal(code, EXIT.REJECTED, name);
    const line = err.find((l) => / NOT_RUN by=NONE placement_not_verified /.test(l));
    assert.ok(line !== undefined && line.includes(`notes=${note}`), `${name}: ${line}`);
    assert.ok(line!.includes('run_root_removed'), name);
    assert.equal(r.prim.specs.length, 0, `${name}: nothing started`); assert.equal(fs.existsSync(path.join(dir, name)), false);
  }
});

// Product Completion WP-1: verify shows what a local bundle records (origin, counts, comparison, isolation, provenance,
// limitations) instead of the fixture texts. The REAL_LOCAL bundle here is TEST-ONLY SYNTHETIC DATA: the fake-dependency
// bundle of this file relabelled as the real port in a temporary directory (nothing ran). It shows that the reader accepts a
// consistently relabelled manifest, which is why the display says the bundle is a record and not a proof.
const FIXTURE_ONLY_TEXTS = ['No application, Runner, process or VM ran', 'from the bundled fixture', 'bundled fixture values only', 'no process, no VM, no network', 'hand-written static fixture', 'PHANTOM REPRO synthetic verification demo'];
const RECORD_NOT_PROOF = 'Record, not proof: the bundle holds what its producer recorded. It is not an independent proof that any process ran or of what it did.';
function relabelAsRealLocal(from: string, to: string): void {
  fs.mkdirSync(to, { mode: 0o700 });
  for (const f of fs.readdirSync(from)) fs.copyFileSync(path.join(from, f), path.join(to, f));
  const m = readJson(path.join(to, MANIFEST_FILE)) as Record<string, any>;
  m.executionLabel = LOCAL_PROCESS_FLOW_LABEL; m.notices = [...LOCAL_REAL_NOTICES];
  m.localExecution.port = 'REAL_LOCAL'; m.localExecution.realExecution = 'LOCAL_PROCESS_NOT_ISOLATED';
  for (const t of m.localExecution.trials) t.executedBy = 'LOCAL_PROCESS';
  writeJson(path.join(to, MANIFEST_FILE), m);
}
test('WP-1 local display: LOCAL_PROCESS_FAKE_DEPS and (test-only) REAL_LOCAL bundles show their verified origin, counts, comparison, isolation and provenance; never the fixture texts; LOCAL_MATCH is never a PASS; UNVERIFIED stays', async (t) => {
  const dir = tempDir(t);
  const r = rig();
  const fake = path.join(dir, 'fake');
  assert.equal((await runCli(r, fake)).code, EXIT.UNVERIFIED);
  const real = path.join(dir, 'real-local-test-only');
  relabelAsRealLocal(fake, real);
  assert.equal(readBundle(real).outcome.overallVerdict, 'UNVERIFIED', 'the reader accepts the consistently relabelled test bundle');
  for (const [dirOf, origin, label, notices, realExecution] of [[fake, 'LOCAL_PROCESS_FAKE_DEPS', LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL, LOCAL_PROCESS_FAKE_DEPS_NOTICES, 'NOT_RUN'], [real, 'REAL_LOCAL', LOCAL_PROCESS_FLOW_LABEL, LOCAL_REAL_NOTICES, 'LOCAL_PROCESS_NOT_ISOLATED']] as const) {
    assert.equal(evidenceOriginOf(readBundle(dirOf).manifest), origin);
    const v = cli(['verify', '--bundle', dirOf]);
    assert.equal(v.code, EXIT.UNVERIFIED, origin); assert.equal(v.err, '');
    const lines = v.out.split('\n');
    assert.equal(lines[0], 'PHANTOM REPRO Evidence Bundle verification');
    assert.equal(lines[1], `  ${label}`);
    assert.match(lines[2]!, new RegExp(`^  evidence origin: ${origin} \\(`));
    assert.equal(lines[3], '  evidenceClass=synthetic  independence=self_run_private  provenanceAssurance=claim  engagement=absent');
    assert.match(lines[4]!, /^ {2}Task B Runner: NOT_INTEGRATED \(the RunRecords came from the local process port of the synthetic CLI/);
    assert.ok(v.out.includes('trials recorded: 24 (observed 24, observation failed 0; by status: OBSERVED 24); a stopped, refused or partial run is never written as a bundle'), origin);
    assert.ok(v.out.includes(`real execution: ${realExecution}  isolation: NONE_NOT_ISOLATED  network: NOT_REQUIRED_NOT_BLOCKED  output: UTF8_DECODED_TEXT  TOCTOU: NOT_PROVEN`), origin);
    assert.ok(v.out.includes('provenanceAssurance: claim  engagement: absent'));
    assert.ok(v.out.includes('overall verdict: UNVERIFIED (SYNTHETIC, NOT REAL_OS VERIFIED)'));
    for (const a of ['A1', 'A2', 'A3', 'A4']) assert.ok(v.out.includes(`  ${a} UNVERIFIED`), a);
    assert.ok(v.out.includes('local comparison (not a Verifier verdict; LOCAL_MATCH is not a PASS):'));
    assert.equal(lines.filter((l) => /^ {2}scenario-[a-z-]+: R0\/P0 LOCAL_MATCH {2}R1\/P1 LOCAL_MATCH {2}change LOCAL_MATCH$/.test(l)).length, 2);
    assert.ok(!/verdict: PASS|^ {2}A\d PASS/m.test(v.out), 'no PASS verdict');
    for (const f of FIXTURE_ONLY_TEXTS) assert.ok(!v.out.includes(f), `${origin}: ${f}`);
    const tail = lines.slice(lines.indexOf('notices:') + 1);
    assert.deepEqual(tail, [...notices, RECORD_NOT_PROOF].map((n) => `  - ${n}`));
  }
  const realOut = cli(['verify', '--bundle', real]).out;
  assert.match(realOut, /evidence origin: REAL_LOCAL \(the bundle records trials run as local child processes of the user's own account; NOT isolated\)/);
  assert.match(realOut, /RunRecords verified: 24 \(claim level, recorded by the local run; not independently verified\)/);
  assert.match(cli(['verify', '--bundle', fake]).out, /nothing was placed or started, real execution NOT_RUN/);
  // An unknown origin or port, or a label of the other port, is refused (exit 3, no verdict); so is a tampered byte.
  const variants: [string, (m: Record<string, any>) => void][] = [
    ['unknown origin', (m) => { m.origin = 'remote_runner'; }],
    ['unknown port', (m) => { m.localExecution.port = 'REMOTE'; }],
    ['label of the other port', (m) => { m.executionLabel = LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL; }],
    ['origin removed', (m) => { delete m.origin; }],
    ['comparison relabelled as a verdict', (m) => { m.localExecution.localComparison.scenarios[0].beforeR0P0 = 'PASS'; }],
    ['counts raised', (m) => { m.localExecution.counts.observed = 25; }],
  ];
  for (const [name, edit] of variants) {
    const d = path.join(dir, name.replace(/ /g, '-'));
    fs.mkdirSync(d, { mode: 0o700 });
    for (const f of fs.readdirSync(real)) fs.copyFileSync(path.join(real, f), path.join(d, f));
    const m = readJson(path.join(d, MANIFEST_FILE)) as Record<string, any>;
    edit(m); writeJson(path.join(d, MANIFEST_FILE), m);
    const v = cli(['verify', '--bundle', d]);
    assert.equal(v.code, EXIT.REJECTED, name); assert.match(v.err, /no verdict was produced/, name); assert.ok(!/overall verdict/.test(v.out), name);
  }
  fs.appendFileSync(path.join(real, 'verification-input.json'), ' ');
  const tampered = cli(['verify', '--bundle', real]);
  assert.equal(tampered.code, EXIT.REJECTED); assert.match(tampered.err, /bundle_file_sha256_mismatch/);
});
test('WP-1 origin classification: closed rules; anything unrecognised is refused with bundle_origin_unrecognised', () => {
  const local = (port: string, label: string) => ({ origin: LOCAL_SYNTHETIC_ORIGIN, executionLabel: label, localExecution: { port } });
  assert.equal(evidenceOriginOf({}), 'FIXTURE');
  assert.equal(evidenceOriginOf({ origin: LOCAL_SYNTHETIC_ORIGIN, executionLabel: LOCAL_SYNTHETIC_FLOW_LABEL }), 'LOCAL_SYNTHETIC_FAKE');
  assert.equal(evidenceOriginOf(local('REAL_LOCAL', LOCAL_PROCESS_FLOW_LABEL)), 'REAL_LOCAL');
  assert.equal(evidenceOriginOf(local('LOCAL_PROCESS_FAKE_DEPS', LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL)), 'LOCAL_PROCESS_FAKE_DEPS');
  for (const m of [{ localExecution: {} }, { origin: 'x' }, { origin: LOCAL_SYNTHETIC_ORIGIN }, { origin: LOCAL_SYNTHETIC_ORIGIN, executionLabel: LOCAL_PROCESS_FLOW_LABEL },
    local('REAL_LOCAL', LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL), local('LOCAL_PROCESS_FAKE_DEPS', LOCAL_PROCESS_FLOW_LABEL), local('FAKE', LOCAL_SYNTHETIC_FLOW_LABEL),
    { origin: LOCAL_SYNTHETIC_ORIGIN, executionLabel: LOCAL_PROCESS_FLOW_LABEL, localExecution: null }, { origin: LOCAL_SYNTHETIC_ORIGIN, executionLabel: LOCAL_PROCESS_FLOW_LABEL, localExecution: ['REAL_LOCAL'] }])
    assert.throws(() => evidenceOriginOf(m as never), (e: unknown) => e instanceof BundleError && e.message === 'bundle_origin_unrecognised', JSON.stringify(m));
});
