// Synthetic Evidence Bundle: three fixed files in a new directory.
//   verification-input.json   the assembled VerificationInput (synthetic RunRecords and bound artifacts)
//   verification-report.json  the VerificationReport produced by the existing Verifier
//   manifest.json             labels, SHA-256 of the two files and the digest of every artifact
// Writing never overwrites: the directory must not exist and every file is created exclusively.
// Reading opens only these three names inside the given directory (never a path taken from the bundle),
// refuses symbolic links, extra entries and oversized files, recomputes every SHA-256 and artifact digest,
// re-validates every artifact and regenerates the report with the Verifier. Bundles are JSON data only and
// are never executed. Integrity is checked; authenticity is not (the bundle is not signed).
//
// WP-M1-L2 Stage 2A: a local process bundle (port LOCAL_PROCESS_FAKE_DEPS or REAL_LOCAL) adds the closed localExecution
// block to the manifest: the port, the real execution, the fixed isolation / network / output / TOCTOU labels, every
// trial's outcome, the counts and the local comparison. The reader recomputes the trial table against the RunRecords and
// the comparison from their observations (the adapter's compareLocalObservations); any difference, a label that does not
// belong to the port, a trial that did not run or a verdict other than UNVERIFIED is refused. Only a COMPLETED run whose
// every trial was started by the port is a bundle; a STOPPED, refused or partial run never is.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeArtifactDigest,
  validateApprovalRecord,
  validateCandidate,
  validateChangeSet,
  validateProjectRequest,
  validateReproContract,
  validateRunRecord,
  validateRuntimeProfile,
  validateVerificationReport,
  type ValidationResult,
} from '../../verifier-core/src/index.ts';
import type { AssembledInput } from './assemble.ts';
import type { JsonObject } from './cases.ts';
import { compareLocalObservations } from '../../runner-controller/src/local-synthetic-execution.ts';
import {
  BUNDLE_FORMAT, CLI_ID, CLI_VERSION, LOCAL_EXECUTION_SUMMARY_FORMAT, LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL, LOCAL_PROCESS_FAKE_DEPS_NOTICES, LOCAL_PROCESS_FLOW_LABEL, LOCAL_REAL_NOTICES,
  LOCAL_SYNTHETIC_FLOW_LABEL, LOCAL_SYNTHETIC_NOTICES, LOCAL_SYNTHETIC_ORIGIN, NOTICES, REAL_OS_LABEL, RUNNER_INTEGRATION, SYNTHETIC_LABEL,
} from './labels.ts';
import { verifyInput, type VerificationOutcome } from './verify.ts';

export const INPUT_FILE = 'verification-input.json';
export const REPORT_FILE = 'verification-report.json';
export const MANIFEST_FILE = 'manifest.json';
const BUNDLE_FILES = Object.freeze([INPUT_FILE, MANIFEST_FILE, REPORT_FILE]);
const MAX_FILE_BYTES = 8 * 1024 * 1024;

export class BundleError extends Error {
  readonly issues: readonly string[];
  constructor(message: string, issues: readonly string[] = []) {
    super(message);
    this.issues = issues;
  }
}
export class OutputRefusedError extends Error {}

export interface BundleSource {
  readonly caseId: string;
  readonly variant: string | null;
  // WP-M1-L1: absent for the fixture bundle (format unchanged); local_synthetic_execution for the local four-cell flow.
  readonly origin?: typeof LOCAL_SYNTHETIC_ORIGIN;
  // WP-M1-L2 Stage 2A: the local execution summary of a local process run (built by local-flow.ts, checked on reading).
  readonly localExecution?: JsonObject;
}
// The two process ports a local process bundle may name, with their labels and what their trials must show.
const PROCESS_PORTS: Readonly<Record<string, { readonly label: string; readonly notices: readonly string[]; readonly realExecution: string; readonly executedBy: string }>> = Object.freeze({
  LOCAL_PROCESS_FAKE_DEPS: Object.freeze({ label: LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL, notices: LOCAL_PROCESS_FAKE_DEPS_NOTICES, realExecution: 'NOT_RUN', executedBy: 'FAKE_DEPS' }),
  REAL_LOCAL: Object.freeze({ label: LOCAL_PROCESS_FLOW_LABEL, notices: LOCAL_REAL_NOTICES, realExecution: 'LOCAL_PROCESS_NOT_ISOLATED', executedBy: 'LOCAL_PROCESS' }),
});
export const LOCAL_EXECUTION_FIXED = Object.freeze({
  format: LOCAL_EXECUTION_SUMMARY_FORMAT, runStatus: 'COMPLETED', isolation: 'NONE_NOT_ISOLATED', network: 'NOT_REQUIRED_NOT_BLOCKED', outputCapture: 'UTF8_DECODED_TEXT',
  toctou: 'NOT_PROVEN', evidenceClass: 'synthetic', provenanceAssurance: 'claim', engagement: 'absent', verifierVerdict: 'UNVERIFIED', localComparisonIsVerdict: false,
});
const LOCAL_EXECUTION_KEYS = [...Object.keys(LOCAL_EXECUTION_FIXED), 'port', 'realExecution', 'counts', 'trials', 'localComparison'].sort().join(',');
const LOCAL_TRIAL_KEYS = 'cell,executedBy,outputCapture,reasons,scenarioId,status,trialId,trialNumber';
// The fixed producer of the local synthetic records (runner-controller candidate-run-record.ts LOCAL_SYNTHETIC_PRODUCER_ID).
const LOCAL_PRODUCER_ID = 'synthetic-local-execution';

