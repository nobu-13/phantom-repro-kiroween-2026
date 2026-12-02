#!/usr/bin/env node
// B2 Entry Closure Smoke Probe sanitizer (EC-ACC-39, EC-ACC-40): smoke raw evidence -> a private smoke summary
// (b2-entry-smoke-summary.{json,md}). The raw files are only read.
//
// Isolation: an actual smoke summary is written ONLY to .phantom-private/b2-entry/smoke/sanitized/<runId>/ (an empty
// or new directory). Nothing is ever written under docs/evidence/ (so neither the canonical full-run summary nor the
// first Actual Evidence in history/ can be overwritten). Publishing smoke Evidence is a separate Human Gate.
// Decision: the summary reports closed per-trial observations only. It never selects a method, never adopts a
// default, never authorizes B2 Product, never enables Measured Verification and never decides PASS:
// decisionState is always HUMAN_REVIEW_REQUIRED (validateSmokeSummary refuses anything else).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './lib/pins.mjs';
import { SMOKE_TRIAL_COUNT, SMOKE_TRIAL_IDS } from './lib/smoke-plan.mjs';
import { PINS, REQUIRED_LIMITATION, backendSection, parseObservations, privacyViolations, resourceSection } from './sanitize-evidence.mjs';

const B1_PINS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/b1/config/pins.json'), 'utf8'));
export const SMOKE_RAW_ROOT = path.join(ROOT, '.phantom-private/b2-entry/smoke/raw');
export const SMOKE_SANITIZED_ROOT = path.join(ROOT, '.phantom-private/b2-entry/smoke/sanitized');
const EVIDENCE_ROOT = path.join(ROOT, 'docs/evidence');
export const SMOKE_PURPOSE = Object.freeze(['A_TARGET_EXECUTION_PATH_VALID', 'B_CGROUP_WRITE_READBACK_IN_GUEST', 'C_COMPLETION_DIGEST', 'D_STRACE_POSITIVE_CONTROL',
  'E_FANOTIFY_POSITIVE_CONTROL', 'F_MEMORY_NORMAL_COMPLETION', 'G_MEMORY_LIMIT_EVENT', 'H_CPU_NORMAL_COMPLETION', 'I_WALL_TIMEOUT', 'J_GRACE_GRACEFUL',
  'K_GRACE_FORCED_KILL', 'L_EVERY_VM_DELETED']);

const RUN_KEYS = ['kind', 'evidenceClass', 'runId', 'completed', 'plannedTrialCount', 'harnessCommit', 'authorizedHarnessCommit', 'authorizationScope', 'limaVersion',
  'limaArchiveSha256', 'imageSha256', 'nodeVersion', 'nodeArchiveSha256', 'nodeBinarySha256', 'bundleSha256'];
export function validateSmokeRun(run) {
  const e = [];
  if (!run || typeof run !== 'object') return ['run_unreadable'];
  if (JSON.stringify(Object.keys(run).sort()) !== JSON.stringify([...RUN_KEYS].sort())) e.push('run_keys');
  if (run.kind !== 'b2e-smoke-raw-run') e.push('run_kind');
  if (!['SMOKE_PROBE', 'SYNTHETIC_TEST'].includes(run.evidenceClass)) e.push('evidence_class');
  if (!/^b2e-smoke-\d{8}T\d{6}Z-\d{1,10}$/.test(String(run.runId))) e.push('run_id');
  if (run.completed !== true) e.push('run_not_completed');
  if (run.plannedTrialCount !== SMOKE_TRIAL_COUNT) e.push('planned_trial_count');
  if (!/^[0-9a-f]{40}$/.test(String(run.harnessCommit))) e.push('harness_commit');
  if (!/^[0-9a-f]{40}$/.test(String(run.authorizedHarnessCommit))) e.push('authorized_harness_commit');
  else if (run.authorizedHarnessCommit !== run.harnessCommit) e.push('authorized_commit_mismatch');
  if (run.authorizationScope !== 'TASK_B_B2_ENTRY_CLOSURE_ONLY') e.push('authorization_scope');
  if (run.limaVersion !== B1_PINS.lima.version || run.limaArchiveSha256 !== B1_PINS.lima.sha256 || run.imageSha256 !== B1_PINS.image.sha256) e.push('b1_pin_mismatch');
  if (run.nodeVersion !== PINS.node.version || run.nodeArchiveSha256 !== PINS.node.sha256) e.push('node_pin_mismatch');
  for (const k of ['nodeBinarySha256', 'bundleSha256']) if (!/^[0-9a-f]{64}$/.test(String(run[k]))) e.push(k);
  return e;
}

