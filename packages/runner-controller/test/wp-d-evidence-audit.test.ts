// HD-0034 WP-D4: the Automated Evidence Audit (reference-probe-evidence-audit.ts), rules A1-A15, each in the PASS,
// FAIL and NOT_PROVEN directions where the rule has them. The evidence comes from synthetic TEST runs through the
// harness (TEST orchestrator wiring, FAKE process primitive, VirtualWorld clock, fresh registry / staging test roots of
// the existing fixture, removed after the test) and is then tampered in memory. Nothing starts a program, nothing is
// written by this file. A PASS here is "the synthetic pipeline evidence is consistent", never a measured result.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { LEDGER_FILE_NAME } from '../src/ledger-store.ts';
import { OWNERSHIP_JOURNAL_FILE_NAME } from '../src/ownership-journal.ts';
import { referenceProbeAuthorizationV2EnvelopeBytes } from '../src/reference-probe-authorization-v2.ts';
import { auditReferenceProbeEvidence, journalCommandExpectation, replayRegistryChain, vmNamesOfCommands, type EvidenceAuditInput, type EvidenceAuditReport } from '../src/reference-probe-evidence-audit.ts';
import { EXECUTABLE_IDENTITY_OBSERVATION_SCHEMA, assessLimaExecutableIdentity } from '../src/reference-probe-executable-identity.ts';
import { buildLedgerRecord, checkAppend, serializeLedgerRecord, type LedgerRecord, type LedgerView } from '../src/ledger.ts';
import { bindReferenceProbeExecution, type ReferenceProbeExecutionBindingResult } from '../src/reference-probe-execution-binding.ts';
import { runReferenceProbeHarnessCore, type ReferenceProbeHarnessPorts, type ReferenceProbeHarnessResult } from '../src/reference-probe-execution-harness.ts';
import { commandRecordsFromJournal, evidenceManifestDigest, readAuthorizationFacts, referenceProbeEvidenceSummary, type EvidenceArtifactRole, type ReferenceProbeEvidenceManifest } from '../src/reference-probe-evidence-manifest.ts';
import { issueTestReferenceProbeOrchestratorCapabilities, runReferenceProbeCore, type ReferenceProbeRunRequest } from '../src/reference-probe-orchestrator.ts';
import type { RootFact } from '../src/reference-probe-production-config.ts';
import { REGISTRY_FILE_NAME } from '../src/run-registry.ts';
import { fakeConfigFactPortForTests, issueReferenceProbeHarnessPortsForTests } from '../src/testing/reference-probe-readiness-for-tests.ts';
import { referenceProbeCapabilitiesForTests, runReferenceProbeForTests } from '../src/testing/reference-probe-orchestrator-for-tests.ts';
import { CONTEXT } from './support/lima-fakes.ts';
import { OBSERVATION, T0, TIMEOUTS, envelopeOf, executionInput, guestAnswers, isTransfer, payloadOf, stepNameOf } from './support/reference-probe-c3c4-fixtures.ts';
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

// A synthetic TEST run through the harness; returns the result and the artifact bytes handed to the auditor.
async function synthRun(t: TestContext, mode: 'normal' | 'unknown_ownership' | 'timed_out' = 'normal') {
  const h = harness(t);
  seq += 1;
  const tag = `${process.pid}-a${seq}`;
  const ctx = { ...CONTEXT, limaHome: `/private/tmp/phantom-rc-lima-home-${tag}` };
  const configDir = `/private/tmp/phantom-rc-vm-config-root-${tag}`;
  const evidenceRoot = `${TMP}/phantom-rc-evidence-root-${tag}`;
  const input = executionInput({ probeRunId: PROBE_RUN_ID, transfer: { lima: ctx, stagingRoot: path.join(h.stagingRoot, PROBE_RUN_ID), timeoutsMs: TIMEOUTS } }, h.fixture.plan);
  const execution = bindReferenceProbeExecution(input) as Extract<ReferenceProbeExecutionBindingResult, { ok: true }>;
  assert.ok(execution.ok);
  const fixture = { ...h.fixture, input, execution };
  const answers = guestAnswers(execution);
  h.primitive.behaviour = (spec) => (isTransfer(spec) ? (mode === 'unknown_ownership' && stepNameOf(execution, spec) === 'agent:run-trial' ? { startUnknown: true } : answers(spec)) : undefined);
  const envelope = referenceProbeAuthorizationV2EnvelopeBytes(envelopeOf(h.key, payloadOf(fixture, h.key)))!;
  const run: ReferenceProbeRunRequest = { ...h.request, envelopeBytes: envelope, executionInput: input, limaContext: ctx, configDir };
  const facts: Record<string, RootFact> = { [h.registryRoot]: lfact(h.registryRoot), [h.stagingRoot]: lfact(h.stagingRoot), [evidenceRoot]: synthetic(evidenceRoot), [configDir]: synthetic(configDir), [ctx.limaHome]: synthetic(ctx.limaHome) };
  const runDir = path.join(h.registryRoot, 'runs', PROBE_RUN_ID);
  const file = (role: 'registry' | 'ledger' | 'journal') => (role === 'registry' ? path.join(h.registryRoot, REGISTRY_FILE_NAME) : path.join(runDir, role === 'ledger' ? LEDGER_FILE_NAME : OWNERSHIP_JOURNAL_FILE_NAME));
  let execute = (req: ReferenceProbeRunRequest) => runReferenceProbeForTests(req, h.context);
  if (mode === 'timed_out') {
    const caps = referenceProbeCapabilitiesForTests(h.context);
    const hang = new Promise<never>(() => undefined);
    const controlled = issueTestReferenceProbeOrchestratorCapabilities({ ...caps, startRun: async (i, e) => { await caps.startRun(i, e); return hang; } });
    execute = (req) => runReferenceProbeCore(req, controlled);
  }
  const ports: ReferenceProbeHarnessPorts = {
    execute, precondition: () => [], configFacts: fakeConfigFactPortForTests({ uid: UID, tmpRoot: TMP, facts }).port, policy: () => ({ policySha256: POLICY }),
    syntheticArchiveSha256: h.context.syntheticRuntimeArchiveSha256, shasumsText: () => undefined, anchors: () => h.context.anchors, referenceEpochMs: () => T0,
    watchdog: { heartbeatTimeoutMs: 30_000, marginMs: 5_000 },
    environment: () => ({ headSha: OBSERVATION.headSha, hostOs: 'darwin', hostArch: 'arm64', nodeVersionDigest: null, limaVersionDigest: null, hostClockSource: 'VIRTUAL_TEST_CLOCK', clockUncertaintyMs: 0 }),
    artifact: (role) => (fs.existsSync(file(role)) ? { role, bytes: new Uint8Array(fs.readFileSync(file(role))) } : { role, failure: 'MISSING' }),
    commandsAfterSeal: () => 0,
    timing: () => undefined,
  };
  const r: ReferenceProbeHarnessResult = await h.world.run(runReferenceProbeHarnessCore({ run, evidenceRoot, expected: { headSha: OBSERVATION.headSha, goldenDigest: GOLDEN, humanGateDigest: HUMAN_GATE },
    observed: { goldenDigest: GOLDEN, humanGateDigest: HUMAN_GATE } }, issueReferenceProbeHarnessPortsForTests(ports)));
  assert.ok(r.manifest !== undefined, JSON.stringify(r.manifestRules));
  const artifacts: Partial<Record<EvidenceArtifactRole, Uint8Array>> = { authorization: envelope };
  for (const role of ['registry', 'ledger', 'journal'] as const) if (fs.existsSync(file(role))) artifacts[role] = new Uint8Array(fs.readFileSync(file(role)));
  return { h, r, m: r.manifest!, artifacts, envelope, fixture, payload: payloadOf(fixture, h.key), key: h.key };
}

