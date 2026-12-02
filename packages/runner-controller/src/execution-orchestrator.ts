// One-VM smoke execution orchestrator (B2 pre-smoke hardening; code only, never enabled).
// The only path from a human authorization to a Controller run over the real transport. Its order cannot be changed by
// the caller and no step can be skipped:
//    1. snapshot the execution context (HEAD + code digest, code-integrity.ts)
//    2. verify the human authorization (signature, trust anchor, trusted clock, binding); REFUSED -> stop, the private
//       data root is not even opened
//    3. open the private run registry (exclusive lock), re-verify with the consumed nonces (replay)
//    4. execution gate BEFORE_TRANSPORT (policy, runtime pin, registry audit, admission, one-VM cap)
//    5. re-snapshot: HEAD and code must be unchanged (time-of-check / time-of-use)
//    6. register the run in the registry (write-ahead), open its private ledger
//    7. create the transport from the AUTHORIZED decision, build the Lima backend, host preflight (RUN)
//    8. execution gate BEFORE_RUN (now including the passed preflight)
//    9. Controller run over a guarded backend: one-VM cap, and before create / prepare / target the context and the
//       registry lock are re-checked; deletion is always allowed
//   10. observe the smoke (evidence class derived from the transport authority), close the run in the registry
//   11. snapshot after the run and bind (decision, commit, code digest, ledger digest, final state)
// Production (executeOneVmSmoke) is RETIRED (B2 async boundary hardening): it refuses before step 1 with
// SYNC_PATH_RETIRED; a real run may use only executeOneVmSmokeAsync (async-execution-orchestrator.ts). The core with injected capabilities is
// not exported from the package entry point; src/testing/orchestrator-for-tests.ts drives it with test anchors and a
// fake process adapter. Neither path can start a program. An exception after step 6 leaves the registry and ledger locks
// in place (crash semantics): the next session refuses until an operator recovers.
import type { CancellationSignal, MonotonicClock, RunInput, RunReport, TargetProbe, TrialSlot, TrialVmBackend } from './controller-core.ts';
import { startRun } from './controller.ts';
import { sameSnapshot, snapshotExecutionContext, type ExecutionContextSnapshot, type SnapshotResult } from './code-integrity.ts';
import { bindPostRunCore, evaluateExecutionGate, isExecutionDecisionAuthorized, verifyPostRunBinding, type ExecutionDecision, type ExecutionGateInput, type PostRunBinding } from './execution-gate.ts';
import { verifyHumanAuthorization, type ExpectedBinding, type HumanAuthorizationVerification } from './human-authorization.ts';
import { LedgerStoreRefused } from './ledger-store.ts';
import type { HostChecks } from './lima-host-checks.ts';
import { LimaBackend, LimaBackendRefused, type ConfigWriter, type GuestAgent, type LimaTransport } from './lima-backend.ts';
import type { LimaCommandContext } from './lima-command.ts';
import type { ProcessAdapter } from './process-transport.ts';
import type { PrivateLedgerStore } from './private-ledger-store.ts';
import { createRealLimaTransport } from './real-transport-entry.ts';
import { PrivateRunRegistry, type RunHandle } from './run-registry.ts';
import { NO_GUEST_AGENT, OneVmCap, evaluateSmoke, observeSmokeRun, type SmokeEvaluation } from './smoke-one-vm.ts';
import { transportAuthorityOf } from './transport-authority-view.ts';

export interface SmokeRequest {
  readonly runId: string;
  readonly authorizationEnvelope: unknown;
  readonly repositoryRoot: string;
  readonly privateDataRoot: string;
  readonly livePolicy: unknown;
  readonly runnerPolicy: unknown;
  readonly runtimeProfile: unknown;
  readonly reproContract: unknown;
  readonly runtimeVerification: unknown;
  readonly limaContext: LimaCommandContext;
  readonly configDir: string;
  readonly imagePath: string;
  readonly configWriter: ConfigWriter;
  readonly processAdapter: ProcessAdapter;
  readonly clock: MonotonicClock;
  readonly cancellation: CancellationSignal;
  readonly hostChecks?: HostChecks;
}

