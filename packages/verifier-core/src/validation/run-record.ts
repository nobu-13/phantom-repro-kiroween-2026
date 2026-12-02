// RunRecord schema validation including the per-cell binding shape (design.md §5.3, TA-REQ-30, D-04).
// Core-1 checks shape only: a missing required binding or a present forbidden binding is artifact_invalid.
// Whether a binding value matches the supplied artifact (S3, evidence_binding_mismatch) is not checked here.
import type { RunRecord } from '../contracts/artifacts.ts';
import {
  CELL_BINDING_FIELDS,
  CELL_BINDING_RULES,
  CELLS,
  CHANGE_APPLICATION_RESULTS,
  CHANGE_MAPPING_STATUSES,
  EXECUTION_STATUSES,
  EXTRACTION_STATUSES,
  TARGET_SUBSTITUTION_KINDS,
  type Cell,
} from '../contracts/enums.ts';
import { IssueCollector, type ValidationResult } from './issues.ts';
import { checkJsonValue, isPlainRecord } from './json-value.ts';
import {
  ENVELOPE_FIELDS,
  arrayOf,
  boolean,
  checkEnvelope,
  checkFields,
  checkSelfDigest,
  checkUnique,
  childPath,
  classification,
  digest,
  enumOf,
  pinnedVersion,
  expectRecord,
  field,
  has,
  identifier,
  recordOf,
  safeIntegerAtLeast,
  text,
  type UnknownRecord,
} from './schema.ts';

const RUN_RECORD_FIELDS = {
  required: [
    ...ENVELOPE_FIELDS,
    'runId',
    'cell',
    'trialNumber',
    'scenarioId',
    'contractDigest',
    'changeSetDigest',
    'runtimeProfileDigest',
    'environment',
    'initialState',
    'executionStatus',
    'observations',
    'engagement',
    'evidenceClass',
    'producerId',
    'provenanceAssurance',
  ],
  // Presence of the binding fields is decided per cell by checkCellBindingShape.
  optional: [...CELL_BINDING_FIELDS, 'targetSubstitution'],
  // requirements.md §3.6 禁止: verdicts, normalized-only values, collected credentials.
  forbidden: ['verdict', 'axisVerdicts', 'overallVerdict', 'normalizedObservations', 'credentials', 'privateKey'],
} as const;

export function validateRunRecord(input: unknown): ValidationResult<RunRecord> {
  const issues = new IssueCollector('artifact_invalid');
  checkJsonValue(input, '', issues);
  const record = expectRecord(issues, input, '');
  if (record !== undefined) {
    checkRunRecord(issues, record);
    checkSelfDigest(issues, record);
  }
  return issues.result(input as RunRecord);
}

function checkRunRecord(issues: IssueCollector, record: UnknownRecord): void {
  checkFields(issues, record, '', RUN_RECORD_FIELDS);
  checkEnvelope(issues, record, 'RunRecord');
  field(issues, record, 'runId', '', identifier);
  field(issues, record, 'cell', '', enumOf(CELLS));
  field(issues, record, 'trialNumber', '', safeIntegerAtLeast(1));
  field(issues, record, 'scenarioId', '', identifier);
  field(issues, record, 'contractDigest', '', digest);
  field(issues, record, 'changeSetDigest', '', digest);
  field(issues, record, 'runtimeProfileDigest', '', digest);
  field(issues, record, 'executionStatus', '', enumOf(EXECUTION_STATUSES));
  field(issues, record, 'evidenceClass', '', classification('evidenceClass'));
  field(issues, record, 'provenanceAssurance', '', classification('provenanceAssurance'));
  field(issues, record, 'producerId', '', identifier);
  field(
    issues,
    record,
    'environment',
    '',
    recordOf({ required: ['targetDependencies'] }, (c, env, path) =>
      field(
        c,
        env,
        'targetDependencies',
        path,
        arrayOf(
          recordOf({ required: ['name', 'version', 'artifactDigest'] }, (c2, dep, depPath) => {
            field(c2, dep, 'name', depPath, text);
            field(c2, dep, 'version', depPath, pinnedVersion);
            field(c2, dep, 'artifactDigest', depPath, digest);
          }),
          1,
        ),
      ),
    ),
  );
  // TA-ACC-47: one recorded artifact per target dependency name; no first/last wins.
  const environment: unknown = record.environment;
  if (isPlainRecord(environment)) checkUnique(issues, environment.targetDependencies, '/environment/targetDependencies', 'name');
  field(
    issues,
    record,
    'initialState',
    '',
    recordOf({ required: ['recreated', 'recordRef'] }, (c, state, path) => {
      field(c, state, 'recreated', path, boolean);
      field(c, state, 'recordRef', path, identifier);
    }),
  );
  field(issues, record, 'observations', '', arrayOf(observation('observableId', jsonObservationValue)));
  checkUnique(issues, record.observations, '/observations', 'observableId');
  field(issues, record, 'engagement', '', arrayOf(observation('engagementId', boolean)));
  checkUnique(issues, record.engagement, '/engagement', 'engagementId');

  field(issues, record, 'targetSubstitution', '', targetSubstitution);

  const cell = (CELLS as readonly unknown[]).includes(record.cell) ? (record.cell as Cell) : undefined;
  if (cell !== undefined) checkCellBindingShape(issues, record, cell);
  // HD-G-06: reference_unavailable describes a reference execution that could not start.
  if ((cell === 'P0' || cell === 'P1') && record.executionStatus === 'reference_unavailable')
    issues.add('/executionStatus', 'reference_unavailable_on_phantom_cell');
  for (const key of ['referenceSnapshotDigest', 'candidateDigest'] as const) field(issues, record, key, '', digest);
  field(issues, record, 'changeApplicationEvidence', '', changeApplicationEvidence);
}

