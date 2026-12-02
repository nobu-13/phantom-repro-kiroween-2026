// B2 limited OS process lifecycle harness: the synthetic run (TEST ONLY).
// Architecture (b2-limited-os-harness.md §2):
//   gate.ts           execution safety gate; the real-OS entry is a constant refusal
//   allowlist.ts      fixed executables, fixed arguments per scenario, environment, executable identity
//   isolation.ts      isolated root, write targets, resource bounds
//   scenarios.ts      fixed scenarios and the ROS matrix
//   observer.ts       journal tap + observing primitive + guarded handles (lifecycle observation, safety guards)
//   emergency-stop.ts latch, outcomes, operator recovery procedure
//   evidence.ts       evidence schema, issuance, validation
//   harness.ts        this file: preconditions, scenario drivers, cleanup / recovery assessment, crash assessment
// Reused unchanged from src/: superviseProcessAsync, ProcessOwnershipRegistry (supervision, signal authority, late
// ownership), the durable ownership journal and the private run registry (test roots only). No second supervisor.
//
// runSyntheticHarness takes the primitive and the timer as parameters: the synthetic tests pass a fake primitive and the
// virtual clock. The harness itself contains no operating-system binding and no real timer (checked statically).
import { ProcessOwnershipRegistry, superviseProcessAsync, type AsyncProcessPrimitive, type ExecutionTimer, type OwnershipJournal, type PrivateRunRegistry, type SupervisedRun, type SupervisorCancellation } from '../../src/index.ts';
import { replayOwnershipJournal } from '../../src/ownership-journal.ts';
import { assessExecutableIdentity, specForCommand, type ExecutableProbe, type FixedExecutableId } from './allowlist.ts';
import { EmergencyStop, OPERATOR_RECOVERY_PROCEDURE, type EmergencyStopCondition } from './emergency-stop.ts';
import { issueNotRunEvidence, issueRunSummary, issueScenarioEvidence, syntheticEnvironment, type HarnessEnvironment, type RunSummary, type ScenarioEvidence } from './evidence.ts';
import { HARNESS_LIMITS, type RootAssessment } from './isolation.ts';
import { JournalTap, ObservingPrimitive, type StartObservation } from './observer.ts';
import { syntheticPrimitiveProvenance } from './provenance.ts';
import { HARNESS_SCENARIOS, type HarnessScenario } from './scenarios.ts';

export interface RejectionSource {
  // Registers a listener for unhandled rejections; returns the function that removes it.
  subscribe(listener: (reason: unknown) => void): () => void;
}

export interface SyntheticHarnessInput {
  readonly primitive: AsyncProcessPrimitive;
  readonly timer: ExecutionTimer;
  readonly journal: OwnershipJournal;
  readonly runId: string;
  readonly rootAssessment: RootAssessment;
  readonly workingDirectory: () => string;
  readonly executableProbe: ExecutableProbe;
  // Reads the run's journal file (replayed for the cleanup assessment; never trusted from memory).
  readonly journalText: () => string;
  readonly repositoryCommitSha: string;
  readonly scenarios?: readonly HarnessScenario[];
  readonly cancellation?: SupervisorCancellation;
  readonly rejections?: RejectionSource;
  readonly runBudgetMs?: number;
  readonly lateResolutionWaitMs?: number;
}

const sleep = async (timer: ExecutionTimer, ms: number) => {
  const w = timer.until(timer.now() + ms);
  try {
    await w.fired;
  } finally {
    w.dispose();
  }
};

const never = new Promise<void>(() => undefined);
const describe = (reason: unknown): string => {
  try {
    return String((reason as { message?: unknown })?.message ?? reason).slice(0, 200);
  } catch {
    return 'unprintable';
  }
};

// Fix 3: a monitored promise that never rejects. A rejection (or a throwing getter / then) runs onFailure instead.
function watched(source: () => unknown, onSettle: () => void, onFailure: () => void): Promise<void> {
  let p: Promise<unknown>;
  try {
    p = Promise.resolve(source());
  } catch {
    onFailure();
    return Promise.resolve();
  }
  return p.then(
    () => {
      try {
        onSettle();
      } catch {
        onFailure();
      }
    },
    () => onFailure(),
  );
}

