// TEST-ONLY Controller entry (B2-P1c). Synthetic archives cannot match the approved pin, so tests need a gate for a
// synthetic pin and in-memory / test-tempdir ledgers. This module is not exported from the package entry point and
// no production module imports it (checked statically by test/boundary.test.ts). A verification it accepts is
// still UNTRUSTED_PIN and never passes the production gate.
import { recoverCore, recoverCoreAsync, runController, runControllerAsync, type AsyncRunEnvironment, type AsyncTrialVmBackend, type RunEnvironment, type RunInput, type RunReport, type TrialVmBackend } from '../controller-core.ts';
import type { LedgerStore } from '../ledger-store.ts';
import { NODE_RUNTIME_PIN, issuedVerificationMatchesPinForTests } from '../runtime-pin.ts';

export interface TestRunEnvironment extends RunEnvironment {
  // The pin the verification must have been issued for. Omitted = the approved pin.
  readonly syntheticPin?: unknown;
}

export function startRunForTests(input: RunInput, env: TestRunEnvironment): RunReport {
  const pin = 'syntheticPin' in env ? env.syntheticPin : NODE_RUNTIME_PIN;
  return runController(input, env, (verification, profile) => issuedVerificationMatchesPinForTests(verification, profile, pin));
}

export function recoverRunForTests(env: { readonly store: LedgerStore; readonly backend: Pick<TrialVmBackend, 'deleteTrialVm'> }) {
  return recoverCore(env);
}

// Asynchronous test entry over the same Controller logic (B2 async boundary hardening).
export function startRunAsyncForTests(input: RunInput, env: TestAsyncRunEnvironment): Promise<RunReport> {
  const pin = 'syntheticPin' in env ? env.syntheticPin : NODE_RUNTIME_PIN;
  return runControllerAsync(input, env, (verification, profile) => issuedVerificationMatchesPinForTests(verification, profile, pin));
}

export interface TestAsyncRunEnvironment extends AsyncRunEnvironment {
  readonly syntheticPin?: unknown;
}

export function recoverRunAsyncForTests(env: { readonly store: LedgerStore; readonly backend: Pick<AsyncTrialVmBackend, 'deleteTrialVm'> }) {
  return recoverCoreAsync(env);
}
