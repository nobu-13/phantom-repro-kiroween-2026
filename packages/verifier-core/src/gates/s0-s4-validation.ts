// S0 Input Validation and S4 Contract lint orchestration.
// Both reuse the Core-1 validators in a single pass; nothing is validated twice.
// Contract issues are split by rule: lint rules (design.md §4.2 S4) go to S4, schema rules to S0.
// Reason codes and categories are copied from the Core-1 issues; no new meaning is added.
import type { ReproContract } from '../contracts/artifacts.ts';
import { CELLS, type Cell } from '../contracts/enums.ts';
import {
  validateApprovalRecord,
  validateCandidate,
  validateChangeSet,
  validateProjectRequest,
  validateRuntimeProfile,
} from '../validation/artifacts.ts';
import type { ValidationIssue, ValidationResult } from '../validation/issues.ts';
import { isPlainRecord } from '../validation/json-value.ts';
import { digestFormatRule, isPlainLabel } from '../validation/primitives.ts';
import { deriveRequiredCells, validateReproContract } from '../validation/repro-contract.ts';
import { validateRunRecord } from '../validation/run-record.ts';
import { FindingCollector } from './common.ts';
import { VERIFICATION_INPUT_FIELDS, type EvidenceSource, type GateResult, type VerificationInput } from './types.ts';

// Explicit, exhaustive routing of every rule the ReproContract validator can emit.
// S0: schema / JSON policy / envelope / self-digest rules. S4: contract lint rules (design.md §4.2 S4).
// A rule in neither set is a programming error (routeContractIssue throws); nothing is routed by default.
export const CONTRACT_SCHEMA_RULES: ReadonlySet<string> = new Set([
  // JSON value policy
  'nan',
  'infinity',
  'negative_zero',
  'lone_surrogate',
  'unsupported_value',
  'circular_reference',
  'max_depth_exceeded',
  'non_plain_array',
  'non_plain_object',
  'symbol_key',
  'accessor_property',
  'non_enumerable_property',
  // closed schema and field types
  'expected_object',
  'required_field_missing',
  'forbidden_field',
  'unknown_field',
  'expected_array',
  'array_too_short',
  'expected_non_empty_array',
  'expected_non_empty_string',
  'invalid_label',
  'floating_version',
  'expected_boolean',
  'expected_string',
  'unknown_enum_value',
  'unexpected_value',
  'expected_safe_integer',
  'unsafe_integer',
  'integer_below_minimum',
  'duplicate_identifier',
  'unsafe_path',
  // classification / reason helpers in schema.ts (not used by the contract schema, routed for completeness)
  'classification_mixing',
  'deprecated_classification_value',
  'detail_without_reason_code',
  'unknown_reason_code',
  // envelope, digest format, self-digest
  'artifact_type_mismatch',
  'unsupported_schema_version',
  'expected_digest_string',
  'digest_uppercase_hex',
  'digest_malformed',
  'self_digest_mismatch',
]);

export const CONTRACT_LINT_RULES: ReadonlySet<string> = new Set([
  'no_required_axis',
  'axis_mode_undeclared',
  'duplicate_axis',
  'trials_below_minimum',
  'no_required_observable',
  'unknown_observable_type',
  'exact_decimal_unsupported_v1',
  'unknown_domain_kind',
  'invalid_domain_bound',
  'invalid_domain_bounds',
  'domain_not_allowed_for_observable_type',
  'arbitrary_comparison_forbidden',
  'unknown_correspondence_relation',
  'tolerance_missing',
  'invalid_tolerance',
  'relation_not_allowed_for_observable_type',
  'integer_string_requires_exact',
  'correspondence_parameter_in_delta',
  'unknown_delta_policy',
  'delta_tolerance_missing',
  'delta_policy_not_allowed_for_observable_type',
  'integer_string_requires_exact_change',
  'delta_policy_missing',
  'class_member_outside_domain',
  'duplicate_class_member',
  'overlapping_equivalence_class',
  'control_missing',
  'unknown_scenario_reference',
  'engagement_declaration_missing',
  'message_only_observation',
  'normalization_unsupported_in_core_1',
  'evaluation_pairs_missing',
  'evaluation_pairs_empty',
  'unknown_evaluation_pair',
  'duplicate_evaluation_pair',
]);

export function routeContractIssue(rule: string): 'S0' | 'S4' {
  const schema = CONTRACT_SCHEMA_RULES.has(rule);
  const lint = CONTRACT_LINT_RULES.has(rule);
  if (schema === lint) throw new Error('contract_issue_rule_unrouted');
  return schema ? 'S0' : 'S4';
}

