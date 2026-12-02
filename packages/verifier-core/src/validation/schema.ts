// Small closed-schema helpers shared by the artifact validators. Pure, no I/O.
import {
  CANDIDATE_ORIGINS,
  DEPRECATED_CLASSIFICATION_VALUES,
  EVIDENCE_CLASSES,
  INDEPENDENCE_VALUES,
  PROVENANCE_ASSURANCES,
  SCHEMA_VERSION,
  type ArtifactType,
} from '../contracts/enums.ts';
import { checkReasonDetailPair } from '../reasons/registry.ts';
import type { IssueCollector } from './issues.ts';
import { canonicalEnvelopeText, digestCanonicalText } from '../digest/digest.ts';
import { buildDigestEnvelope } from '../digest/envelope.ts';
import { checkJsonValue, isPlainRecord, numberRule } from './json-value.ts';
import { digestFormatRule, isPinnedVersionLabel, isPlainLabel, isSafeRelativePath } from './primitives.ts';

export type UnknownRecord = Readonly<Record<string, unknown>>;
export type Check = (issues: IssueCollector, value: unknown, path: string) => void;

export function childPath(parent: string, key: string | number): string {
  return `${parent}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;
}

export function expectRecord(issues: IssueCollector, value: unknown, path: string): UnknownRecord | undefined {
  if (!isPlainRecord(value)) {
    issues.add(path, 'expected_object');
    return undefined;
  }
  return value;
}

export interface FieldSpec {
  readonly required: readonly string[];
  readonly optional?: readonly string[];
  // Named prohibited information (requirements.md §3). Reported as forbidden_field.
  readonly forbidden?: readonly string[];
}

// Closed schema: required fields must exist, named forbidden fields must not,
// anything else is unknown_field (the unknown key name is not echoed).
export function checkFields(issues: IssueCollector, record: UnknownRecord, path: string, spec: FieldSpec): void {
  const forbidden = spec.forbidden ?? [];
  for (const key of forbidden) if (Object.hasOwn(record, key)) issues.add(childPath(path, key), 'forbidden_field');
  for (const key of spec.required) if (!Object.hasOwn(record, key)) issues.add(childPath(path, key), 'required_field_missing');
  const known = new Set<string>([...spec.required, ...(spec.optional ?? []), ...forbidden]);
  const hasUnknown =
    Object.getOwnPropertyNames(record).some((key) => !known.has(key)) || Object.getOwnPropertySymbols(record).length > 0;
  if (hasUnknown) issues.add(path, 'unknown_field');
}

export function has(record: UnknownRecord, key: string): boolean {
  return Object.hasOwn(record, key);
}

// Runs `check` on a field only when it is present; absence is reported by checkFields.
export function field(issues: IssueCollector, record: UnknownRecord, key: string, path: string, check: Check): void {
  if (has(record, key)) check(issues, record[key], childPath(path, key));
}

// Free text (limitations, rationale, scope descriptions): non-empty, well-formed.
export const text: Check = (issues, value, path) => {
  if (typeof value !== 'string' || value.length === 0 || !value.isWellFormed()) issues.add(path, 'expected_non_empty_string');
};

// Identifiers and version labels: non-empty string without control characters (no further syntax).
export const identifier: Check = (issues, value, path) => {
  if (!isPlainLabel(value)) issues.add(path, 'invalid_label');
};

// Versions the Design Closure requires to be pinned (runtime, target dependency, ChangeSet sides).
export const pinnedVersion: Check = (issues, value, path) => {
  if (!isPlainLabel(value)) issues.add(path, 'invalid_label');
  else if (!isPinnedVersionLabel(value)) issues.add(path, 'floating_version');
};

export const digest: Check = (issues, value, path) => {
  const rule = digestFormatRule(value);
  if (rule !== undefined) issues.add(path, rule);
};

export const boolean: Check = (issues, value, path) => {
  if (typeof value !== 'boolean') issues.add(path, 'expected_boolean');
};

export const relativePath: Check = (issues, value, path) => {
  if (!isSafeRelativePath(value)) issues.add(path, 'unsafe_path');
};

export function literal(expected: string): Check {
  return (issues, value, path) => {
    if (value !== expected) issues.add(path, 'unexpected_value');
  };
}

export function safeIntegerAtLeast(minimum: number, belowRule = 'integer_below_minimum'): Check {
  return (issues, value, path) => {
    // Fields with exact integer semantics (TA-ACC-27): never round, never accept beyond Number.isSafeInteger.
    if (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)) {
      issues.add(path, 'unsafe_integer');
      return;
    }
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || Object.is(value, -0)) {
      issues.add(path, 'expected_safe_integer');
      return;
    }
    if (value < minimum) issues.add(path, belowRule);
  };
}

export function finiteNumber(issues: IssueCollector, value: unknown, path: string, rule: string): value is number {
  if (typeof value !== 'number' || numberRule(value) !== undefined) {
    issues.add(path, rule);
    return false;
  }
  return true;
}

export function enumOf(values: readonly string[]): Check {
  return (issues, value, path) => {
    if (typeof value !== 'string') issues.add(path, 'expected_string');
    else if (!values.includes(value)) issues.add(path, 'unknown_enum_value');
  };
}

export function arrayOf(each: Check, minimumLength = 0, shortRule = 'array_too_short'): Check {
  return (issues, value, path) => {
    if (!Array.isArray(value)) {
      issues.add(path, 'expected_array');
      return;
    }
    if (value.length < minimumLength) issues.add(path, shortRule);
    value.forEach((item: unknown, index: number) => each(issues, item, childPath(path, index)));
  };
}

export const textList = (minimumLength: number): Check => arrayOf(text, minimumLength);

export const jsonValue: Check = (issues, value, path) => checkJsonValue(value, path, issues);

export function recordOf(spec: FieldSpec, body?: (issues: IssueCollector, record: UnknownRecord, path: string) => void): Check {
  return (issues, value, path) => {
    const record = expectRecord(issues, value, path);
    if (record === undefined) return;
    checkFields(issues, record, path, spec);
    body?.(issues, record, path);
  };
}

// Reports duplicate values of `key` across an array of records.
export function checkUnique(issues: IssueCollector, value: unknown, path: string, key: string): void {
  if (!Array.isArray(value)) return;
  const seen = new Set<unknown>();
  value.forEach((item: unknown, index: number) => {
    if (!isPlainRecord(item) || !Object.hasOwn(item, key)) return;
    const id = item[key];
    if (typeof id !== 'string') return;
    if (seen.has(id)) issues.add(childPath(childPath(path, index), key), 'duplicate_identifier');
    seen.add(id);
  });
}

// Common envelope fields of every artifact (requirements.md §3 common rules).
export const ENVELOPE_FIELDS = ['artifactType', 'schemaVersion', 'digest'] as const;

export function checkEnvelope(issues: IssueCollector, record: UnknownRecord, expected: ArtifactType): void {
  field(issues, record, 'artifactType', '', (c, value, path) => {
    if (value !== expected) c.add(path, 'artifact_type_mismatch');
  });
  field(issues, record, 'schemaVersion', '', (c, value, path) => {
    if (value !== SCHEMA_VERSION) c.add(path, 'unsupported_schema_version');
  });
  field(issues, record, 'digest', '', digest);
}

// Self-digest: recompute the envelope digest (own digest field excluded) and compare with the
// declared value. A mismatch is reported with the collector's reason code (observation_contract_missing
// for ReproContract, artifact_invalid otherwise). evidence_binding_mismatch is reserved for references
// to other artifacts and is never used here.
export function checkSelfDigest(issues: IssueCollector, record: UnknownRecord): void {
  if (digestFormatRule(record.digest) !== undefined) return; // format already reported
  const envelope = buildDigestEnvelope(record);
  if (!envelope.ok) return; // envelope / JSON policy problems are reported by the schema checks
  if (digestCanonicalText(canonicalEnvelopeText(envelope.value)) !== record.digest) issues.add('/digest', 'self_digest_mismatch');
}

// Classification fields (TA-REQ-16): another classification's value or a retired merged value is rejected.
const CLASSIFICATIONS = {
  candidateOrigin: CANDIDATE_ORIGINS,
  evidenceClass: EVIDENCE_CLASSES,
  provenanceAssurance: PROVENANCE_ASSURANCES,
  independence: INDEPENDENCE_VALUES,
} as const;
export type ClassificationKind = keyof typeof CLASSIFICATIONS;

export function classification(kind: ClassificationKind): Check {
  return (issues, value, path) => {
    if (typeof value !== 'string') {
      issues.add(path, 'expected_string');
      return;
    }
    const allowed: readonly string[] = CLASSIFICATIONS[kind];
    if (allowed.includes(value)) return;
    if ((DEPRECATED_CLASSIFICATION_VALUES as readonly string[]).includes(value)) {
      issues.add(path, 'deprecated_classification_value');
      return;
    }
    const otherKinds = (Object.keys(CLASSIFICATIONS) as ClassificationKind[]).filter((other) => other !== kind);
    const mixed = otherKinds.some((other) => (CLASSIFICATIONS[other] as readonly string[]).includes(value));
    issues.add(path, mixed ? 'classification_mixing' : 'unknown_enum_value');
  };
}

// reasonCode / detail on one axis or summary entry. detail requires a reasonCode.
export function checkReasonFields(issues: IssueCollector, record: UnknownRecord, path: string): void {
  const hasReason = has(record, 'reasonCode');
  const hasDetail = has(record, 'detail');
  if (!hasReason) {
    if (hasDetail) issues.add(childPath(path, 'detail'), 'detail_without_reason_code');
    return;
  }
  const rule = checkReasonDetailPair(record.reasonCode, hasDetail ? record.detail : undefined);
  if (rule === undefined) return;
  issues.add(childPath(path, rule === 'unknown_reason_code' ? 'reasonCode' : 'detail'), rule);
}
