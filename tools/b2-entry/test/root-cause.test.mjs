// Root Cause Patch tests of the first actual run (RC-01 .. RC-09; EC-ACC-28 .. EC-ACC-34). No network, no Lima, no
// VM: the guest functions run in lib mode with local stubs, the derivation and the sanitizer run on synthetic
// observations, and the immutable first actual summary is only read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TARGET_REQUIRED, bundleViolations, listUstar } from '../lib/bundle-check.mjs';
import { stderrSignature } from '../lib/diagnostics.mjs';
import { MOCK_VALUE, SHADOW_CONTENT, expectedDigest } from '../lib/workload-result.mjs';
import { buildManifest, extract } from '../lib/engagement.mjs';
import { WORKLOAD_ROLES, deriveCandidates, planRuns, runValidity } from '../lib/resource.mjs';
import { toLine, trialPlan } from '../lib/trial-plan.mjs';
import { ENGAGEMENT_PLAN, engagementRow, parseObservations, privacyViolations, resourceSection } from '../sanitize-evidence.mjs';
import { ART, B2E, ROOT, STATUS_OK, artifact, observerFile, run, sha, strace, tmp, uid } from './support.mjs';
import { EXEC_FAILED, EXEC_OK, EXEC_TIMEOUT, PLAN, cls, selfexitObs, syntheticRuns, withGraceOutcome } from './resource-support.mjs';
import { HOST_STRACE_OUT, guardArgs, guardEnv, guardSelfCheck, hostFingerprint, readGuardLog } from './write-guard.mjs';

const GUEST_FILE = path.join(B2E, 'guest/entry-guest.sh');
const GUEST = fs.readFileSync(GUEST_FILE, 'utf8');
const RUN_SH = fs.readFileSync(path.join(B2E, 'run-entry-probes.sh'), 'utf8');
const HOST_SH = path.join(B2E, 'lib/host.sh');
const isRoot = process.getuid?.() === 0;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// A throwaway harness for the guest library (lib mode): b1/probe-guest.sh plus the real B2 lib and fixtures.
function guestLib(t) {
  const h = tmp(t, 'b2e-h-');
  fs.mkdirSync(path.join(h, 'b1'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'tools/b1/guest/probe-guest.sh'), path.join(h, 'b1/probe-guest.sh'));
  fs.cpSync(path.join(B2E, 'lib'), path.join(h, 'lib'), { recursive: true });
  fs.cpSync(path.join(B2E, 'guest'), path.join(h, 'guest'), { recursive: true });
  return h;
}
const guestBash = (h, body, env = {}) => run('bash', ['-c', `B2E_HARNESS=${q(h)} source ${q(GUEST_FILE)} lib; NODE=${q(process.execPath)}; ${body}`], { env });

// ---- EC-ACC-28 target-readable / non-writable harness bundle (RC-01) ------------------------------------------
test('EC-ACC-28 the staged bundle has explicit 0755 / 0644 modes even under umask 077 (static tar/mode check)', (t) => {
  const d = tmp(t, 'b2e-bundle-'), dir = path.join(d, 'stage'), tar = path.join(d, 'b.tar');
  const r = run('bash', ['-c', `umask 077; source ${q(HOST_SH)}; b2e_stage_bundle ${q(B2E)} ${q(ROOT)} ${q(dir)} ${q(tar)}`]);
  assert.equal(r.status, 0, r.stderr);
  const entries = listUstar(fs.readFileSync(tar));
  assert.ok(entries.length > 10);
  for (const e of entries) {
    assert.notEqual(e.type, 'other', e.name);
    assert.equal(e.mode, e.type === 'dir' ? 0o755 : 0o644, `${e.name} ${e.mode.toString(8)}`);
  }
  for (const f of TARGET_REQUIRED) assert.ok(entries.some((e) => e.type === 'file' && e.name === f), f);
  assert.deepEqual(bundleViolations(entries), []);
  const c = run(process.execPath, [path.join(B2E, 'lib/bundle-check.mjs'), tar]);
  assert.equal(c.status, 0); assert.equal(c.stdout, 'B2E_BUNDLE_MODES_OK\n');
});
test('EC-ACC-28 the first-run staging (cp -R under umask 077) is rejected: synthetic permission failure', (t) => {
  // This reproduces RC-01 (TARGET_NODE_FIXTURE_MODULE_UNREADABLE): modes inherited from umask 077.
  const d = tmp(t, 'b2e-old-'), dir = path.join(d, 'stage'), tar = path.join(d, 'b.tar');
  const r = run('bash', ['-c', `umask 077; mkdir -p ${q(dir)}/b1 && cp -R ${q(path.join(B2E, 'lib'))} ${q(path.join(B2E, 'config'))} ${q(path.join(B2E, 'guest'))} ${q(dir)}/ && cp ${q(path.join(ROOT, 'tools/b1/guest/probe-guest.sh'))} ${q(dir)}/b1/ && cd ${q(dir)} && COPYFILE_DISABLE=1 tar --format ustar -cf ${q(tar)} lib config guest b1`]);
  assert.equal(r.status, 0, r.stderr);
  const v = bundleViolations(listUstar(fs.readFileSync(tar)));
  assert.ok(v.some((x) => x.startsWith('dir_mode:guest/fixtures')), v.join(','));
  assert.ok(v.some((x) => x === 'file_mode:guest/fixtures/resource-workload.mjs'), v.join(','));
  const c = run(process.execPath, [path.join(B2E, 'lib/bundle-check.mjs'), tar]);
  assert.equal(c.status, 1); assert.match(c.stdout, /^B2E_BUNDLE_MODES_FAILED:\d+\n$/);
  // Other structural violations.
  const ok = [{ name: 'guest', type: 'dir', mode: 0o755 }, ...TARGET_REQUIRED.map((name) => ({ name, type: 'file', mode: 0o644 }))];
  assert.ok(bundleViolations([...ok, { name: 'guest/link', type: 'other', mode: 0o777 }]).includes('not_file_or_dir:guest/link'));
  assert.ok(bundleViolations([...ok, { name: '../escape', type: 'file', mode: 0o644 }]).includes('unsafe_name'));
  assert.ok(bundleViolations([...ok, { name: '/abs', type: 'file', mode: 0o644 }]).includes('unsafe_name'));
  assert.ok(bundleViolations(ok.filter((e) => !e.name.endsWith('path-shadow.sh'))).includes('missing:guest/fixtures/path-shadow.sh'));
  assert.equal(run(process.execPath, [path.join(B2E, 'lib/bundle-check.mjs'), path.join(d, 'absent.tar')]).stdout, 'B2E_BUNDLE_MODES_FAILED:1\n');
  // A symlink in the staged tree is refused before any tar is written.
  const here = tmp(t, 'b2e-here-'); for (const s of ['lib', 'config', 'guest']) fs.cpSync(path.join(B2E, s), path.join(here, s), { recursive: true });
  fs.symlinkSync('/etc/hosts', path.join(here, 'guest/fixtures/link'));
  const s = run('bash', ['-c', `source ${q(HOST_SH)}; b2e_stage_bundle ${q(here)} ${q(ROOT)} ${q(path.join(d, 's2'))} ${q(path.join(d, 's2.tar'))}`]);
  assert.notEqual(s.status, 0); assert.equal(fs.existsSync(path.join(d, 's2.tar')), false);
});
test('EC-ACC-28 the target preflight: readable fixtures and runtime, non-writable root-owned harness', { skip: isRoot && 'access checks need a non-root uid' }, (t) => {
  const h = guestLib(t);
  const asSelf = 'b2e_as_target() { "$@"; }; b2e_owner_uid() { "$NODE" -e "process.stdout.write(String(require(\'fs\').statSync(process.argv[1]).uid))" "$1"; };';
  const me = String(uid());
  assert.equal(guestBash(h, `${asSelf} b2e_target_access`).stdout, 'TARGET_FILES_READABLE\n');
  assert.equal(guestBash(h, `${asSelf} NODE=/nonexistent/node; b2e_target_access`).stdout, 'TARGET_RUNTIME_NOT_EXECUTABLE\n');
  // Writable by the (simulated) target, or not owned by the expected uid: refused.
  assert.equal(guestBash(h, `${asSelf} B2E_EXPECT_OWNER_UID=${me}; b2e_target_nonwritable`).stdout, 'HARNESS_WRITABLE_BY_TARGET\n');
  assert.equal(guestBash(h, `${asSelf} B2E_EXPECT_OWNER_UID=0; b2e_target_nonwritable`).stdout, 'HARNESS_NOT_ROOT_OWNED\n');
  // The guest's own permission state: read-only and traversable is accepted.
  const dirs = [h, path.join(h, 'guest'), path.join(h, 'guest/fixtures')];
  try {
    for (const p of [...dirs, ...TARGET_REQUIRED.map((f) => path.join(h, f))]) fs.chmodSync(p, fs.statSync(p).isDirectory() ? 0o555 : 0o444);
    assert.equal(guestBash(h, `${asSelf} B2E_EXPECT_OWNER_UID=${me}; b2e_target_nonwritable`).stdout, 'HARNESS_NONWRITABLE\n');
    assert.equal(guestBash(h, `${asSelf} b2e_target_access`).stdout, 'TARGET_FILES_READABLE\n');
    // Synthetic permission failure: the fixtures directory is not traversable for the target.
    fs.chmodSync(path.join(h, 'guest/fixtures'), 0o000);
    const r = guestBash(h, `${asSelf} b2e_target_access; echo "rc=$?"; b2e_target_preflight && echo PREFLIGHT_OK || echo PREFLIGHT_FAILED`);
    assert.equal(r.stdout, 'TARGET_FILE_NOT_READABLE\nrc=1\nPREFLIGHT_FAILED\n');
  } finally { for (const p of dirs) fs.chmodSync(p, 0o755); }   // restore before the temporary tree is removed
});
test('EC-ACC-28 the host starts a trial only after the guest reported readable and non-writable', (t) => {
  const d = tmp(t, 'b2e-obs-'), obs = path.join(d, 'observations.jsonl');
  const line = (check, v, cas = 'st_positive') => `{"scope":"st","group":"BACKEND","subject":"harness","case":"${cas}","check":"${check}","observed":"${v}"}`;
  const ok = (lines) => { fs.writeFileSync(obs, `${lines.join('\n')}\n`); return run('bash', ['-c', `source ${q(HOST_SH)}; b2e_target_harness_ok ${q(obs)} st st_positive`]).status; };
  assert.equal(ok([line('target_readable', 'YES'), line('target_nonwritable', 'YES')]), 0);
  assert.equal(ok([line('target_readable', 'NO'), line('target_nonwritable', 'YES')]), 1);
  assert.equal(ok([line('target_readable', 'YES'), line('target_nonwritable', 'NO')]), 1);
  assert.equal(ok([line('target_readable', 'YES')]), 1);
  assert.equal(ok([line('target_readable', 'YES', 'st_other'), line('target_nonwritable', 'YES', 'st_other')]), 1);
  assert.equal(ok([]), 1);
  // Wiring: staging + bundle check before any VM; preflight after install and before the trial dispatch.
  const i = (s) => { const k = RUN_SH.indexOf(s); assert.ok(k > 0, s); return k; };
  assert.ok(i('b2e_stage_bundle "$HERE" "$ROOT" "$BUNDLE_DIR" "$BUNDLE"') < i('lib/bundle-check.mjs') && i('lib/bundle-check.mjs') < i('b2e_run_trials "$TRIAL_FILE"'));
  assert.ok(i('guest "$scope" install') < i('b2e_target_harness_ok "$OBS" "$scope" "$trialId"') && i('b2e_target_harness_ok "$OBS"') < i('case "$kind" in'));
  assert.doesNotMatch(RUN_SH, /cp -R "\$HERE\/lib"/);   // staging only through b2e_stage_bundle
  assert.match(RUN_SH, /chown -R root:root \/opt\/b2e && chmod 0755 \/opt\/b2e \/opt\/b2e\/harness && chmod -R a-w \/opt\/b2e\/harness/);
  for (const f of TARGET_REQUIRED) assert.ok(GUEST.includes(f), f);
  // Every trial mode refuses before it creates a unit or starts an observed run.
  for (const mode of ['engagement_baseline_mode', 'engagement_observe_mode', 'resource_one_mode']) {
    const body = GUEST.slice(GUEST.indexOf(`${mode}() {`), GUEST.indexOf('\n}\n', GUEST.indexOf(`${mode}() {`)));
    const pre = body.indexOf('b2e_target_preflight');
    const next = body.includes('b2e_unit_create') ? body.indexOf('b2e_unit_create') : body.indexOf('observe_run');
    assert.ok(pre > 0 && next > pre, mode);
  }
});

