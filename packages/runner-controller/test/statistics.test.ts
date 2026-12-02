// B2P-ACC-06: ordinary median (2 / 3 / 4 / empty / non-finite), maximum, p90 with NOT_ESTABLISHED.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { P90_MINIMUM_COUNT, maximum, median, p90, summarize } from '../src/index.ts';

const est = (value: number) => ({ status: 'ESTABLISHED', value });

test('B2P-ACC-06 median: 2, 3 and 4 values (ordinary median, not the lower middle)', () => {
  assert.deepEqual(median([10, 20]), est(15));
  assert.deepEqual(median([30, 10, 20]), est(20));
  assert.deepEqual(median([4, 1, 3, 2]), est(2.5));
  assert.deepEqual(median([10527, 10528]), est(10527.5));
  assert.deepEqual(median([7]), est(7));
});

test('B2P-ACC-06 median: empty is NOT_ESTABLISHED; non-finite or non-number values invalidate the whole input', () => {
  assert.deepEqual(median([]), { status: 'NOT_ESTABLISHED', rule: 'too_few_values' });
  for (const bad of [[1, Number.NaN], [Number.POSITIVE_INFINITY, 1], [Number.NEGATIVE_INFINITY], [1, '2'], [1, null], [undefined]])
    assert.deepEqual(median(bad), { status: 'INPUT_INVALID', rule: 'non_finite_value' }, String(bad));
  for (const bad of [null, undefined, 'x', { length: 2 }]) assert.deepEqual(median(bad), { status: 'INPUT_INVALID', rule: 'expected_array' });
});

test('B2P-ACC-06 median of extreme finite values stays finite', () => {
  assert.deepEqual(median([Number.MAX_VALUE, Number.MAX_VALUE]), est(Number.MAX_VALUE));
  assert.deepEqual(median([-Number.MAX_VALUE, Number.MAX_VALUE]), est(0));
});

test('B2P-ACC-06 maximum and p90 (nearest rank); too few values for p90 is NOT_ESTABLISHED', () => {
  assert.deepEqual(maximum([3, 9, 1]), est(9));
  assert.deepEqual(maximum([]), { status: 'NOT_ESTABLISHED', rule: 'too_few_values' });
  assert.equal(P90_MINIMUM_COUNT, 10);
  const nine = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  assert.deepEqual(p90(nine), { status: 'NOT_ESTABLISHED', rule: 'too_few_values' });
  assert.deepEqual(p90([...nine, 10]), est(9));
  assert.deepEqual(p90(Array.from({ length: 20 }, (_, i) => 20 - i)), est(18));
  assert.deepEqual(p90([...nine, Number.NaN]), { status: 'INPUT_INVALID', rule: 'non_finite_value' });
});

test('B2P-ACC-06 inputs are not modified and the summary is consistent', () => {
  const values = [5, 1, 4];
  const s = summarize(values);
  assert.deepEqual(values, [5, 1, 4]);
  assert.deepEqual(s, { count: 3, median: est(4), max: est(5), p90: { status: 'NOT_ESTABLISHED', rule: 'too_few_values' } });
});
