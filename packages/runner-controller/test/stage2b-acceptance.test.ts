// Stage 2B WP7 (synthetic, non-executing): post-execution acceptance of RUNTIME_VALIDATION_1VM. Every record is
// synthetic: a test grant (test key, in-memory consumption record), a core admission (TEST evidence), a registered test
// guest and an Agent response built by the pure protocol. Only the isolated test verifier path accepts TEST records;
// the production acceptance never does, and no production execution record can be issued. Nothing is executed or written.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as agent from '../guest-agent/protocol.ts';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter } from '../src/host-clock.ts';
import { bindInstanceConfig } from '../src/lima-backend.ts';
import { isProductionExecutionRecord, type RuntimeValidationExecutionRecordInput } from '../src/runtime-validation-acceptance.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import { acceptRuntimeValidation, admitRuntimeValidationCore, executeRuntimeValidation } from '../src/runtime-validation-entry.ts';
import { buildRuntimeValidationAgentRequest } from '../src/runtime-validation-guest.ts';
import { POST_EXECUTION_ITEMS } from '../src/runtime-validation-readiness.ts';
import { RUNTIME_VALIDATION_WORKLOAD, RUNTIME_VALIDATION_WORKLOAD_EXPECTED } from '../src/runtime-validation-workload.ts';
import { acceptRuntimeValidationForTests, issueTestExecutionRecord } from '../src/testing/acceptance-for-tests.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { registerTestRuntimeValidationGuest } from '../src/testing/runtime-validation-guest-for-tests.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, testKey } from './support/hardening-fixtures.ts';
import { VALID_CONFIG } from './support/lima-fakes.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const enc = new TextEncoder();
const IMAGE_SHA = '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7';
const VM_CONFIG = bindInstanceConfig('/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img', '/Users/op/PhantomReproPrivate/configs')!;
const V2 = computeExecutionIntegrityManifest(repositoryRoot);
const TREE = readGuestAgentTree(repositoryRoot);
if (!V2.ok || !TREE.ok) throw new Error('integrity');
let nonceSeq = 0;

function grantFor(runId: string, over: { workloadDigest?: string } = {}) {
  const reading = (epochMs: number) => {
    const s = [{ wallEpochMs: epochMs, monotonicNs: 1_000_000_000n }, { wallEpochMs: epochMs + 2, monotonicNs: 1_002_000_000n }];
    const r = new HostClockAdapter({ sample: () => s.shift() }).read();
    if (!r.ok) assert.fail(r.rule);
    return r.reading;
  };
  const nonces = new Set<string>();
  const anchor = `sha256:${'a'.repeat(64)}`;
  let high = NOW - 300_000;
  const record = {
    consumedNonces: () => new Set(nonces),
    clockState: () => ({ initialized: true as const, anchor, highWaterEpochMs: high, headSeq: 1, headDigest: `sha256:${'b'.repeat(64)}` }),
    beginRun: (_r: string, nonce: string, clock: { epochMs: number }) => { nonces.add(nonce); high = Math.max(high, clock.epochMs); return { ok: true as const }; },
  };
  const key = testKey('hd-stage2b-runtime-validation-1');
  const expected = { integrityManifestDigest: V2.ok ? V2.digest : '', guestAgentDigest: TREE.ok ? TREE.digest : '', workloadDigest: over.workloadDigest ?? RUNTIME_VALIDATION_WORKLOAD.digest, guestImageSha256: IMAGE_SHA,
    privateDataRoot: '/Users/op/PhantomReproPrivate', auditedCommitSha: 'a'.repeat(40) };
  nonceSeq += 1;
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: IMAGE_SHA },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: expected.privateDataRoot, nonce: nonceSeq.toString(16).padStart(32, '0'), notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR,
    issuedAtEpochMs: NOW - 120_000, workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: reading(NOW), record, runId, expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED');
  return g;
}
function admit(grant: unknown, runId: string, vmConfigDigest = VM_CONFIG.digest) {
  const a = admitRuntimeValidationCore({ grant, evidence: testPreflightEvidence(runId, {}, vmConfigDigest), privateDataRoot: '/Users/op/PhantomReproPrivate', limaHome: '/private/tmp/prv2b', repositoryRoot }, () => []);
  if (!a.ok) assert.fail(JSON.stringify(a));
  return a.admission;
}

