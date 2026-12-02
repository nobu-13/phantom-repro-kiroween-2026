// B2 limited OS process lifecycle harness: the real-OS entry interface for the first execution candidate, HS-01
// (TEST ONLY). Authorization TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY: interface and data validation only.
//
// Separation of the entries:
//   runSyntheticHarness(...)          synthetic only: requires the issued fake primitive (provenance.ts) and is never
//                                     given a real primitive; unchanged by this module.
//   runRealOsLifecycleHarness(...)    gate.ts, constant refusal (unchanged).
//   prepareRealOsHs01Execution(...)   this module. Takes DATA only (no primitive, no timer, no operations): it validates
//                                     a future HS-01 execution request against the proposed authorization contract and
//                                     ALWAYS returns REFUSED. There is no Boolean, environment variable, CLI flag or
//                                     policy value that turns it into an execution: the decision type has one value,
//                                     and the real-OS binding is not imported (checked statically).
//
// Future composition (design only, next Human Gate; NOT wired here):
//   1. CI job (os-lifecycle-harness.yml, environment with a required reviewer) checks out the reviewed commit;
//   2. the entry validates the request (this module) and the live policy (an HS-01 execution scope the checker accepts);
//   3. assessHarnessRoot on a fresh <tmpdir>/phantom-rc-private-root-* (0700); PrivateRunRegistry.open + beginRun creates
//      the run's DurableOwnershipJournal; audit() must be empty;
//   4. assessExecutableIdentity('TRUE') at the start and again right before the start request;
//   5. createHs01ProcessPrimitive(real operations, cwd contract) (src/os-process-binding.ts: explicit child cwd = the
//      approved root, PROBE_ONLY handle, binding-issued trace, provenance REAL) and createExecutionTimer()
//      (src/os-clock-timer.ts). Exposing the real operations to this path is the wiring step of the next Human Gate; the
//      synthetic provenance check is never relaxed;
//   6. superviseProcessAsync with ProcessOwnershipRegistry(1) and the journal attached (reserve -> START_INTENT fsync
//      -> start), one HS-01 start only;
//   7. assessCleanup (journal replayed from the file, every RESOLVED corroborated), the event chain (event-chain.ts:
//      binding trace + journal), then the candidate is assessed by real-os-evidence.ts (data + authenticity); issuance
//      needs its own authorization.
import { FIXED_EXECUTABLES, HARNESS_ENVIRONMENT } from './allowlist.ts';
import { LIVE_PRODUCTION_FLAGS, type ProductionFlags } from './gate.ts';
import type { RejectionSource } from './harness.ts';

// --- the proposed HS-01 authorization contract (data; nothing here grants it) ------------------------------------------
export const HS01_EXECUTION_CONTRACT = Object.freeze({
  humanDecision: 'B2_HS01_REAL_OS_EXECUTION_AUTHORIZED',
  scope: 'TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY',
  phase: 'task-b-b2-limited-os-hs01-execution',
  scenarioId: 'HS-01-start-exit',
  command: Object.freeze({ file: FIXED_EXECUTABLES.TRUE.file, args: Object.freeze([] as string[]), env: HARNESS_ENVIRONMENT, shell: false as const }),
  maxProcesses: 1,
  limits: Object.freeze({ timeoutMs: 5000, graceMs: 2000, killReapBoundMs: 2000, maxStdoutBytes: 1024, maxStderrBytes: 1024, runBudgetMs: 60_000, jobTimeoutMinutes: 5 }),
  workflow: '.github/workflows/os-lifecycle-harness.yml',
  event: 'workflow_dispatch',
  githubEnvironment: 'phantom-os-lifecycle-hs01',
  runner: 'ubuntu-24.04',
  repository: 'nobu-13/phantom-repro',
  intentSource: 'JOURNAL_CAPABILITY',
});
// Policy items a future HS-01 execution scope would have to allow (the process-start label is checked by the policy
// checker itself; test files may not name it).
export const HS01_POLICY_ITEMS_REQUIRED = Object.freeze(['os_process_binding_execution', 'actual_os_process_lifecycle_testing', 'os_lifecycle_harness_execution_enablement', 'real_os_binding_wiring', 'ci_real_os_job_execution'] as const);