// The artifact bytes the harness recorded (preflight and report are rebuilt from the result itself).
function handed(x: Awaited<ReturnType<typeof synthRun>>): Partial<Record<EvidenceArtifactRole, Uint8Array>> {
  const enc = (v: unknown) => new TextEncoder().encode(`${canonical(JSON.parse(JSON.stringify(v)))}\n`);
  return { ...x.artifacts, preflight: enc(x.r.preflight), 'orchestrator-report': enc(x.r.report) };
}
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
}
// A tampered manifest, sealed again (the digest then holds; the content is what the other rules check).
function reseal(m: ReferenceProbeEvidenceManifest, f: (x: Record<string, any>) => void): ReferenceProbeEvidenceManifest {
  const x = structuredClone(m) as Record<string, any>;
  f(x);
  x.integrity = { manifestDigest: evidenceManifestDigest(x) };
  return x as ReferenceProbeEvidenceManifest;
}
// Replaces one artifact's bytes and its record (sha / size), then seals again.
function withArtifact(m: ReferenceProbeEvidenceManifest, role: EvidenceArtifactRole, bytes: Uint8Array): ReferenceProbeEvidenceManifest {
  return reseal(m, (x) => { const a = x.artifacts.find((y: { role: string }) => y.role === role); a.status = 'COLLECTED'; a.sha256 = sha(bytes); a.bytes = bytes.length; });
}
const audit = (manifest: unknown, artifacts: EvidenceAuditInput['artifacts'], over: Partial<EvidenceAuditInput> = {}): EvidenceAuditReport =>
  auditReferenceProbeEvidence({ manifest, artifacts, expected: EXPECTED, submittedAs: 'SYNTHETIC_PIPELINE', ...over });
const rule = (r: EvidenceAuditReport, id: string) => r.rules.find((x) => x.id === id)!;
function expectRule(r: EvidenceAuditReport, id: string, verdict: string, reason: string) {
  const x = rule(r, id);
  assert.equal(x.verdict, verdict, `${id}: ${JSON.stringify(x)}`);
  assert.ok(x.reasons.some((s) => s === reason || s.startsWith(`${reason}:`) || s.startsWith(reason)), `${id}: ${JSON.stringify(x.reasons)} lacks ${reason}`);
  assert.equal(r.verdict === 'PASS', false, 'never PASS with a FAIL or NOT_PROVEN rule');
  if (verdict === 'FAIL') assert.equal(r.verdict, 'FAIL');
}

