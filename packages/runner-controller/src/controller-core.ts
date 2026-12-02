// Run Controller core over a VM backend interface (B2-P1b; B2-P1c trust boundary). Synchronous and deterministic:
// the backend, the monotonic clock and the cancellation signal are injected. This module is NOT exported from the
// package entry point. The production entry (controller.ts) fixes the runtime gate to the approved pin and requires
// the private ledger store; src/testing/ is the only other caller. The Controller:
//   - writes every ledger record before acting on it (a resource intent is durable before the VM is created);
//   - creates one fresh VM per trial (FRESH_VM_PER_TRIAL), parallelism 1;
//   - never starts a trial while any ledger resource is not DELETE_VERIFIED;
//   - creates no RunRecord (RunRecord generation is B2-P4a); it records per-trial RunRecord decisions only;
//   - on an Admission rejection records only the AdmissionDecision and touches no backend;
//   - keeps TIMEOUT (trial wall / run deadline) and CANCELLED (user) apart (design.md §9.4 precedence);
//   - ends cleaned only when every deletion was confirmed and the ledger reconciles, else recovery_required.
// Any exception from the backend, clock or store propagates: the Controller is then considered crashed and the
// ledger is the only truth (recoverRun on the next start).
import { CELLS, validateReproContract } from '@phantom-repro/verifier-core';
import { decideAdmission, type AdmissionDecision, type AdmissionResult } from './admission.ts';
import { decideCleanupOutcome, decideRunDeadline } from './deadline.ts';
import {
  TRIAL_OUTCOME_RUN_RECORD,
  buildLedgerRecord,
  checkAppend,
  decideRecovery,
  replayLedgerText,
  serializeLedgerRecord,
  type LedgerRecordKind,
  type LedgerTrialOutcome,
  type LedgerView,
  type RecoveryDecision,
  type TransitionCause,
} from './ledger.ts';
import type { LedgerStore } from './ledger-store.ts';
import type { RunState } from './state-machine.ts';
import { classifyTrialOutcome } from './trial-outcome.ts';

export interface TrialSlot {
  readonly trialIndex: number;
  readonly scenarioId: string;
  readonly cell: string;
  readonly trialNumber: number;
}

export type TargetProbe = 'CONTINUE' | 'STOP_RUN_DEADLINE' | 'STOP_CANCELLED';

export interface TrialVmBackend {
  createTrialVm(resourceId: string, trial: TrialSlot): 'CREATED' | 'FAILED';
  // Boot, runtime check inside the VM and execution unit preparation, before the target's PRE_EXEC.
  prepareTrialUnit(
    resourceId: string,
    trial: TrialSlot,
    probe: () => TargetProbe,
  ): 'UNIT_READY' | 'STOPPED_RUN_DEADLINE' | 'STOPPED_CANCELLED' | 'UNIT_PREPARE_FAILED';
  runTarget(
    resourceId: string,
    trial: TrialSlot,
    probe: () => TargetProbe,
  ): { readonly targetPreExecRecorded: boolean; readonly stoppedBy: 'NONE' | 'TRIAL_WALL' | 'RUN_DEADLINE' | 'CANCELLED' };
  deleteTrialVm(resourceId: string): 'DELETED' | 'UNCONFIRMED';
}

export interface MonotonicClock {
  now(): number;
}
export interface CancellationSignal {
  isRequested(): boolean;
}

export interface RunInput {
  readonly runId: string;
  readonly runnerPolicy: unknown;
  readonly runtimeProfile: unknown;
  readonly reproContract: unknown;
  // Result of verifyNodeRuntimeAsset (runtime-pin.ts). Anything else is an unverified runtime.
  readonly runtimeVerification: unknown;
}

export interface RunEnvironment {
  readonly store: LedgerStore;
  // Ledgers of earlier runs. Each must be fully recovered (decideRecovery = NONE) before a new run starts.
  readonly priorLedgers: readonly LedgerStore[];
  readonly backend: TrialVmBackend;
  readonly clock: MonotonicClock;
  readonly cancellation: CancellationSignal;
}

