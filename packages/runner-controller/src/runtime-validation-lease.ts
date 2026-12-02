// Stage 2B WP6-2 (HD-0004): the TEST-only RUNTIME_VALIDATION_1VM run lease. A leaf module: it imports only the
// authorization (grant state and bindings, limits, trusted keys), the run registry (lock / run-state sensor only), the
// host clock (issued readings) and the Lima command module (the VM name pattern). It imports no entry, readiness,
// acceptance, config-writer factory, Lima backend, transport, OS module, test helper or node: module.
//
// Authority and its limits (HDR-33, accepted in HD-0004; N-P1-12):
//   - Only TEST leases exist. There is no production lease issuer; PRODUCTION_LEASES is never written.
//   - issueTestRuntimeValidationLease is called only by runtime-validation-entry.ts (beginRuntimeValidationRun), which
//     checks and consumes the admission (checked by test/boundary.test.ts). This leaf module cannot prove by itself that
//     a grant reached it through a readiness GO admission: a caller that claims a grant directly and calls the issuer
//     gets a TEST lease without readiness. Only the static boundary rule restricts that path; it is not a defence against
//     arbitrary code running in the same runtime; a TEST lease grants no production execution, write or OS operation.
//   - The registry is a sensor (lock held, run active, nonce consumed); it is never the root of an authority.
//
// The lease, its permits and its receipts are frozen handle objects created here; their state lives in module-private
// WeakMaps. There is no class constructor, so a copy, a Proxy, an Object.create look-alike or a hand-made object is
// never a lease, a permit or a receipt. Permits connect to no production effect: in WP6-4A only the TEST-only RV
// transport and the config writer binding consume effect slots, over injected fakes and test roots.
// Lease state is one-way: EXECUTION -> CLEANUP_ONLY -> CLOSED; RECOVERY_REQUIRED (terminal) from any state.
// Closing (WP6-2 review finding F-1 / F-2): RUN_CLOSED is permitted only when no permit of the lease is outstanding;
// once RUN_CLOSED is permitted no other step except EVIDENCE_COLLECTED is permitted; after CLOSED a completion of any
// permit other than EVIDENCE_COLLECTED changes neither the state nor the completed steps.
// Effects (Stage 2B WP6-4A A1, HD-0007): a permit allows the ordered effects of its step in LEASE_EFFECT_PLAN, each
// slot once (consumeLeaseEffect). An effect slot is a single-use unit separate from the permit's issue and completion:
// the S3 permit's one slot is consumed by opening a transport; Lima commands consume the slots of S4, S7, S8 and S10.
// Consuming a slot proves only that the lease allowed it; it is not a production authority and has no effect itself.
// S7 / S10 (R1-R5): no deletion is permitted while the creation permit is outstanding (vm_creation_in_flight); once
// the deletion is requested no execution step is permitted (vm_deletion_started); a deletion that failed or whose
// result is unknown is RECOVERY_REQUIRED; a creation result arriving after the deletion request is RECOVERY_REQUIRED.
// Everything lives in memory and is lost when the runtime ends; recovery never uses a lease (durable registry and ledger).
import { isIssuedHostClockReading, type HostClockReading } from './host-clock.ts';
import { VM_NAME_PATTERN, type LimaOperation } from './lima-command.ts';
import { PrivateRunRegistry } from './run-registry.ts';
import {
  STAGE_2B_APPROVED_LIMITS,
  TRUSTED_OPERATION_KEYS,
  runtimeValidationGrantBindings,
  runtimeValidationGrantState,
} from './runtime-validation-authorization.ts';

export const LEASE_STEPS = Object.freeze([
  'TRANSPORT_READY', // S3
  'LIMA_INSPECTED', // S4
  'WRITER_OPENED', // S5
  'CONFIG_PUBLISHED', // S6
  'VM_CREATED', // S7 (the permit records the cleanup target)
  'VM_VERIFIED', // S8
  'GUEST_DONE', // S9
  'VM_DELETED', // S10 (cleanup)
  'RUN_CLOSED', // S11 (cleanup)
  'EVIDENCE_COLLECTED', // S12 (after close)
] as const);
export type LeaseStep = (typeof LEASE_STEPS)[number];
export type LeaseState = 'EXECUTION' | 'CLEANUP_ONLY' | 'CLOSED' | 'RECOVERY_REQUIRED';