const GOOD_READBACK = Object.fromEntries(agent.rvControlPlan(agent.RV_TRIAL_LIMITS)!.map((c) => [c.name, c.expected]));
function guestFacts(over: Partial<agent.RvTrialFacts> = {}): agent.RvTrialFacts {
  const stdout = enc.encode(RUNTIME_VALIDATION_WORKLOAD_EXPECTED.stdout);
  return {
    runtimeVerified: true, workloadVerified: true, controlsBeforeRun: GOOD_READBACK, controlsAfterRun: GOOD_READBACK, started: true, exit: { kind: 'exited', code: 0 },
    stdout: { kept: stdout, observedBytes: stdout.length }, stderr: { kept: new Uint8Array(), observedBytes: 0 }, events: { timedOut: false, cancelled: false, outputLimitHit: false },
    measured: { memoryPeakBytes: 120 * 1024 * 1024, pidsPeak: 11, cpuUsageUsec: 456_789, egressPackets: 0, oomKills: 0, pidsMaxEvents: 0 }, unitRemoved: true, ...over,
  };
}
function responseFor(trialId: string, f: agent.RvTrialFacts): { digest: string; text: string } {
  const b = buildRuntimeValidationAgentRequest(trialId);
  if (!b.ok) assert.fail(b.rule);
  const p = agent.parseRvRequest(b.bytes);
  if (!p.ok) assert.fail(p.rules.join());
  return { digest: b.digest, text: agent.rvTrialResponse(p.request, p.digest, f) };
}

type Over = Partial<Omit<RuntimeValidationExecutionRecordInput, 'vm' | 'cleanup'>> & { vm?: Partial<RuntimeValidationExecutionRecordInput['vm']>; cleanup?: Partial<RuntimeValidationExecutionRecordInput['cleanup']>; facts?: Partial<agent.RvTrialFacts> };
function recordInput(over: Over = {}, runId = `rv-${nonceSeq + 1}`): RuntimeValidationExecutionRecordInput {
  const grant = over.grant ?? grantFor(runId);
  const admission = over.admission ?? admit(grant, runId);
  const trialId = over.trialId ?? `${runId}-trial-0`;
  const r = responseFor(trialId, guestFacts(over.facts));
  return {
    runId, grant, admission, guest: over.guest ?? registerTestRuntimeValidationGuest({}), trialId, agentRequestDigest: over.agentRequestDigest ?? r.digest, agentResponseText: over.agentResponseText ?? r.text,
    integrity: over.integrity ?? { auditedCommitSha: 'a'.repeat(40), integrityManifestDigest: V2.ok ? V2.digest : '' },
    runtime: over.runtime ?? { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: IMAGE_SHA },
    vm: { name: 'prc-0123456789abcdef', ledgerName: 'prc-0123456789abcdef', listedName: 'prc-0123456789abcdef', created: true, createdCount: 1, observedConfig: structuredClone(VALID_CONFIG),
      publishedConfigDigest: VM_CONFIG.digest, deleteConfirmed: true, ...over.vm },
    cleanup: { residualVms: [], residualUnits: [], residualProcesses: 0, ledgerClosedCleaned: true, registryRunClosed: true, ...over.cleanup },
  };
}
const judge = (over: Over = {}) => acceptRuntimeValidationForTests(issueTestExecutionRecord(recordInput(over)), repositoryRoot);
const status = (a: ReturnType<typeof judge>, item: string) => a.items.find((i) => i.item === item)!.status;
const notAccepted = (a: ReturnType<typeof judge>, rule: string) => {
  assert.equal(a.decision, 'NOT_ACCEPTED', rule);
  assert.equal(a.productionAcceptance, false);
  assert.ok(a.rules.includes(rule), `${rule}: ${a.rules.join()}`);
};

