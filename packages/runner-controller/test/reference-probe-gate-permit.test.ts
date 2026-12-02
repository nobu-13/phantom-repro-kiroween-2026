// HD-0031 WP-C C5: the Reference Probe Gate and the permit, with a fresh test-root registry (harness), test keys,
// issued clock readings and synthetic runtime archive bytes. Nothing is executed; nothing is written outside the tmp roots.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { decideReferenceProbeAdmission } from '../src/reference-probe-admission.ts';
import { referenceProbeAuthorizationV2SigningBytes, validateReferenceProbeAuthorizationV2Payload } from '../src/reference-probe-authorization-v2.ts';
import {
  evaluateReferenceProbeGate,
  isIssuedReferenceProbeGateDecision,
  issueReferenceProbeRunPermit,
  issueTestReferenceProbeGateCapabilities,
  productionReferenceProbeGateCapabilities,
  type ReferenceProbeGateDecision,
} from '../src/reference-probe-gate.ts';
import { referenceProbePermitFacts } from '../src/reference-probe-permit.ts';
import { PrivateRunRegistry } from '../src/run-registry.ts';
import { INTAKE, SYNTHETIC_RUNTIME_ARCHIVE, clockAt, sha256Hex } from './support/reference-probe-c3c4-fixtures.ts';
import { PROBE_POLICY, REPO, RUNTIME, T0, harness, nextReading } from './support/reference-probe-c5c6-fixtures.ts';

function setup(t: TestContext, o: Parameters<typeof harness>[1] = {}) {
  const h = harness(t, o);
  const admission = decideReferenceProbeAdmission({ runnerPolicy: PROBE_POLICY, runtimeProfile: RUNTIME.runtimeProfile, reproContract: INTAKE.reproContract, execution: h.fixture.execution,
    plan: h.fixture.plan.plan, planDigest: h.fixture.plan.planDigest });
  const registry = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => { try { registry.close(); } catch { /* closed */ } });
  const caps = issueTestReferenceProbeGateCapabilities({ anchors: h.context.anchors, syntheticRuntimeArchiveSha256: sha256Hex(SYNTHETIC_RUNTIME_ARCHIVE) });
  const input = (over: Record<string, unknown> = {}) => ({ envelopeBytes: h.request.envelopeBytes, executionInput: h.request.executionInput, admission, repositoryRoot: REPO,
    runtimeArchive: SYNTHETIC_RUNTIME_ARCHIVE, clock: nextReading(), registry, ...over }) as never;
  return { h, admission, registry, caps, input };
}
const rules = (r: unknown) => ((r as { status?: string }).status === 'REFUSED' ? [...(r as unknown as { rules: string[] }).rules] : ['<AUTHORIZED>']);
const permitRequest = (x: ReturnType<typeof setup>, handle: unknown, over: Record<string, unknown> = {}) => {
  const id = x.h.fixture.execution.record.execution;
  const store = (handle as { store: object } | undefined)?.store ?? {};
  return x.input({ handle, objects: { runId: id.probeRunId, store, backend: {}, clock: {}, cancellation: {} }, ...over });
};

test('TEST gate: Authorization v2 with the registry ledger view and the real bytes; the synthetic archive is the only remaining rule and is labelled', (t) => {
  const x = setup(t);
  const d = evaluateReferenceProbeGate(x.input(), x.caps);
  assert.equal(d.status, 'AUTHORIZED', JSON.stringify(d));
  const dec = d as ReferenceProbeGateDecision;
  assert.equal(dec.origin, 'TEST');
  assert.equal(dec.runtimeArchive, 'SYNTHETIC_TEST_PIN');
  assert.deepEqual(dec.executionIdentity, x.h.fixture.execution.record.execution);
  assert.notEqual(dec.executionIdentity.probeRunId, dec.draftRunId);
  assert.equal(dec.transferPlanDigest, x.h.fixture.execution.record.transfer.transferPlanDigest);
  assert.equal(dec.executionPermission, 'NOT_GRANTED');
  assert.ok(isIssuedReferenceProbeGateDecision(dec) && !isIssuedReferenceProbeGateDecision({ ...dec }));
});

test('the production gate always refuses; look-alike capabilities, an unheld registry, an uninitialized clock and an active run refuse', (t) => {
  const x = setup(t);
  assert.deepEqual(rules(evaluateReferenceProbeGate(x.input(), productionReferenceProbeGateCapabilities())), ['operation_not_enabled', 'trust_anchor_absent']);
  assert.deepEqual(rules(evaluateReferenceProbeGate(x.input(), { ...x.caps })), ['gate_capabilities_not_issued']);
  assert.throws(() => issueTestReferenceProbeGateCapabilities({ anchors: [], syntheticRuntimeArchiveSha256: undefined }), /synthetic_pin_required/);
  const y = setup(t, { initializeClock: false });
  assert.deepEqual(rules(evaluateReferenceProbeGate(y.input(), y.caps)), ['registry_clock_not_initialized']);
  x.registry.close();
  assert.deepEqual(rules(evaluateReferenceProbeGate(x.input(), x.caps)), ['registry_not_held']);
});

