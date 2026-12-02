// HD-0030 WP-C C3 (REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY): the fixed Reference Probe request of the
// guest Agent and the strict parsers of the Agent's answers. Pure: no I/O, no process, no clock, no transport.
//   request   phantom-repro/guest-agent-reference-probe-request/v1, one canonical JSON document plus one newline, built
//             only from an issued, valid Reference Probe Plan (WP-B), its v1 Integrity Binding, the R1 reference bundle
//             record whose canonical digest is the plan's (and the pinned) R1 bundle digest, the scenario bytes whose
//             SHA-256 is the plan's, the plan's invocation and the per-trial part of the plan's limits. It carries the
//             whole bundle record, so the Agent recomputes the bundle digest itself (guest-agent/protocol.ts
//             validateReferenceProbeRequest). The trial id is the staging trial id of the Execution Identity.
//   answers   the operation responses (verify-runtime, install-bundle, prepare-unit, run-trial) are the Candidate operation
//             responses, bound to this request's trial id and digest; the trial response (cleanup-unit) has the probe's own
//             format and operation and otherwise the Candidate trial response fields, parsed by the same strict rules.
// The guest side mirrors these values; the tests check that both sides agree byte for byte. Nothing here decides a
// verdict, writes a RunRecord or produces measured evidence; the result says executionPermission NOT_GRANTED.
import { createHash } from 'node:crypto';
import { canonicalJson, canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import { parseJsonDocument } from './candidate-extractors.ts';
import {
  AGENT_REQUEST_FORMAT,
  AGENT_RESPONSE_FORMAT,
  MAX_AGENT_RESPONSE_BYTES,
  checkTrialLimits,
  parseAgentOperationResponse,
  parseAgentResponse,
  type AgentOperationResult,
  type AgentRequest,
  type AgentResponseResult,
  type TrialLimits,
} from './candidate-guest-agent.ts';
import { GUEST_SCENARIO_PATH, validateInvocation } from './candidate-invocation.ts';
import { REFERENCE_BUNDLE_FORMAT, type ReferenceBundle } from './candidate-runtime-bundle.ts';
import { REFERENCE_PROBE_OPERATION, type ReferenceProbeBinding } from './reference-probe-binding.ts';
import { REFERENCE_PROBE_PURPOSE, REFERENCE_PROBE_TARGET, checkReferenceProbePlan, isIssuedReferenceProbePlan, type ReferenceProbePlan } from './reference-probe-plan.ts';

export const REFERENCE_PROBE_REQUEST_FORMAT = 'phantom-repro/guest-agent-reference-probe-request/v1' as const;
export const REFERENCE_PROBE_RESPONSE_FORMAT = 'phantom-repro/guest-agent-reference-probe-response/v1' as const;
// Mirrors guest-agent/protocol.ts REFERENCE_PROBE_GUEST_PIN (checked by the tests).
export const REFERENCE_PROBE_REQUEST_PIN = Object.freeze({
  cell: REFERENCE_PROBE_TARGET.cell,
  scenarioId: REFERENCE_PROBE_TARGET.scenarioId,
  trialNumber: REFERENCE_PROBE_TARGET.trialNumber,
  bundleDigest: REFERENCE_PROBE_TARGET.r1BundleDigest,
  scenarioSha256: REFERENCE_PROBE_TARGET.scenarioSha256,
  // Exactly the H-02 per-trial limits (runtime-validation-authorization.ts STAGE_2B_APPROVED_LIMITS without the run
  // level, checked by the tests); the guest refuses any other value.
  trialLimits: Object.freeze({ trialWallMs: 5000, graceMs: 1000, stdoutBytes: 65536, stderrBytes: 65536, memoryMiB: 512, pids: 128, diskMiB: 64, cpuPercent: 100 }),
} as const);

export const REFERENCE_PROBE_REQUEST_RULES = Object.freeze([
  'input_invalid', 'plan_not_issued', 'plan_invalid', 'binding_digest_mismatch', 'binding_not_for_plan', 'staging_trial_id_invalid',
  'bundle_digest_mismatch', 'bundle_not_r1_reference', 'bundle_not_for_plan', 'scenario_bytes_mismatch', 'invocation_invalid', 'limits_invalid',
  'request_not_canonical',
] as const);
export type ReferenceProbeRequestRule = (typeof REFERENCE_PROBE_REQUEST_RULES)[number];

export interface ReferenceProbeRequest {
  readonly format: typeof REFERENCE_PROBE_REQUEST_FORMAT;
  readonly operation: typeof REFERENCE_PROBE_OPERATION;
  readonly purpose: typeof REFERENCE_PROBE_PURPOSE;
  readonly probeBindingDigest: string;
  readonly trialId: string;
  readonly cell: 'R1';
  readonly scenarioId: string;
  readonly trialNumber: number;
  readonly bundleDigest: string;
  readonly bundle: ReferenceBundle;
  readonly scenario: { readonly guestPath: typeof GUEST_SCENARIO_PATH; readonly sha256: string; readonly size: number };
  readonly invocation: AgentRequest['invocation'];
  readonly limits: TrialLimits;
  readonly network: 'deny';
}

export interface ReferenceProbeRequestInput {
  readonly plan: ReferenceProbePlan;
  readonly planDigest: string;
  readonly binding: ReferenceProbeBinding;
  readonly bindingDigest: string;
  readonly stagingTrialId: string;
  readonly bundle: ReferenceBundle;
  readonly scenarioBytes: Uint8Array;
}

export interface BuiltReferenceProbeRequest {
  readonly request: ReferenceProbeRequest;
  readonly bytes: Uint8Array;
  readonly digest: string;
  // The Candidate-shaped view the Agent uses for its shared steps (guest-agent/protocol.ts referenceProbeAgentRequest).
  readonly agentView: AgentRequest;
}

export type ReferenceProbeRequestResult =
  | ({ readonly ok: true } & BuiltReferenceProbeRequest)
  | { readonly ok: false; readonly rules: readonly ReferenceProbeRequestRule[] };

const TRIAL_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const fail = (rules: Iterable<ReferenceProbeRequestRule>): ReferenceProbeRequestResult => {
  const set = new Set(rules);
  return Object.freeze({ ok: false as const, rules: Object.freeze(REFERENCE_PROBE_REQUEST_RULES.filter((r) => set.has(r))) });
};
const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const k of Reflect.ownKeys(value)) deepFreeze((value as Record<string | symbol, unknown>)[k]);
  return Object.freeze(value);
}

