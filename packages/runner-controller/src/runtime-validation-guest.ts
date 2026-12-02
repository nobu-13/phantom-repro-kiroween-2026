// Stage 2B WP4 (HD-0001): the Controller side of the guest Runner Agent for RUNTIME_VALIDATION_1VM. Pure: no file,
// process, clock or transport. It mirrors guest-agent/protocol.ts (which src never imports; the tests check that both
// sides agree byte for byte) and derives every value from the approved sources only:
//   limits    STAGE_2B_APPROVED_LIMITS (the per-trial part), the same values the Agent applies and reads back
//   workload  RUNTIME_VALIDATION_WORKLOAD (WP3 contract): identity, SHA-256, size, guest path
//   outcome   classifyWorkloadOutcome (WP3), only after every control was verified before AND after the run
// The response is untrusted input: every field is checked, sizes are bounded, and the control statuses are recomputed
// here from the observed read-back values (the Agent's own statuses are ignored). Measured usage is reported apart
// from the configured limits and never used as a limit. An assessment is a pre-acceptance fact set (WP7 decides
// acceptance); one made from a TEST_DOUBLE guest is never production evidence.
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { createHash } from 'node:crypto';
import { STAGE_2B_APPROVED_LIMITS } from './runtime-validation-authorization.ts';
import { RUNTIME_VALIDATION_WORKLOAD, classifyWorkloadOutcome, type WorkloadOutcome } from './runtime-validation-workload.ts';

export const RV_AGENT_REQUEST_FORMAT = 'phantom-repro/guest-agent-rv-request/v1' as const;
export const RV_AGENT_RESPONSE_FORMAT = 'phantom-repro/guest-agent-rv-response/v1' as const;
export const RV_AGENT_OPERATION = 'RUNTIME_VALIDATION_1VM' as const;
export const MAX_RV_AGENT_RESPONSE_BYTES = 512 * 1024;
const GUEST_NODE = '/opt/phantom/node/bin/node';
const TRIAL_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const CPU_PERIOD_US = 100_000;

export const RV_GUEST_WORKLOAD = Object.freeze({
  id: RUNTIME_VALIDATION_WORKLOAD.id, sha256: RUNTIME_VALIDATION_WORKLOAD.sha256, size: RUNTIME_VALIDATION_WORKLOAD.size, guestPath: '/phantom/rv/workload-v1.mjs',
});
const { maxVms: _v, maxTrials: _t, runBudgetMs: _b, ...TRIAL } = STAGE_2B_APPROVED_LIMITS;
export const RV_GUEST_TRIAL_LIMITS = Object.freeze({ ...TRIAL });
export const RV_GUEST_INVOCATION = Object.freeze({ argv: Object.freeze([GUEST_NODE, RV_GUEST_WORKLOAD.guestPath]), env: Object.freeze({}) });

const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

export function buildRuntimeValidationAgentRequest(trialId: string): { readonly ok: true; readonly bytes: Uint8Array; readonly digest: string } | { readonly ok: false; readonly rule: string } {
  if (typeof trialId !== 'string' || !TRIAL_ID.test(trialId)) return { ok: false, rule: 'trial_id_invalid' };
  const canonical = canonicalJson({ format: RV_AGENT_REQUEST_FORMAT, operation: RV_AGENT_OPERATION, trialId, workload: { ...RV_GUEST_WORKLOAD }, limits: { ...RV_GUEST_TRIAL_LIMITS }, network: 'deny' });
  if (canonical === undefined) return { ok: false, rule: 'request_not_canonical' };
  return Object.freeze({ ok: true as const, bytes: new TextEncoder().encode(`${canonical}\n`), digest: `sha256:${sha256Hex(canonical)}` });
}

// The controls and their exact expected read-back values (the same plan as the Agent's rvControlPlan).
export const RV_GUEST_CONTROL_NAMES = Object.freeze(['cgroup.cpu.max', 'cgroup.memory.max', 'cgroup.memory.swap.max', 'cgroup.memory.oom.group', 'cgroup.pids.max', 'cgroup.controllers',
  'tmpfs.type', 'tmpfs.bytes', 'netns.links', 'netns.lo', 'netns.routes', 'nft.ruleset', 'nft.egress.packets', 'run.wallMs', 'run.graceMs', 'run.stdoutBytes', 'run.stderrBytes'] as const);