const EXECUTION_STEPS: readonly LeaseStep[] = Object.freeze(['TRANSPORT_READY', 'LIMA_INSPECTED', 'WRITER_OPENED', 'CONFIG_PUBLISHED', 'VM_CREATED', 'VM_VERIFIED', 'GUEST_DONE']);
// The receipt an execution step requires as `previous` (undefined: none).
const EXECUTION_PREDECESSOR: Readonly<Partial<Record<LeaseStep, LeaseStep>>> = Object.freeze({
  LIMA_INSPECTED: 'TRANSPORT_READY',
  WRITER_OPENED: 'LIMA_INSPECTED',
  CONFIG_PUBLISHED: 'WRITER_OPENED',
  VM_CREATED: 'CONFIG_PUBLISHED',
  VM_VERIFIED: 'VM_CREATED',
  GUEST_DONE: 'VM_VERIFIED',
});
const DIGEST = /^sha256:[0-9a-f]{64}$/;

export type LeaseEffect = 'transport_open' | 'writer_open' | 'config_publish' | 'config_verify' | LimaOperation;
// Stage 2B WP6-4B1 (HD-0009 B3 / B4): how the S7 creation ended for this lease (internal; derived from the create slot
// and the reported outcome). NOT_ISSUED: no create effect was taken, so this run created no VM.
export type LeaseCreation = 'NONE' | 'NOT_ISSUED' | 'ISSUED_SUCCEEDED' | 'ISSUED_FAILED' | 'ISSUED_UNKNOWN';
export type LeaseOutcome = 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';
// The ordered effects each step's permit allows (HD-0006). A step may stop before its last slot; it never reorders,
// repeats or skips ahead. S9 (guest) has no effect in this scope (HDR-04).
export const LEASE_EFFECT_PLAN: Readonly<Record<LeaseStep, readonly LeaseEffect[]>> = Object.freeze({
  TRANSPORT_READY: Object.freeze(['transport_open'] as const),
  LIMA_INSPECTED: Object.freeze(['version', 'list'] as const),
  WRITER_OPENED: Object.freeze(['writer_open'] as const),
  CONFIG_PUBLISHED: Object.freeze(['config_publish'] as const),
  // Stage 2B WP6-4B1 (B1): the configuration published at S6 is verified (not written again) before the create.
  VM_CREATED: Object.freeze(['list', 'config_verify', 'create'] as const),
  VM_VERIFIED: Object.freeze(['start', 'list'] as const),
  GUEST_DONE: Object.freeze([] as const),
  VM_DELETED: Object.freeze(['list', 'delete', 'list'] as const),
  RUN_CLOSED: Object.freeze([] as const),
  EVIDENCE_COLLECTED: Object.freeze([] as const),
});
// The effects that name the run's VM (they must name exactly the recorded cleanup target).
const VM_EFFECTS: readonly LeaseEffect[] = Object.freeze(['create', 'start', 'delete']);

interface LeaseRecord {
  readonly origin: 'TEST';
  readonly runId: string;
  readonly nonce: string;
  readonly privateDataRoot: string;
  readonly limaHome: string;
  readonly vmConfigDigest: string;
  readonly grant: object;
  readonly registry: PrivateRunRegistry;
  readonly deadlineEpochMs: number;
  lastReading: HostClockReading;
  state: LeaseState;
  readonly requested: Set<LeaseStep>;
  readonly completed: LeaseStep[];
  // Permits granted and not yet completed (either outcome).
  readonly pending: Set<object>;
  cleanupTarget: string | undefined;
  revocation: string | undefined;
  recovery: string | undefined;
  // Stage 2B WP6-4B1 (B3): true once any effect slot was consumed; from then on SUCCEEDED needs the step's effects.
  effectBound: boolean;
  createIssued: boolean;
  creation: LeaseCreation;
}
interface PermitRecord {
  readonly lease: object;
  readonly step: LeaseStep;
  used: boolean;
  // The next effect slot of LEASE_EFFECT_PLAN[step] (single use, in order).
  slot: number;
}
interface ReceiptRecord {
  readonly lease: object;
  readonly step: LeaseStep;
  used: boolean;
}