// The real location of a path that may not exist yet (nearest existing ancestor through realpath).
function realish(p) {
  let base = path.resolve(p); const rest = [];
  while (!fs.existsSync(base)) { rest.unshift(path.basename(base)); const up = path.dirname(base); if (up === base) break; base = up; }
  return path.join(fs.realpathSync(base), ...rest);
}
const inside = (p, root) => p === root || p.startsWith(`${root}${path.sep}`);
// EC-ACC-39: where a smoke summary may be written. Returns a violation token or null.
export function outputViolation(run, rawDir, outDir) {
  const out = realish(outDir), evidence = realish(EVIDENCE_ROOT);
  if (inside(out, evidence) || inside(path.resolve(outDir), EVIDENCE_ROOT)) return 'smoke_evidence_into_docs_evidence';
  if (run.evidenceClass === 'SMOKE_PROBE') {
    const root = realish(SMOKE_SANITIZED_ROOT);
    if (path.dirname(out) !== root || path.basename(out) !== run.runId) return 'smoke_output_not_private_smoke_root';
    if (path.dirname(realish(rawDir)) !== realish(SMOKE_RAW_ROOT) || path.basename(rawDir) !== run.runId) return 'smoke_raw_not_private_smoke_root';
  }
  if (fs.existsSync(out) && (!fs.statSync(out).isDirectory() || fs.readdirSync(out).length > 0)) return 'smoke_output_not_empty';
  return null;
}

