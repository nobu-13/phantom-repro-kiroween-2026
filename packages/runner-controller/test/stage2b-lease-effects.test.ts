// Stage 2B WP6-4A A1 (HD-0007): the lease effect plan, single-use effect slots and the S7 / S10 rules R1-R5.
// Synthetic and non-executing: TEST grants, scripted test clocks and test-root registries in fresh OS temporary
// directories (hardening fixtures). An effect slot is only a lease decision; nothing here issues a command.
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
import { admitRuntimeValidationCore, beginRuntimeValidationRun } from '../src/runtime-validation-entry.ts';
import {
  LEASE_EFFECT_PLAN, LEASE_STEPS, completeLeaseStep, consumeLeaseEffect, leaseView, markLeaseRecoveryRequired, requestLeaseStep, revokeLeaseExecution, type LeaseEffect, type LeaseStep,
} from '../src/runtime-validation-lease.ts';
import { testPreflightEvidence } from '../src/testing/readiness-evidence-for-tests.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, testKey } from './support/hardening-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const VM = 'prc-0123456789abcdef';
const BUDGET = STAGE_2B_APPROVED_LIMITS.runBudgetMs;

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
  const nonce = `4e1ec${nonceSeq.toString(16).padStart(27, '0')}`;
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
  return { lease: r.lease, next, reg };
}
type L = ReturnType<typeof leased>;
function permit(l: L, step: LeaseStep, previous?: object, target?: string): object {
  const p = requestLeaseStep(l.lease, step, { ...(previous === undefined ? {} : { previous }), reading: l.next(), ...(target === undefined ? {} : { target }) });
  if (!p.ok) assert.fail(`${step}: ${p.rule}`);
  return p.permit;
}
function complete(p: object): object {
  const c = completeLeaseStep(p, 'SUCCEEDED');
  if (!c.ok || c.receipt === undefined) assert.fail(JSON.stringify(c));
  return c.receipt;
}
const eff = (l: L, p: object, e: LeaseEffect, vmName?: string) => consumeLeaseEffect(p, l.lease, e, { reading: l.next(), ...(vmName === undefined ? {} : { vmName }) });
// Every slot of the step's plan, then complete.
function step(l: L, s: LeaseStep, previous?: object, target?: string): object {
  const p = permit(l, s, previous, target);
  for (const e of LEASE_EFFECT_PLAN[s]) {
    const r = eff(l, p, e, ['create', 'start', 'delete'].includes(e) ? VM : undefined);
    if (!r.ok) assert.fail(`${s}/${e}: ${r.rule}`);
  }
  return complete(p);
}
function throughConfig(l: L): object {
  let r = step(l, 'TRANSPORT_READY');
  for (const s of ['LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED'] as const) r = step(l, s, r);
  return r;
}
const st = (l: L) => leaseView(l.lease)!.state;

test('LE1 the normal S3-S12 sequence consumes every slot of the plan in order; the plan is the HD-0006 plan', (t) => {
  assert.deepEqual(Object.keys(LEASE_EFFECT_PLAN), [...LEASE_STEPS]);
  assert.deepEqual({ ...LEASE_EFFECT_PLAN }, {
    TRANSPORT_READY: ['transport_open'], LIMA_INSPECTED: ['version', 'list'], WRITER_OPENED: ['writer_open'], CONFIG_PUBLISHED: ['config_publish'], VM_CREATED: ['list', 'config_verify', 'create'],
    VM_VERIFIED: ['start', 'list'], GUEST_DONE: [], VM_DELETED: ['list', 'delete', 'list'], RUN_CLOSED: [], EVIDENCE_COLLECTED: [],
  });
  assert.ok(Object.isFrozen(LEASE_EFFECT_PLAN) && Object.values(LEASE_EFFECT_PLAN).every((p) => Object.isFrozen(p)));
  const l = leased(t);
  let r = step(l, 'VM_CREATED', throughConfig(l), VM);
  for (const s of ['VM_VERIFIED', 'GUEST_DONE'] as const) r = step(l, s, r);
  const deleted = step(l, 'VM_DELETED', undefined, VM);
  const closed = step(l, 'RUN_CLOSED', deleted);
  step(l, 'EVIDENCE_COLLECTED', closed);
  assert.equal(st(l), 'CLOSED');
  assert.equal(leaseView(l.lease)!.revocation, undefined, 'the normal sequence revokes nothing');
});

