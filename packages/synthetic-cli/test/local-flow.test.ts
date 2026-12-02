// WP-M1-L1: the local synthetic four-cell flow (local-flow.ts): case flow -> local adapter (FAKE port only) -> Verifier
// (unchanged) -> Evidence Bundle. Every port answer is test data; nothing is started. The Verifier stays UNVERIFIED.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runGateLayer } from '../../verifier-core/src/gates/run-gates.ts';
import { issueFakeLocalExecutionPort, issueLocalProcessPort, prepareLocalSyntheticExecution, type LocalTrialPortRequest, type LocalTrialRequest } from '../../runner-controller/src/local-synthetic-execution.ts';
import { BundleError, MANIFEST_FILE, readBundle } from '../src/bundle.ts';
import { bundledRuntimeProfile, readCaseFlowSources, runCaseFlow } from '../src/case-flow.ts';
import { LOCAL_SYNTHETIC_FLOW_LABEL, LOCAL_SYNTHETIC_NOTICES, NOTICES } from '../src/labels.ts';
import { localVerificationInput, runLocalSyntheticFlow, writeLocalSyntheticBundle } from '../src/local-flow.ts';
import { readJson, tempDir, writeJson } from './support.ts';

const sources = readCaseFlowSources('candy-counter');
const enc = new TextEncoder();
const after = (c: string) => c === 'R1' || c === 'P1';
// The requests the flow will make (deterministic), to address the fake answers.
function requests(): readonly LocalTrialRequest[] {
  const f = runCaseFlow(sources, 'plan');
  assert.ok(f.ok && f.plan !== undefined && f.pair !== undefined && f.summary.plan !== undefined);
  const p = prepareLocalSyntheticExecution({ origin: 'TEST', intake: f.intake, plan: f.plan, planDigest: f.summary.plan.planDigest, candidates: { P0: f.pair.P0, P1: f.pair.P1 }, runtimeProfile: bundledRuntimeProfile(sources) });
  assert.ok(p.ok);
  return p.prepared.requests;
}
const answerOf = (r: LocalTrialRequest, edit: (r: LocalTrialRequest) => Record<string, unknown> = () => ({})) => ({
  trialId: r.trialId, requestDigest: r.requestDigest, placement: 'READBACK_VERIFIED', started: true, exit: { kind: 'exited', code: 0 }, timedOut: false,
  stdout: { bytes: enc.encode(`${JSON.stringify({ 'obs-threw': after(r.cell), 'obs-count': 3, 'obs-status': after(r.cell) ? 'error' : 'ok' })}\n`), truncated: false },
  stderr: { bytes: new Uint8Array(), truncated: false }, outputCapture: 'RAW_BYTES', notes: [], processResidue: 'NONE', outputOk: true, cleanup: 'NONE', ...edit(r),
});
const fakePort = (edit: (r: LocalTrialRequest) => Record<string, unknown> = () => ({})) => issueFakeLocalExecutionPort(new Map(requests().map((r) => [r.trialId, answerOf(r, edit)])));
const ok = async (port: unknown) => {
  const r = await runLocalSyntheticFlow(sources, port);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
  return r;
};

test('WP-M1-L1 flow: generation, 24 trials through the FAKE port, claim-level records, the Verifier verdict UNVERIFIED with its reasons, the local comparison separate', async () => {
  const r = await ok(fakePort());
  const s = r.summary;
  assert.equal(s.caseId, 'candy-counter'); assert.equal(s.label, LOCAL_SYNTHETIC_FLOW_LABEL); assert.equal(s.realExecution, 'NOT_RUN'); assert.equal(s.port, 'FAKE');
  assert.deepEqual({ ...s.trials }, { total: 24, observed: 24, observationFailed: 0, startUnknown: 0, notRun: 0 });
  assert.equal(s.verifier.overallVerdict, 'UNVERIFIED'); assert.equal(r.outcome.overallVerdict, 'UNVERIFIED');
  assert.deepEqual(s.verifier.axes.map((a) => [a.axis, a.verdict]), [['A1', 'UNVERIFIED'], ['A2', 'UNVERIFIED'], ['A3', 'UNVERIFIED'], ['A4', 'UNVERIFIED']]);
  assert.equal(r.outcome.report.evidenceClass, 'synthetic');
  // Why: no human approval of the contract for a local run (S3), and claim-level observations and no engagement (S6).
  const gates = runGateLayer(r.input) as unknown as { gates: { stage: string; findings: { reasonCode: string; affectedCells: string[] }[] }[] };
  const findings = gates.gates.flatMap((g) => g.findings.map((x) => ({ stage: g.stage, ...x })));
  assert.ok(findings.some((x) => x.stage === 'S3' && x.reasonCode === 'evidence_incomplete'));
  for (const cell of ['R0', 'R1', 'P0', 'P1'])
    assert.ok(findings.some((x) => x.stage === 'S6' && x.reasonCode === 'observation_provenance_insufficient' && x.affectedCells.includes(cell)), cell);
  assert.deepEqual(r.input.approvals, []);
  assert.ok(r.input.runRecords.every((x) => x.provenanceAssurance === 'claim' && x.evidenceClass === 'synthetic' && x.producerId === 'synthetic-local-execution'));
  assert.ok(!JSON.stringify(r.input.runRecords).includes('runner_recorded'));
  // The local comparison is its own display, not a verdict.
  assert.equal(s.comparison.notAVerifierVerdict, true);
  for (const c of s.comparison.scenarios) assert.deepEqual([c.beforeR0P0, c.afterR1P1, c.changeSameInBoth], ['LOCAL_MATCH', 'LOCAL_MATCH', 'LOCAL_MATCH']);
  assert.ok(!/"(PASS|FAIL)"/.test(JSON.stringify(s.comparison)));
});