const tok = (v) => (v === undefined || v === null ? 'NOT_RUN' : v);
// Closed per-trial observations (no candidate, no decision). Missing observations stay NOT_RUN.
export function smokeTrials(obs) {
  const g = (scope, subject, cas, check) => obs.get([scope, 'EC02', subject, cas, check].join('|'));
  const runs = resourceSection(obs).runs;
  const backend = backendSection(obs);
  const vm = (id) => backend.trials.find((t) => t.trialId === id);
  const rs = (cas, fields) => {
    const r = runs.find((x) => x.case === cas);
    const ct = obs.get(['rs', 'EC03', cas.split('_')[0], cas, 'controller_timeout'].join('|'));
    const all = {
      limitReadback: tok(r?.execution.limitReadback), targetStarted: tok(r?.execution.targetStarted), targetExecution: tok(r?.execution.targetExecution),
      terminationCause: r ? (r.classification.terminationCause ?? 'NONE') : 'NOT_RUN', resourceKinds: r ? r.classification.resourceKinds.map((k) => k.toUpperCase()) : [],
      controllerTimeout: tok(ct), graceOutcome: tok(r?.graceOutcome), validity: tok(r?.validity),
      // EC-ACC-42 grace facts (controller-owned) behind graceOutcome.
      graceWatchdog: tok(r?.grace?.watchdog), graceMarkerStatus: tok(r?.grace?.markerStatus), graceKillWrite: tok(r?.grace?.killWrite), graceCgroupFinal: tok(r?.grace?.cgroupFinal),
      // Audit fixes 1 / 2: the pre-kill cgroup state and the reap facts.
      gracePreKillState: tok(r?.grace?.preKillState), launcherReaped: tok(r?.execution.launcherReaped), captureReaped: tok(r?.execution.captureReaped),
      // EC-ACC-49: the raw disk fact, why it is (not) there, and the disk state the classification used.
      diskFull: tok(r?.diskFacts?.diskFull), diskObservation: tok(r?.diskFacts?.observation), classifiedDiskState: r ? (r.classification.diskObservation ?? (r.classification.verifyError ? 'NOT_CLASSIFIED' : 'OBSERVED')) : 'NOT_RUN' };
    return Object.fromEntries(fields.map((f) => [f, all[f]]));
  };
  // EC-ACC-50 closed child error diagnostics of the positive fixture.
  const childDiag = (sc, m) => ({ childErrno: tok(g(sc, m, 'positive', 'child_errno')), childSyscall: tok(g(sc, m, 'positive', 'child_syscall')),
    childDeniedTarget: tok(g(sc, m, 'positive', 'child_denied_target')),
    // EC-ACC-51: the target's actual cwd (/run/b1u/work), checked by the target uid inside the unit (not the controller cwd).
    targetWorkdirAccess: tok(g(sc, m, 'positive', 'target_workdir_access')) });
  const status = g('st', 'strace', 'observer_baseline_r1', 'result_status');
  const t = {
    st_baseline_r1: { targetExecution: tok(g('st', 'strace', 'observer_baseline_r1', 'target_execution')), resultStatus: tok(status),
      resultDigestMatch: status === undefined ? 'NOT_RUN' : status === 'MATCH' ? 'YES' : 'NO' },
    st_positive: { targetExecution: tok(g('st', 'strace', 'positive', 'target_execution')), engagementResult: tok(g('st', 'strace', 'positive', 'result')),
      parseFailure: tok(g('st', 'strace', 'positive', 'parse_failure')), parseFailureKind: tok(g('st', 'strace', 'positive', 'parse_failure_kind')),
      childResult: tok(g('st', 'strace', 'positive', 'child_result')), childStderrSignature: tok(g('st', 'strace', 'positive', 'child_stderr_signature')),
      ...childDiag('st', 'strace') },
    fa_availability: { available: tok(g('fa', 'fanotify', 'availability', 'available')), pidfdSupported: tok(g('fa', 'fanotify', 'availability', 'pidfd_supported')) },
    fa_positive: { targetExecution: tok(g('fa', 'fanotify', 'positive', 'target_execution')), engagementResult: tok(g('fa', 'fanotify', 'positive', 'result')),
      lineageReliability: tok(g('fa', 'fanotify', 'positive', 'lineage_reliability')),
      childResult: tok(g('fa', 'fanotify', 'positive', 'child_result')), childStderrSignature: tok(g('fa', 'fanotify', 'positive', 'child_stderr_signature')),
      ...childDiag('fa', 'fanotify') },
    rs_memory_l512_below: rs('memory_l512_below', ['limitReadback', 'targetExecution', 'validity']),
    rs_memory_l512_above: rs('memory_l512_above', ['limitReadback', 'targetStarted', 'terminationCause', 'resourceKinds', 'validity']),
    rs_cpu_q100_r1: rs('cpu_q100_r1', ['limitReadback', 'targetExecution', 'validity']),
    rs_wall_w2: rs('wall_w2', ['targetStarted', 'controllerTimeout', 'validity']),
    rs_grace_g1_d0: rs('grace_g1_d0', ['targetStarted', 'controllerTimeout', 'graceOutcome', 'validity', 'graceWatchdog', 'graceMarkerStatus', 'graceKillWrite', 'graceCgroupFinal', 'gracePreKillState', 'launcherReaped', 'captureReaped', 'diskFull', 'diskObservation', 'classifiedDiskState']),
    rs_grace_g1_d4000: rs('grace_g1_d4000', ['targetStarted', 'controllerTimeout', 'graceOutcome', 'validity', 'graceWatchdog', 'graceMarkerStatus', 'graceKillWrite', 'graceCgroupFinal', 'gracePreKillState', 'launcherReaped', 'captureReaped', 'diskFull', 'diskObservation', 'classifiedDiskState']),
  };
  for (const id of SMOKE_TRIAL_IDS) { const v = vm(id); Object.assign(t[id], { vmConfigOk: tok(v?.configOk), harnessTargetReadable: tok(v?.targetReadable), vmDeleted: tok(v?.vmDeleted) }); }
  return { trials: t, backend };
}

