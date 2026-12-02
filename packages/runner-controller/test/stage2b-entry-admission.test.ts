// Stage 2B entry admission (STAGE2B-R5-DESIGN-20261110-01, items 5 / 6; r6 audit P0-1 / P0-2). The future
// RUNTIME_VALIDATION_1VM entry can be admitted only after evaluateReadiness is GO over ISSUED preflight evidence for the
// grant's run, the private root check passes and a durably committed grant is claimed (once). The production admission
// collects its evidence itself through the approved verifiers (origin VERIFIER) and takes no facts from the caller;
// self-reported VERIFIED values, TEST evidence and post-execution evidence never admit it. The production entry
// refuses everything and nothing is ever accepted after execution. Pinned by the Stage 2B Policy while it is live.
// Nothing is executed. Writes only into fresh OS temporary directories (a test-root run registry).
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter } from '../src/host-clock.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import {
  STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, runtimeValidationGrantBindings, runtimeValidationGrantState, type OperationScopedTrustAnchor,
} from '../src/runtime-validation-authorization.ts';
import { acceptRuntimeValidation, admitRuntimeValidation, admitRuntimeValidationCore, executeRuntimeValidation, isAdmittedRuntimeValidation, isProductionAdmission } from '../src/runtime-validation-entry.ts';
import { PREFLIGHT_ITEMS, collectPreflightEvidence, evaluateReadiness, type PreflightContext } from '../src/runtime-validation-readiness.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, testKey } from './support/hardening-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT_OK = () => [] as string[];
const SIGNED_ROOT = '/Users/op/PhantomReproPrivate';
const ALL_VERIFIED_FACTS = Object.fromEntries(PREFLIGHT_ITEMS.map(([i]) => [i, { status: 'VERIFIED', basis: 'self-reported' }]));

