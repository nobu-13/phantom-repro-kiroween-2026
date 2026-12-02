// Schema validators for the non-contract, non-RunRecord artifacts (requirements.md §3.1, 3.2, 3.4, 3.5, 3.7–3.10).
// Shape only: no cross-artifact value comparison, no verdict, no disclosure decision. Failures are artifact_invalid.
import type {
  ApprovalRecord,
  Candidate,
  ChangeSet,
  ProjectRequest,
  PublicVerificationSummary,
  RuntimeProfile,
  ShareManifest,
  VerificationReport,
} from '../contracts/artifacts.ts';
import {
  APPROVAL_KINDS,
  AXES,
  COMPARISON_RESULTS,
  CORRESPONDENCE_RELATIONS,
  DELTA_VOCABULARY,
  DISCLOSURE_CHECK_STATUSES,
  ENTRY_KINDS,
  INDEPENDENCE_VALUES,
  MINIMUM_TRIALS,
  REQUIRED_LIMITATION_STATEMENTS,
  STAGES,
  SUPPORT_STATUSES,
  TASK_A_INDEPENDENCE,
  USAGE_KINDS,
  VERDICTS,
  type ArtifactType,
} from '../contracts/enums.ts';
import { IssueCollector, type ValidationResult } from './issues.ts';
import { checkJsonValue, isPlainRecord } from './json-value.ts';
import {
  ENVELOPE_FIELDS,
  arrayOf,
  boolean,
  checkEnvelope,
  checkFields,
  checkReasonFields,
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
  literal,
  recordOf,
  relativePath,
  safeIntegerAtLeast,
  text,
  textList,
  type FieldSpec,
  type UnknownRecord,
} from './schema.ts';

type Body = (issues: IssueCollector, record: UnknownRecord) => void;

function validateArtifact<T>(input: unknown, type: ArtifactType, spec: FieldSpec, body: Body): ValidationResult<T> {
  const issues = new IssueCollector('artifact_invalid');
  checkJsonValue(input, '', issues);
  const record = expectRecord(issues, input, '');
  if (record !== undefined) {
    checkFields(issues, record, '', { ...spec, required: [...ENVELOPE_FIELDS, ...spec.required] });
    checkEnvelope(issues, record, type);
    body(issues, record);
    checkSelfDigest(issues, record);
  }
  return issues.result(input as T);
}

const fileEntry = recordOf({ required: ['path', 'digest'] }, (c, file, path) => {
  field(c, file, 'path', path, relativePath);
  field(c, file, 'digest', path, digest);
});

// TA-ACC-47: two entries naming the same normalized path ("a/b", "./a/b", "a//b", "a/./b") are a
// defect; the manifest must not let a consumer pick the first or the last.
function checkUniqueNormalizedPaths(issues: IssueCollector, value: unknown, path: string): void {
  if (!Array.isArray(value)) return;
  const seen = new Set<string>();
  value.forEach((item: unknown, index: number) => {
    if (!isPlainRecord(item) || typeof item.path !== 'string') return;
    const normalized = item.path.split('/').filter((segment) => segment !== '' && segment !== '.').join('/');
    if (seen.has(normalized)) issues.add(childPath(childPath(path, index), 'path'), 'duplicate_identifier');
    seen.add(normalized);
  });
}

// §3.1
export function validateProjectRequest(input: unknown): ValidationResult<ProjectRequest> {
  return validateArtifact<ProjectRequest>(
    input,
    'ProjectRequest',
    {
      required: ['requestId', 'entry', 'usage', 'allowedInputRefs', 'runtimeProfileId', 'inputSnapshotDigest'],
      forbidden: ['hostPath', 'connectionTarget', 'secrets', 'credentials', 'verdict', 'overallVerdict', 'shareApproval'],
    },
    (c, r) => {
      field(c, r, 'requestId', '', identifier);
      field(c, r, 'entry', '', enumOf(ENTRY_KINDS));
      field(c, r, 'usage', '', enumOf(USAGE_KINDS));
      field(c, r, 'allowedInputRefs', '', arrayOf(identifier, 1));
      field(c, r, 'runtimeProfileId', '', identifier);
      field(c, r, 'inputSnapshotDigest', '', digest);
    },
  );
}

