// HD-0036-A WP-0 (Evidence Boundary Closure): the closed journal command forms of the audit, the audit's fail-closed
// behaviour on an internal error, and the harness collection result (evidenceStatus, fixed post-execution codes, the
// degraded record). Dynamic tests over fakes only, with the same synthetic TEST run as the WP-D audit tests (TEST
// orchestrator wiring, FAKE process primitive, VirtualWorld clock, fresh registry / staging test roots of the existing
// harness fixture, removed after the test); the evidence is then tampered in memory. Nothing starts a program and this
// file writes nothing. Every result is SYNTHETIC_PIPELINE, never a measured or production result.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { LEDGER_FILE_NAME } from '../src/ledger-store.ts';
import { OWNERSHIP_JOURNAL_FILE_NAME } from '../src/ownership-journal.ts';
import { referenceProbeAuthorizationV2EnvelopeBytes } from '../src/reference-probe-authorization-v2.ts';
import { AGENT_OPERATIONS, BOOTSTRAP_AGENT_FILES, BOOTSTRAP_RUNTIME_ARCHIVE, GUEST_AGENT_DIR, GUEST_AGENT_PATH, GUEST_INSTALL_BINARY, GUEST_SHA256SUM_BINARY, GUEST_STAGE_PARENT, GUEST_STAGE_PREFIX } from '../src/candidate-lima-transfer.ts';
import { buildLimaCommand } from '../src/lima-command.ts';
import {
  AUDIT_INTERNAL_ERROR,
  JOURNAL_AGENT_OPERATIONS,
  JOURNAL_BOOTSTRAP_FILES,
  JOURNAL_COMMAND_FORMS,
  JOURNAL_GUEST_AGENT_DIR,
  JOURNAL_GUEST_STAGE_PREFIX,
  JOURNAL_RUNTIME_ARCHIVE,
  auditReferenceProbeEvidence,
  checkJournalCommandGrammar,
  checkJournalCommands,
  classifyJournalCommand,
  declaredLimaExecutablePath,
  vmNamesOfCommands,
  type EvidenceAuditInput,
  type EvidenceAuditReport,
} from '../src/reference-probe-evidence-audit.ts';
import { bindReferenceProbeExecution, type ReferenceProbeExecutionBindingResult } from '../src/reference-probe-execution-binding.ts';
import {
  DEGRADED_EVIDENCE_SCHEMA,
  POST_EXECUTION_ERROR_CODES,
  degradedEvidenceSchemaRules,
  executeReferenceProbeHarness,
  harnessEvidenceVerdict,
  runReferenceProbeHarnessCore,
  type ReferenceProbeHarnessPorts,
  type ReferenceProbeHarnessResult,
} from '../src/reference-probe-execution-harness.ts';
import { commandRecordsFromJournal, evidenceManifestDigest, type EvidenceArtifactRole, type ReferenceProbeEvidenceManifest } from '../src/reference-probe-evidence-manifest.ts';
import type { ReferenceProbeRunRequest } from '../src/reference-probe-orchestrator.ts';
import type { RootFact } from '../src/reference-probe-production-config.ts';
import { REGISTRY_FILE_NAME } from '../src/run-registry.ts';
import { fakeConfigFactPortForTests, issueReferenceProbeHarnessPortsForTests } from '../src/testing/reference-probe-readiness-for-tests.ts';
import { runReferenceProbeForTests } from '../src/testing/reference-probe-orchestrator-for-tests.ts';
import { CONTEXT } from './support/lima-fakes.ts';
import { OBSERVATION, T0, TIMEOUTS, envelopeOf, executionInput, guestAnswers, isTransfer, payloadOf } from './support/reference-probe-c3c4-fixtures.ts';
import { PROBE_RUN_ID, REPO, harness } from './support/reference-probe-c5c6-fixtures.ts';

const TMP = fs.realpathSync(os.tmpdir());
const UID = os.userInfo().uid;
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const POLICY = sha(fs.readFileSync(path.join(REPO, 'prep-policy.json')));
const GOLDEN = `sha256:${sha(fs.readFileSync(path.join(REPO, 'packages/runner-controller/test/fixtures/case-intake/real-oss/strip-final-newline/evidence.json')))}`;
const HUMAN_GATE = `sha256:${sha(fs.readFileSync(path.join(REPO, 'packages/runner-controller/src/resource-invariant.ts')))}`;
const EXPECTED = { headSha: OBSERVATION.headSha, policySha256: POLICY, goldenDigest: GOLDEN, humanGateDigest: HUMAN_GATE };
let seq = 0;
const synthetic = (p: string): RootFact => ({ kind: 'DIRECTORY', realPath: p, ownerUid: UID, mode: 0o40700, ancestorHasLink: false });
const lfact = (p: string): RootFact => { const st = fs.lstatSync(p); return { kind: st.isDirectory() ? 'DIRECTORY' : 'FILE', realPath: fs.realpathSync(p), ownerUid: st.uid, mode: st.mode, ancestorHasLink: false }; };