test('LE2 an effect outside the plan, out of order, past the plan or naming another VM is a violation', (t) => {
  for (const [label, run] of [
    ['out_of_order', (l: L, p: object) => eff(l, p, 'list')],
    ['wrong_effect', (l: L, p: object) => eff(l, p, 'create', VM)],
  ] as const) {
    const l = leased(t);
    const p = permit(l, 'LIMA_INSPECTED', step(l, 'TRANSPORT_READY'));
    assert.deepEqual(run(l, p), { ok: false, rule: 'effect_out_of_order' }, label);
    assert.equal(st(l), 'CLEANUP_ONLY', label);
  }
  const l = leased(t);
  const p = permit(l, 'LIMA_INSPECTED', step(l, 'TRANSPORT_READY'));
  assert.ok(eff(l, p, 'version').ok && eff(l, p, 'list').ok);
  assert.deepEqual(eff(l, p, 'list'), { ok: false, rule: 'effect_plan_exhausted' });
  // A VM effect names exactly the recorded target; a non-VM effect names none.
  const m = leased(t);
  const p7 = permit(m, 'VM_CREATED', throughConfig(m), VM);
  assert.deepEqual(eff(m, p7, 'list', VM), { ok: false, rule: 'effect_target_mismatch' });
  const n = leased(t);
  const q7 = permit(n, 'VM_CREATED', throughConfig(n), VM);
  assert.ok(eff(n, q7, 'list').ok);
  assert.ok(eff(n, q7, 'config_verify').ok); // Stage 2B WP6-4B1 (HD-0009): config_verify precedes the create
  assert.deepEqual(eff(n, q7, 'create', 'prc-ffffffffffffffff'), { ok: false, rule: 'effect_target_mismatch' });
  // S9 has no effect in this scope.
  const g = leased(t);
  const created = step(g, 'VM_CREATED', throughConfig(g), VM);
  const p9 = permit(g, 'GUEST_DONE', step(g, 'VM_VERIFIED', created));
  assert.deepEqual(eff(g, p9, 'list'), { ok: false, rule: 'effect_plan_exhausted' });
});

test('LE3 an effect slot is used once; a completed permit, another lease or a forged permit has no slot', (t) => {
  const l = leased(t);
  const p = permit(l, 'TRANSPORT_READY');
  assert.deepEqual(eff(l, p, 'transport_open'), { ok: true, step: 'TRANSPORT_READY', slot: 0 });
  assert.deepEqual(eff(l, p, 'transport_open'), { ok: false, rule: 'effect_plan_exhausted' });
  const m = leased(t);
  const q = permit(m, 'TRANSPORT_READY');
  complete(q);
  assert.deepEqual(eff(m, q, 'transport_open'), { ok: false, rule: 'permit_already_used' });
  const a = leased(t);
  const b = leased(t);
  const pa = permit(a, 'TRANSPORT_READY');
  assert.deepEqual(consumeLeaseEffect(pa, b.lease, 'transport_open', { reading: a.next() }), { ok: false, rule: 'permit_not_for_lease' });
  assert.equal(st(a), 'CLEANUP_ONLY');
  assert.equal(st(b), 'EXECUTION');
  for (const fake of [{ permit: 'TRANSPORT_READY' }, { ...pa }, new Proxy(pa, {}), Object.create(pa) as object, undefined])
    assert.deepEqual(consumeLeaseEffect(fake, b.lease, 'transport_open', { reading: b.next() }), { ok: false, rule: 'permit_not_issued' });
});

test('LE3b (HD-0007 condition 1) the S3 permit and the effect slots are independent single-use units', (t) => {
  // The S3 permit's one slot (transport open) is consumed once; completing the permit consumes no slot and gives no
  // further slot; the receipt is not a permit; a slot of S4 cannot be taken with the S3 permit.
  const l = leased(t);
  const p3 = permit(l, 'TRANSPORT_READY');
  assert.deepEqual(eff(l, p3, 'version'), { ok: false, rule: 'effect_out_of_order' });
  const m = leased(t);
  const q3 = permit(m, 'TRANSPORT_READY');
  assert.ok(eff(m, q3, 'transport_open').ok);
  const r3 = complete(q3);
  assert.deepEqual(consumeLeaseEffect(r3, m.lease, 'transport_open', { reading: m.next() }), { ok: false, rule: 'permit_not_issued' });
  // Reusing the completed S3 permit is a violation (on its own lease, so it is checked on a separate one).
  const u = leased(t);
  const u3 = permit(u, 'TRANSPORT_READY');
  assert.ok(eff(u, u3, 'transport_open').ok);
  complete(u3);
  assert.deepEqual(eff(u, u3, 'transport_open'), { ok: false, rule: 'permit_already_used' });
  assert.equal(st(u), 'CLEANUP_ONLY');
  // A permit completed without consuming its slot never yields it later.
  const n = leased(t);
  const s3 = permit(n, 'TRANSPORT_READY');
  complete(s3);
  assert.deepEqual(eff(n, s3, 'transport_open'), { ok: false, rule: 'permit_already_used' });
  // The S4 permit has its own slots, independent of the S3 slot.
  const p4 = permit(m, 'LIMA_INSPECTED', r3);
  assert.deepEqual(eff(m, p4, 'version'), { ok: true, step: 'LIMA_INSPECTED', slot: 0 });
});