// §3.2
export function validateRuntimeProfile(input: unknown): ValidationResult<RuntimeProfile> {
  return validateArtifact<RuntimeProfile>(
    input,
    'RuntimeProfile',
    {
      required: [
        'profileId',
        'profileVersion',
        'os',
        'cpu',
        'runtime',
        'supportedFeatures',
        'dependencyAcquisition',
        'isolationDeclaration',
        'supportStatus',
        'capabilities',
        'minimumTrials',
        'measuredPassEnabled',
      ],
      forbidden: ['hostSecrets', 'secrets', 'credentials'],
    },
    (c, r) => {
      field(c, r, 'profileId', '', identifier);
      field(c, r, 'profileVersion', '', identifier);
      field(c, r, 'os', '', text);
      field(c, r, 'cpu', '', text);
      field(
        c,
        r,
        'runtime',
        '',
        recordOf({ required: ['kind', 'version'] }, (c2, runtime, path) => {
          field(c2, runtime, 'kind', path, identifier);
          field(c2, runtime, 'version', path, pinnedVersion);
        }),
      );
      field(c, r, 'supportedFeatures', '', arrayOf(identifier));
      field(c, r, 'dependencyAcquisition', '', identifier);
      field(c, r, 'isolationDeclaration', '', identifier);
      field(c, r, 'supportStatus', '', enumOf(SUPPORT_STATUSES));
      field(c, r, 'minimumTrials', '', safeIntegerAtLeast(MINIMUM_TRIALS, 'trials_below_minimum'));
      field(
        c,
        r,
        'capabilities',
        '',
        recordOf({ required: ['engagementObservation', 'changeApplicationEvidence'] }, (c2, caps, path) => {
          field(c2, caps, 'changeApplicationEvidence', path, boolean);
          field(
            c2,
            caps,
            'engagementObservation',
            path,
            recordOf({ required: ['available'], optional: ['methodId'] }, (c3, engagement, engagementPath) => {
              field(c3, engagement, 'available', engagementPath, boolean);
              field(c3, engagement, 'methodId', engagementPath, identifier);
              if (engagement.available === true && !has(engagement, 'methodId'))
                c3.add(childPath(engagementPath, 'methodId'), 'engagement_method_required');
              if (engagement.available === false && has(engagement, 'methodId'))
                c3.add(childPath(engagementPath, 'methodId'), 'engagement_method_without_capability');
            }),
          );
        }),
      );
      // Structurally both true and false are representable. Whether a profile declaring true may be used
      // is a repository-policy question (src/policy/repository-policy.ts), not artifact validity.
      field(c, r, 'measuredPassEnabled', '', boolean);
    },
  );
}

// §3.4
// Implementation decision (Core-1 review): v1 fixes before/after artifact identity with
// beforeArtifactDigest and afterArtifactDigest (both required). patchDigest is optional additional
// evidence and never replaces them. A ChangeSet without fixed before/after identity is not accepted.
export function validateChangeSet(input: unknown): ValidationResult<ChangeSet> {
  return validateArtifact<ChangeSet>(
    input,
    'ChangeSet',
    {
      required: [
        'changeSetId',
        'targetDependency',
        'beforeVersion',
        'beforeArtifactDigest',
        'afterVersion',
        'afterArtifactDigest',
        'applicationScope',
        'derivationRule',
      ],
      optional: ['patchDigest'],
      forbidden: ['p1Specification', 'independentP1', 'expectedP1'],
    },
    (c, r) => {
      field(c, r, 'changeSetId', '', identifier);
      field(c, r, 'targetDependency', '', recordOf({ required: ['name'] }, (c2, dep, path) => field(c2, dep, 'name', path, text)));
      field(c, r, 'beforeVersion', '', pinnedVersion);
      field(c, r, 'afterVersion', '', pinnedVersion);
      field(c, r, 'beforeArtifactDigest', '', digest);
      field(c, r, 'afterArtifactDigest', '', digest);
      field(c, r, 'patchDigest', '', digest);
      field(c, r, 'applicationScope', '', arrayOf(relativePath, 1));
      field(c, r, 'derivationRule', '', literal('apply_same_change_set_to_p0'));
      // requirements.md §3.4 検証責務: before and after must differ.
      if (typeof r.beforeArtifactDigest === 'string' && r.beforeArtifactDigest === r.afterArtifactDigest)
        c.add('/afterArtifactDigest', 'change_set_without_difference');
    },
  );
}

