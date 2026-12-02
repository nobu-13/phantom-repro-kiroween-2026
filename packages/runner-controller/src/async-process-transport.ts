// Asynchronous real Lima transport (B2 async boundary hardening; code only). The only transport a real run may use:
// the synchronous RealLimaTransport can no longer be built for production (sync_transport_retired).
// It builds the same ProcessRunSpec as the synchronous transport (argv only, no shell, stdin ignored, the fixed
// environment from buildLimaCommand, bounded time and output), passes the run cancellation for cancellable commands and
// classifies the adapter's report into a closed reason:
//   - not cancelled: classifyProcessOutcome (unchanged rules);
//   - cancelled and reaped (or never started): CANCELLED, result { status: 'CANCELLED' } (never a success);
//   - cancelled and not reaped: REAP_UNCONFIRMED (FAILED_TO_RUN); the process may still exist.
// Every command that ended REAP_UNCONFIRMED is counted (unconfirmedProcesses); the backend then refuses to confirm any
// deletion (unreaped_process_present), so the run cannot end `cleaned` while a child may be alive.
//
// Construction:
//   fromExecutionDecision: REAL_EXECUTION_ENABLED, an AUTHORIZED production decision AND an approved OS adapter
//                          (transport-authority.ts; the set is empty in this scope). Never possible here.
//   withTestAdapter:       an adapter registered by src/testing/ (fakes only).
//   fromReferenceProbePermit (HD-0031 C6, REAL_GATED_PROBE only): REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, an issued,
//                          unconsumed PRODUCTION Reference Probe permit with no transport bound yet AND an approved OS
//                          adapter. Never possible here (the switch is false and no production permit can be issued).
//
// HD-0029 WP-C C2 (transfer supervision, code only): a guest transfer command (op copy-in / agent, candidate-lima-transfer.ts)
// is accepted only by a transport over a registered TEST process adapter, with a Transfer Scope attached before its first
// command (attachTransferScope) and a durable ownership journal; the scope reserves the exact command synchronously,
// before the first await, and records its outcome. A REAL_GATED transport never accepts a transfer (no scope can be
// attached to it in this scope). Lima commands are unchanged; the scope only observes start / delete of its own VM.
// HD-0031 C6: a REAL_GATED_PROBE transport accepts a transfer only with a PRODUCTION scope bound to the same PRODUCTION
// permit as the transport, over an approved adapter, while REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED; a TEST scope never
// attaches to it and a PRODUCTION scope never attaches to a TEST transport. REAL_GATED is unchanged (never a transfer).
import { isPlainDataRecord } from './canonical-digest.ts';
import { isExecutionDecisionAuthorized, REAL_EXECUTION_ENABLED } from './execution-gate.ts';
import type { LimaCommand, LimaCommandContext, TransportResult } from './lima-command.ts';
import { MAX_COMMAND_OUTPUT_BYTES } from './lima-command.ts';
import { classifyProcessOutcome, commandMatchesContext, STOP_POLICY, type ProcessClassification, type ProcessReason, type ProcessRunSpec } from './process-transport.ts';
import { SupervisedAsyncProcessAdapter, lifecyclePrimitiveOf, type AsyncProcessAdapter, type SupervisedRun, type SupervisorCancellation, type OwnershipJournal } from './async-process-supervisor.ts';
import { isApprovedProcessAdapter, isTestProcessAdapter } from './transport-authority.ts';
import type { TransferCommand } from './candidate-lima-transfer.ts';
import { REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, bindReferenceProbePermit, referenceProbePermitBoundTo, referenceProbePermitFacts, referenceProbeProductionChainRule } from './reference-probe-permit.ts';
import { bindTransferScope, completeTransfer, isTransferCommandShape, noteLimaCommandIssued, noteLimaCommandResult, reserveTransfer, transferScopeBoundTo, transferScopeOrigin, transferScopePermit, type TransferOutcome } from './transfer-scope.ts';

export type AsyncTransportAuthority = 'REAL_GATED' | 'REAL_WITH_TEST_ADAPTER' | 'REAL_GATED_PROBE';