test('LE4 / LE5 (R1) no deletion while the creation is in flight; the "delete then create" counterexample cannot reach CLOSED', (t) => {
  const l = leased(t);
  const p7 = permit(l, 'VM_CREATED', throughConfig(l), VM);
  assert.ok(eff(l, p7, 'list').ok && eff(l, p7, 'config_verify').ok && eff(l, p7, 'create', VM).ok);
  // The create command is in flight: the deletion is refused, nothing is consumed, the lease is unchanged.
  assert.deepEqual(requestLeaseStep(l.lease, 'VM_DELETED', { reading: l.next(), target: VM }), { ok: false, rule: 'vm_creation_in_flight' });
  assert.equal(st(l), 'EXECUTION');
  // The creation succeeds after the refused deletion: the VM exists, so S10 must delete it before S11 (the close
  // without the deletion receipt is refused); there is no path that closes with it.
  complete(p7);
  assert.deepEqual(requestLeaseStep(l.lease, 'RUN_CLOSED', { reading: l.next() }), { ok: false, rule: 'step_out_of_order' });
  const late = step(l, 'VM_DELETED', undefined, VM);
  step(l, 'RUN_CLOSED', late);
  assert.equal(st(l), 'CLOSED');
  const m = leased(t);
  // Stage 2B WP6-4B1 (HD-0009 B3): on an effect-bound lease SUCCEEDED needs the step's effects.
  step(m, 'VM_CREATED', throughConfig(m), VM);
  const deleted = step(m, 'VM_DELETED', undefined, VM);
  // Deletion done: no creation can follow (S7 is single use and R4 refuses every execution step).
  assert.deepEqual(requestLeaseStep(m.lease, 'VM_VERIFIED', { reading: m.next() }), { ok: false, rule: 'vm_deletion_started' });
  step(m, 'RUN_CLOSED', deleted);
  assert.equal(st(m), 'CLOSED');
});

test('LE6 S7 FAILED or UNKNOWN keeps the cleanup target: S10 SUCCEEDED is required before S11', (t) => {
  for (const outcome of ['FAILED', 'UNKNOWN'] as const) {
    const l = leased(t);
    const p7 = permit(l, 'VM_CREATED', throughConfig(l), VM);
    assert.deepEqual(completeLeaseStep(p7, outcome), { ok: true, state: 'CLEANUP_ONLY', receipt: undefined }, outcome);
    assert.equal(leaseView(l.lease)!.revocation, `VM_CREATED_${outcome.toLowerCase()}`);
    assert.equal(leaseView(l.lease)!.cleanupTarget, VM);
    assert.deepEqual(requestLeaseStep(l.lease, 'RUN_CLOSED', { reading: l.next() }), { ok: false, rule: 'step_out_of_order' }, outcome);
    const deleted = step(l, 'VM_DELETED', undefined, VM);
    step(l, 'RUN_CLOSED', deleted);
    assert.equal(st(l), 'CLOSED', outcome);
  }
  // Other execution steps: UNKNOWN shrinks like FAILED; the evidence step changes nothing.
  const m = leased(t);
  assert.deepEqual(completeLeaseStep(permit(m, 'TRANSPORT_READY'), 'UNKNOWN'), { ok: true, state: 'CLEANUP_ONLY', receipt: undefined });
  const closed = step(m, 'RUN_CLOSED');
  assert.deepEqual(completeLeaseStep(permit(m, 'EVIDENCE_COLLECTED', closed), 'UNKNOWN'), { ok: true, state: 'CLOSED', receipt: undefined });
});

