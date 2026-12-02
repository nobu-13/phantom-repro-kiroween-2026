// BundleView: what the main process tells the renderer about one Synthetic Evidence Bundle after the existing
// reader (packages/synthetic-cli readBundle) has re-checked every SHA-256, every artifact digest, every Task A
// validator and regenerated the VerificationReport with the Verifier. Every verdict field below is copied from
// that VerificationReport. The renderer only displays this data; it never computes or changes a verdict.

export type OverallVerdict = 'PASS' | 'FAIL' | 'UNVERIFIED';
export type AxisVerdict = 'PASS' | 'FAIL' | 'UNVERIFIED' | 'NOT_APPLICABLE';
export type CellId = 'R0' | 'R1' | 'P0' | 'P1';

export interface AxisView {
  readonly axis: string;
  readonly verdict: AxisVerdict;
  readonly reasonCode: string | null;
  readonly detail: string | null;
  readonly stage: string | null;
  readonly evidenceRefCount: number;
  // The RunRecord observations the Verifier cites for this axis, copied from the report (at most 500 shown).
  readonly evidenceRefs: readonly EvidenceRefView[];
}

export interface EvidenceRefView {
  readonly runId: string;
  readonly trialNumber: number;
  readonly observableId: string;
}

export interface ComparisonView {
  readonly scenarioId: string;
  readonly observableId: string;
  readonly relation: string;
  readonly result: string;
  readonly deltaVocabulary: string | null;
}

export interface TrialCountView {
  readonly scenarioId: string;
  readonly cell: CellId;
  // Trials the ReproContract plans for this scenario and cell.
  readonly planned: number;
  // RunRecords present in the bundle for this scenario and cell. In a synthetic bundle these are hand-written
  // fixture values: no trial was executed and nothing was observed.
  readonly recorded: number;
}

export interface ObservableView {
  readonly observableId: string;
  readonly observableType: string;
  readonly relation: string;
  readonly required: boolean;
}

export interface RecordSummaryView {
  readonly total: number;
  readonly byExecutionStatus: Readonly<Record<string, number>>;
  readonly byProvenance: Readonly<Record<string, number>>;
  readonly observationsTotal: number;
  readonly observationsNotOk: number;
  readonly producerIds: readonly string[];
}

export interface RunRecordRowView {
  readonly runId: string;
  readonly cell: CellId;
  readonly scenarioId: string;
  readonly trialNumber: number;
  readonly declaredExecutionStatus: string;
  readonly provenanceAssurance: string;
  readonly observations: readonly { readonly observableId: string; readonly extractionStatus: string; readonly provenanceAssurance: string; readonly value: string | null }[];
  readonly digest: string;
}

export interface BundleFileView {
  readonly name: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly role: 'input' | 'report' | 'manifest';
}

export interface IntegrityCheckView {
  readonly id: string;
  readonly label: string;
  readonly status: 'checked';
}

export interface BundleView {
  readonly sessionId: string;
  readonly directoryName: string;
  readonly loadedAtIso: string;
  readonly bundleFormat: string;
  readonly labels: {
    readonly synthetic: string;
    readonly realOs: string;
    readonly runnerIntegration: string;
  };
  readonly evidenceClass: 'synthetic';
  readonly independence: string;
  readonly candidateOrigin: string;
  readonly candidateId: string;
  readonly generatorId: string;
  readonly producer: { readonly cliId: string; readonly cliVersion: string };
  readonly caseId: string;
  readonly variant: string | null;
  readonly verifier: { readonly verifierId: string; readonly verifierVersion: string; readonly policyDigest: string };
  readonly overallVerdict: OverallVerdict;
  readonly reportDigest: string;
  readonly manifestSha256: string;
  readonly axes: readonly AxisView[];
  readonly comparisons: readonly ComparisonView[];
  readonly contract: {
    readonly contractId: string;
    readonly contractVersion: string;
    readonly entry: string;
    readonly requiredAxes: readonly string[];
    readonly scenarioIds: readonly string[];
    readonly observables: readonly ObservableView[];
  };
  readonly changeSet: {
    readonly changeSetId: string;
    readonly targetDependency: string;
    readonly beforeVersion: string;
    readonly afterVersion: string;
    readonly applicationScope: readonly string[];
    readonly derivationRule: string;
  };
  readonly runtimeProfile: {
    readonly profileId: string;
    readonly os: string;
    readonly cpu: string;
    readonly runtime: string;
    readonly isolationDeclaration: string;
    readonly supportStatus: string;
    readonly measuredPassEnabled: boolean;
    readonly minimumTrials: number;
  };
  readonly trials: readonly TrialCountView[];
  readonly plannedTrialsTotal: number;
  readonly recordedTrialsTotal: number;
  readonly records: RecordSummaryView;
  readonly runRecords: readonly RunRecordRowView[];
  readonly files: readonly BundleFileView[];
  readonly artifactDigests: readonly { readonly name: string; readonly digest: string }[];
  readonly integrityChecks: readonly IntegrityCheckView[];
  readonly limitations: readonly string[];
  readonly unverifiedScope: readonly string[];
  // Known limitations of this bundle: the closed notice set of its verified origin (never free text from the manifest).
  readonly notices: readonly string[];
  // Product Completion WP-1: where the RunRecords came from, classified by the main process from the manifest fields the
  // reader verified. A view without it (not produced by the bundle adapter) is shown as UNKNOWN: nothing is inferred.
  readonly evidenceOrigin?: EvidenceOriginView;
}

