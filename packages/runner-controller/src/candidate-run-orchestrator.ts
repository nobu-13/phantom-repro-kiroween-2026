// G-16: the Candidate run as a fixed plan, with the execution entry disabled.
//   plan      one trial per (scenario, cell, trial number) of the contract, in contract order; FRESH_VM_PER_TRIAL, so one
//             derived VM name per trial; the cell's bundle, the Runner-supplied scenario file and the fixed invocation;
//             a staged Agent request per trial.
//   commands  the B2 lifecycle operations (create / start / delete, lima-command.ts) and the H-14 transfer operations
//             (copy-in / agent), built as argv data in a fixed order. Nothing is run.
//   limits    admission of the plan against the authorized limits: trial count, VM count, trial wall, run budget and the
//             per-trial resource limits must all fit, otherwise the plan is refused (no partial run).
//   entry     executeCandidateRun is always REFUSED in Stage 2A.
//   records   assembleSyntheticTrialRecords turns synthetic Agent responses (test data) into synthetic RunRecords through
//             the strict response parser and the RunRecord assembly. It is how the integration is tested without a VM.
import { CELLS, validateReproContract, type Cell } from '@phantom-repro/verifier-core';
import { canonicalSha256Digest } from './canonical-digest.ts';
import { buildAgentRequest, checkTrialLimits, parseAgentResponse, type AgentRequest, type TrialLimits } from './candidate-guest-agent.ts';
import { buildInvocation } from './candidate-invocation.ts';
import { AGENT_OPERATIONS, buildAgentCommand, buildCopyInCommand, type TransferCommand, type TransferContext } from './candidate-lima-transfer.ts';
import { assembleRunRecord, type RunRecordBinding } from './candidate-run-record.ts';
import { verifyCandidateAuthorization } from './candidate-run-authorization.ts';
import type { HandedOffCandidate } from './candidate-handoff.ts';
import type { RuntimeBundle } from './candidate-runtime-bundle.ts';
import { buildLimaCommand, vmNameFor, type LimaCommand } from './lima-command.ts';

export const CANDIDATE_RUN_PLAN_FORMAT = 'phantom-repro/candidate-run-plan/v1' as const;
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export interface AuthorizedLimits extends TrialLimits {
  readonly maxVms: number;
  readonly maxTrials: number;
  readonly runBudgetMs: number;
}

export interface PlannedTrial {
  readonly trialId: string;
  readonly resourceId: string;
  readonly vmName: string;
  readonly cell: Cell;
  readonly scenarioId: string;
  readonly trialNumber: number;
  readonly bundleDigest: string;
  readonly scenarioSha256: string;
  readonly stagedFiles: readonly string[];
  readonly agentRequest: AgentRequest;
  readonly agentRequestDigest: string;
  readonly agentRequestBytes: Uint8Array;
  readonly scenarioBytes: Uint8Array;
}

export interface CandidateRunPlan {
  readonly format: typeof CANDIDATE_RUN_PLAN_FORMAT;
  readonly runId: string;
  readonly trials: readonly PlannedTrial[];
}

export type PlanResult = { readonly ok: true; readonly plan: CandidateRunPlan; readonly planDigest: string } | { readonly ok: false; readonly rules: readonly string[] };

export interface PlanInput {
  readonly runId: string;
  readonly handoff: HandedOffCandidate;
  readonly bundles: Readonly<Record<Cell, { readonly bundle: RuntimeBundle; readonly bundleDigest: string }>>;
  readonly limits: AuthorizedLimits;
}

export function checkPlanLimits(trialCount: number, limits: AuthorizedLimits): readonly string[] {
  const rules: string[] = [...checkTrialLimits({ trialWallMs: limits.trialWallMs, graceMs: limits.graceMs, stdoutBytes: limits.stdoutBytes, stderrBytes: limits.stderrBytes, memoryMiB: limits.memoryMiB, pids: limits.pids, diskMiB: limits.diskMiB, cpuPercent: limits.cpuPercent })];
  if (!Number.isSafeInteger(limits.maxTrials) || trialCount > limits.maxTrials) rules.push('plan_exceeds_authorized_trials');
  if (!Number.isSafeInteger(limits.maxVms) || trialCount > limits.maxVms) rules.push('plan_exceeds_authorized_vms');
  if (!Number.isSafeInteger(limits.runBudgetMs) || limits.runBudgetMs < trialCount * (limits.trialWallMs + limits.graceMs)) rules.push('plan_exceeds_run_budget');
  return Object.freeze(rules);
}

