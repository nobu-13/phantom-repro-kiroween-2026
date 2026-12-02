// HD-0027 WP-B (REFERENCE_PROBE_CORE_CODE_ONLY): the Reference Probe Plan. Pure data, never executable.
// The probe is fixed completely: the real OSS case strip-final-newline 3.0.0 -> 4.0.0, cell R1 (dependency 4.0.0),
// scenario ctl-plain (input "abc"), trial 1, Node.js 26.13.0, one trial, one VM, purpose ENVIRONMENT_PROBE_ONLY.
//   draft      the existing Four-Cell Plan Draft (planFourCellDraft) is built from the issued Case Intake
//              (isIssuedCaseIntake) with the caller's draft limits; its own limits (48 trials for this case) only describe the draft.
//   selection  exactly the one planned R1 x ctl-plain x trial 1 entry of that draft is selected; its trial id, resource
//              id, VM name and bundle digest are the draft's own (nothing is renamed or regenerated).
//   limits     the probe has its own limits: maxTrials 1, maxVms 1 and a run budget for one trial. The draft limits are
//              never used as probe limits, and probe limits with more than one trial or VM are refused.
//   identity   the case, the harness accepted under HD-0026-a, the reference snapshot, the TargetArtifactManifest of the
//              4.0.0 dependency, the R1 bundle and the scenario must equal the values pinned below; any byte change
//              anywhere in the case changes one of them and refuses the plan.
// Nothing here runs anything: no Agent request, no command, no VM, no transport. The plan says executable=false,
// executionStatus=NOT_RUN, executionPermission=NOT_GRANTED and verdict=NONE, and no field can say otherwise.
import { createHash } from 'node:crypto';
import { validateRuntimeProfile } from '@phantom-repro/verifier-core';
import { isIssuedCaseIntake, type CaseIntake } from './case-intake.ts';
import { canonicalJson, canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import { checkTrialLimits, type TrialLimits } from './candidate-guest-agent.ts';
import { buildInvocation, validateInvocation, type Invocation } from './candidate-invocation.ts';
import { FOUR_CELL_PLAN_FORMAT, checkFourCellPlanLimits, planFourCellDraft, type FourCellPlanLimits } from './four-cell-plan.ts';
import { NODE_RUNTIME_PIN } from './runtime-pin.ts';

export const REFERENCE_PROBE_PLAN_FORMAT = 'phantom-repro/reference-probe-plan/v1' as const;
export const REFERENCE_PROBE_PURPOSE = 'ENVIRONMENT_PROBE_ONLY' as const;
export const REFERENCE_PROBE_MAX_TRIALS = 1 as const;
export const REFERENCE_PROBE_MAX_VMS = 1 as const;

// The one probe target (HD-0027 section 4). The digests are those of the reviewed case at baseline ee7df15
// (the real-oss strip-final-newline evidence.json offlineCaseFlow fixture, and the plan rule).
export const REFERENCE_PROBE_TARGET = Object.freeze({
  caseId: 'strip-final-newline-cr',
  caseShape: 'dependency-pure-function/v1',
  caseDigest: 'sha256:3f736a983c6bc76118ff9a540c5498ad93b686a4cc2a0aadcfc7b5b8ff140dc7',
  reproContractDigest: 'sha256:4c5531476d139a17bf30053b825c2684b0334ed6ad12df4fec075ea6a96cb501',
  referenceId: 'strip-final-newline-harness',
  referenceAppSnapshotDigest: 'sha256:c78843a865e77e43305950b1d6fb87824facb097aad243e04b310b8eaff6ff01',
  entry: 'run-harness.js',
  dependency: Object.freeze({
    name: 'strip-final-newline',
    beforeVersion: '3.0.0',
    version: '4.0.0',
    targetArtifactDigest: 'sha256:57552857fc366cf1eec3a2b0212646c5a06f330a15398e9e493c2f194ac24cdd',
  }),
  cell: 'R1',
  r1BundleDigest: 'sha256:ef6eda9adcfa179fbfef464182e6e2ffb863327bfa0bd60d5631c4e643e6e69e',
  scenarioId: 'ctl-plain',
  scenarioSha256: '2fcdcdfff36cb41a88cf346e5f46049e1228aa15081709ee8341785530bc046a',
  scenarioInputDigest: 'sha256:8270abb064913c44a3d31ed3b2ac9f77bf9044bb7f3defd7e4fcc4063d9ee9c3',
  input: 'abc',
  trialNumber: 1,
  nodeVersion: '26.13.0',
} as const);

// HD-0026-a: the limited human acceptance of the authored harness (decision record, section 2). Exactly these three
// files with exactly these SHA-256, authoredBy agent, Apache-2.0, for the four fixed scenarios only. Not an execution
// authorization.
export const HD_0026_A_HARNESS_ACCEPTANCE = Object.freeze({
  decisionId: 'HD-0026-a',
  result: 'ACCEPTED_LIMITED',
  authoredBy: 'agent',
  licenseSpdx: 'Apache-2.0',
  scenarios: Object.freeze(['bug-cr', 'ctl-lf', 'ctl-crlf', 'ctl-plain'] as const),
  files: Object.freeze([
    Object.freeze({ path: 'call-target.js', sha256: 'a457b49752dbfed9261a1ad7879ba4374b556ebd194555a0500bf408eb3d66ad' }),
    Object.freeze({ path: 'package.json', sha256: '8f5cabb93776661696485cbb3f1c21469521dd485fbac638646d5aa622069bb1' }),
    Object.freeze({ path: 'run-harness.js', sha256: '8c9462c244000322c40e74fa008ebf4fbfedf7c28977a3a1b75163861d0f3d44' }),
  ]),
} as const);

export const REFERENCE_PROBE_PLAN_RULES = Object.freeze([
  'input_invalid',
  'run_id_invalid',
  'intake_not_issued',
  'case_not_probe_target',
  'case_digest_mismatch',
  'repro_contract_digest_mismatch',
  'harness_not_accepted',
  'reference_snapshot_mismatch',
  'target_artifact_mismatch',
  'r1_bundle_mismatch',
  'scenario_mismatch',
  'runtime_profile_not_pinned',
  'selection_invalid',
  'selection_not_probe_target',
  'selection_more_than_one_trial',
  'probe_limits_invalid',
  'probe_limits_not_one_trial',
  'probe_limits_not_one_vm',
  'probe_limits_equal_draft_limits',
  'draft_refused',
  'draft_trial_not_found',
  'invocation_invalid',
  'plan_not_canonical',
] as const);
export type ReferenceProbePlanRule = (typeof REFERENCE_PROBE_PLAN_RULES)[number];

export interface ReferenceProbeSelection {
  readonly cell: string;
  readonly scenarioId: string;
  readonly trialNumber: number;
}

export interface ReferenceProbePlanInput {
  readonly runId: string;
  readonly intake: CaseIntake;
  readonly runtimeProfile: unknown;
  // Limits of the Four-Cell Plan Draft only (every trial of the case). Never the probe's limits.
  readonly draftLimits: FourCellPlanLimits;
  // Limits of the probe: maxTrials 1, maxVms 1.
  readonly probeLimits: FourCellPlanLimits;
  // The requested trials: exactly one, R1 x ctl-plain x trial 1.
  readonly selection: readonly ReferenceProbeSelection[];
}

export interface ReferenceProbePlan {
  readonly format: typeof REFERENCE_PROBE_PLAN_FORMAT;
  readonly purpose: typeof REFERENCE_PROBE_PURPOSE;
  readonly runId: string;
  readonly status: 'PROBE_PLAN';
  readonly executable: false;
  readonly executionStatus: 'NOT_RUN';
  readonly executionPermission: 'NOT_GRANTED';
  readonly verdict: 'NONE';
  readonly trialModel: 'FRESH_VM_PER_TRIAL';
  readonly case: { readonly caseId: string; readonly caseShape: string; readonly caseDigest: string; readonly reproContractDigest: string; readonly changeSetDigest: string };
  readonly harness: {
    readonly acceptanceDecisionId: string;
    readonly authoredBy: string;
    readonly licenseSpdx: string;
    readonly files: readonly { readonly path: string; readonly sha256: string }[];
  };
  readonly reference: { readonly referenceId: string; readonly snapshotDigest: string; readonly entry: string };
  readonly targetArtifact: { readonly name: string; readonly version: string; readonly targetArtifactDigest: string };
  readonly bundle: { readonly cell: 'R1'; readonly bundleDigest: string };
  readonly scenario: { readonly scenarioId: string; readonly scenarioNumber: number; readonly sha256: string; readonly inputDigest: string; readonly size: number };
  readonly trial: {
    readonly trialId: string;
    readonly resourceId: string;
    readonly vmName: string;
    readonly cell: 'R1';
    readonly scenarioId: string;
    readonly scenarioNumber: number;
    readonly trialNumber: number;
  };
  // The draft the trial was selected from (identity only; its limits are not the probe's).
  readonly draft: { readonly format: typeof FOUR_CELL_PLAN_FORMAT; readonly planDigest: string; readonly totalTrials: number; readonly runtimeProfileDigest: string };
  readonly invocation: Invocation;
  readonly runtime: { readonly kind: 'node'; readonly version: string };
  readonly limits: FourCellPlanLimits;
  readonly totals: { readonly trials: 1; readonly vms: 1; readonly requiredRunBudgetMs: number };
}

export type ReferenceProbePlanResult =
  | { readonly ok: true; readonly plan: ReferenceProbePlan; readonly planDigest: string }
  | { readonly ok: false; readonly rules: readonly ReferenceProbePlanRule[] };

const RUN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const LIMIT_KEYS = 'cpuPercent,diskMiB,graceMs,maxTrials,maxVms,memoryMiB,pids,runBudgetMs,stderrBytes,stdoutBytes,trialWallMs';
const ISSUED_PLANS = new WeakSet<object>();

const refuse = (rules: Iterable<ReferenceProbePlanRule>): ReferenceProbePlanResult => {
  const set = new Set(rules);
  return Object.freeze({ ok: false as const, rules: Object.freeze(REFERENCE_PROBE_PLAN_RULES.filter((r) => set.has(r))) });
};

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const k of Reflect.ownKeys(value)) deepFreeze((value as Record<string | symbol, unknown>)[k]);
  return Object.freeze(value);
}