// HD-0031 C6: the rule for a REAL_GATED_PROBE transport to accept a scope or a transfer. Pure over its facts; the
// transport passes REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED (checked statically), the tests other values.
export function referenceProbeTransferRule(f: { readonly enabled: boolean; readonly permit: unknown; readonly transport: object; readonly scope: unknown; readonly adapterApproved: boolean }): string | undefined {
  const facts = referenceProbePermitFacts(f.permit);
  return f.enabled !== true ? 'probe_transport_authority_not_enabled'
    : facts === undefined || facts.origin !== 'PRODUCTION' ? 'production_permit_required'
    : !f.adapterApproved ? 'adapter_not_approved'
    : !referenceProbePermitBoundTo(f.permit, 'transport', f.transport) ? 'transport_not_bound_to_permit'
    : transferScopeOrigin(f.scope) !== 'PRODUCTION' ? 'production_scope_required'
    : transferScopePermit(f.scope) !== f.permit || !referenceProbePermitBoundTo(f.permit, 'scope', f.scope) ? 'scope_not_bound_to_permit'
    : undefined;
}

// HD-0032 C6 final hardening: the rule the Lima backend applies to a REAL_GATED_PROBE transport, on its own and never
// through the Smoke / REAL_GATED rule (backendTransportRule): the switch, an issued PRODUCTION permit, an approved
// adapter and this transport bound to that permit. Pure over its facts; probeBackendRule passes
// REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED (checked statically), the tests other values.
// HD-0033 (WP-D HA-1 P2): an attached, unsealed Execution Fence is required as well. `fenceAttached` only says that a
// fence is attached; it never proves that the fence is the one the run watchdog seals (the orchestrator checks that
// identity itself, executionFenceIs).
export function referenceProbeBackendTransportRule(f: { readonly enabled: boolean; readonly fenceAttached: boolean; readonly fenceSealed: boolean; readonly permit: unknown; readonly transport: object; readonly adapterApproved: boolean }): string | undefined {
  const facts = referenceProbePermitFacts(f.permit);
  return f.enabled !== true ? 'probe_transport_authority_not_enabled'
    : f.fenceAttached !== true ? 'execution_fence_not_attached'
    : f.fenceSealed !== false ? 'execution_fence_sealed'
    : facts === undefined || facts.origin !== 'PRODUCTION' ? 'production_permit_required'
    : !f.adapterApproved ? 'adapter_not_approved'
    : !referenceProbePermitBoundTo(f.permit, 'transport', f.transport) ? 'transport_not_bound_to_permit'
    : undefined;
}

