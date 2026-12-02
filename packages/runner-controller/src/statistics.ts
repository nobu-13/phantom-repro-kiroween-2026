// Controller statistics (b2-p0-design-closure.md §4.2・§7, B2P-ACC-06). The one shared statistics module
// of the Runner Controller: ordinary median (mean of the two middle values for an even count), maximum
// and p90 (nearest rank). Too few values give NOT_ESTABLISHED. A non-finite or non-number value makes the
// input invalid as a whole; it is never dropped, replaced by 0 or averaged away.
import { NOT_ESTABLISHED } from './reasons.ts';

// p90 needs at least this many values (nearest rank ceil(0.9 n) leaves one value above it at n = 10).
// PROVISIONAL implementation rule (method and count are not specified by the design); not a product default.
export const P90_MINIMUM_COUNT = 10;

export type Statistic =
  | { readonly status: 'ESTABLISHED'; readonly value: number }
  | { readonly status: typeof NOT_ESTABLISHED; readonly rule: 'too_few_values' }
  | { readonly status: 'INPUT_INVALID'; readonly rule: 'expected_array' | 'non_finite_value' };

const tooFew: Statistic = Object.freeze({ status: NOT_ESTABLISHED, rule: 'too_few_values' as const });

function sortedFinite(values: unknown): readonly number[] | Statistic {
  if (!Array.isArray(values)) return Object.freeze({ status: 'INPUT_INVALID' as const, rule: 'expected_array' as const });
  const copy: number[] = [];
  for (const value of values as unknown[]) {
    if (typeof value !== 'number' || !Number.isFinite(value))
      return Object.freeze({ status: 'INPUT_INVALID' as const, rule: 'non_finite_value' as const });
    copy.push(value);
  }
  return copy.sort((a, b) => a - b);
}

const established = (value: number): Statistic => Object.freeze({ status: 'ESTABLISHED' as const, value });

export function median(values: unknown): Statistic {
  const sorted = sortedFinite(values);
  if (!Array.isArray(sorted)) return sorted as Statistic;
  const n = sorted.length;
  if (n === 0) return tooFew;
  const upper = sorted[Math.floor(n / 2)] as number;
  if (n % 2 === 1) return established(upper);
  const lower = sorted[n / 2 - 1] as number;
  // lower + (upper - lower) / 2 stays finite for any two finite values of the same sign range.
  const value = lower + (upper - lower) / 2;
  return Number.isFinite(value) ? established(value) : established(lower / 2 + upper / 2);
}

export function maximum(values: unknown): Statistic {
  const sorted = sortedFinite(values);
  if (!Array.isArray(sorted)) return sorted as Statistic;
  const last = sorted[sorted.length - 1];
  return last === undefined ? tooFew : established(last);
}

export function p90(values: unknown): Statistic {
  const sorted = sortedFinite(values);
  if (!Array.isArray(sorted)) return sorted as Statistic;
  if (sorted.length < P90_MINIMUM_COUNT) return tooFew;
  return established(sorted[Math.ceil(0.9 * sorted.length) - 1] as number);
}

export interface StatisticsSummary {
  readonly count: number;
  readonly median: Statistic;
  readonly max: Statistic;
  readonly p90: Statistic;
}

export function summarize(values: unknown): StatisticsSummary {
  return Object.freeze({
    count: Array.isArray(values) ? values.length : 0,
    median: median(values),
    max: maximum(values),
    p90: p90(values),
  });
}
