// Correspondence relations (design.md §4.1). Targeted tests for the relation evaluator.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  equivalenceClassOf,
  exactEqual,
  inObservableDomain,
  relationHolds,
  sameShape,
  withinAbsoluteTolerance,
  withinTolerance,
} from '../src/correspondence/relations.ts';
import type { CorrespondenceSpec, ObservableSpec } from '../src/contracts/artifacts.ts';

test('EXACT: JCS equality ignores object key order and compares nested structure', () => {
  assert.equal(exactEqual({ a: 1, b: 2 }, { b: 2, a: 1 }), true);
  assert.equal(exactEqual({ a: { x: [1, { y: 'z' }] } }, { a: { x: [1, { y: 'z' }] } }), true);
  assert.equal(exactEqual({ a: { x: [1, { y: 'z' }] } }, { a: { x: [1, { y: 'w' }] } }), false);
  assert.equal(exactEqual([1, 2], [2, 1]), false);
});

test('EXACT: no implicit coercion', () => {
  assert.equal(exactEqual(1, '1'), false);
  assert.equal(exactEqual(true, 1), false);
  assert.equal(exactEqual({}, { field: null }), false);
  assert.equal(exactEqual(null, false), false);
  assert.equal(exactEqual('', null), false);
  assert.equal(exactEqual(1, 1.0), true); // same IEEE-754 value, same JCS text
});

test('STRUCTURAL: key sets, array lengths and leaf kinds only', () => {
  assert.equal(sameShape({ a: 1, b: 'x' }, { b: 'y', a: 99 }), true);
  assert.equal(sameShape([1, 'a', null, true], [2, 'b', null, false]), true);
  assert.equal(sameShape({ a: 1 }, { a: '1' }), false);
  assert.equal(sameShape({ a: 1 }, { a: 1, b: 1 }), false);
  assert.equal(sameShape([1, 2], [1]), false);
  assert.equal(sameShape([1, 'a'], ['a', 1]), false);
  assert.equal(sameShape({ a: [1] }, { a: { 0: 1 } }), false);
  assert.equal(sameShape(null, {}), false);
  assert.equal(sameShape({ a: null }, { a: 0 }), false);
});

const classes = [
  { classId: 'A', members: ['ok', 'success'] },
  { classId: 'B', members: ['failed'] },
];

test('ENUM_EQUIVALENCE (HD-S3-01): exact equality first, then the same declared class', () => {
  const spec: CorrespondenceSpec = { relation: 'ENUM_EQUIVALENCE', classes };
  assert.equal(relationHolds(spec, 'ok', 'success'), true); // same class, different values
  assert.equal(relationHolds(spec, 'ok', 'ok'), true);
  assert.equal(relationHolds(spec, 'custom', 'custom'), true); // exact equal, outside every class
  assert.equal(relationHolds(spec, 'custom', 'other'), false); // outside every class, different values
  assert.equal(relationHolds(spec, 'ok', 'failed'), false); // different classes
  assert.equal(relationHolds(spec, 'ok', 'OK'), false); // undeclared synonym
  assert.equal(equivalenceClassOf(classes, 'unknown'), undefined);
});

test('NUMERIC_TOLERANCE: boundary, inside, outside, negative, zero, large finite', () => {
  assert.equal(withinTolerance(10, 12, 2, undefined), true); // exactly on the boundary
  assert.equal(withinTolerance(10, 11.5, 2, undefined), true); // inside
  assert.equal(withinTolerance(10, 12.5, 2, undefined), false); // outside
  assert.equal(withinTolerance(-10, -12, 2, undefined), true);
  assert.equal(withinTolerance(-10, -12.5, 2, undefined), false);
  assert.equal(withinTolerance(-1, 1, 2, undefined), true);
  assert.equal(withinTolerance(0, 0, undefined, undefined), true);
  assert.equal(withinTolerance(0, Number.MIN_VALUE, undefined, undefined), false); // no hidden epsilon
  assert.equal(withinTolerance(0, 0, 0, 0), true);
  // relTol: 0.1 * max(100, 110) = 11 >= 10
  assert.equal(withinTolerance(100, 110, undefined, 0.1), true);
  assert.equal(withinTolerance(100, 112, undefined, 0.1), false);
  // max(absTol, relTol * ...) takes the larger bound
  assert.equal(withinTolerance(1, 4, 3, 0.01), true);
  // large finite numbers: the computation stays finite or fails closed
  assert.equal(withinTolerance(1e308, 1e308, 0, 0), true);
  assert.equal(withinTolerance(1e308, -1e308, 1e300, 0), false);
  assert.equal(withinTolerance(Number.MAX_VALUE, Number.MAX_VALUE * 0.5, undefined, 0.5), true);
});

const MAX = Number.MAX_VALUE;

test('overflow-safe absolute tolerance (HD-S3-03): opposite signs, would-overflow differences, boundaries', () => {
  // The difference 2e308 overflows binary64; the exact value is still compared.
  assert.equal(withinAbsoluteTolerance(-1e308, 1e308, MAX), false); // 2e308 > MAX
  assert.equal(withinAbsoluteTolerance(-1e308, 1e308, 1e300), false); // clearly smaller tolerance
  assert.equal(withinAbsoluteTolerance(-1e308, 7e307, MAX), true); // 1.7e308 <= MAX
  // Boundary: exactly MAX apart.
  assert.equal(withinAbsoluteTolerance(-MAX / 2, MAX / 2, MAX), true);
  assert.equal(withinAbsoluteTolerance(-MAX, 0, MAX), true);
  // Just outside the boundary by the smallest subnormal: a direct subtraction would round to MAX.
  assert.equal(Math.abs(-MAX - Number.MIN_VALUE) <= MAX, true); // the naive check is wrong here
  assert.equal(withinAbsoluteTolerance(-MAX, Number.MIN_VALUE, MAX), false);
  // Same-sign rounding: 1 and 1 + 2^-52 differ by exactly 2^-52.
  assert.equal(withinAbsoluteTolerance(1, 1 + 2 ** -52, 2 ** -52), true);
  assert.equal(withinAbsoluteTolerance(1, 1 + 2 ** -52, 2 ** -53), false);
  assert.equal(withinAbsoluteTolerance(0.1, 0.3, 0.2), withinAbsoluteTolerance(0.3, 0.1, 0.2));
});

