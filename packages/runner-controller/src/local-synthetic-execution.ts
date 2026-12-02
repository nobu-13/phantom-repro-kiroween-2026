// WP-M1-L1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY): the LOCAL_SYNTHETIC_EXECUTION adapter of the bundled
// candy-counter case. It is not a general Runner: it accepts exactly the allowlisted case, re-checks every pinned digest,
// lays out the four cells (R0 / R1 reference, P0 / P1 phantom) from the bytes the existing modules already checked, turns
// each planned trial into one closed trial request, hands each request once to an execution port and turns the port's
// answers into Task A RunRecords with the existing assembler (candidate-run-record.ts, fact origin
// local_synthetic_execution: evidenceClass synthetic, provenanceAssurance claim, engagement absent).
//
// What runs here: nothing. No file is written, no child OS process is started and no code of the case is loaded. A
// trial request is data; only a port could act on it, and the only port that exists in this scope is the in-memory FAKE
// port issued by issueFakeLocalExecutionPort (its answers are data the test supplies). No real port, factory or binding
// exists (LOCAL_SYNTHETIC_EXECUTION_PORT_BOUND false); any other port is refused before a request is handed over, so the
// real execution of the case stays NOT_RUN until a separate Human Decision.
//
// The contract a future real port must keep (and that this module already fixes in every request): the case files only,
// each with its SHA-256 and size, placed under a fresh run root and read back before the start; argv fixed to the pinned
// runtime, the cell entry and the scenario file (no shell, no argument from a caller); the environment exactly LOCAL_ENV
// (nothing inherited); the wall, grace and output limits of the plan; one start per trial, never retried; nothing written
// back to the source. A local child of the user's own account is NOT isolated: same user, same file system, same
// network (isolation NONE_NOT_ISOLATED, network NOT_REQUIRED_NOT_BLOCKED). Runtime flags or memory options of the
// runtime are not an OS sandbox.
//
// WP-M1-L2 Stage 1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY): the port is asynchronous and every
// trial is handed over and awaited one by one (no parallel trial, no retry). Three port kinds are told apart in the
// result and in every trial: FAKE (the in-memory answers of the tests), LOCAL_PROCESS_FAKE_DEPS (the local process port of
// local-synthetic-real-port.ts over fake file system, process and timer dependencies: nothing is placed or started) and
// REAL_LOCAL (the same port over the real dependencies). A REAL_LOCAL port can only be issued while
// LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED is true; it is false, so no real port exists and the real execution stays
// NOT_RUN. The bytes of a request are kept privately (never in the published request), one copy per trial, and re-checked
// against the request digest right before the hand-over; a port gets its own trial's copy only, never read again. A non-zero exit is never OBSERVED; a start the port
// could not confirm or exclude is START_UNKNOWN, never taken as run.
//
// WP-M1-L2-A1 (cleanup closure): every answer also states the process residue (NONE: no child, or the child reaped and
// its process group GONE; UNKNOWN otherwise), whether the output was captured completely (outputOk) and the cleanup of
// the run root (REMOVED / REMOVE_FAILED / NONE). A trial with a residue UNKNOWN, an incomplete capture or a failed cleanup
// is never OBSERVED. A residue UNKNOWN (also a start UNKNOWN, a throwing or unreadable process port) stops the run: the
// remaining trials are NOT_RUN and the result is STOPPED (no verification, no retry, no recovery).
//
// What the results are: claim-level observations of a local synthetic run. The Task A Verifier is not changed; it does
// not accept claim-level records as evidence (S6) and has no engagement observation (A4), so its verdict over them is
// UNVERIFIED. The local comparison (compareLocalObservations) is a separate display of what was observed: it is never a
// Verifier PASS or FAIL, never measured, never isolated and never an independent engagement proof.
import { createHash } from 'node:crypto';
import { CELLS, computeArtifactDigest, validateRuntimeProfile, type Cell } from '@phantom-repro/verifier-core';
import { canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import { GUEST_NODE_MODULES_ROOT, type DependencySourceFile, type TargetArtifactManifest } from './candidate-dependency-tree.ts';
import type { CapturedExit, CapturedTrialOutput } from './candidate-extractors.ts';
import { buildInvocation } from './candidate-invocation.ts';
import { assembleRunRecord, LOCAL_SYNTHETIC_FACT_ORIGIN, LOCAL_SYNTHETIC_PRODUCER_ID, type RunRecordBinding } from './candidate-run-record.ts';
import { GUEST_APP_ROOT, buildPhantomBundle, type BundleEntry } from './candidate-runtime-bundle.ts';

// Local structural copies of the bound plan, the intake and a Phantom Engine Candidate (the shapes the existing Case
// Intake and plan modules produce). This module does not import those modules (their importer is fixed by the T1
// boundary); it trusts none of these objects by identity: every byte it lays out and every artifact it binds is checked
// against the pinned digests below (plan digest, reference and phantom bundle digests recomputed, contract, ChangeSet and
// runtime profile digests recomputed).
interface PlanDependency { readonly name: string; readonly version: string; readonly targetArtifactDigest: string }
interface PlanCell { readonly bundleDigest: string; readonly entry: string; readonly candidateDigest?: string; readonly dependency: PlanDependency }
interface PlanTrial { readonly trialId: string; readonly cell: Cell; readonly scenarioId: string; readonly trialNumber: number; readonly scenarioSha256: string; readonly bundleDigest: string; readonly executionStatus: string }
interface BoundPlan {
  readonly format: string; readonly status: string; readonly runId: string; readonly caseId: string; readonly caseDigest: string;
  readonly bindings: { readonly reproContractDigest: string; readonly changeSetDigest: string; readonly runtimeProfileDigest: string };
  readonly cells: Readonly<Record<Cell, PlanCell>>;
  readonly trials: readonly PlanTrial[];
  readonly limits: unknown;
}
interface SourceFile { readonly path: string; readonly bytes: Uint8Array }
interface DependencySide { readonly name: string; readonly version: string; readonly targetArtifactDigest: string; readonly manifest: TargetArtifactManifest; readonly files: readonly DependencySourceFile[] }
interface IntakeView {
  readonly caseId: string; readonly caseDigest: string;
  readonly source: { readonly kind: string; readonly synthetic: boolean };
  readonly reproContract: Record<string, unknown>; readonly reproContractDigest: string;
  readonly changeSet: { readonly afterArtifactDigest: string; readonly beforeVersion: string; readonly afterVersion: string; readonly targetDependency: { readonly name: string } } & Record<string, unknown>;
  readonly changeSetDigest: string;
  readonly dependencies: { readonly before: DependencySide; readonly after: DependencySide };
  readonly referenceApp: { readonly snapshotDigest: string; readonly files: readonly SourceFile[] };
  readonly scenarios: readonly { readonly scenarioId: string; readonly bytes: Uint8Array; readonly sha256: string }[];
  readonly references: { readonly R0: { readonly bundle: { readonly entries: readonly BundleEntry[] }; readonly bundleDigest: string }; readonly R1: { readonly bundle: { readonly entries: readonly BundleEntry[] }; readonly bundleDigest: string } };
}
interface PhantomCandidateInput { readonly cell: 'P0' | 'P1'; readonly files: readonly SourceFile[]; readonly manifest: unknown; readonly manifestDigest: string; readonly candidateDigest: string }

export const LOCAL_SYNTHETIC_EXECUTION_MODE = 'LOCAL_SYNTHETIC_EXECUTION' as const;
export const LOCAL_SYNTHETIC_EXECUTION_LABEL = 'LOCAL_SYNTHETIC_EXECUTION | NOT ISOLATED | NOT REAL_OS VERIFIED | NOT MEASURED' as const;
// No real port exists in this scope: the real execution of the case is NOT_RUN.
export const LOCAL_SYNTHETIC_EXECUTION_PORT_BOUND = false as const;
// The execution permission of the real local port. false: no REAL_LOCAL port can be issued (WP-M1-L2 Stage 1).
export const LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED = false as const;
// The runtime the pinned runtime profile names (node 22.18.0); a local port must refuse any other runtime.
export const LOCAL_REQUIRED_NODE_VERSION = 'v22.18.0' as const;
export const LOCAL_SYNTHETIC_ISOLATION = 'NONE_NOT_ISOLATED' as const;
export const LOCAL_SYNTHETIC_NETWORK = 'NOT_REQUIRED_NOT_BLOCKED' as const;
export const LOCAL_TRIAL_REQUEST_FORMAT = 'phantom-repro/local-synthetic-trial-request/v1' as const;
export const LOCAL_RUNTIME_TOKEN = 'PINNED_NODE_RUNTIME' as const;
export const LOCAL_SCENARIO_PATH = 'in/scenario.json' as const;
// Exactly this environment; nothing of the caller's environment is passed on.
export const LOCAL_ENV = Object.freeze({ LANG: 'C', TZ: 'UTC' } as const);

// The one allowlisted case and every digest of it that the adapter re-checks (the bundled synthetic-cli case package, the
// Phantom Engine output for it and the four bundles). A changed case, contract, ChangeSet, runtime profile, engine output
// or bundle is a different case and is refused.
export const LOCAL_SYNTHETIC_CASES = Object.freeze({
  'candy-counter': Object.freeze({
    caseDigest: 'sha256:7d32b01b215caccfb7aa3f082d9562c9a90bb3217cd25ed0a75bdf5a80441ba0',
    planDigest: 'sha256:37ee4b39759b3eee7c825b200067bdc71ce84261b68867ed88ebbeb26642c415',
    reproContractDigest: 'sha256:9b98923f4ab58ea9171123ef0cfff99619cce292763c59535ca9da05953b2bd5',
    changeSetDigest: 'sha256:048bb04b3dfe131de633f6ce47f17a0eede542e98fbd7392decfeb9db0cf6d41',
    runtimeProfileDigest: 'sha256:cc19ae698a8516e31ead96c15bd7a63c5ac2bd0aed0fc0e2d10c92a74d808e8f',
    referenceAppSnapshotDigest: 'sha256:9e3fc621886d5032a7601a605fcf7a8e43b8a432b32f25d3d3e0e4e4f07d1034',
    candidateDigests: Object.freeze({ P0: 'sha256:67ffc633fc4aa77de6af1d78535105e01a4dea69bd01682dce1c2273c78c8bb1', P1: 'sha256:7116763ee6bed0f2f98443a755b5c65d11fd82a5013c59343cc552ff12ab3737' }),
    bundleDigests: Object.freeze({
      R0: 'sha256:a4e33732a3e7c5fdcccd4e2bef9f64760b20fa0f8bebf56aa7dd545e3cb94f4f',
      R1: 'sha256:00e9b4108fb85d91f21557f7f5dc6ac9164545f9c3c0c3bb4acab1487a787cab',
      P0: 'sha256:e2341365fcc5d012343a2bec0a52a89a6869b1e223c1def8b59e98dafd226934',
      P1: 'sha256:2afbb3fba6b9466240a0e99613587229a37d79f7172cb712a17409030a056913',
    }),
    trials: 24,
  }),
});
export type LocalSyntheticCaseId = keyof typeof LOCAL_SYNTHETIC_CASES;
// Ceilings of the adapter itself; the plan's own limits must be within them.
export const LOCAL_TRIAL_CEILINGS = Object.freeze({ maxTrials: 24, trialWallMs: 5000, graceMs: 1000, stdoutBytes: 65536, stderrBytes: 65536, maxFiles: 32, maxFileBytes: 65536 });

export interface LocalTrialFileEntry { readonly path: string; readonly sha256: string; readonly size: number; readonly mode: 0o444 | 0o555 }
// What a port gets for one file: the entry and the bytes (the trial's own private copy).
export interface LocalTrialFile extends LocalTrialFileEntry { readonly bytes: Uint8Array }
export interface LocalTrialRequest {
  readonly format: typeof LOCAL_TRIAL_REQUEST_FORMAT;
  readonly mode: typeof LOCAL_SYNTHETIC_EXECUTION_MODE;
  readonly caseId: LocalSyntheticCaseId;
  readonly runId: string;
  readonly trialId: string;
  readonly cell: Cell;
  readonly scenarioId: string;
  readonly trialNumber: number;
  readonly bundleDigest: string;
  // Relative to a fresh run root the port creates: app/..., node_modules/<name>/..., in/scenario.json. No bytes here.
  readonly files: readonly LocalTrialFileEntry[];
  readonly argv: readonly [typeof LOCAL_RUNTIME_TOKEN, string, typeof LOCAL_SCENARIO_PATH];
  readonly cwd: '.';
  readonly env: typeof LOCAL_ENV;
  readonly shell: false;
  readonly inheritEnvironment: false;
  readonly isolation: typeof LOCAL_SYNTHETIC_ISOLATION;
  readonly network: typeof LOCAL_SYNTHETIC_NETWORK;
  readonly limits: { readonly trialWallMs: number; readonly graceMs: number; readonly stdoutBytes: number; readonly stderrBytes: number };
  readonly retry: 'NEVER';
  readonly writeBackToSource: false;
  // Over the request with every file as path, SHA-256, size and mode (the bytes are bound by their SHA-256).
  readonly requestDigest: string;
}
// The request as a port gets it: the published request with the trial's bytes.
export interface LocalTrialPortRequest extends Omit<LocalTrialRequest, 'files'> { readonly files: readonly LocalTrialFile[] }
// What a port answers for one request (closed form). Every value is the port's report; this module checks the form only.
//   started      true / false, or UNKNOWN when the port could neither confirm nor exclude a start
//   outputCapture RAW_BYTES (the bytes as captured) or UTF8_DECODED_TEXT (the binding's UTF-8 text, re-encoded: not raw)
//   notes        the port's own rules (cleanup, runtime, group state), at most 16
//   processResidue NONE (no child, or reaped with its group GONE) or UNKNOWN (a child or a group member may remain)
//   outputOk     false when the output could not be captured completely (a pipe failed)
//   cleanup      REMOVED / REMOVE_FAILED for a created run root, NONE when no run root was created
export interface LocalTrialAnswer {
  readonly trialId: string;
  readonly requestDigest: string;
  readonly placement: 'READBACK_VERIFIED' | 'READBACK_MISMATCH' | 'FAILED';
  readonly started: boolean | 'UNKNOWN';
  readonly exit: CapturedExit;
  readonly timedOut: boolean;
  readonly stdout: { readonly bytes: Uint8Array; readonly truncated: boolean };
  readonly stderr: { readonly bytes: Uint8Array; readonly truncated: boolean };
  readonly outputCapture: 'RAW_BYTES' | 'UTF8_DECODED_TEXT';
  readonly notes: readonly string[];
  readonly processResidue: 'NONE' | 'UNKNOWN';
  readonly outputOk: boolean;
  readonly cleanup: 'REMOVED' | 'REMOVE_FAILED' | 'NONE';
}
export type LocalPortKind = 'FAKE' | 'LOCAL_PROCESS_FAKE_DEPS' | 'REAL_LOCAL';
export interface LocalExecutionPort { readonly kind: LocalPortKind; run(request: LocalTrialPortRequest): Promise<unknown> }

export interface LocalExecutionInput {
  readonly origin: unknown;
  readonly intake: unknown;
  readonly plan: unknown;
  readonly planDigest: unknown;
  readonly candidates: unknown;
  readonly runtimeProfile: unknown;
}
export interface PreparedLocalExecution {
  readonly mode: typeof LOCAL_SYNTHETIC_EXECUTION_MODE;
  readonly caseId: LocalSyntheticCaseId;
  readonly planDigest: string;
  readonly requests: readonly LocalTrialRequest[];
}
export type PrepareResult = { readonly ok: true; readonly prepared: PreparedLocalExecution } | { readonly ok: false; readonly status: 'REFUSED'; readonly rules: readonly string[] };

export type LocalTrialStatus = 'OBSERVED' | 'OBSERVATION_FAILED' | 'START_UNKNOWN' | 'NOT_RUN';
export type LocalExecutedBy = 'FAKE_PORT' | 'FAKE_DEPS' | 'LOCAL_PROCESS' | 'UNKNOWN' | 'NONE';
export interface LocalTrialOutcome {
  readonly trialId: string;
  readonly cell: Cell;
  readonly scenarioId: string;
  readonly trialNumber: number;
  readonly status: LocalTrialStatus;
  readonly executionStatus: string | 'NONE';
  readonly exit: CapturedExit | { readonly kind: 'none' };
  readonly timedOut: boolean;
  readonly stdoutTruncated: boolean;
  readonly stdoutSha256: string | 'NONE';
  readonly executedBy: LocalExecutedBy;
  readonly outputCapture: 'RAW_BYTES' | 'UTF8_DECODED_TEXT' | 'NONE';
  readonly portNotes: readonly string[];
  // The observed values as the existing extractor read them (claim level), or extraction failures.
  readonly observations: readonly { readonly observableId: string; readonly extractionStatus: string; readonly value?: unknown }[];
  readonly reasons: readonly string[];
}
export interface LocalFourCellResult {
  // STOPPED: a process residue could not be excluded; the remaining trials were not started.
  readonly status: 'COMPLETED' | 'REFUSED' | 'STOPPED';
  readonly mode: typeof LOCAL_SYNTHETIC_EXECUTION_MODE;
  readonly label: typeof LOCAL_SYNTHETIC_EXECUTION_LABEL;
  readonly port: LocalPortKind | 'NONE';
  // NOT_RUN unless a REAL_LOCAL port started processes: LOCAL_PROCESS_NOT_ISOLATED (every trial), PARTIAL_LOCAL_PROCESS
  // (some), UNKNOWN_PARTIAL (a start could not be confirmed or excluded).
  readonly realExecution: 'NOT_RUN' | 'LOCAL_PROCESS_NOT_ISOLATED' | 'PARTIAL_LOCAL_PROCESS' | 'UNKNOWN_PARTIAL';
  readonly isolation: typeof LOCAL_SYNTHETIC_ISOLATION;
  readonly provenanceAssurance: 'claim';
  readonly engagement: 'absent';
  readonly evidenceClass: 'synthetic';
  readonly rules: readonly string[];
  readonly trials: readonly LocalTrialOutcome[];
  readonly runRecords: readonly Record<string, unknown>[];
}

const PREPARED = new WeakSet<object>();
// The private bytes of every prepared request (trial id -> files with bytes); never published.
const PRIVATE_FILES = new WeakMap<object, ReadonlyMap<string, readonly LocalTrialFile[]>>();
const USED = new WeakSet<object>();
const BINDINGS = new WeakMap<object, RunRecordBinding>();
type Placed = { readonly name: string; readonly version: string; readonly targetArtifactDigest: string };
const PLACED = new WeakMap<object, { readonly before: Placed; readonly after: Placed }>();
const PORTS = new WeakSet<object>();
const PORT_KINDS = new WeakMap<object, LocalPortKind>();
const PORT_CALLS = new WeakMap<object, string[]>();
// WP-M1-L2 Stage 2A: every result this module returned, with the kind of the port that produced it.
const RESULT_PORTS = new WeakMap<object, LocalPortKind | 'NONE'>();
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const LOCAL_PATH = /^(app|node_modules|in)(\/[A-Za-z0-9._-]+){1,8}$/;
const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const rec = (v: unknown): Record<string, unknown> | undefined => (isPlainDataRecord(v) ? v : undefined);

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value) || value instanceof Uint8Array) return value;
  for (const k of Reflect.ownKeys(value)) deepFreeze((value as Record<string | symbol, unknown>)[k]);
  return Object.freeze(value);
}
// The request digest: the request without its digest, every file as path, SHA-256, size and mode.
function requestDigestOf(body: Record<string, unknown>, files: readonly LocalTrialFileEntry[]): string | undefined {
  const { requestDigest: _d, files: _f, ...rest } = body as Record<string, unknown> & { requestDigest?: unknown; files?: unknown };
  return canonicalSha256Digest({ ...rest, env: { ...(rest.env as object) }, argv: [...(rest.argv as string[])], limits: { ...(rest.limits as object) }, files: files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size, mode: f.mode })) });
}
const refused = (rules: readonly string[]): PrepareResult => Object.freeze({ ok: false as const, status: 'REFUSED' as const, rules: Object.freeze([...new Set(rules)]) });

