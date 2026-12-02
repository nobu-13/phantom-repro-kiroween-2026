// EC-ACC-41: the Node bootstrap authorization is bound to the exact reviewed commit AND the exact execution mode
// (SMOKE or FULL). No network: curl is a local stub in a throwaway repository copy. No Lima, no VM, no smoke run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadPins } from '../lib/pins.mjs';
import { B2E, FROZEN_B2_ENTRY_POLICY, ROOT, isDarwinArm, run, tmp } from './support.mjs';

const PINS = loadPins();
const HOST_SH = path.join(B2E, 'lib/host.sh');
const BOOT_SH = fs.readFileSync(path.join(B2E, 'bootstrap-node.sh'), 'utf8');
const RUN_SH = fs.readFileSync(path.join(B2E, 'run-entry-probes.sh'), 'utf8');
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const host = (body) => run('bash', ['-c', `source ${q(HOST_SH)}; ${body}`]);
const SHASUMS = (digest) => `${'1'.repeat(64)}  node-v26.13.0-darwin-arm64.tar.gz\n${digest}  node-v26.13.0-linux-arm64.tar.gz\n`;

function fakeRoot(t) {
  const root = tmp(t, 'b2e-mode-root-');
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
function curlStub(t, files) {
  const d = tmp(t, 'b2e-curl-'), bin = path.join(d, 'bin'), srv = path.join(d, 'srv'), log = path.join(d, 'calls');
  fs.mkdirSync(bin); fs.mkdirSync(srv);
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(srv, name), content);
  fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/sh\nout=""; url=""\nwhile [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; --proto|--retry) shift 2;; -*) shift;; *) url="$1"; shift;; esac; done\necho "$url" >> '${log}'\nf='${srv}'/"$(basename "$url")"\n[ -f "$f" ] || exit 22\ncp "$f" "$out"\n`, { mode: 0o755 });
  return { bin, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []) };
}
const bootstrap = (root, stub, args) => run('bash', [path.join(root, 'tools/b2-entry/bootstrap-node.sh'), ...args], { env: { PATH: `${stub.bin}:${process.env.PATH}`, HOME: root } });
const manifestOf = (root) => JSON.parse(fs.readFileSync(path.join(root, '.phantom-private/b2-entry/state/node-manifest.json'), 'utf8'));

test('EC-ACC-41 bootstrap: no, unknown or mixed mode, extra args and bad SHAs fail before network and private directory', (t) => {
  const root = fakeRoot(t), h = head(root);
  const cases = [
    [[], /MODE_FLAG_INVALID/], [['--authorized-commit', h], /MODE_FLAG_INVALID/], [['--authorized-full-run', '--authorized-commit', h], /MODE_FLAG_INVALID/],
    [['--smoke', '--authorized-commit', h], /MODE_FLAG_INVALID/], [['--authorized-smoke-run=1', '--authorized-commit', h], /MODE_FLAG_INVALID/],
    [['SMOKE', '--authorized-commit', h], /MODE_FLAG_INVALID/],
    [['--authorized-smoke-run', '--authorized-actual-run', '--authorized-commit', h], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-actual-run', '--authorized-smoke-run', '--authorized-commit', h], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-smoke-run', '--authorized-commit', h, '--authorized-actual-run'], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-smoke-run', '--authorized-commit', h, 'extra'], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-smoke-run'], /AUTHORIZED_COMMIT_MISSING/],
    [['--authorized-smoke-run', '--authorized-commit', h.slice(0, 12)], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-actual-run', '--authorized-commit', 'z'.repeat(40)], /AUTHORIZED_COMMIT_MALFORMED/],
    [['--authorized-smoke-run', '--authorized-commit', 'HEAD'], /AUTHORIZED_COMMIT_MALFORMED/],
  ];
  for (const [args, re] of cases) {
    const stub = curlStub(t, { 'SHASUMS256.txt': SHASUMS(PINS.node.sha256), [PINS.node.archive]: 'x' });
    const r = bootstrap(root, stub, args);
    assert.equal(r.status, 1, JSON.stringify(args)); assert.match(r.stderr, re, JSON.stringify(args));
    assert.deepEqual(stub.calls(), [], `no network: ${JSON.stringify(args)}`);
    assert.equal(fs.existsSync(path.join(root, '.phantom-private')), false, `no private directory: ${JSON.stringify(args)}`);
  }
  // A different (clean) HEAD than the authorized SHA, for both modes.
  run('git', ['-C', root, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'moved', '--no-gpg-sign']);
  for (const flag of ['--authorized-smoke-run', '--authorized-actual-run']) {
    const stub = curlStub(t, {});
    const r = bootstrap(root, stub, [flag, '--authorized-commit', h]);
    assert.equal(r.status, 1); assert.match(r.stderr, /AUTHORIZED_COMMIT_MISMATCH/);
    assert.deepEqual(stub.calls(), []); assert.equal(fs.existsSync(path.join(root, '.phantom-private')), false);
  }
});
test('EC-ACC-41 bootstrap: each exact mode passes the gate and binds its manifest to that mode and the commit', (t) => {
  for (const [flag, mode] of [['--authorized-smoke-run', 'SMOKE'], ['--authorized-actual-run', 'FULL']]) {
    const root = fakeRoot(t), h = head(root);
    const stub = curlStub(t, { 'SHASUMS256.txt': SHASUMS('f'.repeat(64)), [PINS.node.archive]: 'not reached' });
    const r = bootstrap(root, stub, [flag, '--authorized-commit', h]);
    assert.notEqual(r.status, 0);   // stops at the (stubbed) SHASUMS mismatch or at the platform check
    assert.doesNotMatch(r.stderr, /MODE_FLAG_INVALID|AUTHORIZED_COMMIT_|not exactly the B2 Entry Closure scope|not clean|pin is invalid/);
    if (isDarwinArm) {
      assert.deepEqual(stub.calls(), [PINS.node.shasumsUrl]);
      const m = manifestOf(root);
      assert.equal(m.authorizationMode, mode); assert.equal(m.authorizedHarnessCommit, h);
    } else assert.match(r.stderr, /pinned to the macOS arm64 host/);
  }
});
test('EC-ACC-41 bootstrap: the mode and commit gates precede curl, the private directory and any manifest write', () => {
  const code = BOOT_SH.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');   // executable lines only
  const at = (s) => { const i = code.indexOf(s); assert.ok(i >= 0, s); return i; };
  const order = ['AUTH_MODE="$(b2e_mode_from_flag "${1:-}")" || die', '[ "${2:-}" = "--authorized-commit" ]', 'b2e_authorized_commit_check "$ROOT"', 'lib/authorization.mjs',
    'b1_workspace_clean "$ROOT"', 'pins.mjs" validate', 'mkdir -p "$ASSETS"', "trap 'write_manifest' EXIT", 'fetch "$SHASUMS_URL"'].map(at);
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] < order[i], `order ${i}: ${order.join(' ')}`);
  // The only curl invocation is inside fetch(), defined after the private directory; nothing networked precedes the gates.
  const curlCalls = [...code.matchAll(/\bcurl --/g)].map((m) => m.index);
  assert.equal(curlCalls.length, 1); assert.ok(curlCalls[0] > at('mkdir -p "$ASSETS"'));
  assert.ok(at('command -v curl') > at('b1_workspace_clean "$ROOT"'));   // a presence check only, after the gates
  assert.match(BOOT_SH, /"authorizationMode": "\$AUTH_MODE",/);
});
test('EC-ACC-41 bootstrap: the next command is the runner of exactly the bootstrapped mode', () => {
  assert.match(BOOT_SH, /run-entry-probes\.sh \$\(b2e_flag_for_mode "\$AUTH_MODE"\) --authorized-commit \$AUTHORIZED_COMMIT"/);
  assert.doesNotMatch(BOOT_SH.split('\n').filter((l) => /b2e_log "Node\.js runtime verified/.test(l)).join('\n'), /--authorized-actual-run|--authorized-smoke-run/);
  assert.equal(host('b2e_flag_for_mode SMOKE').stdout, '--authorized-smoke-run\n');
  assert.equal(host('b2e_flag_for_mode FULL').stdout, '--authorized-actual-run\n');
  assert.notEqual(host('b2e_flag_for_mode smoke').status, 0); assert.notEqual(host('b2e_flag_for_mode ""').status, 0);
  // Flag -> mode: only the two exact flags.
  assert.equal(host('b2e_mode_from_flag --authorized-smoke-run').stdout, 'SMOKE\n');
  assert.equal(host('b2e_mode_from_flag --authorized-actual-run').stdout, 'FULL\n');
  for (const f of ['', '--authorized-smoke-run ', '--authorized-actual', 'FULL', 'SMOKE', '--authorized-commit']) {
    const r = host(`b2e_mode_from_flag ${q(f)}`);
    assert.equal(r.status, 1, JSON.stringify(f)); assert.equal(r.stdout, 'MODE_FLAG_INVALID\n');
  }
});

// ---- runner side: the manifest must match the exact mode and the exact commit ------------------------------------------
function manifest(t, m) { const f = path.join(tmp(t, 'b2e-nm-'), 'node-manifest.json'); fs.writeFileSync(f, typeof m === 'string' ? m : JSON.stringify(m)); return f; }
// The two runner lines of run-entry-probes.sh (commit binding, then mode binding), as one gate result.
const runnerGate = (nm, sha, runMode) => host(`AUTHORIZED_COMMIT=${q(sha)}; RUN_MODE=${q(runMode)};
  b2e_manifest_commit_bound ${q(nm)} "$AUTHORIZED_COMMIT" || { echo AUTHORIZED_COMMIT_MISMATCH; exit 3; }
  REQUIRED_MANIFEST_MODE="$(b2e_required_manifest_mode "$RUN_MODE")" || { echo MODE_INVALID; exit 3; }
  manifest_mode="$(b2e_manifest_mode_check ${q(nm)} "$REQUIRED_MANIFEST_MODE")" || { echo "$manifest_mode"; exit 3; }
  echo MODE_GATE_PASS`);
test('EC-ACC-41 runner: SMOKE / FULL manifests authorize only their own mode, with the exact commit', (t) => {
  const h = 'a'.repeat(40), other = 'b'.repeat(40);
  const smoke = manifest(t, { kind: 'b2e-node-manifest', authorizedHarnessCommit: h, authorizationMode: 'SMOKE' });
  const full = manifest(t, { kind: 'b2e-node-manifest', authorizedHarnessCommit: h, authorizationMode: 'FULL' });
  // Positive.
  assert.equal(runnerGate(smoke, h, 'smoke').stdout, 'MODE_GATE_PASS\n');
  assert.equal(runnerGate(full, h, 'full').stdout, 'MODE_GATE_PASS\n');
  // Cross-mode reuse.
  for (const [nm, mode] of [[smoke, 'full'], [full, 'smoke']]) {
    const r = runnerGate(nm, h, mode);
    assert.equal(r.status, 3); assert.equal(r.stdout, 'NODE_MANIFEST_MODE_MISMATCH\n');
  }
  // Missing / unknown / malformed mode, malformed manifest.
  const cases = [[{ kind: 'b2e-node-manifest', authorizedHarnessCommit: h }, 'NODE_MANIFEST_MODE_MISSING'],
    [{ kind: 'b2e-node-manifest', authorizedHarnessCommit: h, authorizationMode: 'UNKNOWN' }, 'NODE_MANIFEST_MODE_UNKNOWN'],
    [{ kind: 'b2e-node-manifest', authorizedHarnessCommit: h, authorizationMode: 'smoke' }, 'NODE_MANIFEST_MODE_UNKNOWN'],
    [{ kind: 'b2e-node-manifest', authorizedHarnessCommit: h, authorizationMode: '' }, 'NODE_MANIFEST_MODE_UNKNOWN'],
    [{ kind: 'b2e-node-manifest', authorizedHarnessCommit: h, authorizationMode: ['SMOKE'] }, 'NODE_MANIFEST_MODE_UNKNOWN'],
    [{ kind: 'b2e-node-manifest', authorizedHarnessCommit: h, authorizationMode: 'SMOKE FULL' }, 'NODE_MANIFEST_MODE_UNKNOWN']];
  for (const [m, want] of cases) for (const mode of ['smoke', 'full']) {
    const r = runnerGate(manifest(t, m), h, mode);
    assert.equal(r.status, 3); assert.equal(r.stdout, `${want}\n`, `${JSON.stringify(m)} ${mode}`);
  }
  for (const text of ['{not json', '[]', 'null']) assert.equal(host(`b2e_manifest_mode_check ${q(manifest(t, text))} SMOKE`).stdout, 'NODE_MANIFEST_UNREADABLE\n', text);
  assert.equal(host(`b2e_manifest_mode_check ${q(path.join(tmp(t), 'absent.json'))} FULL`).stdout, 'NODE_MANIFEST_UNREADABLE\n');
  // Correct mode, wrong commit.
  for (const [nm, mode] of [[smoke, 'smoke'], [full, 'full']]) {
    const r = runnerGate(nm, other, mode);
    assert.equal(r.status, 3); assert.equal(r.stdout, 'AUTHORIZED_COMMIT_MISMATCH\n');
  }
  // The requested mode itself must be exact.
  assert.equal(host(`b2e_manifest_mode_check ${q(smoke)} smoke`).stdout, 'NODE_MANIFEST_MODE_REQUEST_INVALID\n');
  assert.equal(host('b2e_required_manifest_mode smoke').stdout, 'SMOKE\n'); assert.equal(host('b2e_required_manifest_mode full').stdout, 'FULL\n');
  for (const m of ['', 'SMOKE', 'FULL', 'actual']) assert.notEqual(host(`b2e_required_manifest_mode ${q(m)}`).status, 0, m);
  // No manifest value or path ever appears in the gate output.
  assert.doesNotMatch(runnerGate(manifest(t, { authorizedHarnessCommit: h, authorizationMode: '/Users/x' }), h, 'smoke').stdout, /\/Users|x/);
});
test('EC-ACC-41 runner: the mode binding sits between the commit binding and any VM or raw evidence', () => {
  const at = (s) => { const i = RUN_SH.indexOf(s); assert.ok(i > 0, s); return i; };
  const order = ['RUN_MODE=""', 'b2e_authorized_commit_check "$ROOT"', 'b2e_manifest_commit_bound "$NM" "$AUTHORIZED_COMMIT"',
    'REQUIRED_MANIFEST_MODE="$(b2e_required_manifest_mode "$RUN_MODE")" || b2e_blocked', 'manifest_mode="$(b2e_manifest_mode_check "$NM" "$REQUIRED_MANIFEST_MODE")" || b2e_blocked',
    'mkdir -p "$RAW"', 'b2e_run_trials "$TRIAL_FILE"'].map(at);
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] < order[i], `order ${i}`);
  // The mode is compared only through the shared helpers (no literal SMOKE / FULL comparison in the runner).
  assert.doesNotMatch(RUN_SH, /authorizationMode/);
  assert.doesNotMatch(RUN_SH, /= "?(SMOKE|FULL)"? \]/);
});
test('EC-ACC-41 the smoke and full plans are unchanged (10 / 94) and the first Actual Evidence is untouched', () => {
  const smoke = run(process.execPath, [path.join(B2E, 'lib/smoke-plan.mjs'), path.join(B2E, 'config/resource-plan.json')]).stdout.trim().split('\n');
  const full = run(process.execPath, [path.join(B2E, 'lib/trial-plan.mjs'), path.join(B2E, 'config/resource-plan.json')]).stdout.trim().split('\n');
  assert.equal(smoke.length, 10); assert.equal(full.length, 94);
  const sha = (f) => run('shasum', ['-a', '256', path.join(ROOT, f)]).stdout.slice(0, 64);
  // The first Actual Evidence is immutable in its history directory (the top-level summary rolls forward to the latest
  // accepted run; EC-ACC-12 preserves its byte-identical history copy).
  if (run('shasum', ['--version']).status === 0) assert.equal(sha('docs/evidence/b2-entry/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70/b2-entry-summary.json'), 'fe9b23a09ee31287fbbd82ecb884a63f61667039f3758128cbcb5a233ed7624c');
});
