// EC-ACC-26: Lima configuration verification requires the complete expected B1 check set and every result YES.
// The B1 checker (tools/b1/lib/lima-config-check.mjs, unchanged) is called as a function through the B2 wrapper.
// Synthetic `limactl list --json` text only. No Lima, no VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_CHECKS, checkLimaConfig } from '../../b1/lib/lima-config-check.mjs';
import { EXPECTED_CONFIG_CHECK_COUNT, EXPECTED_CONFIG_KEYS, OK, checkSetMatches, verifyLimaConfig, verifyLimaConfigFile, verifyResults } from '../lib/lima-config-verify.mjs';
import { B2E, ROOT, run, tmp } from './support.mjs';

const GOOD = { vmType: 'vz', arch: 'aarch64', plain: true, mounts: [], portForwards: [], ssh: { forwardAgent: false, forwardX11: false, loadDotSSHPubKeys: false },
  propagateProxyEnv: false, containerd: { system: false, user: false }, hostResolver: { enabled: false } };
const listJson = (config) => `${JSON.stringify({ name: 'b2e-0123456789ab-1', status: 'Running', config })}\n`;
const allYes = () => EXPECTED_CONFIG_KEYS.map((k) => [k, 'YES']);
const reason = (r) => r.reason;
const CLI = path.join(B2E, 'lib/lima-config-verify.mjs');
const file = (t, text) => { const d = tmp(t, 'b2e-cfg-'); const f = path.join(d, 'list.json'); fs.writeFileSync(f, text); return f; };