// The guest layout path of a bundle entry as a path under the local run root.
function localPath(guestPath: string): string | undefined {
  const app = `${GUEST_APP_ROOT}/`;
  const mods = `${GUEST_NODE_MODULES_ROOT}/`;
  const rel = guestPath.startsWith(app) ? `app/${guestPath.slice(app.length)}` : guestPath.startsWith(mods) ? `node_modules/${guestPath.slice(mods.length)}` : undefined;
  return rel !== undefined && LOCAL_PATH.test(rel) && !rel.split('/').some((p) => p === '.' || p === '..') ? rel : undefined;
}

// The files of one cell: every file entry of the bundle with the bytes from the checked sources, byte for byte.
function layoutOf(entries: readonly BundleEntry[], app: readonly { path: string; bytes: Uint8Array }[], dep: { name: string; files: readonly { path: string; bytes: Uint8Array }[] }, rules: string[], cell: Cell): LocalTrialFile[] {
  const bytesAt = new Map<string, Uint8Array>();
  for (const f of app) bytesAt.set(`${GUEST_APP_ROOT}/${f.path}`, f.bytes);
  for (const f of dep.files) bytesAt.set(`${GUEST_NODE_MODULES_ROOT}/${dep.name}/${f.path}`, f.bytes);
  const out: LocalTrialFile[] = [];
  for (const e of entries) {
    if (e.type !== 'file') continue;
    const b = bytesAt.get(e.guestPath);
    const p = localPath(e.guestPath);
    if (p === undefined) { rules.push(`layout_path_invalid:${cell}`); continue; }
    if (b === undefined || sha256Hex(b) !== e.sha256 || b.length !== e.size || b.length > LOCAL_TRIAL_CEILINGS.maxFileBytes) { rules.push(`layout_content_mismatch:${cell}`); continue; }
    out.push(Object.freeze({ path: p, sha256: e.sha256!, size: b.length, mode: e.mode, bytes: new Uint8Array(b) }));
  }
  if (out.length === 0 || out.length > LOCAL_TRIAL_CEILINGS.maxFiles || out.length !== bytesAt.size) rules.push(`layout_file_set_mismatch:${cell}`);
  return out;
}

