// TEST-ONLY private-ledger session over the test Controller entry (synthetic runtime pin). Not exported from the
// package entry point; production uses runSessionWithPrivateLedger (approved pin only).
import type { RunInput } from '../controller-core.ts';
import type { TrialVmBackend } from '../controller-core.ts';
import { recoverSessionCore, runSessionCore, type SessionOptions, type SessionRecoveryReport, type SessionReport } from '../run-session.ts';
import { recoverRunForTests, startRunForTests } from './controller-for-tests.ts';

export function runSessionForTests(input: RunInput, options: SessionOptions & { readonly syntheticPin: unknown }): SessionReport {
  return runSessionCore(input, options, (i, env) => startRunForTests(i, { ...env, syntheticPin: options.syntheticPin }));
}

// TEST-ONLY recovery session over the test recovery entry (no permit; synthetic backends).
export function recoverSessionForTests(options: { readonly dataDir: string; readonly repositoryRoot: string; readonly backend: Pick<TrialVmBackend, 'deleteTrialVm'> }): SessionRecoveryReport {
  return recoverSessionCore(options, (store) => recoverRunForTests({ store, backend: options.backend }));
}