// HD-0032 C6 final hardening: the Execution Fence of one Reference Probe run. Sealed once, never reopened: by the
// orchestrator's hard deadline, or by an attached transport when it sees an unconfirmed process ownership. A transport
// with a sealed fence accepts no new command (Lima or transfer); the probe slot guard starts no VM step. Only an object
// constructed here is a fence (private field), so a copy or a Proxy is refused by attachExecutionFence.
export class ExecutionFence {
  #reason: string | undefined;
  static isFence(v: unknown): v is ExecutionFence {
    return typeof v === 'object' && v !== null && #reason in v;
  }
  // Seals the fence; the first reason is kept. Idempotent.
  seal(reason: string): void {
    if (this.#reason === undefined) this.#reason = typeof reason === 'string' && reason.length > 0 ? reason : 'sealed';
  }
  get sealed(): boolean {
    return this.#reason !== undefined;
  }
  get reason(): string | undefined {
    return this.#reason;
  }
}

export interface AsyncClassification extends ProcessClassification {
  // The primitive that produced the lifecycle record, when the adapter's report was an issued supervisor record.
  readonly lifecyclePrimitive: object | undefined;
  // The issued supervisor record itself (undefined for hand-made reports).
  readonly lifecycle: SupervisedRun | undefined;
}

// Reasons after which a child process (or its group, or its handles) may still exist. ADAPTER_THREW is included: an
// adapter that threw may have started a child before it threw.
export const PROCESS_OWNERSHIP_UNCONFIRMED_REASONS: readonly ProcessReason[] = Object.freeze(['REAP_UNCONFIRMED', 'CHILD_STATE_UNKNOWN', 'GROUP_STATE_UNCONFIRMED', 'RELEASE_FAILED', 'ADAPTER_THREW']);

const OUTCOME_FIELDS = 'elapsedMs,exit,killSent,reaped,started,stderr,stderrTruncated,stdout,stdoutTruncated,termSent,timedOut';
const REPORT_FIELDS = 'cancelled,childState,groupState,handleState,outcome,outputOk,trace';
const failedWith = (reason: ProcessReason, raw: unknown): AsyncClassification => {
  const primitive = lifecyclePrimitiveOf(raw);
  return Object.freeze({ reason, result: Object.freeze({ status: 'FAILED_TO_RUN' as const }), lifecyclePrimitive: primitive, lifecycle: primitive === undefined ? undefined : (raw as SupervisedRun) });
};
const failed = (reason: ProcessReason): AsyncClassification => failedWith(reason, undefined);

// Classifies { outcome, cancelled, childState, groupState, outputOk, releaseOk, trace } reported by an async adapter.
export function classifyAsyncReport(spec: ProcessRunSpec, raw: unknown): AsyncClassification {
  if (!isPlainDataRecord(raw) || Object.keys(raw).sort().join(',') !== REPORT_FIELDS) return failed('ADAPTER_CONTRACT_VIOLATION');
  if (typeof raw.cancelled !== 'boolean' || typeof raw.outputOk !== 'boolean' || !['RELEASED', 'OBSERVER_RETAINED', 'RELEASE_FAILED', 'NOT_APPLICABLE'].includes(raw.handleState as string) || !Array.isArray(raw.trace)) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  if (!['NO_CHILD', 'REAPED', 'UNKNOWN'].includes(raw.childState as string) || !['GONE', 'ALIVE', 'UNKNOWN', 'NOT_APPLICABLE'].includes(raw.groupState as string)) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  const lifecyclePrimitive = lifecyclePrimitiveOf(raw);
  const lifecycle = lifecyclePrimitive === undefined ? undefined : (raw as unknown as SupervisedRun);
  const o = raw.outcome;
  if (!isPlainDataRecord(o) || Object.keys(o).sort().join(',') !== OUTCOME_FIELDS) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  const bools = [o.started, o.timedOut, o.termSent, o.killSent, o.reaped, o.stdoutTruncated, o.stderrTruncated];
  if (!bools.every((b) => typeof b === 'boolean') || typeof o.stdout !== 'string' || typeof o.stderr !== 'string') return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  if (typeof o.elapsedMs !== 'number' || !Number.isSafeInteger(o.elapsedMs) || o.elapsedMs < 0) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  if (o.exit !== null && !(isPlainDataRecord(o.exit) && (Object.keys(o.exit).join(',') === 'code' || Object.keys(o.exit).join(',') === 'signal'))) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  // Ownership first: an unreleased handle, a child that may exist, or surviving group members are never a success.
  // Handle lifecycle: a started child must have been released (or its observer retained because it is not reaped).
  if ((o.started === true) === (raw.handleState === 'NOT_APPLICABLE')) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  if (raw.childState === 'REAPED' && raw.handleState === 'OBSERVER_RETAINED') return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  if (raw.handleState === 'RELEASE_FAILED') return failedWith('RELEASE_FAILED', raw);
  if (raw.childState === 'UNKNOWN') return failedWith(o.started === true ? 'REAP_UNCONFIRMED' : 'CHILD_STATE_UNKNOWN', raw);
  if (raw.childState === 'NO_CHILD' && (o.started !== false || raw.groupState !== 'NOT_APPLICABLE')) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  if (raw.childState === 'REAPED' && (o.started !== true || o.reaped !== true || o.exit === null)) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  if (raw.childState === 'REAPED' && raw.groupState !== 'GONE') return failedWith('GROUP_STATE_UNCONFIRMED', raw);
  if (raw.outputOk !== true) return failedWith('OUTPUT_UNAVAILABLE', raw);
  if (raw.cancelled !== true) {
    const c = classifyProcessOutcome(spec, o);
    return Object.freeze({ ...c, lifecyclePrimitive, lifecycle });
  }
  // Cancelled: the same field discipline as classifyProcessOutcome, without timeout facts.
  if (o.timedOut === true) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  if (o.started !== true) {
    if (o.exit !== null || o.termSent === true || o.killSent === true || o.reaped === true || o.stdout !== '' || o.stderr !== '') return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
    return Object.freeze({ reason: 'CANCELLED' as const, result: Object.freeze({ status: 'CANCELLED' as const }), lifecyclePrimitive, lifecycle });
  }
  if (o.killSent === true && o.termSent !== true) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  if (Buffer.byteLength(o.stdout as string, 'utf8') > spec.maxStdoutBytes || Buffer.byteLength(o.stderr as string, 'utf8') > spec.maxStderrBytes) return failedWith('ADAPTER_CONTRACT_VIOLATION', raw);
  return Object.freeze({ reason: 'CANCELLED' as const, result: Object.freeze({ status: 'CANCELLED' as const }), lifecyclePrimitive, lifecycle });
}

// Stage 2B WP6-1c (N-P1-11): a TypeScript `private constructor` is not private at run time; `new` from JavaScript (or
// through a cast) would reach it. This module-private token (never exported, never stored on an object, not a
// registered Symbol.for key) is the only value the constructor accepts, and only the three reviewed factories below hold
// it (HD-0031 C6 added the third, fromReferenceProbePermit, REAL_GATED_PROBE only). A construction without it throws before the constructor body assigns any authority, so the half-initialised object
// never escapes.
const CONSTRUCT = Symbol('async-real-lima-transport');

export class AsyncRealLimaTransport {
  readonly kind = 'real' as const;
  readonly #adapter: AsyncProcessAdapter;
  readonly #context: LimaCommandContext;
  readonly #decision: unknown;
  readonly #classifications: AsyncClassification[] = [];
  // Stage 2B WP6-1a: the authority is a private field set once by the two factories below. Only an object constructed
  // by this class has the field, so a copy, a Proxy or an Object.create(prototype) look-alike has no authority.
  readonly #authority: AsyncTransportAuthority;
  // HD-0029 C2: the Transfer Scope attached once before the first command (TEST adapters only); undefined otherwise.
  #transferScope: object | undefined;
  // HD-0029 C2-F1: set synchronously on entry to run(), before any check or await, so that a command still in flight
  // (no classification recorded yet) already closes the attachment of a scope or an ownership journal.
  #commandStarted = false;
  // HD-0032 C6: the run's Execution Fence, attached once before the first command (Reference Probe runs only).
  #fence: ExecutionFence | undefined;