export interface OrchestratorCapabilities {
  readonly snapshot: (repositoryRoot: string) => SnapshotResult;
  readonly verifyAuthorization: (envelope: unknown, expected: ExpectedBinding, consumedNonces: ReadonlySet<string> | undefined) => HumanAuthorizationVerification;
  readonly openRegistry: (options: { readonly root: string; readonly repositoryRoot: string }) => PrivateRunRegistry;
  readonly gate: (input: ExecutionGateInput) => ExecutionDecision;
  readonly createTransport: (adapter: ProcessAdapter, context: LimaCommandContext, decision: ExecutionDecision) => LimaTransport;
  readonly startRun: (input: RunInput, env: { readonly store: PrivateLedgerStore; readonly priorLedgers: readonly PrivateLedgerStore[]; readonly backend: TrialVmBackend; readonly clock: MonotonicClock; readonly cancellation: CancellationSignal }) => RunReport;
  readonly guest: GuestAgent;
}

export type SmokeStage = 'SYNC_PATH_RETIRED' | 'CONTEXT' | 'AUTHORIZATION' | 'REGISTRY' | 'GATE_BEFORE_TRANSPORT' | 'CONTEXT_CHANGED' | 'RUN_REGISTRATION' | 'TRANSPORT' | 'PREFLIGHT' | 'GATE_BEFORE_RUN';

export type SmokeExecutionReport =
  | { readonly result: 'REFUSED'; readonly stage: SmokeStage; readonly rules: readonly string[] }
  | {
      readonly result: 'RUN_FINISHED';
      readonly run: RunReport;
      readonly closed: { readonly finalState: string; readonly ledgerDigest: string } | { readonly notClosed: string };
      readonly guardRefusals: readonly string[];
      readonly binding: PostRunBinding;
      readonly smoke: SmokeEvaluation;
    };

const refused = (stage: SmokeStage, rules: readonly string[]): SmokeExecutionReport => Object.freeze({ result: 'REFUSED' as const, stage, rules: Object.freeze([...rules]) });
const ruleOf = (e: unknown): string | undefined => (e instanceof LedgerStoreRefused ? e.rule : e instanceof LimaBackendRefused ? e.rule : undefined);

// Wraps the Lima backend: at most one VM (OneVmCap), and before every step that could create or use a VM the
// execution context and the registry lock are re-checked. Deletion is never blocked.
class GuardedBackend implements TrialVmBackend {
  readonly #inner: OneVmCap;
  readonly #recheck: () => string | undefined;
  readonly refusals: string[] = [];
  constructor(inner: TrialVmBackend, recheck: () => string | undefined) {
    this.#inner = new OneVmCap(inner);
    this.#recheck = recheck;
  }
  #blocked(step: string): boolean {
    const rule = this.#recheck();
    if (rule !== undefined) this.refusals.push(`${step}:${rule}`);
    return rule !== undefined;
  }
  createTrialVm(resourceId: string, trial: TrialSlot): 'CREATED' | 'FAILED' {
    return this.#blocked('create') ? 'FAILED' : this.#inner.createTrialVm(resourceId, trial);
  }
  prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#blocked('prepare') ? ('UNIT_PREPARE_FAILED' as const) : this.#inner.prepareTrialUnit(resourceId, trial, probe);
  }
  runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    // Contradictory facts on purpose: the Controller fails closed (TRIAL_FACTS_INVALID) and then deletes.
    return this.#blocked('target') ? { targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' as const } : this.#inner.runTarget(resourceId, trial, probe);
  }
  deleteTrialVm(resourceId: string) {
    return this.#inner.deleteTrialVm(resourceId);
  }
}

