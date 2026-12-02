// B2P-ACC-51 (and the Policy part of B2P-ACC-03): closed schema, version, canonical digest.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  NOT_COMPUTABLE,
  canonicalJson,
  computeRunnerPolicyDigest,
  inspectRunnerPolicy,
  validateRunnerPolicy,
} from '../src/index.ts';
import { policyWith, syntheticPolicy, type Mutable } from './support/fixtures.ts';

function reorderDeep(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value as Mutable).reverse();
  return Object.fromEntries(entries.map(([k, v]) => [k, reorderDeep(v)]));
}

const reasonsOf = (input: unknown): string[] => [...new Set(inspectRunnerPolicy(input).issues.map((i) => i.reason))].sort();

test('B2P-ACC-51 the synthetic policy validates and has a sha256 digest', () => {
  const result = validateRunnerPolicy(syntheticPolicy());
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.match(result.policyDigest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(Object.isFrozen(result.policy) && Object.isFrozen(result.policy.time));
});

test('B2P-ACC-51 digest is deterministic and independent of field order', () => {
  const a = computeRunnerPolicyDigest(syntheticPolicy());
  const b = computeRunnerPolicyDigest(reorderDeep(syntheticPolicy()));
  assert.notEqual(a, NOT_COMPUTABLE);
  assert.equal(a, b);
  assert.equal(a, computeRunnerPolicyDigest(syntheticPolicy()));
});

test('B2P-ACC-51 digest is sha256 over canonical JSON (sorted keys, no whitespace)', () => {
  const canonical = canonicalJson(syntheticPolicy());
  assert.ok(canonical !== undefined && !/\s/.test(canonical.replaceAll('"runner-policy/v1"', '')));
  assert.ok(canonical.startsWith('{"allowances":{"finalCleanupAllowanceMs":60000,'));
  const expected = `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
  assert.equal(computeRunnerPolicyDigest(syntheticPolicy()), expected);
});

test('B2P-ACC-51 any value change changes the digest', () => {
  const base = computeRunnerPolicyDigest(syntheticPolicy());
  assert.notEqual(computeRunnerPolicyDigest(policyWith((p) => (p.time.runBudgetMs = 7_200_001))), base);
  assert.notEqual(computeRunnerPolicyDigest(policyWith((p) => (p.resources.tmpfsLayout = 'FOUR_TMPFS'))), base);
});

test('B2P-ACC-51 unknown fields are rejected at every level, without copying the key', () => {
  const cases: Mutable[] = [
    { ...syntheticPolicy(), extra: 1 },
    policyWith((p) => (p.time.trialWallSoftMs = 1)),
    policyWith((p) => (p.allowances.otherAllowanceMs = 1)),
    policyWith((p) => (p.resources.cpuQuota = 1)),
  ];
  for (const input of cases) {
    const inspection = inspectRunnerPolicy(input);
    assert.ok(inspection.issues.some((i) => i.reason === 'POLICY_INVALID' && i.rule === 'unknown_field'));
    assert.equal(inspection.policyDigest, NOT_COMPUTABLE);
    assert.equal(validateRunnerPolicy(input).ok, false);
    assert.equal(computeRunnerPolicyDigest(input), NOT_COMPUTABLE);
    for (const issue of inspection.issues) assert.ok(!/extra|Soft|other|cpu/.test(issue.path));
  }
});

test('B2P-ACC-51 unknown, missing or non-string policy versions are rejected and not copied', () => {
  for (const version of ['runner-policy/v2', 'runner-policy/v1 ', '', 1, null]) {
    const inspection = inspectRunnerPolicy({ ...syntheticPolicy(), policyVersion: version });
    assert.equal(inspection.policyVersion, NOT_COMPUTABLE);
    assert.equal(inspection.policyDigest, NOT_COMPUTABLE);
    assert.ok(inspection.issues.some((i) => i.rule === 'unknown_policy_version'));
  }
  const missing = syntheticPolicy();
  delete missing.policyVersion;
  assert.ok(inspectRunnerPolicy(missing).issues.some((i) => i.path === '/policyVersion' && i.rule === 'missing_field'));
});

test('B2P-ACC-51 non-plain inputs are rejected (arrays, null, class instances, accessors, symbols, prototypes)', () => {
  class PolicyLike {
    policyVersion = 'runner-policy/v1';
  }
  const withGetter = syntheticPolicy();
  Object.defineProperty(withGetter, 'trialModel', { enumerable: true, get: () => 'FRESH_VM_PER_TRIAL' });
  const withSymbol = syntheticPolicy();
  (withSymbol as Record<symbol, unknown>)[Symbol('x')] = 1;
  const inherited = Object.create(syntheticPolicy()) as Mutable;
  for (const input of [null, undefined, [], 'policy', 7, new PolicyLike(), withGetter, withSymbol, inherited]) {
    const result = validateRunnerPolicy(input);
    assert.equal(result.ok, false);
    assert.equal(inspectRunnerPolicy(input).policyDigest, NOT_COMPUTABLE);
  }
});

test('B2P-ACC-51 FRESH_VM_PER_TRIAL and parallelism 1 are fixed', () => {
  assert.deepEqual(reasonsOf({ ...syntheticPolicy(), trialModel: 'VM_PER_RUN' }), ['POLICY_INVALID']);
  assert.deepEqual(reasonsOf({ ...syntheticPolicy(), vmParallelism: 2 }), ['POLICY_INVALID']);
  const missing = syntheticPolicy();
  delete missing.trialModel;
  assert.deepEqual(reasonsOf(missing), ['POLICY_INVALID']);
});

test('B2P-ACC-03 non-finite, fractional, overflowing and wrongly typed time values are POLICY_INVALID', () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1.5, 2 ** 53, '1000', true, null]) {
    const input = policyWith((p) => (p.time.runBudgetMs = value));
    assert.deepEqual(reasonsOf(input), ['POLICY_INVALID']);
    assert.equal(inspectRunnerPolicy(input).policyDigest, NOT_COMPUTABLE);
  }
  for (const value of [0, -1]) {
    const input = policyWith((p) => (p.time.killReapBoundMs = value));
    const inspection = inspectRunnerPolicy(input);
    assert.deepEqual(reasonsOf(input), ['POLICY_INVALID']);
    // The record is complete and well typed, so its digest is still recorded.
    assert.notEqual(inspection.policyDigest, NOT_COMPUTABLE);
  }
});

test('B2P-ACC-03 every allowance: unset, 0, negative or non-finite is ALLOWANCE_INVALID', () => {
  for (const field of ['unitSetupAllowanceMs', 'vmOverheadAllowanceMs', 'preflightAllowanceMs', 'materializationAllowanceMs', 'finalCleanupAllowanceMs']) {
    for (const value of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, 0.5]) {
      const input = policyWith((p) => (p.allowances[field] = value));
      const inspection = inspectRunnerPolicy(input);
      assert.ok(inspection.issues.some((i) => i.reason === 'ALLOWANCE_INVALID' && i.path === `/allowances/${field}`), `${field}=${value}`);
      assert.equal(inspection.wellFormed, undefined);
    }
    const unset = policyWith((p) => delete p.allowances[field]);
    const inspection = inspectRunnerPolicy(unset);
    assert.ok(inspection.issues.some((i) => i.reason === 'ALLOWANCE_INVALID' && i.rule === 'missing_field'));
    // An incomplete record has no digest, and an uncomputable digest is POLICY_INVALID.
    assert.equal(inspection.policyDigest, NOT_COMPUTABLE);
    assert.ok(inspection.issues.some((i) => i.reason === 'POLICY_INVALID' && i.rule === 'policy_digest_not_computable'));
  }
});

test('B2P-ACC-03 trial wall range: outside the user range, inverted range, above hard max, above measured 5 s', () => {
  assert.deepEqual(reasonsOf(policyWith((p) => (p.time.trialWallMs = 999))), ['TRIAL_WALL_OUT_OF_RANGE']);
  assert.deepEqual(reasonsOf(policyWith((p) => (p.time.trialWallMs = 5001))), ['TRIAL_WALL_OUT_OF_RANGE']);
  assert.deepEqual(reasonsOf(policyWith((p) => (p.time.trialWallMs = 1000))), []);
  assert.deepEqual(reasonsOf(policyWith((p) => ((p.time.trialWallUserRangeMinMs = 4000), (p.time.trialWallUserRangeMaxMs = 3000), (p.time.trialWallMs = 3500)))), ['POLICY_INVALID', 'TRIAL_WALL_OUT_OF_RANGE']);
  assert.deepEqual(reasonsOf(policyWith((p) => ((p.time.trialWallHardMaxMs = 4000), (p.time.trialWallMs = 3000)))), ['POLICY_INVALID']);
  const longer = inspectRunnerPolicy(policyWith((p) => ((p.time.trialWallHardMaxMs = 60_000), (p.time.trialWallUserRangeMaxMs = 60_000))));
  assert.ok(longer.issues.some((i) => i.rule === 'trial_wall_range_hard_max_exceeds_measured_enforcement'));
});

test('B2P-ACC-03 grace outside [1, 2] s is GRACE_OUT_OF_RANGE; both ends are allowed', () => {
  assert.deepEqual(reasonsOf(policyWith((p) => (p.time.graceMs = 999))), ['GRACE_OUT_OF_RANGE']);
  assert.deepEqual(reasonsOf(policyWith((p) => (p.time.graceMs = 2001))), ['GRACE_OUT_OF_RANGE']);
  assert.deepEqual(reasonsOf(policyWith((p) => (p.time.graceMs = 5000))), ['GRACE_OUT_OF_RANGE']);
  assert.deepEqual(reasonsOf(policyWith((p) => (p.time.graceMs = 1000))), []);
  assert.deepEqual(reasonsOf(policyWith((p) => (p.time.graceMs = 2000))), []);
  const outOfRange = inspectRunnerPolicy(policyWith((p) => (p.time.graceMs = 5000)));
  assert.notEqual(outOfRange.wellFormed, undefined);
  assert.equal(outOfRange.policy, undefined);
});

test('B2P-ACC-51 the issue list never copies untrusted values', () => {
  const input = policyWith((p) => ((p.policyVersion = 'SECRET-TOKEN-VALUE'), (p.resources.tmpfsLayout = 'SECRET-LAYOUT')));
  const text = JSON.stringify(inspectRunnerPolicy(input));
  assert.ok(!text.includes('SECRET'));
});