const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

// True only for a plan issued by planReferenceProbe in this module instance (a copy or a look-alike is not issued).
export function isIssuedReferenceProbePlan(value: unknown): value is ReferenceProbePlan {
  return typeof value === 'object' && value !== null && ISSUED_PLANS.has(value);
}

// The per-trial part of plan limits, in TrialLimits form.
function trialPart(l: FourCellPlanLimits): TrialLimits {
  return { trialWallMs: l.trialWallMs, graceMs: l.graceMs, stdoutBytes: l.stdoutBytes, stderrBytes: l.stderrBytes, memoryMiB: l.memoryMiB, pids: l.pids, diskMiB: l.diskMiB, cpuPercent: l.cpuPercent };
}

// Probe limits: their own record (exact keys, plain data), exactly one trial and one VM, the shared per-trial rules
// (checkTrialLimits) and a run budget for one trial (checkFourCellPlanLimits with a trial count of 1).
export function checkReferenceProbeLimits(limits: unknown): readonly ReferenceProbePlanRule[] {
  if (!isPlainDataRecord(limits) || Object.keys(limits).sort().join(',') !== LIMIT_KEYS) return ['probe_limits_invalid'];
  const rules = new Set<ReferenceProbePlanRule>();
  if (limits.maxTrials !== REFERENCE_PROBE_MAX_TRIALS) rules.add('probe_limits_not_one_trial');
  if (limits.maxVms !== REFERENCE_PROBE_MAX_VMS) rules.add('probe_limits_not_one_vm');
  if (checkFourCellPlanLimits(1, limits).length > 0 || checkTrialLimits(trialPart(limits as unknown as FourCellPlanLimits)).length > 0) rules.add('probe_limits_invalid');
  return Object.freeze([...rules]);
}

