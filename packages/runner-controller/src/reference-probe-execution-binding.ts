// HD-0030 WP-C C4 (REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY): the Execution Binding of the one
// Reference Probe trial. Pure data: no I/O, no process, no clock, no transport. It names, in one canonical record:
//   draft      the WP-B Plan's own trial (draftRunId = plan.runId, draftTrialId, its resource id and VM name, cell,
//              scenario, trial number, the Four-Cell Plan Draft digest). The draft identity is never used to run anything.
//   execution  the identity the probe runs under (WP-C-0B, HD-0030 section 2): an independent probeRunId (never the
//              draftRunId), executionTrialIndex 0, executionResourceId `${probeRunId}-trial-0`, executionVmName
//              vmNameFor(executionResourceId), stagingTrialId = executionResourceId.
//   transfer   the exact 19 guest transfer commands of that identity (copy-in, six bootstrap install / digest pairs,
//              the runtime provision, the five Agent operations), built here from the existing builders of
//              candidate-lima-transfer.ts, and their digest (the C2 Transfer Scope builds the same commands on its own
//              side; the tests check that both agree command for command).
//   request    the fixed Reference Probe request (reference-probe-request.ts) and its digest.
//   bundle / scenario / guestAgent / runtime / integrity   the R1 bundle digest, the scenario SHA-256 and size, the guest
//              Agent tree digest and the per-file SHA-256 and size computed here from the Agent bytes, the runtime pin
//              (Node.js archive SHA-256), and the eim-v2 digest that the v1 Integrity Binding names.
// The v1 Integrity Binding (reference-probe-binding.ts) is recomputed from the same plan, eim-v2 digest and guest Agent
// digest and must equal the caller's record and digest; it is embedded by digest, so its meaning is unchanged. A re-run
// of the same draft needs a new probeRunId, nonce and authorization. The binding grants nothing.
import { createHash } from 'node:crypto';
import { canonicalJson, canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import {
  AGENT_OPERATIONS,
  BOOTSTRAP_AGENT_FILES,
  BOOTSTRAP_RUNTIME_ARCHIVE,
  buildAgentCommand,
  buildBootstrapDigestCommand,
  buildBootstrapInstallCommand,
  buildCopyInCommand,
  buildProvisionRuntimeCommand,
  type TransferBuild,
  type TransferCommand,
  type TransferContext,
} from './candidate-lima-transfer.ts';
import type { ReferenceBundle } from './candidate-runtime-bundle.ts';
import { guestAgentDigestOf } from './code-integrity.ts';
import { VM_NAME_PATTERN, vmNameFor, type LimaCommandContext } from './lima-command.ts';
import { REFERENCE_PROBE_OPERATION, REFERENCE_PROBE_RUNTIME_PIN, verifyReferenceProbeBinding, type ReferenceProbeBinding } from './reference-probe-binding.ts';
import { REFERENCE_PROBE_PURPOSE, isIssuedReferenceProbePlan, type ReferenceProbePlan } from './reference-probe-plan.ts';
import { REFERENCE_PROBE_REQUEST_FORMAT, buildReferenceProbeRequest, type BuiltReferenceProbeRequest } from './reference-probe-request.ts';

export const REFERENCE_PROBE_EXECUTION_BINDING_FORMAT = 'phantom-repro/reference-probe-execution-binding/v1' as const;
export const REFERENCE_PROBE_TRANSFER_PLAN_FORMAT = 'phantom-repro/reference-probe-transfer-plan/v1' as const;
export const REFERENCE_PROBE_TRANSFER_COMMAND_COUNT = 19;
// Equal to transfer-scope.ts TRANSFER_AGENT_TIMEOUT_MARGIN_MS and candidate-executor.ts AGENT_TIMEOUT_MARGIN_MS (tests).
export const REFERENCE_PROBE_AGENT_TIMEOUT_MARGIN_MS = 30_000;
const PROBE_RUN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export const REFERENCE_PROBE_EXECUTION_BINDING_RULES = Object.freeze([
  'input_invalid', 'plan_not_issued', 'probe_run_id_invalid', 'probe_run_id_equals_draft_run_id', 'execution_identity_collides_with_draft',
  'transfer_context_invalid', 'agent_timeout_below_trial_bound', 'transfer_command_not_buildable', 'guest_agent_files_invalid',
  'probe_binding_invalid', 'request_invalid', 'binding_not_canonical', 'execution_binding_digest_mismatch', 'execution_binding_content_mismatch',
] as const);
export type ReferenceProbeExecutionBindingRule = (typeof REFERENCE_PROBE_EXECUTION_BINDING_RULES)[number];

export interface ReferenceProbeExecutionIdentity {
  readonly probeRunId: string;
  readonly executionTrialIndex: 0;
  readonly executionResourceId: string;
  readonly executionVmName: string;
  readonly stagingTrialId: string;
}

export interface ReferenceProbeDraftIdentity {
  readonly draftRunId: string;
  readonly draftPlanDigest: string;
  readonly draftTrialId: string;
  readonly draftResourceId: string;
  readonly draftVmName: string;
  readonly cell: 'R1';
  readonly scenarioId: string;
  readonly scenarioNumber: number;
  readonly trialNumber: number;
}

export interface ReferenceProbeTransferInput {
  readonly lima: LimaCommandContext;
  readonly stagingRoot: string;
  readonly timeoutsMs: { readonly 'copy-in': number; readonly agent: number };
}

export interface ReferenceProbeTransferStep {
  readonly index: number;
  readonly name: string;
  readonly command: TransferCommand;
  readonly cancellable: boolean;
}

export interface ReferenceProbeExecutionBindingInput {
  readonly plan: ReferenceProbePlan;
  readonly planDigest: string;
  readonly probeBinding: ReferenceProbeBinding;
  readonly probeBindingDigest: string;
  readonly integrityManifestDigest: string;
  readonly probeRunId: string;
  readonly transfer: ReferenceProbeTransferInput;
  readonly bundle: ReferenceBundle;
  readonly scenarioBytes: Uint8Array;
  // The guest Agent bytes (exactly the closed file set, code-integrity.ts GUEST_AGENT_FILE_NAMES order).
  readonly guestAgentFiles: readonly { readonly name: string; readonly bytes: Uint8Array }[];
}

export interface ReferenceProbeExecutionBinding {
  readonly format: typeof REFERENCE_PROBE_EXECUTION_BINDING_FORMAT;
  readonly operation: typeof REFERENCE_PROBE_OPERATION;
  readonly purpose: typeof REFERENCE_PROBE_PURPOSE;
  readonly executionPermission: 'NOT_GRANTED';
  readonly caseDigest: string;
  readonly probeBindingDigest: string;
  readonly probePlanDigest: string;
  readonly draft: ReferenceProbeDraftIdentity;
  readonly execution: ReferenceProbeExecutionIdentity;
  readonly transfer: { readonly format: typeof REFERENCE_PROBE_TRANSFER_PLAN_FORMAT; readonly commandCount: number; readonly transferPlanDigest: string };
  readonly request: { readonly format: typeof REFERENCE_PROBE_REQUEST_FORMAT; readonly requestDigest: string };
  readonly bundle: { readonly cell: 'R1'; readonly bundleDigest: string };
  readonly scenario: { readonly scenarioId: string; readonly sha256: string; readonly size: number };
  readonly guestAgent: { readonly guestAgentDigest: string; readonly files: readonly { readonly name: string; readonly sha256: string; readonly size: number }[] };
  readonly runtime: typeof REFERENCE_PROBE_RUNTIME_PIN & { readonly archiveFile: typeof BOOTSTRAP_RUNTIME_ARCHIVE };
  readonly integrityManifestDigest: string;
  readonly limits: ReferenceProbePlan['limits'];
}

export interface BoundReferenceProbeExecution {
  readonly record: ReferenceProbeExecutionBinding;
  readonly executionBindingDigest: string;
  readonly request: BuiltReferenceProbeRequest;
  readonly transferSteps: readonly ReferenceProbeTransferStep[];
  readonly transferContext: TransferContext;
}

export type ReferenceProbeExecutionBindingResult =
  | ({ readonly ok: true } & BoundReferenceProbeExecution)
  | { readonly ok: false; readonly rules: readonly ReferenceProbeExecutionBindingRule[] };

const ISSUED = new WeakSet<object>();
const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const refuse = (rules: Iterable<ReferenceProbeExecutionBindingRule>): ReferenceProbeExecutionBindingResult => {
  const set = new Set(rules);
  return Object.freeze({ ok: false as const, rules: Object.freeze(REFERENCE_PROBE_EXECUTION_BINDING_RULES.filter((r) => set.has(r))) });
};
function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value) || ArrayBuffer.isView(value)) return value;
  for (const k of Reflect.ownKeys(value)) deepFreeze((value as Record<string | symbol, unknown>)[k]);
  return Object.freeze(value);
}