const candidateInput = (v: unknown): PhantomCandidateInput | undefined => {
  const c = rec(v);
  if (c === undefined || !Array.isArray(c.files) || typeof c.candidateDigest !== 'string' || typeof c.manifestDigest !== 'string' || rec(c.manifest) === undefined) return undefined;
  if (!(c.files as unknown[]).every((f) => rec(f) !== undefined && typeof (f as Record<string, unknown>).path === 'string' && (f as Record<string, unknown>).bytes instanceof Uint8Array)) return undefined;
  return c as unknown as PhantomCandidateInput;
};

// Checks everything and builds the trial requests. Nothing is handed to a port here.
export function prepareLocalSyntheticExecution(input: LocalExecutionInput): PrepareResult {
  if (!isPlainDataRecord(input)) return refused(['input_invalid']);
  if (input.origin === 'PRODUCTION') return refused(['production_local_execution_refused', 'local_execution_port_not_bound']);
  if (input.origin !== 'TEST') return refused(['origin_invalid']);
  const intake = input.intake as IntakeView;
  if (!isPlainDataRecord(intake) || typeof intake.caseId !== 'string') return refused(['intake_invalid']);
  if (!Object.hasOwn(LOCAL_SYNTHETIC_CASES, intake.caseId)) return refused(['case_not_allowlisted']);
  const caseId = intake.caseId as LocalSyntheticCaseId;
  const pin = LOCAL_SYNTHETIC_CASES[caseId];
  const rules: string[] = [];
  try {
    if (intake.source.kind !== 'synthetic_fixture' || intake.source.synthetic !== true) rules.push('case_not_synthetic_fixture');
    if (intake.caseDigest !== pin.caseDigest) rules.push('case_digest_mismatch:case');
    // The contract and the ChangeSet are recomputed (Task A artifact digests), not taken from a field.
    const contractDigest = computeArtifactDigest(intake.reproContract);
    if (intake.reproContractDigest !== pin.reproContractDigest || !contractDigest.ok || contractDigest.value !== pin.reproContractDigest) rules.push('case_digest_mismatch:contract');
    const changeSetDigest = computeArtifactDigest(intake.changeSet);
    if (intake.changeSetDigest !== pin.changeSetDigest || !changeSetDigest.ok || changeSetDigest.value !== pin.changeSetDigest) rules.push('case_digest_mismatch:change_set');
    if (intake.referenceApp.snapshotDigest !== pin.referenceAppSnapshotDigest) rules.push('case_digest_mismatch:reference_snapshot');
    for (const cell of ['R0', 'R1'] as const) {
      const r = intake.references[cell];
      if (r.bundleDigest !== pin.bundleDigests[cell] || canonicalSha256Digest(r.bundle) !== pin.bundleDigests[cell]) rules.push(`bundle_digest_mismatch:intake_${cell}`);
    }
  } catch {
    return refused(['intake_invalid']);
  }
  const rp = rec(input.runtimeProfile);
  const rpDigest = rp === undefined ? undefined : computeArtifactDigest(rp);
  if (rp === undefined || !validateRuntimeProfile(rp).ok || rpDigest === undefined || !rpDigest.ok || rpDigest.value !== rp.digest || rp.digest !== pin.runtimeProfileDigest) rules.push('runtime_profile_mismatch');
  // The bound plan of this case, unchanged since binding.
  const plan = input.plan as BoundPlan;
  if (!isPlainDataRecord(plan) || typeof input.planDigest !== 'string' || !DIGEST.test(input.planDigest) || input.planDigest !== pin.planDigest || canonicalSha256Digest(plan) !== pin.planDigest)
    return refused([...rules, 'plan_digest_mismatch']);
  // The plan digest is pinned, so its format and every field are the pinned plan's.
  if (plan.status !== 'CANDIDATES_BOUND' || plan.caseId !== caseId || plan.caseDigest !== intake.caseDigest ||
    plan.bindings.reproContractDigest !== intake.reproContractDigest || plan.bindings.changeSetDigest !== intake.changeSetDigest || plan.bindings.runtimeProfileDigest !== pin.runtimeProfileDigest)
    rules.push('plan_case_mismatch');
  for (const cell of CELLS) if (plan.cells[cell].bundleDigest !== pin.bundleDigests[cell]) rules.push(`bundle_digest_mismatch:${cell}`);
  if (plan.cells.P0.candidateDigest !== pin.candidateDigests.P0 || plan.cells.P1.candidateDigest !== pin.candidateDigests.P1) rules.push('candidate_digest_mismatch:plan');
  if (!Array.isArray(plan.trials) || plan.trials.length !== pin.trials || plan.trials.length > LOCAL_TRIAL_CEILINGS.maxTrials || plan.trials.some((t) => t.executionStatus !== 'NOT_RUN')) rules.push('plan_trials_invalid');
  const lim = rec(plan.limits);
  if (lim === undefined || !(['trialWallMs', 'graceMs', 'stdoutBytes', 'stderrBytes'] as const).every((k) => typeof lim[k] === 'number' && Number.isSafeInteger(lim[k]) && (lim[k] as number) > 0 && (lim[k] as number) <= LOCAL_TRIAL_CEILINGS[k]))
    rules.push('plan_limits_above_ceiling');
  // The Phantom Engine output: the pinned P0 / P1 Candidates, their phantom bundles rebuilt from their own bytes.
  const cand = rec(input.candidates);
  const p0 = candidateInput(cand?.P0);
  const p1 = candidateInput(cand?.P1);
  if (p0 === undefined || p1 === undefined) return refused([...rules, 'candidate_input_invalid']);
  if (p0.candidateDigest !== pin.candidateDigests.P0 || p1.candidateDigest !== pin.candidateDigests.P1) rules.push('candidate_digest_mismatch:input');
  if (rules.length > 0) return refused(rules);
  const referenceExclusions = intake.referenceApp.files.map((f) => sha256Hex(f.bytes));
  const phantomEntries: Partial<Record<'P0' | 'P1', readonly BundleEntry[]>> = {};
  for (const [cell, c] of [['P0', p0], ['P1', p1]] as const) {
    const dep = cell === 'P0' ? intake.dependencies.before : intake.dependencies.after;
    const m = rec(c.manifest)!;
    const manifestFiles = Array.isArray(m.files) ? (m.files as { path: string; sha256: string; bytes: number }[]) : [];
    const b = buildPhantomBundle({
      cell, candidate: { manifestDigest: c.manifestDigest, candidateDigest: c.candidateDigest, files: c.files, manifestFiles, dependencyNames: [dep.name] },
      dependency: { manifest: dep.manifest, files: dep.files }, expected: { name: dep.name, version: dep.version, targetArtifactDigest: dep.targetArtifactDigest }, referenceExclusions,
    });
    if (!b.ok || b.bundleDigest !== plan.cells[cell].bundleDigest) rules.push(`phantom_bundle_mismatch:${cell}`);
    else phantomEntries[cell] = b.bundle.entries;
  }
  if (rules.length > 0) return refused(rules);
  // The four cell layouts and their entries.
  const layouts = {} as Record<Cell, LocalTrialFile[]>;
  const entries = {} as Record<Cell, string>;
  for (const cell of CELLS) {
    const after = cell === 'R1' || cell === 'P1';
    const dep = after ? intake.dependencies.after : intake.dependencies.before;
    const phantom = cell === 'P0' || cell === 'P1';
    const bundleEntries = phantom ? phantomEntries[cell]! : intake.references[cell].bundle.entries;
    const app = phantom ? (cell === 'P0' ? p0 : p1).files : intake.referenceApp.files;
    layouts[cell] = layoutOf(bundleEntries, app, { name: dep.name, files: dep.files }, rules, cell);
    const entry = plan.cells[cell].entry;
    if (!buildInvocation(entry).ok || !layouts[cell].some((f) => f.path === `app/${entry}`)) rules.push(`entry_not_in_layout:${cell}`);
    entries[cell] = `app/${entry}`;
  }
  if (rules.length > 0) return refused(rules);
  // One request per planned trial, in plan order.
  const requests: LocalTrialRequest[] = [];
  const privateFiles = new Map<string, readonly LocalTrialFile[]>();
  for (const t of plan.trials) {
    const scenario = intake.scenarios.find((s) => s.scenarioId === t.scenarioId);
    if (scenario === undefined || scenario.sha256 !== t.scenarioSha256 || sha256Hex(scenario.bytes) !== scenario.sha256) { rules.push(`scenario_mismatch:${t.trialId}`); continue; }
    if (t.bundleDigest !== plan.cells[t.cell].bundleDigest) { rules.push(`trial_bundle_mismatch:${t.trialId}`); continue; }
    const files: LocalTrialFile[] = [...layouts[t.cell], Object.freeze({ path: LOCAL_SCENARIO_PATH, sha256: scenario.sha256, size: scenario.bytes.length, mode: 0o444 as const, bytes: new Uint8Array(scenario.bytes) })];
    const body = {
      format: LOCAL_TRIAL_REQUEST_FORMAT, mode: LOCAL_SYNTHETIC_EXECUTION_MODE, caseId, runId: plan.runId, trialId: t.trialId, cell: t.cell, scenarioId: t.scenarioId, trialNumber: t.trialNumber,
      bundleDigest: t.bundleDigest, argv: [LOCAL_RUNTIME_TOKEN, entries[t.cell], LOCAL_SCENARIO_PATH] as const, cwd: '.' as const, env: LOCAL_ENV, shell: false as const, inheritEnvironment: false as const,
      isolation: LOCAL_SYNTHETIC_ISOLATION, network: LOCAL_SYNTHETIC_NETWORK,
      limits: { trialWallMs: lim!.trialWallMs as number, graceMs: lim!.graceMs as number, stdoutBytes: lim!.stdoutBytes as number, stderrBytes: lim!.stderrBytes as number },
      retry: 'NEVER' as const, writeBackToSource: false as const,
    };
    const entriesOf = files.map((f) => Object.freeze({ path: f.path, sha256: f.sha256, size: f.size, mode: f.mode }));
    const requestDigest = requestDigestOf(body, entriesOf);
    if (requestDigest === undefined) { rules.push(`request_not_canonical:${t.trialId}`); continue; }
    requests.push(deepFreeze({ ...body, files: entriesOf, requestDigest }) as LocalTrialRequest);
    privateFiles.set(t.trialId, Object.freeze(files.map((f) => Object.freeze({ ...f, bytes: new Uint8Array(f.bytes) }))));
  }
  if (rules.length > 0 || requests.length !== pin.trials) return refused(rules.length > 0 ? rules : ['plan_trials_invalid']);
  const cs = intake.changeSet;
  const binding: RunRecordBinding = {
    reproContract: intake.reproContract,
    changeSet: { afterArtifactDigest: cs.afterArtifactDigest, beforeVersion: cs.beforeVersion, afterVersion: cs.afterVersion, targetDependency: { name: cs.targetDependency.name } },
    contractDigest: intake.reproContractDigest, changeSetDigest: intake.changeSetDigest, runtimeProfileDigest: pin.runtimeProfileDigest,
    producerId: LOCAL_SYNTHETIC_PRODUCER_ID, evidenceClass: 'synthetic',
    // Task A binds P0 and P1 to the one Candidate (P0); P1 is P0 with the ChangeSet applied.
    cellBindings: {
      R0: { bundleDigest: plan.cells.R0.bundleDigest, referenceSnapshotDigest: intake.referenceApp.snapshotDigest },
      R1: { bundleDigest: plan.cells.R1.bundleDigest, referenceSnapshotDigest: intake.referenceApp.snapshotDigest },
      P0: { bundleDigest: plan.cells.P0.bundleDigest, candidateDigest: p0.candidateDigest },
      P1: { bundleDigest: plan.cells.P1.bundleDigest, candidateDigest: p0.candidateDigest },
    },
  };
  const prepared: PreparedLocalExecution = Object.freeze({ mode: LOCAL_SYNTHETIC_EXECUTION_MODE, caseId, planDigest: input.planDigest, requests: Object.freeze(requests) });
  PREPARED.add(prepared);
  PRIVATE_FILES.set(prepared, privateFiles);
  BINDINGS.set(prepared, binding);
  const placedOf = (d: DependencySide): Placed => Object.freeze({ name: d.name, version: d.version, targetArtifactDigest: d.targetArtifactDigest });
  PLACED.set(prepared, Object.freeze({ before: placedOf(intake.dependencies.before), after: placedOf(intake.dependencies.after) }));
  return Object.freeze({ ok: true as const, prepared });
}

