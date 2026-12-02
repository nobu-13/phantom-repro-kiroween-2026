// B2P-ACC-20 (invariant on the measured grid) and B2P-ACC-21 (no automatic promotion of candidates).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADOPTED_RESOURCE_DEFAULTS,
  RESOURCE_CANDIDATES,
  checkResourceInvariant,
  evaluateResourceAdoption,
  productResourceDefault,
  type ResourceCombination,
} from '../src/index.ts';

const MEMORY = [64, 128, 256, 512];
const DISK = [16, 64, 256];
const W = 96;

// b2-p0 §5.3 table (T-B, workingMemory 96). true = allowed.
const T_B: Record<number, boolean[]> = {
  64: [false, false, false],
  128: [true, false, false],
  256: [true, true, false],
  512: [true, true, true],
};
// b2-p0 §5.3 reference (T-A, four tmpfs).
const T_A: Record<number, boolean[]> = {
  64: [false, false, false],
  128: [false, false, false],
  256: [true, false, false],
  512: [true, true, false],
};

const combo = (memoryMaxMiB: number, diskLimitMiB: number, workingMemoryMiB = W): ResourceCombination => ({ memoryMaxMiB, diskLimitMiB, workingMemoryMiB });

test('B2P-ACC-20 T-B grid matches b2-p0 §5.3 exactly', () => {
  for (const m of MEMORY)
    DISK.forEach((d, i) => {
      const r = checkResourceInvariant(combo(m, d), 'SINGLE_TMPFS_BIND_MOUNTS');
      assert.equal(r.status === 'CONSISTENT', T_B[m]?.[i], `memory ${m} disk ${d}`);
      assert.equal(r.requiredMemoryMiB, d + W);
    });
});

test('B2P-ACC-20 T-A grid matches the b2-p0 §5.3 reference', () => {
  for (const m of MEMORY)
    DISK.forEach((d, i) => {
      const r = checkResourceInvariant(combo(m, d), 'FOUR_TMPFS');
      assert.equal(r.status === 'CONSISTENT', T_A[m]?.[i], `memory ${m} disk ${d}`);
      assert.equal(r.requiredMemoryMiB, 4 * d + W);
    });
});

test('B2P-ACC-20 memory 128 / disk 64 / working 96 is rejected (160 > 128); the boundary is inclusive', () => {
  const r = checkResourceInvariant(combo(128, 64), 'SINGLE_TMPFS_BIND_MOUNTS');
  assert.deepEqual(r, { status: 'RESOURCE_POLICY_INCONSISTENT', requiredMemoryMiB: 160, rule: 'memory_max_below_tmpfs_plus_working_memory' });
  assert.equal(checkResourceInvariant(combo(160, 64), 'SINGLE_TMPFS_BIND_MOUNTS').status, 'CONSISTENT');
  assert.equal(checkResourceInvariant(combo(159, 64), 'SINGLE_TMPFS_BIND_MOUNTS').status, 'RESOURCE_POLICY_INCONSISTENT');
});

test('B2P-ACC-20 invalid values, unknown layouts and overflow fail closed', () => {
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '128', null]) {
    const r = checkResourceInvariant({ memoryMaxMiB: bad, diskLimitMiB: 16, workingMemoryMiB: W }, 'SINGLE_TMPFS_BIND_MOUNTS');
    assert.equal(r.status, 'RESOURCE_POLICY_INCONSISTENT', String(bad));
  }
  assert.equal(checkResourceInvariant(combo(512, 16), 'TWO_TMPFS').status, 'RESOURCE_POLICY_INCONSISTENT');
  assert.equal(checkResourceInvariant(null, 'SINGLE_TMPFS_BIND_MOUNTS').status, 'RESOURCE_POLICY_INCONSISTENT');
  const overflow = checkResourceInvariant(combo(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, 10), 'FOUR_TMPFS');
  assert.deepEqual(overflow, { status: 'RESOURCE_POLICY_INCONSISTENT', requiredMemoryMiB: 'NOT_COMPUTABLE', rule: 'required_memory_overflow' });
});

