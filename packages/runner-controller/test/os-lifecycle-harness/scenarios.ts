// B2 limited OS process lifecycle harness: fixed scenario definitions and the ROS acceptance matrix (TEST ONLY, data).
// Every scenario names one fixed command (allowlist.ts), its exact expected supervisor trace, the signals it expects to
// be delivered (only while the child is unreaped), the exact ownership journal events of each record, the expected
// recovery state, the evidence to collect, its bounds, its cleanup rule and how failures are classified.
// `realOs` states what a future real run could prove. Items that only a real OS can prove are never marked as proven by
// a synthetic run (the synthetic verdict is SYNTHETICALLY_VERIFIED, the real one stays NOT_RUN / NOT_PROVEN).
import type { OwnershipJournalEvent, SupervisorPolicy, SupervisorState } from '../../src/index.ts';
import type { FixedCommand } from './allowlist.ts';

export type ScenarioDriver = 'RUN_TO_EXIT' | 'TIMEOUT_TERMINATE' | 'CANCEL_DURING_RUN' | 'PROBE_WHILE_RUNNING' | 'SIGNAL_AFTER_EXIT' | 'CONCURRENT_BOUND' | 'UNREAPED_LATE_EXIT';

export type RealOsDisposition =
  // Deterministic with the allowlist; may run in the main job of a future authorized run.
  | 'REAL_OS_CANDIDATE'
  // Real-OS timing decides which branch is taken; the other branch makes the ROS item NOT_PROVEN (not FAILED).
  | 'REAL_OS_CANDIDATE_NONDETERMINISTIC';

export interface HarnessScenario {
  readonly id: string;
  readonly ros: readonly string[];
  readonly objective: string;
  readonly preconditions: readonly string[];
  readonly command: FixedCommand;
  readonly driver: ScenarioDriver;
  // Concurrent starts (CONCURRENT_BOUND only); the run's ownership bound is HARNESS_LIMITS.maxConcurrentProcesses.
  readonly parallel?: number;
  readonly cancelAtMs?: number;
  readonly limits: { readonly timeoutMs: number; readonly graceMs: number; readonly killReapBoundMs: number; readonly maxStdoutBytes: number; readonly maxStderrBytes: number };
  readonly policy: SupervisorPolicy;
  readonly expectedTrace: readonly SupervisorState[];
  // For CONCURRENT_BOUND: the trace of the refused start.
  readonly expectedRefusedTrace?: readonly SupervisorState[];
  readonly expectedSignals: readonly ('SIGTERM' | 'SIGKILL')[];
  readonly expectedJournal: readonly OwnershipJournalEvent[];
  readonly expectedRecovery: 'NONE';
  readonly elapsedBoundsMs?: readonly [number, number];
  readonly evidence: readonly string[];
  readonly cleanupRule: string;
  readonly failureClassification: Readonly<Record<string, 'FAILED' | 'RECOVERY_REQUIRED' | 'NOT_PROVEN'>>;
  readonly realOs: { readonly disposition: RealOsDisposition; readonly provesOnRealOs: readonly string[]; readonly notProvenHere: readonly string[] };
}

