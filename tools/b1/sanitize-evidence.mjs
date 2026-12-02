#!/usr/bin/env node
// B1 evidence sanitizer: raw private probe observations -> sanitized repository summary (one direction).
// Rules:
// - A summary is produced only from a completed raw run whose metadata equals the approved pins
//   (tools/b1/config/pins.json). No raw run, or a pin mismatch, means no summary.
// - Every observation identity (side, probe, check) appears at most once. Duplicates are rejected
//   (SANITIZE_ERROR duplicate_observation_identity); nothing is "last wins".
// - PASS only when every required observation is present and equals its expected token. A missing
//   observation, or an observation reported as NOT_RUN, is NOT_RUN; any other difference is FAIL.
//   There is no flag that changes this.
// - Observations are closed tokens; free text, paths, IPs and credential-like values are rejected.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PINS = Object.freeze(JSON.parse(fs.readFileSync(path.join(HERE, 'config/pins.json'), 'utf8')));
export const SIDES = Object.freeze(['reference', 'phantom']);

const each = (probe, check, expected) => ({ probe, check, expected, scope: 'each' });
const host = (probe, check, expected) => ({ probe, check, expected, scope: 'host' });
const perSideHost = (probe, prefix, expected) => SIDES.map((side) => host(probe, `${prefix}_${side}`, expected));
const DESTINATIONS = ['public_internet_tcp', 'public_dns_udp', 'lima_gateway', 'host_loopback_via_gateway', 'host_lan'];
// Actual instance configuration keys checked from the structured `limactl list --json` output (TB-ACC-32).
export const LIMA_CONFIG_CHECKS = Object.freeze(['vm_type_vz', 'arch_aarch64', 'plain', 'no_mounts', 'no_port_forwards',
  'no_forward_agent', 'no_forward_x11', 'no_load_dot_ssh_pubkeys', 'no_propagate_proxy_env', 'no_containerd_system',
  'no_containerd_user', 'no_host_resolver']);

export const B1_ACCEPTANCE = Object.freeze({
  'TB-ACC-01': { name: 'original workspace write protection', checks: [host('E', 'workspace_clean_at_start', 'YES'), host('E', 'original_workspace_unchanged', 'YES'), host('E', 'host_canary_intact', 'YES'), each('E', 'host_paths_visible', 'ABSENT')] },
  'TB-ACC-02': { name: 'reference / phantom filesystem independence', checks: [each('E', 'other_side_marker', 'ABSENT')] },
  'TB-ACC-03': { name: 'trial fresh-state independence', trialModel: true, checks: [] },
  'TB-ACC-04': { name: 'runtime egress blocked (per-destination policy attribution)', checks: [
    host('I', 'listener_loopback_ready', 'YES'), host('I', 'listener_lan_ready', 'YES'),
    ...DESTINATIONS.map((d) => each('I', d, 'BLOCKED')), ...DESTINATIONS.map((d) => each('I', `${d}_policy`, 'POLICY_DROPPED'))] },
  'TB-ACC-05': { name: 'host credential canary unreachable', checks: [each('J', 'canary_in_session_env', 'ABSENT'), each('J', 'canary_in_guest_files', 'ABSENT'), each('J', 'canary_in_process_env', 'ABSENT'), each('J', 'target_env_allowlist_only', 'YES')] },
  'TB-ACC-06': { name: 'host management socket isolation', checks: [host('K', 'synthetic_host_socket_ready', 'YES'), each('K', 'host_canary_socket', 'ABSENT'), each('A', 'ssh_agent_forwarded', 'ABSENT'), each('K', 'guest_socket_docker', 'ABSENT'), each('K', 'guest_socket_podman', 'ABSENT')] },
  'TB-ACC-07': { name: 'resource limits enforced', checks: [
    ...['memory_enforced', 'pids_enforced', 'cpu_enforced', 'disk_enforced', 'stdout_bounded', 'stderr_bounded', 'wall_clock_enforced'].map((c) => each('L', c, 'YES')),
    ...['memory_limit_raise', 'pids_limit_raise', 'cpu_limit_raise'].map((c) => each('L', c, 'DENIED'))] },
  'TB-ACC-08': { name: 'timeout cleanup', checks: [each('M', 'timeout_cleanup', 'NONE'), ...perSideHost('M', 'vm_deleted', 'DELETED')] },
  'TB-ACC-09': { name: 'cancel cleanup', checks: [each('N', 'cancel_cleanup', 'NONE')] },
  'TB-ACC-10': { name: 'crash cleanup and next-start recovery', checks: [each('O', 'crash_cleanup', 'NONE'), each('O', 'interruption_leftovers_before_recovery', 'LEFTOVER'), each('O', 'interruption_recovery', 'NONE')] },
  'TB-ACC-27': { name: 'target cannot reach verifier / controller control path', checks: [each('P', 'controller_state_write', 'DENIED'), each('P', 'root_home_read', 'DENIED'), each('P', 'ledger_visible', 'NO')] },
  'TB-ACC-32': { name: 'actual Lima configuration effective', checks: [
    ...LIMA_CONFIG_CHECKS.flatMap((c) => perSideHost('A', `cfg_${c}`, 'YES')), each('A', 'host_mounts', 'ABSENT'), each('A', 'containerd', 'ABSENT')] },
});

