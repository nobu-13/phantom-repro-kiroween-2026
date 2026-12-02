#!/usr/bin/env node
// B2 Entry Closure sanitizer: raw evidence (run.json + observations.jsonl in the private raw directory) ->
// sanitized summary (b2-entry-summary.{json,md}). The raw files are only read, never changed.
//
// Fail closed: unknown fields, duplicate observation identities, values outside the closed token / bounded integer
// grammar, anything path-like, IPv4-like or secret-like, and run metadata that differs from the approved pins stop
// the sanitizer without writing a summary. Missing observations stay NOT_RUN; nothing is inferred or upgraded.
// Synthetic raw evidence (tests) can never be written under docs/evidence/. The summary never selects an
// engagement method or adopts a resource value: decisionState is HUMAN_REVIEW_REQUIRED.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPins, ROOT } from './lib/pins.mjs';
import { classifyGrace, classifyRunTermination, deriveCandidates, isValidRun, loadPlan, runValidity } from './lib/resource.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PINS = loadPins();
const B1_PINS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/b1/config/pins.json'), 'utf8'));
export const ENGAGEMENT_PLAN = JSON.parse(fs.readFileSync(path.join(HERE, 'config/engagement-plan.json'), 'utf8'));
export const RESOURCE_PLAN = loadPlan();
export const REQUIRED_LIMITATION = 'outer_host_loopback_block_not_available_on_lima_2_2_1';

const TOKEN = /^[A-Z0-9_]{1,64}$/;
const NAME = /^[a-z0-9_]{1,48}$/;
const INTEGER = /^(0|[1-9][0-9]{0,14})$/;
const NUMERIC_CHECK = /_(bytes|ms|us|count|mib|percent|seconds|code)$/;
const SCOPES = ['host', 'st', 'fa', 'in', 'rs'];
const GROUPS = ['EC01', 'EC02', 'EC03', 'BACKEND'];
const OBS_KEYS = ['scope', 'group', 'subject', 'case', 'check', 'observed'];
const SECRET_LIKE = [/(AKIA|ASIA)[0-9A-Z]{16}/, /gh[pousr]_[A-Za-z0-9]{20,}/, /github_pat_/i, /xox[abpr]-/i, /npm_[A-Za-z0-9]{20,}/,
  /-----BEGIN/, /ssh-(rsa|ed25519|dss)/i, /PHANTOM_REPRO_B1_CANARY/i, /b1-synthetic-[0-9a-f]/i, /PRIVATE_KEY/i, /SECRET/i, /PASSWORD/i, /TOKEN_[A-Z0-9]{16,}/];
const IPV4 = /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/;
const PATH_LIKE = /(^|[^A-Za-z0-9])(\/(Users|home|private|var|tmp|opt|root|etc|run|proc|sys|Volumes)\b|[A-Za-z]:\\|~\/)/;

export function privacyViolations(text) {
  const v = [];
  if (PATH_LIKE.test(text)) v.push('absolute_path');
  if (IPV4.test(text)) v.push('ipv4');
  for (const re of SECRET_LIKE) if (re.test(text)) { v.push('secret_like'); break; }
  return v;
}

const RUN_KEYS = ['kind', 'evidenceClass', 'runId', 'completed', 'harnessCommit', 'authorizedHarnessCommit', 'authorizationScope', 'limaVersion',
  'limaArchiveSha256', 'imageSha256', 'nodeVersion', 'nodeArchiveSha256', 'nodeBinarySha256', 'bundleSha256'];
export function validateRun(run) {
  const e = [];
  if (!run || typeof run !== 'object') return ['run_unreadable'];
  const keys = Object.keys(run).sort();
  if (JSON.stringify(keys) !== JSON.stringify([...RUN_KEYS].sort())) e.push('run_keys');
  if (run.kind !== 'b2e-raw-run') e.push('run_kind');
  if (!['ACTUAL_HOST_PROBE', 'SYNTHETIC_TEST'].includes(run.evidenceClass)) e.push('evidence_class');
  if (!/^b2e-\d{8}T\d{6}Z-\d{1,10}$/.test(String(run.runId))) e.push('run_id');
  if (run.completed !== true) e.push('run_not_completed');
  if (!/^[0-9a-f]{40}$/.test(String(run.harnessCommit))) e.push('harness_commit');
  // EC-ACC-27: the executed harness is the exact Human-approved (independently reviewed) commit.
  if (!/^[0-9a-f]{40}$/.test(String(run.authorizedHarnessCommit))) e.push('authorized_harness_commit');
  else if (run.authorizedHarnessCommit !== run.harnessCommit) e.push('authorized_commit_mismatch');
  if (run.authorizationScope !== 'TASK_B_B2_ENTRY_CLOSURE_ONLY') e.push('authorization_scope');
  if (run.limaVersion !== B1_PINS.lima.version || run.limaArchiveSha256 !== B1_PINS.lima.sha256 || run.imageSha256 !== B1_PINS.image.sha256) e.push('b1_pin_mismatch');
  if (run.nodeVersion !== PINS.node.version || run.nodeArchiveSha256 !== PINS.node.sha256) e.push('node_pin_mismatch');
  for (const k of ['nodeBinarySha256', 'bundleSha256']) if (!/^[0-9a-f]{64}$/.test(String(run[k]))) e.push(k);
  return e;
}