// TEST: the in-memory fake port. Its answers are the given data (copied); it records which trials were asked for.
export function issueFakeLocalExecutionPort(answers: ReadonlyMap<string, unknown>): LocalExecutionPort {
  const table = new Map(answers);
  const calls: string[] = [];
  const port: LocalExecutionPort = Object.freeze({ kind: 'FAKE' as const, run(request: LocalTrialPortRequest) { calls.push(request.trialId); return Promise.resolve(table.get(request.trialId)); } });
  PORTS.add(port);
  PORT_KINDS.set(port, 'FAKE');
  PORT_CALLS.set(port, calls);
  return port;
}

// The local process port (local-synthetic-real-port.ts is its only caller): its runner places and starts one trial.
// LOCAL_PROCESS_FAKE_DEPS: over fake dependencies (nothing is placed or started; its results are labelled so).
// REAL_LOCAL: over the real dependencies. WP-M1-L2 Stage 2B prep: never through issueLocalProcessPort (whatever the
// permission), only through the issuer claimed once by local-synthetic-real-port.ts at its load (claimRealLocalPortIssuer),
// and that issuer refuses while LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED is false. So a REAL_LOCAL result can only come
// from the real port's own runner, never from a test's runner, also in a build whose permission is true.
function issuePort(kind: 'LOCAL_PROCESS_FAKE_DEPS' | 'REAL_LOCAL', runner: unknown): LocalExecutionPort | undefined {
  if (typeof runner !== 'function') return undefined;
  const run = runner as (r: LocalTrialPortRequest) => Promise<unknown>;
  const calls: string[] = [];
  const port: LocalExecutionPort = Object.freeze({ kind, run(request: LocalTrialPortRequest) { calls.push(request.trialId); return run(request); } });
  PORTS.add(port);
  PORT_KINDS.set(port, kind);
  PORT_CALLS.set(port, calls);
  return port;
}
export function issueLocalProcessPort(kind: unknown, runner: unknown): LocalExecutionPort | undefined {
  if (kind !== 'LOCAL_PROCESS_FAKE_DEPS') return undefined;
  return issuePort(kind, runner);
}
let realIssuerClaimed = false;
// The one issuer of REAL_LOCAL ports, handed out once (local-synthetic-real-port.ts claims it when it is loaded); every
// later claim gets undefined. The issuer itself refuses while the permission is false.
export function claimRealLocalPortIssuer(): ((runner: unknown) => LocalExecutionPort | undefined) | undefined {
  if (realIssuerClaimed) return undefined;
  realIssuerClaimed = true;
  return (runner: unknown) => ((LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED as boolean) ? issuePort('REAL_LOCAL', runner) : undefined);
}
export function fakeLocalPortCalls(port: unknown): readonly string[] {
  return typeof port === 'object' && port !== null ? Object.freeze([...(PORT_CALLS.get(port) ?? [])]) : Object.freeze([]);
}

