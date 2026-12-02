// HD-0031 WP-C C5 + C6 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): the one entry of a Reference Probe run.
// Fixed order; a refusal stops everything after it:
//    1. CAPABILITIES       PRODUCTION (the module-private wiring) or TEST (issued through src/testing/ only); never mixed
//       PRODUCTION_PRECONDITION  (HD-0032) PRODUCTION only: every production switch, the trust anchor and the run timer,
//                          decided before any registry, ledger, staging, file read or integrity observation
//    2. EXECUTION_BINDING  the Execution Binding recomputed from its inputs (probeRunId != draftRunId)
//    3. ADMISSION          the probe's own one-trial Admission (the 48-trial contract only validated)
//    4. REGISTRY           exclusive registry lock (test roots only in this scope)
//    5. RECOVERY_AUDIT     every earlier run closed cleaned; then the staging root has no residue (STAGING_AUDIT)
//    6. GATE               Authorization v2 with the registry's ledger view and a fresh issued observation of the bytes
//    7. RUN_REGISTRATION   durable consumption: registry.beginRun(probeRunId, nonce, clock reading) in one line
//    8. PERMIT             re-verification right before the permit, then the single-use permit (reference-probe-gate.ts)
//    9. STAGING / TRANSPORT / SCOPE / GUEST   the permit's chain, each part bound once to the permit (TEST parts for a TEST
//                          permit, PRODUCTION parts for a PRODUCTION permit); the guest stages through the staging writer
//   10. BACKEND / PREFLIGHT the Lima backend behind the probe slot guard (ProbeSlotGuardBackend below)
//   11. CONTROLLER         the probe Controller entry consumes the permit and runs exactly the one slot
//   12. CLEANUP            staging removal confirmed, the run closed in the registry (never while an ownership is
//                          unconfirmed or the staging removal is unconfirmed)
// Production (executeReferenceProbe) is always REFUSED in this scope: the production gate refuses
// (REFERENCE_PROBE_OPERATION_ENABLED false, no trust anchor), no production permit, transport, scope or guest can exist
// (REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED false, no approved adapter), and the production staging root is refused
// (PRODUCTION_STAGING_WRITE_AUTHORIZED false). An exception after RUN_REGISTRATION leaves every lock in place (crash
// semantics): the next audit refuses, the consumed nonce is never reusable, a recovery needs the operator.
//
// The probe slot guard (the "probe backend" of HD-0031-A1 section 5) checks before the VM is created, before the unit is
// prepared and before the target runs (that is, before any transfer of that step) that the Controller's slot is exactly
// trial index 0 / R1 / ctl-plain / trial 1, that the resource id is the permit's executionResourceId, that the Execution
// Identity of the permit equals the Execution Binding's and that probeRunId != draftRunId; a mismatch is refused before
// the step (no VM, no transfer). At most one VM is ever created; deletion is always allowed.
//
// HD-0032 C6 final hardening:
//   Execution Fence   one per run (ExecutionFence, async-process-transport.ts), attached to the transport before its first
//                     command and given to the slot guard. Sealed by the hard deadline or, in the transport, as soon as a
//                     process ownership is unconfirmed. Sealed = no new VM step (guard), no new Lima or transfer command
//                     (transport), no staging write or cleanup, no close of the run. Never reopened.
//   Ownership hold    with an unconfirmed ownership the staging is kept (sealed, not removed), the run is not closed and the
//                     registry lock is not released: the registry keeps the open run and the ownership journal durably,
//                     and only the operator recovery (breakStaleRegistryLock, openRunForRecovery, recoverRunAsync,
//                     recordRecovery) resolves it.
//   Watchdog          from the run registration on the capabilities' ExecutionTimer: soft = start + the Runner Policy
//                     run budget (admission.probe.runBudgetMs) requests the run cancellation (ProbeRunCancellation) and the
//                     run ends through the normal Controller cancellation and cleanup; hard = soft + the policy's final
//                     cleanup allowance seals the fence, seals the staging, consumes the permit if the Controller has not,
//                     and returns TIMED_OUT at once without any further operation. TIMED_OUT never means that a process
//                     stopped: the process state is UNKNOWN and recovery is OPERATOR_REQUIRED. A promise that settles
//                     after the hard deadline changes nothing (its result is ignored; the fence stays sealed).
//
// HD-0033 WP-D HA-1 (P1 / P2 final safety closure):
//   P1  the hard deadline also seals the run ledger store for writes (PrivateLedgerStore.sealWrites: read allowed, lock
//       kept) and closes the run ownership journal, in the same synchronous step after the fence and the staging writer
//       and before the cancellation and the permit. A Controller or supervisor still running afterwards can write
//       nothing to either; the operator recovery reads the state of the hard deadline. In-process only: it is not a
//       cross-process exclusion, and the recovery still needs the old Runner and its processes confirmed ended.
//   P2  the transport and the guard must hold exactly the watchdog's fence instance (executionFenceIs, fenceIs) before
//       the backend, the preflight and the Controller; a REAL_GATED_PROBE transport without an attached fence is refused
//       by the backend rule and at command acceptance (async-process-transport.ts).
import { runProbeControllerAsync, type AsyncRunEnvironment, type AsyncTrialVmBackend, type CancellationSignal, type MonotonicClock, type RunInput, type RunReport, type TargetProbe, type TrialSlot } from './controller-core.ts';
import { PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, PrivateLedgerStore } from './private-ledger-store.ts';
import { isRuntimeVerifiedOffline } from './runtime-pin.ts';
import { canonicalJson } from './canonical-digest.ts';
import { AsyncRealLimaTransport, ExecutionFence } from './async-process-transport.ts';
import type { AsyncProcessAdapter, ExecutionTimer, TimerWait } from './async-process-supervisor.ts';
import { AsyncLimaBackend, LimaBackendRefused, type AsyncCancellation, type ConfigWriter } from './lima-backend.ts';
import type { HostChecks } from './lima-host-checks.ts';
import type { LimaCommandContext } from './lima-command.ts';
import { LedgerStoreRefused } from './ledger-store.ts';
import { REFERENCE_PROBE_TRIAL_SLOT, decideReferenceProbeAdmission, isAdmittedReferenceProbe } from './reference-probe-admission.ts';
import { bindReferenceProbeExecution, type BoundReferenceProbeExecution, type ReferenceProbeExecutionBindingInput } from './reference-probe-execution-binding.ts';
import {
  evaluateReferenceProbeGate,
  issueReferenceProbeRunPermit,
  productionReferenceProbeGateCapabilities,
  referenceProbeProductionGateRules,
  type ReferenceProbeGateCapabilities,
} from './reference-probe-gate.ts';
// HD-0036-B1: the one shared Preflight (the same function as the execution harness's), for the production path only.
import { evaluateReferenceProbePreflight } from './reference-probe-production-preflight.ts';
import { createReferenceProbeGuest, type CreateReferenceProbeGuestResult, type ReferenceProbeGuestMaterial, type ReferenceProbeGuestOutcome, type ReferenceProbeStagingWriter as GuestStagingWriter } from './reference-probe-guest.ts';
import type { SteppedGuestImplementation, SteppedGuestAgent } from './stepped-guest-agent.ts';
import type { TransferScopeInput } from './transfer-scope.ts';
import { observeReferenceProbeIntegrity } from './reference-probe-integrity-observation.ts';
import {
  REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED,
  bindReferenceProbePermit,
  consumeReferenceProbeRunPermit,
  referenceProbePermitBoundTo,
  referenceProbePermitFacts,
  type ReferenceProbePermitOrigin,
} from './reference-probe-permit.ts';
import { PRODUCTION_STAGING_WRITE_AUTHORIZED, auditReferenceProbeStaging, ReferenceProbeStagingRefused, ReferenceProbeStagingWriter } from './reference-probe-staging-writer.ts';
import { PrivateRunRegistry, type RunHandle } from './run-registry.ts';
import { issueProductionSteppedGuest } from './stepped-guest-agent.ts';
import { issueProductionTransferScope } from './transfer-scope.ts';