const NOT_VERIFIED = 'evidence_authenticity_not_verified_in_p1a';

test('B2P-ACC-21 the EC-03 candidate stays a candidate; no product default is established', () => {
  assert.deepEqual(ADOPTED_RESOURCE_DEFAULTS, []);
  assert.equal(ADOPTED_RESOURCE_DEFAULTS.length, 0);
  assert.equal(productResourceDefault(), 'NOT_ESTABLISHED');
  assert.ok(Object.isFrozen(ADOPTED_RESOURCE_DEFAULTS) && Object.isFrozen(RESOURCE_CANDIDATES));
  assert.throws(() => (ADOPTED_RESOURCE_DEFAULTS as ResourceCombination[]).push(combo(512, 16)));
  for (const c of RESOURCE_CANDIDATES) {
    assert.equal(c.status, 'CANDIDATE_NOT_ADOPTED');
    const r = evaluateResourceAdoption(c, 'SINGLE_TMPFS_BIND_MOUNTS', undefined);
    assert.deepEqual(r, {
      status: 'NOT_ADOPTED',
      verification: 'NOT_VERIFIED',
      structure: 'STRUCTURALLY_INCOMPLETE',
      rules: ['adoption_record_missing', 'invariant_not_satisfied', NOT_VERIFIED],
    });
  }
});

// Self-declared adoption record shapes. They are not Human Decisions and not Evidence: the ID, "PASS" and
// evidenceClass "measured" are claims made by the test, exactly like a record written by anyone else.
const record = (overrides: Record<string, unknown> = {}) => ({
  humanGateDecisionId: 'HD-TEST-ONLY',
  combination: combo(256, 64),
  tmpfsLayout: 'SINGLE_TMPFS_BIND_MOUNTS',
  acc16: { result: 'PASS', evidenceClass: 'measured' },
  acc17: { result: 'PASS', evidenceClass: 'measured' },
  ...overrides,
});

type Layout = 'SINGLE_TMPFS_BIND_MOUNTS' | 'FOUR_TMPFS';
const evaluate = (r: unknown, c = combo(256, 64), layout: Layout = 'SINGLE_TMPFS_BIND_MOUNTS') => evaluateResourceAdoption(c, layout, r);
const rulesFor = (r: unknown, c = combo(256, 64), layout: Layout = 'SINGLE_TMPFS_BIND_MOUNTS') => evaluate(r, c, layout).rules;

test('B2P-ACC-21 a structurally complete, self-declared record is still NOT_ADOPTED / NOT_VERIFIED', () => {
  // Self-declared Human Gate ID + self-declared measured PASS for ACC-16 and ACC-17.
  assert.deepEqual(evaluate(record()), {
    status: 'NOT_ADOPTED',
    verification: 'NOT_VERIFIED',
    structure: 'STRUCTURALLY_COMPLETE',
    rules: [NOT_VERIFIED],
  });
  // Plausible-looking Human Decision IDs make no difference.
  for (const id of ['HD_B2P_16_RESOURCE_DEFAULT_APPROVED', 'HD-B2P-16', 'human:approved']) assert.equal(evaluate(record({ humanGateDecisionId: id })).status, 'NOT_ADOPTED');
  // Extra "verification" claims inside the record are rejected as malformed, never trusted.
  for (const claim of [{ verified: true }, { approvedBy: 'human' }, { evidenceDigest: 'sha256:' + '0'.repeat(64) }, { status: 'ADOPTED' }]) {
    const r = evaluate({ ...record(), ...claim });
    assert.equal(r.status, 'NOT_ADOPTED');
    assert.equal(r.structure, 'STRUCTURALLY_INCOMPLETE');
    assert.ok(r.rules.includes('adoption_record_malformed'));
  }
});

