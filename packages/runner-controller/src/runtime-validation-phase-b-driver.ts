// Stage 2B WP6-4B1 (HD-0009 B2-B4): the TEST-only Phase B driver. It is the only src module that requests and
// completes run-lease steps (boundary-checked), and the only RV path to VM creation. It drives a TEST lease over a
// backend whose transport is the TEST-only RV gate over an injected in-memory fake, and writes a SYNTHETIC ledger
// (a test store). It adds no authority, issues no evidence and reaches no real transport, OS adapter or process:
//   - it refuses a production admission and a non-TEST lease (no production lease exists);
//   - every result it returns carries origin TEST; acceptRuntimeValidation refuses it (execution_record_not_production);
//   - it names no acceptance, evidence writer or measured path.
// Separate states (B3): effect slots (the lease), command observations (the gate), the backend result, the synthetic
// ledger and the receipt (the lease). A step is reported SUCCEEDED only when all of them agree; consuming a slot is never
// success by itself. Scripted fakes prove nothing about a real OS process (HD-0008 §2).
//
// VM creation (B2) passes, in this order and each fail closed: (1) checkPhaseBHostBinding at S7, (2)
// checkVmCreationBinding, (3) the published configuration (identity and digest through the writer, the VM name), (4) the
// lease, the S7 permit, the gate of this lease and the backend's transport identity (C-BK), then createTrialVm.
import type { AsyncLimaBackend } from './lima-backend.ts';
import { limaBackendTransportIs, limaBackendUsesConfigWriter } from './lima-backend.ts';
import { buildLedgerRecord, checkAppend, replayLedgerText, serializeLedgerRecord, type LedgerRecordKind, type LedgerView } from './ledger.ts';
import type { LedgerStore } from './ledger-store.ts';
import { renderInstanceConfig, vmNameFor, type LimaCommandContext } from './lima-command.ts';
import { bindConfigWriterToLease, bindCreatePermit, bindPublishPermit, configWriterLeaseIs, publishedConfigOfLease } from './runtime-validation-config-writer.ts';
import { checkPhaseBHostBinding, checkVmCreationBinding, isAdmittedRuntimeValidation, isProductionAdmission, leaseHostBindingView } from './runtime-validation-entry.ts';
import { completeLeaseStep, isTestLease, leaseView, markLeaseRecoveryRequired, requestLeaseStep, revokeLeaseExecution, type LeaseOutcome, type LeaseStep } from './runtime-validation-lease.ts';
import { RvLimaTransport, rvTransportLeaseIs, rvTransportObservations } from './runtime-validation-rv-transport.ts';
import type { TrialSlot } from './controller-core.ts';

export type DriverStepResult = { readonly origin: 'TEST'; readonly ok: true; readonly step: LeaseStep; readonly outcome: LeaseOutcome } | { readonly origin: 'TEST'; readonly ok: false; readonly step: LeaseStep | 'DRIVER'; readonly rule: string };

interface DriverState {
  readonly admission: object;
  readonly lease: object;
  readonly ledger: LedgerStore;
  readonly clock: () => unknown;
  readonly resourceId: string;
  readonly vmName: string;
  readonly image: string;
  gate: RvLimaTransport | undefined;
  backend: AsyncLimaBackend | undefined;
  writer: object | undefined;
  receipt: object | undefined;
  createdReceipt: object | undefined;
  deletedReceipt: object | undefined;
  busy: boolean;
}
const DRIVERS = new WeakMap<object, DriverState>();
const LEASES_WITH_DRIVER = new WeakSet<object>();
const ok = (step: LeaseStep, outcome: LeaseOutcome): DriverStepResult => Object.freeze({ origin: 'TEST' as const, ok: true as const, step, outcome });
const no = (step: LeaseStep | 'DRIVER', rule: string): DriverStepResult => Object.freeze({ origin: 'TEST' as const, ok: false as const, step, rule });

