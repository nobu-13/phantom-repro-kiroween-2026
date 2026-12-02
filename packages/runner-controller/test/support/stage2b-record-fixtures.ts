// Stage 2B WP5 (synthetic, non-executing): TEST execution records for the sanitized evidence tests. Same construction as
// the WP7 acceptance tests: a test grant (test key, in-memory consumption record), a core admission (TEST evidence),
// a registered test guest and an Agent response built by the pure protocol. Every value is synthetic; nothing runs.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import * as agent from '../../guest-agent/protocol.ts';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../../src/code-integrity.ts';
import { HostClockAdapter } from '../../src/host-clock.ts';
import { bindInstanceConfig } from '../../src/lima-backend.ts';
import type { RuntimeValidationExecutionRecordInput } from '../../src/runtime-validation-acceptance.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../../src/runtime-validation-authorization.ts';
import { admitRuntimeValidationCore } from '../../src/runtime-validation-entry.ts';
import { buildRuntimeValidationAgentRequest } from '../../src/runtime-validation-guest.ts';
import { RUNTIME_VALIDATION_WORKLOAD, RUNTIME_VALIDATION_WORKLOAD_EXPECTED } from '../../src/runtime-validation-workload.ts';
import { testPreflightEvidence } from '../../src/testing/readiness-evidence-for-tests.ts';
import { registerTestRuntimeValidationGuest } from '../../src/testing/runtime-validation-guest-for-tests.ts';
import { repositoryRoot } from './candidate-fixtures.ts';
import { HOUR, NOW, testKey } from './hardening-fixtures.ts';
import { VALID_CONFIG } from './lima-fakes.ts';

export { repositoryRoot };
const enc = new TextEncoder();
export const IMAGE_SHA = '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7';
export const PRIVATE_ROOT = '/Users/ghost-operator/PhantomReproPrivate';
export const VM_CONFIG = bindInstanceConfig('/Users/ghost-operator/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img', `${PRIVATE_ROOT}/configs`)!;
export const VM_NAME = 'prc-0123456789abcdef';
const V2 = computeExecutionIntegrityManifest(repositoryRoot);
const TREE = readGuestAgentTree(repositoryRoot);
if (!V2.ok || !TREE.ok) throw new Error('integrity');
export const INTEGRITY_DIGEST = V2.digest;
let nonceSeq = 0;
// The signature of every test envelope issued here (to prove that none reaches a summary).
export const ISSUED_SIGNATURES: string[] = [];
export const ISSUED_NONCES: string[] = [];

export function grantFor(runId: string): unknown {
  const s = [{ wallEpochMs: NOW, monotonicNs: 1_000_000_000n }, { wallEpochMs: NOW + 2, monotonicNs: 1_002_000_000n }];
  const r = new HostClockAdapter({ sample: () => s.shift() }).read();
  if (!r.ok) assert.fail(r.rule);
  const nonces = new Set<string>();
  const anchor = `sha256:${'a'.repeat(64)}`;
  let high = NOW - 300_000;
  const record = {
    consumedNonces: () => new Set(nonces),
    clockState: () => ({ initialized: true as const, anchor, highWaterEpochMs: high, headSeq: 1, headDigest: `sha256:${'b'.repeat(64)}` }),
    beginRun: (_r: string, nonce: string, clock: { epochMs: number }) => { nonces.add(nonce); high = Math.max(high, clock.epochMs); return { ok: true as const }; },
  };
  const key = testKey('hd-stage2b-runtime-validation-1');
  const expected = { integrityManifestDigest: INTEGRITY_DIGEST, guestAgentDigest: TREE.ok ? TREE.digest : '', workloadDigest: RUNTIME_VALIDATION_WORKLOAD.digest, guestImageSha256: IMAGE_SHA,
    privateDataRoot: PRIVATE_ROOT, auditedCommitSha: 'a'.repeat(40) };
  nonceSeq += 1;
  const nonce = `5ec7e7${nonceSeq.toString(16).padStart(26, '0')}`;
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: IMAGE_SHA },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: expected.privateDataRoot, nonce, notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR,
    issuedAtEpochMs: NOW - 120_000, workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: anchor,
  };
  const signatureBase64 = sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64');
  ISSUED_SIGNATURES.push(signatureBase64);
  ISSUED_NONCES.push(nonce);
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64 };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: r.reading, record, runId, expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED');
  return g;
}
export function admit(grant: unknown, runId: string): unknown {
  const a = admitRuntimeValidationCore({ grant, evidence: testPreflightEvidence(runId, {}, VM_CONFIG.digest), privateDataRoot: PRIVATE_ROOT, limaHome: '/private/tmp/prv2b', repositoryRoot }, () => []);
  if (!a.ok) assert.fail(JSON.stringify(a));
  return a.admission;
}

export const GOOD_READBACK = Object.fromEntries(agent.rvControlPlan(agent.RV_TRIAL_LIMITS)!.map((c) => [c.name, c.expected]));
export function guestFacts(over: Partial<agent.RvTrialFacts> = {}): agent.RvTrialFacts {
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

export type Over = Partial<Omit<RuntimeValidationExecutionRecordInput, 'vm' | 'cleanup'>> & {
  vm?: Partial<RuntimeValidationExecutionRecordInput['vm']>; cleanup?: Partial<RuntimeValidationExecutionRecordInput['cleanup']>; facts?: Partial<agent.RvTrialFacts>;
};
let runSeq = 0;
export function recordInput(over: Over = {}, runId = `rv-ghost-${(runSeq += 1)}`): RuntimeValidationExecutionRecordInput {
  const grant = over.grant ?? grantFor(runId);
  const admission = over.admission ?? admit(grant, runId);
  const trialId = over.trialId ?? `${runId}-trial-0`;
  const r = responseFor(trialId, guestFacts(over.facts));
  return {
    runId, grant, admission, guest: over.guest ?? registerTestRuntimeValidationGuest({}), trialId, agentRequestDigest: over.agentRequestDigest ?? r.digest, agentResponseText: over.agentResponseText ?? r.text,
    integrity: over.integrity ?? { auditedCommitSha: 'a'.repeat(40), integrityManifestDigest: INTEGRITY_DIGEST },
    runtime: over.runtime ?? { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: IMAGE_SHA },
    vm: { name: VM_NAME, ledgerName: VM_NAME, listedName: VM_NAME, created: true, createdCount: 1, observedConfig: structuredClone(VALID_CONFIG),
      publishedConfigDigest: VM_CONFIG.digest, deleteConfirmed: true, ...over.vm },
    cleanup: { residualVms: [], residualUnits: [], residualProcesses: 0, ledgerClosedCleaned: true, registryRunClosed: true, ...over.cleanup },
  };
}