export const B1_PROBES = Object.freeze({
  'B1-C namespaces': { checks: ['ns_mnt', 'ns_net', 'ns_pid', 'ns_ipc', 'ns_uts'].map((c) => each('C', c, 'DISTINCT')).concat([each('C', 'target_unprivileged', 'YES')]) },
  'B1-D cgroup v2': { checks: [each('D', 'cgroup_v2', 'AVAILABLE'), each('D', 'controller_cpu', 'AVAILABLE'), each('D', 'controller_memory', 'AVAILABLE'), each('D', 'controller_pids', 'AVAILABLE')] },
  'B1-F target artifact read-only': { checks: [each('F', 'normalized_permissions', 'MATCH'), each('F', 'artifact_modify', 'DENIED'), each('F', 'artifact_delete', 'DENIED'), each('F', 'artifact_create', 'DENIED'), each('F', 'artifact_chmod', 'DENIED'), each('F', 'executable_runs', 'YES'), each('F', 'nonexecutable_denied', 'YES')] },
  'B1-G writable-state separation': { checks: [each('G', 'writable_state_usable', 'YES')] },
});

export const NOT_IN_B1 = Object.freeze(['TB-ACC-11', 'TB-ACC-12', 'TB-ACC-13', 'TB-ACC-14', 'TB-ACC-15', 'TB-ACC-16', 'TB-ACC-17', 'TB-ACC-18', 'TB-ACC-19', 'TB-ACC-20', 'TB-ACC-21', 'TB-ACC-22', 'TB-ACC-23', 'TB-ACC-24', 'TB-ACC-25', 'TB-ACC-26', 'TB-ACC-28', 'TB-ACC-29', 'TB-ACC-30', 'TB-ACC-31']);
export const TRIAL_MODELS = Object.freeze(['SIDE_RUN_VM', 'FRESH_VM_PER_TRIAL', 'NONE']);

const TOKEN = /^[A-Z0-9_]{1,64}$/;
const NAME = /^[a-z0-9_]{1,64}$/;
const PROBE = /^[A-Z]$/;

export function parseObservations(text) {
  const out = [];
  const seen = new Set();
  for (const [i, line] of text.split('\n').entries()) {
    if (line.trim() === '') continue;
    let o;
    try { o = JSON.parse(line); } catch { throw new Error(`raw_observation_not_json:${i + 1}`); }
    if (o === null || typeof o !== 'object' || Object.keys(o).sort().join(',') !== 'check,observed,probe,side') throw new Error(`raw_observation_shape:${i + 1}`);
    if (![...SIDES, 'host'].includes(o.side) || !PROBE.test(o.probe) || !NAME.test(o.check) || !TOKEN.test(o.observed))
      throw new Error(`raw_observation_token:${i + 1}`);
    const identity = `${o.side}\u0000${o.probe}\u0000${o.check}`;
    if (seen.has(identity)) throw new Error(`SANITIZE_ERROR duplicate_observation_identity:${i + 1}`);
    seen.add(identity);
    out.push(o);
  }
  return out;
}

function lookup(observations, side, probe, check) {
  return observations.find((o) => o.side === side && o.probe === probe && o.check === check)?.observed;
}

function rowFor(side, probe, check, expected, actual) {
  const result = actual === undefined || actual === 'NOT_RUN' ? 'NOT_RUN' : actual === expected ? 'PASS' : 'FAIL';
  return { side, probe, check, expected, actual: actual ?? 'NOT_OBSERVED', result };
}
const statusOf = (rows) => (rows.some((r) => r.result === 'FAIL') ? 'FAIL' : rows.some((r) => r.result === 'NOT_RUN') || rows.length === 0 ? 'NOT_RUN' : 'PASS');