// --- synthetic ledger (a test store; the write-ahead order of the B2 controller) ----------------------------------
function ledgerView(store: LedgerStore): LedgerView | undefined {
  const r = replayLedgerText(store.read());
  return r.ok ? r.view : undefined;
}
function appendLedger(d: DriverState, kind: LedgerRecordKind, data: Record<string, unknown>): boolean {
  const view = ledgerView(d.ledger);
  const record = buildLedgerRecord(view, (d.admission as { runId: string }).runId, kind, data);
  if (!checkAppend(view, record).ok) return false;
  try { d.ledger.append(serializeLedgerRecord(record)); } catch { return false; }
  return true;
}
const transition = (d: DriverState, from: string, to: string, cause: string) => appendLedger(d, 'TRANSITION', { from, to, cause });
const resourceStatus = (d: DriverState): string | undefined => ledgerView(d.ledger)?.resources.find((r) => r.resourceId === d.resourceId)?.status;
const observations = (d: DriverState) => rvTransportObservations(d.gate) ?? [];
const unconfirmed = (d: DriverState) => observations(d).some((o) => o.result === 'UNCONFIRMED');

// One step at a time per lease (N-B4); a reentrant call is refused.
async function serial(d: DriverState, f: () => Promise<DriverStepResult>): Promise<DriverStepResult> {
  if (d.busy) return no('DRIVER', 'driver_busy');
  d.busy = true;
  try { return await f(); } finally { d.busy = false; }
}
function permit(d: DriverState, step: LeaseStep, previous: object | undefined, target?: string): object | DriverStepResult {
  const p = requestLeaseStep(d.lease, step, { ...(previous === undefined ? {} : { previous }), reading: d.clock(), ...(target === undefined ? {} : { target }) });
  return p.ok ? p.permit : no(step, p.rule);
}
const isResult = (v: unknown): v is DriverStepResult => typeof v === 'object' && v !== null && (v as { origin?: unknown }).origin === 'TEST';
function finish(d: DriverState, p: object, step: LeaseStep, outcome: LeaseOutcome): DriverStepResult {
  const c = completeLeaseStep(p, outcome);
  if (!c.ok) return no(step, c.rule);
  if (outcome === 'SUCCEEDED') d.receipt = c.receipt;
  return outcome === 'SUCCEEDED' ? ok(step, outcome) : no(step, `step_${outcome.toLowerCase()}`);
}

// --- S3: open the gate (the driver's one transport) -----------------------------------------------------------
export function beginPhaseBForTests(input: {
  readonly admission: unknown; readonly lease: unknown; readonly inner: unknown; readonly context: LimaCommandContext; readonly clock: () => unknown; readonly ledger: LedgerStore;
  readonly resourceId: string; readonly image: string;
}): { readonly ok: true; readonly gate: RvLimaTransport } | { readonly ok: false; readonly rule: string } {
  const fail = (rule: string) => Object.freeze({ ok: false as const, rule });
  if (!isAdmittedRuntimeValidation(input?.admission) || isProductionAdmission(input.admission)) return fail('admission_not_test');
  if (!isTestLease(input.lease)) return fail('lease_not_test');
  if (LEASES_WITH_DRIVER.has(input.lease as object)) return fail('lease_driver_already_begun');
  const view = leaseView(input.lease);
  if (view?.runId !== (input.admission as { runId: string }).runId || view.state !== 'EXECUTION') return fail('lease_not_for_admission');
  const hb = leaseHostBindingView(input.lease);
  if (hb === undefined) return fail('host_binding_absent');
  // The run id alone is not unique across grants: the lease's host binding must carry this admission's nonce.
  if (hb.nonce !== (input.admission as { nonce: string }).nonce || hb.runId !== (input.admission as { runId: string }).runId) return fail('lease_not_for_admission');
  if (typeof input.clock !== 'function' || typeof input.ledger?.read !== 'function' || typeof input.resourceId !== 'string' || typeof input.image !== 'string') return fail('driver_input_invalid');
  // HD-0010 (F-64B-6): the driver renders the configuration only for the image Phase A bound for this lease. An exact
  // string comparison before any effect; it proves nothing about the image content, whose identity and digest stay
  // with checkPhaseBHostBinding at S4 and S7.
  if (input.image !== hb.imagePath) return fail('image_not_host_binding');
  LEASES_WITH_DRIVER.add(input.lease as object);
  const d: DriverState = { admission: input.admission as object, lease: input.lease as object, ledger: input.ledger, clock: input.clock, resourceId: input.resourceId, vmName: vmNameFor(input.resourceId), image: hb.imagePath,
    gate: undefined, backend: undefined, writer: undefined, receipt: undefined, createdReceipt: undefined, deletedReceipt: undefined, busy: false };
  const p3 = permit(d, 'TRANSPORT_READY', undefined);
  if (isResult(p3)) return fail(p3.ok ? 'unexpected' : p3.rule);
  const g = RvLimaTransport.forTestLease(input.inner, d.lease, p3, { context: input.context, clock: d.clock });
  if (!g.ok) {
    completeLeaseStep(p3, 'FAILED');
    return fail(g.rule);
  }
  const done = finish(d, p3, 'TRANSPORT_READY', 'SUCCEEDED');
  if (!done.ok) return fail(done.rule);
  d.gate = g.transport;
  DRIVERS.set(d.gate, d);
  return Object.freeze({ ok: true as const, gate: g.transport });
}