function checkCase(intake: CaseIntake, rules: Set<ReferenceProbePlanRule>): void {
  const t = REFERENCE_PROBE_TARGET;
  if (intake.caseId !== t.caseId || intake.caseShape !== t.caseShape || intake.executionPermission !== 'NOT_GRANTED' || intake.source.kind !== 'authored_harness' ||
    intake.source.referenceId !== t.referenceId) rules.add('case_not_probe_target');
  if (intake.caseDigest !== t.caseDigest) rules.add('case_digest_mismatch');
  if (intake.reproContractDigest !== t.reproContractDigest) rules.add('repro_contract_digest_mismatch');
  // HD-0026-a: exactly the accepted harness files, author and licence, and the probe scenario is one of the accepted ones.
  const a = HD_0026_A_HARNESS_ACCEPTANCE;
  const files = harnessFiles(intake);
  const accepted = files !== undefined && canonicalJson(files) === canonicalJson(a.files) && intake.source.authorship?.authoredBy === a.authoredBy &&
    intake.source.license.spdx === a.licenseSpdx && (a.scenarios as readonly string[]).includes(t.scenarioId);
  if (!accepted) rules.add('harness_not_accepted');
  const app = intake.referenceApp;
  if (app.referenceId !== t.referenceId || app.snapshotDigest !== t.referenceAppSnapshotDigest || app.entry !== t.entry) rules.add('reference_snapshot_mismatch');
  const before = intake.dependencies.before;
  const after = intake.dependencies.after;
  if (after.name !== t.dependency.name || after.version !== t.dependency.version || after.targetArtifactDigest !== t.dependency.targetArtifactDigest ||
    before.name !== t.dependency.name || before.version !== t.dependency.beforeVersion) rules.add('target_artifact_mismatch');
  const r1 = intake.references.R1;
  if (r1.bundleDigest !== t.r1BundleDigest || canonicalSha256Digest(r1.bundle) !== r1.bundleDigest || r1.bundle.cell !== 'R1' || r1.bundle.side !== 'reference' ||
    r1.bundle.referenceAppSnapshotDigest !== t.referenceAppSnapshotDigest || r1.bundle.dependency.targetArtifactDigest !== t.dependency.targetArtifactDigest ||
    r1.bundle.dependency.version !== t.dependency.version) rules.add('r1_bundle_mismatch');
  const s = intake.scenarios.filter((x) => x.scenarioId === t.scenarioId);
  if (s.length !== 1 || !scenarioIsProbeInput(s[0]!)) rules.add('scenario_mismatch');
}