export function buildSmokeSummary(run, obs) {
  const { trials, backend } = smokeTrials(obs);
  const unplanned = backend.trials.map((x) => x.trialId).filter((id) => !SMOKE_TRIAL_IDS.includes(id));
  if (unplanned.length) throw new Error('B2E_SMOKE_SANITIZE_FAILED: unplanned_trial');
  const observed = SMOKE_TRIAL_IDS.filter((id) => backend.trials.some((x) => x.trialId === id));
  return {
    kind: 'b2-entry-smoke-summary',
    evidenceClass: run.evidenceClass === 'SMOKE_PROBE' ? 'measured_smoke_probe' : 'synthetic_test',
    runId: run.runId, harnessCommit: run.harnessCommit, authorizedHarnessCommit: run.authorizedHarnessCommit, authorizationScope: run.authorizationScope,
    trialModel: 'FRESH_VM_PER_TRIAL', plannedTrialCount: SMOKE_TRIAL_COUNT, plannedTrialIds: [...SMOKE_TRIAL_IDS], observedTrialCount: observed.length,
    vmCleanupResult: SMOKE_TRIAL_IDS.every((id) => trials[id].vmDeleted === 'DELETED') ? 'ALL_DELETED' : 'NOT_CONFIRMED',
    decisionState: 'HUMAN_REVIEW_REQUIRED', measuredVerification: 'DISABLED', b2ProductImplementation: 'NOT_AUTHORIZED',
    selectedMethod: null, resourceDefaultsAdopted: false, requiredLimitations: [REQUIRED_LIMITATION],
    purpose: [...SMOKE_PURPOSE], rootCauseStatus: { RC10: 'NOT_PROVEN', RC11: 'NOT_PROVEN' },
    trials,
    limitations: [
      'Smoke Probe: an execution check of the corrected harness only. No candidate, default or method is derived, selected or adopted.',
      'Every trial ran in its own fresh disposable VM (FRESH_VM_PER_TRIAL), verified deleted. Raw evidence stays private.',
      'RC-10 (strace MALFORMED) and RC-11 (fanotify unrelated_process UNRESOLVED) remain NOT_PROVEN; the smoke only observes.',
    ],
  };
}

// EC-ACC-40: the summary can never carry a decision. Returns the list of violations (empty = acceptable).
export function validateSmokeSummary(s) {
  const v = [];
  if (!s || typeof s !== 'object') return ['summary_unreadable'];
  if (s.kind !== 'b2-entry-smoke-summary') v.push('kind');
  if (!['measured_smoke_probe', 'synthetic_test'].includes(s.evidenceClass)) v.push('evidence_class');
  if (s.decisionState !== 'HUMAN_REVIEW_REQUIRED') v.push('decision_state');
  if (s.selectedMethod !== null) v.push('selected_method');
  if (s.resourceDefaultsAdopted !== false) v.push('resource_defaults_adopted');
  if (s.measuredVerification !== 'DISABLED') v.push('measured_verification');
  if (s.b2ProductImplementation !== 'NOT_AUTHORIZED') v.push('b2_product_implementation');
  if (s.trialModel !== 'FRESH_VM_PER_TRIAL') v.push('trial_model');
  if (s.plannedTrialCount !== SMOKE_TRIAL_COUNT || JSON.stringify(s.plannedTrialIds) !== JSON.stringify(SMOKE_TRIAL_IDS)) v.push('planned_trials');
  if (!s.trials || JSON.stringify(Object.keys(s.trials)) !== JSON.stringify(SMOKE_TRIAL_IDS)) v.push('trial_set');
  if (s.rootCauseStatus?.RC10 !== 'NOT_PROVEN' || s.rootCauseStatus?.RC11 !== 'NOT_PROVEN') v.push('root_cause_status');
  // Anywhere in the summary: no adoption, no selection, no automatic verdict.
  const walk = (o, k) => {
    if (Array.isArray(o)) { o.forEach((x) => walk(x, k)); return; }
    if (o && typeof o === 'object') { for (const [kk, vv] of Object.entries(o)) { if (/verdict|^pass$|^passed$|accepted|adopt(ed)?$/i.test(kk) && !(kk === 'resourceDefaultsAdopted' && vv === false)) v.push(`decision_key:${kk}`); walk(vv, kk); } return; }
    if (typeof o === 'string' && /^(PASS|PASSED|ACCEPTED|ADOPTED|AUTHORIZED|ENABLED|SELECTED)$/.test(o)) v.push(`decision_value:${k}`);
    if (o === true && /adopt|select|authori|enable/i.test(String(k))) v.push(`decision_flag:${k}`);
  };
  walk(s, '');
  return v;
}

