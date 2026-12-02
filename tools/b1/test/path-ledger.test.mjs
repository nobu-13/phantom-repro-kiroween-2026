// B1 Lima runtime path budget, dedicated LIMA_HOME, bounded VM names and lifecycle-ledger recovery.
// Regression for the first actual run: B1_FAILED stage=VM_CREATE (Lima socket path 131 >= UNIX_PATH_MAX 104).
// No network, no VM, no real limactl: every limactl here is a shell stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const B1 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8');
const bash = (script, cwd, env = {}) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env }, timeout: 30000, cwd });
const hostLib = `set -u; source '${path.join(B1, 'lib/common.sh')}'; source '${path.join(B1, 'lib/host.sh')}';`;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-pl-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
// A short temporary directory (os.tmpdir() can be long on macOS), used as a HOME or a runtime home in budget tests.
function shortTmp(t) { const d = fs.mkdtempSync('/tmp/b1h-'); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
const SOCK = 'ssh.sock.1234567890123456';
const ROLES = ['r', 'p', 'rf1', 'rf2', 'pf1', 'pf2'];

// Stateful limactl stub. An instance "exists" while <state>/<name> exists. Every call is recorded with the
// LIMA_HOME it saw. list: ok | fail | malformed. delete: exit code (0 removes the instance).
function stub(d, { list = 'ok', del = 0 } = {}) {
  const st = path.join(d, 'state'); fs.mkdirSync(st, { recursive: true });
  const f = path.join(d, 'limactl');
  const listBody = list === 'fail' ? 'exit 7' : list === 'malformed' ? "echo 'WARN[0000] bad output'" : `ls '${st}'`;
  fs.writeFileSync(f, `#!/bin/sh
echo "$* home=\${LIMA_HOME:-}" >> '${d}/calls'
case "$1" in
  list) ${listBody} ;;
  delete) for a in "$@"; do last="$a"; done; [ ${del} -eq 0 ] && rm -f '${st}'/"$last"; exit ${del} ;;
  create) while [ $# -gt 0 ]; do [ "$1" = --name ] && touch '${st}'/"$2"; shift; done ;;
esac
exit 0
`, { mode: 0o755 });
  return { limactl: f, present: (n) => fs.writeFileSync(path.join(st, n), ''), exists: (n) => fs.existsSync(path.join(st, n)),
    calls: () => (fs.existsSync(path.join(d, 'calls')) ? fs.readFileSync(path.join(d, 'calls'), 'utf8') : '') };
}
const recover = (s, ledger, log, cur, legacy) =>
  bash(`${hostLib} rc=0; b1_recover_vms ${q(s.limactl)} ${q(ledger)} ${q(log)} ${q(cur)} ${q(legacy)} || rc=$?; echo "rc=$rc"`);

// ---- path budget -------------------------------------------------------------------------------------
test('path: a 103-byte socket path is PASS and a 104-byte one is BLOCKED', () => {
  const name = 'b1-0123456789ab-r';
  const home103 = '/' + 'h'.repeat(103 - SOCK.length - name.length - 3);
  assert.equal(Buffer.byteLength(`${home103}/${name}/${SOCK}`), 103);
  assert.equal(bash(`${hostLib} b1_socket_path_check ${q(home103)} ${name}`).stdout.trim(), 'PASS');
  const home104 = home103 + 'h';
  assert.equal(Buffer.byteLength(`${home104}/${name}/${SOCK}`), 104);
  const r = bash(`${hostLib} rc=0; b1_socket_path_check ${q(home104)} ${name} || rc=$?; echo "rc=$rc"`);
  assert.match(r.stdout, /^BLOCKED\nrc=1$/m);
  // Byte length, not character count: a multibyte home that is short in characters still counts in bytes.
  const mb = '/' + 'é'.repeat(40);
  assert.equal(bash(`${hostLib} b1_socket_path_check ${q(mb)} ${name}`).stdout.trim(), 'BLOCKED');
});

test('path: a very long repository path has no effect on the Lima runtime paths', (t) => {
  const d = tmp(t), home = shortTmp(t);
  const deep = path.join(d, ...Array.from({ length: 8 }, () => 'a-very-long-repository-directory-name'));
  fs.mkdirSync(deep, { recursive: true });
  assert.ok(Buffer.byteLength(deep) > 200);
  const r = bash(`${hostLib} h="$(b1_lima_home_path)"; echo "home=$h"; for role in $B1_VM_ROLES; do b1_socket_path_check "$h" "$(b1_vm_name 0123456789ab "$role")"; done`, deep, { HOME: home });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^home=${home}/\\.prb1-lima$`, 'm'));
  assert.equal(r.stdout.split('\n').filter((l) => l === 'PASS').length, ROLES.length);
  // The run script no longer derives the runtime home from the repository location.
  assert.equal(/export LIMA_HOME="\$PRIVATE/.test(RUN), false);
  assert.ok(RUN.includes('LIMA_HOME="$(b1_lima_home_path)"'));
});

test('path: a LIMA_HOME that is itself too long is BLOCKED for every role, and the run blocks before create', () => {
  const home = '/' + 'x'.repeat(80);
  const r = bash(`${hostLib} for role in $B1_VM_ROLES; do b1_socket_path_check ${q(home)} "$(b1_vm_name 0123456789ab "$role")" || true; done`);
  assert.equal(r.stdout.split('\n').filter((l) => l === 'BLOCKED').length, ROLES.length);
  // Preflight over all roles precedes recovery and every create; a failure records BLOCKED and stops.
  const pre = RUN.indexOf('for role in $B1_VM_ROLES; do');
  assert.ok(pre > 0 && pre < RUN.indexOf('b1_recover_vms "$LIMACTL"') && pre < RUN.indexOf('stage VM_CREATE'));
  assert.ok(/B1_PATH_PREFLIGHT=BLOCKED; stage PRECONDITIONS_COMPLETE\n\s*blocked /.test(RUN));
  assert.ok(RUN.includes('B1_PATH_PREFLIGHT=PASS; stage PRECONDITIONS_COMPLETE'));
});

// ---- dedicated LIMA_HOME ownership -------------------------------------------------------------------
test('LIMA_HOME: an owned 0700 directory is PASS; a missing one is created 0700', (t) => {
  const d = tmp(t);
  const home = path.join(d, 'home'); fs.mkdirSync(home, { mode: 0o700 }); fs.chmodSync(home, 0o700);
  assert.equal(bash(`${hostLib} b1_lima_home_check ${q(home)}`).stdout.trim(), 'PASS');
  const fresh = path.join(d, 'fresh');
  assert.equal(bash(`${hostLib} umask 022; b1_lima_home_check ${q(fresh)}`).stdout.trim(), 'PASS');
  assert.equal(fs.statSync(fresh).mode & 0o777, 0o700);
});

test('LIMA_HOME: a symlink is BLOCKED (even to an owned 0700 directory)', (t) => {
  const d = tmp(t);
  const real = path.join(d, 'real'); fs.mkdirSync(real); fs.chmodSync(real, 0o700);
  const link = path.join(d, 'link'); fs.symlinkSync(real, link);
  const r = bash(`${hostLib} rc=0; b1_lima_home_check ${q(link)} || rc=$?; echo "rc=$rc"`);
  assert.match(r.stdout, /^BLOCKED\nrc=1$/m);
  const dangling = path.join(d, 'dangling'); fs.symlinkSync(path.join(d, 'nowhere'), dangling);
  assert.equal(bash(`${hostLib} b1_lima_home_check ${q(dangling)} || true`).stdout.trim(), 'BLOCKED');
  assert.equal(fs.existsSync(path.join(d, 'nowhere')), false, 'a dangling symlink target is never created');
});

test('LIMA_HOME: a directory owned by another user is BLOCKED', (t) => {
  const d = tmp(t);
  const home = path.join(d, 'home'); fs.mkdirSync(home); fs.chmodSync(home, 0o700);
  // Ownership cannot be changed without privileges; the owner lookup is replaced for this case only.
  const r = bash(`${hostLib} b1_stat_uid() { echo 0; }; rc=0; b1_lima_home_check ${q(home)} || rc=$?; echo "rc=$rc"`);
  assert.match(r.stdout, /^BLOCKED\nrc=1$/m);
  assert.equal(bash(`${hostLib} b1_stat_uid() { echo ''; }; b1_lima_home_check ${q(home)} || true`).stdout.trim(), 'BLOCKED');
});

test('LIMA_HOME: unsafe permissions, a regular file or a relative path are BLOCKED', (t) => {
  const d = tmp(t);
  for (const mode of [0o755, 0o750, 0o770, 0o701, 0o777]) {
    const home = path.join(d, `m${mode.toString(8)}`); fs.mkdirSync(home); fs.chmodSync(home, mode);
    assert.equal(bash(`${hostLib} b1_lima_home_check ${q(home)} || true`).stdout.trim(), 'BLOCKED', mode.toString(8));
  }
  const file = path.join(d, 'file'); fs.writeFileSync(file, ''); fs.chmodSync(file, 0o700);
  assert.equal(bash(`${hostLib} b1_lima_home_check ${q(file)} || true`).stdout.trim(), 'BLOCKED');
  assert.equal(bash(`${hostLib} b1_lima_home_check relative/home || true`).stdout.trim(), 'BLOCKED');
  // The run script blocks on anything but PASS.
  assert.ok(RUN.includes('[ "$(b1_lima_home_check "$LIMA_HOME")" = PASS ] || blocked'));
});

// ---- lifecycle ledger recovery -------------------------------------------------------------------------
test('ledger: intent + inspection absent -> done without running delete (INTENT_ABSENT_CONFIRMED)', (t) => {
  const d = tmp(t), s = stub(d), home = path.join(d, 'home'), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  fs.mkdirSync(home);
  fs.writeFileSync(ledger, `intent b1-0123456789ab-r ${home}\n`);
  const r = recover(s, ledger, log, home, path.join(d, 'legacy'));
  assert.match(r.stdout, /rc=0/, r.stderr);
  assert.ok(fs.readFileSync(ledger, 'utf8').includes('done b1-0123456789ab-r'));
  assert.equal(/^delete/m.test(s.calls()), false, 'no delete for a confirmed-absent intent');
  assert.equal(fs.readFileSync(`${log}.recovery`, 'utf8'), 'b1-0123456789ab-r INTENT_ABSENT_CONFIRMED\n');
});

test('ledger: intent + instance present -> verified delete', (t) => {
  const d = tmp(t), s = stub(d), home = path.join(d, 'home'), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  fs.mkdirSync(home);
  fs.writeFileSync(ledger, `intent b1-0123456789ab-p ${home}\n`); s.present('b1-0123456789ab-p');
  const r = recover(s, ledger, log, home, '');
  assert.match(r.stdout, /rc=0/, r.stderr);
  assert.match(s.calls(), new RegExp(`^delete --force b1-0123456789ab-p home=${home}$`, 'm'));
  assert.equal(s.exists('b1-0123456789ab-p'), false);
  assert.match(fs.readFileSync(`${log}.recovery`, 'utf8'), /^b1-0123456789ab-p DELETED$/m);
  // A partial create that left only an instance directory also counts as present.
  const d2 = tmp(t), s2 = stub(d2), home2 = path.join(d2, 'home'), l2 = path.join(d2, 'ledger');
  fs.mkdirSync(path.join(home2, 'b1-0123456789ab-p'), { recursive: true });
  fs.writeFileSync(l2, `intent b1-0123456789ab-p ${home2}\n`);
  recover(s2, l2, path.join(d2, 'log'), home2, '');
  assert.match(s2.calls(), /^delete --force b1-0123456789ab-p/m);
});

test('ledger: intent + inspection error (failure or malformed output) -> VERIFY_ERROR, never done', (t) => {
  for (const list of ['fail', 'malformed']) {
    const d = tmp(t), s = stub(d, { list }), home = path.join(d, 'home'), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
    fs.mkdirSync(home);
    fs.writeFileSync(ledger, `intent b1-0123456789ab-r ${home}\n`);
    const r = recover(s, ledger, log, home, '');
    assert.match(r.stdout, /rc=1/, list);
    assert.equal(fs.readFileSync(ledger, 'utf8').includes('done '), false, list);
    assert.equal(fs.readFileSync(`${log}.recovery`, 'utf8'), 'b1-0123456789ab-r VERIFY_ERROR\n', list);
    assert.equal(/^delete/m.test(s.calls()), false, list);
  }
  // An intent without a recorded home cannot be inspected and is VERIFY_ERROR.
  const d = tmp(t), s = stub(d), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  fs.writeFileSync(ledger, 'vm b1-legacy-x\n');
  assert.match(recover(s, ledger, log, path.join(d, 'home'), '').stdout, /rc=1/);
});

test('ledger: created -> always a verified delete (present or not)', (t) => {
  for (const present of [true, false]) {
    const d = tmp(t), s = stub(d), home = path.join(d, 'home'), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
    fs.mkdirSync(home);
    fs.writeFileSync(ledger, `intent b1-0123456789ab-rf1 ${home}\ncreated b1-0123456789ab-rf1\n`);
    if (present) s.present('b1-0123456789ab-rf1');
    const r = recover(s, ledger, log, home, '');
    assert.match(r.stdout, /rc=0/, r.stderr);
    assert.match(s.calls(), /^delete --force b1-0123456789ab-rf1/m, String(present));
    assert.match(fs.readFileSync(`${log}.recovery`, 'utf8'), /^b1-0123456789ab-rf1 DELETED$/m);
  }
  // Delete exit 0 but the instance is still listed afterwards -> LEFTOVER, not done.
  const d = tmp(t), home = path.join(d, 'home'), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  const sticky = path.join(d, 'limactl');
  fs.writeFileSync(sticky, '#!/bin/sh\ncase "$1" in list) echo b1-0123456789ab-r ;; esac\nexit 0\n', { mode: 0o755 });
  fs.mkdirSync(home);
  fs.writeFileSync(ledger, `intent b1-0123456789ab-r ${home}\ncreated b1-0123456789ab-r\n`);
  assert.match(recover({ limactl: sticky }, ledger, log, home, '').stdout, /rc=1/);
  assert.equal(fs.readFileSync(`${log}.recovery`, 'utf8'), 'b1-0123456789ab-r LEFTOVER\n');
});

test('ledger: a delete failure is VERIFY_ERROR and blocks, never done', (t) => {
  const d = tmp(t), s = stub(d, { del: 1 }), home = path.join(d, 'home'), ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  fs.mkdirSync(home);
  fs.writeFileSync(ledger, `intent b1-0123456789ab-pf2 ${home}\ncreated b1-0123456789ab-pf2\n`);
  const r = recover(s, ledger, log, home, '');
  assert.match(r.stdout, /rc=1/);
  assert.equal(fs.readFileSync(ledger, 'utf8').includes('done '), false);
  assert.equal(fs.readFileSync(`${log}.recovery`, 'utf8'), 'b1-0123456789ab-pf2 VERIFY_ERROR\n');
  // The run script blocks on any recovery failure, before fixtures, listeners or VMs.
  assert.ok(/b1_recover_vms "\$LIMACTL" "\$LEDGER" "\$RAW\/vm-delete.log" "\$LIMA_HOME" "\$LEGACY_LIMA_HOME" \|\| blocked/.test(RUN));
});

test('ledger: the first actual run failure shape (legacy intent-only, create rejected) is resolved safely', (t) => {
  const d = tmp(t), s = stub(d), cur = path.join(d, 'cur'), legacy = path.join(d, 'lima-home');
  fs.mkdirSync(legacy);
  const ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  const failed = 'b1-20261103T130730Z-40090-reference';
  fs.writeFileSync(ledger, `vm ${failed}\n`);
  const r = recover(s, ledger, log, cur, legacy);
  assert.match(r.stdout, /rc=0/, r.stderr);
  // Inspected in the legacy home (where it was attempted), not in the new home; no delete was needed.
  assert.match(s.calls(), new RegExp(`^list --quiet home=${legacy}$`, 'm'));
  assert.equal(/^delete/m.test(s.calls()), false);
  const after = fs.readFileSync(ledger, 'utf8');
  assert.ok(after.startsWith(`vm ${failed}\n`), 'the original ledger line is preserved');
  assert.ok(after.includes(`done ${failed}`));
  const rec = fs.readFileSync(`${log}.recovery`, 'utf8');
  assert.equal(rec, `${failed} INTENT_ABSENT_CONFIRMED\n`);
  assert.equal(rec.includes('/'), false, 'the recovery record has no paths');
  // A second run sees nothing unresolved.
  fs.rmSync(path.join(d, 'calls'));
  assert.match(recover(s, ledger, log, cur, legacy).stdout, /rc=0/);
  assert.equal(s.calls(), '');
  // If the rejected create had left an instance in the legacy home, it would be deleted, not ignored.
  const d2 = tmp(t), s2 = stub(d2), l2 = path.join(d2, 'ledger');
  s2.present(failed); fs.writeFileSync(l2, `vm ${failed}\n`); fs.mkdirSync(path.join(d2, 'legacy'));
  recover(s2, l2, path.join(d2, 'log'), path.join(d2, 'cur'), path.join(d2, 'legacy'));
  assert.match(s2.calls(), new RegExp(`^delete --force ${failed} home=${path.join(d2, 'legacy')}$`, 'm'));
});

// ---- bounded names and collision -----------------------------------------------------------------------
test('names: every role fits the socket budget in the dedicated home (and under a typical macOS home)', (t) => {
  const home = shortTmp(t), typical = '/Users/a-typical-user-name/.prb1-lima';
  const runIds = ['b1-20261103T130730Z-40090', 'b1-20991231T235959Z-4294967295'];
  const r = bash(`${hostLib} h="$(b1_lima_home_path)" || exit 9; for id in ${runIds.join(' ')}; do t="$(b1_run_tag "$id")"; echo "tag=$t"; for role in $B1_VM_ROLES; do n="$(b1_vm_name "$t" "$role")"; echo "name=$n"; b1_socket_path_check "$h" "$n"; b1_socket_path_check ${typical} "$n"; done; done`, undefined, { HOME: home });
  assert.equal(r.status, 0, r.stderr);
  const tags = r.stdout.match(/^tag=.*$/gm).map((l) => l.slice(4));
  assert.equal(tags.length, 2); assert.notEqual(tags[0], tags[1]);
  for (const tag of tags) assert.match(tag, /^[0-9a-f]{12}$/);
  const names = r.stdout.match(/^name=.*$/gm).map((l) => l.slice(5));
  assert.equal(names.length, 12); assert.equal(new Set(names).size, 12);
  for (const n of names) {
    assert.match(n, /^b1-[0-9a-f]{12}-(r|p|rf1|rf2|pf1|pf2)$/);
    assert.ok(Buffer.byteLength(`${typical}/${n}/${SOCK}`) < 104);
  }
  assert.equal(r.stdout.split('\n').filter((l) => l === 'PASS').length, 24);
  assert.equal(r.stdout.includes('BLOCKED'), false);
  // The tag is SHA-256(RUN_ID) truncated, and deterministic.
  const again = bash(`${hostLib} b1_run_tag b1-20261103T130730Z-40090`).stdout;
  assert.equal(again.trim(), tags[0]);
  // The full RUN_ID stays the evidence binding; the mapping is private state.
  assert.ok(RUN.includes('RUN_TAG="$(b1_run_tag "$RUN_ID")"'));
  assert.ok(RUN.includes('echo "$name $RUN_ID $side $role" >> "$STATE/vm-map"'));
  assert.ok(RUN.includes('"runId": "$RUN_ID"'));
  assert.equal(/name="\$RUN_ID/.test(RUN), false, 'no VM name is derived from the full RUN_ID');
});

// vm_up is exercised from the run script itself, with its collaborators stubbed.
function vmUp(t, { collide = false, list = 'ok', shortHome = false } = {}) {
  const d = tmp(t), s = stub(d, { list });
  const body = RUN.slice(RUN.indexOf('vm_up() {'), RUN.indexOf('\n}\n', RUN.indexOf('vm_up() {')) + 3);
  // The home is only a string for vm_up (the stub keeps instances elsewhere); a short one fits the budget.
  const home = shortHome ? shortTmp(t) : path.join(d, 'home'), state = path.join(d, 'st'), raw = path.join(d, 'raw');
  if (!shortHome) fs.mkdirSync(home);
  fs.mkdirSync(state); fs.mkdirSync(raw);
  if (collide) s.present('b1-0123456789ab-r');
  fs.writeFileSync(path.join(d, 'vm_up.sh'), body);
  const r = bash(`${hostLib} blocked() { echo "BLOCKED_EXIT"; exit 3; }; render_config() { :; }; operation() { echo "op=$1" >> ${q(path.join(d, 'ops'))}; };
    LIMACTL=${q(s.limactl)}; LIMA_HOME=${q(home)}; LEDGER=${q(path.join(d, 'ledger'))}; STATE=${q(state)}; RAW=${q(raw)}; RUN_TAG=0123456789ab; RUN_ID=b1-run; CONFIG=/dev/null; HERE=/nowhere; VMS=();
    source ${q(path.join(d, 'vm_up.sh'))}; touch "$LEDGER"; vm_up r reference; echo "VM=$VM"`);
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  return { r, s, ledger: read(path.join(d, 'ledger')), map: read(path.join(state, 'vm-map')), ops: read(path.join(d, 'ops')), home };
}

test('names: a collision with an existing (or uninspectable) instance blocks before intent and create', (t) => {
  const c = vmUp(t, { collide: true, shortHome: true });
  assert.equal(c.r.status, 3); assert.match(c.r.stdout, /BLOCKED_EXIT/);
  assert.equal(c.ledger, '', 'no intent for a colliding name');
  assert.equal(/^create/m.test(c.s.calls()), false);
  const e = vmUp(t, { list: 'fail', shortHome: true });
  assert.equal(e.r.status, 3); assert.equal(e.ledger, '');
  // The per-create socket check also blocks before intent (a long tmpdir home exceeds the budget).
  if (Buffer.byteLength(path.join(os.tmpdir(), 'b1-pl-XXXXXX', 'home', 'b1-0123456789ab-r', SOCK)) >= 104) {
    const long = vmUp(t);
    assert.equal(long.r.status, 3); assert.equal(long.ledger, ''); assert.equal(/^create/m.test(long.s.calls()), false);
  }
  // Without a collision: intent (with home) -> create -> created, the private map line, and the substages.
  const ok = vmUp(t, { shortHome: true });
  assert.equal(ok.r.status, 0, ok.r.stderr + ok.r.stdout);
  assert.match(ok.r.stdout, /^VM=b1-0123456789ab-r$/m);
  assert.equal(ok.ledger, `intent b1-0123456789ab-r ${ok.home}\ncreated b1-0123456789ab-r\n`);
  assert.equal(ok.map, 'b1-0123456789ab-r b1-run reference r\n');
  assert.equal(ok.ops, 'op=CREATE\nop=START\nop=LIST\nop=COPY\n');
});

test('operational status records the operation substage and the path preflight (diagnostics only)', (t) => {
  const d = tmp(t), f = path.join(d, 'run-status.json');
  const r = bash(`${hostLib} b1_status_write ${q(f)} VM_CREATE false 0 CREATE PASS`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { kind: 'b1-operational-status', stage: 'VM_CREATE', completed: false, exitCode: 0, operation: 'CREATE', vmPathPreflight: 'PASS' });
  bash(`${hostLib} b1_exit_report 3 PRECONDITIONS_COMPLETE ${q(f)} '' BLOCKED >/dev/null 2>&1`);
  const s = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(s.vmPathPreflight, 'BLOCKED'); assert.equal(s.exitCode, 3); assert.equal(JSON.stringify(s).includes('/'), false);
  for (const bad of [['VM_CREATE', 'false', '0', 'BOOT', ''], ['VM_CREATE', 'false', '0', '', 'MAYBE']])
    assert.notEqual(bash(`${hostLib} b1_status_write ${q(f)} ${bad.map(q).join(' ')}`).status, 0);
  // The sanitizer still never reads the operational status.
  assert.equal(fs.readFileSync(path.join(B1, 'sanitize-evidence.mjs'), 'utf8').includes('run-status'), false);
});
