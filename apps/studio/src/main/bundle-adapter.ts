// Synthetic Bundle read adapter (main process only). Reads a user-selected bundle directory with the existing
// reader in packages/synthetic-cli, which re-checks every file SHA-256, every artifact digest and every Task A
// validator and regenerates the VerificationReport with the Verifier. This adapter never decides a verdict and
// never writes: it copies the reader's results into a BundleView for display.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { BundleError, INPUT_FILE, MANIFEST_FILE, REPORT_FILE, readBundle, type LoadedBundle } from '../../../../packages/synthetic-cli/src/bundle.ts';
import {
  LOCAL_MATCHES,
  RECORD_NOT_PROOF,
  type AxisView,
  type BundleFileView,
  type BundleView,
  type CellId,
  type ComparisonView,
  type EvidenceOrigin,
  type EvidenceOriginView,
  type IntegrityCheckView,
  type LocalComparisonScenarioView,
  type LocalExecutionView,
  type LocalMatch,
  type ObservableView,
  type RunRecordRowView,
  type TrialCountView,
} from '../shared/bundle-view.ts';
import type { BundleResult } from '../shared/ipc.ts';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const CELLS: readonly CellId[] = ['R0', 'R1', 'P0', 'P1'];
const MAX_VALUE_TEXT = 200;
const MAX_EVIDENCE_REFS = 500;

export const INTEGRITY_CHECKS: readonly IntegrityCheckView[] = Object.freeze([
  { id: 'entries', label: 'Exactly three bundle files, no symbolic links, each at most 8 MiB', status: 'checked' },
  { id: 'labels', label: 'Manifest labels: SYNTHETIC, NOT REAL_OS VERIFIED, Runner NOT_INTEGRATED', status: 'checked' },
  { id: 'sha256', label: 'SHA-256 of verification-input.json and verification-report.json match the manifest', status: 'checked' },
  { id: 'synthetic-only', label: 'Every RunRecord has evidenceClass synthetic', status: 'checked' },
  { id: 'validators', label: 'Every artifact passes its Task A validator', status: 'checked' },
  { id: 'digests', label: 'Every artifact digest matches its content and the manifest', status: 'checked' },
  { id: 'report', label: 'The Verifier regenerated the report; it equals the stored report', status: 'checked' },
] as const);

// Product Completion WP-1: a local process bundle also had its localExecution block recomputed by the reader.
export const LOCAL_SUMMARY_CHECK: IntegrityCheckView = Object.freeze({
  id: 'local-summary',
  label: 'The local execution summary (trials, counts, local comparison) equals what the reader recomputed from the RunRecords',
  status: 'checked',
});

// The notices of a fixture bundle: the synthetic CLI's fixture notices (labels.ts NOTICES), the fourth one worded without the
// package path because Studio's sources may not name that package (test/static/boundary.test.ts). The reader does not check
// the notices of a fixture manifest, so Studio shows these constants instead of the manifest text. A local bundle's notices
// are checked by the reader to be exactly its port's notices.
export const FIXTURE_NOTICES: readonly string[] = Object.freeze([
  'SYNTHETIC: every RunRecord comes from a bundled, hand-written static fixture. No application, Runner, process or VM ran.',
  'NOT REAL_OS VERIFIED: no real operating system execution was performed or observed.',
  'The provenance values in the fixture are Task A fixture values for a hypothetical Runner output. They are not evidence recorded by a PHANTOM REPRO Runner and are not measured evidence.',
  'Task B Runner: not integrated. This demo does not use the Runner Controller package.',
  'The bundle is integrity-checked (SHA-256, artifact digests, report regeneration). It is not signed: whoever can rewrite every file consistently can produce another valid bundle.',
  'A synthetic PASS shows that the Verifier accepts this fixture. It does not show that any real application behaves this way.',
]);
const LOCAL_ORIGIN = 'local_synthetic_execution';
const LOCAL_PORTS: Readonly<Record<string, { readonly origin: EvidenceOrigin; readonly executedBy: string }>> = Object.freeze({
  LOCAL_PROCESS_FAKE_DEPS: Object.freeze({ origin: 'LOCAL_PROCESS_FAKE_DEPS', executedBy: 'FAKE_DEPS' }),
  REAL_LOCAL: Object.freeze({ origin: 'REAL_LOCAL', executedBy: 'LOCAL_PROCESS' }),
});
const TRIAL_STATUSES = ['OBSERVED', 'OBSERVATION_FAILED'];
const unrecognised = (): never => {
  throw new BundleError('bundle_origin_unrecognised');
};
const localMatch = (v: unknown): LocalMatch => ((LOCAL_MATCHES as readonly unknown[]).includes(v) ? (v as LocalMatch) : unrecognised());
const changed = (v: unknown): boolean | 'UNKNOWN' => (v === true || v === false || v === 'UNKNOWN' ? v : unrecognised());
const count0 = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : unrecognised());