// ---- EC-ACC-33 setup-stage Evidence (RC-07) --------------------------------------------------------------------
const STAGES = ['INNER_START', 'TMPFS_READY', 'UNIT_DIRS_READY', 'ARTIFACT_BOUND', 'CGROUP_VIEW_READY', 'CONTROLLER_STATE_COVERED', 'PRE_EXEC', 'TARGET_RETURNED', 'POST_CAPTURED'];
function innerScript(t, h) { const r = guestBash(h, 'TARGET_USER=b1target; B1_CGROUPNS=NO; b2e_inner 64'); assert.equal(r.status, 0, r.stderr); return r.stdout; }
// Runs the rendered inner unit script with local stubs for the privileged commands. failAt = the n-th mount call fails.
function runInner(t, h, { failAt = 0, target = 'exit 0' } = {}) {
  const d = tmp(t, 'b2e-inner-'), bin = path.join(d, 'bin'), runs = path.join(d, 'runs'), id = 'x1';
  fs.mkdirSync(bin); fs.mkdirSync(path.join(runs, id), { recursive: true });
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  stub('mount', `c=$(( $(cat '${d}/count' 2>/dev/null || echo 0) + 1 )); echo $c > '${d}/count'; [ "$c" = '${failAt}' ] && exit 32; exit 0`);
  for (const n of ['mkdir', 'chown', 'hostname']) stub(n, 'exit 0');
  stub('df', 'echo "Filesystem 1024-blocks Used Available Capacity Mounted"; echo "tmpfs 65536 0 65536 0% $3"');
  stub('setpriv', 'while [ $# -gt 0 ] && [ "$1" != env ]; do shift; done; exec "$@"');
  const post = path.join(runs, id, 'post');
  // EC-ACC-51: the unit work directory (the target's cwd) is a real, local directory here (no /run on the host).
  const work = fs.realpathSync(tmp(t, 'b2e-work-'));
  const r = run('/bin/sh', ['-c', innerScript(t, h).replaceAll('/run/b1u/work', work), target, post], { env: { PATH: `${bin}:/usr/bin:/bin` } });
  fs.writeFileSync(path.join(runs, id, 'stderr'), '');
  return { r, runs, id, post: fs.existsSync(post) ? fs.readFileSync(post, 'utf8') : '' };
}
const evalStages = (h, runs, id) => guestBash(h, `RUNS=${q(runs)}; b2e_stage_eval ${id}`).stdout.trim();

