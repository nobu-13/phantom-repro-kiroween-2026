// HD-0031 WP-C C5 + C6 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): the Reference Probe run permit. A leaf
// module: it imports nothing but the canonical encoder, so the transport, the Transfer Scope and the stepped guest can
// read a permit without reaching the gate, the authorization or any file-reading module.
//   record   a permit is a frozen handle; its state lives in a module-private WeakMap. Only the gate
//            (reference-probe-gate.ts issueReferenceProbeRunPermit) records one, after a fresh Authorization v2
//            re-verification and the durable consumption of its nonce (checked statically by the C5 / C6 tests). A copy,
//            a Proxy, an Object.create look-alike or a hand-made object is never a permit.
//   origin   TEST (a synthetic test context, issued through src/testing/) or PRODUCTION. The two never mix: a TEST
//            permit binds only a TEST scope, a TEST transport and a TEST guest, and the production entries accept only
//            PRODUCTION permits.
//   binding  the run objects (run id, store, backend, clock, cancellation), the Authorization Digest, the Execution
//            Binding Digest, the Transfer Plan Digest, the probe Admission Digest and the Execution Identity.
//   chain    while ISSUED, exactly one Transfer Scope, one transport and one stepped guest can be bound to it, each once.
//            The Controller entry consumes it once (ISSUED -> CONSUMED), only with the whole chain bound and the exact
//            run objects; a consumed permit binds nothing more.
// Production use needs REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, which is false: no production scope, transport or
// guest can be bound in this scope, and no production permit can be recorded (the production gate always refuses).
import { canonicalJson } from './canonical-digest.ts';

export const REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED = false as const;

export type ReferenceProbePermitOrigin = 'TEST' | 'PRODUCTION';
export type ReferenceProbePermitState = 'ISSUED' | 'CONSUMED';
export type ReferenceProbeChainPart = 'scope' | 'transport' | 'guest';

export interface ReferenceProbeExecutionIdentityFacts {
  readonly probeRunId: string;
  readonly executionTrialIndex: 0;
  readonly executionResourceId: string;
  readonly executionVmName: string;
  readonly stagingTrialId: string;
}

export interface ReferenceProbePermitBinding {
  readonly runId: string;
  readonly store: object;
  readonly backend: object;
  readonly clock: object;
  readonly cancellation: object;
  readonly authorizationDigest: string;
  readonly executionBindingDigest: string;
  readonly transferPlanDigest: string;
  readonly probeAdmissionDigest: string;
  readonly executionIdentity: ReferenceProbeExecutionIdentityFacts;
}

export interface ReferenceProbePermitFacts {
  readonly origin: ReferenceProbePermitOrigin;
  readonly state: ReferenceProbePermitState;
  readonly runId: string;
  readonly authorizationDigest: string;
  readonly executionBindingDigest: string;
  readonly transferPlanDigest: string;
  readonly probeAdmissionDigest: string;
  readonly executionIdentity: ReferenceProbeExecutionIdentityFacts;
  readonly bound: { readonly scope: boolean; readonly transport: boolean; readonly guest: boolean };
}

interface PermitRecord {
  readonly origin: ReferenceProbePermitOrigin;
  readonly binding: ReferenceProbePermitBinding;
  state: ReferenceProbePermitState;
  scope: object | undefined;
  transport: object | undefined;
  guest: object | undefined;
}

const PERMITS = new WeakMap<object, PermitRecord>();
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const OBJECT_KEYS = ['store', 'backend', 'clock', 'cancellation'] as const;

// Called only by reference-probe-gate.ts (checked statically). Returns undefined for a malformed binding.
export function recordReferenceProbePermit(origin: ReferenceProbePermitOrigin, binding: ReferenceProbePermitBinding): object | undefined {
  if (origin !== 'TEST' && origin !== 'PRODUCTION') return undefined;
  if (typeof binding !== 'object' || binding === null) return undefined;
  if (Object.keys(binding).sort().join(',') !== 'authorizationDigest,backend,cancellation,clock,executionBindingDigest,executionIdentity,probeAdmissionDigest,runId,store,transferPlanDigest')
    return undefined;
  if (typeof binding.runId !== 'string' || !OBJECT_KEYS.every((k) => typeof binding[k] === 'object' && binding[k] !== null)) return undefined;
  if (![binding.authorizationDigest, binding.executionBindingDigest, binding.transferPlanDigest, binding.probeAdmissionDigest].every((d) => typeof d === 'string' && DIGEST.test(d))) return undefined;
  const id = binding.executionIdentity;
  if (canonicalJson(id) === undefined || id.executionTrialIndex !== 0 || id.probeRunId !== binding.runId || id.executionResourceId !== `${id.probeRunId}-trial-0` ||
    id.stagingTrialId !== id.executionResourceId) return undefined;
  const permit = Object.freeze({ referenceProbePermit: origin });
  PERMITS.set(permit, { origin, binding: Object.freeze({ ...binding, executionIdentity: Object.freeze({ ...id }) }), state: 'ISSUED', scope: undefined, transport: undefined, guest: undefined });
  return permit;
}