// Classifies a bundle the reader accepted by its verified origin and port, with closed values only. Anything it does not
// recognise refuses the bundle (REJECTED, no verdict): Studio never guesses how RunRecords were produced.
export function evidenceOriginOf(manifest: Json, recordCount: number, overallVerdict: string): { readonly view: EvidenceOriginView; readonly notices: readonly string[] } {
  const hasOrigin = Object.hasOwn(manifest, 'origin');
  const hasLocal = Object.hasOwn(manifest, 'localExecution');
  if (!hasOrigin && !hasLocal) return { view: Object.freeze({ origin: 'FIXTURE', local: null }), notices: FIXTURE_NOTICES };
  if (manifest.origin !== LOCAL_ORIGIN) return unrecognised();
  const notices = Object.freeze([...list(manifest.notices).map((n) => (typeof n === 'string' ? n : unrecognised())), RECORD_NOT_PROOF]);
  if (!hasLocal) return { view: Object.freeze({ origin: 'LOCAL_SYNTHETIC_FAKE', local: null }), notices };
  const le = manifest.localExecution;
  if (!isObject(le) || typeof le.port !== 'string' || !Object.hasOwn(LOCAL_PORTS, le.port)) return unrecognised();
  const port = LOCAL_PORTS[le.port]!;
  if (le.provenanceAssurance !== 'claim' || le.engagement !== 'absent' || le.verifierVerdict !== 'UNVERIFIED' || overallVerdict !== 'UNVERIFIED' || le.localComparisonIsVerdict !== false) return unrecognised();
  const trials = list(le.trials);
  const statusCounts = new Map<string, number>();
  for (const t of trials) {
    if (!isObject(t) || t.executedBy !== port.executedBy || typeof t.status !== 'string' || !TRIAL_STATUSES.includes(t.status)) return unrecognised();
    statusCounts.set(t.status, (statusCounts.get(t.status) ?? 0) + 1);
  }
  const c = isObject(le.counts) ? le.counts : {};
  const counts = Object.freeze({ total: count0(c.total), observed: count0(c.observed), observationFailed: count0(c.observationFailed) });
  if (counts.total !== trials.length || counts.total !== recordCount || counts.observed + counts.observationFailed !== counts.total ||
    counts.observed !== (statusCounts.get('OBSERVED') ?? 0)) return unrecognised();
  const cmp = isObject(le.localComparison) ? le.localComparison : {};
  if (cmp.notAVerifierVerdict !== true) return unrecognised();
  const scenarios: LocalComparisonScenarioView[] = list(cmp.scenarios).map((s) => {
    if (!isObject(s) || typeof s.scenarioId !== 'string') return unrecognised();
    return Object.freeze({
      scenarioId: s.scenarioId,
      beforeR0P0: localMatch(s.beforeR0P0),
      afterR1P1: localMatch(s.afterR1P1),
      changeSameInBoth: localMatch(s.changeSameInBoth),
      referenceChanged: changed(s.referenceChanged),
      phantomChanged: changed(s.phantomChanged),
    });
  });
  const local: LocalExecutionView = Object.freeze({
    port: le.port as LocalExecutionView['port'],
    realExecution: str(le.realExecution),
    runStatus: str(le.runStatus),
    isolation: str(le.isolation),
    network: str(le.network),
    outputCapture: str(le.outputCapture),
    toctou: str(le.toctou),
    provenanceAssurance: 'claim',
    engagement: 'absent',
    counts,
    trialStatusCounts: Object.freeze([...statusCounts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([status, n]) => Object.freeze({ status, count: n }))),
    executedBy: port.executedBy,
    scenarios: Object.freeze(scenarios),
  });
  return { view: Object.freeze({ origin: port.origin, local }), notices };
}

export function newSessionId(): string {
  return `bundle-${randomBytes(16).toString('hex')}`;
}

function shortValue(value: unknown): string | null {
  if (value === undefined) return null;
  const text = JSON.stringify(value);
  if (text === undefined) return null;
  return text.length > MAX_VALUE_TEXT ? `${text.slice(0, MAX_VALUE_TEXT - 1)}…` : text;
}

