// B1 harness evidence-integrity tests (External Review FAIL_PENDING_FIX). No network, no Lima, no VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { B1_ACCEPTANCE, PINS, SIDES, buildSummary, evaluate, evaluateTrialModel, parseObservations } from '../sanitize-evidence.mjs';
import { checkLimaConfig, CONFIG_CHECKS } from '../lib/lima-config-check.mjs';

const B1 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bash = (script) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH } });
const hostLib = `set -u; source '${path.join(B1, 'lib/common.sh')}'; source '${path.join(B1, 'lib/host.sh')}';`;
const guestLib = `B1_GUEST_LIB_ONLY=1 source '${path.join(B1, 'guest/probe-guest.sh')}';`;
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-integrity-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
const line = (side, probe, check, observed) => JSON.stringify({ side, probe, check, observed });
const satisfying = (checks) => checks.flatMap((c) => (c.scope === 'each' ? SIDES : ['host']).map((s) => line(s, c.probe, c.check, c.expected)));
const RUN = { kind: 'b1-raw-run', completed: true, limaVersion: PINS.lima.version, limaArchiveSha256: PINS.lima.sha256, imageOs: PINS.image.os, imageSnapshot: PINS.image.snapshot, imageSha256: PINS.image.sha256 };
const without = (lines, check) => lines.filter((l) => !l.includes(`"check":"${check}"`));
const replace = (lines, check, observed) => lines.map((l) => (l.includes(`"check":"${check}"`) ? l.replace(/"observed":"[A-Z0-9_]+"/, `"observed":"${observed}"`) : l));

test('duplicate observation identity is rejected (no last-wins)', () => {
  const twice = [line('reference', 'H', 'primary_trial2_canaries_visible', 'FOUND'), line('reference', 'H', 'primary_trial2_canaries_visible', 'NONE')].join('\n');
  assert.throws(() => parseObservations(twice), /SANITIZE_ERROR duplicate_observation_identity/);
  // Same check on different sides is not a duplicate.
  assert.equal(parseObservations([line('reference', 'E', 'x', 'YES'), line('phantom', 'E', 'x', 'YES')].join('\n')).length, 2);
});

test('trial model: primary FAIL + fallback PASS keeps both results and selects FRESH_VM_PER_TRIAL', () => {
  const obs = (primary, fallback) => parseObservations(SIDES.flatMap((s) => [
    line(s, 'H', 'primary_trial1_canaries_written', 'YES'), line(s, 'H', 'primary_trial2_canaries_visible', primary),
    ...(fallback === undefined ? [] : [line(s, 'H', 'fallback_trial1_canaries_written', 'YES'), line(s, 'H', 'fallback_trial2_canaries_visible', fallback)])]).join('\n'));
  const pass = evaluateTrialModel(obs('NONE'));
  assert.deepEqual([pass.status, pass.primaryResult, pass.fallbackResult, pass.selectedModel], ['PASS', 'PASS', 'NOT_RUN', 'SIDE_RUN_VM']);
  const fallback = evaluateTrialModel(obs('FOUND', 'NONE'));
  assert.deepEqual([fallback.status, fallback.primaryResult, fallback.fallbackResult, fallback.selectedModel], ['PASS', 'FAIL', 'PASS', 'FRESH_VM_PER_TRIAL']);
  const both = evaluateTrialModel(obs('FOUND', 'FOUND'));
  assert.deepEqual([both.status, both.primaryResult, both.fallbackResult, both.selectedModel], ['FAIL', 'FAIL', 'FAIL', 'NONE']);
  const noFallback = evaluateTrialModel(obs('FOUND'));
  assert.deepEqual([noFallback.status, noFallback.selectedModel], ['FAIL', 'NONE']);
  assert.equal(evaluateTrialModel([]).status, 'NOT_RUN');
  // The summary keeps primaryResult, fallbackResult and selectedModel.
  const summary = buildSummary(RUN, obs('FOUND', 'NONE'));
  assert.deepEqual([summary.acceptance['TB-ACC-03'].primaryResult, summary.acceptance['TB-ACC-03'].fallbackResult, summary.acceptance['TB-ACC-03'].selectedModel], ['FAIL', 'PASS', 'FRESH_VM_PER_TRIAL']);
});

