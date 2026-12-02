// Stage 2B WP6-2 (HD-0004): the TEST-only run lease. Synthetic and non-executing: test keys, scripted test clocks and a
// test-root run registry in fresh OS temporary directories (hardening fixtures). No production grant, admission, lease,
// OS adapter or execution authority is created; permits have no effect. Nothing touches a VM, Lima, the network or a
// guest.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter, type HostClockReading } from '../src/host-clock.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor } from '../src/runtime-validation-authorization.ts';
import { admitRuntimeValidationCore, beginRuntimeValidationRun, executeRuntimeValidation } from '../src/runtime-validation-entry.ts';
import * as leaseModule from '../src/runtime-validation-lease.ts';
import {
  completeLeaseStep,
  isLeaseReceipt,
  isProductionLease,
  isTestLease,
  issueTestRuntimeValidationLease,
  leaseView,
  markLeaseRecoveryRequired,
  requestLeaseStep,
  revokeLeaseExecution,
  type LeaseStep,
} from '../src/runtime-validation-lease.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, testKey } from './support/hardening-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcText = (f: string) => readFileSync(path.resolve(here, '../src', f), 'utf8');
const ROOT_OK = () => [] as string[];
const VM = 'prc-0123456789abcdef';
const BUDGET = STAGE_2B_APPROVED_LIMITS.runBudgetMs;

// One scripted reading (two samples: the bracket of HostClockAdapter.read).
function reading(epochMs: number, monotonicNs: bigint): HostClockReading {
  const s = [{ wallEpochMs: epochMs, monotonicNs }, { wallEpochMs: epochMs + 1, monotonicNs: monotonicNs + 1_000_000n }];
  const r = new HostClockAdapter({ sample: () => s.shift() }).read();
  if (!r.ok) assert.fail(r.rule);
  return r.reading;
}