function count(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function fileSize(directory: string, name: string): number {
  try {
    return fs.lstatSync(path.join(directory, name)).size;
  } catch {
    return 0;
  }
}

// Builds the display view from a bundle the reader has already accepted.
export function toBundleView(loaded: LoadedBundle, sessionId: string, now: Date): BundleView {
  const report = loaded.outcome.report as unknown as Json;
  const manifest = loaded.manifest;
  // readBundle does not return the parsed input, so it is read again here. It must be byte-identical to the file
  // the reader verified (same SHA-256 as recorded in the verified manifest); otherwise the bundle changed while
  // it was being read and is refused.
  const inputBytes = fs.readFileSync(path.join(loaded.directory, INPUT_FILE));
  const recordedInputSha = str(list(manifest.files).filter(isObject).find((f) => f.name === INPUT_FILE)?.sha256);
  if (createHash('sha256').update(inputBytes).digest('hex') !== recordedInputSha) throw new BundleError('bundle_changed_during_read');
  const input = JSON.parse(inputBytes.toString('utf8')) as Json;
  const contract = isObject(input.contract) ? input.contract : {};
  const changeSet = isObject(input.changeSet) ? input.changeSet : {};
  const profile = isObject(input.runtimeProfile) ? input.runtimeProfile : {};
  const candidate = isObject(input.candidate) ? input.candidate : {};
  const mode = isObject(contract.mode) ? contract.mode : {};
  const verifier = isObject(report.verifier) ? report.verifier : {};
  const producer = isObject(manifest.producer) ? manifest.producer : {};
  const runtime = isObject(profile.runtime) ? profile.runtime : {};

  const axes: AxisView[] = list(report.axes).filter(isObject).map((a) => ({
    axis: str(a.axis),
    verdict: str(a.verdict) as AxisView['verdict'],
    reasonCode: typeof a.reasonCode === 'string' ? a.reasonCode : null,
    detail: typeof a.detail === 'string' ? a.detail : null,
    stage: typeof a.stage === 'string' ? a.stage : null,
    evidenceRefCount: list(a.evidenceRefs).length,
    evidenceRefs: list(a.evidenceRefs)
      .filter(isObject)
      .slice(0, MAX_EVIDENCE_REFS)
      .map((r) => ({ runId: str(r.runId), trialNumber: num(r.trialNumber), observableId: str(r.observableId) })),
  }));

  const comparisons: ComparisonView[] = list(report.comparisons).filter(isObject).map((c) => ({
    scenarioId: str(c.scenarioId),
    observableId: str(c.observableId),
    relation: str(c.relation),
    result: str(c.result),
    deltaVocabulary: typeof c.deltaVocabulary === 'string' ? c.deltaVocabulary : null,
  }));

  const observables: ObservableView[] = list(contract.observables).filter(isObject).map((o) => ({
    observableId: str(o.observableId),
    observableType: str(o.observableType),
    relation: isObject(o.correspondence) ? str(o.correspondence.relation) : '',
    required: o.required === true,
  }));

  const records = list(input.runRecords).filter(isObject);
  // Product Completion WP-1: the Evidence origin and the known limitations of this bundle (closed values; else refused).
  const origin = evidenceOriginOf(manifest, records.length, loaded.outcome.overallVerdict);
  const scenarios = list(contract.scenarios).filter(isObject);
  const trials: TrialCountView[] = [];
  for (const scenario of scenarios) {
    const scenarioId = str(scenario.scenarioId);
    const planned = isObject(scenario.trials) ? scenario.trials : {};
    for (const cell of CELLS)
      trials.push({
        scenarioId,
        cell,
        planned: num(planned[cell]),
        recorded: records.filter((r) => r.scenarioId === scenarioId && r.cell === cell).length,
      });
  }

  const byExecutionStatus: Record<string, number> = {};
  const byProvenance: Record<string, number> = {};
  let observationsTotal = 0;
  let observationsNotOk = 0;
  const producerIds = new Set<string>();
  const runRecords: RunRecordRowView[] = records.map((r) => {
    count(byExecutionStatus, str(r.executionStatus, 'unknown'));
    count(byProvenance, str(r.provenanceAssurance, 'unknown'));
    producerIds.add(str(r.producerId, 'unknown'));
    const observations = list(r.observations).filter(isObject).map((o) => {
      observationsTotal++;
      if (o.extractionStatus !== 'ok') observationsNotOk++;
      return {
        observableId: str(o.observableId),
        extractionStatus: str(o.extractionStatus, 'unknown'),
        provenanceAssurance: str(o.provenanceAssurance, 'unknown'),
        value: shortValue(o.value),
      };
    });
    return {
      runId: str(r.runId),
      cell: str(r.cell) as CellId,
      scenarioId: str(r.scenarioId),
      trialNumber: num(r.trialNumber),
      declaredExecutionStatus: str(r.executionStatus, 'unknown'),
      provenanceAssurance: str(r.provenanceAssurance, 'unknown'),
      observations,
      digest: str(r.digest),
    };
  });
  runRecords.sort((a, b) => a.scenarioId.localeCompare(b.scenarioId) || CELLS.indexOf(a.cell) - CELLS.indexOf(b.cell) || a.trialNumber - b.trialNumber);

  const manifestFiles = list(manifest.files).filter(isObject);
  const sha = (name: string): string => str(manifestFiles.find((f) => f.name === name)?.sha256);
  const files: BundleFileView[] = [
    { name: MANIFEST_FILE, bytes: fileSize(loaded.directory, MANIFEST_FILE), sha256: loaded.manifestSha256, role: 'manifest' },
    { name: INPUT_FILE, bytes: fileSize(loaded.directory, INPUT_FILE), sha256: sha(INPUT_FILE), role: 'input' },
    { name: REPORT_FILE, bytes: fileSize(loaded.directory, REPORT_FILE), sha256: sha(REPORT_FILE), role: 'report' },
  ];

  const digests = isObject(manifest.artifactDigests) ? manifest.artifactDigests : {};
  const artifactDigests: { name: string; digest: string }[] = [];
  for (const [name, value] of Object.entries(digests)) {
    if (typeof value === 'string') artifactDigests.push({ name, digest: value });
    else if (Array.isArray(value)) value.forEach((d, i) => artifactDigests.push({ name: `${name}[${i}]`, digest: str(d) }));
  }

  return Object.freeze({
    sessionId,
    directoryName: path.basename(loaded.directory),
    loadedAtIso: now.toISOString(),
    bundleFormat: str(manifest.bundleFormat),
    labels: { synthetic: str(manifest.label), realOs: str(manifest.realOs), runnerIntegration: str(manifest.runnerIntegration) },
    evidenceClass: 'synthetic' as const,
    independence: str(report.independence),
    candidateOrigin: str(report.candidateOrigin),
    candidateId: str(candidate.candidateId),
    generatorId: str(candidate.generatorId),
    producer: { cliId: str(producer.cliId), cliVersion: str(producer.cliVersion) },
    caseId: str(manifest.caseId),
    variant: typeof manifest.variant === 'string' ? manifest.variant : null,
    verifier: { verifierId: str(verifier.verifierId), verifierVersion: str(verifier.verifierVersion), policyDigest: str(verifier.policyDigest) },
    overallVerdict: loaded.outcome.overallVerdict,
    reportDigest: str(report.digest),
    manifestSha256: `sha256:${loaded.manifestSha256}`,
    axes,
    comparisons,
    contract: {
      contractId: str(contract.contractId),
      contractVersion: str(contract.contractVersion),
      entry: str(mode.entry),
      requiredAxes: list(mode.requiredAxes).map((a) => str(a)),
      scenarioIds: scenarios.map((s) => str(s.scenarioId)),
      observables,
    },
    changeSet: {
      changeSetId: str(changeSet.changeSetId),
      targetDependency: isObject(changeSet.targetDependency) ? str(changeSet.targetDependency.name) : '',
      beforeVersion: str(changeSet.beforeVersion),
      afterVersion: str(changeSet.afterVersion),
      applicationScope: list(changeSet.applicationScope).map((s) => str(s)),
      derivationRule: str(changeSet.derivationRule),
    },
    runtimeProfile: {
      profileId: str(profile.profileId),
      os: str(profile.os),
      cpu: str(profile.cpu),
      runtime: `${str(runtime.kind)} ${str(runtime.version)}`.trim(),
      isolationDeclaration: str(profile.isolationDeclaration),
      supportStatus: str(profile.supportStatus),
      measuredPassEnabled: profile.measuredPassEnabled === true,
      minimumTrials: num(profile.minimumTrials),
    },
    trials,
    plannedTrialsTotal: trials.reduce((s, t) => s + t.planned, 0),
    recordedTrialsTotal: records.length,
    records: { total: records.length, byExecutionStatus, byProvenance, observationsTotal, observationsNotOk, producerIds: [...producerIds].sort() },
    runRecords,
    files,
    artifactDigests,
    integrityChecks: origin.view.local === null ? INTEGRITY_CHECKS : Object.freeze([...INTEGRITY_CHECKS, LOCAL_SUMMARY_CHECK]),
    limitations: list(report.limitations).map((l) => str(l)),
    unverifiedScope: list(report.unverifiedScope).map((l) => str(l)),
    notices: origin.notices,
    evidenceOrigin: origin.view,
  });
}

// Reads and verifies a bundle directory. Never throws: every failure becomes a REJECTED result with the reader's
// code. Issue details are kept short and contain no file contents.
export function loadBundle(directory: string, sessionId: string, now: Date = new Date()): BundleResult {
  const directoryName = path.basename(directory);
  try {
    const loaded = readBundle(directory);
    return { kind: 'loaded', view: toBundleView(loaded, sessionId, now) };
  } catch (error) {
    if (error instanceof BundleError)
      return { kind: 'rejected', code: error.message, issues: error.issues.slice(0, 20).map((i) => i.slice(0, 200)), directoryName };
    return { kind: 'rejected', code: 'bundle_read_failed', issues: [], directoryName };
  }
}