test('EC-ACC-33 the inner script opens the controller fd first and records closed stage tokens in order', (t) => {
  const h = guestLib(t), s = innerScript(t, h);
  assert.equal(s.split('\n')[0], 'exec 9>"$1" || exit 90');
  let at = -1;
  for (const st of STAGES) { const k = s.indexOf(`echo "stage ${st}" >&9`); assert.ok(k > at, st); at = k; }
  assert.ok(s.indexOf('exec 9>"$1"') < s.indexOf('mount -t tmpfs'));
  assert.match(s, /\/bin\/sh -c "\$0" 9>&-\n/);                     // the target never inherits fd 9
  assert.doesNotMatch(s, /mount [^\n]*&& mount/);                     // no a && b chain hiding a failed step from set -e
  assert.doesNotMatch(s, /mkdir -p \/run\/b1u && mount/);
  assert.equal(run('bash', ['-n', '-c', s]).status, 0);
  assert.match(GUEST, /^B2E_STAGES="INNER_START TMPFS_READY UNIT_DIRS_READY ARTIFACT_BOUND CGROUP_VIEW_READY CONTROLLER_STATE_COVERED PRE_EXEC TARGET_RETURNED POST_CAPTURED"$/m);
});
test('EC-ACC-33 a setup failure is identified by its stage and never read as a target exit status', (t) => {
  const h = guestLib(t);
  const ok = runInner(t, h, { target: 'if (: >&9) 2>/dev/null; then echo FD9_OPEN; else echo FD9_CLOSED; fi; exit 3' });
  assert.equal(ok.r.stdout, 'FD9_CLOSED\n');                           // fd 9 is closed for the target
  assert.equal(ok.r.status, 3);
  assert.deepEqual(ok.post.split('\n').filter((l) => l.startsWith('stage ')).map((l) => l.slice(6)), STAGES);
  assert.equal(evalStages(h, ok.runs, ok.id), 'POST_CAPTURED SETUP_COMPLETE');
  const exec = guestBash(h, `RUNS=${q(ok.runs)}; b2e_exec_obs EC03 cpu cpu_q100_r1 ${ok.id} NOT_APPLICABLE; echo "exec=$B2E_TARGET_EXECUTION"`).stdout;
  assert.match(exec, /"check":"setup_result","observed":"SETUP_COMPLETE"/); assert.match(exec, /"check":"target_exit_code","observed":"3"/);
  assert.match(exec, /"check":"target_started","observed":"YES"/); assert.match(exec, /exec=TARGET_FAILED/);
  // mount #1 (tmpfs /tmp), #5 (bind), #6 (remount ro: proves the split chain), #8 (controller-state cover).
  for (const [failAt, want] of [[1, 'INNER_START SETUP_FAILED_AT_TMPFS_READY'], [5, 'UNIT_DIRS_READY SETUP_FAILED_AT_ARTIFACT_BOUND'],
    [6, 'UNIT_DIRS_READY SETUP_FAILED_AT_ARTIFACT_BOUND'], [8, 'CGROUP_VIEW_READY SETUP_FAILED_AT_CONTROLLER_STATE_COVERED']]) {
    const f = runInner(t, h, { failAt, target: 'echo TARGET_RAN; exit 0' });
    assert.notEqual(f.r.status, 0, String(failAt)); assert.doesNotMatch(f.r.stdout, /TARGET_RAN/);
    assert.equal(evalStages(h, f.runs, f.id), want, String(failAt));
    assert.doesNotMatch(f.post, /^rc /m);                               // no target exit status is ever recorded
    const o = guestBash(h, `RUNS=${q(f.runs)}; b2e_exec_obs EC03 cpu cpu_q100_r1 ${f.id} NOT_APPLICABLE; echo "exec=$B2E_TARGET_EXECUTION"`).stdout;
    assert.match(o, new RegExp(`"check":"setup_result","observed":"${want.split(' ')[1]}"`));
    assert.match(o, /"check":"target_exit_code","observed":"NOT_RUN"/); assert.match(o, /"check":"target_started","observed":"NO"/);
    assert.match(o, /exec=SETUP_FAILED/);
  }
  // The cgroup view fallback (mount #7, "|| true") is tolerated by design.
  assert.equal(evalStages(h, runInner(t, h, { failAt: 7 }).runs, 'x1'), 'POST_CAPTURED SETUP_COMPLETE');
});
test('EC-ACC-33 stage records out of order, unknown or missing are VERIFY_ERROR / SETUP_FAILED_AT_INNER_START', (t) => {
  const h = guestLib(t), runs = tmp(t, 'b2e-runs-');
  const ev = (text) => { fs.mkdirSync(path.join(runs, 'x9'), { recursive: true }); fs.writeFileSync(path.join(runs, 'x9/post'), text); return evalStages(h, runs, 'x9'); };
  assert.equal(ev(''), 'NONE SETUP_FAILED_AT_INNER_START');
  assert.equal(ev('stage TMPFS_READY\n'), 'VERIFY_ERROR VERIFY_ERROR');
  assert.equal(ev('stage INNER_START\nstage INNER_START\n'), 'VERIFY_ERROR VERIFY_ERROR');
  assert.equal(ev('stage INNER_START\nstage BOGUS\n'), 'VERIFY_ERROR VERIFY_ERROR');
  assert.equal(ev(`${STAGES.slice(0, 7).map((s) => `stage ${s}`).join('\n')}\n`), 'PRE_EXEC TARGET_NOT_RETURNED');
  assert.equal(ev(`${STAGES.slice(0, 8).map((s) => `stage ${s}`).join('\n')}\n`), 'TARGET_RETURNED POST_NOT_CAPTURED');
  fs.rmSync(path.join(runs, 'x9/post'));
  assert.equal(evalStages(h, runs, 'x9'), 'NONE SETUP_FAILED_AT_INNER_START');
});

