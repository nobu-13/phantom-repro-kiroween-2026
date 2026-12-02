// Stage 2B refusal boundary (r4 audit, item 2). Behavior tests through the ACTUAL public entrypoints, with inputs that
// are otherwise valid (test-signed envelopes, a real plan), for the invariants that must hold under Stage 2A AND under
// the Stage 2B Policy: a Candidate run is always REFUSED, the B2 one-VM Smoke is always REFUSED, and a
// RUNTIME_VALIDATION_1VM grant exists only after the durable commit and can be claimed only once.
// Stage 2B Policy r5 pins this file's SHA-256 while Stage 2B is live: changing it needs its own Policy migration.
// Nothing is executed: no VM, Lima, guest, process or network. Writes only into fresh OS temporary directories.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { CELLS, type Cell } from '@phantom-repro/verifier-core';
import { bundleContents, createCandidateGuestAgent, type CandidateExecutorInput } from '../src/candidate-executor.ts';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes, verifyCandidateAuthorization } from '../src/candidate-run-authorization.ts';
import { executeCandidateRun } from '../src/candidate-run-orchestrator.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter } from '../src/host-clock.ts';
import { executeOneVmSmoke, executeOneVmSmokeAsync, PrivateRunRegistry, type AsyncSmokeRequest } from '../src/index.ts';
import { NODE_RUNTIME_PIN } from '../src/runtime-pin.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, claimRuntimeValidationGrant, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import { LIMITS, TX, plan, repositoryRoot } from './support/candidate-fixtures.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { HOUR, NOW, fakeRepo, payload as smokePayload, privateRoot, signEnvelope, testKey } from './support/hardening-fixtures.ts';
import { CONTEXT } from './support/lima-fakes.ts';
import { verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

function candidateEnvelope(h: ReturnType<typeof plan>['h'], key: ReturnType<typeof testKey>) {
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'CANDIDATE_RUN', decisionId: 'hd-candidate-run-test-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: 'a'.repeat(40), integrityManifestDigest: h.integrityManifestDigest,
    runtime: { nodeVersion: NODE_RUNTIME_PIN.version, nodeArchiveSha256: NODE_RUNTIME_PIN.sha256, limaVersion: '2.2.1', vmType: 'vz', trialModel: 'FRESH_VM_PER_TRIAL', guestImageSha256: 'b'.repeat(64) },
    limits: { ...LIMITS }, privateDataRoot: '/private/var/phantom-data', nonce: 'c'.repeat(32), notBeforeEpochMs: NOW - 1000, notAfterEpochMs: NOW + HOUR,
    candidateManifestDigest: h.manifestDigest, candidateDigest: h.candidateDigest, referenceAppSnapshotDigest: h.referenceApp.snapshotDigest,
    generationRequestDigest: h.generationRequestDigest, contractDigest: (h.reproContract as any).digest, changeSetDigest: (h.changeSet as any).digest, admissionRecordDigest: h.admissionRecordDigest,
  };
  return { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
}

test('Candidate run: the public entrypoints refuse a validly signed CANDIDATE_RUN envelope and touch no transport', (t) => {
  const { h, b, p, planDigest } = plan(t);
  const env = candidateEnvelope(h, testKey());
  const run = executeCandidateRun(env);
  assert.equal(run.result, 'REFUSED');
  assert.ok(run.rules.includes('candidate_run_executor_not_implemented'));
  assert.equal(verifyCandidateAuthorization(env, 'CANDIDATE_RUN').status, 'REFUSED');
  const tree = readGuestAgentTree(repositoryRoot);
  assert.ok(tree.ok);
  if (!tree.ok) return;
  const input: CandidateExecutorInput = {
    plan: p, planDigest, handoff: h, bundles: b, transfer: TX,
    contents: Object.fromEntries(CELLS.map((c) => [c, bundleContents(h, c)])) as Record<Cell, ReadonlyMap<string, Uint8Array>>,
    bootstrap: { agentFiles: tree.files, guestAgentDigest: tree.digest, runtimeArchive: new Uint8Array([1]) },
  };
  let transfers = 0;
  let writes = 0;
  const made = createCandidateGuestAgent(input, env, { run: () => { transfers += 1; return undefined; } }, { write: () => { writes += 1; return 'WRITTEN'; } });
  assert.equal(made.ok, false);
  assert.ok(!made.ok && made.rules.includes('candidate_operations_not_enabled'));
  assert.deepEqual([transfers, writes], [0, 0]);
});

test('B2 Smoke: the synchronous entry is retired and the asynchronous entry refuses at AUTHORIZATION without touching the private root', async (t) => {
  assert.deepEqual(executeOneVmSmoke({} as never).result, 'REFUSED');
  const { repo, head } = fakeRepo(t);
  const root = privateRoot(t);
  const runtime = verifiedSyntheticRuntime();
  // A validly test-signed B2_SMOKE_1VM envelope: refused because no production trust anchor exists, not because of its form.
  const envelope = signEnvelope(smokePayload({ sha: head, digest: `sha256:${'d'.repeat(64)}`, root }), testKey());
  const request: AsyncSmokeRequest = {
    runId: 'smoke-1', authorizationEnvelope: envelope, repositoryRoot: repo, privateDataRoot: root,
    runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification,
    limaContext: CONTEXT, configDir: '/Users/op/.prc-private/configs', imagePath: '/Users/op/.prc-private/images/x.img',
  };
  const r = await executeOneVmSmokeAsync(request);
  assert.equal(r.result, 'REFUSED');
  assert.ok(r.result === 'REFUSED' && r.stage === 'AUTHORIZATION' && r.rules.includes('trust_anchor_absent'), JSON.stringify(r));
  assert.deepEqual(fs.readdirSync(root), []);
});

test('RUNTIME_VALIDATION_1VM grant: issued only after the durable commit, claimable exactly once, never forgeable', (t) => {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  const reading = (epochMs: number) => {
    const s = [{ wallEpochMs: epochMs, monotonicNs: 1_000_000_000n }, { wallEpochMs: epochMs + 2, monotonicNs: 1_002_000_000n }];
    const r = new HostClockAdapter({ sample: () => s.shift() }).read();
    if (!r.ok) assert.fail(r.rule);
    return r.reading;
  };
  const init = reg.initializeClock(reading(NOW - 300_000));
  assert.ok(init.ok);
  if (!init.ok) return;
  const key = testKey('hd-stage2b-runtime-validation-1');
  const anchors = [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor];
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  const tree = readGuestAgentTree(repositoryRoot);
  assert.ok(v2.ok && tree.ok);
  if (!v2.ok || !tree.ok) return;
  const expected = { integrityManifestDigest: v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`, guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7',
    privateDataRoot: '/Users/op/PhantomReproPrivate', auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: expected.privateDataRoot, nonce: '6'.repeat(32), notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: init.anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  // The registry has nothing for this nonce before the authorization; a refused attempt leaves it unconsumed and unclaimable.
  assert.ok(!reg.consumedNonces().has('6'.repeat(32)));
  const refused = authorizeRuntimeValidationCore({ ...env, signatureBase64: '' }, { anchors, clock: reading(NOW), record: reg, runId: 'rv-1', expected });
  assert.equal(refused.status, 'REFUSED');
  assert.deepEqual(claimRuntimeValidationGrant(refused), { ok: false, rule: 'grant_not_issued' });
  assert.ok(!reg.consumedNonces().has('6'.repeat(32)));
  const g = authorizeRuntimeValidationCore(env, { anchors, clock: reading(NOW), record: reg, runId: 'rv-1', expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED');
  // When the grant exists, the nonce and the clock record are already durable (re-read from disk here).
  assert.ok(reg.consumedNonces().has('6'.repeat(32)));
  const last = JSON.parse(fs.readFileSync(`${root}/registry.jsonl`, 'utf8').trimEnd().split('\n').at(-1)!);
  assert.deepEqual([last.kind, last.data.nonce], ['RUN_REGISTERED_AT', '6'.repeat(32)]);
  assert.deepEqual(claimRuntimeValidationGrant(g), { ok: true, runId: 'rv-1', nonce: '6'.repeat(32) });
  assert.deepEqual(claimRuntimeValidationGrant(g), { ok: false, rule: 'grant_already_claimed' });
  assert.deepEqual(claimRuntimeValidationGrant({ ...g }), { ok: false, rule: 'grant_not_issued' });
  // The same envelope is never authorized again (nonce consumed), so no second grant can exist.
  const again = authorizeRuntimeValidationCore(env, { anchors, clock: reading(NOW + 10), record: reg, runId: 'rv-2', expected });
  assert.ok(again.status === 'REFUSED' && again.rules.includes('nonce_replayed'));
  // A key scoped to RUNTIME_VALIDATION_1VM never authorizes a CANDIDATE_RUN payload.
  assert.equal(authorizeRuntimeValidationCore({ ...env, payload: { ...payload, operation: 'CANDIDATE_RUN' } }, { anchors, clock: reading(NOW + 20), record: reg, runId: 'rv-3', expected }).status, 'REFUSED');
  reg.close();
});