test('refusals: the archive not observed or not the declared synthetic pin, a substituted admission, a tampered envelope, a consumed nonce or run id', (t) => {
  const x = setup(t);
  assert.ok(rules(evaluateReferenceProbeGate(x.input({ runtimeArchive: undefined }), x.caps)).includes('runtime_archive_not_observed'));
  assert.ok(rules(evaluateReferenceProbeGate(x.input({ runtimeArchive: new TextEncoder().encode('other bytes') }), x.caps)).includes('runtime_archive_pin_mismatch'));
  const other = setup(t, { probeRunId: 'rp-ctl-plain-0009' });
  assert.deepEqual(rules(evaluateReferenceProbeGate(x.input({ admission: other.admission }), x.caps)), ['admission_not_for_execution']);
  const bytes = new Uint8Array(x.h.request.envelopeBytes);
  bytes[bytes.length - 40] = bytes[bytes.length - 40]! ^ 1;
  assert.notDeepEqual(rules(evaluateReferenceProbeGate(x.input({ envelopeBytes: bytes }), x.caps)), ['<AUTHORIZED>']);
  // A nonce consumed by another run (durably, in the registry) and the probe run id already registered.
  const nonce = JSON.parse(new TextDecoder().decode(x.h.request.envelopeBytes)).payload.nonce as string;
  const other1 = x.registry.beginRun('rp-other-0001', nonce, clockAt(T0 - 100) as never);
  assert.ok(other1.ok);
  assert.ok(rules(evaluateReferenceProbeGate(x.input(), x.caps)).includes('registry_run_already_active'));
  if (other1.ok) x.registry.closeRun(other1.handle);
  const r = rules(evaluateReferenceProbeGate(x.input(), x.caps));
  assert.ok(r.includes('nonce_replayed') && !r.includes('probe_run_id_reused'), JSON.stringify(r));
});

test('the permit: only after the durable consumption of exactly this nonce, once per decision, for exactly the run objects, after a fresh re-verification', (t) => {
  const x = setup(t);
  const d = evaluateReferenceProbeGate(x.input(), x.caps) as ReferenceProbeGateDecision;
  assert.equal(d.status, 'AUTHORIZED');
  // Before the durable consumption: refused, and the decision is spent (a decision is used once).
  assert.deepEqual([...(issueReferenceProbeRunPermit(d, permitRequest(x, undefined)) as unknown as { rules: string[] }).rules], ['run_not_registered_for_permit']);
  assert.deepEqual([...(issueReferenceProbeRunPermit(d, permitRequest(x, undefined)) as unknown as { rules: string[] }).rules], ['gate_decision_already_used']);
  // A fresh decision, consumed with another nonce: refused.
  const d2 = evaluateReferenceProbeGate(x.input(), x.caps) as ReferenceProbeGateDecision;
  const wrong = x.registry.beginRun(d2.executionIdentity.probeRunId, 'f'.repeat(32), clockAt(T0 + 10_000) as never);
  assert.ok(wrong.ok);
  if (!wrong.ok) return;
  assert.deepEqual([...(issueReferenceProbeRunPermit(d2, permitRequest(x, wrong.handle)) as unknown as { rules: string[] }).rules], ['nonce_not_durably_consumed']);
});

test('the permit after the right consumption: bound to the digests and the identity; the same bytes and clock; changed bytes or objects refuse', (t) => {
  for (const variant of ['ok', 'objects', 'archive', 'rollback'] as const) {
    const x = setup(t);
    const d = evaluateReferenceProbeGate(x.input(), x.caps) as ReferenceProbeGateDecision;
    assert.equal(d.status, 'AUTHORIZED');
    const begun = x.registry.beginRun(d.executionIdentity.probeRunId, d.nonce, nextReading() as never);
    assert.ok(begun.ok);
    if (!begun.ok) return;
    const over = variant === 'objects' ? { objects: { runId: d.executionIdentity.probeRunId, store: {}, backend: {}, clock: {}, cancellation: {} } }
      : variant === 'archive' ? { runtimeArchive: new TextEncoder().encode('changed') }
      : variant === 'rollback' ? { clock: clockAt(T0 - 4000) }
      : {};
    const p = issueReferenceProbeRunPermit(d, permitRequest(x, begun.handle, over));
    if (variant === 'ok') {
      assert.ok(p.ok, JSON.stringify(p));
      if (!p.ok) return;
      const f = referenceProbePermitFacts(p.permit)!;
      assert.deepEqual([f.origin, f.state, f.authorizationDigest, f.executionBindingDigest, f.transferPlanDigest, f.probeAdmissionDigest],
        ['TEST', 'ISSUED', d.authorizationDigest, d.executionBindingDigest, d.transferPlanDigest, d.probeAdmissionDigest]);
      assert.deepEqual(f.executionIdentity, d.executionIdentity);
      assert.deepEqual(f.bound, { scope: false, transport: false, guest: false });
    } else {
      assert.equal(p.ok, false, variant);
      const r = (p as unknown as { rules: string[] }).rules;
      if (variant === 'objects') assert.deepEqual([...r], ['permit_objects_mismatch']);
      if (variant === 'archive') assert.ok(r.includes('runtime_archive_pin_mismatch'), JSON.stringify(r));
      if (variant === 'rollback') assert.ok(r.includes('clock_rollback_detected') || r.includes('not_yet_valid') || r.includes('clock_before_issuance'), JSON.stringify(r));
    }
  }
});