export function referenceProbePermitFacts(permit: unknown): ReferenceProbePermitFacts | undefined {
  const r = typeof permit === 'object' && permit !== null ? PERMITS.get(permit) : undefined;
  if (r === undefined) return undefined;
  const b = r.binding;
  return Object.freeze({
    origin: r.origin, state: r.state, runId: b.runId, authorizationDigest: b.authorizationDigest, executionBindingDigest: b.executionBindingDigest,
    transferPlanDigest: b.transferPlanDigest, probeAdmissionDigest: b.probeAdmissionDigest, executionIdentity: b.executionIdentity,
    bound: Object.freeze({ scope: r.scope !== undefined, transport: r.transport !== undefined, guest: r.guest !== undefined }),
  });
}

export function isIssuedReferenceProbePermit(permit: unknown, origin: ReferenceProbePermitOrigin): boolean {
  const r = typeof permit === 'object' && permit !== null ? PERMITS.get(permit) : undefined;
  return r !== undefined && r.origin === origin && r.state === 'ISSUED';
}

// Binds one part of the chain, once, while the permit is ISSUED and of the expected origin. Undefined on success.
export function bindReferenceProbePermit(permit: unknown, part: ReferenceProbeChainPart, target: object, origin: ReferenceProbePermitOrigin): string | undefined {
  const r = typeof permit === 'object' && permit !== null ? PERMITS.get(permit) : undefined;
  if (r === undefined) return 'permit_not_issued';
  if (r.origin !== origin) return 'permit_origin_mismatch';
  if (r.state !== 'ISSUED') return 'permit_already_used';
  if (typeof target !== 'object' || target === null) return 'chain_part_invalid';
  if (r[part] !== undefined) return 'chain_part_already_bound';
  if ((part !== 'scope' && r.scope === target) || (part !== 'transport' && r.transport === target) || (part !== 'guest' && r.guest === target)) return 'chain_part_reused';
  r[part] = target;
  return undefined;
}

export function referenceProbePermitBoundTo(permit: unknown, part: ReferenceProbeChainPart, target: unknown): boolean {
  const r = typeof permit === 'object' && permit !== null ? PERMITS.get(permit) : undefined;
  return r !== undefined && r[part] !== undefined && r[part] === target;
}

// Consumes the permit for exactly these run objects, once, with the whole chain bound. Undefined on success.
export function consumeReferenceProbeRunPermit(permit: unknown, origin: ReferenceProbePermitOrigin, actual: Readonly<Record<string, unknown>>): string | undefined {
  const r = typeof permit === 'object' && permit !== null ? PERMITS.get(permit) : undefined;
  if (r === undefined) return 'probe_run_permit_required';
  if (r.origin !== origin) return 'permit_origin_mismatch';
  if (r.state !== 'ISSUED') return 'permit_already_used';
  if (r.scope === undefined || r.transport === undefined || r.guest === undefined) return 'permit_chain_incomplete';
  const keys = ['runId', ...OBJECT_KEYS];
  if (Object.keys(actual).sort().join(',') !== [...keys].sort().join(',') || !keys.every((k) => (r.binding as unknown as Record<string, unknown>)[k] === actual[k])) return 'permit_binding_mismatch';
  r.state = 'CONSUMED';
  return undefined;
}

// The rule of a production chain step (scope, transport or guest), as one pure decision: the switch, then an issued
// PRODUCTION permit that is still ISSUED, then the step's own facts. The production call sites pass
// REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED (checked statically); the tests call it with other values to show that
// every other condition is required on its own.
export function referenceProbeProductionChainRule(input: { readonly enabled: boolean; readonly permit: unknown; readonly facts: readonly (string | undefined)[] }): string | undefined {
  if (input.enabled !== true) return 'probe_transport_authority_not_enabled';
  if (!isIssuedReferenceProbePermit(input.permit, 'PRODUCTION')) return 'production_permit_required';
  for (const f of input.facts) if (f !== undefined) return f;
  return undefined;
}