export type ReferenceProbeStage =
  | 'CAPABILITIES' | 'EXECUTION_BINDING' | 'ADMISSION' | 'REGISTRY' | 'RECOVERY_AUDIT' | 'STAGING_AUDIT' | 'GATE' | 'RUN_REGISTRATION' | 'PERMIT'
  | 'STAGING' | 'TRANSPORT' | 'SCOPE' | 'GUEST' | 'BACKEND' | 'PREFLIGHT' | 'CONTEXT_CHANGED' | 'PRODUCTION_PRECONDITION' | 'DEADLINE' | 'EXECUTION_FENCE'
  // HD-0036-B1: the shared Preflight of the production path (after PRODUCTION_PRECONDITION, before everything else).
  | 'PRODUCTION_PREFLIGHT';

export interface ReferenceProbeRunRequest {
  readonly envelopeBytes: Uint8Array;
  readonly executionInput: ReferenceProbeExecutionBindingInput;
  readonly runnerPolicy: unknown;
  readonly runtimeProfile: unknown;
  readonly reproContract: unknown;
  readonly runtimeVerification: unknown;
  readonly repositoryRoot: string;
  readonly privateDataRoot: string;
  // The staging writer's own private root (never the registry's).
  readonly stagingRoot: string;
  // The runtime archive bytes (production: the pinned archive; read by the caller from its acquired asset).
  readonly runtimeArchive: Uint8Array | undefined;
  readonly material: Omit<ReferenceProbeGuestMaterial, 'runtimeArchive'>;
  readonly limaContext: LimaCommandContext;
  readonly configDir: string;
  readonly imagePath: string;
}