export interface WrittenBundle {
  readonly directory: string;
  readonly manifestSha256: string;
}

export interface LoadedBundle {
  readonly directory: string;
  readonly manifest: JsonObject;
  readonly manifestSha256: string;
  readonly outcome: VerificationOutcome;
}

const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const serialize = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

function artifactDigests(input: AssembledInput | JsonObject): JsonObject {
  const of = (value: unknown): unknown => (isObject(value) ? value.digest : undefined);
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value.map(of) : []);
  return {
    projectRequest: of(input.projectRequest),
    contract: of(input.contract),
    changeSet: of(input.changeSet),
    runtimeProfile: of(input.runtimeProfile),
    candidate: of(input.candidate),
    referenceSnapshot: input.referenceSnapshotDigest,
    approvals: list(input.approvals),
    runRecords: list(input.runRecords),
  };
}

function buildManifest(source: BundleSource, input: AssembledInput, outcome: VerificationOutcome, inputText: string, reportText: string): JsonObject {
  return {
    bundleFormat: BUNDLE_FORMAT,
    label: SYNTHETIC_LABEL,
    realOs: REAL_OS_LABEL,
    evidenceClass: 'synthetic',
    independence: 'self_run_private',
    runnerIntegration: RUNNER_INTEGRATION,
    producer: { cliId: CLI_ID, cliVersion: CLI_VERSION },
    caseId: source.caseId,
    variant: source.variant,
    verifier: outcome.report.verifier,
    overallVerdict: outcome.overallVerdict,
    reportDigest: outcome.report.digest,
    files: [
      { name: INPUT_FILE, sha256: sha256(inputText) },
      { name: REPORT_FILE, sha256: sha256(reportText) },
    ],
    artifactDigests: artifactDigests(input),
    ...(source.origin === LOCAL_SYNTHETIC_ORIGIN
      ? source.localExecution !== undefined
        ? { origin: LOCAL_SYNTHETIC_ORIGIN, executionLabel: PROCESS_PORTS[String(source.localExecution.port)]?.label ?? 'INVALID', notices: [...(PROCESS_PORTS[String(source.localExecution.port)]?.notices ?? [])], localExecution: source.localExecution }
        : { origin: LOCAL_SYNTHETIC_ORIGIN, executionLabel: LOCAL_SYNTHETIC_FLOW_LABEL, notices: [...LOCAL_SYNTHETIC_NOTICES] }
      : { notices: [...NOTICES] }),
  };
}

// Refuses an output path that already exists (lstat, not exists: a symbolic link, even a dangling one, is
// refused as well) or whose parent directory is missing. Checked before any work and again before writing.
export function assertOutputAvailable(directory: string): string {
  const target = path.resolve(directory);
  if (pathExists(target)) throw new OutputRefusedError('output_path_exists');
  if (!fs.existsSync(path.dirname(target))) throw new OutputRefusedError('output_parent_missing');
  return target;
}

// Creates `directory` (its parent must exist) and writes the bundle. Refuses an existing path.
export function writeBundle(directory: string, source: BundleSource, input: AssembledInput, outcome: VerificationOutcome): WrittenBundle {
  const target = assertOutputAvailable(directory);
  try {
    fs.mkdirSync(target, { mode: 0o755 });
  } catch {
    throw new OutputRefusedError('output_directory_not_created');
  }
  const inputText = serialize(input);
  const reportText = serialize(outcome.report);
  const manifestText = serialize(buildManifest(source, input, outcome, inputText, reportText));
  for (const [name, text] of [
    [INPUT_FILE, inputText],
    [REPORT_FILE, reportText],
    [MANIFEST_FILE, manifestText],
  ] as const)
    try {
      fs.writeFileSync(path.join(target, name), text, { flag: 'wx', mode: 0o644 });
    } catch {
      // Nothing is deleted or overwritten on failure; the partial directory is left for the user to inspect.
      throw new OutputRefusedError(`output_write_failed:${name}`);
    }
  return Object.freeze({ directory: target, manifestSha256: sha256(manifestText) });
}