// One cancellation for a scenario: the emergency stop, an optional scenario cancellation time and the caller's.
// Fix 3: the `requested` promise handed to the supervisor never rejects (a rejected source would otherwise reject the
// supervisor mid-run, or be unhandled). A failing source trips ASYNC_MONITOR_FAILED (RECOVERY_REQUIRED), which also
// requests the cancellation: the supervisor then terminates its own child while it still holds the authority.
function combined(stop: EmergencyStop, timer: ExecutionTimer, extra: readonly (SupervisorCancellation | undefined)[], atMs: number | undefined): { readonly cancellation: SupervisorCancellation; readonly dispose: () => void } {
  const fail = (what: string) => () => stop.trip('ASYNC_MONITOR_FAILED', what);
  const sources = extra.filter((c): c is SupervisorCancellation => c !== undefined);
  // May throw: the caller is inside the scenario's try (nothing was started for this scenario yet).
  const wait = atMs === undefined ? undefined : timer.until(timer.now() + atMs);
  let fired = false;
  const requested = Promise.race([
    stop.cancellation.requested,
    ...sources.map((c) => watched(() => c.requested, () => undefined, fail('scenario_cancellation'))),
    ...(wait === undefined ? [] : [watched(() => wait.fired, () => void (fired = true), fail('scenario_cancellation_timer'))]),
    never,
  ]);
  const isRequested = (): boolean => {
    if (stop.tripped || fired) return true;
    for (const c of sources) {
      try {
        if (c.isRequested() === true) return true;
      } catch {
        fail('scenario_cancellation_state')();
        return true;
      }
    }
    return false;
  };
  return {
    cancellation: { requested, isRequested },
    dispose: () => {
      try {
        wait?.dispose();
      } catch {
        fail('scenario_cancellation_dispose')();
      }
    },
  };
}

// The bounded late-resolution wait. Fix 3: a failing timer ends the wait and trips ASYNC_MONITOR_FAILED.
async function lateWaitFor(ownership: ProcessOwnershipRegistry, timer: ExecutionTimer, stop: EmergencyStop, lateWait: number, stopEarly: boolean): Promise<void> {
  try {
    for (let waited = 0; ownership.unresolved().length > 0 && waited < lateWait && !(stopEarly && stop.tripped); waited += 100) await sleep(timer, 100);
  } catch (e) {
    stop.trip('ASYNC_MONITOR_FAILED', `late_wait:${describe(e)}`);
  }
}

export interface CleanupAssessment {
  readonly unresolvedInMemory: number;
  readonly journalReplay: string;
  readonly unresolvedInJournal: number;
  readonly uncorroborated: readonly number[];
  readonly foreignSessionRecords: number;
  readonly unreapedChildren: number;
  readonly rules: readonly string[];
  readonly recoveryRequired: boolean;
}

// A RESOLVED journal record is accepted only when the observer saw the facts it claims: NO_CHILD_CONFIRMED needs a start
// that produced no child (refused by the harness, or NO_CHILD from the primitive); any other resolution needs an
// observed exit, a GONE group probe after it and a RELEASED handle. Self-declared RESOLVED entries are not trusted.
export function assessCleanup(input: { readonly ownership: ProcessOwnershipRegistry; readonly observer: ObservingPrimitive; readonly tapSession: string | undefined; readonly journalText: string; readonly runId: string }): CleanupAssessment {
  const rules: string[] = [];
  const unresolvedInMemory = input.ownership.unresolved().length;
  if (unresolvedInMemory > 0) rules.push('ownership_unresolved_in_memory');
  const replay = replayOwnershipJournal(input.journalText, input.runId);
  let unresolvedInJournal = 0;
  let foreign = 0;
  const uncorroborated: number[] = [];
  if (!replay.ok) rules.push(replay.rule);
  else {
    unresolvedInJournal = replay.unresolved.length;
    if (unresolvedInJournal > 0) rules.push('ownership_unresolved_in_journal');
    for (const r of replay.records) {
      if (input.tapSession === undefined || r.session !== input.tapSession) {
        foreign += 1;
        continue;
      }
      if (!r.resolved) continue;
      // Fix 1: every resolution needs exactly one start observation bound to this record id, for the same command.
      // A NO_CHILD_CONFIRMED resolution without any observation is a journal-only claim: not corroborated.
      const starts = input.observer.observations.filter((o) => o.recordId === r.recordId);
      const one = starts.length === 1 ? (starts[0] as StartObservation) : undefined;
      const ok =
        one !== undefined &&
        one.command === r.command &&
        (r.events.includes('NO_CHILD_CONFIRMED') ? one.outcome === 'NO_CHILD' || one.outcome === 'REFUSED_BY_HARNESS' : corroborated(one, input.observer));
      if (!ok) uncorroborated.push(r.recordId);
    }
    if (foreign > 0) rules.push('foreign_session_records');
    if (uncorroborated.length > 0) rules.push('journal_resolution_not_corroborated');
  }
  const unreaped = input.observer.observations.filter((o) => o.outcome === 'STARTED' && !input.observer.exitObserved(o.index)).length + input.observer.observations.filter((o) => o.outcome === 'PENDING' || o.outcome === 'CHILD_STATE_UNKNOWN').length;
  if (unreaped > 0) rules.push('unreaped_child_observed');
  return Object.freeze({ unresolvedInMemory, journalReplay: replay.ok ? 'OK' : replay.rule, unresolvedInJournal, uncorroborated: Object.freeze(uncorroborated), foreignSessionRecords: foreign, unreapedChildren: unreaped, rules: Object.freeze(rules), recoveryRequired: rules.length > 0 });
}

