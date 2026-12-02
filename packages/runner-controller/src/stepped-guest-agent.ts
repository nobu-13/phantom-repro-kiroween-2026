// HD-0029 WP-C C2 (TRANSFER_SUPERVISION_CODE_ONLY): the stepped guest agent. Its three operations are generators that
// yield every guest transfer command to the asynchronous Lima backend (lima-backend.ts), which runs each one through the
// same supervised transport as the Lima commands. The synchronous GuestAgent interface, NO_GUEST_AGENT and the
// Candidate executor are unchanged and never become stepped.
// A stepped guest is an issued handle: a frozen object recorded in a module-private WeakMap and bound to exactly one
// Transfer Scope. A copy, a Proxy, an Object.create look-alike or any object that only looks stepped (its kind, or a
// generator method) is not issued; the backend refuses it and never falls back to the synchronous guest path.
// Issuance: TEST (issueTestSteppedGuest, called by src/testing/ only) for a TEST scope only. HD-0031 C6: a PRODUCTION
// stepped guest (issueProductionSteppedGuest) is issued only for a PRODUCTION scope bound to the same issued, unconsumed
// PRODUCTION Reference Probe permit, once per permit, and only while REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED (false:
// never in this scope).
import type { TargetProbe, TrialSlot } from './controller-core.ts';
import type { TransferCommand } from './candidate-lima-transfer.ts';
import { REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, bindReferenceProbePermit, referenceProbePermitBoundTo, referenceProbeProductionChainRule } from './reference-probe-permit.ts';
import { isIssuedTransferScope, transferScopeOrigin, transferScopePermit, type TransferScopeOrigin } from './transfer-scope.ts';

export const STEPPED_GUEST_KIND = 'stepped-guest' as const;

export interface GuestTransferStep {
  readonly command: TransferCommand;
  readonly cancellable: boolean;
}
export type GuestSteps<R> = Generator<GuestTransferStep, R, unknown>;
export type SteppedUnitResult = 'UNIT_READY' | 'STOPPED_RUN_DEADLINE' | 'STOPPED_CANCELLED' | 'UNIT_PREPARE_FAILED';

export interface SteppedGuestImplementation {
  verifyRuntime(vmName: string): GuestSteps<'RUNTIME_VERIFIED' | 'NOT_VERIFIED'>;
  prepareUnit(vmName: string, trial: TrialSlot, probe: () => TargetProbe): GuestSteps<unknown>;
  runTarget(vmName: string, trial: TrialSlot, probe: () => TargetProbe): GuestSteps<unknown>;
}

export interface SteppedGuestAgent {
  readonly kind: typeof STEPPED_GUEST_KIND;
  verifyRuntime(vmName: string): GuestSteps<'RUNTIME_VERIFIED' | 'NOT_VERIFIED'>;
  prepareUnit(vmName: string, trial: TrialSlot, probe: () => TargetProbe): GuestSteps<unknown>;
  runTarget(vmName: string, trial: TrialSlot, probe: () => TargetProbe): GuestSteps<unknown>;
}

interface GuestRecord {
  readonly origin: TransferScopeOrigin;
  readonly scope: object;
  readonly impl: SteppedGuestImplementation;
}
const GUESTS = new WeakMap<object, GuestRecord>();

const GENERATOR_TAG = '[object GeneratorFunction]';
const isGeneratorMethod = (f: unknown) => typeof f === 'function' && Object.prototype.toString.call(f) === GENERATOR_TAG;

function issue(scope: unknown, impl: SteppedGuestImplementation, origin: TransferScopeOrigin): { readonly ok: true; readonly guest: SteppedGuestAgent } | { readonly ok: false; readonly rule: string } {
  if (!isIssuedTransferScope(scope)) return Object.freeze({ ok: false as const, rule: 'scope_not_issued' });
  if (transferScopeOrigin(scope) !== origin) return Object.freeze({ ok: false as const, rule: 'scope_origin_mismatch' });
  if (typeof impl !== 'object' || impl === null || !['verifyRuntime', 'prepareUnit', 'runTarget'].every((m) => isGeneratorMethod((impl as unknown as Record<string, unknown>)[m])))
    return Object.freeze({ ok: false as const, rule: 'implementation_invalid' });
  const record: GuestRecord = Object.freeze({ origin, scope: scope as object, impl });
  const guest: SteppedGuestAgent = Object.freeze({
    kind: STEPPED_GUEST_KIND,
    *verifyRuntime(vmName: string) { return yield* record.impl.verifyRuntime(vmName); },
    *prepareUnit(vmName: string, trial: TrialSlot, probe: () => TargetProbe) { return yield* record.impl.prepareUnit(vmName, trial, probe); },
    *runTarget(vmName: string, trial: TrialSlot, probe: () => TargetProbe) { return yield* record.impl.runTarget(vmName, trial, probe); },
  });
  GUESTS.set(guest, record);
  return Object.freeze({ ok: true as const, guest });
}

// TEST ONLY (src/testing/stepped-guest-for-tests.ts; checked statically by the C2 tests). There is no production issuer.
export function issueTestSteppedGuest(scope: unknown, impl: SteppedGuestImplementation): ReturnType<typeof issue> {
  return issue(scope, impl, 'TEST');
}

// HD-0031 C6: the production issuer. Refused while REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED is false (always here).
export function issueProductionSteppedGuest(scope: unknown, impl: SteppedGuestImplementation, permit: unknown): ReturnType<typeof issue> {
  const scopeFact = transferScopeOrigin(scope) !== 'PRODUCTION' ? 'production_scope_required'
    : transferScopePermit(scope) !== permit || !referenceProbePermitBoundTo(permit, 'scope', scope) ? 'scope_not_bound_to_permit' : undefined;
  const rule = referenceProbeProductionChainRule({ enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, permit, facts: [scopeFact] });
  if (rule !== undefined) return Object.freeze({ ok: false as const, rule });
  const issued = issue(scope, impl, 'PRODUCTION');
  if (!issued.ok) return issued;
  const bound = bindReferenceProbePermit(permit, 'guest', issued.guest, 'PRODUCTION');
  if (bound !== undefined) { GUESTS.delete(issued.guest); return Object.freeze({ ok: false as const, rule: bound }); }
  return issued;
}

export function steppedGuestOrigin(v: unknown): TransferScopeOrigin | undefined {
  return typeof v === 'object' && v !== null ? GUESTS.get(v)?.origin : undefined;
}

export function isIssuedSteppedGuest(v: unknown): v is SteppedGuestAgent {
  return typeof v === 'object' && v !== null && GUESTS.has(v);
}

// The Transfer Scope an issued stepped guest is bound to (undefined for anything else).
export function steppedGuestScope(v: unknown): object | undefined {
  return typeof v === 'object' && v !== null ? GUESTS.get(v)?.scope : undefined;
}

// True for an object that presents itself as stepped (its kind, through the prototype chain too, or any generator
// method) or whose properties cannot be read safely (a throwing Proxy). Such an object that is not issued is refused.
export function looksLikeSteppedGuest(v: unknown): boolean {
  if (typeof v !== 'object' || v === null) return false;
  try {
    if ((v as { kind?: unknown }).kind === STEPPED_GUEST_KIND) return true;
    for (const m of ['verifyRuntime', 'prepareUnit', 'runTarget']) if (isGeneratorMethod((v as Record<string, unknown>)[m])) return true;
  } catch {
    return true;
  }
  return false;
}
