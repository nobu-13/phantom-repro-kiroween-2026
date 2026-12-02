// EC-03 resource policy measurement: termination classification (controller-observed facts only) and the
// candidate derivation by the decision rules of config/resource-plan.json. Candidates are proposals:
// status CANDIDATE, humanReviewRequired true, adopted false. Nothing here sets a product default.
//
// Failure semantics (design.md §9.4, §10): an observed limit event is an execution failure
// (executionStatus=interrupted, terminationCause RESOURCE_LIMIT with resourceKind, or TIMEOUT; Task A mapping
// run_interrupted). It is never behavioral_mismatch. A target exit code or text that only claims a limit or a
// timeout is not a cause.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLAN_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../config/resource-plan.json');
export const loadPlan = (file = PLAN_FILE) => JSON.parse(fs.readFileSync(file, 'utf8'));
export const RESOURCES = Object.freeze(['cpu', 'memory', 'pids', 'disk', 'stdout', 'stderr', 'wall', 'grace']);
export const TERMINATION_CAUSES = Object.freeze(['NETWORK_POLICY_DENIED', 'RESOURCE_LIMIT', 'TIMEOUT']);

const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

// facts (all controller-observed): controllerTimeout YES|NO, oomKillCount, pidsMaxEvents, diskFull YES|NO,
// stdoutTruncated / stderrTruncated YES|NO, networkPolicyDrops (optional), exitCode (informational only).
export function classifyTermination(f) {
  const kinds = [];
  for (const [k, ok] of [['oomKillCount', isCount], ['pidsMaxEvents', isCount]]) if (!ok(f[k])) return verifyError(`${k}_unavailable`);
  for (const k of ['controllerTimeout', 'diskFull', 'stdoutTruncated', 'stderrTruncated']) if (!['YES', 'NO'].includes(f[k])) return verifyError(`${k}_unavailable`);
  if (f.oomKillCount > 0) kinds.push('memory');
  if (f.pidsMaxEvents > 0) kinds.push('pids');
  if (f.diskFull === 'YES') kinds.push('disk');
  if (f.stdoutTruncated === 'YES' || f.stderrTruncated === 'YES') kinds.push('output');
  const causes = [];
  if (isCount(f.networkPolicyDrops) && f.networkPolicyDrops > 0) causes.push('NETWORK_POLICY_DENIED');
  if (kinds.length) causes.push('RESOURCE_LIMIT');
  if (f.controllerTimeout === 'YES') causes.push('TIMEOUT');
  if (causes.length === 0) return { executionStatus: 'completed', executionCompleted: true, terminationCause: null, observedCauses: [], resourceKinds: [], taskAMapping: null, behavioralMismatch: false };
  return { executionStatus: 'interrupted', executionCompleted: false, terminationCause: causes[0], observedCauses: causes, resourceKinds: kinds, taskAMapping: 'run_interrupted', behavioralMismatch: false };
}
function verifyError(reason) {
  return { executionStatus: 'runner_error', executionCompleted: false, terminationCause: 'RUNNER_FAILURE', observedCauses: [], resourceKinds: [], taskAMapping: 'run_interrupted', behavioralMismatch: false, verifyError: reason };
}