test('WP-M1-L1 flow: the hand-written fixture never reaches the local flow; the observations are the port answers', async () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/candy-counter.fixture.json', import.meta.url), 'utf8')) as { runs: { observations: unknown[] }[]; contract: { contractId: string } };
  const r = await ok(fakePort((x) => (x.cell === 'R0' ? { stdout: { bytes: enc.encode('{"obs-threw":false,"obs-count":7,"obs-status":"ok"}\n'), truncated: false } } : {})));
  const r0 = r.input.runRecords.find((x) => x.cell === 'R0') as { observations: { observableId: string; value?: unknown }[] };
  assert.deepEqual(r0.observations.map((o) => [o.observableId, o.value]), [['obs-threw', false], ['obs-count', 7], ['obs-status', 'ok']]);
  // A local result whose record claims more than claim level (or names another producer) is refused before verification.
  const f = runCaseFlow(sources, 'plan');
  assert.ok(f.ok);
  for (const change of [{ provenanceAssurance: 'runner_recorded' }, { producerId: 'fixture-candy-counter-v1' }, { evidenceClass: 'measured' }]) {
    const promoted = { ...r.local, runRecords: r.local.runRecords.map((x, i) => (i === 0 ? { ...x, ...change } : x)) };
    const v = localVerificationInput(f, bundledRuntimeProfile(sources), promoted);
    assert.ok(!v.ok && v.errors.some((e) => e.code === 'run_record_not_local_claim'), JSON.stringify(change));
  }
  assert.ok(localVerificationInput(f, bundledRuntimeProfile(sources), r.local).ok);
  // The fixture's contract and runs are another case's; none of its values is in the local input.
  assert.notEqual((r.input.contract as { contractId: string }).contractId, fixture.contract.contractId);
  assert.ok(r.input.runRecords.every((x) => x.producerId === 'synthetic-local-execution'));
  const text = fs.readFileSync(new URL('../src/local-flow.ts', import.meta.url), 'utf8');
  assert.ok(!/fixture\.json|loadFixture|applyVariant/.test(text.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')));
});

test('WP-M1-L1 flow refusals: no port (real execution not bound), a look-alike port, a changed case package; failures stay NOT_RUN / observation failures', async () => {
  for (const port of [undefined, { kind: 'FAKE', run: () => undefined }]) {
    const r = await runLocalSyntheticFlow(sources, port);
    assert.equal(r.ok, false); assert.ok(!r.ok && r.stage === 'local_execution' && r.errors.some((e) => e.code === 'local_execution_port_not_bound'));
  }
  // A changed scenario in the bundled package: another case digest, refused before any request.
  const text = new TextDecoder().decode(sources.casePackage).replace('moon-toffee', 'moon-toffeX');
  const changed = { ...sources, casePackage: enc.encode(text) };
  const r = await runLocalSyntheticFlow(changed, fakePort());
  assert.equal(r.ok, false);
  // Every trial missing: no RunRecord, nothing to verify (NOT_RUN).
  const none = await runLocalSyntheticFlow(sources, issueFakeLocalExecutionPort(new Map()));
  assert.ok(!none.ok && none.errors.some((e) => e.code === 'no_run_record_not_run'));
  // Timeouts in one cell: the flow completes, those trials are observation failures, the verdict stays UNVERIFIED.
  const t = await ok(fakePort((x) => (x.cell === 'P1' ? { timedOut: true, exit: { kind: 'signaled', signal: 'SIGKILL' } } : {})));
  assert.equal(t.summary.trials.observationFailed, 6); assert.equal(t.summary.verifier.overallVerdict, 'UNVERIFIED');
  assert.ok(t.summary.comparison.scenarios.every((s) => s.afterR1P1 === 'LOCAL_INCOMPLETE'));
});

test('WP-M1-L1 Evidence Bundle: written once with the local origin, labels and notices; re-read and re-verified (UNVERIFIED); a local origin with other notices or a non-local record is refused', async (t) => {
  const r = await ok(fakePort());
  const dir = path.join(tempDir(t), 'local-bundle');
  writeLocalSyntheticBundle(dir, r);
  const loaded = readBundle(dir);
  assert.equal(loaded.outcome.overallVerdict, 'UNVERIFIED');
  assert.equal(loaded.manifest.origin, 'local_synthetic_execution'); assert.equal(loaded.manifest.executionLabel, LOCAL_SYNTHETIC_FLOW_LABEL);
  assert.deepEqual(loaded.manifest.notices, [...LOCAL_SYNTHETIC_NOTICES]); assert.equal(loaded.manifest.evidenceClass, 'synthetic');
  assert.throws(() => writeLocalSyntheticBundle(dir, r), /output_path_exists/);
  // The fixture notices on a local bundle are refused.
  const m = readJson(path.join(dir, MANIFEST_FILE));
  writeJson(path.join(dir, MANIFEST_FILE), { ...m, notices: [...NOTICES] });
  assert.throws(() => readBundle(dir), (e: unknown) => e instanceof BundleError && e.message === 'bundle_manifest_labels_invalid');
  writeJson(path.join(dir, MANIFEST_FILE), { ...m, origin: 'fixture' });
  assert.throws(() => readBundle(dir), (e: unknown) => e instanceof BundleError && e.message === 'bundle_manifest_labels_invalid');
  writeJson(path.join(dir, MANIFEST_FILE), m);
  assert.equal(readBundle(dir).outcome.overallVerdict, 'UNVERIFIED');
});

test('WP-M1-L2 Stage 1 flow: a local process port over fake dependencies is labelled LOCAL_PROCESS_FAKE_DEPS (real execution NOT_RUN), stays UNVERIFIED; Stage 2A: its bundle names that port; a relabelled result is never written', async (t) => {
  const handed: string[] = [];
  const port = issueLocalProcessPort('LOCAL_PROCESS_FAKE_DEPS', (r: LocalTrialPortRequest) => { handed.push(r.trialId); return Promise.resolve(answerOf(r as unknown as LocalTrialRequest, () => ({ outputCapture: 'UTF8_DECODED_TEXT', notes: ['run_root_removed'] }))); });
  const r = await ok(port);
  assert.equal(r.summary.port, 'LOCAL_PROCESS_FAKE_DEPS'); assert.equal(r.summary.realExecution, 'NOT_RUN'); assert.equal(r.summary.verifier.overallVerdict, 'UNVERIFIED');
  assert.equal(handed.length, 24); assert.equal(new Set(handed).size, 24, 'one start per trial, never retried');
  assert.ok(r.local.trials.every((x) => x.executedBy === 'FAKE_DEPS' && x.outputCapture === 'UTF8_DECODED_TEXT'));
  const dir = path.join(tempDir(t), 'local-bundle');
  // WP-M1-L2 Stage 2A (changed expectation): a complete fake-dependency run is a bundle with its own labels (never FAKE,
  // never a real run); the reader re-verifies it.
  writeLocalSyntheticBundle(dir, r);
  const loaded = readBundle(dir);
  assert.equal(loaded.manifest.executionLabel, 'SYNTHETIC | LOCAL_PROCESS_FAKE_DEPS | NOT RUN | NOT ISOLATED | NOT MEASURED');
  assert.equal((loaded.manifest.localExecution as { port: string }).port, 'LOCAL_PROCESS_FAKE_DEPS'); assert.equal((loaded.manifest.localExecution as { realExecution: string }).realExecution, 'NOT_RUN');
  fs.rmSync(dir, { recursive: true });
  // A REAL_LOCAL port cannot be issued (the execution permission is false).
  assert.equal(issueLocalProcessPort('REAL_LOCAL', () => Promise.resolve(undefined)), undefined);
  // A FAKE result relabelled as a real run is refused too.
  const f = await ok(fakePort());
  const relabelled = { ...f, summary: { ...f.summary, realExecution: 'LOCAL_PROCESS_NOT_ISOLATED' as const } };
  assert.throws(() => writeLocalSyntheticBundle(dir, relabelled), (e: unknown) => e instanceof BundleError && e.message === 'bundle_manifest_labels_invalid');
  assert.equal(fs.existsSync(dir), false);
});