function grantFor(t: TestContext, nonce: string, options: { readonly signedRootIsRegistryRoot?: boolean } = {}) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => reg.close());
  const reading = (epochMs: number) => {
    const s = [{ wallEpochMs: epochMs, monotonicNs: 1_000_000_000n }, { wallEpochMs: epochMs + 2, monotonicNs: 1_002_000_000n }];
    const r = new HostClockAdapter({ sample: () => s.shift() }).read();
    if (!r.ok) assert.fail(r.rule);
    return r.reading;
  };
  const init = reg.initializeClock(reading(NOW - 300_000));
  if (!init.ok) assert.fail(init.rule);
  const key = testKey('hd-stage2b-runtime-validation-1');
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  const tree = readGuestAgentTree(repositoryRoot);
  if (!v2.ok || !tree.ok) assert.fail('integrity');
  const expected = { integrityManifestDigest: v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`, guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7',
    privateDataRoot: options.signedRootIsRegistryRoot === true ? root : SIGNED_ROOT, auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: expected.privateDataRoot, nonce, notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: init.anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: reading(NOW), record: reg, runId: 'rv-1', expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED');
  // The nonce is durable on disk before anything can be admitted.
  assert.ok(fs.readFileSync(path.join(root, 'registry.jsonl'), 'utf8').includes(`"nonce":"${nonce}"`));
  return { g, reg, root };
}
const input = (grant: unknown, evidence: unknown = testPreflightEvidence('rv-1')) => ({ grant, evidence, privateDataRoot: SIGNED_ROOT, limaHome: '/private/tmp/prv2b', repositoryRoot });
const ctxFor = (grant: unknown, registry?: unknown): PreflightContext => ({ repositoryRoot, grant, registry, backend: undefined, limaHome: '/private/tmp/prv2b-none', runtimeVerification: undefined, runtimeProfile: undefined });

test('admission order: issued GO evidence for the grant run, then the private root, then the grant claim (last); a refusal leaves the grant unclaimed', (t) => {
  const { g } = grantFor(t, '7'.repeat(32));
  // The current repository state, collected by the approved verifiers, is NO-GO: refused at READINESS, not claimed.
  const r1 = admitRuntimeValidationCore(input(g, collectPreflightEvidence(ctxFor(g))), ROOT_OK);
  // (Independent of the live Policy: before and after the Stage 2B activation the test key is never the trusted key.)
  assert.ok(!r1.ok && r1.stage === 'READINESS' && r1.rules.some((r) => r === 'not_verified:trusted_key') && r1.rules.some((r) => r === 'not_verified:node_archive'), JSON.stringify(r1));
  assert.equal(runtimeValidationGrantState(g), 'CLAIMABLE');
  // One item short of GO, an unknown extra item, a post-execution item, or evidence for another run: READINESS.
  assert.ok(!admitRuntimeValidationCore(input(g, testPreflightEvidence('rv-1', { workload_identity: null })), ROOT_OK).ok);
  const extra = admitRuntimeValidationCore(input(g, testPreflightEvidence('rv-1', { extra: { item: 'extra', status: 'VERIFIED', basis: 'x' } })), ROOT_OK);
  assert.ok(!extra.ok && extra.stage === 'READINESS' && extra.rules[0] === 'evidence_item_unknown');
  const post = admitRuntimeValidationCore(input(g, testPreflightEvidence('rv-1', { network_denial_effective: { item: 'network_denial_effective', status: 'VERIFIED', basis: 'x' } })), ROOT_OK);
  assert.ok(!post.ok && post.stage === 'READINESS' && post.rules[0] === 'post_execution_evidence_in_preflight');
  const other = admitRuntimeValidationCore(input(g, testPreflightEvidence('rv-2')), ROOT_OK);
  assert.ok(!other.ok && other.stage === 'READINESS' && other.rules[0] === 'evidence_not_for_grant');
  // GO but the root check fails (or throws): refused at PRIVATE_ROOT, the grant is still not claimed.
  const r2 = admitRuntimeValidationCore(input(g), () => ['private_root_in_cloud_synchronized_folder']);
  assert.ok(!r2.ok && r2.stage === 'PRIVATE_ROOT' && r2.rules[0] === 'private_root_in_cloud_synchronized_folder');
  const r3 = admitRuntimeValidationCore(input(g), () => { throw new Error('io'); });
  assert.ok(!r3.ok && r3.stage === 'PRIVATE_ROOT' && r3.rules[0] === 'private_root_check_failed');
  // Everything passes: admitted once (a TEST admission); the grant cannot admit a second time.
  const ok = admitRuntimeValidationCore(input(g), ROOT_OK);
  assert.ok(ok.ok && ok.admission.runId === 'rv-1' && ok.admission.evidenceOrigin === 'TEST' && isAdmittedRuntimeValidation(ok.admission) && !isProductionAdmission(ok.admission));
  const twice = admitRuntimeValidationCore(input(g), ROOT_OK);
  assert.ok(!twice.ok && twice.stage === 'GRANT' && twice.rules[0] === 'grant_already_claimed');
  assert.ok(!isAdmittedRuntimeValidation(ok.ok ? { ...ok.admission } : {}));
});

test('P0-1 self-reported VERIFIED values never admit: plain facts, plain evidence sets and copies of issued evidence are refused', (t) => {
  const { g } = grantFor(t, '6'.repeat(32));
  const plainSet = { origin: 'VERIFIER', runId: 'rv-1', items: PREFLIGHT_ITEMS.map(([item]) => ({ item, status: 'VERIFIED', basis: 'self-reported' })) };
  for (const forged of [ALL_VERIFIED_FACTS, plainSet, { ...testPreflightEvidence('rv-1') }, null, {}]) {
    const r = admitRuntimeValidationCore(input(g, forged), ROOT_OK);
    assert.ok(!r.ok && r.stage === 'READINESS' && r.rules[0] === 'evidence_not_issued', JSON.stringify(r));
  }
  // The production admission takes no evidence: an evidence or facts field on its input is ignored, the verifiers run.
  const smuggled = { ...ctxFor(g), evidence: testPreflightEvidence('rv-1'), readinessFacts: ALL_VERIFIED_FACTS } as PreflightContext;
  const p = admitRuntimeValidation(smuggled);
  assert.ok(!p.ok && p.stage === 'READINESS' && !p.rules.includes('evidence_origin_not_verifier') && p.rules.includes('not_verified:trusted_key'), JSON.stringify(p));
  assert.equal(runtimeValidationGrantState(g), 'CLAIMABLE');
  // TEST evidence is refused wherever TEST origin is not allowed (the production evaluation).
  assert.ok(evaluateReadiness(testPreflightEvidence('rv-1')).rules.includes('evidence_origin_not_verifier'));
  // A TEST admission is never turned into execution permission by the production entry.
  const ok = admitRuntimeValidationCore(input(g), ROOT_OK);
  assert.ok(ok.ok);
  assert.deepEqual(executeRuntimeValidation(ok.ok ? ok.admission : undefined), { result: 'REFUSED', rules: ['admission_not_production', 'runtime_validation_entry_not_implemented'] });
});

test('P0-1 the approved verifiers read the grant bindings and the real state, not caller values', (t) => {
  const { g, reg, root } = grantFor(t, '5'.repeat(32), { signedRootIsRegistryRoot: true });
  const b = runtimeValidationGrantBindings(g);
  assert.ok(b !== undefined && b.expected.privateDataRoot === root);
  assert.equal(runtimeValidationGrantBindings({ ...g }), undefined);
  const ev = collectPreflightEvidence(ctxFor(g, reg));
  assert.ok(ev.origin === 'VERIFIER' && ev.runId === 'rv-1');
  const st = (i: string) => ev.items.find((x) => x.item === i)!;
  // Verified from the issued grant and the held registry that consumed its nonce for this run.
  assert.equal(st('human_authorization').status, 'VERIFIED');
  assert.equal(st('nonce_registry').status, 'VERIFIED');
  // The grant was signed by a test key, not by the (empty) trusted key list; no bound clock; no real Lima backend.
  assert.equal(st('trusted_key').basis, 'TRUSTED_OPERATION_KEYS is empty');
  assert.equal(st('trusted_clock').status, 'NOT_VERIFIED');
  for (const i of ['lima_binary', 'guest_image', 'vm_limit']) assert.equal(st(i).basis, 'no Lima backend', i);
  // The signed root is a test temporary directory: the real root check refuses it.
  assert.match(st('private_root').basis, /private_root_shared_or_temporary/);
  assert.equal(st('resource_controls_available').basis, 'guest Agent not enabled (AGENT_EXECUTION_ENABLED false)');
  assert.equal(st('workload_identity').basis, 'workload_absent_or_linked');
  // A look-alike registry or a registry for another root is not the nonce registry of this grant.
  const { g: g2 } = grantFor(t, '4'.repeat(32));
  assert.equal(collectPreflightEvidence(ctxFor(g2, reg)).items.find((x) => x.item === 'nonce_registry')!.basis, 'registry is not at the signed private data root');
  assert.equal(collectPreflightEvidence(ctxFor(g, { root, isHeld: () => true })).items.find((x) => x.item === 'nonce_registry')!.basis, 'no held private run registry');
  // NO-GO through the production admission; the grant stays unclaimed.
  const p = admitRuntimeValidation(ctxFor(g, reg));
  assert.ok(!p.ok && p.stage === 'READINESS');
  assert.equal(runtimeValidationGrantState(g), 'CLAIMABLE');
});

test('no admission without a durably committed grant; forged grants and forged admissions are refused', (t) => {
  for (const forged of [undefined, {}, { status: 'AUTHORIZED_AND_CONSUMED', operation: 'RUNTIME_VALIDATION_1VM', runId: 'rv-1', nonce: '8'.repeat(32), executionPermission: 'NOT_GRANTED', liveGate: 'NOT_ENABLED' }]) {
    const r = admitRuntimeValidationCore(input(forged), ROOT_OK);
    assert.ok(!r.ok && r.stage === 'GRANT' && r.rules[0] === 'grant_not_issued', JSON.stringify(r));
    const p = admitRuntimeValidation(ctxFor(forged));
    assert.ok(!p.ok && p.stage === 'READINESS' && p.rules.includes('not_verified:human_authorization'), JSON.stringify(p));
  }
  assert.deepEqual(executeRuntimeValidation({ runId: 'rv-x' }).rules, ['admission_absent', 'runtime_validation_entry_not_implemented']);
  const { g } = grantFor(t, '9'.repeat(32));
  assert.ok(admitRuntimeValidationCore(input(g), ROOT_OK).ok);
});

test('P0-2 nothing is accepted after execution: no execution record exists, every post-execution item is NOT_RUN', (t) => {
  const { g } = grantFor(t, '3'.repeat(32));
  const ok = admitRuntimeValidationCore(input(g), ROOT_OK);
  assert.ok(ok.ok);
  const refused = executeRuntimeValidation(ok.ok ? ok.admission : undefined);
  assert.equal(refused.result, 'REFUSED');
  for (const record of [refused, ok.ok ? ok.admission : undefined, { runId: 'rv-1', executed: true }]) {
    const a = acceptRuntimeValidation(record, testPreflightEvidence('rv-1'));
    assert.ok(a.decision === 'NOT_ACCEPTED' && a.rules[0] === 'execution_record_absent' && a.items.length === 5 && a.items.every((x) => x.status === 'NOT_RUN'));
  }
});

test('the production admission is bound to the verifiers, the signed root and the real private root check', () => {
  const src = fs.readFileSync(path.resolve(here, '../src/runtime-validation-entry.ts'), 'utf8');
  const prod = src.slice(src.indexOf('export function admitRuntimeValidation(ctx: PreflightContext)'), src.indexOf('export function isAdmittedRuntimeValidation'));
  assert.ok(prod.includes('const evidence = collectPreflightEvidence(ctx);'));
  assert.ok(prod.includes('runtimeValidationGrantBindings(ctx.grant)?.expected.privateDataRoot'));
  assert.ok(prod.includes('checkPrivateRuntimeRoot, true);'));
  assert.ok(src.includes('evaluateReadiness(input.evidence, { allowTestOrigin: !production })'));
  assert.ok(src.includes("const rules = !isAdmittedRuntimeValidation(admission) ? ['admission_absent'] : !isProductionAdmission(admission) ? ['admission_not_production'] : [];"));
  // The execution record set has no writer in this scope.
  assert.ok(!/EXECUTION_RECORDS\.add\(/.test(src));
  const readiness = fs.readFileSync(path.resolve(here, '../src/runtime-validation-readiness.ts'), 'utf8');
  assert.equal((readiness.match(/issue\('VERIFIER'/g) ?? []).length, 1);
  assert.equal((readiness.match(/ISSUED_EVIDENCE\.add\(/g) ?? []).length, 1);
});
