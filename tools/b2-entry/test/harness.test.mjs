// EC-01 runtime pin and harness PREP tests (EC-ACC-01, EC-ACC-02, EC-ACC-17, EC-ACC-18). No network: curl is a
// local stub in a throwaway repository copy. No Lima, no VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { compareShasums, isExactVersion, loadPins, shasumsEntry, validateNodePin, validatePins } from '../lib/pins.mjs';
import { elfIdentity } from '../lib/elf.mjs';
import { EXPECTED, checkScope } from '../lib/authorization.mjs';
import { METHOD_SCOPE, engagementTrials, trialPlan } from '../lib/trial-plan.mjs';
import { B2E, FROZEN_B2_ENTRY_POLICY, ROOT, isDarwinArm, run, sha, tmp } from './support.mjs';

const PINS = loadPins();
const GUEST = fs.readFileSync(path.join(B2E, 'guest/entry-guest.sh'), 'utf8');
const B1_GUEST = fs.readFileSync(path.join(ROOT, 'tools/b1/guest/probe-guest.sh'), 'utf8');
const SHASUMS = (digest) => `${'1'.repeat(64)}  node-v26.13.0-darwin-arm64.tar.gz\n${digest}  node-v26.13.0-linux-arm64.tar.gz\n${'2'.repeat(64)}  node-v26.13.0-linux-x64.tar.gz\n`;

