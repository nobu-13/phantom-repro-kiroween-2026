// WP-M1-L1: the LOCAL_SYNTHETIC_EXECUTION adapter (local-synthetic-execution.ts) over the bundled candy-counter case.
// Only the in-memory FAKE port is used: every port answer below is test data. Nothing is started, written or loaded.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { CELLS } from '@phantom-repro/verifier-core';
import { assembleRunRecord, LOCAL_SYNTHETIC_FACT_ORIGIN, LOCAL_SYNTHETIC_PRODUCER_ID } from '../src/candidate-run-record.ts';
import { canonicalSha256Digest } from '../src/canonical-digest.ts';
import * as adapter from '../src/local-synthetic-execution.ts';
import {
  LOCAL_ENV, LOCAL_SYNTHETIC_CASES, LOCAL_SYNTHETIC_EXECUTION_LABEL, LOCAL_SYNTHETIC_EXECUTION_PORT_BOUND, LOCAL_TRIAL_CEILINGS, compareLocalObservations, fakeLocalPortCalls,
  issueFakeLocalExecutionPort, issueLocalProcessPort, prepareLocalSyntheticExecution, runLocalSyntheticFourCell, type LocalTrialPortRequest, type LocalTrialRequest,
} from '../src/local-synthetic-execution.ts';
import { bundledRuntimeProfile, readCaseFlowSources, runCaseFlow } from '../../synthetic-cli/src/case-flow.ts';

const sources = readCaseFlowSources('candy-counter');
const flow = () => {
  const r = runCaseFlow(sources, 'plan');
  assert.ok(r.ok && r.plan !== undefined && r.pair !== undefined && r.summary.plan !== undefined);
  return r;
};
type Flow = ReturnType<typeof flow>;
const inputOf = (f: Flow, over: Record<string, unknown> = {}) => ({
  origin: 'TEST', intake: f.intake, plan: f.plan, planDigest: f.summary.plan!.planDigest, candidates: { P0: f.pair!.P0, P1: f.pair!.P1 }, runtimeProfile: bundledRuntimeProfile(sources), ...over,
});
const prepared = () => {
  const p = prepareLocalSyntheticExecution(inputOf(flow()));
  assert.ok(p.ok, JSON.stringify(!p.ok && p.rules));
  return p.prepared;
};
const enc = new TextEncoder();
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const after = (c: string) => c === 'R1' || c === 'P1';
// A fake answer: the observable document a run of this cell might print (test data, not an observation).
const answerFor = (r: LocalTrialRequest, over: Record<string, unknown> = {}) => ({
  trialId: r.trialId, requestDigest: r.requestDigest, placement: 'READBACK_VERIFIED', started: true, exit: { kind: 'exited', code: 0 }, timedOut: false,
  stdout: { bytes: enc.encode(`${JSON.stringify({ 'obs-threw': after(r.cell), 'obs-count': after(r.cell) ? 2 : 3, 'obs-status': after(r.cell) ? 'error' : 'ok' })}\n`), truncated: false },
  stderr: { bytes: new Uint8Array(), truncated: false }, outputCapture: 'RAW_BYTES', notes: [], processResidue: 'NONE', outputOk: true, cleanup: 'NONE', ...over,
});
// The requests as a port gets them (the published requests carry no bytes): recorded by a port over fake dependencies.
const handedRequests = async (p: ReturnType<typeof prepared>) => {
  const got: LocalTrialPortRequest[] = [];
  const port = issueLocalProcessPort('LOCAL_PROCESS_FAKE_DEPS', (r: LocalTrialPortRequest) => { got.push(r); return Promise.resolve(answerFor(r)); });
  await runLocalSyntheticFourCell(p, port);
  return got;
};
const answers = (reqs: readonly LocalTrialRequest[], edit: (r: LocalTrialRequest) => Record<string, unknown> | undefined = () => ({})) =>
  new Map(reqs.map((r) => [r.trialId, edit(r) === undefined ? undefined : answerFor(r, edit(r))] as const));