export interface RealOsExecutionAuthorization {
  readonly humanDecision: string;
  readonly decisionId: string;
  readonly scope: string;
  readonly authorizedBy: 'human';
  readonly reviewedCommitSha: string;
  readonly scenarios: readonly string[];
  readonly command: { readonly file: string; readonly args: readonly string[]; readonly env: Readonly<Record<string, string>>; readonly shell: false };
  readonly maxProcesses: number;
  readonly limits: { readonly timeoutMs: number; readonly graceMs: number; readonly killReapBoundMs: number; readonly maxStdoutBytes: number; readonly maxStderrBytes: number; readonly runBudgetMs: number; readonly jobTimeoutMinutes: number };
  readonly workflow: string;
  readonly githubEnvironment: string;
}

export interface RealOsExecutionRequest {
  readonly authorization: RealOsExecutionAuthorization;
  readonly scenarioId: string;
  readonly executionCommitSha: string;
  readonly ci: { readonly runId: string; readonly runAttempt: number; readonly workflow: string; readonly event: string; readonly runner: string; readonly repository: string; readonly sha: string };
  readonly root: string;
  // WP3: the child cwd is the approved root itself.
  readonly childCwd: string;
  // WP3: only the journal-backed intent capability (issueHs01IntentCapability).
  readonly intentSource: 'JOURNAL_CAPABILITY';
  // WP3: the human record that the GitHub Environment has a required reviewer (repository setting: NOT_PROVEN by code).
  readonly environmentProtection: { readonly environment: string; readonly requiredReviewers: true; readonly verifiedBy: 'human'; readonly record: string };
}

// Monitors are required for a real run (WP1): the rejection source must exist and have a subscribe function. It is
// not subscribed here (nothing runs).
export interface RealOsMonitors {
  readonly rejections: RejectionSource;
}

export const REAL_OS_ENTRY_REASONS = Object.freeze([
  // Unconditional in this scope.
  'real_os_execution_not_authorized_in_this_scope',
  'real_os_binding_not_wired',
  // Data validation of the future conditions.
  'request_not_plain_data',
  'request_contains_implementation',
  'authorization_decision_mismatch',
  'authorization_scope_mismatch',
  'authorization_not_human',
  'authorization_decision_id_missing',
  'authorization_commit_invalid',
  'authorization_scenarios_not_hs01_only',
  'authorization_command_not_fixed',
  'authorization_process_limit_not_one',
  'authorization_limits_exceeded',
  'authorization_workflow_mismatch',
  'authorization_environment_mismatch',
  'scenario_not_authorized',
  'execution_commit_mismatch',
  'ci_identity_invalid',
  'root_not_absolute',
  'child_cwd_not_root',
  'intent_source_not_trusted',
  'environment_protection_not_confirmed',
  'rejection_monitor_required',
  'live_policy_not_execution_scope',
  'live_policy_item_not_allowed',
  'live_policy_item_denied',
  'production_flag_enabled',
] as const);
export type RealOsEntryReason = (typeof REAL_OS_ENTRY_REASONS)[number];

export interface RealOsEntryDecision {
  readonly decision: 'REFUSED';
  readonly reasons: readonly RealOsEntryReason[];
  // The data-validation part only: true when the request matches the proposed contract. Informational: it never
  // changes the decision.
  readonly requestMatchesProposedContract: boolean;
}

const SHA = /^[0-9a-f]{40}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const sameList = (a: unknown, b: readonly unknown[]) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
const strings = (v: unknown): readonly string[] => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : []);
// Plain JSON data only: no functions, symbols, class instances, getters or cycles.
function plainData(v: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return true;
  if (Array.isArray(v)) return v.every((x) => plainData(x, depth + 1));
  if (!isRecord(v)) return false;
  return Object.keys(v).every((k) => {
    const d = Object.getOwnPropertyDescriptor(v, k);
    return d !== undefined && 'value' in d && plainData(d.value, depth + 1);
  });
}