// Throwaway repository root with tools/b1, tools/b2-entry, prep-policy.json and a git repo (for check-ignore).
function fakeRoot(t, mutatePins) {
  const root = tmp(t, 'b2e-root-');
  for (const p of ['tools/b1', 'tools/b2-entry', 'prep-policy.json', '.gitignore']) fs.cpSync(path.join(ROOT, p), path.join(root, p), { recursive: true });
  fs.copyFileSync(FROZEN_B2_ENTRY_POLICY, path.join(root, 'prep-policy.json'));   // the B2 Entry Closure scope (frozen); the live policy is B2-P1a
  if (mutatePins) { const f = path.join(root, 'tools/b2-entry/config/pins.json'); const p = JSON.parse(fs.readFileSync(f, 'utf8')); mutatePins(p); fs.writeFileSync(f, JSON.stringify(p, null, 2)); }
  // The bootstrap gate requires a clean tracked workspace, so commit the fixture (HEAD must exist).
  run('git', ['init', '-q', root]);
  // Throwaway repo only: no background auto gc / maintenance that could still write into .git during the cleanup
  // (observed with git 2.54: loose objects were packed in the background after a commit, and the tmp rmSync failed
  // with ENOTEMPTY).
  for (const [k, v] of [['gc.auto', '0'], ['maintenance.auto', 'false']]) run('git', ['-C', root, 'config', k, v]);
  run('git', ['-C', root, 'add', '-A']);
  run('git', ['-C', root, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '-m', 'fixture', '--no-gpg-sign']);
  return root;
}
// curl stub: serves files from a local directory by URL basename and records every call. Never touches the network.
function curlStub(t, files) {
  const d = tmp(t, 'b2e-curl-'), bin = path.join(d, 'bin'), srv = path.join(d, 'srv'), log = path.join(d, 'calls');
  fs.mkdirSync(bin); fs.mkdirSync(srv);
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(srv, name), content);
  fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/sh\nout=""; url=""\nwhile [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; --proto|--tlsv1.2|--retry) [ "$1" = --tlsv1.2 ] && shift || shift 2;; -*) shift;; *) url="$1"; shift;; esac; done\necho "$url" >> '${log}'\nf='${srv}'/"$(basename "$url")"\n[ -f "$f" ] || exit 22\ncp "$f" "$out"\n`, { mode: 0o755 });
  return { bin, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []) };
}
const head = (root) => run('git', ['-C', root, 'rev-parse', 'HEAD']).stdout.trim();
// The default bootstrap arguments: the Human Authorization bound to the fixture's exact HEAD (EC-ACC-27).
const authorized = (root) => ['--authorized-actual-run', '--authorized-commit', head(root)];
const bootstrap = (root, stub, args = authorized(root)) => run('bash', [path.join(root, 'tools/b2-entry/bootstrap-node.sh'), ...args], { env: { PATH: `${stub.bin}:${process.env.PATH}`, HOME: root } });
const runEntry = (root, args = authorized(root)) => run('bash', [path.join(root, 'tools/b2-entry/run-entry-probes.sh'), ...args], { env: { HOME: root } });

test('EC-ACC-01 the committed runtime pin is valid, official and bound to the unchanged B1 pins', () => {
  assert.deepEqual(validatePins(PINS), []);
  assert.equal(PINS.node.version, '26.13.0'); assert.equal(PINS.node.arch, 'arm64'); assert.equal(PINS.node.platform, 'linux');
  assert.equal(PINS.status, 'PIN_PROPOSED_PENDING_HUMAN_REVIEW');
  assert.equal(sha(fs.readFileSync(path.join(ROOT, 'tools/b1/config/pins.json'))), PINS.b1Pins.sha256);
  assert.equal(PINS.node.source.archiveDownloaded, false);
});
test('EC-ACC-01 SHASUMS256.txt matching fails closed', () => {
  assert.equal(compareShasums(SHASUMS(PINS.node.sha256), PINS.node), 'MATCH');
  assert.equal(compareShasums(SHASUMS('f'.repeat(64)), PINS.node), 'PIN_DIFFERS_FROM_OFFICIAL');
  assert.equal(compareShasums(`${'1'.repeat(64)}  other.tar.gz\n`, PINS.node), 'SHASUMS_ENTRY_MISSING');
  assert.equal(compareShasums(SHASUMS(PINS.node.sha256) + SHASUMS(PINS.node.sha256), PINS.node), 'SHASUMS_ENTRY_DUPLICATED');
  assert.equal(compareShasums('<html>redirected</html>\n', PINS.node), 'SHASUMS_MALFORMED');
  assert.equal(shasumsEntry(SHASUMS(PINS.node.sha256), PINS.node.archive).sha256, PINS.node.sha256);
});
test('EC-ACC-01 architecture is checked from the ELF header without executing the binary', () => {
  const h = (cls, data, machine) => { const b = Buffer.alloc(64); b.set([0x7f, 0x45, 0x4c, 0x46, cls, data]); b.writeUInt16LE(machine, 18); return b; };
  assert.equal(elfIdentity(h(2, 1, 183)), 'ELF64_LE_AARCH64');
  assert.equal(elfIdentity(h(2, 1, 62)), 'ELF64_LE_X86_64');
  assert.equal(elfIdentity(h(1, 1, 183)), 'NOT_ELF64');
  assert.equal(elfIdentity(h(2, 2, 183)), 'NOT_LITTLE_ENDIAN');
  assert.equal(elfIdentity(Buffer.from('#!/bin/sh\necho synthetic-not-an-elf\n')), 'NOT_ELF');
  assert.equal(elfIdentity(Buffer.alloc(4)), 'ELF_TRUNCATED');
});
test('EC-ACC-01 bootstrap: an official SHASUMS that differs from the pin stops before the archive download', (t) => {
  const root = fakeRoot(t), stub = curlStub(t, { 'SHASUMS256.txt': SHASUMS('f'.repeat(64)), [PINS.node.archive]: 'not reached' });
  const r = bootstrap(root, stub);
  assert.notEqual(r.status, 0);
  if (isDarwinArm) {
    assert.match(r.stderr, /does not confirm the pinned SHA-256 \(PIN_DIFFERS_FROM_OFFICIAL\)/);
    assert.deepEqual(stub.calls(), [PINS.node.shasumsUrl]);
    const m = JSON.parse(fs.readFileSync(path.join(root, '.phantom-private/b2-entry/state/node-manifest.json'), 'utf8'));
    assert.equal(m.nodeResult, 'NOT_RUN'); assert.equal(m.shasumsResult, 'PIN_DIFFERS_FROM_OFFICIAL');
    assert.equal(m.authorizedHarnessCommit, head(root));
  }
});
test('EC-ACC-01 bootstrap: an archive whose digest differs from the pin is removed and reported', (t) => {
  const root = fakeRoot(t), stub = curlStub(t, { 'SHASUMS256.txt': SHASUMS(PINS.node.sha256), [PINS.node.archive]: 'not the real archive' });
  const r = bootstrap(root, stub);
  assert.notEqual(r.status, 0);
  if (isDarwinArm) {
    assert.match(r.stderr, /digest mismatch/);
    assert.equal(fs.existsSync(path.join(root, '.phantom-private/b2-entry/assets', PINS.node.archive)), false);
    const m = JSON.parse(fs.readFileSync(path.join(root, '.phantom-private/b2-entry/state/node-manifest.json'), 'utf8'));
    assert.equal(m.nodeResult, 'DIGEST_MISMATCH'); assert.equal(m.shasumsResult, 'MATCH');
  }
});

test('EC-ACC-02 floating or inexact runtime versions are rejected', () => {
  for (const v of ['latest', 'lts/*', 'lts', 'current', 'node', '26', '26.13', 'v26.13.0', '26.x', '26.13.x', '^26.13.0', '~26.13.0', '>=26', '26.13.0-rc.1', '26.13.*', '026.13.0', '', ' 26.13.0', '26.13.0 '])
    assert.equal(isExactVersion(v), false, JSON.stringify(v));
  assert.equal(isExactVersion('26.13.0'), true);
  const bad = (over) => validateNodePin({ ...PINS.node, ...over });
  assert.ok(bad({ version: 'latest' }).includes('floating_or_inexact_version'));
  assert.ok(bad({ version: '26' }).includes('floating_or_inexact_version'));
  assert.ok(bad({ url: 'https://nodejs.org/dist/latest-v26.x/node-v26.13.0-linux-arm64.tar.gz' }).includes('url_not_official_exact'));
  assert.ok(bad({ url: 'https://npmmirror.com/mirrors/node/v26.13.0/node-v26.13.0-linux-arm64.tar.gz' }).includes('url_not_official_exact'));
  assert.ok(bad({ url: 'http://nodejs.org/dist/v26.13.0/node-v26.13.0-linux-arm64.tar.gz' }).includes('url_not_official_exact'));
  assert.ok(bad({ archive: 'node-v26.13.0-linux-x64.tar.gz' }).includes('archive_name_inconsistent'));
  assert.ok(bad({ arch: 'x64' }).includes('arch_not_arm64'));
  assert.ok(bad({ sha256: 'ABC' }).includes('sha256_malformed'));
  assert.ok(bad({ version: '26.14.0' }).includes('url_not_official_or_inconsistent'));
});
test('EC-ACC-02 bootstrap with a floating pin exits before any network call (all platforms)', (t) => {
  const root = fakeRoot(t, (p) => { p.node.version = 'lts/*'; }), stub = curlStub(t, {});
  const r = bootstrap(root, stub);
  assert.equal(r.status, 1); assert.match(r.stderr, /pin is invalid/);
  assert.deepEqual(stub.calls(), []);
  assert.equal(fs.existsSync(path.join(root, '.phantom-private')), false);
});

test('EC-ACC-20 the bootstrap network step requires explicit Human Authorization and the exact scope', (t) => {
  // Without the flag: no curl, no private directory, no partial file.
  const r0 = bootstrap(fakeRoot(t), curlStub(t, {}), []);
  assert.equal(r0.status, 1); assert.match(r0.stderr, /needs a recorded Human Authorization/);
  // With the flag but a wrong repository scope: still no curl and no private directory.
  const root = fakeRoot(t, () => {});
  const f = path.join(root, 'prep-policy.json'); const p = JSON.parse(fs.readFileSync(f, 'utf8'));
  p.implementationAuthorizationScope = 'TASK_B_B2'; fs.writeFileSync(f, JSON.stringify(p, null, 2));
  run('git', ['-C', root, 'add', '-A']);
  run('git', ['-C', root, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '-m', 'scope', '--no-gpg-sign']);
  const stub = curlStub(t, { 'SHASUMS256.txt': SHASUMS(PINS.node.sha256), [PINS.node.archive]: 'x' });
  const r1 = bootstrap(root, stub);
  assert.equal(r1.status, 1); assert.match(r1.stderr, /not exactly the B2 Entry Closure scope \(SCOPE_MISMATCH\)/);
  assert.deepEqual(stub.calls(), []);
  assert.equal(fs.existsSync(path.join(root, '.phantom-private')), false);
  // Gate order: the flag, the authorized commit and the scope precede any network, the workspace-clean check and
  // the pin validation.
  const sh = fs.readFileSync(path.join(B2E, 'bootstrap-node.sh'), 'utf8');
  // (EC-ACC-41: the mode flag is parsed by the shared helper b2e_mode_from_flag, still the first gate.)
  const iFlag = sh.indexOf('AUTH_MODE="$(b2e_mode_from_flag "${1:-}")" || die'), iArg = sh.indexOf('[ "${2:-}" = "--authorized-commit" ]'),
    iCommit = sh.indexOf('b2e_authorized_commit_check "$ROOT"'), iScope = sh.indexOf('lib/authorization.mjs'), iClean = sh.indexOf('b1_workspace_clean'),
    iPin = sh.indexOf('pins.mjs" validate'), iPriv = sh.indexOf('mkdir -p "$ASSETS"'), iNet = sh.indexOf('fetch "$SHASUMS_URL"');
  assert.ok(iFlag > 0 && iFlag < iArg && iArg < iCommit && iCommit < iScope && iScope < iClean && iClean < iPin && iPin < iPriv && iPriv < iNet,
    `${iFlag} ${iArg} ${iCommit} ${iScope} ${iClean} ${iPin} ${iPriv} ${iNet}`);
});

test('EC-ACC-17 the execution unit keeps the approved B1 boundary', () => {
  assert.match(GUEST, /^B1_GUEST_LIB_ONLY=1$/m);
  assert.match(GUEST, /\. "\$H\/b1\/probe-guest\.sh"/);
  // The B1 unit lifecycle, network default deny and cleanup are reused, not redefined.
  for (const f of ['setup', 'unit_create', 'unit_net_setup', 'unit_destroy', 'unit_leftovers', 'unit_exec']) {
    assert.doesNotMatch(GUEST, new RegExp(`^${f}\\(\\) \\{`, 'm'), f);
    if (f !== 'unit_exec') assert.match(B1_GUEST, new RegExp(`^${f}\\(\\) \\{`, 'm'), f);
  }
  assert.match(B1_GUEST, /policy drop;/);
  // Every security-relevant element of B1's unit_exec is present in the B2 Entry launcher.
  for (const s of ['ip netns exec "b1-$2"', 'unshare --mount --pid --ipc --uts', '--fork --mount-proc --propagation private', 'mount -o remount,bind,ro /run/b1u/artifact',
    'mount -t tmpfs -o size=1m,mode=0700 tmpfs @B1@', 'mount -t cgroup2 -o nosuid,nodev,noexec cgroup2 /sys/fs/cgroup', 'mount -t tmpfs -o ro,size=4k,mode=0555 tmpfs /sys/fs/cgroup',
    'setpriv --reuid=@TU@ --regid=@TU@ --clear-groups --no-new-privs env -i', 'HOME=/run/b1u/home TMPDIR=/tmp LANG=C.UTF-8 TZ=UTC', '9>&-', 'echo $$ > "$1/cgroup.procs"'])
    assert.ok(GUEST.includes(s), s);
  for (const s of ['unshare --mount --pid --ipc --uts $cgflag --fork --mount-proc --propagation private', 'setpriv --reuid=\'"$TARGET_USER"\' --regid=\'"$TARGET_USER"\' --clear-groups --no-new-privs', 'mount -o remount,bind,ro /run/b1u/artifact'])
    assert.ok(B1_GUEST.includes(s), `B1 reference: ${s}`);
  // The tracer is placed before the process that joins the unit cgroup (it stays outside the unit).
  const launch = GUEST.slice(GUEST.indexOf('b2e_launch() {'), GUEST.indexOf('\n}\n', GUEST.indexOf('b2e_launch() {')));
  assert.ok(launch.indexOf('"${pre[@]}" /bin/bash -c') < launch.indexOf('cgroup.procs'));
  // Target stdin never carries controller data.
  assert.match(GUEST, /b2e_launch "\$id" "\$sz" "\$tracer" "\$script" "\$d\/post" < \/dev\/null/);
});
test('EC-ACC-17 the inner unit script is fully rendered (lib mode, no VM)', (t) => {
  const h = tmp(t, 'b2e-h-'); fs.mkdirSync(path.join(h, 'b1'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'tools/b1/guest/probe-guest.sh'), path.join(h, 'b1/probe-guest.sh'));
  const r = run('bash', ['-c', `B2E_HARNESS='${h}' source '${path.join(B2E, 'guest/entry-guest.sh')}' lib; TARGET_USER=b1target; B1_CGROUPNS=YES; b2e_inner 64`]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /@[A-Z0-9]+@/);
  assert.match(r.stdout, /size=64m,mode=1777/); assert.match(r.stdout, /mount --bind \/var\/lib\/b1\/artifact \/run\/b1u\/artifact/);
  assert.match(r.stdout, /"@?--cgroup"? = --cgroup/);
  assert.equal(run('bash', ['-n', '-c', r.stdout]).status, 0);
});
test('EC-ACC-17 python probes: syntax and the fanotify / inotify event layouts', (t) => {
  const py = run('python3', ['--version']);
  if (py.status !== 0) { t.skip('python3 not available on this host (the guest checks it at run time)'); return; }
  for (const f of ['fanotify_probe.py', 'inotify_probe.py']) {
    const r = run('python3', ['-c', `import ast,sys; ast.parse(open(sys.argv[1]).read())`, path.join(B2E, 'guest', f)]);
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
  const sizes = run('python3', ['-c', `import importlib.util as u,sys\nfor n,p in (("f",sys.argv[1]),("i",sys.argv[2])):\n  s=u.spec_from_file_location(n,p); m=u.module_from_spec(s); s.loader.exec_module(m)\n  print(m.META.size if n=="f" else m.EV.size)`,
    path.join(B2E, 'guest/fanotify_probe.py'), path.join(B2E, 'guest/inotify_probe.py')]);
  assert.equal(sizes.status, 0, sizes.stderr); assert.deepEqual(sizes.stdout.trim().split('\n'), ['24', '16']);
  // The listeners never install anything and run outside the unit (no unit_exec / setpriv inside them).
  for (const f of ['fanotify_probe.py', 'inotify_probe.py']) assert.doesNotMatch(fs.readFileSync(path.join(B2E, 'guest', f), 'utf8'), /apt|pip install|fatrace|subprocess/);
  assert.doesNotMatch(GUEST, /apt-get|apt install|fatrace" |pip install/);
});
test('shell syntax: host scripts (macOS /bin/bash 3.2 compatible) and the guest controller', () => {
  for (const f of ['bootstrap-node.sh', 'run-entry-probes.sh', 'lib/host.sh']) {
    assert.equal(run('/bin/bash', ['-n', path.join(B2E, f)]).status, 0, f);
    assert.equal(run('bash', ['-n', path.join(B2E, f)]).status, 0, f);
  }
  for (const f of ['guest/entry-guest.sh', 'guest/fixtures/path-shadow.sh']) assert.equal(run('bash', ['-n', path.join(B2E, f)]).status, 0, f);
});

test('EC-ACC-18 the actual run refuses to start without the explicit Human Authorization flag', (t) => {
  const root = fakeRoot(t);
  const r = run('bash', [path.join(root, 'tools/b2-entry/run-entry-probes.sh')], { env: { HOME: root } });
  assert.equal(r.status, 3); assert.match(r.stderr, /B2E_BLOCKED: the actual host probe needs a recorded Human Authorization/);
  assert.equal(fs.existsSync(path.join(root, '.phantom-private/b2-entry/raw')), false);
});
test('EC-ACC-18 with the flag, a wrong repository scope or missing assets block the run before any VM', (t) => {
  const root = fakeRoot(t);
  const f = path.join(root, 'prep-policy.json'); const p = JSON.parse(fs.readFileSync(f, 'utf8'));
  p.phase = 'task-b-b1-isolation'; fs.writeFileSync(f, JSON.stringify(p));
  const r = runEntry(root);
  assert.equal(r.status, 3);
  if (isDarwinArm) assert.match(r.stderr, /prep-policy\.json is not exactly the B2 Entry Closure scope \(PHASE_NOT_B2_ENTRY_CLOSURE\)/);
  const root2 = fakeRoot(t);
  const r2 = runEntry(root2);
  assert.equal(r2.status, 3);
  if (isDarwinArm) assert.match(r2.stderr, /B1 asset manifest missing/);
  for (const d of [root, root2]) assert.equal(fs.existsSync(path.join(d, '.phantom-private/b2-entry/raw')), false);
});
test('EC-ACC-19 repository authorization must match the committed B2 Entry Closure authorization exactly', () => {
  // B2-P1a Authorization Migration: the B2 Entry Closure authorization is checked as the frozen exact copy; the live
  // policy (B2-P1a) is not the B2 Entry scope, so the harness refuses to start (no fallback).
  const policy = JSON.parse(fs.readFileSync(FROZEN_B2_ENTRY_POLICY, 'utf8'));
  assert.equal(checkScope(policy), 'SCOPE_OK');
  assert.equal(checkScope(JSON.parse(fs.readFileSync(path.join(ROOT, 'prep-policy.json'), 'utf8'))), 'PHASE_NOT_B2_ENTRY_CLOSURE');
  // The checker's expectation equals the committed policy exactly (no subset).
  assert.deepEqual(policy.implementationAllowed, EXPECTED.implementationAllowed);
  assert.deepEqual(policy.implementationDenied, EXPECTED.implementationDenied);
  assert.deepEqual(policy.implementationAuthorizationBasis, EXPECTED.implementationAuthorizationBasis);
  assert.equal(policy.implementationAllowed.length, 6); assert.equal(policy.implementationDenied.length, 19);
  // Every deviation is a specific fail-closed token, never SCOPE_OK.
  assert.equal(checkScope({ ...policy, implementationAuthorizationScope: 'TASK_B_B2' }), 'SCOPE_MISMATCH');
  assert.equal(checkScope({ ...policy, phase: 'task-b-b1-isolation' }), 'PHASE_NOT_B2_ENTRY_CLOSURE');
  assert.equal(checkScope({ ...policy, productImplementationAuthorized: false }), 'SCOPE_NOT_AUTHORIZED');
  assert.equal(checkScope(undefined), 'POLICY_UNREADABLE');
  // An unknown allowed item added.
  assert.equal(checkScope({ ...policy, implementationAllowed: [...policy.implementationAllowed, 'runner_agent'] }), 'ALLOWED_MISMATCH');
  // A denied item added.
  assert.equal(checkScope({ ...policy, implementationDenied: [...policy.implementationDenied, 'extra_denied'] }), 'DENIED_MISMATCH');
  // A denied item removed.
  assert.equal(checkScope({ ...policy, implementationDenied: policy.implementationDenied.filter((x) => x !== 'measured_pass') }), 'DENIED_MISMATCH');
  // A required allowed item removed.
  assert.equal(checkScope({ ...policy, implementationAllowed: policy.implementationAllowed.filter((x) => x !== 'resource_policy_measurement') }), 'ALLOWED_MISMATCH');
  // The allowed list reordered (same set, different order).
  assert.equal(checkScope({ ...policy, implementationAllowed: [...policy.implementationAllowed].reverse() }), 'ALLOWED_MISMATCH');
  // The denied set reordered.
  assert.equal(checkScope({ ...policy, implementationDenied: [...policy.implementationDenied].reverse() }), 'DENIED_MISMATCH');
  // A basis commit changed.
  assert.equal(checkScope({ ...policy, implementationAuthorizationBasis: { ...policy.implementationAuthorizationBasis, b1MergeCommit: '0'.repeat(40) } }), 'BASIS_MISMATCH');
  assert.equal(checkScope({ ...policy, implementationAuthorizationBasis: { ...policy.implementationAuthorizationBasis, date: '2026-11-05' } }), 'BASIS_MISMATCH');
  // The scripts that touch the network or a VM are marked as user-executed steps.
  for (const f of ['bootstrap-node.sh', 'run-entry-probes.sh']) assert.match(fs.readFileSync(path.join(B2E, f), 'utf8'), /USER_EXECUTED_(NETWORKED|LOCAL)_STEP/);
});

test('EC-ACC-21 every empirical trial uses a fresh VM', () => {
  const plan = trialPlan();
  // Unique trial ids; one VM per trial (the run loops over exactly these, creating and deleting a VM each time).
  const ids = plan.map((x) => x.trialId);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(plan.length >= 90, `expected many trial VMs, got ${plan.length}`);
  // The items the Human Review named are each their own trial (separate VM).
  for (const method of ['strace', 'fanotify', 'inotify']) {
    const sc = METHOD_SCOPE[method];
    const cases = engagementTrials(method).map((x) => x.case);
    for (const i of [1, 2, 3]) { assert.ok(cases.includes(`observer_baseline_r${i}`)); assert.ok(cases.includes(`observer_r${i}`)); }
    for (const fx of ['positive', 'self_claim', 'fake_trace', 'mock_artifact', 'unrelated_process', 'path_shadow']) assert.ok(cases.includes(fx), `${method} ${fx}`);
    void sc;
  }
  // Each strace / fanotify failure injection is a separate trial.
  assert.ok(engagementTrials('strace').some((x) => x.case === 'failure_trace_truncated'));
  assert.ok(engagementTrials('fanotify').some((x) => x.case === 'failure_listener_killed'));
  // Each resource run is a separate trial.
  assert.ok(plan.filter((x) => x.group === 'EC03').length >= 40);
  // The run creates one VM per trial, verifies its delete, and fails if any trial VM is not confirmed gone
  // (since EC-ACC-25 it stops at the first unverified delete; see trial-gate.test.mjs).
  const RUN = fs.readFileSync(path.join(B2E, 'run-entry-probes.sh'), 'utf8');
  const HOST = fs.readFileSync(path.join(B2E, 'lib/host.sh'), 'utf8');
  assert.match(RUN, /lib\/trial-plan\.mjs/);
  assert.match(HOST, /while read -r trialId scope group kind caseName rest <&3; do/);
  assert.match(RUN, /b2e_run_trials "\$TRIAL_FILE"/);
  assert.match(RUN, /vm_up "\$1"/);
  assert.match(HOST, /del="\$\(b1_vm_delete_verified/);
  assert.match(HOST, /if \[ "\$del" != DELETED \]; then/);
  assert.match(RUN, /b2e_trial_vms_resolved "\$LEDGER" "\$\{VMS\[@\]:-\}" \|\| b2e_blocked/);
  // The guest performs exactly one trial per invocation (single-mode dispatch, no group runner).
  assert.doesNotMatch(GUEST, /engagement_mode\(\)/);
  assert.doesNotMatch(GUEST, /resources_mode\(\)/);
  for (const m of ['engagement-baseline', 'engagement-observe', 'resource', 'availability']) assert.ok(GUEST.includes(`${m})`), m);
});

test('EC-ACC-24 the B2 Entry tests run in GitHub Actions (authorized b2_entry_acceptance_tests)', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/verify.yml'), 'utf8');
  assert.match(wf, /npm run test:b2-entry/);
  assert.match(wf, /B2 Entry Closure static tests \(no network, no VM\)/);
  // The CI run is static: no network, no Lima, no VM, no Node download. The networked / VM scripts appear only
  // under `bash -n` (syntax), never executed, and the actual-run flag is never used in CI.
  assert.doesNotMatch(wf, /--authorized-actual-run/);
  assert.doesNotMatch(wf, /run: *bash tools\/b2-entry\/(bootstrap-node|run-entry-probes)\.sh/);
  // The B2 Entry acceptance tests were authorized by the (now frozen) B2 Entry Closure scope; they stay in CI as the
  // static regression of the closed B2 Entry harness. The live B2-P1a policy does not allow running the probes.
  const policy = JSON.parse(fs.readFileSync(FROZEN_B2_ENTRY_POLICY, 'utf8'));
  assert.ok(policy.implementationAllowed.includes('b2_entry_acceptance_tests'));
  const live = JSON.parse(fs.readFileSync(path.join(ROOT, 'prep-policy.json'), 'utf8'));
  assert.ok(!live.implementationAllowed.includes('b2_entry_acceptance_tests')); assert.ok(live.implementationDenied.includes('b2_entry_probe_execution'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['test:b2-entry'], 'node --test tools/b2-entry/test/');
});

// --- EC-ACC-27 Actual Human Authorization is bound to the exact independently reviewed harness commit ----------
const noSideEffects = (root, stub) => {
  if (stub) assert.deepEqual(stub.calls(), [], 'curl must not be called');
  assert.equal(fs.existsSync(path.join(root, '.phantom-private')), false, 'no private directory');
};
test('EC-ACC-27 bootstrap: a missing, short or malformed --authorized-commit is rejected before the network', (t) => {
  const root = fakeRoot(t), h = head(root);
  const cases = [
    [['--authorized-actual-run'], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-actual-run', '--authorized-commit'], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-actual-run', '--authorized-commit', ''], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-actual-run', '--authorized-commit', h, 'extra'], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-actual-run', `--authorized-commit=${h}`], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-actual-run', '--authorized-commit', h.slice(0, 12)], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-actual-run', '--authorized-commit', h.slice(0, 7)], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-actual-run', '--authorized-commit', h.toUpperCase()], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-actual-run', '--authorized-commit', 'g'.repeat(40)], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-actual-run', '--authorized-commit', `${h}0`], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-actual-run', '--authorized-commit', `${h}\n${h}`], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-actual-run', '--authorized-commit', 'HEAD'], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-actual-run', '--authorized-commit', 'feat/task-b-b2-entry-closure'], /AUTHORIZED_COMMIT_MALFORMED/],
  ];
  for (const [args, re] of cases) {
    const stub = curlStub(t, { 'SHASUMS256.txt': SHASUMS(PINS.node.sha256), [PINS.node.archive]: 'x' });
    const r = bootstrap(root, stub, args);
    assert.equal(r.status, 1, JSON.stringify(args)); assert.match(r.stderr, re, JSON.stringify(args));
    noSideEffects(root, stub);
  }
});
test('EC-ACC-27 bootstrap: a different clean HEAD is AUTHORIZED_COMMIT_MISMATCH (no curl, no private directory)', (t) => {
  const root = fakeRoot(t), reviewed = head(root);
  // The checkout moves to another (clean) commit after the Human Review.
  run('git', ['-C', root, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'moved', '--no-gpg-sign']);
  assert.notEqual(head(root), reviewed);
  assert.equal(run('git', ['-C', root, 'status', '--porcelain']).stdout, '');
  const stub = curlStub(t, { 'SHASUMS256.txt': SHASUMS(PINS.node.sha256), [PINS.node.archive]: 'x' });
  const r = bootstrap(root, stub, ['--authorized-actual-run', '--authorized-commit', reviewed]);
  assert.equal(r.status, 1); assert.match(r.stderr, /AUTHORIZED_COMMIT_MISMATCH/);
  noSideEffects(root, stub);
});
test('EC-ACC-27 bootstrap: the exact HEAD lets the gate continue to the later gates', (t) => {
  const root = fakeRoot(t), stub = curlStub(t, { 'SHASUMS256.txt': SHASUMS('f'.repeat(64)), [PINS.node.archive]: 'not reached' });
  const r = bootstrap(root, stub, authorized(root));
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stderr, /AUTHORIZED_COMMIT_|not exactly the B2 Entry Closure scope|not clean|pin is invalid/);
  if (isDarwinArm) {
    // The gate passed: the first network step happened (stub) and the manifest records the authorized commit.
    assert.deepEqual(stub.calls(), [PINS.node.shasumsUrl]);
    const m = JSON.parse(fs.readFileSync(path.join(root, '.phantom-private/b2-entry/state/node-manifest.json'), 'utf8'));
    assert.equal(m.authorizedHarnessCommit, head(root));
  } else assert.match(r.stderr, /pinned to the macOS arm64 host/);   // passed the commit, scope, clean and pin gates
});
test('EC-ACC-27 run-entry: a missing, malformed or different commit blocks before any VM or raw evidence', (t) => {
  const root = fakeRoot(t), reviewed = head(root);
  for (const [args, re] of [[['--authorized-actual-run'], /AUTHORIZED_COMMIT_MISSING/], [['--authorized-actual-run', '--authorized-commit', reviewed.slice(0, 12)], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-actual-run', '--authorized-commit', 'z'.repeat(40)], /AUTHORIZED_COMMIT_MALFORMED/]]) {
    const r = runEntry(root, args);
    assert.equal(r.status, 3, JSON.stringify(args)); assert.match(r.stderr, re);
  }
  run('git', ['-C', root, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'moved', '--no-gpg-sign']);
  const r = runEntry(root, ['--authorized-actual-run', '--authorized-commit', reviewed]);
  assert.equal(r.status, 3); assert.match(r.stderr, /B2E_BLOCKED: AUTHORIZED_COMMIT_MISMATCH/);
  assert.equal(fs.existsSync(path.join(root, '.phantom-private/b2-entry')), false);
  // With the exact HEAD, the commit gate continues (here to the scope / platform / asset gates).
  const r2 = runEntry(root);
  assert.equal(r2.status, 3); assert.doesNotMatch(r2.stderr, /AUTHORIZED_COMMIT_/);
  assert.equal(fs.existsSync(path.join(root, '.phantom-private/b2-entry/raw')), false);
});
test('EC-ACC-27 run-entry: gate order and the Node manifest commit binding precede VM creation', (t) => {
  const sh = fs.readFileSync(path.join(B2E, 'run-entry-probes.sh'), 'utf8');
  const idx = (s) => { const i = sh.indexOf(s); assert.ok(i > 0, s); return i; };
  const order = ['[ "${1:-}" = "--authorized-actual-run" ]', '[ "${2:-}" = "--authorized-commit" ]', 'b2e_authorized_commit_check "$ROOT"', 'lib/authorization.mjs',
    'b2e_manifest_commit_bound "$NM" "$AUTHORIZED_COMMIT"', 'b1_workspace_clean "$ROOT"', 'mkdir -p "$RAW"', 'b2e_run_trials "$TRIAL_FILE"', '"authorizedHarnessCommit": "$AUTHORIZED_COMMIT"'].map(idx);
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] < order[i], `order ${i}: ${order.join(' ')}`);
  // The node manifest binding: equal -> bound; different, missing or malformed -> refused.
  const d = tmp(t, 'b2e-nm-'), h = 'a'.repeat(40);
  const bound = (m) => { const f = path.join(d, 'm.json'); fs.writeFileSync(f, typeof m === 'string' ? m : JSON.stringify(m));
    return run('bash', ['-c', `source '${path.join(B2E, 'lib/host.sh')}'; b2e_manifest_commit_bound '${f}' '${h}'`]).status; };
  assert.equal(bound({ kind: 'b2e-node-manifest', authorizedHarnessCommit: h }), 0);
  assert.equal(bound({ kind: 'b2e-node-manifest', authorizedHarnessCommit: 'b'.repeat(40) }), 1);
  assert.equal(bound({ kind: 'b2e-node-manifest', authorizedHarnessCommit: h.slice(0, 12) }), 1);
  assert.equal(bound({ kind: 'b2e-node-manifest' }), 1);
  assert.equal(bound({ kind: 'b2e-node-manifest', authorizedHarnessCommit: '' }), 1);
  assert.equal(bound('{not json'), 1);
  // bootstrap writes the binding into the manifest.
  assert.match(fs.readFileSync(path.join(B2E, 'bootstrap-node.sh'), 'utf8'), /"authorizedHarnessCommit": "\$AUTHORIZED_COMMIT"/);
  // The commit check helper itself: only the exact 40-hex HEAD is OK.
  const root = fakeRoot(t), hh = head(root);
  const chk = (sha) => run('bash', ['-c', `source '${path.join(B2E, 'lib/host.sh')}'; b2e_authorized_commit_check "$1" "$2"`, 'x', root, sha]);
  assert.equal(chk(hh).stdout, 'AUTHORIZED_COMMIT_OK\n'); assert.equal(chk(hh).status, 0);
  assert.equal(chk('').stdout, 'AUTHORIZED_COMMIT_MISSING\n');
  assert.equal(chk(hh.slice(0, 39)).stdout, 'AUTHORIZED_COMMIT_MALFORMED\n');
  assert.equal(chk('0'.repeat(40)).stdout, 'AUTHORIZED_COMMIT_MISMATCH\n'); assert.equal(chk('0'.repeat(40)).status, 1);
  // Never in CI: the actual commands only appear in documentation and the scripts' own messages.
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, '.github/workflows/verify.yml'), 'utf8'), /--authorized-commit/);
});
