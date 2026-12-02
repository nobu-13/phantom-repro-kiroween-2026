// EC-03 resource policy measurement PREP tests (EC-ACC-10, EC-ACC-11). No VM: the classifier and the decision rules
// run on synthetic measurements; the workloads run locally with tiny sizes only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RESOURCES, classifyTermination, deriveCandidates, loadPlan, planRuns, planViolations } from '../lib/resource.mjs';
import { resourceSection } from '../sanitize-evidence.mjs';
import { B2E, run, tmp } from './support.mjs';
import { selfexitObs, syntheticRuns } from './resource-support.mjs';

const PLAN = loadPlan();
const WORKLOAD = path.join(B2E, 'guest/fixtures/resource-workload.mjs');
// WP1-V10B-TEST-CONFINEMENT-20261126: every workload run gets its own temporary B2E_OUT (never the guest default
// /run/b1u/out); the completion marker it writes there is returned as `result` and the directory is removed.
const node = (...args) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'b2e-out-'));
  try {
    const r = run(process.execPath, [WORKLOAD, ...args], { env: { B2E_OUT: out } });
    const marker = path.join(out, 'result');
    return { ...r, result: fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : null };
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
};
const NONE = { controllerTimeout: 'NO', oomKillCount: 0, pidsMaxEvents: 0, diskFull: 'NO', stdoutTruncated: 'NO', stderrTruncated: 'NO' };

test('EC-ACC-10 the measurement plan is bounded by its own workload caps and the VM size', (t) => {
  assert.deepEqual(planViolations(PLAN), []);
  for (const r of planRuns(PLAN)) {
    assert.ok(r.wallSeconds < PLAN.workloadCaps.sleepSeconds, r.case);
    assert.ok(r.memMiB <= PLAN.vm.memoryMiB && r.tmpfsMiB <= PLAN.workloadCaps.diskMiB && r.captureBytes <= PLAN.workloadCaps.outputBytes, r.case);
  }
  const wide = structuredClone(PLAN); wide.sweeps.memory.limitsMiB.push(2048);
  assert.ok(planViolations(wide).includes('memory_2048'));
  const p = path.join(tmp(t), 'plan.json'); fs.writeFileSync(p, JSON.stringify(wide));
  const r = run(process.execPath, [path.join(B2E, 'lib/resource-runs.mjs'), p]);
  assert.equal(r.status, 1); assert.match(r.stderr, /B2E_PLAN_UNBOUNDED/);
});
test('EC-ACC-10 workloads mirror the plan caps and reject out-of-range sizes before allocating', (t) => {
  const caps = JSON.parse(/const CAPS = Object\.freeze\((\{[^}]*\})\)/.exec(fs.readFileSync(WORKLOAD, 'utf8'))[1].replace(/(\w+):/g, '"$1":'));
  assert.deepEqual(caps, PLAN.workloadCaps);
  for (const args of [['mem', '999999'], ['mem', '0'], ['spawn', '100000'], ['cpu', '1e12'], ['disk', '100000', '/tmp'], ['output', '999999999999', 'both'],
    ['output', '10', 'file'], ['sleep', '3600'], ['term', '999999'], ['selfexit', '300'], ['fork-bomb', '1'], ['mem', '-1'], ['mem', '1.5']]) {
    const r = node(...args);
    assert.equal(r.status, 64, args.join(' ')); assert.match(r.stdout, /B2E_WORKLOAD_REJECTED/);
  }
  const o = node('output', '100', 'both');
  assert.equal(o.status, 0); assert.equal(o.stdout.length, 100); assert.equal(o.stderr.length, 100);
  const c1 = node('cpu', '50'), c2 = node('cpu', '50');
  assert.equal(c1.stdout, c2.stdout);
  assert.equal(c1.status, 0, c1.stderr); assert.equal(c1.result, c1.stdout); assert.equal(c2.result, c1.result);
  const d = tmp(t); const w = node('disk', '1', d);
  assert.match(w.stdout, /written_mib=1 code=OK/); assert.equal(fs.statSync(path.join(d, 'b2e-fill')).size, 1024 * 1024);
});