test('WP7 the isolated test verifier path accepts a complete, consistent synthetic record; it never mints production acceptance', () => {
  const record = issueTestExecutionRecord(recordInput());
  const a = acceptRuntimeValidationForTests(record, repositoryRoot);
  assert.equal(a.decision, 'ACCEPTED', a.rules.join());
  assert.equal(a.origin, 'TEST');
  assert.equal(a.productionAcceptance, false);
  assert.deepEqual(a.items.map((i) => i.item), POST_EXECUTION_ITEMS.map(([i]) => i));
  assert.ok(a.items.every((i) => i.status === 'VERIFIED'));
  // The same record through the production acceptance: refused, nothing verified.
  const p = acceptRuntimeValidation(record, undefined, { repositoryRoot });
  assert.ok(p.decision === 'NOT_ACCEPTED' && p.rules[0] === 'execution_record_not_production' && p.items.every((i) => i.status === 'NOT_RUN') && !p.productionAcceptance);
  assert.equal(isProductionExecutionRecord(record), false);
  // The record is frozen: its data cannot be changed after issuance.
  assert.throws(() => { (record.cleanup.residualVms as string[]).push('prc-x'); });
  assert.throws(() => { (record as { runId: string }).runId = 'rv-other'; });
});

test('WP7 missing, forged and look-alike execution records are NOT_ACCEPTED with every item NOT_RUN', () => {
  const real = issueTestExecutionRecord(recordInput());
  for (const forged of [undefined, null, {}, { ...real }, Object.freeze({ ...real, origin: 'PRODUCTION' }), Object.create(real), JSON.parse(JSON.stringify({ ...real, grant: null, admission: null, guest: null }))]) {
    for (const a of [acceptRuntimeValidation(forged, undefined, { repositoryRoot }), acceptRuntimeValidationForTests(forged, repositoryRoot)]) {
      assert.ok(a.decision === 'NOT_ACCEPTED' && a.rules[0] === 'execution_record_absent' && a.items.every((i) => i.status === 'NOT_RUN'), JSON.stringify(a.rules));
    }
  }
  // Arbitrary caller input never produces ACCEPTED on either path.
  const samples: unknown[] = [1, 'ACCEPTED', [], { decision: 'ACCEPTED' }, { origin: 'PRODUCTION', items: [] }, executeRuntimeValidation({}), testPreflightEvidence('rv-1')];
  for (const s of samples) {
    assert.equal(acceptRuntimeValidation(s, s, { repositoryRoot }).decision, 'NOT_ACCEPTED');
    assert.equal(acceptRuntimeValidationForTests(s, repositoryRoot).decision, 'NOT_ACCEPTED');
  }
});