const stateOf = (gate: unknown): DriverState | undefined => (typeof gate === 'object' && gate !== null ? DRIVERS.get(gate) : undefined);

// --- S4: the backend built over the gate; its preflight runs through the gate ----------------------------------
export function inspectPhaseBForTests(gate: unknown, backend: unknown, writer: unknown): Promise<DriverStepResult> {
  const d = stateOf(gate);
  if (d === undefined) return Promise.resolve(no('DRIVER', 'driver_not_begun'));
  return serial(d, async () => {
    if (d.backend !== undefined) return no('LIMA_INSPECTED', 'already_inspected');
    // C-BK: the backend's transport is exactly this lease's gate; its writer is the writer that will be bound.
    if (!limaBackendTransportIs(backend, d.gate) || !rvTransportLeaseIs(d.gate, d.lease)) return no('LIMA_INSPECTED', 'backend_transport_not_lease_gate');
    if (!limaBackendUsesConfigWriter(backend, writer)) return no('LIMA_INSPECTED', 'backend_writer_mismatch');
    const hb = checkPhaseBHostBinding(d.lease, backend, 'S4');
    if (hb.length > 0) return no('LIMA_INSPECTED', hb[0]!);
    const p4 = permit(d, 'LIMA_INSPECTED', d.receipt);
    if (isResult(p4)) return p4;
    d.gate!.bindStepPermit(p4);
    const b = backend as AsyncLimaBackend;
    let pre: { status: string };
    try { pre = await b.preflight('RUN'); } catch { pre = { status: 'THREW' }; }
    const seen = observations(d).filter((o) => o.step === 'LIMA_INSPECTED');
    if (pre.status !== 'PASS' || seen.length !== 2 || seen.some((o) => o.result !== 'EXITED_0')) return finish(d, p4, 'LIMA_INSPECTED', unconfirmed(d) ? 'UNKNOWN' : 'FAILED');
    d.backend = b;
    d.writer = writer as object;
    // Synthetic ledger: the run is opened and admitted, then materializing -> ready.
    const ledgerOk = appendLedger(d, 'RUN_OPENED', { policyDigest: `TEST:${(d.admission as { vmConfigDigest: string }).vmConfigDigest}` }) && appendLedger(d, 'ADMISSION_DECIDED', { decision: 'ADMITTED', reasons: [] })
      && transition(d, 'preflight', 'materializing', 'PREFLIGHT_OK') && transition(d, 'materializing', 'ready', 'MATERIALIZED');
    if (!ledgerOk) return finish(d, p4, 'LIMA_INSPECTED', 'FAILED');
    return finish(d, p4, 'LIMA_INSPECTED', 'SUCCEEDED');
  });
}