const LEASES = new WeakMap<object, LeaseRecord>();
const TEST_LEASES = new WeakSet<object>();
// Never written in this scope (no production lease issuer exists; checked by test/boundary.test.ts).
const PRODUCTION_LEASES = new WeakSet<object>();
const PERMITS = new WeakMap<object, PermitRecord>();
const RECEIPTS = new WeakMap<object, ReceiptRecord>();
// Grants that already gave (or were refused) a lease after the claim / single-use checks passed.
const LEASED_GRANTS = new WeakSet<object>();

export interface TestLeaseInput {
  readonly grant: unknown;
  readonly runId: string;
  readonly nonce: string;
  readonly privateDataRoot: string;
  readonly limaHome: string;
  readonly vmConfigDigest: string;
  readonly registry: unknown;
  readonly reading: unknown;
}
export type LeaseIssueResult = { readonly ok: true; readonly lease: object } | { readonly ok: false; readonly rules: readonly string[] };
export type LeaseStepResult = { readonly ok: true; readonly permit: object } | { readonly ok: false; readonly rule: string };
export type LeaseCompleteResult = { readonly ok: true; readonly state: LeaseState; readonly receipt: object | undefined } | { readonly ok: false; readonly rule: string };
export type LeaseEffectResult = { readonly ok: true; readonly step: LeaseStep; readonly slot: number } | { readonly ok: false; readonly rule: string };
export interface LeaseView {
  readonly origin: 'TEST';
  readonly runId: string;
  readonly state: LeaseState;
  readonly completed: readonly LeaseStep[];
  readonly cleanupTarget: string | undefined;
  readonly revocation: string | undefined;
  readonly recovery: string | undefined;
}

const refusedIssue = (rules: readonly string[]): LeaseIssueResult => Object.freeze({ ok: false as const, rules: Object.freeze([...rules]) });
const refusedStep = (rule: string): { readonly ok: false; readonly rule: string } => Object.freeze({ ok: false as const, rule });

// The registry as a sensor: held by this session, the lease's run active, its nonce consumed. Never an authority.
function registrySense(registry: unknown, runId: string, nonce: string): 'OK' | 'registry_lock_lost' | 'registry_run_mismatch' {
  if (!(registry instanceof PrivateRunRegistry)) return 'registry_lock_lost';
  try {
    if (!registry.isHeld()) return 'registry_lock_lost';
    if (registry.activeRunId !== runId || !registry.consumedNonces().has(nonce)) return 'registry_run_mismatch';
    return 'OK';
  } catch {
    return 'registry_lock_lost';
  }
}