// §3.5
export function validateCandidate(input: unknown): ValidationResult<Candidate> {
  return validateArtifact<Candidate>(
    input,
    'Candidate',
    {
      required: [
        'candidateId',
        'files',
        'transformationRecord',
        'remainingConstraints',
        'candidateOrigin',
        'generatorId',
        'sourceInputSnapshotDigest',
      ],
      // A Candidate cannot carry a verdict, approvals, observations or classifications it may not assign.
      forbidden: [
        'verdict',
        'passClaim',
        'publicApproval',
        'observations',
        'evidenceClass',
        'provenanceAssurance',
        'independence',
      ],
    },
    (c, r) => {
      field(c, r, 'candidateId', '', identifier);
      field(c, r, 'files', '', arrayOf(fileEntry, 1));
      checkUniqueNormalizedPaths(c, r.files, '/files');
      field(c, r, 'transformationRecord', '', textList(0));
      field(c, r, 'remainingConstraints', '', textList(0));
      field(c, r, 'candidateOrigin', '', classification('candidateOrigin'));
      field(c, r, 'generatorId', '', identifier);
      field(c, r, 'sourceInputSnapshotDigest', '', digest);
    },
  );
}

const reasonedAxis = (extra: FieldSpec) =>
  recordOf(
    { required: ['axis', 'verdict', ...extra.required], optional: ['reasonCode', 'detail', ...(extra.optional ?? [])], forbidden: extra.forbidden ?? [] },
    (c, axis, path) => {
      field(c, axis, 'axis', path, enumOf(AXES));
      field(c, axis, 'verdict', path, enumOf(VERDICTS));
      checkReasonFields(c, axis, path);
    },
  );

function checkLimitations(issues: IssueCollector, record: UnknownRecord): void {
  field(issues, record, 'limitations', '', textList(1));
  const list = record.limitations;
  if (!Array.isArray(list)) return;
  for (const statement of REQUIRED_LIMITATION_STATEMENTS)
    if (!list.includes(statement)) issues.add('/limitations', 'required_limitation_statement_missing');
}