// One synthetic TEST run through the harness, with optional port overrides (the same fixture as the WP-D audit tests).
async function synthRun(t: TestContext, over: Partial<ReferenceProbeHarnessPorts> = {}, expectedOver: Record<string, string> = {}) {
  const h = harness(t);
  seq += 1;
  const tag = `${process.pid}-p${seq}`;
  const ctx = { ...CONTEXT, limaHome: `/private/tmp/phantom-rc-lima-home-${tag}` };
  const configDir = `/private/tmp/phantom-rc-vm-config-root-${tag}`;
  const evidenceRoot = `${TMP}/phantom-rc-evidence-root-${tag}`;
  const input = executionInput({ probeRunId: PROBE_RUN_ID, transfer: { lima: ctx, stagingRoot: path.join(h.stagingRoot, PROBE_RUN_ID), timeoutsMs: TIMEOUTS } }, h.fixture.plan);
  const execution = bindReferenceProbeExecution(input) as Extract<ReferenceProbeExecutionBindingResult, { ok: true }>;
  assert.ok(execution.ok);
  const fixture = { ...h.fixture, input, execution };
  const answers = guestAnswers(execution);
  h.primitive.behaviour = (spec) => (isTransfer(spec) ? answers(spec) : undefined);
  const envelope = referenceProbeAuthorizationV2EnvelopeBytes(envelopeOf(h.key, payloadOf(fixture, h.key)))!;
  const run: ReferenceProbeRunRequest = { ...h.request, envelopeBytes: envelope, executionInput: input, limaContext: ctx, configDir };
  const facts: Record<string, RootFact> = { [h.registryRoot]: lfact(h.registryRoot), [h.stagingRoot]: lfact(h.stagingRoot), [evidenceRoot]: synthetic(evidenceRoot), [configDir]: synthetic(configDir), [ctx.limaHome]: synthetic(ctx.limaHome) };
  const runDir = path.join(h.registryRoot, 'runs', PROBE_RUN_ID);
  const file = (role: 'registry' | 'ledger' | 'journal') => (role === 'registry' ? path.join(h.registryRoot, REGISTRY_FILE_NAME) : path.join(runDir, role === 'ledger' ? LEDGER_FILE_NAME : OWNERSHIP_JOURNAL_FILE_NAME));
  const ports: ReferenceProbeHarnessPorts = {
    execute: (req: ReferenceProbeRunRequest) => runReferenceProbeForTests(req, h.context), precondition: () => [], configFacts: fakeConfigFactPortForTests({ uid: UID, tmpRoot: TMP, facts }).port,
    policy: () => ({ policySha256: POLICY }), syntheticArchiveSha256: h.context.syntheticRuntimeArchiveSha256, shasumsText: () => undefined, anchors: () => h.context.anchors, referenceEpochMs: () => T0,
    watchdog: { heartbeatTimeoutMs: 30_000, marginMs: 5_000 },
    environment: () => ({ headSha: OBSERVATION.headSha, hostOs: 'darwin', hostArch: 'arm64', nodeVersionDigest: null, limaVersionDigest: null, hostClockSource: 'VIRTUAL_TEST_CLOCK', clockUncertaintyMs: 0 }),
    artifact: (role) => (fs.existsSync(file(role)) ? { role, bytes: new Uint8Array(fs.readFileSync(file(role))) } : { role, failure: 'MISSING' }),
    commandsAfterSeal: () => 0,
    timing: () => undefined,
    ...over,
  };
  const request = { run, evidenceRoot, expected: { headSha: OBSERVATION.headSha, goldenDigest: GOLDEN, humanGateDigest: HUMAN_GATE, ...expectedOver }, observed: { goldenDigest: GOLDEN, humanGateDigest: HUMAN_GATE } };
  const r: ReferenceProbeHarnessResult = await h.world.run(runReferenceProbeHarnessCore(request, issueReferenceProbeHarnessPortsForTests(ports)));
  const artifacts: Partial<Record<EvidenceArtifactRole, Uint8Array>> = { authorization: envelope };
  for (const role of ['registry', 'ledger', 'journal'] as const) if (fs.existsSync(file(role))) artifacts[role] = new Uint8Array(fs.readFileSync(file(role)));
  return { h, r, artifacts, envelope, fixture, request };
}
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
}
function handed(x: Awaited<ReturnType<typeof synthRun>>): Partial<Record<EvidenceArtifactRole, Uint8Array>> {
  const enc = (v: unknown) => new TextEncoder().encode(`${canonical(JSON.parse(JSON.stringify(v)))}\n`);
  return { ...x.artifacts, preflight: enc(x.r.preflight), 'orchestrator-report': enc(x.r.report) };
}
function reseal(m: ReferenceProbeEvidenceManifest, f: (x: Record<string, any>) => void): ReferenceProbeEvidenceManifest {
  const x = structuredClone(m) as Record<string, any>;
  f(x);
  x.integrity = { manifestDigest: evidenceManifestDigest(x) };
  return x as ReferenceProbeEvidenceManifest;
}
// A consistent rewrite of the journal (the chain recomputed): the chain alone cannot tell it from the original.
function rechainJournal(bytes: Uint8Array, f: (command: string, i: number) => string): Uint8Array {
  let prev = 'GENESIS';
  let i = 0;
  const lines = new TextDecoder().decode(bytes).trimEnd().split('\n').map((l) => {
    const rec = JSON.parse(l) as Record<string, unknown>;
    delete rec.digest;
    rec.prev = prev;
    if (typeof rec.command === 'string') { rec.command = f(rec.command, i); i += 1; }
    const digest = `sha256:${sha(canonical(rec))}`;
    prev = digest;
    return canonical({ ...rec, digest });
  });
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}
function withJournal(m: ReferenceProbeEvidenceManifest, journal: Uint8Array): ReferenceProbeEvidenceManifest {
  const derived = commandRecordsFromJournal(journal, PROBE_RUN_ID);
  assert.ok(derived.ok);
  return reseal(m, (x) => {
    const a = x.artifacts.find((y: { role: string }) => y.role === 'journal');
    a.status = 'COLLECTED'; a.sha256 = sha(journal); a.bytes = journal.length;
    x.commands = derived.commands.map((c) => ({ ...c }));
  });
}
const audit = (manifest: unknown, artifacts: EvidenceAuditInput['artifacts'], over: Partial<EvidenceAuditInput> = {}): EvidenceAuditReport =>
  auditReferenceProbeEvidence({ manifest, artifacts, expected: EXPECTED, submittedAs: 'SYNTHETIC_PIPELINE', ...over });