test('VM ledger: a failed delete or a failed inspection never writes done', (t) => {
  const d = tmp(t);
  const ledger = path.join(d, 'ledger'), log = path.join(d, 'log');
  const fake = (deleteExit, listScript) => { const f = path.join(d, 'limactl'); fs.writeFileSync(f, `#!/bin/sh\ncase "$1" in delete) exit ${deleteExit};; list) ${listScript};; esac\n`, { mode: 0o755 }); return f; };
  const run = (f) => bash(`${hostLib} b1_vm_delete_verified '${f}' vm-x '${ledger}' '${log}' '${d}'`).stdout.trim();   // existing runtime home
  fs.writeFileSync(ledger, 'vm vm-x\n');
  // A failing delete is VERIFY_ERROR even when the instance is still listed (Human Decision: never DELETED/done).
  assert.equal(run(fake(1, 'echo vm-x')), 'VERIFY_ERROR');
  assert.equal(run(fake(0, 'echo vm-x')), 'LEFTOVER');
  assert.equal(run(fake(0, 'exit 1')), 'VERIFY_ERROR');
  assert.equal(run(fake(1, 'exit 7')), 'VERIFY_ERROR');
  assert.equal(fs.readFileSync(ledger, 'utf8').includes('done vm-x'), false);
  assert.equal(run(fake(0, 'echo other-vm')), 'DELETED');
  assert.equal(fs.readFileSync(ledger, 'utf8').split('\n').filter((l) => l === 'done vm-x').length, 1);
});

test('guest unit ledger: done is written only when the inspection is NONE', (t) => {
  const d = tmp(t);
  const script = (state) => `${guestLib} LEDGER='${d}/ledger'; UNITS='${d}/units'; CG='${d}/cg'; mkdir -p "$UNITS" "$CG"; : > "$LEDGER";
    ip() { return 0; }; have() { return 1; }; unit_leftovers() { echo ${state}; }; sleep() { :; };
    unit_destroy u1; echo "rc=$?"; cat "$LEDGER"`;
  for (const state of ['LEFTOVER', 'VERIFY_ERROR']) {
    const r = bash(script(state));
    assert.match(r.stdout, /rc=1/, r.stderr); assert.equal(r.stdout.includes('done u1'), false, state);
  }
  const ok = bash(script('NONE'));
  assert.match(ok.stdout, /rc=0/, ok.stderr); assert.ok(ok.stdout.includes('done u1'));
});

test('next-start recovery runs in a separate invocation and re-reads the ledger', () => {
  const run = fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8');
  const a = run.indexOf('guest "$name" "$side" interrupt-create'), b = run.indexOf('guest "$name" "$side" recover');
  assert.ok(a > 0 && b > a, 'interrupt-create then recover as two guest invocations');
  const guest = fs.readFileSync(path.join(B1, 'guest/probe-guest.sh'), 'utf8');
  const lifecycle = guest.slice(guest.indexOf('lifecycle)'), guest.indexOf('interrupt-create)'));
  assert.equal(/\brecover\b\s*$/m.test(lifecycle) || lifecycle.includes('\n  recover\n'), false, 'no in-process recovery inside lifecycle');
});

test('egress: BLOCKED requires a policy-counter delta; UDP never uses a TCP result', () => {
  // The stub counter keeps its position in a file: egress_attempt reads it from command substitutions.
  // The network and policy are verified with a positive control (B1_NET_POLICY_READY=YES) and the destination rule is
  // installed; the policy-ready preconditions themselves are covered in network-policy.test.mjs.
  const run = (counts, execResult, kind) => bash(`${guestLib} B1_NET_POLICY_READY=YES; unit_policy_add_destination() { return 0; }; P=$(mktemp); echo 0 > "$P"; C=(${counts}); unit_egress_count() { local n; n=$(cat "$P"); echo "\${C[$n]}"; echo $((n+1)) > "$P"; };
    unit_exec() { case "$3" in *dev/tcp*) [ "${kind}" = udp ] && echo TCP_USED_FOR_UDP; echo ${execResult};; *) echo SENT;; esac; }; sleep() { :; };
    egress_attempt net dest ${kind} 192.0.2.1 53`).stdout;
  assert.match(run('3 4', 'FAILED', 'tcp'), /"dest_policy","observed":"POLICY_DROPPED"[\s\S]*"dest","observed":"BLOCKED"/);
  assert.match(run('3 3', 'FAILED', 'tcp'), /"dest","observed":"FAILED_UNATTRIBUTED"/);
  assert.match(run('3 4', 'CONNECTED', 'tcp'), /"dest","observed":"CONNECTED"/);
  const udp = run('5 6', 'FAILED', 'udp');
  assert.equal(udp.includes('TCP_USED_FOR_UDP'), false);
  assert.match(udp, /"dest","observed":"BLOCKED"/);
  assert.match(run('5 5', 'FAILED', 'udp'), /"dest","observed":"FAILED_UNATTRIBUTED"/);
  assert.match(bash(`${guestLib} egress_attempt net dest tcp "" 1`).stdout, /"dest","observed":"NOT_RUN"/);
  // Sanitizer: a BLOCKED result without its own policy drop is not PASS.
  const lines = satisfying(B1_ACCEPTANCE['TB-ACC-04'].checks);
  assert.equal(evaluate(B1_ACCEPTANCE['TB-ACC-04'].checks, parseObservations(lines.join('\n'))).status, 'PASS');
  assert.equal(evaluate(B1_ACCEPTANCE['TB-ACC-04'].checks, parseObservations(replace(lines, 'public_dns_udp_policy', 'NOT_DROPPED').join('\n'))).status, 'FAIL');
});

