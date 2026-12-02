// Private ledger <-> Controller session procedure (B2 real execution readiness).
// B2 pre-smoke hardening: the smoke execution path (execution-orchestrator.ts) does not use this procedure; it relies
// on the private run registry (run-registry.ts) instead of a caller-supplied list of earlier run directories. This
// session is kept for the existing tests and callers and is not a substitute for the registry audit.
// Start:   open every earlier run's ledger (each must open, i.e. no stale lock, and need no recovery), then open this
//          run's own empty ledger in its own private data directory, then run the Controller.
// End:     when the Controller returned (RUN_ENDED or RUN_START_REFUSED) the stores are closed and the locks released.
// Crash:   when anything throws, nothing is closed: the lock stays, exactly as if the process had died, and the next
//          session refuses until an operator recovers.
// Recover: open the crashed run's ledger; a stale lock is reported (STALE_LOCK_PRESENT) and NEVER broken here; after an
//          operator broke it with the exact token (breakStaleLedgerLock), recovery runs and the store is closed.
// In this scope the private store opens only test temporary directories (PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED is
// false); the production data directory is not decided, created or written.
import { recoverRun, startRun, type CancellationSignal, type MonotonicClock, type RecoveryReport, type RunInput, type RunReport, type TrialVmBackend } from './controller.ts';
import { LedgerStoreRefused } from './ledger-store.ts';
import { openPrivateLedgerStore, type PrivateLedgerStore } from './private-ledger-store.ts';

export interface SessionOptions {
  readonly dataDir: string;
  readonly priorDataDirs: readonly string[];
  readonly repositoryRoot: string;
  readonly backend: TrialVmBackend;
  readonly clock: MonotonicClock;
  readonly cancellation: CancellationSignal;
}

export type SessionReport =
  | { readonly result: 'SESSION_REFUSED'; readonly rule: string }
  | { readonly result: 'SESSION_ENDED'; readonly run: RunReport };

const refusedRule = (error: unknown): string | undefined => (error instanceof LedgerStoreRefused ? error.rule : undefined);

type RunFn = (input: RunInput, env: { store: PrivateLedgerStore; priorLedgers: readonly PrivateLedgerStore[]; backend: TrialVmBackend; clock: MonotonicClock; cancellation: CancellationSignal }) => RunReport;

// Production: the session runs the production Controller entry, which is the RETIRED synchronous entry since the B2
// OS binding safety closure: it always ends SESSION_ENDED with RUN_START_REFUSED (sync_execution_path_retired).
export function runSessionWithPrivateLedger(input: RunInput, options: SessionOptions): SessionReport {
  return runSessionCore(input, options, startRun);
}

// Core (not exported from the package entry): the same procedure with an injected Controller entry (src/testing/).
export function runSessionCore(input: RunInput, options: SessionOptions, run: RunFn): SessionReport {
  const priors: PrivateLedgerStore[] = [];
  const closeAll = (stores: readonly PrivateLedgerStore[]) => {
    for (const s of stores) s.close();
  };
  for (const dir of options.priorDataDirs) {
    try {
      priors.push(openPrivateLedgerStore({ dataDir: dir, repositoryRoot: options.repositoryRoot }));
    } catch (error) {
      closeAll(priors);
      const rule = refusedRule(error);
      if (rule === undefined) throw error;
      return Object.freeze({ result: 'SESSION_REFUSED' as const, rule: rule === 'ledger_locked' ? 'prior_ledger_stale_lock' : `prior_ledger_${rule}` });
    }
  }
  if (options.priorDataDirs.includes(options.dataDir)) {
    closeAll(priors);
    return Object.freeze({ result: 'SESSION_REFUSED' as const, rule: 'run_dir_reused' });
  }
  let store: PrivateLedgerStore;
  try {
    store = openPrivateLedgerStore({ dataDir: options.dataDir, repositoryRoot: options.repositoryRoot });
  } catch (error) {
    closeAll(priors);
    const rule = refusedRule(error);
    if (rule === undefined) throw error;
    return Object.freeze({ result: 'SESSION_REFUSED' as const, rule: `run_ledger_${rule}` });
  }
  // No try/finally: an exception leaves every lock in place (crash semantics).
  const report = run(input, { store, priorLedgers: priors, backend: options.backend, clock: options.clock, cancellation: options.cancellation });
  store.close();
  closeAll(priors);
  return Object.freeze({ result: 'SESSION_ENDED' as const, run: report });
}

export type SessionRecoveryReport =
  | { readonly result: 'STALE_LOCK_PRESENT'; readonly action: 'OPERATOR_MUST_CONFIRM_NO_CONTROLLER_AND_BREAK_LOCK_WITH_TOKEN' }
  | { readonly result: 'RECOVERY_REFUSED'; readonly rule: string }
  | { readonly result: 'RECOVERY_DONE'; readonly recovery: RecoveryReport | { readonly result: 'RECOVERY_REFUSED'; readonly rule: string } };

// Production: recovery needs a recovery permit (run-permit.ts), which cannot be issued in this scope, so a production
// recovery session is RECOVERY_REFUSED after the ledger was opened (and closed again). Test sessions use
// src/testing/session-for-tests.ts.
export function recoverSessionWithPrivateLedger(options: { readonly dataDir: string; readonly repositoryRoot: string; readonly backend: Pick<TrialVmBackend, 'deleteTrialVm'>; readonly permit?: unknown }): SessionRecoveryReport {
  return recoverSessionCore(options, (store) => recoverRun({ store, backend: options.backend, ...(options.permit === undefined ? {} : { permit: options.permit }) }));
}

// Core (not exported from the package entry): the same procedure with an injected recovery entry.
export function recoverSessionCore(
  options: { readonly dataDir: string; readonly repositoryRoot: string },
  recover: (store: PrivateLedgerStore) => RecoveryReport | { readonly result: 'RECOVERY_REFUSED'; readonly rule: string },
): SessionRecoveryReport {
  let store: PrivateLedgerStore;
  try {
    store = openPrivateLedgerStore({ dataDir: options.dataDir, repositoryRoot: options.repositoryRoot });
  } catch (error) {
    const rule = refusedRule(error);
    if (rule === 'ledger_locked') return Object.freeze({ result: 'STALE_LOCK_PRESENT' as const, action: 'OPERATOR_MUST_CONFIRM_NO_CONTROLLER_AND_BREAK_LOCK_WITH_TOKEN' as const });
    if (rule === undefined) throw error;
    return Object.freeze({ result: 'RECOVERY_REFUSED' as const, rule });
  }
  const recovery = recover(store);
  store.close();
  if (recovery.result === 'RECOVERY_REFUSED') return Object.freeze({ result: 'RECOVERY_REFUSED' as const, rule: recovery.rule });
  return Object.freeze({ result: 'RECOVERY_DONE' as const, recovery });
}
