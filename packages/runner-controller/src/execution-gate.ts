// Human-gated execution entry for the first real-machine run (B2 pre-smoke hardening; code only, never enabled).
// Inputs are no longer trusted because the caller says so:
//   - the human authorization must be a VERIFIED result of verifyHumanAuthorization (Ed25519 signature by a published
//     trust anchor, trusted clock, not revoked, not replayed); a raw record is refused;
//   - HEAD and the code digest come from an execution-context snapshot (code-integrity.ts) and must equal the
//     authorization's audited commit and audited code digest;
//   - earlier runs are audited by the private run registry (not by a caller-supplied list);
//   - the live policy must be exactly the execution scope.
// REAL_EXECUTION_ENABLED is false and no trust anchor exists, so every production decision is REFUSED.
// phase BEFORE_TRANSPORT is evaluated before any transport exists (the host preflight needs the transport);
// phase BEFORE_RUN additionally requires the host preflight to have passed.
import { decideAdmission } from './admission.ts';
import { isPlainDataRecord } from './canonical-digest.ts';
import { parseIntegrityDigest, type ExecutionContextSnapshot } from './code-integrity.ts';
import { replayLedgerText } from './ledger.ts';
import type { LimaPreflight } from './lima-backend.ts';
import { AUTHORIZED_EXECUTION_SCOPE, isProductionVerifiedAuthorization, type HumanAuthorizationVerification } from './human-authorization.ts';
import { PrivateRunRegistry } from './run-registry.ts';
import { isRuntimeVerifiedOffline } from './runtime-pin.ts';

export const REAL_EXECUTION_ENABLED = false as const;
export const EXECUTION_SCOPE = AUTHORIZED_EXECUTION_SCOPE;
export const EXECUTION_OPERATION = 'B2_SMOKE_1VM' as const;
export const SMOKE_MAX_VMS = 1 as const;

export const EXECUTION_GATE_RULES = Object.freeze([
  'real_execution_not_enabled',
  'human_authorization_not_verified',
  'execution_context_missing',
  'head_differs_from_audited_commit',
  'code_differs_from_audited_digest',
  'code_digest_version_unsupported',
  'live_policy_scope_mismatch',
  'live_policy_does_not_allow_execution',
  'runtime_not_verified_for_approved_pin',
  'host_preflight_not_passed',
  'registry_not_held',
  'registry_root_not_authorized',
  'registry_recovery_required',
  'admission_not_admitted',
  'run_budget_exceeds_authorization',
  'smoke_vm_cap_not_one',
] as const);
export type ExecutionGateRule = (typeof EXECUTION_GATE_RULES)[number];

export interface ExecutionGateInput {
  readonly phase: 'BEFORE_TRANSPORT' | 'BEFORE_RUN';
  readonly humanAuthorization: unknown;
  readonly livePolicy: unknown;
  readonly context: ExecutionContextSnapshot | undefined;
  readonly limaPreflight: LimaPreflight | undefined;
  readonly runtimeVerification: unknown;
  readonly runtimeProfile: unknown;
  readonly registry: unknown;
  readonly runnerPolicy: unknown;
  readonly reproContract: unknown;
  readonly maxVms: number;
}

export type ExecutionDecision =
  | { readonly decision: 'AUTHORIZED'; readonly phase: ExecutionGateInput['phase']; readonly decisionId: string; readonly auditedCommitSha: string; readonly auditedCodeDigest: string }
  | { readonly decision: 'REFUSED'; readonly rules: readonly ExecutionGateRule[] };

export interface GateOptions {
  readonly executionEnabled: boolean;
  readonly authorizationAccepted: (v: unknown) => boolean;
  readonly runtimeGate: (verification: unknown, profile: unknown) => boolean;
}

const ISSUED_PRODUCTION = new WeakSet<object>();