// TEST ONLY issuance (called by runtime-validation-entry.ts beginRuntimeValidationRun only; boundary-checked).
export function issueTestRuntimeValidationLease(input: TestLeaseInput): LeaseIssueResult {
  if (typeof input !== 'object' || input === null) return refusedIssue(['lease_input_invalid']);
  const grant = input.grant;
  // I1: the grant was issued by the authorization and claimed (by the admission).
  if (runtimeValidationGrantState(grant) !== 'CLAIMED') return refusedIssue(['grant_not_claimed']);
  const g = grant as { readonly runId: string; readonly nonce: string };
  // I4: one lease per grant. Recorded as soon as the claim and single-use checks pass, also if a later check fails.
  if (LEASED_GRANTS.has(grant as object)) return refusedIssue(['grant_already_leased']);
  LEASED_GRANTS.add(grant as object);
  const bindings = runtimeValidationGrantBindings(grant);
  if (bindings === undefined) return refusedIssue(['grant_not_claimed']);
  const rules: string[] = [];
  // I2: run identity.
  if (input.runId !== g.runId || input.nonce !== g.nonce) rules.push('grant_identity_mismatch');
  // I3: the signed private data root.
  if (input.privateDataRoot !== bindings.expected.privateDataRoot) rules.push('grant_root_mismatch');
  // I5: an issued clock reading, not before the authorization's own reading.
  const reading = input.reading;
  if (!isIssuedHostClockReading(reading) || reading.epochMs - reading.uncertaintyMs < bindings.clock.epochMs - bindings.clock.uncertaintyMs) rules.push('lease_clock_invalid');
  // I6: the registry sensor.
  const sense = registrySense(input.registry, input.runId, input.nonce);
  if (sense === 'registry_lock_lost') rules.push('registry_not_held');
  else if (sense === 'registry_run_mismatch') rules.push('registry_run_mismatch');
  // I7: the verified configuration digest.
  if (typeof input.vmConfigDigest !== 'string' || !DIGEST.test(input.vmConfigDigest)) rules.push('config_digest_invalid');
  // I8: a TEST lease never comes from a grant verified by a trusted (production) operation key.
  if (TRUSTED_OPERATION_KEYS.includes(bindings.anchor)) rules.push('trusted_key_grant_not_test');
  if (typeof input.limaHome !== 'string' || !input.limaHome.startsWith('/')) rules.push('lima_home_invalid');
  if (rules.length > 0) return refusedIssue(rules);
  const lease = Object.freeze({ lease: 'RUNTIME_VALIDATION_1VM_TEST_LEASE' });
  LEASES.set(lease, {
    origin: 'TEST', runId: input.runId, nonce: input.nonce, privateDataRoot: input.privateDataRoot, limaHome: input.limaHome, vmConfigDigest: input.vmConfigDigest,
    grant: grant as object, registry: input.registry as PrivateRunRegistry,
    // HDR-35 is not resolved: the grant bindings carry no notAfter, so the deadline is the run budget from the
    // authorization's own clock reading.
    deadlineEpochMs: bindings.clock.epochMs + STAGE_2B_APPROVED_LIMITS.runBudgetMs,
    lastReading: reading as HostClockReading, state: 'EXECUTION', requested: new Set(), completed: [], pending: new Set(), cleanupTarget: undefined, revocation: undefined, recovery: undefined,
    effectBound: false, createIssued: false, creation: 'NONE',
  });
  TEST_LEASES.add(lease);
  return Object.freeze({ ok: true as const, lease });
}

function revoke(r: LeaseRecord, reason: string): void {
  if (r.state === 'EXECUTION') {
    r.state = 'CLEANUP_ONLY';
    r.revocation ??= reason;
  }
}
function toRecovery(r: LeaseRecord, reason: string): void {
  if (r.state !== 'RECOVERY_REQUIRED') {
    r.state = 'RECOVERY_REQUIRED';
    r.recovery ??= reason;
  }
}
// An ordering / identity / single-use violation: refused, and an executing lease loses its execution authority.
function violation(r: LeaseRecord, rule: string): { readonly ok: false; readonly rule: string } {
  revoke(r, rule);
  return refusedStep(rule);
}