function corroborated(o: StartObservation, observer: ObservingPrimitive): boolean {
  if (o.outcome !== 'STARTED' || !observer.exitObserved(o.index) || o.exit === undefined) return false;
  const exitAt = o.exitObservedAtMs ?? Number.POSITIVE_INFINITY;
  return o.probes.some((p) => p.afterExit && p.result === 'GONE' && p.atMs >= exitAt) && o.releases.some((r) => r.result === 'RELEASED' && r.afterExit);
}

// Problems of one scenario's runs that trip the emergency stop.
function tripFor(stop: EmergencyStop, runs: readonly SupervisedRun[], ownership: ProcessOwnershipRegistry): void {
  for (const r of runs) {
    if (r.trace.includes('OPERATOR_RECOVERY_REQUIRED')) stop.trip('GROUP_REMAINS_ALIVE');
    if (r.handleState === 'RELEASE_FAILED') stop.trip('CLEANUP_FAILURE');
    if (r.trace.includes('START_STATE_UNKNOWN') || r.trace.includes('START_TIMEOUT_UNKNOWN')) stop.trip('UNEXPECTED_LIFECYCLE', 'start_state_unknown');
  }
  for (const rec of ownership.unresolved()) {
    if (rec.states.includes('OWNERSHIP_WATCH_FAILED')) stop.trip('OWNERSHIP_WATCH_FAILED');
    else if (rec.states.includes('OWNERSHIP_JOURNAL_FAILED')) stop.trip('JOURNAL_FAILURE');
    else if (rec.states.includes('GROUP_IDENTITY_UNCONFIRMED')) stop.trip('GROUP_REMAINS_ALIVE');
    else stop.trip('REAP_TIMEOUT');
  }
}