// The per-trial part of the plan limits (the probe's own limits, never the draft's).
export function probeTrialLimits(plan: ReferenceProbePlan): TrialLimits {
  const l = plan.limits;
  return { trialWallMs: l.trialWallMs, graceMs: l.graceMs, stdoutBytes: l.stdoutBytes, stderrBytes: l.stderrBytes, memoryMiB: l.memoryMiB, pids: l.pids, diskMiB: l.diskMiB, cpuPercent: l.cpuPercent };
}

// The Candidate-shaped view of a probe request (the same projection as the guest side).
export function referenceProbeAgentView(r: ReferenceProbeRequest): AgentRequest {
  return Object.freeze({
    format: AGENT_REQUEST_FORMAT, trialId: r.trialId, cell: r.cell, scenarioId: r.scenarioId, trialNumber: r.trialNumber, bundleDigest: r.bundleDigest,
    bundleEntries: r.bundle.entries, scenario: r.scenario, invocation: r.invocation, limits: r.limits, network: r.network,
  });
}

export function buildReferenceProbeRequest(input: ReferenceProbeRequestInput): ReferenceProbeRequestResult {
  if (typeof input !== 'object' || input === null || Object.getPrototypeOf(input) !== Object.prototype) return fail(['input_invalid']);
  if (Object.keys(input).sort().join(',') !== 'binding,bindingDigest,bundle,plan,planDigest,scenarioBytes,stagingTrialId') return fail(['input_invalid']);
  const { plan, planDigest, binding, bindingDigest, stagingTrialId, bundle, scenarioBytes } = input;
  if (!isIssuedReferenceProbePlan(plan)) return fail(['plan_not_issued']);
  if (checkReferenceProbePlan(plan, planDigest).length > 0) return fail(['plan_invalid']);
  const rules = new Set<ReferenceProbeRequestRule>();
  if (!isPlainDataRecord(binding as unknown) || canonicalSha256Digest(binding) !== bindingDigest) rules.add('binding_digest_mismatch');
  else if (binding.probePlan.planDigest !== planDigest || binding.r1Bundle.bundleDigest !== plan.bundle.bundleDigest || binding.scenario.sha256 !== plan.scenario.sha256) rules.add('binding_not_for_plan');
  if (typeof stagingTrialId !== 'string' || !TRIAL_ID.test(stagingTrialId)) rules.add('staging_trial_id_invalid');
  const bundleDigest = canonicalSha256Digest(bundle);
  if (bundleDigest === undefined || bundleDigest !== plan.bundle.bundleDigest || bundleDigest !== REFERENCE_PROBE_REQUEST_PIN.bundleDigest) rules.add('bundle_digest_mismatch');
  if (!isPlainDataRecord(bundle as unknown) || bundle.format !== REFERENCE_BUNDLE_FORMAT || bundle.side !== 'reference' || bundle.cell !== 'R1') rules.add('bundle_not_r1_reference');
  else if (bundle.referenceAppSnapshotDigest !== plan.reference.snapshotDigest || bundle.dependency.targetArtifactDigest !== plan.targetArtifact.targetArtifactDigest ||
    bundle.dependency.version !== plan.targetArtifact.version || bundle.dependency.name !== plan.targetArtifact.name) rules.add('bundle_not_for_plan');
  if (!(scenarioBytes instanceof Uint8Array) || sha256Hex(scenarioBytes) !== plan.scenario.sha256 || scenarioBytes.length !== plan.scenario.size || plan.scenario.sha256 !== REFERENCE_PROBE_REQUEST_PIN.scenarioSha256)
    rules.add('scenario_bytes_mismatch');
  const files = isPlainDataRecord(bundle as unknown) && Array.isArray(bundle.entries) ? bundle.entries.filter((e) => e.type === 'file').map((e) => e.guestPath) : [];
  if (validateInvocation(plan.invocation, files).length > 0) rules.add('invocation_invalid');
  const limits = probeTrialLimits(plan);
  if (checkTrialLimits(limits).length > 0 || canonicalJson(limits) !== canonicalJson(REFERENCE_PROBE_REQUEST_PIN.trialLimits)) rules.add('limits_invalid');
  if (rules.size > 0) return fail(rules);
  const request: ReferenceProbeRequest = {
    format: REFERENCE_PROBE_REQUEST_FORMAT,
    operation: REFERENCE_PROBE_OPERATION,
    purpose: REFERENCE_PROBE_PURPOSE,
    probeBindingDigest: bindingDigest,
    trialId: stagingTrialId,
    cell: 'R1',
    scenarioId: plan.trial.scenarioId,
    trialNumber: plan.trial.trialNumber,
    bundleDigest: bundleDigest as string,
    bundle,
    scenario: { guestPath: GUEST_SCENARIO_PATH, sha256: plan.scenario.sha256, size: plan.scenario.size },
    invocation: plan.invocation,
    limits,
    network: 'deny',
  };
  const text = canonicalJson(request);
  const digest = canonicalSha256Digest(request);
  if (text === undefined || digest === undefined) return fail(['request_not_canonical']);
  const frozen = deepFreeze(JSON.parse(text) as ReferenceProbeRequest);
  return Object.freeze({ ok: true as const, request: frozen, bytes: new TextEncoder().encode(`${text}\n`), digest, agentView: referenceProbeAgentView(frozen) });
}