export interface ReferenceProbeOrchestratorCapabilities {
  readonly gate: ReferenceProbeGateCapabilities;
  readonly openRegistry: (o: { readonly root: string; readonly repositoryRoot: string }) => PrivateRunRegistry;
  // An issued host clock reading, or undefined (no trusted clock).
  readonly readClock: () => unknown;
  readonly monotonicClock: MonotonicClock;
  readonly cancellation: AsyncCancellation;
  // HD-0032: the run watchdog's timer (TEST: the VirtualWorld). PRODUCTION: none in this scope (refused before anything).
  readonly timer: ExecutionTimer | undefined;
  readonly transport: (permit: object, context: LimaCommandContext) => AsyncRealLimaTransport;
  // The permit's chain parts. PRODUCTION: the production issuers (refused in this scope). TEST: the existing TEST issuers
  // and the synthetic-archive guest, supplied by src/testing/ only; the core never names a TEST issuer.
  readonly issueScope: (input: TransferScopeInput, permit: object) => { readonly ok: true; readonly scope: object } | { readonly ok: false; readonly rule: string };
  readonly createGuest: (execution: BoundReferenceProbeExecution, material: ReferenceProbeGuestMaterial, staging: GuestStagingWriter) => CreateReferenceProbeGuestResult;
  readonly issueGuest: (scope: object, impl: SteppedGuestImplementation, permit: object) => { readonly ok: true; readonly guest: SteppedGuestAgent } | { readonly ok: false; readonly rule: string };
  readonly configWriter: ConfigWriter | undefined;
  readonly hostChecks: HostChecks | undefined;
  readonly startRun: (input: RunInput, env: AsyncRunEnvironment & { readonly permit: object; readonly admission: object }) => Promise<RunReport>;
  // A named point of the fixed order (the tests use it to simulate a crash there). Production: nothing.
  readonly checkpoint: (point: string) => void;
  // HD-0036-B1: the facts port of the shared Preflight on the production path. PRODUCTION: none in this scope (refused);
  // TEST: not used (the TEST path has no production preflight).
  readonly preflightFacts?: unknown;
}

export type ReferenceProbeRunReport =
  | { readonly result: 'REFUSED'; readonly stage: ReferenceProbeStage; readonly rules: readonly string[] }
  | {
      readonly result: 'RUN_FINISHED';
      readonly origin: ReferenceProbePermitOrigin;
      readonly run: RunReport;
      readonly closed: { readonly finalState: string; readonly ledgerDigest: string } | { readonly notClosed: string };
      readonly staging: 'REMOVED' | 'UNCONFIRMED' | 'RETAINED_OWNERSHIP_UNCONFIRMED';
      readonly guard: readonly string[];
      readonly guest: ReferenceProbeGuestOutcome;
      // HD-0032: the fence's reason when it was sealed (process_ownership_unconfirmed), and whether the operator must recover.
      readonly fence: string | undefined;
      readonly cancellation: readonly string[];
      readonly recovery: 'NONE' | 'OPERATOR_REQUIRED';
      readonly executionPermission: 'NOT_GRANTED';
      readonly evidence: 'NONE';
    }
  | {
      // HD-0032: the hard deadline passed. Nothing was closed, removed or released; no process is known to have stopped.
      readonly result: 'TIMED_OUT';
      readonly origin: ReferenceProbePermitOrigin;
      readonly stage: 'PREFLIGHT' | 'CONTROLLER';
      readonly fence: 'SEALED';
      readonly permit: 'CONSUMED_BY_FENCE' | 'ALREADY_CONSUMED';
      readonly processState: 'UNKNOWN';
      readonly ownership: 'UNCONFIRMED';
      readonly registry: 'RUN_OPEN_LOCK_HELD';
      readonly staging: 'RETAINED';
      readonly recovery: 'OPERATOR_REQUIRED';
      readonly executionPermission: 'NOT_GRANTED';
      readonly evidence: 'NONE';
    };

