#!/usr/bin/env node
// Prints the EC-03 measurement run list for the guest controller, one run per line:
//   <resource> <case> <memMiB> <pids> <cpuQuotaPercent> <tmpfsMiB> <captureBytes> <wallSeconds> <graceSeconds> <limit> <handlerDelayMs> <workloadRole> <workload...>
// Refuses (exit 1) when the plan violates its own workload caps.
import { loadPlan, planRuns, planViolations } from './resource.mjs';

const plan = loadPlan(process.argv[2]);
const v = planViolations(plan);
if (v.length) { console.error(`B2E_PLAN_UNBOUNDED: ${v.join(',')}`); process.exit(1); }
for (const r of planRuns(plan)) {
  console.log([r.resource, r.case, r.memMiB, r.pids, r.cpuQuotaPercent, r.tmpfsMiB, r.captureBytes, r.wallSeconds, r.graceSeconds, r.limit, r.handlerDelayMs, r.workloadRole, ...r.workload].join(' '));
}
