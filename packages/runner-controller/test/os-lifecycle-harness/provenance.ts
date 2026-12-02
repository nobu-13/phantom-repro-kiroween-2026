// B2 limited OS process lifecycle harness: runtime provenance of the synthetic primitive (TEST ONLY, Fix 2).
// The synthetic harness accepts exactly the test fake FakeAsyncPrimitive (test/support/async-fakes.ts) and nothing
// else. The TypeScript type is not trusted: the check runs at run time, before any requestStart(), and requires
//   - the fake's private brand (only its constructor sets it: a plain object, Object.create(prototype) or a Proxy has
//     none);
//   - the exact prototype (no subclass that could override requestStart);
//   - no own requestStart / requestStart-shadowing property on the instance;
//   - a frozen prototype whose requestStart is the one captured when this module was loaded.
// A real operating-system primitive therefore cannot be passed to the synthetic harness or to the observing primitive.
// Enabling a real primitive is a change of this module and of the gate, reviewed by the next Human Gate.
import type { AsyncProcessPrimitive } from '../../src/index.ts';
import { FakeAsyncPrimitive } from '../support/async-fakes.ts';

const ORIGINAL_REQUEST_START = FakeAsyncPrimitive.prototype.requestStart;

export const PRIMITIVE_PROVENANCE_RULES = Object.freeze(['primitive_not_synthetic', 'primitive_subclassed', 'primitive_method_overridden', 'primitive_prototype_mutable'] as const);
export type PrimitiveProvenanceRule = (typeof PRIMITIVE_PROVENANCE_RULES)[number];

export function syntheticPrimitiveProvenance(primitive: unknown): { readonly ok: true } | { readonly ok: false; readonly rule: PrimitiveProvenanceRule } {
  try {
    if (!FakeAsyncPrimitive.isIssued(primitive)) return { ok: false, rule: 'primitive_not_synthetic' };
    if (Object.getPrototypeOf(primitive) !== FakeAsyncPrimitive.prototype) return { ok: false, rule: 'primitive_subclassed' };
    if (Object.hasOwn(primitive as object, 'requestStart')) return { ok: false, rule: 'primitive_method_overridden' };
    if (!Object.isFrozen(FakeAsyncPrimitive.prototype) || FakeAsyncPrimitive.prototype.requestStart !== ORIGINAL_REQUEST_START) return { ok: false, rule: 'primitive_prototype_mutable' };
    return { ok: true };
  } catch {
    return { ok: false, rule: 'primitive_not_synthetic' };
  }
}

// Throws unless the primitive is the issued synthetic fake (used by constructors that must never wrap anything else).
export function requireSyntheticPrimitive(primitive: AsyncProcessPrimitive): void {
  const p = syntheticPrimitiveProvenance(primitive);
  if (!p.ok) throw new Error(`synthetic_primitive_required:${p.rule}`);
}
