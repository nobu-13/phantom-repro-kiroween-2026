// B2 HS-01 execution entry (TEST ONLY). Authorization TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY: the complete HS-01
// path (preflight -> one supervised start -> cleanup audit -> event chain -> evidence candidate -> assessment) is
// implemented and driven with INJECTED (fake) operations only.
//
// Two modes, decided before anything else:
//   REAL_OS                         always REFUSED in this scope, right after the pure checks (context, policy, flags):
//                                   no probe, no registry, no provider call, no start. There is no flag, constant,
//                                   environment value or input that changes this: the branch returns unconditionally,
//                                   and this module cannot reach a real primitive (it imports no binding factory; the
//                                   binding releases no real primitive: real_os_primitive_release is denied). Gate B
//                                   has to change this branch in an audited commit (with the policy, the workflow and
//                                   the repository's environment protection).
//   SYNTHETIC_INJECTED_OPERATIONS   the same checks against the proposed Gate B contract, then the run. The provider
//                                   must return an HS-01 binding primitive with a fresh trace whose provenance is
//                                   INJECTED; anything else is refused before the start. Its evidence is synthetic and
//                                   is never promoted (environmentKind / binding kind say so; issuance is REFUSED).
// What the entry fixes itself (never taken from a caller): the command (/usr/bin/true, [], { LC_ALL: 'C' }, shell
// false, from HS01_EXECUTION_CONTRACT), the limits, one process and one start (ProcessOwnershipRegistry(1)), the child
// cwd contract (= the assessed root), the run's durable ownership journal (PrivateRunRegistry.beginRun in the root).
// The provider gets the journal and the contract; the binding then requires the journal-backed capability, the
// durable START_INTENT and the root identity right before the start (src/os-process-binding.ts).
// CWD / primitive identity preflight (B2 HS-01 CWD preflight), before the supervisor: the primitive and the trace must
// be the binding's pair (same provenance record); the trace holds exactly one event, the binding's own
// CWD_CONTRACT_BOUND (order 1); its cwd is the approved root; its dev / ino / uid equal the entry's own inspection of
// the root, taken before the provider ran and again after it (unchanged). Any difference: REFUSED, no start request.
// The binding then starts with cwd = that contract (src: options.cwd = this.#contract.path) after re-checking the
// root identity. That the OS applied the cwd stays NOT_PROVEN.
type RootIdentity = { readonly dev: string; readonly ino: string; readonly uid: number };
const identityOf = (probe: RootProbe, p: string): RootIdentity | undefined => {
  try {
    const id = probe.identity?.(p);
    return id !== undefined && typeof id.dev === 'string' && typeof id.ino === 'string' && Number.isSafeInteger(id.uid) ? Object.freeze({ dev: id.dev, ino: id.ino, uid: id.uid }) : undefined;
  } catch {
    return undefined;
  }
};
const sameIdentity = (a: RootIdentity | undefined, b: RootIdentity | undefined) => a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino && a.uid === b.uid;
import { randomBytes, createHash } from 'node:crypto';
import { PrivateRunRegistry, ProcessOwnershipRegistry, superviseProcessAsync, type AsyncProcessPrimitive, type ExecutionTimer, type SupervisedRun } from '../../src/index.ts';
import { replayOwnershipJournal, type DurableOwnershipJournal } from '../../src/ownership-journal.ts';
import { assessExecutableIdentity, specForCommand, type ExecutableProbe } from './allowlist.ts';
import { assembleHs01EventChain, hs01PreflightOf, hs01StartRequestsOf, hs01TraceStateOf, type LifecycleChain } from './event-chain.ts';
import { verifyHs01ExecutionContext, type Hs01ContextSources, type Hs01ExecutionContext } from './execution-context.ts';
import { LIVE_PRODUCTION_FLAGS, type ProductionFlags } from './gate.ts';
import type { RejectionSource } from './harness.ts';
import { assessHarnessRoot, type RootProbe } from './isolation.ts';
import { HS01_EXECUTION_CONTRACT, HS01_POLICY_ITEMS_REQUIRED } from './real-entry.ts';
import { REAL_OS_EVIDENCE_FORMAT, assessRealOsEvidenceAuthenticity, issueRealOsVerifiedEvidence, realOsCandidateDigest } from './real-os-evidence.ts';

