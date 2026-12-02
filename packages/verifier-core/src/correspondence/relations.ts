// Correspondence relations (design.md §4.1). Closed set: EXACT, STRUCTURAL, ENUM_EQUIVALENCE, NUMERIC_TOLERANCE.
// Used by A1/A2 only. deltaPolicy and its parameters are never read here (TA-REQ-29).
// Inputs are values that already passed the Gate Layer (JSON policy, provenance, extraction).
import type { CorrespondenceSpec, DomainSpec, EquivalenceClass, ObservableSpec } from '../contracts/artifacts.ts';
import { canonicalJsonText } from '../digest/digest.ts';
import { isCanonicalIntegerString } from '../validation/primitives.ts';

// EXACT: byte equality of the RFC 8785 (JCS) forms. No coercion: 1 vs "1", true vs 1 and a missing
// field vs null are all different.
export function exactEqual(left: unknown, right: unknown): boolean {
  return canonicalJsonText(left) === canonicalJsonText(right);
}

type LeafKind = 'null' | 'boolean' | 'number' | 'string';

function leafKind(value: unknown): LeafKind | undefined {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') return 'string';
  return undefined;
}

// STRUCTURAL (design.md §4.1): objects match when their key sets match and each value has the same shape;
// arrays match when lengths match and elements have the same shape in order; leaves match on their kind
// (null, boolean, number, string) only. Leaf values are not compared.
export function sameShape(left: unknown, right: unknown): boolean {
  const leftLeaf = leafKind(left);
  const rightLeaf = leafKind(right);
  if (leftLeaf !== undefined || rightLeaf !== undefined) return leftLeaf === rightLeaf;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item: unknown, index: number) => sameShape(item, right[index]));
  }
  const leftRecord = left as Readonly<Record<string, unknown>>;
  const rightRecord = right as Readonly<Record<string, unknown>>;
  const leftKeys = Object.keys(leftRecord).sort();
  const rightKeys = Object.keys(rightRecord).sort();
  if (leftKeys.length !== rightKeys.length || leftKeys.some((key, index) => key !== rightKeys[index])) return false;
  return leftKeys.every((key) => sameShape(leftRecord[key], rightRecord[key]));
}

// The id of the declared class containing the value (JCS equality), if any. No synonym is inferred.
// Used by ENUM_EQUIVALENCE (correspondence classes) and EQUIVALENCE_CLASS_CHANGE (delta classes).
export function equivalenceClassOf(classes: readonly EquivalenceClass[], value: unknown): string | undefined {
  const text = canonicalJsonText(value);
  return classes.find((entry) => entry.members.some((member) => canonicalJsonText(member) === text))?.classId;
}

// Exact test of a <= b + t for finite a, b and finite t >= 0, without relying on b + t being exact
// (HD-S3-03). s = fl(b + t). If s overflows to +Infinity, the exact sum exceeds Number.MAX_VALUE >= a.
// Otherwise b + t = s + e exactly (TwoSum, round-to-nearest). If a !== s, a lies on the same side of the
// exact sum as of s (a float different from s is at least one gap away, the rounding error at most half a
// gap). If a === s, the answer is the sign of e.
function lessOrEqualSum(a: number, b: number, t: number): boolean {
  const s = b + t;
  if (s === Number.POSITIVE_INFINITY) return true;
  if (a !== s) return a < s;
  const z = s - b;
  const e = b - (s - z) + (t - z);
  return e >= 0;
}

// |a - b| <= tolerance, decided exactly for finite binary64 inputs and a finite tolerance >= 0 (HD-S3-03).
// No subtraction overflow, no epsilon, symmetric in a and b, deterministic.
export function withinAbsoluteTolerance(a: number, b: number, tolerance: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(tolerance) || tolerance < 0)
    throw new Error('tolerance_input_invariant_violated'); // validated inputs only
  if (a === b) return true;
  return lessOrEqualSum(a, b, tolerance) && lessOrEqualSum(b, a, tolerance);
}

// |a - b| <= max(absTol, relTol * max(|a|, |b|)) (design.md §4.1, §4.7); an undeclared tolerance is 0.
// The comparison with each bound is exact and overflow-safe. The relative bound relTol * max(|a|, |b|) is
// the binary64 product of the declared parameter and the magnitude (one rounding, no added margin). If that
// product overflows: relTol >= 2 always holds (|a - b| <= 2 * max(|a|, |b|)); otherwise the same comparison
// is made on halved operands, where the bound is finite.
export function withinTolerance(left: number, right: number, absTol: number | undefined, relTol: number | undefined): boolean {
  if (left === right) return true;
  if (withinAbsoluteTolerance(left, right, absTol ?? 0)) return true;
  const r = relTol ?? 0;
  if (r === 0) return false;
  const magnitude = Math.max(Math.abs(left), Math.abs(right));
  const bound = r * magnitude;
  if (Number.isFinite(bound)) return withinAbsoluteTolerance(left, right, bound);
  if (r >= 2) return true;
  return withinAbsoluteTolerance(left / 2, right / 2, r * (magnitude / 2));
}

export function inDeclaredDomain(domain: DomainSpec, value: unknown): boolean {
  switch (domain.kind) {
    case 'any_json':
      return true;
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'integer_string':
      return isCanonicalIntegerString(value);
    case 'finite_number':
      return typeof value === 'number' && Number.isFinite(value) && inBounds(domain, value);
    case 'safe_integer':
      return typeof value === 'number' && Number.isSafeInteger(value) && inBounds(domain, value);
  }
}

function inBounds(domain: { readonly min?: number; readonly max?: number }, value: number): boolean {
  return (domain.min === undefined || value >= domain.min) && (domain.max === undefined || value <= domain.max);
}

// The contract's declared domain/type for an observable (HD-S3-01): its domain spec, and for
// NUMERIC_TOLERANCE a finite number (not a decimal string). Membership in an equivalence class is NOT
// part of the domain: a value outside every class is still a valid value of the observable.
export function inObservableDomain(observable: Pick<ObservableSpec, 'domain' | 'correspondence'>, value: unknown): boolean {
  if (!inDeclaredDomain(observable.domain, value)) return false;
  const spec: CorrespondenceSpec = observable.correspondence;
  if (spec.relation === 'NUMERIC_TOLERANCE') return typeof value === 'number' && Number.isFinite(value);
  return true;
}

// Whether two in-domain values satisfy the declared correspondence relation.
export function relationHolds(spec: CorrespondenceSpec, left: unknown, right: unknown): boolean {
  switch (spec.relation) {
    case 'EXACT':
      return exactEqual(left, right);
    case 'STRUCTURAL':
      return sameShape(left, right);
    case 'ENUM_EQUIVALENCE': {
      // HD-S3-01: canonical exact equality first, then membership of the same declared class.
      if (exactEqual(left, right)) return true;
      const leftClass = equivalenceClassOf(spec.classes, left);
      return leftClass !== undefined && leftClass === equivalenceClassOf(spec.classes, right);
    }
    case 'NUMERIC_TOLERANCE':
      return typeof left === 'number' && typeof right === 'number' && withinTolerance(left, right, spec.absTol, spec.relTol);
  }
}