// ---- EC-ACC-49 grace KILLED with an unobservable disk state -------------------------------------------------------
// cgroup.kill also ends the root inner unit script (it lives in the unit cgroup, guest/entry-guest.sh b2e_launch), so
// the post record of a killed run stops at PRE_EXEC and has no "df /tmp" line: disk_full is VERIFY_ERROR. That is NOT
// "no disk event": the raw VERIFY_ERROR is kept and never turned into NO. Only on this dedicated path, and only when
// every other controller-owned fact is complete and consistent with a verified KILLED, the run is classified as a
// TIMEOUT with diskObservation NOT_OBSERVABLE_AFTER_KILL (no resource kind, no disk claim). Everything else keeps the
// unchanged classifyTermination result (RUNNER_FAILURE for an unavailable disk fact).
//   diskFacts: { diskFull (raw guest disk_full), observation (guest disk_observation: OBSERVED | POST_NOT_REACHED |
//   MALFORMED) }; run: { resource, workloadRole, grace, execution }.
export const DISK_NOT_OBSERVABLE_AFTER_KILL = 'NOT_OBSERVABLE_AFTER_KILL';
export function graceKilledDiskUnobservable(diskFacts, run) {
  const d = diskFacts ?? {}, e = run?.execution ?? {}, gr = run?.grace ?? {};
  return run?.resource === 'grace' && run?.workloadRole === 'TIMEOUT_EXPECTED'
    && d.diskFull === 'VERIFY_ERROR' && d.observation === 'POST_NOT_REACHED'
    && e.limitReadback === 'LIMITS_VERIFIED' && e.targetStarted === 'YES' && e.setupResult === 'TARGET_NOT_RETURNED'
    && e.launcherReaped === 'YES' && e.captureReaped === 'YES'
    && gr.preKillState === 'POPULATED' && gr.killWrite === 'OK' && gr.emptyAfterKill === 'YES' && gr.cgroupFinal === 'EMPTY'
    && classifyGrace(gr, { timeout: 'YES', targetExitCode: e.targetExitCode }) === 'KILLED';
}
// f: the classifyTermination facts. Returns classifyTermination(f) unless the dedicated grace KILLED path applies.
export function classifyRunTermination(f, diskFacts, run) {
  const base = classifyTermination(f);
  if (base.verifyError !== 'diskFull_unavailable' || f.diskFull !== diskFacts?.diskFull) return base;
  // classifyTermination stops at the first unavailable fact: the remaining ones are checked here. A timeout is
  // required, and any competing limit / output / network event (or a missing fact) keeps the RUNNER_FAILURE result.
  const quiet = f.controllerTimeout === 'YES' && f.oomKillCount === 0 && f.pidsMaxEvents === 0 && f.stdoutTruncated === 'NO' && f.stderrTruncated === 'NO'
    && (f.networkPolicyDrops === undefined || f.networkPolicyDrops === 0);
  if (!quiet || !graceKilledDiskUnobservable(diskFacts, run)) return base;
  return { executionStatus: 'interrupted', executionCompleted: false, terminationCause: 'TIMEOUT', observedCauses: ['TIMEOUT'], resourceKinds: [],
    taskAMapping: 'run_interrupted', behavioralMismatch: false, diskObservation: DISK_NOT_OBSERVABLE_AFTER_KILL };
}

// ---- execution validity (RC-03 / RC-05 / RC-06 / RC-07 / RC-09; EC-ACC-30, EC-ACC-31) ---------------------------
// The closed workload role travels trial plan -> guest observation (workload_role) -> sanitizer run object
// (workloadRole). It is never inferred from a case name. A missing or unknown role cannot produce a candidate.
//   NORMAL           the workload must complete: target rc 0 and the expected result digest (cpu, baseline)
//   BELOW            the memory 'below' run: as NORMAL, under the swept limit
//   ABOVE            a limit event is expected: the target started and the controller observed the event
//   TIMEOUT_EXPECTED the controller watchdog must time the target out (wall, grace)
//   SELF_EXIT        the target exits with a requested code; the requested and the actual code must match
export const WORKLOAD_ROLES = Object.freeze(['NORMAL', 'BELOW', 'ABOVE', 'TIMEOUT_EXPECTED', 'SELF_EXIT']);
export const VALID_STATES = Object.freeze(['VALID_COMPLETION', 'VALID_LIMIT_EVENT', 'VALID_TIMEOUT', 'VALID_SELF_EXIT', 'VALID_GRACE_GRACEFUL', 'VALID_GRACE_KILLED']);