// --- Product Completion WP-1: Evidence origin ---------------------------------------------------------------------------
// FIXTURE: hand-written fixture RunRecords (no origin field). LOCAL_SYNTHETIC_FAKE: the local flow over the in-memory FAKE
// port of the tests. LOCAL_PROCESS_FAKE_DEPS: the local process port over fake dependencies (nothing placed or started).
// REAL_LOCAL: the bundle records trials run as local child processes of the user's account (not isolated). The bundle is
// the record its producer wrote: integrity-checked, not signed, never an independent proof that a process ran.
export type EvidenceOrigin = 'FIXTURE' | 'LOCAL_SYNTHETIC_FAKE' | 'LOCAL_PROCESS_FAKE_DEPS' | 'REAL_LOCAL';
export type LocalMatch = 'LOCAL_MATCH' | 'LOCAL_DIFFER' | 'LOCAL_INCOMPLETE';
export const LOCAL_MATCHES: readonly LocalMatch[] = Object.freeze(['LOCAL_MATCH', 'LOCAL_DIFFER', 'LOCAL_INCOMPLETE']);

export interface LocalComparisonScenarioView {
  readonly scenarioId: string;
  readonly beforeR0P0: LocalMatch;
  readonly afterR1P1: LocalMatch;
  readonly changeSameInBoth: LocalMatch;
  readonly referenceChanged: boolean | 'UNKNOWN';
  readonly phantomChanged: boolean | 'UNKNOWN';
}

// The localExecution block of a local process bundle, copied after the reader recomputed it against the RunRecords.
export interface LocalExecutionView {
  readonly port: 'LOCAL_PROCESS_FAKE_DEPS' | 'REAL_LOCAL';
  readonly realExecution: string;
  readonly runStatus: string;
  readonly isolation: string;
  readonly network: string;
  readonly outputCapture: string;
  readonly toctou: string;
  readonly provenanceAssurance: string;
  readonly engagement: string;
  readonly counts: { readonly total: number; readonly observed: number; readonly observationFailed: number };
  readonly trialStatusCounts: readonly { readonly status: string; readonly count: number }[];
  readonly executedBy: string;
  readonly scenarios: readonly LocalComparisonScenarioView[];
}

export interface EvidenceOriginView {
  readonly origin: EvidenceOrigin;
  readonly local: LocalExecutionView | null;
}

// Closed display vocabulary per origin (UNKNOWN: a view without a recognised origin). The renderer selects these texts by
// the origin; it never derives them from the bundle and never turns a local comparison into a verdict.
export interface OriginPresentation {
  readonly origin: EvidenceOrigin | 'UNKNOWN';
  readonly title: string;
  readonly summary: string;
  readonly recordedNote: string;
  readonly recordedLong: string;
  // The trial line: FIXTURE and the fake ports keep "Executed trials 0"; REAL_LOCAL names a recorded local run instead.
  readonly runLabel: string;
  readonly runShort: string;
  readonly runTitle: string;
  readonly trialsNote: string;
  readonly matrixCaption: string;
  readonly recordsCaption: string;
  readonly declaredStatusTitle: string;
  readonly provenanceSuffix: string;
  readonly provenanceTitle: string;
  readonly provenanceNote: string;
  readonly runtimeNote: string;
  readonly runtimeLimit: string;
  readonly traceText: string;
  readonly stepNote: string;
}

export const RECORD_NOT_PROOF = 'Record, not proof: the bundle holds what its producer recorded. It is not an independent proof that any process ran or of what it did.';

