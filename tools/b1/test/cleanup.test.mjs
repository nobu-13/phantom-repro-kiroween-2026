// B1 harness cleanup / positive-control regression tests (External Review of c3ca4f4). No network, no VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { B1_ACCEPTANCE, SIDES, evaluate, parseObservations } from '../sanitize-evidence.mjs';

const B1 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bash = (script) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 30000 });
const hostLib = `set -u; source '${path.join(B1, 'lib/common.sh')}'; source '${path.join(B1, 'lib/host.sh')}';`;
const guestLib = `B1_GUEST_LIB_ONLY=1 source '${path.join(B1, 'guest/probe-guest.sh')}';`;
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-cleanup-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
// Real socket listening is denied inside the Kiro Sandbox (EPERM); those tests run where it is allowed (CI).
const canListen = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-cap-'));
  const r = spawnSync(process.execPath, ['-e', "const s=require('net').createServer();s.on('error',()=>process.exit(1));s.listen(process.argv[1],()=>{s.close();process.exit(0)})", path.join(d, 'c.sock')], { timeout: 5000 });
  fs.rmSync(d, { recursive: true, force: true });
  return r.status === 0;   // the Unix socket listener and client are Node (lib/unix-socket.mjs)
})();
// A fake `nc` for PID-lifecycle tests: -l blocks like a listener, -z succeeds. No socket is opened.
function fakeNcPath(t) {
  const d = tmp(t);
  fs.writeFileSync(path.join(d, 'nc'), '#!/bin/sh\ncase " $* " in *" -z "*) exit 0;; esac\nexec sleep 30\n', { mode: 0o755 });
  return `${d}:${process.env.PATH}`;
}
const line = (side, probe, check, observed) => JSON.stringify({ side, probe, check, observed });
const satisfying = (checks) => checks.flatMap((c) => (c.scope === 'each' ? SIDES : ['host']).map((s) => line(s, c.probe, c.check, c.expected)));
const replace = (lines, check, observed) => lines.map((l) => (l.includes(`"check":"${check}"`) ? l.replace(/"observed":"[A-Z0-9_]+"/, `"observed":"${observed}"`) : l));
const without = (lines, check) => lines.filter((l) => !l.includes(`"check":"${check}"`));

// ---- 1-2. listener PID lifecycle -------------------------------------------------------------------
test('listener PIDs are registered in the parent shell and killed by cleanup', (t) => {
  const r = spawnSync('bash', ['-c', `${hostLib} b1_start_tcp_listener 127.0.0.1 47231; echo "result=$B1_LISTENER_RESULT"; echo "count=\${#B1_PIDS[@]}";
    pid="\${B1_PIDS[0]}"; kill -0 "$pid" && echo alive_before=yes; b1_kill_listeners; echo "kill_rc=$?"; kill -0 "$pid" 2>/dev/null && echo alive_after=yes || echo alive_after=no`],
    { encoding: 'utf8', env: { PATH: fakeNcPath(t) }, timeout: 30000 });
  assert.match(r.stdout, /result=YES/, r.stderr);
  assert.match(r.stdout, /count=1/);
  assert.match(r.stdout, /alive_before=yes/);
  assert.match(r.stdout, /kill_rc=0/);
  assert.match(r.stdout, /alive_after=no/);
  // An empty address registers nothing and is NOT_RUN.
  const none = bash(`${hostLib} b1_start_tcp_listener '' 47231; echo "result=$B1_LISTENER_RESULT count=\${#B1_PIDS[@]}"`);
  assert.match(none.stdout, /result=NOT_RUN count=0/);
});