const POLICY: SupervisorPolicy = Object.freeze({ startTimeoutMs: 2000, lateStartBoundMs: 2000, groupSettleMs: 500, groupProbeAttempts: 3 });
const LIMITS = Object.freeze({ timeoutMs: 5000, graceMs: 2000, killReapBoundMs: 2000, maxStdoutBytes: 1024, maxStderrBytes: 1024 });
const COMMON_EVIDENCE = Object.freeze(['scenarioId', 'environment', 'repositoryCommitSha', 'commandIdentity', 'processIdentity(diagnostic)', 'journalDigest', 'lifecycleEvents', 'signalAttempts', 'groupProbes', 'cleanup', 'recoveryRequired', 'verdict', 'limitations']);
const COMMON_FAILURES = Object.freeze({
  trace_mismatch: 'FAILED',
  journal_mismatch: 'FAILED',
  signal_mismatch: 'FAILED',
  signal_after_exit_delivered: 'FAILED',
  group_not_gone: 'RECOVERY_REQUIRED',
  reap_unconfirmed: 'RECOVERY_REQUIRED',
  release_failed: 'RECOVERY_REQUIRED',
  ownership_unresolved: 'RECOVERY_REQUIRED',
  journal_failure: 'RECOVERY_REQUIRED',
  journal_resolution_not_corroborated: 'RECOVERY_REQUIRED',
  elapsed_out_of_bounds: 'FAILED',
} as const);
const CLEAN_JOURNAL: readonly OwnershipJournalEvent[] = Object.freeze(['START_INTENT', 'START_CONFIRMED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED']);
const TERMINATED_JOURNAL: readonly OwnershipJournalEvent[] = Object.freeze(['START_INTENT', 'START_CONFIRMED', 'TERMINATION_REQUESTED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED']);
const CLEAN_TRACE: readonly SupervisorState[] = Object.freeze(['START_REQUESTED', 'START_PENDING', 'START_CONFIRMED', 'RUNNING', 'EXITED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED']);
const CLEANUP = 'Every record RESOLVED in memory and in the replayed journal, every resolution corroborated by the observed exit, a GONE group probe after it and a RELEASED handle; otherwise RECOVERY_REQUIRED (operator recovery, nothing is killed by PID / PGID).';

const scenario = (s: HarnessScenario): HarnessScenario => Object.freeze(s);