export interface ValidationGates {
  readonly s0: GateResult;
  readonly s4: GateResult;
  // Present only when S0 found no issue: the input can then be read with its declared types.
  readonly input?: VerificationInput;
  // Contract when its schema (not necessarily its lint) is valid; used for affected axes.
  readonly contract?: ReproContract;
  readonly requiredCells: readonly Cell[];
}

export function runValidationGates(raw: unknown): ValidationGates {
  const contractCheck = isPlainRecord(raw) ? validateReproContract(raw.contract) : undefined;
  const contractIssues = contractCheck !== undefined && !contractCheck.ok ? contractCheck.issues : [];
  const routed = contractIssues.map((issue) => ({ issue, gate: routeContractIssue(issue.rule) }));
  const contractSchemaValid = contractCheck !== undefined && routed.every((r) => r.gate === 'S4');
  const contract = contractSchemaValid && isPlainRecord(raw) ? (raw.contract as ReproContract) : undefined;
  const requiredCells = contract === undefined ? [] : deriveRequiredCells(contract);

  const s0 = new FindingCollector('S0', contract, requiredCells);
  const s4 = new FindingCollector('S4', contract, requiredCells);

  const report = (
    target: FindingCollector,
    source: EvidenceSource,
    issues: readonly ValidationIssue[],
    cells: readonly Cell[],
    index?: number,
    runId?: string,
  ): void => {
    for (const issue of issues)
      target.add({
        reasonCode: issue.reasonCode,
        cells,
        references: [
          {
            source,
            locator: issue.path === '' ? '/' : issue.path,
            rule: issue.rule,
            ...(index === undefined ? {} : { index }),
            ...(runId === undefined ? {} : { runId }),
          },
        ],
        ...(issue.category === 'unsupported_in_core_1' ? { issueCategory: issue.category } : {}),
      });
  };
  const failed = <T>(result: ValidationResult<T>): readonly ValidationIssue[] => (result.ok ? [] : result.issues);

  if (!isPlainRecord(raw)) {
    s0.add({ reasonCode: 'artifact_invalid', cells: [], references: [{ source: 'verificationInput', locator: '/', rule: 'expected_object' }] });
    return { s0: s0.result(), s4: s4.result(), requiredCells: [] };
  }
  for (const key of VERIFICATION_INPUT_FIELDS)
    if (!Object.hasOwn(raw, key))
      s0.add({ reasonCode: 'artifact_invalid', cells: requiredCells, references: [{ source: key, locator: '/', rule: 'required_field_missing' }] });
  const known = new Set<string>(VERIFICATION_INPUT_FIELDS);
  if (Object.getOwnPropertyNames(raw).some((key) => !known.has(key)))
    s0.add({ reasonCode: 'artifact_invalid', cells: requiredCells, references: [{ source: 'verificationInput', locator: '/', rule: 'unknown_field' }] });

  // Contract: schema issues to S0, lint issues to S4 (both observation_contract_missing).
  report(s0, 'contract', routed.filter((r) => r.gate === 'S0').map((r) => r.issue), requiredCells);
  report(s4, 'contract', routed.filter((r) => r.gate === 'S4').map((r) => r.issue), requiredCells);

  if (Object.hasOwn(raw, 'projectRequest')) report(s0, 'projectRequest', failed(validateProjectRequest(raw.projectRequest)), requiredCells);
  if (Object.hasOwn(raw, 'changeSet')) report(s0, 'changeSet', failed(validateChangeSet(raw.changeSet)), requiredCells);
  if (Object.hasOwn(raw, 'runtimeProfile')) report(s0, 'runtimeProfile', failed(validateRuntimeProfile(raw.runtimeProfile)), requiredCells);
  if (Object.hasOwn(raw, 'candidate'))
    report(s0, 'candidate', failed(validateCandidate(raw.candidate)), requiredCells.filter((c) => c === 'P0' || c === 'P1'));
  if (Object.hasOwn(raw, 'referenceSnapshotDigest')) {
    const rule = digestFormatRule(raw.referenceSnapshotDigest);
    if (rule !== undefined)
      s0.add({
        reasonCode: 'artifact_invalid',
        cells: requiredCells.filter((c) => c === 'R0' || c === 'R1'),
        references: [{ source: 'referenceSnapshotDigest', locator: '/', rule }],
      });
  }
  if (Object.hasOwn(raw, 'runRecords')) {
    if (!Array.isArray(raw.runRecords))
      s0.add({ reasonCode: 'artifact_invalid', cells: requiredCells, references: [{ source: 'runRecords', locator: '/', rule: 'expected_array' }] });
    else
      (raw.runRecords as unknown[]).forEach((record, index) => {
        const cell = isPlainRecord(record) && (CELLS as readonly unknown[]).includes(record.cell) ? [record.cell as Cell] : requiredCells;
        const runId = isPlainRecord(record) && isPlainLabel(record.runId) ? record.runId : undefined;
        report(s0, 'runRecords', failed(validateRunRecord(record)), cell, index, runId);
      });
  }
  if (Object.hasOwn(raw, 'approvals')) {
    if (!Array.isArray(raw.approvals))
      s0.add({ reasonCode: 'artifact_invalid', cells: requiredCells, references: [{ source: 'approvals', locator: '/', rule: 'expected_array' }] });
    else
      (raw.approvals as unknown[]).forEach((approval, index) =>
        report(s0, 'approvals', failed(validateApprovalRecord(approval)), requiredCells, index),
      );
  }
  if (Object.hasOwn(raw, 'verifierContext')) checkVerifierContextShape(s0, raw.verifierContext, requiredCells);
  checkInputIdentities(s0, raw, requiredCells);

  const s0Result = s0.result();
  return {
    s0: s0Result,
    s4: s4.result(),
    ...(s0Result.status === 'CLEAR' ? { input: raw as unknown as VerificationInput } : {}),
    ...(contract === undefined ? {} : { contract }),
    requiredCells,
  };
}