// Decides whether the runtime verification lets the run use the runtime. Production: isRuntimeVerifiedOffline
// (approved pin only). Tests: src/testing/ only.
export type RuntimeGate = (verification: unknown, runtimeProfile: unknown) => boolean;

export type RunReport =
  | { readonly result: 'RUN_START_REFUSED'; readonly rule: string }
  | {
      readonly result: 'RUN_ENDED';
      readonly finalState: Extract<RunState, 'cleaned' | 'recovery_required'>;
      readonly endedVia: Extract<RunState, 'completed' | 'failed' | 'cancelled'>;
      readonly failureCause?: TransitionCause;
      readonly admission: AdmissionDecision;
      readonly trials: LedgerView['trials'];
      readonly ledgerDigest: string;
    };

export class LedgerInvariantViolation extends Error {
  readonly rule: string;
  constructor(rule: string) {
    super(`ledger_invariant_violation:${rule}`);
    this.rule = rule;
  }
}

// Appends validated records; the in-memory view always equals a replay of what was written.
class LedgerWriter {
  readonly #store: LedgerStore;
  readonly #runId: string;
  #view: LedgerView | undefined;
  constructor(store: LedgerStore, runId: string, view?: LedgerView) {
    this.#store = store;
    this.#runId = runId;
    this.#view = view;
  }
  get view(): LedgerView {
    if (this.#view === undefined) throw new LedgerInvariantViolation('ledger_not_opened');
    return this.#view;
  }
  append(kind: LedgerRecordKind, data: Record<string, unknown>): void {
    const record = buildLedgerRecord(this.#view, this.#runId, kind, data);
    const checked = checkAppend(this.#view, record);
    if (!checked.ok) throw new LedgerInvariantViolation(checked.rule);
    this.#store.append(serializeLedgerRecord(record));
    this.#view = checked.view;
  }
  transition(to: RunState, cause: TransitionCause): void {
    this.append('TRANSITION', { from: this.view.state, to, cause });
  }
  reconciles(): boolean {
    const replay = replayLedgerText(this.#store.read());
    return replay.ok && replay.tailPartialBytes === 0 && replay.view.lastDigest === this.view.lastDigest;
  }
}

function trialSlots(contractInput: unknown): readonly TrialSlot[] {
  const contract = validateReproContract(contractInput);
  if (!contract.ok) throw new LedgerInvariantViolation('admitted_contract_not_valid');
  const slots: TrialSlot[] = [];
  for (const scenario of contract.value.scenarios)
    for (const cell of CELLS) {
      const count = scenario.trials[cell];
      if (count === undefined) continue;
      for (let n = 1; n <= count; n += 1) slots.push(Object.freeze({ trialIndex: slots.length, scenarioId: scenario.scenarioId, cell, trialNumber: n }));
    }
  return Object.freeze(slots);
}

const resourceIdFor = (runId: string, trialIndex: number) => `${runId}-trial-${trialIndex}`;

// --- One Controller logic, two drivers (B2 async boundary hardening) -------------------------------------
// The Controller logic is written once, as a generator that yields every backend call as a request and receives the
// backend's answer. runController drives it with a synchronous backend and runControllerAsync with an asynchronous one,
// so both paths write exactly the same ledger records in the same order for the same answers (no second copy of the
// rules). Anything thrown by the backend (or a rejected promise) propagates out of the driver without resuming the
// generator: the Controller is crashed and the ledger is the only truth, exactly as before.
export type BackendRequest =
  | { readonly op: 'create'; readonly resourceId: string; readonly trial: TrialSlot }
  | { readonly op: 'prepare'; readonly resourceId: string; readonly trial: TrialSlot; readonly probe: () => TargetProbe }
  | { readonly op: 'run'; readonly resourceId: string; readonly trial: TrialSlot; readonly probe: () => TargetProbe }
  | { readonly op: 'delete'; readonly resourceId: string };
type Steps<R> = Generator<BackendRequest, R, unknown>;

export interface AsyncTrialVmBackend {
  createTrialVm(resourceId: string, trial: TrialSlot): Promise<'CREATED' | 'FAILED'>;
  prepareTrialUnit(resourceId: string, trial: TrialSlot, probe: () => TargetProbe): Promise<'UNIT_READY' | 'STOPPED_RUN_DEADLINE' | 'STOPPED_CANCELLED' | 'UNIT_PREPARE_FAILED'>;
  runTarget(resourceId: string, trial: TrialSlot, probe: () => TargetProbe): Promise<{ readonly targetPreExecRecorded: boolean; readonly stoppedBy: 'NONE' | 'TRIAL_WALL' | 'RUN_DEADLINE' | 'CANCELLED' }>;
  deleteTrialVm(resourceId: string): Promise<'DELETED' | 'UNCONFIRMED'>;
}

export interface AsyncRunEnvironment extends Omit<RunEnvironment, 'backend'> {
  readonly backend: AsyncTrialVmBackend;
}

function callSync(backend: Pick<TrialVmBackend, 'deleteTrialVm'> & Partial<TrialVmBackend>, r: BackendRequest): unknown {
  if (r.op === 'delete') return backend.deleteTrialVm(r.resourceId);
  const b = backend as TrialVmBackend;
  if (r.op === 'create') return b.createTrialVm(r.resourceId, r.trial);
  if (r.op === 'prepare') return b.prepareTrialUnit(r.resourceId, r.trial, r.probe);
  return b.runTarget(r.resourceId, r.trial, r.probe);
}

function callAsync(backend: Pick<AsyncTrialVmBackend, 'deleteTrialVm'> & Partial<AsyncTrialVmBackend>, r: BackendRequest): Promise<unknown> {
  if (r.op === 'delete') return backend.deleteTrialVm(r.resourceId);
  const b = backend as AsyncTrialVmBackend;
  if (r.op === 'create') return b.createTrialVm(r.resourceId, r.trial);
  if (r.op === 'prepare') return b.prepareTrialUnit(r.resourceId, r.trial, r.probe);
  return b.runTarget(r.resourceId, r.trial, r.probe);
}

function driveSync<R>(steps: Steps<R>, backend: Pick<TrialVmBackend, 'deleteTrialVm'> & Partial<TrialVmBackend>): R {
  let next = steps.next();
  while (next.done !== true) next = steps.next(callSync(backend, next.value));
  return next.value;
}

async function driveAsync<R>(steps: Steps<R>, backend: Pick<AsyncTrialVmBackend, 'deleteTrialVm'> & Partial<AsyncTrialVmBackend>): Promise<R> {
  let next = steps.next();
  while (next.done !== true) next = steps.next(await callAsync(backend, next.value));
  return next.value;
}

export function runController(input: RunInput, env: RunEnvironment, runtimeGate: RuntimeGate): RunReport {
  return driveSync(controllerSteps(input, env, runtimeGate, undefined), env.backend);
}

// Asynchronous driver over the same logic. Not exported from the package entry point (like runController).
export function runControllerAsync(input: RunInput, env: AsyncRunEnvironment, runtimeGate: RuntimeGate): Promise<RunReport> {
  return driveAsync(controllerSteps(input, env, runtimeGate, undefined), env.backend);
}

// HD-0031 C5: the trial source of one Reference Probe run. The admission is the probe's own one-trial admission
// (reference-probe-admission.ts) and the slots are exactly its one slot, trial index 0; the 48-trial contract is only
// validated there, never enumerated here. Only the probe Controller entries pass a source (controller.ts
// startProbeRunAsync and the one TEST wiring); everything else uses the contract path, unchanged.
export interface ProbeTrialSource {
  readonly admission: AdmissionResult;
  readonly slots: readonly TrialSlot[];
}
export function runProbeControllerAsync(input: RunInput, env: AsyncRunEnvironment, runtimeGate: RuntimeGate, source: ProbeTrialSource): Promise<RunReport> {
  return driveAsync(controllerSteps(input, env, runtimeGate, source), env.backend);
}

function* controllerSteps(input: RunInput, env: Omit<RunEnvironment, 'backend'>, runtimeGate: RuntimeGate, source: ProbeTrialSource | undefined): Steps<RunReport> {
  const refuse = (rule: string): RunReport => Object.freeze({ result: 'RUN_START_REFUSED' as const, rule });
  if (typeof input.runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(input.runId)) return refuse('run_id_invalid');
  for (const prior of env.priorLedgers) if (decideRecovery(replayLedgerText(prior.read())).action !== 'NONE') return refuse('prior_run_not_recovered');
  if (env.store.read() !== '') return refuse('ledger_not_empty');

  const writer = new LedgerWriter(env.store, input.runId);
  // A probe source has exactly one slot, trial index 0 (anything else is a broken caller, never a run).
  if (source !== undefined && (source.slots.length !== 1 || source.slots[0]?.trialIndex !== 0)) throw new LedgerInvariantViolation('probe_trial_source_invalid');
  const admission = source === undefined ? decideAdmission({ runnerPolicy: input.runnerPolicy, runtimeProfile: input.runtimeProfile, reproContract: input.reproContract }) : source.admission;
  writer.append('RUN_OPENED', { policyDigest: admission.decision.policyDigest });
  writer.append('ADMISSION_DECIDED', { decision: admission.decision.decision, reasons: [...admission.decision.reasons] });

  let previousNow: number | undefined;
  let clockInvalid = false;
  const runStartMs = env.clock.now();
  const deadline = (checkpoint: 'BEFORE_TRIAL' | 'DURING_TARGET') => {
    const nowMs = env.clock.now();
    const d = decideRunDeadline({
      policy: input.runnerPolicy,
      checkpoint,
      runStartMs,
      nowMs,
      ...(previousNow === undefined ? {} : { previousNowMs: previousNow }),
    });
    if (d.decision === 'DEADLINE_INPUT_INVALID') clockInvalid = true;
    else previousNow = nowMs;
    return d.decision;
  };

  let endedVia: 'completed' | 'failed' | 'cancelled' = 'failed';
  let failureCause: TransitionCause | undefined;
  const fail = (cause: TransitionCause) => {
    writer.transition('failed', cause);
    endedVia = 'failed';
    failureCause = cause;
  };
  const record = (trialIndex: number, outcome: LedgerTrialOutcome) =>
    writer.append('TRIAL_RECORDED', { trialIndex, outcome, runRecord: TRIAL_OUTCOME_RUN_RECORD[outcome] });
  const recordRemaining = (from: number, outcome: LedgerTrialOutcome, slots: readonly TrialSlot[]) => {
    for (let i = from; i < slots.length; i += 1) record(i, outcome);
  };
  const deleteOutstanding = function* (): Steps<void> {
    for (const r of writer.view.resources) {
      if (r.status === 'DELETE_VERIFIED') continue;
      if (r.status !== 'DELETE_REQUESTED') writer.append('DELETE_REQUESTED', { resourceId: r.resourceId });
      const result = yield { op: 'delete', resourceId: r.resourceId };
      writer.append(result === 'DELETED' ? 'DELETE_VERIFIED' : 'DELETE_UNCONFIRMED', { resourceId: r.resourceId });
    }
  };
  const cancel = function* (slots: readonly TrialSlot[], nextUnrecorded: number): Steps<void> {
    writer.transition('cancelling', 'CANCEL_REQUESTED');
    yield* deleteOutstanding();
    if (writer.view.admission === 'ADMITTED') recordRemaining(nextUnrecorded, 'NOT_STARTED_CANCELLED', slots);
    writer.transition('cancelled', 'CANCEL_DONE');
    endedVia = 'cancelled';
  };

  const finish = function* (): Steps<RunReport> {
    writer.transition('cleaning', 'CLEANUP_START');
    yield* deleteOutstanding();
    const outcome = decideCleanupOutcome({ vmDeleteVerified: writer.view.outstanding.length === 0, ledgerReconciled: writer.reconciles() });
    if (outcome === 'cleaned') writer.transition('cleaned', 'CLEANUP_VERIFIED');
    else if (writer.view.outstanding.length > 0) writer.transition('recovery_required', 'CLEANUP_UNCONFIRMED');
    else throw new LedgerInvariantViolation('ledger_not_reconciled');
    return Object.freeze({
      result: 'RUN_ENDED' as const,
      finalState: writer.view.state as 'cleaned' | 'recovery_required',
      endedVia,
      ...(failureCause === undefined ? {} : { failureCause }),
      admission: admission.decision,
      trials: writer.view.trials,
      ledgerDigest: writer.view.lastDigest,
    });
  };

  // --- preflight ---------------------------------------------------------------------------------
  if (admission.decision.decision !== 'ADMITTED' || admission.admitted === undefined) {
    // Run-wide Admission rejection: no VM, no backend call, no RunRecord (b2-p0 §3.2.3).
    fail('ADMISSION_REJECTED');
    return yield* finish();
  }
  if (!Number.isSafeInteger(runStartMs) || runStartMs < 0) {
    fail('CLOCK_INVALID');
    return yield* finish();
  }
  if (runtimeGate(input.runtimeVerification, input.runtimeProfile) !== true) {
    fail('RUNTIME_NOT_VERIFIED');
    return yield* finish();
  }
  const slots = source === undefined ? trialSlots(input.reproContract) : source.slots;
  if (slots.length !== admission.admitted.estimate.totalTrials) throw new LedgerInvariantViolation('trial_count_differs_from_admission');
  if (env.cancellation.isRequested()) {
    yield* cancel(slots, 0);
    return yield* finish();
  }
  writer.transition('materializing', 'PREFLIGHT_OK');
  // Dependency materialization is B2-P4b; B2-P1b creates no materialization resource.
  writer.transition('ready', 'MATERIALIZED');

  // --- trials ------------------------------------------------------------------------------------
  const probe = (): TargetProbe => {
    const d = deadline('DURING_TARGET');
    if (d === 'STOP_RUNNING_TARGET' || d === 'DEADLINE_INPUT_INVALID') return 'STOP_RUN_DEADLINE';
    return env.cancellation.isRequested() ? 'STOP_CANCELLED' : 'CONTINUE';
  };
  for (const slot of slots) {
    const i = slot.trialIndex;
    if (env.cancellation.isRequested()) {
      yield* cancel(slots, i);
      return yield* finish();
    }
    if (writer.view.outstanding.length > 0) {
      // Never start a trial while a resource is not confirmed deleted.
      recordRemaining(i, 'NOT_STARTED_RESOURCE_NOT_RECOVERED', slots);
      fail('RESOURCE_NOT_RECOVERED');
      return yield* finish();
    }
    const start = deadline('BEFORE_TRIAL');
    writer.transition('starting', i === 0 ? 'TRIAL_START' : 'NEXT_TRIAL');
    if (start !== 'START_TRIAL') {
      recordRemaining(i, clockInvalid ? 'NOT_STARTED_RUN_FAILED' : 'NOT_STARTED_RUN_DEADLINE', slots);
      fail(clockInvalid ? 'CLOCK_INVALID' : 'RUN_DEADLINE');
      return yield* finish();
    }
    const resourceId = resourceIdFor(input.runId, i);
    // Write-ahead: the intent is durable before the VM is requested.
    writer.append('RESOURCE_INTENT', { resourceId, resourceKind: 'TRIAL_VM', trialIndex: i });
    if ((yield { op: 'create', resourceId, trial: slot }) !== 'CREATED') {
      writer.append('RESOURCE_CREATE_FAILED', { resourceId });
      record(i, 'NOT_STARTED_VM_CREATE_FAILED');
      recordRemaining(i + 1, 'NOT_STARTED_RUN_FAILED', slots);
      fail('VM_CREATE_FAILED');
      return yield* finish();
    }
    writer.append('RESOURCE_CREATED', { resourceId });
    const unit = yield { op: 'prepare', resourceId, trial: slot, probe };
    if (unit === 'STOPPED_CANCELLED') {
      yield* cancel(slots, i);
      return yield* finish();
    }
    if (unit !== 'UNIT_READY') {
      // Stopped by the deadline before PRE_EXEC (no target ran: b2-p0 §3.2.5, HD-B2P-15), an invalid clock, or an
      // unknown backend answer. starting -> failed; the VM is deleted and confirmed in cleaning.
      if (unit === 'UNIT_PREPARE_FAILED') {
        // The VM or the unit could not be prepared (boot, configuration check, runtime check, unit). No target ran.
        record(i, 'NOT_STARTED_UNIT_PREPARE_FAILED');
        recordRemaining(i + 1, 'NOT_STARTED_RUN_FAILED', slots);
        fail('UNIT_PREPARE_FAILED');
        return yield* finish();
      }
      const deadlineStop = unit === 'STOPPED_RUN_DEADLINE' && !clockInvalid;
      record(i, deadlineStop ? 'STOPPED_BEFORE_TARGET_RUN_DEADLINE' : unit === 'STOPPED_RUN_DEADLINE' ? 'NOT_STARTED_RUN_FAILED' : 'TRIAL_FACTS_INVALID');
      recordRemaining(i + 1, deadlineStop ? 'NOT_STARTED_RUN_DEADLINE' : 'NOT_STARTED_RUN_FAILED', slots);
      fail(deadlineStop ? 'STOPPED_BEFORE_TARGET' : clockInvalid ? 'CLOCK_INVALID' : 'BACKEND_FACTS_INVALID');
      return yield* finish();
    }
    writer.transition('running', 'TARGET_STARTED');
    const rawFacts: unknown = yield { op: 'run', resourceId, trial: slot, probe };
    const facts =
      typeof rawFacts === 'object' && rawFacts !== null
        ? (rawFacts as { targetPreExecRecorded: unknown; stoppedBy: unknown })
        : { targetPreExecRecorded: undefined, stoppedBy: undefined };
    writer.transition('collecting', 'TARGET_ENDED');
    writer.append('DELETE_REQUESTED', { resourceId });
    writer.append((yield { op: 'delete', resourceId }) === 'DELETED' ? 'DELETE_VERIFIED' : 'DELETE_UNCONFIRMED', { resourceId });

    if (facts.stoppedBy === 'CANCELLED' && typeof facts.targetPreExecRecorded === 'boolean') {
      record(i, facts.targetPreExecRecorded ? 'STARTED_CANCELLED' : 'NOT_STARTED_CANCELLED');
      yield* cancel(slots, i + 1);
      return yield* finish();
    }
    const outcome = classifyTrialOutcome({
      runAdmission: 'ADMITTED',
      trialStartDecision: 'START_TRIAL',
      targetPreExecRecorded: facts.targetPreExecRecorded,
      stoppedBy: facts.stoppedBy,
    });
    if (outcome.outcome === 'TRIAL_FACTS_INVALID') {
      record(i, 'TRIAL_FACTS_INVALID');
      recordRemaining(i + 1, 'NOT_STARTED_RUN_FAILED', slots);
      fail('BACKEND_FACTS_INVALID');
      return yield* finish();
    }
    if (outcome.outcome === 'STARTED_TIMEOUT') {
      record(i, outcome.timeoutScope === 'TRIAL_WALL' ? 'STARTED_TIMEOUT_TRIAL_WALL' : 'STARTED_TIMEOUT_RUN_DEADLINE');
      if (outcome.timeoutScope === 'RUN_DEADLINE') {
        recordRemaining(i + 1, clockInvalid ? 'NOT_STARTED_RUN_FAILED' : 'NOT_STARTED_RUN_DEADLINE', slots);
        fail(clockInvalid ? 'CLOCK_INVALID' : 'RUN_DEADLINE');
        return yield* finish();
      }
    } else if (outcome.outcome === 'STOPPED_BEFORE_TARGET_RUN_DEADLINE') {
      record(i, 'STOPPED_BEFORE_TARGET_RUN_DEADLINE');
      recordRemaining(i + 1, 'NOT_STARTED_RUN_DEADLINE', slots);
      fail('RUN_DEADLINE');
      return yield* finish();
    } else {
      // Started without timeout / cancellation: its RunRecord is decided by B2-P2 / B2-P4a.
      record(i, 'OUTCOME_DEFERRED_TO_LATER_WP');
    }
  }
  writer.transition('completed', 'ALL_TRIALS_DONE');
  endedVia = 'completed';
  return yield* finish();
}

// --- Recovery after a Controller crash (design.md §7.2) -------------------------------------------
export type RecoveryReport =
  | { readonly result: 'NOTHING_TO_RECOVER' }
  | { readonly result: 'LEDGER_UNTRUSTED'; readonly rule: string }
  | { readonly result: 'RECOVERED'; readonly finalState: 'cleaned' | 'recovery_required'; readonly ledgerDigest: string };

export function recoverCore(env: { readonly store: LedgerStore; readonly backend: Pick<TrialVmBackend, 'deleteTrialVm'> }): RecoveryReport {
  return driveSync(recoverySteps(env.store), env.backend);
}

export function recoverCoreAsync(env: { readonly store: LedgerStore; readonly backend: Pick<AsyncTrialVmBackend, 'deleteTrialVm'> }): Promise<RecoveryReport> {
  return driveAsync(recoverySteps(env.store), env.backend);
}

function* recoverySteps(store: LedgerStore): Steps<RecoveryReport> {
  const env = { store };
  const text = env.store.read();
  const replay = replayLedgerText(text);
  const decision: RecoveryDecision = decideRecovery(replay);
  if (decision.action === 'LEDGER_UNTRUSTED') return Object.freeze({ result: 'LEDGER_UNTRUSTED' as const, rule: decision.rule });
  if (decision.action === 'NONE' || !replay.ok) return Object.freeze({ result: 'NOTHING_TO_RECOVER' as const });
  if (decision.tailPartialBytes > 0) env.store.truncateTo(Buffer.byteLength(text, 'utf8') - decision.tailPartialBytes);
  const writer = new LedgerWriter(env.store, replay.view.runId, replay.view);
  if (decision.openCrashRecovery) writer.append('CRASH_RECOVERY_OPENED', { fromState: replay.view.state });
  if (decision.tailPartialBytes > 0) writer.append('TAIL_REPAIRED', { droppedBytes: decision.tailPartialBytes });
  for (const r of writer.view.resources) {
    if (r.status === 'DELETE_VERIFIED') continue;
    if (r.status !== 'DELETE_REQUESTED') writer.append('DELETE_REQUESTED', { resourceId: r.resourceId });
    writer.append((yield { op: 'delete', resourceId: r.resourceId }) === 'DELETED' ? 'DELETE_VERIFIED' : 'DELETE_UNCONFIRMED', { resourceId: r.resourceId });
  }
  if (writer.view.outstanding.length === 0 && writer.reconciles()) writer.transition('cleaned', 'RECOVERY_VERIFIED');
  return Object.freeze({ result: 'RECOVERED' as const, finalState: writer.view.state as 'cleaned' | 'recovery_required', ledgerDigest: writer.view.lastDigest });
}