const ANSWER_KEYS = 'cleanup,exit,notes,outputCapture,outputOk,placement,processResidue,requestDigest,started,stderr,stdout,timedOut,trialId';
function answerRules(a: unknown, r: LocalTrialRequest): string[] {
  const v = rec(a);
  if (v === undefined || Object.keys(v).sort().join(',') !== ANSWER_KEYS) return ['answer_schema_invalid'];
  const out: string[] = [];
  if (v.trialId !== r.trialId || v.requestDigest !== r.requestDigest) out.push('answer_not_for_request');
  if (!['READBACK_VERIFIED', 'READBACK_MISMATCH', 'FAILED'].includes(v.placement as string)) out.push('answer_placement_invalid');
  if ((typeof v.started !== 'boolean' && v.started !== 'UNKNOWN') || typeof v.timedOut !== 'boolean') out.push('answer_flags_invalid');
  if (v.outputCapture !== 'RAW_BYTES' && v.outputCapture !== 'UTF8_DECODED_TEXT') out.push('answer_output_capture_invalid');
  // No child means no residue; a start that is not known means a residue that is not known.
  if ((v.processResidue !== 'NONE' && v.processResidue !== 'UNKNOWN') || (v.started === false && v.processResidue !== 'NONE') || (v.started === 'UNKNOWN' && v.processResidue !== 'UNKNOWN')) out.push('answer_residue_invalid');
  if (typeof v.outputOk !== 'boolean' || !['REMOVED', 'REMOVE_FAILED', 'NONE'].includes(v.cleanup as string)) out.push('answer_cleanup_invalid');
  if (!Array.isArray(v.notes) || v.notes.length > 16 || !v.notes.every((n) => typeof n === 'string' && /^[a-z0-9][a-z0-9_.:-]{0,127}$/.test(n))) out.push('answer_notes_invalid');
  const e = rec(v.exit);
  const exitOk = e !== undefined && ((e.kind === 'exited' && Object.keys(e).length === 2 && Number.isSafeInteger(e.code)) || (e.kind === 'signaled' && Object.keys(e).length === 2 && typeof e.signal === 'string' && /^SIG[A-Z0-9]{1,12}$/.test(e.signal)) || (e.kind === 'not_observed' && Object.keys(e).length === 1));
  if (!exitOk) out.push('answer_exit_invalid');
  for (const [name, limit] of [['stdout', r.limits.stdoutBytes], ['stderr', r.limits.stderrBytes]] as const) {
    const s = rec(v[name]);
    if (s === undefined || Object.keys(s).sort().join(',') !== 'bytes,truncated' || !(s.bytes instanceof Uint8Array) || typeof s.truncated !== 'boolean' || s.bytes.length > limit) out.push(`answer_${name}_invalid`);
  }
  if (v.started !== true && (v.exit as { kind?: unknown } | undefined)?.kind !== 'not_observed') out.push('answer_exit_without_start');
  return out;
}