// --- S5 / S6: bind the writer and publish the configuration once -----------------------------------------------
export function publishPhaseBForTests(gate: unknown): Promise<DriverStepResult> {
  const d = stateOf(gate);
  if (d === undefined) return Promise.resolve(no('DRIVER', 'driver_not_begun'));
  return serial(d, async () => {
    if (d.backend === undefined || d.writer === undefined) return no('WRITER_OPENED', 'not_inspected');
    const p5 = permit(d, 'WRITER_OPENED', d.receipt);
    if (isResult(p5)) return p5;
    const bound = bindConfigWriterToLease(d.writer, d.lease, p5, d.clock());
    const r5 = finish(d, p5, 'WRITER_OPENED', bound.ok ? 'SUCCEEDED' : 'FAILED');
    if (!r5.ok) return r5;
    const p6 = permit(d, 'CONFIG_PUBLISHED', d.receipt);
    if (isResult(p6)) return p6;
    const hb = leaseHostBindingView(d.lease)!;
    const path = `${hb.configDir}/${d.vmName}.yaml`;
    const text = renderInstanceConfig(d.image);
    const pub = bindPublishPermit(d.writer, d.lease, p6, d.clock);
    const written = pub.ok && text !== undefined ? (d.writer as { write(f: string, t: string): string }).write(path, text) : 'FAILED';
    const recorded = publishedConfigOfLease(d.lease);
    return finish(d, p6, 'CONFIG_PUBLISHED', written === 'WRITTEN' && recorded?.path === path && recorded.vmName === d.vmName ? 'SUCCEEDED' : 'FAILED');
  });
}

// --- S7: the mandatory gates, then the creation --------------------------------------------------------------
// HD-0014 (F-64B-9, F-64B-11): a write-ahead ledger record could not be written after the step's permit was granted.
// No effect is issued. The permit is completed FAILED first (which also removes it from the lease's pending permits),
// then the lease is RECOVERY_REQUIRED whether or not that completion was accepted: the ledger can no longer be trusted.
function ledgerRefused(d: DriverState, p: object, step: LeaseStep, rule: string): DriverStepResult {
  completeLeaseStep(p, 'FAILED');
  markLeaseRecoveryRequired(d.lease, rule);
  return no(step, rule);
}