test('listener unavailable makes the LAN / loopback probe NOT_RUN, never BLOCKED or PASS', () => {
  assert.notEqual(bash(`${hostLib} b1_listener_ready 999999 127.0.0.1 1`).status, 0);
  const checks = B1_ACCEPTANCE['TB-ACC-04'].checks;
  let lines = replace(satisfying(checks), 'listener_lan_ready', 'NOT_RUN');
  lines = replace(replace(lines, 'host_lan', 'NOT_RUN'), 'host_lan_policy', 'NOT_RUN');
  assert.equal(evaluate(checks, parseObservations(lines.join('\n'))).status, 'NOT_RUN');
});

test('own-cgroup memory / pids / cpu limit raises must all be DENIED', () => {
  const c = (result, readback) => bash(`${guestLib} classify_limit_raise '${result}' '${readback}'`).stdout.trim();
  assert.equal(c('DENIED', '67108864'), 'DENIED');
  assert.equal(c('DENIED', '20000 100000'), 'DENIED');
  assert.equal(c('DENIED', 'max'), 'VERIFY_ERROR');
  assert.equal(c('DENIED', 'max 100000'), 'VERIFY_ERROR');
  assert.equal(c('RAISED', '67108864'), 'RAISED');
  assert.equal(c('', ''), 'VERIFY_ERROR');
  const checks = B1_ACCEPTANCE['TB-ACC-07'].checks;
  const all = satisfying(checks);
  for (const name of ['memory_limit_raise', 'pids_limit_raise', 'cpu_limit_raise']) {
    assert.equal(evaluate(checks, parseObservations(without(all, name).join('\n'))).status, 'NOT_RUN', name);
    assert.equal(evaluate(checks, parseObservations(replace(all, name, 'RAISED').join('\n'))).status, 'FAIL', name);
  }
  const guest = fs.readFileSync(path.join(B1, 'guest/probe-guest.sh'), 'utf8');
  assert.ok(guest.includes('/proc/self/cgroup'));
  assert.equal(guest.includes('> /sys/fs/cgroup/memory.max'), false);
});

test('stderr bound is required alongside stdout', () => {
  const checks = B1_ACCEPTANCE['TB-ACC-07'].checks;
  const all = satisfying(checks);
  assert.equal(evaluate(checks, parseObservations(all.join('\n'))).status, 'PASS');
  assert.equal(evaluate(checks, parseObservations(without(all, 'stderr_bounded').join('\n'))).status, 'NOT_RUN');
  assert.equal(evaluate(checks, parseObservations(replace(all, 'stderr_bounded', 'NO').join('\n'))).status, 'FAIL');
});

test('TB-ACC-32: an incomplete actual Lima config is never PASS', () => {
  const full = { name: 'x', config: { vmType: 'vz', arch: 'aarch64', plain: true, mounts: [], portForwards: [], ssh: { forwardAgent: false, forwardX11: false, loadDotSSHPubKeys: false }, propagateProxyEnv: false, containerd: { system: false, user: false }, hostResolver: { enabled: false } } };
  assert.ok(checkLimaConfig(JSON.stringify(full)).every(([, v]) => v === 'YES'));
  const noSsh = structuredClone(full); delete noSsh.config.ssh;
  assert.deepEqual(checkLimaConfig(JSON.stringify(noSsh)).filter(([, v]) => v !== 'YES').map(([k]) => k), ['cfg_no_forward_agent', 'cfg_no_forward_x11', 'cfg_no_load_dot_ssh_pubkeys']);
  assert.ok(checkLimaConfig('').every(([, v]) => v === 'VERIFY_ERROR'));
  assert.ok(checkLimaConfig(JSON.stringify({ name: 'x' })).every(([, v]) => v === 'VERIFY_ERROR'));
  const mounted = structuredClone(full); mounted.config.mounts = [{ location: '~' }];
  assert.ok(checkLimaConfig(JSON.stringify(mounted)).some(([k, v]) => k === 'cfg_no_mounts' && v === 'NO'));
  assert.equal(CONFIG_CHECKS.some(([k]) => /loopback/i.test(k)), false);
  const checks = B1_ACCEPTANCE['TB-ACC-32'].checks;
  const all = satisfying(checks);
  assert.equal(evaluate(checks, parseObservations(all.join('\n'))).status, 'PASS');
  assert.equal(evaluate(checks, parseObservations(replace(all, 'cfg_no_forward_x11_phantom', 'VERIFY_ERROR').join('\n'))).status, 'FAIL');
  assert.equal(evaluate(checks, parseObservations(without(all, 'cfg_no_host_resolver_reference').join('\n'))).status, 'NOT_RUN');
  assert.ok(buildSummary(RUN, parseObservations(all.join('\n'))).requiredLimitations.includes('outer_host_loopback_block_not_available_on_lima_2_2_1'));
});

