// G-12 (H-14): the protocol between the Runner Controller and the guest Runner Agent for one trial, as closed data.
//   request   what the Agent must do: the bundle to install and verify, the scenario file, the fixed invocation, the
//             limits, network deny. Written by the Controller, staged, passed to the Agent as a file path.
//   response  what the Agent reports: one strict JSON document on the `shell` stdout. Untrusted input: every field is
//             checked, sizes are bounded, and stdout / stderr of the target are base64 with byte counts.
//   lifecycle the termination classification of design.md §9.4 (priority NETWORK_POLICY_DENIED > RESOURCE_LIMIT >
//             TIMEOUT > CANCELLED > RUNNER_FAILURE) and the cleanup decision.
//   engagement the strace observer facts (H-13): availability, start, clean exit and the bounded raw trace. The trace is
//             only handed to candidate-engagement.ts; it never reaches a shareable artifact as text.
// This module is pure. The guest-side Agent program is source only in Stage 2A (packages/runner-controller/guest-agent/,
// AGENT_EXECUTION_ENABLED = false); it can only be checked by running it (Stage 2B). Nothing here starts the Agent.
import { createHash } from 'node:crypto';
import { canonicalJson, canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import { parseJsonDocument, type CapturedTrialOutput } from './candidate-extractors.ts';
import { GUEST_SCENARIO_PATH, validateInvocation, type Invocation } from './candidate-invocation.ts';
import { MEASURED_TRIAL_WALL_ENFORCEMENT_MAX_MS } from './policy.ts';
import { checkResourceInvariant } from './resource-invariant.ts';
import type { RuntimeBundle } from './candidate-runtime-bundle.ts';
import type { TerminationCause } from './reasons.ts';

export const AGENT_REQUEST_FORMAT = 'phantom-repro/guest-agent-request/v1' as const;
export const AGENT_RESPONSE_FORMAT = 'phantom-repro/guest-agent-response/v1' as const;
export const AGENT_OPERATION_RESPONSE_FORMAT = 'phantom-repro/guest-agent-operation-response/v1' as const;
// stdout + stderr + trace, each at most 1 MiB raw, base64 (4/3) plus the envelope.
export const MAX_AGENT_RESPONSE_BYTES = 6 * 1024 * 1024;
export const MAX_AGENT_OPERATION_RESPONSE_BYTES = 16 * 1024;
export const MAX_STREAM_LIMIT_BYTES = 1024 * 1024;
export const MAX_TRACE_BYTES = 1024 * 1024;

// Semantics (Stage 2B, H-02; enforced by the guest Agent inside the trial VM, never by the VM boot):
//   trialWallMs  from the target's start to its exit; then SIGTERM to the process group, graceMs, then cgroup.kill
//   memoryMiB    cgroup v2 memory.max of the unit (memory.swap.max 0, memory.oom.group 1); the tmpfs is charged to it
//   diskMiB      size of the unit's single tmpfs (layout T-B): memory.max >= diskMiB + WORKING_MEMORY_MIB
//   pids         cgroup v2 pids.max of the unit
//   cpuPercent   cgroup v2 cpu.max = cpuPercent x 1000 us per 100000 us period (100 = one of the VM's CPUs)
//   stdout/stderrBytes  kept bytes per stream; more output stops the target (RESOURCE_LIMIT, outputLimitHit)
// VM boot, copy-in and Agent preparation are outside trialWallMs; the run budget and the transport timeouts bound them.
export const WORKING_MEMORY_MIB = 96;
export const CPU_PERIOD_US = 100_000;
export const CPU_PERCENT_MIN = 25;
export const CPU_PERCENT_MAX = 100;
// The exact cgroup v2 cpu.max text for a validated cpuPercent (the Agent writes and reads back the same text,
// guest-agent/protocol.ts cpuMaxValue). Anything that is not an integer in [25, 100] has no value: never rounded or clamped.
export function cpuMaxFor(cpuPercent: unknown): string | undefined {
  if (typeof cpuPercent !== 'number' || !Number.isSafeInteger(cpuPercent) || cpuPercent < CPU_PERCENT_MIN || cpuPercent > CPU_PERCENT_MAX) return undefined;
  return `${(cpuPercent * CPU_PERIOD_US) / 100} ${CPU_PERIOD_US}`;
}
export interface TrialLimits {
  readonly trialWallMs: number;
  readonly graceMs: number;
  readonly stdoutBytes: number;
  readonly stderrBytes: number;
  readonly memoryMiB: number;
  readonly pids: number;
  readonly diskMiB: number;
  readonly cpuPercent: number;
}

export interface AgentRequest {
  readonly format: typeof AGENT_REQUEST_FORMAT;
  readonly trialId: string;
  readonly cell: string;
  readonly scenarioId: string;
  readonly trialNumber: number;
  readonly bundleDigest: string;
  readonly bundleEntries: RuntimeBundle['entries'];
  readonly scenario: { readonly guestPath: typeof GUEST_SCENARIO_PATH; readonly sha256: string; readonly size: number };
  readonly invocation: Invocation;
  readonly limits: TrialLimits;
  readonly network: 'deny';
}

const TRIAL_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const SHA = /^[0-9a-f]{64}$/;
const pos = (v: unknown, max: number) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= max;

export function checkTrialLimits(l: unknown): readonly string[] {
  const rules: string[] = [];
  if (!isPlainDataRecord(l) || Object.keys(l).sort().join(',') !== 'cpuPercent,diskMiB,graceMs,memoryMiB,pids,stderrBytes,stdoutBytes,trialWallMs') return ['limits_schema_invalid'];
  // The wall-clock limit cannot exceed what was measured to be enforceable (policy.ts, W-B1).
  if (!pos(l.trialWallMs, MEASURED_TRIAL_WALL_ENFORCEMENT_MAX_MS)) rules.push('limit_trial_wall_out_of_range');
  if (!pos(l.graceMs, 10_000)) rules.push('limit_grace_out_of_range');
  if (!pos(l.stdoutBytes, MAX_STREAM_LIMIT_BYTES) || !pos(l.stderrBytes, MAX_STREAM_LIMIT_BYTES)) rules.push('limit_stream_out_of_range');
  if (!pos(l.memoryMiB, 8192) || !pos(l.diskMiB, 8192) || !pos(l.pids, 4096)) rules.push('limit_resource_out_of_range');
  // The writable state (tmpfs) is charged to memory: memory must exceed disk (resource-invariant.ts, OI-05).
  if (pos(l.memoryMiB, 8192) && pos(l.diskMiB, 8192) && (l.memoryMiB as number) <= (l.diskMiB as number)) rules.push('limit_memory_not_above_disk');
  // Layout T-B (resource-invariant.ts): the one tmpfs plus the working memory must fit in memory.max.
  else if (pos(l.memoryMiB, 8192) && pos(l.diskMiB, 8192) &&
    checkResourceInvariant({ memoryMaxMiB: l.memoryMiB, diskLimitMiB: l.diskMiB, workingMemoryMiB: WORKING_MEMORY_MIB }, 'SINGLE_TMPFS_BIND_MOUNTS').status !== 'CONSISTENT')
    rules.push('limit_memory_below_tmpfs_plus_working_memory');
  // A CPU limit is required (H-02): no unlimited unit. EC-03 range [25, 100] percent of one CPU.
  if (cpuMaxFor(l.cpuPercent) === undefined) rules.push('limit_cpu_out_of_range');
  return Object.freeze(rules);
}

export type AgentRequestResult = { readonly ok: true; readonly request: AgentRequest; readonly bytes: Uint8Array; readonly digest: string } | { readonly ok: false; readonly rules: readonly string[] };

export function buildAgentRequest(input: Omit<AgentRequest, 'format' | 'network' | 'bundleEntries' | 'scenario'> & {
  readonly bundle: RuntimeBundle;
  readonly scenarioBytes: Uint8Array;
}): AgentRequestResult {
  const rules: string[] = [];
  if (!TRIAL_ID.test(input.trialId)) rules.push('trial_id_invalid');
  if (canonicalSha256Digest(input.bundle) !== input.bundleDigest) rules.push('bundle_digest_mismatch');
  if (input.bundle.cell !== input.cell) rules.push('bundle_cell_mismatch');
  if (!Number.isSafeInteger(input.trialNumber) || input.trialNumber < 1) rules.push('trial_number_invalid');
  const files = input.bundle.entries.filter((e) => e.type === 'file').map((e) => e.guestPath);
  rules.push(...validateInvocation(input.invocation, files), ...checkTrialLimits(input.limits));
  if (rules.length > 0) return { ok: false, rules: Object.freeze(rules) };
  const request: AgentRequest = Object.freeze({
    format: AGENT_REQUEST_FORMAT, trialId: input.trialId, cell: input.cell, scenarioId: input.scenarioId, trialNumber: input.trialNumber,
    bundleDigest: input.bundleDigest, bundleEntries: input.bundle.entries,
    scenario: Object.freeze({ guestPath: GUEST_SCENARIO_PATH, sha256: createHash('sha256').update(input.scenarioBytes).digest('hex'), size: input.scenarioBytes.length }),
    invocation: input.invocation, limits: input.limits, network: 'deny',
  });
  const text = canonicalJson(request);
  const digest = canonicalSha256Digest(request);
  if (text === undefined || digest === undefined) return { ok: false, rules: Object.freeze(['request_not_canonical']) };
  return { ok: true, request, bytes: new TextEncoder().encode(`${text}\n`), digest };
}

// --- response ----------------------------------------------------------------------------------------------------

export type AgentExecutionStatus = 'completed' | 'runtime_preflight_failed' | 'interrupted' | 'runner_error';

export interface AgentEngagementFacts {
  readonly method: 'strace';
  readonly available: boolean;
  readonly started: boolean;
  readonly exitClean: boolean;
  readonly trace: { readonly bytes: Uint8Array; readonly observedBytes: number; readonly truncated: boolean };
}

export interface AgentTrialResult {
  readonly output: CapturedTrialOutput;
  readonly engagement: AgentEngagementFacts;
  readonly executionStatus: AgentExecutionStatus;
  readonly terminationCause: TerminationCause | null;
  readonly observedCauses: readonly TerminationCause[];
  readonly recoveryRequired: boolean;
}

export type AgentResponseResult = { readonly ok: true; readonly result: AgentTrialResult } | { readonly ok: false; readonly rules: readonly string[] };

const RESPONSE_KEYS = 'bundleVerified,cleanup,engagement,events,exit,format,networkDenyVerified,requestDigest,runtimeVerified,scenarioVerified,started,stderr,stdout,trialId';
const ENGAGEMENT_KEYS = 'available,exitClean,method,started,trace';
const EVENT_KEYS = 'cancelled,diskFull,egressAttempts,oomKilled,outputLimitHit,pidsLimitHit,timedOut';
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

// exact:  stdout / stderr, collected whole by the Agent: kept = min(observed, limit), truncated iff observed > limit.
// prefix: the trace, read back from the observer file: kept <= min(observed, limit), truncated iff observed > kept.
function stream(v: unknown, limit: number, name: string, rules: string[], mode: 'exact' | 'prefix' = 'exact'): { bytes: Uint8Array; observedBytes: number; truncated: boolean } | undefined {
  if (!isPlainDataRecord(v) || Object.keys(v).sort().join(',') !== 'base64,observedBytes,truncated') { rules.push(`${name}_schema_invalid`); return undefined; }
  const { base64, observedBytes, truncated } = v;
  if (typeof base64 !== 'string' || base64.length % 4 !== 0 || !B64.test(base64)) { rules.push(`${name}_not_base64`); return undefined; }
  if (typeof observedBytes !== 'number' || !Number.isSafeInteger(observedBytes) || observedBytes < 0 || typeof truncated !== 'boolean') { rules.push(`${name}_counts_invalid`); return undefined; }
  const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  // The Agent keeps at most `limit` bytes and counts the rest; anything else is an inconsistent (untrusted) report.
  if (bytes.length > limit) { rules.push(`${name}_exceeds_limit`); return undefined; }
  const consistent = mode === 'exact'
    ? bytes.length === Math.min(observedBytes, limit) && truncated === observedBytes > limit
    : bytes.length <= observedBytes && truncated === observedBytes > bytes.length;
  if (!consistent) { rules.push(`${name}_counts_inconsistent`); return undefined; }
  return { bytes, observedBytes, truncated };
}

export function parseAgentResponse(responseBytes: Uint8Array, request: AgentRequest, requestDigest: string): AgentResponseResult {
  if (responseBytes.length > MAX_AGENT_RESPONSE_BYTES) return { ok: false, rules: ['response_too_large'] };
  const parsed = parseJsonDocument(responseBytes);
  if (!parsed.ok) return { ok: false, rules: [`response_${parsed.rule}`] };
  const r = parsed.value;
  const rules: string[] = [];
  if (Object.keys(r).sort().join(',') !== RESPONSE_KEYS) return { ok: false, rules: ['response_schema_invalid'] };
  if (r.format !== AGENT_RESPONSE_FORMAT) rules.push('response_format_unsupported');
  if (r.trialId !== request.trialId) rules.push('response_trial_mismatch');
  if (r.requestDigest !== requestDigest) rules.push('response_request_digest_mismatch');
  for (const k of ['bundleVerified', 'runtimeVerified', 'scenarioVerified', 'networkDenyVerified', 'started'] as const) if (typeof r[k] !== 'boolean') rules.push(`response_${k}_invalid`);
  const ev = r.events;
  if (!isPlainDataRecord(ev) || Object.keys(ev).sort().join(',') !== EVENT_KEYS) rules.push('response_events_invalid');
  else {
    for (const k of ['cancelled', 'diskFull', 'oomKilled', 'outputLimitHit', 'pidsLimitHit', 'timedOut'] as const) if (typeof ev[k] !== 'boolean') rules.push(`response_event_${k}_invalid`);
    if (typeof ev.egressAttempts !== 'number' || !Number.isSafeInteger(ev.egressAttempts) || ev.egressAttempts < 0) rules.push('response_event_egress_invalid');
  }
  const cl = r.cleanup;
  if (!isPlainDataRecord(cl) || Object.keys(cl).sort().join(',') !== 'unitRemoved' || typeof cl.unitRemoved !== 'boolean') rules.push('response_cleanup_invalid');
  const exitV = r.exit;
  let exit: CapturedTrialOutput['exit'] | undefined;
  if (isPlainDataRecord(exitV) && exitV.kind === 'exited' && Object.keys(exitV).length === 2 && typeof exitV.code === 'number' && Number.isSafeInteger(exitV.code) && exitV.code >= 0 && exitV.code <= 255) exit = { kind: 'exited', code: exitV.code };
  else if (isPlainDataRecord(exitV) && exitV.kind === 'signaled' && Object.keys(exitV).length === 2 && typeof exitV.signal === 'string' && /^SIG[A-Z0-9]{1,16}$/.test(exitV.signal)) exit = { kind: 'signaled', signal: exitV.signal };
  else if (isPlainDataRecord(exitV) && exitV.kind === 'not_observed' && Object.keys(exitV).length === 1) exit = { kind: 'not_observed' };
  else rules.push('response_exit_invalid');
  const stdout = stream(r.stdout, request.limits.stdoutBytes, 'stdout', rules);
  const stderr = stream(r.stderr, request.limits.stderrBytes, 'stderr', rules);
  const engagement = engagementFacts(r.engagement, rules);
  if (rules.length > 0 || exit === undefined || stdout === undefined || stderr === undefined || engagement === undefined || !isPlainDataRecord(ev) || !isPlainDataRecord(cl)) return { ok: false, rules: Object.freeze(rules) };
  if (r.started === false && (exit.kind !== 'not_observed' || stdout.bytes.length > 0 || stderr.bytes.length > 0)) return { ok: false, rules: ['response_output_without_start'] };
  if (r.started === false && engagement.started) return { ok: false, rules: ['response_trace_without_start'] };
  // The Agent stops the target when a stream passes its limit: a truncated stream without the event is inconsistent.
  if ((stdout.truncated || stderr.truncated) && ev.outputLimitHit !== true) return { ok: false, rules: ['response_output_limit_inconsistent'] };
  const output: CapturedTrialOutput = Object.freeze({ exit, stdout: { bytes: stdout.bytes, truncated: stdout.truncated }, stderr: { bytes: stderr.bytes, truncated: stderr.truncated }, observationFile: { kind: 'absent' as const } });
  // Preflight inside the guest: the target is not started unless bundle, scenario, runtime and network deny were verified.
  if (r.bundleVerified !== true || r.scenarioVerified !== true || r.runtimeVerified !== true || r.networkDenyVerified !== true || r.started !== true)
    return { ok: true, result: Object.freeze({ output, engagement, executionStatus: 'runtime_preflight_failed', terminationCause: null, observedCauses: Object.freeze([]), recoveryRequired: cl.unitRemoved !== true }) };
  const causes: TerminationCause[] = [];
  if ((ev.egressAttempts as number) > 0) causes.push('NETWORK_POLICY_DENIED');
  if (ev.oomKilled === true || ev.pidsLimitHit === true || ev.diskFull === true || ev.outputLimitHit === true) causes.push('RESOURCE_LIMIT');
  if (ev.timedOut === true) causes.push('TIMEOUT');
  if (ev.cancelled === true) causes.push('CANCELLED');
  if (exit.kind === 'not_observed') causes.push('RUNNER_FAILURE');
  const terminationCause = causes[0] ?? null;
  const executionStatus: AgentExecutionStatus = terminationCause === null ? 'completed' : terminationCause === 'RUNNER_FAILURE' ? 'runner_error' : 'interrupted';
  return { ok: true, result: Object.freeze({ output, engagement, executionStatus, terminationCause, observedCauses: Object.freeze(causes), recoveryRequired: cl.unitRemoved !== true }) };
}

// The observer facts. An observer that is not available cannot have started; one that did not start has no trace.
function engagementFacts(v: unknown, rules: string[]): AgentEngagementFacts | undefined {
  if (!isPlainDataRecord(v) || Object.keys(v).sort().join(',') !== ENGAGEMENT_KEYS) { rules.push('response_engagement_invalid'); return undefined; }
  if (v.method !== 'strace') { rules.push('response_engagement_method_unsupported'); return undefined; }
  if (typeof v.available !== 'boolean' || typeof v.started !== 'boolean' || typeof v.exitClean !== 'boolean') { rules.push('response_engagement_invalid'); return undefined; }
  const trace = stream(v.trace, MAX_TRACE_BYTES, 'trace', rules, 'prefix');
  if (trace === undefined) return undefined;
  if ((!v.available && (v.started || v.exitClean)) || (!v.started && (v.exitClean || trace.observedBytes > 0))) { rules.push('response_engagement_inconsistent'); return undefined; }
  return Object.freeze({ method: 'strace' as const, available: v.available, started: v.started, exitClean: v.exitClean, trace: Object.freeze(trace) });
}

// --- operation response (verify-runtime, install-bundle, prepare-unit, run-trial) ----------------------------------

export type AgentOperationResult =
  | { readonly status: 'OK' }
  | { readonly status: 'REFUSED_BY_AGENT'; readonly rules: readonly string[] }
  | { readonly status: 'INVALID'; readonly rules: readonly string[] };

const OP_RESPONSE_KEYS = 'format,ok,operation,requestDigest,rules,trialId';
const AGENT_RULE = /^[a-z0-9_]{1,64}$/;
// The Agent answers before it has read the request when it refuses early (not enabled, unreadable or invalid request).
const UNBOUND_REFUSAL_IDS = new Set(['not-read', 'invalid']);

// Untrusted like every Agent output. "OK" needs the exact operation, trial and request digest and no rule. A refusal is
// accepted unbound only for the Agent's early refusals; it can never become OK.
export function parseAgentOperationResponse(responseBytes: Uint8Array, operation: string, request: AgentRequest, requestDigest: string): AgentOperationResult {
  if (responseBytes.length > MAX_AGENT_OPERATION_RESPONSE_BYTES) return { status: 'INVALID', rules: ['operation_response_too_large'] };
  const parsed = parseJsonDocument(responseBytes);
  if (!parsed.ok) return { status: 'INVALID', rules: [`operation_response_${parsed.rule}`] };
  const r = parsed.value;
  if (Object.keys(r).sort().join(',') !== OP_RESPONSE_KEYS) return { status: 'INVALID', rules: ['operation_response_schema_invalid'] };
  const rules: string[] = [];
  if (r.format !== AGENT_OPERATION_RESPONSE_FORMAT) rules.push('operation_response_format_unsupported');
  if (r.operation !== operation) rules.push('operation_response_operation_mismatch');
  if (typeof r.ok !== 'boolean') rules.push('operation_response_ok_invalid');
  if (!Array.isArray(r.rules) || r.rules.length > 32 || !r.rules.every((x) => typeof x === 'string' && AGENT_RULE.test(x))) rules.push('operation_response_rules_invalid');
  const unbound = r.ok === false && r.trialId === r.requestDigest && typeof r.trialId === 'string' && UNBOUND_REFUSAL_IDS.has(r.trialId);
  if (!unbound) {
    if (r.trialId !== request.trialId) rules.push('operation_response_trial_mismatch');
    if (r.requestDigest !== requestDigest) rules.push('operation_response_request_digest_mismatch');
  }
  if (rules.length > 0) return { status: 'INVALID', rules: Object.freeze(rules) };
  const agentRules = Object.freeze([...(r.rules as string[])]);
  if (r.ok === true) return agentRules.length === 0 ? { status: 'OK' } : { status: 'INVALID', rules: ['operation_response_ok_with_rules'] };
  return { status: 'REFUSED_BY_AGENT', rules: agentRules.length > 0 ? agentRules : Object.freeze(['agent_refused_without_rule']) };
}