export type Hs01EntryMode = 'REAL_OS' | 'SYNTHETIC_INJECTED_OPERATIONS';

// What the provider receives: the run's journal and the approved working-directory contract. It returns the HS-01
// primitive with its binding-issued trace (or nothing).
export interface Hs01PrimitiveRequest {
  readonly journal: DurableOwnershipJournal;
  readonly contract: { readonly path: string; readonly tmpdir: string; readonly repositoryRoot: string; readonly uid: number };
}
export type Hs01PrimitiveProvider = (request: Hs01PrimitiveRequest) => { readonly primitive: AsyncProcessPrimitive; readonly trace: object } | undefined;

export interface Hs01EntryInput {
  readonly mode: Hs01EntryMode;
  readonly sources: Hs01ContextSources;
  readonly root: string;
  readonly repositoryRoot: string;
  readonly rootProbe: RootProbe;
  readonly executableProbe: ExecutableProbe;
  readonly rejections: RejectionSource;
  readonly timer: ExecutionTimer;
  readonly provider: Hs01PrimitiveProvider;
}

// Recorded with every candidate: what this entry cannot prove (A04(b) is added when the live probe did not answer).
export const HS01_ENTRY_NOT_PROVEN = Object.freeze([
  'CWD_APPLIED_BY_OS_NOT_PROVEN',
  'EXECUTABLE_PATH_TOCTOU_NOT_PROVEN',
  'NETWORK_ISOLATION_NOT_CLAIMED',
  'TIMER_PROVENANCE_NOT_PROVEN',
  'CONTEXT_PROVIDED_BY_RUNNER_NOT_SIGNED',
]);
export const HS01_SYNTHETIC_LIMITATION = 'SYNTHETIC_INJECTED_OPERATIONS_NOT_REAL_OS';
// After the supervisor returned: bounded wait for a late close / resolution (virtual or monotonic time).
export const HS01_SETTLE_MS = 1000;

export interface Hs01Cleanup {
  readonly rules: readonly string[];
  readonly unresolvedInMemory: number;
  readonly unreapedChildren: number;
  readonly uncorroborated: readonly number[];
  readonly unresolvedInRegistry: number;
  readonly recoveryRequired: boolean;
}

export interface Hs01EntryResult {
  readonly decision: 'REFUSED' | 'RAN_WITH_INJECTED_OPERATIONS';
  readonly mode: string;
  readonly reasons: readonly string[];
  // Start requests the binding recorded (0 whenever the entry refused before the start).
  readonly startRequests: number;
  readonly contextDigest: string | null;
  readonly runId: string | null;
  readonly run: { readonly childState: string; readonly groupState: string; readonly handleState: string; readonly exit: unknown } | null;
  readonly cleanup: Hs01Cleanup | null;
  readonly runClose: string | null;
  readonly chain: { readonly status: string; readonly reasons: readonly string[] } | null;
  readonly candidate: Readonly<Record<string, unknown>> | null;
  readonly evidence: { readonly evidenceClass: 'SYNTHETIC_INJECTED_OPERATIONS' | 'REAL_OS_CANDIDATE'; readonly digest: string; readonly contract: string; readonly authenticity: string; readonly dataFailures: readonly string[]; readonly authenticityFailures: readonly string[] } | null;
  readonly issuance: { readonly status: 'REFUSED'; readonly reasons: readonly string[] } | null;
}

const sha256 = (s: string) => `sha256:${createHash('sha256').update(s, 'utf8').digest('hex')}`;
const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strings = (v: unknown): readonly string[] => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : []);
const describe = (e: unknown): string => {
  try {
    return String((e as { message?: unknown })?.message ?? e).slice(0, 120);
  } catch {
    return 'unprintable';
  }
};
const deepFreeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
};

