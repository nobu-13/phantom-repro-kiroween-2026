// Bounded 10-trial Smoke Probe preparation (EC-ACC-37 .. EC-ACC-40). No network, no Lima, no VM, no smoke run:
// the plan selection, the CLI mode gate, the Evidence isolation and the summary invariants are checked statically or
// on synthetic raw evidence only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FULL_TRIAL_COUNT, SMOKE_TRIAL_COUNT, SMOKE_TRIAL_IDS, selectTrials, smokePlan, smokeViolations } from '../lib/smoke-plan.mjs';
import { toLine, trialPlan } from '../lib/trial-plan.mjs';
import { loadPlan } from '../lib/resource.mjs';
import { PINS, sanitize } from '../sanitize-evidence.mjs';
import { SMOKE_SANITIZED_ROOT, buildSmokeSummary, outputViolation, sanitizeSmoke, validateSmokeRun, validateSmokeSummary } from '../sanitize-smoke-evidence.mjs';
import { parseObservations } from '../sanitize-evidence.mjs';
import { B2E, FROZEN_B2_ENTRY_POLICY, ROOT, run, sha, tmp } from './support.mjs';

const RUN_SH = fs.readFileSync(path.join(B2E, 'run-entry-probes.sh'), 'utf8');
const HOST_SH = path.join(B2E, 'lib/host.sh');
const EXPECTED_IDS = ['st_baseline_r1', 'st_positive', 'fa_availability', 'fa_positive', 'rs_memory_l512_below', 'rs_memory_l512_above', 'rs_cpu_q100_r1', 'rs_wall_w2', 'rs_grace_g1_d0', 'rs_grace_g1_d4000'];
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const B1_PINS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/b1/config/pins.json'), 'utf8'));

