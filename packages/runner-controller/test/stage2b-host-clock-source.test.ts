// Stage 2B WP1a (non-executing): the macOS host clocks bound to HostClockAdapter (HP-03-a, a local host / operator
// trust assumption, never an attestation). Synthetic readings come from injected clock operations; the production
// source reads the real wall and monotonic clocks (nothing else: no VM, Lima, process or network). No file is written.
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { test } from 'node:test';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HOST_CLOCK_SOURCE_BOUND, HOST_CLOCK_TOLERANCE_MS, HOST_CLOCK_TRUST, HostClockAdapter, isIssuedHostClockReading, type HostClockReading } from '../src/host-clock.ts';
import { hostClockSourceOver, isProductionHostClockReading, readProductionHostClock, type OsClockOperations } from '../src/host-clock-source.ts';
import { TRUSTED_WALL_CLOCK_AVAILABLE } from '../src/human-authorization.ts';
import {
  STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, TRUSTED_CLOCK_AVAILABLE, authorizeRuntimeValidation, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor,
} from '../src/runtime-validation-authorization.ts';
import { executeRuntimeValidation } from '../src/runtime-validation-entry.ts';
import { verifyTrustedClock } from '../src/runtime-validation-readiness.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, testKey } from './support/hardening-fixtures.ts';

const MS = 1_000_000n;
const T0 = 1_800_000_000_000;
// Scripted clock operations: one [wall ms, monotonic ms] pair per sample.
function ops(pairs: [unknown, unknown][]): OsClockOperations {
  let i = 0;
  let j = 0;
  return {
    wallEpochMs: () => { const p = pairs[i++]; if (p === undefined) throw new Error('no sample'); return p[0]; },
    monotonicNs: () => { const p = pairs[j++]; if (p === undefined) throw new Error('no sample'); return typeof p[1] === 'number' ? BigInt(p[1]) * MS : p[1]; },
  };
}
const adapterOver = (pairs: [unknown, unknown][]) => new HostClockAdapter(hostClockSourceOver(ops(pairs)));

test('WP1a valid synthetic readings: issued, bounded uncertainty, monotonic elapsed time; never production readings', () => {
  const c = adapterOver([[T0, 5000], [T0 + 2, 5002], [T0 + 10_000, 15_000], [T0 + 10_001, 15_001]]);
  const a = c.read();
  const b = c.read();
  assert.ok(a.ok && b.ok);
  assert.equal(a.ok && a.reading.epochMs, T0);
  assert.ok(a.ok && a.reading.uncertaintyMs <= HOST_CLOCK_TOLERANCE_MS && a.reading.trust === 'LOCAL_HOST_OPERATOR_ASSUMPTION');
  assert.equal(a.ok && b.ok ? c.elapsedMs(a.reading, b.reading) : -1, 10_000);
  for (const r of [a, b]) assert.ok(r.ok && isIssuedHostClockReading(r.reading) && !isProductionHostClockReading(r.reading));
  // The trust statement is unchanged: a local assumption, no attestation.
  assert.equal(HOST_CLOCK_TRUST.independentAttestation, 'NONE');
  assert.equal(HOST_CLOCK_TRUST.trust, 'LOCAL_HOST_OPERATOR_ASSUMPTION');
});

test('WP1a wall-clock and monotonic-clock rollback, discontinuity and excessive uncertainty refuse and fault the adapter for good', () => {
  const cases: [[unknown, unknown][], string][] = [
    [[[T0, 5000], [T0 - 1, 5001]], 'wall_clock_backwards'],
    [[[T0, 5000], [T0 + 1, 4999]], 'monotonic_clock_backwards'],
    [[[T0, 5000], [T0 + 1, 5001], [T0 - 10, 6000], [T0 - 9, 6001]], 'wall_clock_backwards'],
    [[[T0, 5000], [T0 + 1, 5001], [T0 + 1000, 4000], [T0 + 1001, 4001]], 'monotonic_clock_backwards'],
    [[[T0, 5000], [T0 + 1, 5001], [T0 + 60_000, 6000], [T0 + 60_001, 6001]], 'clock_discontinuity'],
    [[[T0, 5000], [T0 + 1500, 6500]], 'clock_reading_too_slow'],
    [[[T0, 5000], [T0 + 1200, 5000]], 'clock_reading_too_slow'],
  ];
  for (const [pairs, rule] of cases) {
    const c = adapterOver(pairs);
    let r = c.read();
    if (pairs.length === 4) { assert.ok(r.ok, rule); r = c.read(); }
    assert.ok(!r.ok && r.rule === rule, `${rule}: ${JSON.stringify(r.ok ? 'ok' : r.rule)}`);
    assert.ok(c.faulted);
    const again = c.read();
    assert.ok(!again.ok && again.rule === 'clock_adapter_faulted');
  }
});