// HD-0036-A3: A10 cannot pass any more for a journal with commands: the Lima executable has no independently trusted
// identity in this scope. Every other rule still PASSes the consistent synthetic run; A10 is NOT_PROVEN for exactly the
// executable provenance (no expected path, a request-declared path, or a claimed trusted identity that does not exist).
test('D4 baseline (HD-0036-A3): a complete synthetic run passes the 14 other rules; A10 is NOT_PROVEN only because the Lima executable provenance cannot be proven; nothing measured, nothing authentic, the Human Final Review pending', async (t) => {
  const x = await synthRun(t);
  const a = audit(x.m, handed(x));
  assert.equal(a.verdict, 'NOT_PROVEN');
  assert.deepEqual(a.rules.filter((y) => y.verdict !== 'PASS').map((y) => [y.id, y.verdict, y.reasons]), [['A10', 'NOT_PROVEN', ['lima_executable_expected_not_supplied']]]);
  assert.deepEqual(a.rules.map((y) => y.id), ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15']);
  assert.deepEqual([a.scope, a.measured, a.productionAuthenticity, a.realOsProof, a.executableProvenance, a.humanFinalReview, a.executionPermission],
    ['SYNTHETIC_PIPELINE_CONSISTENCY', false, 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN', 'PENDING', 'NOT_GRANTED']);
  // A request-declared expected path that matches the journal is still not provenance.
  const declared = audit(x.m, handed(x), { expected: { ...EXPECTED, limaExecutablePath: CONTEXT.limactlPath, limaExecutableProvenance: 'REQUEST_DECLARED' } });
  assert.deepEqual(declared.rules.filter((y) => y.verdict !== 'PASS').map((y) => [y.id, y.verdict, y.reasons]), [['A10', 'NOT_PROVEN', ['lima_executable_provenance_request_declared']]]);
  // A caller that merely claims a trusted identity gets no PASS either (nothing issues one in this scope).
  const claimed = audit(x.m, handed(x), { expected: { ...EXPECTED, limaExecutablePath: CONTEXT.limactlPath, limaExecutableProvenance: 'TRUSTED_INDEPENDENT' } });
  assert.deepEqual(claimed.rules.filter((y) => y.verdict !== 'PASS').map((y) => [y.id, y.verdict, y.reasons]), [['A10', 'NOT_PROVEN', ['lima_executable_trusted_identity_not_available']]]);
  // The harness's own automated audit agrees (it passes the request's Lima path as REQUEST_DECLARED).
  assert.equal(x.r.audit?.verdict, 'NOT_PROVEN');
  assert.deepEqual(x.r.audit!.rules.filter((y) => y.verdict !== 'PASS').map((y) => [y.id, y.reasons]), [['A10', ['lima_executable_provenance_request_declared']]]);
});

test('D4 A1 / A12: a definitely missing required artifact is FAIL; unreadable, locked or not handed over is NOT_PROVEN; a collection failure is never a pass', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  const missing = reseal(x.m, (m) => { const a = m.artifacts.find((y: { role: string }) => y.role === 'ledger'); a.status = 'MISSING'; a.sha256 = null; a.bytes = null; m.collection.failures = ['ledger']; });
  const { ledger: _l, ...noLedger } = art;
  expectRule(audit(missing, noLedger), 'A1', 'FAIL', 'required_artifact_missing:ledger');
  expectRule(audit(missing, noLedger), 'A12', 'NOT_PROVEN', 'collection_failure:ledger');
  const na = reseal(x.m, (m) => { const a = m.artifacts.find((y: { role: string }) => y.role === 'journal'); a.status = 'NOT_APPLICABLE'; a.sha256 = null; a.bytes = null; });
  const { journal: _j, ...noJournal } = art;
  expectRule(audit(na, noJournal), 'A1', 'FAIL', 'required_artifact_declared_not_applicable:journal');
  const locked = reseal(x.m, (m) => { const a = m.artifacts.find((y: { role: string }) => y.role === 'registry'); a.status = 'LOCKED'; a.sha256 = null; a.bytes = null; m.collection.failures = ['registry']; });
  const { registry: _r, ...noRegistry } = art;
  expectRule(audit(locked, noRegistry), 'A1', 'NOT_PROVEN', 'required_artifact_locked:registry');
  expectRule(audit(x.m, noLedger), 'A1', 'NOT_PROVEN', 'artifact_bytes_not_supplied:ledger');
  // The failure list must match the records.
  expectRule(audit(reseal(x.m, (m) => { m.collection.failures = ['ledger']; }), art), 'A12', 'FAIL', 'collection_failures_inconsistent');
});

test('D4 A2: a changed artifact byte, a manifest changed without its digest, and an invalid manifest are FAIL', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  const flipped = new Uint8Array(art.ledger!);
  flipped[10] = flipped[10]! ^ 1;
  expectRule(audit(x.m, { ...art, ledger: flipped }), 'A2', 'FAIL', 'artifact_digest_mismatch:ledger');
  const changed = structuredClone(x.m) as Record<string, any>;
  changed.outcome.recovery = 'OPERATOR_REQUIRED';
  const r = audit(changed, art);
  expectRule(r, 'A2', 'FAIL', 'manifest_digest_mismatch');
  assert.equal(r.scope, 'INVALID_MANIFEST');
  assert.equal(audit({ schema: 'x' }, art).verdict, 'FAIL');
  expectRule(audit(reseal(x.m, (m) => { m.evidenceClass = 'MEASURED'; }), art), 'A2', 'FAIL', 'manifest_schema_invalid');
  const extra = { ...art, 'orchestrator-report': new TextEncoder().encode('x') };
  expectRule(audit(x.m, extra), 'A2', 'FAIL', 'artifact_digest_mismatch:orchestrator-report');
});

test('D4 A3: the authorization scope must match the manifest; another envelope, another head, another trial or run is FAIL; a missing expectation is NOT_PROVEN', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  const other = referenceProbeAuthorizationV2EnvelopeBytes(envelopeOf(x.key, { ...x.payload, nonce: 'fedcba9876543210fedcba9876543210' }))!;
  const swapped = withArtifact(x.m, 'authorization', other);
  expectRule(audit(swapped, { ...art, authorization: other }), 'A3', 'FAIL', 'authorization_digest_mismatch');
  expectRule(audit(swapped, { ...art, authorization: other }), 'A3', 'FAIL', 'nonce_digest_mismatch');
  expectRule(audit(reseal(x.m, (m) => { m.identity.headSha = 'f'.repeat(40); }), art), 'A3', 'FAIL', 'audited_commit_not_head');
  expectRule(audit(reseal(x.m, (m) => { m.identity.stagingTrialId = 'rp-other-trial-0'; }), art), 'A3', 'FAIL', 'staging_trial_id_mismatch');
  expectRule(audit(x.m, art, { expected: { ...EXPECTED, headSha: 'f'.repeat(40) } }), 'A3', 'FAIL', 'head_not_expected_head');
  const { headSha: _h, ...noHead } = EXPECTED;
  expectRule(audit(x.m, art, { expected: noHead }), 'A3', 'NOT_PROVEN', 'expected_head_not_supplied');
  const { authorization: _a, ...noAuth } = art;
  expectRule(audit(x.m, noAuth), 'A3', 'NOT_PROVEN', 'authorization_bytes_not_supplied');
  expectRule(audit(reseal(x.m, (m) => { m.evidenceClass = 'PRODUCTION_CANDIDATE'; }), art, { submittedAs: 'PRODUCTION_CANDIDATE' }), 'A3', 'FAIL', 'synthetic_test_pin_outside_synthetic_evidence');
  expectRule(audit(reseal(x.m, (m) => { m.identity.archivePinMode = 'APPROVED_PIN'; }), art), 'A3', 'FAIL', 'archive_not_approved_pin');
});

