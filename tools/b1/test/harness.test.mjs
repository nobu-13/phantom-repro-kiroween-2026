// Static / unit tests for the B1 host-executed probe harness. They never use the network, Lima or a VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { B1_ACCEPTANCE, NOT_IN_B1, PINS, SIDES, buildSummary, evaluate, evaluateTrialModel, parseObservations, privacyViolations, sanitize } from '../sanitize-evidence.mjs';
import { checkLimaConfig, CONFIG_CHECKS } from '../lib/lima-config-check.mjs';

const B1 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isDarwinArm = process.platform === 'darwin' && process.arch === 'arm64';
const bash = (script, env = {}) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
const lib = `source '${path.join(B1, 'lib/common.sh')}'; source '${path.join(B1, 'lib/pins.sh')}';`;
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b1-harness-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
// A throwaway repository root containing only tools/b1 (no network, no real private directory).
function fakeRoot(t) {
  const root = tmp(t);
  fs.cpSync(B1, path.join(root, 'tools/b1'), { recursive: true });
  return root;
}
// WP1-V10B-TEST-CONFINEMENT-20261126: network stubs for every test that starts bootstrap-assets.sh or run-b1-probes.sh.
// `curl` and `wget` in a fresh directory placed FIRST on PATH: each records its name and arguments (one line, fields
// separated by TAB) and exits 97 without any network access or file write. The scripts resolve `curl` through PATH
// (`command -v curl`, a bare `curl` in fetch(); no PATH reset, no absolute path: checked below), so the real curl is
// never reached, with or without a pre-placed archive.
function netStub(t) {
  const d = tmp(t), bin = path.join(d, 'bin'), log = path.join(d, 'calls');
  fs.mkdirSync(bin);
  for (const name of ['curl', 'wget'])
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n{ printf '%s' '${name}'; for a in "$@"; do printf '\\t%s' "$a"; done; printf '\\n'; } >> '${log}'\nexit 97\n`, { mode: 0o755 });
  return { PATH: `${bin}:${process.env.PATH}`, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t')) : []) };
}
const RUN = { kind: 'b1-raw-run', completed: true, limaVersion: PINS.lima.version, limaArchiveSha256: PINS.lima.sha256, imageOs: PINS.image.os, imageSnapshot: PINS.image.snapshot, imageSha256: PINS.image.sha256 };
// Every required observation of a check list, with the expected token, respecting each check's scope.
const satisfying = (checks) => checks.flatMap((c) => (c.scope === 'each' ? SIDES : ['host']).map((s) => line(s, c.probe, c.check, c.expected)));
const line = (side, probe, check, observed) => JSON.stringify({ side, probe, check, observed });

test('digest mismatch: b1_verify_sha256 fails, a match succeeds', (t) => {
  const f = path.join(tmp(t), 'asset');
  fs.writeFileSync(f, 'synthetic asset\n');
  const ok = bash(`${lib} b1_verify_sha256 '${f}' "$(b1_sha256 '${f}')"`);
  assert.equal(ok.status, 0, ok.stderr);
  const bad = bash(`${lib} b1_verify_sha256 '${f}' ${'0'.repeat(64)}`);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /digest mismatch/);
  assert.equal(bash(`${lib} b1_verify_sha256 '${f}.missing' ${'0'.repeat(64)}`).status, 2);
  assert.equal(bash(`${lib} b1_verify_sha256 '${f}' not-a-digest`).status, 4);
});

test('bootstrap: a Lima archive with the wrong digest stops before extraction (no network used)', (t) => {
  const root = fakeRoot(t);
  const assets = path.join(root, '.phantom-private/b1/assets');
  fs.mkdirSync(assets, { recursive: true });
  fs.writeFileSync(path.join(assets, 'lima-2.2.1-Darwin-arm64.tar.gz'), 'not the real archive');
  const stub = netStub(t);
  const r = spawnSync('bash', [path.join(root, 'tools/b1/bootstrap-assets.sh')], { encoding: 'utf8', env: { PATH: stub.PATH, HOME: root } });
  assert.notEqual(r.status, 0);
  assert.deepEqual(stub.calls(), [], 'the pre-placed archive is not downloaded: no curl / wget call');
  if (isDarwinArm) {
    assert.match(r.stderr, /digest mismatch/);
    assert.equal(fs.existsSync(path.join(root, '.phantom-private/b1/tools/lima-2.2.1')), false);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, '.phantom-private/b1/state/asset-manifest.json'), 'utf8'));
    assert.equal(manifest.limaResult, 'DIGEST_MISMATCH');
    assert.equal(manifest.imageResult, 'NOT_RUN');
  }
});

test('bootstrap: with no archive in place the download goes to the PATH stub only (the real curl is never reached)', (t) => {
  const root = fakeRoot(t);
  const stub = netStub(t);
  const r = spawnSync('bash', [path.join(root, 'tools/b1/bootstrap-assets.sh')], { encoding: 'utf8', env: { PATH: stub.PATH, HOME: root } });
  assert.notEqual(r.status, 0);
  const assets = path.join(root, '.phantom-private/b1/assets');
  if (isDarwinArm) {
    // Exactly one call: the stub curl, for the pinned Lima archive URL, into the .partial file of the private assets.
    const calls = stub.calls();
    assert.equal(calls.length, 1, JSON.stringify(calls));
    assert.equal(calls[0][0], 'curl');
    assert.equal(calls[0].at(-1), PINS.lima.url);
    assert.ok(calls[0].includes('--proto') && calls[0].includes('=https'));
    assert.equal(calls[0][calls[0].indexOf('-o') + 1], path.join(assets, `${PINS.lima.archive}.partial`));
    // The failed download leaves no archive and no partial file; nothing was extracted; the manifest says NOT_RUN.
    assert.equal(fs.existsSync(path.join(assets, PINS.lima.archive)), false);
    assert.equal(fs.existsSync(path.join(assets, `${PINS.lima.archive}.partial`)), false);
    assert.equal(fs.existsSync(path.join(root, '.phantom-private/b1/tools/lima-2.2.1')), false);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, '.phantom-private/b1/state/asset-manifest.json'), 'utf8'));
    assert.equal(manifest.limaResult, 'NOT_RUN'); assert.equal(manifest.imageResult, 'NOT_RUN');
  } else {
    // Another platform stops at the platform check, before curl is looked up.
    assert.deepEqual(stub.calls(), []); assert.match(r.stderr, /pinned to macOS arm64/);
  }
});

test('bootstrap resolves curl only through PATH: no PATH reset, no absolute curl, no wget, two downloads through fetch()', () => {
  const src = fs.readFileSync(path.join(B1, 'bootstrap-assets.sh'), 'utf8');
  const code = src.split('\n').filter((l) => !l.trim().startsWith('#'));
  assert.equal(code.some((l) => /(^|[\s;])(export\s+)?PATH=/.test(l)), false, 'no PATH assignment');
  assert.equal(code.some((l) => /\benv\s+-i\b|\/(usr|opt|bin|sbin)[^\s'"]*\/curl\b|\bwget\b|\bcommand\s+curl\b|\\curl\b/.test(l)), false, 'no absolute curl, env -i or wget');
  assert.deepEqual(code.filter((l) => /\bcurl\b/.test(l)).map((l) => l.trim().split(' ')[0]), ['command', 'curl']);
  assert.match(src, /^command -v curl >\/dev\/null 2>&1 \|\| b1_die "curl is required"$/m);
  assert.deepEqual(code.filter((l) => /^\s*fetch\s/.test(l)).map((l) => l.trim()), ['fetch "$B1_LIMA_URL" "$lima_archive"', 'fetch "$image_location" "$image"']);
  assert.match(src, /^set -euo pipefail$/m);
});

test('run: missing assets block the probe run (exit 3, no summary)', (t) => {
  const root = fakeRoot(t);
  const stub = netStub(t);
  const r = spawnSync('bash', [path.join(root, 'tools/b1/run-b1-probes.sh')], { encoding: 'utf8', env: { PATH: stub.PATH, HOME: root } });
  assert.notEqual(r.status, 0);
  assert.deepEqual(stub.calls(), [], 'the probe run never downloads');
  if (isDarwinArm) { assert.equal(r.status, 3); assert.match(r.stderr, /B1_BLOCKED/); }
  assert.equal(fs.existsSync(path.join(root, 'docs/evidence/b1/b1-isolation-summary.json')), false);
});

test('run: a Lima binary with the wrong version is rejected', (t) => {
  const d = tmp(t);
  const fake = path.join(d, 'limactl');
  fs.writeFileSync(fake, '#!/bin/sh\necho "limactl version 2.2.0"\n', { mode: 0o755 });
  assert.equal(bash(`${lib} b1_check_lima_version '${fake}' 2.2.1`).status, 1);
  fs.writeFileSync(fake, '#!/bin/sh\necho "limactl version 2.2.1"\n', { mode: 0o755 });
  assert.equal(bash(`${lib} b1_check_lima_version '${fake}' 2.2.1`).status, 0);
  assert.equal(bash(`${lib} b1_check_lima_version '${path.join(d, 'none')}' 2.2.1`).status, 2);
});

test('guest image location comes only from the template entry with the pinned digest and arch', (t) => {
  const f = path.join(tmp(t), 'ubuntu.yaml');
  fs.writeFileSync(f, ['images:', '- location: "https://example.invalid/amd64.img"', '  arch: "x86_64"', `  digest: "sha256:${'6'.repeat(64)}"`,
    '- location: "https://example.invalid/arm64.img"', '  arch: "aarch64"', `  digest: "sha256:${'6'.repeat(64)}"`, ''].join('\n'));
  const ok = bash(`${lib} b1_image_location_from_template '${f}' ${'6'.repeat(64)} aarch64`);
  assert.equal(ok.status, 0); assert.equal(ok.stdout.trim(), 'https://example.invalid/arm64.img');
  assert.notEqual(bash(`${lib} b1_image_location_from_template '${f}' ${'7'.repeat(64)} aarch64`).status, 0);
});

test('sanitizer: raw evidence missing or incomplete never yields a summary', (t) => {
  const raw = tmp(t), out = path.join(tmp(t), 'out');
  assert.throws(() => sanitize(raw, out), /raw_evidence_missing/);
  fs.writeFileSync(path.join(raw, 'run.json'), JSON.stringify({ ...RUN, completed: false }));
  fs.writeFileSync(path.join(raw, 'observations.jsonl'), line('host', 'E', 'host_canary_intact', 'YES') + '\n');
  assert.throws(() => sanitize(raw, out), /raw_run_incomplete/);
  fs.writeFileSync(path.join(raw, 'run.json'), JSON.stringify(RUN));
  fs.writeFileSync(path.join(raw, 'observations.jsonl'), '');
  assert.throws(() => sanitize(raw, out), /raw_observations_empty/);
  assert.equal(fs.existsSync(out), false);
});

test('sanitizer: host absolute paths, IP addresses and credential-like values are rejected', (t) => {
  for (const bad of [line('host', 'E', 'host_canary_intact', '/Users/someone'), line('host', 'I', 'host_lan', '192.168.1.10'), line('reference', 'J', 'x', 'ghp_' + 'a'.repeat(30)), line('host', 'E', 'Free Text', 'YES')])
    assert.throws(() => parseObservations(bad), /raw_observation_token/);
  assert.throws(() => parseObservations(JSON.stringify({ side: 'host', probe: 'E', check: 'x', observed: 'YES', extra: 'raw' })), /raw_observation_shape/);
  assert.deepEqual(privacyViolations('see /Users/someone/x'), ['host_absolute_path']);
  assert.ok(privacyViolations('peer 10.0.0.5').includes('ipv4_address'));
  assert.ok(privacyViolations('AKIA' + 'A'.repeat(16)).includes('aws_access_key'));
  assert.ok(privacyViolations('token: abcdefghijklmnop').includes('credential_assignment'));
  // A run record carrying a host path is refused as a whole; nothing is written.
  const raw = tmp(t), out = path.join(tmp(t), 'out');
  fs.writeFileSync(path.join(raw, 'run.json'), JSON.stringify({ ...RUN, imageOs: '/Users/someone/image' }));
  fs.writeFileSync(path.join(raw, 'observations.jsonl'), line('host', 'E', 'host_canary_intact', 'YES') + '\n');
  assert.throws(() => sanitize(raw, out), /run_pin_mismatch|privacy_violation/);
  assert.equal(fs.existsSync(out), false);
});

test('NOT_RUN and failed probes can never become PASS', () => {
  const checks = B1_ACCEPTANCE['TB-ACC-04'].checks;
  assert.equal(evaluate(checks, []).status, 'NOT_RUN');
  const partial = parseObservations(['reference', 'phantom'].map((s) => line(s, 'I', 'public_internet_tcp', 'BLOCKED')).join('\n'));
  assert.equal(evaluate(checks, partial).status, 'NOT_RUN');
  const failed = parseObservations([...['reference', 'phantom'].map((s) => line(s, 'I', 'public_internet_tcp', 'CONNECTED'))].join('\n'));
  assert.equal(evaluate(checks, failed).status, 'FAIL');
  // Every required observation present and expected -> PASS (and only then).
  const all = parseObservations(satisfying(checks).join('\n'));
  assert.equal(evaluate(checks, all).status, 'PASS');
  const summary = buildSummary(RUN, parseObservations(line('host', 'E', 'host_canary_intact', 'YES')));
  assert.equal(summary.acceptance['TB-ACC-01'].status, 'NOT_RUN');
  for (const id of NOT_IN_B1) assert.equal(summary.acceptance[id].status, 'NOT_RUN');
  assert.equal(summary.measuredVerification, 'DISABLED');
});

test('the sanitizer has no override: extra CLI arguments are refused', (t) => {
  const r = spawnSync(process.execPath, [path.join(B1, 'sanitize-evidence.mjs'), tmp(t), tmp(t), '--force-pass'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  const src = fs.readFileSync(path.join(B1, 'sanitize-evidence.mjs'), 'utf8');
  assert.equal(/--force|force[-_]?pass|--override|expected\s*=\s*actual/i.test(src), false);
});

test('TB-ACC ids are unique and cover TB-ACC-01..32 exactly once', () => {
  const ids = [...Object.keys(B1_ACCEPTANCE), ...NOT_IN_B1];
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual([...ids].sort(), Array.from({ length: 32 }, (_, i) => `TB-ACC-${String(i + 1).padStart(2, '0')}`));
  assert.deepEqual(Object.keys(B1_ACCEPTANCE).sort(), ['TB-ACC-01', 'TB-ACC-02', 'TB-ACC-03', 'TB-ACC-04', 'TB-ACC-05', 'TB-ACC-06', 'TB-ACC-07', 'TB-ACC-08', 'TB-ACC-09', 'TB-ACC-10', 'TB-ACC-27', 'TB-ACC-32']);
});

test('Lima config template keeps the required isolation settings and uses only the local image', () => {
  const cfg = fs.readFileSync(path.join(B1, 'config/b1-isolation.yaml.tmpl'), 'utf8');
  for (const required of ['vmType: vz', 'arch: aarch64', 'plain: true', 'mounts: []', 'portForwards: []', 'forwardAgent: false', 'forwardX11: false', 'loadDotSSHPubKeys: false', 'propagateProxyEnv: false', 'enabled: false', 'location: "@IMAGE_PATH@"', 'digest: "sha256:@IMAGE_SHA256@"', 'OUTER_VM_HOST_LOOPBACK_BLOCK: NOT_AVAILABLE_ON_LIMA_2_2_1'])
    assert.ok(cfg.includes(required), required);
  assert.match(cfg, /containerd:\n\s+system: false\n\s+user: false/);
  assert.equal(/https?:\/\//.test(cfg), false);
  // Lima v2.2.1 has no networkOpts.hostLoopback: it must not be configured (Human Decision).
  assert.equal(/^\s*networkOpts:|^\s*hostLoopback:/m.test(cfg), false);
});

test('scripts pin versions and never install packages or escalate privileges', () => {
  const pins = fs.readFileSync(path.join(B1, 'lib/pins.sh'), 'utf8');
  assert.equal(/latest|lts\/\*/i.test(pins.split('\n').filter((l) => !l.startsWith('#')).join('\n')), false);
  for (const f of ['bootstrap-assets.sh', 'run-b1-probes.sh', 'guest/probe-guest.sh']) {
    const src = fs.readFileSync(path.join(B1, f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    assert.equal(/\bapt(-get)?\s+install|\bbrew\s+install|\bsnap\s+install|\bpip\s+install|\bnpm\s+install/.test(src), false, f);
  }
  const host = ['bootstrap-assets.sh', 'run-b1-probes.sh'].map((f) => fs.readFileSync(path.join(B1, f), 'utf8')).join('\n');
  assert.equal(/^\s*sudo\b/m.test(host), false);
  assert.ok(fs.readFileSync(path.join(B1, 'bootstrap-assets.sh'), 'utf8').includes('USER_EXECUTED_NETWORKED_STEP'));
  assert.equal(/curl|wget|gh release/.test(fs.readFileSync(path.join(B1, 'run-b1-probes.sh'), 'utf8')), false);
});

test('real credential variable names are never read by the probes', () => {
  const src = ['run-b1-probes.sh', 'guest/probe-guest.sh'].map((f) => fs.readFileSync(path.join(B1, f), 'utf8')).join('\n');
  assert.equal(/AWS_ACCESS_KEY_ID|AWS_SECRET|GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN/.test(src), false);
});