export async function runSyntheticHarness(input: SyntheticHarnessInput): Promise<RunSummary> {
  const scenarios = input.scenarios ?? HARNESS_SCENARIOS;
  const timer = input.timer;
  const environment: HarnessEnvironment = syntheticEnvironment(input.journal?.durable === true ? 'DURABLE_TEST_ROOT' : 'NONE');
  const sha = input.repositoryCommitSha;
  // --- preconditions (nothing starts unless all hold) -----------------------------------------------------------
  const pre: string[] = [];
  if (!input.rootAssessment.ok) pre.push(...input.rootAssessment.rules);
  const root = input.rootAssessment.ok ? input.rootAssessment.root : '';
  let cwd = '';
  try {
    cwd = input.workingDirectory();
  } catch {
    cwd = '';
  }
  if (!input.rootAssessment.ok || cwd !== root) pre.push('working_directory_not_root');
  if (input.journal?.durable !== true) pre.push('durable_journal_required');
  if (scenarios.length === 0 || scenarios.some((s) => !HARNESS_SCENARIOS.includes(s))) pre.push('scenario_not_fixed');
  // Fix 2: runtime provenance of the primitive, before any requestStart() (the declared type is not trusted).
  const provenance = syntheticPrimitiveProvenance(input.primitive);
  if (!provenance.ok) pre.push(provenance.rule);
  // Fix 4: identities verified at the start of the run; every start re-checks them (ObservingPrimitive).
  const expectedIdentity = new Map<FixedExecutableId, { readonly dev: number; readonly ino: number }>();
  for (const id of new Set(scenarios.map((s) => s.command.executable))) {
    const identity = assessExecutableIdentity(id, input.executableProbe);
    if (identity.ok) expectedIdentity.set(id, { dev: identity.dev, ino: identity.ino });
    if (!identity.ok) pre.push(...identity.rules.map((r) => `executable_${id}:${r}`));
  }
  if (scenarios.some((s) => s.limits.timeoutMs > HARNESS_LIMITS.maxScenarioTimeoutMs || s.limits.maxStdoutBytes > HARNESS_LIMITS.maxOutputBytes || s.limits.maxStderrBytes > HARNESS_LIMITS.maxOutputBytes || (s.parallel ?? 1) > HARNESS_LIMITS.maxConcurrentProcesses + 1))
    pre.push('scenario_exceeds_limits');
  const stop = new EmergencyStop();
  const tap = new JournalTap(input.journal, stop);
  const ownership = new ProcessOwnershipRegistry(HARNESS_LIMITS.maxConcurrentProcesses);
  if (pre.length === 0 && !ownership.attachJournal(tap)) pre.push('journal_attach_refused');
  const refused = (failures: readonly string[]): RunSummary =>
    issueRunSummary({
      environment,
      repositoryCommitSha: sha,
      preconditionFailures: Object.freeze([...new Set(failures)]),
      emergencyStop: [],
      cleanup: { unresolvedInMemory: 0, journalReplay: 'NOT_READ', unresolvedInJournal: 0, uncorroborated: [], foreignSessionRecords: 0, unreapedChildren: 0, rules: [] },
      recoveryRequired: false,
      operatorProcedure: [],
      scenarios: scenarios.map((s) => issueNotRunEvidence(s, environment, sha, 'preconditions_failed', 'REFUSED')),
    });
  // The observer is built only for a primitive that passed the provenance check (its constructor re-checks).
  if (pre.length > 0) return refused(pre);
  const observer = new ObservingPrimitive(input.primitive, { tap, stop, timer, root, workingDirectory: input.workingDirectory, maxConcurrent: HARNESS_LIMITS.maxConcurrentProcesses, maxStarts: HARNESS_LIMITS.maxStartsPerRun, executableProbe: input.executableProbe, expectedIdentity });
  // --- run-level guards (Fix 3: every monitor is caught; nothing has started yet if arming one fails) -------------
  let unsubscribe: (() => void) | undefined;
  const guards: string[] = [];
  // WP1 (execution preparation): a given rejection source must prove its registration by returning its unsubscribe
  // function. Anything else (undefined, null, a non-function) means the registration is not proven: REFUSED, no start.
  if (input.rejections !== undefined) {
    try {
      const u: unknown = input.rejections.subscribe((reason) => stop.trip('UNHANDLED_REJECTION', describe(reason)));
      if (typeof u === 'function') unsubscribe = u as () => void;
      else guards.push('rejection_monitor_unsubscribe_invalid');
    } catch {
      guards.push('rejection_monitor_unavailable');
    }
  }
  if (input.cancellation !== undefined) {
    const cancellation = input.cancellation;
    void watched(() => cancellation.requested, () => stop.trip('HARNESS_CANCELLATION'), () => stop.trip('ASYNC_MONITOR_FAILED', 'harness_cancellation'));
  }
  let budget: { dispose(): void } | undefined;
  try {
    const t0 = timer.now();
    const wait = timer.until(t0 + (input.runBudgetMs ?? HARNESS_LIMITS.runBudgetMs));
    budget = wait;
    void watched(() => wait.fired, () => stop.trip('TEST_TIMEOUT'), () => stop.trip('ASYNC_MONITOR_FAILED', 'run_budget'));
  } catch {
    guards.push('run_budget_timer_unavailable');
  }
  const disposeBudget = () => {
    try {
      budget?.dispose();
    } catch {
      stop.trip('ASYNC_MONITOR_FAILED', 'run_budget_dispose');
    }
  };
  const release = () => {
    try {
      unsubscribe?.();
    } catch {
      stop.trip('ASYNC_MONITOR_FAILED', 'rejection_monitor_unsubscribe');
    }
  };
  if (guards.length > 0) {
    disposeBudget();
    release();
    return refused(guards);
  }
  const lateWait = input.lateResolutionWaitMs ?? HARNESS_LIMITS.lateResolutionWaitMs;
  const evidence: ScenarioEvidence[] = [];
  try {
    for (const s of scenarios) {
      if (stop.tripped) {
        evidence.push(issueNotRunEvidence(s, environment, sha, `emergency_stop:${stop.conditions.join(',')}`));
        continue;
      }
      const firstStart = observer.observations.length;
      const firstEntry = tap.entries.length;
      observer.approve(s.command);
      observer.probeWhileRunning = s.driver === 'PROBE_WHILE_RUNNING';
      const spec = specForCommand(s.command, s.limits);
      const c = combined(stop, timer, [input.cancellation], s.driver === 'CANCEL_DURING_RUN' ? s.cancelAtMs : undefined);
      let runs: SupervisedRun[];
      try {
        const n = s.driver === 'CONCURRENT_BOUND' ? (s.parallel ?? 1) : 1;
        runs = await Promise.all(Array.from({ length: n }, () => superviseProcessAsync(observer, timer, spec, c.cancellation, { policy: s.policy, ownership })));
      } finally {
        c.dispose();
        observer.approve(undefined);
      }
      // Late completions (late exit / late start): bounded wait, then whatever is still unresolved is reported.
      await lateWaitFor(ownership, timer, stop, lateWait, true);
      if (s.driver === 'SIGNAL_AFTER_EXIT') for (let i = firstStart; i < observer.observations.length; i += 1) observer.attemptSignalAfterExit(i);
      tripFor(stop, runs, ownership);
      const starts = observer.observations.slice(firstStart);
      const recordIds = new Set(starts.flatMap((o) => (o.recordId === undefined ? [] : [o.recordId])));
      const journal = tap.entries.slice(firstEntry).filter((e) => recordIds.has(e.recordId));
      const problems = stop.tripped ? stop.conditions.map((x) => `emergency_stop:${x}`) : [];
      evidence.push(issueScenarioEvidence({ scenario: s, environment, repositoryCommitSha: sha, runs, starts, journal, problems, recoveryRequired: ownership.unresolved().length > 0 }));
      ownership.pruneResolved();
    }
  } catch (e) {
    // Fix 3: a failure inside a scenario leaves its ownership unknown: RECOVERY_REQUIRED, never FAILED only.
    stop.trip('HARNESS_INTERNAL_FAILURE', describe(e));
  } finally {
    disposeBudget();
  }
  // Give late completions of an interrupted scenario their bounded time before the final assessment.
  await lateWaitFor(ownership, timer, stop, lateWait, false);
  let text = '';
  let readFailed = false;
  try {
    text = input.journalText();
  } catch {
    readFailed = true;
  }
  const cleanup = readFailed
    ? { unresolvedInMemory: ownership.unresolved().length, journalReplay: 'journal_unreadable', unresolvedInJournal: 0, uncorroborated: [], foreignSessionRecords: 0, unreapedChildren: 0, rules: ['journal_unreadable'], recoveryRequired: true }
    : assessCleanup({ ownership, observer, tapSession: tap.session, journalText: text, runId: input.runId });
  if (cleanup.rules.includes('journal_resolution_not_corroborated')) stop.trip('JOURNAL_RESOLUTION_NOT_CORROBORATED');
  release();
  const recoveryRequired = cleanup.recoveryRequired || stop.outcome() === 'RECOVERY_REQUIRED';
  return issueRunSummary({
    environment,
    repositoryCommitSha: sha,
    preconditionFailures: [],
    emergencyStop: stop.conditions as readonly EmergencyStopCondition[],
    cleanup: { unresolvedInMemory: cleanup.unresolvedInMemory, journalReplay: cleanup.journalReplay, unresolvedInJournal: cleanup.unresolvedInJournal, uncorroborated: cleanup.uncorroborated, foreignSessionRecords: cleanup.foreignSessionRecords, unreapedChildren: cleanup.unreapedChildren, rules: cleanup.rules },
    recoveryRequired,
    operatorProcedure: recoveryRequired ? OPERATOR_RECOVERY_PROCEDURE : [],
    scenarios: evidence,
  });
}

