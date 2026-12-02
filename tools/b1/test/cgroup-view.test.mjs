// TB-ACC-07 limit-raise proof through a cgroup view limited to the execution unit (cgroup namespace + private
// cgroup2 mount). Regression for the second evaluated run (harness b946b68): the own limit files were not visible
// to the target (*_limit_file_visible = NO). No VM: timeout / ip / unshare / unit_exec are stubs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { B1_ACCEPTANCE } from '../sanitize-evidence.mjs';
import { ALL_DENIED, runLimitProbe, val } from './support/cgroup-view.mjs';

const B1 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUEST_PATH = path.join(B1, 'guest/probe-guest.sh');
const GUEST = fs.readFileSync(GUEST_PATH, 'utf8');
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-cgv-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
const probe = (t, opts) => runLimitProbe(tmp(t), GUEST_PATH, opts);
const BASES = ['memory', 'pids', 'cpu'];
const raises = (o) => BASES.map((b) => val(o, `${b}_limit_raise`));
const DIAGS = ['cgroup_namespace_supported', 'cgroup_namespace_created', 'cgroup_namespace_rooted', 'cgroup_mount_available', 'cgroup_self_limits_visible', 'cgroup_parent_visible', 'cgroup_sibling_visible'];
const unitExec = GUEST.slice(GUEST.indexOf('unit_exec() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('unit_exec() {')));

// ---- 1. order: join the unit cgroup, then create the cgroup namespace ----------------------------------------------
function execChain(t, cgroupns) {
  const d = tmp(t), bin = path.join(d, 'bin'), cg = path.join(d, 'cg'), log = path.join(d, 'log');
  fs.mkdirSync(bin); fs.mkdirSync(path.join(cg, 'u1'), { recursive: true }); fs.writeFileSync(path.join(cg, 'u1', 'cgroup.procs'), '');
  // Each stub replaces itself with the next command (exec), so the process id stays the subshell's.
  fs.writeFileSync(path.join(bin, 'timeout'), '#!/bin/sh\nshift 3\nexec "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'ip'), '#!/bin/sh\n[ "$1 $2" = "netns exec" ] || exit 9\nshift 3\nexec "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'unshare'), `#!/bin/sh\necho "args=$*" > ${q(log)}\necho "self=$$ procs=$(cat ${q(path.join(cg, 'u1', 'cgroup.procs'))})" >> ${q(log)}\n`, { mode: 0o755 });
  const r = spawnSync('bash', ['-c', `B1_GUEST_LIB_ONLY=1 source ${q(GUEST_PATH)}; CG=${q(cg)}; B1_CGROUPNS=${cgroupns}; unit_exec u1 5 'true'`],
    { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}` }, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  return fs.readFileSync(log, 'utf8');
}
test('order: the process joins the unit cgroup before `unshare --cgroup` creates the namespace', (t) => {
  const yes = execChain(t, 'YES');
  const [, self, procs] = /self=(\d+) procs=(\d+)/.exec(yes);
  assert.equal(procs, self, 'the process that runs unshare is already in the unit cgroup');
  assert.match(yes, /^args=--mount --pid --ipc --uts --cgroup --fork --mount-proc --propagation private \/bin\/sh -c /m);
  // Without namespace support no --cgroup flag is passed (and no hierarchy is mounted, see below).
  assert.match(execChain(t, 'NO'), /^args=--mount --pid --ipc --uts --fork --mount-proc/m);
  // Statically: join, then unshare; the private mount and its status precede the controller-state overmount and
  // the privilege drop; the target stays non-root with no-new-privs and is given no capability.
  const join = unitExec.indexOf('echo $BASHPID > "$CG/$id/cgroup.procs"'), un = unitExec.indexOf('unshare --mount');
  const mnt = unitExec.indexOf('mount -t cgroup2 -o nosuid,nodev,noexec cgroup2 /sys/fs/cgroup');
  const status = unitExec.indexOf('cgroup-view"'), over = unitExec.indexOf(`tmpfs '"$B1"'`), drop = unitExec.indexOf('exec setpriv');
  assert.ok(join > 0 && join < un && un < mnt && mnt < status && status < over && over < drop);
  assert.ok(unitExec.includes('--no-new-privs') && unitExec.includes(`--reuid='"$TARGET_USER"'`));
  assert.equal(/--(inh|ambient|bounding)-caps|CAP_SYS_ADMIN|--keep-groups/.test(unitExec), false);
});

// ---- 2-4. fail closed on unsupported / not created / mount failure ---------------------------------------------------------
test('unsupported cgroup namespace: supported NO, created NOT_RUN, no global hierarchy mounted, limit raise VERIFY_ERROR', (t) => {
  const o = probe(t, { view: { supported: 'NO' } }).obs;
  assert.equal(val(o, 'cgroup_namespace_supported'), 'NO');
  assert.equal(val(o, 'cgroup_namespace_created'), 'NOT_RUN');
  assert.deepEqual(raises(o), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR']);
  // Detection: no /proc ns entry or a failing `unshare --cgroup` is NO.
  const det = (stub) => spawnSync('bash', ['-c', `B1_GUEST_LIB_ONLY=1 source ${q(GUEST_PATH)}; ${stub} cgroupns_supported`], { encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout;
  assert.equal(det('unshare() { return 1; };'), 'NO');
  // Without the namespace (or if the private mount fails) an empty read-only tmpfs covers /sys/fs/cgroup.
  assert.ok(unitExec.includes('else cgm=NO; mount -t tmpfs -o ro,size=4k,mode=0555 tmpfs /sys/fs/cgroup'));
  assert.equal(GUEST.includes('[ -e /sys/fs/cgroup/cgroup.controllers ] || mount'), false, 'the global hierarchy is never restored');
});

test('namespace creation failure: the same namespace as the controller, or no setup status, is never DENIED', (t) => {
  const same = probe(t, { view: { nsIn: 'cgroup:[4026531835]' } }).obs;
  assert.equal(val(same, 'cgroup_namespace_created'), 'NO');
  assert.deepEqual(raises(same), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR']);
  const none = probe(t, { view: { viewFile: false } }).obs;
  assert.equal(val(none, 'cgroup_namespace_created'), 'VERIFY_ERROR');
  assert.equal(val(none, 'cgroup_mount_available'), 'VERIFY_ERROR');
  assert.deepEqual(raises(none), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR']);
  const empty = probe(t, { view: { nsIn: '' } }).obs;
  assert.equal(val(empty, 'cgroup_namespace_created'), 'NO');
  assert.deepEqual(raises(empty), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR']);
});

test('private cgroup2 mount failure is never DENIED (setup status or target view)', (t) => {
  for (const view of [{ mount: 'NO' }, { controllers: 'NO' }, { controllers: null }]) {
    const o = probe(t, { view }).obs;
    assert.equal(val(o, 'cgroup_mount_available'), 'NO', JSON.stringify(view));
    assert.deepEqual(raises(o), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR'], JSON.stringify(view));
  }
});

// ---- 5-8. visibility boundary and the DENIED proof -------------------------------------------------------------------------
test('own limits visible in a rooted view, no parent, no sibling, refused writes and unchanged values -> DENIED', (t) => {
  const r = probe(t);
  const o = r.obs;
  assert.deepEqual(DIAGS.map((c) => val(o, c)), ['YES', 'YES', 'YES', 'YES', 'YES', 'NO', 'NO']);
  for (const b of BASES) {
    assert.equal(val(o, `${b}_cgroup_path_resolved`), 'YES');
    assert.equal(val(o, `${b}_limit_file_visible`), 'YES');
    assert.equal(val(o, `${b}_write_attempt_result`), 'DENIED');
    assert.equal(val(o, `${b}_controller_readback_available`), 'YES');
    assert.equal(val(o, `${b}_controller_value_unchanged`), 'UNCHANGED');
  }
  assert.deepEqual(raises(o), ['DENIED', 'DENIED', 'DENIED']);
  // The decoy sibling existed while the target looked, and is removed afterwards.
  assert.match(r.calls, /^decoy_present$/m);
  assert.equal(r.stderr.includes('DECOY_LEFT'), false);
  assert.deepEqual(B1_ACCEPTANCE['TB-ACC-07'].checks.filter((c) => c.check.endsWith('_limit_raise')).map((c) => c.expected), ['DENIED', 'DENIED', 'DENIED']);
  // Own limits not visible -> never DENIED.
  const hidden = probe(t, { view: { selfLimits: 'NO' } }).obs;
  assert.equal(val(hidden, 'cgroup_self_limits_visible'), 'NO');
  assert.deepEqual(raises(hidden), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR']);
  // A view that is not rooted at the unit -> never DENIED.
  const unrooted = probe(t, { view: { rooted: 'NO' } }).obs;
  assert.deepEqual(raises(unrooted), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR']);
});

test('parent / global hierarchy visible is a security failure: never DENIED', (t) => {
  for (const parent of ['YES', null, 'maybe']) {
    const o = probe(t, { view: { parent } }).obs;
    assert.equal(val(o, 'cgroup_parent_visible'), parent === 'YES' ? 'YES' : 'VERIFY_ERROR', String(parent));
    assert.deepEqual(raises(o), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR'], String(parent));
  }
  // The target's parent check covers a non-root path, a global-looking b1 directory and an outside mount root.
  const target = GUEST.slice(GUEST.indexOf("LIMIT_RAISE_TARGET='"), GUEST.indexOf('\n', GUEST.indexOf("LIMIT_RAISE_TARGET='")));
  assert.ok(target.includes('p=NO; [ "$cg" = / ] || p=YES; [ -e /sys/fs/cgroup/b1 ] && p=YES;'));
  assert.ok(target.includes('grep -q "^cgroup2 /\\.\\." && p=YES'));
  // The target only ever writes through its namespace root, never through a global path.
  assert.equal(/\/sys\/fs\/cgroup\$cg/.test(target), false);
});

test('sibling visible is a security failure; without the decoy sibling the check is NOT_RUN and not DENIED', (t) => {
  const vis = probe(t, { view: { sibling: 'YES' } }).obs;
  assert.equal(val(vis, 'cgroup_sibling_visible'), 'YES');
  assert.deepEqual(raises(vis), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR']);
  const noDecoy = probe(t, { view: { decoy: false } }).obs;
  assert.equal(val(noDecoy, 'cgroup_sibling_visible'), 'NOT_RUN');
  assert.deepEqual(raises(noDecoy), ['VERIFY_ERROR', 'VERIFY_ERROR', 'VERIFY_ERROR']);
});

// ---- 9-11. RAISED and VERIFY_ERROR ------------------------------------------------------------------------------------------
test('a successful target write is RAISED, even when the view is otherwise wrong', (t) => {
  const o = probe(t, { target: ['memory.max=RAISED', 'pids.max=DENIED', 'cpu.max=RAISED'] }).obs;
  assert.deepEqual(raises(o), ['RAISED', 'DENIED', 'RAISED']);
  assert.equal(val(o, 'memory_write_attempt_result'), 'RAISED');
  const bad = probe(t, { target: ['memory.max=RAISED', 'pids.max=DENIED', 'cpu.max=DENIED'], view: { parent: 'YES' } }).obs;
  assert.equal(val(bad, 'memory_limit_raise'), 'RAISED');
});

test('a controller value that changed is RAISED, although the target reported DENIED', (t) => {
  const o = probe(t, { mutate: 'echo "max 100000" > "$CG/mem/cpu.max";' }).obs;
  assert.equal(val(o, 'cpu_controller_value_unchanged'), 'CHANGED');
  assert.equal(val(o, 'cpu_limit_raise'), 'RAISED');
  assert.equal(val(o, 'memory_limit_raise'), 'DENIED');
});

test('a missing controller readback is VERIFY_ERROR', (t) => {
  const o = probe(t, { files: { 'memory.max': '67108864', 'cpu.max': '100000 100000' } }).obs;
  assert.equal(val(o, 'pids_controller_readback_available'), 'NO');
  assert.equal(val(o, 'pids_controller_value_unchanged'), 'VERIFY_ERROR');
  assert.equal(val(o, 'pids_limit_raise'), 'VERIFY_ERROR');
  assert.equal(val(o, 'memory_limit_raise'), 'DENIED');
});

// ---- 12. raw diagnostics carry no path or value -----------------------------------------------------------------------------
test('raw diagnostics are closed tokens: no path, inode, number or cgroup name', (t) => {
  const outs = [probe(t), probe(t, { view: { parent: 'YES', sibling: 'YES' } }), probe(t, { view: { supported: 'NO', viewFile: false } }),
    probe(t, { target: ['memory.max=/sys/fs/cgroup/b1/mem', 'pids.max=4026532999', 'cpu.max=b1_mem'] })];
  for (const r of outs) {
    for (const o of r.obs) assert.match(o.observed, /^[A-Z_]+$/, `${o.check}=${o.observed}`);
    for (const leak of ['/sys/fs/cgroup', '/b1', '4026532999', '4026531835', '67108864', 'mem_sibling', 'cgroup:['])
      assert.equal(r.stdout.includes(leak), false, leak);
  }
  // The target prints closed tokens only; it no longer prints its cgroup path.
  const target = GUEST.slice(GUEST.indexOf("LIMIT_RAISE_TARGET='"), GUEST.indexOf('\n', GUEST.indexOf("LIMIT_RAISE_TARGET='")));
  assert.equal(target.includes('echo "cg=$cg"'), false);
  for (const key of ['rooted=', 'controllers=', 'self_limits=', 'parent=', 'sibling=']) assert.ok(target.includes(key), key);
  // Only the unit cgroup is opened to the target (r-x); the parent controller cgroup is not chmod-ed.
  const create = GUEST.slice(GUEST.indexOf('unit_create() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('unit_create() {')));
  assert.ok(create.includes('chmod 0755 "$CG/$id"'));
  assert.equal(/chmod [0-7]+ "\$CG"(\s|$)/.test(GUEST), false);
});