function refusedResult(mode: unknown, reasons: readonly string[], contextDigest: string | null, startRequests = 0, runId: string | null = null): Hs01EntryResult {
  return deepFreeze({ decision: 'REFUSED' as const, mode: typeof mode === 'string' ? mode : 'INVALID', reasons: [...new Set(reasons)], startRequests, contextDigest, runId, run: null, cleanup: null, runClose: null, chain: null, candidate: null, evidence: null, issuance: null });
}

// The checks that need no I/O: the trusted context, the live policy of the checkout and the production flags.
function pureChecks(sources: unknown, flags: ProductionFlags): { readonly reasons: string[]; readonly context: Hs01ExecutionContext | undefined; readonly contextDigest: string | null; readonly policy: Readonly<Record<string, unknown>> } {
  const reasons: string[] = [];
  const v = verifyHs01ExecutionContext(sources);
  if (!v.ok) reasons.push(...v.rules.map((r) => `context:${r}`));
  const policy: Readonly<Record<string, unknown>> = v.livePolicy ?? Object.freeze({});
  const c = HS01_EXECUTION_CONTRACT;
  if (policy.phase !== c.phase || policy.implementationAuthorizationScope !== c.scope) reasons.push('live_policy_not_execution_scope');
  for (const item of HS01_POLICY_ITEMS_REQUIRED) {
    if (!strings(policy.implementationAllowed).includes(item)) reasons.push('live_policy_item_not_allowed');
    if (strings(policy.implementationDenied).includes(item)) reasons.push('live_policy_item_denied');
  }
  if (flags.realExecutionEnabled !== false || flags.limaRealTransportAuthorized !== false || flags.productionPrivateLedgerWriteAuthorized !== false || flags.productionVmConfigWriteAuthorized !== false || flags.trustedWallClockAvailable !== false || flags.trustedHumanAuthorizationKeys !== 0)
    reasons.push('production_flag_enabled');
  return { reasons, context: v.ok ? v.context : undefined, contextDigest: v.ok ? v.contextDigest : null, policy };
}

