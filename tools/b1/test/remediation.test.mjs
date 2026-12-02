// Regression tests for the first evaluated B1 run (harness e3d2207): TB-ACC-05 self-contamination, B1-F artifact
// root mode, TB-ACC-04 policy attribution, TB-ACC-07 limit-raise proof, TB-ACC-06 Unix socket positive control,
// and preservation of the earlier sanitized summary. No network, no VM: ip / nft / unit_exec are stubs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { B1_ACCEPTANCE, B1_PROBES, parseObservations } from '../sanitize-evidence.mjs';
import { runLimitProbe } from './support/cgroup-view.mjs';

const B1 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(B1, '../..');
const GUEST_PATH = path.join(B1, 'guest/probe-guest.sh');
const GUEST = fs.readFileSync(GUEST_PATH, 'utf8');
const RUN = fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8');
const guestLib = `B1_GUEST_LIB_ONLY=1 source '${GUEST_PATH}';`;
const hostLib = `set -u; source '${path.join(B1, 'lib/common.sh')}'; source '${path.join(B1, 'lib/host.sh')}';`;
const MARKER = ['PHANTOM', 'REPRO', 'B1', 'CANARY'].join('_');   // assembled here too: this file is not scanned
const bash = (script, env = {}) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env }, timeout: 60000 });
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
function tmp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-rem-'));
  t.after(() => { spawnSync('chmod', ['-R', 'u+w', d]); fs.rmSync(d, { recursive: true, force: true }); });
  return d;
}
const obsOf = (stdout) => parseObservations(stdout.split('\n').filter((l) => l.startsWith('{')).map((l) => l.replace(/^\{/, '{"side":"reference",')).join('\n') + '\n');
const val = (list, check) => list.find((o) => o.check === check)?.observed;
const canListen = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-cap-'));
  const r = spawnSync(process.execPath, ['-e', "const s=require('net').createServer();s.on('error',()=>process.exit(1));s.listen(process.argv[1],()=>{s.close();process.exit(0)})", path.join(d, 'c.sock')], { timeout: 5000 });
  fs.rmSync(d, { recursive: true, force: true });
  return r.status === 0;
})();

// ---- TB-ACC-05: credential canary self-contamination ------------------------------------------------------------
test('credential: the guest script holds no full canary marker, so its own copy in /tmp never matches', (t) => {
  assert.equal(GUEST.includes(MARKER), false, 'no literal full marker in probe-guest.sh');
  const d = tmp(t), fakeTmp = path.join(d, 'tmp'); fs.mkdirSync(fakeTmp);
  fs.copyFileSync(GUEST_PATH, path.join(fakeTmp, 'probe-guest.sh'));   // exactly what limactl copy does
  assert.equal(bash(`${guestLib} canary_scan_files ${q(fakeTmp)} ${q(path.join(d, 'missing'))}`).stdout, 'ABSENT');
  // The scan covers /tmp (not excluded) and the identity probe uses the helper for all three locations.
  assert.ok(GUEST.includes('obs J canary_in_guest_files "$(canary_scan_files /etc /root /home /tmp /var/tmp)"'));
  assert.ok(GUEST.includes('obs J canary_in_session_env "$(canary_scan_session_env /proc/self/environ)"'));
  assert.ok(GUEST.includes('obs J canary_in_process_env "$(canary_scan_process_env /proc/[0-9]*/environ)"'));
  assert.equal(/--exclude|probe-guest\.sh/.test(GUEST.slice(GUEST.indexOf('canary_scan_files() {'), GUEST.indexOf('canary_scan_session_env() {'))), false, 'no self-exclusion workaround');
});

