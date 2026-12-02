// Measured Evidence provenance contract (B2 async boundary hardening; code only).
// A registered transport authority (REAL_GATED) is not proof that a real process ran. Measured evidence may be issued
// only when ALL of the following hold together, each checked from a trusted source (never from a caller's statement):
//   trusted_human_authorization  production-verified signed authorization (published trust anchor, trusted clock)
//   audited_execution_identity   the context before and after the run is the same v2 manifest digest and HEAD, and
//                                equals the authorization's audited commit / code digest
//   approved_runtime             runtime verification issued for the approved Node.js pin and this RuntimeProfile
//   production_capabilities      the execution capabilities were issued by the production factory
//   approved_os_process_adapter  the transport is the gated async transport over an approved OS adapter
//   process_lifecycle_evidence   every command's report is a supervisor lifecycle record over an approved primitive
//   process_ownership_confirmed  (B2 OS binding safety closure) every record shows the child reaped, its process group
//                                gone, output read and handles released; no command ended with a reason after which a
//                                child may still exist (REAP_UNCONFIRMED, CHILD_STATE_UNKNOWN, GROUP_STATE_UNCONFIRMED,
//                                RELEASE_FAILED, ADAPTER_THREW)
//   transport_command_results    at least one command, every one EXITED (zero or non-zero), none rejected / cancelled
//   durable_private_ledger       the ledger is the private ledger store and replays without a torn tail
//   vm_lifecycle_evidence        every ledger resource was created and confirmed deleted (DELETE_VERIFIED)
//   cleanup_verified             the run ended cleaned and the ledger state is cleaned
//   post_run_binding             the post-run binding is BOUND under an AUTHORIZED production decision
// In this scope no trust anchor, no trusted clock, no approved adapter and no production capabilities exist, so the
// assessment is always NOT_VERIFIED and lists what is missing. An ELIGIBLE assessment is issued (WeakSet) and only an
// issued one is accepted by the smoke observation.
import { sameSnapshot, parseIntegrityDigest, type ExecutionContextSnapshot } from './code-integrity.ts';
import { isExecutionDecisionAuthorized, type PostRunBinding } from './execution-gate.ts';
import { isProductionVerifiedAuthorization, type HumanAuthorizationVerification } from './human-authorization.ts';
import { replayLedgerText } from './ledger.ts';
import { AsyncRealLimaTransport, PROCESS_OWNERSHIP_UNCONFIRMED_REASONS } from './async-process-transport.ts';
import { PrivateLedgerStore } from './private-ledger-store.ts';
import { isRuntimeVerifiedOffline } from './runtime-pin.ts';
import { isApprovedProcessPrimitive } from './transport-authority.ts';
import { transportAuthorityOf } from './transport-authority-view.ts';

export const MEASURED_EVIDENCE_REQUIREMENTS = Object.freeze([
  'trusted_human_authorization',
  'audited_execution_identity',
  'approved_runtime',
  'production_capabilities',
  'approved_os_process_adapter',
  'process_lifecycle_evidence',
  'process_ownership_confirmed',
  // B2 durable ownership final safety: every ownership fact of the run was written to a durable journal.
  'durable_ownership_journal',
  'transport_command_results',
  'durable_private_ledger',
  'vm_lifecycle_evidence',
  'cleanup_verified',
  'post_run_binding',
] as const);
export type MeasuredEvidenceRequirement = (typeof MEASURED_EVIDENCE_REQUIREMENTS)[number];

export interface MeasuredEvidenceFacts {
  readonly authorization: unknown;
  readonly decision: unknown;
  readonly contextBefore: ExecutionContextSnapshot | undefined;
  readonly contextAfter: ExecutionContextSnapshot | undefined;
  readonly runtimeVerification: unknown;
  readonly runtimeProfile: unknown;
  readonly productionCapabilities: boolean;
  readonly transport: unknown;
  readonly store: unknown;
  readonly report: unknown;
  readonly binding: PostRunBinding | undefined;
}

export type MeasuredEvidenceAssessment = { readonly status: 'ELIGIBLE' } | { readonly status: 'NOT_VERIFIED'; readonly missing: readonly MeasuredEvidenceRequirement[] };

const ISSUED_ELIGIBLE = new WeakSet<object>();

export function isEligibleMeasuredAssessment(v: unknown): boolean {
  return typeof v === 'object' && v !== null && ISSUED_ELIGIBLE.has(v) && (v as MeasuredEvidenceAssessment).status === 'ELIGIBLE';
}