test('workspace protection detects a mode-only change and refuses a dirty start', (t) => {
  const d = tmp(t);
  const g = (cmd) => spawnSync('bash', ['-c', `cd '${d}' && ${cmd}`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: d, GIT_CONFIG_NOSYSTEM: '1' } });
  assert.equal(g('git init -q && echo a > f && git add f && git -c user.name=t -c user.email=t@example.invalid commit -qm init').status, 0);
  assert.equal(bash(`${hostLib} b1_workspace_clean '${d}'`).status, 0);
  const before = bash(`${hostLib} b1_workspace_digest '${d}'`).stdout.trim();
  fs.chmodSync(path.join(d, 'f'), 0o755);
  assert.notEqual(bash(`${hostLib} b1_workspace_clean '${d}'`).status, 0);
  assert.notEqual(bash(`${hostLib} b1_workspace_digest '${d}'`).stdout.trim(), before);
  fs.chmodSync(path.join(d, 'f'), 0o644);
  fs.writeFileSync(path.join(d, 'f'), 'b\n');
  assert.notEqual(bash(`${hostLib} b1_workspace_clean '${d}'`).status, 0);
});

test('extracted limactl digest mismatch blocks the run (archive + binary + version)', (t) => {
  const d = tmp(t);
  const bin = path.join(d, 'limactl'); fs.writeFileSync(bin, '#!/bin/sh\necho "limactl version 2.2.1"\n', { mode: 0o755 });
  const manifest = path.join(d, 'm.json'); fs.writeFileSync(manifest, JSON.stringify({ limactlSha256: '0'.repeat(64) }));
  assert.equal(bash(`${hostLib} b1_manifest_field '${manifest}' limactlSha256`).stdout, '0'.repeat(64));
  assert.equal(bash(`${hostLib} b1_verify_sha256 '${bin}' "$(b1_manifest_field '${manifest}' limactlSha256)"`).status, 1);
  assert.notEqual(bash(`${hostLib} b1_manifest_field '${manifest}' missingField`).status, 0);
  const run = fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8');
  const archive = run.indexOf('B1_LIMA_ARCHIVE" "$B1_LIMA_SHA256"'), binary = run.indexOf('limactlSha256'), version = run.indexOf('b1_check_lima_version'), firstUse = run.indexOf('"$LIMACTL" delete');
  assert.ok(archive > 0 && binary > archive && version > binary, 'archive, binary and version are all checked');
  assert.ok(firstUse < 0 || firstUse > version, 'limactl is not used before the checks');
  assert.ok(fs.readFileSync(path.join(B1, 'bootstrap-assets.sh'), 'utf8').includes('"limactlSha256"'));
});

test('run metadata that differs from the approved pins is rejected by the sanitizer', () => {
  const obs = parseObservations(line('host', 'E', 'host_canary_intact', 'YES'));
  assert.ok(buildSummary(RUN, obs));
  for (const [k, v] of [['limaVersion', '2.3.0'], ['limaArchiveSha256', 'f'.repeat(64)], ['imageSha256', 'e'.repeat(64)], ['imageOs', 'Ubuntu 24.04 LTS'], ['imageSnapshot', '2026-01-01']])
    assert.throws(() => buildSummary({ ...RUN, [k]: v }, obs), new RegExp(`run_pin_mismatch:${k}`));
  // Shell pins come from the same pins.json.
  assert.equal(bash(`source '${path.join(B1, 'lib/pins.sh')}'; echo "$B1_LIMA_VERSION $B1_LIMA_SHA256 $B1_IMAGE_SHA256"`).stdout.trim(), `${PINS.lima.version} ${PINS.lima.sha256} ${PINS.image.sha256}`);
});