// §3.7
export function validateVerificationReport(input: unknown): ValidationResult<VerificationReport> {
  const evidenceRef = recordOf({ required: ['runId', 'trialNumber'], optional: ['observableId'] }, (c, ref, path) => {
    field(c, ref, 'runId', path, identifier);
    field(c, ref, 'trialNumber', path, safeIntegerAtLeast(1));
    field(c, ref, 'observableId', path, identifier);
  });
  const axis = (issues: IssueCollector, value: unknown, path: string): void => {
    reasonedAxis({ required: ['evidenceRefs'], optional: ['stage'] })(issues, value, path);
    if (!isPlainRecord(value)) return;
    field(issues, value, 'stage', path, enumOf(STAGES));
    field(issues, value, 'evidenceRefs', path, arrayOf(evidenceRef));
  };
  return validateArtifact<VerificationReport>(
    input,
    'VerificationReport',
    {
      required: [
        'boundDigests',
        'verifier',
        'axes',
        'comparisons',
        'overallVerdict',
        'evidenceClass',
        'candidateOrigin',
        'independence',
        'unverifiedScope',
        'limitations',
      ],
      // requirements.md §3.7 禁止: private values, secrets and their hashes, unobserved independence, fix outcomes.
      forbidden: ['privateObservations', 'observedValues', 'secrets', 'secretHashes', 'fixOutcome', 'equivalenceProof'],
    },
    (c, r) => {
      field(
        c,
        r,
        'boundDigests',
        '',
        recordOf(
          {
            required: [
              'contractDigest',
              'changeSetDigest',
              'runtimeProfileDigest',
              'referenceSnapshotDigest',
              'candidateDigest',
              'runRecordDigests',
              'approvalDigests',
            ],
          },
          (c2, bound, path) => {
            for (const key of ['contractDigest', 'changeSetDigest', 'runtimeProfileDigest', 'referenceSnapshotDigest', 'candidateDigest'])
              field(c2, bound, key, path, digest);
            field(c2, bound, 'runRecordDigests', path, arrayOf(digest, 1));
            field(c2, bound, 'approvalDigests', path, arrayOf(digest));
          },
        ),
      );
      field(
        c,
        r,
        'verifier',
        '',
        recordOf({ required: ['verifierId', 'verifierVersion', 'policyDigest'] }, (c2, verifier, path) => {
          field(c2, verifier, 'verifierId', path, identifier);
          field(c2, verifier, 'verifierVersion', path, identifier);
          field(c2, verifier, 'policyDigest', path, digest);
        }),
      );
      field(c, r, 'axes', '', arrayOf(axis, 1));
      checkUnique(c, r.axes, '/axes', 'axis');
      field(
        c,
        r,
        'comparisons',
        '',
        arrayOf(
          recordOf(
            {
              required: ['scenarioId', 'observableId', 'relation', 'result'],
              optional: ['deltaVocabulary'],
              // The report holds comparison results, never observation values (design.md §6).
              forbidden: ['value', 'referenceValue', 'phantomValue', 'observedValue'],
            },
            (c2, comparison, path) => {
              field(c2, comparison, 'scenarioId', path, identifier);
              field(c2, comparison, 'observableId', path, identifier);
              field(c2, comparison, 'relation', path, enumOf(CORRESPONDENCE_RELATIONS));
              field(c2, comparison, 'result', path, enumOf(COMPARISON_RESULTS));
              field(c2, comparison, 'deltaVocabulary', path, enumOf(DELTA_VOCABULARY));
            },
          ),
        ),
      );
      field(c, r, 'overallVerdict', '', enumOf(VERDICTS));
      field(c, r, 'evidenceClass', '', classification('evidenceClass'));
      field(c, r, 'candidateOrigin', '', classification('candidateOrigin'));
      // TA-REQ-26 / TA-ACC-30: the Task A report may only state self_run_private.
      field(c, r, 'independence', '', (c2, value, path) => {
        classification('independence')(c2, value, path);
        if (typeof value === 'string' && value !== TASK_A_INDEPENDENCE && (INDEPENDENCE_VALUES as readonly string[]).includes(value))
          c2.add(path, 'independence_not_permitted_in_task_a');
      });
      field(c, r, 'unverifiedScope', '', textList(1));
      checkLimitations(c, r);
    },
  );
}

// §3.8 (binding/shape only; disclosure inspection is out of Core-1 scope)
export function validateShareManifest(input: unknown): ValidationResult<ShareManifest> {
  return validateArtifact<ShareManifest>(
    input,
    'ShareManifest',
    {
      required: ['files', 'dependencies', 'publicVerificationSummaryDigest', 'disclosureCheck', 'constraints'],
      forbidden: ['verificationReportDigest', 'runRecords', 'runRecordDigests', 'runId', 'runIds', 'privateMapping', 'secrets', 'secretHashes'],
    },
    (c, r) => {
      field(
        c,
        r,
        'files',
        '',
        arrayOf((c2, value, path) => {
          fileEntry(c2, value, path);
          // requirements.md §3.8 禁止: a .git directory with history.
          if (isPlainRecord(value) && typeof value.path === 'string' && value.path.split('/').includes('.git'))
            c2.add(childPath(path, 'path'), 'git_history_forbidden');
        }, 1),
      );
      field(
        c,
        r,
        'dependencies',
        '',
        arrayOf(
          recordOf({ required: ['name', 'version', 'license'] }, (c2, dep, path) => {
            field(c2, dep, 'name', path, text);
            field(c2, dep, 'version', path, identifier);
            field(c2, dep, 'license', path, text);
          }),
        ),
      );
      field(c, r, 'publicVerificationSummaryDigest', '', digest);
      field(
        c,
        r,
        'disclosureCheck',
        '',
        recordOf({ required: ['status'] }, (c2, check, path) => field(c2, check, 'status', path, enumOf(DISCLOSURE_CHECK_STATUSES))),
      );
      field(c, r, 'constraints', '', textList(0));
    },
  );
}

