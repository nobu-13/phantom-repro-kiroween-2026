#!/usr/bin/env node
// FRESH_VM_PER_TRIAL (B1 Human Decision): the single source of truth for the actual host probe. Every entry here
// is ONE disposable Lima VM — setup, Node verification, a single empirical trial, evidence collection, cleanup,
// VM delete verification. No VM runs more than one empirical trial. run-entry-probes.sh loops over this list and
// the EC-ACC-21 test checks it; the two never drift because both read this module.
//
// Columns printed by the CLI (one trial per line, '-' for an unused field), read positionally by the shell:
//   <trialId> <scope> <group> <kind> <case> <rest...>
//   availability      : <method>
//   engagement_baseline: <method>
//   engagement_observe : <method> <fixture> <inject|->
//   resource          : <memMiB> <pids> <cpuQuotaPercent> <tmpfsMiB> <captureBytes> <wallSeconds> <graceSeconds> <limit> <handlerDelayMs> <workloadRole> <workloadKind> <rest...>
//                       (workloadRole is the closed role of lib/resource.mjs WORKLOAD_ROLES; the guest reads it as the 11th
//                       resource argument and records it as the workload_role observation)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKLOAD_ROLES, loadPlan, planRuns, planViolations } from './resource.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ENGAGEMENT_PLAN = JSON.parse(fs.readFileSync(path.join(HERE, '../config/engagement-plan.json'), 'utf8'));
export const METHOD_SCOPE = Object.freeze({ strace: 'st', fanotify: 'fa', inotify: 'in' });
export const OBSERVER_REPS = 3;

// Engagement trials of one method, in VM order. availability first (it also reports pidfd support and the
// strace/python availability the other trials assume), then the observer-effect repetitions (each its own VM),
// then the fixtures, then the per-method failure injections.
export function engagementTrials(method) {
  const sc = METHOD_SCOPE[method];
  const t = [];
  t.push({ trialId: `${sc}_availability`, scope: sc, group: 'EC02', kind: 'availability', case: 'availability', method });
  for (let i = 1; i <= OBSERVER_REPS; i++) t.push({ trialId: `${sc}_baseline_r${i}`, scope: sc, group: 'EC02', kind: 'engagement_baseline', case: `observer_baseline_r${i}`, method });
  for (let i = 1; i <= OBSERVER_REPS; i++) t.push({ trialId: `${sc}_observer_r${i}`, scope: sc, group: 'EC02', kind: 'engagement_observe', case: `observer_r${i}`, method, fixture: 'deterministic', inject: '-' });
  for (const f of Object.keys(ENGAGEMENT_PLAN.fixtures)) t.push({ trialId: `${sc}_${f}`, scope: sc, group: 'EC02', kind: 'engagement_observe', case: f, method, fixture: f, inject: '-' });
  for (const inj of Object.keys(ENGAGEMENT_PLAN.failureInjections[method] ?? {})) t.push({ trialId: `${sc}_failure_${inj}`, scope: sc, group: 'EC02', kind: 'engagement_observe', case: `failure_${inj}`, method, fixture: 'positive', inject: inj });
  return t;
}

export function resourceTrials(plan) {
  return planRuns(plan).map((r) => ({ trialId: `rs_${r.case}`, scope: 'rs', group: 'EC03', kind: 'resource', case: r.case,
    memMiB: r.memMiB, pids: r.pids, cpuQuotaPercent: r.cpuQuotaPercent, tmpfsMiB: r.tmpfsMiB, captureBytes: r.captureBytes,
    wallSeconds: r.wallSeconds, graceSeconds: r.graceSeconds, limit: r.limit, handlerDelayMs: r.handlerDelayMs, workloadRole: r.workloadRole, workload: r.workload }));
}

export function trialPlan(plan = loadPlan()) {
  const trials = [...engagementTrials('strace'), ...engagementTrials('fanotify'), ...engagementTrials('inotify'), ...resourceTrials(plan)];
  const ids = trials.map((t) => t.trialId);
  if (new Set(ids).size !== ids.length) throw new Error('trial_plan_duplicate_id');
  return trials;
}

export function toLine(t) {
  const head = [t.trialId, t.scope, t.group, t.kind, t.case];
  if (t.kind === 'availability' || t.kind === 'engagement_baseline') return [...head, t.method].join(' ');
  if (t.kind === 'engagement_observe') return [...head, t.method, t.fixture, t.inject].join(' ');
  if (t.kind === 'resource') {
    if (!WORKLOAD_ROLES.includes(t.workloadRole)) throw new Error(`unknown_workload_role:${t.trialId}`);
    return [...head, t.memMiB, t.pids, t.cpuQuotaPercent, t.tmpfsMiB, t.captureBytes, t.wallSeconds, t.graceSeconds, t.limit, t.handlerDelayMs, t.workloadRole, ...t.workload].join(' ');
  }
  throw new Error(`unknown_trial_kind:${t.kind}`);
}

if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const plan = loadPlan(process.argv[2]);
  const v = planViolations(plan);
  if (v.length) { console.error(`B2E_PLAN_UNBOUNDED: ${v.join(',')}`); process.exit(1); }
  for (const t of trialPlan(plan)) console.log(toLine(t));
}
