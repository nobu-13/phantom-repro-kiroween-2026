// Smoke Root Cause Patch (run b2e-smoke-20261104T140905Z-32033): EC-ACC-42 grace outcome integrity, EC-ACC-43 positive
// child diagnostics, EC-ACC-44 strace parser robustness. No network, no Lima, no VM, no smoke run: the real guest
// watchdog runs in lib mode against a file-backed fake cgroup; parsers and the sanitizer run on synthetic records.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DISK_NOT_OBSERVABLE_AFTER_KILL, GRACE_OUTCOMES, classifyGrace, classifyTermination, deriveCandidates, median, runValidity } from '../lib/resource.mjs';
import { GRACE_MARKER, expectedDigest } from '../lib/workload-result.mjs';
import { buildManifest, callOutcome, extract, parseStrace } from '../lib/engagement.mjs';
import { CHILD_DENIED_TARGETS, CHILD_ERRNOS, CHILD_SYSCALLS, PARSE_FAILURES, childErrorTokens, stderrSignature } from '../lib/diagnostics.mjs';
import { ENGAGEMENT_PLAN, engagementRow, parseObservations, privacyViolations, resourceSection } from '../sanitize-evidence.mjs';
import { ART, B2E, ROOT, STATUS_OK, artifact, observerFile, run, sha, tmp, uid } from './support.mjs';
import { EXEC_GRACEFUL, EXEC_TIMEOUT, PLAN, cls, graceFacts, syntheticRuns, withGraceOutcome } from './resource-support.mjs';

const GUEST_FILE = path.join(B2E, 'guest/entry-guest.sh');
const GUEST = fs.readFileSync(GUEST_FILE, 'utf8');
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
function guestLib(t) {
  const h = tmp(t, 'b2e-h-');
  fs.mkdirSync(path.join(h, 'b1'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'tools/b1/guest/probe-guest.sh'), path.join(h, 'b1/probe-guest.sh'));
  fs.cpSync(path.join(B2E, 'lib'), path.join(h, 'lib'), { recursive: true });
  fs.cpSync(path.join(B2E, 'guest'), path.join(h, 'guest'), { recursive: true });
  return h;
}
const guestBash = (h, body) => run('bash', ['-c', `B2E_HARNESS=${q(h)} source ${q(GUEST_FILE)} lib; NODE=${q(process.execPath)}; ${body}`], { timeout: 60000 });
const STAGES = ['INNER_START', 'TMPFS_READY', 'UNIT_DIRS_READY', 'ARTIFACT_BOUND', 'CGROUP_VIEW_READY', 'CONTROLLER_STATE_COVERED', 'PRE_EXEC', 'TARGET_RETURNED', 'POST_CAPTURED'];

// ---- EC-ACC-42 grace outcome integrity --------------------------------------------------------------------------------
const G = graceFacts('GRACEFUL', 1), K = graceFacts('KILLED', 1);
test('EC-ACC-42 classifyGrace: GRACEFUL / KILLED only from complete, consistent controller-owned facts', () => {
  const yes = { timeout: 'YES', targetExitCode: 0 }, killedCtx = { timeout: 'YES', targetExitCode: 'NOT_RUN' };
  assert.equal(classifyGrace(G, yes), 'GRACEFUL');
  assert.equal(classifyGrace(K, killedCtx), 'KILLED');
  assert.equal(classifyGrace(K, { timeout: 'YES', targetExitCode: 137 }), 'KILLED');   // a post record survived the kill
  assert.equal(classifyGrace(undefined, { timeout: 'NO' }), 'NOT_TIMED_OUT');
  const unconfirmed = [
    // The first smoke run: target exit 143, no marker, the launcher ended (formerly reported GRACEFUL).
    [{ ...G, markerStatus: 'NONE' }, { timeout: 'YES', targetExitCode: 143 }, 'exit 143 without marker'],
    [G, { timeout: 'YES', targetExitCode: 143 }, 'exit 143 with marker'],
    [{ ...G, markerStatus: 'NONE' }, yes, 'exit 0 without marker'],
    [{ ...G, markerStatus: 'MISMATCH' }, yes, 'marker mismatch'],
    [{ ...G, cgroupFinal: 'POPULATED' }, yes, 'cgroup not terminated'],
    [{ ...G, cgroupFinal: 'VERIFY_ERROR' }, yes, 'cgroup unreadable'],
    [{ ...G, endMs: 2500 }, yes, 'ended after the grace deadline'],
    [{ ...G, endMs: undefined }, yes, 'no end time'],
    [{ ...G, endedInGrace: 'NO' }, yes, 'not ended in grace'],
    [{ ...G, killWrite: 'OK' }, yes, 'graceful and killed at once'],
    [{ ...G, termSentCount: 0 }, yes, 'no TERM sent'],
    [{ ...G, termMs: undefined }, yes, 'no TERM time'],
    [{ ...K, killWrite: 'FAILED' }, killedCtx, 'cgroup.kill failed'],
    [{ ...K, emptyAfterKill: 'NO' }, killedCtx, 'not empty after the kill'],
    [{ ...K, emptyAfterKill: 'NOT_RUN' }, killedCtx, 'kill result missing'],
    [{ ...K, cgroupFinal: 'POPULATED' }, killedCtx, 'final cgroup populated'],
    [{ ...K, markerStatus: 'MATCH' }, killedCtx, 'killed but the handler completed'],
    [K, { timeout: 'YES', targetExitCode: 0 }, 'killed but exit 0'],
    [{ ...K, watchdog: 'ENDED_IN_GRACE' }, killedCtx, 'watchdog phase contradicts'],
    [undefined, yes, 'no facts'],
    [G, { timeout: undefined, targetExitCode: 0 }, 'timeout unknown'],
  ];
  for (const [facts, ctx, label] of unconfirmed) assert.equal(classifyGrace(facts, ctx), 'UNCONFIRMED', label);
  assert.deepEqual([...GRACE_OUTCOMES], ['GRACEFUL', 'KILLED', 'NOT_TIMED_OUT', 'UNCONFIRMED']);
});
test('EC-ACC-42 the sanitizer never takes the launcher-based grace_outcome; the smoke-run pattern is UNCONFIRMED', () => {
  // Observations shaped like rs_grace_g1_d0 / d4000 of the first smoke run (harness 78df438): raw grace_outcome GRACEFUL,
  // target exit 143, timeout YES, no grace facts.
  const k = (cas, c) => `rs|EC03|grace|${cas}|${c}`;
  const obs = new Map();
  for (const [cas, d] of [['grace_g1_d0', 0], ['grace_g1_d4000', 4000]]) for (const [c, v] of Object.entries({ workload_role: 'TIMEOUT_EXPECTED', limit_value_count: 1, handler_delay_ms: d,
    limit_readback: 'LIMITS_VERIFIED', setup_result: 'SETUP_COMPLETE', target_started: 'YES', target_exit_code: 143, result_status: 'NOT_APPLICABLE', exit_code: 143, controller_timeout: 'YES',
    grace_outcome: 'GRACEFUL', launcher_reaped: 'YES', capture_reaped: 'YES', oom_kill_count: 0, pids_max_events_count: 0, disk_full: 'NO', stdout_total_bytes: 23, stdout_stored_bytes: 23, stderr_total_bytes: 11, stderr_stored_bytes: 11, duration_ms: 1100 })) obs.set(k(cas, c), String(v));
  const s = resourceSection(obs);
  for (const r of s.runs) { assert.equal(r.graceOutcome, 'UNCONFIRMED', r.case); assert.equal(r.validity, 'INVALID_GRACE_UNCONFIRMED', r.case); }
  for (const c of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) assert.equal(s.resources.grace[c].value, null, c);
  assert.doesNotMatch(GUEST, /grace_outcome|g=GRACEFUL|g=KILLED/);   // the guest no longer reports an outcome
});
test('EC-ACC-42 runValidity: grace needs a verified outcome; the wall timeout keeps VALID_TIMEOUT', () => {
  const base = { resource: 'grace', limit: 1, handlerDelayMs: 0, workloadRole: 'TIMEOUT_EXPECTED', classification: cls({ controllerTimeout: 'YES' }) };
  assert.equal(runValidity(withGraceOutcome(base, 'GRACEFUL')), 'VALID_GRACE_GRACEFUL');
  assert.equal(runValidity(withGraceOutcome(base, 'KILLED')), 'VALID_GRACE_KILLED');
  assert.equal(runValidity({ ...base, execution: EXEC_TIMEOUT, graceOutcome: 'UNCONFIRMED', grace: { ...K, killWrite: 'FAILED' } }), 'INVALID_GRACE_UNCONFIRMED');
  assert.equal(runValidity({ ...base, execution: EXEC_TIMEOUT }), 'INVALID_GRACE_INCONSISTENT');                                   // no facts, no outcome
  assert.equal(runValidity({ ...base, execution: EXEC_TIMEOUT, graceOutcome: 'GRACEFUL', grace: K }), 'INVALID_GRACE_INCONSISTENT');   // claimed outcome != facts
  assert.equal(runValidity({ ...base, execution: EXEC_GRACEFUL, graceOutcome: 'GRACEFUL' }), 'INVALID_GRACE_INCONSISTENT');           // outcome without facts
  const wall = { resource: 'wall', limit: 2, workloadRole: 'TIMEOUT_EXPECTED', execution: EXEC_TIMEOUT, classification: cls({ controllerTimeout: 'YES' }) };
  assert.equal(runValidity(wall), 'VALID_TIMEOUT');
  assert.equal(runValidity({ ...wall, classification: cls({}) }), 'INVALID_NO_TIMEOUT');
  // Candidates consume only verified outcomes; unverified grace runs produce nothing; the wall default is unaffected.
  const s = syntheticRuns();
  const unverified = s.runs.map((x) => (x.resource === 'grace' ? { ...x, graceOutcome: 'UNCONFIRMED', grace: { ...x.grace, cgroupFinal: 'VERIFY_ERROR' } } : x));
  const rows = deriveCandidates(PLAN, { ...s, runs: unverified });
  for (const c of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) assert.equal(rows.grace[c].value, null, c);
  assert.equal(rows.wall.candidateSafeDefault.value, deriveCandidates(PLAN, s).wall.candidateSafeDefault.value);
  assert.notEqual(rows.wall.candidateSafeDefault.value, null);
  assert.equal(deriveCandidates(PLAN, s).grace.candidateSafeDefault.value, 1);   // control: verified outcomes still count
});