test('EC-ACC-26 the expected check set is exactly the 12 B1 checks', () => {
  assert.equal(EXPECTED_CONFIG_CHECK_COUNT, 12);
  assert.equal(CONFIG_CHECKS.length, 12);
  assert.equal(EXPECTED_CONFIG_KEYS.length, 12); assert.equal(new Set(EXPECTED_CONFIG_KEYS).size, 12);
  assert.deepEqual(CONFIG_CHECKS.map(([k]) => `cfg_${k}`), [...EXPECTED_CONFIG_KEYS]);
  assert.equal(checkSetMatches(), true);
  // A drifted B1 check set (fewer, more or renamed checks) is a failure, never a silent pass.
  assert.equal(checkSetMatches(CONFIG_CHECKS.slice(0, 11)), false);
  assert.equal(checkSetMatches([...CONFIG_CHECKS, ['extra', () => true, () => true]]), false);
  assert.equal(checkSetMatches(CONFIG_CHECKS.map((c, i) => (i === 0 ? ['vm_type_qemu', c[1], c[2]] : c))), false);
  assert.equal(reason(verifyLimaConfig(listJson(GOOD), { checks: CONFIG_CHECKS.slice(0, 11) })), 'check_set_drift');
});
test('EC-ACC-26 the approved configuration with all 12 results YES is B2E_LIMA_CONFIG_OK', (t) => {
  assert.equal(checkLimaConfig(listJson(GOOD)).length, 12);
  assert.deepEqual(verifyLimaConfig(listJson(GOOD)), { result: OK, reason: null });
  const r = run('node', [CLI, file(t, listJson(GOOD))]);
  assert.equal(r.status, 0); assert.equal(r.stdout, `${OK}\n`);
});
test('EC-ACC-26 zero, incomplete, excessive, duplicate, unknown or malformed results fail closed', () => {
  const twelve = allYes();
  const cases = [
    [[], 'result_count_0'],
    [twelve.slice(0, 11), 'result_count_11'],
    [[...twelve, ['cfg_extra', 'YES']], 'result_count_13'],
    [[...twelve, twelve[0]], 'result_count_13'],
    [[...twelve.slice(0, 11), twelve[0]], 'duplicate_key'],
    [[...twelve.slice(0, 11), ['cfg_unknown', 'YES']], 'unknown_key'],
    [[...twelve.slice(0, 11), ['vm_type_vz', 'YES']], 'unknown_key'],
    [[...twelve.slice(0, 11), 'cfg_no_host_resolver=YES'], 'result_malformed'],
    [[...twelve.slice(0, 11), ['cfg_no_host_resolver', true]], 'result_malformed'],
    [[...twelve.slice(0, 11), ['cfg_no_host_resolver', 'YES', 'x']], 'result_malformed'],
    [undefined, 'result_not_array'],
    ['', 'result_not_array'],
  ];
  for (const [results, want] of cases) {
    assert.equal(reason(verifyResults(results)), want, JSON.stringify(results));
    assert.equal(reason(verifyLimaConfig(listJson(GOOD), { checker: () => results })), want);
  }
  assert.equal(reason(verifyLimaConfig(listJson(GOOD), { checker: () => { throw new Error('boom'); } })), 'checker_exception');
  assert.equal(verifyResults(twelve).result, OK);
});
test('EC-ACC-26 NO, VERIFY_ERROR, malformed limactl JSON and missing config fail closed', (t) => {
  const bad = [
    [listJson({ ...GOOD, vmType: 'qemu' }), 'value_no'],
    [listJson({ ...GOOD, mounts: [{ location: 'x' }] }), 'value_no'],
    [listJson({ ...GOOD, hostResolver: { enabled: true } }), 'value_no'],
    [listJson((({ plain: _p, ...rest }) => rest)(GOOD)), 'value_verify_error'],
    [listJson({ ...GOOD, ssh: {} }), 'value_verify_error'],
    [`${JSON.stringify({ name: 'x' })}\n`, 'value_verify_error'],               // missing config
    [`${JSON.stringify({ name: 'x', config: null })}\n`, 'value_verify_error'],
    ['{not json\n', 'value_verify_error'],                                     // malformed limactl JSON
    ['', 'value_verify_error'],                                                // empty limactl output
    [listJson(GOOD) + listJson(GOOD), 'value_verify_error'],                   // more than one instance
  ];
  for (const [text, want] of bad) {
    assert.equal(reason(verifyLimaConfig(text)), want, text);
    const r = run('node', [CLI, file(t, text)]);
    assert.equal(r.status, 1); assert.equal(r.stdout, `B2E_LIMA_CONFIG_FAILED:${want}\n`);
  }
  assert.equal(reason(verifyLimaConfig(undefined)), 'config_unreadable');
  assert.equal(reason(verifyLimaConfigFile(path.join(tmp(t, 'b2e-cfg-'), 'absent.json'))), 'config_missing');
  const r = run('node', [CLI, path.join(tmp(t, 'b2e-cfg-'), 'absent.json')]);
  assert.equal(r.status, 1); assert.equal(r.stdout, 'B2E_LIMA_CONFIG_FAILED:config_missing\n');
  const r0 = run('node', [CLI]);
  assert.equal(r0.status, 1); assert.equal(r0.stdout, 'B2E_LIMA_CONFIG_FAILED:config_missing\n');
});
test('EC-ACC-26 the wrapper CLI runs through a symlinked path (no reliance on the B1 CLI main-module detection)', (t) => {
  const d = tmp(t, 'b2e-link-'); const link = path.join(d, 'lib');
  fs.symlinkSync(path.join(B2E, 'lib'), link);
  const r = run('node', [path.join(link, 'lima-config-verify.mjs'), file(t, listJson(GOOD))]);
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, `${OK}\n`);
  // The wrapper imports the B1 functions; it never spawns the B1 CLI.
  const src = fs.readFileSync(CLI, 'utf8');
  assert.match(src, /import \{ CONFIG_CHECKS, checkLimaConfig \} from '\.\.\/\.\.\/b1\/lib\/lima-config-check\.mjs';/);
  assert.doesNotMatch(src, /spawn|execFile|child_process/);
});
test('EC-ACC-26 run-entry decides CONFIG_OK only from the exact wrapper result; no output is NO', (t) => {
  const sh = fs.readFileSync(path.join(B2E, 'run-entry-probes.sh'), 'utf8');
  assert.doesNotMatch(sh, /tools\/b1\/lib\/lima-config-check\.mjs/);   // the B1 CLI is no longer used
  assert.doesNotMatch(sh, /CONFIG_OK=YES/);                              // CONFIG_OK never starts as YES
  assert.match(sh, /CONFIG_OK="\$\(b2e_lima_config_ok "\$HERE" "\$RAW\/\$name\.list\.json"\)"/);
  const ok = (here, f) => run('bash', ['-c', `source '${path.join(B2E, 'lib/host.sh')}'; b2e_lima_config_ok "$1" "$2"`, 'x', here, f]).stdout;
  assert.equal(ok(B2E, file(t, listJson(GOOD))), 'YES\n');
  assert.equal(ok(B2E, file(t, listJson({ ...GOOD, plain: false }))), 'NO\n');
  assert.equal(ok(B2E, file(t, '')), 'NO\n');
  // A wrapper that prints nothing (exit 0), prints something else, or prints OK with a failing exit: all NO.
  for (const [body, label] of [['process.exit(0);', 'silent'], ['console.log("cfg_vm_type_vz=YES");', 'other'], ['console.log("B2E_LIMA_CONFIG_OK"); process.exit(1);', 'exit1'],
    ['console.log("B2E_LIMA_CONFIG_OK"); console.log("B2E_LIMA_CONFIG_OK");', 'twice']]) {
    const here = tmp(t, 'b2e-wrap-'); fs.mkdirSync(path.join(here, 'lib'));
    fs.writeFileSync(path.join(here, 'lib/lima-config-verify.mjs'), body);
    assert.equal(ok(here, file(t, listJson(GOOD))), 'NO\n', label);
  }
  // The B1 module is unchanged by this task (B1_LATENT_PORTABILITY_DEFECT_DISCOVERED stays recorded, not fixed).
  assert.match(fs.readFileSync(path.join(ROOT, 'tools/b1/lib/lima-config-check.mjs'), 'utf8'), /path\.resolve\(process\.argv\[1\]\) === fileURLToPath\(import\.meta\.url\)/);
});
