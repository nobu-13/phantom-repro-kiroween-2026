// Stage 2B WP6-4B1 (HD-0009 B3 / B4): effect completion integrity in the lease. Synthetic and non-executing: TEST grants,
// scripted test clocks and test-root registries in fresh OS temporary directories (hardening fixtures). The lease checks
// only the slots it can see; it never treats a consumed slot as an OS effect (the rest is the driver's, see
// stage2b-phase-b-driver.test.ts). Nothing here issues a command.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter, type HostClockReading } from '../src/host-clock.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import { admitRuntimeValidationCore, beginRuntimeValidationRun } from '../src/runtime-validation-entry.ts';
import { LEASE_EFFECT_PLAN, completeLeaseStep, consumeLeaseEffect, leaseView, requestLeaseStep, type LeaseEffect, type LeaseStep } from '../src/runtime-validation-lease.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, testKey } from './support/hardening-fixtures.ts';

const VM = 'prc-0123456789abcdef';
function reading(epochMs: number, monotonicNs: bigint): HostClockReading {
  const s = [{ wallEpochMs: epochMs, monotonicNs }, { wallEpochMs: epochMs + 1, monotonicNs: monotonicNs + 1_000_000n }];
  const r = new HostClockAdapter({ sample: () => s.shift() }).read();
  if (!r.ok) assert.fail(r.rule);
  return r.reading;
}
let nonceSeq = 0;
function leased(t: TestContext) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const reg = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => reg.close());
  const init = reg.initializeClock(reading(NOW - 300_000, 500_000_000n));
  if (!init.ok) assert.fail(init.rule);
  const key = testKey('hd-stage2b-runtime-validation-1');
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  const tree = readGuestAgentTree(repositoryRoot);
  if (!v2.ok || !tree.ok) assert.fail('integrity');
  nonceSeq += 1;
  const nonce = `ec0c${nonceSeq.toString(16).padStart(28, '0')}`;
  const expected = { integrityManifestDigest: v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`, guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7', privateDataRoot: root, auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: root, nonce, notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: init.anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: reading(NOW, 1_000_000_000n), record: reg, runId: 'rv-1', expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED');
  const a = admitRuntimeValidationCore({ grant: g, evidence: testPreflightEvidence('rv-1'), privateDataRoot: root, limaHome: '/private/tmp/prv2b', repositoryRoot }, () => []);
  if (!a.ok) assert.fail(JSON.stringify(a));
  let ms = NOW + 1_000;
  let ns = 2_000_000_000n;
  const next = (): HostClockReading => { ms += 1_000; ns += 1_000_000_000n; return reading(ms, ns); };
  const r = beginRuntimeValidationRun(a.admission, { grant: g, registry: reg, reading: next() });
  if (!r.ok) assert.fail(JSON.stringify(r));
  return { lease: r.lease, next };
}
type L = ReturnType<typeof leased>;
const permit = (l: L, s: LeaseStep, previous?: object, target?: string): object => {
  const p = requestLeaseStep(l.lease, s, { ...(previous === undefined ? {} : { previous }), reading: l.next(), ...(target === undefined ? {} : { target }) });
  if (!p.ok) assert.fail(`${s}: ${p.rule}`);
  return p.permit;
};
const take = (l: L, p: object, effects: readonly LeaseEffect[]) => {
  for (const e of effects) { const r = consumeLeaseEffect(p, l.lease, e, { reading: l.next(), ...(['create', 'start', 'delete'].includes(e) ? { vmName: VM } : {}) }); if (!r.ok) assert.fail(`${e}: ${r.rule}`); }
};
const succeed = (l: L, s: LeaseStep, previous?: object, target?: string): object => {
  const p = permit(l, s, previous, target);
  take(l, p, LEASE_EFFECT_PLAN[s]);
  const c = completeLeaseStep(p, 'SUCCEEDED');
  if (!c.ok || c.receipt === undefined) assert.fail(JSON.stringify(c));
  return c.receipt;
};
// An effect-bound lease up to S7 requested (S3-S6 with their effects).
function toS7(l: L): object {
  let r = succeed(l, 'TRANSPORT_READY');
  for (const s of ['LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED'] as const) r = succeed(l, s, r);
  return permit(l, 'VM_CREATED', r, VM);
}
const st = (l: L) => leaseView(l.lease)!.state;

test('EC1 on an effect-bound lease SUCCEEDED without the step slots is effects_incomplete (execution step: CLEANUP_ONLY)', (t) => {
  const l = leased(t);
  const p3 = permit(l, 'TRANSPORT_READY');
  take(l, p3, ['transport_open']);
  const r3 = completeLeaseStep(p3, 'SUCCEEDED');
  assert.ok(r3.ok && r3.receipt !== undefined);
  if (!r3.ok || r3.receipt === undefined) return;
  const p4 = permit(l, 'LIMA_INSPECTED', r3.receipt);
  take(l, p4, ['version']);
  assert.deepEqual(completeLeaseStep(p4, 'SUCCEEDED'), { ok: false, rule: 'effects_incomplete' });
  assert.equal(st(l), 'CLEANUP_ONLY');
  assert.equal(leaseView(l.lease)!.revocation, 'effects_incomplete');
});

test('EC2 FAILED and UNKNOWN are always accepted (a failure can always be reported)', (t) => {
  for (const outcome of ['FAILED', 'UNKNOWN'] as const) {
    const l = leased(t);
    const p3 = permit(l, 'TRANSPORT_READY');
    take(l, p3, ['transport_open']);
    const r = completeLeaseStep(p3, 'SUCCEEDED');
    assert.ok(r.ok);
    const p4 = permit(l, 'LIMA_INSPECTED', r.ok ? r.receipt : undefined);
    assert.deepEqual(completeLeaseStep(p4, outcome), { ok: true, state: 'CLEANUP_ONLY', receipt: undefined }, outcome);
  }
});

test('EC3 / S10-4 / S10-5 / S10-6 S10 SUCCEEDED by creation class: listing alone only after NOT_ISSUED or ISSUED_FAILED', (t) => {
  const s10 = (l: L, effects: readonly LeaseEffect[]) => {
    const p = permit(l, 'VM_DELETED', undefined, VM);
    take(l, p, effects);
    return completeLeaseStep(p, 'SUCCEEDED');
  };
  // ISSUED_SUCCEEDED: the listing alone is refused (RECOVERY_REQUIRED); the whole deletion is accepted.
  const a = leased(t);
  const a7 = toS7(a);
  take(a, a7, ['list', 'config_verify', 'create']);
  assert.ok(completeLeaseStep(a7, 'SUCCEEDED').ok);
  assert.deepEqual(s10(a, ['list']), { ok: false, rule: 'effects_incomplete' });
  assert.equal(st(a), 'RECOVERY_REQUIRED');
  const b = leased(t);
  const b7 = toS7(b);
  take(b, b7, ['list', 'config_verify', 'create']);
  completeLeaseStep(b7, 'SUCCEEDED');
  assert.ok(s10(b, ['list', 'delete', 'list']).ok);
  // ISSUED_UNKNOWN: the listing alone is refused (a later creation is possible).
  const c = leased(t);
  const c7 = toS7(c);
  take(c, c7, ['list', 'config_verify', 'create']);
  assert.deepEqual(completeLeaseStep(c7, 'UNKNOWN'), { ok: true, state: 'CLEANUP_ONLY', receipt: undefined });
  assert.deepEqual(s10(c, ['list']), { ok: false, rule: 'effects_incomplete' });
  assert.equal(st(c), 'RECOVERY_REQUIRED');
  // ISSUED_FAILED: the listing alone is accepted (absence by listing); NOT_ISSUED likewise.
  const d = leased(t);
  const d7 = toS7(d);
  take(d, d7, ['list', 'config_verify', 'create']);
  completeLeaseStep(d7, 'FAILED');
  assert.ok(s10(d, ['list']).ok);
  const e = leased(t);
  const e7 = toS7(e);
  take(e, e7, ['list']);
  completeLeaseStep(e7, 'FAILED');
  assert.ok(s10(e, ['list']).ok);
  // A deletion without the listing after it, or no effect at all, is refused for every class.
  const f = leased(t);
  const f7 = toS7(f);
  take(f, f7, ['list', 'config_verify', 'create']);
  completeLeaseStep(f7, 'FAILED');
  assert.deepEqual(s10(f, ['list', 'delete']), { ok: false, rule: 'effects_incomplete' });
  const g = leased(t);
  const g7 = toS7(g);
  completeLeaseStep(g7, 'FAILED');
  assert.deepEqual(s10(g, []), { ok: false, rule: 'effects_incomplete' });
});

test('EC4 S7 SUCCEEDED needs all three slots (list, config_verify, create); without the create it is effects_incomplete', (t) => {
  const l = leased(t);
  const p7 = toS7(l);
  take(l, p7, ['list', 'config_verify']);
  assert.deepEqual(completeLeaseStep(p7, 'SUCCEEDED'), { ok: false, rule: 'effects_incomplete' });
  assert.equal(st(l), 'CLEANUP_ONLY');
  // The refused SUCCEEDED records the creation as not issued (no create slot): the listing alone may close S10.
  const p10 = permit(l, 'VM_DELETED', undefined, VM);
  take(l, p10, ['list']);
  assert.ok(completeLeaseStep(p10, 'SUCCEEDED').ok);
});

test('EC5 a lease that never consumed an effect keeps the WP6-2 completion (LT1-LT25 compatibility)', (t) => {
  const l = leased(t);
  const c = completeLeaseStep(permit(l, 'TRANSPORT_READY'), 'SUCCEEDED');
  assert.ok(c.ok && c.receipt !== undefined);
  assert.equal(st(l), 'EXECUTION');
});