// The harness files of the reference application, sorted by path, with the SHA-256 of their bytes. Every file must
// also be the R1 bundle entry with the same digest and size (the bundle carries what the guest would install).
function harnessFiles(intake: CaseIntake): readonly { readonly path: string; readonly sha256: string }[] | undefined {
  const out: { path: string; sha256: string }[] = [];
  for (const f of intake.referenceApp.files) {
    const sha256 = sha256Hex(f.bytes);
    const e = intake.references.R1.bundle.entries.find((x) => x.guestPath === `/phantom/app/${f.path}`);
    if (e === undefined || e.type !== 'file' || e.sha256 !== sha256 || e.size !== f.bytes.length) return undefined;
    out.push({ path: f.path, sha256 });
  }
  return out.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
}

// The ctl-plain scenario file: its bytes, input digest and size, and exactly one item whose input is "abc".
function scenarioIsProbeInput(s: CaseIntake['scenarios'][number]): boolean {
  const t = REFERENCE_PROBE_TARGET;
  if (sha256Hex(s.bytes) !== t.scenarioSha256 || s.sha256 !== t.scenarioSha256 || s.inputDigest !== t.scenarioInputDigest) return false;
  let items: unknown;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(s.bytes);
    if (!text.endsWith('\n')) return false;
    items = JSON.parse(text.slice(0, -1));
  } catch {
    return false;
  }
  return canonicalJson(items) === canonicalJson([{ input: t.input }]);
}