// Pure validation of the future HS-01 conditions. Never subscribes, reads a file, or starts anything.
export function validateRealOsHs01Request(request: unknown, monitors: unknown, livePolicy: unknown, flags: ProductionFlags = LIVE_PRODUCTION_FLAGS): readonly RealOsEntryReason[] {
  const reasons = new Set<RealOsEntryReason>();
  if (!isRecord(request) || !plainData(request)) {
    reasons.add(typeof request === 'object' && request !== null ? 'request_contains_implementation' : 'request_not_plain_data');
  }
  const r = (isRecord(request) ? request : {}) as Partial<Record<keyof RealOsExecutionRequest, unknown>>;
  if (isRecord(request) && Object.keys(request).sort().join(',') !== 'authorization,childCwd,ci,environmentProtection,executionCommitSha,intentSource,root,scenarioId') reasons.add('request_contains_implementation');
  const a = (isRecord(r.authorization) ? r.authorization : {}) as Partial<Record<keyof RealOsExecutionAuthorization, unknown>>;
  const c = HS01_EXECUTION_CONTRACT;
  if (a.humanDecision !== c.humanDecision) reasons.add('authorization_decision_mismatch');
  if (a.scope !== c.scope) reasons.add('authorization_scope_mismatch');
  if (a.authorizedBy !== 'human') reasons.add('authorization_not_human');
  if (typeof a.decisionId !== 'string' || !/^[A-Z0-9][A-Z0-9_-]{2,63}$/.test(a.decisionId)) reasons.add('authorization_decision_id_missing');
  if (typeof a.reviewedCommitSha !== 'string' || !SHA.test(a.reviewedCommitSha)) reasons.add('authorization_commit_invalid');
  if (!sameList(a.scenarios, [c.scenarioId])) reasons.add('authorization_scenarios_not_hs01_only');
  const cmd = (isRecord(a.command) ? a.command : {}) as Record<string, unknown>;
  const env = isRecord(cmd.env) ? cmd.env : undefined;
  if (cmd.file !== c.command.file || !sameList(cmd.args, c.command.args) || cmd.shell !== false || env === undefined || Object.keys(env).join(',') !== Object.keys(c.command.env).join(',') || Object.keys(c.command.env).some((k) => env[k] !== c.command.env[k]) || Object.keys(cmd).sort().join(',') !== 'args,env,file,shell')
    reasons.add('authorization_command_not_fixed');
  if (a.maxProcesses !== c.maxProcesses) reasons.add('authorization_process_limit_not_one');
  const lim = (isRecord(a.limits) ? a.limits : {}) as Record<string, unknown>;
  for (const [k, max] of Object.entries(c.limits)) if (typeof lim[k] !== 'number' || !Number.isSafeInteger(lim[k]) || (lim[k] as number) < 1 || (lim[k] as number) > max) reasons.add('authorization_limits_exceeded');
  if (a.workflow !== c.workflow) reasons.add('authorization_workflow_mismatch');
  if (a.githubEnvironment !== c.githubEnvironment) reasons.add('authorization_environment_mismatch');
  if (r.scenarioId !== c.scenarioId) reasons.add('scenario_not_authorized');
  if (typeof r.executionCommitSha !== 'string' || r.executionCommitSha !== a.reviewedCommitSha) reasons.add('execution_commit_mismatch');
  const ci = (isRecord(r.ci) ? r.ci : {}) as Record<string, unknown>;
  if (typeof ci.runId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(ci.runId) || typeof ci.runAttempt !== 'number' || !Number.isSafeInteger(ci.runAttempt) || ci.runAttempt < 1 || ci.workflow !== c.workflow || ci.event !== c.event || ci.runner !== c.runner || ci.repository !== c.repository || ci.sha !== r.executionCommitSha)
    reasons.add('ci_identity_invalid');
  if (typeof r.root !== 'string' || !r.root.startsWith('/')) reasons.add('root_not_absolute');
  if (typeof r.childCwd !== 'string' || r.childCwd !== r.root) reasons.add('child_cwd_not_root');
  if (r.intentSource !== c.intentSource) reasons.add('intent_source_not_trusted');
  const ep = (isRecord(r.environmentProtection) ? r.environmentProtection : {}) as Record<string, unknown>;
  if (ep.environment !== c.githubEnvironment || ep.requiredReviewers !== true || ep.verifiedBy !== 'human' || typeof ep.record !== 'string' || ep.record.length < 8 || Object.keys(ep).sort().join(',') !== 'environment,record,requiredReviewers,verifiedBy') reasons.add('environment_protection_not_confirmed');
  const m = (typeof monitors === 'object' && monitors !== null ? monitors : {}) as Record<string, unknown>;
  const rej = m.rejections as { subscribe?: unknown } | undefined;
  if (typeof rej !== 'object' || rej === null || typeof rej.subscribe !== 'function') reasons.add('rejection_monitor_required');
  const p = isRecord(livePolicy) ? livePolicy : {};
  if (p.phase !== c.phase || p.implementationAuthorizationScope !== c.scope) reasons.add('live_policy_not_execution_scope');
  for (const item of HS01_POLICY_ITEMS_REQUIRED) {
    if (!strings(p.implementationAllowed).includes(item)) reasons.add('live_policy_item_not_allowed');
    if (strings(p.implementationDenied).includes(item)) reasons.add('live_policy_item_denied');
  }
  if (flags.realExecutionEnabled !== false || flags.limaRealTransportAuthorized !== false || flags.productionPrivateLedgerWriteAuthorized !== false || flags.productionVmConfigWriteAuthorized !== false || flags.trustedWallClockAvailable !== false || flags.trustedHumanAuthorizationKeys !== 0)
    reasons.add('production_flag_enabled');
  return Object.freeze(REAL_OS_ENTRY_REASONS.filter((x) => reasons.has(x)));
}