test('D4 A4 / A5: a replay attempt, a nonce consumed for another run or not consumed at all is FAIL (from the registry bytes, not from a set in memory)', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  expectRule(audit(reseal(x.m, (m) => { m.outcome.rules = ['nonce_replayed']; }), art), 'A4', 'FAIL', 'nonce_replay_attempt');
  // The registry of another, fresh registry root (clock initialized, no run): the nonce was never consumed there.
  const y = harness(t);
  const empty = new Uint8Array(fs.readFileSync(path.join(y.registryRoot, REGISTRY_FILE_NAME)));
  expectRule(audit(withArtifact(x.m, 'registry', empty), { ...art, registry: empty }), 'A4', 'FAIL', 'nonce_not_consumed');
  expectRule(audit(withArtifact(x.m, 'registry', empty), { ...art, registry: empty }), 'A5', 'FAIL', 'probe_run_not_registered');
  // A registry whose chain is broken.
  const reg = new TextDecoder().decode(art.registry!);
  const broken = new TextEncoder().encode(reg.replace('"seq":0', '"seq":7'));
  expectRule(audit(withArtifact(x.m, 'registry', broken), { ...art, registry: broken }), 'A4', 'FAIL', 'registry_registry_chain_broken');
  assert.ok(replayRegistryChain(reg).ok);
  // The registry line binds the nonce to this run exactly once.
  const replayed = replayRegistryChain(reg);
  assert.ok(replayed.ok);
  const lines = replayed.lines.filter((l) => l.kind.startsWith('RUN_REGISTERED'));
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.data.runId, PROBE_RUN_ID);
});

test('D4 A6 / A7: a torn or broken ledger, a closed claim that the registry does not show, and a broken journal are FAIL; a torn journal is NOT_PROVEN', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  const torn = new Uint8Array([...art.ledger!, ...new TextEncoder().encode('{"partial')]);
  expectRule(audit(withArtifact(x.m, 'ledger', torn), { ...art, ledger: torn }), 'A6', 'FAIL', 'ledger_torn_tail');
  const bad = new TextEncoder().encode(new TextDecoder().decode(art.ledger!).replace('"seq":1', '"seq":5'));
  expectRule(audit(withArtifact(x.m, 'ledger', bad), { ...art, ledger: bad }), 'A6', 'FAIL', 'ledger_');
  expectRule(audit(reseal(x.m, (m) => { m.outcome.finalState = 'recovery_required'; }), art), 'A6', 'FAIL', 'final_state_not_ledger_state');
  const j = new TextDecoder().decode(art.journal!);
  const corrupt = new TextEncoder().encode(j.replace('"seq":0', '"seq":3'));
  expectRule(audit(withArtifact(x.m, 'journal', corrupt), { ...art, journal: corrupt }), 'A7', 'FAIL', 'ownership_journal_corrupt');
  const tornJournal = new TextEncoder().encode(j.slice(0, -1));
  expectRule(audit(withArtifact(x.m, 'journal', tornJournal), { ...art, journal: tornJournal }), 'A7', 'NOT_PROVEN', 'ownership_journal_incomplete');
});

test('D4 A8 / A11: an unresolved ownership is NOT_PROVEN (Human Gate); claiming cleaned with it, or closing without a recovery record, is FAIL', async (t) => {
  const x = await synthRun(t, 'unknown_ownership');
  const art = handed(x);
  const a = audit(x.m, art);
  assert.equal(a.verdict, 'NOT_PROVEN');
  expectRule(a, 'A8', 'NOT_PROVEN', 'ownership_unresolved_human_gate');
  expectRule(a, 'A11', 'NOT_PROVEN', 'operator_recovery_pending');
  expectRule(audit(reseal(x.m, (m) => { m.outcome.ownership = 'ALL_RESOLVED_PER_JOURNAL'; }), art), 'A8', 'FAIL', 'cleaned_claim_with_unresolved_ownership');
  expectRule(audit(reseal(x.m, (m) => { m.outcome.staging = 'REMOVED'; }), art), 'A8', 'FAIL', 'cleaned_claim_with_unresolved_ownership');
  expectRule(audit(reseal(x.m, (m) => { m.outcome.closed = 'CLOSED'; }), art), 'A11', 'FAIL', 'operator_required_but_closed_without_recovery_record');
  const y = await synthRun(t);
  expectRule(audit(reseal(y.m, (m) => { m.outcome.closed = 'NOT_CLOSED'; m.outcome.finalState = null; }), handed(y)), 'A11', 'FAIL', 'recovery_none_but_run_open');
});

test('D4 A9 / A10: a timeout is NOT_PROVEN and never says a process stopped; a command after the fence seal is FAIL; an unobserved fence is NOT_PROVEN', async (t) => {
  const x = await synthRun(t, 'timed_out');
  const art = handed(x);
  const a = audit(x.m, art);
  assert.equal(x.m.outcome.result, 'TIMED_OUT');
  assert.equal(a.verdict, 'NOT_PROVEN', JSON.stringify(a.rules.filter((y) => y.verdict !== 'PASS')));
  expectRule(a, 'A9', 'NOT_PROVEN', 'timed_out_process_state_unknown');
  expectRule(audit(reseal(x.m, (m) => { m.outcome.processState = 'REPORTED_ENDED'; }), art), 'A9', 'FAIL', 'timed_out_with_process_stop_claim');
  expectRule(audit(reseal(x.m, (m) => { m.outcome.recovery = 'NONE'; }), art), 'A9', 'FAIL', 'timed_out_with_cleanup_claim');
  const y = await synthRun(t);
  const art2 = handed(y);
  expectRule(audit(reseal(y.m, (m) => { m.outcome.fence.commandsAfterSeal = 1; }), art2), 'A10', 'FAIL', 'command_after_fence_seal');
  expectRule(audit(reseal(y.m, (m) => { m.outcome.fence.commandsAfterSeal = null; }), art2), 'A10', 'NOT_PROVEN', 'commands_after_seal_not_observed');
  expectRule(audit(reseal(y.m, (m) => { m.outcome.fence = { state: 'OPEN', reason: 'NONE', commandsAfterSeal: null }; }), art2), 'A10', 'FAIL', 'fence_not_sealed_after_run');
  expectRule(audit(reseal(y.m, (m) => { m.commands = m.commands.slice(1).map((c: Record<string, unknown>, i: number) => ({ ...c, seq: i })); }), art2), 'A10', 'FAIL', 'command_records_not_from_journal');
  expectRule(audit(reseal(y.m, (m) => { m.outcome.cancellation = ['hard_deadline']; }), art2), 'A9', 'FAIL', 'hard_deadline_without_timed_out');
});