export const HARNESS_SCENARIOS: readonly HarnessScenario[] = Object.freeze([
  scenario({
    id: 'HS-01-start-exit',
    ros: ['ROS-01', 'ROS-05', 'ROS-08', 'ROS-15', 'ROS-16'],
    objective: 'Start /usr/bin/true without a shell in a new process group with the fixed environment; observe the exit, the reap, a GONE group (ESRCH) and the release.',
    preconditions: ['harness gate passed (a future scope)', 'root assessed', 'durable journal attached', 'executable identity verified', 'no unresolved ownership in the registry'],
    command: Object.freeze({ executable: 'TRUE', args: Object.freeze([]) }),
    driver: 'RUN_TO_EXIT',
    limits: LIMITS,
    policy: POLICY,
    expectedTrace: CLEAN_TRACE,
    expectedSignals: Object.freeze([]),
    expectedJournal: CLEAN_JOURNAL,
    expectedRecovery: 'NONE',
    evidence: COMMON_EVIDENCE,
    cleanupRule: CLEANUP,
    failureClassification: COMMON_FAILURES,
    realOs: Object.freeze({
      disposition: 'REAL_OS_CANDIDATE',
      provesOnRealOs: ['argv start without shell', 'new process group', 'exit observed and reaped', 'signal 0 ESRCH after the exit', "'exit' / 'close' order", 'journal append + fsync on ext4 before the start'],
      notProvenHere: ['fsync durability against power loss (ROS-12)', 'EPERM probe result (would need a foreign group)'],
    }),
  }),
  scenario({
    id: 'HS-02-timeout-sigterm',
    ros: ['ROS-02', 'ROS-03', 'ROS-10'],
    objective: 'Run /usr/bin/sleep 30 with a 500 ms timeout: SIGTERM to the owned group while the child is unreaped, exit by SIGTERM, reap, GONE, release. No signal after the exit.',
    preconditions: ['as HS-01'],
    command: Object.freeze({ executable: 'SLEEP', args: Object.freeze(['30']) }),
    driver: 'TIMEOUT_TERMINATE',
    limits: Object.freeze({ ...LIMITS, timeoutMs: 500 }),
    policy: POLICY,
    expectedTrace: Object.freeze(['START_REQUESTED', 'START_PENDING', 'START_CONFIRMED', 'RUNNING', 'TIMEOUT', 'TERMINATION_REQUESTED', 'SIGTERM_REQUESTED', 'GRACE_WAIT', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED']),
    expectedSignals: Object.freeze(['SIGTERM']),
    expectedJournal: TERMINATED_JOURNAL,
    expectedRecovery: 'NONE',
    evidence: COMMON_EVIDENCE,
    cleanupRule: CLEANUP,
    failureClassification: COMMON_FAILURES,
    realOs: Object.freeze({
      disposition: 'REAL_OS_CANDIDATE',
      provesOnRealOs: ['SIGTERM delivery to the owned group before the exit', 'timeout on the monotonic timer', 'no signal after the exit'],
      notProvenHere: ['SIGKILL delivery (sleep honours SIGTERM; needs a TERM-ignoring fixed executable: human decision)'],
    }),
  }),
  scenario({
    id: 'HS-03-harness-cancellation',
    ros: ['ROS-02', 'ROS-03'],
    objective: 'Harness cancellation while /usr/bin/sleep 30 runs: termination through the supervisor (own handle, authority held), reap, GONE, release.',
    preconditions: ['as HS-01'],
    command: Object.freeze({ executable: 'SLEEP', args: Object.freeze(['30']) }),
    driver: 'CANCEL_DURING_RUN',
    cancelAtMs: 200,
    limits: LIMITS,
    policy: POLICY,
    expectedTrace: Object.freeze(['START_REQUESTED', 'START_PENDING', 'START_CONFIRMED', 'RUNNING', 'CANCEL_REQUESTED', 'TERMINATION_REQUESTED', 'SIGTERM_REQUESTED', 'GRACE_WAIT', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED']),
    expectedSignals: Object.freeze(['SIGTERM']),
    expectedJournal: TERMINATED_JOURNAL,
    expectedRecovery: 'NONE',
    evidence: COMMON_EVIDENCE,
    cleanupRule: CLEANUP,
    failureClassification: COMMON_FAILURES,
    realOs: Object.freeze({ disposition: 'REAL_OS_CANDIDATE', provesOnRealOs: ['cancellation path ends in a reaped child and a GONE group'], notProvenHere: [] }),
  }),
  scenario({
    id: 'HS-04-signal-after-exit',
    ros: ['ROS-03'],
    objective: 'After /usr/bin/true exited, a signal request through the harness guard is refused and never forwarded to the binding (no OS signal call after the exit).',
    preconditions: ['as HS-01'],
    command: Object.freeze({ executable: 'TRUE', args: Object.freeze([]) }),
    driver: 'SIGNAL_AFTER_EXIT',
    limits: LIMITS,
    policy: POLICY,
    expectedTrace: CLEAN_TRACE,
    expectedSignals: Object.freeze([]),
    expectedJournal: CLEAN_JOURNAL,
    expectedRecovery: 'NONE',
    evidence: COMMON_EVIDENCE,
    cleanupRule: CLEANUP,
    failureClassification: COMMON_FAILURES,
    realOs: Object.freeze({ disposition: 'REAL_OS_CANDIDATE', provesOnRealOs: ['the guard refuses after the observed exit'], notProvenHere: ["the binding's own AUTHORITY_LOST under a real exit race (ROS-04 argument)"] }),
  }),
  scenario({
    id: 'HS-05-probe-while-running',
    ros: ['ROS-05'],
    objective: 'Signal 0 to the owned group of a running /usr/bin/sleep 1 answers PRESENT_OR_REUSED; after its exit the group probe answers GONE.',
    preconditions: ['as HS-01'],
    command: Object.freeze({ executable: 'SLEEP', args: Object.freeze(['1']) }),
    driver: 'PROBE_WHILE_RUNNING',
    limits: LIMITS,
    policy: POLICY,
    expectedTrace: CLEAN_TRACE,
    expectedSignals: Object.freeze([]),
    expectedJournal: CLEAN_JOURNAL,
    expectedRecovery: 'NONE',
    evidence: COMMON_EVIDENCE,
    cleanupRule: CLEANUP,
    failureClassification: COMMON_FAILURES,
    realOs: Object.freeze({ disposition: 'REAL_OS_CANDIDATE', provesOnRealOs: ['signal 0 success on a live owned group', 'ESRCH after the exit'], notProvenHere: ['EPERM (probing a foreign group is prohibited)'] }),
  }),
  scenario({
    id: 'HS-06-concurrent-bound',
    ros: ['ROS-19'],
    objective: 'Three concurrent starts of /usr/bin/sleep 1 with an ownership bound of 2: two run and resolve, the third is refused before any intent or start request.',
    preconditions: ['as HS-01', 'ownership registry bound = HARNESS_LIMITS.maxConcurrentProcesses (2)'],
    command: Object.freeze({ executable: 'SLEEP', args: Object.freeze(['1']) }),
    driver: 'CONCURRENT_BOUND',
    parallel: 3,
    limits: LIMITS,
    policy: POLICY,
    expectedTrace: CLEAN_TRACE,
    expectedRefusedTrace: Object.freeze(['START_REQUESTED', 'START_REFUSED_UNRESOLVED_OWNERSHIP']),
    expectedSignals: Object.freeze([]),
    expectedJournal: CLEAN_JOURNAL,
    expectedRecovery: 'NONE',
    evidence: COMMON_EVIDENCE,
    cleanupRule: CLEANUP,
    failureClassification: COMMON_FAILURES,
    realOs: Object.freeze({ disposition: 'REAL_OS_CANDIDATE', provesOnRealOs: ['the bound holds for real asynchronous starts'], notProvenHere: [] }),
  }),
  scenario({
    id: 'HS-07-unreaped-late-exit',
    ros: ['ROS-07', 'ROS-09'],
    objective: '/usr/bin/sleep 30 with a 200 ms timeout and 1 ms grace / reap bounds: the reap is not confirmed in time, observers are retained, the late exit completes the record (reap, GONE, release, RESOLVED).',
    preconditions: ['as HS-01'],
    command: Object.freeze({ executable: 'SLEEP', args: Object.freeze(['30']) }),
    driver: 'UNREAPED_LATE_EXIT',
    limits: Object.freeze({ ...LIMITS, timeoutMs: 200, graceMs: 1, killReapBoundMs: 1 }),
    policy: POLICY,
    expectedTrace: Object.freeze(['START_REQUESTED', 'START_PENDING', 'START_CONFIRMED', 'RUNNING', 'TIMEOUT', 'TERMINATION_REQUESTED', 'SIGTERM_REQUESTED', 'GRACE_WAIT', 'SIGKILL_REQUESTED', 'REAP_WAIT', 'CHILD_STATE_UNCONFIRMED', 'OBSERVER_RETAINED', 'OWNERSHIP_RECORDED']),
    expectedSignals: Object.freeze(['SIGTERM', 'SIGKILL']),
    expectedJournal: Object.freeze(['START_INTENT', 'START_CONFIRMED', 'TERMINATION_REQUESTED', 'OWNERSHIP_UNCONFIRMED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED']),
    expectedRecovery: 'NONE',
    evidence: COMMON_EVIDENCE,
    cleanupRule: CLEANUP,
    failureClassification: { ...COMMON_FAILURES, reaped_within_bound: 'NOT_PROVEN' },
    realOs: Object.freeze({
      disposition: 'REAL_OS_CANDIDATE_NONDETERMINISTIC',
      provesOnRealOs: ['observer retention and the late completion when the reap misses the 1 ms bound'],
      notProvenHere: ['a real late START (the start of /usr/bin/sleep cannot be delayed deterministically): ROS-07 start part stays NOT_PROVEN'],
    }),
  }),
  scenario({
    id: 'HS-08-monotonic-timer',
    ros: ['ROS-10'],
    objective: '/usr/bin/sleep 1 exits by itself; the elapsed time measured by the execution timer lies within [900, 5000] ms.',
    preconditions: ['as HS-01'],
    command: Object.freeze({ executable: 'SLEEP', args: Object.freeze(['1']) }),
    driver: 'RUN_TO_EXIT',
    limits: LIMITS,
    policy: POLICY,
    expectedTrace: CLEAN_TRACE,
    expectedSignals: Object.freeze([]),
    expectedJournal: CLEAN_JOURNAL,
    expectedRecovery: 'NONE',
    elapsedBoundsMs: Object.freeze([900, 5000]) as readonly [number, number],
    evidence: COMMON_EVIDENCE,
    cleanupRule: CLEANUP,
    failureClassification: COMMON_FAILURES,
    realOs: Object.freeze({ disposition: 'REAL_OS_CANDIDATE', provesOnRealOs: ['the monotonic timer measures a real sleep within bounds'], notProvenHere: [] }),
  }),
]);

export const scenarioById = (id: string): HarnessScenario | undefined => HARNESS_SCENARIOS.find((s) => s.id === id);

// ROS items and how this harness handles them. Statuses in this batch: synthetic only; every real-OS column is NOT_RUN.
export type RosHandling =
  | { readonly kind: 'HARNESS_SCENARIOS'; readonly scenarios: readonly string[]; readonly realOsGap?: string }
  | { readonly kind: 'SEPARATE_RUN'; readonly reason: string }
  | { readonly kind: 'NOT_PROVABLE_WITH_ALLOWLIST'; readonly reason: string }
  | { readonly kind: 'EXISTING_TEST_DIRECTORY_TESTS'; readonly tests: readonly string[] }
  | { readonly kind: 'SEPARATE_TRACK'; readonly reason: string }
  | { readonly kind: 'OUT_OF_SCOPE'; readonly reason: string };

export const ROS_MATRIX: Readonly<Record<string, RosHandling>> = Object.freeze({
  'ROS-01': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-01-start-exit'] },
  'ROS-02': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-02-timeout-sigterm', 'HS-03-harness-cancellation', 'HS-07-unreaped-late-exit'], realOsGap: 'SIGKILL delivery is deterministic only with a TERM-ignoring fixed executable (not in the allowlist); HS-07 may send it (nondeterministic).' },
  'ROS-03': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-02-timeout-sigterm', 'HS-04-signal-after-exit'] },
  'ROS-04': { kind: 'SEPARATE_TRACK', reason: 'Node.js / libuv ordering of exitCode / signalCode and the exit event; an observation on a real OS cannot prove it for all cases (stays NOT_PROVEN, separate review).' },
  'ROS-05': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-01-start-exit', 'HS-05-probe-while-running'], realOsGap: 'EPERM needs a foreign group: prohibited.' },
  'ROS-06': { kind: 'NOT_PROVABLE_WITH_ALLOWLIST', reason: 'A group member that survives the child needs a forking fixed executable; true / sleep cannot create one and no shell is allowed. Synthetic only (fake primitive).' },
  'ROS-07': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-07-unreaped-late-exit'], realOsGap: 'A late START cannot be produced deterministically with true / sleep (synthetic only).' },
  'ROS-08': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-01-start-exit'], realOsGap: "Duplicate events, 'error' after the start and pipe failures cannot be produced with true / sleep (synthetic only)." },
  'ROS-09': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-07-unreaped-late-exit'] },
  'ROS-10': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-02-timeout-sigterm', 'HS-08-monotonic-timer'] },
  'ROS-11': { kind: 'EXISTING_TEST_DIRECTORY_TESTS', tests: ['test/vm-config-writer.test.ts'] },
  'ROS-12': { kind: 'OUT_OF_SCOPE', reason: 'fsync durability against power loss: not testable on a hosted runner (NOT_PROVEN).' },
  'ROS-13': { kind: 'SEPARATE_RUN', reason: 'Controller crash with a live child: needs a second job step that audits the registry after the harness process ended; expected outcome RECOVERY_REQUIRED, so it never runs in the main run.' },
  'ROS-14': { kind: 'OUT_OF_SCOPE', reason: 'limactl and a VM (BLOCKED).' },
  'ROS-15': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-01-start-exit'] },
  'ROS-16': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-01-start-exit', 'HS-06-concurrent-bound'] },
  'ROS-17': { kind: 'SEPARATE_RUN', reason: 'Same run as ROS-13 (reconstruction of the unresolved ownership and refusal of the next run).' },
  'ROS-18': { kind: 'EXISTING_TEST_DIRECTORY_TESTS', tests: ['test/vm-config-writer.test.ts'] },
  'ROS-19': { kind: 'HARNESS_SCENARIOS', scenarios: ['HS-06-concurrent-bound'] },
});