// The HS-01 real-OS entry. Data in, REFUSED out, always. Takes no primitive and no timer.
export function prepareRealOsHs01Execution(request: unknown, monitors: unknown, livePolicy: unknown): RealOsEntryDecision {
  const validation = validateRealOsHs01Request(request, monitors, livePolicy);
  const reasons: RealOsEntryReason[] = ['real_os_execution_not_authorized_in_this_scope', 'real_os_binding_not_wired', ...validation];
  return Object.freeze({ decision: 'REFUSED' as const, reasons: Object.freeze(REAL_OS_ENTRY_REASONS.filter((x) => reasons.includes(x))), requestMatchesProposedContract: validation.length === 0 });
}

// --- HS-01 real-OS acceptance plan (data; b2-limited-os-hs01-execution-proposal.md) ------------------------------------
export const HS01_ACCEPTANCE_STEPS = Object.freeze([
  { id: 'A01', check: 'fixed executable identity at the run start and right before the start (root-owned, 0755-like, no link, no setuid, same dev / inode)', evidence: 'command.identity' },
  { id: 'A02', check: 'durable START_INTENT (fsync) before the start request; the observer binds it to the start', evidence: 'journal.records[0].events[0]' },
  { id: 'A03', check: 'child start confirmed (STARTED, pid > 1, diagnostic only)', evidence: 'observations.start' },
  { id: 'A04', check: 'process group, three separate facts: (a) detached: true configured by the binding [required]; (b) a live probe answered PRESENT before the exit [OBSERVED or NOT_PROVEN for a short-lived child, never assumed]; (c) GONE (ESRCH) after the exit [required]', evidence: 'chain.claims' },
  { id: 'A05', check: 'exit code 0, no signal', evidence: 'observations.exit' },
  { id: 'A06', check: "'exit' observed; 'close' observed after it (binding event order)", evidence: 'chain.events' },
  { id: 'A07', check: 'reap confirmed (REAP_CONFIRMED)', evidence: 'observations.reap' },
  { id: 'A08', check: 'group GONE (ESRCH) after the exit', evidence: 'observations.group' },
  { id: 'A09', check: 'handle RELEASED after the exit', evidence: 'observations.release' },
  { id: 'A10', check: 'journal replays from the file: one record, events INTENT / CONFIRMED / REAP / GONE / RELEASED / RESOLVED, corroborated', evidence: 'journal' },
  { id: 'A11', check: 'no recovery: cleanup rules empty, no emergency stop, nothing unresolved or unreaped, no signal sent', evidence: 'cleanup' },
] as const);