export type RvGuestControlName = (typeof RV_GUEST_CONTROL_NAMES)[number];
export function runtimeValidationControlPlan(): readonly { readonly name: RvGuestControlName; readonly expected: string }[] {
  const l = RV_GUEST_TRIAL_LIMITS;
  const v: Record<RvGuestControlName, string> = {
    'cgroup.cpu.max': `${(l.cpuPercent * CPU_PERIOD_US) / 100} ${CPU_PERIOD_US}`, 'cgroup.memory.max': String(l.memoryMiB * 1024 * 1024), 'cgroup.memory.swap.max': '0', 'cgroup.memory.oom.group': '1',
    'cgroup.pids.max': String(l.pids), 'cgroup.controllers': 'cpu memory pids', 'tmpfs.type': '01021994', 'tmpfs.bytes': String(l.diskMiB * 1024 * 1024),
    'netns.links': 'lo', 'netns.lo': 'UP', 'netns.routes': '', 'nft.ruleset': 'phantom-egress-drop', 'nft.egress.packets': '0',
    'run.wallMs': String(l.trialWallMs), 'run.graceMs': String(l.graceMs), 'run.stdoutBytes': String(l.stdoutBytes), 'run.stderrBytes': String(l.stderrBytes),
  };
  return Object.freeze(RV_GUEST_CONTROL_NAMES.map((name) => Object.freeze({ name, expected: v[name] })));
}

export type ControlStatus = 'VERIFIED' | 'MISMATCH' | 'UNVERIFIABLE';
export interface ControlCheck { readonly name: RvGuestControlName; readonly expected: string; readonly observed: string | null; readonly status: ControlStatus }
// Recomputed here from the observed values only (the guest's statuses are not trusted).
export function checkRuntimeValidationControls(observed: unknown): { readonly verified: boolean; readonly controls: readonly ControlCheck[]; readonly rules: readonly string[] } {
  const rules: string[] = [];
  const o = isPlainDataRecord(observed) ? observed : undefined;
  if (o === undefined) rules.push('control_readback_absent');
  for (const k of Object.keys(o ?? {})) if (!(RV_GUEST_CONTROL_NAMES as readonly string[]).includes(k)) rules.push('control_readback_unexpected');
  const controls = runtimeValidationControlPlan().map((c) => {
    const v = o?.[c.name];
    const obs = typeof v === 'string' ? v : null;
    const status: ControlStatus = obs === null ? 'UNVERIFIABLE' : obs === c.expected ? 'VERIFIED' : 'MISMATCH';
    if (status !== 'VERIFIED') rules.push(`control_${status === 'MISMATCH' ? 'mismatch' : 'unverifiable'}:${c.name}`);
    return Object.freeze({ name: c.name, expected: c.expected, observed: obs, status });
  });
  return Object.freeze({ verified: rules.length === 0, controls: Object.freeze(controls), rules: Object.freeze([...new Set(rules)]) });
}

export interface RvMeasuredUsage { readonly memoryPeakBytes: number | null; readonly pidsPeak: number | null; readonly cpuUsageUsec: number | null; readonly egressPackets: number | null; readonly oomKills: number | null; readonly pidsMaxEvents: number | null }
export interface RvGuestResponse {
  readonly trialId: string; readonly requestDigest: string; readonly runtimeVerified: boolean; readonly workloadVerified: boolean;
  readonly controlsBeforeRun: Readonly<Record<string, string>>; readonly controlsAfterRun: Readonly<Record<string, string>>;
  readonly started: boolean; readonly exit: { readonly kind: 'exited'; readonly code: number } | { readonly kind: 'signaled'; readonly signal: string } | { readonly kind: 'not_observed' };
  readonly stdout: { readonly bytes: Uint8Array; readonly observedBytes: number; readonly truncated: boolean };
  readonly stderr: { readonly bytes: Uint8Array; readonly observedBytes: number; readonly truncated: boolean };
  readonly events: { readonly timedOut: boolean; readonly cancelled: boolean; readonly outputLimitHit: boolean };
  readonly measured: RvMeasuredUsage; readonly unitRemoved: boolean;
}
export type RvGuestResponseParse = { readonly ok: true; readonly response: RvGuestResponse } | { readonly ok: false; readonly rules: readonly string[] };