// HD-0032: the run's controllable cancellation capability. request() is the only way to request it (the soft deadline,
// the hard deadline, or the caller's own cancellation); it is idempotent and keeps every reason in order.
class ProbeRunCancellation implements AsyncCancellation {
  #requested = false;
  #resolve: () => void = () => undefined;
  readonly #external: { isRequested(): boolean } | undefined;
  readonly requested: Promise<void>;
  readonly reasons: string[] = [];
  // `external` is the caller's own cancellation (read through isRequested, and its promise when it has one).
  constructor(external?: { isRequested(): boolean; readonly requested?: Promise<void> }) {
    this.requested = new Promise<void>((r) => { this.#resolve = r; });
    this.#external = external;
    const p = external?.requested;
    if (p !== undefined && typeof (p as Promise<void>).then === 'function') void p.then(() => this.request('caller_cancelled'));
  }
  request(reason: string): void {
    if (!this.reasons.includes(reason)) this.reasons.push(reason);
    if (this.#requested) return;
    this.#requested = true;
    this.#resolve();
  }
  isRequested(): boolean {
    if (!this.#requested && this.#external?.isRequested() === true) this.request('caller_cancelled');
    return this.#requested;
  }
}
const isSafePositive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;

const refused = (stage: ReferenceProbeStage, rules: readonly string[]): ReferenceProbeRunReport => Object.freeze({ result: 'REFUSED' as const, stage, rules: Object.freeze([...new Set(rules)]) });
const ruleOf = (e: unknown): string | undefined =>
  e instanceof LedgerStoreRefused || e instanceof LimaBackendRefused || e instanceof ReferenceProbeStagingRefused ? e.rule : e instanceof Error && e.message === 'real_transport_not_authorized' ? e.message : undefined;

// The probe slot guard ("probe backend"): checks every step before it reaches the Lima backend.
export class ProbeSlotGuardBackend implements AsyncTrialVmBackend {
  #inner: AsyncTrialVmBackend | undefined;
  #created = 0;
  readonly #expected: { readonly resourceId: string; readonly identity: string; readonly draftRunId: string; readonly probeRunId: string };
  readonly #permit: () => unknown;
  readonly #recheck: () => string | undefined;
  readonly #step: (point: string) => void;
  readonly #fence: ExecutionFence | undefined;
  readonly refusals: string[] = [];
  constructor(expected: { readonly resourceId: string; readonly identity: string; readonly draftRunId: string; readonly probeRunId: string }, permit: () => unknown, recheck: () => string | undefined,
    step: (point: string) => void = () => undefined, fence?: ExecutionFence) {
    this.#expected = Object.freeze({ ...expected });
    this.#permit = permit;
    this.#recheck = recheck;
    this.#step = step;
    this.#fence = fence;
  }
  // Once: the backend is built after the permit (which binds this guard object).
  attach(inner: AsyncTrialVmBackend): boolean {
    if (this.#inner !== undefined) return false;
    this.#inner = inner;
    return true;
  }
  #blocked(step: string, resourceId: string, trial: TrialSlot | undefined): boolean {
    const facts = referenceProbePermitFacts(this.#permit());
    const e = this.#expected;
    const rule = this.#fence?.sealed === true ? 'execution_fence_sealed'
      : this.#inner === undefined ? 'backend_not_attached'
      : resourceId !== e.resourceId ? 'resource_not_probe_execution'
      : trial !== undefined && canonicalJson({ ...trial }) !== canonicalJson({ ...REFERENCE_PROBE_TRIAL_SLOT }) ? 'slot_not_probe_slot'
      : e.probeRunId === e.draftRunId ? 'probe_run_id_equals_draft_run_id'
      : facts === undefined || canonicalJson(facts.executionIdentity) !== e.identity || facts.executionIdentity.executionResourceId !== e.resourceId ? 'identity_not_permit_identity'
      : this.#recheck();
    if (rule !== undefined) this.refusals.push(`${step}:${rule}`);
    else this.#step(`guard_${step}`);
    return rule !== undefined;
  }
  async createTrialVm(resourceId: string, trial: TrialSlot): Promise<'CREATED' | 'FAILED'> {
    if (this.#blocked('create', resourceId, trial)) return 'FAILED';
    if (this.#created >= 1) { this.refusals.push('create:second_vm_refused'); return 'FAILED'; }
    this.#created += 1;
    return this.#inner!.createTrialVm(resourceId, trial);
  }
  async prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#blocked('prepare', resourceId, trial) ? ('UNIT_PREPARE_FAILED' as const) : this.#inner!.prepareTrialUnit(resourceId, trial, probe);
  }
  async runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe) {
    return this.#blocked('target', resourceId, trial) ? { targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' as const } : this.#inner!.runTarget(resourceId, trial, probe);
  }
  // Deletion is allowed until the fence is sealed; after that no new delete command starts and the deletion stays
  // UNCONFIRMED (operator recovery).
  async deleteTrialVm(resourceId: string): Promise<'DELETED' | 'UNCONFIRMED'> {
    if (this.#fence?.sealed === true) { this.refusals.push('delete:execution_fence_sealed'); return 'UNCONFIRMED'; }
    return this.#inner === undefined ? 'UNCONFIRMED' : this.#inner.deleteTrialVm(resourceId);
  }
  get createdVms(): number {
    return this.#created;
  }
  // HD-0033 (WP-D HA-1 P2): true only when this guard checks exactly this fence instance.
  fenceIs(fence: unknown): boolean {
    return this.#fence !== undefined && ExecutionFence.isFence(fence) && this.#fence === fence;
  }
}

// The production Controller entry of one Reference Probe run (not exported from the package entry). It needs a
// PRODUCTION Reference Probe run permit (issued only by reference-probe-gate.ts after the durable nonce consumption; never
// in this scope) bound to exactly these run objects with its whole chain (scope, transport, guest) bound, and the issued
// one-trial Admission the permit names; the runtime gate is the production one (isRuntimeVerifiedOffline) and the stores
// are private. The Controller then runs exactly the one probe slot (trial index 0) and records only it.
export function startProbeRunAsync(input: RunInput, env: AsyncRunEnvironment & { readonly permit?: unknown; readonly admission?: unknown }): Promise<RunReport> {
  const refuse = (rule: string): Promise<RunReport> => Promise.resolve(Object.freeze({ result: 'RUN_START_REFUSED' as const, rule }));
  const facts = referenceProbePermitFacts(env.permit);
  const admission = env.admission;
  if (facts === undefined || facts.origin !== 'PRODUCTION') return refuse('probe_run_permit_required');
  if (!isAdmittedReferenceProbe(admission) || admission.probeAdmissionDigest !== facts.probeAdmissionDigest || admission.executionBindingDigest !== facts.executionBindingDigest)
    return refuse('probe_admission_not_for_permit');
  const rule = consumeReferenceProbeRunPermit(env.permit, 'PRODUCTION', { runId: input.runId, store: env.store, backend: env.backend, clock: env.clock, cancellation: env.cancellation });
  if (rule !== undefined) return refuse(rule);
  if (!(env.store instanceof PrivateLedgerStore) || !env.priorLedgers.every((l) => l instanceof PrivateLedgerStore)) return refuse('ledger_store_not_private');
  return runProbeControllerAsync(input, { store: env.store, priorLedgers: env.priorLedgers, backend: env.backend, clock: env.clock, cancellation: env.cancellation },
    (verification, profile) => isRuntimeVerifiedOffline(verification, profile), { admission: admission.result, slots: [REFERENCE_PROBE_TRIAL_SLOT] });
}

const TEST_CAPS = new WeakSet<object>();
// TEST ONLY (src/testing/reference-probe-orchestrator-for-tests.ts; checked statically).
export function issueTestReferenceProbeOrchestratorCapabilities(c: ReferenceProbeOrchestratorCapabilities): ReferenceProbeOrchestratorCapabilities {
  const caps = Object.freeze({ ...c });
  TEST_CAPS.add(caps);
  return caps;
}

const NEVER_CANCELLED: AsyncCancellation = Object.freeze({ isRequested: () => false, requested: new Promise<void>(() => undefined) });
const NO_APPROVED_ADAPTER = Object.freeze({}) as unknown as AsyncProcessAdapter;
const PRODUCTION_CAPABILITIES: ReferenceProbeOrchestratorCapabilities = Object.freeze({
  gate: productionReferenceProbeGateCapabilities(),
  openRegistry: (o: { readonly root: string; readonly repositoryRoot: string }) => PrivateRunRegistry.open(o),
  readClock: () => undefined,
  monotonicClock: Object.freeze({ now: () => -1 }),
  cancellation: NEVER_CANCELLED,
  timer: undefined,
  transport: (permit: object, context: LimaCommandContext) => AsyncRealLimaTransport.fromReferenceProbePermit(NO_APPROVED_ADAPTER, context, permit),
  issueScope: (input: TransferScopeInput, permit: object) => issueProductionTransferScope(input, permit),
  createGuest: (execution: BoundReferenceProbeExecution, material: ReferenceProbeGuestMaterial, staging: GuestStagingWriter) => createReferenceProbeGuest(execution, material, staging),
  issueGuest: (scope: object, impl: SteppedGuestImplementation, permit: object) => issueProductionSteppedGuest(scope, impl, permit),
  configWriter: undefined,
  hostChecks: undefined,
  startRun: (input: RunInput, env: AsyncRunEnvironment & { readonly permit: object; readonly admission: object }) => startProbeRunAsync(input, env),
  checkpoint: () => undefined,
  // HD-0036-B1: no production facts port is bound (the shared Preflight refuses).
  preflightFacts: undefined,
});
function originOf(caps: unknown): ReferenceProbePermitOrigin | undefined {
  if (caps === PRODUCTION_CAPABILITIES) return 'PRODUCTION';
  return typeof caps === 'object' && caps !== null && TEST_CAPS.has(caps) ? 'TEST' : undefined;
}

// HD-0032: the production switches, the trust anchor and the run timer, decided from constants and the capabilities only.
function productionPreconditionRules(caps: ReferenceProbeOrchestratorCapabilities): readonly string[] {
  return Object.freeze([
    ...referenceProbeProductionGateRules(),
    ...(REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED ? [] : ['probe_transport_authority_not_enabled']),
    ...(PRODUCTION_STAGING_WRITE_AUTHORIZED ? [] : ['production_staging_write_not_authorized']),
    ...(PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED ? [] : ['production_private_ledger_write_not_authorized']),
    ...(caps.timer === undefined ? ['run_timer_absent'] : []),
  ]);
}

// HD-0034 (WP-D Unified Readiness): the production precondition of the production wiring, as data only, for the
// readiness harness's Automated Preflight. The same rules executeReferenceProbe refuses on; reading them grants and
// starts nothing (no registry, ledger, staging, file, clock or observation).
export function referenceProbeProductionPreconditionRules(): readonly string[] {
  return productionPreconditionRules(PRODUCTION_CAPABILITIES);
}

const HARD_DEADLINE = Symbol('hard-deadline');

export async function runReferenceProbeCore(request: ReferenceProbeRunRequest, caps: ReferenceProbeOrchestratorCapabilities): Promise<ReferenceProbeRunReport> {
  // 1. Capabilities; PRODUCTION preconditions before anything else (no registry, ledger, staging, file or observation).
  const origin = originOf(caps);
  if (origin === undefined) return refused('CAPABILITIES', ['orchestrator_capabilities_not_issued']);
  if (origin === 'PRODUCTION') {
    const rules = productionPreconditionRules(caps);
    if (rules.length > 0) return refused('PRODUCTION_PRECONDITION', rules);
    // HD-0036-B1: the shared Preflight, after the unchanged precondition and before any registry, ledger, staging, file,
    // clock or observation. The production evidence root is not part of a run request: absent here, the Preflight refuses.
    const preflight = evaluateReferenceProbePreflight('PRODUCTION', request, undefined, caps.preflightFacts);
    if (!preflight.ok) return refused('PRODUCTION_PREFLIGHT', preflight.rules);
  }
  const timer = caps.timer;
  if (timer === undefined || typeof timer.now !== 'function' || typeof timer.until !== 'function') return refused('DEADLINE', ['run_timer_absent']);
  // 2. Execution Binding.
  const execution = bindReferenceProbeExecution(request.executionInput);
  if (!execution.ok) return refused('EXECUTION_BINDING', execution.rules);
  const identity = execution.record.execution;
  // 3. Admission, and the two deadline spans (the run budget and, apart from it, the cleanup allowance).
  const admission = decideReferenceProbeAdmission({ runnerPolicy: request.runnerPolicy, runtimeProfile: request.runtimeProfile, reproContract: request.reproContract, execution,
    plan: request.executionInput.plan, planDigest: request.executionInput.planDigest });
  if (!isAdmittedReferenceProbe(admission)) return refused('ADMISSION', 'rules' in admission && admission.rules.length > 0 ? admission.rules : ['probe_not_admitted']);
  const runBudgetMs = admission.probe.runBudgetMs;
  const cleanupAllowanceMs = admission.result.admitted?.policy.allowances.finalCleanupAllowanceMs;
  if (!isSafePositive(runBudgetMs) || !isSafePositive(cleanupAllowanceMs)) return refused('DEADLINE', ['deadline_not_computable']);
  // 4. Registry.
  let registry: PrivateRunRegistry;
  try {
    registry = caps.openRegistry({ root: request.privateDataRoot, repositoryRoot: request.repositoryRoot });
  } catch (e) {
    const rule = ruleOf(e);
    if (rule === undefined) throw e;
    return refused('REGISTRY', [rule]);
  }
  // 5. Recovery and staging audits (the staging root bound to the capabilities' origin).
  const problems = registry.audit();
  if (problems.length > 0) { registry.close(); return refused('RECOVERY_AUDIT', problems.map((p) => p.rule)); }
  try {
    const residue = auditReferenceProbeStaging(request.stagingRoot, origin);
    if (residue.length > 0) { registry.close(); return refused('STAGING_AUDIT', ['staging_residue_present']); }
  } catch (e) {
    registry.close();
    const rule = ruleOf(e);
    if (rule === undefined) throw e;
    return refused('STAGING_AUDIT', [rule]);
  }
  // 6. Gate.
  const gateInput = { envelopeBytes: request.envelopeBytes, executionInput: request.executionInput, admission, repositoryRoot: request.repositoryRoot, runtimeArchive: request.runtimeArchive, registry };
  const first = caps.readClock();
  const decision = evaluateReferenceProbeGate({ ...gateInput, clock: first }, caps.gate);
  if (decision.status !== 'AUTHORIZED') { registry.close(); return refused('GATE', decision.rules); }
  if (decision.origin !== origin) { registry.close(); return refused('GATE', ['gate_origin_mismatch']); }
  // 7. Durable consumption of the nonce, the probe run id and the clock (one registry line); the watchdog starts here.
  const begun = registry.beginRun(identity.probeRunId, decision.nonce, first as never);
  if (!begun.ok) { registry.close(); return refused('RUN_REGISTRATION', begun.rules); }
  const handle: RunHandle = begun.handle;
  const fence = new ExecutionFence();
  const runCancellation = new ProbeRunCancellation(caps.cancellation ?? NEVER_CANCELLED);
  runCancellation.isRequested();
  const startMs = timer.now();
  const softAt = startMs + runBudgetMs;
  const hardAt = softAt + cleanupAllowanceMs;
  let soft: TimerWait | undefined;
  let hard: TimerWait | undefined;
  let hardReached = false;
  let resolveHard: (v: typeof HARD_DEADLINE) => void = () => undefined;
  const hardSignal = new Promise<typeof HARD_DEADLINE>((r) => { resolveHard = r; });
  let transport: AsyncRealLimaTransport | undefined;
  let staging: ReferenceProbeStagingWriter | undefined;
  let permitRef: object | undefined;
  let objectsRef: Readonly<Record<string, unknown>> | undefined;
  let permitConsumedByFence = false;
  const disposeTimers = () => { soft?.dispose(); hard?.dispose(); };
  const ownershipUnconfirmed = () => transport !== undefined && transport.unconfirmedProcesses + transport.unresolvedOwnerships > 0;
  // An unconfirmed ownership: nothing more is started, removed, closed or released (operator recovery).
  const hold = () => { fence.seal('process_ownership_unconfirmed'); staging?.seal(); disposeTimers(); };
  const abandon = (stage: ReferenceProbeStage, rules: readonly string[]): ReferenceProbeRunReport => {
    disposeTimers();
    if (ownershipUnconfirmed() || fence.sealed) {
      hold();
      return refused(stage, [...rules, 'run_not_closed:process_ownership_unconfirmed', 'staging_retained', 'registry_lock_held']);
    }
    fence.seal(`abandoned:${stage}`);
    const extra: string[] = [];
    const removed = staging === undefined ? 'REMOVED' : staging.cleanup();
    try {
      if (removed !== 'REMOVED') throw new LedgerStoreRefused('staging_removal_unconfirmed');
      registry.closeRun(handle);
    } catch (e) {
      const rule = ruleOf(e);
      if (rule === undefined) throw e;
      extra.push(`run_not_closed:${rule}`);
    }
    registry.close();
    return refused(stage, [...rules, ...extra]);
  };
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(softAt) || !Number.isSafeInteger(hardAt) || startMs < 0) return abandon('DEADLINE', ['deadline_not_computable']);
  soft = timer.until(softAt);
  hard = timer.until(hardAt);
  void soft.fired.then(() => runCancellation.request('soft_deadline'));
  void hard.fired.then(() => {
    if (hardReached) return;
    hardReached = true;
    // The Execution Fence closes first; then the staging stops; the permit can never be used again.
    fence.seal('hard_deadline');
    staging?.seal();
    // HD-0033 (WP-D HA-1 P1): a Controller still running writes nothing more to the run ledger (read stays possible, the
    // lock stays), and the supervisor's late ownership entries are refused (the journal is closed): what the operator
    // recovery reads is what existed at the hard deadline. In-process only; the recovery still needs the old Runner and
    // its processes to be confirmed ended.
    handle.store.sealWrites('hard_deadline');
    handle.journal.close();
    runCancellation.request('hard_deadline');
    soft?.dispose();
    const p = permitRef;
    if (p !== undefined && objectsRef !== undefined && referenceProbePermitFacts(p)?.state === 'ISSUED')
      permitConsumedByFence = consumeReferenceProbeRunPermit(p, origin, objectsRef) === undefined;
    resolveHard(HARD_DEADLINE);
  });
  // Awaits `work` unless the hard deadline comes first. A late settlement of `work` is observed (never unhandled) and
  // otherwise ignored: nothing after the hard deadline runs on it.
  const untilHard = <T>(work: Promise<T>): Promise<T | typeof HARD_DEADLINE> => {
    work.catch(() => undefined);
    return Promise.race([work, hardSignal]);
  };
  const timedOut = (stage: 'PREFLIGHT' | 'CONTROLLER'): ReferenceProbeRunReport => Object.freeze({
    result: 'TIMED_OUT' as const, origin, stage, fence: 'SEALED' as const, permit: permitConsumedByFence ? 'CONSUMED_BY_FENCE' as const : 'ALREADY_CONSUMED' as const,
    processState: 'UNKNOWN' as const, ownership: 'UNCONFIRMED' as const, registry: 'RUN_OPEN_LOCK_HELD' as const, staging: 'RETAINED' as const,
    recovery: 'OPERATOR_REQUIRED' as const, executionPermission: 'NOT_GRANTED' as const, evidence: 'NONE' as const,
  });
  caps.checkpoint('after_run_registration');
  // 8. Permit (re-verification right before it).
  const original = observeReferenceProbeIntegrity(request.repositoryRoot, request.runtimeArchive);
  const contextUnchanged = (): string | undefined => {
    const now = observeReferenceProbeIntegrity(request.repositoryRoot, request.runtimeArchive);
    if (!now.ok || !original.ok) return 'integrity_not_observable';
    return now.observation.headSha === original.observation.headSha && now.observation.integrityManifestDigest === original.observation.integrityManifestDigest &&
      now.observation.guestAgent.guestAgentDigest === original.observation.guestAgent.guestAgentDigest ? (registry.isHeld() ? undefined : 'registry_lock_lost') : 'execution_context_changed';
  };
  const guard = new ProbeSlotGuardBackend({ resourceId: identity.executionResourceId, identity: canonicalJson({ ...identity })!, draftRunId: execution.record.draft.draftRunId, probeRunId: identity.probeRunId },
    () => permitRef, contextUnchanged, (p) => caps.checkpoint(p), fence);
  const objects = { runId: identity.probeRunId, store: handle.store, backend: guard, clock: caps.monotonicClock as object, cancellation: runCancellation as object };
  objectsRef = objects;
  const issued = issueReferenceProbeRunPermit(decision, { ...gateInput, clock: caps.readClock(), handle, objects });
  if (!issued.ok) return abandon('PERMIT', issued.rules);
  const permit = issued.permit;
  permitRef = permit;
  caps.checkpoint('after_permit');
  const bindPart = (part: 'scope' | 'transport' | 'guest', target: object): string | undefined =>
    referenceProbePermitBoundTo(permit, part, target) ? undefined : bindReferenceProbePermit(permit, part, target, origin);
  // 9. Staging (for this permit's origin and run), transport (with the fence), scope, guest.
  try {
    staging = ReferenceProbeStagingWriter.open(request.stagingRoot, permit);
  } catch (e) {
    const rule = ruleOf(e);
    if (rule === undefined) throw e;
    return abandon('STAGING', [rule]);
  }
  const transfer = execution.transferContext;
  if (transfer.stagingRoot !== staging.stagingRoot) return abandon('STAGING', ['staging_root_not_bound']);
  try {
    transport = caps.transport(permit, request.limaContext);
  } catch (e) {
    const rule = ruleOf(e);
    if (rule === undefined) throw e;
    return abandon('TRANSPORT', [rule]);
  }
  const tb = bindPart('transport', transport);
  if (tb !== undefined) return abandon('TRANSPORT', [tb]);
  if (!transport.attachExecutionFence(fence)) return abandon('TRANSPORT', ['execution_fence_attach_refused']);
  if (!transport.attachOwnershipJournal(handle.journal)) return abandon('TRANSPORT', ['ownership_journal_attach_refused']);
  const scopeInput = { lima: transfer.lima, stagingRoot: transfer.stagingRoot, timeoutsMs: { 'copy-in': transfer.timeoutsMs['copy-in'], agent: transfer.timeoutsMs.agent }, probeRunId: identity.probeRunId,
    limits: { trialWallMs: execution.record.limits.trialWallMs, graceMs: execution.record.limits.graceMs } };
  const sc = caps.issueScope(scopeInput, permit);
  if (!sc.ok) return abandon('SCOPE', [sc.rule]);
  const sb = bindPart('scope', sc.scope);
  if (sb !== undefined) return abandon('SCOPE', [sb]);
  if (!transport.attachTransferScope(sc.scope)) return abandon('SCOPE', ['scope_attach_refused']);
  const material: ReferenceProbeGuestMaterial = { ...request.material, runtimeArchive: request.runtimeArchive ?? new Uint8Array() };
  const created = caps.createGuest(execution, material, staging);
  if (!created.ok) return abandon('GUEST', created.rules);
  const sg = caps.issueGuest(sc.scope, created.implementation as never, permit);
  if (!sg.ok) return abandon('GUEST', [sg.rule]);
  const gb = bindPart('guest', sg.guest);
  if (gb !== undefined) return abandon('GUEST', [gb]);
  // 10. Backend behind the probe slot guard, preflight, context re-check.
  // HD-0033 (WP-D HA-1 P2): the guard and the transport hold exactly the watchdog's fence instance (the one the hard
  // deadline seals), checked before the backend, the preflight and the Controller; otherwise nothing is executed.
  const fenceBound = (): boolean => transport !== undefined && transport.executionFenceIs(fence) && guard.fenceIs(fence);
  if (!fenceBound()) return abandon('EXECUTION_FENCE', ['execution_fence_identity_mismatch']);
  if (caps.configWriter === undefined) return abandon('BACKEND', ['config_writer_absent']);
  let backend: AsyncLimaBackend;
  try {
    backend = new AsyncLimaBackend({
      transport, cancellation: runCancellation, context: request.limaContext, repositoryRoot: request.repositoryRoot, configDir: request.configDir, imagePath: request.imagePath,
      configWriter: caps.configWriter, guest: sg.guest, ledger: handle.store, clock: caps.monotonicClock, ...(caps.hostChecks === undefined ? {} : { hostChecks: caps.hostChecks }),
    });
  } catch (e) {
    return abandon('BACKEND', [ruleOf(e) ?? 'backend_construction_failed']);
  }
  if (!guard.attach(backend)) return abandon('BACKEND', ['guard_already_attached']);
  if (!fenceBound()) return abandon('EXECUTION_FENCE', ['execution_fence_identity_mismatch']);
  const preflight = await untilHard(backend.preflight('RUN'));
  if (preflight === HARD_DEADLINE) return timedOut('PREFLIGHT');
  if (preflight.status !== 'PASS') return abandon('PREFLIGHT', preflight.rules);
  const changed = contextUnchanged();
  if (changed !== undefined) return abandon('CONTEXT_CHANGED', [changed]);
  if (fence.sealed) return abandon('EXECUTION_FENCE', [`execution_fence_sealed:${fence.reason ?? ''}`]);
  if (!fenceBound()) return abandon('EXECUTION_FENCE', ['execution_fence_identity_mismatch']);
  caps.checkpoint('before_controller');
  // 11. Controller (no try/finally: an exception leaves every lock in place, exactly like a crash).
  const run = await untilHard(caps.startRun(
    { runId: identity.probeRunId, runnerPolicy: request.runnerPolicy, runtimeProfile: request.runtimeProfile, reproContract: request.reproContract, runtimeVerification: request.runtimeVerification },
    { store: handle.store, priorLedgers: [], backend: guard, clock: caps.monotonicClock, cancellation: runCancellation as CancellationSignal, permit, admission },
  ));
  if (run === HARD_DEADLINE) return timedOut('CONTROLLER');
  disposeTimers();
  const report = (fenceReason: string | undefined, staged: 'REMOVED' | 'UNCONFIRMED' | 'RETAINED_OWNERSHIP_UNCONFIRMED', closed: { readonly finalState: string; readonly ledgerDigest: string } | { readonly notClosed: string },
    recovery: 'NONE' | 'OPERATOR_REQUIRED'): ReferenceProbeRunReport => Object.freeze({
    result: 'RUN_FINISHED' as const, origin, run, closed: Object.freeze(closed), staging: staged, guard: Object.freeze([...guard.refusals]), guest: created.outcome(),
    fence: fenceReason, cancellation: Object.freeze([...runCancellation.reasons]), recovery, executionPermission: 'NOT_GRANTED' as const, evidence: 'NONE' as const,
  });
  // 12. Ownership first: unconfirmed (or the fence sealed by it) keeps everything for the operator.
  if (ownershipUnconfirmed() || fence.sealed) {
    hold();
    return report(fence.reason, 'RETAINED_OWNERSHIP_UNCONFIRMED', { notClosed: 'process_ownership_unconfirmed' }, 'OPERATOR_REQUIRED');
  }
  // A finished run accepts no new command either (the fence closes the transport and the guard for good).
  fence.seal('run_finished');
  const removed = staging.cleanup();
  let closed: { readonly finalState: string; readonly ledgerDigest: string } | { readonly notClosed: string };
  try {
    if (removed !== 'REMOVED') throw new LedgerStoreRefused('staging_removal_unconfirmed');
    closed = registry.closeRun(handle);
  } catch (e) {
    const rule = ruleOf(e);
    if (rule === undefined) throw e;
    closed = { notClosed: rule };
  }
  registry.close();
  return report(undefined, removed, closed, 'notClosed' in closed ? 'OPERATOR_REQUIRED' : 'NONE');
}

// Production entry. Always REFUSED in this scope, at PRODUCTION_PRECONDITION, before any registry, ledger, staging or file.
export function executeReferenceProbe(request: ReferenceProbeRunRequest): Promise<ReferenceProbeRunReport> {
  return runReferenceProbeCore(request, PRODUCTION_CAPABILITIES);
}
