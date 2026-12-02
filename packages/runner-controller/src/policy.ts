// Private Runner Policy v1 (b2-p0-design-closure.md §3.1・§3.2.1, HD-B2P-04 APPROVED).
// A closed, versioned record with a canonical SHA-256 digest. It is Task B private configuration and is
// never added to a Task A artifact. Values are Human Policy values; this module only checks their form
// and the fixed ranges of the design. It does not choose or adopt any value.
import type { DigestString } from '@phantom-repro/verifier-core';
import { canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import { isPositiveSafeInteger } from './numeric.ts';
import { NOT_COMPUTABLE, isMemberOf, type NotComputable } from './reasons.ts';

export const RUNNER_POLICY_VERSIONS = Object.freeze(['runner-policy/v1'] as const);
export type RunnerPolicyVersion = (typeof RUNNER_POLICY_VERSIONS)[number];

// DECIDED constraints that the policy restates and may not change (b2-p0 §0・§4.1, HD-B2P-08).
export const TRIAL_MODEL = 'FRESH_VM_PER_TRIAL' as const;
export const VM_PARALLELISM = 1 as const;

// b2-p0 §3.2.3: grace outside [1, 2] s is rejected.
export const GRACE_MIN_MS = 1000;
export const GRACE_MAX_MS = 2000;

// b2-p0 §3.2.1・§3.3 (W-B1 / W-C): trial wall enforcement is measured only up to 5 s. A policy whose
// hard maximum or user range goes above it is rejected until a longer enforcement is measured
// (B2P-ACC-23) and approved by a human (HD-B2P-05). PROVISIONAL upper limit; it is not a measured product
// default and not a default trial wall.
export const MEASURED_TRIAL_WALL_ENFORCEMENT_MAX_MS = 5000;

// b2-p0 §5.2: T-B (one tmpfs, bind mounts) and T-A (four tmpfs). The layout is not decided (HD-B2P-09);
// the policy names it so that the invariant is computed for the declared layout.
export const TMPFS_LAYOUTS = Object.freeze(['SINGLE_TMPFS_BIND_MOUNTS', 'FOUR_TMPFS'] as const);
export type TmpfsLayout = (typeof TMPFS_LAYOUTS)[number];

export interface RunnerPolicyTime {
  readonly trialWallMs: number;
  readonly trialWallUserRangeMinMs: number;
  readonly trialWallUserRangeMaxMs: number;
  readonly trialWallHardMaxMs: number;
  readonly graceMs: number;
  readonly killReapBoundMs: number;
  readonly reapBoundMs: number;
  readonly runBudgetMs: number;
  readonly runningCheckIntervalMs: number;
  readonly suspendSkewThresholdMs: number;
}

export interface RunnerPolicyAllowances {
  readonly unitSetupAllowanceMs: number;
  // Excludes the TRIAL segment (b2-p0 §3.2.2・§4.2).
  readonly vmOverheadAllowanceMs: number;
  readonly preflightAllowanceMs: number;
  readonly materializationAllowanceMs: number;
  readonly finalCleanupAllowanceMs: number;
}

export interface RunnerPolicyResources {
  readonly tmpfsLayout: TmpfsLayout;
  readonly memoryMaxMiB: number;
  readonly diskLimitMiB: number;
  readonly workingMemoryMiB: number;
}

export interface RunnerPolicy {
  readonly policyVersion: RunnerPolicyVersion;
  readonly trialModel: typeof TRIAL_MODEL;
  readonly vmParallelism: typeof VM_PARALLELISM;
  readonly time: RunnerPolicyTime;
  readonly allowances: RunnerPolicyAllowances;
  readonly resources: RunnerPolicyResources;
}

const TOP_FIELDS = ['policyVersion', 'trialModel', 'vmParallelism', 'time', 'allowances', 'resources'] as const;
const TIME_FIELDS = [
  'trialWallMs',
  'trialWallUserRangeMinMs',
  'trialWallUserRangeMaxMs',
  'trialWallHardMaxMs',
  'graceMs',
  'killReapBoundMs',
  'reapBoundMs',
  'runBudgetMs',
  'runningCheckIntervalMs',
  'suspendSkewThresholdMs',
] as const;
export const ALLOWANCE_FIELDS = Object.freeze([
  'unitSetupAllowanceMs',
  'vmOverheadAllowanceMs',
  'preflightAllowanceMs',
  'materializationAllowanceMs',
  'finalCleanupAllowanceMs',
] as const);
const RESOURCE_FIELDS = ['tmpfsLayout', 'memoryMaxMiB', 'diskLimitMiB', 'workingMemoryMiB'] as const;
const RESOURCE_NUMBER_FIELDS = ['memoryMaxMiB', 'diskLimitMiB', 'workingMemoryMiB'] as const;

// Issue reasons are a subset of the Admission rejection reasons (b2-p0 §3.2.3).
export type PolicyIssueReason = 'POLICY_INVALID' | 'ALLOWANCE_INVALID' | 'TRIAL_WALL_OUT_OF_RANGE' | 'GRACE_OUT_OF_RANGE';

// path is built from schema field names only. Unknown keys and untrusted values are never copied.
export interface PolicyIssue {
  readonly reason: PolicyIssueReason;
  readonly path: string;
  readonly rule: string;
}

export interface RunnerPolicyInspection {
  readonly issues: readonly PolicyIssue[];
  // A known version, or NOT_COMPUTABLE. An unknown version string is not copied.
  readonly policyVersion: RunnerPolicyVersion | NotComputable;
  // Digest of the complete, closed-schema record (values in range or not). NOT_COMPUTABLE otherwise.
  readonly policyDigest: DigestString | NotComputable;
  // Present when there is no POLICY_INVALID / ALLOWANCE_INVALID issue (range issues may remain), so that
  // computable values can be recorded.
  readonly wellFormed?: RunnerPolicy;
  // Present only when there is no issue at all.
  readonly policy?: RunnerPolicy;
}

// Rules about the value of a well-typed field. They do not make the record incomplete, so the digest of
// the rejected record can still be computed and recorded. Every other rule is a shape rule.
const VALUE_RULES: ReadonlySet<string> = new Set([
  'expected_positive',
  'trial_wall_range_min_exceeds_max',
  'trial_wall_range_max_exceeds_hard_max',
  'trial_wall_range_hard_max_exceeds_measured_enforcement',
  'trial_wall_outside_user_range',
  'grace_outside_1_to_2_seconds',
]);

class Issues {
  readonly list: PolicyIssue[] = [];
  add(reason: PolicyIssueReason, path: string, rule: string): void {
    if (this.list.some((i) => i.reason === reason && i.path === path && i.rule === rule)) return;
    this.list.push(Object.freeze({ reason, path, rule }));
  }
  has(reason: PolicyIssueReason): boolean {
    return this.list.some((i) => i.reason === reason);
  }
}

function closedRecord(value: unknown, path: string, fields: readonly string[], issues: Issues): Record<string, unknown> | undefined {
  if (!isPlainDataRecord(value)) {
    issues.add('POLICY_INVALID', path, 'expected_plain_object');
    return undefined;
  }
  for (const key of Object.keys(value)) if (!fields.includes(key)) issues.add('POLICY_INVALID', path, 'unknown_field');
  return value;
}

function positiveField(record: Record<string, unknown>, path: string, field: string, reason: PolicyIssueReason, issues: Issues): void {
  if (!Object.hasOwn(record, field)) {
    issues.add(reason, `${path}/${field}`, 'missing_field');
    return;
  }
  const value = record[field];
  if (typeof value !== 'number') issues.add(reason, `${path}/${field}`, 'expected_number');
  else if (!Number.isFinite(value)) issues.add(reason, `${path}/${field}`, 'non_finite_number');
  else if (!Number.isSafeInteger(value)) issues.add(reason, `${path}/${field}`, 'expected_safe_integer');
  else if (value <= 0) issues.add(reason, `${path}/${field}`, 'expected_positive');
}

export function inspectRunnerPolicy(input: unknown): RunnerPolicyInspection {
  const issues = new Issues();
  let policyVersion: RunnerPolicyVersion | NotComputable = NOT_COMPUTABLE;
  const top = closedRecord(input, '', TOP_FIELDS, issues);
  if (top !== undefined) {
    if (!Object.hasOwn(top, 'policyVersion')) issues.add('POLICY_INVALID', '/policyVersion', 'missing_field');
    else if (isMemberOf(RUNNER_POLICY_VERSIONS, top.policyVersion)) policyVersion = top.policyVersion;
    else issues.add('POLICY_INVALID', '/policyVersion', 'unknown_policy_version');
    if (top.trialModel !== TRIAL_MODEL) issues.add('POLICY_INVALID', '/trialModel', 'trial_model_must_be_fresh_vm_per_trial');
    if (top.vmParallelism !== VM_PARALLELISM) issues.add('POLICY_INVALID', '/vmParallelism', 'vm_parallelism_must_be_one');

    const time = closedRecord(top.time, '/time', TIME_FIELDS, issues);
    if (time !== undefined) {
      for (const field of TIME_FIELDS) positiveField(time, '/time', field, 'POLICY_INVALID', issues);
      checkTimeRanges(time, issues);
    }
    const allowances = closedRecord(top.allowances, '/allowances', ALLOWANCE_FIELDS, issues);
    if (allowances !== undefined) for (const field of ALLOWANCE_FIELDS) positiveField(allowances, '/allowances', field, 'ALLOWANCE_INVALID', issues);
    const resources = closedRecord(top.resources, '/resources', RESOURCE_FIELDS, issues);
    if (resources !== undefined) {
      if (!isMemberOf(TMPFS_LAYOUTS, resources.tmpfsLayout)) issues.add('POLICY_INVALID', '/resources/tmpfsLayout', 'unknown_tmpfs_layout');
      for (const field of RESOURCE_NUMBER_FIELDS) positiveField(resources, '/resources', field, 'POLICY_INVALID', issues);
    }
  }

  // The digest identifies a complete closed-schema record. Missing fields, unknown fields, unknown
  // versions and values that are not safe integers make it NOT_COMPUTABLE, and an uncomputable digest is
  // POLICY_INVALID (b2-p0 §3.2.3).
  const schemaComplete = issues.list.every((i) => VALUE_RULES.has(i.rule));
  let policyDigest: DigestString | NotComputable = NOT_COMPUTABLE;
  if (schemaComplete) {
    const digest = canonicalSha256Digest(input);
    if (digest !== undefined) policyDigest = digest;
  }
  if (policyDigest === NOT_COMPUTABLE) issues.add('POLICY_INVALID', '', 'policy_digest_not_computable');

  const frozenIssues = Object.freeze([...issues.list]);
  const base = { issues: frozenIssues, policyVersion, policyDigest };
  if (issues.has('POLICY_INVALID') || issues.has('ALLOWANCE_INVALID')) return Object.freeze(base);
  const wellFormed = freezePolicy(input as RunnerPolicy);
  if (frozenIssues.length > 0) return Object.freeze({ ...base, wellFormed });
  return Object.freeze({ ...base, wellFormed, policy: wellFormed });
}

function checkTimeRanges(time: Record<string, unknown>, issues: Issues): void {
  const { trialWallMs, trialWallUserRangeMinMs: min, trialWallUserRangeMaxMs: max, trialWallHardMaxMs: hardMax, graceMs } = time;
  if (isPositiveSafeInteger(min) && isPositiveSafeInteger(max) && isPositiveSafeInteger(hardMax)) {
    if (min > max) issues.add('POLICY_INVALID', '/time/trialWallUserRangeMinMs', 'trial_wall_range_min_exceeds_max');
    if (max > hardMax) issues.add('POLICY_INVALID', '/time/trialWallUserRangeMaxMs', 'trial_wall_range_max_exceeds_hard_max');
    if (hardMax > MEASURED_TRIAL_WALL_ENFORCEMENT_MAX_MS)
      issues.add('POLICY_INVALID', '/time/trialWallHardMaxMs', 'trial_wall_range_hard_max_exceeds_measured_enforcement');
    if (isPositiveSafeInteger(trialWallMs) && (trialWallMs < min || trialWallMs > max))
      issues.add('TRIAL_WALL_OUT_OF_RANGE', '/time/trialWallMs', 'trial_wall_outside_user_range');
  }
  if (isPositiveSafeInteger(graceMs) && (graceMs < GRACE_MIN_MS || graceMs > GRACE_MAX_MS))
    issues.add('GRACE_OUT_OF_RANGE', '/time/graceMs', 'grace_outside_1_to_2_seconds');
}

function freezePolicy(policy: RunnerPolicy): RunnerPolicy {
  return Object.freeze({
    policyVersion: policy.policyVersion,
    trialModel: policy.trialModel,
    vmParallelism: policy.vmParallelism,
    time: Object.freeze({ ...policy.time }),
    allowances: Object.freeze({ ...policy.allowances }),
    resources: Object.freeze({ ...policy.resources }),
  });
}

export type RunnerPolicyValidation =
  | { readonly ok: true; readonly policy: RunnerPolicy; readonly policyDigest: DigestString }
  | { readonly ok: false; readonly issues: readonly PolicyIssue[] };

export function validateRunnerPolicy(input: unknown): RunnerPolicyValidation {
  const inspection = inspectRunnerPolicy(input);
  if (inspection.policy !== undefined && inspection.policyDigest !== NOT_COMPUTABLE)
    return Object.freeze({ ok: true as const, policy: inspection.policy, policyDigest: inspection.policyDigest });
  return Object.freeze({ ok: false as const, issues: inspection.issues });
}

// Digest of a valid Runner Policy only. NOT_COMPUTABLE for anything that does not validate.
export function computeRunnerPolicyDigest(input: unknown): DigestString | NotComputable {
  const validation = validateRunnerPolicy(input);
  return validation.ok ? validation.policyDigest : NOT_COMPUTABLE;
}