function pathExists(target: string): boolean {
  try {
    fs.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

function readFixedFile(directory: string, name: string): Buffer {
  const file = path.join(directory, name);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch {
    throw new BundleError(`bundle_file_missing:${name}`);
  }
  if (!stat.isFile()) throw new BundleError(`bundle_file_not_regular:${name}`);
  if (stat.size > MAX_FILE_BYTES) throw new BundleError(`bundle_file_too_large:${name}`);
  return fs.readFileSync(file);
}

function parseJson(name: string, bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new BundleError(`bundle_file_not_json:${name}`);
  }
}

function checkArtifact(name: string, value: unknown, result: ValidationResult<unknown>): void {
  if (!result.ok) throw new BundleError(`bundle_artifact_invalid:${name}`, result.issues.map((i) => `${name}${i.path} ${i.rule}`));
  const digest = computeArtifactDigest(value);
  if (!digest.ok || !isObject(value) || digest.value !== value.digest) throw new BundleError(`bundle_artifact_digest_mismatch:${name}`);
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// Loads and re-verifies a bundle. Throws BundleError for anything that is not exactly a consistent synthetic
// bundle; the verdict returned is the one the Verifier produces again from the reloaded input.
export function readBundle(directory: string): LoadedBundle {
  const target = path.resolve(directory);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(target);
  } catch {
    throw new BundleError('bundle_directory_missing');
  }
  if (!stat.isDirectory()) throw new BundleError('bundle_not_a_directory');
  const entries = fs.readdirSync(target).sort();
  if (!sameJson(entries, [...BUNDLE_FILES].sort())) throw new BundleError('bundle_entries_unexpected');

  const manifestBytes = readFixedFile(target, MANIFEST_FILE);
  const inputBytes = readFixedFile(target, INPUT_FILE);
  const reportBytes = readFixedFile(target, REPORT_FILE);
  const manifest = parseJson(MANIFEST_FILE, manifestBytes);
  if (!isObject(manifest)) throw new BundleError('bundle_manifest_invalid');
  if (
    manifest.bundleFormat !== BUNDLE_FORMAT ||
    manifest.label !== SYNTHETIC_LABEL ||
    manifest.realOs !== REAL_OS_LABEL ||
    manifest.evidenceClass !== 'synthetic' ||
    manifest.independence !== 'self_run_private' ||
    manifest.runnerIntegration !== RUNNER_INTEGRATION
  )
    throw new BundleError('bundle_manifest_labels_invalid');
  const expectedFiles = [
    { name: INPUT_FILE, sha256: sha256(inputBytes) },
    { name: REPORT_FILE, sha256: sha256(reportBytes) },
  ];
  if (!sameJson(manifest.files, expectedFiles)) throw new BundleError('bundle_file_sha256_mismatch');

  const input = parseJson(INPUT_FILE, inputBytes);
  const storedReport = parseJson(REPORT_FILE, reportBytes);
  if (!isObject(input)) throw new BundleError('bundle_input_invalid');
  if (!Array.isArray(input.runRecords) || input.runRecords.length === 0 || !Array.isArray(input.approvals)) throw new BundleError('bundle_input_invalid');
  // Synthetic only: a bundle that contains measured records is refused before verification.
  if (!input.runRecords.every((r) => isObject(r) && r.evidenceClass === 'synthetic')) throw new BundleError('bundle_contains_non_synthetic_records');

  checkArtifact('projectRequest', input.projectRequest, validateProjectRequest(input.projectRequest));
  checkArtifact('contract', input.contract, validateReproContract(input.contract));
  checkArtifact('changeSet', input.changeSet, validateChangeSet(input.changeSet));
  checkArtifact('runtimeProfile', input.runtimeProfile, validateRuntimeProfile(input.runtimeProfile));
  checkArtifact('candidate', input.candidate, validateCandidate(input.candidate));
  (input.approvals as unknown[]).forEach((a, i) => checkArtifact(`approvals/${i}`, a, validateApprovalRecord(a)));
  (input.runRecords as unknown[]).forEach((r, i) => checkArtifact(`runRecords/${i}`, r, validateRunRecord(r)));
  if (!sameJson(manifest.artifactDigests, artifactDigests(input))) throw new BundleError('bundle_artifact_digests_mismatch');

  checkArtifact('verificationReport', storedReport, validateVerificationReport(storedReport));
  let outcome: VerificationOutcome;
  try {
    outcome = verifyInput(input);
  } catch (error) {
    throw new BundleError(`bundle_not_verifiable:${error instanceof Error ? error.message : 'unknown'}`);
  }
  // The stored report must be exactly the report the Verifier produces again from the stored input.
  if (!sameJson(storedReport, outcome.report)) throw new BundleError('bundle_report_not_reproduced');
  // WP-M1-L1: a local synthetic bundle holds claim-level records of the local producer only and is UNVERIFIED.
  if (Object.hasOwn(manifest, 'origin')) {
    const claimOnly = manifest.origin === LOCAL_SYNTHETIC_ORIGIN &&
      (input.runRecords as unknown[]).every((r) => isObject(r) && r.producerId === LOCAL_PRODUCER_ID && r.provenanceAssurance === 'claim') && outcome.overallVerdict === 'UNVERIFIED';
    const local = claimOnly && (Object.hasOwn(manifest, 'localExecution')
      ? localExecutionValid(manifest, input.runRecords as JsonObject[])
      : manifest.executionLabel === LOCAL_SYNTHETIC_FLOW_LABEL && sameJson(manifest.notices, LOCAL_SYNTHETIC_NOTICES));
    if (!local) throw new BundleError('bundle_manifest_labels_invalid');
  } else if (Object.hasOwn(manifest, 'localExecution')) throw new BundleError('bundle_manifest_labels_invalid');
  if (manifest.reportDigest !== outcome.report.digest || manifest.overallVerdict !== outcome.overallVerdict)
    throw new BundleError('bundle_manifest_report_mismatch');
  return Object.freeze({ directory: target, manifest, manifestSha256: sha256(manifestBytes), outcome });
}

// WP-M1-L2 Stage 2A: the localExecution block of a local process bundle, recomputed against the RunRecords. Closed keys
// and values; the labels and notices belong to the port; every trial ran (one claim-level record each, same cell,
// scenario and trial number); OBSERVED exactly when nothing failed and every observation was extracted; the counts and
// the local comparison recomputed. Anything else is refused.
function localExecutionValid(manifest: JsonObject, records: readonly JsonObject[]): boolean {
  const le = manifest.localExecution;
  if (!isObject(le) || Object.keys(le).sort().join(',') !== LOCAL_EXECUTION_KEYS) return false;
  const port = typeof le.port === 'string' && Object.hasOwn(PROCESS_PORTS, le.port) ? PROCESS_PORTS[le.port]! : undefined;
  if (port === undefined || manifest.executionLabel !== port.label || !sameJson(manifest.notices, port.notices) || le.realExecution !== port.realExecution) return false;
  for (const [k, v] of Object.entries(LOCAL_EXECUTION_FIXED)) if (le[k] !== v) return false;
  if (!Array.isArray(le.trials) || le.trials.length !== records.length || le.trials.length === 0) return false;
  const synth: { scenarioId: string; cell: string; status: string; observations: { observableId: string; extractionStatus: string; value?: unknown }[] }[] = [];
  for (const [i, t] of (le.trials as unknown[]).entries()) {
    const r = records[i];
    if (!isObject(t) || Object.keys(t).sort().join(',') !== LOCAL_TRIAL_KEYS || r === undefined) return false;
    if (t.executedBy !== port.executedBy || t.outputCapture !== 'UTF8_DECODED_TEXT' || (t.status !== 'OBSERVED' && t.status !== 'OBSERVATION_FAILED')) return false;
    if (r.runId !== t.trialId || r.cell !== t.cell || r.scenarioId !== t.scenarioId || r.trialNumber !== t.trialNumber) return false;
    if (!Array.isArray(t.reasons) || !t.reasons.every((x) => typeof x === 'string' && /^[a-z0-9_:.-]{1,128}$/.test(x))) return false;
    const obs = Array.isArray(r.observations) ? (r.observations as unknown[]).filter(isObject) : [];
    const extracted = obs.length > 0 && obs.every((o) => o.extractionStatus === 'ok');
    if ((t.status === 'OBSERVED') !== (t.reasons.length === 0) || (t.status === 'OBSERVED' && !extracted)) return false;
    synth.push({ scenarioId: String(t.scenarioId), cell: String(t.cell), status: String(t.status),
      observations: obs.map((o) => (o.extractionStatus === 'ok' ? { observableId: String(o.observableId), extractionStatus: 'ok', value: o.value } : { observableId: String(o.observableId), extractionStatus: String(o.extractionStatus) })) });
  }
  const trials = le.trials as JsonObject[];
  const counts = { total: trials.length, observed: trials.filter((t) => t.status === 'OBSERVED').length, observationFailed: trials.filter((t) => t.status === 'OBSERVATION_FAILED').length };
  if (!sameJson(le.counts, counts)) return false;
  let comparison: unknown;
  try {
    comparison = compareLocalObservations({ trials: synth } as unknown as Parameters<typeof compareLocalObservations>[0]);
  } catch {
    return false;
  }
  return sameJson(le.localComparison, comparison);
}