export function requestLeaseStep(lease: unknown, step: LeaseStep, ctx: { readonly previous?: unknown; readonly reading: unknown; readonly target?: string }): LeaseStepResult {
  const r = typeof lease === 'object' && lease !== null ? LEASES.get(lease) : undefined;
  if (r === undefined) return refusedStep('lease_not_issued');
  if (!(LEASE_STEPS as readonly string[]).includes(step)) return violation(r, 'step_unknown');
  const execution = EXECUTION_STEPS.includes(step);
  // State.
  if (r.state === 'RECOVERY_REQUIRED') return refusedStep('lease_recovery_required');
  if (step === 'EVIDENCE_COLLECTED') {
    if (r.state !== 'CLOSED') return violation(r, 'step_out_of_order');
  } else if (r.state === 'CLOSED') return refusedStep('lease_closed');
  if (execution && r.state === 'CLEANUP_ONLY') return refusedStep('lease_execution_revoked');
  // Closing: once RUN_CLOSED is permitted, only EVIDENCE_COLLECTED may follow (RUN_CLOSED itself: single use below).
  if (step !== 'EVIDENCE_COLLECTED' && step !== 'RUN_CLOSED' && r.requested.has('RUN_CLOSED')) return violation(r, 'lease_closing');
  // R4: once the deletion is requested, no execution step is permitted.
  if (execution && r.requested.has('VM_DELETED')) return violation(r, 'vm_deletion_started');
  // The registry sensor (lock lost or another run: recovery, never a cleanup decided here).
  const sense = registrySense(r.registry, r.runId, r.nonce);
  if (sense !== 'OK') {
    toRecovery(r, sense);
    return refusedStep(sense);
  }
  // Time.
  const reading = ctx?.reading;
  if (!isIssuedHostClockReading(reading)) return violation(r, 'lease_clock_invalid');
  if (reading.epochMs < r.lastReading.epochMs || reading.monotonicNs < r.lastReading.monotonicNs) return violation(r, 'lease_clock_regressed');
  if (execution && reading.epochMs + reading.uncertaintyMs >= r.deadlineEpochMs) return violation(r, 'lease_expired');
  // The required previous receipt.
  const required: LeaseStep | undefined =
    execution ? EXECUTION_PREDECESSOR[step]
    : step === 'VM_DELETED' ? undefined
    : step === 'RUN_CLOSED' ? (r.cleanupTarget !== undefined ? 'VM_DELETED' : undefined)
    : 'RUN_CLOSED';
  const previous = ctx.previous;
  let receipt: ReceiptRecord | undefined;
  if (required === undefined) {
    if (previous !== undefined) return violation(r, 'step_out_of_order');
  } else {
    if (previous === undefined) return violation(r, 'step_out_of_order');
    receipt = typeof previous === 'object' && previous !== null ? RECEIPTS.get(previous) : undefined;
    if (receipt === undefined) return violation(r, 'receipt_not_issued');
    if (receipt.lease !== lease) return violation(r, 'receipt_not_for_run');
    if (receipt.used) return violation(r, 'receipt_already_used');
    if (receipt.step !== required) return violation(r, 'step_out_of_order');
  }
  // Single use of every step.
  if (r.requested.has(step)) return violation(r, 'step_already_requested');
  // The cleanup target: recorded when VM creation is permitted, and the only VM a deletion may name.
  if (step === 'VM_CREATED' && (typeof ctx.target !== 'string' || !VM_NAME_PATTERN.test(ctx.target))) return violation(r, 'vm_target_invalid');
  if (step === 'VM_DELETED') {
    if (r.cleanupTarget === undefined) return refusedStep('no_cleanup_target');
    if (ctx.target !== r.cleanupTarget) return refusedStep('cleanup_target_mismatch');
    // R1: no deletion while the creation is in flight (refused; nothing consumed, request again after S7 completes).
    for (const pending of r.pending) if (PERMITS.get(pending)?.step === 'VM_CREATED') return refusedStep('vm_creation_in_flight');
  }
  // The close waits for every outstanding permit (complete it SUCCEEDED or FAILED first); nothing is consumed here.
  if (step === 'RUN_CLOSED' && r.pending.size > 0) return violation(r, 'permits_outstanding');
  // Granted.
  if (receipt !== undefined) receipt.used = true;
  r.requested.add(step);
  r.lastReading = reading;
  if (step === 'VM_CREATED') r.cleanupTarget = ctx.target;
  const permit = Object.freeze({ permit: step });
  PERMITS.set(permit, { lease: lease as object, step, used: false, slot: 0 });
  r.pending.add(permit);
  return Object.freeze({ ok: true as const, permit });
}

// Stage 2B WP6-4B1 (B3 / B4): the effect slots a SUCCEEDED step must have consumed on an effect-bound lease. S10: the
// whole deletion (list, delete, list) unless the run created no VM it does not know about: a create never issued
// (NOT_ISSUED) or one that definitely failed (ISSUED_FAILED) may close on the listing alone (absence by listing).
// After ISSUED_SUCCEEDED or ISSUED_UNKNOWN only the whole deletion counts; the driver adds the rest of HD-0008 §2.
function effectsComplete(r: LeaseRecord, p: PermitRecord): boolean {
  const plan = LEASE_EFFECT_PLAN[p.step];
  if (p.step === 'VM_DELETED') return p.slot === plan.length || (p.slot === 1 && (r.creation === 'NOT_ISSUED' || r.creation === 'ISSUED_FAILED'));
  return p.slot === plan.length;
}