// §3.9
export function validateApprovalRecord(input: unknown): ValidationResult<ApprovalRecord> {
  return validateArtifact<ApprovalRecord>(
    input,
    'ApprovalRecord',
    {
      required: ['approvalId', 'kind', 'targetDigest', 'contractVersion', 'checkVersion', 'verifierVersion', 'userAction'],
      // requirements.md §3.9 禁止: automatic generation, permanent safety certification, time-based expiry.
      forbidden: ['expiresAt', 'validUntil', 'autoGenerated', 'generatedBy', 'safetyCertification'],
    },
    (c, r) => {
      field(c, r, 'approvalId', '', identifier);
      field(c, r, 'kind', '', enumOf(APPROVAL_KINDS));
      field(c, r, 'targetDigest', '', digest);
      field(c, r, 'contractVersion', '', identifier);
      field(c, r, 'checkVersion', '', identifier);
      field(c, r, 'verifierVersion', '', identifier);
      field(
        c,
        r,
        'userAction',
        '',
        recordOf({ required: ['actionId', 'kind'] }, (c2, action, path) => {
          field(c2, action, 'actionId', path, identifier);
          field(c2, action, 'kind', path, literal('explicit_user_action'));
        }),
      );
    },
  );
}

// §3.10 (shape only; TA-ACC-31/44 disclosure checks are not part of Core-1)
export function validatePublicVerificationSummary(input: unknown): ValidationResult<PublicVerificationSummary> {
  return validateArtifact<PublicVerificationSummary>(
    input,
    'PublicVerificationSummary',
    {
      required: [
        'axes',
        'overallVerdict',
        'evidenceClass',
        'candidateOrigin',
        'independence',
        'limitations',
        'unverifiedScope',
        'sharedArtifactDigests',
        'verifierVersion',
      ],
      optional: ['reproContractDigest'],
      forbidden: [
        'runRecordDigests',
        'runId',
        'runIds',
        'evidenceRefs',
        'privateObservations',
        'referenceSnapshotDigest',
        'verificationReportDigest',
        'secrets',
        'secretHashes',
      ],
    },
    (c, r) => {
      field(c, r, 'axes', '', arrayOf(reasonedAxis({ required: [], forbidden: ['evidenceRefs', 'stage'] }), 1));
      checkUnique(c, r.axes, '/axes', 'axis');
      field(c, r, 'overallVerdict', '', enumOf(VERDICTS));
      field(c, r, 'evidenceClass', '', classification('evidenceClass'));
      field(c, r, 'candidateOrigin', '', classification('candidateOrigin'));
      field(c, r, 'independence', '', classification('independence'));
      field(c, r, 'limitations', '', textList(1));
      field(c, r, 'unverifiedScope', '', textList(1));
      field(
        c,
        r,
        'sharedArtifactDigests',
        '',
        arrayOf(
          recordOf({ required: ['name', 'digest'] }, (c2, entry, path) => {
            field(c2, entry, 'name', path, text);
            field(c2, entry, 'digest', path, digest);
          }),
        ),
      );
      field(c, r, 'reproContractDigest', '', digest);
      field(c, r, 'verifierVersion', '', identifier);
    },
  );
}