const keysAre = (v: unknown, k: string) => isPlainDataRecord(v) && Object.keys(v).sort().join(',') === k;
const nat = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
function stream(v: unknown, limit: number): RvGuestResponse['stdout'] | undefined {
  if (!keysAre(v, 'base64,observedBytes,truncated')) return undefined;
  const s = v as Record<string, unknown>;
  if (typeof s.base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(s.base64) || !nat(s.observedBytes) || typeof s.truncated !== 'boolean') return undefined;
  const bytes = new Uint8Array(Buffer.from(s.base64, 'base64'));
  const observed = s.observedBytes as number;
  if (bytes.length > limit || observed < bytes.length || s.truncated !== observed > limit || Buffer.from(bytes).toString('base64') !== s.base64) return undefined;
  return Object.freeze({ bytes, observedBytes: observed, truncated: s.truncated });
}
// WP4-P1 (independent review): one read-back report of the guest, validated strictly before anything is used.
// Shape: { verified, controls, rules } with controls = exactly one entry per planned control, in plan order, each
// { name, expected, observed, status } where expected is the plan value and observed is a bounded string or null.
// Duplicate, missing, unexpected or malformed entries are refused (never merged or overwritten). The guest's status,
// verified flag and rules are never used as results: they must agree with the statuses recomputed here from the
// validated observations, otherwise the response is contradictory and refused.
const CONTROL_STATUSES = ['VERIFIED', 'MISMATCH', 'UNVERIFIABLE'];
const MAX_OBSERVED_CHARS = 4096;
export function parseRuntimeValidationControlReport(report: unknown): { readonly ok: true; readonly observed: Readonly<Record<string, string>> } | { readonly ok: false; readonly rule: string } {
  const bad = (rule: string) => Object.freeze({ ok: false as const, rule });
  if (!keysAre(report, 'controls,rules,verified')) return bad('control_report_schema_invalid');
  const r = report as Record<string, unknown>;
  if (typeof r.verified !== 'boolean' || !Array.isArray(r.rules) || r.rules.length > 64 || !r.rules.every((x) => typeof x === 'string' && x.length <= 256)) return bad('control_report_schema_invalid');
  if (!Array.isArray(r.controls)) return bad('control_report_schema_invalid');
  const plan = runtimeValidationControlPlan();
  const entries = r.controls as unknown[];
  const seen = new Set<string>();
  for (const e of entries) {
    if (!keysAre(e, 'expected,name,observed,status')) return bad('control_entry_malformed');
    const x = e as Record<string, unknown>;
    if (typeof x.name !== 'string' || typeof x.expected !== 'string' || typeof x.status !== 'string' || !CONTROL_STATUSES.includes(x.status)) return bad('control_entry_malformed');
    if (x.observed !== null && (typeof x.observed !== 'string' || x.observed.length > MAX_OBSERVED_CHARS)) return bad('control_entry_malformed');
    if (seen.has(x.name)) return bad('control_entry_duplicated');
    seen.add(x.name);
    if (!plan.some((c) => c.name === x.name)) return bad('control_entry_unexpected');
  }
  for (const c of plan) if (!seen.has(c.name)) return bad('control_entry_missing');
  if (entries.length !== plan.length) return bad('control_entry_count_invalid');
  const observed: Record<string, string> = {};
  for (const [i, c] of plan.entries()) {
    const x = entries[i] as Record<string, unknown>;
    if (x.name !== c.name) return bad('control_entry_order_invalid');
    if (x.expected !== c.expected) return bad('control_entry_expected_not_plan');
    if (typeof x.observed === 'string') observed[c.name] = x.observed;
  }
  // Recompute from the validated observations; a guest claim that differs is a contradiction.
  const recomputed = checkRuntimeValidationControls(observed);
  for (const [i, c] of recomputed.controls.entries()) if ((entries[i] as Record<string, unknown>).status !== c.status) return bad('control_status_contradicts_observation');
  if (r.verified !== recomputed.verified) return bad('control_verified_contradicts_observation');
  return Object.freeze({ ok: true as const, observed: Object.freeze(observed) });
}