test('D4 A13 / A14 / A15: changed golden values are FAIL, unknown ones NOT_PROVEN; SYNTHETIC submitted as MEASURED is FAIL; PRODUCTION_CANDIDATE is never PASS; a summary with private values is FAIL', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  expectRule(audit(x.m, art, { expected: { ...EXPECTED, goldenDigest: `sha256:${'0'.repeat(64)}` } }), 'A13', 'FAIL', 'goldenDigest_changed');
  expectRule(audit(x.m, art, { expected: { ...EXPECTED, humanGateDigest: `sha256:${'0'.repeat(64)}` } }), 'A13', 'FAIL', 'humanGateDigest_changed');
  const { goldenDigest: _g, ...noGolden } = EXPECTED;
  expectRule(audit(x.m, art, { expected: noGolden }), 'A13', 'NOT_PROVEN', 'goldenDigest_expected_not_supplied');
  expectRule(audit(reseal(x.m, (m) => { m.identity.humanGateDigest = null; }), art), 'A13', 'NOT_PROVEN', 'humanGateDigest_not_recorded');
  expectRule(audit(x.m, art, { submittedAs: 'MEASURED' }), 'A14', 'FAIL', 'synthetic_submitted_as_measured');
  expectRule(audit(x.m, art, { submittedAs: 'PRODUCTION_CANDIDATE' }), 'A14', 'FAIL', 'submitted_class_not_manifest_class');
  const candidate = reseal(x.m, (m) => { m.evidenceClass = 'PRODUCTION_CANDIDATE'; m.identity.archivePinMode = 'APPROVED_PIN'; m.identity.archiveSha256 = m.identity.nodeRuntimeSha256; });
  const c = audit(candidate, art, { submittedAs: 'PRODUCTION_CANDIDATE' });
  assert.equal(c.verdict, 'NOT_PROVEN', JSON.stringify(c.rules.filter((y) => y.verdict !== 'PASS')));
  assert.equal(c.scope, 'PRODUCTION_CANDIDATE');
  expectRule(c, 'A14', 'NOT_PROVEN', 'production_provenance_not_trusted');
  expectRule(audit(candidate, art, { submittedAs: 'MEASURED' }), 'A14', 'FAIL', 'measured_promotion_not_authorized');
  const summary = referenceProbeEvidenceSummary(x.m)!;
  // The allowlisted summary passes A15; the overall verdict is NOT_PROVEN only for the executable provenance (HD-0036-A3).
  const withSummary = audit(x.m, art, { summary });
  assert.equal(rule(withSummary, 'A15').verdict, 'PASS');
  assert.deepEqual(withSummary.rules.filter((y) => y.verdict !== 'PASS').map((y) => [y.id, y.reasons]), [['A10', ['lima_executable_expected_not_supplied']]]);
  expectRule(audit(x.m, art, { summary: { ...summary, probeRunId: PROBE_RUN_ID } }), 'A15', 'FAIL', 'summary_not_allowlisted');
  expectRule(audit(x.m, art, { summary: { ...summary, outcome: { ...summary.outcome, stage: x.h.registryRoot } } }), 'A15', 'FAIL', 'summary_not_allowlisted');
});

// --- HD-0035 / HD-0035-A1 -------------------------------------------------------------------------------------------

// A consistent rewrite of the journal (the chain recomputed), as the journal's own limits note: the chain alone cannot
// tell it apart from the original.
function rechainJournal(bytes: Uint8Array, f: (command: string) => string): Uint8Array {
  let prev = 'GENESIS';
  const lines = new TextDecoder().decode(bytes).trimEnd().split('\n').map((l) => {
    const rec = JSON.parse(l) as Record<string, unknown>;
    delete rec.digest;
    rec.prev = prev;
    if (typeof rec.command === 'string') rec.command = f(rec.command);
    const digest = `sha256:${sha(canonical(rec))}`;
    prev = digest;
    return canonical({ ...rec, digest });
  });
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}
// The manifest after a journal replacement: the artifact record and the commands derived from the new journal.
function withJournal(m: ReferenceProbeEvidenceManifest, journal: Uint8Array): ReferenceProbeEvidenceManifest {
  const derived = commandRecordsFromJournal(journal, PROBE_RUN_ID);
  assert.ok(derived.ok);
  return reseal(withArtifact(m, 'journal', journal), (x) => { x.commands = derived.commands.map((c) => ({ ...c })); });
}

test('HD-0035 P1-2 reproduction: a journal consistently rewritten to name another VM (one VM, chain intact) PASSed at f153f8e; now A5 FAIL', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  const vm = x.fixture.execution.record.execution.executionVmName;
  const other = 'prc-ffffffffffffffff';
  const journal = rechainJournal(art.journal!, (c) => c.split(vm).join(other));
  assert.ok(new TextDecoder().decode(journal).includes(other) && !new TextDecoder().decode(journal).includes(vm));
  const m = withJournal(x.m, journal);
  const a = audit(m, { ...art, journal });
  expectRule(a, 'A5', 'FAIL', 'journal_vm_not_authorized_vm');
  // The VM count is still exactly one (ledger: one resource; journal: one VM name): the count proves nothing.
  assert.equal(new Set(new TextDecoder().decode(journal).match(/prc-[0-9a-f]{16}/g)).size, 1);
  for (const id of ['A6', 'A7', 'A8']) assert.equal(rule(a, id).verdict, 'PASS', `${id} sees a consistent rewrite`);
  // HD-0036-A3: the closed command grammar names the authorized VM, so A10 no longer passes the rewrite either.
  expectRule(a, 'A10', 'NOT_PROVEN', 'journal_command_form_unknown');
  expectRule(a, 'A10', 'NOT_PROVEN', 'journal_copy_destination_invalid');
});

