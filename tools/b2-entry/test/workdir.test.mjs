// EC-ACC-51 Positive child CWD hypothesis (third smoke run b2e-smoke-20261105T014432Z-62762, harness a783982). Both
// positive fixtures failed with a non-zero child exit / PERMISSION_DENIED while the controller cwd the unit inherited was
// not accessible to the target uid (childCwdAccess INACCESSIBLE). H-A1 stays NOT_PROVEN for Node.js itself; the
// authorized minimal patch makes the unit work directory the target's cwd and checks it as the target uid inside the
// unit. No network, no Lima, no VM: the rendered inner unit script runs with local stubs for its privileged commands,
// and the unit work directory is mapped to a local directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expectedDigest } from '../lib/workload-result.mjs';
import { ENGAGEMENT_PLAN, engagementRow } from '../sanitize-evidence.mjs';
import { B2E, ROOT, run, sha, tmp } from './support.mjs';

const GUEST_FILE = path.join(B2E, 'guest/entry-guest.sh');
const GUEST = fs.readFileSync(GUEST_FILE, 'utf8');
const FIXTURE = path.join(B2E, 'guest/fixtures/engagement-fixture.mjs');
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
const innerScript = (h) => { const r = guestBash(h, 'TARGET_USER=b1target; B1_CGROUPNS=NO; b2e_inner 64'); assert.equal(r.status, 0, r.stderr); return r.stdout; };
// The inner script as it was before EC-ACC-51 (no cd, no work directory check): the target inherits the caller's cwd.
const WORKDIR_STEP = /cd \/run\/b1u\/work\nif setpriv [^\n]*\nelse echo "workdir_access INACCESSIBLE" >&9; exit 91; fi\n/;
const withoutWorkdirStep = (s) => { assert.match(s, WORKDIR_STEP); return s.replace(WORKDIR_STEP, ''); };

// Runs a rendered inner script from the caller cwd `from`, with stubs for mount / mkdir / chown / hostname / df and a
// setpriv stub that drops its own options (the identity change cannot be exercised without root).
function runInner(t, script, { from, work, target }) {
  const d = tmp(t, 'b2e-wd-'), bin = path.join(d, 'bin'), runs = path.join(d, 'runs'), id = 'x1';
  fs.mkdirSync(bin); fs.mkdirSync(path.join(runs, id), { recursive: true });
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  for (const n of ['mount', 'mkdir', 'chown', 'hostname']) stub(n, 'exit 0');
  stub('df', 'echo "Filesystem 1024-blocks Used Available Capacity Mounted"; echo "tmpfs 65536 0 65536 0% $3"');
  stub('setpriv', 'while [ $# -gt 0 ] && [ "$1" != env ]; do shift; done; exec "$@"');
  const post = path.join(runs, id, 'post');
  const r = run('/bin/sh', ['-c', script.replaceAll('/run/b1u/work', work), target, post], { cwd: from, env: { PATH: `${bin}:/usr/bin:/bin` } });
  fs.writeFileSync(path.join(runs, id, 'stderr'), '');
  return { r, runs, id, post: fs.existsSync(post) ? fs.readFileSync(post, 'utf8') : '' };
}
// A caller cwd that the "target" can enter but not read (mode 0100), standing in for the controller cwd of the smoke run.
// Restricted directories get their mode back before their parent is removed (one cleanup hook, in that order).
function restrictedDir(t, name, mode) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'b2e-rd-'))), c = path.join(d, name);
  fs.mkdirSync(c); fs.chmodSync(c, mode);
  t.after(() => { fs.chmodSync(c, 0o700); fs.rmSync(d, { recursive: true, force: true }); });
  return c;
}
const inaccessibleCwd = (t) => restrictedDir(t, 'controller-cwd', 0o100);
const stages = (post) => post.split('\n').filter((l) => l.startsWith('stage ')).map((l) => l.slice(6));
const execObs = (h, x) => {
  const r = guestBash(h, `RUNS=${q(x.runs)}; b2e_exec_obs EC02 strace positive ${x.id} NOT_APPLICABLE; echo "exec=$B2E_TARGET_EXECUTION"`);
  assert.equal(r.status, 0, r.stderr);
  const o = Object.fromEntries(r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => { const j = JSON.parse(l); return [j.check, j.observed]; }));
  return { ...o, exec: /exec=(\S+)/.exec(r.stdout)[1] };
};
// A cwd-dependent stand-in target: it needs a readable, writable cwd (as a relative-path consumer would).
const CWD_TARGET = 'ls . > /dev/null && : > ./b2e-cwd-probe && pwd -P';