export function renderSmokeMarkdown(s) {
  const L = ['# B2 Entry Closure Smoke Probe summary (sanitized, private until a separate Human Gate)', '',
    `- evidenceClass: \`${s.evidenceClass}\``, `- runId: \`${s.runId}\``, `- harnessCommit: \`${s.harnessCommit}\``, `- authorizedHarnessCommit: \`${s.authorizedHarnessCommit}\``,
    `- trials: planned \`${s.plannedTrialCount}\`, observed \`${s.observedTrialCount}\` (${s.trialModel}), VM cleanup \`${s.vmCleanupResult}\``,
    `- decisionState: \`${s.decisionState}\` — selectedMethod \`null\`, resourceDefaultsAdopted \`false\`, Measured Verification \`${s.measuredVerification}\`, B2 Product Implementation \`${s.b2ProductImplementation}\``,
    `- RC-10 / RC-11: \`${s.rootCauseStatus.RC10}\` / \`${s.rootCauseStatus.RC11}\``, '', '| trial | observations |', '|---|---|'];
  for (const [id, r] of Object.entries(s.trials)) L.push(`| ${id} | ${Object.entries(r).map(([k, v]) => `${k}=${Array.isArray(v) ? `[${v.join(',')}]` : v}`).join(', ')} |`);
  L.push('', '## Limitations', '', ...s.limitations.map((x) => `- ${x}`), '');
  return L.join('\n');
}

export function sanitizeSmoke(rawDir, outDir) {
  const runText = fs.readFileSync(path.join(rawDir, 'run.json'), 'utf8');
  const obsText = fs.readFileSync(path.join(rawDir, 'observations.jsonl'), 'utf8');
  for (const [name, text] of [['run', runText], ['observations', obsText]]) { const pv = privacyViolations(text); if (pv.length) throw new Error(`B2E_SMOKE_SANITIZE_FAILED: ${name}_${pv.join('_')}`); }
  let run; try { run = JSON.parse(runText); } catch { throw new Error('B2E_SMOKE_SANITIZE_FAILED: run_json'); }
  const e = validateSmokeRun(run); if (e.length) throw new Error(`B2E_SMOKE_SANITIZE_FAILED: ${e.join(',')}`);
  const ov = outputViolation(run, rawDir, outDir); if (ov) throw new Error(`B2E_SMOKE_SANITIZE_FAILED: ${ov}`);
  let obs; try { obs = parseObservations(obsText); } catch (err) { throw new Error(`B2E_SMOKE_SANITIZE_FAILED: ${err.message}`); }
  const summary = buildSmokeSummary(run, obs);
  const sv = validateSmokeSummary(summary); if (sv.length) throw new Error(`B2E_SMOKE_SANITIZE_FAILED: ${sv.join(',')}`);
  const json = `${JSON.stringify(summary, null, 2)}\n`, md = renderSmokeMarkdown(summary);
  for (const [name, text] of [['summary_json', json], ['summary_md', md]]) { const pv = privacyViolations(text); if (pv.length) throw new Error(`B2E_SMOKE_SANITIZE_FAILED: ${name}_${pv.join('_')}`); }
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(outDir, 'b2-entry-smoke-summary.json'), json, { mode: 0o600 });
  fs.writeFileSync(path.join(outDir, 'b2-entry-smoke-summary.md'), md, { mode: 0o600 });
  return summary;
}

// Main-module detection through realpath.   <smoke-raw-dir> <private-smoke-sanitized-dir>
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try { sanitizeSmoke(process.argv[2], process.argv[3]); console.error('B2E: private smoke summary written (HUMAN_REVIEW_REQUIRED)'); }
  catch (err) { console.error(String(err.message).startsWith('B2E_SMOKE_SANITIZE_FAILED') ? err.message : 'B2E_SMOKE_SANITIZE_FAILED: unexpected'); process.exit(1); }
}
