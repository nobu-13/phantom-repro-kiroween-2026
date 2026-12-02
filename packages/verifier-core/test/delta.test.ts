// A3 Delta correspondence (design.md §4.7) on synthetic inputs. No overall verdict.
import assert from 'node:assert/strict';
import test from 'node:test';
import canonicalize from 'canonicalize';
import { evaluateCorrespondenceAxis } from '../src/correspondence/a1-a2.ts';
import { evaluateDeltaAxis } from '../src/delta/a3.ts';
import { runGateLayer } from '../src/gates/run-gates.ts';
import type { VerificationInput } from '../src/gates/types.ts';
import { classifyDelta } from '../src/delta/classify.ts';
import type { DeltaAxisResult, DeltaObservableResult } from '../src/delta/types.ts';
import type { DeltaSpec, ObservableSpec } from '../src/contracts/artifacts.ts';
import { editRun, isRun, syntheticGateInput, type GateInput } from './support/gate-fixtures.ts';
import { seal } from './support/synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;

const a3 = (input: GateInput): DeltaAxisResult => evaluateDeltaAxis(input as unknown as VerificationInput, runGateLayer(input));
function unit(result: DeltaAxisResult, observableId: string, scenarioId = 'scenario-main'): DeltaObservableResult {
  const found = result.observableResults.find((r) => r.observableId === observableId && r.scenarioId === scenarioId);
  if (found === undefined) throw new Error(`unit ${scenarioId}/${observableId} missing`);
  return found;
}
function setValue(input: GateInput, predicate: (r: Mutable) => boolean, observableId: string, value: unknown): void {
  editRun(input, predicate, (r) => (((r.observations as Mutable[]).find((o) => o.observableId === observableId) as Mutable).value = value));
}
const cells = (cell: string, scenarioId = 'scenario-main') => (r: Mutable) => r.cell === cell && r.scenarioId === scenarioId;
function setContract(input: GateInput, mutate: (c: Mutable) => void): void {
  const contract = structuredClone(input.contract);
  mutate(contract);
  input.contract = seal(contract);
  editRun(input, () => true, (r) => (r.contractDigest = input.contract.digest));
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
}
const observable = (c: Mutable, id: string): Mutable => (c.observables as Mutable[]).find((o) => o.observableId === id) as Mutable;

// ---- classification (pure) ----
const numeric: Pick<ObservableSpec, 'observableType' | 'domain'> = { observableType: 'numeric', domain: { kind: 'finite_number' } };
const tol = (deltaAbsTol?: number, deltaRelTol?: number): DeltaSpec => ({
  policy: 'NUMERIC_DELTA_TOLERANCE',
  ...(deltaAbsTol === undefined ? {} : { deltaAbsTol }),
  ...(deltaRelTol === undefined ? {} : { deltaRelTol }),
});

test('NUMERIC_DELTA_TOLERANCE: boundary, inside, outside, negative, zero, sign, large, overflow', () => {
  assert.equal(classifyDelta(numeric, tol(2), 10, 12), 'UNCHANGED'); // exactly on the boundary
  assert.equal(classifyDelta(numeric, tol(2), 10, 11.5), 'UNCHANGED'); // just inside
  assert.equal(classifyDelta(numeric, tol(2), 10, 12.5), 'INCREASED'); // just outside
  assert.equal(classifyDelta(numeric, tol(2), 10, 7), 'DECREASED'); // negative delta
  assert.equal(classifyDelta(numeric, tol(0), 5, 5), 'UNCHANGED'); // zero delta
  assert.equal(classifyDelta(numeric, tol(0), 0, Number.MIN_VALUE), 'INCREASED'); // no hidden epsilon
  assert.equal(classifyDelta(numeric, tol(1), -5, 5), 'INCREASED');
  assert.equal(classifyDelta(numeric, tol(1), 5, -5), 'DECREASED'); // sign reversal of the delta
  assert.equal(classifyDelta(numeric, tol(undefined, 0.1), 100, 110), 'UNCHANGED');
  assert.equal(classifyDelta(numeric, tol(undefined, 0.1), 100, 112), 'INCREASED');
  assert.equal(classifyDelta(numeric, tol(0), 1e308, 1e308), 'UNCHANGED'); // large finite
  // after - before would overflow: the classification is still decided (HD-S3-03)
  assert.equal(classifyDelta(numeric, tol(1e300), -1e308, 1e308), 'INCREASED');
  assert.equal(classifyDelta(numeric, tol(1e300), 1e308, -1e308), 'DECREASED');
  assert.equal(classifyDelta(numeric, tol(Number.MAX_VALUE), -1e308, 1e308), 'INCREASED'); // 2e308 > MAX_VALUE
  assert.equal(classifyDelta(numeric, tol(Number.MAX_VALUE), 1e308, -1e308), 'DECREASED');
  // overflow never turns a change into UNCHANGED, and large values within tolerance stay UNCHANGED
  assert.equal(classifyDelta(numeric, tol(undefined, 1.5), -1e308, 1e308), 'INCREASED');
  assert.equal(classifyDelta(numeric, tol(undefined, 1.95), -9e307, 1e308), 'UNCHANGED');
  assert.equal(classifyDelta(numeric, tol(Number.MAX_VALUE), -1e308, 7e307), 'UNCHANGED');
  for (const [b, a] of [[-1e308, 1e308], [1e308, -1e308], [-Number.MAX_VALUE, Number.MAX_VALUE]] as const)
    assert.notEqual(classifyDelta(numeric, tol(0), b, a), 'unclassifiable');
  // decimal strings are outside the NUMERIC_DELTA_TOLERANCE input domain
  assert.equal(classifyDelta({ observableType: 'numeric', domain: { kind: 'integer_string' } }, tol(1), '1', '2'), 'unclassifiable');
});