test('WP-M1-L1 requests: one independent request per planned trial (24), in plan order; fixed argv, no shell, the exact environment, no inheritance, no isolation claimed, never retried', async () => {
  const f = flow();
  const p = prepared();
  const handed = await handedRequests(prepared());
  assert.equal(handed.length, 24);
  assert.equal(p.requests.length, 24);
  assert.deepEqual(p.requests.map((r) => r.trialId), f.plan!.trials.map((t) => t.trialId));
  assert.equal(new Set(p.requests.map((r) => r.requestDigest)).size, 24);
  for (const r of p.requests) {
    assert.equal(r.mode, 'LOCAL_SYNTHETIC_EXECUTION'); assert.equal(r.caseId, 'candy-counter'); assert.equal(r.shell, false); assert.equal(r.inheritEnvironment, false);
    assert.deepEqual({ ...r.env }, { LANG: 'C', TZ: 'UTC' }); assert.equal(r.env, LOCAL_ENV); assert.equal(r.isolation, 'NONE_NOT_ISOLATED'); assert.equal(r.network, 'NOT_REQUIRED_NOT_BLOCKED');
    assert.equal(r.retry, 'NEVER'); assert.equal(r.writeBackToSource, false); assert.equal(r.cwd, '.');
    assert.equal(r.argv.length, 3); assert.equal(r.argv[0], 'PINNED_NODE_RUNTIME'); assert.equal(r.argv[2], 'in/scenario.json');
    assert.deepEqual({ ...r.limits }, { trialWallMs: 5000, graceMs: 1000, stdoutBytes: 65536, stderrBytes: 65536 });
    // The published request has no bytes (path, SHA-256, size and mode only); the port gets the bytes, bound by them.
    for (const x of r.files) { assert.deepEqual(Object.keys(x).sort(), ['mode', 'path', 'sha256', 'size']); assert.ok(/^(app|node_modules|in)\//.test(x.path) && !x.path.includes('..'), x.path); }
    const h = handed.find((x) => x.trialId === r.trialId)!;
    assert.equal(h.requestDigest, r.requestDigest); assert.deepEqual(h.files.map((x) => x.path), r.files.map((x) => x.path));
    for (const x of h.files) { assert.equal(sha(x.bytes), x.sha256); assert.equal(x.bytes.length, x.size); }
    assert.ok(Object.isFrozen(r) && Object.isFrozen(r.files) && Object.isFrozen(r.argv));
  }
  // The cells: the reference app in R0 / R1 only, the phantom in P0 / P1 only; the before / after dependency per side.
  const byCell = Object.fromEntries(CELLS.map((c) => [c, p.requests.find((r) => r.cell === c)!])) as Record<string, LocalTrialRequest>;
  const paths = (c: string) => byCell[c]!.files.map((x) => x.path).sort();
  for (const c of ['R0', 'R1']) { assert.equal(byCell[c]!.argv[1], 'app/run-scenario.js'); assert.ok(paths(c).includes('app/trick-or-treat-tally.js')); assert.ok(!paths(c).includes('app/src/phantom-entry.mjs')); }
  for (const c of ['P0', 'P1']) { assert.equal(byCell[c]!.argv[1], 'app/src/phantom-entry.mjs'); assert.ok(!paths(c).some((x) => x === 'app/run-scenario.js' || x === 'app/trick-or-treat-tally.js')); }
  const hOf = (c: string) => handed.find((x) => x.trialId === byCell[c]!.trialId)!;
  const dep = (c: string) => new TextDecoder().decode(hOf(c).files.find((x) => x.path === 'node_modules/candy-counter/package.json')!.bytes);
  assert.equal(dep('R0'), dep('P0')); assert.equal(dep('R1'), dep('P1')); assert.notEqual(dep('R0'), dep('R1'));
  // P1 = P0 with the ChangeSet: the phantom entry is byte-identical, only package.json and the dependency differ.
  const file = (c: string, path: string) => byCell[c]!.files.find((x) => x.path === path)!.sha256;
  assert.equal(file('P0', 'app/src/phantom-entry.mjs'), file('P1', 'app/src/phantom-entry.mjs')); assert.notEqual(file('P0', 'app/package.json'), file('P1', 'app/package.json'));
  // Each request carries its own scenario bytes, bound to the plan.
  for (const r of p.requests) assert.equal(r.files.find((x) => x.path === 'in/scenario.json')!.sha256, f.plan!.trials.find((t) => t.trialId === r.trialId)!.scenarioSha256);
});

test('WP-M1-L1 refusals before any request: PRODUCTION, an unknown origin, an unlisted case, and any changed case, contract, ChangeSet, runtime profile, plan, Candidate or file byte', async () => {
  const f = flow();
  const rules = (over: Record<string, unknown>) => { const r = prepareLocalSyntheticExecution(inputOf(f, over)); assert.equal(r.ok, false); return r.ok ? [] : [...r.rules]; };
  assert.deepEqual(rules({ origin: 'PRODUCTION' }), ['production_local_execution_refused', 'local_execution_port_not_bound']);
  assert.deepEqual(rules({ origin: 'LOCAL' }), ['origin_invalid']);
  assert.deepEqual(rules({ intake: { ...f.intake, caseId: 'other-case' } }), ['case_not_allowlisted']);
  assert.deepEqual(rules({ intake: { ...f.intake, caseId: 'constructor' } }), ['case_not_allowlisted']);
  assert.ok(rules({ intake: { ...f.intake, source: { ...f.intake.source, kind: 'public_repository' } } }).includes('case_not_synthetic_fixture'));
  assert.ok(rules({ intake: { ...f.intake, caseDigest: `sha256:${'1'.repeat(64)}` } }).includes('case_digest_mismatch:case'));
  assert.ok(rules({ intake: { ...f.intake, reproContract: { ...f.intake.reproContract, contractVersion: '9.9.9' } } }).includes('case_digest_mismatch:contract'));
  assert.ok(rules({ intake: { ...f.intake, changeSet: { ...f.intake.changeSet, afterVersion: '9.9.9' } } }).includes('case_digest_mismatch:change_set'));
  const bundle = f.intake.references.R0.bundle;
  assert.ok(rules({ intake: { ...f.intake, references: { ...f.intake.references, R0: { ...f.intake.references.R0, bundle: { ...bundle, entries: bundle.entries.slice(1) } } } } }).includes('bundle_digest_mismatch:intake_R0'));
  assert.ok(rules({ runtimeProfile: { ...(bundledRuntimeProfile(sources) as object), profileVersion: '9.9.9' } }).includes('runtime_profile_mismatch'));
  assert.ok(rules({ runtimeProfile: undefined }).includes('runtime_profile_mismatch'));
  assert.ok(rules({ planDigest: `sha256:${'2'.repeat(64)}` }).includes('plan_digest_mismatch'));
  assert.ok(rules({ plan: { ...f.plan, runId: 'other-run' } }).includes('plan_digest_mismatch'));
  // A changed plan with its own consistent digest is still not the pinned plan.
  const other = { ...f.plan, runId: 'other-run' };
  assert.ok(rules({ plan: other, planDigest: canonicalSha256Digest(other) }).includes('plan_digest_mismatch'));
  // A Candidate whose bytes changed (the phantom entry) no longer rebuilds its pinned bundle.
  const p0 = f.pair!.P0;
  const tampered = { ...p0, files: p0.files.map((x) => (x.path.endsWith('.mjs') ? { path: x.path, bytes: enc.encode('process.exitCode = 0;\n') } : x)) };
  assert.ok(rules({ candidates: { P0: tampered, P1: f.pair!.P1 } }).includes('phantom_bundle_mismatch:P0'));
  assert.ok(rules({ candidates: { P0: { ...p0, candidateDigest: `sha256:${'3'.repeat(64)}` }, P1: f.pair!.P1 } }).includes('candidate_digest_mismatch:input'));
  assert.deepEqual(rules({ candidates: { P0: p0 } }), ['candidate_input_invalid']);
  // A reference application byte changed: the layout is not the pinned bundle's.
  const refFiles = f.intake.referenceApp.files.map((x) => (x.path === 'run-scenario.js' ? { path: x.path, bytes: enc.encode('// changed\n') } : x));
  assert.ok(rules({ intake: { ...f.intake, referenceApp: { ...f.intake.referenceApp, files: refFiles } } }).some((x) => x.startsWith('layout_content_mismatch') || x.startsWith('phantom_bundle_mismatch')));
  assert.deepEqual(rules({ intake: null }), ['intake_invalid']);
  assert.equal(prepareLocalSyntheticExecution(null as never).ok, false);
  // The pins are the bundled case's.
  assert.deepEqual(Object.keys(LOCAL_SYNTHETIC_CASES), ['candy-counter']);
  assert.equal(LOCAL_SYNTHETIC_CASES['candy-counter'].caseDigest, f.intake.caseDigest); assert.equal(LOCAL_SYNTHETIC_CASES['candy-counter'].planDigest, f.summary.plan!.planDigest);
});

test('WP-M1-L1 port: only the module-issued FAKE port is accepted; a look-alike or absent port is refused before any request; a prepared run is used once; nothing real is bound', async () => {
  assert.equal(LOCAL_SYNTHETIC_EXECUTION_PORT_BOUND, false);
  // No real port, factory or binding is exported. WP-M1-L2 Stage 1: the only names of that kind are the execution permission
  // (false) and the local process port issuer, which refuses REAL_LOCAL while it is false.
  // Stage 2B prep (changed expectation): the value is the policy check's (not pinned here); no REAL_LOCAL port is issued
  // through issueLocalProcessPort whatever it is.
  assert.equal(typeof adapter.LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED, 'boolean');
  const realNames = Object.keys(adapter).filter((name) => /real|production|create.*port|bind.*port|os.?process|process.?port/i.test(name)).sort();
  assert.deepEqual(realNames, ['LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED', 'claimRealLocalPortIssuer', 'issueLocalProcessPort']);
  assert.equal(adapter.issueLocalProcessPort('REAL_LOCAL', () => Promise.resolve(undefined)), undefined);
  const p = prepared();
  let called = 0;
  const lookAlike = { kind: 'FAKE', run: () => { called += 1; return undefined; } };
  for (const port of [undefined, null, lookAlike, { ...issueFakeLocalExecutionPort(new Map()) }]) {
    const r = await runLocalSyntheticFourCell(p, port);
    assert.equal(r.status, 'REFUSED'); assert.deepEqual([...r.rules], ['local_execution_port_not_bound']); assert.deepEqual(r.runRecords, []);
  }
  assert.equal(called, 0, 'a port that was not issued here is never asked');
  const port = issueFakeLocalExecutionPort(answers(p.requests));
  assert.equal((await runLocalSyntheticFourCell(p, port)).status, 'COMPLETED');
  assert.deepEqual([...(await runLocalSyntheticFourCell(p, port)).rules], ['prepared_already_used']);
  assert.equal(fakeLocalPortCalls(port).length, 24, 'the second call asked nothing');
  assert.deepEqual([...(await runLocalSyntheticFourCell({ ...p }, port)).rules], ['prepared_not_issued']);
  // The source of the adapter loads, writes and starts nothing.
  const text = fs.readFileSync(new URL('../src/local-synthetic-execution.ts', import.meta.url), 'utf8');
  const specifiers = [...text.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]).sort();
  assert.deepEqual(specifiers, ['./candidate-dependency-tree.ts', './candidate-extractors.ts', './candidate-invocation.ts', './candidate-run-record.ts', './candidate-runtime-bundle.ts', './canonical-digest.ts',
    '@phantom-repro/verifier-core', 'node:crypto']);
  for (const token of ['os-process-binding', 'async-process', 'fixture.json', 'readFileSync']) assert.ok(!text.includes(token), token);
});

test('WP-M1-L1 normal fake run: 24 claim-level synthetic RunRecords (producer synthetic-local-execution, engagement absent, no fresh VM); each request asked exactly once, in order; the observations come from the answers only', async () => {
  const p = prepared();
  const port = issueFakeLocalExecutionPort(answers(p.requests));
  const r = await runLocalSyntheticFourCell(p, port);
  assert.equal(r.status, 'COMPLETED'); assert.equal(r.port, 'FAKE'); assert.equal(r.realExecution, 'NOT_RUN'); assert.equal(r.label, LOCAL_SYNTHETIC_EXECUTION_LABEL);
  assert.equal(r.provenanceAssurance, 'claim'); assert.equal(r.engagement, 'absent'); assert.equal(r.isolation, 'NONE_NOT_ISOLATED');
  assert.deepEqual([...fakeLocalPortCalls(port)], p.requests.map((x) => x.trialId));
  assert.equal(r.runRecords.length, 24); assert.ok(r.trials.every((t) => t.status === 'OBSERVED' && t.executionStatus === 'completed'));
  for (const rec of r.runRecords as Record<string, any>[]) {
    assert.equal(rec.evidenceClass, 'synthetic'); assert.equal(rec.provenanceAssurance, 'claim'); assert.equal(rec.producerId, 'synthetic-local-execution');
    assert.equal(rec.initialState.recreated, false);
    for (const o of rec.observations) assert.equal(o.provenanceAssurance, 'claim');
    for (const e of rec.engagement) { assert.equal(e.provenanceAssurance, 'absent'); assert.equal(e.extractionStatus, 'extractor_failed'); }
    if (after(rec.cell)) assert.equal(rec.changeApplicationEvidence.provenanceAssurance, 'claim');
    assert.ok(!JSON.stringify(rec).includes('runner_recorded') && !JSON.stringify(rec).includes('measured'));
  }
  const t = r.trials.find((x) => x.cell === 'R1')!;
  assert.deepEqual(t.observations.map((o) => [o.observableId, o.value]), [['obs-threw', true], ['obs-count', 2], ['obs-status', 'error']]);
});

test('WP-M1-L1 failures: timeout, truncated output, crash, a non-zero exit, no start, a placement mismatch and invalid or missing answers are NOT_RUN or observation failures; nothing is retried', async () => {
  const p = prepared();
  const first = p.requests[0]!.trialId;
  const cases: [string, (r: LocalTrialRequest) => Record<string, unknown> | undefined, string, string, string?][] = [
    ['timeout', () => ({ timedOut: true, exit: { kind: 'signaled', signal: 'SIGKILL' }, stdout: { bytes: new Uint8Array(), truncated: false } }), 'OBSERVATION_FAILED', 'interrupted', 'trial_wall_limit_reached'],
    ['truncated', () => ({ stdout: { bytes: enc.encode('{"obs-threw":false,"obs-count":3,"obs-status":"ok"}\n'), truncated: true } }), 'OBSERVATION_FAILED', 'completed', 'stdout_truncated_not_parsed'],
    ['crash', () => ({ exit: { kind: 'signaled', signal: 'SIGSEGV' } }), 'OBSERVATION_FAILED', 'interrupted'],
    ['non-zero exit, no document', () => ({ exit: { kind: 'exited', code: 65 }, stdout: { bytes: new Uint8Array(), truncated: false } }), 'OBSERVATION_FAILED', 'completed', 'observation_extraction_failed'],
    ['not started', () => ({ started: false, exit: { kind: 'not_observed' }, stdout: { bytes: new Uint8Array(), truncated: false } }), 'OBSERVATION_FAILED', 'runner_error'],
    ['placement mismatch', () => ({ placement: 'READBACK_MISMATCH' }), 'OBSERVATION_FAILED', 'dependency_materialization_failed', 'placement_not_verified'],
    ['missing answer', () => undefined, 'NOT_RUN', 'NONE', 'answer_schema_invalid'],
    ['answer for another request', (r) => ({ requestDigest: `sha256:${'4'.repeat(64)}`, trialId: r.trialId }), 'NOT_RUN', 'NONE', 'answer_not_for_request'],
    ['extra key (a provenance claim)', () => ({ provenanceAssurance: 'runner_recorded' }), 'NOT_RUN', 'NONE', 'answer_schema_invalid'],
    ['output above the limit', () => ({ stdout: { bytes: new Uint8Array(LOCAL_TRIAL_CEILINGS.stdoutBytes + 1), truncated: false } }), 'NOT_RUN', 'NONE', 'answer_stdout_invalid'],
    ['exit without a start', () => ({ started: false }), 'NOT_RUN', 'NONE', 'answer_exit_without_start'],
    ['invalid exit', () => ({ exit: { kind: 'exited', code: 'x' } }), 'NOT_RUN', 'NONE', 'answer_exit_invalid'],
  ];
  for (const [name, edit, status, execStatus, reason] of cases) {
    const q = prepared();
    const port = issueFakeLocalExecutionPort(answers(q.requests, (r) => (r.trialId === first ? edit(r) : {})));
    const res = await runLocalSyntheticFourCell(q, port);
    const t = res.trials.find((x) => x.trialId === first)!;
    assert.equal(t.status, status, name); assert.equal(t.executionStatus, execStatus, name);
    if (reason !== undefined) assert.ok(t.reasons.includes(reason), `${name}: ${t.reasons}`);
    assert.equal(fakeLocalPortCalls(port).filter((x) => x === first).length, 1, `${name}: asked once, never retried`);
    assert.equal(res.trials.filter((x) => x.status === 'OBSERVED').length, 23, name);
    if (status === 'NOT_RUN') assert.ok(!res.runRecords.some((x) => x.runId === first), name);
  }
});

test('WP-M1-L1 provenance: a local fact is never promoted (producer, fresh VM claim, runner_recorded origin refused); the fact origin stays claim-level', async () => {
  const p = prepared();
  const res = await runLocalSyntheticFourCell(p, issueFakeLocalExecutionPort(answers(p.requests)));
  const rec = res.runRecords[0] as Record<string, any>;
  const f = flow();
  const cs = f.intake.changeSet;
  const binding = {
    reproContract: f.intake.reproContract, changeSet: { afterArtifactDigest: cs.afterArtifactDigest, beforeVersion: cs.beforeVersion, afterVersion: cs.afterVersion, targetDependency: { name: cs.targetDependency.name } },
    contractDigest: f.intake.reproContractDigest, changeSetDigest: f.intake.changeSetDigest, runtimeProfileDigest: LOCAL_SYNTHETIC_CASES['candy-counter'].runtimeProfileDigest,
    producerId: LOCAL_SYNTHETIC_PRODUCER_ID, evidenceClass: 'synthetic' as const,
    cellBindings: { R0: { bundleDigest: f.plan!.cells.R0.bundleDigest, referenceSnapshotDigest: f.intake.referenceApp.snapshotDigest } },
  };
  const t0 = f.plan!.trials.find((t) => t.cell === 'R0')!;
  const facts = {
    factOrigin: LOCAL_SYNTHETIC_FACT_ORIGIN, runId: t0.trialId, cell: 'R0' as const, scenarioId: t0.scenarioId, trialNumber: 1, bundleDigest: t0.bundleDigest,
    placedDependency: { name: 'candy-counter', version: '1.0.0', targetArtifactDigest: f.intake.dependencies.before.targetArtifactDigest }, freshVmConfirmed: false, initialStateRecordRef: 'x',
    executionStatus: 'completed', output: { exit: { kind: 'exited' as const, code: 0 }, stdout: { bytes: enc.encode('{}\n'), truncated: false }, stderr: { bytes: new Uint8Array(), truncated: false }, observationFile: { kind: 'absent' as const } },
  };
  assert.equal(assembleRunRecord(binding, facts).ok, true);
  assert.deepEqual([...(assembleRunRecord({ ...binding, producerId: 'synthetic-other' }, facts) as { readonly rules: readonly string[] }).rules], ['local_synthetic_origin_binding_invalid']);
  assert.deepEqual([...(assembleRunRecord(binding, { ...facts, freshVmConfirmed: true }) as { readonly rules: readonly string[] }).rules], ['local_synthetic_origin_binding_invalid']);
  assert.ok((assembleRunRecord(binding, { ...facts, factOrigin: 'runner_recorded' as never }) as { readonly rules: readonly string[] }).rules.includes('fact_origin_not_authorized'));
  assert.ok((assembleRunRecord({ ...binding, evidenceClass: 'measured' as never }, facts) as { readonly rules: readonly string[] }).rules.includes('measured_runrecord_emission_denied'));
  assert.equal(rec.provenanceAssurance, 'claim');
});

test('WP-M1-L1 local comparison: R0 / P0, R1 / P1 and the change in both are LOCAL_MATCH / LOCAL_DIFFER / LOCAL_INCOMPLETE, never a Verifier PASS or FAIL', async () => {
  const run = async (edit: (r: LocalTrialRequest) => Record<string, unknown> | undefined) => { const p = prepared(); return compareLocalObservations(await runLocalSyntheticFourCell(p, issueFakeLocalExecutionPort(answers(p.requests, edit)))); };
  const same = await run(() => ({}));
  assert.equal(same.notAVerifierVerdict, true); assert.equal(same.provenanceAssurance, 'claim'); assert.equal(same.engagement, 'absent');
  for (const s of same.scenarios) {
    assert.deepEqual([s.beforeR0P0, s.afterR1P1, s.referenceChanged, s.phantomChanged, s.changeSameInBoth], ['LOCAL_MATCH', 'LOCAL_MATCH', true, true, 'LOCAL_MATCH']);
    for (const c of CELLS) assert.equal(s.cells[c].state, 'STABLE');
  }
  // A phantom that does not change with the dependency: the change differs.
  const stuck = await run((r) => (r.cell === 'P1' ? { stdout: { bytes: enc.encode('{"obs-threw":false,"obs-count":3,"obs-status":"ok"}\n'), truncated: false } } : {}));
  for (const s of stuck.scenarios) assert.deepEqual([s.afterR1P1, s.phantomChanged, s.changeSameInBoth], ['LOCAL_DIFFER', false, 'LOCAL_DIFFER']);
  // One unstable trial and one missing trial.
  const unstable = await run((r) => (r.cell === 'R0' && r.trialNumber === 2 ? { stdout: { bytes: enc.encode('{"obs-threw":false,"obs-count":4,"obs-status":"ok"}\n'), truncated: false } } : {}));
  assert.ok(unstable.scenarios.every((s) => s.cells.R0.state === 'UNSTABLE' && s.beforeR0P0 === 'LOCAL_INCOMPLETE' && s.changeSameInBoth === 'LOCAL_INCOMPLETE'));
  const missing = await run((r) => (r.cell === 'P0' && r.trialNumber === 1 ? undefined : {}));
  assert.ok(missing.scenarios.every((s) => s.cells.P0.state === 'INCOMPLETE' && s.beforeR0P0 === 'LOCAL_INCOMPLETE'));
  for (const c of [same, stuck, unstable, missing]) assert.ok(!/"(PASS|FAIL|MEASURED|ISOLATED|VERIFIED)"/.test(JSON.stringify(c)), 'no verdict words as values');
});

test('WP-M1-L2 Stage 2A result origin: only a result this module returned carries its port kind; a copy, a relabelled or a hand-built result has none', async () => {
  const p = prepared();
  const r = await runLocalSyntheticFourCell(p, issueFakeLocalExecutionPort(answers(p.requests)));
  assert.equal(adapter.localResultPortOf(r), 'FAKE');
  assert.equal(adapter.localResultPortOf({ ...r }), undefined); assert.equal(adapter.localResultPortOf({ ...r, port: 'REAL_LOCAL' }), undefined);
  assert.equal(adapter.localResultPortOf(null), undefined); assert.equal(adapter.localResultPortOf('REAL_LOCAL'), undefined);
  const refused = await runLocalSyntheticFourCell(p, issueFakeLocalExecutionPort(answers(p.requests)));
  assert.equal(refused.status, 'REFUSED'); assert.equal(adapter.localResultPortOf(refused), 'FAKE');
  const proc = issueLocalProcessPort('LOCAL_PROCESS_FAKE_DEPS', (q: LocalTrialPortRequest) => Promise.resolve(answerFor(q as unknown as LocalTrialRequest)));
  const pr = await runLocalSyntheticFourCell(prepared(), proc);
  assert.equal(adapter.localResultPortOf(pr), 'LOCAL_PROCESS_FAKE_DEPS'); assert.equal(pr.realExecution, 'NOT_RUN');
});