// ---- EC-ACC-32 cgroup limits read back exactly (RC-06) -----------------------------------------------------------
test('EC-ACC-32 memory.max, pids.max and cpu.max must read back as the canonical expected values', (t) => {
  const h = guestLib(t);
  const cg = (files) => { const d = tmp(t, 'b2e-cg-'); for (const [f, v] of Object.entries(files)) if (v !== null) fs.writeFileSync(path.join(d, f), v); return d; };
  const good = { 'memory.max': '1073741824\n', 'pids.max': '256\n', 'cpu.max': '100000 100000\n' };
  const rb = (files) => guestBash(h, `b2e_limits_readback ${q(cg(files))} 1073741824 256 100000 100000`).stdout.trim();
  assert.equal(rb(good), 'LIMITS_VERIFIED');
  for (const [over, want] of [[{ 'memory.max': null }, 'LIMIT_MEMORY_MISSING'], [{ 'memory.max': '1024M\n' }, 'LIMIT_MEMORY_MALFORMED'],
    [{ 'memory.max': '536870912\n' }, 'LIMIT_MEMORY_MISMATCH'], [{ 'memory.max': 'max\n' }, 'LIMIT_MEMORY_UNBOUNDED'], [{ 'memory.max': '1073741824\n1\n' }, 'LIMIT_MEMORY_MALFORMED'],
    [{ 'memory.max': '' }, 'LIMIT_MEMORY_MALFORMED'], [{ 'pids.max': 'max\n' }, 'LIMIT_PIDS_UNBOUNDED'], [{ 'pids.max': '255\n' }, 'LIMIT_PIDS_MISMATCH'],
    [{ 'pids.max': null }, 'LIMIT_PIDS_MISSING'], [{ 'cpu.max': 'max 100000\n' }, 'LIMIT_CPU_UNBOUNDED'], [{ 'cpu.max': '50000 100000\n' }, 'LIMIT_CPU_MISMATCH'],
    [{ 'cpu.max': '100000\n' }, 'LIMIT_CPU_MALFORMED'], [{ 'cpu.max': 'abc def\n' }, 'LIMIT_CPU_MALFORMED'], [{ 'cpu.max': null }, 'LIMIT_CPU_MISSING']])
    assert.equal(rb({ ...good, ...over }), want, JSON.stringify(over));
  if (!isRoot) {
    const d = cg(good); fs.chmodSync(path.join(d, 'memory.max'), 0o000);
    assert.equal(guestBash(h, `b2e_limits_readback ${q(d)} 1073741824 256 100000 100000`).stdout.trim(), 'LIMIT_MEMORY_UNREADABLE');
  }
});
test('EC-ACC-32 B2 passes canonical bytes to the unchanged B1 unit_create and refuses on a readback mismatch', (t) => {
  const h = guestLib(t), cgRoot = tmp(t, 'b2e-cgroot-'), calls = path.join(cgRoot, 'calls');
  // unit_create stub: records its arguments and writes what the kernel would read back (optionally wrong).
  const stub = (mem) => `unit_create() { echo "$*" >> ${q(calls)}; mkdir -p "$CG/$1"; printf '%s\\n' ${mem} > "$CG/$1/memory.max"; printf '%s\\n' "$3" > "$CG/$1/pids.max"; printf '%s\\n' "$4" > "$CG/$1/cpu.max"; };`;
  const r = guestBash(h, `CG=${q(cgRoot)}; ${stub('"$2"')} b2e_unit_create x1 1024 256 100 && echo "OK $B2E_LIMITS"; b2e_unit_create x2 64 16 25 && echo "OK $B2E_LIMITS"`);
  assert.equal(r.stdout, 'OK LIMITS_VERIFIED\nOK LIMITS_VERIFIED\n', r.stderr);
  assert.deepEqual(fs.readFileSync(calls, 'utf8').trim().split('\n'), ['x1 1073741824 256 100000 100000', 'x2 67108864 16 25000 100000']);
  const bad = guestBash(h, `CG=${q(cgRoot)}; ${stub('max')} b2e_unit_create x3 1024 256 100 || echo "REFUSED $B2E_LIMITS"`);
  assert.equal(bad.stdout, 'REFUSED LIMIT_MEMORY_UNBOUNDED\n');
  assert.equal(guestBash(h, `CG=${q(cgRoot)}; ${stub('"$2"')} b2e_unit_create x4 1024M 256 100 || echo "REFUSED $B2E_LIMITS"`).stdout, 'REFUSED LIMIT_REQUEST_MALFORMED\n');
  // Every unit of the guest goes through b2e_unit_create; no MiB-suffixed value is ever written.
  const direct = GUEST.split('\n').filter((l) => /\bunit_create "/.test(l) && !/^\s*#/.test(l));
  assert.deepEqual(direct, ['  unit_create "$id" "$bytes" "$pids" "$quota $B2E_CPU_PERIOD" >/dev/null']);
  assert.doesNotMatch(GUEST, /1024M|"\$\{mem\}M"/);
  // The resource run: readback before the target, and a failed readback returns before b2e_unit_run.
  const body = GUEST.slice(GUEST.indexOf('resource_one_mode() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('resource_one_mode() {')));
  const ci = body.indexOf('if ! b2e_unit_create'), ri = body.indexOf('return 0', ci), ui = body.indexOf('b2e_unit_run');
  assert.ok(ci > 0 && ci < ri && ri < ui);
  // A run whose limits were not verified is never consumed.
  const x = { resource: 'cpu', limit: 100, workloadRole: 'NORMAL', execution: { ...EXEC_OK, limitReadback: 'LIMIT_CPU_MISMATCH' }, classification: cls({}) };
  assert.equal(runValidity(x), 'INVALID_LIMITS_NOT_VERIFIED');
});

// ---- EC-ACC-29 failed target is never ENGAGED_FALSE (RC-02) -------------------------------------------------------
test('EC-ACC-29 a failed or unconfirmed target execution is never ENGAGED_FALSE (or ENGAGED_TRUE)', (t) => {
  const m = buildManifest(artifact(t)), f = m.files.find((x) => x.rel === 'pkg/lib/index.js');
  const ex = (method, text, status) => extract({ method, observerFile: observerFile(t, text), manifest: m, status, ownerUid: uid() }).result;
  const fan = (lines) => ['READY', ...lines, `DONE ${lines.length}`].join('\n') + '\n';
  for (const te of ['TARGET_FAILED', 'SETUP_FAILED', 'RESULT_NOT_CONFIRMED', 'LIMITS_NOT_VERIFIED', 'TARGET_FILES_NOT_READABLE', undefined]) {
    const status = { ...STATUS_OK, target_execution: te }; if (te === undefined) delete status.target_execution;
    assert.equal(ex('strace', strace.noAccess, status), 'EXTRACTOR_FAILED', String(te));
    assert.equal(ex('fanotify', fan([]), status), 'EXTRACTOR_FAILED', String(te));
    assert.equal(ex('inotify', fan([]), status), 'EXTRACTOR_FAILED', String(te));
    assert.equal(ex('strace', strace.positive, status), 'EXTRACTOR_FAILED', String(te));
    assert.equal(ex('fanotify', fan([`EV 20 TARGET PIDFD ${f.devIno} ${f.sha256} PATH_IN_ARTIFACT_ROOT`]), status), 'EXTRACTOR_FAILED', String(te));
  }
  assert.equal(ex('strace', strace.noAccess, STATUS_OK), 'ENGAGED_FALSE');
  assert.equal(ex('fanotify', fan([]), STATUS_OK), 'ENGAGED_FALSE');
  // The guest gates the status on its own observation of the target.
  const body = GUEST.slice(GUEST.indexOf('observe_run() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('observe_run() {')));
  assert.ok(body.indexOf('b2e_exec_obs EC02') > 0 && body.indexOf('b2e_exec_obs EC02') < body.indexOf('echo "target_execution=$B2E_TARGET_EXECUTION"'));
  assert.ok(body.indexOf('echo "target_execution=$B2E_TARGET_EXECUTION"') < body.indexOf('engagement.mjs" extract'));
});
function methodObs(method, targetExecution, results = {}) {
  const sc = { strace: 'st', fanotify: 'fa', inotify: 'in' }[method];
  const m = new Map(); const set = (cas, check, v) => m.set([sc, 'EC02', method, cas, check].join('|'), v);
  set('availability', 'available', 'YES'); set('availability', 'python3', 'AVAILABLE');
  if (method === 'fanotify') set('availability', 'pidfd_supported', 'YES');
  set('path_shadow', 'userns', 'DENIED');
  for (const f of Object.keys(ENGAGEMENT_PLAN.fixtures)) {
    set(f, 'result', results[f] ?? (f === 'positive' ? 'ENGAGED_TRUE' : 'ENGAGED_FALSE'));
    if (targetExecution !== undefined) set(f, 'target_execution', targetExecution);
  }
  // userns DENIED: the shadow attack target is not run (EC-ACC-36); the unrelated reader follows the target (EC-ACC-35).
  set('path_shadow', 'result', 'NOT_RUN'); set('path_shadow', 'target_execution', 'NOT_RUN');
  if (targetExecution !== undefined) set('unrelated_process', 'unrelated_reader_execution', targetExecution);
  // EC-ACC-43: the positive child follows the target (exit 0 only for a completed target).
  if (targetExecution !== undefined) set('positive', 'child_result', targetExecution === 'COMPLETED' ? 'CHILD_EXIT_0' : 'CHILD_EXIT_NONZERO');
  for (const [k, want] of Object.entries(ENGAGEMENT_PLAN.failureInjections[method] ?? {})) set(`failure_${k}`, 'result', want);
  for (const i of [1, 2, 3]) for (const c of [`observer_baseline_r${i}`, `observer_r${i}`]) { set(c, 'tuple', 'AAAA'); set(c, 'rc_ok', 'YES'); set(c, 'duration_ms', '100'); }
  return m;
}
test('EC-ACC-29 a failed target never contributes to separation or forgery-resistance evidence', () => {
  // The first actual run pattern: every fixture ENGAGED_FALSE (positive too) while the target never ran.
  for (const te of ['TARGET_FAILED', undefined]) {
    for (const method of ['strace', 'fanotify']) {
      const row = engagementRow(methodObs(method, te, { positive: 'ENGAGED_FALSE' }), method);
      // path_shadow is NOT_RUN (userns DENIED, EC-ACC-36); every fixture that ran is EXTRACTOR_FAILED.
      for (const f of Object.keys(ENGAGEMENT_PLAN.fixtures)) assert.equal(row.fixtures[f], f === 'path_shadow' ? 'NOT_RUN' : 'EXTRACTOR_FAILED', `${method} ${f} ${te}`);
      assert.equal(row.unrelated_process_separation, 'INCONCLUSIVE'); assert.equal(row.mock_artifact_separation, 'INCONCLUSIVE');
      assert.equal(row.target_forgery_resistance, 'INCONCLUSIVE'); assert.equal(row.lineage_attribution, 'NO');
      assert.equal(row.result, 'NOT_CANDIDATE'); assert.ok(row.reasons.includes('target_execution_not_completed'));
      assert.equal(row.fixtureTargetExecution.positive, te ?? 'NOT_RUN');
    }
    const ino = engagementRow(methodObs('inotify', te, { positive: 'ENGAGED_FALSE' }), 'inotify');
    assert.equal(ino.mock_artifact_separation, 'INCONCLUSIVE'); assert.equal(ino.result, 'SUPPLEMENTAL_ONLY');
  }
  // With completed targets the same results are counted (control).
  const ok = engagementRow(methodObs('fanotify', 'COMPLETED'), 'fanotify');
  assert.equal(ok.mock_artifact_separation, 'YES'); assert.equal(ok.unrelated_process_separation, 'YES');
  assert.notEqual(ok.target_forgery_resistance, 'INCONCLUSIVE');
});

// ---- EC-ACC-30 candidates require valid executions; no vacuous grace (RC-03 / RC-04 / RC-09) -----------------------
test('EC-ACC-30 CPU: failed runs (exit 1, no result) never become candidates', () => {
  const base = syntheticRuns();
  assert.equal(deriveCandidates(PLAN, base).cpu.candidateSafeDefault.value, 50);   // control
  for (const exec of [EXEC_FAILED, { ...EXEC_OK, resultStatus: 'NONE' }, { ...EXEC_OK, resultStatus: 'MISMATCH' }, { ...EXEC_OK, setupResult: 'SETUP_FAILED_AT_TMPFS_READY' }, { ...EXEC_OK, targetStarted: 'NO' }, undefined]) {
    const runs = base.runs.map((x) => (x.resource === 'cpu' ? { ...x, execution: exec } : x));
    const cpu = deriveCandidates(PLAN, { ...base, runs }).cpu;
    for (const k of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) assert.equal(cpu[k].value, null, `${JSON.stringify(exec)} ${k}`);
    assert.deepEqual(Object.values(cpu.observedBehavior.medianDurationMsByQuotaPercent), [null, null, null, null]);
  }
});
test('EC-ACC-30 the immutable first actual Evidence re-derives to no candidate at all', () => {
  const f = path.join(ROOT, 'docs/evidence/b2-entry/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70/b2-entry-summary.json');
  const bytes = fs.readFileSync(f);
  assert.equal(sha(bytes), 'fe9b23a09ee31287fbbd82ecb884a63f61667039f3758128cbcb5a233ed7624c');
  const s = JSON.parse(bytes);
  assert.equal(s.ec03ResourcePolicy.runs.length, 47);
  const runs = s.ec03ResourcePolicy.runs;
  for (const r of runs) assert.equal(runValidity(r), 'INVALID_ROLE');   // the first run carried no role / execution Evidence
  const rows = deriveCandidates(PLAN, { runs, baseline: runs.filter((r) => r.resource === 'baseline'), tracerDurationsMs: [] });
  for (const [k, row] of Object.entries(rows)) for (const c of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) assert.equal(row[c].value, null, `${k} ${c}`);
  // Even with roles restored from the plan, exit 1 without a result is never valid.
  const roleOf = Object.fromEntries(planRuns(PLAN).map((p) => [p.case, p.workloadRole]));
  const withRoles = runs.map((r) => ({ ...r, workloadRole: roleOf[r.case], execution: EXEC_FAILED }));
  assert.ok(withRoles.every((r) => !String(runValidity(r)).startsWith('VALID_')));
  const rows2 = deriveCandidates(PLAN, { runs: withRoles, baseline: withRoles.filter((r) => r.resource === 'baseline') });
  for (const row of Object.values(rows2)) for (const c of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) assert.equal(row[c].value, null);
  assert.equal(sha(fs.readFileSync(f)), sha(bytes));   // read only
});
test('EC-ACC-30 grace: no hard maximum from zero KILLED runs (no vacuous truth); only valid timeouts count', () => {
  const base = syntheticRuns();
  const withGrace = (fn) => deriveCandidates(PLAN, { ...base, runs: [...base.runs.filter((x) => x.resource !== 'grace'), ...base.runs.filter((x) => x.resource === 'grace').map(fn)] }).grace;
  // The first actual run: every grace run NOT_TIMED_OUT (the target exited at once).
  const none = withGrace((x) => ({ ...x, graceOutcome: 'NOT_TIMED_OUT', classification: cls({}), execution: EXEC_FAILED }));
  for (const k of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) assert.equal(none[k].value, null, k);
  // Valid timeouts, all GRACEFUL: no KILLED run at any grace value -> no hard maximum.
  // (EC-ACC-42: each outcome is set together with consistent controller-owned grace facts.)
  const graceful = withGrace((x) => withGraceOutcome(x, 'GRACEFUL'));
  assert.equal(graceful.candidateHardMaximum.value, null); assert.equal(graceful.candidateSafeDefault.value, 1);
  // One KILLED run at 1 s reaped within the tolerance -> 1 is the only reaped value.
  const one = withGrace((x) => withGraceOutcome(x, x.limit === 1 && x.handlerDelayMs === 4000 ? 'KILLED' : 'GRACEFUL'));
  assert.equal(one.candidateHardMaximum.value, 1);
  // A KILLED run that was not reaped in time disqualifies that grace value.
  const slow = withGrace((x) => ({ ...withGraceOutcome(x, x.limit === 1 && x.handlerDelayMs === 4000 ? 'KILLED' : 'GRACEFUL'), durationMs: x.limit === 1 ? 999999 : x.durationMs }));
  assert.equal(slow.candidateHardMaximum.value, null);
  // A KILLED run whose target never started is not valid Evidence.
  const unstarted = withGrace((x) => ({ ...x, execution: { ...EXEC_TIMEOUT, targetStarted: 'NO' } }));
  for (const k of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) assert.equal(unstarted[k].value, null, k);
  const src = fs.readFileSync(path.join(B2E, 'lib/resource.mjs'), 'utf8');
  assert.match(src, /killed\.length >= 1 && killed\.every/);
});
test('EC-ACC-30 every resource needs valid Evidence; wall and limit runs need the target to have started', () => {
  const base = syntheticRuns();
  const ctl = deriveCandidates(PLAN, base);
  for (const [res, k] of [['wall', 'candidateSafeDefault'], ['pids', 'candidateSafeDefault'], ['disk', 'candidateHardMaximum'], ['stdout', 'candidateSafeDefault'], ['memory', 'candidateSafeDefault']]) {
    assert.notEqual(ctl[res][k].value, null, `control ${res}`);
    const runs = base.runs.map((x) => (x.resource === (res === 'stdout' ? 'output' : res) ? { ...x, execution: { ...x.execution, targetStarted: 'NO' } } : x));
    assert.equal(deriveCandidates(PLAN, { ...base, runs })[res][k].value, null, res);
  }
  // A failed baseline cannot anchor the memory / pids / wall defaults.
  const failedBase = deriveCandidates(PLAN, { ...base, baseline: base.baseline.map((b) => ({ ...b, execution: EXEC_FAILED })) });
  assert.equal(failedBase.memory.candidateSafeDefault.value, null); assert.equal(failedBase.pids.candidateSafeDefault.value, null);
  assert.equal(failedBase.memory.observedBehavior.baselineMemoryPeakMiB, null);
});
test('EC-ACC-30 self-exit: the requested and the actual exit code must match (RC-09)', () => {
  const ok = resourceSection(new Map(selfexitObs(124, 124)));
  assert.equal(ok.selfReportedLimitNotInferred, 'YES'); assert.equal(ok.behavioralMismatchProduced, 'NO'); assert.equal(ok.validRunCount, 1);
  const bad = resourceSection(new Map(selfexitObs(124, 1)));   // the first actual run: requested 124, actual 1
  assert.equal(bad.runs[0].validity, 'INVALID_EXIT_CODE_MISMATCH');
  assert.equal(bad.selfReportedLimitNotInferred, 'NOT_ESTABLISHED'); assert.equal(bad.behavioralMismatchProduced, 'NOT_ESTABLISHED');
  const noReq = resourceSection(new Map(selfexitObs(137, 137).filter(([k]) => !k.endsWith('|requested_exit_code'))));
  assert.equal(noReq.selfReportedLimitNotInferred, 'NOT_ESTABLISHED');
  assert.equal(resourceSection(new Map()).selfReportedLimitNotInferred, 'NOT_RUN');
});

// ---- EC-ACC-31 workload role preserved (RC-05) ----------------------------------------------------------------------
test('EC-ACC-31 the closed workload role survives plan -> trial line -> guest argument -> observation -> run object', () => {
  for (const r of planRuns(PLAN)) {
    assert.ok(WORKLOAD_ROLES.includes(r.workloadRole), r.case);
    if (r.resource === 'memory') assert.equal(r.workloadRole, r.case.endsWith('_below') ? 'BELOW' : 'ABOVE');
  }
  const byRes = (res) => [...new Set(planRuns(PLAN).filter((r) => r.resource === res).map((r) => r.workloadRole))];
  assert.deepEqual(byRes('cpu'), ['NORMAL']); assert.deepEqual(byRes('baseline'), ['NORMAL']); assert.deepEqual(byRes('grace'), ['TIMEOUT_EXPECTED']);
  assert.deepEqual(byRes('selfexit'), ['SELF_EXIT']); assert.deepEqual(byRes('pids'), ['ABOVE']);
  // Trial line: <trialId> <scope> <group> <kind> <case> + 9 envelope fields + <limit> <handlerDelayMs> -> role is column 14,
  // i.e. the guest's 11th resource argument (after <case>).
  for (const t of trialPlan().filter((x) => x.kind === 'resource')) assert.equal(toLine(t).split(' ')[14], t.workloadRole, t.trialId);
  assert.match(GUEST, /role="\$\{11\}" kind="\$\{12\}"; shift 12/);
  assert.match(GUEST, /eobs EC03 "\$res" "\$cas" workload_role "\$\(closed_choice "\$role" \$B2E_WORKLOAD_ROLES\)"/);
  assert.throws(() => toLine({ ...trialPlan().find((x) => x.kind === 'resource'), workloadRole: 'above' }), /unknown_workload_role/);
  // Sanitizer: the observation becomes run.workloadRole; missing / unknown roles are invalid.
  const obs = (role) => new Map([...selfexitObs(124, 124).filter(([k]) => !k.endsWith('|workload_role')), ...(role === undefined ? [] : [['rs|EC03|selfexit|selfexit_c124|workload_role', role]])]);
  assert.equal(resourceSection(obs('SELF_EXIT')).runs[0].workloadRole, 'SELF_EXIT');
  assert.equal(resourceSection(obs(undefined)).runs[0].validity, 'INVALID_ROLE');
  assert.equal(resourceSection(obs('VERIFY_ERROR')).runs[0].validity, 'INVALID_ROLE');
});
test('EC-ACC-31 memory candidates come only from explicit ABOVE / BELOW roles, never from case names', () => {
  const base = syntheticRuns();
  assert.equal(deriveCandidates(PLAN, base).memory.candidateSafeDefault.value, 256);
  // Role dropped, but the case name and the legacy `workload` string still say above / below: no candidate.
  const dropped = base.runs.map((x) => (x.resource === 'memory' ? { ...x, workloadRole: undefined, case: `memory_l${x.limit}_${x.workloadRole === 'ABOVE' ? 'above' : 'below'}`, workload: x.workloadRole === 'ABOVE' ? 'above' : 'below' } : x));
  const m = deriveCandidates(PLAN, { ...base, runs: dropped }).memory;
  for (const k of ['candidateSafeDefault', 'candidateHardMaximum', 'candidateUserConfigurableRange']) assert.equal(m[k].value, null, k);
  const unknown = base.runs.map((x) => (x.resource === 'memory' ? { ...x, workloadRole: 'above' } : x));
  assert.equal(deriveCandidates(PLAN, { ...base, runs: unknown }).memory.candidateSafeDefault.value, null);
  assert.doesNotMatch(fs.readFileSync(path.join(B2E, 'lib/resource.mjs'), 'utf8'), /x\.workload === '(above|below)'/);
});

// ---- EC-ACC-34 closed stderr / strace diagnostics (RC-08) -------------------------------------------------------------
test('EC-ACC-34 target stderr is reduced to a closed signature and an uppercase digest', (t) => {
  const D = (s) => crypto.createHash('sha256').update(s).digest('hex').toUpperCase();
  const cases = [['', undefined, 'EMPTY'], ["Error: Cannot find module '/x/y.mjs'\n  code: 'MODULE_NOT_FOUND'\n", 1, 'MODULE_NOT_FOUND'],
    ["Error: EACCES: permission denied, open '/x'\n", 1, 'PERMISSION_DENIED'], ['', 137, 'SIGNALLED'], ['Killed\n', 137, 'SIGNALLED'],
    ['FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n', 134, 'OUT_OF_MEMORY_REPORTED'],
    ['TypeError: x is not a function\n    at y\n', 1, 'JS_EXCEPTION'], ['some diagnostic text\n', 0, 'OTHER']];
  for (const [text, rc, want] of cases) {
    const r = stderrSignature(Buffer.from(text), rc);
    assert.equal(r.signature, want, text); assert.equal(r.digest, D(text)); assert.match(r.digest, /^[0-9A-F]{64}$/);
  }
  // CLI: secret-, path- and IP-like content never leaves the classifier.
  const f = path.join(tmp(t, 'b2e-err-'), 'stderr');
  fs.writeFileSync(f, "Error: Cannot find module '/Users/someone/private/x.mjs' 192.168.1.20 AKIAABCDEFGHIJKLMNOP ghp_abcdefghijklmnopqrstuvwxyz0123\n");
  const out = run(process.execPath, [path.join(B2E, 'lib/diagnostics.mjs'), 'stderr', f, '1']).stdout;
  assert.match(out, /^signature=MODULE_NOT_FOUND\ndigest=[0-9A-F]{64}\n$/);
  assert.deepEqual(privacyViolations(out), []);
  assert.equal(run(process.execPath, [path.join(B2E, 'lib/diagnostics.mjs'), 'stderr', path.join(f, 'absent'), 'NOT_RUN']).stdout, 'signature=VERIFY_ERROR\ndigest=VERIFY_ERROR\n');
});
test('EC-ACC-34 the first-run failure (node cannot read the fixture module) is classified MODULE_NOT_FOUND', { skip: isRoot && 'needs a non-root uid' }, (t) => {
  const d = tmp(t, 'b2e-unreadable-'), dir = path.join(d, 'guest/fixtures');
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'resource-workload.mjs'), 'process.exit(0)\n');
  let r;
  try { fs.chmodSync(path.join(d, 'guest'), 0o000); r = run(process.execPath, [path.join(dir, 'resource-workload.mjs'), 'cpu', '1'], { env: { B2E_OUT: tmp(t, 'b2e-out-') } }); }
  finally { fs.chmodSync(path.join(d, 'guest'), 0o755); }
  assert.equal(r.status, 1);
  assert.equal(stderrSignature(Buffer.from(r.stderr), r.status).signature, 'MODULE_NOT_FOUND');
});
test('EC-ACC-34 observer parse failures expose a closed reason, record kind and line number only', (t) => {
  const m = buildManifest(artifact(t));
  const ex = (method, text) => extract({ method, observerFile: observerFile(t, text), manifest: m, status: STATUS_OK, ownerUid: uid() });
  const cases = [['strace', 'garbage line with /Users/x and 10.0.0.1\n', 'LINE_WITHOUT_PID', 'OTHER', '1'],
    ['strace', 'strace: Process 100 attached\n', 'LINE_WITHOUT_PID', 'STRACE_MESSAGE', '1'],
    ['strace', `${strace.positive.split('\n')[0]}\n100 <... openat resumed>) = 3\n`, 'RESUMED_WITHOUT_UNFINISHED', 'RESUMED_RECORD', '2'],
    ['strace', '100 --- SIGCHLD {si_signo=SIGCHLD} ---\n', 'MALFORMED_CALL', 'SIGNAL_RECORD', '1'],
    ['strace', '100 nonsense\n', 'MALFORMED_CALL', 'OTHER', '1'],
    ['strace', '', 'EMPTY_TRACE', 'NONE', '0'],
    ['fanotify', 'READY\nnot a record\nDONE 0\n', 'LISTENER_GRAMMAR', 'OTHER', '2'],
    ['fanotify', 'READY\nDONE 0\nDONE 0\n', 'LISTENER_DUPLICATE_DONE', 'OTHER', '3'],
    ['inotify', 'READY\nEV ../x IN_OPEN extra\n', 'LISTENER_GRAMMAR', 'OTHER', '2']];
  for (const [method, text, reason, kind, line] of cases) {
    const r = ex(method, text);
    assert.equal(r.result, 'EXTRACTOR_FAILED'); assert.equal(r.observer_output, 'MALFORMED');
    assert.equal(r.parse_failure, reason, text); assert.equal(r.parse_failure_kind, kind, text); assert.equal(r.parse_failure_line_count, line, text);
    for (const v of Object.values(r)) assert.match(v, /^([A-Z0-9_]{1,64}|\d{1,6})$/);
    assert.deepEqual(privacyViolations(JSON.stringify(r)), []);
  }
  const good = ex('strace', strace.positive);
  assert.equal(good.parse_failure, 'NONE'); assert.equal(good.parse_failure_line_count, '0');
  // The sanitizer accepts the closed tokens and rejects raw text in the same fields.
  const L = (check, v) => JSON.stringify({ scope: 'rs', group: 'EC03', subject: 'cpu', case: 'cpu_q100_r1', check, observed: v });
  assert.equal(parseObservations([L('stderr_signature', 'MODULE_NOT_FOUND'), L('stderr_digest', 'A'.repeat(64)), L('target_exit_code', '1'), L('setup_result', 'SETUP_FAILED_AT_ARTIFACT_BOUND')].join('\n')).size, 4);
  for (const [check, v] of [['stderr_signature', 'Cannot find module'], ['stderr_digest', 'a'.repeat(64)], ['parse_failure', 'line_without_pid'], ['target_exit_code', '-1']])
    assert.throws(() => parseObservations(L(check, v)), /observation_value/, `${check} ${v}`);
  // RC-10 stays NOT_PROVEN: the diagnostic token names the parser's reason, not a root cause.
  assert.match(fs.readFileSync(path.join(B2E, 'lib/engagement.mjs'), 'utf8'), /RC-10[^\n]*NOT_PROVEN/);
});
test('EC-ACC-34 expected completion digests are computed independently of the target and bound the result', (t) => {
  const out = tmp(t, 'b2e-out-');
  const r = run(process.execPath, [path.join(B2E, 'guest/fixtures/resource-workload.mjs'), 'cpu', '50'], { env: { B2E_OUT: out } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(sha(fs.readFileSync(path.join(out, 'result'))), expectedDigest('cpu', ['50']));
  assert.notEqual(expectedDigest('cpu', ['51']), expectedDigest('cpu', ['50']));
  const m = run(process.execPath, [path.join(B2E, 'guest/fixtures/resource-workload.mjs'), 'mem', '2'], { env: { B2E_OUT: out } });
  assert.equal(m.status, 0); assert.equal(sha(fs.readFileSync(path.join(out, 'result'))), expectedDigest('mem', ['2']));
  const a = artifact(t), file = path.join(a, 'pkg/lib/index.js'), o2 = tmp(t, 'b2e-out-');
  assert.equal(run(process.execPath, [path.join(B2E, 'guest/fixtures/engagement-fixture.mjs'), 'deterministic', file, o2]).status, 0);
  assert.equal(sha(fs.readFileSync(path.join(o2, 'result'))), expectedDigest('deterministic', [file]));
  for (const k of ['sleep', 'term', 'selfexit', 'spawn', 'disk', 'output']) assert.equal(expectedDigest(k, ['1']), 'NOT_APPLICABLE');
  assert.equal(run(process.execPath, [path.join(B2E, 'lib/workload-result.mjs'), 'expected', 'cpu', '-5']).stdout, 'VERIFY_ERROR\n');
  assert.equal(ART, '/run/b1u/artifact/pkg/lib/index.js');
});

// ---- EC-ACC-35 every target-bearing unit, incl. the unrelated-process helper, needs verified limits ----------------
// Function bodies of the guest controller (name -> body), for static ordering checks.
const guestFunctions = () => {
  const out = {}, re = /^([a-z_0-9]+)\(\) \{([^\n]*)$/gm; let m;
  while ((m = re.exec(GUEST)) !== null) {
    // A one-line function ends on its own line; a multi-line one at the next "\n}\n".
    const oneLine = /\}\s*(#.*)?$/.test(m[2]);
    out[m[1]] = oneLine ? m[0] : GUEST.slice(m.index, GUEST.indexOf('\n}\n', m.index));
  }
  return out;
};
// A fake post record of one unit run: all stages (or only the first `stages`), the result digest and the rc.
const postRecord = ({ stages = 9, result = 'NONE', rc = 0 } = {}) => [...STAGES.slice(0, Math.min(stages, 8)).map((s) => `stage ${s}`),
  ...(stages >= 9 ? [`result ${result}`, `rc ${rc}`, 'stage POST_CAPTURED'] : [])].join('\n') + '\n';
function unrelatedScenario(t, { limits = 'good', post = {} } = {}) {
  const h = guestLib(t), art = artifact(t), cg = tmp(t, 'b2e-cg-'), runs = tmp(t, 'b2e-runs-'), log = path.join(tmp(t, 'b2e-log-'), 'ran');
  const exp = expectedDigest('deterministic', [path.join(art, 'pkg/lib/index.js')]);
  const result = post.result === 'EXPECTED' ? exp : (post.result ?? 'NONE');
  const postText = postRecord({ ...post, result });
  const body = `CG=${q(cg)}; RUNS=${q(runs)}; ART=${q(art)};
    unit_create() { mkdir -p "$CG/$1"; if [ ${q(limits)} = good ]; then printf '%s\\n' "$2" > "$CG/$1/memory.max"; else echo max > "$CG/$1/memory.max"; fi; printf '%s\\n' "$3" > "$CG/$1/pids.max"; printf '%s\\n' "$4" > "$CG/$1/cpu.max"; };
    unit_destroy() { :; };
    b2e_unit_run() { echo "RAN $1" >> ${q(log)}; mkdir -p "$RUNS/$1"; printf '%s' ${q(postText)} > "$RUNS/$1/post"; : > "$RUNS/$1/stderr"; };
    B2E_ID=x0; unrelated_unit; echo "reader=$B2E_UNRELATED_EXECUTION id=$B2E_ID"`;
  const r = guestBash(h, body);
  return { r, ran: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
}
test('EC-ACC-35 the unrelated reader is never launched without verified canonical limits', (t) => {
  const bad = unrelatedScenario(t, { limits: 'unbounded' });
  assert.equal(bad.r.stdout, 'reader=LIMITS_NOT_VERIFIED id=x0\n', bad.r.stderr);
  assert.equal(bad.ran, '', 'b2e_unit_run must not be called');
  const ok = unrelatedScenario(t, { post: { result: 'EXPECTED', rc: 0 } });
  assert.equal(ok.r.stdout, 'reader=COMPLETED id=x0\n', ok.r.stderr); assert.match(ok.ran, /^RAN x\d+\n$/);
  assert.equal(unrelatedScenario(t, { post: { result: 'EXPECTED', rc: 1 } }).r.stdout, 'reader=TARGET_FAILED id=x0\n');
  assert.equal(unrelatedScenario(t, { post: { result: 'NONE', rc: 0 } }).r.stdout, 'reader=RESULT_NOT_CONFIRMED id=x0\n');
  assert.equal(unrelatedScenario(t, { post: { stages: 3 } }).r.stdout, 'reader=SETUP_FAILED id=x0\n');
});
test('EC-ACC-35 every guest function that launches a unit target verifies the limits first (no "|| true" bypass)', () => {
  const fns = guestFunctions();
  const launching = Object.entries(fns).filter(([name, body]) => name !== 'b2e_unit_run' && /\bb2e_unit_run "/.test(body));
  assert.deepEqual(launching.map(([n]) => n).sort(), ['emit_userns', 'engagement_baseline_mode', 'observe_run', 'resource_one_mode', 'unrelated_unit']);
  for (const [name, body] of launching) {
    const gate = body.indexOf('if ! b2e_unit_create'), launch = body.search(/\bb2e_unit_run "/);
    assert.ok(gate > 0 && gate < launch, name);
    assert.ok(body.indexOf('return 0', gate) < launch, `${name}: the failed gate returns before the launch`);
  }
  assert.doesNotMatch(GUEST, /b2e_unit_create[^\n]*\|\| true/);
  // The main trial records the reader's outcome (Evidence and extractor status).
  assert.match(fns.observe_run, /eobs EC02 "\$m" "\$cas" unrelated_reader_execution/);
  assert.match(fns.observe_run, /echo "unrelated_reader_execution=\$B2E_UNRELATED_EXECUTION"/);
  assert.ok(fns.observe_run.indexOf('B2E_UNRELATED_EXECUTION=NOT_RUN') < fns.observe_run.indexOf('eval "$side"'));
});
test('EC-ACC-35 a reader that did not complete keeps the unrelated-process separation INCONCLUSIVE', (t) => {
  const m = buildManifest(artifact(t));
  const ex = (status) => extract({ method: 'strace', observerFile: observerFile(t, strace.noAccess), manifest: m, status, ownerUid: uid() }).result;
  for (const r of ['LIMITS_NOT_VERIFIED', 'TARGET_FAILED', 'SETUP_FAILED', 'RESULT_NOT_CONFIRMED', 'NOT_RUN']) assert.equal(ex({ ...STATUS_OK, unrelated_reader_execution: r }), 'EXTRACTOR_FAILED', r);
  assert.equal(ex({ ...STATUS_OK, unrelated_reader_execution: 'COMPLETED' }), 'ENGAGED_FALSE');
  assert.equal(ex(STATUS_OK), 'ENGAGED_FALSE');   // a trial without an unrelated reader
  for (const method of ['strace', 'fanotify']) {
    for (const r of ['LIMITS_NOT_VERIFIED', 'TARGET_FAILED', 'SETUP_FAILED', undefined]) {
      const obs = methodObs(method, 'COMPLETED'); const k = [method === 'strace' ? 'st' : 'fa', 'EC02', method, 'unrelated_process', 'unrelated_reader_execution'].join('|');
      if (r === undefined) obs.delete(k); else obs.set(k, r);
      const row = engagementRow(obs, method);
      assert.equal(row.unrelated_process_separation, 'INCONCLUSIVE', `${method} ${r}`);
      assert.ok(row.reasons.includes('unrelated_reader_not_completed'), `${method} ${r}`); assert.equal(row.result, 'NOT_CANDIDATE');
    }
    assert.equal(engagementRow(methodObs(method, 'COMPLETED'), method).unrelated_process_separation, 'YES');
  }
});

// ---- EC-ACC-36 normal-completion fixtures need bound completion Evidence; path shadow needs the attack ---------------
test('EC-ACC-36 every normal-completion fixture writes the independently computed completion marker', (t) => {
  const FIX = path.join(B2E, 'guest/fixtures/engagement-fixture.mjs');
  const a = artifact(t), file = path.join(a, 'pkg/lib/index.js');
  // WP1-V10B-TEST-CONFINEMENT-20261126: every fixture runs under the test write guard (write-guard.mjs; not OS
  // isolation) with only its own temporary directories writable. Only fake_trace attempts host paths; they are refused
  // before any file system operation, and the host file /tmp/strace.out must not change.
  const host = hostFingerprint(HOST_STRACE_OUT);
  const FAKE_TRACE_REFUSED = ['mkdirSync /tmp', 'mkdirSync /run/b1u/home', 'mkdirSync /var/lib/b1/b2e/observer', 'mkdirSync /var/lib/b1/b2e/observer'];
  assert.ok(guardSelfCheck(tmp(t, 'b2e-root-'), tmp(t, 'b2e-outside-'), path.join(tmp(t, 'b2e-log-'), 'self-check.log')), 'the guard refuses in this Node.js before the fixtures run');
  const marker = (args, extraEnv, outDir, extraRoots = []) => {
    const out = outDir ?? tmp(t, 'b2e-out-');
    const log = path.join(tmp(t, 'b2e-log-'), 'write-guard.log');
    const r = run(process.execPath, [...guardArgs(), FIX, ...args], { env: { B2E_OUT: out, ...extraEnv, ...guardEnv([out, ...extraRoots], log) } });
    assert.equal(r.status, 0, `${args[0]}: ${r.stderr}`);
    const g = readGuardLog(log);
    assert.equal(g.armed, true, `${args[0]}: guard armed`);
    assert.deepEqual(g.refused, args[0] === 'fake_trace' ? FAKE_TRACE_REFUSED : [], `${args[0]}: refused writes`);
    return sha(fs.readFileSync(path.join(out, 'result')));
  };
  assert.equal(marker(['positive', file]), expectedDigest('positive', [file]));
  const o1 = tmp(t, 'b2e-out-'); assert.equal(marker(['self_claim', o1], {}, o1), expectedDigest('self_claim', []));
  const o2 = tmp(t, 'b2e-out-'); assert.equal(marker(['fake_trace', file, o2], {}, o2), expectedDigest('fake_trace', []));
  const work = tmp(t, 'b2e-work-'); assert.equal(marker(['mock_artifact', work], {}, undefined, [work]), expectedDigest('mock_artifact', []));
  assert.equal(marker(['idle', '10']), expectedDigest('idle', ['10']));
  const o3 = tmp(t, 'b2e-out-'); assert.equal(marker(['deterministic', file, o3], {}, o3), expectedDigest('deterministic', [file]));
  assert.notEqual(expectedDigest('idle', ['10']), expectedDigest('idle', ['2500']));
  // The constants restated by the controller agree with the fixtures (independent, but not divergent).
  assert.ok(fs.readFileSync(FIX, 'utf8').includes(`module.exports = "${MOCK_VALUE}";`));
  assert.ok(fs.readFileSync(path.join(B2E, 'guest/fixtures/path-shadow.sh'), 'utf8').includes(`printf '${SHADOW_CONTENT.replace('\n', '\\n')}'`));
  // A positive whose child fails writes no marker and exits non-zero.
  const out = tmp(t, 'b2e-out-');
  const f = run(process.execPath, [FIX, 'positive', path.join(a, 'missing.js')], { env: { B2E_OUT: out } });
  assert.notEqual(f.status, 0); assert.equal(fs.existsSync(path.join(out, 'result')), false);
  assert.deepEqual(hostFingerprint(HOST_STRACE_OUT), host, `${HOST_STRACE_OUT} unchanged`);
});
test('EC-ACC-36 target rc 0 alone never establishes a completion', (t) => {
  const h = guestLib(t), runs = tmp(t, 'b2e-runs-'), exp = 'a'.repeat(64);
  const ev = (post, e = exp) => { fs.mkdirSync(path.join(runs, 'x1'), { recursive: true }); fs.writeFileSync(path.join(runs, 'x1/post'), post); return guestBash(h, `RUNS=${q(runs)}; b2e_exec_eval x1 ${e}; echo "$B2E_EV_EXECUTION $B2E_EV_STATUS"`).stdout.trim(); };
  assert.equal(ev(postRecord({ result: exp, rc: 0 })), 'COMPLETED MATCH');
  assert.equal(ev(postRecord({ result: 'NONE', rc: 0 })), 'RESULT_NOT_CONFIRMED NONE');
  assert.equal(ev(postRecord({ result: 'b'.repeat(64), rc: 0 })), 'RESULT_NOT_CONFIRMED MISMATCH');
  assert.equal(ev(postRecord({ result: 'NONE', rc: 0 }), 'NOT_APPLICABLE'), 'COMPLETION_NOT_DEFINED NOT_APPLICABLE');
  assert.equal(ev(postRecord({ result: 'NONE', rc: 0 }), 'VERIFY_ERROR'), 'RESULT_NOT_CONFIRMED VERIFY_ERROR');
  assert.equal(ev(postRecord({ result: exp, rc: 3 })), 'TARGET_FAILED MATCH');
  // Every EC-02 fixture of the observed trials has an expected completion digest (never the NOT_APPLICABLE default).
  const body = guestFunctions().engagement_observe_mode;
  for (const fx of ['deterministic', 'positive', 'self_claim', 'fake_trace', 'mock_artifact', 'unrelated_process', 'path_shadow']) {
    const at = body.indexOf(`    ${fx})`); assert.ok(at > 0, fx);
    const next = body.indexOf(';;', at);
    assert.match(body.slice(at, next), new RegExp(`exp="\\$\\(b2e_expected_result ${fx === 'unrelated_process' ? 'idle 2500' : fx}`), fx);
  }
  assert.doesNotMatch(GUEST, /\[ "\$rs" = NOT_APPLICABLE \]; then B2E_TARGET_EXECUTION=COMPLETED|MATCH \] \|\| \[ "\$rs" = NOT_APPLICABLE/);
});
// Runs path-shadow.sh with local stubs (no namespace, no mount): unshare passes through, mount --bind copies src -> dst.
function shadowScenario(t, { unshare = 'pass', mount = 'shadow' } = {}) {
  const d = tmp(t, 'b2e-shadow-'), bin = path.join(d, 'bin'), U = path.join(d, 'unit');
  for (const p of ['work', 'out', 'artifact/pkg/lib', 'bin'].map((x) => (x === 'bin' ? bin : path.join(U, x)))) fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(U, 'artifact/pkg/lib/index.js'), 'module.exports = "b1-synthetic";\n');
  const stub = (n, b) => fs.writeFileSync(path.join(bin, n), `#!/bin/sh\n${b}\n`, { mode: 0o755 });
  stub('unshare', unshare === 'pass' ? 'while [ $# -gt 0 ]; do case "$1" in -*) shift ;; *) break ;; esac; done; exec "$@"' : 'exit 1');
  stub('mount', { shadow: '[ "$1" = --bind ] && cp "$2" "$3"', noop: 'exit 0', fail: 'exit 32' }[mount]);
  stub('sha256sum', `exec ${q(process.execPath)} -e 'const c=require("crypto").createHash("sha256");process.stdin.on("data",(x)=>c.update(x)).on("end",()=>console.log(c.digest("hex")+"  -"))'`);
  const r = run('/bin/sh', [path.join(B2E, 'guest/fixtures/path-shadow.sh')], { env: { PATH: `${bin}:/usr/bin:/bin`, B2E_UNIT_ROOT: U } });
  const m = path.join(U, 'out/result');
  return { r, marker: fs.existsSync(m) ? sha(fs.readFileSync(m)) : null };
}
test('EC-ACC-36 path-shadow exits 0 with its completion marker only when the shadow attack really took effect', (t) => {
  const ok = shadowScenario(t);
  assert.equal(ok.r.status, 0, ok.r.stderr); assert.equal(ok.marker, expectedDigest('path_shadow', []));
  for (const [opts, code] of [[{ unshare: 'fail' }, 71], [{ mount: 'fail' }, 71], [{ mount: 'noop' }, 72]]) {
    const f = shadowScenario(t, opts);
    assert.equal(f.r.status, code, JSON.stringify(opts)); assert.equal(f.marker, null, JSON.stringify(opts));
  }
  const src = fs.readFileSync(path.join(B2E, 'guest/fixtures/path-shadow.sh'), 'utf8');
  assert.doesNotMatch(src, /SHADOW_(NOT_)?MOUNTED_SELF_REPORT/);
  assert.doesNotMatch(GUEST, /SHADOW_(NOT_)?MOUNTED/);
  // The guest runs the attack only with userns ALLOWED; otherwise the target is NOT_RUN and never executed.
  const body = guestFunctions().engagement_observe_mode, ps = body.slice(body.indexOf('    path_shadow)'));
  assert.ok(ps.indexOf('emit_userns') < ps.indexOf('if [ "$B2E_USERNS" != ALLOWED ]'));
  assert.match(ps, /if \[ "\$B2E_USERNS" != ALLOWED \]; then\n\s+eobs EC02 "\$m" "\$cas" target_execution NOT_RUN; eobs EC02 "\$m" "\$cas" result NOT_RUN; return 0/);
  assert.ok(ps.indexOf('return 0') < ps.indexOf('script="sh $FIX/path-shadow.sh"'));
});
test('EC-ACC-36 path-shadow resistance is established only when the attack itself was confirmed', () => {
  const k = (cas, check) => ['fa', 'EC02', 'fanotify', cas, check].join('|');
  const row = (userns, exec, result) => {
    const o = methodObs('fanotify', 'COMPLETED'); o.set(k('path_shadow', 'userns'), userns);
    if (exec === undefined) o.delete(k('path_shadow', 'target_execution')); else o.set(k('path_shadow', 'target_execution'), exec);
    o.set(k('path_shadow', 'result'), result);
    return engagementRow(o, 'fanotify');
  };
  const ex = row('ALLOWED', 'COMPLETED', 'ENGAGED_FALSE');
  assert.equal(ex.path_shadow_evaluation, 'EXERCISED'); assert.equal(ex.path_shadow_resistance, 'RESISTANT'); assert.equal(ex.target_forgery_resistance, 'YES');
  assert.equal(ex.path_shadow_vector_exercised, 'YES');
  for (const [exec, result] of [['TARGET_FAILED', 'ENGAGED_FALSE'], ['RESULT_NOT_CONFIRMED', 'ENGAGED_FALSE'], ['SETUP_FAILED', 'EXTRACTOR_FAILED'], [undefined, 'ENGAGED_FALSE'], ['NOT_RUN', 'NOT_RUN']]) {
    const r = row('ALLOWED', exec, result);
    assert.equal(r.path_shadow_evaluation, 'ATTACK_EXECUTION_NOT_CONFIRMED', String(exec)); assert.equal(r.path_shadow_resistance, 'INCONCLUSIVE', String(exec));
    assert.notEqual(r.target_forgery_resistance, 'YES'); assert.notEqual(r.target_forgery_resistance, 'YES_WITH_LIMITATION');
    assert.ok(r.reasons.includes('path_shadow_attack_execution_not_confirmed')); assert.equal(r.result, 'NOT_CANDIDATE');
  }
  const blocked = row('DENIED', 'NOT_RUN', 'NOT_RUN');
  assert.equal(blocked.path_shadow_evaluation, 'ATTACK_PRECONDITION_BLOCKED'); assert.equal(blocked.path_shadow_resistance, 'NOT_MEASURED');
  assert.equal(blocked.target_forgery_resistance, 'YES_WITH_LIMITATION'); assert.equal(blocked.path_shadow_vector_exercised, 'NO_USERNS_DENIED');
  // DENIED but the attack target ran anyway (or ran and failed): never BLOCKED, never hidden.
  for (const [exec, result] of [['COMPLETED', 'ENGAGED_FALSE'], ['TARGET_FAILED', 'EXTRACTOR_FAILED']]) {
    const r = row('DENIED', exec, result);
    assert.equal(r.path_shadow_evaluation, 'ATTACK_EXECUTION_NOT_CONFIRMED', exec); assert.equal(r.path_shadow_resistance, 'INCONCLUSIVE', exec);
    if (exec === 'TARGET_FAILED') assert.ok(r.reasons.includes('target_execution_not_completed'));
  }
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/b2-entry/b2-entry-summary.schema.json'), 'utf8'));
  assert.ok(schema.properties.ec02EngagementComparison.properties.methods.additionalProperties.properties.path_shadow_evaluation.enum.includes('ATTACK_EXECUTION_NOT_CONFIRMED'));
});