// ---- EC-ACC-42 grace outcome from controller-owned facts ----------------------------------------------------------
// gr (guest grace.ev + post marker, via the sanitizer): { watchdog, termSentCount, termMs, deadlineMs, endMs,
// endedInGrace, preKillState, killWrite, emptyAfterKill, cgroupFinal, launcherReaped, captureReaped, markerStatus }.
// The launcher's exit is never an input. Both outcomes need launcherReaped YES and captureReaped YES.
//   GRACEFUL  timeout, TERM sent to >= 1 target process, the unit cgroup became empty before the grace deadline
//             (end - term <= deadline), no kill (pre-kill state NOT_RUN), final cgroup EMPTY, target exit 0 AND the
//             handler marker digest MATCH
//   KILLED    timeout, TERM sent, the controller read the cgroup as POPULATED right before the kill, cgroup.kill
//             written successfully,
//             the cgroup became empty after the kill, final EMPTY, no matching marker and no exit 0 (a post record
//             that survives the kill is allowed: TARGET_NOT_RETURNED is not required)
//   NOT_TIMED_OUT  no timeout ; UNCONFIRMED  anything else (missing, contradictory or not terminated)
export const GRACE_OUTCOMES = Object.freeze(['GRACEFUL', 'KILLED', 'NOT_TIMED_OUT', 'UNCONFIRMED']);
export function classifyGrace(gr, { timeout, targetExitCode } = {}) {
  if (timeout === 'NO') return 'NOT_TIMED_OUT';
  if (timeout !== 'YES' || !gr || typeof gr !== 'object') return 'UNCONFIRMED';
  if (!(isCount(gr.termSentCount) && gr.termSentCount >= 1 && isCount(gr.termMs) && isCount(gr.deadlineMs))) return 'UNCONFIRMED';
  // Audit fix 2: the launcher and both capture readers must have been reaped cleanly (a FORCED / NO reap never backs
  // an outcome).
  if (gr.launcherReaped !== 'YES' || gr.captureReaped !== 'YES') return 'UNCONFIRMED';
  if (gr.watchdog === 'ENDED_IN_GRACE' && gr.endedInGrace === 'YES' && gr.preKillState === 'NOT_RUN' && gr.killWrite === 'NOT_RUN' && isCount(gr.endMs)
    && gr.endMs >= gr.termMs && gr.endMs - gr.termMs <= gr.deadlineMs && gr.cgroupFinal === 'EMPTY' && targetExitCode === 0 && gr.markerStatus === 'MATCH') return 'GRACEFUL';
  // Audit fix 1: KILLED needs the controller-owned pre-kill state POPULATED. A VERIFY_ERROR / EMPTY / missing pre-kill
  // state still gets the cleanup kill in the guest but is never KILLED Evidence.
  if (gr.watchdog === 'KILL_ATTEMPTED' && gr.endedInGrace === 'NO' && gr.preKillState === 'POPULATED' && gr.killWrite === 'OK' && gr.emptyAfterKill === 'YES'
    && gr.cgroupFinal === 'EMPTY' && gr.markerStatus !== 'MATCH' && targetExitCode !== 0) return 'KILLED';
  return 'UNCONFIRMED';
}