test('WP1a invalid OS clock values fail closed (clock_sample_invalid / clock_source_threw)', () => {
  // Each case has exactly one invalid value: the wall clock (with a valid monotonic value) or the monotonic clock.
  const bad: [unknown, unknown][] = [[Number.NaN, 1n], [Number.POSITIVE_INFINITY, 1n], [0, 1n], [-1, 1n], [T0 + 0.5, 1n], [String(T0), 1n], [Number.MAX_SAFE_INTEGER + 2, 1n], [undefined, 1n],
    [BigInt(T0), 1n], [T0, -1n], [T0, 5], [T0, '5'], [T0, undefined]];
  const control = new HostClockAdapter(hostClockSourceOver({ wallEpochMs: () => T0, monotonicNs: () => 1n })).read();
  assert.ok(control.ok);
  for (const [w, m] of bad) {
    const c = new HostClockAdapter(hostClockSourceOver({ wallEpochMs: () => w, monotonicNs: () => m }));
    const r = c.read();
    assert.ok(!r.ok && r.rule === 'clock_sample_invalid', `${String(w)} / ${String(m)}`);
  }
  for (const thrower of [{ wallEpochMs: () => { throw new Error('x'); }, monotonicNs: () => 1n }, { wallEpochMs: () => T0, monotonicNs: () => { throw new Error('x'); } }]) {
    const r = new HostClockAdapter(hostClockSourceOver(thrower)).read();
    assert.ok(!r.ok && r.rule === 'clock_source_threw');
  }
});

test('WP1a the production source reads the bound OS clocks; only its readings are production readings', () => {
  assert.equal(HOST_CLOCK_SOURCE_BOUND, true);
  assert.equal(TRUSTED_CLOCK_AVAILABLE, true);
  assert.equal(TRUSTED_WALL_CLOCK_AVAILABLE, false);
  const a = readProductionHostClock();
  const b = readProductionHostClock();
  assert.ok(a.ok && b.ok, `${a.ok ? 'ok' : a.rule} / ${b.ok ? 'ok' : b.rule}`);
  if (!a.ok || !b.ok) return;
  for (const r of [a.reading, b.reading]) {
    assert.ok(isProductionHostClockReading(r) && Number.isSafeInteger(r.epochMs) && r.epochMs > 1_700_000_000_000 && r.uncertaintyMs <= HOST_CLOCK_TOLERANCE_MS);
  }
  assert.ok(b.reading.monotonicNs >= a.reading.monotonicNs && b.reading.epochMs >= a.reading.epochMs);
  // Look-alikes and test-clock readings are not production readings.
  const synthetic = adapterOver([[a.reading.epochMs, 1], [a.reading.epochMs + 1, 2]]).read();
  assert.ok(synthetic.ok && !isProductionHostClockReading(synthetic.reading));
  for (const fake of [{ ...a.reading }, Object.freeze({ ...a.reading }), { source: 'MACOS_HOST_CLOCK', epochMs: a.reading.epochMs, uncertaintyMs: 0, monotonicNs: 0n }, undefined])
    assert.equal(isProductionHostClockReading(fake), false);
});

// --- authorization and readiness ------------------------------------------------------------------------------------------