// Core (not exported from the package entry). See the module comment for the order.
export function executeOneVmSmokeCore(request: SmokeRequest, caps: OrchestratorCapabilities): SmokeExecutionReport {
  // 1. Context.
  const first = caps.snapshot(request.repositoryRoot);
  if (!first.ok) return refused('CONTEXT', [first.rule]);
  const context: ExecutionContextSnapshot = first.snapshot;
  const expected: ExpectedBinding = Object.freeze({ auditedCommitSha: context.headSha, auditedCodeDigest: context.codeDigest, privateDataRoot: request.privateDataRoot });
  // 2. Authorization, before the private data root is touched (nonce check deferred to step 3).
  const pre = caps.verifyAuthorization(request.authorizationEnvelope, expected, undefined);
  if (pre.status !== 'VERIFIED') return refused('AUTHORIZATION', pre.rules);
  // 3. Registry + replay.
  let registry: PrivateRunRegistry;
  try {
    registry = caps.openRegistry({ root: request.privateDataRoot, repositoryRoot: request.repositoryRoot });
  } catch (e) {
    const rule = ruleOf(e);
    if (rule === undefined) throw e;
    return refused('REGISTRY', [rule]);
  }
  const authorization = caps.verifyAuthorization(request.authorizationEnvelope, expected, registry.consumedNonces());
  if (authorization.status !== 'VERIFIED') {
    registry.close();
    return refused('AUTHORIZATION', authorization.rules);
  }
  const gateInput = (phase: ExecutionGateInput['phase'], limaPreflight: ExecutionGateInput['limaPreflight']): ExecutionGateInput => ({
    phase,
    humanAuthorization: authorization,
    livePolicy: request.livePolicy,
    context,
    limaPreflight,
    runtimeVerification: request.runtimeVerification,
    runtimeProfile: request.runtimeProfile,
    registry,
    runnerPolicy: request.runnerPolicy,
    reproContract: request.reproContract,
    maxVms: 1,
  });
  // 4. Gate before any transport exists.
  const beforeTransport = caps.gate(gateInput('BEFORE_TRANSPORT', undefined));
  if (beforeTransport.decision !== 'AUTHORIZED') {
    registry.close();
    return refused('GATE_BEFORE_TRANSPORT', beforeTransport.rules);
  }
  // 5. Time-of-check / time-of-use.
  const contextUnchanged = (): string | undefined => {
    const now = caps.snapshot(request.repositoryRoot);
    if (!now.ok) return now.rule;
    return sameSnapshot(now.snapshot, context) ? undefined : 'execution_context_changed';
  };
  const changed = contextUnchanged();
  if (changed !== undefined) {
    registry.close();
    return refused('CONTEXT_CHANGED', [changed]);
  }
  // 6. Write-ahead registration of the run.
  const begun = registry.beginRun(request.runId, authorization.payload.nonce);
  if (!begun.ok) {
    registry.close();
    return refused('RUN_REGISTRATION', begun.rules);
  }
  const handle: RunHandle = begun.handle;
  const abandon = (stage: SmokeStage, rules: readonly string[]): SmokeExecutionReport => {
    // Nothing was created (the ledger is empty): the run is closed as NO_LEDGER_RECORDS. If even that is refused (for
    // example the registry lock was taken), the run stays registered and unclosed and the next audit refuses.
    let notClosed: string | undefined;
    try {
      registry.closeRun(handle);
    } catch (e) {
      const rule = ruleOf(e);
      if (rule === undefined) throw e;
      notClosed = `run_not_closed:${rule}`;
    }
    registry.close();
    return refused(stage, notClosed === undefined ? rules : [...rules, notClosed]);
  };
  // 7. Transport, backend, preflight.
  let transport: LimaTransport;
  let backend: LimaBackend;
  try {
    transport = caps.createTransport(request.processAdapter, request.limaContext, beforeTransport);
    backend = new LimaBackend({
      transport,
      context: request.limaContext,
      repositoryRoot: request.repositoryRoot,
      configDir: request.configDir,
      imagePath: request.imagePath,
      configWriter: request.configWriter,
      guest: caps.guest,
      ledger: handle.store,
      clock: request.clock,
      ...(request.hostChecks === undefined ? {} : { hostChecks: request.hostChecks }),
    });
  } catch (e) {
    return abandon('TRANSPORT', [ruleOf(e) ?? (e instanceof Error ? e.message : 'transport_creation_failed')]);
  }
  const preflight = backend.preflight('RUN');
  if (preflight.status !== 'PASS') return abandon('PREFLIGHT', preflight.rules);
  // 8. Gate with the passed preflight.
  const beforeRun = caps.gate(gateInput('BEFORE_RUN', preflight));
  if (beforeRun.decision !== 'AUTHORIZED') return abandon('GATE_BEFORE_RUN', beforeRun.rules);
  const changedAgain = contextUnchanged();
  if (changedAgain !== undefined) return abandon('CONTEXT_CHANGED', [changedAgain]);
  // 9. Controller run (no try/finally: an exception leaves the locks, exactly like a crash).
  const guarded = new GuardedBackend(backend, () => contextUnchanged() ?? (registry.isHeld() ? undefined : 'registry_lock_lost'));
  const run = caps.startRun(
    { runId: request.runId, runnerPolicy: request.runnerPolicy, runtimeProfile: request.runtimeProfile, reproContract: request.reproContract, runtimeVerification: request.runtimeVerification },
    { store: handle.store, priorLedgers: [], backend: guarded, clock: request.clock, cancellation: request.cancellation },
  );
  // 10. Observation (reads the ledger itself), then close the run in the registry.
  const ledgerText = handle.store.read();
  const smoke = evaluateSmoke(observeSmokeRun({ transport, backend, store: handle.store, report: run }));
  let closed: { readonly finalState: string; readonly ledgerDigest: string } | { readonly notClosed: string };
  try {
    closed = registry.closeRun(handle);
  } catch (e) {
    const rule = ruleOf(e);
    if (rule === undefined) throw e;
    // The run stays registered and unclosed: the next audit refuses (run_not_closed / run_needs_recovery).
    closed = { notClosed: rule };
  }
  registry.close();
  // 11. Binding after the run. Measured only for a gated real transport under a production decision.
  const after = caps.snapshot(request.repositoryRoot);
  const facts = { contextAfter: after.ok ? after.snapshot : undefined, report: run, ledgerText };
  const binding =
    transportAuthorityOf(transport) === 'REAL_GATED' && isExecutionDecisionAuthorized(beforeRun)
      ? verifyPostRunBinding(beforeRun, facts)
      : bindPostRunCore({ ...facts, decisionId: beforeRun.decisionId, auditedCommitSha: beforeRun.auditedCommitSha, auditedCodeDigest: beforeRun.auditedCodeDigest }, 'synthetic');
  return Object.freeze({ result: 'RUN_FINISHED' as const, run, closed: Object.freeze(closed), guardRefusals: Object.freeze([...guarded.refusals]), binding, smoke });
}

// Production entry of the SYNCHRONOUS path: RETIRED (B2 async boundary hardening). A synchronous process adapter cannot
// supervise a child (timeout -> TERM -> grace -> KILL -> reap) or react to cancellation, so a real run must never take
// this path. It refuses before reading anything; the asynchronous entry is executeOneVmSmokeAsync
// (async-execution-orchestrator.ts). The synchronous core stays for the synthetic tests and the sync / async comparison.
export function executeOneVmSmoke(_request: SmokeRequest): SmokeExecutionReport {
  return refused('SYNC_PATH_RETIRED', ['sync_execution_path_retired']);
}

// The former production wiring of the synchronous path, kept only to show that even with production capabilities the
// path stays closed (it is not reachable from executeOneVmSmoke and not exported from the package entry).
export function retiredSyncProductionCapabilities(): OrchestratorCapabilities {
  return {
    snapshot: snapshotExecutionContext,
    verifyAuthorization: verifyHumanAuthorization,
    openRegistry: (o) => PrivateRunRegistry.open(o),
    gate: evaluateExecutionGate,
    createTransport: createRealLimaTransport,
    startRun,
    guest: NO_GUEST_AGENT,
  };
}