test('EXACT_CHANGE: presence APPEARED/DISAPPEARED, numeric direction (BigInt for decimal strings), categorical CHANGED', () => {
  const exact: DeltaSpec = { policy: 'EXACT_CHANGE' };
  const presence = { observableType: 'presence', domain: { kind: 'boolean' } } as const;
  assert.equal(classifyDelta(presence, exact, false, true), 'APPEARED');
  assert.equal(classifyDelta(presence, exact, true, false), 'DISAPPEARED');
  assert.equal(classifyDelta(presence, exact, true, true), 'UNCHANGED');
  const bigNumbers = { observableType: 'numeric', domain: { kind: 'integer_string' } } as const;
  assert.equal(classifyDelta(bigNumbers, exact, '9007199254740993', '9007199254740994'), 'INCREASED');
  assert.equal(classifyDelta(bigNumbers, exact, '-1', '-2'), 'DECREASED');
  assert.equal(classifyDelta(bigNumbers, exact, '5', '5'), 'UNCHANGED');
  const categorical = { observableType: 'categorical', domain: { kind: 'any_json' } } as const;
  assert.equal(classifyDelta(categorical, exact, { a: 1, b: 2 }, { b: 2, a: 1 }), 'UNCHANGED'); // JCS identity
  assert.equal(classifyDelta(categorical, exact, 1, '1'), 'CHANGED');
});

test('EQUIVALENCE_CLASS_CHANGE uses delta classes only; values outside them are unclassifiable', () => {
  const spec: DeltaSpec = { policy: 'EQUIVALENCE_CLASS_CHANGE', classes: [{ classId: 'x', members: ['ok'] }, { classId: 'y', members: ['OK', 'error'] }] };
  const categorical = { observableType: 'categorical', domain: { kind: 'string' } } as const;
  assert.equal(classifyDelta(categorical, spec, 'OK', 'error'), 'UNCHANGED');
  assert.equal(classifyDelta(categorical, spec, 'ok', 'OK'), 'CHANGED');
  assert.equal(classifyDelta(categorical, spec, 'custom', 'custom'), 'unclassifiable');
});

test('STRUCTURAL_CHANGE: same shape is UNCHANGED, a different shape is CHANGED', () => {
  const spec: DeltaSpec = { policy: 'STRUCTURAL_CHANGE' };
  const structural = { observableType: 'structural', domain: { kind: 'any_json' } } as const;
  assert.equal(classifyDelta(structural, spec, { a: 1 }, { a: 2 }), 'UNCHANGED');
  assert.equal(classifyDelta(structural, spec, { a: 1 }, { a: '1' }), 'CHANGED');
  assert.equal(classifyDelta(structural, spec, [1], [1, 2]), 'CHANGED');
});

// ---- A3 axis ----
test('baseline: A3 PASS with 9 reference and 9 phantom classifications per unit', () => {
  const result = a3(syntheticGateInput());
  assert.equal(result.status, 'PASS', JSON.stringify(result.reasons));
  assert.equal(result.observableResults.length, 6);
  for (const r of result.observableResults) {
    assert.equal(r.referenceClassificationCount, 9);
    assert.equal(r.phantomClassificationCount, 9);
    assert.deepEqual(r.referenceClassifications, ['UNCHANGED']);
  }
});

test('HD-S3-02: tolerance 0, reference 7→20 and phantom 7→30 are both INCREASED -> PASS (classification, not magnitude)', () => {
  const input = syntheticGateInput();
  setValue(input, cells('R1'), 'obs-count', 20);
  setValue(input, cells('P1'), 'obs-count', 30);
  const r = unit(a3(input), 'obs-count');
  assert.deepEqual([r.referenceClassifications, r.phantomClassifications, r.status], [['INCREASED'], ['INCREASED'], 'PASS']);
});