test('WP7 a test-issued record is never production; the production path also requires the integrity re-check', () => {
  const record = issueTestExecutionRecord(recordInput());
  assert.deepEqual(acceptRuntimeValidation(record).rules, ['execution_record_not_production']);
  assert.deepEqual(acceptRuntimeValidation(record, undefined, { repositoryRoot }).rules, ['execution_record_not_production']);
  // No production record issuer exists in src.
  const src = fs.readFileSync(path.resolve(here, '../src/runtime-validation-acceptance.ts'), 'utf8');
  assert.equal((src.match(/PRODUCTION_RECORDS\.add\(/g) ?? []).length, 0);
  assert.ok(src.includes("issue('TEST', input, TEST_RECORDS)") && !src.includes("issue('PRODUCTION'"));
  for (const f of fs.readdirSync(path.resolve(here, '../src'), { recursive: true }).map(String).filter((x) => x.endsWith('.ts'))) {
    const text = fs.readFileSync(path.resolve(here, '../src', f), 'utf8');
    if (/issueTestExecutionRecordForTests|allowTest: true/.test(text)) assert.ok(f === 'runtime-validation-acceptance.ts' || f.startsWith('testing/'), f);
  }
});

test('WP7 run, authorization, integrity, runtime, workload, request, VM configuration and VM identity bindings', () => {
  const g1 = grantFor('rv-a');
  const a1 = admit(g1, 'rv-a');
  const g2 = grantFor('rv-b');
  admit(g2, 'rv-b');
  const gc1 = grantFor('rv-c');
  const ac = admit(gc1, 'rv-c');
  const gc2 = grantFor('rv-c'); // issued for the same run id, never claimed
  const explicit: [Over, string, string][] = [
    [{ grant: g2, admission: a1 }, 'rv-a', 'run_id_mismatch'],
    [{ grant: gc2, admission: ac }, 'rv-c', 'authorization_not_claimed_for_execution'],
    [{ grant: {}, admission: a1 }, 'rv-a', 'authorization_not_issued'],
    [{ grant: g1, admission: { ...a1 } }, 'rv-a', 'admission_not_issued'],
  ];
  for (const [over, runId, rule] of explicit) {
    const a = acceptRuntimeValidationForTests(issueTestExecutionRecord(recordInput(over, runId)), repositoryRoot);
    notAccepted(a, rule);
    assert.ok(a.items.every((i) => i.status === 'NOT_RUN'), rule);
  }
  const cases: [Over, string][] = [
    [{ trialId: 'rv-other-trial-0' }, 'trial_not_of_run'],
    [{ integrity: { auditedCommitSha: 'b'.repeat(40), integrityManifestDigest: V2.ok ? V2.digest : '' } }, 'integrity_not_signed_value'],
    [{ integrity: { auditedCommitSha: 'a'.repeat(40), integrityManifestDigest: `eim-v2:sha256:${'0'.repeat(64)}` } }, 'integrity_not_signed_value'],
    [{ runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: '0'.repeat(64) } }, 'runtime_identity_mismatch'],
    [{ runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: IMAGE_SHA, nodeVersion: 'v99' } }, 'runtime_identity_mismatch'],
    [{ agentRequestDigest: `sha256:${'0'.repeat(64)}` }, 'agent_request_not_reviewed'],
    [{ vm: { publishedConfigDigest: `sha256:${'0'.repeat(64)}` } }, 'vm_config_digest_mismatch'],
    [{ vm: { listedName: 'prc-fedcba9876543210' } }, 'vm_identity_mismatch'],
    [{ vm: { ledgerName: 'prc-fedcba9876543210' } }, 'vm_identity_mismatch'],
    [{ vm: { name: 'default', ledgerName: 'default', listedName: 'default' } }, 'vm_identity_mismatch'],
  ];
  for (const [over, rule] of cases) {
    const a = acceptRuntimeValidationForTests(issueTestExecutionRecord(recordInput(over, `rv-${nonceSeq + 1}`)), repositoryRoot);
    notAccepted(a, rule);
    assert.ok(a.items.every((i) => i.status === 'NOT_RUN'), rule);
  }
  // A grant signed for another workload digest.
  const runId = `rv-${nonceSeq + 1}`;
  const other = grantFor(runId, { workloadDigest: `sha256:${'9'.repeat(64)}` });
  notAccepted(acceptRuntimeValidationForTests(issueTestExecutionRecord(recordInput({ grant: other, admission: admit(other, runId) }, runId)), repositoryRoot), 'workload_digest_not_reviewed');
  // Stale: the integrity manifest cannot be recomputed for the given repository (or no longer matches).
  notAccepted(acceptRuntimeValidationForTests(issueTestExecutionRecord(recordInput()), '/nonexistent/repository'), 'integrity_stale_or_changed');
});

