// PHANTOM REPRO JSON value policy (design.md §2.6, TA-REQ-23).
// This runs before canonicalization. A JCS library accepting a value does not mean
// the PHANTOM domain policy allows it (for example, JCS serialises -0 as 0).
import type { IssueCollector } from './issues.ts';

export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };

// Core-1 decision: bounded nesting so that untrusted input cannot exhaust the call stack.
export const MAX_JSON_DEPTH = 256;

export type NumberRule = 'nan' | 'infinity' | 'negative_zero';

// Any finite IEEE-754 binary64 value except -0 is a valid JSON number here.
// Number.isSafeInteger is required only for schema fields with exact integer semantics
// (trial numbers, counts, integer schema fields); see safeIntegerAtLeast in schema.ts.
// A general numeric observation is not rejected merely because its value is integral.
export function numberRule(value: number): NumberRule | undefined {
  if (Number.isNaN(value)) return 'nan';
  if (!Number.isFinite(value)) return 'infinity';
  if (Object.is(value, -0)) return 'negative_zero';
  return undefined;
}

export function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isPlainArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype;
}

// Reports policy violations at `path` (nested keys are not echoed, they may be untrusted).
// Input boundary: JSON-compatible plain data (the result of JSON.parse), not raw JSON text.
// Limitations: duplicate keys cannot be detected after JSON parsing (a future trust boundary that
// accepts raw JSON text must reject them before parsing). Full hardening against arbitrary JavaScript
// objects such as hostile Proxies is not guaranteed.
export function checkJsonValue(value: unknown, path: string, issues: IssueCollector): void {
  const ancestors: object[] = [];

  const visit = (current: unknown, depth: number): void => {
    if (depth > MAX_JSON_DEPTH) {
      issues.add(path, 'max_depth_exceeded');
      return;
    }
    if (current === null || typeof current === 'boolean') return;
    if (typeof current === 'string') {
      if (!current.isWellFormed()) issues.add(path, 'lone_surrogate');
      return;
    }
    if (typeof current === 'number') {
      const rule = numberRule(current);
      if (rule !== undefined) issues.add(path, rule);
      return;
    }
    if (typeof current !== 'object') {
      // undefined, bigint, symbol, function: no implicit conversion.
      issues.add(path, 'unsupported_value');
      return;
    }
    if (ancestors.includes(current)) {
      issues.add(path, 'circular_reference');
      return;
    }
    ancestors.push(current);
    try {
      if (Array.isArray(current)) visitArray(current, depth);
      else visitObject(current, depth);
    } finally {
      ancestors.pop();
    }
  };

  const visitArray = (array: unknown[], depth: number): void => {
    if (!isPlainArray(array)) {
      issues.add(path, 'non_plain_array');
      return;
    }
    const names = Object.getOwnPropertyNames(array);
    if (names.length !== array.length + 1 || Object.getOwnPropertySymbols(array).length > 0) {
      // Holes or extra properties would be dropped or rewritten by serialization.
      issues.add(path, 'non_plain_array');
      return;
    }
    for (let index = 0; index < array.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(array, index);
      if (descriptor === undefined || !('value' in descriptor)) {
        issues.add(path, 'non_plain_array');
        return;
      }
      visit(descriptor.value, depth + 1);
    }
  };

  const visitObject = (object: object, depth: number): void => {
    if (!isPlainRecord(object)) {
      // Date, Map, boxed primitives, class instances, objects with toJSON semantics via prototypes.
      issues.add(path, 'non_plain_object');
      return;
    }
    if (Object.getOwnPropertySymbols(object).length > 0) {
      issues.add(path, 'symbol_key');
      return;
    }
    const keys = Object.getOwnPropertyNames(object).sort();
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      if (descriptor === undefined || !('value' in descriptor)) {
        issues.add(path, 'accessor_property');
        continue;
      }
      if (descriptor.enumerable !== true) {
        issues.add(path, 'non_enumerable_property');
        continue;
      }
      if (!key.isWellFormed()) issues.add(path, 'lone_surrogate');
      // Function values (including a toJSON function) are rejected by visit() as unsupported_value.
      visit(descriptor.value, depth + 1);
    }
  };

  visit(value, 0);
}

// Equality of two values that already satisfy the JSON policy.
// For such values this matches byte equality of their JCS forms
// (numbers compare as IEEE-754 values with -0/NaN excluded, strings compare code units).
// It is not a canonicalization algorithm.
export function jsonEquals(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, index) => jsonEquals(item, right[index]));
  }
  const leftRecord = left as Readonly<Record<string, unknown>>;
  const rightRecord = right as Readonly<Record<string, unknown>>;
  const leftKeys = Object.keys(leftRecord).sort();
  const rightKeys = Object.keys(rightRecord).sort();
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key, index) => key === rightKeys[index] && jsonEquals(leftRecord[key], rightRecord[key]),
  );
}
