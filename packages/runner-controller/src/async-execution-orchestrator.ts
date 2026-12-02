// Asynchronous one-VM smoke orchestrator (B2 async boundary hardening; code only, never enabled).
// The only entry a real run may use. Fixed order; a refusal stops everything after it:
//    1. CONTEXT            HEAD + Execution Integrity Manifest v2 (read only)
//    2. AUTHORIZATION      signed human authorization; the private data root is not touched before it passes
//    3. REGISTRY           exclusive registry lock; the authorization is re-verified with the consumed nonces
//    4. RECOVERY_AUDIT     every earlier run is complete and closed cleaned
//    5. GATE_BEFORE_TRANSPORT  the live policy is read here from the repository (not from the caller)
//    6. CONTEXT_CHANGED    HEAD / manifest re-check; then RUN_REGISTRATION (write-ahead, empty ledger file)
//    7. TRUSTED_ADAPTER    execution capabilities built from the decision (production: internally, never injected)
//    8. PREFLIGHT          async Lima host preflight; GATE_BEFORE_RUN; context re-check
//    9-11. Async Controller over a guarded backend (one-VM cap; context and registry lock re-checked before create /
//          prepare / target; deletion always allowed and never cancelled): VM lifecycle and cleanup
//   12. observation, registry close (final state + ledger digest)
//   13. post-run snapshot, binding, measured-evidence assessment
// The production entry (executeOneVmSmokeAsync) wires only production capabilities; with no trust anchor and no trusted
// clock it stops at AUTHORIZATION, and even past it the gate, the approved-adapter set and the capability factory
// refuse. The core and the test wiring (src/testing/async-orchestrator-for-tests.ts) are not exported from the package
// entry. An exception after RUN_REGISTRATION leaves the locks in place (crash semantics).
import type { CancellationSignal, MonotonicClock, RunInput, RunReport, TargetProbe, TrialSlot, AsyncTrialVmBackend, AsyncRunEnvironment } from './controller-core.ts';
import { startRunAsync } from './controller.ts';
import { readLivePolicy, sameSnapshot, snapshotExecutionContext, type ExecutionContextSnapshot, type SnapshotResult } from './code-integrity.ts';
import { bindPostRunCore, evaluateExecutionGate, isExecutionDecisionAuthorized, verifyPostRunBinding, type ExecutionDecision, type ExecutionGateInput, type PostRunBinding } from './execution-gate.ts';
import { verifyHumanAuthorization, type ExpectedBinding, type HumanAuthorizationVerification } from './human-authorization.ts';
import { LedgerStoreRefused } from './ledger-store.ts';
import { AsyncLimaBackend, LimaBackendRefused, type AsyncCancellation, type ConfigWriter, type GuestAgent } from './lima-backend.ts';
import type { LimaCommandContext } from './lima-command.ts';
import { AsyncRealLimaTransport } from './async-process-transport.ts';
import { assessMeasuredEvidence, type MeasuredEvidenceAssessment } from './measured-evidence.ts';
import { issueProductionRunPermit } from './run-permit.ts';
import { PrivateRunRegistry, type RunHandle } from './run-registry.ts';
import { isRuntimeVerifiedOffline } from './runtime-pin.ts';
import { AsyncOneVmCap, NO_GUEST_AGENT, evaluateSmoke, observeSmokeRun, type SmokeEvaluation } from './smoke-one-vm.ts';
import { capabilityOrigin, isTestOrchestratorCapabilities, productionExecutionCapabilities, type CapabilityOrigin, type CapabilityResult } from './trusted-capabilities.ts';
import { transportAuthorityOf } from './transport-authority-view.ts';

// Data only. No implementation is accepted from the caller.
export interface AsyncSmokeRequest {
  readonly runId: string;
  readonly authorizationEnvelope: unknown;
  readonly repositoryRoot: string;
  readonly privateDataRoot: string;
  readonly runnerPolicy: unknown;
  readonly runtimeProfile: unknown;
  readonly reproContract: unknown;
  readonly runtimeVerification: unknown;
  readonly limaContext: LimaCommandContext;
  readonly configDir: string;
  readonly imagePath: string;
  // Optional: a cancellation can only stop a run.
  readonly cancellation?: AsyncCancellation;
}