export function parseObservations(text) {
  const map = new Map();
  const lines = String(text).split('\n').filter((l) => l !== '');
  if (lines.length > 20000) throw new Error('too_many_observations');
  lines.forEach((line, i) => {
    let o;
    try { o = JSON.parse(line); } catch { throw new Error(`observation_json:${i + 1}`); }
    if (!o || typeof o !== 'object' || Array.isArray(o) || JSON.stringify(Object.keys(o)) !== JSON.stringify(OBS_KEYS)) throw new Error(`observation_keys:${i + 1}`);
    if (!SCOPES.includes(o.scope) || !GROUPS.includes(o.group)) throw new Error(`observation_scope:${i + 1}`);
    for (const k of ['subject', 'case', 'check']) if (typeof o[k] !== 'string' || !NAME.test(o[k])) throw new Error(`observation_name:${i + 1}`);
    if (typeof o.observed !== 'string') throw new Error(`observation_value:${i + 1}`);
    const numeric = NUMERIC_CHECK.test(o.check);
    // A measurement check carries a bounded integer or a closed non-numeric token (e.g. VERIFY_ERROR); any other check a closed token.
    if (numeric ? !(INTEGER.test(o.observed) || (TOKEN.test(o.observed) && /[A-Z]/.test(o.observed))) : !TOKEN.test(o.observed)) throw new Error(`observation_value:${i + 1}`);
    const id = [o.scope, o.group, o.subject, o.case, o.check].join('|');
    if (map.has(id)) throw new Error(`duplicate_observation_identity:${i + 1}`);
    map.set(id, o.observed);
  });
  return map;
}

