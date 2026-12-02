// Production Controller entry (B2-P1c Runtime Pin Trust Boundary + Ledger Hardening; B2 OS binding safety closure:
// public API closure).
//   - The runtime gate is fixed to isRuntimeVerifiedOffline: only a verification issued for the approved
//     NODE_RUNTIME_PIN and this RuntimeProfile passes. There is no pin parameter and no gate parameter.
//   - The ledger store of this run and of every prior run must be the hardened PrivateLedgerStore.
//   - B2 OS binding safety closure: no production run or recovery can be started with a caller's own backend, clock
//     or store. startRun (synchronous) is RETIRED and always refuses. startRunAsync, recoverRun and recoverRunAsync
//     require a single-use permit (run-permit.ts) bound to exactly the objects passed; permits are issued only by the
//     gated asynchronous orchestrator with production capabilities, which cannot exist in this scope. A direct call is
//     therefore refused before any ledger or backend access.
// Compatibility: the signatures are unchanged except for the optional `permit` field; callers that used these entries
// with their own backend (tests, the synchronous session) now get RUN_START_REFUSED / RECOVERY_REFUSED. That is the
// intended safety change; synthetic tests use src/testing/controller-for-tests.ts and session-for-tests.ts.
import {
  recoverCore,
  recoverCoreAsync,
  runControllerAsync,
  type AsyncRunEnvironment,
  type AsyncTrialVmBackend,
  type CancellationSignal,
  type MonotonicClock,
  type RecoveryReport,
  type RunInput,
  type RunReport,
  type TrialVmBackend,
} from './controller-core.ts';
import { PrivateLedgerStore } from './private-ledger-store.ts';
import { consumePermit } from './run-permit.ts';
import { isRuntimeVerifiedOffline } from './runtime-pin.ts';

export interface ProductionRunEnvironment {
  readonly store: PrivateLedgerStore;
  readonly priorLedgers: readonly PrivateLedgerStore[];
  readonly backend: TrialVmBackend;
  readonly clock: MonotonicClock;
  readonly cancellation: CancellationSignal;
}

const productionGate = (verification: unknown, runtimeProfile: unknown): boolean => isRuntimeVerifiedOffline(verification, runtimeProfile);
const refuseRun = (rule: string): RunReport => Object.freeze({ result: 'RUN_START_REFUSED' as const, rule });
const refuseRecovery = (rule: string) => Object.freeze({ result: 'RECOVERY_REFUSED' as const, rule });

// RETIRED: a synchronous run cannot supervise child processes. Always refused, whatever the environment.
export function startRun(_input: RunInput, _env: ProductionRunEnvironment): RunReport {
  return refuseRun('sync_execution_path_retired');
}

export function startRunAsync(input: RunInput, env: AsyncRunEnvironment & { readonly permit?: unknown }): Promise<RunReport> {
  const permitRule = consumePermit('RUN', env.permit, { runId: input.runId, store: env.store, backend: env.backend, clock: env.clock, cancellation: env.cancellation });
  if (permitRule !== undefined) return Promise.resolve(refuseRun(permitRule));
  if (!(env.store instanceof PrivateLedgerStore) || !env.priorLedgers.every((l) => l instanceof PrivateLedgerStore)) return Promise.resolve(refuseRun('ledger_store_not_private'));
  return runControllerAsync(input, { store: env.store, priorLedgers: env.priorLedgers, backend: env.backend, clock: env.clock, cancellation: env.cancellation }, productionGate);
}

// Recovery deletes VMs and records DELETE_VERIFIED from the backend's answers, so an untrusted backend could forge a
// confirmed cleanup. Production recovery therefore needs a recovery permit too.
export function recoverRunAsync(env: {
  readonly store: PrivateLedgerStore;
  readonly backend: Pick<AsyncTrialVmBackend, 'deleteTrialVm'>;
  readonly permit?: unknown;
}): Promise<RecoveryReport | { readonly result: 'RECOVERY_REFUSED'; readonly rule: string }> {
  const permitRule = consumePermit('RECOVERY', env.permit, { store: env.store, backend: env.backend });
  if (permitRule !== undefined) return Promise.resolve(refuseRecovery(permitRule));
  if (!(env.store instanceof PrivateLedgerStore)) return Promise.resolve(refuseRecovery('ledger_store_not_private'));
  return recoverCoreAsync({ store: env.store, backend: env.backend });
}

export function recoverRun(env: {
  readonly store: PrivateLedgerStore;
  readonly backend: Pick<TrialVmBackend, 'deleteTrialVm'>;
  readonly permit?: unknown;
}): RecoveryReport | { readonly result: 'RECOVERY_REFUSED'; readonly rule: string } {
  const permitRule = consumePermit('RECOVERY', env.permit, { store: env.store, backend: env.backend });
  if (permitRule !== undefined) return refuseRecovery(permitRule);
  if (!(env.store instanceof PrivateLedgerStore)) return refuseRecovery('ledger_store_not_private');
  return recoverCore({ store: env.store, backend: env.backend });
}

export type { AsyncRunEnvironment, AsyncTrialVmBackend, CancellationSignal, MonotonicClock, RecoveryReport, RunInput, RunReport, TargetProbe, TrialSlot, TrialVmBackend } from './controller-core.ts';
export { LedgerInvariantViolation } from './controller-core.ts';