const rule = (r: EvidenceAuditReport, id: string) => r.rules.find((x) => x.id === id)!;
const VM = 'prc-0123456789abcdef';

test('WP-0 command forms: the seven existing forms are read; an unknown operation (stop) and a broken form are never skipped', () => {
  assert.deepEqual([...JOURNAL_COMMAND_FORMS], ['version', 'list', 'create', 'start', 'delete', 'copy', 'shell']);
  const ok = ['/l --version', '/l list --json', `/l create --tty=false --name ${VM} /c.yaml`, `/l start --tty=false ${VM}`, `/l delete --force ${VM}`,
    `/l copy --backend=scp -r /s/x ${VM}:/tmp/y`, `/l shell --workdir / ${VM} sudo -n a`];
  assert.deepEqual(ok.map((c) => classifyJournalCommand(c).form), [...JOURNAL_COMMAND_FORMS]);
  assert.deepEqual(vmNamesOfCommands(ok), { names: [VM], unparseable: 0 });
  for (const [c, form] of [
    [`/l stop ${VM}`, 'UNKNOWN_OPERATION'], [`/l stop --force ${VM}`, 'UNKNOWN_OPERATION'], [`/l edit ${VM}`, 'UNKNOWN_OPERATION'], ['/l factory-reset', 'UNKNOWN_OPERATION'],
    ['/l --version --json', 'MALFORMED'], ['/l list', 'MALFORMED'], ['/l list --json --all', 'MALFORMED'], [`/l shell --workdir / ${VM} rm -rf /`, 'MALFORMED'],
    [`/l copy --backend=scp -r /s/x ${VM}`, 'MALFORMED'], [`/l copy --backend=scp -r /s/x ${VM}:`, 'MALFORMED'], ['/l start --tty=false default', 'MALFORMED'],
    [`/l  start --tty=false ${VM}`, 'MALFORMED'], ['/l', 'MALFORMED'], ['', 'MALFORMED'],
  ] as const) assert.equal(classifyJournalCommand(c).form, form, c);
  assert.equal(classifyJournalCommand(undefined).form, 'MALFORMED');
  // Each unknown or broken command is counted (never skipped), whatever else the journal shows.
  assert.equal(vmNamesOfCommands([...ok, `/l stop ${VM}`, '/l list']).unparseable, 2);
});

test('WP-0 reproduction: a journal with a stop command (chain intact) PASSed A5 at 3db4dd4 (the operation was skipped); now A5 and A10 are NOT_PROVEN, never PASS', async (t) => {
  const x = await synthRun(t);
  const m = x.r.manifest!;
  const art = handed(x);
  // The untampered synthetic run: every rule but A10 PASSes; A10 is NOT_PROVEN only for the executable provenance (HD-0036-A3).
  const clean = audit(m, art);
  assert.deepEqual(clean.rules.filter((r) => r.verdict !== 'PASS').map((r) => [r.id, r.reasons]), [['A10', ['lima_executable_expected_not_supplied']]]);
  const vm = x.fixture.execution.record.execution.executionVmName;
  // The first command that names the VM becomes a stop of the same VM (the authorized one).
  let replaced = false;
  const journal = rechainJournal(art.journal!, (c) => { if (!replaced && c.includes(` ${vm}`) && c.split(' ')[1] === 'start') { replaced = true; return c.split(' ')[0] + ` stop ${vm}`; } return c; });
  assert.ok(replaced);
  const a = audit(withJournal(m, journal), { ...art, journal });
  assert.equal(a.verdict, 'NOT_PROVEN', JSON.stringify(a.rules.filter((r) => r.verdict !== 'PASS')));
  assert.deepEqual([rule(a, 'A5').verdict, rule(a, 'A10').verdict], ['NOT_PROVEN', 'NOT_PROVEN']);
  assert.ok(rule(a, 'A5').reasons.includes('journal_vm_command_unparseable'));
  assert.ok(rule(a, 'A10').reasons.includes('journal_command_operation_unknown'));
  // A known operation in a broken form: NOT_PROVEN as well (journal_command_form_unknown).
  const broken = rechainJournal(art.journal!, (c, i) => (i === 0 ? `${c} --extra` : c));
  const b = audit(withJournal(m, broken), { ...art, journal: broken });
  assert.notEqual(b.verdict, 'PASS');
  assert.ok(rule(b, 'A10').reasons.includes('journal_command_form_unknown') || rule(b, 'A10').reasons.includes('journal_command_operation_unknown'), JSON.stringify(rule(b, 'A10')));
  // A known form naming another VM stays FAIL (VM identity mismatch).
  const other = rechainJournal(art.journal!, (c) => c.split(vm).join('prc-ffffffffffffffff'));
  const o = audit(withJournal(m, other), { ...art, journal: other });
  assert.deepEqual([o.verdict, rule(o, 'A5').verdict], ['FAIL', 'FAIL']);
  assert.ok(rule(o, 'A5').reasons.includes('journal_vm_not_authorized_vm'));
});