test('overflow-safe comparison is symmetric', () => {
  const values = [-MAX, -1e308, -1, -Number.MIN_VALUE, 0, Number.MIN_VALUE, 1, 0.1, 0.3, 1e308, MAX];
  const tolerances = [0, Number.MIN_VALUE, 0.2, 1, 1e300, MAX];
  for (const a of values) for (const b of values) for (const t of tolerances) {
    assert.equal(withinAbsoluteTolerance(a, b, t), withinAbsoluteTolerance(b, a, t), `${a} ${b} ${t}`);
    assert.equal(withinTolerance(a, b, t, 0.5), withinTolerance(b, a, t, 0.5), `${a} ${b} ${t} rel`);
  }
});

test('relative bound overflow: relTol >= 2 holds, 1 < relTol < 2 is compared on halved operands', () => {
  assert.equal(withinTolerance(-1e308, 1e308, undefined, 2), true); // 2e308 <= 2e308
  assert.equal(withinTolerance(-1e308, 1e308, undefined, 1.5), false); // 2e308 > 1.5e308
  assert.equal(withinTolerance(-9e307, 1e308, undefined, 1.95), true); // 1.9e308 <= 1.95e308
  assert.equal(withinTolerance(-9e307, 1e308, undefined, 1.85), false); // 1.9e308 > 1.85e308
});

test('NUMERIC_TOLERANCE uses the correspondence parameters only', () => {
  const spec: CorrespondenceSpec = { relation: 'NUMERIC_TOLERANCE', absTol: 1 };
  assert.equal(relationHolds(spec, 5, 6), true);
  assert.equal(relationHolds(spec, 5, 7), false);
  // A delta tolerance on the observable is never consulted (the spec object has no access to it).
  assert.equal(relationHolds(spec, 5, '6'), false);
});

test('declared domain: kind, bounds and relation input domain', () => {
  const numeric: Pick<ObservableSpec, 'domain' | 'correspondence'> = {
    domain: { kind: 'safe_integer', min: 0, max: 10 },
    correspondence: { relation: 'NUMERIC_TOLERANCE', absTol: 1 },
  };
  assert.equal(inObservableDomain(numeric, 5), true);
  assert.equal(inObservableDomain(numeric, 11), false);
  assert.equal(inObservableDomain(numeric, 1.5), false);
  assert.equal(inObservableDomain(numeric, '5'), false);
  const category: Pick<ObservableSpec, 'domain' | 'correspondence'> = {
    domain: { kind: 'string' },
    correspondence: { relation: 'ENUM_EQUIVALENCE', classes },
  };
  assert.equal(inObservableDomain(category, 'success'), true);
  // HD-S3-01: class membership is not part of the domain; the string domain decides.
  assert.equal(inObservableDomain(category, 'OK'), true);
  assert.equal(inObservableDomain(category, 'custom'), true);
  assert.equal(inObservableDomain(category, 1), false);
});

// Exact value of a finite double as an integer multiple of 2^-1074 (every finite double is one).
function scaled(x: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const bits = view.getBigUint64(0);
  const sign = bits >> 63n === 1n ? -1n : 1n;
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const mantissa = exponent === 0 ? fraction : fraction | (1n << 52n);
  const shift = exponent === 0 ? 0 : exponent - 1;
  return sign * (mantissa << BigInt(shift));
}

test('withinAbsoluteTolerance agrees with exact rational arithmetic (deterministic grid)', () => {
  const MAX_V = Number.MAX_VALUE;
  const base = [0, Number.MIN_VALUE, 2 ** -1022, 1e-300, 0.1, 0.2, 0.3, 1, 1 + 2 ** -52, 3, 1e15, 2 ** 53, 1e300, 1e308, MAX_V / 2, MAX_V];
  const values = [...base, ...base.map((v) => -v)];
  const tolerances = [0, Number.MIN_VALUE, 2 ** -52, 0.1, 0.2, 1, 2, 1e300, 1e308, MAX_V / 2, MAX_V];
  let checked = 0;
  for (const a of values)
    for (const b of values)
      for (const t of tolerances) {
        const diff = scaled(a) - scaled(b);
        const expected = (diff < 0n ? -diff : diff) <= scaled(t);
        assert.equal(withinAbsoluteTolerance(a, b, t), expected, `${a} ${b} ${t}`);
        checked++;
      }
  // Neighbours of exact boundaries, where a direct subtraction rounds.
  for (const t of [0.2, 1e308, MAX_V])
    for (const a of [0.1, -0.1, 1e307, -1e307]) {
      const b = a + t;
      for (const near of [b, b + Number.MIN_VALUE, b - Number.MIN_VALUE]) {
        if (!Number.isFinite(near)) continue;
        const diff = scaled(near) - scaled(a);
        assert.equal(withinAbsoluteTolerance(a, near, t), (diff < 0n ? -diff : diff) <= scaled(t));
        checked++;
      }
    }
  assert.ok(checked > 10000);
});
