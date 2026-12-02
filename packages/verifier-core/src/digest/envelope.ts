// Digest envelope construction (design.md §2.6, TA-REQ-23). Pure; no hashing, no canonicalization.
// envelope = { artifactType, schemaVersion, payload: artifact without its own "digest" field }
import { ARTIFACT_TYPES, type ArtifactType } from '../contracts/enums.ts';
import { IssueCollector, type ValidationResult } from '../validation/issues.ts';
import { checkJsonValue, isPlainRecord, type JsonValue } from '../validation/json-value.ts';

export const SELF_DIGEST_FIELD = 'digest';

// Core-1 decision: schemaVersion is a positive decimal integer string ("1", "2", ...).
// Which versions a schema validator supports is a separate check.
const SCHEMA_VERSION_PATTERN = /^[1-9][0-9]*$/;

export interface DigestEnvelope {
  readonly artifactType: ArtifactType;
  readonly schemaVersion: string;
  readonly payload: { readonly [key: string]: JsonValue };
}

export function buildDigestEnvelope(artifact: unknown): ValidationResult<DigestEnvelope> {
  // TA-ACC-26: forbidden numbers in a contract are a contract defect, elsewhere artifact_invalid.
  const isContract = isPlainRecord(artifact) && artifact.artifactType === 'ReproContract';
  const issues = new IssueCollector(isContract ? 'observation_contract_missing' : 'artifact_invalid');
  if (!isPlainRecord(artifact)) {
    issues.add('', 'expected_object');
    return issues.result(undefined as never);
  }

  const artifactType = artifact.artifactType;
  if (!Object.hasOwn(artifact, 'artifactType')) issues.add('/artifactType', 'required_field_missing');
  else if (typeof artifactType !== 'string' || !(ARTIFACT_TYPES as readonly string[]).includes(artifactType))
    issues.add('/artifactType', 'unknown_artifact_type');

  const schemaVersion = artifact.schemaVersion;
  if (!Object.hasOwn(artifact, 'schemaVersion')) issues.add('/schemaVersion', 'required_field_missing');
  else if (typeof schemaVersion !== 'string' || !SCHEMA_VERSION_PATTERN.test(schemaVersion))
    issues.add('/schemaVersion', 'invalid_schema_version');

  // Self-exclusion: copy every own property descriptor except the artifact's own digest field.
  // Descriptors (not values) are copied so that accessors, symbols and non-enumerable
  // properties stay visible to the JSON policy check instead of being silently dropped.
  const descriptors: Record<PropertyKey, PropertyDescriptor> = Object.getOwnPropertyDescriptors(artifact);
  delete descriptors[SELF_DIGEST_FIELD];
  const payload: unknown = Object.create(Object.getPrototypeOf(artifact) as object | null, descriptors);
  checkJsonValue(payload, '', issues);

  return issues.result({
    artifactType: artifactType as ArtifactType,
    schemaVersion: schemaVersion as string,
    payload: payload as { readonly [key: string]: JsonValue },
  });
}