test('WP-0 audit: an internal error never escapes and never passes (every rule NOT_PROVEN, scope AUDIT_ERROR)', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  const throwing = new Proxy({ ...art }, { get(target, key) { if (key === 'ledger') throw new Error('secret=/Users/op'); return Reflect.get(target, key); } });
  const a = audit(x.r.manifest!, throwing);
  assert.deepEqual([a.verdict, a.scope], ['NOT_PROVEN', 'AUDIT_ERROR']);
  assert.ok(a.rules.every((r) => r.verdict === 'NOT_PROVEN' && r.reasons.length === 1 && r.reasons[0] === AUDIT_INTERNAL_ERROR));
  assert.deepEqual([a.measured, a.productionAuthenticity, a.realOsProof, a.humanFinalReview, a.executionPermission], [false, 'NOT_PROVEN', 'NOT_PROVEN', 'PENDING', 'NOT_GRANTED']);
  assert.ok(!JSON.stringify(a).includes('secret'));
  const exp = audit(x.r.manifest!, art, { expected: { get headSha(): string { throw new Error('x'); } } });
  assert.deepEqual([exp.verdict, exp.scope], ['NOT_PROVEN', 'AUDIT_ERROR']);
  assert.equal(audit(undefined, {}).scope, 'INVALID_MANIFEST', 'an absent manifest is still the schema FAIL, not an internal error');
});

test('WP-0 harness: a complete collection is COMPLETE with no code; the evidence verdict equals the audit (NOT_PROVEN for the request-declared executable, FAIL passes through); a refused preflight is NOT_COLLECTED and NOT_PROVEN', async (t) => {
  const x = await synthRun(t);
  assert.deepEqual([x.r.evidenceStatus, x.r.postExecutionErrorCodes, x.r.degradedEvidence, x.r.audit?.verdict], ['COMPLETE', [], undefined, 'NOT_PROVEN']);
  assert.deepEqual(x.r.audit!.rules.filter((r) => r.verdict !== 'PASS').map((r) => [r.id, r.reasons]), [['A10', ['lima_executable_provenance_request_declared']]]);
  assert.equal(harnessEvidenceVerdict(x.r), 'NOT_PROVEN');
  // A complete collection whose audit FAILs (another golden value expected) reads FAIL.
  const failing = await synthRun(t, {}, { goldenDigest: `sha256:${'0'.repeat(64)}` });
  assert.deepEqual([failing.r.evidenceStatus, failing.r.audit?.verdict, harnessEvidenceVerdict(failing.r)], ['COMPLETE', 'FAIL', 'FAIL']);
  assert.equal(harnessEvidenceVerdict({ ...x.r }), 'NOT_PROVEN', 'a copy is not an issued result');
  assert.equal(harnessEvidenceVerdict({ evidenceStatus: 'COMPLETE', postExecutionErrorCodes: [], manifest: {}, audit: { verdict: 'PASS' } }), 'NOT_PROVEN');
  const p = await executeReferenceProbeHarness(x.request);
  assert.deepEqual([p.stage, p.evidenceStatus, p.postExecutionErrorCodes, p.degradedEvidence], ['PREFLIGHT_REFUSED', 'NOT_COLLECTED', [], undefined]);
  assert.equal(harnessEvidenceVerdict(p), 'NOT_PROVEN');
});