// The Task A execution status of an answered trial (Task A enum, unchanged).
function executionStatusOf(a: LocalTrialAnswer): string {
  if (a.placement !== 'READBACK_VERIFIED') return 'dependency_materialization_failed';
  if (a.started !== true) return 'runner_error';
  if (a.timedOut || a.exit.kind === 'signaled') return 'interrupted';
  if (a.exit.kind === 'not_observed') return 'runner_error';
  return 'completed';
}

// Hands every request once to the port, in order (each awaited before the next), and assembles the claim-level RunRecords.
// Never retried. Right before each hand-over the private bytes are re-checked against the request digest; a mismatch hands
// nothing over and stops the run (REFUSED).
export async function runLocalSyntheticFourCell(prepared: unknown, port: unknown): Promise<LocalFourCellResult> {
  const base = { mode: LOCAL_SYNTHETIC_EXECUTION_MODE, label: LOCAL_SYNTHETIC_EXECUTION_LABEL, isolation: LOCAL_SYNTHETIC_ISOLATION,
    provenanceAssurance: 'claim' as const, engagement: 'absent' as const, evidenceClass: 'synthetic' as const };
  const refuse = (rules: string[], kind: LocalPortKind | 'NONE' = 'NONE', trials: LocalTrialOutcome[] = []): LocalFourCellResult =>
    issued(deepFreeze({ ...base, status: 'REFUSED' as const, port: kind, realExecution: realExecutionOf(kind, trials), rules, trials, runRecords: [] }));
  if (typeof prepared !== 'object' || prepared === null || !PREPARED.has(prepared)) return refuse(['prepared_not_issued']);
  // Only a port issued by this module exists; anything else (a look-alike, an unissued object) is refused before any request.
  if (typeof port !== 'object' || port === null || !PORTS.has(port)) return refuse(['local_execution_port_not_bound']);
  const kind = PORT_KINDS.get(port)!;
  if (kind === 'REAL_LOCAL' && !(LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED as boolean)) return refuse(['local_real_execution_not_authorized'], kind);
  if (USED.has(prepared)) return refuse(['prepared_already_used'], kind);
  USED.add(prepared);
  const p = prepared as PreparedLocalExecution;
  const binding = BINDINGS.get(prepared)!;
  const placedSides = PLACED.get(prepared)!;
  const privateFiles = PRIVATE_FILES.get(prepared)!;
  const trials: LocalTrialOutcome[] = [];
  const runRecords: Record<string, unknown>[] = [];
  let stopped = false;
  for (const r of p.requests) {
    if (stopped) {
      trials.push({ trialId: r.trialId, cell: r.cell, scenarioId: r.scenarioId, trialNumber: r.trialNumber, status: 'NOT_RUN', executionStatus: 'NONE', exit: { kind: 'none' }, timedOut: false, stdoutTruncated: false,
        stdoutSha256: 'NONE', executedBy: 'NONE', outputCapture: 'NONE', portNotes: [], observations: [], reasons: ['run_stopped_after_process_residue_unknown'] });
      continue;
    }
    const head = { trialId: r.trialId, cell: r.cell, scenarioId: r.scenarioId, trialNumber: r.trialNumber };
    const notRun = (reasons: string[], executedBy: LocalExecutedBy = 'NONE', portNotes: readonly string[] = []): LocalTrialOutcome =>
      ({ ...head, status: 'NOT_RUN', executionStatus: 'NONE', exit: { kind: 'none' }, timedOut: false, stdoutTruncated: false, stdoutSha256: 'NONE', executedBy, outputCapture: 'NONE', portNotes, observations: [], reasons });
    // The bytes and the request, unchanged since preparation.
    const files = privateFiles.get(r.trialId);
    const intact = files !== undefined && files.length === r.files.length && files.every((f, i) => f.path === r.files[i]!.path && f.sha256 === r.files[i]!.sha256 &&
      f.size === r.files[i]!.size && f.mode === r.files[i]!.mode && f.bytes.length === f.size && sha256Hex(f.bytes) === f.sha256) && requestDigestOf(r as unknown as Record<string, unknown>, r.files) === r.requestDigest;
    if (!intact) {
      trials.push(notRun(['request_digest_mismatch_refused']));
      for (const rest of p.requests.slice(p.requests.indexOf(r) + 1)) trials.push({ ...notRun(['run_stopped_after_refusal']), trialId: rest.trialId, cell: rest.cell, scenarioId: rest.scenarioId, trialNumber: rest.trialNumber });
      return refuse(['request_digest_mismatch'], kind, trials);
    }
    const handed: LocalTrialPortRequest = deepFreeze({ ...r, files: files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size, mode: f.mode, bytes: f.bytes })) });
    let answer: unknown;
    let thrown = false;
    try {
      answer = await (port as LocalExecutionPort).run(handed);
    } catch {
      thrown = true;
    }
    // A process port that threw or answered out of form: whether a child remains is not known; the run stops.
    if (thrown) { trials.push(notRun(['port_error'], kind === 'FAKE' ? 'NONE' : 'UNKNOWN')); stopped = kind !== 'FAKE'; continue; }
    const bad = answerRules(answer, r);
    if (bad.length > 0) { trials.push(notRun(bad, kind === 'FAKE' ? 'NONE' : 'UNKNOWN')); stopped = kind !== 'FAKE'; continue; }
    const a = answer as LocalTrialAnswer;
    if (a.processResidue === 'UNKNOWN') stopped = true;
    const executedBy: LocalExecutedBy = a.started === 'UNKNOWN' ? 'UNKNOWN' : a.started === false ? 'NONE' : kind === 'FAKE' ? 'FAKE_PORT' : kind === 'REAL_LOCAL' ? 'LOCAL_PROCESS' : 'FAKE_DEPS';
    if (a.started === false && a.placement !== 'READBACK_VERIFIED') { trials.push(notRun(a.cleanup === 'REMOVE_FAILED' ? ['placement_not_verified', 'run_root_cleanup_failed'] : ['placement_not_verified'], 'NONE', a.notes)); continue; }
    const executionStatus = executionStatusOf(a);
    const output: CapturedTrialOutput = {
      exit: a.exit, stdout: { bytes: new Uint8Array(a.stdout.bytes), truncated: a.stdout.truncated }, stderr: { bytes: new Uint8Array(a.stderr.bytes), truncated: a.stderr.truncated },
      observationFile: { kind: 'absent' },
    };
    const after = r.cell === 'R1' || r.cell === 'P1';
    const assembled = assembleRunRecord(binding, {
      factOrigin: LOCAL_SYNTHETIC_FACT_ORIGIN, runId: r.trialId, cell: r.cell, scenarioId: r.scenarioId, trialNumber: r.trialNumber, bundleDigest: r.bundleDigest,
      placedDependency: { ...(after ? placedSides.after : placedSides.before) },
      freshVmConfirmed: false, initialStateRecordRef: `local-run-root-${r.trialId}`, executionStatus, output,
      ...(after ? { changeApplication: { mappingStatus: 'SUPPORTED' as const, result: a.placement === 'READBACK_VERIFIED' ? 'applied' as const : 'failed' as const } } : {}),
    });
    if (!assembled.ok) { trials.push({ ...notRun(assembled.rules.map((x) => `run_record_refused:${x}`), executedBy, a.notes), status: 'OBSERVATION_FAILED', executionStatus }); continue; }
    const record = assembled.record;
    runRecords.push(record);
    const observations = (record.observations as { observableId: string; extractionStatus: string; value?: unknown }[]).map((o) => (o.extractionStatus === 'ok' ? { observableId: o.observableId, extractionStatus: o.extractionStatus, value: o.value } : { observableId: o.observableId, extractionStatus: o.extractionStatus }));
    const reasons: string[] = [];
    if (a.placement !== 'READBACK_VERIFIED') reasons.push('placement_not_verified');
    if (a.started === 'UNKNOWN') reasons.push('start_state_unknown');
    if (a.processResidue === 'UNKNOWN') reasons.push('process_residue_unknown');
    if (!a.outputOk) reasons.push('output_capture_failed');
    if (a.cleanup === 'REMOVE_FAILED') reasons.push('run_root_cleanup_failed');
    if (a.timedOut) reasons.push('trial_wall_limit_reached');
    if (a.exit.kind === 'signaled') reasons.push('exit_by_signal');
    // A non-zero exit is never a normal observation, even with a valid document on stdout.
    if (a.exit.kind === 'exited' && a.exit.code !== 0) reasons.push('exit_code_nonzero');
    if (a.stdout.truncated) reasons.push('stdout_truncated_not_parsed');
    // Text decoded by the binding: a replacement character means bytes that were not UTF-8 (the raw bytes are not known).
    if (a.outputCapture === 'UTF8_DECODED_TEXT' && new TextDecoder().decode(a.stdout.bytes).includes('\uFFFD')) reasons.push('stdout_not_valid_utf8');
    if (observations.some((o) => o.extractionStatus !== 'ok')) reasons.push('observation_extraction_failed');
    trials.push({
      ...head, status: a.started === 'UNKNOWN' ? 'START_UNKNOWN' : executionStatus === 'completed' && reasons.length === 0 ? 'OBSERVED' : 'OBSERVATION_FAILED', executionStatus, exit: a.exit,
      timedOut: a.timedOut, stdoutTruncated: a.stdout.truncated, stdoutSha256: sha256Hex(a.stdout.bytes), executedBy, outputCapture: a.outputCapture, portNotes: a.notes, observations, reasons,
    });
  }
  if (stopped) return issued(deepFreeze({ ...base, status: 'STOPPED' as const, port: kind, realExecution: realExecutionOf(kind, trials), rules: ['run_stopped_after_process_residue_unknown'], trials, runRecords }));
  return issued(deepFreeze({ ...base, status: 'COMPLETED' as const, port: kind, realExecution: realExecutionOf(kind, trials), rules: [], trials, runRecords }));
}
function issued(result: LocalFourCellResult): LocalFourCellResult {
  RESULT_PORTS.set(result, result.port);
  return result;
}
// WP-M1-L2 Stage 2A: the port kind of a result this module returned (undefined for anything else: a copy, a relabelled
// or hand-built object). An Evidence Bundle is written only for a result whose recorded kind is its port.
export function localResultPortOf(result: unknown): LocalPortKind | 'NONE' | undefined {
  return typeof result === 'object' && result !== null ? RESULT_PORTS.get(result) : undefined;
}