// HD-0012 (F-64B-7): a refusal at Gate 2, 3 or 4 comes before the S7 permit, so this call issued no effect. The lease
// leaves EXECUTION as after a Gate 1 refusal: CLEANUP_ONLY when the gate observed nothing unconfirmed for this lease,
// RECOVERY_REQUIRED when any observation is UNCONFIRMED or the observations cannot be read. The lease moves only
// towards safety (revocation acts on EXECUTION only; nothing returns from RECOVERY_REQUIRED), so a later S7 call on this
// lease gets no permit.
function refuseVmCreation(d: DriverState, refusal: DriverStepResult): DriverStepResult {
  const seen = rvTransportObservations(d.gate);
  const reason = `vm_creation_gate_${refusal.ok ? 'refused' : refusal.rule}`;
  if (seen === undefined || seen.some((o) => o.result === 'UNCONFIRMED')) markLeaseRecoveryRequired(d.lease, reason);
  else revokeLeaseExecution(d.lease, reason);
  return refusal;
}
export function createVmPhaseBForTests(gate: unknown, trial: TrialSlot): Promise<DriverStepResult> {
  const d = stateOf(gate);
  if (d === undefined) return Promise.resolve(no('DRIVER', 'driver_not_begun'));
  return serial(d, async () => {
    const backend = d.backend;
    const writer = d.writer;
    if (backend === undefined || writer === undefined || publishedConfigOfLease(d.lease) === undefined) {
      // HD-0014 (F-64B-9): S7 before S4-S6 completed is an ordering error before any effect; the lease leaves EXECUTION.
      revokeLeaseExecution(d.lease, 'vm_creation_not_published');
      return no('VM_CREATED', 'not_published');
    }
    // Gate 1: the Phase B host binding at S7.
    const hb = checkPhaseBHostBinding(d.lease, backend, 'S7', writer);
    if (hb.length > 0) return no('VM_CREATED', `host_binding:${hb[0]}`);
    // Gates 2-4, in this order; a refusal leaves the lease EXECUTION no more (HD-0012, refuseVmCreation).
    const refusal = ((): DriverStepResult | undefined => {
      // Gate 2: the VM creation binding (configuration digest bound to the admission; production rules unchanged).
      const vc = checkVmCreationBinding(d.admission, backend, writer);
      if (vc.length > 0) return no('VM_CREATED', `vm_creation_binding:${vc[0]}`);
      // Gate 3: the published configuration: this run's VM name, the admission digest, read back unchanged.
      const pub = publishedConfigOfLease(d.lease)!;
      const readBack = (writer as { publishedDigest(f: string): string | undefined }).publishedDigest(pub.path);
      if (pub.vmName !== d.vmName || pub.digest !== (d.admission as { vmConfigDigest: string }).vmConfigDigest || readBack !== pub.digest) return no('VM_CREATED', 'published_config_mismatch');
      // Gate 4: the lease, the gate of this lease, the backend's transport, the writer of this lease.
      if (!rvTransportLeaseIs(d.gate, d.lease) || !limaBackendTransportIs(backend, d.gate) || !configWriterLeaseIs(writer, d.lease)) return no('VM_CREATED', 'lease_gate_mismatch');
      return undefined;
    })();
    if (refusal !== undefined) return refuseVmCreation(d, refusal);
    // HD-0014 (F-64B-9): the lease permit first (it records the cleanup target and is no effect), then the write-ahead
    // ledger (TRANSITION, RESOURCE_INTENT), then the effect. A refused permit leaves the ledger unchanged.
    const p7 = permit(d, 'VM_CREATED', d.receipt, d.vmName);
    if (isResult(p7)) return p7;
    if (!transition(d, 'ready', 'starting', 'TRIAL_START') || !appendLedger(d, 'RESOURCE_INTENT', { resourceId: d.resourceId, resourceKind: 'TRIAL_VM', trialIndex: 0 })) return ledgerRefused(d, p7, 'VM_CREATED', 'ledger_intent_refused');
    const bound = bindCreatePermit(writer, d.lease, p7, d.clock);
    if (!bound.ok) return finish(d, p7, 'VM_CREATED', 'FAILED');
    d.gate!.bindStepPermit(p7);
    let result: string;
    try { result = await backend.createTrialVm(d.resourceId, trial); } catch { result = 'THREW'; }
    const create = observations(d).filter((o) => o.step === 'VM_CREATED' && o.op === 'create');
    let outcome: LeaseOutcome;
    if (create.length === 0) outcome = 'FAILED'; // NOT_ISSUED: no create command reached the fake
    else if (create.length === 1 && create[0]!.result === 'EXITED_0' && result === 'CREATED' && appendLedger(d, 'RESOURCE_CREATED', { resourceId: d.resourceId }) && resourceStatus(d) === 'CREATED') outcome = 'SUCCEEDED';
    else if (create.length === 1 && create[0]!.result === 'EXITED_NONZERO' && result !== 'CREATED') outcome = appendLedger(d, 'RESOURCE_CREATE_FAILED', { resourceId: d.resourceId }) ? 'FAILED' : 'UNKNOWN';
    else outcome = 'UNKNOWN';
    const r = finish(d, p7, 'VM_CREATED', outcome);
    if (r.ok) d.createdReceipt = d.receipt;
    return r;
  });
}