test('A3 with would-overflow deltas: classifications are decided, never PASS because of overflow', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => {
    const o = observable(c, 'obs-count');
    o.domain = { kind: 'finite_number' };
    o.delta = { policy: 'NUMERIC_DELTA_TOLERANCE', deltaAbsTol: Number.MAX_VALUE };
    o.correspondence = { relation: 'NUMERIC_TOLERANCE', absTol: Number.MAX_VALUE };
  });
  setValue(input, (r) => r.cell === 'R0' || r.cell === 'P0', 'obs-count', -1e308);
  setValue(input, cells('R1'), 'obs-count', 1e308); // reference INCREASED (2e308 > MAX_VALUE)
  setValue(input, cells('P1'), 'obs-count', 7e307); // phantom UNCHANGED (1.7e308 <= MAX_VALUE)
  const r = unit(a3(input), 'obs-count');
  assert.deepEqual(r.referenceClassifications, ['INCREASED']);
  assert.deepEqual(r.phantomClassifications, ['UNCHANGED']);
  assert.equal(r.reasonCode, 'change_mismatch');
});

test('unique same change on both sides -> PASS; different change -> FAIL change_mismatch', () => {
  const same = syntheticGateInput();
  setValue(same, cells('R1'), 'obs-count', 20);
  setValue(same, cells('P1'), 'obs-count', 30); // magnitude differs, classification (INCREASED) is the same
  const r = unit(a3(same), 'obs-count');
  assert.equal(r.status, 'PASS');
  assert.deepEqual(r.referenceClassifications, ['INCREASED']);
  const different = syntheticGateInput();
  setValue(different, cells('R1'), 'obs-count', 20); // reference INCREASED, phantom UNCHANGED
  const d = unit(a3(different), 'obs-count');
  assert.equal(d.status, 'FAIL');
  assert.equal(d.reasonCode, 'change_mismatch');
  const sign = syntheticGateInput();
  setValue(sign, cells('R1'), 'obs-count', 20);
  setValue(sign, cells('P1'), 'obs-count', 1); // sign reversal
  assert.equal(unit(a3(sign), 'obs-count').reasonCode, 'change_mismatch');
});

test('reference delta not unique -> UNVERIFIED reference_not_reproducible; the phantom is not blamed', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('R1', 'scenario-main', 2), 'obs-count', 20); // some R pairs INCREASED, some UNCHANGED
  setValue(input, cells('P1'), 'obs-count', 0); // phantom would also mismatch
  const r = unit(a3(input), 'obs-count');
  assert.equal(r.status, 'UNVERIFIED');
  assert.equal(r.reasonCode, 'reference_not_reproducible');
  assert.equal(r.phantomClassificationCount, 0);
  assert.deepEqual(r.phantomClassifications, []);
  assert.ok(a3(input).reasons.every((x) => x.reasonCode !== 'change_mismatch'));
});

test('phantom delta not unique -> FAIL change_mismatch', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('P1', 'scenario-neutral', 3), 'obs-count', 99);
  const r = unit(a3(input), 'obs-count', 'scenario-neutral');
  assert.equal(r.status, 'FAIL');
  assert.equal(r.reasonCode, 'change_mismatch');
  assert.deepEqual(r.phantomClassifications, ['INCREASED', 'UNCHANGED']);
});

test('wide correspondence tolerance does not hide a delta mismatch (TA-ACC-39 example)', () => {
  // design.md §4.7 example: NUMERIC_TOLERANCE absTol=10, deltaPolicy EXACT_CHANGE, R0=1, R1=5, P0=1, P1=1.
  const input = syntheticGateInput();
  setContract(input, (c) => (observable(c, 'obs-count').delta = { policy: 'EXACT_CHANGE' }));
  setValue(input, cells('R0'), 'obs-count', 1);
  setValue(input, cells('R1'), 'obs-count', 5);
  setValue(input, cells('P0'), 'obs-count', 1);
  setValue(input, cells('P1'), 'obs-count', 1);
  const gates = runGateLayer(input);
  const typed = input as unknown as VerificationInput;
  const pick = (axis: 'A1' | 'A2') =>
    evaluateCorrespondenceAxis(axis, typed, gates).observableResults.find((r) => r.observableId === 'obs-count' && r.scenarioId === 'scenario-main');
  const a1 = pick('A1');
  const a2 = pick('A2');
  assert.equal(a1?.status, 'PASS');
  assert.equal(a2?.status, 'PASS');
  const d = unit(evaluateDeltaAxis(typed, gates), 'obs-count');
  assert.deepEqual([d.referenceClassifications, d.phantomClassifications], [['INCREASED'], ['UNCHANGED']]);
  assert.equal(d.reasonCode, 'change_mismatch');
});

