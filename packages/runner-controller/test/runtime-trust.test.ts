// B2-P1c Runtime Pin Trust Boundary: an arbitrary pin + a synthetic archive + a genuinely issued VERIFIED_OFFLINE
// result never passes the production gate or the production Controller entry.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NODE_RUNTIME_PIN, isRuntimeVerifiedOffline, recoverRun, startRun, verifyNodeRuntimeAsset } from '../src/index.ts';
import * as entry from '../src/index.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { syntheticPolicy, syntheticReproContract, syntheticRuntimeProfile } from './support/fixtures.ts';
import { FakeBackend, FakeCancellation, FakeClock, syntheticRuntimeAsset, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

test('B2-P1c a verification for any pin other than the approved one is UNTRUSTED_PIN and fails the production gate', () => {
  const { archive, pin, shasums } = syntheticRuntimeAsset();
  const profile = syntheticRuntimeProfile();
  const v = verifyNodeRuntimeAsset({ pin, shasumsText: shasums, archiveBytes: archive, runtimeProfile: profile });
  assert.equal(v.status, 'VERIFIED_OFFLINE');
  if (v.status === 'VERIFIED_OFFLINE') assert.equal(v.pinTrust, 'UNTRUSTED_PIN');
  assert.equal(isRuntimeVerifiedOffline(v, profile), false);
  // Extra arguments cannot choose the trusted pin.
  assert.equal((isRuntimeVerifiedOffline as (...a: unknown[]) => boolean)(v, profile, pin), false);
  // A pin that only looks approved (same names, other SHA-256) is still untrusted.
  const lookalike = { ...structuredClone({ ...NODE_RUNTIME_PIN, source: { ...NODE_RUNTIME_PIN.source } }), sha256: (pin as { sha256: string }).sha256 };
  const v2 = verifyNodeRuntimeAsset({ pin: lookalike, shasumsText: shasums, archiveBytes: archive, runtimeProfile: profile });
  assert.ok(v2.status === 'VERIFIED_OFFLINE' && v2.pinTrust === 'UNTRUSTED_PIN');
  assert.equal(isRuntimeVerifiedOffline(v2, profile), false);
  // The approved pin with the synthetic archive is rejected outright.
  assert.equal(verifyNodeRuntimeAsset({ pin: NODE_RUNTIME_PIN, shasumsText: shasums, archiveBytes: archive, runtimeProfile: profile }).status, 'REJECTED');
});

test('B2-P1c the production Controller entry: no pin override, private ledger only, no VM without an approved-pin verification', () => {
  const { runtimeProfile, verification, pin } = verifiedSyntheticRuntime();
  const memory = new MemoryLedgerStore();
  const backend = new FakeBackend({}, memory);
  const env = { store: memory, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), runtimePin: pin, syntheticPin: pin } as never;
  const input = { runId: 'run-1', runnerPolicy: syntheticPolicy(), runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: verification };
  // B2 OS binding safety closure (stricter): the synchronous production entry is retired, and production recovery needs
  // a recovery permit; both refuse before the store is even checked.
  assert.deepEqual(startRun(input, env), { result: 'RUN_START_REFUSED', rule: 'sync_execution_path_retired' });
  assert.deepEqual(recoverRun({ store: memory as never, backend }), { result: 'RECOVERY_REFUSED', rule: 'recovery_permit_required' });
  assert.equal(backend.calls.length, 0);
  assert.equal(memory.read(), '');
});

test('B2-P1c the test-only entry, the core and the synthetic-pin gate are not reachable from the package entry point', () => {
  const names = Object.keys(entry);
  for (const hidden of ['runController', 'recoverCore', 'startRunForTests', 'recoverRunForTests', 'issuedVerificationMatchesPinForTests', 'MemoryLedgerStore', 'openTestTempdirLedgerStore', 'TEST_LEDGER_DIR_PREFIX'])
    assert.ok(!names.includes(hidden), hidden);
  for (const present of ['startRun', 'recoverRun', 'isRuntimeVerifiedOffline', 'openPrivateLedgerStore', 'LimaBackend']) assert.ok(names.includes(present), present);
});