test('WP-0 harness: a throwing environment fact after a finished run: no manifest, a valid degraded record that keeps the run, the digests and UNKNOWN / OPERATOR_REQUIRED', async (t) => {
  const env = { get hostOs(): never { throw new Error('secret=/Users/op/.ssh'); } };
  const x = await synthRun(t, { environment: () => env as never });
  const r = x.r;
  assert.deepEqual([r.stage, r.executionError, r.postExecutionError, r.evidenceStatus, r.postExecutionErrorCodes, r.manifest, r.audit],
    ['EXECUTED', 'NONE', 'COLLECTION_OR_AUDIT_THREW', 'COLLECTION_ERROR', ['ENVIRONMENT_FACT_THREW'], undefined, undefined]);
  assert.equal(r.report?.result, 'RUN_FINISHED', 'the execution result is kept');
  const d = r.degradedEvidence!;
  assert.deepEqual(degradedEvidenceSchemaRules(d), []);
  assert.equal(d.schema, DEGRADED_EVIDENCE_SCHEMA);
  assert.deepEqual(d.execution, { stage: 'EXECUTED', executeCalls: 1, executionError: 'NONE', reportResult: 'RUN_FINISHED' });
  assert.deepEqual([d.processState, d.recovery, d.auditVerdict, d.evidenceClass, d.productMeasuredEvidence], ['UNKNOWN', 'OPERATOR_REQUIRED', 'NOT_PROVEN', 'SYNTHETIC_PIPELINE', false]);
  // Collection continued: every run artifact was collected before the fact failed.
  assert.deepEqual(d.artifacts.map((a) => [a.role, a.status]), [['authorization', 'COLLECTED'], ['preflight', 'COLLECTED'], ['orchestrator-report', 'COLLECTED'], ['registry', 'COLLECTED'], ['ledger', 'COLLECTED'], ['journal', 'COLLECTED']]);
  assert.equal(d.artifacts.find((a) => a.role === 'journal')!.sha256, sha(x.artifacts.journal!));
  assert.equal(harnessEvidenceVerdict(r), 'NOT_PROVEN');
  assert.ok(!JSON.stringify(r).includes('secret'));
  // An execution error with the same fact failure: the degraded record never assumes a success (mutation M21).
  const both = await synthRun(t, { execute: async () => { throw new Error('boom'); }, environment: () => env as never });
  const e = both.r.degradedEvidence!;
  assert.deepEqual(degradedEvidenceSchemaRules(e), []);
  assert.deepEqual(e.execution, { stage: 'EXECUTION_ERROR', executeCalls: 1, executionError: 'EXECUTE_THREW', reportResult: 'NONE' });
  assert.equal(e.artifacts.find((a) => a.role === 'orchestrator-report')!.status, 'MISSING');
  assert.deepEqual([both.r.stage, both.r.executionError, both.r.report], ['EXECUTION_ERROR', 'EXECUTE_THREW', undefined]);
  const timing = await synthRun(t, { timing: () => { throw new Error('t'); } });
  assert.deepEqual([timing.r.postExecutionErrorCodes, timing.r.manifest], [['TIMING_FACT_THREW'], undefined]);
  assert.deepEqual(degradedEvidenceSchemaRules(timing.r.degradedEvidence), []);
});

test('WP-0 harness: an execution error with a throwing artifact port: every artifact still tried, fixed codes, the error kept, never PASS (no success assumed)', async (t) => {
  let calls = 0;
  const asked: string[] = [];
  const x = await synthRun(t, { execute: async () => { calls += 1; throw new Error('boom secret'); }, artifact: (role) => { asked.push(role); throw new Error('disk gone'); } });
  assert.equal(calls, 1);
  assert.deepEqual(asked, ['registry', 'ledger', 'journal'], 'each artifact is tried after the one before failed');
  const r = x.r;
  assert.deepEqual([r.stage, r.executionError, r.evidenceStatus, r.postExecutionErrorCodes], ['EXECUTION_ERROR', 'EXECUTE_THREW', 'COLLECTION_ERROR', ['ARTIFACT_PORT_THREW']]);
  assert.equal(r.manifest?.outcome.result, 'EXECUTION_ERROR');
  assert.deepEqual([r.manifest?.outcome.processState, r.manifest?.outcome.recovery], ['UNKNOWN', 'OPERATOR_REQUIRED']);
  assert.notEqual(r.audit?.verdict, 'PASS');
  assert.equal(harnessEvidenceVerdict(r), 'NOT_PROVEN');
  assert.equal(r.degradedEvidence, undefined, 'a manifest was built; the degraded record is only for no manifest');
  // One failing artifact does not stop the others.
  const one = await synthRun(t, { artifact: (role) => { if (role === 'registry') throw new Error('x'); return { role, failure: 'MISSING' as const }; } });
  assert.deepEqual(one.r.manifest!.artifacts.filter((a) => ['registry', 'ledger', 'journal'].includes(a.role)).map((a) => a.status), ['UNREADABLE', 'MISSING', 'MISSING']);
  // An answer outside the closed form (another role, extra fields, both bytes and a failure) is ARTIFACT_PORT_INVALID.
  const bad = await synthRun(t, { artifact: (role) => ({ role, bytes: new Uint8Array([1]), failure: 'LOCKED' }) as never });
  assert.deepEqual(bad.r.postExecutionErrorCodes, ['ARTIFACT_PORT_INVALID']);
  assert.deepEqual(bad.r.manifest!.artifacts.filter((a) => ['registry', 'ledger', 'journal'].includes(a.role)).map((a) => a.status), ['UNREADABLE', 'UNREADABLE', 'UNREADABLE']);
  const seal = await synthRun(t, { commandsAfterSeal: () => { throw new Error('x'); } });
  assert.deepEqual([seal.r.postExecutionErrorCodes, seal.r.manifest?.outcome.fence.commandsAfterSeal, harnessEvidenceVerdict(seal.r)], [['COMMANDS_AFTER_SEAL_THREW'], null, 'NOT_PROVEN']);
});