// The Execution Identity of a probe run id (WP-C-0B). Undefined for an invalid run id or one equal to the draft's.
export function referenceProbeExecutionIdentity(probeRunId: unknown, draftRunId: unknown): ReferenceProbeExecutionIdentity | undefined {
  if (typeof probeRunId !== 'string' || !PROBE_RUN_ID.test(probeRunId) || probeRunId === draftRunId) return undefined;
  const executionResourceId = `${probeRunId}-trial-0`;
  const executionVmName = vmNameFor(executionResourceId);
  if (!VM_NAME_PATTERN.test(executionVmName)) return undefined;
  return Object.freeze({ probeRunId, executionTrialIndex: 0 as const, executionResourceId, executionVmName, stagingTrialId: executionResourceId });
}

// The 19 transfer commands of one identity, in their order, from the existing builders only.
export function referenceProbeTransferSteps(ctx: TransferContext, identity: ReferenceProbeExecutionIdentity): readonly ReferenceProbeTransferStep[] | undefined {
  const out: ReferenceProbeTransferStep[] = [];
  const vmName = identity.executionVmName;
  const trialId = identity.stagingTrialId;
  const add = (name: string, b: TransferBuild, cancellable = true): boolean => {
    if (!b.ok) return false;
    out.push(Object.freeze({ index: out.length, name, command: b.command, cancellable }));
    return true;
  };
  if (!add('copy-in', buildCopyInCommand(ctx, { vmName, trialId }))) return undefined;
  for (const file of BOOTSTRAP_AGENT_FILES) {
    if (!add(`install:${file}`, buildBootstrapInstallCommand(ctx, { vmName, trialId, file }))) return undefined;
    if (!add(`digest:${file}`, buildBootstrapDigestCommand(ctx, { vmName, file }))) return undefined;
  }
  if (!add('provision-runtime', buildProvisionRuntimeCommand(ctx, { vmName, trialId }))) return undefined;
  for (const operation of AGENT_OPERATIONS) if (!add(`agent:${operation}`, buildAgentCommand(ctx, { vmName, operation, trialId }), operation !== 'cleanup-unit')) return undefined;
  return out.length === REFERENCE_PROBE_TRANSFER_COMMAND_COUNT ? Object.freeze(out) : undefined;
}