// After a Controller crash (ROS-13 / ROS-17): read-only. The next Controller reconstructs what is unresolved from the
// journal; PIDs are diagnostic only and nothing is signalled. The outcome is RECOVERY_REQUIRED whenever anything is
// unresolved or the registry audit reports a problem for the run.
export function assessAfterControllerCrash(registry: PrivateRunRegistry, runId: string): { readonly recoveryRequired: boolean; readonly rules: readonly string[]; readonly unresolved: readonly { readonly command: string; readonly events: readonly string[]; readonly pidDiagnosticOnly: number | null }[]; readonly automaticTermination: false; readonly operatorProcedure: readonly string[] } {
  const rules = registry.audit().filter((p) => p.runId === runId).map((p) => p.rule as string);
  const recon = registry.unresolvedOwnership(runId);
  const unresolved = recon.ok ? recon.unresolved.map((u) => Object.freeze({ command: u.command, events: Object.freeze([...u.events]), pidDiagnosticOnly: u.pid ?? null })) : [];
  if (!recon.ok) rules.push(recon.rule);
  const recoveryRequired = rules.length > 0 || unresolved.length > 0;
  return Object.freeze({ recoveryRequired, rules: Object.freeze(rules), unresolved: Object.freeze(unresolved), automaticTermination: false as const, operatorProcedure: recoveryRequired ? OPERATOR_RECOVERY_PROCEDURE : Object.freeze([]) });
}