// --- answers -----------------------------------------------------------------------------------------------------

// verify-runtime, install-bundle, prepare-unit, run-trial: the Candidate operation response bound to this request.
export function parseReferenceProbeOperationResponse(responseBytes: Uint8Array, operation: string, built: BuiltReferenceProbeRequest): AgentOperationResult {
  return parseAgentOperationResponse(responseBytes, operation, built.agentView, built.digest);
}

const PROBE_RESPONSE_KEYS = 'bundleVerified,cleanup,engagement,events,exit,format,networkDenyVerified,operation,requestDigest,runtimeVerified,scenarioVerified,started,stderr,stdout,trialId';

// cleanup-unit: the probe trial response. Its own format and operation; every other field under the Candidate rules
// (parseAgentResponse) against the Candidate-shaped view of this request.
export function parseReferenceProbeTrialResponse(responseBytes: Uint8Array, built: BuiltReferenceProbeRequest): AgentResponseResult {
  if (!(responseBytes instanceof Uint8Array) || responseBytes.length > MAX_AGENT_RESPONSE_BYTES) return { ok: false, rules: ['response_too_large'] };
  const parsed = parseJsonDocument(responseBytes);
  if (!parsed.ok) return { ok: false, rules: [`response_${parsed.rule}`] };
  const r = parsed.value;
  if (Object.keys(r).sort().join(',') !== PROBE_RESPONSE_KEYS) return { ok: false, rules: ['response_schema_invalid'] };
  const rules: string[] = [];
  if (r.format !== REFERENCE_PROBE_RESPONSE_FORMAT) rules.push('response_format_unsupported');
  if (r.operation !== REFERENCE_PROBE_OPERATION) rules.push('response_operation_mismatch');
  if (rules.length > 0) return { ok: false, rules: Object.freeze(rules) };
  const { operation: _operation, ...rest } = r;
  const candidateShaped = new TextEncoder().encode(`${JSON.stringify({ ...rest, format: AGENT_RESPONSE_FORMAT })}\n`);
  return parseAgentResponse(candidateShaped, built.agentView, built.digest);
}