export function referenceProbeTransferPlanDigest(steps: readonly ReferenceProbeTransferStep[]): string | undefined {
  return canonicalSha256Digest({ format: REFERENCE_PROBE_TRANSFER_PLAN_FORMAT, commands: steps.map((s) => ({ index: s.index, name: s.name, cancellable: s.cancellable, command: s.command })) });
}

function transferContextOf(t: unknown, plan: ReferenceProbePlan): TransferContext | ReferenceProbeExecutionBindingRule {
  if (!isPlainDataRecord(t) || Object.keys(t).sort().join(',') !== 'lima,stagingRoot,timeoutsMs') return 'transfer_context_invalid';
  const x = t as unknown as ReferenceProbeTransferInput;
  if (!isPlainDataRecord(x.timeoutsMs as unknown) || Object.keys(x.timeoutsMs).sort().join(',') !== 'agent,copy-in' || canonicalJson(x.lima) === undefined || typeof x.stagingRoot !== 'string')
    return 'transfer_context_invalid';
  if (!Number.isSafeInteger(x.timeoutsMs.agent) || x.timeoutsMs.agent < plan.limits.trialWallMs + plan.limits.graceMs + REFERENCE_PROBE_AGENT_TIMEOUT_MARGIN_MS) return 'agent_timeout_below_trial_bound';
  return Object.freeze({ lima: x.lima, stagingRoot: x.stagingRoot, timeoutsMs: Object.freeze({ 'copy-in': x.timeoutsMs['copy-in'], agent: x.timeoutsMs.agent }) });
}

