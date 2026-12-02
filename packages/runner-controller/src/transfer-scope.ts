// HD-0029 WP-C C2 (TRANSFER_SUPERVISION_CODE_ONLY): the Transfer Scope of one probe trial. Pure state, no I/O.
// A scope is the only way a guest transfer command (candidate-lima-transfer.ts: `copy-in`, and `agent` for the bootstrap
// install / digest, the runtime provision and the five Agent operations) can reach a process adapter. It is bound to
// exactly one trial VM, one staging trial id and one staging root, and it allows exactly the 19 commands below, each
// rebuilt here from the existing builders and compared with the received command by its canonical text (argv, env,
// timeoutMs and the key set), in this order and each at most once:
//    1      COPY_IN                                  copy-in (host staging dir -> /tmp/phantom-stage-<trialId>)
//    2..13  BOOTSTRAP_INSTALL(f), BOOTSTRAP_DIGEST(f) for f in BOOTSTRAP_AGENT_FILES order (install, then digest)
//    14     PROVISION_RUNTIME                        after the six digests
//    15..17 AGENT verify-runtime, install-bundle, prepare-unit
//    18     AGENT run-trial                          optional (a probe stop skips it)
//    19     AGENT cleanup-unit                       once, never re-sent, only after prepare-unit was reserved; not cancellable
// Reservation is synchronous (reserveTransfer, called before the transport's first await), one command at a time.
// States: OPEN -> CLEANUP_ONLY (a failed / cancelled command after prepare-unit was reserved: only cleanup-unit)
//         -> CLOSED (cleanup reserved, or a failure before prepare-unit); FAULTED (a command whose process ownership is
//         unconfirmed: nothing else, not even cleanup) from any state. A transfer is allowed only after the bound VM's
//         `start` exited 0 on the same transport and before its `delete` was issued.
// Issuance: TEST (issueTestTransferScope, called by src/testing/ only). HD-0031 C6: a PRODUCTION scope
// (issueProductionTransferScope) is issued only for an issued, unconsumed PRODUCTION Reference Probe permit, for exactly
// its Execution Identity and with the Transfer Plan Digest of the rebuilt 19 commands equal to the permit's, once per
// permit, and only while REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED (false: never in this scope). A scope binds only a
// transport of its own origin (bindTransferScope): a TEST scope never reaches a production transport and a PRODUCTION
// scope never reaches a TEST transport.
import { canonicalJson, canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import {
  AGENT_OPERATIONS,
  BOOTSTRAP_AGENT_FILES,
  buildAgentCommand,
  buildBootstrapDigestCommand,
  buildBootstrapInstallCommand,
  buildCopyInCommand,
  buildProvisionRuntimeCommand,
  TRANSFER_OPERATIONS,
  type AgentOperation,
  type TransferBuild,
  type TransferCommand,
  type TransferContext,
} from './candidate-lima-transfer.ts';
import { VM_NAME_PATTERN, vmNameFor, type LimaCommandContext } from './lima-command.ts';
import {
  REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED,
  bindReferenceProbePermit,
  referenceProbePermitFacts,
  referenceProbeProductionChainRule,
  type ReferenceProbePermitFacts,
} from './reference-probe-permit.ts';

export const TRANSFER_SCOPE_STATES = Object.freeze(['OPEN', 'CLEANUP_ONLY', 'FAULTED', 'CLOSED'] as const);
export type TransferScopeState = (typeof TRANSFER_SCOPE_STATES)[number];
export type TransferStepKind = 'COPY_IN' | 'BOOTSTRAP_INSTALL' | 'BOOTSTRAP_DIGEST' | 'PROVISION_RUNTIME' | 'AGENT';
export type TransferOutcome = 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'OWNERSHIP_UNCONFIRMED';
// The trial wall plus grace must fit in the Agent transport timeout with this margin (equal to candidate-executor.ts
// AGENT_TIMEOUT_MARGIN_MS; a test checks both agree).
export const TRANSFER_AGENT_TIMEOUT_MARGIN_MS = 30_000;
export const TRANSFER_SCOPE_COMMAND_COUNT = 19;
const PROBE_RUN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const RUN_TRIAL_INDEX = 17;
const CLEANUP_INDEX = 18;
const PREPARE_INDEX = 16;

export interface ExpectedTransferStep {
  readonly index: number;
  readonly kind: TransferStepKind;
  readonly name: string;
  readonly command: TransferCommand;
  readonly cancellable: boolean;
}

export interface TransferScopeIdentity {
  readonly probeRunId: string;
  readonly executionTrialIndex: 0;
  readonly executionResourceId: string;
  readonly executionVmName: string;
  readonly stagingTrialId: string;
}

export interface TransferScopeInput {
  readonly lima: LimaCommandContext;
  readonly stagingRoot: string;
  readonly timeoutsMs: { readonly 'copy-in': number; readonly agent: number };
  readonly probeRunId: string;
  readonly limits: { readonly trialWallMs: number; readonly graceMs: number };
}

export const TRANSFER_SCOPE_RULES = Object.freeze([
  'input_invalid', 'probe_run_id_invalid', 'vm_name_invalid', 'command_not_buildable', 'agent_timeout_below_trial_bound', 'scope_not_issued',
  'scope_already_attached', 'scope_not_attached_to_transport', 'context_mismatch', 'not_a_transfer_command', 'scope_faulted', 'scope_closed',
  'transfer_in_flight', 'vm_not_started', 'vm_deletion_started', 'command_not_next', 'cleanup_not_allowed_yet', 'cleanup_already_reserved',
  'ticket_invalid', 'scope_origin_mismatch',
] as const);
export type TransferScopeRule = (typeof TRANSFER_SCOPE_RULES)[number];

export type TransferScopeOrigin = 'TEST' | 'PRODUCTION';
interface ScopeRecord {
  readonly origin: TransferScopeOrigin;
  readonly permit: object | undefined;
  readonly identity: TransferScopeIdentity;
  readonly limaCanonical: string;
  readonly stagingRoot: string;
  readonly expected: readonly ExpectedTransferStep[];
  readonly canonical: readonly string[];
  state: TransferScopeState;
  // The next index of the sequential part (0..17); run-trial (17) and cleanup (18) are handled apart.
  next: number;
  inFlight: boolean;
  prepareReserved: boolean;
  runTrialReserved: boolean;
  cleanupReserved: boolean;
  vmStarted: boolean;
  deleteIssued: boolean;
  transport: object | undefined;
  readonly reserved: number[];
  readonly completed: { readonly index: number; readonly outcome: TransferOutcome }[];
  readonly refusals: TransferScopeRule[];
}
interface TicketRecord {
  readonly scope: object;
  readonly index: number;
  used: boolean;
}

const SCOPES = new WeakMap<object, ScopeRecord>();
const TICKETS = new WeakMap<object, TicketRecord>();

const fail = (rules: readonly TransferScopeRule[]) => Object.freeze({ ok: false as const, rules: Object.freeze([...rules]) });

// The execution identity of the one probe slot (WP-C-0B §1): trial index 0 under its own run id; the resource id is the
// Controller rule (`<runId>-trial-<index>`), the VM name the existing vmNameFor rule, the staging trial id the resource id.
export function probeExecutionIdentity(probeRunId: unknown): TransferScopeIdentity | undefined {
  if (typeof probeRunId !== 'string' || !PROBE_RUN_ID.test(probeRunId)) return undefined;
  const executionResourceId = `${probeRunId}-trial-0`;
  const executionVmName = vmNameFor(executionResourceId);
  if (!VM_NAME_PATTERN.test(executionVmName)) return undefined;
  return Object.freeze({ probeRunId, executionTrialIndex: 0 as const, executionResourceId, executionVmName, stagingTrialId: executionResourceId });
}

// The 19 expected commands, built only from the existing builders (candidate-lima-transfer.ts).
export function expectedTransferSteps(ctx: TransferContext, vmName: string, trialId: string): readonly ExpectedTransferStep[] | undefined {
  const out: ExpectedTransferStep[] = [];
  const add = (kind: TransferStepKind, name: string, b: TransferBuild, cancellable = true): boolean => {
    if (!b.ok) return false;
    out.push(Object.freeze({ index: out.length, kind, name, command: b.command, cancellable }));
    return true;
  };
  if (!add('COPY_IN', 'copy-in', buildCopyInCommand(ctx, { vmName, trialId }))) return undefined;
  for (const file of BOOTSTRAP_AGENT_FILES) {
    if (!add('BOOTSTRAP_INSTALL', `install:${file}`, buildBootstrapInstallCommand(ctx, { vmName, trialId, file }))) return undefined;
    if (!add('BOOTSTRAP_DIGEST', `digest:${file}`, buildBootstrapDigestCommand(ctx, { vmName, file }))) return undefined;
  }
  if (!add('PROVISION_RUNTIME', 'provision-runtime', buildProvisionRuntimeCommand(ctx, { vmName, trialId }))) return undefined;
  for (const operation of AGENT_OPERATIONS as readonly AgentOperation[])
    if (!add('AGENT', `agent:${operation}`, buildAgentCommand(ctx, { vmName, operation, trialId }), operation !== 'cleanup-unit')) return undefined;
  return out.length === TRANSFER_SCOPE_COMMAND_COUNT ? Object.freeze(out) : undefined;
}

type Prepared = { readonly identity: TransferScopeIdentity; readonly limaCanonical: string; readonly expected: readonly ExpectedTransferStep[]; readonly canonical: readonly string[] };
function prepare(input: TransferScopeInput): Prepared | { readonly ok: false; readonly rules: readonly TransferScopeRule[] } {
  if (!isPlainDataRecord(input as unknown) || Object.keys(input).sort().join(',') !== 'lima,limits,probeRunId,stagingRoot,timeoutsMs') return fail(['input_invalid']);
  const identity = probeExecutionIdentity(input.probeRunId);
  if (identity === undefined) return fail(['probe_run_id_invalid']);
  const l = input.limits;
  if (!isPlainDataRecord(l as unknown) || Object.keys(l).sort().join(',') !== 'graceMs,trialWallMs' || !Number.isSafeInteger(l.trialWallMs) || !Number.isSafeInteger(l.graceMs) ||
    l.trialWallMs <= 0 || l.graceMs <= 0) return fail(['input_invalid']);
  const t = input.timeoutsMs;
  if (!isPlainDataRecord(t as unknown) || Object.keys(t).sort().join(',') !== [...TRANSFER_OPERATIONS].sort().join(',')) return fail(['input_invalid']);
  if (!Number.isSafeInteger(t.agent) || t.agent < l.trialWallMs + l.graceMs + TRANSFER_AGENT_TIMEOUT_MARGIN_MS) return fail(['agent_timeout_below_trial_bound']);
  const limaCanonical = canonicalJson(input.lima);
  if (limaCanonical === undefined) return fail(['input_invalid']);
  const ctx: TransferContext = Object.freeze({ lima: input.lima, stagingRoot: input.stagingRoot, timeoutsMs: Object.freeze({ 'copy-in': t['copy-in'], agent: t.agent }) });
  const expected = expectedTransferSteps(ctx, identity.executionVmName, identity.stagingTrialId);
  if (expected === undefined) return fail(['command_not_buildable']);
  const canonical = expected.map((s) => canonicalJson(s.command));
  if (canonical.some((c) => c === undefined)) return fail(['command_not_buildable']);
  return { identity, limaCanonical, expected, canonical: Object.freeze(canonical as string[]) };
}

function issue(input: TransferScopeInput, origin: TransferScopeOrigin, permit: object | undefined): { readonly ok: true; readonly scope: object } | { readonly ok: false; readonly rules: readonly TransferScopeRule[] } {
  const p = prepare(input);
  if ('ok' in p) return p;
  const { identity, limaCanonical, expected, canonical } = p;
  const scope = Object.freeze({ transferScope: identity.stagingTrialId });
  SCOPES.set(scope, {
    origin, permit, identity, limaCanonical, stagingRoot: input.stagingRoot, expected, canonical, state: 'OPEN', next: 0, inFlight: false,
    prepareReserved: false, runTrialReserved: false, cleanupReserved: false, vmStarted: false, deleteIssued: false, transport: undefined, reserved: [], completed: [], refusals: [],
  });
  return Object.freeze({ ok: true as const, scope });
}

// TEST ONLY (src/testing/transfer-scope-for-tests.ts; checked statically by the C2 tests). There is no production issuer.
export function issueTestTransferScope(input: TransferScopeInput): ReturnType<typeof issue> {
  return issue(input, 'TEST', undefined);
}

// The Transfer Plan Digest of the expected steps: the same record and format as reference-probe-execution-binding.ts
// referenceProbeTransferPlanDigest (the tests check that both agree), computed here so that this module reaches no
// probe planning or file-reading module.
export const TRANSFER_PLAN_FORMAT = 'phantom-repro/reference-probe-transfer-plan/v1' as const;
export function transferPlanDigestOf(steps: readonly ExpectedTransferStep[]): string | undefined {
  return canonicalSha256Digest({ format: TRANSFER_PLAN_FORMAT, commands: steps.map((s) => ({ index: s.index, name: s.name, cancellable: s.cancellable, command: s.command })) });
}

// HD-0031 C6: the facts a PRODUCTION scope must match. Pure; exported for the tests of every condition.
export function referenceProbeScopeIssueRule(input: TransferScopeInput, facts: ReferenceProbePermitFacts | undefined): string | undefined {
  if (facts === undefined) return 'production_permit_required';
  if (facts.bound.scope) return 'permit_scope_already_bound';
  const p = prepare(input);
  if ('ok' in p) return `scope_input_refused:${p.rules[0]}`;
  if (canonicalJson(p.identity) !== canonicalJson(facts.executionIdentity) || input.probeRunId !== facts.runId) return 'execution_identity_mismatch';
  const digest = transferPlanDigestOf(p.expected);
  if (digest === undefined || digest !== facts.transferPlanDigest) return 'transfer_plan_digest_mismatch';
  return undefined;
}

// HD-0031 C6: the production issuer. Refused while REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED is false (always here).
export function issueProductionTransferScope(input: TransferScopeInput, permit: unknown): { readonly ok: true; readonly scope: object } | { readonly ok: false; readonly rule: string } {
  const rule = referenceProbeProductionChainRule({ enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, permit, facts: [referenceProbeScopeIssueRule(input, referenceProbePermitFacts(permit))] });
  if (rule !== undefined) return Object.freeze({ ok: false as const, rule });
  const issued = issue(input, 'PRODUCTION', permit as object);
  if (!issued.ok) return Object.freeze({ ok: false as const, rule: issued.rules[0] ?? 'scope_not_issued' });
  const bound = bindReferenceProbePermit(permit, 'scope', issued.scope, 'PRODUCTION');
  if (bound !== undefined) { SCOPES.delete(issued.scope); return Object.freeze({ ok: false as const, rule: bound }); }
  return issued;
}

export function transferScopeOrigin(scope: unknown): TransferScopeOrigin | undefined {
  return typeof scope === 'object' && scope !== null ? SCOPES.get(scope)?.origin : undefined;
}
export function transferScopePermit(scope: unknown): object | undefined {
  return typeof scope === 'object' && scope !== null ? SCOPES.get(scope)?.permit : undefined;
}

export function isIssuedTransferScope(v: unknown): boolean {
  return typeof v === 'object' && v !== null && SCOPES.has(v);
}

// Binds the scope to exactly one transport and its Lima context (called by AsyncRealLimaTransport.attachTransferScope).
export function bindTransferScope(scope: unknown, transport: object, lima: LimaCommandContext, transportOrigin: TransferScopeOrigin = 'TEST'): readonly TransferScopeRule[] {
  const r = typeof scope === 'object' && scope !== null ? SCOPES.get(scope) : undefined;
  if (r === undefined) return ['scope_not_issued'];
  if (r.origin !== transportOrigin) return ['scope_origin_mismatch'];
  if (r.transport !== undefined) return ['scope_already_attached'];
  if (canonicalJson(lima) !== r.limaCanonical) return ['context_mismatch'];
  r.transport = transport;
  return [];
}

export function transferScopeBoundTo(scope: unknown, transport: unknown): boolean {
  const r = typeof scope === 'object' && scope !== null ? SCOPES.get(scope) : undefined;
  return r !== undefined && r.transport !== undefined && r.transport === transport;
}

// True for a command of the transfer shape (op copy-in / agent); such a command is never a Lima operation.
export function isTransferCommandShape(command: unknown): boolean {
  return isPlainDataRecord(command) && (TRANSFER_OPERATIONS as readonly unknown[]).includes(command.op);
}

function refuse(r: ScopeRecord, rule: TransferScopeRule) {
  r.refusals.push(rule);
  return fail([rule]);
}

// Reserves the received command synchronously. Only the next sequential command, run-trial right after prepare-unit,
// or cleanup-unit (once, after prepare-unit was reserved) can be reserved; anything else is refused and recorded.
export function reserveTransfer(scope: unknown, transport: unknown, command: unknown):
  { readonly ok: true; readonly ticket: object; readonly step: ExpectedTransferStep } | { readonly ok: false; readonly rules: readonly TransferScopeRule[] } {
  const r = typeof scope === 'object' && scope !== null ? SCOPES.get(scope) : undefined;
  if (r === undefined) return fail(['scope_not_issued']);
  if (r.transport === undefined || r.transport !== transport) return refuse(r, 'scope_not_attached_to_transport');
  if (!isTransferCommandShape(command) || Object.keys(command as object).sort().join(',') !== 'argv,env,op,timeoutMs') return refuse(r, 'not_a_transfer_command');
  if (r.state === 'FAULTED') return refuse(r, 'scope_faulted');
  if (r.state === 'CLOSED') return refuse(r, 'scope_closed');
  if (r.inFlight) return refuse(r, 'transfer_in_flight');
  if (!r.vmStarted) return refuse(r, 'vm_not_started');
  if (r.deleteIssued) return refuse(r, 'vm_deletion_started');
  const text = canonicalJson(command);
  let index: number | undefined;
  if (text !== undefined && text === r.canonical[CLEANUP_INDEX]) {
    if (r.cleanupReserved) return refuse(r, 'cleanup_already_reserved');
    if (!r.prepareReserved) return refuse(r, 'cleanup_not_allowed_yet');
    index = CLEANUP_INDEX;
  } else if (r.state !== 'OPEN') {
    return refuse(r, 'command_not_next');
  } else if (text !== undefined && r.next <= RUN_TRIAL_INDEX && text === r.canonical[r.next] && (r.next !== RUN_TRIAL_INDEX || r.prepareReserved)) {
    index = r.next;
  } else {
    return refuse(r, 'command_not_next');
  }
  r.inFlight = true;
  r.reserved.push(index);
  if (index === CLEANUP_INDEX) r.cleanupReserved = true;
  else {
    r.next = index + 1;
    if (index === PREPARE_INDEX) r.prepareReserved = true;
    if (index === RUN_TRIAL_INDEX) r.runTrialReserved = true;
  }
  const ticket = Object.freeze({ transferTicket: index });
  TICKETS.set(ticket, { scope: scope as object, index, used: false });
  return Object.freeze({ ok: true as const, ticket, step: r.expected[index]! });
}

// Records the outcome of a reserved command exactly once and moves the state.
export function completeTransfer(ticket: unknown, outcome: TransferOutcome): TransferScopeState | undefined {
  const t = typeof ticket === 'object' && ticket !== null ? TICKETS.get(ticket) : undefined;
  if (t === undefined || t.used) return undefined;
  const r = SCOPES.get(t.scope)!;
  t.used = true;
  r.inFlight = false;
  r.completed.push(Object.freeze({ index: t.index, outcome }));
  if (outcome === 'OWNERSHIP_UNCONFIRMED') r.state = 'FAULTED';
  else if (r.state === 'FAULTED') { /* terminal */ }
  else if (t.index === CLEANUP_INDEX) r.state = 'CLOSED';
  else if (outcome !== 'SUCCEEDED') r.state = r.prepareReserved && !r.cleanupReserved ? 'CLEANUP_ONLY' : 'CLOSED';
  return r.state;
}

// Lima commands seen by the bound transport: `start` of the bound VM that exited 0 opens transfers; a `delete` of it
// (noted before it is issued) closes them for good.
export function noteLimaCommandIssued(scope: unknown, command: { readonly op: string; readonly argv: readonly string[] }): void {
  const r = typeof scope === 'object' && scope !== null ? SCOPES.get(scope) : undefined;
  if (r === undefined) return;
  if (command.op === 'delete' && command.argv[3] === r.identity.executionVmName) r.deleteIssued = true;
}
export function noteLimaCommandResult(scope: unknown, command: { readonly op: string; readonly argv: readonly string[] }, result: unknown): void {
  const r = typeof scope === 'object' && scope !== null ? SCOPES.get(scope) : undefined;
  if (r === undefined || command.op !== 'start' || command.argv[3] !== r.identity.executionVmName) return;
  const x = result as { status?: unknown; exitCode?: unknown } | null;
  if (typeof x === 'object' && x !== null && x.status === 'EXITED' && x.exitCode === 0 && !r.deleteIssued) r.vmStarted = true;
}

export interface TransferScopeView {
  readonly identity: TransferScopeIdentity;
  readonly state: TransferScopeState;
  readonly expected: readonly ExpectedTransferStep[];
  readonly reserved: readonly number[];
  readonly completed: readonly { readonly index: number; readonly outcome: TransferOutcome }[];
  readonly refusals: readonly TransferScopeRule[];
  readonly vmStarted: boolean;
  readonly deleteIssued: boolean;
  readonly attached: boolean;
}
// A read-only copy of the scope's facts (for the backend's diagnostics and the tests).
export function transferScopeView(scope: unknown): TransferScopeView | undefined {
  const r = typeof scope === 'object' && scope !== null ? SCOPES.get(scope) : undefined;
  if (r === undefined) return undefined;
  return Object.freeze({
    identity: r.identity, state: r.state, expected: r.expected, reserved: Object.freeze([...r.reserved]), completed: Object.freeze([...r.completed]),
    refusals: Object.freeze([...r.refusals]), vmStarted: r.vmStarted, deleteIssued: r.deleteIssued, attached: r.transport !== undefined,
  });
}