export async function runHs01ExecutionEntry(input: Hs01EntryInput): Promise<Hs01EntryResult> {
  const i = rec(input) as Partial<Hs01EntryInput>;
  const mode = i.mode;
  const pure = pureChecks(i.sources, LIVE_PRODUCTION_FLAGS);
  // The real path: refused in this scope before any probe, registry, provider or start (unconditional).
  if (mode === 'REAL_OS') return refusedResult(mode, ['real_os_execution_not_authorized_in_this_scope', 'real_primitive_release_denied', ...pure.reasons], pure.contextDigest);
  if (mode !== 'SYNTHETIC_INJECTED_OPERATIONS') return refusedResult(mode, ['mode_invalid', ...pure.reasons], pure.contextDigest);
  const reasons = [...pure.reasons];
  if (typeof i.provider !== 'function' || typeof i.timer !== 'object' || i.timer === null || typeof i.rootProbe !== 'object' || i.rootProbe === null || typeof i.executableProbe !== 'object' || i.executableProbe === null || typeof i.repositoryRoot !== 'string')
    return refusedResult(mode, ['input_invalid', ...reasons], pure.contextDigest);
  if (reasons.length > 0 || pure.context === undefined) return refusedResult(mode, reasons, pure.contextDigest);
  const ctx = pure.context;
  // The rejection monitor proves its registration by returning its unsubscribe function.
  const rejected: string[] = [];
  let unsubscribe: (() => void) | undefined;
  try {
    const u: unknown = i.rejections?.subscribe((reason) => void rejected.push(describe(reason)));
    if (typeof u === 'function') unsubscribe = u as () => void;
  } catch {
    unsubscribe = undefined;
  }
  const release = () => {
    try {
      unsubscribe?.();
    } catch {
      rejected.push('rejection_monitor_unsubscribe_failed');
    }
  };
  if (unsubscribe === undefined) return refusedResult(mode, ['rejection_monitor_required'], pure.contextDigest);
  // The root (fresh owner-only test root under the OS tmpdir) and the fixed executable's identity.
  const root = assessHarnessRoot(i.root, i.repositoryRoot, i.rootProbe);
  if (!root.ok) reasons.push(...root.rules.map((r) => `root:${r}`));
  const identity = assessExecutableIdentity('TRUE', i.executableProbe);
  if (!identity.ok) reasons.push(...identity.rules.map((r) => `executable:${r}`));
  let tmpdir = '';
  let uid = -1;
  try {
    tmpdir = i.rootProbe.tmpdirRealpath();
    uid = i.rootProbe.uid();
  } catch {
    reasons.push('root:root_unverifiable');
  }
  if (reasons.length > 0 || !root.ok || !identity.ok) {
    release();
    return refusedResult(mode, reasons, pure.contextDigest);
  }
  let registry: PrivateRunRegistry;
  try {
    registry = PrivateRunRegistry.open({ root: root.root, repositoryRoot: i.repositoryRoot });
  } catch (e) {
    release();
    return refusedResult(mode, [`registry_unavailable:${describe(e)}`], pure.contextDigest);
  }
  const runId = `hs01-${ctx.runId}-${ctx.runAttempt}`;
  try {
    const audit = registry.audit();
    if (audit.length > 0) return refusedResult(mode, ['registry_audit_failed', ...audit.map((p) => `registry:${p.rule}`)], pure.contextDigest);
    const begun = registry.beginRun(runId, randomBytes(16).toString('hex'));
    if (!begun.ok) return refusedResult(mode, ['run_registration_refused', ...begun.rules.map((r) => `registry:${r}`)], pure.contextDigest);
    const handle = begun.handle;
    const journal = handle.journal;
    const contract = Object.freeze({ path: root.root, tmpdir, repositoryRoot: i.repositoryRoot, uid });
    // The entry's own inspection of the root, before the provider runs.
    const rootBefore = identityOf(i.rootProbe, root.root);
    // A refusal after the registration closes the (empty) run; nothing was started.
    const abort = (rs: readonly string[], starts = 0): Hs01EntryResult => {
      try {
        registry.closeRun(handle);
      } catch {
        // left open: reported by the registry audit of the next session
      }
      return refusedResult(mode, rs, pure.contextDigest, starts, runId);
    };
    let made: ReturnType<Hs01PrimitiveProvider>;
    try {
      made = i.provider(Object.freeze({ journal, contract }));
    } catch {
      made = undefined;
    }
    if (made === undefined || typeof made !== 'object' || made === null) return abort(['primitive_unavailable']);
    // Provenance before the start: an HS-01 binding trace, INJECTED operations in this mode, only the creation record.
    const state = hs01TraceStateOf(made.trace);
    if (state === undefined || state.provenance.factory !== 'HS01' || state.provenance.operations !== 'INJECTED' || state.events !== 1)
      return abort(['primitive_provenance_mismatch'], hs01StartRequestsOf(made.trace));
    // Pairing: the primitive is the one this trace was issued for (same provenance record).
    const pre = hs01PreflightOf(made.primitive, made.trace);
    if (pre === undefined || !pre.paired) return abort(['primitive_trace_pairing_failed'], hs01StartRequestsOf(made.trace));
    // The binding's own CWD contract: one event, first, cwd = the approved root.
    const bound = pre.events[0];
    if (pre.events.length !== 1 || bound === undefined || bound.type !== 'CWD_CONTRACT_BOUND' || bound.order !== 1 || bound.primitiveId !== pre.provenance.primitiveId)
      return abort(['cwd_contract_not_bound'], hs01StartRequestsOf(made.trace));
    if (bound.detail.cwd !== root.root) return abort(['cwd_contract_mismatch'], hs01StartRequestsOf(made.trace));
    // The root identity: the entry's inspection before and after the provider (unchanged), equal to the binding's.
    const rootAfter = identityOf(i.rootProbe, root.root);
    if (rootBefore === undefined || rootAfter === undefined) return abort(['root_identity_unverifiable'], hs01StartRequestsOf(made.trace));
    if (!sameIdentity(rootBefore, rootAfter)) return abort(['root_replaced_during_provider'], hs01StartRequestsOf(made.trace));
    if (rootAfter.uid !== uid || !sameIdentity(rootAfter, { dev: String(bound.detail.dev), ino: String(bound.detail.ino), uid: Number(bound.detail.uid) }) || typeof bound.detail.dev !== 'string' || typeof bound.detail.ino !== 'string')
      return abort(['root_identity_mismatch'], hs01StartRequestsOf(made.trace));
    // The executable is checked again right before the start (same device / inode).
    const again = assessExecutableIdentity('TRUE', i.executableProbe);
    if (!again.ok || again.dev !== identity.dev || again.ino !== identity.ino) return abort(['executable_identity_changed']);
    const ownership = new ProcessOwnershipRegistry(HS01_EXECUTION_CONTRACT.maxProcesses);
    if (!ownership.attachJournal(journal)) return abort(['journal_attach_refused']);
    const spec = specForCommand({ executable: 'TRUE', args: [] }, HS01_EXECUTION_CONTRACT.limits);
    let run: SupervisedRun | undefined;
    const notes: string[] = [];
    try {
      run = await superviseProcessAsync(made.primitive, i.timer, spec, undefined, { ownership });
    } catch (e) {
      notes.push(`supervisor_failed:${describe(e)}`);
    }
    try {
      const w = i.timer.until(i.timer.now() + HS01_SETTLE_MS);
      try {
        await w.fired;
      } finally {
        w.dispose();
      }
    } catch {
      notes.push('settle_timer_failed');
    }
    const rb = journal.readBack();
    const text = rb.ok ? rb.text : '';
    if (!rb.ok) notes.push(`journal_readback:${rb.rule}`);
    const chain = assembleHs01EventChain({ trace: made.trace, journalText: text, journalRunId: runId, session: journal.session, run: { ciRunId: ctx.runId, attempt: ctx.runAttempt } });
    const recon = registry.unresolvedOwnership(runId);
    release();
    const cleanup = assessHs01Cleanup({ run, ownership, text, runId, session: journal.session, chain, recon, problems: [...notes, ...rejected.map((r) => `unhandled_rejection:${r}`)] });
    const candidate = buildHs01EvidenceCandidate({ context: ctx, chain, run, cleanup, journal: { runId, session: journal.session, text } });
    const live = { trace: made.trace, approvedRoot: root.root };
    const assessment = assessRealOsEvidenceAuthenticity(candidate, pure.policy, live);
    const issuance = issueRealOsVerifiedEvidence(candidate, pure.policy, live);
    // A clean run is closed (the registry refuses while anything is unresolved: the run then stays open for recovery).
    let runClose: string;
    try {
      runClose = registry.closeRun(handle).finalState;
    } catch (e) {
      runClose = `refused:${describe(e)}`;
    }
    return deepFreeze({
      decision: 'RAN_WITH_INJECTED_OPERATIONS' as const,
      mode,
      reasons: Object.freeze([...notes]),
      startRequests: hs01StartRequestsOf(made.trace),
      contextDigest: pure.contextDigest,
      runId,
      run: run === undefined ? null : { childState: run.childState, groupState: run.groupState, handleState: run.handleState, exit: run.outcome.exit },
      cleanup,
      runClose,
      chain: { status: chain.status, reasons: chain.reasons },
      candidate,
      evidence: {
        evidenceClass: chain.provenance?.operations === 'REAL' ? ('REAL_OS_CANDIDATE' as const) : ('SYNTHETIC_INJECTED_OPERATIONS' as const),
        digest: String(rec(candidate.integrity).digest),
        contract: assessment.data.contract,
        authenticity: assessment.authenticity,
        dataFailures: assessment.data.failures,
        authenticityFailures: assessment.failures,
      },
      issuance: { status: issuance.status, reasons: issuance.reasons },
    });
  } finally {
    release();
    registry.close();
  }
}

