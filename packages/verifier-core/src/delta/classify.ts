// Delta classification (design.md §4.7). One pair = one "before" trial and one "after" trial.
// Only deltaPolicy and its own parameters are used; correspondence parameters are never read (TA-ACC-38).
// The result is a closed vocabulary value, never the raw observation value.
import type { DeltaSpec, ObservableSpec } from '../contracts/artifacts.ts';
import type { DeltaVocabulary } from '../contracts/enums.ts';
import { equivalenceClassOf, exactEqual, inDeclaredDomain, sameShape, withinTolerance } from '../correspondence/relations.ts';
import { isCanonicalIntegerString } from '../validation/primitives.ts';

// "unclassifiable": the pair cannot be classified by the deltaPolicy (an input outside its domain). Never a PASS.
// Arithmetic overflow never makes a pair unclassifiable: the tolerance test is overflow-safe (HD-S3-03).
export type DeltaClassification = DeltaVocabulary | 'unclassifiable';

// Whether a single value is a valid input of the observable's declared domain and of the delta policy.
export function inDeltaDomain(observable: Pick<ObservableSpec, 'domain'>, delta: DeltaSpec, value: unknown): boolean {
  if (!inDeclaredDomain(observable.domain, value)) return false;
  switch (delta.policy) {
    case 'NUMERIC_DELTA_TOLERANCE':
      return typeof value === 'number' && Number.isFinite(value); // decimal strings are not supported
    case 'EQUIVALENCE_CLASS_CHANGE':
      return equivalenceClassOf(delta.classes, value) !== undefined; // input domain: a declared delta class
    case 'EXACT_CHANGE':
    case 'STRUCTURAL_CHANGE':
      return true;
  }
}

// "Changed" vocabulary by observableType (design.md §4.7 table).
function changedVocabulary(observable: Pick<ObservableSpec, 'observableType'>, before: unknown, after: unknown): DeltaClassification {
  switch (observable.observableType) {
    case 'presence':
      // presence uses the boolean domain (Core-1 internal vocabulary): true = present.
      if (before === false && after === true) return 'APPEARED';
      if (before === true && after === false) return 'DISAPPEARED';
      return 'unclassifiable';
    case 'numeric':
      return numericDirection(before, after);
    case 'categorical':
    case 'structural':
      return 'CHANGED';
  }
}

// After larger -> INCREASED, smaller -> DECREASED. Canonical integer strings compare exactly (BigInt).
function numericDirection(before: unknown, after: unknown): DeltaClassification {
  if (typeof before === 'number' && typeof after === 'number') {
    if (after > before) return 'INCREASED';
    if (after < before) return 'DECREASED';
    return 'unclassifiable';
  }
  if (isCanonicalIntegerString(before) && isCanonicalIntegerString(after)) {
    const b = BigInt(before);
    const a = BigInt(after);
    if (a > b) return 'INCREASED';
    if (a < b) return 'DECREASED';
  }
  return 'unclassifiable';
}

export function classifyDelta(
  observable: Pick<ObservableSpec, 'observableType' | 'domain'>,
  delta: DeltaSpec,
  before: unknown,
  after: unknown,
): DeltaClassification {
  if (!inDeltaDomain(observable, delta, before) || !inDeltaDomain(observable, delta, after)) return 'unclassifiable';
  switch (delta.policy) {
    case 'EXACT_CHANGE':
      return exactEqual(before, after) ? 'UNCHANGED' : changedVocabulary(observable, before, after);
    case 'STRUCTURAL_CHANGE':
      return sameShape(before, after) ? 'UNCHANGED' : changedVocabulary(observable, before, after);
    case 'EQUIVALENCE_CLASS_CHANGE':
      return equivalenceClassOf(delta.classes, before) === equivalenceClassOf(delta.classes, after)
        ? 'UNCHANGED'
        : changedVocabulary(observable, before, after);
    // HD-S3-02: each before→after pair is classified on its own with the delta-only tolerance.
    // This is delta classification correspondence, not numeric delta magnitude correspondence.
    case 'NUMERIC_DELTA_TOLERANCE':
      return withinTolerance(before as number, after as number, delta.deltaAbsTol, delta.deltaRelTol)
        ? 'UNCHANGED'
        : numericDirection(before, after);
  }
}