export function isExecutionDecisionAuthorized(decision: unknown): boolean {
  return typeof decision === 'object' && decision !== null && ISSUED_PRODUCTION.has(decision) && (decision as ExecutionDecision).decision === 'AUTHORIZED';
}

// Core (not exported from the package entry). A decision from the core is never a production decision.
export function evaluateExecutionGateCore(input: ExecutionGateInput, options: GateOptions): ExecutionDecision {
  const rules = new Set<ExecutionGateRule>();
  if (!options.executionEnabled) rules.add('real_execution_not_enabled');
  const auth = input.humanAuthorization as HumanAuthorizationVerification | undefined;
  const verified = options.authorizationAccepted(auth) && auth?.status === 'VERIFIED';
  const payload = verified && auth?.status === 'VERIFIED' ? auth.payload : undefined;
  if (payload === undefined) rules.add('human_authorization_not_verified');
  if (input.context === undefined) rules.add('execution_context_missing');
  else if (parseIntegrityDigest(input.context.codeDigest).version !== 2) rules.add('code_digest_version_unsupported');
  else if (payload !== undefined) {
    if (input.context.headSha !== payload.auditedCommitSha) rules.add('head_differs_from_audited_commit');
    if (input.context.codeDigest !== payload.auditedCodeDigest) rules.add('code_differs_from_audited_digest');
  }
  const policy = input.livePolicy;
  if (!isPlainDataRecord(policy) || policy.implementationAuthorizationScope !== EXECUTION_SCOPE || policy.productImplementationAuthorized !== true) rules.add('live_policy_scope_mismatch');
  if (
    !isPlainDataRecord(policy) ||
    !Array.isArray(policy.implementationAllowed) ||
    !policy.implementationAllowed.includes('one_vm_smoke_execution') ||
    !Array.isArray(policy.implementationDenied) ||
    policy.implementationDenied.includes('one_vm_smoke_execution')
  )
    rules.add('live_policy_does_not_allow_execution');
  if (!options.runtimeGate(input.runtimeVerification, input.runtimeProfile)) rules.add('runtime_not_verified_for_approved_pin');
  if (input.phase !== 'BEFORE_TRANSPORT' && (input.limaPreflight?.status !== 'PASS' || input.limaPreflight.mode !== 'RUN')) rules.add('host_preflight_not_passed');
  const registry = input.registry;
  let held = false;
  if (registry instanceof PrivateRunRegistry) {
    try {
      held = true;
      if (registry.audit().length > 0) rules.add('registry_recovery_required');
    } catch {
      held = false;
    }
    if (held && payload !== undefined && registry.root !== payload.privateDataRoot) rules.add('registry_root_not_authorized');
  }
  if (!held) rules.add('registry_not_held');
  const admission = decideAdmission({ runnerPolicy: input.runnerPolicy, runtimeProfile: input.runtimeProfile, reproContract: input.reproContract });
  if (admission.decision.decision !== 'ADMITTED') rules.add('admission_not_admitted');
  else if (payload !== undefined && (admission.decision.runBudgetMs as number) > payload.runBudgetMs) rules.add('run_budget_exceeds_authorization');
  if (input.maxVms !== SMOKE_MAX_VMS || (payload !== undefined && payload.maxVms !== SMOKE_MAX_VMS)) rules.add('smoke_vm_cap_not_one');
  if (rules.size > 0 || payload === undefined || input.context === undefined)
    return Object.freeze({ decision: 'REFUSED' as const, rules: Object.freeze(EXECUTION_GATE_RULES.filter((r) => rules.has(r))) });
  return Object.freeze({ decision: 'AUTHORIZED' as const, phase: input.phase, decisionId: payload.decisionId, auditedCommitSha: payload.auditedCommitSha, auditedCodeDigest: payload.auditedCodeDigest });
}