  private constructor(token: symbol, adapter: AsyncProcessAdapter, context: LimaCommandContext, decision: unknown, authority: AsyncTransportAuthority) {
    if (token !== CONSTRUCT) throw new Error('async_real_lima_transport_constructed_outside_factory');
    this.#adapter = adapter;
    this.#context = context;
    this.#decision = decision;
    this.#authority = authority;
  }

  static fromExecutionDecision(adapter: AsyncProcessAdapter, context: LimaCommandContext, decision: unknown): AsyncRealLimaTransport {
    if (!REAL_EXECUTION_ENABLED || !isExecutionDecisionAuthorized(decision) || !isApprovedProcessAdapter(adapter)) throw new Error('real_transport_not_authorized');
    return new AsyncRealLimaTransport(CONSTRUCT, adapter, context, decision, 'REAL_GATED');
  }

  static withTestAdapter(adapter: AsyncProcessAdapter, context: LimaCommandContext): AsyncRealLimaTransport {
    if (!isTestProcessAdapter(adapter)) throw new Error('process_adapter_not_registered_for_tests');
    return new AsyncRealLimaTransport(CONSTRUCT, adapter, context, undefined, 'REAL_WITH_TEST_ADAPTER');
  }

  // HD-0031 C6: REAL_GATED_PROBE only. Refused while REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED is false (always here).
  static fromReferenceProbePermit(adapter: AsyncProcessAdapter, context: LimaCommandContext, permit: unknown): AsyncRealLimaTransport {
    const facts = referenceProbePermitFacts(permit);
    const rule = referenceProbeProductionChainRule({ enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, permit,
      facts: [isApprovedProcessAdapter(adapter) ? undefined : 'adapter_not_approved', facts?.bound.transport === true ? 'permit_transport_already_bound' : undefined] });
    if (rule !== undefined) throw new Error('real_transport_not_authorized');
    const transport = new AsyncRealLimaTransport(CONSTRUCT, adapter, context, permit, 'REAL_GATED_PROBE');
    if (bindReferenceProbePermit(permit, 'transport', transport, 'PRODUCTION') !== undefined) throw new Error('real_transport_not_authorized');
    return transport;
  }

