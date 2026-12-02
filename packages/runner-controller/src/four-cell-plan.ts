// HD-0023 T1: Four-Cell Plan Draft. From an issued Case Intake, a Runtime Profile and the authorized Runner limits, the
// deterministic trial plan of the four cells:
//   R0  Reference Before  the R0 Reference Bundle (ChangeSet before side)
//   R1  Reference After   the R1 Reference Bundle (ChangeSet after side)
//   P0  CANDIDATE_REQUIRED a phantom built for the before side (Engine, T2)
//   P1  CANDIDATE_REQUIRED P0 with the same ChangeSet applied (never generated separately)
// The draft is data. It is never executable (executable=false, executionStatus=NOT_RUN): no VM, no command, no Agent
// Request, no Candidate is produced, and nothing is started. The identities follow the existing Runner rules so that a
// later run plan names the same trials: trial order scenario -> cell (CELLS order) -> trial number, trial id
// `<runId>-<cell>-s<scenario>-t<n>`, resource id `<runId>-trial-<index>` (controller-core.ts) and the derived VM name
// (lima-command.ts vmNameFor). The limits are those of a Candidate run plan (candidate-run-orchestrator.ts
// checkPlanLimits; the per-trial part is checkTrialLimits, reused). A plan above any limit is refused as a whole.
import { createHash } from 'node:crypto';
import {
  CELLS,
  checkRuntimeProfileUsability,
  validateCandidate,
  validateRuntimeProfile,
  type Cell,
} from '@phantom-repro/verifier-core';
import { isIssuedCaseIntake, type CaseIntake } from './case-intake.ts';
import { canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import { checkRunnerContractCompatibility } from './candidate-contract-compat.ts';
import { checkTrialLimits, type TrialLimits } from './candidate-guest-agent.ts';
import { buildInvocation } from './candidate-invocation.ts';
import { buildPhantomBundle, buildReferenceBundle } from './candidate-runtime-bundle.ts';
import type { AuthorizedLimits } from './candidate-run-orchestrator.ts';
import { vmNameFor } from './lima-command.ts';

export const FOUR_CELL_PLAN_FORMAT = 'phantom-repro/four-cell-plan-draft/v1' as const;
export const CANDIDATE_REQUIRED = 'CANDIDATE_REQUIRED' as const;
// A ceiling of the draft itself, independent of the caller's limits: no plan larger than this is ever built.
export const FOUR_CELL_PLAN_HARD_MAX_TRIALS = 1024;

export const FOUR_CELL_PLAN_REASONS = Object.freeze([
  'input_invalid',
  'run_id_invalid',
  'intake_not_issued',
  'reference_bundle_digest_mismatch',
  'runtime_profile_invalid',
  'runtime_not_supported',
  'runtime_profile_not_supported',
  'runtime_feature_missing',
  'runtime_profile_not_usable',
  'contract_not_runnable',
  'cell_without_trials',
  'limits_invalid',
  'plan_exceeds_authorized_trials',
  'plan_exceeds_authorized_vms',
  'plan_exceeds_run_budget',
  'plan_exceeds_hard_trial_ceiling',
  'trial_id_invalid',
  'plan_not_canonical',
  // T2: binding the Phantom Engine P0 / P1 Candidates to the draft.
  'draft_not_issued',
  'draft_digest_mismatch',
  'draft_case_mismatch',
  'candidate_input_invalid',
  'candidate_manifest_digest_mismatch',
  'candidate_file_mismatch',
  'candidate_digest_mismatch',
  'candidate_case_mismatch',
  'candidate_dependency_mismatch',
  'candidate_entry_not_allowed',
  'p1_not_derived_from_p0',
  'phantom_bundle_invalid',
  'reference_bundle_recheck_failed',
] as const);
export type FourCellPlanReason = (typeof FOUR_CELL_PLAN_REASONS)[number];

export interface FourCellPlanError {
  readonly code: FourCellPlanReason;
  readonly at: string;
  readonly rule?: string;
}

// Structurally the Candidate run plan limits (AuthorizedLimits): the per-trial limits plus maxVms, maxTrials, runBudgetMs.
export type FourCellPlanLimits = AuthorizedLimits;

export interface FourCellPlanInput {
  readonly runId: string;
  readonly intake: CaseIntake;
  readonly runtimeProfile: unknown;
  readonly limits: FourCellPlanLimits;
}

export interface PlannedDependency {
  readonly name: string;
  readonly version: string;
  readonly targetArtifactDigest: string;
}

export interface ReferenceCellPlan {
  readonly cell: 'R0' | 'R1';
  readonly role: 'REFERENCE_BEFORE' | 'REFERENCE_AFTER';
  readonly side: 'reference';
  readonly status: 'REFERENCE_BUNDLE_READY';
  readonly bundleDigest: string;
  readonly referenceAppSnapshotDigest: string;
  readonly entry: string;
  readonly dependency: PlannedDependency;
}

export interface P0CellPlan {
  readonly cell: 'P0';
  readonly role: 'PHANTOM_BEFORE';
  readonly side: 'phantom';
  readonly status: typeof CANDIDATE_REQUIRED;
  readonly requirement: {
    // What a Candidate must satisfy before it can be bound to P0 (T2). Nothing here is a Candidate.
    readonly dependency: PlannedDependency;
    readonly mustNotContainReferenceApp: true;
    readonly reproContractDigest: string;
  };
}

export interface P1CellPlan {
  readonly cell: 'P1';
  readonly role: 'PHANTOM_AFTER';
  readonly side: 'phantom';
  readonly status: typeof CANDIDATE_REQUIRED;
  readonly requirement: {
    readonly derivation: {
      readonly rule: 'apply_same_change_set_to_p0';
      readonly fromCell: 'P0';
      readonly changeSetDigest: string;
      readonly beforeArtifactDigest: string;
      readonly afterArtifactDigest: string;
      readonly applicationScope: readonly string[];
    };
    readonly dependency: PlannedDependency;
    readonly mustNotContainReferenceApp: true;
  };
}

export interface PlannedScenario {
  readonly scenarioNumber: number;
  readonly scenarioId: string;
  readonly inputDigest: string;
  readonly scenarioSha256: string;
}

export type PlannedTrialDraft =
  | {
      readonly trialId: string;
      readonly resourceId: string;
      readonly vmName: string;
      readonly cell: 'R0' | 'R1';
      readonly side: 'reference';
      readonly scenarioId: string;
      readonly scenarioNumber: number;
      readonly trialNumber: number;
      readonly scenarioSha256: string;
      readonly bundleDigest: string;
      readonly executionStatus: 'NOT_RUN';
    }
  | {
      readonly trialId: string;
      readonly resourceId: string;
      readonly vmName: string;
      readonly cell: 'P0' | 'P1';
      readonly side: 'phantom';
      readonly scenarioId: string;
      readonly scenarioNumber: number;
      readonly trialNumber: number;
      readonly scenarioSha256: string;
      readonly candidateStatus: typeof CANDIDATE_REQUIRED;
      readonly executionStatus: 'NOT_RUN';
    };

export interface FourCellPlanDraft {
  readonly format: typeof FOUR_CELL_PLAN_FORMAT;
  readonly runId: string;
  readonly caseId: string;
  readonly caseDigest: string;
  readonly profile: string;
  readonly status: 'DRAFT';
  readonly executable: false;
  readonly executionStatus: 'NOT_RUN';
  readonly trialModel: 'FRESH_VM_PER_TRIAL';
  readonly bindings: {
    readonly reproContractDigest: string;
    readonly changeSetDigest: string;
    readonly runtimeProfileDigest: string;
    readonly referenceAppSnapshotDigest: string;
  };
  readonly cells: { readonly R0: ReferenceCellPlan; readonly R1: ReferenceCellPlan; readonly P0: P0CellPlan; readonly P1: P1CellPlan };
  readonly scenarios: readonly PlannedScenario[];
  readonly trials: readonly PlannedTrialDraft[];
  readonly limits: FourCellPlanLimits;
  readonly totals: {
    readonly trials: number;
    readonly vms: number;
    readonly trialsByCell: Readonly<Record<Cell, number>>;
    readonly requiredRunBudgetMs: number;
  };
}

export type FourCellPlanResult =
  | { readonly ok: true; readonly plan: FourCellPlanDraft; readonly planDigest: string }
  | { readonly ok: false; readonly errors: readonly FourCellPlanError[] };

const RUN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
// Drafts issued by planFourCellDraft in this module instance; only these can be bound.
const ISSUED_DRAFTS = new WeakSet<object>();
const TRIAL_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const RULE = /^[a-z0-9_]{1,64}$/;
const LIMIT_KEYS = 'cpuPercent,diskMiB,graceMs,maxTrials,maxVms,memoryMiB,pids,runBudgetMs,stderrBytes,stdoutBytes,trialWallMs';

function refuse(errors: readonly FourCellPlanError[]): FourCellPlanResult {
  const seen = new Set<string>();
  const unique = errors.filter((e) => {
    const k = `${e.code}\u0000${e.at}\u0000${e.rule ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return Object.freeze({ ok: false as const, errors: Object.freeze(unique.map((e) => Object.freeze({ ...e }))) });
}

const err = (code: FourCellPlanReason, at: string, rule?: string): FourCellPlanError => {
  const r = rule?.split(':')[0];
  return r !== undefined && RULE.test(r) ? { code, at, rule: r } : { code, at };
};

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const k of Reflect.ownKeys(value)) deepFreeze((value as Record<string | symbol, unknown>)[k]);
  return Object.freeze(value);
}

// The plan-level limits of a Candidate run plan (the same rules as candidate-run-orchestrator.ts checkPlanLimits; that
// module is not imported here because its import graph reaches file-reading modules). A test checks both agree.
export function checkFourCellPlanLimits(trialCount: number, limits: unknown): readonly FourCellPlanError[] {
  if (!isPlainDataRecord(limits) || Object.keys(limits).sort().join(',') !== LIMIT_KEYS) return [err('limits_invalid', '/limits')];
  const l = limits;
  const trial: TrialLimits = {
    trialWallMs: l.trialWallMs as number, graceMs: l.graceMs as number, stdoutBytes: l.stdoutBytes as number, stderrBytes: l.stderrBytes as number,
    memoryMiB: l.memoryMiB as number, pids: l.pids as number, diskMiB: l.diskMiB as number, cpuPercent: l.cpuPercent as number,
  };
  const errors: FourCellPlanError[] = checkTrialLimits(trial).map((rule) => err('limits_invalid', '/limits', rule));
  const int = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  if (!int(l.maxTrials) || trialCount > l.maxTrials) errors.push(err('plan_exceeds_authorized_trials', '/limits/maxTrials'));
  if (!int(l.maxVms) || trialCount > l.maxVms) errors.push(err('plan_exceeds_authorized_vms', '/limits/maxVms'));
  const perTrial = int(l.trialWallMs) && int(l.graceMs) ? l.trialWallMs + l.graceMs : undefined;
  if (!int(l.runBudgetMs) || perTrial === undefined || l.runBudgetMs < trialCount * perTrial) errors.push(err('plan_exceeds_run_budget', '/limits/runBudgetMs'));
  if (trialCount > FOUR_CELL_PLAN_HARD_MAX_TRIALS) errors.push(err('plan_exceeds_hard_trial_ceiling', '/limits'));
  return Object.freeze(errors);
}

export function planFourCellDraft(input: FourCellPlanInput): FourCellPlanResult {
  if (typeof input !== 'object' || input === null) return refuse([err('input_invalid', '')]);
  const errors: FourCellPlanError[] = [];
  const { runId, intake, runtimeProfile, limits } = input;
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) errors.push(err('run_id_invalid', '/runId'));
  // Only an intake issued by intakeCasePackage; its bundles are re-hashed (a frozen object, checked once more).
  if (!isIssuedCaseIntake(intake)) return refuse([...errors, err('intake_not_issued', '/intake')]);
  for (const cell of ['R0', 'R1'] as const) {
    const r = intake.references[cell];
    if (r.bundle.cell !== cell || r.bundle.side !== 'reference' || canonicalSha256Digest(r.bundle) !== r.bundleDigest) errors.push(err('reference_bundle_digest_mismatch', `/intake/references/${cell}`));
  }

  // Runtime Profile: Task A validation, the Runner's contract compatibility (engagement method, extractor registry),
  // a supported Node runtime with ES modules, and the repository's Measured PASS rule.
  const profile = validateRuntimeProfile(runtimeProfile);
  let runtimeProfileDigest: string | undefined;
  if (!profile.ok) for (const issue of profile.issues) errors.push(err('runtime_profile_invalid', `/runtimeProfile${issue.path}`, issue.rule));
  else {
    const p = profile.value;
    runtimeProfileDigest = p.digest;
    if (p.runtime.kind !== 'node') errors.push(err('runtime_not_supported', '/runtimeProfile/runtime/kind'));
    if (p.supportStatus !== 'supported') errors.push(err('runtime_profile_not_supported', '/runtimeProfile/supportStatus'));
    if (!p.supportedFeatures.includes('esm')) errors.push(err('runtime_feature_missing', '/runtimeProfile/supportedFeatures'));
    const usable = checkRuntimeProfileUsability(p);
    if (!usable.usable) errors.push(err('runtime_profile_not_usable', '/runtimeProfile', usable.rule));
    const compat = checkRunnerContractCompatibility(p, intake.reproContract);
    if (!compat.ok) for (const rule of compat.rules) errors.push(err('contract_not_runnable', '/runtimeProfile', rule));
  }

  // Trial counts from the contract; every cell must have trials. Counted before anything is built.
  const contract = intake.reproContract;
  const byCell = { R0: 0, R1: 0, P0: 0, P1: 0 } as Record<Cell, number>;
  let total = 0;
  for (const s of contract.scenarios)
    for (const cell of CELLS) {
      const n = s.trials[cell] ?? 0;
      if (!Number.isSafeInteger(n) || n < 0) {
        errors.push(err('input_invalid', '/intake/reproContract/scenarios'));
        continue;
      }
      byCell[cell] += n;
      total += n;
    }
  for (const cell of CELLS) if (byCell[cell] === 0) errors.push(err('cell_without_trials', `/cells/${cell}`));
  errors.push(...checkFourCellPlanLimits(total, limits));
  if (errors.length > 0 || runtimeProfileDigest === undefined) return refuse(errors);

  const before = intake.dependencies.before;
  const after = intake.dependencies.after;
  const dep = (d: typeof before): PlannedDependency => ({ name: d.name, version: d.version, targetArtifactDigest: d.targetArtifactDigest });
  const snapshot = intake.referenceApp.snapshotDigest;
  const cells: FourCellPlanDraft['cells'] = {
    R0: { cell: 'R0', role: 'REFERENCE_BEFORE', side: 'reference', status: 'REFERENCE_BUNDLE_READY', bundleDigest: intake.references.R0.bundleDigest, referenceAppSnapshotDigest: snapshot, entry: intake.referenceApp.entry, dependency: dep(before) },
    R1: { cell: 'R1', role: 'REFERENCE_AFTER', side: 'reference', status: 'REFERENCE_BUNDLE_READY', bundleDigest: intake.references.R1.bundleDigest, referenceAppSnapshotDigest: snapshot, entry: intake.referenceApp.entry, dependency: dep(after) },
    P0: { cell: 'P0', role: 'PHANTOM_BEFORE', side: 'phantom', status: CANDIDATE_REQUIRED, requirement: { dependency: dep(before), mustNotContainReferenceApp: true, reproContractDigest: intake.reproContractDigest } },
    P1: {
      cell: 'P1', role: 'PHANTOM_AFTER', side: 'phantom', status: CANDIDATE_REQUIRED,
      requirement: {
        derivation: {
          rule: 'apply_same_change_set_to_p0', fromCell: 'P0', changeSetDigest: intake.changeSetDigest,
          beforeArtifactDigest: intake.changeSet.beforeArtifactDigest, afterArtifactDigest: intake.changeSet.afterArtifactDigest,
          applicationScope: [...intake.changeSet.applicationScope],
        },
        dependency: dep(after),
        mustNotContainReferenceApp: true,
      },
    },
  };
  const scenarios: PlannedScenario[] = intake.scenarios.map((s, i) => ({ scenarioNumber: i + 1, scenarioId: s.scenarioId, inputDigest: s.inputDigest, scenarioSha256: s.sha256 }));
  const trials: PlannedTrialDraft[] = [];
  let trialIndex = 0;
  contract.scenarios.forEach((scenario, si) => {
    const planned = scenarios[si];
    if (planned === undefined || planned.scenarioId !== scenario.scenarioId) {
      errors.push(err('input_invalid', `/intake/scenarios/${si}`));
      return;
    }
    for (const cell of CELLS)
      for (let n = 1; n <= (scenario.trials[cell] ?? 0); n += 1) {
        const trialId = `${runId}-${cell.toLowerCase()}-s${si + 1}-t${n}`;
        if (!TRIAL_ID.test(trialId)) errors.push(err('trial_id_invalid', '/runId'));
        const resourceId = `${runId}-trial-${trialIndex}`;
        trialIndex += 1;
        const common = { trialId, resourceId, vmName: vmNameFor(resourceId), scenarioId: scenario.scenarioId, scenarioNumber: si + 1, trialNumber: n, scenarioSha256: planned.scenarioSha256 };
        trials.push(cell === 'R0' || cell === 'R1'
          ? { ...common, cell, side: 'reference' as const, bundleDigest: cells[cell].bundleDigest, executionStatus: 'NOT_RUN' as const }
          : { ...common, cell, side: 'phantom' as const, candidateStatus: CANDIDATE_REQUIRED, executionStatus: 'NOT_RUN' as const });
      }
  });
  if (errors.length > 0) return refuse(errors);
  const l = limits as FourCellPlanLimits;
  const plan: FourCellPlanDraft = {
    format: FOUR_CELL_PLAN_FORMAT,
    runId,
    caseId: intake.caseId,
    caseDigest: intake.caseDigest,
    profile: intake.profile,
    status: 'DRAFT',
    executable: false,
    executionStatus: 'NOT_RUN',
    trialModel: 'FRESH_VM_PER_TRIAL',
    bindings: { reproContractDigest: intake.reproContractDigest, changeSetDigest: intake.changeSetDigest, runtimeProfileDigest, referenceAppSnapshotDigest: snapshot },
    cells,
    scenarios,
    trials,
    limits: {
      trialWallMs: l.trialWallMs, graceMs: l.graceMs, stdoutBytes: l.stdoutBytes, stderrBytes: l.stderrBytes, memoryMiB: l.memoryMiB, pids: l.pids,
      diskMiB: l.diskMiB, cpuPercent: l.cpuPercent, maxVms: l.maxVms, maxTrials: l.maxTrials, runBudgetMs: l.runBudgetMs,
    },
    totals: { trials: total, vms: total, trialsByCell: { ...byCell }, requiredRunBudgetMs: total * (l.trialWallMs + l.graceMs) },
  };
  // The Plan Digest is the canonical digest of the whole draft (data only: a value outside the canonical subset fails).
  const planDigest = canonicalSha256Digest(plan);
  if (planDigest === undefined) return refuse([err('plan_not_canonical', '')]);
  const frozen = deepFreeze(plan);
  ISSUED_DRAFTS.add(frozen);
  return Object.freeze({ ok: true as const, plan: frozen, planDigest });
}

// --- T2: binding the Phantom Engine Candidates ------------------------------------------------------------------------
// The Engine (packages/candidate-generator phantom-engine.ts) produces P0 and P1 = P0 + ChangeSet. The Runner does not
// import the Engine (only candidate-handoff.ts may import the generator); it receives the Candidates as data and re-checks
// every claim independently before binding them:
//   identity     manifest digest (canonical JSON), file bytes = manifest, Task A Candidate valid and listing the same
//                files, one Candidate digest everywhere
//   case         the manifest names this case digest, contract, ChangeSet and reference application snapshot
//   dependency   P0 pins the ChangeSet before side, P1 the after side
//   derivation   P1 is P0 with the ChangeSet applied: same files, byte-identical except package.json, whose only
//                difference is the target dependency version (before -> after)
//   bundles      the P0 / P1 phantom bundles (existing Stage 2A rule: no reference application file may enter, no
//                node_modules shadowing, exact dependency); the R0 / R1 bundles rebuilt with the Candidate files excluded
//                must still have the draft digests
// The bound plan stays a non-executable record: executable=false, executionStatus=NOT_RUN, no command, no Agent Request.

export const FOUR_CELL_PLAN_BOUND_FORMAT = 'phantom-repro/four-cell-plan/v1' as const;
export const CANDIDATE_BOUND = 'CANDIDATE_BOUND' as const;
const PHANTOM_MANIFEST_FORMAT = 'phantom-repro/phantom-engine-candidate/v1';
// Above the Engine's own static policy limits (32 files, 64 KiB each): a larger Candidate is refused before it is hashed.
export const BIND_LIMITS = Object.freeze({ maxFiles: 64, maxFileBytes: 1024 * 1024 });

export interface PhantomCandidateInput {
  readonly cell: 'P0' | 'P1';
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly manifest: unknown;
  readonly manifestDigest: string;
  readonly candidate: unknown;
  readonly candidateDigest: string;
}

export interface BindCandidatesInput {
  readonly draft: FourCellPlanDraft;
  readonly draftDigest: string;
  readonly intake: CaseIntake;
  readonly candidates: { readonly P0: PhantomCandidateInput; readonly P1: PhantomCandidateInput };
}

export interface BoundPhantomCell {
  readonly cell: 'P0' | 'P1';
  readonly role: 'PHANTOM_BEFORE' | 'PHANTOM_AFTER';
  readonly side: 'phantom';
  readonly status: typeof CANDIDATE_BOUND;
  readonly candidateId: string;
  readonly candidateDigest: string;
  readonly manifestDigest: string;
  readonly bundleDigest: string;
  readonly entry: string;
  readonly dependency: PlannedDependency;
  readonly derivation:
    | { readonly rule: 'generated_from_relation'; readonly relationDigest: string }
    | { readonly rule: 'apply_same_change_set_to_p0'; readonly fromCell: 'P0'; readonly fromCandidateDigest: string; readonly changeSetDigest: string; readonly changedFiles: readonly string[] };
}

export type BoundTrial =
  | Extract<PlannedTrialDraft, { readonly side: 'reference' }>
  | (Omit<Extract<PlannedTrialDraft, { readonly side: 'phantom' }>, 'candidateStatus'> & { readonly candidateStatus: typeof CANDIDATE_BOUND; readonly candidateDigest: string; readonly bundleDigest: string });

export interface FourCellPlan extends Omit<FourCellPlanDraft, 'format' | 'status' | 'cells' | 'trials'> {
  readonly format: typeof FOUR_CELL_PLAN_BOUND_FORMAT;
  readonly status: 'CANDIDATES_BOUND';
  readonly draftPlanDigest: string;
  readonly engine: { readonly engineId: string; readonly engineVersion: string; readonly codeDigest: string; readonly relationDigest: string };
  readonly cells: { readonly R0: ReferenceCellPlan; readonly R1: ReferenceCellPlan; readonly P0: BoundPhantomCell; readonly P1: BoundPhantomCell };
  readonly trials: readonly BoundTrial[];
}

export type BindCandidatesResult =
  | { readonly ok: true; readonly plan: FourCellPlan; readonly planDigest: string }
  | { readonly ok: false; readonly errors: readonly FourCellPlanError[] };

const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const SHA = /^[0-9a-f]{64}$/;
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | undefined => (isPlainDataRecord(v) ? v : undefined);

// Order-independent JSON text of parsed JSON (records with sorted keys).
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isPlainDataRecord(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

interface CheckedCandidate {
  readonly cell: 'P0' | 'P1';
  readonly candidateId: string;
  readonly candidateDigest: string;
  readonly manifestDigest: string;
  readonly entry: string;
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly manifestFiles: readonly { readonly path: string; readonly sha256: string; readonly bytes: number }[];
  readonly manifest: Rec;
}

function checkCandidate(errors: FourCellPlanError[], cell: 'P0' | 'P1', input: unknown, intake: CaseIntake): CheckedCandidate | undefined {
  const at = `/candidates/${cell}`;
  const c = rec(input);
  if (c === undefined || c.cell !== cell || !Array.isArray(c.files) || typeof c.manifestDigest !== 'string' || typeof c.candidateDigest !== 'string') {
    errors.push(err('candidate_input_invalid', at));
    return undefined;
  }
  const m = rec(c.manifest);
  if (m === undefined || canonicalSha256Digest(m) !== c.manifestDigest) {
    errors.push(err('candidate_manifest_digest_mismatch', `${at}/manifestDigest`));
    return undefined;
  }
  if (m.manifestFormat !== PHANTOM_MANIFEST_FORMAT || m.cell !== cell || typeof m.candidateId !== 'string' || typeof m.entrypoint !== 'string' || !Array.isArray(m.files)) {
    errors.push(err('candidate_input_invalid', `${at}/manifest`));
    return undefined;
  }
  // Files = manifest, byte for byte (copied: the caller's buffers are not kept).
  const manifestFiles: { path: string; sha256: string; bytes: number }[] = [];
  for (const [i, e] of (m.files as unknown[]).entries()) {
    const r = rec(e);
    if (r === undefined || typeof r.path !== 'string' || typeof r.sha256 !== 'string' || !SHA.test(r.sha256) || typeof r.bytes !== 'number' || !Number.isSafeInteger(r.bytes)) {
      errors.push(err('candidate_input_invalid', `${at}/manifest/files/${i}`));
      return undefined;
    }
    manifestFiles.push({ path: r.path, sha256: r.sha256, bytes: r.bytes });
  }
  const files: { path: string; bytes: Uint8Array }[] = [];
  if (c.files.length === 0 || c.files.length > BIND_LIMITS.maxFiles || manifestFiles.length > BIND_LIMITS.maxFiles) {
    errors.push(err('candidate_input_invalid', `${at}/files`));
    return undefined;
  }
  for (const [i, f] of (c.files as unknown[]).entries()) {
    const r = rec(f);
    if (r === undefined || typeof r.path !== 'string' || !(r.bytes instanceof Uint8Array) || r.bytes.length > BIND_LIMITS.maxFileBytes) {
      errors.push(err('candidate_input_invalid', `${at}/files/${i}`));
      return undefined;
    }
    files.push({ path: r.path, bytes: new Uint8Array(r.bytes) });
  }
  const listed = new Map(manifestFiles.map((f) => [f.path, f] as const));
  if (files.length !== manifestFiles.length || listed.size !== manifestFiles.length || new Set(files.map((f) => f.path)).size !== files.length) errors.push(err('candidate_file_mismatch', `${at}/files`));
  files.forEach((f, i) => {
    const e = listed.get(f.path);
    if (e === undefined || sha256Of(f.bytes) !== e.sha256 || f.bytes.length !== e.bytes) errors.push(err('candidate_file_mismatch', `${at}/files/${i}`));
  });
  // One Candidate digest: the Task A Candidate (validated, self digest), the manifest and the input.
  const candidate = validateCandidate(c.candidate);
  if (!candidate.ok) errors.push(err('candidate_digest_mismatch', `${at}/candidate`));
  else {
    const k = candidate.value;
    const a = k.files.map((f) => `${f.path} ${f.digest}`).sort().join('\n');
    const b = manifestFiles.map((f) => `${f.path} sha256:${f.sha256}`).sort().join('\n');
    if (k.digest !== c.candidateDigest || m.candidateDigest !== c.candidateDigest || a !== b || k.candidateId !== m.candidateId || k.candidateOrigin !== 'generated')
      errors.push(err('candidate_digest_mismatch', `${at}/candidateDigest`));
    if (k.sourceInputSnapshotDigest !== intake.referenceApp.snapshotDigest) errors.push(err('candidate_case_mismatch', `${at}/candidate`));
  }
  // The case this Candidate was made from.
  const p = rec(m.provenance);
  if (p === undefined || p.caseDigest !== intake.caseDigest || p.caseId !== intake.caseId || p.reproContractDigest !== intake.reproContractDigest ||
    p.changeSetDigest !== intake.changeSetDigest || p.referenceAppSnapshotDigest !== intake.referenceApp.snapshotDigest || p.referenceTextPassedToGenerator !== false || p.profile !== intake.profile)
    errors.push(err('candidate_case_mismatch', `${at}/manifest/provenance`));
  const side = cell === 'P0' ? intake.dependencies.before : intake.dependencies.after;
  const d = rec(m.dependency);
  if (d === undefined || d.name !== side.name || d.version !== side.version || d.artifactDigest !== side.targetArtifactDigest || d.vendored !== false)
    errors.push(err('candidate_dependency_mismatch', `${at}/manifest/dependency`));
  if (!buildInvocation(m.entrypoint).ok || !listed.has(m.entrypoint)) errors.push(err('candidate_entry_not_allowed', `${at}/manifest/entrypoint`));
  return { cell, candidateId: m.candidateId, candidateDigest: c.candidateDigest, manifestDigest: c.manifestDigest, entry: m.entrypoint, files, manifestFiles, manifest: m };
}

// P1 = P0 + ChangeSet, re-derived here from the bytes.
function checkDerivation(errors: FourCellPlanError[], p0: CheckedCandidate, p1: CheckedCandidate, intake: CaseIntake): void {
  const at = '/candidates/P1';
  const fail = (where: string) => errors.push(err('p1_not_derived_from_p0', `${at}${where}`));
  const d = rec(p1.manifest.derivation);
  if (d === undefined || d.rule !== 'apply_same_change_set_to_p0' || d.fromCell !== 'P0' || d.fromCandidateDigest !== p0.candidateDigest || d.fromManifestDigest !== p0.manifestDigest ||
    d.changeSetDigest !== intake.changeSetDigest) fail('/manifest/derivation');
  const d0 = rec(p0.manifest.derivation);
  if (d0 === undefined || d0.rule !== 'generated_from_relation') errors.push(err('candidate_input_invalid', '/candidates/P0/manifest/derivation'));
  const paths = (c: CheckedCandidate) => c.files.map((f) => f.path).sort().join('\n');
  if (paths(p0) !== paths(p1)) { fail('/files'); return; }
  const name = intake.dependencies.before.name;
  for (const f of p0.files) {
    const g = p1.files.find((x) => x.path === f.path)!;
    if (f.path !== 'package.json') {
      if (sha256Of(f.bytes) !== sha256Of(g.bytes)) fail('/files');
      continue;
    }
    const a = rec(parseJson(f.bytes));
    const b = rec(parseJson(g.bytes));
    const deps = (x: Rec | undefined) => rec(x?.dependencies);
    if (a === undefined || b === undefined || stableJson(deps(a)) !== stableJson({ [name]: intake.changeSet.beforeVersion }) ||
      stableJson(deps(b)) !== stableJson({ [name]: intake.changeSet.afterVersion })) { fail('/files'); continue; }
    const { dependencies: _a, ...restA } = a;
    const { dependencies: _b, ...restB } = b;
    if (stableJson(restA) !== stableJson(restB)) fail('/files');
  }
  // Everything else in the manifest is P0's (cell, ids, files, dependency side, derivation and digest aside).
  const strip = (m: Rec) => {
    const { cell: _c, candidateId: _i, files: _f, dependency: _d, derivation: _v, candidateDigest: _g, ...rest } = m;
    return stableJson(rest);
  };
  if (strip(p0.manifest) !== strip(p1.manifest)) fail('/manifest');
}

export function bindCandidatesToPlan(input: BindCandidatesInput): BindCandidatesResult {
  if (typeof input !== 'object' || input === null) return refuse([err('input_invalid', '')]) as BindCandidatesResult;
  const { draft, draftDigest, intake, candidates } = input;
  if (typeof draft !== 'object' || draft === null || !ISSUED_DRAFTS.has(draft)) return refuse([err('draft_not_issued', '/draft')]) as BindCandidatesResult;
  if (canonicalSha256Digest(draft) !== draftDigest) return refuse([err('draft_digest_mismatch', '/draftDigest')]) as BindCandidatesResult;
  if (!isIssuedCaseIntake(intake)) return refuse([err('intake_not_issued', '/intake')]) as BindCandidatesResult;
  if (draft.caseDigest !== intake.caseDigest || draft.bindings.changeSetDigest !== intake.changeSetDigest) return refuse([err('draft_case_mismatch', '/draft/caseDigest')]) as BindCandidatesResult;
  const errors: FourCellPlanError[] = [];
  const c = rec(candidates);
  if (c === undefined) return refuse([err('candidate_input_invalid', '/candidates')]) as BindCandidatesResult;
  const p0 = checkCandidate(errors, 'P0', c.P0, intake);
  const p1 = checkCandidate(errors, 'P1', c.P1, intake);
  if (p0 === undefined || p1 === undefined || errors.length > 0) return refuse(errors) as BindCandidatesResult;
  checkDerivation(errors, p0, p1, intake);
  // The limits of the draft still hold for the bound plan (nothing is added).
  errors.push(...checkFourCellPlanLimits(draft.totals.trials, draft.limits));
  if (errors.length > 0) return refuse(errors) as BindCandidatesResult;

  // Phantom bundles (existing Stage 2A rule) and the R0 / R1 bundles re-checked against the Candidate files.
  const referenceExclusions = intake.referenceApp.files.map((f) => sha256Of(f.bytes));
  const bundleDigests: Partial<Record<'P0' | 'P1', string>> = {};
  for (const k of [p0, p1]) {
    const dep = k.cell === 'P0' ? intake.dependencies.before : intake.dependencies.after;
    const r = buildPhantomBundle({
      cell: k.cell,
      candidate: { manifestDigest: k.manifestDigest, candidateDigest: k.candidateDigest, files: k.files, manifestFiles: k.manifestFiles, dependencyNames: [dep.name] },
      dependency: { manifest: dep.manifest, files: dep.files },
      expected: { name: dep.name, version: dep.version, targetArtifactDigest: dep.targetArtifactDigest },
      referenceExclusions,
    });
    if (!r.ok) for (const rule of r.rules) errors.push(err('phantom_bundle_invalid', `/cells/${k.cell}`, rule));
    else bundleDigests[k.cell] = r.bundleDigest;
  }
  const candidateExclusions = [...new Set([...p0.files, ...p1.files].map((f) => sha256Of(f.bytes)))];
  for (const cell of ['R0', 'R1'] as const) {
    const dep = cell === 'R0' ? intake.dependencies.before : intake.dependencies.after;
    const r = buildReferenceBundle({
      cell,
      referenceApp: { snapshotDigest: intake.referenceApp.snapshotDigest, files: intake.referenceApp.files, dependencyNames: intake.referenceApp.dependencyNames },
      dependency: { manifest: dep.manifest, files: dep.files },
      expected: { name: dep.name, version: dep.version, targetArtifactDigest: dep.targetArtifactDigest },
      candidateExclusions,
    }, intake.referenceApp.referenceId);
    if (!r.ok) for (const rule of r.rules) errors.push(err('reference_bundle_recheck_failed', `/cells/${cell}`, rule));
    else if (r.bundleDigest !== draft.cells[cell].bundleDigest) errors.push(err('reference_bundle_recheck_failed', `/cells/${cell}`));
  }
  if (errors.length > 0 || bundleDigests.P0 === undefined || bundleDigests.P1 === undefined) return refuse(errors) as BindCandidatesResult;

  const prov = rec(p0.manifest.provenance)!;
  const engine = rec(prov.engine);
  const relationDigest = rec(p0.manifest.derivation)?.relationDigest;
  if (engine === undefined || typeof engine.engineId !== 'string' || typeof engine.engineVersion !== 'string' || typeof engine.codeDigest !== 'string' || typeof relationDigest !== 'string')
    return refuse([err('candidate_input_invalid', '/candidates/P0/manifest/provenance')]) as BindCandidatesResult;
  const phantom = (k: CheckedCandidate): BoundPhantomCell => {
    const dep = k.cell === 'P0' ? draft.cells.P0.requirement.dependency : draft.cells.P1.requirement.dependency;
    return {
      cell: k.cell, role: k.cell === 'P0' ? 'PHANTOM_BEFORE' : 'PHANTOM_AFTER', side: 'phantom', status: CANDIDATE_BOUND,
      candidateId: k.candidateId, candidateDigest: k.candidateDigest, manifestDigest: k.manifestDigest, bundleDigest: bundleDigests[k.cell]!, entry: k.entry,
      dependency: { ...dep },
      derivation: k.cell === 'P0'
        ? { rule: 'generated_from_relation', relationDigest }
        : { rule: 'apply_same_change_set_to_p0', fromCell: 'P0', fromCandidateDigest: p0.candidateDigest, changeSetDigest: intake.changeSetDigest, changedFiles: ['package.json'] },
    };
  };
  const cells = { R0: draft.cells.R0, R1: draft.cells.R1, P0: phantom(p0), P1: phantom(p1) };
  const trials: BoundTrial[] = draft.trials.map((t) => {
    if (t.side === 'reference') return t;
    const { candidateStatus: _s, ...rest } = t;
    return { ...rest, candidateStatus: CANDIDATE_BOUND, candidateDigest: cells[t.cell].candidateDigest, bundleDigest: cells[t.cell].bundleDigest };
  });
  const { format: _f, status: _st, cells: _c, trials: _t, ...draftRest } = draft;
  const plan: FourCellPlan = {
    ...draftRest,
    format: FOUR_CELL_PLAN_BOUND_FORMAT,
    status: 'CANDIDATES_BOUND',
    executable: false,
    executionStatus: 'NOT_RUN',
    draftPlanDigest: draftDigest,
    engine: { engineId: engine.engineId, engineVersion: engine.engineVersion, codeDigest: engine.codeDigest, relationDigest },
    cells,
    trials,
  };
  const planDigest = canonicalSha256Digest(plan);
  if (planDigest === undefined) return refuse([err('plan_not_canonical', '')]) as BindCandidatesResult;
  return Object.freeze({ ok: true as const, plan: deepFreeze(plan), planDigest });
}