export function assessMeasuredEvidence(f: MeasuredEvidenceFacts): MeasuredEvidenceAssessment {
  const missing = new Set<MeasuredEvidenceRequirement>();
  const auth = f.authorization as HumanAuthorizationVerification | undefined;
  const payload = isProductionVerifiedAuthorization(auth) && auth?.status === 'VERIFIED' ? auth.payload : undefined;
  if (payload === undefined) missing.add('trusted_human_authorization');
  if (
    f.contextBefore === undefined ||
    f.contextAfter === undefined ||
    !sameSnapshot(f.contextBefore, f.contextAfter) ||
    parseIntegrityDigest(f.contextBefore.codeDigest).version !== 2 ||
    payload === undefined ||
    f.contextBefore.headSha !== payload.auditedCommitSha ||
    f.contextBefore.codeDigest !== payload.auditedCodeDigest
  )
    missing.add('audited_execution_identity');
  if (!isRuntimeVerifiedOffline(f.runtimeVerification, f.runtimeProfile)) missing.add('approved_runtime');
  if (!f.productionCapabilities) missing.add('production_capabilities');
  // Stage 2B WP6-1a (5b): the private brand, not instanceof. A prototype look-alike (Object.create) has no brand and is
  // treated as no transport (fail closed); its getters are never read, so it cannot throw here.
  const transport = AsyncRealLimaTransport.authorityOf(f.transport) !== undefined ? (f.transport as AsyncRealLimaTransport) : undefined;
  if (transport === undefined || transportAuthorityOf(transport) !== 'REAL_GATED' || !transport.adapterApproved) missing.add('approved_os_process_adapter');
  const classifications = transport?.classifications ?? [];
  if (classifications.length === 0 || !classifications.every((c) => c.lifecyclePrimitive !== undefined && isApprovedProcessPrimitive(c.lifecyclePrimitive)))
    missing.add('process_lifecycle_evidence');
  if (
    classifications.length === 0 ||
    classifications.some((c) => PROCESS_OWNERSHIP_UNCONFIRMED_REASONS.includes(c.reason)) ||
    (transport?.unresolvedOwnerships ?? 0) > 0 ||
    !classifications.every((c) => c.lifecycle !== undefined && c.lifecycle.childState === 'REAPED' && c.lifecycle.groupState === 'GONE' && c.lifecycle.handleState === 'RELEASED' && c.lifecycle.outputOk)
  )
    missing.add('process_ownership_confirmed');
  if (transport?.ownershipJournalDurable !== true) missing.add('durable_ownership_journal');
  if (classifications.length === 0 || !classifications.every((c) => c.reason === 'EXITED_ZERO' || c.reason === 'EXITED_NONZERO')) missing.add('transport_command_results');
  const store = f.store instanceof PrivateLedgerStore ? f.store : undefined;
  let replay: ReturnType<typeof replayLedgerText> | undefined;
  try {
    replay = store === undefined ? undefined : replayLedgerText(store.read());
  } catch {
    replay = undefined;
  }
  if (replay === undefined || !replay.ok || replay.tailPartialBytes !== 0) missing.add('durable_private_ledger');
  const resources = replay?.ok === true ? replay.view.resources : [];
  const records = replay?.ok === true ? replay.view.records : [];
  if (
    resources.length === 0 ||
    !resources.every((r) => r.status === 'DELETE_VERIFIED' && records.some((x) => x.kind === 'RESOURCE_CREATED' && x.data.resourceId === r.resourceId))
  )
    missing.add('vm_lifecycle_evidence');
  const report = f.report as { result?: unknown; finalState?: unknown } | null;
  if (typeof report !== 'object' || report === null || report.result !== 'RUN_ENDED' || report.finalState !== 'cleaned' || replay?.ok !== true || replay.view.state !== 'cleaned')
    missing.add('cleanup_verified');
  if (f.binding?.status !== 'BOUND' || f.binding.binding.evidenceClass !== 'measured' || !isExecutionDecisionAuthorized(f.decision)) missing.add('post_run_binding');
  if (missing.size > 0) return Object.freeze({ status: 'NOT_VERIFIED' as const, missing: Object.freeze(MEASURED_EVIDENCE_REQUIREMENTS.filter((r) => missing.has(r))) });
  const eligible = Object.freeze({ status: 'ELIGIBLE' as const });
  ISSUED_ELIGIBLE.add(eligible);
  return eligible;
}