test('EC-ACC-11 an observed limit is an execution failure, never behavioral_mismatch', () => {
  const cases = [
    [{ oomKillCount: 1 }, 'RESOURCE_LIMIT', ['memory']],
    [{ pidsMaxEvents: 3 }, 'RESOURCE_LIMIT', ['pids']],
    [{ diskFull: 'YES' }, 'RESOURCE_LIMIT', ['disk']],
    [{ stdoutTruncated: 'YES' }, 'RESOURCE_LIMIT', ['output']],
    [{ controllerTimeout: 'YES' }, 'TIMEOUT', []],
    [{ controllerTimeout: 'YES', oomKillCount: 1 }, 'RESOURCE_LIMIT', ['memory']],   // design.md §9.4 priority
  ];
  for (const [over, cause, kinds] of cases) {
    const c = classifyTermination({ ...NONE, ...over });
    assert.equal(c.executionStatus, 'interrupted'); assert.equal(c.terminationCause, cause); assert.deepEqual(c.resourceKinds, kinds);
    assert.equal(c.taskAMapping, 'run_interrupted'); assert.equal(c.behavioralMismatch, false); assert.equal(c.executionCompleted, false);
    if (over.controllerTimeout === 'YES') assert.ok(c.observedCauses.includes('TIMEOUT'));
  }
});
test('EC-ACC-11 a target that only claims a limit or a timeout is not classified as one', () => {
  const r = node('selfexit', '137');
  assert.equal(r.status, 137); assert.match(r.stdout, /RESOURCE_LIMIT TIMEOUT/);
  const c = classifyTermination({ ...NONE, exitCode: 137 });
  assert.equal(c.executionCompleted, true); assert.equal(c.terminationCause, null); assert.equal(c.behavioralMismatch, false);
  // Unavailable controller facts are a runner error, never a guess.
  const v = classifyTermination({ ...NONE, oomKillCount: undefined });
  assert.equal(v.terminationCause, 'RUNNER_FAILURE'); assert.ok(v.verifyError);
  // The self-exit run is valid Evidence (RC-09): role SELF_EXIT, limits verified, setup complete, and the observed
  // target exit code equals the requested one. Then no limit is inferred and no behavioral mismatch is produced.
  const s = resourceSection(new Map(selfexitObs(137, 137)));
  assert.equal(s.selfReportedLimitNotInferred, 'YES'); assert.equal(s.behavioralMismatchProduced, 'NO');
});

test('candidates come only from measurements: without measurements every value is null / NOT_MEASURED', () => {
  const rows = deriveCandidates(PLAN, { runs: [], baseline: [] });
  assert.deepEqual(Object.keys(rows).sort(), [...RESOURCES].sort());
  for (const [k, row] of Object.entries(rows)) {
    for (const f of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) {
      assert.equal(row[f].value, null, `${k} ${f}`); assert.equal(row[f].adopted, false); assert.equal(row[f].humanReviewRequired, true);
      assert.notEqual(row[f].status, 'CANDIDATE');
    }
    assert.equal(row.state, 'MEASURED'); assert.equal(row.decision, 'HUMAN_REVIEW_REQUIRED');
    for (const f of ['reason', 'tradeOff', 'failureMode']) assert.equal(typeof row[f], 'string');
  }
});
test('decision rules on synthetic measurements give CANDIDATE values, never adopted', () => {
  const rows = deriveCandidates(PLAN, syntheticRuns());
  assert.equal(rows.memory.candidateSafeDefault.value, 256);   // >= 40 MiB x 4, clean
  assert.equal(rows.memory.candidateHardMaximum.value, 512);
  assert.equal(rows.pids.candidateSafeDefault.value, 32);
  assert.equal(rows.cpu.candidateSafeDefault.value, 50);
  assert.equal(rows.cpu.candidateHardMaximum.value, 100);
  assert.deepEqual(rows.disk.observedBehavior.oomInsteadOfEnospcMiB, [256]);
  assert.equal(rows.disk.candidateHardMaximum.value, 64);
  assert.equal(rows.stdout.candidateSafeDefault.value, 1048576);
  assert.equal(rows.wall.candidateSafeDefault.value, 2);
  assert.equal(rows.wall.candidateHardMaximum.status, 'NOT_MEASURABLE_IN_ENTRY_CLOSURE');
  assert.equal(rows.grace.candidateSafeDefault.value, 1);
  for (const row of Object.values(rows)) for (const f of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) assert.equal(row[f].adopted, false);
});
test('the plan does not reuse the B1 probe values as defaults (unit defaults are a measurement envelope only)', () => {
  assert.match(PLAN.note, /B1 probe values are not reused as defaults/);
  assert.match(PLAN.unitDefaults.note, /not a candidate/);
  assert.equal(PLAN.status, 'PREP_PLAN_PENDING_HUMAN_REVIEW');
});