export interface AsyncOrchestratorCapabilities {
  readonly snapshot: (repositoryRoot: string) => SnapshotResult;
  readonly livePolicy: (repositoryRoot: string) => unknown;
  readonly verifyAuthorization: (envelope: unknown, expected: ExpectedBinding, consumedNonces: ReadonlySet<string> | undefined) => HumanAuthorizationVerification;
  readonly openRegistry: (options: { readonly root: string; readonly repositoryRoot: string }) => PrivateRunRegistry;
  readonly gate: (input: ExecutionGateInput) => ExecutionDecision;
  readonly runtimeApproved: (verification: unknown, profile: unknown) => boolean;
  readonly executionCapabilities: (decision: ExecutionDecision, context: LimaCommandContext) => CapabilityResult;
  readonly startRun: (input: RunInput, env: AsyncRunEnvironment & { readonly permit?: unknown }) => Promise<RunReport>;
  readonly guest: GuestAgent;
}

export type AsyncSmokeStage =
  | 'CAPABILITIES'
  | 'CONTEXT'
  | 'AUTHORIZATION'
  | 'REGISTRY'
  | 'RECOVERY_AUDIT'
  | 'GATE_BEFORE_TRANSPORT'
  | 'CONTEXT_CHANGED'
  | 'RUN_REGISTRATION'
  | 'TRUSTED_ADAPTER'
  | 'PREFLIGHT'
  | 'GATE_BEFORE_RUN';

export type AsyncSmokeReport =
  | { readonly result: 'REFUSED'; readonly stage: AsyncSmokeStage; readonly rules: readonly string[] }
  | {
      readonly result: 'RUN_FINISHED';
      readonly run: RunReport;
      readonly closed: { readonly finalState: string; readonly ledgerDigest: string } | { readonly notClosed: string };
      readonly guardRefusals: readonly string[];
      readonly binding: PostRunBinding;
      readonly measured: MeasuredEvidenceAssessment;
      readonly smoke: SmokeEvaluation;
    };

const refused = (stage: AsyncSmokeStage, rules: readonly string[]): AsyncSmokeReport => Object.freeze({ result: 'REFUSED' as const, stage, rules: Object.freeze([...rules]) });
const ruleOf = (e: unknown): string | undefined => (e instanceof LedgerStoreRefused ? e.rule : e instanceof LimaBackendRefused ? e.rule : undefined);
const NEVER_CANCELLED: AsyncCancellation = Object.freeze({ isRequested: () => false, requested: new Promise<void>(() => undefined) });

class AsyncGuardedBackend implements AsyncTrialVmBackend {
  readonly #inner: AsyncOneVmCap;
  readonly #recheck: () => string | undefined;
  readonly refusals: string[] = [];
  constructor(inner: AsyncTrialVmBackend, recheck: () => string | undefined) {
    this.#inner = new AsyncOneVmCap(inner);
    this.#recheck = recheck;
  }
  #blocked(step: string): boolean {
    const rule = this.#recheck();
    if (rule !== undefined) this.refusals.push(`${step}:${rule}`);
    return rule !== undefined;
  }
  async createTrialVm(resourceId: string, trial: TrialSlot): Promise<'CREATED' | 'FAILED'> {
    return this.#blocked('create') ? 'FAILED' : this.#inner.createTrialVm(resourceId, trial);
  }
  async prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#blocked('prepare') ? ('UNIT_PREPARE_FAILED' as const) : this.#inner.prepareTrialUnit(resourceId, trial, probe);
  }
  async runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#blocked('target') ? { targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' as const } : this.#inner.runTarget(resourceId, trial, probe);
  }
  deleteTrialVm(resourceId: string) {
    return this.#inner.deleteTrialVm(resourceId);
  }
}

