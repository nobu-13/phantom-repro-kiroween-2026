// Run and recovery permits (B2 OS binding safety closure; code only).
// The public production entries of the Controller (startRunAsync, recoverRun, recoverRunAsync) can no longer be driven
// by a caller's own backend, clock or store. Each call needs an opaque, single-use permit issued for exactly those
// objects:
//   run permit       issued only by the asynchronous orchestrator, after the BEFORE_RUN gate, from an AUTHORIZED
//                    production decision while REAL_EXECUTION_ENABLED (never in this scope);
//   recovery permit  issued only for production-issued execution capabilities while REAL_EXECUTION_ENABLED (never in
//                    this scope; no production recovery orchestrator exists yet).
// A permit is bound by object identity to the run id, store, backend, clock and cancellation it was issued for, and is
// consumed on first use. A hand-made object, a copied permit, a reused permit or a permit presented with other objects
// is refused. The synchronous production entry (startRun) is retired and refuses before looking at a permit.
// Test entries (src/testing/) do not use permits; they never run with production authority.
import { isExecutionDecisionAuthorized, REAL_EXECUTION_ENABLED } from './execution-gate.ts';
import { capabilityOrigin } from './trusted-capabilities.ts';

export interface RunPermitBinding {
  readonly runId: string;
  readonly store: object;
  readonly backend: object;
  readonly clock: object;
  readonly cancellation: object;
}

export interface RecoveryPermitBinding {
  readonly store: object;
  readonly backend: object;
}

interface Issued {
  readonly kind: 'RUN' | 'RECOVERY';
  readonly binding: Readonly<Record<string, unknown>>;
  used: boolean;
}

const ISSUED = new WeakMap<object, Issued>();

export function issueProductionRunPermit(decision: unknown, binding: RunPermitBinding): object | undefined {
  if (!REAL_EXECUTION_ENABLED || !isExecutionDecisionAuthorized(decision)) return undefined;
  const permit = Object.freeze({ permit: 'production-run' });
  ISSUED.set(permit, { kind: 'RUN', binding: Object.freeze({ ...binding }), used: false });
  return permit;
}

export function issueProductionRecoveryPermit(capabilities: unknown, binding: RecoveryPermitBinding): object | undefined {
  if (!REAL_EXECUTION_ENABLED || capabilityOrigin(capabilities) !== 'PRODUCTION') return undefined;
  const permit = Object.freeze({ permit: 'production-recovery' });
  ISSUED.set(permit, { kind: 'RECOVERY', binding: Object.freeze({ ...binding }), used: false });
  return permit;
}

// Returns undefined when the permit is valid for exactly these objects (and consumes it), else the refusal rule.
export function consumePermit(kind: 'RUN' | 'RECOVERY', permit: unknown, actual: Readonly<Record<string, unknown>>): string | undefined {
  const missing = kind === 'RUN' ? 'run_permit_required' : 'recovery_permit_required';
  if (typeof permit !== 'object' || permit === null) return missing;
  const issued = ISSUED.get(permit);
  if (issued === undefined || issued.kind !== kind) return missing;
  if (issued.used) return 'permit_already_used';
  const keys = Object.keys(issued.binding);
  if (keys.length !== Object.keys(actual).length || !keys.every((k) => issued.binding[k] === actual[k])) return 'permit_binding_mismatch';
  issued.used = true;
  return undefined;
}