function checkSelection(selection: unknown, rules: Set<ReferenceProbePlanRule>): void {
  if (!Array.isArray(selection) || selection.length === 0) {
    rules.add('selection_invalid');
    return;
  }
  if (selection.length > 1) rules.add('selection_more_than_one_trial');
  const t = REFERENCE_PROBE_TARGET;
  for (const s of selection) {
    if (!isPlainDataRecord(s) || Object.keys(s).sort().join(',') !== 'cell,scenarioId,trialNumber') rules.add('selection_invalid');
    else if (s.cell !== t.cell || s.scenarioId !== t.scenarioId || s.trialNumber !== t.trialNumber) rules.add('selection_not_probe_target');
  }
}

// Builds the one Reference Probe Plan. Refuses as a whole: no partial plan, no other trial.
export function planReferenceProbe(input: ReferenceProbePlanInput): ReferenceProbePlanResult {
  if (typeof input !== 'object' || input === null) return refuse(['input_invalid']);
  const rules = new Set<ReferenceProbePlanRule>();
  const { runId, intake, runtimeProfile, draftLimits, probeLimits, selection } = input;
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) rules.add('run_id_invalid');
  if (!isIssuedCaseIntake(intake)) return refuse([...rules, 'intake_not_issued']);
  checkCase(intake, rules);
  const profile = validateRuntimeProfile(runtimeProfile);
  if (!profile.ok || profile.value.runtime.kind !== 'node' || profile.value.runtime.version !== NODE_RUNTIME_PIN.version ||
    NODE_RUNTIME_PIN.version !== REFERENCE_PROBE_TARGET.nodeVersion) rules.add('runtime_profile_not_pinned');
  checkSelection(selection, rules);
  for (const r of checkReferenceProbeLimits(probeLimits)) rules.add(r);
  if (canonicalJson(probeLimits) !== undefined && canonicalJson(probeLimits) === canonicalJson(draftLimits)) rules.add('probe_limits_equal_draft_limits');
  if (rules.size > 0) return refuse(rules);

  // The existing Four-Cell Plan Draft of the whole case (its own limits), then the one planned trial in it.
  const draft = planFourCellDraft({ runId, intake, runtimeProfile, limits: draftLimits });
  if (!draft.ok) return refuse(['draft_refused']);
  const t = REFERENCE_PROBE_TARGET;
  const found = draft.plan.trials.filter((x) => x.cell === t.cell && x.scenarioId === t.scenarioId && x.trialNumber === t.trialNumber);
  const trial = found[0];
  if (found.length !== 1 || trial === undefined || trial.side !== 'reference' || trial.bundleDigest !== t.r1BundleDigest || trial.scenarioSha256 !== t.scenarioSha256 ||
    draft.plan.cells.R1.bundleDigest !== t.r1BundleDigest) return refuse(['draft_trial_not_found']);
  const scenario = draft.plan.scenarios.find((x) => x.scenarioId === t.scenarioId);
  const scenarioFile = intake.scenarios.find((x) => x.scenarioId === t.scenarioId);
  if (scenario === undefined || scenarioFile === undefined || scenario.scenarioNumber !== trial.scenarioNumber) return refuse(['draft_trial_not_found']);

  const inv = buildInvocation(intake.referenceApp.entry);
  const bundleFiles = intake.references.R1.bundle.entries.filter((e) => e.type === 'file').map((e) => e.guestPath);
  if (!inv.ok || validateInvocation(inv.invocation, bundleFiles).length > 0) return refuse(['invocation_invalid']);

  const l = probeLimits;
  const plan: ReferenceProbePlan = {
    format: REFERENCE_PROBE_PLAN_FORMAT,
    purpose: REFERENCE_PROBE_PURPOSE,
    runId,
    status: 'PROBE_PLAN',
    executable: false,
    executionStatus: 'NOT_RUN',
    executionPermission: 'NOT_GRANTED',
    verdict: 'NONE',
    trialModel: 'FRESH_VM_PER_TRIAL',
    case: { caseId: intake.caseId, caseShape: intake.caseShape as string, caseDigest: intake.caseDigest, reproContractDigest: intake.reproContractDigest, changeSetDigest: intake.changeSetDigest },
    harness: {
      acceptanceDecisionId: HD_0026_A_HARNESS_ACCEPTANCE.decisionId,
      authoredBy: HD_0026_A_HARNESS_ACCEPTANCE.authoredBy,
      licenseSpdx: HD_0026_A_HARNESS_ACCEPTANCE.licenseSpdx,
      files: harnessFiles(intake)!.map((f) => ({ path: f.path, sha256: f.sha256 })),
    },
    reference: { referenceId: intake.referenceApp.referenceId, snapshotDigest: intake.referenceApp.snapshotDigest, entry: intake.referenceApp.entry },
    targetArtifact: { name: intake.dependencies.after.name, version: intake.dependencies.after.version, targetArtifactDigest: intake.dependencies.after.targetArtifactDigest },
    bundle: { cell: 'R1', bundleDigest: intake.references.R1.bundleDigest },
    scenario: { scenarioId: scenario.scenarioId, scenarioNumber: scenario.scenarioNumber, sha256: scenario.scenarioSha256, inputDigest: scenario.inputDigest, size: scenarioFile.bytes.length },
    trial: { trialId: trial.trialId, resourceId: trial.resourceId, vmName: trial.vmName, cell: 'R1', scenarioId: trial.scenarioId, scenarioNumber: trial.scenarioNumber, trialNumber: trial.trialNumber },
    draft: { format: draft.plan.format, planDigest: draft.planDigest, totalTrials: draft.plan.totals.trials, runtimeProfileDigest: draft.plan.bindings.runtimeProfileDigest },
    invocation: { argv: [...inv.invocation.argv] as unknown as Invocation['argv'], cwd: inv.invocation.cwd, env: { ...inv.invocation.env } },
    runtime: { kind: 'node', version: NODE_RUNTIME_PIN.version },
    limits: {
      trialWallMs: l.trialWallMs, graceMs: l.graceMs, stdoutBytes: l.stdoutBytes, stderrBytes: l.stderrBytes, memoryMiB: l.memoryMiB, pids: l.pids,
      diskMiB: l.diskMiB, cpuPercent: l.cpuPercent, maxVms: l.maxVms, maxTrials: l.maxTrials, runBudgetMs: l.runBudgetMs,
    },
    totals: { trials: 1, vms: 1, requiredRunBudgetMs: l.trialWallMs + l.graceMs },
  };
  const planDigest = canonicalSha256Digest(plan);
  if (planDigest === undefined) return refuse(['plan_not_canonical']);
  const frozen = deepFreeze(plan);
  ISSUED_PLANS.add(frozen);
  return Object.freeze({ ok: true as const, plan: frozen, planDigest });
}

// Re-computes the digest of an issued plan. Anything else (a copy, an edited object, another digest) is refused.
export function checkReferenceProbePlan(plan: unknown, planDigest: unknown): readonly string[] {
  if (!isIssuedReferenceProbePlan(plan)) return ['plan_not_issued'];
  return canonicalSha256Digest(plan) === planDigest ? [] : ['plan_digest_mismatch'];
}