export const HS01_SAFETY_CONSTRAINTS = Object.freeze([
  'fixed command /usr/bin/true, arguments [], environment { LC_ALL: "C" }, shell false',
  'owner-only test root under the OS tmpdir; never the production private root',
  'at most 1 process; one start request',
  'bounded timeout (5 s), bounded output (1024 bytes each), run budget 60 s, job timeout 5 minutes',
  'no network required (network use is not the same as network isolation: the hosted runner does not block it)',
  'no recovery kill by PID / PGID; no signal other than the group existence probe (signal 0) to the own group',
]);

export const HS01_FAILURE_DISPOSITION = Object.freeze({
  START_UNKNOWN: 'RECOVERY_REQUIRED',
  JOURNAL_FAILURE: 'RECOVERY_REQUIRED',
  REAP_UNCONFIRMED: 'RECOVERY_REQUIRED',
  GROUP_UNKNOWN: 'RECOVERY_REQUIRED',
  RELEASE_FAILED: 'RECOVERY_REQUIRED',
  UNEXPECTED_SIGNAL: 'RECOVERY_REQUIRED',
  EXIT_CODE_NOT_ZERO: 'FAILED',
  AUTHORIZATION_MISMATCH: 'REFUSED',
  IDENTITY_CHANGED: 'REFUSED',
} as const);

// Open items before any real HS-01 run. BLOCKER: must be resolved (or explicitly accepted by a human) first.
export const HS01_OPEN_ITEMS = Object.freeze([
  { id: 'cwd_not_applied_by_binding', status: 'CLOSED_IN_CODE_NOT_PROVEN_ON_OS', detail: 'The HS-01 binding factory passes the approved root as the explicit child cwd and re-checks its identity right before the start (fake OS operations). That the OS applied it is NOT_PROVEN until a real run.' },
  { id: 'executable_path_toctou', status: 'NOT_PROVEN', detail: 'The binding starts by path: a replacement between the last identity check and exec is not excluded.' },
  { id: 'network_isolation_not_guaranteed', status: 'NOT_PROVEN', detail: 'HS-01 uses no network; the hosted runner does not block network. Network non-use is recorded, network isolation is not claimed.' },
  { id: 'environment_required_reviewer', status: 'NOT_PROVEN', detail: 'The GitHub Environment protection (required reviewer) cannot be proven from code; it stays NOT_PROVEN until a human verifies the repository settings.' },
  { id: 'real_binding_provenance', status: 'CLOSED_IN_CODE', detail: 'bindingProvenanceOf / bindingTraceOf (factory HS01, operations REAL | INJECTED, opaque trace). REAL operations are not exported, so no REAL HS-01 primitive exists in this scope; exposing them is the next wiring step.' },
  { id: 'group_formation_short_lived_child', status: 'NOT_PROVEN', detail: '/usr/bin/true may be gone before the live probe: A04(b) can stay NOT_PROVEN without being a failure. Deterministic group formation is proposed for an HS-02-like run (sleep) at a later gate.' },
  { id: 'real_operations_wiring', status: 'BLOCKER', detail: 'The real operations are not reachable by any entry (by design in this scope). The next gate must review the exact change that exposes them to the HS-01 entry only.' },
] as const);