// run.execution (controller-observed, from the guest): { limitReadback, setupResult, setupStage, targetStarted,
// targetExitCode, resultStatus, stderrSignature, stderrDigest, launcherReaped, captureReaped }. Every missing field
// fails closed.
export function runValidity(x) {
  const e = x?.execution ?? {}, c = x?.classification;
  if (!WORKLOAD_ROLES.includes(x?.workloadRole)) return 'INVALID_ROLE';
  if (e.limitReadback !== 'LIMITS_VERIFIED') return 'INVALID_LIMITS_NOT_VERIFIED';
  if (e.targetStarted !== 'YES') return 'INVALID_TARGET_NOT_STARTED';
  // Audit fix 2: a run whose launcher or capture readers were not cleanly reaped is never valid Evidence.
  if (e.launcherReaped !== 'YES' || e.captureReaped !== 'YES') return 'INVALID_NOT_REAPED';
  if (!c || c.verifyError || c.terminationCause === 'RUNNER_FAILURE') return 'INVALID_FACTS_UNAVAILABLE';
  // EC-ACC-49: an unobserved disk state is accepted only on the dedicated grace KILLED path, and only when the run's
  // own facts still show it (a classification object alone cannot claim it).
  if (c.diskObservation !== undefined) {
    if (c.diskObservation !== DISK_NOT_OBSERVABLE_AFTER_KILL || !graceKilledDiskUnobservable(x.diskFacts, x)) return 'INVALID_DISK_NOT_OBSERVED';
    if (c.terminationCause !== 'TIMEOUT' || c.resourceKinds.length !== 0 || JSON.stringify(c.observedCauses) !== '["TIMEOUT"]') return 'INVALID_DISK_NOT_OBSERVED';
  }
  const completedNormally = e.setupResult === 'SETUP_COMPLETE' && e.targetExitCode === 0 && e.resultStatus === 'MATCH' && c.executionCompleted === true;
  switch (x.workloadRole) {
    case 'NORMAL': case 'BELOW': return completedNormally ? 'VALID_COMPLETION' : 'INVALID_NOT_COMPLETED';
    case 'ABOVE': return c.terminationCause === 'RESOURCE_LIMIT' && c.resourceKinds.length > 0 ? 'VALID_LIMIT_EVENT' : 'INVALID_NO_LIMIT_EVENT';
    case 'TIMEOUT_EXPECTED': {
      if (!c.observedCauses.includes('TIMEOUT')) return 'INVALID_NO_TIMEOUT';
      // EC-ACC-42: a grace measurement needs a verified GRACEFUL / KILLED outcome (a timeout alone is not enough). The
      // wall timeout keeps its own, unchanged VALID_TIMEOUT.
      if (x.resource !== 'grace') return 'VALID_TIMEOUT';
      const go = classifyGrace(x.grace, { timeout: 'YES', targetExitCode: e.targetExitCode });
      if (go !== x.graceOutcome) return 'INVALID_GRACE_INCONSISTENT';
      return go === 'GRACEFUL' ? 'VALID_GRACE_GRACEFUL' : go === 'KILLED' ? 'VALID_GRACE_KILLED' : 'INVALID_GRACE_UNCONFIRMED';
    }
    case 'SELF_EXIT':
      if (e.setupResult !== 'SETUP_COMPLETE' || !isCount(x.requestedExitCode) || e.targetExitCode !== x.requestedExitCode) return 'INVALID_EXIT_CODE_MISMATCH';
      return 'VALID_SELF_EXIT';
    default: return 'INVALID_ROLE';
  }
}
export const isValidRun = (x) => VALID_STATES.includes(runValidity(x));