test('WP7 guest response tampering, forged statuses and unauthorized guests are refused (Controller-side recomputation)', () => {
  const base = recordInput();
  const j = JSON.parse(base.agentResponseText);
  const tamper = (edit: (x: any) => void) => { const x = structuredClone(j); edit(x); return `${JSON.stringify(x)}\n`; };
  const cases: [string, string][] = [
    [base.agentResponseText.trimEnd(), 'guest_response_response_framing_invalid'],
    [tamper((x) => { x.trialId = 'rv-0-trial-0'; }), 'guest_response_response_not_for_request'],
    [tamper((x) => { const c = x.controls.afterRun.controls.find((y: any) => y.name === 'cgroup.memory.max'); c.observed = 'max'; }), 'guest_response_after_run_control_status_contradicts_observation'],
    [tamper((x) => { x.controls.beforeRun.controls.push({ ...x.controls.beforeRun.controls[0] }); }), 'guest_response_before_run_control_entry_duplicated'],
    [tamper((x) => { x.stdout.observedBytes = 1; }), 'guest_response_response_stream_invalid'],
    [tamper((x) => { x.measured.memoryPeakBytes = -1; }), 'guest_response_response_measured_invalid'],
  ];
  const withText = (text: string) => acceptRuntimeValidationForTests(issueTestExecutionRecord({ ...base, agentResponseText: text }), repositoryRoot);
  assert.equal(withText(base.agentResponseText).decision, 'ACCEPTED');
  for (const [text, rule] of cases) {
    const a = withText(text);
    notAccepted(a, rule);
    assert.ok(a.items.every((i) => i.status === 'NOT_RUN'), rule);
  }
  // A changed stdout (any byte) makes the recomputed workload outcome INVALID.
  const changed = tamper((x) => { x.stdout.base64 = Buffer.from(RUNTIME_VALIDATION_WORKLOAD_EXPECTED.stdout.replace('PASS', 'PASX')).toString('base64'); });
  const a = withText(changed);
  notAccepted(a, 'workload_outcome_invalid');
  assert.equal(status(a, 'runtime_acceptance'), 'NOT_VERIFIED');
  notAccepted(judge({ guest: {} }), 'guest_not_authorized');
});

test('WP7 missing or contradictory resource observations and missing measured evidence are NOT_VERIFIED; configured limits are never measured values', () => {
  const missing = { ...GOOD_READBACK };
  delete (missing as Record<string, string>)['cgroup.pids.max'];
  let a = judge({ facts: { controlsAfterRun: missing } });
  notAccepted(a, 'resource_controls_not_verified_after_run');
  assert.equal(status(a, 'resource_enforcement_effective'), 'NOT_VERIFIED');
  a = judge({ facts: { controlsBeforeRun: { ...GOOD_READBACK, 'cgroup.memory.max': 'max' } } });
  notAccepted(a, 'resource_controls_not_verified_before_run');
  const m = guestFacts().measured;
  for (const [k, rule] of [['memoryPeakBytes', 'measured_memoryPeakBytes_absent'], ['pidsPeak', 'measured_pidsPeak_absent'], ['cpuUsageUsec', 'measured_cpuUsageUsec_absent'], ['oomKills', 'measured_oomKills_absent'], ['pidsMaxEvents', 'measured_pidsMaxEvents_absent']] as const) {
    a = judge({ facts: { measured: { ...m, [k]: null } } });
    notAccepted(a, rule);
    assert.equal(status(a, 'resource_enforcement_effective'), 'NOT_VERIFIED', rule);
  }
  for (const [over, rule] of [[{ memoryPeakBytes: 513 * 1024 * 1024 }, 'measured_memory_over_limit'], [{ pidsPeak: 129 }, 'measured_pids_over_limit'], [{ oomKills: 1 }, 'measured_oom_kill'],
    [{ pidsMaxEvents: 2 }, 'measured_pids_limit_hit'], [{ cpuUsageUsec: 0 }, 'measured_cpu_usage_zero']] as const)
    notAccepted(judge({ facts: { measured: { ...m, ...over } } }), rule);
  // Network: a nonzero or missing egress counter, or a namespace control not verified after the run.
  notAccepted(judge({ facts: { measured: { ...m, egressPackets: 4 } } }), 'measured_egress_nonzero');
  a = judge({ facts: { measured: { ...m, egressPackets: null } } });
  notAccepted(a, 'measured_egress_absent');
  assert.equal(status(a, 'network_denial_effective'), 'NOT_VERIFIED');
  notAccepted(judge({ facts: { controlsAfterRun: { ...GOOD_READBACK, 'netns.links': 'd0,lo' } } }), 'network_control_netns.links_not_verified');
});

