#!/usr/bin/env node
// B2 Entry wrapper of the approved B1 Lima configuration check (EC-ACC-26). The B1 module
// (tools/b1/lib/lima-config-check.mjs) is not changed: its checkLimaConfig and CONFIG_CHECKS are imported and called
// as functions, so the B1 CLI main-module detection (B1_LATENT_PORTABILITY_DEFECT_DISCOVERED, B1_ACCEPTANCE_IMPACT =
// NOT_ESTABLISHED) is never relied on.
//
// B2E_LIMA_CONFIG_OK only when the B1 check set is exactly the expected 12 keys, the checker returns exactly one
// result per check, every key is expected, no key is duplicated or missing, and every value is YES. Everything else
// (0 / 11 / 13 results, duplicate or unknown key, NO, VERIFY_ERROR, malformed limactl JSON, missing config, a
// missing file, a checker exception) is B2E_LIMA_CONFIG_FAILED:<reason>. "No output, therefore YES" cannot happen.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_CHECKS, checkLimaConfig } from '../../b1/lib/lima-config-check.mjs';

export const EXPECTED_CONFIG_CHECK_COUNT = 12;
export const EXPECTED_CONFIG_KEYS = Object.freeze(['cfg_vm_type_vz', 'cfg_arch_aarch64', 'cfg_plain', 'cfg_no_mounts', 'cfg_no_port_forwards',
  'cfg_no_forward_agent', 'cfg_no_forward_x11', 'cfg_no_load_dot_ssh_pubkeys', 'cfg_no_propagate_proxy_env', 'cfg_no_containerd_system',
  'cfg_no_containerd_user', 'cfg_no_host_resolver']);
export const OK = 'B2E_LIMA_CONFIG_OK';
const fail = (reason) => ({ result: 'B2E_LIMA_CONFIG_FAILED', reason });

// The B1 check set itself must still be exactly the expected one (a drift in B1 is a failure, not a silent pass).
export function checkSetMatches(checks = CONFIG_CHECKS) {
  if (!Array.isArray(checks) || checks.length !== EXPECTED_CONFIG_CHECK_COUNT) return false;
  const keys = checks.map((c) => (Array.isArray(c) ? `cfg_${c[0]}` : undefined));
  return JSON.stringify(keys) === JSON.stringify(EXPECTED_CONFIG_KEYS);
}

// Pure verification of the checker's results.
export function verifyResults(results) {
  if (!Array.isArray(results)) return fail('result_not_array');
  if (results.length !== EXPECTED_CONFIG_CHECK_COUNT) return fail(`result_count_${results.length}`);
  const seen = new Set();
  for (const r of results) {
    if (!Array.isArray(r) || r.length !== 2 || typeof r[0] !== 'string' || typeof r[1] !== 'string') return fail('result_malformed');
    const [key, value] = r;
    if (!EXPECTED_CONFIG_KEYS.includes(key)) return fail('unknown_key');
    if (seen.has(key)) return fail('duplicate_key');
    seen.add(key);
    if (value !== 'YES') return fail(value === 'NO' ? 'value_no' : value === 'VERIFY_ERROR' ? 'value_verify_error' : 'value_not_yes');
  }
  if (seen.size !== EXPECTED_CONFIG_CHECK_COUNT) return fail('missing_key');
  return { result: OK, reason: null };
}

// Verifies the text of `limactl list --json <vm>`. `checker` and `checks` are injectable for the tests only.
export function verifyLimaConfig(text, { checker = checkLimaConfig, checks = CONFIG_CHECKS } = {}) {
  if (!checkSetMatches(checks)) return fail('check_set_drift');
  if (typeof text !== 'string') return fail('config_unreadable');
  let results;
  try { results = checker(text); } catch { return fail('checker_exception'); }
  return verifyResults(results);
}

export function verifyLimaConfigFile(file, opts) {
  if (!file || !fs.existsSync(file)) return fail('config_missing');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return fail('config_unreadable'); }
  return verifyLimaConfig(text, opts);
}

// Main-module detection through realpath (a /var -> /private/var style symlink must not silently skip the CLI).
// The caller requires the exact line B2E_LIMA_CONFIG_OK, so a skipped CLI (no output) is a failure there as well.
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  let r;
  try { r = verifyLimaConfigFile(process.argv[2]); } catch { r = fail('unexpected'); }
  console.log(r.result === OK ? OK : `${r.result}:${r.reason}`);
  process.exit(r.result === OK ? 0 : 1);
}