const jsonObservationValue = (issues: IssueCollector, value: unknown, path: string): void => checkJsonValue(value, path, issues);

// Observation and engagement records share the value / missing / invalid three-state shape (TA-ACC-24):
// a value exists only when extractionStatus is "ok".
function observation(idKey: string, valueCheck: (issues: IssueCollector, value: unknown, path: string) => void) {
  return recordOf(
    { required: [idKey, 'extractionStatus', 'provenanceAssurance'], optional: ['value'], forbidden: ['normalizedValue'] },
    (issues, entry, path) => {
      field(issues, entry, idKey, path, identifier);
      field(issues, entry, 'extractionStatus', path, enumOf(EXTRACTION_STATUSES));
      field(issues, entry, 'provenanceAssurance', path, classification('provenanceAssurance'));
      const status = entry.extractionStatus;
      const hasValue = has(entry, 'value');
      if (status === 'ok' && !hasValue) issues.add(childPath(path, 'value'), 'observation_value_missing_for_ok');
      if (status !== 'ok' && hasValue) issues.add(childPath(path, 'value'), 'observation_value_without_ok');
      field(issues, entry, 'value', path, valueCheck);
    },
  );
}

const changeApplicationEvidence = recordOf(
  {
    required: [
      'beforeArtifactDigest',
      'changeSetDigest',
      'afterArtifactDigest',
      'mappingStatus',
      'result',
      'producerId',
      'provenanceAssurance',
    ],
  },
  (issues, evidence, path) => {
    field(issues, evidence, 'mappingStatus', path, enumOf(CHANGE_MAPPING_STATUSES));
    field(issues, evidence, 'beforeArtifactDigest', path, digest);
    field(issues, evidence, 'changeSetDigest', path, digest);
    field(issues, evidence, 'afterArtifactDigest', path, digest);
    field(issues, evidence, 'result', path, enumOf(CHANGE_APPLICATION_RESULTS));
    field(issues, evidence, 'producerId', path, identifier);
    field(issues, evidence, 'provenanceAssurance', path, classification('provenanceAssurance'));
  },
);

// HD-G-07: explicit, closed substitution evidence. Never inferred from names or paths.
const targetSubstitution = recordOf(
  { required: ['targetArtifactDigest', 'kind', 'provenanceAssurance'] },
  (issues, evidence, path) => {
    field(issues, evidence, 'targetArtifactDigest', path, digest);
    field(issues, evidence, 'kind', path, enumOf(TARGET_SUBSTITUTION_KINDS));
    field(issues, evidence, 'provenanceAssurance', path, classification('provenanceAssurance'));
  },
);

// design.md §5.3 table. R0/R1 never need a Candidate digest; P0/P1 never use a reference snapshot.
export function checkCellBindingShape(issues: IssueCollector, record: UnknownRecord, cell: Cell): void {
  const rules = CELL_BINDING_RULES[cell];
  for (const key of CELL_BINDING_FIELDS) {
    const present = Object.hasOwn(record, key);
    if (rules[key] === 'required' && !present) issues.add(childPath('', key), 'cell_binding_required_missing');
    if (rules[key] === 'forbidden' && present) issues.add(childPath('', key), 'cell_binding_forbidden_present');
  }
}