test('WP-0 harness: a rejected manifest is MANIFEST_REJECTED with a degraded record; the degraded schema is closed and fail-closed', async (t) => {
  const x = await synthRun(t, { environment: () => ({ headSha: OBSERVATION.headSha, hostOs: 'windows', hostArch: 'arm64', nodeVersionDigest: null, limaVersionDigest: null, hostClockSource: 'VIRTUAL_TEST_CLOCK', clockUncertaintyMs: 0 }) as never });
  assert.deepEqual([x.r.evidenceStatus, x.r.postExecutionErrorCodes, x.r.postExecutionError, x.r.manifest], ['COLLECTION_ERROR', ['MANIFEST_REJECTED'], 'NONE', undefined]);
  assert.ok(x.r.manifestRules.includes('environment_host_os_invalid'));
  const d = x.r.degradedEvidence!;
  assert.deepEqual(degradedEvidenceSchemaRules(d), []);
  const tamper = (f: (v: Record<string, any>) => void) => { const v = structuredClone(d) as Record<string, any>; f(v); return degradedEvidenceSchemaRules(v); };
  for (const [f, r] of [
    [(v: Record<string, any>) => { v.processState = 'REPORTED_ENDED'; }, 'degraded_claim_not_fail_closed'],
    [(v: Record<string, any>) => { v.auditVerdict = 'PASS'; }, 'degraded_claim_not_fail_closed'],
    [(v: Record<string, any>) => { v.codes = []; }, 'degraded_codes_invalid'],
    [(v: Record<string, any>) => { v.codes = ['SOMETHING']; }, 'degraded_codes_invalid'],
    [(v: Record<string, any>) => { v.execution.executionError = 'EXECUTE_THREW'; }, 'degraded_execution_invalid'],
    [(v: Record<string, any>) => { v.artifacts[3].sha256 = 'x'; }, 'degraded_artifacts_invalid'],
    [(v: Record<string, any>) => { v.productMeasuredEvidence = true; }, 'degraded_constants_invalid'],
    [(v: Record<string, any>) => { v.evidenceStatus = 'COMPLETE'; }, 'degraded_status_not_collection_error'],
    [(v: Record<string, any>) => { v.message = 'x'; }, 'degraded_fields_not_closed'],
  ] as const) assert.ok(tamper(f).includes(r), r);
  assert.equal(new Set(POST_EXECUTION_ERROR_CODES).size, POST_EXECUTION_ERROR_CODES.length);
});

// --- HD-0036-A3: Journal Executable Provenance Closure ---------------------------------------------------------------
// The six failure cases found after HD-0036-A2 (each PASSed the whole audit at 81f89af with the chain recomputed and the
// manifest sealed again), kept as regression tests, and the executable provenance rules.
const LIMACTL = CONTEXT.limactlPath;
const DECLARED = { ...EXPECTED, limaExecutablePath: LIMACTL, limaExecutableProvenance: 'REQUEST_DECLARED' as const };
const notPass = (a: EvidenceAuditReport) => a.rules.filter((r) => r.verdict !== 'PASS').map((r) => [r.id, r.verdict, [...r.reasons].sort()]);

test('HD-0036-A3 reproduction: the six tampered journals that PASSed at 81f89af are now FAIL or NOT_PROVEN in A10 (chain recomputed, manifest sealed again)', async (t) => {
  const x = await synthRun(t);
  const m = x.r.manifest!;
  const art = handed(x);
  const vm = x.fixture.execution.record.execution.executionVmName;
  const cases: [string, (c: string, i: number) => string, 'FAIL' | 'NOT_PROVEN', string][] = [
    ['unapproved executable', (c) => c.replace(LIMACTL, '/tmp/evil/bin/limactl'), 'FAIL', 'journal_executable_not_expected'],
    ['mixed executables', (c, i) => (i === 3 ? c.replace(LIMACTL, '/usr/local/bin/limactl') : c), 'FAIL', 'journal_executable_mixed'],
    ['create config path', (c) => (c.split(' ')[1] === 'create' ? c.replace(/ \/\S+\.yaml$/, ' /etc/evil.yaml') : c), 'NOT_PROVEN', 'journal_create_config_path_invalid'],
    ['copy destination', (c) => (c.split(' ')[1] === 'copy' ? c.replace(/:\/tmp\/\S+$/, ':/root/.ssh') : c), 'NOT_PROVEN', 'journal_copy_destination_invalid'],
    ['shell OS operation', (c) => (c.includes('agent run-trial') ? `${LIMACTL} shell --workdir / ${vm} sudo -n /bin/rm -rf /` : c), 'NOT_PROVEN', 'journal_shell_operation_not_allowed'],
    ['shell Agent operation', (c) => (c.includes('agent run-trial') ? c.replace('run-trial', 'dump-secrets') : c), 'NOT_PROVEN', 'journal_shell_operation_not_allowed'],
  ];
  for (const [name, f, verdict, reason] of cases) {
    const j = rechainJournal(art.journal!, f);
    assert.notDeepEqual(j, art.journal, name);
    for (const expected of [EXPECTED, DECLARED]) {
      const a = audit(withJournal(m, j), { ...art, journal: j }, { expected });
      const a10 = rule(a, 'A10');
      assert.notEqual(a.verdict, 'PASS', name);
      assert.notEqual(a10.verdict, 'PASS', name);
      // Without an expected path, a consistent unapproved executable is not provable either way (NOT_PROVEN, not PASS).
      const want = name === 'unapproved executable' && expected === EXPECTED ? ['NOT_PROVEN', 'lima_executable_expected_not_supplied'] : [verdict, reason];
      assert.equal(a10.verdict, want[0], `${name}: ${JSON.stringify(a10)}`);
      assert.ok(a10.reasons.includes(want[1] as string), `${name}: ${JSON.stringify(a10)}`);
      assert.equal(a.verdict, a10.verdict === 'FAIL' ? 'FAIL' : a.verdict, name);
    }
  }
  // A copy source outside the trial's staging directory.
  const src = rechainJournal(art.journal!, (c) => (c.split(' ')[1] === 'copy' ? c.replace(/ -r \S+ /, ' -r /Users/op/.ssh ') : c));
  assert.ok(rule(audit(withJournal(m, src), { ...art, journal: src }, { expected: DECLARED }), 'A10').reasons.includes('journal_copy_source_invalid'));
});