function memoryRecord(highWaterEpochMs: number) {
  const nonces = new Set<string>();
  let high = highWaterEpochMs;
  const anchor = `sha256:${'a'.repeat(64)}`;
  return {
    consumedNonces: () => new Set(nonces),
    clockState: () => ({ initialized: true as const, anchor, highWaterEpochMs: high, headSeq: 1, headDigest: `sha256:${'b'.repeat(64)}` }),
    beginRun: (_runId: string, nonce: string, clock: { epochMs: number }) => {
      if (nonces.has(nonce)) return { ok: false as const, rules: ['authorization_replayed'] };
      nonces.add(nonce); high = Math.max(high, clock.epochMs); return { ok: true as const };
    },
    anchor,
  };
}
function authorize(clock: HostClockReading, record: ReturnType<typeof memoryRecord>, nonce: string, runId: string, issuedAtEpochMs = clock.epochMs - 120_000) {
  const key = testKey('hd-stage2b-runtime-validation-1');
  const v2 = computeExecutionIntegrityManifest(repositoryRoot);
  const tree = readGuestAgentTree(repositoryRoot);
  if (!v2.ok || !tree.ok) assert.fail('integrity');
  const expected = { integrityManifestDigest: v2.digest, guestAgentDigest: tree.digest, workloadDigest: `sha256:${'9'.repeat(64)}`, guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7',
    privateDataRoot: '/Users/op/PhantomReproPrivate', auditedCommitSha: 'a'.repeat(40) };
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: expected.auditedCommitSha, integrityManifestDigest: expected.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: expected.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: expected.privateDataRoot, nonce, notBeforeEpochMs: clock.epochMs - 60_000, notAfterEpochMs: clock.epochMs + HOUR, issuedAtEpochMs,
    workloadDigest: expected.workloadDigest, guestAgentDigest: expected.guestAgentDigest, registryAnchor: record.anchor,
  };
  const env = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  const anchor = { ...key.anchor, validFromEpochMs: clock.epochMs - HOUR, validUntilEpochMs: clock.epochMs + 24 * HOUR, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor;
  return authorizeRuntimeValidationCore(env, { anchors: [anchor], clock, record, runId, expected });
}

test('WP1a test clocks are rejected from production readiness; a production reading of the bound source is accepted', () => {
  const p = readProductionHostClock();
  assert.ok(p.ok);
  if (!p.ok) return;
  const now = p.reading.epochMs;
  const synthetic = adapterOver([[now, 1], [now + 1, 2]]).read();
  assert.ok(synthetic.ok);
  if (!synthetic.ok) return;
  const withTestClock = authorize(synthetic.reading, memoryRecord(now - 300_000), 'c'.repeat(32), 'rv-1');
  assert.equal(withTestClock.status, 'AUTHORIZED_AND_CONSUMED');
  assert.deepEqual(verifyTrustedClock(withTestClock), { item: 'trusted_clock', status: 'NOT_VERIFIED', basis: 'the reading is not from the bound OS clock source' });
  const withOsClock = authorize(p.reading, memoryRecord(now - 300_000), 'd'.repeat(32), 'rv-2');
  assert.equal(withOsClock.status, 'AUTHORIZED_AND_CONSUMED');
  const v = verifyTrustedClock(withOsClock);
  assert.equal(v.status, 'VERIFIED');
  assert.match(v.basis, /HP-03-a, not an attestation/);
  assert.equal(verifyTrustedClock(undefined).basis, 'no issued reading within 1000 ms');
  assert.equal(verifyTrustedClock({ ...withOsClock }).basis, 'no issued reading within 1000 ms');
});

test('WP1a regression: signature, single-use nonce, issuance time and the durable high-water mark still refuse; production stays REFUSED', () => {
  const p = readProductionHostClock();
  assert.ok(p.ok);
  if (!p.ok) return;
  const now = p.reading.epochMs;
  const record = memoryRecord(now - 300_000);
  assert.equal(authorize(p.reading, record, 'e'.repeat(32), 'rv-3').status, 'AUTHORIZED_AND_CONSUMED');
  // The same nonce again: refused before any new consumption.
  const replay = authorize(p.reading, record, 'e'.repeat(32), 'rv-4');
  assert.ok(replay.status === 'REFUSED' && replay.rules.includes('nonce_replayed' as never), JSON.stringify(replay));
  // A host clock earlier than the signed issuance time (a backward clock) is refused.
  const early = authorize(p.reading, memoryRecord(now - 300_000), 'f'.repeat(32), 'rv-5', now + 10_000);
  assert.ok(early.status === 'REFUSED' && early.rules.includes('clock_before_issuance' as never), JSON.stringify(early));
  // A reading behind the durable high-water mark of an earlier run (more than 1000 ms) is refused.
  const rolled = authorize(p.reading, memoryRecord(now + 5_000), '1'.repeat(32), 'rv-6');
  assert.ok(rolled.status === 'REFUSED' && rolled.rules.includes('clock_rollback_detected' as never), JSON.stringify(rolled));
  // The production authorization and the production entry still refuse (no key, operation not enabled).
  const prod = authorizeRuntimeValidation({});
  assert.ok(prod.status === 'REFUSED' && prod.rules.includes('operation_keys_absent' as never) && prod.rules.includes('operation_not_enabled' as never));
  assert.equal(executeRuntimeValidation({}).result, 'REFUSED');
});