// The real guest watchdog (b2e_unit_run) with a file-backed fake cgroup and a local stand-in launcher / target.
function watchdog(t, scenario) {
  const h = guestLib(t), d = tmp(t, 'b2e-wd-'), cg = path.join(d, 'cg'), runs = path.join(d, 'runs'), s = path.join(d, 's');
  // Test-only (throwaway harness copy): on a macOS host an async read of a FIFO does not end at EOF, so the copy's
  // capture.mjs reads synchronously. The real lib/capture.mjs is unchanged (it runs in the Linux guest).
  fs.writeFileSync(path.join(h, 'lib/capture.mjs'), "const fs=require('fs');const [cap,file]=process.argv.slice(2);const b=fs.readFileSync(0);fs.writeFileSync(file,b.subarray(0,Number(cap)));fs.writeFileSync(file+'.total',b.length+'\\n');\n".replace(/^/, '') );
  fs.renameSync(path.join(h, 'lib/capture.mjs'), path.join(h, 'lib/capture.cjs')); fs.writeFileSync(path.join(h, 'lib/capture.mjs'), "import './capture.cjs';\n");
  fs.mkdirSync(path.join(cg, 'x1'), { recursive: true }); fs.mkdirSync(runs); fs.mkdirSync(s);
  // verify_error: the controller cannot read the cgroup state (no closed "populated" value) up to the kill.
  const ev = path.join(cg, 'x1/cgroup.events'); fs.writeFileSync(ev, scenario === 'verify_error' ? 'populated ?\nfrozen 0\n' : 'populated 1\nfrozen 0\n');
  if (scenario === 'kill_fails' || scenario === 'hang') fs.mkdirSync(path.join(cg, 'x1/cgroup.kill')); else fs.writeFileSync(path.join(cg, 'x1/cgroup.kill'), '');
  // Controller facts the classification needs (no OOM, no pids event) in the fake cgroup.
  fs.writeFileSync(path.join(cg, 'x1/memory.events'), 'oom_kill 0\n'); fs.writeFileSync(path.join(cg, 'x1/pids.events'), 'max 0\n');
  const empty = `printf "populated 0\\nfrozen 0\\n" > "${ev}"`;   // double quotes: it is embedded in single-quoted traps
  const markerSha = sha(GRACE_MARKER);
  const target = {
    graceful: `trap 'printf "B2E_GRACEFUL\\n" > ${q(s)}/graceful; ${empty}; exit 0' TERM; echo $$ > ${q(s)}/tpid; while :; do sleep 0.05; done`,
    killed: `trap '' TERM; echo $$ > ${q(s)}/tpid; while :; do sleep 0.05; done`,
    killed_post_lost: `trap '' TERM; echo $$ > ${q(s)}/tpid; while :; do sleep 0.05; done`,
    verify_error: `trap '' TERM; echo $$ > ${q(s)}/tpid; while :; do sleep 0.05; done`,
    hang: `trap '' TERM; echo $$ > ${q(s)}/tpid; while :; do sleep 0.05; done`,   // kill fails; the launcher never returns on its own
    kill_fails: `trap '' TERM; echo $$ > ${q(s)}/tpid; while :; do sleep 0.05; done`,
    launcher_only: `trap 'exit 143' TERM; echo $$ > ${q(s)}/tpid; while :; do sleep 0.05; done`,   // ends, but the cgroup stays populated
  }[scenario];
  // The stand-in cgroup.kill: a watcher kills the target and empties the cgroup once "1" was written (not when the
  // write fails). A safety net ends the target after 6 s so that no scenario can hang.
  // hang: the safety net (15 s) lies beyond every bound and is detached from the test's stdout, so the run cannot wait for it.
  const watcher = scenario === 'hang' ? `( sleep 15; kill -9 "$(cat ${q(s)}/tpid 2>/dev/null)" 2>/dev/null ) > /dev/null 2>&1 &`
    : scenario === 'killed' || scenario === 'verify_error' || scenario === 'killed_post_lost'
    ? `( while [ ! -s ${q(path.join(cg, 'x1/cgroup.kill'))} ]; do sleep 0.05; done; : > ${q(s)}/killed; kill -9 "$(cat ${q(s)}/tpid)" 2>/dev/null; ${empty} ) &`
    : `( sleep 6; kill -9 "$(cat ${q(s)}/tpid 2>/dev/null)" 2>/dev/null ) &`;
  const body = `CG=${q(cg)}; RUNS=${q(runs)}; TARGET_UID=x;
    now_ns() { "$NODE" -e 'process.stdout.write(String(process.hrtime.bigint()))'; }
    b2e_term_targets() { kill -TERM "$(cat ${q(s)}/tpid)" 2>/dev/null && echo 1 || echo 0; }
    # killed_post_lost (EC-ACC-49): as in the guest, cgroup.kill also ends the root inner script, so the post record
    # stops at PRE_EXEC (no TARGET_RETURNED, no df line, no rc line).
    b2e_launch() { ${scenario === 'killed_post_lost' ? `{ for st in ${STAGES.slice(0, 7).join(' ')}; do echo "stage $st"; done; } > "$5"; bash -c "$4"; local rc=$?; [ -f ${q(s)}/killed ] && return 137;` : 'bash -c "$4"; local rc=$?;'} { for st in ${STAGES.slice(0, 8).join(' ')}; do echo "stage $st"; done
      if [ -f ${q(s)}/graceful ]; then echo "graceful $("$NODE" -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' ${q(s)}/graceful)"; else echo "graceful NONE"; fi
      echo "df /tmp 65536 0 65536"; echo "rc $rc"; echo "stage POST_CAPTURED"; } > "$5"; return $rc; }
    ${watcher}
    ${scenario === 'hang' ? 'B2E_LAUNCHER_REAP_SECONDS=1; B2E_CAPTURE_REAP_SECONDS=1;' : ''}
    b2e_unit_run x1 1 1 65536 64 none ${q(target)}
    for c in workload_role:TIMEOUT_EXPECTED limit_readback:LIMITS_VERIFIED; do eobs EC03 grace grace_g1_d0 "\${c%%:*}" "\${c#*:}"; done
    b2e_exec_obs EC03 grace grace_g1_d0 x1 NOT_APPLICABLE
    eobs EC03 grace grace_g1_d0 target_execution "$B2E_TARGET_EXECUTION"
    resource_obs grace grace_g1_d0 x1 1 0 ${markerSha}`;
  const t0 = Date.now();
  const r = guestBash(h, body);
  const elapsedMs = Date.now() - t0;
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => l.replace(/^\{/, '{"scope":"rs",'));
  const facts = Object.fromEntries(fs.readFileSync(path.join(runs, 'x1/grace.ev'), 'utf8').trim().split('\n').map((l) => l.split(' ')));
  const sec = resourceSection(parseObservations(lines.join('\n')));
  return { facts, run: sec.runs[0], lines, elapsedMs, unreaped: fs.existsSync(path.join(runs, 'x1/unreaped')) };
}
test('EC-ACC-42 watchdog: TERM, handler exit 0, marker MATCH and an empty cgroup within grace -> GRACEFUL', (t) => {
  const { facts, run: r } = watchdog(t, 'graceful');
  assert.equal(facts.watchdog, 'ENDED_IN_GRACE'); assert.equal(facts.ended_in_grace, 'YES'); assert.equal(facts.kill_write, 'NOT_RUN');
  assert.equal(facts.term_sent, '1'); assert.equal(facts.cgroup_final, 'EMPTY');
  assert.equal(r.grace.markerStatus, 'MATCH'); assert.equal(r.execution.targetExitCode, 0);
  assert.equal(r.graceOutcome, 'GRACEFUL'); assert.equal(r.validity, 'VALID_GRACE_GRACEFUL');
});
test('EC-ACC-42 watchdog: deadline exceeded, cgroup.kill written, cgroup empty afterwards -> KILLED', (t) => {
  const { facts, run: r } = watchdog(t, 'killed');
  assert.equal(facts.watchdog, 'KILL_ATTEMPTED'); assert.equal(facts.ended_in_grace, 'NO'); assert.equal(facts.kill_write, 'OK');
  assert.equal(facts.empty_after_kill, 'YES'); assert.equal(facts.cgroup_final, 'EMPTY');
  assert.equal(r.grace.markerStatus, 'NONE');   // the post record survived the kill here: allowed
  assert.equal(r.graceOutcome, 'KILLED'); assert.equal(r.validity, 'VALID_GRACE_KILLED');
});
test('EC-ACC-42 watchdog: a failed cgroup.kill or a launcher exit with a populated cgroup is UNCONFIRMED', (t) => {
  const f = watchdog(t, 'kill_fails');
  assert.equal(f.facts.kill_write, 'FAILED'); assert.equal(f.facts.empty_after_kill, 'NO');
  assert.equal(f.run.graceOutcome, 'UNCONFIRMED'); assert.equal(f.run.validity, 'INVALID_GRACE_UNCONFIRMED');
  // The first smoke run's pattern: the launcher ended (exit 143, no marker) but the unit cgroup was not empty.
  const l = watchdog(t, 'launcher_only');
  assert.notEqual(l.facts.ended_in_grace, 'YES'); assert.equal(l.facts.cgroup_final, 'POPULATED');
  assert.equal(l.run.graceOutcome, 'UNCONFIRMED'); assert.notEqual(l.run.validity, 'VALID_GRACE_GRACEFUL');
});
test('EC-ACC-42 the target command is exec-ed (no target-uid shell wrapper); the isolation boundary is unchanged', () => {
  assert.match(GUEST, /^F\(\) \{ printf 'exec node %s\/engagement-fixture\.mjs %s' "\$FIX" "\$\*"; \}$/m);
  assert.match(GUEST, /script="exec node \$FIX\/engagement-fixture\.mjs \$rest"/);
  assert.match(GUEST, /script="exec node \$FIX\/resource-workload\.mjs \$kind \$rest"/);
  assert.doesNotMatch(GUEST, /script="node \$FIX/);
  // The inner unit boundary (setpriv, no-new-privs, env -i, fd 9 closed for the target) is the same line as before.
  assert.ok(GUEST.includes('setpriv --reuid=@TU@ --regid=@TU@ --clear-groups --no-new-privs env -i PATH=/opt/b2e/node/bin:/usr/bin:/bin HOME=/run/b1u/home TMPDIR=/tmp LANG=C.UTF-8 TZ=UTC /bin/sh -c "$0" 9>&-'));
  assert.equal(expectedDigest('grace_marker', []), sha(GRACE_MARKER));
  assert.ok(fs.readFileSync(path.join(B2E, 'guest/fixtures/resource-workload.mjs'), 'utf8').includes("'B2E_GRACEFUL\\n'"));
  // The watchdog decides from the unit cgroup, not from the launcher pid, after TERM.
  const wd = GUEST.slice(GUEST.indexOf('b2e_unit_run() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('b2e_unit_run() {')));
  assert.match(wd, /while \[ "\$\(b2e_cg_state "\$id"\)" != EMPTY \] && \[ "\$\(now_ns\)" -lt "\$gd" \]/);
  assert.match(wd, /if echo 1 > "\$CG\/\$id\/cgroup\.kill" 2>\/dev\/null; then kw=OK; else kw=FAILED; fi/);
});

// ---- EC-ACC-43 positive child diagnostics --------------------------------------------------------------------------------
function childObs(t, postLines) {
  const h = guestLib(t), runs = tmp(t, 'b2e-runs-');
  fs.mkdirSync(path.join(runs, 'x1')); fs.writeFileSync(path.join(runs, 'x1/post'), `${postLines.join('\n')}\n`);
  const r = guestBash(h, `RUNS=${q(runs)}; b2e_child_obs EC02 strace positive x1`);
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(r.stdout.trim().split('\n').map((l) => { const o = JSON.parse(l); return [o.check, o.observed]; }));
}
const b64 = (s) => Buffer.from(s).toString('base64');
test('EC-ACC-43 the child outcome is a closed token: exit 0 / nonzero / signal / spawn error / missing / malformed', (t) => {
  const cases = [
    [['child_status 0', 'child_signal NONE', 'child_error NONE', 'child_stderr_b64 '], 'CHILD_EXIT_0', 'EMPTY'],
    [['child_status 1', 'child_signal NONE', 'child_error NONE', `child_stderr_b64 ${b64("Error: Cannot find module '/x/y.js'\n  code: 'MODULE_NOT_FOUND'\n")}`], 'CHILD_EXIT_NONZERO', 'MODULE_NOT_FOUND'],
    [['child_status NONE', 'child_signal SIGKILL', 'child_error NONE', 'child_stderr_b64 '], 'CHILD_SIGNALLED', 'EMPTY'],
    [['child_status NONE', 'child_signal NONE', 'child_error EACCES', `child_stderr_b64 ${b64('spawn EACCES\n')}`], 'CHILD_SPAWN_ERROR', 'PERMISSION_DENIED'],
    [['result NONE', 'rc 1'], 'CHILD_RESULT_MISSING', 'NOT_RUN'],
    [['child_status abc', 'child_signal NONE', 'child_error NONE'], 'CHILD_DIAG_MALFORMED', 'NOT_RUN'],
    [['child_status 0', 'child_signal kill', 'child_error NONE'], 'CHILD_DIAG_MALFORMED', 'NOT_RUN'],
    [['child_status 0', 'child_signal NONE', 'child_error /etc/passwd'], 'CHILD_DIAG_MALFORMED', 'NOT_RUN'],
  ];
  for (const [post, want, sig] of cases) {
    const o = childObs(t, post);
    assert.equal(o.child_result, want, post.join('|')); assert.equal(o.child_stderr_signature, sig, post.join('|'));
    assert.match(o.child_stderr_digest, /^([0-9A-F]{64}|NOT_RUN)$/);
    for (const v of Object.values(o)) assert.match(v, /^([A-Z0-9_]{1,64}|\d{1,3})$/);
  }
  const bad = childObs(t, ['child_status 1', 'child_signal NONE', 'child_error NONE', 'child_stderr_b64 not*base64!']);
  assert.equal(bad.child_stderr_signature, 'VERIFY_ERROR'); assert.equal(bad.child_stderr_digest, 'VERIFY_ERROR');
  // Secret-, path- and IP-like child stderr never leaves the classifier.
  const leak = childObs(t, ['child_status 1', 'child_signal NONE', 'child_error NONE', `child_stderr_b64 ${b64('TypeError at /Users/someone/x 192.168.1.20 AKIAABCDEFGHIJKLMNOP\n')}`]);
  assert.deepEqual(privacyViolations(JSON.stringify(leak)), []); assert.equal(leak.child_stderr_signature, 'JS_EXCEPTION');
});
test('EC-ACC-43 the positive fixture writes closed child diagnostics; a failed child writes no completion marker', (t) => {
  const FIX = path.join(B2E, 'guest/fixtures/engagement-fixture.mjs');
  const a = artifact(t), out = tmp(t, 'b2e-out-');
  const ok = run(process.execPath, [FIX, 'positive', path.join(a, 'pkg/lib/index.js')], { env: { B2E_OUT: out } });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(fs.readFileSync(path.join(out, 'child.diag'), 'utf8'), 'status 0\nsignal NONE\nerror NONE\n');
  assert.equal(sha(fs.readFileSync(path.join(out, 'result'))), expectedDigest('positive', [path.join(a, 'pkg/lib/index.js')]));
  const o2 = tmp(t, 'b2e-out-');
  const bad = run(process.execPath, [FIX, 'positive', path.join(a, 'missing.js')], { env: { B2E_OUT: o2 } });
  assert.equal(bad.status, 1);
  assert.equal(fs.readFileSync(path.join(o2, 'child.diag'), 'utf8'), 'status 1\nsignal NONE\nerror NONE\n');
  assert.ok(fs.statSync(path.join(o2, 'child.stderr')).size > 0); assert.equal(fs.existsSync(path.join(o2, 'result')), false);
  // The inner script copies the diagnostics after the target returned (root side), bounded; the guest classifies them.
  assert.match(GUEST, /if \[ -f \/run\/b1u\/out\/child\.diag \]; then head -c 256 \/run\/b1u\/out\/child\.diag/);
  assert.match(GUEST, /child_stderr_b64 \$\(head -c 4096 \/run\/b1u\/out\/child\.stderr \| base64/);
  assert.ok(GUEST.indexOf('echo "stage TARGET_RETURNED" >&9') < GUEST.indexOf('/run/b1u/out/child.diag'));
  assert.match(GUEST, /\[ "\$fx" = positive \] && b2e_child_obs EC02 "\$m" "\$cas" "\$B2E_ID"/);
});
test('EC-ACC-43 child success is required separately from the completion digest; the diagnostic never makes ENGAGED_TRUE', () => {
  const obs = (child, result = 'ENGAGED_TRUE', te = 'COMPLETED') => {
    const m = new Map(); const set = (cas, c, v) => m.set(['st', 'EC02', 'strace', cas, c].join('|'), v);
    set('availability', 'available', 'YES'); set('path_shadow', 'userns', 'DENIED'); set('path_shadow', 'result', 'NOT_RUN'); set('path_shadow', 'target_execution', 'NOT_RUN');
    for (const f of Object.keys(ENGAGEMENT_PLAN.fixtures).filter((f) => f !== 'path_shadow')) { set(f, 'result', f === 'positive' ? result : 'ENGAGED_FALSE'); set(f, 'target_execution', f === 'positive' ? te : 'COMPLETED'); }
    set('unrelated_process', 'unrelated_reader_execution', 'COMPLETED');
    if (child !== undefined) set('positive', 'child_result', child);
    return engagementRow(m, 'strace');
  };
  assert.equal(obs('CHILD_EXIT_0').fixtures.positive, 'ENGAGED_TRUE');
  for (const child of ['CHILD_EXIT_NONZERO', 'CHILD_SIGNALLED', 'CHILD_SPAWN_ERROR', 'CHILD_RESULT_MISSING', 'CHILD_DIAG_MALFORMED', undefined]) {
    const r = obs(child);
    assert.equal(r.fixtures.positive, 'EXTRACTOR_FAILED', String(child)); assert.ok(r.reasons.includes('positive_child_not_completed'), String(child));
    assert.equal(r.fixtureDiagnostics.positive.childResult, child ?? 'NOT_RUN');
  }
  // A good child result cannot rescue a failed extraction or a target without its completion digest.
  assert.equal(obs('CHILD_EXIT_0', 'EXTRACTOR_FAILED').fixtures.positive, 'EXTRACTOR_FAILED');
  assert.equal(obs('CHILD_EXIT_0', 'ENGAGED_TRUE', 'RESULT_NOT_CONFIRMED').fixtures.positive, 'EXTRACTOR_FAILED');
});

// ---- EC-ACC-44 strace parser robustness -----------------------------------------------------------------------------------
const A = ART;
const aligned = [
  '100 execve("/opt/b2e/node/bin/node", ["node", "/opt/b2e/harness/guest/fixtures/e"...], 0xffffd8a8 /* 6 vars */) = 0',
  '101 execve("/opt/b2e/node/bin/node", ["/opt/b2e/node/bin/node", "-e", "process.stdout.write(String(requ"...], 0xffffd8a8 /* 6 vars */) = 0',
  `101 openat(AT_FDCWD</run/b1u/work>, "${A}", O_RDONLY|O_CLOEXEC <unfinished ...>`,
  '100 openat(AT_FDCWD</run/b1u/work>, "/proc/self/maps", O_RDONLY) = 4</proc/100/maps>',
  `101 <... openat resumed>)               = 5<${A}>`,
  '101 open("/x", O_RDONLY)                = -1 ENOENT (No such file or directory)',
  '101 +++ exited with 0 +++',
  '100 +++ exited with 0 +++',
].join('\n') + '\n';
test('EC-ACC-44 column-aligned strace records (resumed and short calls) parse; the positive is ENGAGED_TRUE', (t) => {
  const p = parseStrace(aligned);
  assert.equal(p.parsed, true, JSON.stringify(p)); assert.equal(p.complete, true);
  assert.equal(p.calls.find((c) => c.name === 'openat' && c.pid === '101').result, `5<${A}>`);
  const r = extract({ method: 'strace', observerFile: observerFile(t, aligned), manifest: buildManifest(artifact(t)), status: STATUS_OK, ownerUid: uid() });
  assert.equal(r.result, 'ENGAGED_TRUE'); assert.equal(r.parse_failure, 'NONE');
  // Result shapes are distinguished: success, error, unfinished.
  assert.equal(callOutcome('5</x>'), 'SUCCESS'); assert.equal(callOutcome('0'), 'SUCCESS');
  assert.equal(callOutcome('-1 EACCES (Permission denied)'), 'ERROR'); assert.equal(callOutcome('?'), 'UNFINISHED');
});
test('EC-ACC-44 an unfinished, failed or malformed artifact access is never ENGAGED_TRUE', (t) => {
  const m = buildManifest(artifact(t));
  const ex = (text) => extract({ method: 'strace', observerFile: observerFile(t, text), manifest: m, status: STATUS_OK, ownerUid: uid() });
  const head = `101 openat(AT_FDCWD</run/b1u/work>, "${A}", O_RDONLY <unfinished ...>`;
  const tail = '101 +++ exited with 0 +++\n100 +++ exited with 0 +++\n';
  const root = '100 execve("/x", ["x"], 0x1 /* 6 vars */) = 0';
  // The artifact open did not return ("= ?") or failed: no access.
  assert.equal(ex(`${root}\n${head}\n101 <... openat resumed>)          = ?\n${tail}`).result, 'ENGAGED_FALSE');
  assert.equal(ex(`${root}\n${head}\n101 <... openat resumed>)          = -1 EACCES (Permission denied)\n${tail}`).result, 'ENGAGED_FALSE');
  // Malformed: a resumed record without a result, an unknown result shape, a resumed record of another call.
  for (const [line, reason] of [['101 <... openat resumed>)', 'MALFORMED_CALL'], ['101 <... openat resumed>)          = banana', 'MALFORMED_CALL'],
    ['101 <... read resumed>)          = 5', 'RESUMED_WITHOUT_UNFINISHED']]) {
    const r = ex(`${root}\n${head}\n${line}\n${tail}`);
    assert.equal(r.result, 'EXTRACTOR_FAILED', line); assert.equal(r.parse_failure, reason, line);
  }
  assert.equal(ex(`${root}\n101 <... openat resumed>)          = 5<${A}>\n${tail}`).parse_failure, 'RESUMED_WITHOUT_UNFINISHED');
  // The unfinished / resumed pairing is per pid: a resume on another pid does not complete it.
  assert.equal(ex(`${root}\n${head}\n102 <... openat resumed>)          = 5<${A}>\n${tail}`).parse_failure, 'RESUMED_WITHOUT_UNFINISHED');
  // RC-10 stays NOT_PROVEN: this fixes the parser for aligned output; the actual trace of the run was not retained.
  assert.match(fs.readFileSync(path.join(B2E, 'lib/engagement.mjs'), 'utf8'), /RC-10[^\n]*NOT_PROVEN/);
});
test('EC-ACC-42..44 Evidence immutability: the first Actual Evidence and the smoke Evidence are unchanged', () => {
  const s = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex');
  // The first Actual Evidence is immutable in its history directory. (The top-level summary rolls forward to the
  // latest Human-accepted run — 94-VM Full Probe b2e-20261105T025842Z-84267 — and is preserved byte-identically in its
  // own history copy by EC-ACC-12; the first run's history copy must never change.)
  const first = 'docs/evidence/b2-entry/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70';
  assert.equal(s(`${first}/b2-entry-summary.json`), 'fe9b23a09ee31287fbbd82ecb884a63f61667039f3758128cbcb5a233ed7624c');
  assert.equal(s(`${first}/b2-entry-summary.md`), '6c479cdbc758567c0cf829f1af121f84c262df66b619a8c0e0f42ecdee0f14f2');
  const smoke = path.join(ROOT, '.phantom-private/b2-entry/smoke/sanitized/b2e-smoke-20261104T140905Z-32033/b2-entry-smoke-summary.json');
  if (fs.existsSync(smoke)) {   // private (local only)
    const j = JSON.parse(fs.readFileSync(smoke, 'utf8'));
    assert.equal(j.trials.rs_grace_g1_d4000.graceOutcome, 'GRACEFUL');   // the stored smoke summary is kept as it was written
    assert.equal(j.decisionState, 'HUMAN_REVIEW_REQUIRED');
  }
});

// ---- EC-ACC-45..47 Independent Audit follow-up (harness 4f2a990, REWORK_REQUIRED) ---------------------------------------
// EC-ACC-45: an unknown pre-kill state is never KILLED. EC-ACC-46: every wait after a failed kill is bounded and an
// unreaped run is never success. EC-ACC-47: an unresolved unfinished strace record makes the trace EXTRACTOR_FAILED.
test('EC-ACC-45 classifyGrace: KILLED needs the controller-owned pre-kill state POPULATED; anything else is UNCONFIRMED', () => {
  const ctx = { timeout: 'YES', targetExitCode: 'NOT_RUN' };
  assert.equal(classifyGrace(K, ctx), 'KILLED');   // control
  for (const prek of ['VERIFY_ERROR', 'EMPTY', 'NOT_RUN', 'MISSING', undefined, 'populated'])
    assert.equal(classifyGrace({ ...K, preKillState: prek }, ctx), 'UNCONFIRMED', String(prek));
  // Audit case 1: pre-kill VERIFY_ERROR + kill write OK + final EMPTY.
  assert.equal(classifyGrace({ ...K, preKillState: 'VERIFY_ERROR', killWrite: 'OK', emptyAfterKill: 'YES', cgroupFinal: 'EMPTY' }, ctx), 'UNCONFIRMED');
  // GRACEFUL had no kill: a recorded pre-kill state contradicts it.
  assert.equal(classifyGrace(G, { timeout: 'YES', targetExitCode: 0 }), 'GRACEFUL');
  for (const prek of ['POPULATED', 'VERIFY_ERROR', 'EMPTY', 'MISSING', undefined])
    assert.equal(classifyGrace({ ...G, preKillState: prek }, { timeout: 'YES', targetExitCode: 0 }), 'UNCONFIRMED', String(prek));
  // The guest records the state right before the kill write, and only POPULATED is accepted.
  const wd = GUEST.slice(GUEST.indexOf('b2e_unit_run() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('b2e_unit_run() {')));
  assert.ok(wd.indexOf('prek="$(b2e_cg_state "$id")"') > 0 && wd.indexOf('prek="$(b2e_cg_state "$id")"') < wd.indexOf('echo 1 > "$CG/$id/cgroup.kill"'));
  assert.match(GUEST, /grace_pre_kill_state "\$\(closed_choice "\$\(grace_field "\$id" pre_kill_state\)" NOT_RUN POPULATED EMPTY VERIFY_ERROR\)"/);
});
test('EC-ACC-45 watchdog: pre-kill VERIFY_ERROR, kill write OK and a final EMPTY cgroup is UNCONFIRMED (cleanup kill only)', (t) => {
  const { facts, run: r } = watchdog(t, 'verify_error');
  assert.equal(facts.watchdog, 'KILL_ATTEMPTED'); assert.equal(facts.pre_kill_state, 'VERIFY_ERROR');
  assert.equal(facts.kill_write, 'OK'); assert.equal(facts.empty_after_kill, 'YES'); assert.equal(facts.cgroup_final, 'EMPTY');   // the cleanup kill still ran
  assert.equal(r.grace.preKillState, 'VERIFY_ERROR');
  assert.equal(r.graceOutcome, 'UNCONFIRMED'); assert.equal(r.validity, 'INVALID_GRACE_UNCONFIRMED');
  // Control: the same run with a POPULATED pre-kill state is KILLED; GRACEFUL records no pre-kill state.
  const k = watchdog(t, 'killed');
  assert.equal(k.facts.pre_kill_state, 'POPULATED'); assert.equal(k.run.graceOutcome, 'KILLED');
  assert.equal(k.facts.launcher_reaped, 'YES'); assert.equal(k.facts.capture_reaped, 'YES'); assert.equal(k.unreaped, false);
  const g = watchdog(t, 'graceful');
  assert.equal(g.facts.pre_kill_state, 'NOT_RUN'); assert.equal(g.run.graceOutcome, 'GRACEFUL'); assert.equal(g.run.validity, 'VALID_GRACE_GRACEFUL');
  assert.equal(g.run.execution.launcherReaped, 'YES'); assert.equal(g.run.execution.captureReaped, 'YES'); assert.equal(g.unreaped, false);
});
test('EC-ACC-46 watchdog: a failed kill with a launcher that never returns ends within the bound, not as success', (t) => {
  const r = watchdog(t, 'hang');
  // wall 1 s + grace 1 s + kill reap 2 s + launcher 1 s + forced 2 s + 2 x capture (1 s + forced 2 s), plus process start.
  assert.ok(r.elapsedMs < 14000, `elapsed ${r.elapsedMs} ms`);
  assert.equal(r.facts.kill_write, 'FAILED'); assert.equal(r.facts.empty_after_kill, 'NO');
  assert.equal(r.facts.launcher_reaped, 'FORCED'); assert.equal(r.facts.capture_reaped, 'NO');   // our own launcher job was SIGKILLed   // the target still holds the capture FIFOs
  assert.equal(r.unreaped, true);   // the guest mode then exits 75 (host: PROBE_ERROR), and the VM deletion is the cleanup
  assert.equal(r.run.execution.targetExecution, 'NOT_REAPED');
  assert.equal(r.run.graceOutcome, 'UNCONFIRMED'); assert.ok(!['VALID_GRACE_GRACEFUL', 'VALID_GRACE_KILLED'].includes(r.run.validity), r.run.validity);
  // The SIGKILLed launcher wrote no post record, so the run fails closed already at target_started.
  assert.ok(['INVALID_TARGET_NOT_STARTED', 'INVALID_NOT_REAPED'].includes(r.run.validity), r.run.validity);
});
test('EC-ACC-46 audit case 3: only the launcher ends while the cgroup stays POPULATED -> no success', (t) => {
  const l = watchdog(t, 'launcher_only');
  assert.equal(l.facts.pre_kill_state, 'POPULATED'); assert.equal(l.facts.empty_after_kill, 'NO'); assert.equal(l.facts.cgroup_final, 'POPULATED');
  assert.equal(l.run.graceOutcome, 'UNCONFIRMED'); assert.ok(!['VALID_GRACE_GRACEFUL', 'VALID_GRACE_KILLED'].includes(l.run.validity), l.run.validity);
});
test('EC-ACC-46 reap facts: FORCED / NO / missing reaps are never valid; the guest bounds every wait and exits 75', (t) => {
  const base = { resource: 'grace', limit: 1, handlerDelayMs: 0, workloadRole: 'TIMEOUT_EXPECTED', classification: cls({ controllerTimeout: 'YES' }) };
  for (const outcome of ['GRACEFUL', 'KILLED']) {
    const ok = withGraceOutcome(base, outcome);
    for (const [k, v] of [['launcherReaped', 'FORCED'], ['launcherReaped', 'NO'], ['captureReaped', 'NO'], ['launcherReaped', undefined]]) {
      assert.equal(classifyGrace({ ...ok.grace, [k]: v }, { timeout: 'YES', targetExitCode: ok.execution.targetExitCode }), 'UNCONFIRMED', `${outcome} ${k}=${v}`);
      assert.equal(runValidity({ ...ok, execution: { ...ok.execution, [k]: v } }), 'INVALID_NOT_REAPED', `${outcome} ${k}=${v}`);
    }
  }
  const cpu = { resource: 'cpu', limit: 100, workloadRole: 'NORMAL', execution: { ...EXEC_GRACEFUL, resultStatus: 'MATCH', captureReaped: 'NO' }, classification: cls({}) };
  assert.equal(runValidity(cpu), 'INVALID_NOT_REAPED');
  // No unbounded wait remains in the unit run: the launcher and the capture readers are waited on only after the
  // bounded check, and only our own background children are signalled.
  const wd = GUEST.slice(GUEST.indexOf('b2e_unit_run() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('b2e_unit_run() {')));
  assert.doesNotMatch(wd, /^\s*wait "\$pid"; rc=\$\?$/m); assert.doesNotMatch(wd, /wait "\$c1" "\$c2"/);
  assert.match(wd, /if b2e_wait_bounded "\$pid" "\$B2E_LAUNCHER_REAP_SECONDS"; then wait "\$pid"; rc=\$\?; lr=YES/);
  assert.match(wd, /kill -KILL "\$pid"/); assert.match(wd, /kill -KILL "\$p"/);
  assert.deepEqual([...wd.matchAll(/kill -(?:KILL|9|TERM) ([^ ]+)/g)].map((m) => m[1]).sort(), ['"$p"', '"$pid"']);
  assert.match(GUEST, /if \[ -f "\$RUNS\/\$id\/unreaped" \]; then B2E_EV_EXECUTION=NOT_REAPED/);
  // The dispatch tail: an unreaped run in this VM makes the mode exit 75; otherwise the mode's own status is kept.
  const tail = GUEST.slice(GUEST.indexOf('B2E_MODE_RC=$?'));
  const runs = tmp(t, 'b2e-runs-'); fs.mkdirSync(path.join(runs, 'x1')); fs.mkdirSync(path.join(runs, 'x2'));
  const sim = (mode, rc) => run('bash', ['-c', `RUNS=${q(runs)}; MODE=${mode}; (exit ${rc}); ${tail}`]).status;
  assert.equal(sim('resource', 0), 0); assert.equal(sim('resource', 3), 3);
  fs.writeFileSync(path.join(runs, 'x2/unreaped'), '');
  assert.equal(sim('resource', 0), 75); assert.equal(sim('availability', 3), 75);
  // Host: a non-zero guest mode is PROBE_ERROR, and every trial VM is deleted and verified before the next trial.
  const RUN_SH = fs.readFileSync(path.join(B2E, 'run-entry-probes.sh'), 'utf8');
  assert.match(RUN_SH, /\|\| hobs "\$sc" BACKEND guest "\$mode" exit PROBE_ERROR/);
  assert.match(RUN_SH, /b2e_run_trials "\$TRIAL_FILE" "\$LIMACTL" "\$LEDGER" "\$RAW\/vm-delete\.log" "\$LIMA_HOME"/);
});
test('EC-ACC-47 strace: an unresolved unfinished record is EXTRACTOR_FAILED even when the root exit record exists', (t) => {
  const m = buildManifest(artifact(t));
  const ex = (text) => extract({ method: 'strace', observerFile: observerFile(t, text), manifest: m, status: STATUS_OK, ownerUid: uid() });
  const root = '100 execve("/x", ["x"], 0x1 /* 6 vars */) = 0';
  const unf = `101 openat(AT_FDCWD</run/b1u/work>, "${A}", O_RDONLY <unfinished ...>`;
  const cases = [
    // Audit case 4: the root (and even the child) exited, but the child's call was never resumed.
    [`${root}\n${unf}\n101 +++ exited with 0 +++\n100 +++ exited with 0 +++\n`, 2],
    [`${root}\n${unf}\n100 +++ exited with 0 +++\n`, 2],
    // A second unfinished record for the same pid before any resume leaves the first one unresolved.
    [`${root}\n${unf}\n101 open("/y", O_RDONLY <unfinished ...>\n101 <... open resumed>) = 3</y>\n101 +++ exited with 0 +++\n100 +++ exited with 0 +++\n`, 2],
    // The root's own unresolved call.
    [`${root}\n100 openat(AT_FDCWD, "/z", O_RDONLY <unfinished ...>\n100 +++ exited with 0 +++\n`, 2],
  ];
  for (const [text, line] of cases) {
    const p = parseStrace(text);
    assert.equal(p.parsed, false); assert.equal(p.reason, 'unresolved_unfinished'); assert.equal(p.kind, 'UNFINISHED_RECORD'); assert.equal(p.line, line);
    const r = ex(text);
    assert.equal(r.result, 'EXTRACTOR_FAILED'); assert.equal(r.parse_failure, 'UNRESOLVED_UNFINISHED'); assert.equal(r.parse_failure_kind, 'UNFINISHED_RECORD');
    assert.equal(r.parse_failure_line_count, String(line));
    // Closed tokens only: no trace text, path or pid leaves the extractor.
    const out = JSON.stringify(r);
    assert.ok(!out.includes(A) && !out.includes('openat') && !out.includes('/run/b1u'), out); assert.deepEqual(privacyViolations(out), []);
  }
  assert.ok(PARSE_FAILURES.includes('UNRESOLVED_UNFINISHED'));
  // A root exit record alone is not a complete trace: every traced process needs its exit record.
  const noChildExit = `${root}\n101 open("/y", O_RDONLY) = -1 ENOENT (No such file or directory)\n100 +++ exited with 0 +++\n`;
  const p = parseStrace(noChildExit);
  assert.equal(p.parsed, true); assert.equal(p.complete, false);
  assert.equal(ex(noChildExit).result, 'EXTRACTOR_FAILED');
  assert.equal(ex(`${root}\n101 open("/y", O_RDONLY) = -1 ENOENT (No such file or directory)\n101 +++ exited with 0 +++\n100 +++ exited with 0 +++\n`).result, 'ENGAGED_FALSE');   // control
  // Positive control: the aligned trace with resolved unfinished / resumed records is still ENGAGED_TRUE.
  assert.equal(parseStrace(aligned).complete, true);
  assert.equal(ex(aligned).result, 'ENGAGED_TRUE');
});

// ---- EC-ACC-49 / EC-ACC-50 Second Smoke RCA closure (run b2e-smoke-20261105T003209Z-55100, harness 3707c75) ----------------
// EC-ACC-49: a verified grace KILLED whose post record stopped at PRE_EXEC (cgroup.kill also ended the inner script) keeps
// disk_full VERIFY_ERROR as observed; only the dedicated path classifies it as NOT_OBSERVABLE_AFTER_KILL.
// EC-ACC-50: closed child error diagnostics of the positive fixture (the root cause of its failure stays NOT_PROVEN).
const KILLED_POST_LOST = Object.freeze({ workload_role: 'TIMEOUT_EXPECTED', limit_value_count: 1, handler_delay_ms: 4000, limit_readback: 'LIMITS_VERIFIED',
  setup_stage: 'PRE_EXEC', setup_result: 'TARGET_NOT_RETURNED', target_started: 'YES', target_exit_code: 'NOT_RUN', result_status: 'NOT_RUN', target_execution: 'SETUP_FAILED',
  exit_code: 137, controller_timeout: 'YES', grace_watchdog: 'KILL_ATTEMPTED', grace_term_sent_count: 1, grace_term_ms: 1000, grace_deadline_ms: 1000, grace_end_ms: 'NOT_RUN',
  grace_ended_in_grace: 'NO', grace_pre_kill_state: 'POPULATED', grace_kill_write: 'OK', grace_cgroup_empty_after_kill: 'YES', grace_cgroup_final: 'EMPTY',
  launcher_reaped: 'YES', capture_reaped: 'YES', grace_marker_status: 'NOT_RUN', oom_kill_count: 0, pids_max_events_count: 0, disk_full: 'VERIFY_ERROR',
  disk_observation: 'POST_NOT_REACHED', stdout_total_bytes: 5, stdout_stored_bytes: 5, stderr_total_bytes: 0, stderr_stored_bytes: 0, duration_ms: 2300 });
const rsRun = (facts, res = 'grace', cas = 'grace_g1_d4000') => {
  const m = new Map();
  for (const [c, v] of Object.entries(facts)) if (v !== undefined) m.set(`rs|EC03|${res}|${cas}|${c}`, String(v));
  return resourceSection(m).runs[0];
};
test('EC-ACC-49 a verified KILLED with the post record stopped at PRE_EXEC is VALID_GRACE_KILLED; disk stays unobserved', () => {
  const r = rsRun(KILLED_POST_LOST);
  assert.equal(r.graceOutcome, 'KILLED'); assert.equal(r.validity, 'VALID_GRACE_KILLED');
  assert.equal(r.classification.terminationCause, 'TIMEOUT'); assert.deepEqual(r.classification.observedCauses, ['TIMEOUT']);
  assert.deepEqual(r.classification.resourceKinds, []); assert.equal(r.classification.verifyError, undefined);
  assert.equal(r.classification.diskObservation, DISK_NOT_OBSERVABLE_AFTER_KILL);
  // The raw fact is kept as observed: VERIFY_ERROR is never turned into NO, and no disk limit claim is made.
  assert.deepEqual(r.diskFacts, { diskFull: 'VERIFY_ERROR', observation: 'POST_NOT_REACHED' });
  assert.ok(!r.classification.resourceKinds.includes('disk'));
  // The same run without the dedicated path is RUNNER_FAILURE (the general classification is unchanged).
  assert.equal(classifyTermination({ controllerTimeout: 'YES', oomKillCount: 0, pidsMaxEvents: 0, diskFull: 'VERIFY_ERROR', stdoutTruncated: 'NO', stderrTruncated: 'NO' }).terminationCause, 'RUNNER_FAILURE');
  // Disk candidates come only from disk runs: adding this run changes nothing there.
  const s = syntheticRuns();
  assert.deepEqual(deriveCandidates(PLAN, { ...s, runs: [...s.runs, r] }).disk, deriveCandidates(PLAN, s).disk);
});
test('EC-ACC-49 negatives: kill / cgroup / reap / timeout / limit / output / evidence failures are never promoted', () => {
  const negatives = [
    ['grace_kill_write', 'FAILED'], ['grace_cgroup_empty_after_kill', 'NO'], ['grace_cgroup_final', 'POPULATED'], ['grace_cgroup_final', 'VERIFY_ERROR'],
    ['grace_pre_kill_state', 'VERIFY_ERROR'], ['grace_pre_kill_state', undefined], ['launcher_reaped', 'FORCED'], ['launcher_reaped', 'NO'], ['capture_reaped', 'NO'],
    ['controller_timeout', 'NO'], ['controller_timeout', undefined], ['oom_kill_count', 1], ['oom_kill_count', undefined], ['pids_max_events_count', 2],
    ['pids_max_events_count', undefined], ['stdout_total_bytes', 99], ['stdout_stored_bytes', undefined], ['stderr_total_bytes', undefined],
    ['disk_observation', 'OBSERVED'], ['disk_observation', 'MALFORMED'], ['disk_observation', undefined], ['disk_full', undefined],
    ['setup_result', 'SETUP_COMPLETE'], ['target_started', 'NO'], ['limit_readback', 'LIMITS_NOT_VERIFIED'], ['grace_marker_status', 'MATCH'],
    ['grace_watchdog', 'ENDED_IN_GRACE'], ['grace_term_sent_count', 0], ['workload_role', 'ABOVE'],
  ];
  for (const [k, v] of negatives) {
    const r = rsRun({ ...KILLED_POST_LOST, [k]: v });
    assert.notEqual(r.validity, 'VALID_GRACE_KILLED', `${k}=${v}`);
    assert.equal(r.classification.diskObservation, undefined, `${k}=${v}`);
    // Never RUNNER_FAILURE and a valid grace outcome at the same time.
    if (r.classification.terminationCause === 'RUNNER_FAILURE') assert.equal(r.validity === 'VALID_GRACE_KILLED' || r.validity === 'VALID_GRACE_GRACEFUL', false, `${k}=${v}`);
  }
  // GRACEFUL, wall, memory and CPU runs with an unobserved disk stay invalid (their acceptance is unchanged).
  const gracefulLost = rsRun({ ...KILLED_POST_LOST, handler_delay_ms: 0, grace_watchdog: 'ENDED_IN_GRACE', grace_ended_in_grace: 'YES', grace_end_ms: 1100, grace_pre_kill_state: 'NOT_RUN',
    grace_kill_write: 'NOT_RUN', grace_cgroup_empty_after_kill: 'NOT_RUN', grace_marker_status: 'MATCH', setup_result: 'SETUP_COMPLETE', target_exit_code: 0 }, 'grace', 'grace_g1_d0');
  assert.equal(gracefulLost.graceOutcome, 'GRACEFUL'); assert.equal(gracefulLost.validity, 'INVALID_FACTS_UNAVAILABLE');
  const wall = rsRun({ ...KILLED_POST_LOST, handler_delay_ms: undefined, limit_value_count: 2 }, 'wall', 'wall_w2');
  assert.equal(wall.validity, 'INVALID_FACTS_UNAVAILABLE'); assert.equal(wall.classification.diskObservation, undefined);
  for (const [res, cas, role] of [['memory', 'memory_l512_below', 'BELOW'], ['cpu', 'cpu_q100_r1', 'NORMAL'], ['memory', 'memory_l512_above', 'ABOVE']]) {
    const x = rsRun({ ...KILLED_POST_LOST, workload_role: role, controller_timeout: 'NO' }, res, cas);
    assert.equal(x.validity, 'INVALID_FACTS_UNAVAILABLE', cas);
  }
  // A classification object alone cannot claim the unobserved disk state (the run's own facts must show it).
  const ok = rsRun(KILLED_POST_LOST);
  assert.equal(runValidity({ ...ok, diskFacts: { diskFull: 'NO', observation: 'OBSERVED' } }), 'INVALID_DISK_NOT_OBSERVED');
  assert.equal(runValidity({ ...ok, classification: { ...ok.classification, resourceKinds: ['memory'] } }), 'INVALID_DISK_NOT_OBSERVED');
  assert.equal(runValidity({ ...ok, classification: { ...ok.classification, diskObservation: 'OBSERVED' } }), 'INVALID_DISK_NOT_OBSERVED');
  const cpu = { resource: 'cpu', limit: 100, workloadRole: 'NORMAL', execution: { ...EXEC_GRACEFUL, resultStatus: 'MATCH' },
    classification: { ...cls({}), diskObservation: DISK_NOT_OBSERVABLE_AFTER_KILL }, diskFacts: ok.diskFacts };
  assert.equal(runValidity(cpu), 'INVALID_DISK_NOT_OBSERVED');
  // The guest keeps disk_full as observed and adds the closed reason; it never writes NO for a missing df line.
  assert.match(GUEST, /case "\$a" in ''\|\*\[!0-9\]\*\) eobs EC03 "\$r" "\$c" disk_full VERIFY_ERROR ;;/);
  assert.match(GUEST, /else eobs EC03 "\$r" "\$c" disk_observation POST_NOT_REACHED; fi/);
});
test('EC-ACC-49 watchdog: the real guest path with a post record lost to cgroup.kill is VALID_GRACE_KILLED', (t) => {
  const w = watchdog(t, 'killed_post_lost');
  assert.equal(w.facts.pre_kill_state, 'POPULATED'); assert.equal(w.facts.kill_write, 'OK'); assert.equal(w.facts.cgroup_final, 'EMPTY');
  assert.equal(w.run.execution.setupStage, 'PRE_EXEC'); assert.equal(w.run.execution.setupResult, 'TARGET_NOT_RETURNED');
  assert.deepEqual(w.run.diskFacts, { diskFull: 'VERIFY_ERROR', observation: 'POST_NOT_REACHED' });
  assert.equal(w.run.graceOutcome, 'KILLED'); assert.equal(w.run.validity, 'VALID_GRACE_KILLED');
  assert.equal(w.run.classification.diskObservation, DISK_NOT_OBSERVABLE_AFTER_KILL);
  // Control: a killed run whose post record survived has an observed disk fact and the general classification.
  const k = watchdog(t, 'killed');
  assert.deepEqual(k.run.diskFacts, { diskFull: 'NO', observation: 'OBSERVED' }); assert.equal(k.run.classification.diskObservation, undefined);
  assert.equal(k.run.validity, 'VALID_GRACE_KILLED');
});

const CHILD_ERR = (code, sc, p) => `node:internal/x\n    throw err;\n    ^\n\nError: ${code}: permission denied, ${sc}${p ? ` '${p}'` : ''}\n    at Object.x (node:fs:1:1)\n{\n  errno: -13,\n  code: '${code}',\n  syscall: '${sc}'${p ? `,\n  path: '${p}'` : ''}\n}\n`;
test('EC-ACC-50 child error diagnostics: closed errno / syscall / denied-target tokens, UNKNOWN when not stated', () => {
  const cases = [
    [CHILD_ERR('EACCES', 'uv_cwd'), ['EACCES', 'UV_CWD', 'CWD']],
    [CHILD_ERR('EACCES', 'open', `${ART}`), ['EACCES', 'OPEN', 'ARTIFACT_ROOT']],
    [CHILD_ERR('EPERM', 'open', '/run/b1u/artifact'), ['EPERM', 'OPEN', 'ARTIFACT_ROOT']],
    [CHILD_ERR('EACCES', 'stat', '/opt/b2e/node/lib/node_modules/x'), ['EACCES', 'STAT', 'NODE_RUNTIME']],
    [CHILD_ERR('EACCES', 'lstat', '/home/someone/project'), ['EACCES', 'STAT', 'OTHER']],
    [CHILD_ERR('EACCES', 'open', '/run/b1u/artifactX/y'), ['EACCES', 'OPEN', 'OTHER']],              // prefix, not the root
    [CHILD_ERR('EACCES', 'open', '/run/b1u/artifact/../../etc/x'), ['EACCES', 'OPEN', 'UNKNOWN']],   // not normalized
    [CHILD_ERR('EACCES', 'scandir', '/x'), ['EACCES', 'OTHER', 'OTHER']],
    ['Error: spawnSync /opt/b2e/node/bin/node EACCES\n  code: \'EACCES\',\n  syscall: \'spawnSync /opt/b2e/node/bin/node\',\n  path: \'/opt/b2e/node/bin/node\'\n', ['EACCES', 'EXEC', 'NODE_RUNTIME']],
    [CHILD_ERR('ENOENT', 'open', '/x'), ['OTHER', 'OPEN', 'NONE']],                                // not a denial
    ['', ['NONE', 'NONE', 'NONE']],
    ['Permission denied\n', ['UNKNOWN', 'UNKNOWN', 'UNKNOWN']],                                      // signature PERMISSION_DENIED, nothing more stated
    ['ERROR: something, open \'/x\'\n', ['UNKNOWN', 'UNKNOWN', 'UNKNOWN']],
    ['Error: EACCES: permission denied, open \'/x\'\n  code: \'EPERM\'\n', ['UNKNOWN', 'UNKNOWN', 'UNKNOWN']],   // contradictory
    ['Error: EACCES: permission denied, open \'/x\'\n  syscall: \'stat\'\n', ['UNKNOWN', 'UNKNOWN', 'UNKNOWN']],
    ['  code: \'EACCES\',\n  syscall: \'uv_cwd\'\n', ['EACCES', 'UV_CWD', 'CWD']],                   // properties only
    ['  code: \'EACCES\'\n', ['EACCES', 'UNKNOWN', 'UNKNOWN']],
  ];
  for (const [text, [errno, syscall, deniedTarget]] of cases) {
    const r = childErrorTokens(text);
    assert.deepEqual(r, { errno, syscall, deniedTarget }, JSON.stringify(text));
    assert.ok(CHILD_ERRNOS.includes(r.errno) && CHILD_SYSCALLS.includes(r.syscall) && CHILD_DENIED_TARGETS.includes(r.deniedTarget));
  }
  // The signature and digest of the same stderr are unchanged by the new diagnostics.
  assert.equal(stderrSignature(CHILD_ERR('EACCES', 'uv_cwd'), 1).signature, 'PERMISSION_DENIED');
});
test('EC-ACC-50 the guest records the child tokens and the cwd access check without paths, stderr or stack traces', (t) => {
  const h = guestLib(t), runs = tmp(t, 'b2e-runs-');
  fs.mkdirSync(path.join(runs, 'x1'));
  const secret = 'AKIAABCDEFGHIJKLMNOP';
  const stderr = CHILD_ERR('EACCES', 'open', `${ART}`) + `    at /Users/someone/${secret}/x.js:1:1\n`;
  fs.writeFileSync(path.join(runs, 'x1/post'), ['child_status 1', 'child_signal NONE', 'child_error NONE', `child_stderr_b64 ${Buffer.from(stderr).toString('base64')}`].join('\n') + '\n');
  const obsOf = (stub) => {
    const r = guestBash(h, `RUNS=${q(runs)}; ${stub} b2e_child_obs EC02 strace positive x1`);
    assert.equal(r.status, 0, r.stderr);
    return { raw: r.stdout, o: Object.fromEntries(r.stdout.trim().split('\n').map((l) => { const x = JSON.parse(l); return [x.check, x.observed]; })) };
  };
  const a = obsOf('b2e_as_target() { "$@"; };');
  assert.equal(a.o.child_result, 'CHILD_EXIT_NONZERO'); assert.equal(a.o.child_stderr_signature, 'PERMISSION_DENIED');
  assert.equal(a.o.child_errno, 'EACCES'); assert.equal(a.o.child_syscall, 'OPEN'); assert.equal(a.o.child_denied_target, 'ARTIFACT_ROOT');
  // EC-ACC-51: the controller-cwd check (child_cwd_access) is gone; the target's actual cwd is target_workdir_access,
  // checked by the target uid inside the unit (tools/b2-entry/test/workdir.test.mjs).
  assert.equal(a.o.child_cwd_access, undefined);
  assert.doesNotMatch(GUEST, /child_cwd_access|b2e_cwd_access/);
  for (const out of [a.raw]) {
    assert.ok(!out.includes('/run/b1u') && !out.includes('/Users/') && !out.includes(secret) && !out.includes('throw err') && !out.includes(' at '), out);
    assert.deepEqual(privacyViolations(out), []);
    for (const v of Object.values(a.o)) assert.match(v, /^([A-Z0-9_]{1,64}|\d{1,3})$/);
  }
  // Missing child stderr line: the new tokens are NOT_RUN (nothing is inferred).
  fs.writeFileSync(path.join(runs, 'x1/post'), 'child_status 0\nchild_signal NONE\nchild_error NONE\n');
  const n = obsOf('b2e_as_target() { "$@"; };').o;
  assert.equal(n.child_errno, 'NOT_RUN'); assert.equal(n.child_syscall, 'NOT_RUN'); assert.equal(n.child_denied_target, 'NOT_RUN');
  // The positive fixture itself is unchanged.
  const FIXTURE = fs.readFileSync(path.join(B2E, 'guest/fixtures/engagement-fixture.mjs'), 'utf8');
  assert.match(FIXTURE, /spawnSync\(process\.execPath, \['-e', `process\.stdout\.write\(String\(require\(\$\{JSON\.stringify\(file\)\}\)\)\)`\], \{ encoding: 'utf8' \}\)/);
  const inner = GUEST.slice(GUEST.indexOf("B2E_INNER_TEMPLATE='"), GUEST.indexOf("exit $rc'"));
  // EC-ACC-51 (authorized): the only directory change is the inner script's "cd /run/b1u/work"; the launcher has none.
  assert.deepEqual(inner.match(/(^|\s)cd\s[^\n]*/gm).map((x) => x.trim()), ['cd /run/b1u/work']); assert.doesNotMatch(GUEST.slice(GUEST.indexOf('b2e_launch() {'), GUEST.indexOf('b2e_launch() {') + 1200), /(^|\s)cd\s/m);
});
test('EC-ACC-50 the child diagnostics never decide engagement: completion and the child exit stay required', () => {
  const row = (child, extra) => {
    const m = new Map(); const set = (cas, c, v) => m.set(['st', 'EC02', 'strace', cas, c].join('|'), v);
    set('availability', 'available', 'YES'); set('path_shadow', 'userns', 'DENIED'); set('path_shadow', 'result', 'NOT_RUN'); set('path_shadow', 'target_execution', 'NOT_RUN');
    for (const f of Object.keys(ENGAGEMENT_PLAN.fixtures).filter((f) => f !== 'path_shadow')) { set(f, 'result', f === 'positive' ? 'ENGAGED_TRUE' : 'ENGAGED_FALSE'); set(f, 'target_execution', 'COMPLETED'); }
    set('unrelated_process', 'unrelated_reader_execution', 'COMPLETED'); set('positive', 'child_result', child);
    for (const [c, v] of Object.entries(extra)) set('positive', c, v);
    return engagementRow(m, 'strace');
  };
  const diag = { child_errno: 'NONE', child_syscall: 'NONE', child_denied_target: 'NONE', target_workdir_access: 'ACCESSIBLE' };
  assert.equal(row('CHILD_EXIT_0', diag).fixtures.positive, 'ENGAGED_TRUE');
  const r = row('CHILD_EXIT_0', diag).fixtureDiagnostics.positive;
  assert.equal(r.childErrno, 'NONE'); assert.equal(r.targetWorkdirAccess, 'ACCESSIBLE');
  // A failed child stays EXTRACTOR_FAILED whatever the diagnostics say.
  assert.equal(row('CHILD_EXIT_NONZERO', diag).fixtures.positive, 'EXTRACTOR_FAILED');
  assert.equal(row('CHILD_EXIT_NONZERO', { ...diag, child_errno: 'EACCES', child_syscall: 'UV_CWD', child_denied_target: 'CWD', target_workdir_access: 'INACCESSIBLE' }).fixtures.positive, 'EXTRACTOR_FAILED');
});

// ---- B2E.11 P2 follow-up (Human Decision B2E11_CONDITIONALLY_APPROVED on 1aebd01) --------------------------------------
const FULL_2026_11_05 = 'docs/evidence/b2-entry/history/2026-11-05-run-b2e-20261105T025842Z-84267-harness-c46051b';
const fileSha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex');
test('B2E.11 P2-1 median: the ordinary median (even = mean of the two middle values); empty has none', () => {
  // Positive: odd, even (2 values), 3 values, order independence, duplicates.
  assert.equal(median([7]), 7);
  assert.equal(median([500, 442]), 471);                 // the cpu q100 pair of the 94-VM Full Probe
  assert.equal(median([10686, 10369]), 10527.5);         // an even count may be a non-integer
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([3, 1, 2, 4]), 2.5);
  assert.equal(median([2, 2, 9, 9]), 5.5);
  // Negative: empty / no finite value -> undefined (never 0, never NaN); the lower middle value is no longer returned.
  assert.equal(median([]), undefined);
  assert.equal(median([NaN, Infinity]), undefined);
  assert.equal(median([1, NaN, 3]), 2);
  assert.notEqual(median([500, 442]), 442);
  assert.notEqual(median([10686, 10369]), 10369);
  // The input is not reordered in place.
  const xs = [3, 1, 2]; median(xs); assert.deepEqual(xs, [3, 1, 2]);
});
test('B2E.11 P2-1 Corrigendum: the stored Full Probe JSON keeps its lower-median values; re-derived CPU candidates are unchanged', () => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, `${FULL_2026_11_05}/b2-entry-summary.json`), 'utf8'));
  const stored = s.ec03ResourcePolicy.resources.cpu;
  // The measured JSON is not rewritten (lower median of each pair, harness c46051b).
  assert.deepEqual(stored.observedBehavior.medianDurationMsByQuotaPercent, { 10: 10369, 25: 3175, 50: 1208, 100: 442 });
  const runs = s.ec03ResourcePolicy.runs;
  const now = deriveCandidates(PLAN, { runs, baseline: runs.filter((r) => r.resource === 'baseline'), tracerDurationsMs: [] }).cpu;
  // Corrigendum: the corrected medians.
  assert.deepEqual(now.observedBehavior.medianDurationMsByQuotaPercent, { 10: 10527.5, 25: 3513, 50: 1450.5, 100: 471 });
  // The CPU candidates do not change (still CANDIDATE, never adopted).
  for (const k of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) {
    assert.deepEqual(now[k].value, stored[k].value, k); assert.equal(now[k].adopted, false, k);
  }
  assert.equal(now.candidateSafeDefault.value, 100); assert.deepEqual(now.candidateUserConfigurableRange.value, [25, 100]);
});
test('B2E.11 P2-3 the 2026-11-05 Full Evidence history copy is fixed; the first Actual Evidence stays fixed', () => {
  assert.equal(fileSha(`${FULL_2026_11_05}/b2-entry-summary.json`), '8a35f0796e824192c9cafc09caa2106cfa69ff252ad89f218001d47395fab09d');
  assert.equal(fileSha(`${FULL_2026_11_05}/b2-entry-summary.md`), '448696dcd973026b95e6c60b62e365f786ef4ed3242b1a92c8ddf270de0fba93');
  const first = 'docs/evidence/b2-entry/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70';
  assert.equal(fileSha(`${first}/b2-entry-summary.json`), 'fe9b23a09ee31287fbbd82ecb884a63f61667039f3758128cbcb5a233ed7624c');
  assert.equal(fileSha(`${first}/b2-entry-summary.md`), '6c479cdbc758567c0cf829f1af121f84c262df66b619a8c0e0f42ecdee0f14f2');
  assert.equal(fileSha(`${first}/human-review.md`), 'bf26a87215b910f76f9af90f76abcee97e84262d3cf8c72da94e02f8c0f54329');
  // The history copy and its run binding.
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, `${FULL_2026_11_05}/b2-entry-summary.json`), 'utf8'));
  assert.equal(s.runId, 'b2e-20261105T025842Z-84267'); assert.equal(s.harnessCommit, 'c46051b0f80a22567c917fcb124e01527c2d7554');
  assert.equal(s.authorizedHarnessCommit, s.harnessCommit); assert.equal(s.measuredVerification, 'DISABLED');
  assert.equal(s.b2ProductImplementation, 'NOT_AUTHORIZED'); assert.equal(s.ec02EngagementComparison.selectedMethod, null);
});
test('B2E.11 P2-2 Grace KILLED keeps targetStarted YES with targetExecution SETUP_FAILED (diagnostic label; validity unchanged)', () => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, `${FULL_2026_11_05}/b2-entry-summary.json`), 'utf8'));
  const killed = s.ec03ResourcePolicy.runs.filter((r) => r.resource === 'grace' && r.graceOutcome === 'KILLED');
  assert.equal(killed.length, 3);
  for (const r of killed) {
    assert.equal(r.execution.targetStarted, 'YES', r.case); assert.equal(r.execution.setupResult, 'TARGET_NOT_RETURNED', r.case);
    assert.equal(r.execution.targetExecution, 'SETUP_FAILED', r.case); assert.equal(r.validity, 'VALID_GRACE_KILLED', r.case);
    assert.equal(r.classification.diskObservation, 'NOT_OBSERVABLE_AFTER_KILL', r.case);
  }
  // The mapping that produces the label: any setup result other than SETUP_COMPLETE (including TARGET_NOT_RETURNED,
  // i.e. the post record lost to cgroup.kill) is SETUP_FAILED. It is not changed here.
  assert.match(GUEST, /elif \[ "\$B2E_EV_RESULT" != SETUP_COMPLETE \]; then B2E_EV_EXECUTION=SETUP_FAILED/);
});