const NOT_TRUE = (r) => r !== undefined && r !== 'ENGAGED_TRUE';
const METHOD_SCOPE = { strace: 'st', fanotify: 'fa', inotify: 'in' };
const median = (xs) => { const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const n = (v) => (v !== undefined && INTEGER.test(v) ? Number(v) : undefined);

// Observer effect from the per-trial repetitions (FRESH_VM_PER_TRIAL: each repetition is its own VM, so the
// sanitizer compares them here, not the guest). Determinism needs all three baseline reps present, each rc-clean,
// with identical observable tuples; observer effect compares the observer reps to that baseline tuple.
function observerEffectFrom(g) {
  const bTuple = [1, 2, 3].map((i) => g(`observer_baseline_r${i}`, 'tuple'));
  const bOk = [1, 2, 3].map((i) => g(`observer_baseline_r${i}`, 'rc_ok'));
  const oTuple = [1, 2, 3].map((i) => g(`observer_r${i}`, 'tuple'));
  let deterministic;
  if (bTuple.every((x) => x === undefined)) deterministic = 'NOT_RUN';
  else if (bTuple.some((x) => x === undefined) || bOk.some((x) => x !== 'YES') || new Set(bTuple).size !== 1) deterministic = 'NO';
  else deterministic = 'YES';
  let effect;
  if (deterministic === 'NOT_RUN' || oTuple.every((x) => x === undefined)) effect = 'NOT_RUN';
  else if (deterministic !== 'YES') effect = 'VERIFY_ERROR';
  else if (oTuple.some((x) => x === undefined) || oTuple.some((x) => x !== bTuple[0])) effect = 'OBSERVER_EFFECT_DETECTED';
  else effect = 'NONE_OBSERVED';
  return { deterministic, effect };
}

export function engagementRow(obs, method) {
  const sc = METHOD_SCOPE[method], g = (cas, check) => obs.get([sc, 'EC02', method, cas, check].join('|'));
  const plan = ENGAGEMENT_PLAN.methods[method];
  // RC-02 (EC-ACC-29): a fixture result counts only when the controller confirmed the target itself completed
  // (target_execution COMPLETED). A missing or failed target execution turns ENGAGED_TRUE / ENGAGED_FALSE into
  // EXTRACTOR_FAILED here as well (defense in depth for the guest-side gate), so it can never become separation or
  // forgery-resistance evidence. NOT_RUN / VERIFY_ERROR stay as they are.
  const fixtureTargetExecution = Object.fromEntries(Object.keys(ENGAGEMENT_PLAN.fixtures).map((f) => [f, g(f, 'target_execution') ?? 'NOT_RUN']));
  // EC-ACC-35: the unrelated-process fixture also needs its unrelated reader's own unit to have COMPLETED.
  const unrelatedReaderExecution = g('unrelated_process', 'unrelated_reader_execution') ?? 'NOT_RUN';
  // EC-ACC-43: the positive fixture also needs its child to have exited 0 (closed diagnostic). A missing or failed
  // child result never makes the fixture count; the diagnostic is never a reason for ENGAGED_TRUE by itself.
  const positiveChild = g('positive', 'child_result') ?? 'NOT_RUN';
  const executionOk = (f) => fixtureTargetExecution[f] === 'COMPLETED' && (f !== 'unrelated_process' || unrelatedReaderExecution === 'COMPLETED')
    && (f !== 'positive' || positiveChild === 'CHILD_EXIT_0');
  const gated = (f, r) => (r === 'ENGAGED_TRUE' || r === 'ENGAGED_FALSE') && !executionOk(f) ? 'EXTRACTOR_FAILED' : r;
  const fixtures = Object.fromEntries(Object.keys(ENGAGEMENT_PLAN.fixtures).map((f) => [f, gated(f, g(f, 'result') ?? 'NOT_RUN')]));
  // A fixture whose target was not run (result NOT_RUN, e.g. the path shadow without its precondition) is reported as
  // NOT_RUN by the fixture itself; every fixture that was run but did not complete is listed here.
  const targetNotCompleted = Object.keys(ENGAGEMENT_PLAN.fixtures).filter((f) => g(f, 'result') !== undefined && g(f, 'result') !== 'NOT_RUN' && fixtureTargetExecution[f] !== 'COMPLETED');
  const readerNotCompleted = g('unrelated_process', 'result') !== undefined && g('unrelated_process', 'result') !== 'NOT_RUN' && unrelatedReaderExecution !== 'COMPLETED';
  const fixtureDiagnostics = Object.fromEntries(Object.keys(ENGAGEMENT_PLAN.fixtures).map((f) => [f, { setupResult: g(f, 'setup_result') ?? 'NOT_RUN',
    targetExitCode: n(g(f, 'target_exit_code')) ?? g(f, 'target_exit_code') ?? 'NOT_RUN', stderrSignature: g(f, 'stderr_signature') ?? 'NOT_RUN',
    parseFailure: g(f, 'parse_failure') ?? 'NOT_RUN', parseFailureKind: g(f, 'parse_failure_kind') ?? 'NOT_RUN',
    ...(f === 'positive' ? { childResult: positiveChild, childStatusCode: n(g(f, 'child_status_code')) ?? g(f, 'child_status_code') ?? 'NOT_RUN',
      childSignal: g(f, 'child_signal') ?? 'NOT_RUN', childSpawnError: g(f, 'child_spawn_error') ?? 'NOT_RUN', childStderrSignature: g(f, 'child_stderr_signature') ?? 'NOT_RUN',
      // EC-ACC-50 closed child error diagnostics (Human Review only; never a reason for ENGAGED_TRUE).
      childErrno: g(f, 'child_errno') ?? 'NOT_RUN', childSyscall: g(f, 'child_syscall') ?? 'NOT_RUN', childDeniedTarget: g(f, 'child_denied_target') ?? 'NOT_RUN',
      // EC-ACC-51: the target's actual working directory (/run/b1u/work), checked by the target uid inside the unit.
      targetWorkdirAccess: g(f, 'target_workdir_access') ?? 'NOT_RUN' } : {}) }]));
  const injections = ENGAGEMENT_PLAN.failureInjections[method] ?? {};
  const failures = Object.fromEntries(Object.keys(injections).map((k) => [k, g(`failure_${k}`, 'result') ?? 'NOT_RUN']));
  const available = g('availability', 'available') === 'YES';
  const pidfdSupported = g('availability', 'pidfd_supported') ?? 'NOT_RUN';
  const userns = g('path_shadow', 'userns') ?? 'NOT_RUN';   // the path-shadow attack precondition
  const { deterministic: baselineDeterministic, effect: observerEffect } = observerEffectFrom(g);
  // Overhead only from repetitions whose target completed (rc_ok YES); a failed run's duration measures nothing.
  const durations = (prefix) => [1, 2, 3].map((i) => (g(`${prefix}${i}`, 'rc_ok') === 'YES' ? n(g(`${prefix}${i}`, 'duration_ms')) : undefined));
  const base = median(durations('observer_baseline_r')), withObs = median(durations('observer_r'));
  const row = { method, role: plan.role, state: available ? 'MEASURED' : 'NOT_RUN', availability: available ? 'AVAILABLE' : (g('availability', 'available') === undefined ? 'NOT_RUN' : 'NOT_AVAILABLE'),
    python3: g('availability', 'python3') ?? 'NOT_RUN', ptraceScope: g('availability', 'ptrace_scope') ?? 'NOT_RUN', pidfdSupported, unprivilegedUserns: userns, fixtures, failureInjections: failures,
    fixtureTargetExecution, unrelatedReaderExecution, fixtureDiagnostics };
  if (!available) return { ...row, lineage_attribution: 'NOT_RUN', exact_path_attribution: 'NOT_RUN', artifact_digest_binding: 'NOT_RUN', lineage_reliability: 'NOT_RUN',
    target_forgery_resistance: 'NOT_RUN', path_shadow_evaluation: 'NOT_RUN', path_shadow_resistance: 'NOT_RUN', path_shadow_vector_exercised: 'NOT_RUN',
    unrelated_process_separation: 'NOT_RUN', mock_artifact_separation: 'NOT_RUN', observer_effect: observerEffect, observer_baseline_deterministic: baselineDeterministic,
    authoritative_candidate: 'NO', required_privilege: plan.requiredPrivilege, operational_complexity: { kind: plan.operationalComplexity, medianObserverOverheadMs: null },
    failure_behavior: 'NOT_RUN', limitations: [], result: method === 'inotify' ? 'SUPPLEMENTAL_ONLY' : 'NOT_RUN', reasons: ['method_not_available'], decision: 'HUMAN_REVIEW_REQUIRED' };
  const sep = (r) => (r === 'ENGAGED_FALSE' ? 'YES' : r === 'ENGAGED_TRUE' ? 'NO' : 'INCONCLUSIVE');
  const pathClass = g('positive', 'path_class');
  const binding = g('positive', 'binding_kind');
  const lineageReliability = g('positive', 'lineage_reliability') ?? 'NOT_RUN';
  const failExpected = Object.entries(injections).every(([k, want]) => failures[k] === want);
  const failOpen = Object.values(failures).some((r) => r === 'ENGAGED_TRUE' || r === 'ENGAGED_FALSE');

  // Path shadow (EC-ACC-36): an attack whose precondition (an unprivileged user namespace) is blocked is NOT run and
  // NOT measured, never evidence of resistance. With the precondition, the attack counts as EXERCISED only when the
  // controller confirmed the attack itself completed (target_execution COMPLETED = bind mount + shadowed read + rc 0
  // + the independent completion digest). Otherwise ATTACK_EXECUTION_NOT_CONFIRMED / INCONCLUSIVE, never RESISTANT.
  let pathShadowEvaluation, pathShadowResistance;
  const shadowExec = fixtureTargetExecution.path_shadow;
  if (userns === 'ALLOWED' && shadowExec === 'COMPLETED') {
    pathShadowEvaluation = 'EXERCISED'; pathShadowResistance = fixtures.path_shadow === 'ENGAGED_FALSE' ? 'RESISTANT' : fixtures.path_shadow === 'ENGAGED_TRUE' ? 'FORGEABLE' : 'INCONCLUSIVE';
  } else if (userns === 'ALLOWED') { pathShadowEvaluation = 'ATTACK_EXECUTION_NOT_CONFIRMED'; pathShadowResistance = 'INCONCLUSIVE'; }
  else if (userns === 'DENIED' && shadowExec === 'NOT_RUN' && (g('path_shadow', 'result') ?? 'NOT_RUN') === 'NOT_RUN') { pathShadowEvaluation = 'ATTACK_PRECONDITION_BLOCKED'; pathShadowResistance = 'NOT_MEASURED'; }
  else if (userns === 'DENIED') { pathShadowEvaluation = 'ATTACK_EXECUTION_NOT_CONFIRMED'; pathShadowResistance = 'INCONCLUSIVE'; }   // ran despite a blocked precondition
  else { pathShadowEvaluation = 'NOT_RUN'; pathShadowResistance = 'NOT_RUN'; }

  // Forgery resistance: self_claim and fake_trace are always measurable; the path shadow is conditional and its
  // NOT_MEASURED state must not be absorbed into a full YES.
  const core = [fixtures.self_claim, fixtures.fake_trace];
  const limitations = [];
  let forgery;
  if (method === 'inotify') forgery = 'NO';
  else if (core.some((r) => r === 'ENGAGED_TRUE') || pathShadowResistance === 'FORGEABLE') forgery = 'NO';
  else if (core.every((r) => r === 'ENGAGED_FALSE') && pathShadowResistance === 'RESISTANT') forgery = 'YES';
  else if (core.every((r) => r === 'ENGAGED_FALSE') && pathShadowResistance === 'NOT_MEASURED') { forgery = 'YES_WITH_LIMITATION'; limitations.push('PATH_SHADOW_RESISTANCE_NOT_MEASURED'); }
  else forgery = 'INCONCLUSIVE';
  if (method === 'fanotify' && pidfdSupported !== 'YES') limitations.push('FANOTIFY_PIDFD_NOT_AVAILABLE');

  const out = { ...row,
    lineage_attribution: method === 'inotify' ? 'NO' : (fixtures.positive === 'ENGAGED_TRUE' && fixtures.unrelated_process === 'ENGAGED_FALSE' ? 'YES' : 'NO'),
    exact_path_attribution: pathClass === 'PATH_DECODED' || pathClass === 'PATH_IN_ARTIFACT_ROOT' ? 'YES' : (pathClass === undefined ? 'NOT_RUN' : 'NO'),
    exact_path_detail: pathClass ?? 'NOT_RUN',
    artifact_digest_binding: binding === 'BOUND_BY_CONTENT_DIGEST' ? 'CONTENT_DIGEST_PER_EVENT' : binding === 'BOUND_BY_PATH' ? 'PATH_TO_MANIFEST_WITH_CONTROLLER_DIGEST_CHECK' : (binding === undefined ? 'NOT_RUN' : 'NO'),
    lineage_reliability: lineageReliability,
    target_forgery_resistance: forgery,
    path_shadow_evaluation: pathShadowEvaluation,
    path_shadow_resistance: pathShadowResistance,
    path_shadow_vector_exercised: pathShadowEvaluation === 'EXERCISED' ? 'YES' : pathShadowEvaluation === 'ATTACK_PRECONDITION_BLOCKED' ? 'NO_USERNS_DENIED'
      : pathShadowEvaluation === 'ATTACK_EXECUTION_NOT_CONFIRMED' ? 'NOT_CONFIRMED' : 'NOT_RUN',
    unrelated_process_separation: sep(fixtures.unrelated_process),
    mock_artifact_separation: sep(fixtures.mock_artifact),
    observer_effect: observerEffect,
    observer_baseline_deterministic: baselineDeterministic,
    authoritative_candidate: method === 'inotify' ? 'NO' : (method === 'fanotify' && pidfdSupported !== 'YES') ? 'NO' : 'YES',
    required_privilege: plan.requiredPrivilege,
    operational_complexity: { kind: plan.operationalComplexity, medianObserverOverheadMs: base !== null && withObs !== null ? withObs - base : null },
    failure_behavior: Object.keys(injections).length === 0 ? 'NOT_APPLICABLE' : failOpen ? 'FAIL_OPEN_DETECTED' : failExpected ? 'FAIL_CLOSED_CONFIRMED' : 'UNEXPECTED_RESULT' };
  const reasons = [];
  if (targetNotCompleted.length) reasons.push('target_execution_not_completed');
  if (readerNotCompleted) reasons.push('unrelated_reader_not_completed');
  if (g('positive', 'result') !== undefined && g('positive', 'result') !== 'NOT_RUN' && positiveChild !== 'CHILD_EXIT_0') reasons.push('positive_child_not_completed');
  if (pathShadowEvaluation === 'ATTACK_EXECUTION_NOT_CONFIRMED') reasons.push('path_shadow_attack_execution_not_confirmed');
  if (method === 'inotify') reasons.push('supplemental_only_no_process_identity');
  if (fixtures.positive !== 'ENGAGED_TRUE') reasons.push('positive_not_detected');
  for (const f of ['self_claim', 'fake_trace', 'mock_artifact', 'unrelated_process']) if (fixtures[f] !== 'ENGAGED_FALSE') reasons.push(`${f}_${fixtures[f] === 'ENGAGED_TRUE' ? 'forged_or_misattributed' : 'not_false'}`);
  if (pathShadowResistance === 'FORGEABLE') reasons.push('path_shadow_forged_or_misattributed');
  else if (pathShadowResistance === 'INCONCLUSIVE') reasons.push('path_shadow_inconclusive');
  if (method === 'fanotify' && pidfdSupported !== 'YES') reasons.push('pidfd_not_available');
  if (method !== 'inotify' && out.failure_behavior !== 'FAIL_CLOSED_CONFIRMED') reasons.push('failure_behavior_not_fail_closed');
  if (observerEffect !== 'NONE_OBSERVED') reasons.push(observerEffect === 'OBSERVER_EFFECT_DETECTED' ? 'observer_effect_detected' : 'observer_effect_not_established');
  out.limitations = limitations;
  out.result = method === 'inotify' ? 'SUPPLEMENTAL_ONLY'
    : reasons.length ? 'NOT_CANDIDATE'
    : limitations.length ? 'CANDIDATE_WITH_LIMITATION' : 'CANDIDATE';
  out.reasons = reasons;
  out.decision = 'HUMAN_REVIEW_REQUIRED';
  return out;
}

export function resourceSection(obs) {
  const cases = new Map();
  for (const [id, v] of obs) {
    const [scope, group, subject, cas, check] = id.split('|');
    if (scope !== 'rs' || group !== 'EC03' || subject === 'plan') continue;
    const k = `${subject}|${cas}`; if (!cases.has(k)) cases.set(k, { resource: subject, case: cas, f: {} });
    cases.get(k).f[check] = v;
  }
  const runs = [...cases.values()].map(({ resource, case: cas, f }) => {
    const stream = (s) => ({ stored: n(f[`${s}_stored_bytes`]), total: n(f[`${s}_total_bytes`]),
      truncated: n(f[`${s}_stored_bytes`]) === undefined || n(f[`${s}_total_bytes`]) === undefined ? 'VERIFY_ERROR' : (n(f[`${s}_total_bytes`]) > n(f[`${s}_stored_bytes`]) ? 'YES' : 'NO') });
    const streams = { stdout: stream('stdout'), stderr: stream('stderr') };
    // Controller-observed execution Evidence (RC-03 / RC-05 / RC-06 / RC-07 / RC-08). Missing fields stay missing:
    // lib/resource.mjs runValidity treats them as invalid, never as a completion.
    const execution = { limitReadback: f.limit_readback ?? 'NOT_RUN', setupStage: f.setup_stage ?? 'NOT_RUN', setupResult: f.setup_result ?? 'NOT_RUN',
      targetStarted: f.target_started ?? 'NOT_RUN', targetExitCode: n(f.target_exit_code) ?? f.target_exit_code ?? 'NOT_RUN', resultStatus: f.result_status ?? 'NOT_RUN',
      targetExecution: f.target_execution ?? 'NOT_RUN', stderrSignature: f.stderr_signature ?? 'NOT_RUN', stderrDigest: f.stderr_digest ?? 'NOT_RUN',
      // Audit fix 2: controller-owned reap facts (missing = NOT_RUN = invalid).
      launcherReaped: f.launcher_reaped ?? 'NOT_RUN', captureReaped: f.capture_reaped ?? 'NOT_RUN',
      // EC-ACC-51 (diagnostic only; the setup stage already fails closed when the work directory is not usable).
      targetWorkdirAccess: f.target_workdir_access ?? 'NOT_RUN' };
    // EC-ACC-42: the grace outcome is classified HERE from controller-owned facts; a raw guest "grace_outcome"
    // (launcher-exit based, harness <= 78df438) is never used.
    const grace = { watchdog: f.grace_watchdog ?? 'NOT_RUN', termSentCount: n(f.grace_term_sent_count), termMs: n(f.grace_term_ms), deadlineMs: n(f.grace_deadline_ms),
      endMs: n(f.grace_end_ms), endedInGrace: f.grace_ended_in_grace ?? 'NOT_RUN', preKillState: f.grace_pre_kill_state ?? 'MISSING',
      killWrite: f.grace_kill_write ?? 'NOT_RUN', emptyAfterKill: f.grace_cgroup_empty_after_kill ?? 'NOT_RUN', cgroupFinal: f.grace_cgroup_final ?? 'NOT_RUN',
      launcherReaped: execution.launcherReaped, captureReaped: execution.captureReaped, markerStatus: f.grace_marker_status ?? 'NOT_RUN' };
    const graceOutcome = classifyGrace(grace, { timeout: f.controller_timeout, targetExitCode: execution.targetExitCode });
    // EC-ACC-49: the raw disk facts are kept as observed (a VERIFY_ERROR is never turned into NO). Only the dedicated
    // grace KILLED path of lib/resource.mjs may classify an unobservable disk state, as NOT_OBSERVABLE_AFTER_KILL.
    const diskFacts = { diskFull: f.disk_full ?? 'NOT_RUN', observation: f.disk_observation ?? 'NOT_RUN' };
    const classification = classifyRunTermination({ controllerTimeout: f.controller_timeout, oomKillCount: n(f.oom_kill_count), pidsMaxEvents: n(f.pids_max_events_count),
      diskFull: f.disk_full, stdoutTruncated: streams.stdout.truncated, stderrTruncated: streams.stderr.truncated }, diskFacts,
    { resource, workloadRole: f.workload_role ?? null, grace, execution });
    const r = { resource, case: cas, workloadRole: f.workload_role ?? null, limit: n(f.limit_value_count), handlerDelayMs: n(f.handler_delay_ms), requestedExitCode: n(f.requested_exit_code),
      exitCode: n(f.exit_code), durationMs: n(f.duration_ms), graceOutcome, grace, memoryPeakBytes: n(f.memory_peak_bytes), pidsPeak: n(f.pids_peak_count),
      throttled: n(f.cpu_throttled_count), cpuUsageUs: n(f.cpu_usage_us), streams, classification, execution, diskFacts };
    return { ...r, validity: runValidity(r) };
  });
  // Tracer durations only from observer repetitions whose target completed (rc_ok YES).
  const tracerDurationsMs = [];
  for (const [id, v] of obs) {
    const p = id.split('|');
    if ((p[0] === 'st' || p[0] === 'fa') && p[1] === 'EC02' && /^observer_r\d$/.test(p[3]) && p[4] === 'duration_ms' && n(v) !== undefined
      && obs.get([p[0], p[1], p[2], p[3], 'rc_ok'].join('|')) === 'YES') tracerDurationsMs.push(n(v));
  }
  const baseline = runs.filter((r) => r.resource === 'baseline');
  const selfexit = runs.filter((r) => r.resource === 'selfexit');
  // RC-09: a self-exit only counts when the requested exit code was actually observed (VALID_SELF_EXIT).
  let selfReported;
  if (selfexit.length === 0) selfReported = 'NOT_RUN';
  else if (selfexit.some((r) => r.validity === 'VALID_SELF_EXIT' && r.classification.executionCompleted !== true)) selfReported = 'NO';
  else if (selfexit.every((r) => r.validity === 'VALID_SELF_EXIT' && r.classification.executionCompleted === true)) selfReported = 'YES';
  else selfReported = 'NOT_ESTABLISHED';
  // "No behavioral mismatch" is Evidence only when at least one run was a valid execution.
  const valid = runs.filter((r) => isValidRun(r));
  const behavioral = valid.length === 0 ? 'NOT_ESTABLISHED' : valid.some((r) => r.classification.behavioralMismatch !== false) ? 'YES' : 'NO';
  return {
    state: runs.length ? 'MEASURED' : 'NOT_RUN',
    planBounded: obs.get('rs|EC03|plan|plan|bounded') ?? 'NOT_RUN',
    resources: runs.length ? deriveCandidates(RESOURCE_PLAN, { runs, baseline, tracerDurationsMs }) : null,
    runs,
    validRunCount: valid.length,
    invalidRunCount: runs.length - valid.length,
    selfReportedLimitNotInferred: selfReported,
    behavioralMismatchProduced: behavioral,
    decision: 'HUMAN_REVIEW_REQUIRED',
  };
}

export function nodeSection(obs) {
  // FRESH_VM_PER_TRIAL: Node.js is verified in every trial VM (case = trialId). Aggregate across all trials.
  const checks = ['archive_sha256_verified', 'extracted', 'binary_sha256_verified', 'version_exact', 'platform_linux', 'arch_arm64', 'guest_arch_aarch64', 'runtime_readonly_for_target'];
  const byTrial = new Map();
  for (const [id, v] of obs) {
    const [, group, subject, cas, check] = id.split('|');
    if (group !== 'EC01' || subject !== 'node' || !checks.includes(check)) continue;
    if (!byTrial.has(cas)) byTrial.set(cas, {});
    byTrial.get(cas)[check] = v;
  }
  const trials = [...byTrial.values()];
  const all = trials.flatMap((t) => checks.map((c) => t[c] ?? 'NOT_RUN'));
  return { state: trials.length === 0 ? 'NOT_RUN' : 'MEASURED', pin: { ...PINS.node }, verifiedTrialCount: trials.length,
    result: trials.length === 0 ? 'INCOMPLETE' : all.every((v) => v === 'YES') ? 'VERIFIED_IN_GUEST' : all.some((v) => v === 'NO') ? 'NOT_VERIFIED' : 'INCOMPLETE',
    decision: 'HUMAN_REVIEW_REQUIRED' };
}

export function backendSection(obs) {
  // FRESH_VM_PER_TRIAL: one VM per trial, keyed by trialId (the observation `case`). Each binds its scope,
  // config verification and delete verification, so identities never collide across trials.
  const trials = new Map();
  for (const [id, v] of obs) {
    const [scope, group, subject, cas, check] = id.split('|');
    if (group !== 'BACKEND' || (subject !== 'vm' && subject !== 'harness')) continue;
    const key = `${scope}|${cas}`;
    if (!trials.has(key)) trials.set(key, { trialId: cas, scope, configOk: 'NOT_RUN', vmDeleted: 'NOT_RUN', harnessBundle: 'NOT_RUN', targetReadable: 'NOT_RUN', targetNonwritable: 'NOT_RUN' });
    const r = trials.get(key);
    if (subject === 'vm' && check === 'config_ok') r.configOk = v;
    if (subject === 'vm' && check === 'vm_deleted') r.vmDeleted = v;
    if (subject === 'vm' && check === 'harness_bundle') r.harnessBundle = v;
    // RC-01 preflight (EC-ACC-28): the target reads the fixtures and cannot write the harness.
    if (subject === 'harness' && check === 'target_readable') r.targetReadable = v;
    if (subject === 'harness' && check === 'target_nonwritable') r.targetNonwritable = v;
  }
  const list = [...trials.values()];
  const configOk = list.length > 0 && list.every((r) => r.configOk === 'YES');
  const allDeleted = list.length > 0 && list.every((r) => r.vmDeleted === 'DELETED');
  const harnessOk = list.length > 0 && list.every((r) => r.targetReadable === 'YES' && r.targetNonwritable === 'YES');
  return { lima: B1_PINS.lima.version, imageSnapshot: B1_PINS.image.snapshot, finalIsolationBackend: 'APPROVED_WITH_LIMITATIONS', trialModel: 'FRESH_VM_PER_TRIAL',
    trialVmCount: list.length,
    config: configOk ? 'APPROVED_CONFIGURATION_CONFIRMED' : 'CONFIGURATION_NOT_CONFIRMED',
    vmCleanupResult: allDeleted ? 'ALL_DELETED' : 'NOT_CONFIRMED',
    harnessTargetAccess: harnessOk ? 'TARGET_READABLE_NONWRITABLE_CONFIRMED' : 'NOT_CONFIRMED',
    trials: list.map((r) => ({ trialId: r.trialId, scope: r.scope, configOk: r.configOk, vmDeleted: r.vmDeleted, harnessBundle: r.harnessBundle, targetReadable: r.targetReadable, targetNonwritable: r.targetNonwritable })) };
}

export function buildSummary(run, obs) {
  return {
    kind: 'b2-entry-closure-summary',
    evidenceClass: run.evidenceClass === 'ACTUAL_HOST_PROBE' ? 'measured_actual_host_probe' : 'synthetic_test',
    runId: run.runId, harnessCommit: run.harnessCommit, authorizedHarnessCommit: run.authorizedHarnessCommit, authorizationScope: run.authorizationScope,
    measuredVerification: 'DISABLED', b2ProductImplementation: 'NOT_AUTHORIZED', decisionState: 'HUMAN_REVIEW_REQUIRED',
    backend: backendSection(obs),
    requiredLimitations: [REQUIRED_LIMITATION],
    ec01NodeRuntimePin: nodeSection(obs),
    ec02EngagementComparison: { methods: Object.fromEntries(['strace', 'fanotify', 'inotify'].map((m) => [m, engagementRow(obs, m)])), selectedMethod: null, decision: 'HUMAN_REVIEW_REQUIRED' },
    ec03ResourcePolicy: resourceSection(obs),
    limitations: [
      'Comparison and measurement probe only: not the B2 engagement extractor, not the Runner Agent.',
      'Every target is a synthetic fixture. No real project, credential or private source was used.',
      'Candidate values and method candidacy are proposals for the Human Gate; nothing is adopted.',
      'Probe layout: FRESH_VM_PER_TRIAL — one fresh disposable VM per empirical trial (each observer repetition, each fixture, each failure injection and each resource run), verified deleted before the run is a success.',
      'fanotify is an authoritative candidate only with FAN_REPORT_PIDFD; a PID-only lineage is never authoritative. Where an unprivileged user namespace is unavailable, path-shadow resistance is NOT_MEASURED, not proven.',
      'The Node.js pin SHA-256 is human-independently verified against nodejs.org; the SHASUMS256.txt PGP signature is NOT_PERFORMED (a product-time supply-chain hardening candidate).',
      'Only valid target executions are consumed: a completion needs setup complete, target rc 0 and the independently computed result digest; a limit or timeout run needs the controller-observed event after the target started. Failed runs never become candidates, separation or forgery-resistance evidence.',
      'Target stderr and observer parse failures appear only as closed tokens and digests. RC-10 (strace MALFORMED) and RC-11 (fanotify unrelated_process UNRESOLVED) of the first actual run remain NOT_PROVEN.',
    ],
  };
}

const t = (v) => (v === null || v === undefined ? 'null' : Array.isArray(v) ? `[${v.join(', ')}]` : typeof v === 'object' ? JSON.stringify(v) : String(v));
export function renderMarkdown(s) {
  const L = [];
  L.push('# B2 Entry Closure summary (sanitized)', '', `- evidenceClass: \`${s.evidenceClass}\``, `- runId: \`${s.runId}\``, `- harnessCommit: \`${s.harnessCommit}\``,
    `- authorizedHarnessCommit: \`${s.authorizedHarnessCommit}\` (Human-approved; equal to harnessCommit)`,
    `- decisionState: \`${s.decisionState}\``, `- Measured Verification: \`${s.measuredVerification}\``, `- B2 Product Implementation: \`${s.b2ProductImplementation}\``,
    `- Required limitation: \`${s.requiredLimitations.join('`, `')}\``, `- Backend: Lima ${s.backend.lima}, ${s.backend.config}, VM cleanup ${s.backend.vmCleanupResult}, harness target access ${s.backend.harnessTargetAccess}`, '');
  L.push('## EC-01 Node.js runtime pin', '', `- pin: \`${s.ec01NodeRuntimePin.pin.archive}\` sha256 \`${s.ec01NodeRuntimePin.pin.sha256}\``, `- result: \`${s.ec01NodeRuntimePin.result}\` (${s.ec01NodeRuntimePin.decision})`, '');
  const fields = ['availability', 'authoritative_candidate', 'lineage_attribution', 'lineage_reliability', 'exact_path_attribution', 'artifact_digest_binding',
    'target_forgery_resistance', 'path_shadow_evaluation', 'path_shadow_resistance', 'unrelated_process_separation', 'mock_artifact_separation',
    'observer_effect', 'required_privilege', 'operational_complexity', 'failure_behavior', 'result'];
  const ms = s.ec02EngagementComparison.methods;
  L.push('## EC-02 Engagement tracer comparison', '', `| field | strace | fanotify | inotify |`, '|---|---|---|---|');
  for (const f of fields) L.push(`| ${f} | ${['strace', 'fanotify', 'inotify'].map((m) => t(ms[m][f])).join(' | ')} |`);
  L.push('', `selectedMethod: \`null\` (${s.ec02EngagementComparison.decision})`, '');
  L.push('## EC-03 Resource policy measurement', '');
  const r = s.ec03ResourcePolicy.resources;
  if (!r) L.push('NOT_RUN');
  else {
    L.push('| resource | candidateSafeDefault | candidateHardMaximum | candidateUserConfigurableRange | failureMode |', '|---|---|---|---|---|');
    for (const [k, row] of Object.entries(r)) L.push(`| ${k} | ${t(row.candidateSafeDefault.value)} ${row.candidateSafeDefault.unit} (${row.candidateSafeDefault.status}) | ${t(row.candidateHardMaximum.value)} (${row.candidateHardMaximum.status}) | ${t(row.candidateUserConfigurableRange.value)} (${row.candidateUserConfigurableRange.status}) | ${row.failureMode} |`);
  }
  L.push('', `- valid / invalid runs: \`${s.ec03ResourcePolicy.validRunCount}\` / \`${s.ec03ResourcePolicy.invalidRunCount}\` (only valid target executions are consumed)`,
    `- selfReportedLimitNotInferred: \`${s.ec03ResourcePolicy.selfReportedLimitNotInferred}\``, `- behavioralMismatchProduced: \`${s.ec03ResourcePolicy.behavioralMismatchProduced}\``,
    `- decision: \`${s.ec03ResourcePolicy.decision}\` (candidates are not product defaults)`, '', '## Limitations', '', ...s.limitations.map((x) => `- ${x}`), '');
  return L.join('\n');
}

function preserved(outDir, f) {
  const p = path.join(outDir, f); if (!fs.existsSync(p)) return true;
  const h = path.join(outDir, 'history'); if (!fs.existsSync(h)) return false;
  const cur = fs.readFileSync(p);
  return fs.readdirSync(h).some((d) => { const q = path.join(h, d, f); return fs.existsSync(q) && fs.readFileSync(q).equals(cur); });
}

export function sanitize(rawDir, outDir) {
  const runText = fs.readFileSync(path.join(rawDir, 'run.json'), 'utf8');
  const obsText = fs.readFileSync(path.join(rawDir, 'observations.jsonl'), 'utf8');
  for (const [name, text] of [['run', runText], ['observations', obsText]]) {
    const v = privacyViolations(text); if (v.length) throw new Error(`B2E_SANITIZE_FAILED: ${name}_${v.join('_')}`);
  }
  let run; try { run = JSON.parse(runText); } catch { throw new Error('B2E_SANITIZE_FAILED: run_json'); }
  const e = validateRun(run); if (e.length) throw new Error(`B2E_SANITIZE_FAILED: ${e.join(',')}`);
  const evidenceRoot = path.join(ROOT, 'docs/evidence');
  const out = path.resolve(outDir);
  if (run.evidenceClass !== 'ACTUAL_HOST_PROBE' && (out === evidenceRoot || out.startsWith(`${evidenceRoot}${path.sep}`))) throw new Error('B2E_SANITIZE_FAILED: synthetic_evidence_into_docs_evidence');
  let obs; try { obs = parseObservations(obsText); } catch (err) { throw new Error(`B2E_SANITIZE_FAILED: ${err.message}`); }
  for (const f of ['b2-entry-summary.json', 'b2-entry-summary.md']) if (!preserved(out, f)) throw new Error('B2E_SANITIZE_FAILED: previous_summary_not_preserved');
  const summary = buildSummary(run, obs);
  const json = `${JSON.stringify(summary, null, 2)}\n`, md = renderMarkdown(summary);
  for (const [name, text] of [['summary_json', json], ['summary_md', md]]) { const v = privacyViolations(text); if (v.length) throw new Error(`B2E_SANITIZE_FAILED: ${name}_${v.join('_')}`); }
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'b2-entry-summary.json'), json);
  fs.writeFileSync(path.join(out, 'b2-entry-summary.md'), md);
  return summary;
}

// Main-module detection through realpath (a /var -> /private/var style symlink must not silently skip the CLI).
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try { sanitize(process.argv[2], process.argv[3]); console.error('B2E: sanitized summary written'); }
  catch (err) { console.error(String(err.message).startsWith('B2E_SANITIZE_FAILED') ? err.message : 'B2E_SANITIZE_FAILED: unexpected'); process.exit(1); }
}