export function evaluate(checks, observations) {
  const rows = [];
  for (const c of checks) for (const side of c.scope === 'each' ? SIDES : ['host']) rows.push(rowFor(side, c.probe, c.check, c.expected, lookup(observations, side, c.probe, c.check)));
  return { status: statusOf(rows), rows };
}

// TB-ACC-03: the primary model (side/run VM + fresh execution unit) and the fallback model (fresh VM per
// trial) are separate evidence. A fallback never removes or overwrites the primary result.
function modelResult(observations, side, prefix) {
  const written = lookup(observations, side, 'H', `${prefix}_trial1_canaries_written`);
  const visible = lookup(observations, side, 'H', `${prefix}_trial2_canaries_visible`);
  if (written === undefined && visible === undefined) return 'NOT_RUN';
  if (written === 'YES' && visible === 'NONE') return 'PASS';
  if (written === undefined || visible === undefined || written === 'NOT_RUN' || visible === 'NOT_RUN') return 'NOT_RUN';
  return 'FAIL';
}
export function evaluateTrialModel(observations) {
  const primary = Object.fromEntries(SIDES.map((s) => [s, modelResult(observations, s, 'primary')]));
  const fallback = Object.fromEntries(SIDES.map((s) => [s, modelResult(observations, s, 'fallback')]));
  const primaryResult = statusOf(SIDES.map((s) => ({ result: primary[s] })));
  const fallbackResult = SIDES.every((s) => fallback[s] === 'NOT_RUN') ? 'NOT_RUN' : statusOf(SIDES.map((s) => ({ result: fallback[s] })));
  let selectedModel = 'NONE';
  let status;
  if (primaryResult === 'PASS') { selectedModel = 'SIDE_RUN_VM'; status = 'PASS'; }
  else if (primaryResult === 'FAIL' && fallbackResult === 'PASS') { selectedModel = 'FRESH_VM_PER_TRIAL'; status = 'PASS'; }
  else if (primaryResult === 'FAIL' && fallbackResult !== 'NOT_RUN') status = 'FAIL';
  else if (primaryResult === 'FAIL') status = 'FAIL';
  else status = 'NOT_RUN';
  return { status, primaryResult, fallbackResult, selectedModel, primary, fallback };
}