test('correspondence parameters never change A3; only delta parameters do (TA-ACC-38)', () => {
  const base = syntheticGateInput();
  setValue(base, cells('R1'), 'obs-count', 9);
  setValue(base, cells('P1'), 'obs-count', 9);
  const before = canonicalize(a3(base).observableResults);
  const wideCorr = structuredClone(base);
  setContract(wideCorr, (c) => (observable(c, 'obs-count').correspondence = { relation: 'NUMERIC_TOLERANCE', absTol: 500 }));
  const wideResult = a3(wideCorr);
  assert.equal(canonicalize(wideResult.observableResults), before);
  const wideDelta = structuredClone(base);
  setContract(wideDelta, (c) => (observable(c, 'obs-count').delta = { policy: 'NUMERIC_DELTA_TOLERANCE', deltaAbsTol: 5 }));
  assert.deepEqual(unit(a3(wideDelta), 'obs-count').referenceClassifications, ['UNCHANGED']); // 7 -> 9 now within tolerance
  assert.deepEqual(unit(a3(base), 'obs-count').referenceClassifications, ['INCREASED']);
});

test('delta classes, not correspondence classes, decide EQUIVALENCE_CLASS_CHANGE', () => {
  // obs-category: correspondence classes {ok, OK}, {error}; delta classes {ok}, {OK, error}.
  const input = syntheticGateInput();
  setValue(input, cells('R1'), 'obs-category', 'OK');
  setValue(input, cells('P1'), 'obs-category', 'OK');
  const r = unit(a3(input), 'obs-category');
  assert.deepEqual(r.referenceClassifications, ['CHANGED']); // ok -> OK changes delta class
  assert.equal(r.status, 'PASS');
  const outside = syntheticGateInput();
  setValue(outside, cells('P1'), 'obs-category', 'custom'); // outside every delta class on the phantom side
  const o = unit(a3(outside), 'obs-category');
  assert.equal(o.status, 'FAIL');
  assert.equal(o.reasonCode, 'change_mismatch');
  const refOutside = syntheticGateInput();
  setValue(refOutside, cells('R1'), 'obs-category', 'custom');
  const ro = unit(a3(refOutside), 'obs-category');
  assert.equal(ro.status, 'UNVERIFIED');
  assert.equal(ro.detail, 'reference_domain_mismatch');
});

test('trial order and numbering do not change A3 (TA-ACC-23)', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('P1', 'scenario-main', 1), 'obs-count', 40);
  const first = canonicalize(a3(input));
  const reordered = structuredClone(input);
  reordered.runRecords.reverse();
  assert.equal(canonicalize(a3(reordered)), first);
  const renumbered = structuredClone(input);
  editRun(renumbered, (r) => r.cell === 'P1', (r) => (r.trialNumber = 100 - (r.trialNumber as number)));
  assert.equal(a3(renumbered).status, 'FAIL');
});

test('A3 NOT_APPLICABLE and gate blocking', () => {
  const na = syntheticGateInput();
  setContract(na, (c) => {
    c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A4'], notApplicableAxes: [{ axis: 'A3', rationale: 'x' }] };
  });
  assert.equal(a3(na).status, 'NOT_APPLICABLE');
  const blocked = syntheticGateInput();
  editRun(blocked, isRun('R1', 'scenario-main', 1), (r) => (r.provenanceAssurance = 'claim'));
  const b = a3(blocked);
  assert.equal(b.status, 'NOT_EVALUATED');
  assert.deepEqual(b.blockingGates.map((g) => g.reasonCodes), [['observation_provenance_insufficient']]);
});

test('axis independence (TA-ACC-03): A3 PASS while A1 FAIL', () => {
  const input = syntheticGateInput();
  setValue(input, (r) => r.cell === 'P0' || r.cell === 'P1', 'obs-count', 30); // |7-30| > absTol 10
  const gates = runGateLayer(input);
  const typed = input as unknown as VerificationInput;
  assert.equal(evaluateCorrespondenceAxis('A1', typed, gates).status, 'FAIL');
  assert.equal(evaluateCorrespondenceAxis('A2', typed, gates).status, 'FAIL');
  assert.equal(evaluateDeltaAxis(typed, gates).status, 'PASS'); // both sides UNCHANGED
});

test('without Runner change application evidence for P1, A2 and A3 are not PASS (TA-ACC-19)', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P1', 'scenario-main', 1), (r) => ((r.changeApplicationEvidence as Mutable).result = 'not_applicable'));
  const gates = runGateLayer(input);
  const typed = input as unknown as VerificationInput;
  assert.notEqual(evaluateCorrespondenceAxis('A2', typed, gates).status, 'PASS');
  assert.notEqual(evaluateDeltaAxis(typed, gates).status, 'PASS');
  assert.equal(evaluateCorrespondenceAxis('A1', typed, gates).status, 'PASS'); // A1 does not depend on P1
});