  // Brand-checked read of the private authority (undefined for anything not constructed by this class). HD-0031 C6: a
  // REAL_GATED_PROBE transport reads as undefined here, so no existing consumer (the Lima backend's transport rule, the
  // evidence classification) ever treats it as REAL_GATED or as a TEST transport: the backend refuses it
  // (transport_not_authorized). Enabling it needs its own reviewed change.
  static authorityOf(t: unknown): 'REAL_GATED' | 'REAL_WITH_TEST_ADAPTER' | undefined {
    if (typeof t !== 'object' || t === null || !(#authority in t)) return undefined;
    const a = (t as AsyncRealLimaTransport).#authority;
    return a === 'REAL_GATED_PROBE' ? undefined : a;
  }

  // HD-0031 C6: true only for a REAL_GATED_PROBE transport constructed by fromReferenceProbePermit.
  static isReferenceProbeTransport(t: unknown): boolean {
    return typeof t === 'object' && t !== null && #authority in t && (t as AsyncRealLimaTransport).#authority === 'REAL_GATED_PROBE';
  }

  // HD-0032 C6: the backend's decision for a REAL_GATED_PROBE transport (never the Smoke / REAL_GATED rule).
  static probeBackendRule(t: unknown): string | undefined {
    if (!AsyncRealLimaTransport.isReferenceProbeTransport(t)) return 'not_a_probe_transport';
    const x = t as AsyncRealLimaTransport;
    return referenceProbeBackendTransportRule({ enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, fenceAttached: x.#fence !== undefined, fenceSealed: x.#fence?.sealed === true,
      permit: x.#decision, transport: x, adapterApproved: isApprovedProcessAdapter(x.#adapter) });
  }

  // HD-0033 (WP-D HA-1 P2): true only when exactly this fence instance is attached to this transport (a copy, a Proxy or
  // another fence is never the attached one).
  executionFenceIs(fence: unknown): boolean {
    return this.#fence !== undefined && ExecutionFence.isFence(fence) && this.#fence === fence;
  }

  // HD-0032 C6: attaches the run's Execution Fence, once, before the first command. False otherwise.
  attachExecutionFence(fence: unknown): boolean {
    if (!ExecutionFence.isFence(fence) || this.#fence !== undefined || this.#commandStarted || this.#classifications.length !== 0) return false;
    this.#fence = fence;
    return true;
  }

  // HD-0032 C6: true when the attached fence is sealed, or is sealed now because a process ownership is unconfirmed
  // (a child, its group or an ownership record may still exist): no new command may start then.
  #fenceClosed(): boolean {
    const fence = this.#fence;
    if (fence === undefined) return false;
    if (!fence.sealed && this.unconfirmedProcesses + this.unresolvedOwnerships > 0) fence.seal('process_ownership_unconfirmed');
    return fence.sealed;
  }

  // A copy: callers cannot add or change classifications.
  get classifications(): readonly AsyncClassification[] {
    return Object.freeze([...this.#classifications]);
  }

  // Commands after which a child, its group or its handles may still exist (see PROCESS_OWNERSHIP_UNCONFIRMED_REASONS).
  get unconfirmedProcesses(): number {
    return this.#classifications.filter((c) => PROCESS_OWNERSHIP_UNCONFIRMED_REASONS.includes(c.reason)).length;
  }

  // Ownership records of the supervising adapter that are not resolved (late starts, unreaped children, groups not
  // proven gone). Any such record keeps the run from being cleaned.
  get unresolvedOwnerships(): number {
    return this.#adapter instanceof SupervisedAsyncProcessAdapter ? this.#adapter.ownership.unresolved().length : 0;
  }

  // B2 durable ownership final safety: attaches the run's durable ownership journal to the supervising adapter, once,
  // before its first command. False when there is no supervising adapter or the journal cannot be attached.
  attachOwnershipJournal(journal: OwnershipJournal): boolean {
    return this.#adapter instanceof SupervisedAsyncProcessAdapter && !this.#commandStarted && this.#classifications.length === 0 && this.#adapter.ownership.attachJournal(journal);
  }

  // HD-0029 C2: attaches a Transfer Scope, once, before the first command, only to a transport over a registered TEST
  // process adapter (never to a REAL_GATED transport) whose Lima context equals the scope's. False otherwise.
  // HD-0031 C6: a REAL_GATED_PROBE transport attaches only its permit's PRODUCTION scope (referenceProbeTransferRule).
  attachTransferScope(scope: unknown): boolean {
    if (this.#authority === 'REAL_GATED_PROBE') { if (this.#probeRule(scope) !== undefined) return false; }
    else if (this.#authority !== 'REAL_WITH_TEST_ADAPTER' || !isTestProcessAdapter(this.#adapter)) return false;
    if (this.#transferScope !== undefined || this.#commandStarted || this.#classifications.length !== 0) return false;
    if (bindTransferScope(scope, this, this.#context, this.#authority === 'REAL_GATED_PROBE' ? 'PRODUCTION' : 'TEST').length !== 0) return false;
    this.#transferScope = scope as object;
    return true;
  }

  // True only when exactly this scope is attached to this transport.
  transferScopeIs(scope: unknown): boolean {
    return this.#transferScope !== undefined && this.#transferScope === scope && transferScopeBoundTo(scope, this);
  }

  // True only while the supervising adapter writes every ownership fact to a durable journal.
  get ownershipJournalDurable(): boolean {
    return this.#adapter instanceof SupervisedAsyncProcessAdapter && this.#adapter.ownership.durable;
  }

  get adapterApproved(): boolean {
    return isApprovedProcessAdapter(this.#adapter);
  }

  #probeRule(scope: unknown): string | undefined {
    return referenceProbeTransferRule({ enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, permit: this.#decision, transport: this, scope, adapterApproved: isApprovedProcessAdapter(this.#adapter) });
  }

  #executionPermitted(): boolean {
    const authority = this.#authority;
    if (authority === 'REAL_WITH_TEST_ADAPTER') return isTestProcessAdapter(this.#adapter);
    if (authority === 'REAL_GATED') return REAL_EXECUTION_ENABLED && isExecutionDecisionAuthorized(this.#decision) && isApprovedProcessAdapter(this.#adapter);
    // HD-0031 C6: the permit stays bound to this transport after the Controller consumed it (the run's own commands).
    if (authority === 'REAL_GATED_PROBE')
      return REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED && referenceProbePermitFacts(this.#decision)?.origin === 'PRODUCTION' && referenceProbePermitBoundTo(this.#decision, 'transport', this) && isApprovedProcessAdapter(this.#adapter);
    return false;
  }

  async run(command: LimaCommand | TransferCommand, cancellation?: SupervisorCancellation): Promise<TransportResult> {
    this.#commandStarted = true;
    const record = (c: AsyncClassification) => {
      this.#classifications.push(c);
      return c.result;
    };
    if (!this.#executionPermitted()) return record(failed('EXECUTION_NOT_AUTHORIZED'));
    // HD-0033 (WP-D HA-1 P2): a REAL_GATED_PROBE transport accepts no command without an attached Execution Fence.
    if (this.#authority === 'REAL_GATED_PROBE' && this.#fence === undefined) return record(failed('EXECUTION_NOT_AUTHORIZED'));
    if (this.#fenceClosed()) return record(failed('COMMAND_REJECTED'));
    if (isTransferCommandShape(command)) return this.#runTransfer(command as TransferCommand, cancellation, record);
    if (!commandMatchesContext(this.#context, command)) return record(failed('COMMAND_REJECTED'));
    const scope = this.#transferScope;
    if (scope !== undefined) noteLimaCommandIssued(scope, command as LimaCommand);
    const spec: ProcessRunSpec = Object.freeze({
      file: command.argv[0] as string,
      args: Object.freeze(command.argv.slice(1)),
      env: Object.freeze({ ...command.env }),
      shell: false as const,
      stdin: 'ignore' as const,
      timeoutMs: command.timeoutMs,
      graceMs: STOP_POLICY.graceMs,
      killReapBoundMs: STOP_POLICY.killReapBoundMs,
      maxStdoutBytes: MAX_COMMAND_OUTPUT_BYTES,
      maxStderrBytes: MAX_COMMAND_OUTPUT_BYTES,
    });
    if (cancellation?.isRequested() === true) return record(Object.freeze({ reason: 'CANCELLED' as const, result: Object.freeze({ status: 'CANCELLED' as const }), lifecyclePrimitive: undefined, lifecycle: undefined }));
    let raw: unknown;
    try {
      raw = await (cancellation === undefined ? this.#adapter.run(spec) : this.#adapter.run(spec, cancellation));
    } catch {
      return record(failed('ADAPTER_THREW'));
    }
    const classified = classifyAsyncReport(spec, raw);
    if (scope !== undefined) noteLimaCommandResult(scope, command as LimaCommand, classified.result);
    return record(classified);
  }

  // HD-0029 C2: one guest transfer command. Refused (COMMAND_REJECTED) unless this transport is over a registered TEST
  // adapter with an attached scope and a durable ownership journal, and the scope reserves exactly this command now
  // (synchronously, before the first await). The reserved step decides whether the run cancellation applies.
  async #runTransfer(command: TransferCommand, cancellation: SupervisorCancellation | undefined, record: (c: AsyncClassification) => TransportResult): Promise<TransportResult> {
    const scope = this.#transferScope;
    if (this.#authority === 'REAL_GATED_PROBE') { if (scope === undefined || this.#probeRule(scope) !== undefined || !transferScopeBoundTo(scope, this)) return record(failed('COMMAND_REJECTED')); }
    else if (this.#authority !== 'REAL_WITH_TEST_ADAPTER' || !isTestProcessAdapter(this.#adapter) || scope === undefined) return record(failed('COMMAND_REJECTED'));
    if (!this.ownershipJournalDurable) return record(failed('COMMAND_REJECTED'));
    const reserved = reserveTransfer(scope, this, command);
    if (!reserved.ok) return record(failed('COMMAND_REJECTED'));
    const spec: ProcessRunSpec = Object.freeze({
      file: command.argv[0] as string,
      args: Object.freeze(command.argv.slice(1)),
      env: Object.freeze({ ...command.env }),
      shell: false as const,
      stdin: 'ignore' as const,
      timeoutMs: command.timeoutMs,
      graceMs: STOP_POLICY.graceMs,
      killReapBoundMs: STOP_POLICY.killReapBoundMs,
      maxStdoutBytes: MAX_COMMAND_OUTPUT_BYTES,
      maxStderrBytes: MAX_COMMAND_OUTPUT_BYTES,
    });
    const cancel = reserved.step.cancellable ? cancellation : undefined;
    if (cancel?.isRequested() === true) {
      completeTransfer(reserved.ticket, 'CANCELLED');
      return record(Object.freeze({ reason: 'CANCELLED' as const, result: Object.freeze({ status: 'CANCELLED' as const }), lifecyclePrimitive: undefined, lifecycle: undefined }));
    }
    let raw: unknown;
    try {
      raw = await (cancel === undefined ? this.#adapter.run(spec) : this.#adapter.run(spec, cancel));
    } catch {
      completeTransfer(reserved.ticket, 'OWNERSHIP_UNCONFIRMED');
      return record(failed('ADAPTER_THREW'));
    }
    const classified = classifyAsyncReport(spec, raw);
    completeTransfer(reserved.ticket, transferOutcomeOf(classified));
    return record(classified);
  }
}

// HD-0029 C2: the scope outcome of a transfer classification. Only an exit 0 is a success; a confirmed non-zero exit, a
// reaped timeout or signal, an output limit or a start without a child is a failure; a cancellation is a cancellation;
// everything else (an unconfirmed reap, child, group or release, an adapter throw or contract violation, unavailable
// output, an exceeded stop bound) is OWNERSHIP_UNCONFIRMED and faults the scope.
const TRANSFER_FAILED_REASONS: readonly ProcessReason[] = Object.freeze(['EXITED_NONZERO', 'KILLED_BY_SIGNAL', 'TIMED_OUT_TERMINATED', 'TIMED_OUT_KILLED', 'OUTPUT_LIMIT_EXCEEDED', 'START_FAILED']);
export function transferOutcomeOf(c: { readonly reason: ProcessReason; readonly result: TransportResult }): TransferOutcome {
  if (c.reason === 'EXITED_ZERO' && c.result.status === 'EXITED' && c.result.exitCode === 0) return 'SUCCEEDED';
  if (c.reason === 'CANCELLED' && c.result.status === 'CANCELLED') return 'CANCELLED';
  if (TRANSFER_FAILED_REASONS.includes(c.reason)) return 'FAILED';
  return 'OWNERSHIP_UNCONFIRMED';
}