// What was really run: only a REAL_LOCAL port's confirmed starts are local processes.
function realExecutionOf(kind: LocalPortKind | 'NONE', trials: readonly LocalTrialOutcome[]): LocalFourCellResult['realExecution'] {
  if (kind !== 'REAL_LOCAL') return 'NOT_RUN';
  if (trials.some((t) => t.executedBy === 'UNKNOWN')) return 'UNKNOWN_PARTIAL';
  const ran = trials.filter((t) => t.executedBy === 'LOCAL_PROCESS').length;
  return ran === 0 ? 'NOT_RUN' : ran === trials.length ? 'LOCAL_PROCESS_NOT_ISOLATED' : 'PARTIAL_LOCAL_PROCESS';
}

// --- The local observation comparison (a display, never a Verifier verdict) ---------------------------------------------
export type LocalMatch = 'LOCAL_MATCH' | 'LOCAL_DIFFER' | 'LOCAL_INCOMPLETE';
export interface LocalScenarioComparison {
  readonly scenarioId: string;
  // Per cell: the value seen in every trial, or INCOMPLETE / UNSTABLE.
  readonly cells: Readonly<Record<Cell, { readonly state: 'STABLE' | 'UNSTABLE' | 'INCOMPLETE'; readonly values?: Readonly<Record<string, unknown>> }>>;
  readonly beforeR0P0: LocalMatch;
  readonly afterR1P1: LocalMatch;
  // Did the observables change from before to after in the reference, in the phantom, and the same way?
  readonly referenceChanged: boolean | 'UNKNOWN';
  readonly phantomChanged: boolean | 'UNKNOWN';
  readonly changeSameInBoth: LocalMatch;
}
export interface LocalComparison {
  readonly label: typeof LOCAL_SYNTHETIC_EXECUTION_LABEL;
  readonly notAVerifierVerdict: true;
  readonly provenanceAssurance: 'claim';
  readonly engagement: 'absent';
  readonly scenarios: readonly LocalScenarioComparison[];
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function compareLocalObservations(result: LocalFourCellResult): LocalComparison {
  const ids = [...new Set(result.trials.map((t) => t.scenarioId))];
  const scenarios = ids.map((scenarioId) => {
    const cells = {} as Record<Cell, { state: 'STABLE' | 'UNSTABLE' | 'INCOMPLETE'; values?: Record<string, unknown> }>;
    for (const cell of CELLS) {
      const ts = result.trials.filter((t) => t.scenarioId === scenarioId && t.cell === cell);
      if (ts.length === 0 || ts.some((t) => t.status !== 'OBSERVED')) { cells[cell] = { state: 'INCOMPLETE' }; continue; }
      const vals = ts.map((t) => Object.fromEntries(t.observations.map((o) => [o.observableId, o.value])));
      cells[cell] = vals.every((v) => same(v, vals[0])) ? { state: 'STABLE', values: vals[0]! } : { state: 'UNSTABLE' };
    }
    const cmp = (x: Cell, y: Cell): LocalMatch => (cells[x].state !== 'STABLE' || cells[y].state !== 'STABLE' ? 'LOCAL_INCOMPLETE' : same(cells[x].values, cells[y].values) ? 'LOCAL_MATCH' : 'LOCAL_DIFFER');
    const changed = (x: Cell, y: Cell): boolean | 'UNKNOWN' => (cells[x].state !== 'STABLE' || cells[y].state !== 'STABLE' ? 'UNKNOWN' : !same(cells[x].values, cells[y].values));
    const referenceChanged = changed('R0', 'R1');
    const phantomChanged = changed('P0', 'P1');
    const changeSameInBoth: LocalMatch = referenceChanged === 'UNKNOWN' || phantomChanged === 'UNKNOWN' ? 'LOCAL_INCOMPLETE'
      : cmp('R0', 'P0') === 'LOCAL_MATCH' && cmp('R1', 'P1') === 'LOCAL_MATCH' && referenceChanged === phantomChanged ? 'LOCAL_MATCH' : 'LOCAL_DIFFER';
    return { scenarioId, cells, beforeR0P0: cmp('R0', 'P0'), afterR1P1: cmp('R1', 'P1'), referenceChanged, phantomChanged, changeSameInBoth };
  });
  return deepFreeze({ label: LOCAL_SYNTHETIC_EXECUTION_LABEL, notAVerifierVerdict: true as const, provenanceAssurance: 'claim' as const, engagement: 'absent' as const, scenarios });
}