test('HD-0035 P1-2: all evidence agreeing PASSes A5; an authorization for another VM fails against the ledger and the journal; unparseable or absent VM evidence is NOT_PROVEN', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  assert.equal(rule(audit(x.m, art), 'A5').verdict, 'PASS');
  assert.deepEqual(vmNamesOfCommands(['/l create --tty=false --name prc-0123456789abcdef /c.yaml', '/l start --tty=false prc-0123456789abcdef', '/l list --json',
    '/l copy --backend=scp -r /s/x prc-0123456789abcdef:/tmp/y', '/l shell --workdir / prc-0123456789abcdef sudo -n a', '/l delete --force prc-0123456789abcdef']),
  { names: ['prc-0123456789abcdef'], unparseable: 0 });
  assert.equal(vmNamesOfCommands(['/l create --name prc-0123456789abcdef /c.yaml', '/l shell prc-0123456789abcdef']).unparseable, 2);
  // An authorization whose executionVmName is another VM (same key, consistent re-seal): ledger and journal disagree.
  const payload = { ...x.payload, execution: { ...(x.payload.execution as object), executionVmName: 'prc-eeeeeeeeeeeeeeee' } };
  const env = referenceProbeAuthorizationV2EnvelopeBytes(envelopeOf(x.key, payload))!;
  const swapped = reseal(withArtifact(x.m, 'authorization', env), (m) => {
    const f = readAuthorizationFacts(env)!;
    m.identity.authorizationDigest = f.authorizationDigest;
  });
  const b = audit(swapped, { ...art, authorization: env });
  expectRule(b, 'A5', 'FAIL', 'ledger_vm_not_authorized_vm');
  expectRule(b, 'A5', 'FAIL', 'journal_vm_not_authorized_vm');
  // The VM commands rewritten into a form the parser does not know.
  const vm = x.fixture.execution.record.execution.executionVmName;
  const odd = rechainJournal(art.journal!, (c) => c.replace(` ${vm}`, ` vm=${vm}`));
  expectRule(audit(withJournal(x.m, odd), { ...art, journal: odd }), 'A5', 'NOT_PROVEN', 'journal_vm_command_unparseable');
  // No journal bytes handed over: the identity cannot be confirmed.
  const { journal: _j, ...noJournal } = art;
  expectRule(audit(x.m, noJournal), 'A5', 'NOT_PROVEN', 'vm_identity_journal_not_available');
  const { ledger: _l, ...noLedger } = art;
  expectRule(audit(x.m, noLedger), 'A5', 'NOT_PROVEN', 'vm_identity_ledger_not_available');
  // A journal without any VM command for a run that finished.
  const none = rechainJournal(art.journal!, (c) => c.split(' ').slice(0, 1).concat(['list', '--json']).join(' '));
  expectRule(audit(withJournal(x.m, none), { ...art, journal: none }), 'A5', 'NOT_PROVEN', 'vm_identity_not_in_journal');
});

test('HD-0035 P1-1: an EXECUTION_ERROR manifest is never PASS; a run artifact declared NOT_APPLICABLE is FAIL; an inconsistent execution error claim is rejected by the schema', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  const asError = (f: (m: Record<string, any>) => void = () => undefined) => reseal(x.m, (m) => {
    m.outcome = { ...m.outcome, result: 'EXECUTION_ERROR', stage: 'NONE', rules: ['execution_error'], staging: 'UNCONFIRMED', closed: 'NOT_CLOSED', finalState: null,
      fence: { state: 'NONE', reason: 'OTHER', commandsAfterSeal: null }, cancellation: [], recovery: 'OPERATOR_REQUIRED', processState: 'UNKNOWN', ownership: 'UNCONFIRMED' };
    const r = m.artifacts.find((y: { role: string }) => y.role === 'orchestrator-report'); r.status = 'MISSING'; r.sha256 = null; r.bytes = null;
    m.collection.failures = ['orchestrator-report'];
    f(m);
  });
  const { 'orchestrator-report': _r, ...noReport } = art;
  const a = audit(asError(), noReport);
  assert.equal(a.verdict, 'NOT_PROVEN', JSON.stringify(a.rules.filter((y) => y.verdict !== 'PASS')));
  for (const [id, reason] of [['A9', 'execution_error_process_state_unknown'], ['A10', 'execution_error_fence_state_unknown'], ['A8', 'execution_error_ownership_unknown'], ['A11', 'operator_recovery_pending']] as const)
    expectRule(a, id, 'NOT_PROVEN', reason);
  // Hiding a run artifact as NOT_APPLICABLE is FAIL.
  const hidden = asError((m) => { const j = m.artifacts.find((y: { role: string }) => y.role === 'journal'); j.status = 'NOT_APPLICABLE'; j.sha256 = null; j.bytes = null; });
  const { journal: _j, ...noJournal } = noReport;
  expectRule(audit(hidden, noJournal), 'A1', 'FAIL', 'execution_error_artifact_declared_not_applicable:journal');
  // A missing one is NOT_PROVEN (the registration is unknown).
  const missing = asError((m) => { const j = m.artifacts.find((y: { role: string }) => y.role === 'ledger'); j.status = 'MISSING'; j.sha256 = null; j.bytes = null; m.collection.failures = ['orchestrator-report', 'ledger']; });
  const { ledger: _l, ...noLedger } = noReport;
  expectRule(audit(missing, noLedger), 'A1', 'NOT_PROVEN', 'execution_error_artifact_unavailable:ledger');
  // The schema refuses an execution error that claims a stopped process, a confirmed ownership or no recovery.
  for (const f of [(m: Record<string, any>) => { m.outcome.processState = 'REPORTED_ENDED'; }, (m: Record<string, any>) => { m.outcome.ownership = 'ALL_RESOLVED_PER_JOURNAL'; },
    (m: Record<string, any>) => { m.outcome.recovery = 'NONE'; }, (m: Record<string, any>) => { m.outcome.closed = 'CLOSED'; }])
    expectRule(audit(asError(f), noReport), 'A2', 'FAIL', 'manifest_schema_invalid');
  // Submitting it as Measured stays FAIL.
  expectRule(audit(asError(), noReport, { submittedAs: 'MEASURED' }), 'A14', 'FAIL', 'synthetic_submitted_as_measured');
});