test('EC-ACC-51 H-A1 (synthetic): an inherited unreadable cwd fails a cwd-dependent target; the unit work dir fixes it', (t) => {
  const h = guestLib(t), from = inaccessibleCwd(t), work = fs.realpathSync(tmp(t, 'b2e-work-'));
  // Before EC-ACC-51: the target inherits the caller's unreadable cwd and fails (the setup itself completes).
  const old = runInner(t, withoutWorkdirStep(innerScript(h)), { from, work, target: CWD_TARGET });
  assert.notEqual(old.r.status, 0); assert.ok(stages(old.post).includes('POST_CAPTURED'));
  assert.equal(execObs(h, old).exec, 'TARGET_FAILED');
  // With EC-ACC-51: the same target, launched from the same unreadable cwd, runs in the unit work directory.
  const now = runInner(t, innerScript(h), { from, work, target: CWD_TARGET });
  assert.equal(now.r.status, 0, now.r.stderr); assert.equal(now.r.stdout.trim(), work);
  assert.match(now.post, /^workdir_access ACCESSIBLE$/m);
  const o = execObs(h, now);
  assert.equal(o.setup_result, 'SETUP_COMPLETE'); assert.equal(o.target_workdir_access, 'ACCESSIBLE');
  assert.ok(fs.existsSync(path.join(work, 'b2e-cwd-probe')));
});
test('EC-ACC-51 the positive fixture child exits 0 in the work directory, with its independent completion digest', (t) => {
  const h = guestLib(t), from = inaccessibleCwd(t), work = fs.realpathSync(tmp(t, 'b2e-work-'));
  const a = fs.realpathSync(tmp(t, 'b2e-art-')), out = fs.realpathSync(tmp(t, 'b2e-out-'));
  fs.mkdirSync(path.join(a, 'pkg/lib'), { recursive: true }); fs.writeFileSync(path.join(a, 'pkg/lib/index.js'), 'module.exports = "b1-synthetic";\n');
  const file = path.join(a, 'pkg/lib/index.js');
  const x = runInner(t, innerScript(h), { from, work, target: `B2E_OUT=${q(out)} exec ${q(process.execPath)} ${q(FIXTURE)} positive ${q(file)}` });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(fs.readFileSync(path.join(out, 'child.diag'), 'utf8'), 'status 0\nsignal NONE\nerror NONE\n');
  assert.equal(sha(fs.readFileSync(path.join(out, 'result'))), expectedDigest('positive', [file]));
  // The deterministic baseline fixture is unaffected (absolute paths only).
  const o2 = fs.realpathSync(tmp(t, 'b2e-out-'));
  const b = runInner(t, innerScript(h), { from, work, target: `exec ${q(process.execPath)} ${q(FIXTURE)} deterministic ${q(file)} ${q(o2)}` });
  assert.equal(b.r.status, 0, b.r.stderr);
  assert.equal(sha(fs.readFileSync(path.join(o2, 'result'))), expectedDigest('deterministic', [file]));
});
test('EC-ACC-51 a work directory that cannot be entered, read or verified fails closed before the target starts', (t) => {
  const h = guestLib(t), from = inaccessibleCwd(t), d = fs.realpathSync(tmp(t, 'b2e-work-'));
  const target = 'echo TARGET_RAN; exit 0';
  // (1) not readable by the target uid (mode 0100): the check fails -> workdir_access INACCESSIBLE.
  const unreadable = restrictedDir(t, 'unreadable', 0o100);
  // (2) missing: the cd fails under set -e -> no workdir_access line.
  // (3) a symlink: the real cwd is not the work directory -> INACCESSIBLE.
  const real = path.join(d, 'real'); fs.mkdirSync(real); const link = path.join(d, 'link'); fs.symlinkSync(real, link);
  for (const [work, access] of [[unreadable, 'INACCESSIBLE'], [path.join(d, 'missing'), 'UNKNOWN'], [link, 'INACCESSIBLE']]) {
    const x = runInner(t, innerScript(h), { from, work, target });
    assert.notEqual(x.r.status, 0, work); assert.doesNotMatch(x.r.stdout, /TARGET_RAN/, work);
    assert.deepEqual(stages(x.post), ['INNER_START', 'TMPFS_READY'], work);
    const o = execObs(h, x);
    assert.equal(o.setup_result, 'SETUP_FAILED_AT_UNIT_DIRS_READY', work); assert.equal(o.target_started, 'NO', work);
    assert.equal(o.exec, 'SETUP_FAILED', work); assert.equal(o.target_workdir_access, access, work);
    assert.equal(o.target_exit_code, 'NOT_RUN', work);
  }
});
test('EC-ACC-51 only the cwd changes: target identity, env, fd 9, mounts, cgroup, netns and observer are unchanged', () => {
  const tpl = GUEST.slice(GUEST.indexOf("B2E_INNER_TEMPLATE='"), GUEST.indexOf("exit $rc'"));
  // The target command line is exactly as before.
  assert.ok(tpl.includes('setpriv --reuid=@TU@ --regid=@TU@ --clear-groups --no-new-privs env -i PATH=/opt/b2e/node/bin:/usr/bin:/bin HOME=/run/b1u/home TMPDIR=/tmp LANG=C.UTF-8 TZ=UTC /bin/sh -c "$0" 9>&-\n'));
  // The work directory check runs with the same identity and restrictions (fd 9 closed, env -i) and only tests.
  assert.match(tpl, /if setpriv --reuid=@TU@ --regid=@TU@ --clear-groups --no-new-privs env -i PATH=\/usr\/bin:\/bin \/bin\/sh -c '"'"'\[ "\$\(pwd -P\)" = \/run\/b1u\/work \] && \[ -r \. \] && \[ -w \. \] && \[ -x \. \]'"'"' 9>&-; then echo "workdir_access ACCESSIBLE" >&9\n/);
  // The step sits inside UNIT_DIRS_READY, after the work directory is created and chowned, before the artifact bind.
  const at = (s) => tpl.indexOf(s);
  assert.ok(at('chown @TU@:@TU@ /run/b1u/work') < at('cd /run/b1u/work') && at('cd /run/b1u/work') < at('echo "stage UNIT_DIRS_READY" >&9'));
  assert.ok(at('echo "stage UNIT_DIRS_READY" >&9') < at('mount --bind @ART@ /run/b1u/artifact'));
  // The mounts are the same set as before, the stage list is unchanged, and the launcher (cgroup.procs, netns,
  // unshare, tracer) has no directory change.
  assert.deepEqual(tpl.match(/^mount [^\n]*$/gm), ['mount -t tmpfs -o size=@SZ@m,mode=0755 tmpfs /run/b1u', 'mount --bind @ART@ /run/b1u/artifact',
    'mount -o remount,bind,ro /run/b1u/artifact', 'mount -t tmpfs -o size=1m,mode=0700 tmpfs @B1@']);
  assert.match(GUEST, /^B2E_STAGES="INNER_START TMPFS_READY UNIT_DIRS_READY ARTIFACT_BOUND CGROUP_VIEW_READY CONTROLLER_STATE_COVERED PRE_EXEC TARGET_RETURNED POST_CAPTURED"$/m);
  const launch = GUEST.slice(GUEST.indexOf('b2e_launch() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('b2e_launch() {')));
  assert.doesNotMatch(launch, /(^|\s)cd\s/m);
  assert.match(launch, /pre=\("\$\{B2E_STRACE:-strace\}" -f -q -y -e trace=open,openat,openat2,creat,execve,execveat -e signal=none -o "\$\{B2E_STRACE_OUT:-\$\{tracer#strace:\}\}" --\)/);
  assert.ok(launch.includes(`exec "\${pre[@]}" /bin/bash -c 'echo $$ > "$1/cgroup.procs" && exec ip netns exec "b1-$2" unshare --mount --pid --ipc --uts '"$cgflag"' --fork --mount-proc --propagation private /bin/sh -c "$3" "$4" "$5"'`));
  // The controller-cwd check of EC-ACC-50 is gone: the reported fact is the target's actual cwd.
  assert.doesNotMatch(GUEST, /child_cwd_access|b2e_cwd_access/);
  assert.match(GUEST, /eobs "\$g" "\$s" "\$c" target_workdir_access "\$wa"/);
});
test('EC-ACC-51 target_workdir_access is diagnostic only: it never makes a failed positive ENGAGED_TRUE', () => {
  const row = (child, wa) => {
    const m = new Map(); const set = (cas, c, v) => m.set(['st', 'EC02', 'strace', cas, c].join('|'), v);
    set('availability', 'available', 'YES'); set('path_shadow', 'userns', 'DENIED'); set('path_shadow', 'result', 'NOT_RUN'); set('path_shadow', 'target_execution', 'NOT_RUN');
    for (const f of Object.keys(ENGAGEMENT_PLAN.fixtures).filter((f) => f !== 'path_shadow')) { set(f, 'result', f === 'positive' ? 'ENGAGED_TRUE' : 'ENGAGED_FALSE'); set(f, 'target_execution', 'COMPLETED'); }
    set('unrelated_process', 'unrelated_reader_execution', 'COMPLETED'); set('positive', 'child_result', child); set('positive', 'target_workdir_access', wa);
    return engagementRow(m, 'strace');
  };
  assert.equal(row('CHILD_EXIT_0', 'ACCESSIBLE').fixtures.positive, 'ENGAGED_TRUE');
  assert.equal(row('CHILD_EXIT_0', 'ACCESSIBLE').fixtureDiagnostics.positive.targetWorkdirAccess, 'ACCESSIBLE');
  for (const wa of ['ACCESSIBLE', 'INACCESSIBLE', 'UNKNOWN']) assert.equal(row('CHILD_EXIT_NONZERO', wa).fixtures.positive, 'EXTRACTOR_FAILED', wa);
});