export function bindReferenceProbeExecution(input: ReferenceProbeExecutionBindingInput): ReferenceProbeExecutionBindingResult {
  if (typeof input !== 'object' || input === null || Object.getPrototypeOf(input) !== Object.prototype ||
    Object.keys(input).sort().join(',') !== 'bundle,guestAgentFiles,integrityManifestDigest,plan,planDigest,probeBinding,probeBindingDigest,probeRunId,scenarioBytes,transfer')
    return refuse(['input_invalid']);
  const { plan, planDigest } = input;
  if (!isIssuedReferenceProbePlan(plan)) return refuse(['plan_not_issued']);
  const rules = new Set<ReferenceProbeExecutionBindingRule>();
  const identity = referenceProbeExecutionIdentity(input.probeRunId, plan.runId);
  if (identity === undefined) rules.add(input.probeRunId === plan.runId ? 'probe_run_id_equals_draft_run_id' : 'probe_run_id_invalid');
  else if (identity.executionResourceId === plan.trial.resourceId || identity.executionVmName === plan.trial.vmName || identity.stagingTrialId === plan.trial.trialId)
    rules.add('execution_identity_collides_with_draft');
  const ctx = transferContextOf(input.transfer, plan);
  if (typeof ctx === 'string') rules.add(ctx);
  const files = input.guestAgentFiles;
  const guestAgentDigest = Array.isArray(files) && files.every((f) => typeof f === 'object' && f !== null && typeof f.name === 'string' && f.bytes instanceof Uint8Array) ? guestAgentDigestOf(files) : undefined;
  if (guestAgentDigest === undefined) rules.add('guest_agent_files_invalid');
  if (guestAgentDigest !== undefined && verifyReferenceProbeBinding(input.probeBinding, input.probeBindingDigest,
    { plan, planDigest, integrityManifestDigest: input.integrityManifestDigest, guestAgentDigest }).length > 0) rules.add('probe_binding_invalid');
  if (rules.size > 0 || identity === undefined || typeof ctx === 'string' || guestAgentDigest === undefined) return refuse(rules);
  const steps = referenceProbeTransferSteps(ctx, identity);
  const transferPlanDigest = steps === undefined ? undefined : referenceProbeTransferPlanDigest(steps);
  if (steps === undefined || transferPlanDigest === undefined) return refuse(['transfer_command_not_buildable']);
  const request = buildReferenceProbeRequest({ plan, planDigest, binding: input.probeBinding, bindingDigest: input.probeBindingDigest, stagingTrialId: identity.stagingTrialId,
    bundle: input.bundle, scenarioBytes: input.scenarioBytes });
  if (!request.ok) return refuse(['request_invalid']);
  const { ok: _ok, ...built } = request;
  const t = plan.trial;
  const record: ReferenceProbeExecutionBinding = {
    format: REFERENCE_PROBE_EXECUTION_BINDING_FORMAT,
    operation: REFERENCE_PROBE_OPERATION,
    purpose: REFERENCE_PROBE_PURPOSE,
    executionPermission: 'NOT_GRANTED',
    caseDigest: plan.case.caseDigest,
    probeBindingDigest: input.probeBindingDigest,
    probePlanDigest: planDigest,
    draft: { draftRunId: plan.runId, draftPlanDigest: plan.draft.planDigest, draftTrialId: t.trialId, draftResourceId: t.resourceId, draftVmName: t.vmName, cell: t.cell,
      scenarioId: t.scenarioId, scenarioNumber: t.scenarioNumber, trialNumber: t.trialNumber },
    execution: { ...identity },
    transfer: { format: REFERENCE_PROBE_TRANSFER_PLAN_FORMAT, commandCount: steps.length, transferPlanDigest },
    request: { format: REFERENCE_PROBE_REQUEST_FORMAT, requestDigest: built.digest },
    bundle: { cell: 'R1', bundleDigest: built.request.bundleDigest },
    scenario: { scenarioId: t.scenarioId, sha256: plan.scenario.sha256, size: plan.scenario.size },
    guestAgent: { guestAgentDigest, files: files.map((f) => ({ name: f.name, sha256: sha256Hex(f.bytes), size: f.bytes.length })) },
    runtime: { ...REFERENCE_PROBE_RUNTIME_PIN, archiveFile: BOOTSTRAP_RUNTIME_ARCHIVE },
    integrityManifestDigest: input.integrityManifestDigest,
    limits: { ...plan.limits },
  };
  const executionBindingDigest = canonicalSha256Digest(record);
  if (executionBindingDigest === undefined) return refuse(['binding_not_canonical']);
  const result = Object.freeze({ ok: true as const, record: deepFreeze(record), executionBindingDigest, request: Object.freeze(built), transferSteps: steps, transferContext: ctx });
  ISSUED.add(result);
  return result;
}

// True only for a result issued by bindReferenceProbeExecution in this module instance (a copy is not issued).
export function isIssuedReferenceProbeExecution(value: unknown): value is Extract<ReferenceProbeExecutionBindingResult, { ok: true }> {
  return typeof value === 'object' && value !== null && ISSUED.has(value);
}

// Recomputes the Execution Binding from the same inputs and compares content and digest. Nothing in the record is
// trusted on its own.
export function verifyReferenceProbeExecutionBinding(record: unknown, digest: unknown, input: ReferenceProbeExecutionBindingInput): readonly ReferenceProbeExecutionBindingRule[] {
  const again = bindReferenceProbeExecution(input);
  if (!again.ok) return again.rules;
  const rules: ReferenceProbeExecutionBindingRule[] = [];
  if (canonicalSha256Digest(record) !== again.executionBindingDigest) rules.push('execution_binding_content_mismatch');
  if (digest !== again.executionBindingDigest) rules.push('execution_binding_digest_mismatch');
  return Object.freeze(rules);
}