test('HD-0036-A3 executable provenance: no expected path NOT_PROVEN, a request-declared match NOT_PROVEN (no provenance), a mismatch FAIL, an invalid expectation NOT_PROVEN', async (t) => {
  const x = await synthRun(t);
  const m = x.r.manifest!;
  const art = handed(x);
  assert.deepEqual(notPass(audit(m, art)), [['A10', 'NOT_PROVEN', ['lima_executable_expected_not_supplied']]]);
  assert.deepEqual(notPass(audit(m, art, { expected: DECLARED })), [['A10', 'NOT_PROVEN', ['lima_executable_provenance_request_declared']]]);
  const mismatch = audit(m, art, { expected: { ...DECLARED, limaExecutablePath: '/usr/local/bin/limactl' } });
  assert.deepEqual([mismatch.verdict, notPass(mismatch)], ['FAIL', [['A10', 'FAIL', ['journal_executable_not_expected', 'lima_executable_provenance_request_declared']]]]);
  // A claimed trusted identity is not issued by anything in this scope: never PASS.
  assert.deepEqual(notPass(audit(m, art, { expected: { ...DECLARED, limaExecutableProvenance: 'TRUSTED_INDEPENDENT' } })), [['A10', 'NOT_PROVEN', ['lima_executable_trusted_identity_not_available']]]);
  for (const bad of ['limactl', '/a/../limactl', '', '/x y/limactl'])
    assert.deepEqual(notPass(audit(m, art, { expected: { ...DECLARED, limaExecutablePath: bad } })), [['A10', 'NOT_PROVEN', ['lima_executable_expected_invalid']]], bad);
  // A journal executable that is not a safe absolute path.
  const rel = rechainJournal(art.journal!, (c) => c.replace(LIMACTL, 'limactl'));
  assert.ok(rule(audit(withJournal(m, rel), { ...art, journal: rel }, { expected: DECLARED }), 'A10').reasons.includes('journal_executable_form_invalid'));
  // The harness passes the request's Lima path as REQUEST_DECLARED (never as trusted).
  assert.equal(declaredLimaExecutablePath(CONTEXT), LIMACTL);
  assert.equal(declaredLimaExecutablePath({ ...CONTEXT, limactlPath: 'relative/limactl' }), undefined);
  assert.equal(declaredLimaExecutablePath(undefined), undefined);
  assert.deepEqual(x.r.audit!.rules.find((r) => r.id === 'A10')!.reasons, ['lima_executable_provenance_request_declared']);
  assert.equal(x.r.audit!.executableProvenance, 'NOT_PROVEN');
  // A request whose own Lima path differs from the journal's: FAIL (the journal is checked against the request).
  const other = await synthRun(t);
  const j = rechainJournal(other.artifacts.journal!, (c) => c.replace(LIMACTL, '/opt/other/bin/limactl'));
  const o = audit(withJournal(other.r.manifest!, j), { ...handed(other), journal: j }, { expected: DECLARED });
  assert.deepEqual([o.verdict, rule(o, 'A10').verdict], ['FAIL', 'FAIL']);
});