// Production gate: always REFUSED in this scope (execution not enabled, no trust anchor).
export function evaluateExecutionGate(input: ExecutionGateInput): ExecutionDecision {
  const d = evaluateExecutionGateCore(input, { executionEnabled: REAL_EXECUTION_ENABLED, authorizationAccepted: isProductionVerifiedAuthorization, runtimeGate: isRuntimeVerifiedOffline });
  if (d.decision === 'AUTHORIZED') ISSUED_PRODUCTION.add(d);
  return d;
}

// --- After the run --------------------------------------------------------------------------------------
export type BindingEvidenceClass = 'synthetic' | 'measured';

export type PostRunBinding =
  | {
      readonly status: 'BOUND';
      readonly binding: {
        readonly decisionId: string;
        readonly auditedCommitSha: string;
        readonly auditedCodeDigest: string;
        readonly ledgerDigest: string;
        readonly finalState: 'cleaned' | 'recovery_required';
        readonly evidenceClass: BindingEvidenceClass;
      };
    }
  | { readonly status: 'NOT_BOUND'; readonly rules: readonly string[] };

export interface PostRunFacts {
  readonly decisionId: string;
  readonly auditedCommitSha: string;
  readonly auditedCodeDigest: string;
  readonly contextAfter: ExecutionContextSnapshot | undefined;
  readonly report: unknown;
  readonly ledgerText: string;
}

// Pure core (not exported from the package entry). The evidence class is decided by the caller's trusted path
// (the orchestrator derives it from the transport authority), never by the facts.
export function bindPostRunCore(f: PostRunFacts, evidenceClass: BindingEvidenceClass): PostRunBinding {
  const rules: string[] = [];
  if (f.contextAfter === undefined) rules.push('execution_context_missing_after_run');
  else {
    if (f.contextAfter.headSha !== f.auditedCommitSha) rules.push('head_changed_during_run');
    if (f.contextAfter.codeDigest !== f.auditedCodeDigest) rules.push('code_changed_during_run');
  }
  const report = f.report as { result?: unknown; finalState?: unknown; ledgerDigest?: unknown } | null;
  const ended = typeof report === 'object' && report !== null && report.result === 'RUN_ENDED';
  if (!ended) rules.push('run_not_ended');
  const replay = replayLedgerText(f.ledgerText);
  if (!replay.ok || replay.tailPartialBytes !== 0) rules.push('ledger_not_replayable');
  else if (ended && replay.view.lastDigest !== report?.ledgerDigest) rules.push('ledger_digest_mismatch');
  if (replay.ok && ended && replay.view.state !== report?.finalState) rules.push('final_state_mismatch');
  if (replay.ok && replay.view.state !== 'cleaned' && replay.view.state !== 'recovery_required') rules.push('cleanup_not_final');
  if (rules.length > 0 || !replay.ok) return Object.freeze({ status: 'NOT_BOUND' as const, rules: Object.freeze(rules) });
  return Object.freeze({
    status: 'BOUND' as const,
    binding: Object.freeze({
      decisionId: f.decisionId,
      auditedCommitSha: f.auditedCommitSha,
      auditedCodeDigest: f.auditedCodeDigest,
      ledgerDigest: replay.view.lastDigest,
      finalState: replay.view.state as 'cleaned' | 'recovery_required',
      evidenceClass,
    }),
  });
}

// Production: only a run executed under an AUTHORIZED production decision can be bound (never in this scope).
export function verifyPostRunBinding(decision: unknown, facts: Omit<PostRunFacts, 'decisionId' | 'auditedCommitSha' | 'auditedCodeDigest'>): PostRunBinding {
  if (!isExecutionDecisionAuthorized(decision)) return Object.freeze({ status: 'NOT_BOUND' as const, rules: Object.freeze(['decision_not_authorized']) });
  const d = decision as Extract<ExecutionDecision, { decision: 'AUTHORIZED' }>;
  return bindPostRunCore({ ...facts, decisionId: d.decisionId, auditedCommitSha: d.auditedCommitSha, auditedCodeDigest: d.auditedCodeDigest }, 'measured');
}