export function planCandidateRun(input: PlanInput): PlanResult {
  const rules: string[] = [];
  if (!RUN_ID.test(input.runId)) rules.push('run_id_invalid');
  const contract = validateReproContract(input.handoff.reproContract);
  if (!contract.ok) return { ok: false, rules: ['contract_invalid'] };
  for (const cell of CELLS) {
    const b = input.bundles[cell];
    if (b === undefined || b.bundle.cell !== cell || canonicalSha256Digest(b.bundle) !== b.bundleDigest) rules.push(`bundle_invalid:${cell}`);
    else if ((cell === 'P0' || cell === 'P1') !== (b.bundle.side === 'phantom')) rules.push(`bundle_side_mismatch:${cell}`);
  }
  const count = contract.value.scenarios.reduce((n, s) => n + CELLS.reduce((m, c) => m + (s.trials[c] ?? 0), 0), 0);
  rules.push(...checkPlanLimits(count, input.limits));
  if (rules.length > 0) return { ok: false, rules: Object.freeze([...new Set(rules)]) };
  const limits: TrialLimits = { trialWallMs: input.limits.trialWallMs, graceMs: input.limits.graceMs, stdoutBytes: input.limits.stdoutBytes, stderrBytes: input.limits.stderrBytes,
    memoryMiB: input.limits.memoryMiB, pids: input.limits.pids, diskMiB: input.limits.diskMiB, cpuPercent: input.limits.cpuPercent };
  const trials: PlannedTrial[] = [];
  // The resource id is the Controller's (controller-core.ts: `<runId>-trial-<trialIndex>`), in the Controller's trial
  // order (scenario, then cell in CELLS order, then trial number), so the B2 backend derives the same VM name.
  let trialIndex = 0;
  contract.value.scenarios.forEach((scenario, si) => {
    const scenarioFile = input.handoff.scenarioFiles.find((f) => f.scenarioId === scenario.scenarioId);
    if (scenarioFile === undefined) { rules.push(`scenario_file_missing:${scenario.scenarioId}`); return; }
    for (const cell of CELLS) {
      const { bundle, bundleDigest } = input.bundles[cell];
      const entry = bundle.side === 'phantom' ? input.handoff.candidateEntry : input.handoff.referenceApp.entry;
      const inv = buildInvocation(entry);
      if (!inv.ok) { rules.push(`invocation:${cell}`); continue; }
      for (let n = 1; n <= (scenario.trials[cell] ?? 0); n += 1) {
        const trialId = `${input.runId}-${cell.toLowerCase()}-s${si + 1}-t${n}`;
        const req = buildAgentRequest({ trialId, cell, scenarioId: scenario.scenarioId, trialNumber: n, bundleDigest, bundle, scenarioBytes: scenarioFile.bytes, invocation: inv.invocation, limits });
        if (!req.ok) { rules.push(...req.rules.map((r) => `agent_request:${trialId}:${r}`)); continue; }
        const fileCount = bundle.entries.filter((e) => e.type === 'file').length;
        const stagedFiles = [...Array.from({ length: fileCount }, (_, i) => `${trialId}/files/f${String(i).padStart(3, '0')}`), `${trialId}/scenario.json`, `${trialId}/agent-request.json`];
        const resourceId = `${input.runId}-trial-${trialIndex}`;
        trialIndex += 1;
        trials.push(Object.freeze({ trialId, resourceId, vmName: vmNameFor(resourceId), cell, scenarioId: scenario.scenarioId, trialNumber: n, bundleDigest,
          scenarioSha256: scenarioFile.sha256, stagedFiles: Object.freeze(stagedFiles), agentRequest: req.request, agentRequestDigest: req.digest,
          agentRequestBytes: req.bytes, scenarioBytes: scenarioFile.bytes }));
      }
    }
  });
  if (rules.length > 0) return { ok: false, rules: Object.freeze([...new Set(rules)]) };
  const plan: CandidateRunPlan = Object.freeze({ format: CANDIDATE_RUN_PLAN_FORMAT, runId: input.runId, trials: Object.freeze(trials) });
  const planDigest = canonicalSha256Digest({ format: plan.format, runId: plan.runId, trials: trials.map((t) => ({ trialId: t.trialId, vmName: t.vmName, cell: t.cell, scenarioId: t.scenarioId,
    trialNumber: t.trialNumber, bundleDigest: t.bundleDigest, scenarioSha256: t.scenarioSha256, agentRequestDigest: t.agentRequestDigest })) });
  if (planDigest === undefined) return { ok: false, rules: ['plan_not_canonical'] };
  return { ok: true, plan, planDigest };
}

export type TrialCommands = { readonly ok: true; readonly commands: readonly (LimaCommand | TransferCommand)[] } | { readonly ok: false; readonly rule: string };