// HD-0036-A3: plus buildLimaCommand (the executable path form rule, a fixed probe context, never run) and
// isSafeAbsolutePath (the configuration and copy source path forms). Still exactly these names, nothing else.
test('HD-0035-A1 / HD-0036-A3 static: the audit imports exactly buildLimaCommand, isSafeAbsolutePath and vmNameFor from lima-command.ts', () => {
  const text = fs.readFileSync(path.join(REPO, 'packages/runner-controller/src/reference-probe-evidence-audit.ts'), 'utf8');
  assert.deepEqual(text.split('\n').filter((l) => l.includes("from './lima-command.ts'")), ["import { buildLimaCommand, isSafeAbsolutePath, vmNameFor } from './lima-command.ts';"]);
});

// --- HD-0036-B1 (P1-2): the minimum journal command set and the executable identity in A10 ---------------------------
// Every tampered journal below is rewritten consistently (the chain recomputed) and the manifest sealed again: the
// audit sees self-consistent evidence and must still refuse to pass it.
function dropJournalRecords(bytes: Uint8Array, drop: (command: string) => boolean): Uint8Array {
  const lines = new TextDecoder().decode(bytes).trimEnd().split('\n').filter((l) => l.length > 0).map((l) => JSON.parse(l) as Record<string, unknown>);
  const dropped = new Set(lines.filter((l) => typeof l.command === 'string' && drop(l.command as string)).map((l) => `${l.session}:${l.recordId}`));
  let prev = 'GENESIS';
  const kept = lines.filter((l) => !dropped.has(`${l.session}:${l.recordId}`)).map((rec, seq) => {
    const r = { ...rec, seq, prev };
    delete (r as Record<string, unknown>).digest;
    const digest = `sha256:${sha(canonical(r))}`;
    prev = digest;
    return canonical({ ...r, digest });
  });
  return new TextEncoder().encode(kept.length === 0 ? '' : `${kept.join('\n')}\n`);
}
// A ledger of the run with no VM resource (the run never reached a VM).
function ledgerWithoutVm(runId: string): Uint8Array {
  let view: LedgerView | undefined; let text = '';
  for (const [kind, data] of [['RUN_OPENED', { policyDigest: `sha256:${'0'.repeat(64)}` }], ['ADMISSION_DECIDED', { decision: 'ADMITTED', reasons: [] }]] as const) {
    const r = buildLedgerRecord(view, runId, kind, data as never); const c = checkAppend(view, r); assert.ok(c.ok); view = c.view; text += serializeLedgerRecord(r);
  }
  return new TextEncoder().encode(text);
}
const forms = (records: readonly Partial<LedgerRecord>[]) => records as readonly LedgerRecord[];

test('B1 A10 (P1-2): an executed run whose journal is consistently emptied is FAIL (it PASSed A10 before HD-0036-B1); a removed create command is FAIL', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  assert.equal(x.m.outcome.result, 'RUN_FINISHED');
  const empty = dropJournalRecords(art.journal!, () => true);
  assert.equal(empty.length, 0);
  const a = audit(withJournal(x.m, empty), { ...art, journal: empty });
  expectRule(a, 'A10', 'FAIL', 'executed_without_journal_commands');
  for (const form of ['version', 'list', 'create', 'delete']) assert.ok(rule(a, 'A10').reasons.includes(`journal_required_command_missing:${form}`), form);
  // Only the create record removed (chain recomputed): the ledger's RESOURCE_CREATED says create ran.
  const noCreate = dropJournalRecords(art.journal!, (c) => c.split(' ')[1] === 'create');
  const b = audit(withJournal(x.m, noCreate), { ...art, journal: noCreate });
  expectRule(b, 'A10', 'FAIL', 'journal_required_command_missing:create');
  assert.ok(!rule(b, 'A10').reasons.includes('executed_without_journal_commands'));
  // Only the version record removed: a passed preflight ran it.
  const noVersion = dropJournalRecords(art.journal!, (c) => c.split(' ')[1] === '--version');
  expectRule(audit(withJournal(x.m, noVersion), { ...art, journal: noVersion }), 'A10', 'FAIL', 'journal_required_command_missing:version');
  // The untampered run: no new A10 reason (still NOT_PROVEN only for the executable provenance).
  assert.deepEqual(rule(audit(x.m, art), 'A10').reasons, ['lima_executable_expected_not_supplied']);
});

test('B1 A10 (P1-2): a legitimate refusal before any command keeps its empty journal (no FAIL); an uncertain one is NOT_PROVEN', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  const empty = new Uint8Array();
  const noVm = ledgerWithoutVm(PROBE_RUN_ID);
  const variant = (outcome: Record<string, unknown>) => {
    const m = reseal(withArtifact(withJournal(x.m, empty), 'ledger', noVm), (y) => { y.outcome = { ...y.outcome, ...outcome }; });
    return audit(m, { ...art, journal: empty, ledger: noVm });
  };
  // A host check refusal at PREFLIGHT (no command was started): the empty journal is the expected one.
  const host = variant({ result: 'REFUSED', stage: 'PREFLIGHT', rules: ['limactl_missing'] });
  assert.ok(rule(host, 'A10').verdict !== 'FAIL' && !rule(host, 'A10').reasons.some((r) => /journal_required|executed_without|journal_empty/.test(r)), JSON.stringify(rule(host, 'A10')));
  // A refusal before the backend (no command possible).
  const staging = variant({ result: 'REFUSED', stage: 'STAGING', rules: ['staging_root_not_bound'] });
  assert.ok(!rule(staging, 'A10').reasons.some((r) => /journal_required|executed_without|journal_empty/.test(r)), JSON.stringify(rule(staging, 'A10')));
  // The Lima version answered at PREFLIGHT: version certainly ran, the empty journal is FAIL.
  expectRule(variant({ result: 'REFUSED', stage: 'PREFLIGHT', rules: ['lima_version_not_2_2_1'] }), 'A10', 'FAIL', 'journal_required_command_missing:version');
  // A version command that may or may not have started: NOT_PROVEN, not FAIL.
  const attempted = variant({ result: 'REFUSED', stage: 'PREFLIGHT', rules: ['version_command_refused'] });
  expectRule(attempted, 'A10', 'NOT_PROVEN', 'journal_empty_execution_uncertain');
  assert.notEqual(rule(attempted, 'A10').verdict, 'FAIL');
});