// verifierContext is a recorded, untrusted claim. Only its shape is checked here; S2 compares values.
function checkVerifierContextShape(s0: FindingCollector, value: unknown, cells: readonly Cell[]): void {
  const add = (locator: string, rule: string): void =>
    s0.add({ reasonCode: 'artifact_invalid', cells, references: [{ source: 'verifierContext', locator, rule }] });
  if (!isPlainRecord(value)) return add('/', 'expected_object');
  const keys = Object.getOwnPropertyNames(value);
  for (const key of ['verifierId', 'verifierVersion', 'policyDigest']) if (!keys.includes(key)) add(`/${key}`, 'required_field_missing');
  if (keys.some((key) => !['verifierId', 'verifierVersion', 'policyDigest'].includes(key))) add('/', 'unknown_field');
  if (Object.hasOwn(value, 'verifierId') && !isPlainLabel(value.verifierId)) add('/verifierId', 'invalid_label');
  if (Object.hasOwn(value, 'verifierVersion') && !isPlainLabel(value.verifierVersion)) add('/verifierVersion', 'invalid_label');
  if (Object.hasOwn(value, 'policyDigest')) {
    const rule = digestFormatRule(value.policyDigest);
    if (rule !== undefined) add('/policyDigest', rule);
  }
}

// TA-ACC-47 (0.5.0): identities across the input must be unambiguous. Later stages look records up by
// these keys (find / findIndex); a duplicate would let them silently pick the first one.
// - runRecords: runId unique; (cell, scenarioId, trialNumber) unique.
// - approvals: (kind, approvalId) unique.
function checkInputIdentities(s0: FindingCollector, raw: Record<string, unknown>, requiredCells: readonly Cell[]): void {
  const records = Array.isArray(raw.runRecords) ? (raw.runRecords as unknown[]) : [];
  const runIds = new Set<string>();
  const trials = new Set<string>();
  records.forEach((record, index) => {
    if (!isPlainRecord(record)) return;
    const cell = (CELLS as readonly unknown[]).includes(record.cell) ? [record.cell as Cell] : requiredCells;
    const runId = typeof record.runId === 'string' ? record.runId : undefined;
    const add = (locator: string, rule: string): void =>
      s0.add({
        reasonCode: 'artifact_invalid',
        cells: cell,
        references: [{ source: 'runRecords', index, locator, rule, ...(runId !== undefined && isPlainLabel(runId) ? { runId } : {}) }],
      });
    if (runId !== undefined) {
      if (runIds.has(runId)) add('/runId', 'duplicate_run_id');
      runIds.add(runId);
    }
    if (typeof record.cell === 'string' && typeof record.scenarioId === 'string' && typeof record.trialNumber === 'number') {
      const key = JSON.stringify([record.cell, record.scenarioId, record.trialNumber]);
      if (trials.has(key)) add('/trialNumber', 'duplicate_trial_identity');
      trials.add(key);
    }
  });
  const approvals = Array.isArray(raw.approvals) ? (raw.approvals as unknown[]) : [];
  const approvalKeys = new Set<string>();
  approvals.forEach((approval, index) => {
    if (!isPlainRecord(approval) || typeof approval.kind !== 'string' || typeof approval.approvalId !== 'string') return;
    const key = JSON.stringify([approval.kind, approval.approvalId]);
    if (approvalKeys.has(key))
      s0.add({
        reasonCode: 'artifact_invalid',
        cells: requiredCells,
        references: [{ source: 'approvals', index, locator: '/approvalId', rule: 'duplicate_approval_identity' }],
      });
    approvalKeys.add(key);
  });
}