// One effect slot of an outstanding permit of this lease (A1). Checked on every call: the permit was issued for this
// lease and is not completed; the lease state, the registry sensor (run identity and lock), the clock and, for an
// execution step, the deadline; the next slot of the step's plan; for a VM effect, exactly the recorded cleanup
// target. A violation shrinks the lease (CLEANUP_ONLY); a lost lock or another run is RECOVERY_REQUIRED.
export function consumeLeaseEffect(permit: unknown, lease: unknown, effect: LeaseEffect, ctx: { readonly reading: unknown; readonly vmName?: string }): LeaseEffectResult {
  const p = typeof permit === 'object' && permit !== null ? PERMITS.get(permit) : undefined;
  if (p === undefined) return refusedStep('permit_not_issued');
  const r = LEASES.get(p.lease)!;
  if (lease !== p.lease) return violation(r, 'permit_not_for_lease');
  if (r.state === 'RECOVERY_REQUIRED') return refusedStep('lease_recovery_required');
  if (r.state === 'CLOSED') return refusedStep('lease_closed');
  if (p.used || !r.pending.has(permit as object)) return violation(r, 'permit_already_used');
  const execution = EXECUTION_STEPS.includes(p.step);
  if (execution && r.state === 'CLEANUP_ONLY') return refusedStep('lease_execution_revoked');
  const sense = registrySense(r.registry, r.runId, r.nonce);
  if (sense !== 'OK') {
    toRecovery(r, sense);
    return refusedStep(sense);
  }
  const reading = ctx?.reading;
  if (!isIssuedHostClockReading(reading)) return violation(r, 'lease_clock_invalid');
  if (reading.epochMs < r.lastReading.epochMs || reading.monotonicNs < r.lastReading.monotonicNs) return violation(r, 'lease_clock_regressed');
  if (execution && reading.epochMs + reading.uncertaintyMs >= r.deadlineEpochMs) return violation(r, 'lease_expired');
  const plan = LEASE_EFFECT_PLAN[p.step];
  if (p.slot >= plan.length) return violation(r, 'effect_plan_exhausted');
  if (plan[p.slot] !== effect) return violation(r, 'effect_out_of_order');
  if (VM_EFFECTS.includes(effect) ? ctx.vmName !== r.cleanupTarget || r.cleanupTarget === undefined : ctx.vmName !== undefined) return violation(r, 'effect_target_mismatch');
  const slot = p.slot;
  p.slot += 1;
  r.lastReading = reading;
  r.effectBound = true;
  if (effect === 'create') r.createIssued = true;
  return Object.freeze({ ok: true as const, step: p.step, slot });
}