test('one Authorization Digest names one nonce: the digest covers the signed bytes, the nonce is a required signed field, the registry consumes it', (t) => {
  const x = setup(t);
  const payload = JSON.parse(new TextDecoder().decode(x.h.request.envelopeBytes)).payload as Record<string, unknown>;
  const digest = (p: unknown) => createHash('sha256').update(referenceProbeAuthorizationV2SigningBytes(p)!).digest('hex');
  // The nonce is required by the schema (a payload without it is not an authorization).
  const { nonce: _n, ...noNonce } = payload;
  assert.deepEqual([...validateReferenceProbeAuthorizationV2Payload(noNonce, String((payload.principal as { keyId: string }).keyId))], ['payload_schema_invalid']);
  // The signed bytes contain the nonce: the same digest means the same canonical payload, hence the same nonce; a
  // different nonce is always a different digest.
  assert.ok(referenceProbeAuthorizationV2SigningBytes(payload)!.toString('utf8').includes(`"nonce":"${payload.nonce as string}"`));
  assert.equal(digest({ ...payload }), digest(payload));
  for (const n of ['0'.repeat(32), 'f'.repeat(32), '0123456789abcdef0123456789abcdee']) assert.notEqual(digest({ ...payload, nonce: n }), digest(payload));
  // The gate's decision names the digest and its nonce; after the durable consumption the same envelope is refused.
  const d = evaluateReferenceProbeGate(x.input(), x.caps) as ReferenceProbeGateDecision;
  assert.equal(d.authorizationDigest, `sha256:${digest(payload)}`);
  assert.equal(d.nonce, payload.nonce);
  const begun = x.registry.beginRun('rp-ctl-plain-0001', d.nonce, nextReading() as never);
  assert.ok(begun.ok);
  if (begun.ok) x.registry.closeRun(begun.handle);
  const again = evaluateReferenceProbeGate(x.input(), x.caps);
  assert.ok(rules(again).includes('nonce_replayed') && rules(again).includes('probe_run_id_reused'), JSON.stringify(again));
});

test('the re-verification before the permit refuses another validly signed authorization, and an unheld registry', (t) => {
  const x = setup(t);
  const d = evaluateReferenceProbeGate(x.input(), x.caps) as ReferenceProbeGateDecision;
  assert.equal(d.status, 'AUTHORIZED');
  const begun = x.registry.beginRun(d.executionIdentity.probeRunId, d.nonce, nextReading() as never);
  assert.ok(begun.ok);
  if (!begun.ok) return;
  // The same key signs a second authorization (another nonce, not consumed): it verifies on its own, but it is not the
  // authorization the decision named, so the permit is refused.
  const other = x.h.envelope({ nonce: 'c'.repeat(32) });
  assert.equal((evaluateReferenceProbeGate(x.input({ envelopeBytes: other }), x.caps) as { status: string }).status, 'REFUSED', 'a run is active');
  assert.deepEqual([...(issueReferenceProbeRunPermit(d, permitRequest(x, begun.handle, { envelopeBytes: other })) as unknown as { rules: string[] }).rules], ['decision_changed_before_permit']);
  // An unheld registry refuses (a fresh decision on a fresh harness, the registry closed before the permit).
  const y = setup(t);
  const d2 = evaluateReferenceProbeGate(y.input(), y.caps) as ReferenceProbeGateDecision;
  const b2 = y.registry.beginRun(d2.executionIdentity.probeRunId, d2.nonce, nextReading() as never);
  assert.ok(b2.ok);
  if (!b2.ok) return;
  y.registry.close();
  const r = issueReferenceProbeRunPermit(d2, permitRequest(y, b2.handle));
  assert.equal(r.ok, false);
  assert.deepEqual([...(r as unknown as { rules: string[] }).rules], ['registry_not_held']);
});