// Strict parse of the Agent's cleanup-unit response for exactly this request.
export function parseRuntimeValidationAgentResponse(text: unknown, expected: { readonly trialId: string; readonly requestDigest: string }): RvGuestResponseParse {
  const bad = (rule: string): RvGuestResponseParse => Object.freeze({ ok: false as const, rules: Object.freeze([rule]) });
  if (typeof text !== 'string' || text.length === 0 || Buffer.byteLength(text, 'utf8') > MAX_RV_AGENT_RESPONSE_BYTES || !text.endsWith('\n') || text.indexOf('\n') !== text.length - 1) return bad('response_framing_invalid');
  let v: unknown;
  try { v = JSON.parse(text); } catch { return bad('response_not_json'); }
  if (!keysAre(v, 'cleanup,controls,events,exit,format,measured,operation,requestDigest,runtimeVerified,started,stderr,stdout,trialId,workloadVerified')) return bad('response_schema_invalid');
  const r = v as Record<string, unknown>;
  if (r.format !== RV_AGENT_RESPONSE_FORMAT || r.operation !== RV_AGENT_OPERATION) return bad('response_format_unsupported');
  if (r.trialId !== expected.trialId || r.requestDigest !== expected.requestDigest) return bad('response_not_for_request');
  if (typeof r.runtimeVerified !== 'boolean' || typeof r.workloadVerified !== 'boolean' || typeof r.started !== 'boolean') return bad('response_schema_invalid');
  const c = r.controls;
  if (!keysAre(c, 'afterRun,beforeRun,configured')) return bad('response_controls_invalid');
  const cc = c as Record<string, unknown>;
  // The configured plan must be exactly the approved plan; the read-backs are taken from the observed values only.
  if (canonicalJson(cc.configured) !== canonicalJson(runtimeValidationControlPlan())) return bad('configured_controls_not_approved_plan');
  const beforeReport = parseRuntimeValidationControlReport(cc.beforeRun);
  if (!beforeReport.ok) return bad(`before_run_${beforeReport.rule}`);
  const afterReport = parseRuntimeValidationControlReport(cc.afterRun);
  if (!afterReport.ok) return bad(`after_run_${afterReport.rule}`);
  const before = beforeReport.observed;
  const after = afterReport.observed;
  const e = r.exit;
  const exit = keysAre(e, 'kind') && (e as Record<string, unknown>).kind === 'not_observed' ? Object.freeze({ kind: 'not_observed' as const })
    : keysAre(e, 'code,kind') && (e as Record<string, unknown>).kind === 'exited' && Number.isSafeInteger((e as Record<string, unknown>).code) ? Object.freeze({ kind: 'exited' as const, code: (e as Record<string, number>).code! })
      : keysAre(e, 'kind,signal') && (e as Record<string, unknown>).kind === 'signaled' && typeof (e as Record<string, unknown>).signal === 'string' && /^SIG[A-Z0-9]{1,10}$/.test((e as Record<string, string>).signal!)
        ? Object.freeze({ kind: 'signaled' as const, signal: (e as Record<string, string>).signal! }) : undefined;
  if (exit === undefined) return bad('response_exit_invalid');
  const stdout = stream(r.stdout, RV_GUEST_TRIAL_LIMITS.stdoutBytes);
  const stderr = stream(r.stderr, RV_GUEST_TRIAL_LIMITS.stderrBytes);
  if (stdout === undefined || stderr === undefined) return bad('response_stream_invalid');
  const ev = r.events;
  if (!keysAre(ev, 'cancelled,outputLimitHit,timedOut') || !Object.values(ev as Record<string, unknown>).every((x) => typeof x === 'boolean')) return bad('response_events_invalid');
  const m = r.measured;
  if (!keysAre(m, 'cpuUsageUsec,egressPackets,memoryPeakBytes,oomKills,pidsMaxEvents,pidsPeak') || !Object.values(m as Record<string, unknown>).every((x) => x === null || nat(x))) return bad('response_measured_invalid');
  const cl = r.cleanup;
  if (!keysAre(cl, 'unitRemoved') || typeof (cl as Record<string, unknown>).unitRemoved !== 'boolean') return bad('response_cleanup_invalid');
  if (!r.started && (exit.kind !== 'not_observed' || stdout.observedBytes !== 0 || stderr.observedBytes !== 0)) return bad('response_not_started_has_output');
  return Object.freeze({ ok: true as const, response: Object.freeze({
    trialId: r.trialId as string, requestDigest: r.requestDigest as string, runtimeVerified: r.runtimeVerified, workloadVerified: r.workloadVerified,
    controlsBeforeRun: before, controlsAfterRun: after, started: r.started, exit, stdout, stderr, events: Object.freeze({ ...(ev as RvGuestResponse['events']) }),
    measured: Object.freeze({ ...(m as RvMeasuredUsage) }), unitRemoved: (cl as Record<string, boolean>).unitRemoved!,
  }) });
}