test('B2P-ACC-21 synthetic Evidence disguised or labelled as measured never adopts', () => {
  const synthetic = { result: 'PASS', evidenceClass: 'synthetic' };
  assert.deepEqual(rulesFor(record({ acc16: synthetic })), ['acc16_not_passed_measured', NOT_VERIFIED]);
  assert.deepEqual(rulesFor(record({ acc17: synthetic })), ['acc17_not_passed_measured', NOT_VERIFIED]);
  // A synthetic result relabelled "measured" is structurally indistinguishable and is still not adopted.
  const disguised = { result: 'PASS', evidenceClass: 'measured' };
  const r = evaluate(record({ acc16: disguised, acc17: disguised }));
  assert.equal(r.status, 'NOT_ADOPTED');
  assert.equal(r.verification, 'NOT_VERIFIED');
  for (const bad of [{ result: 'PASS' }, { result: 'pass', evidenceClass: 'measured' }, { result: 'PASS', evidenceClass: 'measured', note: 'x' }, 'PASS', true])
    assert.deepEqual(rulesFor(record({ acc16: bad })), ['acc16_not_passed_measured', NOT_VERIFIED], JSON.stringify(bad));
});

test('B2P-ACC-21 self-declared results other than PASS, and missing pieces, are structural rules', () => {
  assert.deepEqual(rulesFor(record({ humanGateDecisionId: '' })), ['human_gate_decision_missing', NOT_VERIFIED]);
  assert.deepEqual(rulesFor(record({ humanGateDecisionId: undefined })), ['human_gate_decision_missing', NOT_VERIFIED]);
  assert.deepEqual(rulesFor(record({ acc17: { result: 'NOT_RUN', evidenceClass: 'measured' } })), ['acc17_not_passed_measured', NOT_VERIFIED]);
  assert.deepEqual(rulesFor(record({ acc17: undefined })), ['acc17_not_passed_measured', NOT_VERIFIED]);
  assert.deepEqual(rulesFor(record({ combination: combo(512, 64) })), ['combination_mismatch', NOT_VERIFIED]);
  assert.deepEqual(rulesFor(record(), combo(256, 64), 'FOUR_TMPFS'), ['invariant_not_satisfied', 'combination_mismatch', NOT_VERIFIED]);
  // A complete record cannot make the EC-03 candidate consistent.
  assert.deepEqual(rulesFor(record({ combination: combo(128, 64) }), combo(128, 64)), ['invariant_not_satisfied', NOT_VERIFIED]);
  assert.deepEqual(rulesFor([]), ['adoption_record_malformed', NOT_VERIFIED]);
  assert.deepEqual(rulesFor('ADOPTED'), ['adoption_record_malformed', NOT_VERIFIED]);
  assert.deepEqual(rulesFor(null), ['adoption_record_missing', NOT_VERIFIED]);
});

test('B2P-ACC-21 no input of any shape yields ADOPTED, and the defaults stay empty afterwards', () => {
  const inputs: unknown[] = [record(), record({ humanGateDecisionId: 'x' }), {}, null, undefined, [], 'ADOPTED', { status: 'ADOPTED' }, Object.create(record())];
  for (const input of inputs)
    for (const layout of ['SINGLE_TMPFS_BIND_MOUNTS', 'FOUR_TMPFS'] as const)
      for (const c of [combo(256, 64), combo(512, 16), combo(128, 64)]) {
        const r = evaluateResourceAdoption(c, layout, input);
        assert.equal(r.status, 'NOT_ADOPTED');
        assert.equal(r.verification, 'NOT_VERIFIED');
        assert.equal(r.rules.at(-1), NOT_VERIFIED);
        assert.ok(Object.isFrozen(r) && Object.isFrozen(r.rules));
      }
  assert.deepEqual(ADOPTED_RESOURCE_DEFAULTS, []);
  assert.equal(productResourceDefault(), 'NOT_ESTABLISHED');
});