// Core (not exported from the package entry).
export async function executeOneVmSmokeAsyncCore(request: AsyncSmokeRequest, caps: AsyncOrchestratorCapabilities): Promise<AsyncSmokeReport> {
  const origin = orchestratorOrigin(caps);
  if (origin === undefined) return refused('CAPABILITIES', ['orchestrator_capabilities_not_issued']);
  // 1. Context.
  const first = caps.snapshot(request.repositoryRoot);
  if (!first.ok) return refused('CONTEXT', [first.rule]);
  const context: ExecutionContextSnapshot = first.snapshot;
  const expected: ExpectedBinding = Object.freeze({ auditedCommitSha: context.headSha, auditedCodeDigest: context.codeDigest, privateDataRoot: request.privateDataRoot });
  // 2. Authorization (nonce check deferred to step 3).
  const pre = caps.verifyAuthorization(request.authorizationEnvelope, expected, undefined);
  if (pre.status !== 'VERIFIED') return refused('AUTHORIZATION', pre.rules);
  // 3. Registry ownership + replay.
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
  // 4. Recovery audit.
  const problems = registry.audit();
  if (problems.length > 0) {
    registry.close();
    return refused('RECOVERY_AUDIT', [...new Set(problems.map((p) => p.rule))]);
  }
  const livePolicy = caps.livePolicy(request.repositoryRoot);
  const gateInput = (phase: ExecutionGateInput['phase'], limaPreflight: ExecutionGateInput['limaPreflight']): ExecutionGateInput => ({
    phase,
    humanAuthorization: authorization,
    livePolicy,
    context,
    limaPreflight,
    runtimeVerification: request.runtimeVerification,
    runtimeProfile: request.runtimeProfile,
    registry,
    runnerPolicy: request.runnerPolicy,
    reproContract: request.reproContract,
    maxVms: 1,
  });
  // 5. Gate.
  const beforeTransport = caps.gate(gateInput('BEFORE_TRANSPORT', undefined));
  if (beforeTransport.decision !== 'AUTHORIZED') {
    registry.close();
    return refused('GATE_BEFORE_TRANSPORT', beforeTransport.rules);
  }
  // 6. Runtime / code integrity re-check, then write-ahead registration.
  const contextUnchanged = (): string | undefined => {
    const now = caps.snapshot(request.repositoryRoot);
    if (!now.ok) return now.rule;
    return sameSnapshot(now.snapshot, context) ? undefined : 'execution_context_changed';
  };
  const changed = contextUnchanged() ?? (caps.runtimeApproved(request.runtimeVerification, request.runtimeProfile) ? undefined : 'runtime_not_approved');
  if (changed !== undefined) {
    registry.close();
    return refused('CONTEXT_CHANGED', [changed]);
  }
  const begun = registry.beginRun(request.runId, authorization.payload.nonce);
  if (!begun.ok) {
    registry.close();
    return refused('RUN_REGISTRATION', begun.rules);
  }
  const handle: RunHandle = begun.handle;
  // B2 OS binding safety closure: while any command may have left a child (or its group, or its handles) behind, the
  // run is never closed (neither as NO_LEDGER_RECORDS nor as cleaned); it stays registered and the next audit refuses.
  // B2 process ownership closure: the same holds while the configuration writer reports an unresolved file (orphan,
  // replacement, failed cleanup): the run is not closed and the operator reconciles the directory.
  let currentTransport: unknown;
  let currentConfigWriter: ConfigWriter | undefined;
  const ownershipUnconfirmed = () => (currentTransport instanceof AsyncRealLimaTransport ? currentTransport.unconfirmedProcesses + currentTransport.unresolvedOwnerships : 0) > 0;
  const closeBlocker = (): string | undefined => {
    if (ownershipUnconfirmed()) return 'process_ownership_unconfirmed';
    const writer = currentConfigWriter;
    if (writer === undefined || typeof writer.recoveryRequired !== 'function') return undefined;
    try {
      // Anything but an explicit false (including a throw) keeps the run open.
      return writer.recoveryRequired() === false ? undefined : 'config_orphan_unresolved';
    } catch {
      return 'config_orphan_unresolved';
    }
  };
  const abandon = (stage: AsyncSmokeStage, rules: readonly string[]): AsyncSmokeReport => {
    let notClosed: string | undefined;
    try {
      const blocker = closeBlocker();
      if (blocker !== undefined) throw new LedgerStoreRefused(blocker);
      registry.closeRun(handle);
    } catch (e) {
      const rule = ruleOf(e);
      if (rule === undefined) throw e;
      notClosed = `run_not_closed:${rule}`;
    }
    registry.close();
    return refused(stage, notClosed === undefined ? rules : [...rules, notClosed]);
  };
  // 7. Trusted adapter and capabilities (production: built internally from the decision).
  const built = caps.executionCapabilities(beforeTransport, request.limaContext);
  if (!built.ok) return abandon('TRUSTED_ADAPTER', built.rules);
  if (capabilityOrigin(built.capabilities) !== origin) return abandon('TRUSTED_ADAPTER', ['execution_capabilities_origin_mismatch']);
  const exec = built.capabilities;
  currentTransport = exec.transport;
  // B2 durable ownership final safety: a supervising transport writes every ownership fact of this run to the run's
  // durable journal (START_INTENT before every start). If it cannot be attached, nothing is started.
  if (exec.transport instanceof AsyncRealLimaTransport && !exec.transport.attachOwnershipJournal(handle.journal)) return abandon('TRUSTED_ADAPTER', ['ownership_journal_attach_refused']);
  currentConfigWriter = exec.configWriter;
  const cancellation = request.cancellation ?? NEVER_CANCELLED;
  // 8. Backend and preflight.
  let backend: AsyncLimaBackend;
  try {
    backend = new AsyncLimaBackend({
      transport: exec.transport,
      cancellation,
      context: request.limaContext,
      repositoryRoot: request.repositoryRoot,
      configDir: request.configDir,
      imagePath: request.imagePath,
      configWriter: exec.configWriter,
      guest: caps.guest,
      ledger: handle.store,
      clock: exec.clock,
      hostChecks: exec.hostChecks,
    });
  } catch (e) {
    return abandon('TRUSTED_ADAPTER', [ruleOf(e) ?? 'backend_construction_failed']);
  }
  const preflight = await backend.preflight('RUN');
  if (preflight.status !== 'PASS') return abandon('PREFLIGHT', preflight.rules);
  const beforeRun = caps.gate(gateInput('BEFORE_RUN', preflight));
  if (beforeRun.decision !== 'AUTHORIZED') return abandon('GATE_BEFORE_RUN', beforeRun.rules);
  const changedAgain = contextUnchanged();
  if (changedAgain !== undefined) return abandon('CONTEXT_CHANGED', [changedAgain]);
  // 9-11. Async Controller (no try/finally: an exception leaves every lock in place, exactly like a crash).
  const guarded = new AsyncGuardedBackend(backend, () => contextUnchanged() ?? (registry.isHeld() ? undefined : 'registry_lock_lost'));
  // Production: the Controller entry needs a single-use permit bound to exactly these objects (never issued here).
  const runEnv = { store: handle.store, priorLedgers: [], backend: guarded, clock: exec.clock as MonotonicClock, cancellation: cancellation as CancellationSignal };
  let permit: object | undefined;
  if (origin === 'PRODUCTION') {
    permit = issueProductionRunPermit(beforeRun, { runId: request.runId, store: runEnv.store, backend: runEnv.backend, clock: runEnv.clock, cancellation: runEnv.cancellation });
    if (permit === undefined) return abandon('GATE_BEFORE_RUN', ['run_permit_not_issued']);
  }
  const run = await caps.startRun(
    { runId: request.runId, runnerPolicy: request.runnerPolicy, runtimeProfile: request.runtimeProfile, reproContract: request.reproContract, runtimeVerification: request.runtimeVerification },
    permit === undefined ? runEnv : { ...runEnv, permit },
  );
  // 12. Close the run in the registry.
  const ledgerText = handle.store.read();
  const after = caps.snapshot(request.repositoryRoot);
  const facts = { contextAfter: after.ok ? after.snapshot : undefined, report: run, ledgerText };
  // 13. Binding and measured-evidence assessment (before the store is closed: the assessment reads the store itself).
  const binding =
    origin === 'PRODUCTION' && transportAuthorityOf(exec.transport) === 'REAL_GATED' && isExecutionDecisionAuthorized(beforeRun)
      ? verifyPostRunBinding(beforeRun, facts)
      : bindPostRunCore({ ...facts, decisionId: beforeRun.decisionId, auditedCommitSha: beforeRun.auditedCommitSha, auditedCodeDigest: beforeRun.auditedCodeDigest }, 'synthetic');
  const measured = assessMeasuredEvidence({
    authorization,
    decision: beforeRun,
    contextBefore: context,
    contextAfter: facts.contextAfter,
    runtimeVerification: request.runtimeVerification,
    runtimeProfile: request.runtimeProfile,
    productionCapabilities: origin === 'PRODUCTION' && capabilityOrigin(exec) === 'PRODUCTION',
    transport: exec.transport,
    store: handle.store,
    report: run,
    binding,
  });
  const smoke = evaluateSmoke(observeSmokeRun({ transport: exec.transport, backend, store: handle.store, report: run, measured }));
  let closed: { readonly finalState: string; readonly ledgerDigest: string } | { readonly notClosed: string };
  try {
    const blocker = closeBlocker();
    if (blocker !== undefined) throw new LedgerStoreRefused(blocker);
    closed = registry.closeRun(handle);
  } catch (e) {
    const rule = ruleOf(e);
    if (rule === undefined) throw e;
    closed = { notClosed: rule };
  }
  registry.close();
  return Object.freeze({ result: 'RUN_FINISHED' as const, run, closed: Object.freeze(closed), guardRefusals: Object.freeze([...guarded.refusals]), binding, measured, smoke });
}