// --- guest authority ---------------------------------------------------------------------------------------------------
// The object that delivers Agent responses. TEST_DOUBLE guests are registered by src/testing/ only; nothing in src
// approves a production guest (the production entry and its approval are WP6 and need their own review).
export type RvGuestAuthority = 'TEST_DOUBLE';
const TEST_GUESTS = new WeakSet<object>();
export function recordTestRuntimeValidationGuest(guest: object): void {
  TEST_GUESTS.add(guest);
}
export function runtimeValidationGuestAuthorityOf(guest: unknown): RvGuestAuthority | undefined {
  return typeof guest === 'object' && guest !== null && TEST_GUESTS.has(guest) ? 'TEST_DOUBLE' : undefined;
}

export interface RuntimeValidationTrialAssessment {
  readonly status: 'CONTROLS_AND_WORKLOAD_VERIFIED' | 'NOT_VERIFIED';
  readonly productionEvidence: false;
  readonly guestAuthority: RvGuestAuthority | 'NONE';
  readonly configured: typeof RV_GUEST_TRIAL_LIMITS;
  readonly controlsBeforeRun: ReturnType<typeof checkRuntimeValidationControls>;
  readonly controlsAfterRun: ReturnType<typeof checkRuntimeValidationControls>;
  readonly workloadOutcome: WorkloadOutcome | 'NOT_RUN' | 'CANCELLED';
  readonly measured: RvMeasuredUsage | null;
  readonly rules: readonly string[];
}

// Fail closed: CONTROLS_AND_WORKLOAD_VERIFIED needs a parsed response, the runtime and the workload verified, every
// control VERIFIED before and after the run, the WP3 outcome SUCCESS and the unit removed. productionEvidence is false
// in this scope for every guest (no production guest authority exists).
export function assessRuntimeValidationTrial(guest: unknown, parsed: RvGuestResponseParse): RuntimeValidationTrialAssessment {
  const authority = runtimeValidationGuestAuthorityOf(guest) ?? 'NONE';
  const none = checkRuntimeValidationControls(undefined);
  if (!parsed.ok) return Object.freeze({ status: 'NOT_VERIFIED' as const, productionEvidence: false as const, guestAuthority: authority, configured: RV_GUEST_TRIAL_LIMITS,
    controlsBeforeRun: none, controlsAfterRun: none, workloadOutcome: 'NOT_RUN' as const, measured: null, rules: Object.freeze([...parsed.rules]) });
  const r = parsed.response;
  const rules: string[] = [];
  if (authority === 'NONE') rules.push('guest_not_authorized');
  if (!r.runtimeVerified) rules.push('runtime_not_verified');
  if (!r.workloadVerified) rules.push('workload_not_verified');
  const before = checkRuntimeValidationControls(r.controlsBeforeRun);
  const after = checkRuntimeValidationControls(r.controlsAfterRun);
  if (!before.verified) rules.push('controls_not_verified_before_run');
  if (!after.verified) rules.push('controls_not_verified_after_run');
  let outcome: RuntimeValidationTrialAssessment['workloadOutcome'];
  if (!r.started) outcome = 'NOT_RUN';
  else if (r.events.cancelled) outcome = 'CANCELLED';
  else {
    const td = new TextDecoder('utf-8', { fatal: false });
    outcome = classifyWorkloadOutcome({
      exitCode: r.exit.kind === 'exited' ? r.exit.code : null, signal: r.exit.kind === 'signaled' ? r.exit.signal : null, timedOut: r.events.timedOut,
      stdout: td.decode(r.stdout.bytes), stderr: td.decode(r.stderr.bytes), stdoutTruncated: r.stdout.truncated || r.events.outputLimitHit, stderrTruncated: r.stderr.truncated,
    }).outcome;
  }
  if (outcome !== 'SUCCESS') rules.push(`workload_outcome_${outcome.toLowerCase()}`);
  if (!r.unitRemoved) rules.push('unit_not_removed');
  return Object.freeze({
    status: rules.length === 0 ? ('CONTROLS_AND_WORKLOAD_VERIFIED' as const) : ('NOT_VERIFIED' as const), productionEvidence: false as const, guestAuthority: authority,
    configured: RV_GUEST_TRIAL_LIMITS, controlsBeforeRun: before, controlsAfterRun: after, workloadOutcome: outcome, measured: r.measured, rules: Object.freeze(rules),
  });
}