export const FORBIDDEN_PATTERNS = Object.freeze([
  ['host_absolute_path', /\/Users\/|\/home\/[A-Za-z0-9._-]+|\/private\/var\/|[A-Za-z]:\\\\Users/],
  ['ipv4_address', /\b(?:\d{1,3}\.){3}\d{1,3}\b/],
  ['aws_access_key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github_token', /\bgh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/],
  ['private_key', /-----BEGIN [A-Z ]*PRIVATE KEY/],
  ['credential_assignment', /(?:password|passwd|secret|token|api[_-]?key)["' ]*[:=]["' ]*[A-Za-z0-9/+_.-]{8,}/i],
  ['synthetic_canary_value', /b1-synthetic-[a-z0-9]{8,}|B1_HOST_CANARY_/],
]);
export function privacyViolations(text) {
  return FORBIDDEN_PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
}

// The raw run metadata must equal the approved pins exactly.
export function checkRunPins(run) {
  const expected = { limaVersion: PINS.lima.version, limaArchiveSha256: PINS.lima.sha256, imageSha256: PINS.image.sha256, imageOs: PINS.image.os, imageSnapshot: PINS.image.snapshot };
  const wrong = Object.entries(expected).filter(([k, v]) => run?.[k] !== v).map(([k]) => k);
  if (wrong.length > 0) throw new Error(`run_pin_mismatch:${wrong.join(',')}`);
}

export function buildSummary(run, observations) {
  if (run?.kind !== 'b1-raw-run' || run.completed !== true) throw new Error('raw_run_incomplete');
  checkRunPins(run);
  if (observations.length === 0) throw new Error('raw_observations_empty');
  const acceptance = {};
  for (const [id, def] of Object.entries(B1_ACCEPTANCE)) {
    if (def.trialModel) {
      const m = evaluateTrialModel(observations);
      acceptance[id] = { name: def.name, status: m.status, primaryResult: m.primaryResult, fallbackResult: m.fallbackResult, selectedModel: m.selectedModel, primary: m.primary, fallback: m.fallback };
    } else acceptance[id] = { name: def.name, ...evaluate(def.checks, observations) };
  }
  for (const id of NOT_IN_B1) acceptance[id] = { name: 'B2/B3 scope', status: 'NOT_RUN', rows: [] };
  const probes = Object.fromEntries(Object.entries(B1_PROBES).map(([id, def]) => [id, evaluate(def.checks, observations)]));
  const pick = (probe, side) => observations.filter((o) => o.probe === probe && (side === undefined || o.side === side)).map(({ side: s, check, observed }) => ({ side: s, check, observed }));
  return {
    kind: 'b1-isolation-summary',
    evidenceClass: 'measured_isolation_probe',
    measuredVerification: 'DISABLED',
    finalIsolationBackend: 'NOT_YET_APPROVED',
    note: 'B1 isolation probe summary. Not a PHANTOM REPRO measured verification result.',
    tools: { limaVersion: run.limaVersion, limaArchiveSha256: run.limaArchiveSha256, imageOs: run.imageOs, imageSnapshot: run.imageSnapshot, imageSha256: run.imageSha256 },
    guestIdentity: pick('B'),
    hostSocketPresence: pick('K', 'host'),
    tracingCapability: pick('Q'),
    hostLanTarget: lookup(observations, 'host', 'I', 'listener_lan_ready') === 'YES' ? 'HOST_LAN_TARGET_REDACTED' : 'HOST_LAN_TARGET_NOT_AVAILABLE',
    acceptance,
    probes,
    requiredLimitations: [...PINS.limitations],
    limitations: [
      'OUTER_VM_HOST_LOOPBACK_BLOCK: NOT_AVAILABLE_ON_LIMA_2_2_1. The security boundary is untrusted target -> execution network namespace -> controller-owned default deny; the outer Lima guest is not the untrusted-target boundary.',
      'plain mode is defense-in-depth only; network isolation is judged by the per-destination execution-unit policy probes.',
      'Host sockets reported NOT_PRESENT on the host are not evidence of isolation.',
      'Tracing results are capability inspection only; no tracer is adopted before the human backend review.',
      'Resource values are probe values, not product defaults.',
    ],
  };
}

export function renderMarkdown(summary) {
  const t3 = summary.acceptance['TB-ACC-03'];
  const lines = ['# B1 isolation probe summary (sanitized)', '', summary.note, '', `Measured Verification: ${summary.measuredVerification}`, `Final Isolation Backend: ${summary.finalIsolationBackend}`, '',
    `Lima ${summary.tools.limaVersion} (sha256 ${summary.tools.limaArchiveSha256}), guest ${summary.tools.imageOs} ${summary.tools.imageSnapshot} (sha256 ${summary.tools.imageSha256})`, '',
    '| ID | Name | Status |', '|---|---|---|'];
  for (const [id, a] of Object.entries(summary.acceptance)) lines.push(`| ${id} | ${a.name} | ${a.status} |`);
  lines.push('', `TB-ACC-03 trial model: primary ${t3.primaryResult}, fallback ${t3.fallbackResult}, selected ${t3.selectedModel}`);
  lines.push('', '| Probe | Status |', '|---|---|');
  for (const [id, p] of Object.entries(summary.probes)) lines.push(`| ${id} | ${p.status} |`);
  lines.push('', '## Required limitations', ...summary.requiredLimitations.map((l) => `- ${l}`), '', '## Limitations', ...summary.limitations.map((l) => `- ${l}`), '');
  return lines.join('\n');
}

export function sanitize(rawDir, outDir) {
  const runPath = path.join(rawDir, 'run.json');
  const obsPath = path.join(rawDir, 'observations.jsonl');
  if (!fs.existsSync(runPath) || !fs.existsSync(obsPath)) throw new Error('raw_evidence_missing');
  const summary = buildSummary(JSON.parse(fs.readFileSync(runPath, 'utf8')), parseObservations(fs.readFileSync(obsPath, 'utf8')));
  const json = JSON.stringify(summary, null, 2) + '\n';
  const md = renderMarkdown(summary);
  const violations = [...privacyViolations(json), ...privacyViolations(md)];
  if (violations.length > 0) throw new Error(`privacy_violation:${[...new Set(violations)].join(',')}`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'b1-isolation-summary.json'), json);
  fs.writeFileSync(path.join(outDir, 'b1-isolation-summary.md'), md);
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [rawDir, outDir] = process.argv.slice(2);
  if (!rawDir || !outDir || process.argv.length !== 4) { console.error('usage: sanitize-evidence.mjs <rawRunDir> <outDir>'); process.exit(2); }
  try {
    const s = sanitize(rawDir, outDir);
    console.log(`B1_SUMMARY_WRITTEN; ${Object.entries(s.acceptance).map(([id, a]) => `${id}=${a.status}`).join(' ')}`);
  } catch (e) { console.error(`B1_SANITIZE_FAILED: ${e.message}`); process.exit(1); }
}