// Stage 2B WP6-1a: the origin of an orchestrator capability object. PRODUCTION is exactly the module-private frozen
// PRODUCTION_CAPABILITIES below (identity, never a mark: a copy, a Proxy or Object.create of it is not it); TEST is an
// object marked by src/testing/. Execution capability sets (capabilityOrigin) are a different record and never count.
// Declared before the production wiring so that the wiring itself stays free of any test reference.
function orchestratorOrigin(caps: unknown): CapabilityOrigin | undefined {
  if (caps === PRODUCTION_CAPABILITIES) return 'PRODUCTION';
  return isTestOrchestratorCapabilities(caps) ? 'TEST' : undefined;
}

// The production wiring: fixed, internal, frozen, never exported. Nothing here comes from the caller.
const PRODUCTION_CAPABILITIES: AsyncOrchestratorCapabilities = Object.freeze({
  snapshot: snapshotExecutionContext,
  livePolicy: readLivePolicy,
  verifyAuthorization: verifyHumanAuthorization,
  openRegistry: (o: { readonly root: string; readonly repositoryRoot: string }) => PrivateRunRegistry.open(o),
  gate: evaluateExecutionGate,
  runtimeApproved: isRuntimeVerifiedOffline,
  executionCapabilities: productionExecutionCapabilities,
  startRun: startRunAsync,
  guest: NO_GUEST_AGENT,
});

// Production entry (asynchronous). Always REFUSED in this scope (AUTHORIZATION: no trust anchor, no trusted clock).
export function executeOneVmSmokeAsync(request: AsyncSmokeRequest): Promise<AsyncSmokeReport> {
  return executeOneVmSmokeAsyncCore(request, PRODUCTION_CAPABILITIES);
}