// The fixed order of one trial. Delete is always the last step (a later executor must run it even after a failure).
export function buildTrialCommands(ctx: TransferContext, trial: PlannedTrial, configPath: string): TrialCommands {
  const out: (LimaCommand | TransferCommand)[] = [];
  const lima = (op: 'create' | 'start' | 'delete', args: { vmName: string; configPath?: string }) => {
    const c = buildLimaCommand(ctx.lima, op, args);
    if (!c.ok) return c.rule;
    out.push(c.command);
    return undefined;
  };
  const r1 = lima('create', { vmName: trial.vmName, configPath });
  if (r1 !== undefined) return { ok: false, rule: r1 };
  const r2 = lima('start', { vmName: trial.vmName });
  if (r2 !== undefined) return { ok: false, rule: r2 };
  // One recursive copy of the trial's staging directory (every staged file is under <stagingRoot>/<trialId>/).
  if (trial.stagedFiles.some((rel) => !rel.startsWith(`${trial.trialId}/`))) return { ok: false, rule: 'staged_file_outside_trial_dir' };
  const copy = buildCopyInCommand(ctx, { vmName: trial.vmName, trialId: trial.trialId });
  if (!copy.ok) return { ok: false, rule: copy.rule };
  out.push(copy.command);
  for (const operation of AGENT_OPERATIONS) {
    const c = buildAgentCommand(ctx, { vmName: trial.vmName, operation, trialId: trial.trialId });
    if (!c.ok) return { ok: false, rule: c.rule };
    out.push(c.command);
  }
  const r3 = lima('delete', { vmName: trial.vmName });
  if (r3 !== undefined) return { ok: false, rule: r3 };
  return { ok: true, commands: Object.freeze(out) };
}

export type CandidateRunReport = { readonly result: 'REFUSED'; readonly rules: readonly string[] };

// The product entry of a Candidate run. Stage 2A: always REFUSED (no trust anchor, no trusted clock, operation not
// enabled, no executor). It reads no file and builds no command.
export function executeCandidateRun(authorization: unknown): CandidateRunReport {
  const v = verifyCandidateAuthorization(authorization, 'CANDIDATE_RUN');
  const rules = v.status === 'REFUSED' ? [...v.rules] : ['unexpected_authorization_state'];
  rules.push('candidate_run_executor_not_implemented');
  return Object.freeze({ result: 'REFUSED' as const, rules: Object.freeze([...new Set(rules)]) });
}

export interface SyntheticTrialFacts {
  readonly responseBytes: Uint8Array;
  readonly freshVmConfirmed: boolean;
}

export type SyntheticRecordsResult = { readonly ok: true; readonly records: readonly Record<string, unknown>[]; readonly recoveryRequired: readonly string[] } | { readonly ok: false; readonly rules: readonly string[] };

// Test path only: synthetic Agent responses -> synthetic RunRecords (evidenceClass synthetic, provenance claim). Every
// trial of the plan needs a response; a missing, malformed or inconsistent response fails the whole assembly.
export function assembleSyntheticTrialRecords(plan: CandidateRunPlan, handoff: HandedOffCandidate, binding: RunRecordBinding,
  facts: ReadonlyMap<string, SyntheticTrialFacts>): SyntheticRecordsResult {
  const rules: string[] = [];
  const records: Record<string, unknown>[] = [];
  const recoveryRequired: string[] = [];
  for (const t of plan.trials) {
    const f = facts.get(t.trialId);
    if (f === undefined) { rules.push(`response_missing:${t.trialId}`); continue; }
    const parsed = parseAgentResponse(f.responseBytes, t.agentRequest, t.agentRequestDigest);
    if (!parsed.ok) { rules.push(...parsed.rules.map((r) => `${t.trialId}:${r}`)); continue; }
    if (parsed.result.recoveryRequired) recoveryRequired.push(t.trialId);
    const after = t.cell === 'R1' || t.cell === 'P1';
    const dep = handoff.dependencies.find((d) => d.side === (after ? 'after' : 'before'))!;
    const r = assembleRunRecord(binding, {
      factOrigin: 'synthetic_test', runId: t.trialId, cell: t.cell, scenarioId: t.scenarioId, trialNumber: t.trialNumber, bundleDigest: t.bundleDigest,
      placedDependency: { name: dep.name, version: dep.version, targetArtifactDigest: dep.targetArtifactDigest },
      freshVmConfirmed: f.freshVmConfirmed, initialStateRecordRef: `initial-state-${t.trialId}`, executionStatus: parsed.result.executionStatus, output: parsed.result.output,
      ...(after ? { changeApplication: { mappingStatus: 'SUPPORTED' as const, result: 'applied' as const } } : {}),
    });
    if (!r.ok) rules.push(...r.rules.map((x) => `${t.trialId}:${x}`));
    else records.push(r.record);
  }
  if (rules.length > 0) return { ok: false, rules: Object.freeze(rules) };
  return { ok: true, records: Object.freeze(records), recoveryRequired: Object.freeze(recoveryRequired) };
}