// Cleanup audit of the single HS-01 start. A RESOLVED record counts only when the binding trace corroborates it (the
// event chain joins START_CONFIRMED / REAP / GONE / RELEASED to the journal): self-declared resolutions are not trusted.
export function assessHs01Cleanup(input: {
  readonly run: SupervisedRun | undefined;
  readonly ownership: ProcessOwnershipRegistry;
  readonly text: string;
  readonly runId: string;
  readonly session: string;
  readonly chain: LifecycleChain;
  readonly recon: { readonly ok: true; readonly unresolved: readonly unknown[] } | { readonly ok: false; readonly rule: string };
  readonly problems: readonly string[];
}): Hs01Cleanup {
  const rules: string[] = [...input.problems];
  const unresolvedInMemory = input.ownership.unresolved().length;
  if (unresolvedInMemory > 0) rules.push('ownership_unresolved_in_memory');
  const replay = replayOwnershipJournal(input.text, input.runId);
  if (!replay.ok) rules.push(`journal_not_replayable:${replay.rule}`);
  else {
    if (replay.unresolved.length > 0) rules.push('ownership_unresolved_in_journal');
    if (replay.records.some((r) => r.session !== input.session)) rules.push('foreign_session_records');
    if (replay.records.length !== 1) rules.push('journal_record_count');
  }
  const unreaped = input.run === undefined || input.run.childState !== 'REAPED' ? 1 : 0;
  if (unreaped > 0) rules.push('unreaped_child_observed');
  if (input.run !== undefined && input.run.handleState !== 'RELEASED') rules.push('handle_not_released');
  if (input.run !== undefined && input.run.groupState !== 'GONE') rules.push('group_not_gone');
  const uncorroborated = input.chain.reasons.some((r) => r === 'journal_lifecycle_mismatch' || r === 'journal_event_correspondence_missing' || r === 'journal_event_order_mismatch') ? [1] : [];
  if (uncorroborated.length > 0) rules.push('journal_resolution_not_corroborated');
  if (input.chain.status !== 'COMPLETE') rules.push(`event_chain_${input.chain.status.toLowerCase()}`);
  let unresolvedInRegistry = 0;
  if (!input.recon.ok) rules.push(`registry_reconstruction:${input.recon.rule}`);
  else if ((unresolvedInRegistry = input.recon.unresolved.length) > 0) rules.push('registry_reconstructs_unresolved');
  // NOT_PROVEN (e.g. no close observed) is not a recovery case on its own; every other finding is.
  const recoveryRequired = rules.some((r) => r !== 'event_chain_not_proven');
  return deepFreeze({ rules: [...new Set(rules)], unresolvedInMemory, unreapedChildren: unreaped, uncorroborated, unresolvedInRegistry, recoveryRequired });
}