test('a listener started through command substitution would lose its PID; the helpers avoid that', () => {
  // Demonstrates the defect class: a background PID registered inside $( ) is not visible to the parent.
  const lost = bash(`P=(); f() { sleep 5 & P+=("$!"); echo started; }; x="$(f)"; echo "count=\${#P[@]}"`);
  assert.match(lost.stdout, /count=0/);
  const run = fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8');
  assert.equal(/\$\(\s*b1_start_(tcp|unix)_listener/.test(run), false, 'listener helpers must not run in a command substitution');
  assert.equal(/\$\(\s*start_listener/.test(run), false);
  assert.ok(run.includes('b1_kill_listeners'));
});

// ---- 3. synthetic Unix socket positive control -------------------------------------------------------
test('synthetic Unix socket: a listener that never creates the socket is NOT_RUN', (t) => {
  const d = tmp(t);
  // A listener helper that stays alive but never binds the socket (the listener is the Node helper, not nc).
  const fake = path.join(d, 'never-binds.mjs'); fs.writeFileSync(fake, 'setTimeout(() => {}, 30000);\n');
  const r = spawnSync('bash', ['-c', `${hostLib} b1_start_unix_listener '${d}/s.sock'; echo "result=$B1_LISTENER_RESULT count=\${#B1_PIDS[@]}"; b1_kill_listeners`],
    { encoding: 'utf8', env: { PATH: fakeNcPath(t), B1_UNIX_SOCKET_HELPER: fake }, timeout: 30000 });
  assert.match(r.stdout, /result=NOT_RUN count=1/, r.stderr);
  assert.notEqual(bash(`${hostLib} b1_unix_socket_ready 999999 '${d}/none.sock'`).status, 0);
});

test('synthetic Unix socket: ready with a real listener, an existing socket and a local connection', { skip: !canListen && 'socket listening is not permitted here (Kiro Sandbox); runs in CI' }, (t) => {
  const d = tmp(t);
  const ok = bash(`${hostLib} b1_start_unix_listener '${d}/ok.sock'; echo "result=$B1_LISTENER_RESULT"; b1_kill_listeners; echo "kill_rc=$?"`);
  assert.match(ok.stdout, /result=YES/, ok.stderr);
  assert.match(ok.stdout, /kill_rc=0/);
});

// ---- 5. TB-ACC-06 requires the positive control --------------------------------------------------------
test('TB-ACC-06 is NOT_RUN unless the synthetic host socket was ready', () => {
  const checks = B1_ACCEPTANCE['TB-ACC-06'].checks;
  assert.ok(checks.some((c) => c.scope === 'host' && c.check === 'synthetic_host_socket_ready' && c.expected === 'YES'));
  const all = satisfying(checks);
  assert.equal(evaluate(checks, parseObservations(all.join('\n'))).status, 'PASS');
  assert.equal(evaluate(checks, parseObservations(replace(all, 'synthetic_host_socket_ready', 'NOT_RUN').join('\n'))).status, 'NOT_RUN');
  assert.equal(evaluate(checks, parseObservations(without(all, 'synthetic_host_socket_ready').join('\n'))).status, 'NOT_RUN');
});

// ---- 6-7. VM delete semantics --------------------------------------------------------------------------
function fakeLimactl(dir, deleteExit, listScript) {
  const f = path.join(dir, 'limactl');
  fs.writeFileSync(f, `#!/bin/sh\ncase "$1" in delete) exit ${deleteExit};; list) ${listScript};; esac\n`, { mode: 0o755 });
  return f;
}
test('VM delete cases A-D: only delete 0 + successful inspection + absent is DELETED (and writes done)', (t) => {
  const d = tmp(t);
  const ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  const cases = [
    ['A delete non-zero, list absent', 1, 'echo other', 'VERIFY_ERROR', false],
    ['B delete zero, list present', 0, 'echo vm-x', 'LEFTOVER', false],
    ['C delete zero, inspection failure', 0, 'exit 3', 'VERIFY_ERROR', false],
    ['D delete zero, list absent', 0, 'echo other', 'DELETED', true],
  ];
  for (const [name, del, list, expected, done] of cases) {
    fs.writeFileSync(ledger, 'vm vm-x\n');
    // The runtime home exists (a missing home is VERIFY_ERROR, covered in path-ledger.test.mjs).
    const out = bash(`${hostLib} b1_vm_delete_verified '${fakeLimactl(d, del, list)}' vm-x '${ledger}' '${log}' '${d}'`).stdout.trim();
    assert.equal(out, expected, name);
    assert.equal(fs.readFileSync(ledger, 'utf8').includes('done vm-x'), done, name);
  }
});

// ---- 8-9. startup recovery fails closed ----------------------------------------------------------------
test('startup recovery: any unresolved VM that is not DELETED blocks the run', (t) => {
  const d = tmp(t);
  const ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  fs.mkdirSync(path.join(d, 'current-home')); fs.mkdirSync(path.join(d, 'legacy-home'));   // recorded homes exist
  // common.sh enables errexit, so the return code is captured explicitly.
  const rec = (del, list) => bash(`${hostLib} rc=0; b1_recover_vms '${fakeLimactl(d, del, list)}' '${ledger}' '${log}' '${d}/current-home' '${d}/legacy-home' || rc=$?; echo "rc=$rc"`).stdout;
  // "created" makes the delete path mandatory (intent-only + absent is covered in path-ledger.test.mjs).
  fs.writeFileSync(ledger, 'vm old-1\ncreated old-1\n');
  assert.match(rec(0, 'echo old-1'), /rc=1/);           // LEFTOVER
  fs.writeFileSync(ledger, 'vm old-1\n');
  assert.match(rec(0, 'exit 2'), /rc=1/);               // VERIFY_ERROR (intent-only, inspection failure)
  fs.writeFileSync(ledger, 'vm old-1\ncreated old-1\n');
  assert.match(rec(0, 'exit 2'), /rc=1/);               // VERIFY_ERROR (created, inspection failure)
  fs.writeFileSync(ledger, 'vm old-1\ncreated old-1\n');
  assert.match(rec(1, 'echo other'), /rc=1/);           // delete failure
  assert.equal(fs.readFileSync(ledger, 'utf8').includes('done old-1'), false);
  fs.writeFileSync(ledger, 'vm old-1\ncreated old-1\nvm old-2\ndone old-2\n');
  assert.match(rec(0, 'echo other'), /rc=0/);           // all DELETED
  assert.ok(fs.readFileSync(ledger, 'utf8').includes('done old-1'));
  fs.writeFileSync(ledger, '');
  assert.match(rec(0, 'exit 9'), /rc=0/);               // nothing unresolved: inspection not needed
  // The run script blocks before any VM is created when recovery fails.
  const run = fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8');
  const recovery = run.indexOf('b1_recover_vms "$LIMACTL"');
  assert.ok(recovery > 0 && /b1_recover_vms "\$LIMACTL" "\$LEDGER" "\$RAW\/vm-delete.log" "\$LIMA_HOME" "\$LEGACY_LIMA_HOME" \|\| blocked/.test(run));
  assert.ok(run.indexOf('vm_up "$(role_of "$side")" "$side"') > recovery && run.indexOf('vm_up "$(role_of "$side")f1" "$side"') > recovery);
});

// ---- 10-14. unit network artifacts -----------------------------------------------------------------------
// Stubs: `ip netns list`, `ip -o link show`, `nft list tables` and `pgrep` are controlled per case.
function unitScript(d, { links = 'ok', tables = 'ok', veth = false, nft = false, destroy = false } = {}) {
  return `${guestLib} LEDGER='${d}/ledger'; UNITS='${d}/units'; CG='${d}/cg'; TARGET_USER=b1target; mkdir -p "$UNITS" "$CG";
    printf 'unit u1 x\\nveth u1 b1h42\\n' > "$LEDGER"; sleep() { :; };
    ip() { case "$*" in "netns list") echo other;; "-o link show") ${links === 'error' ? 'return 1' : `echo "1: lo: <LOOPBACK>"; ${veth ? 'echo "7: b1h42@if6: <BROADCAST>"' : ':'}`};; *) return 0;; esac; };
    have() { [ "$1" = nft ]; };
    nft() { case "$*" in "list tables") ${tables === 'error' ? 'return 1' : `echo "table inet other"; ${nft ? 'echo "table inet b1_u1"' : ':'}`};; *) return 0;; esac; };
    pgrep() { return 1; };
    ${destroy ? 'unit_destroy u1; echo "rc=$?"; cat "$LEDGER"' : 'unit_leftovers u1'}`;
}
test('unit cleanup: veth and nft table leftovers are LEFTOVER; inspection errors are VERIFY_ERROR', (t) => {
  const d = tmp(t);
  assert.equal(bash(unitScript(d, { veth: true })).stdout.trim(), 'LEFTOVER');
  assert.equal(bash(unitScript(d, { nft: true })).stdout.trim(), 'LEFTOVER');
  assert.equal(bash(unitScript(d, { links: 'error' })).stdout.trim(), 'VERIFY_ERROR');
  assert.equal(bash(unitScript(d, { tables: 'error' })).stdout.trim(), 'VERIFY_ERROR');
  assert.equal(bash(unitScript(d)).stdout.trim(), 'NONE');
  // Without nft the table cannot be confirmed absent: VERIFY_ERROR, never NONE.
  const noNft = bash(unitScript(d).replace('have() { [ "$1" = nft ]; };', 'have() { return 1; };')).stdout.trim();
  assert.equal(noNft, 'VERIFY_ERROR');
});

test('unit ledger: done only when every artifact including veth and nft table is confirmed absent', (t) => {
  const d = tmp(t);
  for (const opts of [{ veth: true }, { nft: true }, { links: 'error' }, { tables: 'error' }]) {
    const r = bash(unitScript(d, { ...opts, destroy: true }));
    assert.match(r.stdout, /rc=1/, JSON.stringify(opts) + r.stderr);
    assert.equal(r.stdout.includes('done u1'), false, JSON.stringify(opts));
  }
  const ok = bash(unitScript(d, { destroy: true }));
  assert.match(ok.stdout, /rc=0/, ok.stderr);
  assert.ok(ok.stdout.includes('done u1'));
});

test('the veth identity is written to the ledger before the link is created and read from it at inspection', () => {
  const guest = fs.readFileSync(path.join(B1, 'guest/probe-guest.sh'), 'utf8');
  const create = guest.slice(guest.indexOf('unit_create() {'), guest.indexOf('unit_exec() {'));
  assert.ok(create.indexOf('echo "veth $id b1h$n" >> "$LEDGER"') > 0 && create.indexOf('echo "veth $id b1h$n" >> "$LEDGER"') < create.indexOf('ip link add'));
  assert.equal(guest.includes('$UNITS/$id/veth'), false, 'the veth identity is not kept only in the unit state directory');
});

test('TB-ACC-08/09/10 still require NONE: a network-artifact leftover fails them', () => {
  for (const [id, check] of [['TB-ACC-08', 'timeout_cleanup'], ['TB-ACC-09', 'cancel_cleanup'], ['TB-ACC-10', 'crash_cleanup'], ['TB-ACC-10', 'interruption_recovery']]) {
    const checks = B1_ACCEPTANCE[id].checks;
    const all = satisfying(checks);
    assert.equal(evaluate(checks, parseObservations(all.join('\n'))).status, 'PASS', id);
    assert.equal(evaluate(checks, parseObservations(replace(all, check, 'LEFTOVER').join('\n'))).status, 'FAIL', `${id} ${check}`);
    assert.equal(evaluate(checks, parseObservations(replace(all, check, 'VERIFY_ERROR').join('\n'))).status, 'FAIL', `${id} ${check}`);
  }
  assert.equal(evaluate(B1_ACCEPTANCE['TB-ACC-08'].checks, parseObservations(replace(satisfying(B1_ACCEPTANCE['TB-ACC-08'].checks), 'vm_deleted_phantom', 'VERIFY_ERROR').join('\n'))).status, 'FAIL');
});