test('WP7 timeout, cancellation and a failed workload are never accepted', () => {
  const fail = enc.encode(`${JSON.stringify({ format: 'phantom-repro/runtime-validation-workload-result/v1', workload: RUNTIME_VALIDATION_WORKLOAD.id, status: 'FAIL', phases: {}, failures: ['disk_digest_mismatch'] })}\n`);
  for (const [f, rule] of [
    [{ events: { timedOut: true, cancelled: false, outputLimitHit: false }, exit: { kind: 'signaled', signal: 'SIGKILL' } }, 'workload_outcome_timeout'],
    [{ events: { timedOut: false, cancelled: true, outputLimitHit: false }, exit: { kind: 'signaled', signal: 'SIGTERM' } }, 'workload_outcome_cancelled'],
    [{ exit: { kind: 'exited', code: 1 }, stdout: { kept: fail, observedBytes: fail.length } }, 'workload_outcome_failure'],
    [{ runtimeVerified: false }, 'runtime_not_verified'],
    [{ workloadVerified: false }, 'workload_not_verified'],
  ] as [Partial<agent.RvTrialFacts>, string][]) {
    const a = judge({ facts: f });
    notAccepted(a, rule);
    assert.equal(status(a, 'runtime_acceptance'), 'NOT_VERIFIED', rule);
  }
});

test('WP7 incomplete cleanup and residual VM, unit or process are NOT_VERIFIED', () => {
  for (const [over, rule] of [
    [{ vm: { deleteConfirmed: false } }, 'vm_delete_not_confirmed'],
    [{ vm: { created: false } }, 'vm_not_exactly_one_created'],
    [{ vm: { createdCount: 2 } }, 'vm_not_exactly_one_created'],
    [{ vm: { observedConfig: { ...structuredClone(VALID_CONFIG), mounts: [{ location: '~' }] } } }, 'vm_observed_config_not_isolated'],
    [{ vm: { observedConfig: undefined } }, 'vm_observed_config_not_isolated'],
    [{ cleanup: { residualVms: ['prc-0123456789abcdef'] } }, 'residual_vm'],
    [{ cleanup: { residualUnits: ['pu-0123456789ab'] } }, 'residual_unit'],
    [{ cleanup: { residualProcesses: 1 } }, 'residual_process'],
    [{ cleanup: { ledgerClosedCleaned: false } }, 'ledger_not_closed_cleaned'],
    [{ cleanup: { registryRunClosed: false } }, 'registry_run_not_closed'],
    [{ facts: { unitRemoved: false } }, 'unit_not_removed'],
  ] as [Over, string][]) {
    const a = judge(over);
    notAccepted(a, rule);
    assert.equal(status(a, 'vm_lifecycle_and_cleanup'), 'NOT_VERIFIED', rule);
    assert.equal(status(a, 'runtime_acceptance'), 'NOT_VERIFIED', rule);
  }
});

test('WP7 truncated evidence and missing post-execution verification stay NOT_VERIFIED or NOT_RUN', () => {
  const big = new Uint8Array(70_000).fill(65);
  const a = judge({ facts: { stdout: { kept: big, observedBytes: big.length }, events: { timedOut: false, cancelled: false, outputLimitHit: true } } });
  notAccepted(a, 'evidence_truncated');
  assert.equal(status(a, 'evidence_complete'), 'NOT_VERIFIED');
  // No executed trial: every item NOT_RUN (never NOT_VERIFIED or VERIFIED by default).
  const notRun = judge({ facts: { started: false } });
  notAccepted(notRun, 'trial_not_started');
  assert.ok(notRun.items.every((i) => i.status === 'NOT_RUN' && i.basis === 'no executed trial'));
});