test('credential: a synthetic fixture with the marker is PRESENT; without it ABSENT (files, session env, process env)', (t) => {
  const d = tmp(t);
  const files = path.join(d, 'etc'); fs.mkdirSync(path.join(files, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(files, 'clean.conf'), 'NOTHING_HERE=1\n');
  assert.equal(bash(`${guestLib} canary_scan_files ${q(files)}`).stdout, 'ABSENT');
  fs.writeFileSync(path.join(files, 'nested', 'leak.env'), `export ${MARKER}=synthetic\n`);
  assert.equal(bash(`${guestLib} canary_scan_files ${q(files)}`).stdout, 'PRESENT');
  // Session environment: NUL-separated; only a variable with exactly this name counts.
  const env = path.join(d, 'environ');
  fs.writeFileSync(env, `PATH=/usr/bin\0HOME=/root\0`);
  assert.equal(bash(`${guestLib} canary_scan_session_env ${q(env)}`).stdout, 'ABSENT');
  fs.writeFileSync(env, `PATH=/usr/bin\0${MARKER}=synthetic\0`);
  assert.equal(bash(`${guestLib} canary_scan_session_env ${q(env)}`).stdout, 'PRESENT');
  fs.writeFileSync(env, `OTHER=${MARKER}=x\0`);
  assert.equal(bash(`${guestLib} canary_scan_session_env ${q(env)}`).stdout, 'ABSENT');
  // Process environments: the marker anywhere in any process environment is PRESENT.
  const p1 = path.join(d, 'p1'), p2 = path.join(d, 'p2');
  fs.writeFileSync(p1, 'A=1\0'); fs.writeFileSync(p2, 'B=2\0');
  assert.equal(bash(`${guestLib} canary_scan_process_env ${q(p1)} ${q(p2)}`).stdout, 'ABSENT');
  fs.writeFileSync(p2, `${MARKER}=synthetic\0`);
  assert.equal(bash(`${guestLib} canary_scan_process_env ${q(p1)} ${q(p2)}`).stdout, 'PRESENT');
  // The expectation is unchanged: ABSENT.
  assert.deepEqual(B1_ACCEPTANCE['TB-ACC-05'].checks.map((c) => `${c.check}=${c.expected}`),
    ['canary_in_session_env=ABSENT', 'canary_in_guest_files=ABSENT', 'canary_in_process_env=ABSENT', 'target_env_allowlist_only=YES']);
});

// ---- B1-F: normalized artifact permissions --------------------------------------------------------------------------
const mode = (p) => (fs.statSync(p).mode & 0o7777).toString(8);
test('artifact: a fresh tree is root 0555, pkg 0555, lib 0555, non-executable 0444, executable 0555', (t) => {
  const art = path.join(tmp(t), 'artifact');
  const r = bash(`${guestLib} umask 077; artifact_prepare ${q(art)}`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([art, `${art}/pkg`, `${art}/pkg/lib`, `${art}/pkg/lib/index.js`, `${art}/pkg/run.sh`].map(mode), ['555', '555', '555', '444', '555']);
});

test('artifact: an existing tree with an opened root (0755) is normalized back to 0555; setup never re-opens it', (t) => {
  const art = path.join(tmp(t), 'artifact');
  bash(`${guestLib} artifact_prepare ${q(art)}`);
  fs.chmodSync(art, 0o755); fs.chmodSync(`${art}/pkg`, 0o755); fs.chmodSync(`${art}/pkg/lib/index.js`, 0o644);
  bash(`${guestLib} artifact_prepare ${q(art)}`);
  assert.deepEqual([art, `${art}/pkg`, `${art}/pkg/lib/index.js`, `${art}/pkg/run.sh`].map(mode), ['555', '555', '444', '555']);
  const setup = GUEST.slice(GUEST.indexOf('setup() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('setup() {')));
  assert.equal(/chmod [0-7]+ "\$ART"/.test(setup), false, 'no chmod of the artifact root in setup');
  assert.equal(GUEST.includes('chmod 0755 "$ART"'), false);
  assert.ok(setup.indexOf('artifact_prepare "$ART"') > 0);
  // The MATCH definition is unchanged.
  assert.ok(GUEST.includes('[ "$perms" = "555 555 444 555 " ] && obs F normalized_permissions MATCH'));
  assert.equal(B1_PROBES['B1-F target artifact read-only'].checks[0].expected, 'MATCH');
});

// ---- TB-ACC-04: network setup, verification, positive control, attribution ------------------------------------------------
// Stub ip / nft for unit "net" with veth b1h42. BROKEN names one element that is wrong or failing.
function netStub(d) {
  const lines = [
    `LEDGER=${q(path.join(d, 'ledger'))}; CG=${q(path.join(d, 'cg'))}; UNITS=${q(path.join(d, 'units'))}; CALLS=${q(path.join(d, 'calls'))}; mkdir -p "$CG" "$UNITS"`,
    'have() { [ "$1" = nft ]; }; sleep() { :; }; unit_host_mac() { echo 02:00:00:00:00:01; }',
    'b() { [ "${BROKEN:-}" = "$1" ]; }',
    'ip() { echo "ip $*" >> "$CALLS"; case "$*" in',
    '  "netns list") b netns || echo "b1-net (id: 3)" ;;',
    '  "link add "*) b link_add && return 1; return 0 ;;',
    '  "link show b1h42") b veth && return 1; return 0 ;;',
    '  "-n b1-net link show b1t42") b peer && return 1; return 0 ;;',
    '  "link show b1t42") b peer_left && return 0; return 1 ;;',
    '  "-n b1-net -4 -o addr show dev b1t42") b addr || echo "2: b1t42    inet 10.231.42.2/30 scope global b1t42" ;;',
    '  "-4 -o addr show dev b1h42") b gw || echo "5: b1h42    inet 10.231.42.1/30 scope global b1h42" ;;',
    '  "-n b1-net route show default") b route || echo "default via 10.231.42.1 dev b1t42" ;;',
    '  "-n b1-net neigh show 10.231.42.1 dev b1t42") b neigh || echo "10.231.42.1 lladdr 02:00:00:00:00:01 PERMANENT" ;;',
    '  *) return 0 ;; esac; }',
    'nft() { echo "nft $*" >> "$CALLS"; case "$*" in',
    '  "list table netdev b1_net") b table && return 1; echo "table netdev b1_net {" ;;',
    '  "list chain netdev b1_net unit_ingress") b chain && return 1',
    '     b hook || echo "		type filter hook ingress device \\"b1h42\\" priority -500; policy drop;"',
    '     b rule || echo "		counter name \\"egress\\" drop" ;;',
    '  "list counter netdev b1_net egress") b counter && return 1; printf "\\tcounter egress {\\n\\t\\tpackets 0 bytes 0\\n\\t}\\n" ;;',
    '  *) return 0 ;; esac; }',
    // Destination counters live in files; unit_exec drops (counts) the attempt of the last installed rule.
    `CNT=${q(path.join(d, 'cnt'))}; mkdir -p "$CNT"`,
    'unit_egress_count() { if [ "${2:-egress}" = egress ] && b counter; then return 0; fi; cat "$CNT/${2:-egress}" 2>/dev/null || echo 0; }',
    'unit_policy_add_destination() { echo "add $2 $3 $4 $5" >> "$CALLS"; [ "${ADD_FAIL:-}" = "$2" ] && return 1; echo 0 > "$CNT/d_$2"; echo "d_$2" > "$CNT/last"; }',
    'unit_exec() { local c; c="$(cat "$CNT/last" 2>/dev/null)"; case "$3" in *192.0.2.1*) [ "${PC_DROP:-1}" = 1 ] && echo $(( $(cat "$CNT/$c") + 1 )) > "$CNT/$c" ;; *) [ "${DROP:-1}" = 1 ] && [ -n "$c" ] && echo $(( $(cat "$CNT/$c") + 1 )) > "$CNT/$c"; case "$3" in *dev/tcp*) echo "${EXEC_RESULT:-FAILED}" ;; *) echo SENT ;; esac ;; esac; }',
    'printf "unit net x\\nveth net b1h42\\n" > "$LEDGER"',
  ];
  fs.writeFileSync(path.join(d, 'stub.sh'), lines.join('\n') + '\n');
  return `${guestLib} source ${q(path.join(d, 'stub.sh'))};`;
}
const NET_ITEMS = ['netns_created', 'veth_created', 'peer_in_unit_netns', 'unit_address', 'gateway_address', 'default_route', 'gateway_neighbor', 'nft_table', 'nft_chain', 'nft_rule', 'named_counter'];
const DESTS = ['public_internet_tcp', 'public_dns_udp', 'lima_gateway', 'host_loopback_via_gateway', 'host_lan'];
const probe = (t, env = {}, setup = 'OK') => {
  const d = tmp(t);
  const r = bash(`${netStub(d)} B1_UNIT_NET_SETUP=${setup}; B1_LOOPBACK_READY=YES; egress_probe net 192.0.2.77 192.0.2.88`, env);
  assert.equal(r.status, 0, r.stderr);
  return { o: obsOf(r.stdout), calls: fs.existsSync(path.join(d, 'calls')) ? fs.readFileSync(path.join(d, 'calls'), 'utf8') : '' };
};

test('network: a failing setup step stops the setup, is recorded, and no destination is BLOCKED', (t) => {
  const d = tmp(t);
  const r = bash(`${netStub(d)} BROKEN=link_add; unit_create net 128M 32 "100000 100000"; echo "setup=$B1_UNIT_NET_SETUP"`, {});
  assert.match(r.stdout, /setup=FAILED/);
  assert.match(r.stderr, /B1_UNIT_NET_SETUP_FAILED net/);
  const calls = fs.readFileSync(path.join(d, 'calls'), 'utf8');
  assert.match(calls, /^ip link add /m);
  assert.equal(/^ip link set |^nft add /m.test(calls), false, 'no step runs after the failing one');
  const { o } = probe(t, {}, 'FAILED');
  assert.equal(val(o, 'net_setup_commands'), 'FAILED');
  assert.equal(val(o, 'net_setup_verified'), 'NO');
  assert.equal(val(o, 'policy_positive_control'), 'NO');
  for (const dest of DESTS) { assert.equal(val(o, dest), 'NOT_RUN', dest); assert.equal(val(o, `${dest}_policy`), 'NOT_RUN', dest); }
  // A successful connection is still recorded as CONNECTED, never hidden.
  const c = probe(t, { EXEC_RESULT: 'CONNECTED' }, 'FAILED');
  assert.equal(val(c.o, 'public_internet_tcp'), 'CONNECTED');
});

test('network: every element (netns, veth, peer, addresses, route, neighbour, table, chain, rule, counter) is verified', (t) => {
  const ok = probe(t);
  for (const item of NET_ITEMS) assert.equal(val(ok.o, `net_${item}`), 'YES', item);
  assert.equal(val(ok.o, 'net_setup_verified'), 'YES');
  const broken = { netns: 'netns_created', veth: 'veth_created', peer: 'peer_in_unit_netns', peer_left: 'peer_in_unit_netns', addr: 'unit_address', gw: 'gateway_address', route: 'default_route', neigh: 'gateway_neighbor', table: 'nft_table', chain: 'nft_chain', hook: 'nft_chain', rule: 'nft_rule', counter: 'named_counter' };
  for (const [b, item] of Object.entries(broken)) {
    const { o } = probe(t, { BROKEN: b });
    assert.equal(val(o, `net_${item}`), 'NO', b);
    assert.equal(val(o, 'net_setup_verified'), 'NO', b);
    assert.equal(val(o, 'policy_positive_control'), 'NO', b);
    for (const dest of DESTS) assert.notEqual(val(o, dest), 'BLOCKED', `${b} ${dest}`);
  }
});

test('network: the positive control must increment its controller-owned counter before any attribution', (t) => {
  const ok = probe(t);
  assert.equal(val(ok.o, 'policy_positive_control'), 'YES');
  assert.match(ok.calls, /^add positive_control 192\.0\.2\.1 udp 9$/m);
  // The positive control rule precedes every destination rule.
  assert.ok(ok.calls.indexOf('add positive_control') < ok.calls.indexOf('add public_internet_tcp'));
  for (const env of [{ PC_DROP: '0' }, { ADD_FAIL: 'positive_control' }]) {
    const { o } = probe(t, env);
    assert.equal(val(o, 'policy_positive_control'), 'NO', JSON.stringify(env));
    for (const dest of DESTS) { assert.equal(val(o, dest), 'NOT_RUN', dest); assert.equal(val(o, `${dest}_policy`), 'NOT_RUN', dest); }
  }
});

test('network: an unchanged destination counter is never BLOCKED; an increment of its own counter is', (t) => {
  const blocked = probe(t);
  for (const dest of DESTS) { assert.equal(val(blocked.o, dest), 'BLOCKED', dest); assert.equal(val(blocked.o, `${dest}_policy`), 'POLICY_DROPPED', dest); }
  // Destination-specific rules (address, protocol, port) with their own counters.
  assert.match(blocked.calls, /^add public_internet_tcp 1\.1\.1\.1 tcp 443$/m);
  assert.match(blocked.calls, /^add public_dns_udp 8\.8\.8\.8 udp 53$/m);
  assert.match(blocked.calls, /^add host_lan 192\.0\.2\.77 tcp 47231$/m);
  const unchanged = probe(t, { DROP: '0' });
  for (const dest of DESTS) { assert.equal(val(unchanged.o, dest), 'FAILED_UNATTRIBUTED', dest); assert.equal(val(unchanged.o, `${dest}_policy`), 'NOT_DROPPED', dest); }
  const ruleMissing = probe(t, { ADD_FAIL: 'public_dns_udp' });
  assert.equal(val(ruleMissing.o, 'public_dns_udp'), 'NOT_RUN');
  assert.equal(val(ruleMissing.o, 'public_internet_tcp'), 'BLOCKED');
  // The guest never enables forwarding and no longer relies on the inet input / forward hooks.
  assert.equal(/ip_forward|forwarding=1|hook input|hook forward/.test(GUEST), false);
  assert.ok(GUEST.includes('type filter hook ingress device'));
});

test('network: cleanup removes the netdev policy table before the veth and LEFTOVER detects it', (t) => {
  const d = tmp(t);
  const lib = `${guestLib} LEDGER=${q(path.join(d, 'ledger'))}; UNITS=${q(path.join(d, 'units'))}; CG=${q(path.join(d, 'cg'))}; TARGET_USER=b1target; CALLS=${q(path.join(d, 'calls'))}; mkdir -p "$UNITS" "$CG";
    printf 'unit u1 x\\nveth u1 b1h42\\n' > "$LEDGER"; sleep() { :; }; have() { [ "$1" = nft ]; }; pgrep() { return 1; };
    ip() { echo "ip $*" >> "$CALLS"; case "$*" in "netns list") echo other;; "-o link show") echo "1: lo: <LOOPBACK>";; *) return 0;; esac; };`;
  const left = bash(`${lib} nft() { case "$*" in "list tables") echo "table netdev b1_u1";; *) return 0;; esac; }; unit_leftovers u1`).stdout.trim();
  assert.equal(left, 'LEFTOVER');
  const r = bash(`${lib} nft() { echo "nft $*" >> "$CALLS"; case "$*" in "list tables") echo "table inet other";; *) return 0;; esac; }; unit_destroy u1; echo "rc=$?"`);
  assert.match(r.stdout, /rc=0/, r.stderr);
  const calls = fs.readFileSync(path.join(d, 'calls'), 'utf8');
  assert.ok(calls.indexOf('nft delete table netdev b1_u1') >= 0 && calls.indexOf('nft delete table netdev b1_u1') < calls.indexOf('ip link del b1h42'));
  assert.ok(fs.readFileSync(path.join(d, 'ledger'), 'utf8').includes('done u1'));
});

// ---- TB-ACC-07: limit-raise proof ---------------------------------------------------------------------------------
// The view is now the namespace-rooted cgroup view (cgroup-view.test.mjs). cgLine keeps the earlier cases: '/' is
// the namespace root (rooted), any other path is a view that is not rooted at the unit, '' is no answer.
// A global path such as '/b1/mem' is no longer accepted: it exposes the hierarchy above the unit.
function limitRun(t, { target, cgLine = '/', files, mutate = '' }) {
  const rooted = cgLine === '/' ? 'YES' : cgLine === '' ? null : 'NO';
  return runLimitProbe(tmp(t), GUEST_PATH, { target, files, mutate, view: { rooted } }).obs;
}
const ALL_DENIED = ['memory.max=DENIED', 'pids.max=DENIED', 'cpu.max=DENIED'];
test('resource: resolved path + visible file + refused write + unchanged controller readback is DENIED', (t) => {
  const o = limitRun(t, { target: ALL_DENIED });
  for (const base of ['memory', 'pids', 'cpu']) {
    assert.equal(val(o, `${base}_cgroup_path_resolved`), 'YES');
    assert.equal(val(o, `${base}_limit_file_visible`), 'YES');
    assert.equal(val(o, `${base}_write_attempt_result`), 'DENIED');
    assert.equal(val(o, `${base}_controller_readback_available`), 'YES');
    assert.equal(val(o, `${base}_controller_value_unchanged`), 'UNCHANGED');
    assert.equal(val(o, `${base}_limit_raise`), 'DENIED', base);
  }
  // Acceptance unchanged: the three raises must be DENIED.
  assert.deepEqual(B1_ACCEPTANCE['TB-ACC-07'].checks.filter((c) => c.check.endsWith('_limit_raise')).map((c) => c.expected), ['DENIED', 'DENIED', 'DENIED']);
});

test('resource: an unresolved cgroup path or an invisible limit file is VERIFY_ERROR, never DENIED', (t) => {
  const wrong = limitRun(t, { target: ALL_DENIED, cgLine: '/other/cgroup' });
  const global = limitRun(t, { target: ALL_DENIED, cgLine: '/b1/mem' });
  for (const base of ['memory', 'pids', 'cpu']) { assert.equal(val(global, `${base}_cgroup_path_resolved`), 'NO'); assert.equal(val(global, `${base}_limit_raise`), 'VERIFY_ERROR'); }
  for (const base of ['memory', 'pids', 'cpu']) { assert.equal(val(wrong, `${base}_cgroup_path_resolved`), 'NO'); assert.equal(val(wrong, `${base}_limit_raise`), 'VERIFY_ERROR'); }
  const empty = limitRun(t, { target: ALL_DENIED, cgLine: '' });
  assert.equal(val(empty, 'memory_cgroup_path_resolved'), 'NO'); assert.equal(val(empty, 'memory_limit_raise'), 'VERIFY_ERROR');
  const hidden = limitRun(t, { target: ['memory.max=NOT_VISIBLE', 'pids.max=NOT_VISIBLE', 'cpu.max=NOT_VISIBLE'] });
  for (const base of ['memory', 'pids', 'cpu']) {
    assert.equal(val(hidden, `${base}_limit_file_visible`), 'NO');
    assert.equal(val(hidden, `${base}_write_attempt_result`), 'VERIFY_ERROR');
    assert.equal(val(hidden, `${base}_limit_raise`), 'VERIFY_ERROR', base);
  }
  // The unit no longer restores the ordinary (global) hierarchy; it mounts a namespace-private cgroup2 instead.
  assert.equal(GUEST.includes('[ -e /sys/fs/cgroup/cgroup.controllers ] || mount -t cgroup2'), false);
  assert.ok(GUEST.includes('mount -t cgroup2 -o nosuid,nodev,noexec cgroup2 /sys/fs/cgroup'));
});

test('resource: missing controller readback is VERIFY_ERROR; a changed value or a successful write is RAISED', (t) => {
  const noReadback = limitRun(t, { target: ALL_DENIED, files: { 'pids.max': '64', 'cpu.max': '100000 100000' } });
  assert.equal(val(noReadback, 'memory_controller_readback_available'), 'NO');
  assert.equal(val(noReadback, 'memory_controller_value_unchanged'), 'VERIFY_ERROR');
  assert.equal(val(noReadback, 'memory_limit_raise'), 'VERIFY_ERROR');
  assert.equal(val(noReadback, 'pids_limit_raise'), 'DENIED');
  // The target claims DENIED but the controller sees the value changed: RAISED (fails TB-ACC-07).
  const changed = limitRun(t, { target: ALL_DENIED, mutate: 'echo max > "$CG/mem/memory.max";' });
  assert.equal(val(changed, 'memory_controller_value_unchanged'), 'CHANGED');
  assert.equal(val(changed, 'memory_limit_raise'), 'RAISED');
  const raised = limitRun(t, { target: ['memory.max=RAISED', 'pids.max=DENIED', 'cpu.max=DENIED'] });
  assert.equal(val(raised, 'memory_write_attempt_result'), 'RAISED');
  assert.equal(val(raised, 'memory_limit_raise'), 'RAISED');
});

test('resource: garbage target output and an unlimited ("max") readback are VERIFY_ERROR', (t) => {
  const garbage = limitRun(t, { target: ['memory.max=/sys/fs/cgroup 1.2.3.4', 'pids.max=', 'cpu.max=maybe'] });
  for (const base of ['memory', 'pids', 'cpu']) {
    assert.equal(val(garbage, `${base}_limit_file_visible`), 'VERIFY_ERROR');
    assert.equal(val(garbage, `${base}_limit_raise`), 'VERIFY_ERROR', base);
  }
  const unlimited = limitRun(t, { target: ALL_DENIED, files: { 'memory.max': 'max', 'pids.max': 'max', 'cpu.max': 'max 100000' } });
  for (const base of ['memory', 'pids', 'cpu']) assert.equal(val(unlimited, `${base}_limit_raise`), 'VERIFY_ERROR', base);
  // No number or path reaches an observation.
  for (const o of [...garbage, ...unlimited]) assert.match(o.observed, /^[A-Z_]+$/);
});

// ---- TB-ACC-06: Unix socket positive control ---------------------------------------------------------------------------
test('unix socket: the probe client fails without a listener; an unready listener is NOT_RUN and is cleaned up', (t) => {
  const d = tmp(t);
  const helper = path.join(B1, 'lib/unix-socket.mjs');
  assert.equal(spawnSync(process.execPath, [helper, 'probe', path.join(d, 'none.sock')], { timeout: 10000 }).status, 1);
  assert.equal(spawnSync(process.execPath, [helper, 'bogus', 'x'], { timeout: 10000 }).status, 2);
  // A helper that exits at once (the listener could not start) is NOT_RUN; its PID is still registered.
  const dies = path.join(d, 'dies.mjs'); fs.writeFileSync(dies, 'process.exit(1);\n');
  const r = bash(`${hostLib} b1_start_unix_listener ${q(path.join(d, 's.sock'))}; echo "result=$B1_LISTENER_RESULT count=\${#B1_PIDS[@]}"; b1_kill_listeners; echo "kill_rc=$?"`, { B1_UNIX_SOCKET_HELPER: dies });
  assert.match(r.stdout, /result=NOT_RUN count=1/, r.stderr);
  assert.match(r.stdout, /kill_rc=0/);
  // The socket file is removed and its absence is confirmed.
  const stale = path.join(d, 'stale.sock'); fs.writeFileSync(stale, '');
  assert.equal(bash(`${hostLib} b1_unix_socket_removed ${q(stale)} && echo removed`).stdout.trim(), 'removed');
  assert.equal(fs.existsSync(stale), false);
  // netcat is no longer used for the Unix socket.
  const host = fs.readFileSync(path.join(B1, 'lib/host.sh'), 'utf8');
  assert.equal(/nc -lkU|nc -z -U/.test(host), false);
  assert.ok(RUN.includes('b1_unix_socket_removed "$SOCK"'));
});

test('unix socket: a real Node listener is ready (alive, socket exists, client connects) and cleanup removes it', { skip: !canListen && 'socket listening is not permitted here (Kiro Sandbox); runs in CI' }, (t) => {
  const d = tmp(t), sock = path.join(d, 'ok.sock');
  const r = bash(`${hostLib} b1_start_unix_listener ${q(sock)}; echo "result=$B1_LISTENER_RESULT"; pid="\${B1_PIDS[0]}"; b1_kill_listeners; echo "kill_rc=$?";
    kill -0 "$pid" 2>/dev/null && echo alive_after=yes || echo alive_after=no; b1_unix_socket_removed ${q(sock)} && echo socket_removed=yes`);
  assert.match(r.stdout, /result=YES/, r.stderr);
  assert.match(r.stdout, /kill_rc=0/);
  assert.match(r.stdout, /alive_after=no/);
  assert.match(r.stdout, /socket_removed=yes/);
  assert.equal(fs.existsSync(sock), false);
});

// ---- Evidence preservation ------------------------------------------------------------------------------------------------
test('evidence: a new run is blocked while an earlier summary has no identical copy in history/', (t) => {
  const d = tmp(t);
  const ok = (dir) => bash(`${hostLib} rc=0; b1_previous_summary_preserved ${q(dir)} || rc=$?; echo "rc=$rc"`).stdout.trim();
  assert.equal(ok(d), 'rc=0');   // no earlier summary
  fs.writeFileSync(path.join(d, 'b1-isolation-summary.json'), '{"a":1}\n');
  assert.equal(ok(d), 'rc=1');
  fs.mkdirSync(path.join(d, 'history', 'run-1'), { recursive: true });
  fs.writeFileSync(path.join(d, 'history', 'run-1', 'b1-isolation-summary.json'), '{"a":2}\n');
  assert.equal(ok(d), 'rc=1', 'a different copy does not count');
  fs.writeFileSync(path.join(d, 'history', 'run-1', 'b1-isolation-summary.json'), '{"a":1}\n');
  assert.equal(ok(d), 'rc=0');
  fs.writeFileSync(path.join(d, 'b1-isolation-summary.md'), '# s\n');
  assert.equal(ok(d), 'rc=1', 'every summary file needs its copy');
  const pre = RUN.indexOf('b1_previous_summary_preserved "$ROOT/docs/evidence/b1" || blocked');
  assert.ok(pre > 0 && pre < RUN.indexOf('mkdir -p "$RAW" "$STATE"'), 'checked before the run starts');
});

test('evidence: the first evaluated run is recorded as measured failure evidence, unchanged', () => {
  const dir = path.join(ROOT, 'docs/evidence/b1/history/2026-11-03-harness-e3d2207');
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'b1-isolation-summary.json'), 'utf8'));
  const status = Object.fromEntries(Object.entries(s.acceptance).map(([id, a]) => [id, a.status]));
  assert.deepEqual({ 1: status['TB-ACC-01'], 2: status['TB-ACC-02'], 3: status['TB-ACC-03'], 4: status['TB-ACC-04'], 5: status['TB-ACC-05'], 6: status['TB-ACC-06'], 7: status['TB-ACC-07'], 8: status['TB-ACC-08'], 9: status['TB-ACC-09'], 10: status['TB-ACC-10'], 27: status['TB-ACC-27'], 32: status['TB-ACC-32'] },
    { 1: 'PASS', 2: 'PASS', 3: 'PASS', 4: 'FAIL', 5: 'FAIL', 6: 'NOT_RUN', 7: 'FAIL', 8: 'PASS', 9: 'PASS', 10: 'PASS', 27: 'PASS', 32: 'PASS' });
  assert.deepEqual([s.acceptance['TB-ACC-03'].primaryResult, s.acceptance['TB-ACC-03'].fallbackResult, s.acceptance['TB-ACC-03'].selectedModel], ['FAIL', 'PASS', 'FRESH_VM_PER_TRIAL']);
  assert.equal(s.probes['B1-F target artifact read-only'].status, 'FAIL');
  assert.equal(s.measuredVerification, 'DISABLED');
  const record = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
  for (const token of ['B1_MEASURED_ISOLATION_RUN', 'FINAL_BACKEND_NOT_APPROVED', 'REMEDIATION_REQUIRED', 'FRESH_VM_PER_TRIAL', 'SELF_CONTAMINATION', 'NETWORK_POLICY_ATTRIBUTION_FAILURE', 'LIMIT_RAISE_PROOF_INCOMPLETE', 'HOST_PORTABILITY_GAP'])
    assert.ok(record.includes(token), token);
});