// --- S10: the deletion, then S11 ------------------------------------------------------------------------------
// S10 is reported SUCCEEDED only when ALL hold (HD-0008 §2 / HD-0009 B4): (1) the creation process ended or can no
// longer create (here: the create was never issued, or its observation is a definite exit; an UNCONFIRMED create, i.e.
// ISSUED_UNKNOWN, is never confirmed in this scope); (2) the deletion (delete exit 0 and a later listing without it) or
// the absence (listing) is observed, and the backend returned DELETED; (3) no unconfirmed observation remains for this
// lease; (4) the lease accepts the slots and the synthetic ledger records DELETE_VERIFIED. Anything else: the lease is
// RECOVERY_REQUIRED (S10 FAILED / UNKNOWN), never CLOSED.
export function deleteVmPhaseBForTests(gate: unknown): Promise<DriverStepResult> {
  const d = stateOf(gate);
  if (d === undefined) return Promise.resolve(no('DRIVER', 'driver_not_begun'));
  return serial(d, async () => {
    const backend = d.backend;
    if (backend === undefined) return no('VM_DELETED', 'not_inspected');
    const status = resourceStatus(d);
    if (status === undefined) return no('VM_DELETED', 'no_resource_intent');
    const hb = checkPhaseBHostBinding(d.lease, backend, 'S10');
    if (hb.length > 0) return no('VM_DELETED', `host_binding:${hb[0]}`);
    // HD-0014 (F-64B-11): the lease permit first, then the write-ahead ledger (TRANSITION, DELETE_REQUESTED), then the
    // effect. A refused permit writes no DELETE_REQUESTED; a ledger failure (also a partial transition) is RECOVERY_REQUIRED.
    const p10 = permit(d, 'VM_DELETED', undefined, d.vmName);
    if (isResult(p10)) return p10;
    const state = ledgerView(d.ledger)?.state;
    const toCleaning = state === 'starting' ? transition(d, 'starting', 'failed', status === 'CREATED' ? 'STOPPED_BEFORE_TARGET' : 'VM_CREATE_FAILED') && transition(d, 'failed', 'cleaning', 'CLEANUP_START') : state === 'cleaning';
    if (!toCleaning || !appendLedger(d, 'DELETE_REQUESTED', { resourceId: d.resourceId })) return ledgerRefused(d, p10, 'VM_DELETED', 'ledger_delete_request_refused');
    d.gate!.bindStepPermit(p10);
    let result: string;
    try { result = await backend.deleteTrialVm(d.resourceId); } catch { result = 'THREW'; }
    const all = observations(d);
    const createObs = all.filter((o) => o.step === 'VM_CREATED' && o.op === 'create');
    const del = all.filter((o) => o.step === 'VM_DELETED');
    const creationEnded = createObs.length === 0 || (createObs.length === 1 && createObs[0]!.result !== 'UNCONFIRMED');
    const deletionSeen = del.length > 0 && del.every((o) => o.result === 'EXITED_0') && (del.length === 1 ? del[0]!.op === 'list' : del.map((o) => o.op).join() === 'list,delete,list');
    const confirmed = creationEnded && deletionSeen && !unconfirmed(d) && result === 'DELETED';
    if (!confirmed) {
      appendLedger(d, 'DELETE_UNCONFIRMED', { resourceId: d.resourceId });
      return finish(d, p10, 'VM_DELETED', creationEnded && !unconfirmed(d) ? 'FAILED' : 'UNKNOWN');
    }
    // The lease checks the slots first (an incomplete deletion is refused there and becomes RECOVERY_REQUIRED).
    const c = completeLeaseStep(p10, 'SUCCEEDED');
    if (!c.ok) {
      appendLedger(d, 'DELETE_UNCONFIRMED', { resourceId: d.resourceId });
      return no('VM_DELETED', c.rule);
    }
    if (!appendLedger(d, 'DELETE_VERIFIED', { resourceId: d.resourceId }) || resourceStatus(d) !== 'DELETE_VERIFIED') {
      // The lease accepted the slots but the synthetic ledger did not record the deletion: never closable.
      markLeaseRecoveryRequired(d.lease, 'ledger_delete_verified_refused');
      return no('VM_DELETED', 'ledger_delete_verified_refused');
    }
    d.receipt = c.receipt;
    d.deletedReceipt = c.receipt;
    return ok('VM_DELETED', 'SUCCEEDED');
  });
}