// ---- EC-ACC-37 exact smoke plan selected from the canonical full plan -------------------------------------------------
test('EC-ACC-37 the smoke plan is exactly the 10 Human-reviewed IDs, selected from trialPlan() in that order', () => {
  assert.deepEqual([...SMOKE_TRIAL_IDS], EXPECTED_IDS); assert.equal(SMOKE_TRIAL_COUNT, 10);
  const full = trialPlan(), smoke = smokePlan();
  assert.equal(full.length, 94); assert.equal(FULL_TRIAL_COUNT, 94);
  assert.deepEqual(smoke.map((t) => t.trialId), EXPECTED_IDS);
  assert.deepEqual(smokeViolations(smoke), []);
  // Identical to the canonical definitions (same object content, same CLI line): no second definition.
  for (const t of smoke) {
    const canon = full.find((x) => x.trialId === t.trialId);
    assert.deepEqual(t, canon, t.trialId); assert.equal(toLine(t), toLine(canon), t.trialId);
  }
  const src = fs.readFileSync(path.join(B2E, 'lib/smoke-plan.mjs'), 'utf8');
  assert.match(src, /import \{ toLine, trialPlan \} from '\.\/trial-plan\.mjs';/);
  assert.doesNotMatch(src, /kind: '|memMiB|workloadRole:|fixture: '/);   // no trial definition is restated here
  // CLI: exactly the 10 lines of the full-plan CLI for those IDs, in the smoke order.
  const fullLines = run(process.execPath, [path.join(B2E, 'lib/trial-plan.mjs'), path.join(B2E, 'config/resource-plan.json')]).stdout.trim().split('\n');
  const r = run(process.execPath, [path.join(B2E, 'lib/smoke-plan.mjs'), path.join(B2E, 'config/resource-plan.json')]);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 10); assert.equal(fullLines.length, 94);
  assert.deepEqual(lines, EXPECTED_IDS.map((id) => fullLines.find((l) => l.split(' ')[0] === id)));
  assert.equal(run(process.execPath, [path.join(B2E, 'lib/smoke-plan.mjs'), '--ids']).stdout, `${EXPECTED_IDS.join(' ')}\n`);
});
test('EC-ACC-37 negative: 9, 11, unknown, duplicate, wrong order and a non-unique full plan all fail closed', (t) => {
  const full = trialPlan();
  const sel = (ids) => selectTrials(full, ids);
  assert.ok(smokeViolations(sel(EXPECTED_IDS.slice(0, 9))).includes('count_9'));
  const eleven = smokeViolations(sel([...EXPECTED_IDS, 'fa_baseline_r1']));
  assert.ok(eleven.includes('count_11') && eleven.includes('unknown:fa_baseline_r1'), eleven.join(','));
  assert.throws(() => sel([...EXPECTED_IDS.slice(0, 9), 'rs_does_not_exist']), /smoke_unknown_id:rs_does_not_exist/);
  assert.throws(() => sel([...EXPECTED_IDS.slice(0, 9), 'st_positive']), /smoke_duplicate_id/);
  const swapped = [...EXPECTED_IDS]; [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  assert.deepEqual(smokeViolations(sel(swapped)), ['order_or_membership']);
  const dupFull = [...full, { ...full.find((x) => x.trialId === 'st_positive') }];
  assert.throws(() => selectTrials(dupFull, EXPECTED_IDS), /smoke_id_not_unique:st_positive/);
  assert.throws(() => selectTrials(undefined, EXPECTED_IDS), /smoke_selection_input/);
  // An unbounded resource plan is refused by the smoke CLI as well.
  const wide = structuredClone(loadPlan()); wide.sweeps.memory.limitsMiB.push(2048);
  const p = path.join(tmp(t), 'plan.json'); fs.writeFileSync(p, JSON.stringify(wide));
  const r = run(process.execPath, [path.join(B2E, 'lib/smoke-plan.mjs'), p]);
  assert.equal(r.status, 1); assert.match(r.stderr, /B2E_SMOKE_PLAN_INVALID/); assert.equal(r.stdout, '');
});

// ---- EC-ACC-38 explicit, mutually exclusive smoke / full modes --------------------------------------------------------
function fakeRoot(t) {
  const root = tmp(t, 'b2e-smoke-root-');
  for (const p of ['tools/b1', 'tools/b2-entry', 'prep-policy.json', '.gitignore']) fs.cpSync(path.join(ROOT, p), path.join(root, p), { recursive: true });
  fs.copyFileSync(FROZEN_B2_ENTRY_POLICY, path.join(root, 'prep-policy.json'));   // the B2 Entry Closure scope (frozen); the live policy is B2-P1a
  run('git', ['init', '-q', root]);
  // Throwaway repo only: no background auto gc / maintenance that could still write into .git during the cleanup
  // (observed with git 2.54: loose objects were packed in the background after a commit, and the tmp rmSync failed
  // with ENOTEMPTY).
  for (const [k, v] of [['gc.auto', '0'], ['maintenance.auto', 'false']]) run('git', ['-C', root, 'config', k, v]);
  run('git', ['-C', root, 'add', '-A']);
  run('git', ['-C', root, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '-m', 'fixture', '--no-gpg-sign']);
  return root;
}
const head = (root) => run('git', ['-C', root, 'rev-parse', 'HEAD']).stdout.trim();
const runEntry = (root, args) => run('bash', [path.join(root, 'tools/b2-entry/run-entry-probes.sh'), ...args], { env: { HOME: root } });
test('EC-ACC-38 flag missing, mixed, unknown or malformed is refused before any VM or raw evidence', (t) => {
  const root = fakeRoot(t), h = head(root);
  const cases = [[[], /needs a recorded Human Authorization/], [['--authorized-smoke'], /needs a recorded Human Authorization/],
    [['--authorized-smoke-run=1', '--authorized-commit', h], /needs a recorded Human Authorization/], [['--smoke'], /needs a recorded Human Authorization/],
    [['--authorized-smoke-run', '--authorized-actual-run', '--authorized-commit', h], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-actual-run', '--authorized-smoke-run', h], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-smoke-run', '--authorized-commit', h, '--authorized-actual-run'], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-smoke-run'], /AUTHORIZED_COMMIT_MISSING/], [['--authorized-smoke-run', '--authorized-commit', h.slice(0, 12)], /AUTHORIZED_COMMIT_MALFORMED/]];
  for (const [args, re] of cases) {
    const r = runEntry(root, args);
    assert.equal(r.status, 3, JSON.stringify(args)); assert.match(r.stderr, re, JSON.stringify(args));
  }
  // The smoke flag with the exact HEAD passes the gate (here it stops later at the platform / asset checks).
  const ok = runEntry(root, ['--authorized-smoke-run', '--authorized-commit', h]);
  assert.equal(ok.status, 3); assert.doesNotMatch(ok.stderr, /needs a recorded Human Authorization|AUTHORIZED_COMMIT_/);
  assert.equal(fs.existsSync(path.join(root, '.phantom-private/b2-entry')), false);
});
test('EC-ACC-38 smoke = exactly 10 from smoke-plan.mjs, full = exactly 94 from trial-plan.mjs, no fallback', (t) => {
  const block = RUN_SH.slice(RUN_SH.indexOf('if [ "$RUN_MODE" = smoke ]; then\n  node "$HERE/lib/smoke-plan.mjs"'), RUN_SH.indexOf('[ -s "$TRIAL_FILE" ]'));
  const [smoke, full] = block.split('\nelse\n');
  assert.ok(smoke && full, 'two exclusive branches');
  assert.match(smoke, /lib\/smoke-plan\.mjs" "\$HERE\/config\/resource-plan\.json" > "\$TRIAL_FILE" \|\| b2e_blocked "SMOKE_PLAN_INVALID/);
  assert.match(smoke, /b2e_plan_count_ok "\$TRIAL_FILE" "\$B2E_SMOKE_TRIAL_COUNT" \|\| b2e_blocked/);
  assert.match(smoke, /b2e_plan_ids_ok "\$TRIAL_FILE" "\$\(node "\$HERE\/lib\/smoke-plan\.mjs" --ids\)" \|\| b2e_blocked/);
  assert.doesNotMatch(smoke, /trial-plan\.mjs/);
  assert.match(full, /lib\/trial-plan\.mjs" "\$HERE\/config\/resource-plan\.json" > "\$TRIAL_FILE" \|\| b2e_blocked/);
  assert.match(full, /b2e_plan_count_ok "\$TRIAL_FILE" "\$B2E_FULL_TRIAL_COUNT" \|\| b2e_blocked/);
  assert.doesNotMatch(full, /smoke-plan\.mjs/);
  assert.equal((RUN_SH.match(/lib\/trial-plan\.mjs" "\$HERE/g) ?? []).length, 1);   // the full generator appears only in its branch
  // The mode is decided once, by the first argument only.
  assert.match(RUN_SH, /RUN_MODE=""\nif \[ "\$\{1:-\}" = "--authorized-actual-run" \]; then RUN_MODE=full\nelif \[ "\$\{1:-\}" = "--authorized-smoke-run" \]; then RUN_MODE=smoke\nelse b2e_blocked/);
  assert.equal((RUN_SH.match(/RUN_MODE=(full|smoke)\b/g) ?? []).length, 2);
  // Host counts agree with the plan module; the count / ID checks fail closed.
  const v = (body) => run('bash', ['-c', `source ${q(HOST_SH)}; ${body}`]);
  assert.equal(v('echo "$B2E_SMOKE_TRIAL_COUNT $B2E_FULL_TRIAL_COUNT"').stdout, `${SMOKE_TRIAL_COUNT} ${FULL_TRIAL_COUNT}\n`);
  const f = path.join(tmp(t), 'plan');
  const lines = run(process.execPath, [path.join(B2E, 'lib/smoke-plan.mjs'), path.join(B2E, 'config/resource-plan.json')]).stdout.trim().split('\n');
  const check = (ls, count) => { fs.writeFileSync(f, `${ls.join('\n')}\n`); return v(`b2e_plan_count_ok ${q(f)} ${count} && b2e_plan_ids_ok ${q(f)} ${q(EXPECTED_IDS.join(' '))}`).status; };
  assert.equal(check(lines, 10), 0);
  assert.notEqual(check(lines.slice(0, 9), 10), 0);
  assert.notEqual(check([...lines, lines[0]], 10), 0);
  assert.notEqual(check([lines[1], lines[0], ...lines.slice(2)], 10), 0);
  assert.notEqual(check(lines, 94), 0);
  const fullLines = run(process.execPath, [path.join(B2E, 'lib/trial-plan.mjs'), path.join(B2E, 'config/resource-plan.json')]).stdout.trim().split('\n');
  fs.writeFileSync(f, `${fullLines.join('\n')}\n`);
  assert.equal(v(`b2e_plan_count_ok ${q(f)} 94`).status, 0); assert.notEqual(v(`b2e_plan_count_ok ${q(f)} 10`).status, 0);
});

// ---- EC-ACC-39 smoke Evidence isolated from the canonical full-run Evidence ---------------------------------------------
const RUN = { kind: 'b2e-smoke-raw-run', evidenceClass: 'SYNTHETIC_TEST', runId: 'b2e-smoke-20261104T000000Z-1', completed: true, plannedTrialCount: 10,
  harnessCommit: 'a'.repeat(40), authorizedHarnessCommit: 'a'.repeat(40), authorizationScope: 'TASK_B_B2_ENTRY_CLOSURE_ONLY', limaVersion: B1_PINS.lima.version,
  limaArchiveSha256: B1_PINS.lima.sha256, imageSha256: B1_PINS.image.sha256, nodeVersion: PINS.node.version, nodeArchiveSha256: PINS.node.sha256,
  nodeBinarySha256: 'b'.repeat(64), bundleSha256: 'c'.repeat(64) };
const L = (scope, group, subject, cas, check, observed) => JSON.stringify({ scope, group, subject, case: cas, check, observed });
const scopeOf = (id) => id.split('_')[0];
function smokeObs() {
  const o = [];
  for (const id of EXPECTED_IDS) for (const [c, v] of [['config_ok', 'YES'], ['harness_bundle', 'YES'], ['vm_deleted', 'DELETED']]) o.push(L(scopeOf(id), 'BACKEND', 'vm', id, c, v));
  for (const id of EXPECTED_IDS) for (const c of ['target_readable', 'target_nonwritable']) o.push(L(scopeOf(id), 'BACKEND', 'harness', id, c, 'YES'));
  o.push(L('st', 'EC02', 'strace', 'observer_baseline_r1', 'target_execution', 'COMPLETED'), L('st', 'EC02', 'strace', 'observer_baseline_r1', 'result_status', 'MATCH'));
  o.push(L('st', 'EC02', 'strace', 'positive', 'target_execution', 'COMPLETED'), L('st', 'EC02', 'strace', 'positive', 'result', 'ENGAGED_TRUE'), L('st', 'EC02', 'strace', 'positive', 'parse_failure', 'NONE'));
  o.push(L('fa', 'EC02', 'fanotify', 'availability', 'available', 'YES'), L('fa', 'EC02', 'fanotify', 'availability', 'pidfd_supported', 'YES'));
  o.push(L('fa', 'EC02', 'fanotify', 'positive', 'target_execution', 'COMPLETED'), L('fa', 'EC02', 'fanotify', 'positive', 'result', 'ENGAGED_TRUE'), L('fa', 'EC02', 'fanotify', 'positive', 'lineage_reliability', 'PIDFD'));
  const rs = (res, cas, f) => { for (const [c, v] of Object.entries(f)) o.push(L('rs', 'EC03', res, cas, c, String(v))); };
  const base = { controller_timeout: 'NO', oom_kill_count: 0, pids_max_events_count: 0, disk_full: 'NO', stdout_total_bytes: 10, stdout_stored_bytes: 10, stderr_total_bytes: 0, stderr_stored_bytes: 0,
    limit_readback: 'LIMITS_VERIFIED', setup_result: 'SETUP_COMPLETE', target_started: 'YES', target_exit_code: 0, result_status: 'MATCH', target_execution: 'COMPLETED', launcher_reaped: 'YES', capture_reaped: 'YES' };
  rs('memory', 'memory_l512_below', { ...base, workload_role: 'BELOW', limit_value_count: 512 });
  rs('memory', 'memory_l512_above', { ...base, workload_role: 'ABOVE', limit_value_count: 512, oom_kill_count: 1, target_exit_code: 137, result_status: 'NONE', target_execution: 'TARGET_FAILED' });
  rs('cpu', 'cpu_q100_r1', { ...base, workload_role: 'NORMAL', limit_value_count: 100 });
  const to = { ...base, controller_timeout: 'YES', setup_result: 'TARGET_NOT_RETURNED', target_exit_code: 'NOT_RUN', result_status: 'NOT_RUN', target_execution: 'SETUP_FAILED', workload_role: 'TIMEOUT_EXPECTED' };
  // EC-ACC-42: controller-owned grace facts (the outcome is classified by the sanitizer, never taken from the guest).
  const term = { grace_term_sent_count: 1, grace_term_ms: 1000, grace_deadline_ms: 1000 };
  const graceful = { ...term, grace_watchdog: 'ENDED_IN_GRACE', grace_end_ms: 1100, grace_ended_in_grace: 'YES', grace_pre_kill_state: 'NOT_RUN', grace_kill_write: 'NOT_RUN', grace_cgroup_empty_after_kill: 'NOT_RUN', grace_cgroup_final: 'EMPTY', grace_marker_status: 'MATCH' };
  const killed = { ...term, grace_watchdog: 'KILL_ATTEMPTED', grace_end_ms: 'NOT_RUN', grace_ended_in_grace: 'NO', grace_pre_kill_state: 'POPULATED', grace_kill_write: 'OK', grace_cgroup_empty_after_kill: 'YES', grace_cgroup_final: 'EMPTY', grace_marker_status: 'NOT_RUN',
    // EC-ACC-49: as observed in the second smoke run, cgroup.kill also ended the inner script (post stopped at PRE_EXEC).
    setup_stage: 'PRE_EXEC', disk_full: 'VERIFY_ERROR', disk_observation: 'POST_NOT_REACHED' };
  rs('wall', 'wall_w2', { ...to, limit_value_count: 2 });
  rs('grace', 'grace_g1_d0', { ...to, setup_result: 'SETUP_COMPLETE', target_exit_code: 0, result_status: 'NOT_APPLICABLE', target_execution: 'COMPLETION_NOT_DEFINED', limit_value_count: 1, handler_delay_ms: 0, ...graceful });
  rs('grace', 'grace_g1_d4000', { ...to, limit_value_count: 1, handler_delay_ms: 4000, ...killed });
  return o;
}
function smokeRaw(t, runObj = RUN, lines = smokeObs()) {
  const d = tmp(t, 'b2e-smoke-raw-');
  fs.writeFileSync(path.join(d, 'run.json'), JSON.stringify(runObj, null, 2));
  fs.writeFileSync(path.join(d, 'observations.jsonl'), `${lines.join('\n')}\n`);
  return d;
}
const canonicalDigests = () => {
  const files = ['docs/evidence/b2-entry/b2-entry-summary.json', 'docs/evidence/b2-entry/b2-entry-summary.md',
    ...fs.readdirSync(path.join(ROOT, 'docs/evidence/b2-entry/history')).flatMap((d) => fs.readdirSync(path.join(ROOT, 'docs/evidence/b2-entry/history', d)).map((f) => `docs/evidence/b2-entry/history/${d}/${f}`))];
  return Object.fromEntries(files.map((f) => [f, fs.existsSync(path.join(ROOT, f)) ? sha(fs.readFileSync(path.join(ROOT, f))) : null]));
};
test('EC-ACC-39 smoke Evidence can never be written to docs/evidence and the first Actual Evidence is unchanged', (t) => {
  const before = canonicalDigests();
  // The first Actual Evidence is immutable in its history directory (the top-level summary rolls forward to the latest
  // accepted run; its byte-identical history copy is guarded by EC-ACC-12). canonicalDigests() covers every history
  // file, so this snapshot still proves the smoke sanitizer never touches any of them.
  assert.equal(before['docs/evidence/b2-entry/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70/b2-entry-summary.json'], 'fe9b23a09ee31287fbbd82ecb884a63f61667039f3758128cbcb5a233ed7624c');
  const raw = smokeRaw(t);
  for (const out of ['docs/evidence/b2-entry', 'docs/evidence/b2-entry/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70', 'docs/evidence', 'docs/evidence/b2-entry/smoke'])
    assert.throws(() => sanitizeSmoke(raw, path.join(ROOT, out)), /smoke_evidence_into_docs_evidence/, out);
  // An actual smoke run may write only into .phantom-private/b2-entry/smoke/sanitized/<runId>/.
  const act = { ...RUN, evidenceClass: 'SMOKE_PROBE' };
  assert.equal(outputViolation(act, raw, tmp(t, 'b2e-out-')), 'smoke_output_not_private_smoke_root');
  assert.equal(outputViolation(act, raw, path.join(SMOKE_SANITIZED_ROOT, 'b2e-smoke-20261104T000000Z-2')), 'smoke_output_not_private_smoke_root');
  assert.equal(outputViolation(act, raw, path.join(SMOKE_SANITIZED_ROOT, act.runId)), 'smoke_raw_not_private_smoke_root');
  // A non-empty output directory is never overwritten.
  const full = tmp(t, 'b2e-out-'); fs.writeFileSync(path.join(full, 'b2-entry-smoke-summary.json'), '{}');
  assert.throws(() => sanitizeSmoke(raw, full), /smoke_output_not_empty/);
  // The full-run sanitizer refuses smoke raw evidence, and the smoke sanitizer refuses full-run raw evidence.
  assert.throws(() => sanitize(raw, tmp(t, 'b2e-out-')), /run_keys|run_kind/);
  const { plannedTrialCount: _p, ...fullRun } = { ...RUN, kind: 'b2e-raw-run', runId: 'b2e-20261104T000000Z-1' };
  assert.ok(validateSmokeRun(fullRun).includes('run_kind'));
  assert.deepEqual(canonicalDigests(), before);
  // Wiring: the smoke branch writes run.json into the private smoke raw root and sanitizes into the private root only.
  const smoke = RUN_SH.slice(RUN_SH.indexOf('if [ "$RUN_MODE" = smoke ]; then\n  # EC-ACC-39 / EC-ACC-40'), RUN_SH.indexOf('cat > "$RAW/run.json" <<JSON\n{\n  "kind": "b2e-raw-run"'));
  assert.match(smoke, /"kind": "b2e-smoke-raw-run"/); assert.match(smoke, /node "\$HERE\/sanitize-smoke-evidence\.mjs" "\$RAW" "\$SMOKE_SANITIZED_ROOT\/\$RUN_ID"/);
  assert.match(smoke, /\n  exit 0\n/); assert.doesNotMatch(smoke, /docs\/evidence|sanitize-evidence\.mjs/);
  assert.match(RUN_SH, /if \[ "\$RUN_MODE" = smoke \]; then RAW_ROOT="\$PRIVATE\/smoke\/raw"; SMOKE_SANITIZED_ROOT="\$PRIVATE\/smoke\/sanitized"/);
  for (const p of ['.phantom-private/b2-entry/smoke/raw/x/observations.jsonl', '.phantom-private/b2-entry/smoke/sanitized/x/b2-entry-smoke-summary.json'])
    assert.equal(run('git', ['-C', ROOT, 'check-ignore', '-q', p]).status, 0, p);
  assert.equal(run('bash', ['-c', `source ${q(HOST_SH)}; b2e_smoke_private_ignored ${q(ROOT)} .phantom-private/b2-entry`]).status, 0);
});

// ---- EC-ACC-40 the smoke summary decides nothing -------------------------------------------------------------------------
test('EC-ACC-40 the smoke summary reports closed per-trial observations and stays HUMAN_REVIEW_REQUIRED', (t) => {
  const out = tmp(t, 'b2e-out-');
  const s = sanitizeSmoke(smokeRaw(t), out);
  for (const [k, v] of Object.entries({ kind: 'b2-entry-smoke-summary', evidenceClass: 'synthetic_test', trialModel: 'FRESH_VM_PER_TRIAL', plannedTrialCount: 10, observedTrialCount: 10,
    vmCleanupResult: 'ALL_DELETED', decisionState: 'HUMAN_REVIEW_REQUIRED', measuredVerification: 'DISABLED', b2ProductImplementation: 'NOT_AUTHORIZED', selectedMethod: null, resourceDefaultsAdopted: false }))
    assert.deepEqual(s[k], v, k);
  assert.equal(s.authorizedHarnessCommit, s.harnessCommit); assert.deepEqual(s.plannedTrialIds, EXPECTED_IDS);
  assert.deepEqual(Object.keys(s.trials), EXPECTED_IDS);
  assert.deepEqual(s.rootCauseStatus, { RC10: 'NOT_PROVEN', RC11: 'NOT_PROVEN' });
  assert.equal(s.trials.st_baseline_r1.resultDigestMatch, 'YES'); assert.equal(s.trials.st_positive.parseFailure, 'NONE');
  assert.equal(s.trials.fa_availability.pidfdSupported, 'YES'); assert.equal(s.trials.fa_positive.lineageReliability, 'PIDFD');
  assert.equal(s.trials.rs_memory_l512_below.validity, 'VALID_COMPLETION'); assert.equal(s.trials.rs_memory_l512_above.validity, 'VALID_LIMIT_EVENT');
  assert.deepEqual(s.trials.rs_memory_l512_above.resourceKinds, ['MEMORY']); assert.equal(s.trials.rs_memory_l512_above.terminationCause, 'RESOURCE_LIMIT');
  assert.equal(s.trials.rs_cpu_q100_r1.validity, 'VALID_COMPLETION'); assert.equal(s.trials.rs_wall_w2.controllerTimeout, 'YES');
  assert.equal(s.trials.rs_grace_g1_d0.graceOutcome, 'GRACEFUL'); assert.equal(s.trials.rs_grace_g1_d4000.graceOutcome, 'KILLED');
  // EC-ACC-49: the killed run is valid with its disk state reported as not observable (the raw VERIFY_ERROR is kept).
  assert.equal(s.trials.rs_grace_g1_d4000.validity, 'VALID_GRACE_KILLED'); assert.equal(s.trials.rs_grace_g1_d4000.diskFull, 'VERIFY_ERROR');
  assert.equal(s.trials.rs_grace_g1_d4000.diskObservation, 'POST_NOT_REACHED'); assert.equal(s.trials.rs_grace_g1_d4000.classifiedDiskState, 'NOT_OBSERVABLE_AFTER_KILL');
  assert.equal(s.trials.rs_grace_g1_d0.classifiedDiskState, 'OBSERVED');
  // EC-ACC-50: the positive child diagnostics are reported (NOT_RUN when not observed).
  for (const id of ['st_positive', 'fa_positive']) for (const k of ['childErrno', 'childSyscall', 'childDeniedTarget', 'targetWorkdirAccess']) assert.equal(s.trials[id][k], 'NOT_RUN', `${id} ${k}`);
  for (const id of EXPECTED_IDS) assert.equal(s.trials[id].vmDeleted, 'DELETED', id);
  assert.doesNotMatch(JSON.stringify(s), /"(candidate[A-Za-z]*|resources|selectedValue)":/);   // no candidate / default is derived or reported
  assert.deepEqual(fs.readdirSync(out).sort(), ['b2-entry-smoke-summary.json', 'b2-entry-smoke-summary.md']);
  assert.deepEqual(validateSmokeSummary(JSON.parse(fs.readFileSync(path.join(out, 'b2-entry-smoke-summary.json'), 'utf8'))), []);
  // Missing observations stay NOT_RUN; a VM that was not verified deleted keeps the cleanup NOT_CONFIRMED.
  const partial = sanitizeSmoke(smokeRaw(t, RUN, smokeObs().filter((l) => !l.includes('"case":"rs_grace_g1_d4000"') && !l.includes('"case":"grace_g1_d4000"'))), tmp(t, 'b2e-out-'));
  assert.equal(partial.observedTrialCount, 9); assert.equal(partial.vmCleanupResult, 'NOT_CONFIRMED');
  assert.equal(partial.trials.rs_grace_g1_d4000.graceOutcome, 'NOT_RUN'); assert.equal(partial.decisionState, 'HUMAN_REVIEW_REQUIRED');
  // An observation of a trial outside the smoke plan is refused.
  assert.throws(() => sanitizeSmoke(smokeRaw(t, RUN, [...smokeObs(), L('rs', 'BACKEND', 'vm', 'rs_cpu_q10_r1', 'vm_deleted', 'DELETED')]), tmp(t, 'b2e-out-')), /unplanned_trial/);
});
test('EC-ACC-40 negative: a summary that selects, adopts, authorizes, enables or passes is refused', () => {
  const s = buildSmokeSummary(RUN, parseObservations(smokeObs().join('\n')));
  assert.deepEqual(validateSmokeSummary(s), []);
  const bad = (mut, want) => { const x = structuredClone(s); mut(x); const v = validateSmokeSummary(x); assert.ok(v.some((e) => e.startsWith(want)), `${want}: ${v.join(',')}`); };
  bad((x) => { x.selectedMethod = 'fanotify'; }, 'selected_method');
  bad((x) => { x.resourceDefaultsAdopted = true; }, 'resource_defaults_adopted');
  bad((x) => { x.trials.rs_cpu_q100_r1.adopted = true; }, 'decision_key:adopted');
  bad((x) => { x.measuredVerification = 'ENABLED'; }, 'measured_verification');
  bad((x) => { x.b2ProductImplementation = 'AUTHORIZED'; }, 'b2_product_implementation');
  bad((x) => { x.decisionState = 'PASS'; }, 'decision_state');
  bad((x) => { x.verdict = 'SMOKE_OK'; }, 'decision_key:verdict');
  bad((x) => { x.trials.st_positive.engagementResult = 'PASS'; }, 'decision_value:engagementResult');
  bad((x) => { x.plannedTrialIds = x.plannedTrialIds.slice(0, 9); }, 'planned_trials');
  bad((x) => { x.plannedTrialCount = 94; }, 'planned_trials');
  bad((x) => { delete x.trials.rs_wall_w2; }, 'trial_set');
  bad((x) => { x.rootCauseStatus.RC10 = 'FIXED'; }, 'root_cause_status');
  bad((x) => { x.trialModel = 'SHARED_VM'; }, 'trial_model');
  // The run metadata is checked like the full run (pins, commit binding, the planned count).
  for (const [over, code] of [[{ plannedTrialCount: 94 }, 'planned_trial_count'], [{ authorizedHarnessCommit: 'b'.repeat(40) }, 'authorized_commit_mismatch'],
    [{ evidenceClass: 'ACTUAL_HOST_PROBE' }, 'evidence_class'], [{ nodeArchiveSha256: '0'.repeat(64) }, 'node_pin_mismatch'], [{ runId: 'b2e-20261104T000000Z-1' }, 'run_id']])
    assert.ok(validateSmokeRun({ ...RUN, ...over }).includes(code), code);
  assert.deepEqual(validateSmokeRun(RUN), []);
});