export const ORIGIN_PRESENTATION: Readonly<Record<EvidenceOrigin | 'UNKNOWN', OriginPresentation>> = Object.freeze({
  FIXTURE: Object.freeze({
    origin: 'FIXTURE',
    title: 'Fixture (hand-written synthetic RunRecords)',
    summary: 'Every RunRecord comes from a bundled, hand-written static fixture. No application, Runner, process or VM ran.',
    recordedNote: 'fixture',
    recordedLong: 'hand-written fixture values',
    runLabel: 'Executed trials',
    runShort: '0 executed',
    runTitle: 'No process ran; the Runner is not integrated.',
    trialsNote: 'Recorded / planned RunRecords per scenario and cell. Executed trials: 0. The records are synthetic fixture values; no process ran.',
    matrixCaption: 'Planned versus recorded trials per scenario and cell. Executed trials: 0 (synthetic).',
    recordsCaption: 'RunRecords in the bundle (synthetic fixture values)',
    declaredStatusTitle: 'Value written in the fixture. No process ran.',
    provenanceSuffix: 'fixture',
    provenanceTitle: 'Task A fixture value, not recorded by a PHANTOM REPRO Runner',
    provenanceNote: 'These are Task A fixture values; no PHANTOM REPRO Runner recorded them.',
    runtimeNote: 'Declared by the fixture, not observed.',
    runtimeLimit: 'No trace, log or process observation exists: materialization, execution and observation did not run.',
    traceText: 'No process was started for this synthetic bundle, so there is no system-call trace or log. Studio does not invent one.',
    stepNote: 'Not run: synthetic fixture values, no process ran',
  }),
  LOCAL_SYNTHETIC_FAKE: Object.freeze({
    origin: 'LOCAL_SYNTHETIC_FAKE',
    title: 'Local synthetic flow over the in-memory FAKE port',
    summary: 'The RunRecords are the answers of the in-memory FAKE port of the tests at claim level. No process ran; the real execution is NOT_RUN.',
    recordedNote: 'FAKE port, claim',
    recordedLong: 'claim-level answers of the in-memory FAKE port',
    runLabel: 'Executed trials',
    runShort: '0 executed',
    runTitle: 'No process ran: the RunRecords are answers of the in-memory FAKE port.',
    trialsNote: 'Recorded / planned RunRecords per scenario and cell. Executed trials: 0. The records are answers of the in-memory FAKE port; no process ran.',
    matrixCaption: 'Planned versus recorded trials per scenario and cell. Executed trials: 0 (in-memory FAKE port).',
    recordsCaption: 'RunRecords in the bundle (claim-level answers of the in-memory FAKE port)',
    declaredStatusTitle: 'Value written by the local synthetic flow over the FAKE port. No process ran.',
    provenanceSuffix: 'FAKE port',
    provenanceTitle: 'Claim-level value of the in-memory FAKE port; no independent observer',
    provenanceNote: 'They are claim-level answers of the in-memory FAKE port; no independent observer recorded them.',
    runtimeNote: 'Declared by the case, not observed. No process ran (in-memory FAKE port).',
    runtimeLimit: 'No trace, log or process observation exists: the in-memory FAKE port answered every trial.',
    traceText: 'No process was started for this bundle (in-memory FAKE port), so there is no system-call trace or log. Studio does not invent one.',
    stepNote: 'Not run: in-memory FAKE port, no process ran',
  }),
  LOCAL_PROCESS_FAKE_DEPS: Object.freeze({
    origin: 'LOCAL_PROCESS_FAKE_DEPS',
    title: 'Local process port over fake dependencies',
    summary: 'The local process port ran over fake file system, process and clock dependencies. Nothing was placed or started; the real execution is NOT_RUN.',
    recordedNote: 'fake dependencies, claim',
    recordedLong: 'claim-level records of the local process port over fake dependencies',
    runLabel: 'Executed trials',
    runShort: '0 executed',
    runTitle: 'Nothing was placed or started: the local process port ran over fake dependencies.',
    trialsNote: 'Recorded / planned RunRecords per scenario and cell. Executed trials: 0. The records come from the local process port over fake dependencies; nothing was placed or started.',
    matrixCaption: 'Planned versus recorded trials per scenario and cell. Executed trials: 0 (fake dependencies).',
    recordsCaption: 'RunRecords in the bundle (claim-level, local process port over fake dependencies)',
    declaredStatusTitle: 'Value written by the local process port over fake dependencies. Nothing was started.',
    provenanceSuffix: 'fake deps',
    provenanceTitle: 'Claim-level value of the local process port over fake dependencies; no independent observer',
    provenanceNote: 'They are claim-level records of the local process port over fake dependencies; no independent observer recorded them.',
    runtimeNote: 'Declared by the case, not observed. Nothing was placed or started (fake dependencies).',
    runtimeLimit: 'No trace, log or process observation exists: the local process port ran over fake dependencies.',
    traceText: 'No process was started for this bundle (fake dependencies), so there is no system-call trace or log. Studio does not invent one.',
    stepNote: 'Not run: fake dependencies, nothing was placed or started',
  }),
  REAL_LOCAL: Object.freeze({
    origin: 'REAL_LOCAL',
    title: 'Local run recorded by the bundle (not isolated)',
    summary: "The bundle records trials run as local child processes of the user's own account (same user, file system and network: NONE_NOT_ISOLATED). The records are claim level and not independently verified.",
    recordedNote: 'local run, claim',
    recordedLong: 'claim-level records of a local run; not independently verified',
    runLabel: 'Local run (recorded)',
    runShort: 'local run recorded (claim)',
    runTitle: 'Recorded by the bundle producer at claim level. Studio ran nothing; the bundle is not an independent proof of execution.',
    trialsNote: 'Recorded / planned RunRecords per scenario and cell. The bundle records a local run at claim level (not isolated, not independently verified). Studio ran nothing.',
    matrixCaption: 'Planned versus recorded trials per scenario and cell, recorded by a local run at claim level. Studio ran nothing.',
    recordsCaption: 'RunRecords in the bundle (claim-level records of a local run; not independently verified)',
    declaredStatusTitle: 'Value written by the local run that produced the bundle. Not observed by Studio.',
    provenanceSuffix: 'claim',
    provenanceTitle: 'Claim-level value written by the local run; no independent observer (engagement absent)',
    provenanceNote: 'They are claim-level records written by the local run; no independent observer recorded them (engagement absent).',
    runtimeNote: 'Declared by the case, not observed. The bundle records the local run as NONE_NOT_ISOLATED.',
    runtimeLimit: 'The bundle holds no trace or log of the local run, only the claim-level observations in its RunRecords.',
    traceText: 'The bundle holds no system-call trace or log of the local run. Its observations are the claim-level values in the RunRecords. Studio does not invent a trace.',
    stepNote: 'Not run in Studio: the bundle records a local run (claim level, not independently verified)',
  }),
  UNKNOWN: Object.freeze({
    origin: 'UNKNOWN',
    title: 'Unknown Evidence origin',
    summary: 'The Evidence origin of this bundle is not recognised. Nothing is inferred about how its RunRecords were produced.',
    recordedNote: 'origin unknown',
    recordedLong: 'origin unknown; nothing is inferred',
    runLabel: 'Execution',
    runShort: 'execution unknown',
    runTitle: 'The Evidence origin is not recognised; Studio infers nothing about execution.',
    trialsNote: 'Recorded / planned RunRecords per scenario and cell. The Evidence origin is not recognised; nothing is inferred about execution.',
    matrixCaption: 'Planned versus recorded trials per scenario and cell. Evidence origin unknown.',
    recordsCaption: 'RunRecords in the bundle (origin unknown)',
    declaredStatusTitle: 'Value written in the bundle. Its origin is not recognised.',
    provenanceSuffix: 'origin unknown',
    provenanceTitle: 'The Evidence origin is not recognised',
    provenanceNote: 'Their origin is not recognised; nothing is inferred.',
    runtimeNote: 'Declared in the bundle, not observed. Evidence origin unknown.',
    runtimeLimit: 'The Evidence origin is not recognised; Studio infers nothing about traces, logs or process observations.',
    traceText: 'The Evidence origin of this bundle is not recognised. Studio shows no trace and infers none.',
    stepNote: 'Not run in Studio: Evidence origin not recognised',
  }),
});

export function originPresentationOf(view: Pick<BundleView, 'evidenceOrigin'>): OriginPresentation {
  const origin = view.evidenceOrigin?.origin;
  return origin !== undefined && Object.hasOwn(ORIGIN_PRESENTATION, origin) && origin !== ('UNKNOWN' as string) ? ORIGIN_PRESENTATION[origin] : ORIGIN_PRESENTATION.UNKNOWN;
}

export const LOCAL_MATCH_TEXT: Readonly<Record<LocalMatch, string>> = Object.freeze({
  LOCAL_MATCH: 'LOCAL_MATCH: the observed values are equal (not a verdict)',
  LOCAL_DIFFER: 'LOCAL_DIFFER: the observed values differ (not a verdict)',
  LOCAL_INCOMPLETE: 'LOCAL_INCOMPLETE: not every trial was observed stably (not a verdict)',
});
