// Shared synthetic EC-03 measurements for the resource tests (no VM). Each run carries the controller-observed
// execution Evidence the derivation requires (EC-ACC-30) and an explicit closed workload role (EC-ACC-31).
import { classifyTermination, loadPlan } from '../lib/resource.mjs';

export const PLAN = loadPlan();
export const NONE = Object.freeze({ controllerTimeout: 'NO', oomKillCount: 0, pidsMaxEvents: 0, diskFull: 'NO', stdoutTruncated: 'NO', stderrTruncated: 'NO' });
export const cls = (over) => classifyTermination({ ...NONE, ...over });

// Audit fix 2: the launcher and both capture readers were reaped cleanly (controller-owned).
export const REAPED = Object.freeze({ launcherReaped: 'YES', captureReaped: 'YES' });
// Limits read back, setup complete, target started; a completing role also has target rc 0 and the expected digest.
export const EXEC_OK = Object.freeze({ limitReadback: 'LIMITS_VERIFIED', setupResult: 'SETUP_COMPLETE', targetStarted: 'YES', targetExitCode: 0, resultStatus: 'MATCH', ...REAPED });
export const EXEC_LIMIT = Object.freeze({ limitReadback: 'LIMITS_VERIFIED', setupResult: 'SETUP_COMPLETE', targetStarted: 'YES', targetExitCode: 137, resultStatus: 'NONE', ...REAPED });
export const EXEC_TIMEOUT = Object.freeze({ limitReadback: 'LIMITS_VERIFIED', setupResult: 'TARGET_NOT_RETURNED', targetStarted: 'YES', targetExitCode: 'NOT_RUN', resultStatus: 'NOT_RUN', ...REAPED });
// The first actual run (harness 6530a70): every target exited 1 before its workload code ran.
export const EXEC_FAILED = Object.freeze({ limitReadback: 'LIMITS_VERIFIED', setupResult: 'SETUP_COMPLETE', targetStarted: 'YES', targetExitCode: 1, resultStatus: 'NONE', ...REAPED });

// EC-ACC-42: controller-owned grace facts consistent with an outcome (the sanitizer classifies them with classifyGrace).
export const EXEC_GRACEFUL = Object.freeze({ limitReadback: 'LIMITS_VERIFIED', setupResult: 'SETUP_COMPLETE', targetStarted: 'YES', targetExitCode: 0, resultStatus: 'NOT_APPLICABLE', ...REAPED });
export function graceFacts(outcome, graceSeconds) {
  const base = { termSentCount: 1, termMs: 1000, deadlineMs: graceSeconds * 1000, ...REAPED };
  if (outcome === 'GRACEFUL') return { ...base, watchdog: 'ENDED_IN_GRACE', endMs: 1100, endedInGrace: 'YES', preKillState: 'NOT_RUN', killWrite: 'NOT_RUN', emptyAfterKill: 'NOT_RUN', cgroupFinal: 'EMPTY', markerStatus: 'MATCH' };
  if (outcome === 'KILLED') return { ...base, watchdog: 'KILL_ATTEMPTED', endMs: undefined, endedInGrace: 'NO', preKillState: 'POPULATED', killWrite: 'OK', emptyAfterKill: 'YES', cgroupFinal: 'EMPTY', markerStatus: 'NOT_RUN' };
  throw new Error(`graceFacts: ${outcome}`);
}
// A grace run whose facts, execution and graceOutcome agree (as the sanitizer would produce them).
export const withGraceOutcome = (x, outcome) => ({ ...x, graceOutcome: outcome, grace: graceFacts(outcome, x.limit), execution: outcome === 'GRACEFUL' ? EXEC_GRACEFUL : EXEC_TIMEOUT });
export function syntheticRuns() {
  const runs = [];
  for (const L of PLAN.sweeps.memory.limitsMiB) {
    runs.push({ resource: 'memory', limit: L, workloadRole: 'BELOW', execution: L === 64 ? EXEC_LIMIT : EXEC_OK, classification: L === 64 ? cls({ oomKillCount: 1 }) : cls({}) });
    runs.push({ resource: 'memory', limit: L, workloadRole: 'ABOVE', execution: EXEC_LIMIT, classification: cls({ oomKillCount: 1 }) });
  }
  for (const L of PLAN.sweeps.pids.limits) runs.push({ resource: 'pids', limit: L, workloadRole: 'ABOVE', execution: EXEC_LIMIT, classification: cls({ pidsMaxEvents: 1 }) });
  for (const q of PLAN.sweeps.cpu.quotaPercent) runs.push({ resource: 'cpu', limit: q, workloadRole: 'NORMAL', execution: EXEC_OK, durationMs: 100000 / q, throttled: q < 100 ? 5 : 0, classification: cls({}) });
  for (const S of PLAN.sweeps.disk.tmpfsMiB) runs.push({ resource: 'disk', limit: S, workloadRole: 'ABOVE', execution: EXEC_LIMIT, classification: S === 256 ? cls({ oomKillCount: 1, diskFull: 'NO' }) : cls({ diskFull: 'YES' }) });
  for (const c of PLAN.sweeps.output.captureBytes) runs.push({ resource: 'output', limit: c, workloadRole: 'ABOVE', execution: EXEC_LIMIT, streams: { stdout: { stored: c, truncated: 'YES' }, stderr: { stored: c, truncated: 'YES' } }, classification: cls({ stdoutTruncated: 'YES', stderrTruncated: 'YES' }) });
  for (const w of PLAN.sweeps.wall.limitsSeconds) runs.push({ resource: 'wall', limit: w, workloadRole: 'TIMEOUT_EXPECTED', execution: EXEC_TIMEOUT, durationMs: w * 1000 + 300, classification: cls({ controllerTimeout: 'YES' }) });
  for (const g of PLAN.sweeps.grace.graceSeconds) for (const d of PLAN.sweeps.grace.handlerDelayMs)
    runs.push(withGraceOutcome({ resource: 'grace', limit: g, handlerDelayMs: d, workloadRole: 'TIMEOUT_EXPECTED', durationMs: (1 + g) * 1000 + 200, classification: cls({ controllerTimeout: 'YES' }) }, d < g * 1000 ? 'GRACEFUL' : 'KILLED'));
  const baseline = [{ resource: 'baseline', workloadRole: 'NORMAL', execution: EXEC_OK, classification: cls({}), memoryPeakBytes: 40 * 1024 * 1024, pidsPeak: 8, durationMs: 120 }];
  return { runs, baseline, tracerDurationsMs: [180] };
}

// Observations (sanitizer input) of one self-exit run with a requested and an actual target exit code.
export function selfexitObs(requested, actual) {
  const k = (check) => `rs|EC03|selfexit|selfexit_c${requested}|${check}`;
  return [[k('exit_code'), String(actual)], [k('controller_timeout'), 'NO'], [k('oom_kill_count'), '0'], [k('pids_max_events_count'), '0'], [k('disk_full'), 'NO'],
    [k('stdout_total_bytes'), '40'], [k('stdout_stored_bytes'), '40'], [k('stderr_total_bytes'), '7'], [k('stderr_stored_bytes'), '7'],
    [k('workload_role'), 'SELF_EXIT'], [k('requested_exit_code'), String(requested)], [k('limit_readback'), 'LIMITS_VERIFIED'], [k('setup_result'), 'SETUP_COMPLETE'],
    [k('target_started'), 'YES'], [k('target_exit_code'), String(actual)], [k('result_status'), 'NOT_APPLICABLE'],
    [k('launcher_reaped'), 'YES'], [k('capture_reaped'), 'YES']];
}