test('HD-0036-A3 grammar: every command of the synthetic journal and of the existing builders is accepted, the seven forms all occur, and the guest constants equal the builders', async (t) => {
  const x = await synthRun(t);
  const vm = x.fixture.execution.record.execution.executionVmName;
  const trial = x.fixture.execution.record.execution.stagingTrialId;
  const commands = new TextDecoder().decode(x.artifacts.journal!).trimEnd().split('\n').map((l) => JSON.parse(l) as { command?: string }).flatMap((r) => (r.command === undefined ? [] : [r.command]));
  const forms = new Set<string>();
  for (const c of commands) {
    const g = checkJournalCommandGrammar(c, { vmName: vm, stagingTrialId: trial });
    assert.equal(g.rule, undefined, c);
    assert.equal(g.executable, LIMACTL);
    forms.add(g.form);
  }
  assert.deepEqual([...forms].sort(), [...JOURNAL_COMMAND_FORMS].sort());
  // The 19 transfer commands as the existing builders make them (Execution Binding), joined as the journal records them.
  for (const step of x.fixture.execution.transferSteps) assert.equal(checkJournalCommandGrammar(step.command.argv.join(' '), { vmName: vm, stagingTrialId: trial }).rule, undefined, step.name);
  for (const op of ['version', 'list'] as const) {
    const b = buildLimaCommand(CONTEXT, op);
    assert.ok(b.ok && checkJournalCommandGrammar(b.command.argv.join(' '), { vmName: vm, stagingTrialId: trial }).rule === undefined, op);
  }
  for (const op of ['start', 'delete'] as const) {
    const b = buildLimaCommand(CONTEXT, op, { vmName: vm });
    assert.ok(b.ok && checkJournalCommandGrammar(b.command.argv.join(' '), { vmName: vm, stagingTrialId: trial }).rule === undefined, op);
  }
  const create = buildLimaCommand(CONTEXT, 'create', { vmName: vm, configPath: `/Users/op/.prc-private/configs/${vm}.yaml` });
  assert.ok(create.ok && checkJournalCommandGrammar(create.command.argv.join(' '), { vmName: vm, stagingTrialId: trial }).rule === undefined);
  // The duplicated guest constants equal the builders' (no import from the audit; pinned here).
  assert.equal(JOURNAL_GUEST_STAGE_PREFIX, `${GUEST_STAGE_PARENT}/${GUEST_STAGE_PREFIX}`);
  assert.equal(JOURNAL_GUEST_AGENT_DIR, GUEST_AGENT_DIR);
  assert.equal(`${JOURNAL_GUEST_AGENT_DIR}/agent`, GUEST_AGENT_PATH);
  assert.deepEqual([...JOURNAL_AGENT_OPERATIONS], [...AGENT_OPERATIONS]);
  assert.deepEqual([...JOURNAL_BOOTSTRAP_FILES], [...BOOTSTRAP_AGENT_FILES]);
  assert.equal(JOURNAL_RUNTIME_ARCHIVE, BOOTSTRAP_RUNTIME_ARCHIVE);
  assert.deepEqual([GUEST_INSTALL_BINARY, GUEST_SHA256SUM_BINARY], ['/usr/bin/install', '/usr/bin/sha256sum']);
  // Each closed element refuses one changed word (another VM, trial, mode, file, operation, flag) and an unknown context.
  const ctx = { vmName: vm, stagingTrialId: trial };
  for (const [c, rule] of [
    [`${LIMACTL} start --tty=false prc-ffffffffffffffff`, 'journal_command_form_unknown'],
    [`${LIMACTL} delete ${vm}`, 'journal_command_form_unknown'],
    [`${LIMACTL} create --tty=false --name ${vm} /Users/op/configs/prc-ffffffffffffffff.yaml`, 'journal_create_config_path_invalid'],
    [`${LIMACTL} create --tty=false --name ${vm} /${vm}.yaml`, 'journal_create_config_path_invalid'],
    [`${LIMACTL} copy --backend=rsync -r /s/${trial} ${vm}:/tmp/phantom-stage-${trial}`, 'journal_command_form_unknown'],
    [`${LIMACTL} copy --backend=scp -r /s/other ${vm}:/tmp/phantom-stage-${trial}`, 'journal_copy_source_invalid'],
    [`${LIMACTL} copy --backend=scp -r /s/${trial} ${vm}:/tmp/phantom-stage-other`, 'journal_copy_destination_invalid'],
    [`${LIMACTL} shell --workdir / ${vm} sudo -n /usr/bin/install -o root -g root -m 0555 -D /tmp/phantom-stage-${trial}/bootstrap/main.ts /opt/phantom/agent/main.ts`, 'journal_shell_operation_not_allowed'],
    [`${LIMACTL} shell --workdir / ${vm} sudo -n /usr/bin/sha256sum -- /etc/shadow`, 'journal_shell_operation_not_allowed'],
    [`${LIMACTL} shell --workdir / ${vm} sudo -n /opt/phantom/agent/agent run-trial /tmp/phantom-stage-other/agent-request.json`, 'journal_shell_operation_not_allowed'],
    [`${LIMACTL} shell --workdir /tmp ${vm} sudo -n /opt/phantom/agent/agent run-trial /tmp/phantom-stage-${trial}/agent-request.json`, 'journal_command_form_unknown'],
    [`${LIMACTL} stop ${vm}`, 'journal_command_operation_unknown'],
  ] as const) assert.equal(checkJournalCommandGrammar(c, ctx).rule, rule, c);
  assert.equal(checkJournalCommandGrammar(`${LIMACTL} --version`, { vmName: undefined, stagingTrialId: trial }).rule, 'journal_command_context_unavailable');
  // checkJournalCommands: no command, no executable judgement; commands always leave the provenance unproven.
  assert.deepEqual(checkJournalCommands([], { ...ctx, expectedPath: LIMACTL, provenance: 'REQUEST_DECLARED' }), { fail: [], unproven: [] });
  assert.deepEqual(checkJournalCommands([`${LIMACTL} --version`], { ...ctx, expectedPath: LIMACTL, provenance: 'REQUEST_DECLARED' }), { fail: [], unproven: ['lima_executable_provenance_request_declared'] });
});