// The evidence candidate of one HS-01 run, derived from the verified context, the binding trace (event chain), the
// supervisor's run and the journal read back from its own file. Nothing is taken from a caller's declaration. A run on
// INJECTED operations is labelled synthetic in the candidate itself (environmentKind, binding kind, limitation), so it
// can never pass the REAL_OS contract.
export function buildHs01EvidenceCandidate(input: { readonly context: Hs01ExecutionContext; readonly chain: LifecycleChain; readonly run: SupervisedRun | undefined; readonly cleanup: Hs01Cleanup; readonly journal: { readonly runId: string; readonly session: string; readonly text: string } }): Readonly<Record<string, unknown>> {
  const { context: ctx, chain } = input;
  const real = chain.provenance?.operations === 'REAL';
  const ev = (type: string) => chain.events.find((e) => e.type === type);
  const bound = ev('START_INTENT_BOUND');
  const exit = ev('EXIT_OBSERVED');
  const outcome = input.run?.outcome;
  const c = HS01_EXECUTION_CONTRACT;
  const limitations = [...(real ? [] : [HS01_SYNTHETIC_LIMITATION]), ...HS01_ENTRY_NOT_PROVEN, ...(chain.claims.groupObservedLive === 'OBSERVED' ? [] : ['A04_GROUP_FORMATION_NOT_PROVEN'])];
  const base: Record<string, unknown> = {
    format: REAL_OS_EVIDENCE_FORMAT,
    environmentKind: real ? 'REAL_OS' : 'SYNTHETIC_INJECTED_OPERATIONS',
    authorization: { humanDecision: ctx.authorization.humanDecision, decisionId: ctx.authorization.decisionId, scope: ctx.authorization.scope, reviewedCommitSha: ctx.authorization.reviewedCommitSha, authorizedBy: ctx.authorization.authorizedBy },
    execution: {
      commitSha: ctx.checkedOutSha,
      ci: { runId: ctx.runId, runAttempt: ctx.runAttempt, workflow: ctx.workflow, event: ctx.event },
      runner: { os: ctx.runtime.os, kernel: ctx.runtime.kernel, image: ctx.runtime.image },
      nodeVersion: ctx.runtime.nodeVersion,
      contextDigest: sha256(JSON.stringify(ctx)),
      policyDigest: ctx.policyDigest,
      environmentProtection: { environment: ctx.environmentProtection.environment, requiredReviewers: [...ctx.environmentProtection.requiredReviewers], approvedBy: [...ctx.environmentProtection.approvedBy] },
    },
    scenarioId: c.scenarioId,
    command: { file: c.command.file, args: [...c.command.args], env: { ...c.command.env }, shell: false },
    binding: { kind: real ? 'NODE_OS_PROCESS_BINDING' : 'NODE_OS_PROCESS_BINDING_INJECTED_OPERATIONS' },
    journal: { runId: input.journal.runId, session: input.journal.session, digest: sha256(input.journal.text), text: input.journal.text },
    observations: {
      startIntentRecordId: typeof bound?.detail.recordId === 'number' ? bound.detail.recordId : 0,
      start: ev('START_CONFIRMED') !== undefined ? 'STARTED' : 'NOT_STARTED',
      groupConfigured: chain.claims.groupConfigured,
      newProcessGroup: chain.claims.groupObservedLive === 'OBSERVED',
      exit: exit === undefined ? null : JSON.parse(JSON.stringify(exit.detail)),
      closeObserved: ev('CLOSE_OBSERVED') !== undefined,
      reap: ev('REAP_CONFIRMED') !== undefined ? 'REAP_CONFIRMED' : 'NOT_CONFIRMED',
      group: chain.claims.groupGoneAfterExit ? 'GONE' : (input.run?.groupState ?? 'UNKNOWN'),
      release: ev('HANDLE_RELEASED') !== undefined ? 'RELEASED' : (input.run?.handleState ?? 'UNKNOWN'),
      signalsSent: [...(outcome?.termSent === true ? ['SIGTERM'] : []), ...(outcome?.killSent === true ? ['SIGKILL'] : [])],
    },
    events: JSON.parse(JSON.stringify(chain.events)),
    cleanup: { rules: [...input.cleanup.rules], unresolvedInMemory: input.cleanup.unresolvedInMemory, unreapedChildren: input.cleanup.unreapedChildren, uncorroborated: [...input.cleanup.uncorroborated] },
    recoveryRequired: input.cleanup.recoveryRequired,
    emergencyStop: input.cleanup.rules.filter((r) => r.startsWith('unhandled_rejection:')).length > 0 ? ['UNHANDLED_REJECTION'] : [],
    scenarioVerdict: chain.status === 'COMPLETE' && input.cleanup.rules.length === 0 && rec(exit?.detail).code === 0 && Object.keys(rec(exit?.detail)).join(',') === 'code' ? 'OBSERVED_AS_EXPECTED' : 'NOT_AS_EXPECTED',
    limitations,
  };
  return deepFreeze({ ...base, integrity: { digest: realOsCandidateDigest(base) } });
}