export function completeLeaseStep(permit: unknown, outcome: LeaseOutcome): LeaseCompleteResult {
  const p = typeof permit === 'object' && permit !== null ? PERMITS.get(permit) : undefined;
  if (p === undefined) return refusedStep('permit_not_issued');
  if (p.used) return refusedStep('permit_already_used');
  p.used = true;
  const r = LEASES.get(p.lease)!;
  r.pending.delete(permit as object);
  if (r.state === 'RECOVERY_REQUIRED') return refusedStep('lease_recovery_required');
  // After CLOSED only the evidence step completes; a late permit changes neither the state nor the completed steps.
  if (r.state === 'CLOSED' && p.step !== 'EVIDENCE_COLLECTED') return refusedStep('lease_closed');
  const sense = registrySense(r.registry, r.runId, r.nonce);
  if (sense !== 'OK') {
    toRecovery(r, sense);
    return refusedStep(sense);
  }
  // R5 (defence; unreachable while R1 and R4 hold): a creation result after the deletion request is RECOVERY_REQUIRED.
  if (p.step === 'VM_CREATED' && r.requested.has('VM_DELETED')) {
    toRecovery(r, 'vm_created_after_deletion_request');
    return refusedStep('vm_created_after_deletion_request');
  }
  // Stage 2B WP6-4B1 (B3): on a lease bound to effects, SUCCEEDED needs the step's required effect slots. Consuming a
  // slot is not success; it is the necessary part the lease can check (the rest is the driver's, HD-0009 B3 / B4).
  if (outcome === 'SUCCEEDED' && r.effectBound && !effectsComplete(r, p)) {
    if (p.step === 'VM_CREATED') r.creation = r.createIssued ? 'ISSUED_UNKNOWN' : 'NOT_ISSUED';
    if (p.step === 'VM_DELETED' || p.step === 'RUN_CLOSED') toRecovery(r, 'effects_incomplete');
    else revoke(r, 'effects_incomplete');
    return refusedStep('effects_incomplete');
  }
  if (p.step === 'VM_CREATED') {
    r.creation = !r.createIssued ? 'NOT_ISSUED' : outcome === 'SUCCEEDED' ? 'ISSUED_SUCCEEDED' : outcome === 'FAILED' ? 'ISSUED_FAILED' : 'ISSUED_UNKNOWN';
  }
  if (outcome !== 'SUCCEEDED') {
    if (outcome !== 'FAILED' && outcome !== 'UNKNOWN') return violation(r, 'outcome_invalid');
    const tag = outcome === 'FAILED' ? 'failed' : 'unknown';
    // R3: a deletion (or a close) that failed or whose result is unknown is RECOVERY_REQUIRED; an execution step that
    // failed or is unknown shrinks the lease (a VM creation keeps its cleanup target, so S10 stays mandatory).
    if (p.step === 'VM_DELETED' || p.step === 'RUN_CLOSED') toRecovery(r, `${p.step}_${tag}`);
    else if (EXECUTION_STEPS.includes(p.step)) revoke(r, `${p.step}_${tag}`);
    return Object.freeze({ ok: true as const, state: r.state, receipt: undefined });
  }
  r.completed.push(p.step);
  if (p.step === 'RUN_CLOSED') r.state = 'CLOSED';
  const receipt = Object.freeze({ receipt: p.step });
  RECEIPTS.set(receipt, { lease: p.lease, step: p.step, used: false });
  return Object.freeze({ ok: true as const, state: r.state, receipt });
}

export function revokeLeaseExecution(lease: unknown, reason: string): LeaseState | undefined {
  const r = typeof lease === 'object' && lease !== null ? LEASES.get(lease) : undefined;
  if (r === undefined) return undefined;
  revoke(r, typeof reason === 'string' && reason.length > 0 ? reason : 'revoked');
  return r.state;
}

export function markLeaseRecoveryRequired(lease: unknown, reason: string): LeaseState | undefined {
  const r = typeof lease === 'object' && lease !== null ? LEASES.get(lease) : undefined;
  if (r === undefined) return undefined;
  toRecovery(r, typeof reason === 'string' && reason.length > 0 ? reason : 'recovery_required');
  return r.state;
}

// Read only: a frozen copy without the grant, the registry, permits or receipts.
export function leaseView(lease: unknown): LeaseView | undefined {
  const r = typeof lease === 'object' && lease !== null ? LEASES.get(lease) : undefined;
  if (r === undefined) return undefined;
  return Object.freeze({ origin: r.origin, runId: r.runId, state: r.state, completed: Object.freeze([...r.completed]), cleanupTarget: r.cleanupTarget, revocation: r.revocation, recovery: r.recovery });
}

export function isTestLease(v: unknown): boolean {
  return typeof v === 'object' && v !== null && TEST_LEASES.has(v);
}

// Always false in this scope: no production lease can be issued.
export function isProductionLease(v: unknown): boolean {
  return typeof v === 'object' && v !== null && PRODUCTION_LEASES.has(v);
}

export function isLeaseReceipt(receipt: unknown, lease: unknown, step: LeaseStep): boolean {
  const r = typeof receipt === 'object' && receipt !== null ? RECEIPTS.get(receipt) : undefined;
  return r !== undefined && r.lease === lease && r.step === step;
}