test('LE7 (R3) S10 FAILED or UNKNOWN, and S11 UNKNOWN, are RECOVERY_REQUIRED (terminal)', (t) => {
  for (const outcome of ['FAILED', 'UNKNOWN'] as const) {
    const l = leased(t);
    step(l, 'VM_CREATED', throughConfig(l), VM); // WP6-4B1: with its effects
    const p10 = permit(l, 'VM_DELETED', undefined, VM);
    assert.deepEqual(completeLeaseStep(p10, outcome), { ok: true, state: 'RECOVERY_REQUIRED', receipt: undefined }, outcome);
    assert.equal(leaseView(l.lease)!.recovery, `VM_DELETED_${outcome.toLowerCase()}`);
    assert.deepEqual(requestLeaseStep(l.lease, 'RUN_CLOSED', { reading: l.next() }), { ok: false, rule: 'lease_recovery_required' });
  }
  const m = leased(t);
  assert.deepEqual(completeLeaseStep(permit(m, 'RUN_CLOSED'), 'UNKNOWN'), { ok: true, state: 'RECOVERY_REQUIRED', receipt: undefined });
  assert.equal(leaseView(m.lease)!.recovery, 'RUN_CLOSED_unknown');
  // Any other outcome value is a violation.
  const n = leased(t);
  assert.deepEqual(completeLeaseStep(permit(n, 'TRANSPORT_READY'), 'MAYBE' as never), { ok: false, rule: 'outcome_invalid' });
});

test('LE8 (R4) once S10 is requested no execution step is permitted', (t) => {
  const l = leased(t);
  const created = step(l, 'VM_CREATED', throughConfig(l), VM); // WP6-4B1: with its effects
  permit(l, 'VM_DELETED', undefined, VM);
  assert.deepEqual(requestLeaseStep(l.lease, 'VM_VERIFIED', { previous: created, reading: l.next() }), { ok: false, rule: 'vm_deletion_started' });
  assert.equal(st(l), 'CLEANUP_ONLY');
});

test('LE9 (R5, static only) a creation result after the deletion request is RECOVERY_REQUIRED; R1 and R4 make it unreachable', () => {
  const text = readFileSync(path.resolve(here, '../src/runtime-validation-lease.ts'), 'utf8');
  const complete = text.slice(text.indexOf('export function completeLeaseStep('), text.indexOf('export function revokeLeaseExecution('));
  const guard = complete.indexOf("if (p.step === 'VM_CREATED' && r.requested.has('VM_DELETED')) {");
  assert.ok(guard > 0 && complete.indexOf("toRecovery(r, 'vm_created_after_deletion_request');") > guard && guard < complete.indexOf('r.completed.push(p.step);'));
});

test('LE10 effects check the lease state, the registry lock, the clock and the deadline', (t) => {
  // CLEANUP_ONLY: no execution effect; the deletion effects still work.
  const l = leased(t);
  const created = step(l, 'VM_CREATED', throughConfig(l), VM); // WP6-4B1: with its effects
  void created;
  const p8 = permit(l, 'VM_VERIFIED', created);
  revokeLeaseExecution(l.lease, 'operator_stop');
  assert.deepEqual(eff(l, p8, 'start', VM), { ok: false, rule: 'lease_execution_revoked' });
  // A clock that goes back, or a non-issued reading, is a violation.
  const m = leased(t);
  const p3 = permit(m, 'TRANSPORT_READY');
  assert.deepEqual(consumeLeaseEffect(p3, m.lease, 'transport_open', { reading: reading(NOW, 1n) }), { ok: false, rule: 'lease_clock_regressed' });
  const n = leased(t);
  const q3 = permit(n, 'TRANSPORT_READY');
  assert.deepEqual(consumeLeaseEffect(q3, n.lease, 'transport_open', { reading: { epochMs: NOW + 99_000, uncertaintyMs: 1, monotonicNs: 99n } }), { ok: false, rule: 'lease_clock_invalid' });
  // Past the deadline an execution effect is refused (expired); cleanup effects are not deadline-bound.
  const e = leased(t);
  const e3 = permit(e, 'TRANSPORT_READY');
  assert.deepEqual(consumeLeaseEffect(e3, e.lease, 'transport_open', { reading: reading(NOW + BUDGET, 9_000_000_000_000n) }), { ok: false, rule: 'lease_expired' });
  // RECOVERY_REQUIRED and a lost registry lock.
  const r = leased(t);
  const r3 = permit(r, 'TRANSPORT_READY');
  markLeaseRecoveryRequired(r.lease, 'operator');
  assert.deepEqual(eff(r, r3, 'transport_open'), { ok: false, rule: 'lease_recovery_required' });
  const k = leased(t);
  const k3 = permit(k, 'TRANSPORT_READY');
  k.reg.close();
  assert.deepEqual(eff(k, k3, 'transport_open'), { ok: false, rule: 'registry_lock_lost' });
  assert.equal(st(k), 'RECOVERY_REQUIRED');
  // CLOSED: no effect at all.
  const c = leased(t);
  const c11 = permit(c, 'RUN_CLOSED');
  complete(c11);
  assert.deepEqual(eff(c, c11, 'list'), { ok: false, rule: 'lease_closed' });
});