test('B1 A10 (P1-2): the expectation is derived from the stage and the existing builders, never a fixed count', () => {
  const E = (result: string, stage: string, rules: string[] = [], ledger: Partial<LedgerRecord>[] = [], execError = false) => {
    const e = journalCommandExpectation({ result, stage, rules }, forms(ledger), execError);
    return [[...e.required], e.uncertain];
  };
  assert.deepEqual(E('NOT_EXECUTED', 'NONE'), [[], false], 'the harness preflight refused: nothing ran');
  for (const stage of ['GATE', 'RUN_REGISTRATION', 'PERMIT', 'STAGING', 'TRANSPORT', 'SCOPE', 'GUEST', 'BACKEND']) assert.deepEqual(E('REFUSED', stage), [[], false], stage);
  assert.deepEqual(E('REFUSED', 'PREFLIGHT', ['limactl_missing', 'lima_home_not_private']), [[], false]);
  assert.deepEqual(E('REFUSED', 'PREFLIGHT', ['lima_version_not_2_2_1']), [['version'], false]);
  assert.deepEqual(E('REFUSED', 'PREFLIGHT', ['leftover_trial_vm_present']), [['list'], false]);
  assert.deepEqual(E('REFUSED', 'PREFLIGHT', ['list_command_refused']), [[], true]);
  assert.deepEqual(E('TIMED_OUT', 'PREFLIGHT'), [[], true]);
  assert.deepEqual(E('TIMED_OUT', 'CONTROLLER'), [['version', 'list'], false]);
  assert.deepEqual(E('REFUSED', 'CONTEXT_CHANGED'), [['version', 'list'], false]);
  assert.deepEqual(E('REFUSED', 'EXECUTION_FENCE', ['execution_fence_sealed:process_ownership_unconfirmed']), [['version', 'list'], false]);
  assert.deepEqual(E('REFUSED', 'EXECUTION_FENCE', ['execution_fence_identity_mismatch']), [[], true]);
  assert.deepEqual(E('RUN_FINISHED', 'CONTROLLER'), [['version', 'list'], false]);
  assert.deepEqual(E('EXECUTION_ERROR', 'NONE', [], [], true), [[], true]);
  const created = [{ kind: 'RESOURCE_CREATED', data: { resourceId: 'r-0' } }] as Partial<LedgerRecord>[];
  assert.deepEqual(E('EXECUTION_ERROR', 'NONE', [], created, true), [['list', 'create'], true], 'the ledger proves the create even after an execution error');
  assert.deepEqual(E('RUN_FINISHED', 'CONTROLLER', [], [...created, { kind: 'DELETE_VERIFIED', data: { resourceId: 'r-0' } }]), [['version', 'list', 'create', 'delete'], false]);
  assert.deepEqual(E('RUN_FINISHED', 'CONTROLLER', [], [{ kind: 'DELETE_VERIFIED', data: { resourceId: 'r-0' } }]), [['version', 'list'], false], 'an intent-only VM needs no delete');
  assert.deepEqual(E('RUN_FINISHED', 'CONTROLLER', [], [{ kind: 'RESOURCE_CREATE_FAILED', data: { resourceId: 'r-0' } }]), [['version', 'list'], false], 'a failed create may have run nothing');
});

test('B1 A10: an executable identity handed to the audit never makes a journal with commands pass; an identity FAIL is A10 FAIL; an unissued one NOT_PROVEN', async (t) => {
  const x = await synthRun(t);
  const art = handed(x);
  const exe = new TextDecoder().decode(art.journal!).match(/"command":"([^ "]+)/)![1]!;
  const file = { dev: 1, ino: 2, size: 10, mode: 0o100755, uid: 0, mtimeNs: '1', ctimeNs: '1' };
  const chainOf = (p: string) => ['/', ...p.split('/').slice(1, -1).map((_, i, a) => `/${a.slice(0, i + 1).join('/')}`)].map((q) => ({ path: q, uid: 0, mode: 0o40755, symbolicLink: false }));
  const obs = { schema: EXECUTABLE_IDENTITY_OBSERVATION_SCHEMA, path: exe, realPath: exe, file, symbolicLink: false, sha256: 'a'.repeat(64), ancestors: chainOf(exe), startChecks: [{ before: file, after: file }], observedBy: 'TEST_FAKE' };
  const pin = { version: '2.2.1', platform: 'darwin-arm64', sha256: 'a'.repeat(64), bytes: 10, source: { kind: 'GITHUB_RELEASE', artifact: 'x', artifactSha256: 'b'.repeat(64) }, approvalRecord: 'HD-TEST' };
  const good = assessLimaExecutableIdentity({ pin, observation: obs, runnerUid: 501 });
  const withId = (identity: unknown) => audit(x.m, art, { expected: { ...EXPECTED, limaExecutablePath: exe, limaExecutableProvenance: 'REQUEST_DECLARED', limaExecutableIdentity: identity } });
  const a = withId(good);
  expectRule(a, 'A10', 'NOT_PROVEN', 'lima_executable_identity:start_target_identity_not_proven');
  assert.ok(rule(a, 'A10').reasons.includes('lima_executable_identity:lima_executable_pin_not_approved'));
  assert.equal(a.executableProvenance, 'NOT_PROVEN');
  expectRule(withId({ ...good }), 'A10', 'NOT_PROVEN', 'lima_executable_identity_not_issued');
  expectRule(withId(assessLimaExecutableIdentity({ pin, observation: { ...obs, sha256: 'c'.repeat(64) }, runnerUid: 501 })), 'A10', 'FAIL', 'lima_executable_identity:executable_sha256_not_pin');
  const other = '/opt/other/lima-tool';
  expectRule(withId(assessLimaExecutableIdentity({ pin, observation: { ...obs, path: other, realPath: other, ancestors: chainOf(other) }, runnerUid: 501 })), 'A10', 'FAIL', 'journal_executable_not_identity_path');
});