// ---- candidate derivation -------------------------------------------------------------------------------------
// P2-1 (B2E.11): the ordinary median. An even count is the mean of the two middle values (harness <= 1aebd01 used the
// lower middle value: s[floor((n - 1) / 2)]). Only finite numbers count; an empty input has no median (undefined).
// The stored measured JSON of earlier runs is not rewritten; corrected statistics are recorded as a Corrigendum.
export function median(xs) {
  const s = [...xs].filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (s.length === 0) return undefined;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
const max = (xs) => (xs.length ? Math.max(...xs) : undefined);
const MIB = 1024 * 1024;
const candidate = (value, rule, unit) => ({ value: value ?? null, unit, rule, status: value == null ? 'NOT_MEASURED' : 'CANDIDATE', humanReviewRequired: true, adopted: false });

// runs: [{ resource, case, limit, workloadRole, execution, classification, durationMs, ... }]
// Only valid target executions are consumed (EC-ACC-30): an absent limit event alone is never a completion.
export function deriveCandidates(plan, m) {
  const r = plan.decisionRules, rows = {};
  const runs = (res) => (m.runs ?? []).filter((x) => x.resource === res);
  const v = (x) => runValidity(x);
  const clean = (x, kind) => v(x) === 'VALID_LIMIT_EVENT' && x.workloadRole === 'ABOVE' && x.classification.resourceKinds.length === 1 && x.classification.resourceKinds[0] === kind;
  const completed = (x) => v(x) === 'VALID_COMPLETION';
  const baseline = (m.baseline ?? []).filter(completed);
  const memPeakMiB = max(baseline.map((b) => b.memoryPeakBytes).filter(isCount)) / MIB;
  const pidsPeak = max(baseline.map((b) => b.pidsPeak).filter(isCount));

  {
    const ok = plan.sweeps.memory.limitsMiB.filter((L) => runs('memory').some((x) => x.limit === L && x.workloadRole === 'ABOVE' && clean(x, 'memory'))
      && runs('memory').some((x) => x.limit === L && x.workloadRole === 'BELOW' && completed(x)));
    const peak = Number.isFinite(memPeakMiB) ? memPeakMiB : undefined;
    const hard = max(ok.filter((L) => L <= plan.vm.memoryMiB * r.memory.vmFraction));
    rows.memory = { observedBehavior: { baselineMemoryPeakMiB: peak ?? null, cleanLimitsMiB: ok },
      candidateSafeDefault: candidate(peak === undefined ? undefined : ok.find((L) => L >= peak * r.memory.headroomFactor), r.memory.safeDefault, 'MiB'),
      candidateHardMaximum: candidate(hard, r.memory.hardMaximum, 'MiB'),
      candidateUserConfigurableRange: candidate(peak === undefined || hard === undefined ? undefined : [ok.find((L) => L >= peak * r.memory.minimumFactor) ?? null, hard], r.memory.userRange, 'MiB') };
  }
  {
    const ok = plan.sweeps.pids.limits.filter((L) => runs('pids').some((x) => x.limit === L && clean(x, 'pids')));
    const hard = max(ok);
    rows.pids = { observedBehavior: { baselinePidsPeak: pidsPeak ?? null, cleanLimits: ok },
      candidateSafeDefault: candidate(pidsPeak === undefined ? undefined : ok.find((L) => L >= pidsPeak * r.pids.headroomFactor), r.pids.safeDefault, 'count'),
      candidateHardMaximum: candidate(hard, r.pids.hardMaximum, 'count'),
      candidateUserConfigurableRange: candidate(pidsPeak === undefined || hard === undefined ? undefined : [ok.find((L) => L >= pidsPeak * r.pids.minimumFactor) ?? null, hard], r.pids.userRange, 'count') };
  }
  {
    const byQ = new Map(plan.sweeps.cpu.quotaPercent.map((q) => [q, runs('cpu').filter((x) => x.limit === q && completed(x))]));
    const dur = (q) => median(byQ.get(q).map((x) => x.durationMs).filter(isCount));
    const full = dur(100);
    const hardQ = max(plan.sweeps.cpu.quotaPercent.filter((q) => q <= (plan.vm.cpus - r.cpu.reservedCpus) * 100 && dur(q) !== undefined));
    const def = full === undefined ? undefined : plan.sweeps.cpu.quotaPercent.find((q) => dur(q) !== undefined && dur(q) <= r.cpu.slowdownFactor * full);
    const min = full === undefined ? undefined : plan.sweeps.cpu.quotaPercent.find((q) => dur(q) !== undefined && dur(q) <= r.cpu.maxSlowdownFactor * full && byQ.get(q).some((x) => (x.throttled ?? 0) > 0));
    rows.cpu = { observedBehavior: { medianDurationMsByQuotaPercent: Object.fromEntries(plan.sweeps.cpu.quotaPercent.map((q) => [q, dur(q) ?? null])) },
      candidateSafeDefault: candidate(def, r.cpu.safeDefault, 'percent'),
      candidateHardMaximum: candidate(hardQ, r.cpu.hardMaximum, 'percent'),
      candidateUserConfigurableRange: candidate(min === undefined || hardQ === undefined ? undefined : [min, hardQ], r.cpu.userRange, 'percent') };
  }
  {
    const ok = plan.sweeps.disk.tmpfsMiB.filter((L) => runs('disk').some((x) => x.limit === L && clean(x, 'disk')));
    const hard = max(ok);
    rows.disk = { observedBehavior: { cleanSizesMiB: ok, oomInsteadOfEnospcMiB: plan.sweeps.disk.tmpfsMiB.filter((L) => runs('disk').some((x) => x.limit === L && v(x) === 'VALID_LIMIT_EVENT' && x.classification.resourceKinds.includes('memory'))) },
      candidateSafeDefault: candidate(ok.find((L) => L >= r.disk.minimumUsefulMiB), r.disk.safeDefault, 'MiB'),
      candidateHardMaximum: candidate(hard, r.disk.hardMaximum, 'MiB'),
      candidateUserConfigurableRange: candidate(hard === undefined ? undefined : [ok[0], hard], r.disk.userRange, 'MiB') };
  }
  for (const stream of ['stdout', 'stderr']) {
    const ok = plan.sweeps.output.captureBytes.filter((c) => runs('output').some((x) => x.limit === c && x.workloadRole === 'ABOVE' && v(x) === 'VALID_LIMIT_EVENT'
      && x.streams?.[stream]?.stored === c && x.streams[stream].truncated === 'YES' && x.classification.resourceKinds.includes('output')));
    const hard = max(ok);
    rows[stream] = { observedBehavior: { cleanCaptureBytes: ok },
      candidateSafeDefault: candidate(ok.find((c) => c >= r.output.minimumUsefulBytes), r.output.safeDefault, 'bytes'),
      candidateHardMaximum: candidate(hard, r.output.hardMaximum, 'bytes'),
      candidateUserConfigurableRange: candidate(hard === undefined ? undefined : [ok[0], hard], r.output.userRange, 'bytes') };
  }
  {
    const slowest = max(baseline.map((b) => b.durationMs).filter(isCount).concat((m.tracerDurationsMs ?? []).filter(isCount)));
    const ok = plan.sweeps.wall.limitsSeconds.filter((s) => runs('wall').some((x) => x.limit === s && x.workloadRole === 'TIMEOUT_EXPECTED' && v(x) === 'VALID_TIMEOUT'
      && x.classification.terminationCause === 'TIMEOUT' && isCount(x.durationMs) && x.durationMs <= s * 1000 + r.wall.enforcementToleranceMs));
    const def = slowest === undefined ? undefined : ok.find((s) => s * 1000 >= slowest * r.wall.headroomFactor);
    rows.wall = { observedBehavior: { slowestBaselineMs: slowest ?? null, enforcedLimitsSeconds: ok },
      candidateSafeDefault: candidate(def, r.wall.safeDefault, 'seconds'),
      candidateHardMaximum: { ...candidate(undefined, r.wall.hardMaximum, 'seconds'), status: 'NOT_MEASURABLE_IN_ENTRY_CLOSURE' },
      candidateUserConfigurableRange: candidate(undefined, r.wall.userRange, 'seconds') };
  }
  {
    // Only valid timed-out grace runs (setup reached, target started, controller TIMEOUT) are consumed.
    // EC-ACC-42: only verified GRACEFUL / KILLED grace runs are consumed (graceOutcome is the classifyGrace result).
    const g = runs('grace').filter((x) => x.workloadRole === 'TIMEOUT_EXPECTED' && (v(x) === 'VALID_GRACE_GRACEFUL' || v(x) === 'VALID_GRACE_KILLED'));
    const graceful = (s, d) => g.some((x) => x.limit === s && x.handlerDelayMs === d && x.graceOutcome === 'GRACEFUL');
    const typical = plan.sweeps.grace.handlerDelayMs.filter((d) => d <= r.grace.typicalCleanupMs);
    const def = typical.length === 0 ? undefined : plan.sweeps.grace.graceSeconds.find((s) => typical.every((d) => graceful(s, d)));
    // RC-04: a hard maximum needs at least one KILLED run at that grace value (no vacuous [].every(...) === true),
    // and every KILLED run there must have been reaped within the tolerance.
    const reaped = plan.sweeps.grace.graceSeconds.filter((s) => {
      const killed = g.filter((x) => x.limit === s && x.graceOutcome === 'KILLED');
      return killed.length >= 1 && killed.every((x) => isCount(x.durationMs) && x.durationMs <= (plan.sweeps.grace.wallSeconds + s) * 1000 + r.grace.enforcementToleranceMs);
    });
    const hard = max(reaped);
    const min = plan.sweeps.grace.graceSeconds.find((s) => g.some((x) => x.limit === s && x.graceOutcome === 'GRACEFUL'));
    rows.grace = { observedBehavior: { outcomes: g.map((x) => ({ graceSeconds: x.limit, handlerDelayMs: x.handlerDelayMs, outcome: x.graceOutcome ?? null })) },
      candidateSafeDefault: candidate(def, r.grace.safeDefault, 'seconds'),
      candidateHardMaximum: candidate(hard, r.grace.hardMaximum, 'seconds'),
      candidateUserConfigurableRange: candidate(min === undefined || hard === undefined ? undefined : [min, hard], r.grace.userRange, 'seconds') };
  }
  for (const k of RESOURCES) {
    const key = k === 'stdout' || k === 'stderr' ? 'output' : k;
    rows[k].reason = plan.decisionRules[key].safeDefault;
    rows[k].tradeOff = plan.tradeOffs[key];
    rows[k].failureMode = { memory: 'RESOURCE_LIMIT(memory) -> interrupted', pids: 'RESOURCE_LIMIT(pids) -> interrupted', disk: 'RESOURCE_LIMIT(disk) -> interrupted',
      stdout: 'RESOURCE_LIMIT(output) -> interrupted; dependent extractors extractor_failed', stderr: 'RESOURCE_LIMIT(output) -> interrupted; dependent extractors extractor_failed',
      cpu: 'slower only; ends as TIMEOUT when the wall clock is reached', wall: 'TIMEOUT -> interrupted', grace: 'TERM then cgroup kill after the grace period; TIMEOUT -> interrupted' }[k];
    rows[k].state = 'MEASURED';
    rows[k].decision = 'HUMAN_REVIEW_REQUIRED';
  }
  return rows;
}

// The measurement run list of the guest (one object per execution-unit run). Unit fields that a sweep does not
// vary use unitDefaults (a measurement envelope, not a candidate).
export function planRuns(plan) {
  const u = plan.unitDefaults, s = plan.sweeps, runs = [];
  // workloadRole: the closed role (WORKLOAD_ROLES), carried explicitly through the whole Evidence pipeline (RC-05).
  const add = (resource, cas, over, limit, workloadRole, workload, handlerDelayMs = '-') =>
    runs.push({ resource, case: cas, memMiB: u.memoryMiB, pids: u.pids, cpuQuotaPercent: u.cpuQuotaPercent, tmpfsMiB: u.tmpfsMiB,
      captureBytes: u.captureBytes, wallSeconds: u.wallSeconds, graceSeconds: u.graceSeconds, ...over, limit, handlerDelayMs, workloadRole, workload });
  for (let i = 1; i <= plan.baseline.repetitions; i++) add('baseline', `baseline_r${i}`, {}, '-', 'NORMAL', ['fixture', 'deterministic']);
  for (const L of s.memory.limitsMiB) {
    add('memory', `memory_l${L}_below`, { memMiB: L }, L, 'BELOW', ['mem', String(Math.max(1, Math.floor(L * s.memory.belowFactor)))]);
    add('memory', `memory_l${L}_above`, { memMiB: L }, L, 'ABOVE', ['mem', String(Math.ceil(L * s.memory.aboveFactor))]);
  }
  for (const L of s.pids.limits) add('pids', `pids_l${L}_above`, { pids: L }, L, 'ABOVE', ['spawn', String(Math.ceil(L * s.pids.aboveFactor))]);
  for (const q of s.cpu.quotaPercent) for (let i = 1; i <= s.cpu.repetitions; i++) add('cpu', `cpu_q${q}_r${i}`, { cpuQuotaPercent: q }, q, 'NORMAL', ['cpu', String(s.cpu.workIterations)]);
  for (const L of s.disk.tmpfsMiB) add('disk', `disk_s${L}_above`, { tmpfsMiB: L }, L, 'ABOVE', ['disk', String(Math.ceil(L * s.disk.aboveFactor)), '/tmp']);
  for (const c of s.output.captureBytes) add('output', `output_c${c}`, { captureBytes: c }, c, 'ABOVE', ['output', String(c * s.output.emitFactor), 'both']);
  for (const w of s.wall.limitsSeconds) add('wall', `wall_w${w}`, { wallSeconds: w }, w, 'TIMEOUT_EXPECTED', ['sleep', String(plan.workloadCaps.sleepSeconds)]);
  for (const g of s.grace.graceSeconds) for (const d of s.grace.handlerDelayMs)
    add('grace', `grace_g${g}_d${d}`, { wallSeconds: s.grace.wallSeconds, graceSeconds: g }, g, 'TIMEOUT_EXPECTED', ['term', String(d), '/run/b1u/out'], d);
  for (const code of [124, 137]) add('selfexit', `selfexit_c${code}`, {}, '-', 'SELF_EXIT', ['selfexit', String(code)]);
  return runs;
}

// Bounded workloads (EC-ACC-10): every swept value and every derived workload size stays within workloadCaps.
export function planViolations(plan) {
  const c = plan.workloadCaps, s = plan.sweeps, v = [];
  const chk = (ok, id) => { if (!ok) v.push(id); };
  for (const L of s.memory.limitsMiB) chk(Math.ceil(L * s.memory.aboveFactor) <= c.memoryMiB && L <= plan.vm.memoryMiB, `memory_${L}`);
  for (const L of s.pids.limits) chk(Math.ceil(L * s.pids.aboveFactor) <= c.processes, `pids_${L}`);
  for (const q of s.cpu.quotaPercent) chk(q > 0 && q <= plan.vm.cpus * 100, `cpu_${q}`);
  chk(s.cpu.workIterations <= c.cpuWorkIterations, 'cpu_iterations');
  for (const L of s.disk.tmpfsMiB) chk(Math.ceil(L * s.disk.aboveFactor) <= c.diskMiB, `disk_${L}`);
  for (const b of s.output.captureBytes) chk(b * s.output.emitFactor <= c.outputBytes, `output_${b}`);
  for (const w of s.wall.limitsSeconds) chk(w < c.sleepSeconds, `wall_${w}`);
  for (const d of s.grace.handlerDelayMs) chk(d <= c.handlerDelayMs, `grace_delay_${d}`);
  for (const g of s.grace.graceSeconds) chk(s.grace.wallSeconds + g < c.sleepSeconds, `grace_${g}`);
  const u = plan.unitDefaults;
  chk(u.memoryMiB <= plan.vm.memoryMiB && u.memoryMiB <= c.memoryMiB && u.tmpfsMiB <= c.diskMiB && u.captureBytes <= c.outputBytes && u.wallSeconds < c.sleepSeconds, 'unit_defaults');
  return v;
}