// HD-0016 (F-64B-12): a run that never had a VM effect closes through the cancellation path. Every condition is checked
// before anything is written (any missing or inconsistent evidence refuses, nothing changes):
//   C1 the lease is CLEANUP_ONLY; C2 no cleanup target and C8 no S7 receipt (no S7 permit was ever granted); C5 no
//   UNCONFIRMED observation; C7 no create / start / delete observed by the gate; C4 the ledger was opened and has no
//   resource and nothing outstanding; C6 the ledger is in preflight / materializing / ready; C3 no pending permit (the
//   lease refuses RUN_CLOSED otherwise). Then the RUN_CLOSED permit, then the four transitions, then the completion;
//   a ledger failure on the way completes the permit FAILED and leaves the lease RECOVERY_REQUIRED (ledgerRefused).
function closeWithoutVmEffect(d: DriverState): DriverStepResult {
  const v = leaseView(d.lease);
  const seen = rvTransportObservations(d.gate);
  const ledger = ledgerView(d.ledger);
  const rule =
    v?.state !== 'CLEANUP_ONLY' ? 'no_effect_close_lease_not_cleanup_only'
    : v.cleanupTarget !== undefined || d.createdReceipt !== undefined ? 'no_effect_close_vm_creation_permitted'
    : seen === undefined || seen.some((o) => o.result === 'UNCONFIRMED') ? 'no_effect_close_unconfirmed'
    : seen.some((o) => o.op === 'create' || o.op === 'start' || o.op === 'delete') ? 'no_effect_close_vm_effect_observed'
    : ledger === undefined ? 'no_effect_close_ledger_not_opened'
    : ledger.resources.length > 0 || ledger.outstanding.length > 0 ? 'no_effect_close_ledger_not_empty'
    : ledger.state !== 'preflight' && ledger.state !== 'materializing' && ledger.state !== 'ready' ? 'no_effect_close_ledger_state'
    : undefined;
  if (rule !== undefined || ledger === undefined) return no('RUN_CLOSED', rule ?? 'no_effect_close_ledger_not_opened');
  const p11 = permit(d, 'RUN_CLOSED', undefined);
  if (isResult(p11)) return p11;
  if (!transition(d, ledger.state, 'cancelling', 'CANCEL_REQUESTED') || !transition(d, 'cancelling', 'cancelled', 'CANCEL_DONE')
    || !transition(d, 'cancelled', 'cleaning', 'CLEANUP_START') || !transition(d, 'cleaning', 'cleaned', 'CLEANUP_VERIFIED'))
    return ledgerRefused(d, p11, 'RUN_CLOSED', 'ledger_no_effect_close_refused');
  return finish(d, p11, 'RUN_CLOSED', 'SUCCEEDED');
}

export function closePhaseBForTests(gate: unknown): Promise<DriverStepResult> {
  const d = stateOf(gate);
  if (d === undefined) return Promise.resolve(no('DRIVER', 'driver_not_begun'));
  return serial(d, async () => {
    if (d.deletedReceipt === undefined) return closeWithoutVmEffect(d);
    if (ledgerView(d.ledger)?.outstanding.length !== 0) return no('RUN_CLOSED', 'deletion_not_verified');
    const p11 = permit(d, 'RUN_CLOSED', d.deletedReceipt);
    if (isResult(p11)) return p11;
    if (!transition(d, 'cleaning', 'cleaned', 'CLEANUP_VERIFIED')) return finish(d, p11, 'RUN_CLOSED', 'UNKNOWN');
    return finish(d, p11, 'RUN_CLOSED', 'SUCCEEDED');
  });
}