let nonceSeq = 0;
// A TEST grant consumed in a test-root registry (the registry keeps the run active and the nonce consumed).
function grantFor(t: TestContext, runId = 'rv-1') {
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
  const nonce = `1ea5e${nonceSeq.toString(16).padStart(27, '0')}`;
  const expected = { integrityManifestDigest: v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`, guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7',
    privateDataRoot: root, auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: root, nonce, notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: init.anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const g = authorizeRuntimeValidationCore(env, { anchors: [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor], clock: reading(NOW, 1_000_000_000n), record: reg, runId, expected });
  assert.equal(g.status, 'AUTHORIZED_AND_CONSUMED');
  return { g, reg, root, nonce, runId };
}
// A TEST admission for the grant (TEST evidence, injected root check), which claims the grant.
function admitted(t: TestContext) {
  const f = grantFor(t);
  const a = admitRuntimeValidationCore({ grant: f.g, evidence: testPreflightEvidence(f.runId), privateDataRoot: f.root, limaHome: '/private/tmp/prv2b', repositoryRoot }, ROOT_OK);
  if (!a.ok) assert.fail(JSON.stringify(a));
  return { ...f, admission: a.admission };
}
// A lease with a clock that advances by one second per reading.
function leased(t: TestContext) {
  const f = admitted(t);
  let ms = NOW + 1_000;
  let ns = 2_000_000_000n;
  const next = (): HostClockReading => { ms += 1_000; ns += 1_000_000_000n; return reading(ms, ns); };
  const r = beginRuntimeValidationRun(f.admission, { grant: f.g, registry: f.reg, reading: next() });
  if (!r.ok) assert.fail(JSON.stringify(r));
  return { ...f, lease: r.lease, next };
}
// Request and complete one step; returns the receipt.
function done(l: { lease: object; next: () => HostClockReading }, step: LeaseStep, previous?: object, target?: string): object {
  const p = requestLeaseStep(l.lease, step, { ...(previous === undefined ? {} : { previous }), reading: l.next(), ...(target === undefined ? {} : { target }) });
  if (!p.ok) assert.fail(`${step}: ${p.rule}`);
  const c = completeLeaseStep(p.permit, 'SUCCEEDED');
  if (!c.ok || c.receipt === undefined) assert.fail(`${step}: ${JSON.stringify(c)}`);
  return c.receipt;
}
function throughCreate(l: { lease: object; next: () => HostClockReading }): object {
  let r = done(l, 'TRANSPORT_READY');
  for (const s of ['LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED'] as const) r = done(l, s, r);
  return done(l, 'VM_CREATED', r, VM);
}
const state = (lease: object) => leaseView(lease)?.state;

test('LT1 a TEST admission gives one TEST lease; the view carries no grant, registry, permit or receipt', (t) => {
  const l = leased(t);
  assert.ok(isTestLease(l.lease));
  assert.equal(isProductionLease(l.lease), false);
  const v = leaseView(l.lease)!;
  assert.deepEqual(Object.keys(v).sort(), ['cleanupTarget', 'completed', 'origin', 'recovery', 'revocation', 'runId', 'state']);
  assert.deepEqual(v, { origin: 'TEST', runId: 'rv-1', state: 'EXECUTION', completed: [], cleanupTarget: undefined, revocation: undefined, recovery: undefined });
  assert.ok(Object.isFrozen(v) && Object.isFrozen(l.lease));
  for (const value of Object.values(v)) assert.ok(value !== l.g && value !== l.reg, 'no authority object in the view');
  assert.deepEqual(Object.keys(l.lease), ['lease']);
});

test('LT2 / LT3 an admission is consumed once; look-alike admissions are refused', (t) => {
  const f = admitted(t);
  const ctx = { grant: f.g, registry: f.reg, reading: reading(NOW + 2_000, 3_000_000_000n) };
  for (const fake of [undefined, {}, { ...f.admission }, new Proxy(f.admission, {}), Object.create(f.admission) as object])
    assert.deepEqual(beginRuntimeValidationRun(fake, ctx), { ok: false, rules: ['admission_absent'] });
  assert.ok(beginRuntimeValidationRun(f.admission, ctx).ok);
  assert.deepEqual(beginRuntimeValidationRun(f.admission, ctx), { ok: false, rules: ['admission_already_leased'] });
  // A failed first attempt also consumes the admission (no retry with other inputs).
  const g = admitted(t);
  assert.ok(!beginRuntimeValidationRun(g.admission, { grant: g.g, registry: {}, reading: reading(NOW + 2_000, 3_000_000_000n) }).ok);
  assert.deepEqual(beginRuntimeValidationRun(g.admission, { grant: g.g, registry: g.reg, reading: reading(NOW + 3_000, 4_000_000_000n) }), { ok: false, rules: ['admission_already_leased'] });
});

test('LT4 a production admission is refused before any lease; nothing writes the production lease set (static: no production admission can be built)', () => {
  const entry = srcText('runtime-validation-entry.ts');
  const begin = entry.slice(entry.indexOf('export function beginRuntimeValidationRun('));
  const consume = begin.indexOf('LEASED_ADMISSIONS.add(admission);');
  const production = begin.indexOf("if (isProductionAdmission(admission)) return Object.freeze({ ok: false as const, rules: Object.freeze(['production_lease_not_implemented']) });");
  const issue = begin.indexOf('return issueTestRuntimeValidationLease(');
  assert.ok(consume > 0 && production > consume && issue > production, 'consume -> refuse production -> TEST issue');
  const lease = srcText('runtime-validation-lease.ts');
  assert.ok(!lease.includes('PRODUCTION_LEASES.add('));
  assert.equal((lease.match(/TEST_LEASES\.add\(/g) ?? []).length, 1);
});

test('LT5 issuance checks I1-I8 (each one broken alone); the single-use record survives a refused attempt', (t) => {
  const ok = (f: ReturnType<typeof admitted>, over: Partial<Parameters<typeof issueTestRuntimeValidationLease>[0]> = {}) =>
    issueTestRuntimeValidationLease({ grant: f.g, runId: f.runId, nonce: f.nonce, privateDataRoot: f.root, limaHome: '/private/tmp/prv2b', vmConfigDigest: f.admission.vmConfigDigest, registry: f.reg,
      reading: reading(NOW + 2_000, 3_000_000_000n), ...over });
  // I1: an unclaimed grant (no admission) and a non-grant.
  const unclaimed = grantFor(t);
  assert.deepEqual(issueTestRuntimeValidationLease({ grant: unclaimed.g, runId: 'rv-1', nonce: unclaimed.nonce, privateDataRoot: unclaimed.root, limaHome: '/private/tmp/prv2b', vmConfigDigest: `sha256:${'1'.repeat(64)}`, registry: unclaimed.reg, reading: reading(NOW + 2_000, 3_000_000_000n) }),
    { ok: false, rules: ['grant_not_claimed'] });
  for (const g of [{}, undefined, { status: 'AUTHORIZED_AND_CONSUMED', runId: 'rv-1', nonce: unclaimed.nonce }])
    assert.deepEqual(issueTestRuntimeValidationLease({ grant: g, runId: 'rv-1', nonce: unclaimed.nonce, privateDataRoot: unclaimed.root, limaHome: '/private/tmp/prv2b', vmConfigDigest: `sha256:${'1'.repeat(64)}`, registry: unclaimed.reg, reading: reading(NOW + 2_000, 3_000_000_000n) }),
      { ok: false, rules: ['grant_not_claimed'] });
  // I2 / I4: a refused attempt still records the grant; the retry is grant_already_leased.
  const a = admitted(t);
  // Another run id is also another run for the registry sensor: both rules.
  assert.deepEqual(ok(a, { runId: 'rv-other' }), { ok: false, rules: ['grant_identity_mismatch', 'registry_run_mismatch'] });
  assert.deepEqual(ok(a), { ok: false, rules: ['grant_already_leased'] });
  const cases: [string | readonly string[], Partial<Parameters<typeof issueTestRuntimeValidationLease>[0]> | ((f: ReturnType<typeof admitted>) => Partial<Parameters<typeof issueTestRuntimeValidationLease>[0]>)][] = [
    [['grant_identity_mismatch', 'registry_run_mismatch'], (f) => ({ nonce: 'f'.repeat(32) === f.nonce ? 'e'.repeat(32) : 'f'.repeat(32) })],
    ['grant_root_mismatch', { privateDataRoot: '/Users/op/PhantomReproPrivate' }],
    ['lease_clock_invalid', { reading: { epochMs: NOW + 2_000, uncertaintyMs: 1, monotonicNs: 3_000_000_000n } }],
    ['lease_clock_invalid', { reading: reading(NOW - 10_000, 3_000_000_000n) }],
    ['registry_not_held', { registry: {} }],
    ['registry_not_held', { registry: Object.create(PrivateRunRegistry.prototype) as object }],
    ['registry_run_mismatch', () => ({ registry: grantFor(t).reg })],
    ['config_digest_invalid', { vmConfigDigest: 'sha256:short' }],
    ['lima_home_invalid', { limaHome: 'relative' }],
  ];
  for (const [rule, over] of cases) {
    const f = admitted(t);
    const r = ok(f, typeof over === 'function' ? over(f) : over);
    assert.deepEqual(r, { ok: false, rules: typeof rule === 'string' ? [rule] : [...rule] }, String(rule));
  }
  // A closed registry is not held.
  const c = admitted(t);
  c.reg.close();
  assert.deepEqual(ok(c), { ok: false, rules: ['registry_not_held'] });
  // I8: the trusted-key check exists (no trusted key can be registered in this scope).
  assert.ok(srcText('runtime-validation-lease.ts').includes("if (TRUSTED_OPERATION_KEYS.includes(bindings.anchor)) rules.push('trusted_key_grant_not_test');"));
});

test('LT6 the normal sequence S3-S12 gives one receipt per step; S11 closes the lease', (t) => {
  const l = leased(t);
  const created = throughCreate(l);
  assert.equal(leaseView(l.lease)!.cleanupTarget, VM);
  const verified = done(l, 'VM_VERIFIED', created);
  const guest = done(l, 'GUEST_DONE', verified);
  assert.ok(isLeaseReceipt(guest, l.lease, 'GUEST_DONE') && !isLeaseReceipt(guest, l.lease, 'VM_DELETED'));
  const deleted = done(l, 'VM_DELETED', undefined, VM);
  const closed = done(l, 'RUN_CLOSED', deleted);
  assert.equal(state(l.lease), 'CLOSED');
  done(l, 'EVIDENCE_COLLECTED', closed);
  assert.deepEqual(leaseView(l.lease)!.completed, ['TRANSPORT_READY', 'LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED', 'VM_CREATED', 'VM_VERIFIED', 'GUEST_DONE', 'VM_DELETED', 'RUN_CLOSED', 'EVIDENCE_COLLECTED']);
  assert.deepEqual(requestLeaseStep(l.lease, 'TRANSPORT_READY', { reading: l.next() }), { ok: false, rule: 'lease_closed' });
});

test('LT7 / LT8 a skipped step or a receipt of another step is out of order and revokes execution', (t) => {
  const a = leased(t);
  const s3 = done(a, 'TRANSPORT_READY');
  assert.deepEqual(requestLeaseStep(a.lease, 'WRITER_OPENED', { previous: s3, reading: a.next() }), { ok: false, rule: 'step_out_of_order' });
  assert.equal(state(a.lease), 'CLEANUP_ONLY');
  const b = leased(t);
  const b3 = done(b, 'TRANSPORT_READY');
  const b4 = done(b, 'LIMA_INSPECTED', b3);
  assert.deepEqual(requestLeaseStep(b.lease, 'CONFIG_PUBLISHED', { previous: b4, reading: b.next() }), { ok: false, rule: 'step_out_of_order' });
  assert.equal(state(b.lease), 'CLEANUP_ONLY');
  // A first step with a previous receipt, and a later step without one, are out of order too.
  const c = leased(t);
  assert.deepEqual(requestLeaseStep(c.lease, 'LIMA_INSPECTED', { reading: c.next() }), { ok: false, rule: 'step_out_of_order' });
  // Revoked meanwhile: an execution step is now refused as revoked.
  assert.deepEqual(requestLeaseStep(c.lease, 'TRANSPORT_READY', { reading: c.next() }), { ok: false, rule: 'lease_execution_revoked' });
});

test('LT9 / LT10 a receipt is used once, a permit is completed once, a step is requested once', (t) => {
  const l = leased(t);
  const s3 = done(l, 'TRANSPORT_READY');
  done(l, 'LIMA_INSPECTED', s3);
  assert.deepEqual(requestLeaseStep(l.lease, 'WRITER_OPENED', { previous: s3, reading: l.next() }), { ok: false, rule: 'receipt_already_used' });
  assert.equal(state(l.lease), 'CLEANUP_ONLY');
  const m = leased(t);
  const p = requestLeaseStep(m.lease, 'TRANSPORT_READY', { reading: m.next() });
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.ok(completeLeaseStep(p.permit, 'SUCCEEDED').ok);
  assert.deepEqual(completeLeaseStep(p.permit, 'SUCCEEDED'), { ok: false, rule: 'permit_already_used' });
  assert.deepEqual(completeLeaseStep(p.permit, 'FAILED'), { ok: false, rule: 'permit_already_used' });
  assert.deepEqual(requestLeaseStep(m.lease, 'TRANSPORT_READY', { reading: m.next() }), { ok: false, rule: 'step_already_requested' });
  assert.equal(state(m.lease), 'CLEANUP_ONLY');
});

test('LT11 a receipt of another run\'s lease is refused and revokes this lease', (t) => {
  const a = leased(t);
  const b = leased(t);
  const a3 = done(a, 'TRANSPORT_READY');
  done(b, 'TRANSPORT_READY');
  assert.deepEqual(requestLeaseStep(b.lease, 'LIMA_INSPECTED', { previous: a3, reading: b.next() }), { ok: false, rule: 'receipt_not_for_run' });
  assert.equal(state(b.lease), 'CLEANUP_ONLY');
  assert.equal(state(a.lease), 'EXECUTION', 'the other lease is untouched');
});

test('LT12 / LT13 after revocation execution steps are refused; cleanup of exactly the recorded VM and the close still work', (t) => {
  const l = leased(t);
  const created = throughCreate(l);
  assert.equal(revokeLeaseExecution(l.lease, 'operator_stop'), 'CLEANUP_ONLY');
  assert.equal(revokeLeaseExecution(l.lease, 'second_reason'), 'CLEANUP_ONLY');
  assert.equal(leaseView(l.lease)!.revocation, 'operator_stop', 'the first reason stays');
  for (const s of ['TRANSPORT_READY', 'LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED', 'VM_CREATED', 'VM_VERIFIED', 'GUEST_DONE'] as const)
    assert.deepEqual(requestLeaseStep(l.lease, s, { previous: created, reading: l.next(), target: VM }), { ok: false, rule: 'lease_execution_revoked' }, s);
  assert.deepEqual(requestLeaseStep(l.lease, 'VM_DELETED', { reading: l.next(), target: 'prc-ffffffffffffffff' }), { ok: false, rule: 'cleanup_target_mismatch' });
  assert.deepEqual(requestLeaseStep(l.lease, 'VM_DELETED', { reading: l.next() }), { ok: false, rule: 'cleanup_target_mismatch' });
  const deleted = done(l, 'VM_DELETED', undefined, VM);
  done(l, 'RUN_CLOSED', deleted);
  assert.equal(state(l.lease), 'CLOSED');
});

test('LT14 deletion before VM creation has no target; the run closes without a VM', (t) => {
  const l = leased(t);
  done(l, 'TRANSPORT_READY');
  assert.deepEqual(requestLeaseStep(l.lease, 'VM_DELETED', { reading: l.next(), target: VM }), { ok: false, rule: 'no_cleanup_target' });
  done(l, 'RUN_CLOSED');
  assert.equal(state(l.lease), 'CLOSED');
  // VM creation needs a VM name of the reviewed pattern.
  const m = leased(t);
  let r = done(m, 'TRANSPORT_READY');
  for (const s of ['LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED'] as const) r = done(m, s, r);
  assert.deepEqual(requestLeaseStep(m.lease, 'VM_CREATED', { previous: r, reading: m.next(), target: 'not-a-vm' }), { ok: false, rule: 'vm_target_invalid' });
  assert.equal(leaseView(m.lease)!.cleanupTarget, undefined);
});

test('LT15 an expired lease refuses execution steps (CLEANUP_ONLY); cleanup and close still work', (t) => {
  const l = leased(t);
  const created = throughCreate(l);
  const late = reading(NOW + BUDGET, 9_000_000_000_000n);
  assert.deepEqual(requestLeaseStep(l.lease, 'VM_VERIFIED', { previous: created, reading: late }), { ok: false, rule: 'lease_expired' });
  assert.equal(state(l.lease), 'CLEANUP_ONLY');
  const p = requestLeaseStep(l.lease, 'VM_DELETED', { reading: reading(NOW + BUDGET + 1_000, 9_001_000_000_000n), target: VM });
  assert.ok(p.ok);
  if (!p.ok) return;
  const c = completeLeaseStep(p.permit, 'SUCCEEDED');
  assert.ok(c.ok && c.receipt !== undefined);
  if (!c.ok || c.receipt === undefined) return;
  const q = requestLeaseStep(l.lease, 'RUN_CLOSED', { previous: c.receipt, reading: reading(NOW + BUDGET + 2_000, 9_002_000_000_000n) });
  assert.ok(q.ok);
});

test('LT16 a clock that goes backwards (wall or monotonic) is refused and revokes execution', (t) => {
  const a = leased(t);
  done(a, 'TRANSPORT_READY');
  assert.deepEqual(requestLeaseStep(a.lease, 'LIMA_INSPECTED', { reading: reading(NOW + 100, 99_000_000_000_000n) }), { ok: false, rule: 'lease_clock_regressed' });
  assert.equal(state(a.lease), 'CLEANUP_ONLY');
  const b = leased(t);
  done(b, 'TRANSPORT_READY');
  assert.deepEqual(requestLeaseStep(b.lease, 'LIMA_INSPECTED', { reading: reading(NOW + 600_000, 1n) }), { ok: false, rule: 'lease_clock_regressed' });
  const c = leased(t);
  assert.deepEqual(requestLeaseStep(c.lease, 'TRANSPORT_READY', { reading: { epochMs: NOW + 9_000, uncertaintyMs: 1, monotonicNs: 9n } }), { ok: false, rule: 'lease_clock_invalid' });
  assert.equal(state(c.lease), 'CLEANUP_ONLY');
});

test('LT17 a lost registry lock makes the lease RECOVERY_REQUIRED; nothing else is permitted, not even cleanup', (t) => {
  const l = leased(t);
  const created = throughCreate(l);
  const outstanding = requestLeaseStep(l.lease, 'VM_VERIFIED', { previous: created, reading: l.next() });
  assert.ok(outstanding.ok);
  l.reg.close();
  assert.deepEqual(requestLeaseStep(l.lease, 'VM_DELETED', { reading: l.next(), target: VM }), { ok: false, rule: 'registry_lock_lost' });
  assert.equal(state(l.lease), 'RECOVERY_REQUIRED');
  assert.equal(leaseView(l.lease)!.recovery, 'registry_lock_lost');
  assert.deepEqual(requestLeaseStep(l.lease, 'RUN_CLOSED', { reading: l.next() }), { ok: false, rule: 'lease_recovery_required' });
  if (outstanding.ok) assert.deepEqual(completeLeaseStep(outstanding.permit, 'SUCCEEDED'), { ok: false, rule: 'lease_recovery_required' });
  // Lock lost before completion: no receipt, RECOVERY_REQUIRED.
  const m = leased(t);
  const p = requestLeaseStep(m.lease, 'TRANSPORT_READY', { reading: m.next() });
  assert.ok(p.ok);
  m.reg.close();
  if (p.ok) assert.deepEqual(completeLeaseStep(p.permit, 'SUCCEEDED'), { ok: false, rule: 'registry_lock_lost' });
  assert.equal(state(m.lease), 'RECOVERY_REQUIRED');
});

test('LT18 copies, Proxies, Object.create and hand-made leases, permits and receipts are not issued', (t) => {
  const l = leased(t);
  const p = requestLeaseStep(l.lease, 'TRANSPORT_READY', { reading: l.next() });
  assert.ok(p.ok);
  if (!p.ok) return;
  for (const fake of [{ ...l.lease }, new Proxy(l.lease, {}), Object.create(l.lease) as object, { lease: 'RUNTIME_VALIDATION_1VM_TEST_LEASE' }, undefined]) {
    assert.deepEqual(requestLeaseStep(fake, 'TRANSPORT_READY', { reading: l.next() }), { ok: false, rule: 'lease_not_issued' });
    assert.equal(isTestLease(fake), false);
    assert.equal(leaseView(fake), undefined);
    assert.equal(revokeLeaseExecution(fake, 'x'), undefined);
  }
  for (const fake of [{ ...p.permit }, new Proxy(p.permit, {}), Object.create(p.permit) as object, { permit: 'TRANSPORT_READY' }])
    assert.deepEqual(completeLeaseStep(fake, 'SUCCEEDED'), { ok: false, rule: 'permit_not_issued' });
  const c = completeLeaseStep(p.permit, 'SUCCEEDED');
  assert.ok(c.ok && c.receipt !== undefined);
  if (!c.ok || c.receipt === undefined) return;
  const receipt = c.receipt;
  const m = leased(t);
  done(m, 'TRANSPORT_READY');
  void receipt;
  for (const fake of [{ receipt: 'TRANSPORT_READY' }, Object.create(receipt) as object]) {
    const n = leased(t);
    done(n, 'TRANSPORT_READY');
    assert.deepEqual(requestLeaseStep(n.lease, 'LIMA_INSPECTED', { previous: fake, reading: n.next() }), { ok: false, rule: 'receipt_not_issued' });
    assert.equal(state(n.lease), 'CLEANUP_ONLY');
  }
});

test('LT19 / LT21 the lease module has no class and a fixed set of exported functions; none creates a production lease', () => {
  const text = srcText('runtime-validation-lease.ts');
  assert.ok(!/\bclass\s/.test(text.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')), 'no class declaration');
  for (const m of text.matchAll(/\bnew\s+([A-Za-z]+)/g)) assert.ok(['WeakMap', 'WeakSet', 'Set'].includes(m[1] as string), `new ${m[1]}`);
  const fns = Object.entries(leaseModule).filter(([, v]) => typeof v === 'function').map(([k]) => k).sort();
  // Stage 2B WP6-4A A1 (HD-0007): consumeLeaseEffect added.
  assert.deepEqual(fns, ['completeLeaseStep', 'consumeLeaseEffect', 'isLeaseReceipt', 'isProductionLease', 'isTestLease', 'issueTestRuntimeValidationLease', 'leaseView', 'markLeaseRecoveryRequired', 'requestLeaseStep', 'revokeLeaseExecution']);
  for (const [name, v] of Object.entries(leaseModule)) if (typeof v === 'function') assert.ok(!/^class\b/.test(Function.prototype.toString.call(v)), `${name} is a class`);
  assert.ok(!fns.some((f) => /production/i.test(f) && f !== 'isProductionLease'));
});

test('LT20 RECOVERY_REQUIRED is terminal; failed steps shrink the lease as specified', (t) => {
  const l = leased(t);
  const p = requestLeaseStep(l.lease, 'TRANSPORT_READY', { reading: l.next() });
  assert.ok(p.ok);
  assert.equal(markLeaseRecoveryRequired(l.lease, 'operator'), 'RECOVERY_REQUIRED');
  assert.equal(revokeLeaseExecution(l.lease, 'later'), 'RECOVERY_REQUIRED');
  for (const s of ['TRANSPORT_READY', 'VM_DELETED', 'RUN_CLOSED', 'EVIDENCE_COLLECTED'] as const)
    assert.deepEqual(requestLeaseStep(l.lease, s, { reading: l.next(), target: VM }), { ok: false, rule: 'lease_recovery_required' }, s);
  if (p.ok) assert.deepEqual(completeLeaseStep(p.permit, 'SUCCEEDED'), { ok: false, rule: 'lease_recovery_required' });
  // A failed execution step: CLEANUP_ONLY, no receipt. A failed close: RECOVERY_REQUIRED.
  const m = leased(t);
  const q = requestLeaseStep(m.lease, 'TRANSPORT_READY', { reading: m.next() });
  assert.ok(q.ok);
  if (q.ok) assert.deepEqual(completeLeaseStep(q.permit, 'FAILED'), { ok: true, state: 'CLEANUP_ONLY', receipt: undefined });
  const close = requestLeaseStep(m.lease, 'RUN_CLOSED', { reading: m.next() });
  assert.ok(close.ok);
  if (close.ok) assert.deepEqual(completeLeaseStep(close.permit, 'FAILED'), { ok: true, state: 'RECOVERY_REQUIRED', receipt: undefined });
  // Evidence is only after the close.
  const n = leased(t);
  assert.deepEqual(requestLeaseStep(n.lease, 'EVIDENCE_COLLECTED', { reading: n.next() }), { ok: false, rule: 'step_out_of_order' });
  assert.equal(state(n.lease), 'CLEANUP_ONLY');
});

test('LT22 the production entry and the pinned admission bodies are unchanged; a TEST lease never makes an admission production', (t) => {
  const l = leased(t);
  assert.deepEqual(executeRuntimeValidation(l.admission), { result: 'REFUSED', rules: ['admission_not_production', 'runtime_validation_entry_not_implemented'] });
  const entry = srcText('runtime-validation-entry.ts');
  const pinned = entry.slice(entry.indexOf('export function admitRuntimeValidation(ctx: PreflightContext)'), entry.indexOf('export function isAdmittedRuntimeValidation'));
  assert.ok(pinned.length > 0 && !pinned.includes('Lease') && !pinned.includes('lease'));
  assert.ok(entry.indexOf('export function beginRuntimeValidationRun(') > entry.indexOf('export function acceptRuntimeValidation('), 'the lease entry is appended after the existing functions');
  assert.equal(isProductionLease(l.lease), false);
  assert.equal(leaseView(l.lease)!.origin, 'TEST');
});

// WP6-2 review finding F-1 / F-2 (HD-0004 scope): the close and outstanding permits.
test('LT23 (F-1) RUN_CLOSED is refused while a permit is outstanding; a late S3 cannot change a CLOSED lease', (t) => {
  const l = leased(t);
  const p3 = requestLeaseStep(l.lease, 'TRANSPORT_READY', { reading: l.next() });
  assert.ok(p3.ok);
  if (!p3.ok) return;
  assert.deepEqual(requestLeaseStep(l.lease, 'RUN_CLOSED', { reading: l.next() }), { ok: false, rule: 'permits_outstanding' });
  assert.deepEqual(leaseView(l.lease), { origin: 'TEST', runId: 'rv-1', state: 'CLEANUP_ONLY', completed: [], cleanupTarget: undefined, revocation: 'permits_outstanding', recovery: undefined });
  // The refused close consumed nothing: once S3 is completed (here FAILED) the close is permitted and closes.
  assert.deepEqual(completeLeaseStep(p3.permit, 'FAILED'), { ok: true, state: 'CLEANUP_ONLY', receipt: undefined });
  done(l, 'RUN_CLOSED');
  assert.equal(state(l.lease), 'CLOSED');
  assert.deepEqual(completeLeaseStep(p3.permit, 'SUCCEEDED'), { ok: false, rule: 'permit_already_used' });
  assert.deepEqual(leaseView(l.lease)!.completed, ['RUN_CLOSED']);
  // A late success of an outstanding step in CLEANUP_ONLY is still recorded before the close (existing contract).
  const m = leased(t);
  const q3 = requestLeaseStep(m.lease, 'TRANSPORT_READY', { reading: m.next() });
  assert.ok(q3.ok);
  if (!q3.ok) return;
  revokeLeaseExecution(m.lease, 'operator_stop');
  assert.deepEqual(requestLeaseStep(m.lease, 'RUN_CLOSED', { reading: m.next() }), { ok: false, rule: 'permits_outstanding' });
  assert.equal(leaseView(m.lease)!.revocation, 'operator_stop', 'the first reason stays');
  const c3 = completeLeaseStep(q3.permit, 'SUCCEEDED');
  assert.ok(c3.ok && c3.state === 'CLEANUP_ONLY' && c3.receipt !== undefined);
  done(m, 'RUN_CLOSED');
  assert.deepEqual(leaseView(m.lease)!.completed, ['TRANSPORT_READY', 'RUN_CLOSED']);
});

test('LT24 (F-2) once RUN_CLOSED is permitted no other step is permitted; no VM can be created during the close', (t) => {
  const l = leased(t);
  let r = done(l, 'TRANSPORT_READY');
  for (const s of ['LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED'] as const) r = done(l, s, r);
  const close = requestLeaseStep(l.lease, 'RUN_CLOSED', { reading: l.next() });
  assert.ok(close.ok);
  if (!close.ok) return;
  assert.deepEqual(requestLeaseStep(l.lease, 'VM_CREATED', { previous: r, reading: l.next(), target: VM }), { ok: false, rule: 'lease_closing' });
  assert.equal(leaseView(l.lease)!.cleanupTarget, undefined, 'no cleanup target was recorded');
  assert.deepEqual(requestLeaseStep(l.lease, 'VM_DELETED', { reading: l.next(), target: VM }), { ok: false, rule: 'lease_closing' });
  assert.deepEqual(requestLeaseStep(l.lease, 'RUN_CLOSED', { reading: l.next() }), { ok: false, rule: 'step_already_requested' });
  assert.deepEqual(requestLeaseStep(l.lease, 'EVIDENCE_COLLECTED', { reading: l.next() }), { ok: false, rule: 'step_out_of_order' }, 'evidence only after CLOSED');
  const c = completeLeaseStep(close.permit, 'SUCCEEDED');
  assert.ok(c.ok && c.state === 'CLOSED' && c.receipt !== undefined);
  if (!c.ok || c.receipt === undefined) return;
  done(l, 'EVIDENCE_COLLECTED', c.receipt);
  assert.deepEqual(leaseView(l.lease)!.completed, ['TRANSPORT_READY', 'LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED', 'RUN_CLOSED', 'EVIDENCE_COLLECTED']);
  // A VM whose creation is still outstanding: Stage 2B WP6-4A A1 (HD-0007, R1) refuses S10 while S7 is in flight
  // (nothing consumed); after S7 completes the recorded target is deleted and S11 closes.
  const m = leased(t);
  let s = done(m, 'TRANSPORT_READY');
  for (const st of ['LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED'] as const) s = done(m, st, s);
  const p7 = requestLeaseStep(m.lease, 'VM_CREATED', { previous: s, reading: m.next(), target: VM });
  assert.ok(p7.ok);
  if (!p7.ok) return;
  assert.deepEqual(requestLeaseStep(m.lease, 'VM_DELETED', { reading: m.next(), target: VM }), { ok: false, rule: 'vm_creation_in_flight' });
  assert.equal(state(m.lease), 'EXECUTION');
  assert.deepEqual(completeLeaseStep(p7.permit, 'FAILED'), { ok: true, state: 'CLEANUP_ONLY', receipt: undefined });
  const deleted = done(m, 'VM_DELETED', undefined, VM);
  done(m, 'RUN_CLOSED', deleted);
  assert.equal(state(m.lease), 'CLOSED');
  assert.deepEqual(leaseView(m.lease)!.completed, ['TRANSPORT_READY', 'LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED', 'VM_DELETED', 'RUN_CLOSED']);
});

test('LT25 after CLOSED only EVIDENCE_COLLECTED completes; the CLOSED completion guard and the pending set exist (static: no other permit can be outstanding at CLOSED)', (t) => {
  const text = srcText('runtime-validation-lease.ts');
  const complete = text.slice(text.indexOf('export function completeLeaseStep('), text.indexOf('export function revokeLeaseExecution('));
  const guard = complete.indexOf("if (r.state === 'CLOSED' && p.step !== 'EVIDENCE_COLLECTED') return refusedStep('lease_closed');");
  assert.ok(guard > 0 && guard < complete.indexOf('r.completed.push(p.step);'), 'the guard precedes every state or completed change');
  assert.ok(complete.indexOf('r.pending.delete(permit as object);') > 0 && complete.indexOf('r.pending.delete(permit as object);') < guard);
  // Behaviour: the evidence step still completes after CLOSED, once; a failed evidence step leaves CLOSED.
  const l = leased(t);
  const closed = done(l, 'RUN_CLOSED');
  const e = requestLeaseStep(l.lease, 'EVIDENCE_COLLECTED', { previous: closed, reading: l.next() });
  assert.ok(e.ok);
  if (e.ok) assert.deepEqual(completeLeaseStep(e.permit, 'FAILED'), { ok: true, state: 'CLOSED', receipt: undefined });
  assert.deepEqual(leaseView(l.lease)!.completed, ['RUN_CLOSED']);
  assert.equal(state(l.lease), 'CLOSED');
  // RECOVERY_REQUIRED with an outstanding permit stays terminal (existing contract): no close, no completion.
  const m = leased(t);
  const p = requestLeaseStep(m.lease, 'TRANSPORT_READY', { reading: m.next() });
  assert.ok(p.ok);
  markLeaseRecoveryRequired(m.lease, 'operator');
  assert.deepEqual(requestLeaseStep(m.lease, 'RUN_CLOSED', { reading: m.next() }), { ok: false, rule: 'lease_recovery_required' });
  if (p.ok) assert.deepEqual(completeLeaseStep(p.permit, 'SUCCEEDED'), { ok: false, rule: 'lease_recovery_required' });
  assert.deepEqual(leaseView(m.lease)!.completed, []);
});
