// HD-0023 T3 (with the T3-limited addendum, docs/design/core/stage2/decisions/HD-0023-T3-addendum.md): the case flow
// of the CLI. It connects the existing product functions, it does not re-implement them:
//
//   bundled Case Package (fixtures/<case>.case-package.json, fixed names only)
//     -> Case Intake                      runner-controller case-intake.ts
//     -> static policy                    candidate-generator static-policy.ts loadStaticPolicy (pinned SHA-256)
//     -> engine code digest               candidate-generator canonical-json.ts sourceTreeDigest over src/*.ts
//     -> Phantom Engine P0, P1 = P0 + ChangeSet, re-verification   candidate-generator phantom-engine.ts
//     -> Four-Cell Plan draft and Candidate binding (independent Runner-side checks)   runner-controller four-cell-plan.ts
//
// Nothing is executed: no Candidate, reference, VM, guest, process or network. The plan stays executable=false and
// NOT_RUN, and the flow produces no verdict (no RunRecord exists). Every file read is one of three fixed locations,
// read only, without following symbolic links, with size and count limits. Errors carry a closed code and a schema
// location, never an input value or a file system path.
//
// HD-0024 (OFFLINE_PUBLIC_CASE_CODE_ONLY): runOfflinePublicCaseFlow runs the same flow on an offline public case (Case
// Package v2) whose bytes the caller supplies in memory. It is a programmatic API only: no CLI command, no path or URL
// argument, no file read for the case, nothing fetched. Repository URLs and commits stay DECLARED_NOT_VERIFIED_OFFLINE.
// The bundled synthetic flow (runCaseFlow and the CLI) accepts only a synthetic fixture source.
//
// HD-0025 (REAL_OSS_OFFLINE_CASE_CODE_ONLY): runRealOssOfflineCaseFlow runs the same flow on a real OSS offline case (Case
// Package v3: authored harness, public dependency sides with attachments, shape dependency-pure-function/v1) supplied
// in memory. Programmatic only, like the public flow; the bundled flow and the public v2 flow never accept it.
import fs from 'node:fs';
import path from 'node:path';
import { intakeCasePackage, type CaseIntake } from '../../runner-controller/src/case-intake.ts';
import { bindCandidatesToPlan, planFourCellDraft, type FourCellPlan } from '../../runner-controller/src/four-cell-plan.ts';
import { generatePhantomPair, generatePurePhantomPair, verifyPhantomPair, type PhantomCandidate, type PhantomPair } from '../../candidate-generator/src/phantom-engine.ts';
import { STATIC_POLICY_FILE, loadStaticPolicy, type StaticPolicy } from '../../candidate-generator/src/static-policy.ts';
import { sourceTreeDigest } from '../../candidate-generator/src/canonical-json.ts';

export const CASE_FLOW_FORMAT = 'phantom-repro/cli-case-flow/v1' as const;
export const CASE_PACKAGE_FIXTURE_FORMAT = 'phantom-repro/cli-case-package/v1' as const;
export const CASE_PACKAGE_IDS = Object.freeze(['candy-counter'] as const);
export type CasePackageId = (typeof CASE_PACKAGE_IDS)[number];
export const CASE_FLOW_STAGES = Object.freeze(['intake', 'generate', 'plan'] as const);
export type CaseFlowStage = (typeof CASE_FLOW_STAGES)[number];

export const CASE_FLOW_LIMITS = Object.freeze({
  maxCasePackageBytes: 1024 * 1024,
  maxCaseFiles: 512,
  maxPolicyBytes: 64 * 1024,
  maxGeneratorSources: 256,
  maxGeneratorSourceBytes: 1024 * 1024,
});

// The three fixed read locations, relative to the repository root (never taken from an argument). HD-0023 T4: the
// root is either this source tree (CLI, computed when called) or a root the Studio main process derives from
// app.getAppPath(); nothing is evaluated at module initialisation, so a CommonJS bundle can import this module.
export const CASE_FLOW_LAYOUT = Object.freeze({
  casePackages: 'packages/synthetic-cli/fixtures',
  staticPolicy: `packages/candidate-generator/fixtures/${STATIC_POLICY_FILE}`,
  generatorSource: 'packages/candidate-generator/src',
} as const);

export class CaseFlowReadError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export interface FlowError {
  readonly code: string;
  readonly at: string;
  readonly rule?: string;
}

export interface CaseFlowSources {
  readonly caseId: CasePackageId;
  readonly casePackage: Uint8Array;
  readonly staticPolicy: Uint8Array;
  // Every top-level packages/candidate-generator/src/*.ts file, as `src/<name>.ts`, sorted by name.
  readonly generatorSources: readonly { readonly path: string; readonly bytes: Uint8Array }[];
}

export function isCasePackageId(value: string): value is CasePackageId {
  return (CASE_PACKAGE_IDS as readonly string[]).includes(value);
}

// --- fixed, read-only file access ------------------------------------------------------------------------------------

const pathOf = (url: URL) => decodeURIComponent(url.pathname);

// One regular file, opened without following a symbolic link, inside a directory without links on its path.
export function readRegularFile(file: string, maxBytes: number, code: string): Uint8Array {
  let fd: number | undefined;
  try {
    if (fs.realpathSync(path.dirname(file)) !== path.dirname(file)) throw new CaseFlowReadError(`${code}:link_on_path`);
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink()) throw new CaseFlowReadError(`${code}:symlink`);
    if (!st.isFile()) throw new CaseFlowReadError(`${code}:not_a_file`);
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.ino !== st.ino || opened.dev !== st.dev) throw new CaseFlowReadError(`${code}:changed`);
    if (opened.size > maxBytes) throw new CaseFlowReadError(`${code}:too_large`);
    const bytes = new Uint8Array(fs.readFileSync(fd));
    if (bytes.length !== opened.size) throw new CaseFlowReadError(`${code}:changed`);
    return bytes;
  } catch (error) {
    if (error instanceof CaseFlowReadError) throw error;
    throw new CaseFlowReadError(`${code}:unreadable`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Every entry of the generator source directory must be a regular .ts file (the Runner's generation tree rule,
// runner-controller code-integrity.ts readCandidateGenerationTree for src/): a link, a directory or another file
// refuses the whole read. Names are sorted, the digest is sourceTreeDigest (the generator's own rule).
export function readSourceDirectory(dir: string): { path: string; bytes: Uint8Array }[] {
  const code = 'generator_source';
  let entries: fs.Dirent[];
  try {
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory() || fs.realpathSync(dir) !== dir) throw new CaseFlowReadError(`${code}:link_or_not_directory`);
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error instanceof CaseFlowReadError) throw error;
    throw new CaseFlowReadError(`${code}:unreadable`);
  }
  if (entries.length === 0 || entries.length > CASE_FLOW_LIMITS.maxGeneratorSources) throw new CaseFlowReadError(`${code}:count`);
  const out: { path: string; bytes: Uint8Array }[] = [];
  for (const e of [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (e.isSymbolicLink()) throw new CaseFlowReadError(`${code}:symlink`);
    if (!e.isFile() || !/^[a-z0-9][a-z0-9-]*\.ts$/.test(e.name)) throw new CaseFlowReadError(`${code}:unexpected_entry`);
    out.push({ path: `src/${e.name}`, bytes: readRegularFile(path.join(dir, e.name), CASE_FLOW_LIMITS.maxGeneratorSourceBytes, code) });
  }
  return out;
}

// The repository root this source file lives in (packages/synthetic-cli/src -> ../../..), for the CLI. Evaluated only
// when called, never at module initialisation.
function sourceRepositoryRoot(): string {
  return path.resolve(pathOf(new URL('../../..', import.meta.url)));
}

// The repository root must be an absolute, real (no link on its path) directory holding the fixed layout.
function checkedRoot(repositoryRoot: string): string {
  if (typeof repositoryRoot !== 'string' || !path.isAbsolute(repositoryRoot)) throw new CaseFlowReadError('repository_root:not_absolute');
  const root = path.resolve(repositoryRoot);
  try {
    const st = fs.lstatSync(root);
    if (st.isSymbolicLink() || !st.isDirectory() || fs.realpathSync(root) !== root) throw new CaseFlowReadError('repository_root:link_or_not_directory');
    for (const dir of [CASE_FLOW_LAYOUT.casePackages, path.posix.dirname(CASE_FLOW_LAYOUT.staticPolicy), CASE_FLOW_LAYOUT.generatorSource]) {
      const d = path.join(root, ...dir.split('/'));
      const ds = fs.lstatSync(d);
      if (ds.isSymbolicLink() || !ds.isDirectory() || fs.realpathSync(d) !== d) throw new CaseFlowReadError('repository_root:layout_invalid');
    }
  } catch (error) {
    if (error instanceof CaseFlowReadError) throw error;
    throw new CaseFlowReadError('repository_root:layout_missing');
  }
  return root;
}

const generatorSourceDir = (root: string) => path.join(root, ...CASE_FLOW_LAYOUT.generatorSource.split('/'));

// The sources of a bundled case, read from the fixed layout under a repository root: the bundled case package, the
// pinned static policy file and the generator source.
export function readCaseFlowSourcesFrom(repositoryRoot: string, caseId: CasePackageId): CaseFlowSources {
  if (!isCasePackageId(caseId)) throw new CaseFlowReadError('case_package:unknown');
  const root = checkedRoot(repositoryRoot);
  return Object.freeze({
    caseId,
    casePackage: readRegularFile(path.join(root, ...CASE_FLOW_LAYOUT.casePackages.split('/'), `${caseId}.case-package.json`), CASE_FLOW_LIMITS.maxCasePackageBytes, 'case_package'),
    staticPolicy: readRegularFile(path.join(root, ...CASE_FLOW_LAYOUT.staticPolicy.split('/')), CASE_FLOW_LIMITS.maxPolicyBytes, 'static_policy'),
    generatorSources: Object.freeze(readSourceDirectory(generatorSourceDir(root))),
  });
}

// The production sources of the CLI: the same fixed layout under this source tree.
export function readCaseFlowSources(caseId: CasePackageId): CaseFlowSources {
  if (!isCasePackageId(caseId)) throw new CaseFlowReadError('case_package:unknown');
  return readCaseFlowSourcesFrom(sourceRepositoryRoot(), caseId);
}

// --- the flow (pure: works on the bytes read above) ------------------------------------------------------------------

export interface CandidateSummary {
  readonly cell: 'P0' | 'P1';
  readonly candidateId: string;
  readonly candidateDigest: string;
  readonly manifestDigest: string;
  readonly dependency: { readonly name: string; readonly version: string; readonly artifactDigest: string };
  readonly derivation: string;
  readonly files: readonly { readonly path: string; readonly sha256: string; readonly bytes: number }[];
}

export interface CaseFlowSummary {
  readonly format: typeof CASE_FLOW_FORMAT;
  readonly stage: CaseFlowStage;
  readonly caseId: string;
  readonly synthetic: true;
  readonly executable: false;
  readonly executionStatus: 'NOT_RUN';
  // No verdict exists for a plan: nothing ran and no RunRecord exists.
  readonly verdict: 'NONE';
  readonly intake: {
    readonly caseDigest: string;
    readonly profile: string;
    readonly source: { readonly kind: string; readonly license: string; readonly licenseAssurance: string; readonly repositoryAssurance: string };
    readonly reproContractDigest: string;
    readonly changeSetDigest: string;
    readonly referenceAppSnapshotDigest: string;
    readonly dependencies: { readonly before: string; readonly after: string };
    readonly references: { readonly R0: string; readonly R1: string };
    readonly scenarios: readonly { readonly scenarioId: string; readonly inputDigest: string }[];
  };
  readonly engine?: {
    readonly engineId: string;
    readonly engineVersion: string;
    readonly codeDigest: string;
    readonly staticPolicySha256: string;
    readonly relation: { readonly caseShape: string; readonly driverModule: string; readonly driverExport: string; readonly factoryExport: string; readonly feedMethod: string; readonly totalMethod: string };
    readonly relationDigest: string;
    readonly P0: CandidateSummary;
    readonly P1: CandidateSummary;
  };
  readonly plan?: {
    readonly planDigest: string;
    readonly draftPlanDigest: string;
    readonly runId: string;
    readonly status: string;
    readonly cells: readonly { readonly cell: string; readonly role: string; readonly status: string; readonly bundleDigest: string; readonly candidateDigest?: string; readonly dependency: string }[];
    readonly totals: { readonly trials: number; readonly vms: number; readonly trialsByCell: Readonly<Record<string, number>> };
    readonly trials: readonly { readonly trialId: string; readonly cell: string; readonly scenarioId: string; readonly trialNumber: number; readonly vmName: string; readonly executionStatus: 'NOT_RUN' }[];
  };
}

export type CaseFlowResult =
  | { readonly ok: true; readonly summary: CaseFlowSummary; readonly intake: CaseIntake; readonly pair?: PhantomPair; readonly plan?: FourCellPlan }
  | { readonly ok: false; readonly stage: string; readonly errors: readonly FlowError[] };

// HD-0024: an offline public case, supplied in memory by the caller (never read from a path or a URL here).
export interface OfflinePublicCasePackage {
  readonly manifest: unknown;
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly runtimeProfile: unknown;
  readonly runnerLimits: unknown;
}

export interface OfflinePublicCaseSources {
  readonly casePackage: OfflinePublicCasePackage;
  readonly staticPolicy: Uint8Array;
  readonly generatorSources: CaseFlowSources['generatorSources'];
}

type Repo = { readonly url: string; readonly commit: string };
export interface PublicCaseFlowSummary extends Omit<CaseFlowSummary, 'synthetic'> {
  readonly synthetic: false;
  // What the caller declared; nothing of it was fetched or compared with a repository.
  readonly provenance: {
    readonly assurance: 'DECLARED_NOT_VERIFIED_OFFLINE';
    readonly application: Repo;
    readonly dependencies: { readonly before: Repo; readonly after: Repo };
  };
}

export type PublicCaseFlowResult =
  | { readonly ok: true; readonly summary: PublicCaseFlowSummary; readonly intake: CaseIntake; readonly pair?: PhantomPair; readonly plan?: FourCellPlan }
  | { readonly ok: false; readonly stage: string; readonly errors: readonly FlowError[] };

// HD-0025: the relation summary of the pure-function shape, and the flow result over either shape.
export interface PureFunctionRelationSummary {
  readonly caseShape: string;
  readonly driverModule: string;
  readonly driverExport: string;
  readonly importForm: string;
  readonly inputKey: string;
  readonly resultField: string;
}
type FeedRelationSummary = NonNullable<CaseFlowSummary['engine']>['relation'];
type EngineSummary<R> = Omit<NonNullable<CaseFlowSummary['engine']>, 'relation'> & { readonly relation: R };
type PurePair = Extract<ReturnType<typeof generatePurePhantomPair>, { ok: true }>['value'];
type AnyPair = PhantomPair | PurePair;
interface WideSummary extends Omit<CaseFlowSummary, 'engine'> {
  readonly engine?: EngineSummary<FeedRelationSummary | PureFunctionRelationSummary>;
}
type WideResult =
  | { readonly ok: true; readonly summary: WideSummary; readonly intake: CaseIntake; readonly pair?: AnyPair; readonly plan?: FourCellPlan }
  | { readonly ok: false; readonly stage: string; readonly errors: readonly FlowError[] };

export interface RealOssCaseFlowSummary extends Omit<CaseFlowSummary, 'synthetic' | 'engine'> {
  readonly synthetic: false;
  readonly engine?: EngineSummary<PureFunctionRelationSummary>;
  // What the case declares. The harness is authored (not from the public repository); the dependency provenance was
  // not fetched or compared with a repository.
  readonly provenance: {
    readonly assurance: 'DECLARED_NOT_VERIFIED_OFFLINE';
    readonly harness: { readonly kind: 'authored_harness'; readonly authoredBy: string; readonly notice: string };
    readonly dependencies: {
      readonly before: Repo & { readonly license: string; readonly attachments: readonly string[] };
      readonly after: Repo & { readonly license: string; readonly attachments: readonly string[] };
    };
  };
}
export type RealOssCaseFlowResult =
  | { readonly ok: true; readonly summary: RealOssCaseFlowSummary; readonly intake: CaseIntake; readonly pair?: PurePair; readonly plan?: FourCellPlan }
  | { readonly ok: false; readonly stage: string; readonly errors: readonly FlowError[] };

const isFeedSummary = (r: FeedRelationSummary | PureFunctionRelationSummary): r is FeedRelationSummary => r.caseShape === 'dependency-feed-sequence/v1';
// The bundled and v2 flows run the feed shape only (the intake kind check guarantees it); anything else is refused.
function feedOnly(r: WideResult): CaseFlowResult {
  if (!r.ok) return r;
  const e = r.summary.engine;
  if (e !== undefined && !isFeedSummary(e.relation)) return refuse('phantom_engine', [{ code: 'case_shape_unexpected', at: '/engine/relation' }]);
  return r as CaseFlowResult;
}

const refuse = (stage: string, errors: readonly FlowError[]): CaseFlowResult =>
  Object.freeze({ ok: false as const, stage, errors: Object.freeze(errors.map((e) => Object.freeze(e.rule === undefined ? { code: e.code, at: e.at } : { code: e.code, at: e.at, rule: e.rule }))) });

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

interface ParsedPackage {
  readonly manifest: unknown;
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly runtimeProfile: unknown;
  readonly runnerLimits: unknown;
}

// The bundled fixture: a closed JSON object holding the Case Package v1 manifest, the UTF-8 text of every listed file,
// and the synthetic planning inputs. Case Intake checks every byte against the manifest afterwards.
function parseCasePackage(caseId: string, bytes: Uint8Array): ParsedPackage | FlowError {
  if (bytes.length > CASE_FLOW_LIMITS.maxCasePackageBytes) return { code: 'case_package_too_large', at: '' };
  let root: unknown;
  try {
    root = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return { code: 'case_package_not_json', at: '' };
  }
  const keys = ['caseId', 'files', 'fixtureFormat', 'manifest', 'notice', 'runnerLimits', 'runtimeProfile', 'synthetic'];
  if (!isRec(root) || Object.keys(root).sort().join(',') !== keys.join(',')) return { code: 'case_package_schema_invalid', at: '' };
  if (root.fixtureFormat !== CASE_PACKAGE_FIXTURE_FORMAT) return { code: 'case_package_format_unsupported', at: '/fixtureFormat' };
  if (root.caseId !== caseId) return { code: 'case_package_id_mismatch', at: '/caseId' };
  if (root.synthetic !== true) return { code: 'case_package_not_synthetic', at: '/synthetic' };
  if (!Array.isArray(root.files) || root.files.length === 0 || root.files.length > CASE_FLOW_LIMITS.maxCaseFiles) return { code: 'case_package_schema_invalid', at: '/files' };
  const files: { path: string; bytes: Uint8Array }[] = [];
  const enc = new TextEncoder();
  for (const [i, f] of (root.files as unknown[]).entries()) {
    if (!isRec(f) || Object.keys(f).sort().join(',') !== 'path,text' || typeof f.path !== 'string' || typeof f.text !== 'string' || !f.text.isWellFormed())
      return { code: 'case_package_schema_invalid', at: `/files/${i}` };
    files.push({ path: f.path, bytes: enc.encode(f.text) });
  }
  return { manifest: root.manifest, files, runtimeProfile: root.runtimeProfile, runnerLimits: root.runnerLimits };
}

// A GeneratorError (static policy) carries `failure.code`; anything else is reported without its message.
const generatorCode = (error: unknown): string => {
  const f = isRec(error) || error instanceof Error ? (error as unknown as { failure?: { code?: unknown } }).failure : undefined;
  return typeof f?.code === 'string' ? f.code : 'static_policy_not_loaded';
};

const candidateSummary = (c: PhantomCandidate): CandidateSummary => Object.freeze({
  cell: c.cell,
  candidateId: c.manifest.candidateId,
  candidateDigest: c.candidateDigest,
  manifestDigest: c.manifestDigest,
  dependency: Object.freeze({ name: c.manifest.dependency.name, version: c.manifest.dependency.version, artifactDigest: c.manifest.dependency.artifactDigest }),
  derivation: c.manifest.derivation.rule,
  files: Object.freeze(c.manifest.files.map((f) => Object.freeze({ path: f.path, sha256: f.sha256, bytes: f.bytes }))),
});

// `reread` returns the generator source again after generation; a different digest means the engine source changed
// while the flow ran, and the result is refused (the digest would no longer name the code that generated P0 / P1).
export function runCaseFlow(sources: CaseFlowSources, stage: CaseFlowStage, reread?: () => CaseFlowSources['generatorSources']): CaseFlowResult {
  if (!(CASE_FLOW_STAGES as readonly string[]).includes(stage)) return refuse('usage', [{ code: 'stage_unknown', at: '/stage' }]);
  // 1. Case Package -> Case Intake.
  const parsed = parseCasePackage(sources.caseId, sources.casePackage);
  if ('code' in parsed) return refuse('case_package', [parsed]);
  return feedOnly(flowFromParsed(parsed, sources, stage, reread, 'synthetic_fixture'));
}

const isPublicCasePackage = (v: unknown): v is OfflinePublicCasePackage =>
  isRec(v) && Object.keys(v).sort().join(',') === 'files,manifest,runnerLimits,runtimeProfile' && Array.isArray(v.files) && v.files.length > 0 && v.files.length <= CASE_FLOW_LIMITS.maxCaseFiles
  && (v.files as unknown[]).every((f) => isRec(f) && Object.keys(f).sort().join(',') === 'bytes,path' && typeof f.path === 'string' && f.bytes instanceof Uint8Array);

// HD-0024: the case flow on an offline public case (Case Package v2) supplied in memory. Same steps and checks as the
// bundled flow; only a public_repository source is accepted. Nothing is executed and nothing is fetched.
export function runOfflinePublicCaseFlow(sources: OfflinePublicCaseSources, stage: CaseFlowStage, reread?: () => CaseFlowSources['generatorSources']): PublicCaseFlowResult {
  if (!(CASE_FLOW_STAGES as readonly string[]).includes(stage)) return refuse('usage', [{ code: 'stage_unknown', at: '/stage' }]) as PublicCaseFlowResult;
  if (!isRec(sources) || !isPublicCasePackage(sources.casePackage) || !(sources.staticPolicy instanceof Uint8Array) || !Array.isArray(sources.generatorSources))
    return refuse('case_package', [{ code: 'case_package_schema_invalid', at: '' }]) as PublicCaseFlowResult;
  const pkg = sources.casePackage;
  // Copied once; the caller's buffers are not kept.
  const parsed: ParsedPackage = { manifest: pkg.manifest, files: pkg.files.map((f) => ({ path: f.path, bytes: new Uint8Array(f.bytes) })), runtimeProfile: pkg.runtimeProfile, runnerLimits: pkg.runnerLimits };
  const r = feedOnly(flowFromParsed(parsed, sources, stage, reread, 'public_repository'));
  if (!r.ok) return r;
  const i = r.intake;
  const b = i.dependencies.before.provenance;
  const a = i.dependencies.after.provenance;
  if (i.source.repository === undefined || b === undefined || a === undefined) return refuse('case_package', [{ code: 'case_package_not_public', at: '/manifest/source' }]) as PublicCaseFlowResult;
  const repo = (x: Repo): Repo => Object.freeze({ url: x.url, commit: x.commit });
  const summary: PublicCaseFlowSummary = Object.freeze({
    ...r.summary,
    synthetic: false as const,
    provenance: Object.freeze({
      assurance: 'DECLARED_NOT_VERIFIED_OFFLINE' as const,
      application: repo(i.source.repository),
      dependencies: Object.freeze({ before: repo(b.repository), after: repo(a.repository) }),
    }),
  });
  return Object.freeze({ ...r, summary });
}

// HD-0025: the case flow on a real OSS offline case (Case Package v3) supplied in memory. Same steps and checks as the
// other flows; only an authored_harness source with the pure-function shape is accepted. Nothing is executed or fetched.
export function runRealOssOfflineCaseFlow(sources: OfflinePublicCaseSources, stage: CaseFlowStage, reread?: () => CaseFlowSources['generatorSources']): RealOssCaseFlowResult {
  if (!(CASE_FLOW_STAGES as readonly string[]).includes(stage)) return refuse('usage', [{ code: 'stage_unknown', at: '/stage' }]) as RealOssCaseFlowResult;
  if (!isRec(sources) || !isPublicCasePackage(sources.casePackage) || !(sources.staticPolicy instanceof Uint8Array) || !Array.isArray(sources.generatorSources))
    return refuse('case_package', [{ code: 'case_package_schema_invalid', at: '' }]) as RealOssCaseFlowResult;
  const pkg = sources.casePackage;
  const parsed: ParsedPackage = { manifest: pkg.manifest, files: pkg.files.map((f) => ({ path: f.path, bytes: new Uint8Array(f.bytes) })), runtimeProfile: pkg.runtimeProfile, runnerLimits: pkg.runnerLimits };
  const r = flowFromParsed(parsed, sources, stage, reread, 'authored_harness');
  if (!r.ok) return r;
  const i = r.intake;
  const a = i.source.authorship;
  const b = i.dependencies.before;
  const f = i.dependencies.after;
  const e = r.summary.engine;
  if (a === undefined || i.caseShape !== 'dependency-pure-function/v1' || b.provenance === undefined || f.provenance === undefined || b.license === undefined || f.license === undefined ||
    (e !== undefined && isFeedSummary(e.relation))) return refuse('case_package', [{ code: 'case_package_not_real_oss', at: '/manifest' }]) as RealOssCaseFlowResult;
  const dep = (d: typeof b) => Object.freeze({ url: d.provenance!.repository.url, commit: d.provenance!.repository.commit, license: d.license!.spdx, attachments: Object.freeze([...(d.attachmentPaths ?? [])]) });
  const summary = Object.freeze({
    ...r.summary,
    synthetic: false as const,
    provenance: Object.freeze({
      assurance: 'DECLARED_NOT_VERIFIED_OFFLINE' as const,
      harness: Object.freeze({ kind: a.kind, authoredBy: a.authoredBy, notice: a.notice }),
      dependencies: Object.freeze({ before: dep(b), after: dep(f) }),
    }),
  }) as RealOssCaseFlowSummary;
  return Object.freeze({ ...r, summary, ...(r.pair === undefined ? {} : { pair: r.pair as PurePair }) }) as RealOssCaseFlowResult;
}

function flowFromParsed(parsed: ParsedPackage, sources: Pick<CaseFlowSources, 'staticPolicy' | 'generatorSources'>, stage: CaseFlowStage,
  reread: (() => CaseFlowSources['generatorSources']) | undefined, expectedKind: 'synthetic_fixture' | 'public_repository' | 'authored_harness'): WideResult {
  const intakeResult = intakeCasePackage({ manifest: parsed.manifest, files: parsed.files });
  if (!intakeResult.ok) return refuse('case_intake', intakeResult.errors);
  const intake = intakeResult.intake;
  // The bundled flow is for synthetic fixtures only; the public flow for public cases only.
  if (intake.source.kind !== expectedKind)
    return refuse('case_package', [{ code: expectedKind === 'synthetic_fixture' ? 'case_package_not_synthetic' : expectedKind === 'public_repository' ? 'case_package_not_public' : 'case_package_not_real_oss', at: '/manifest/source/kind' }]);
  const summary: { -readonly [K in keyof WideSummary]: WideSummary[K] } = {
    format: CASE_FLOW_FORMAT,
    stage,
    caseId: intake.caseId,
    synthetic: true,
    executable: false,
    executionStatus: 'NOT_RUN',
    verdict: 'NONE',
    intake: Object.freeze({
      caseDigest: intake.caseDigest,
      profile: intake.profile,
      source: Object.freeze({ kind: intake.source.kind, license: intake.source.license.spdx, licenseAssurance: intake.source.assurance.license, repositoryAssurance: intake.source.assurance.repository }),
      reproContractDigest: intake.reproContractDigest,
      changeSetDigest: intake.changeSetDigest,
      referenceAppSnapshotDigest: intake.referenceApp.snapshotDigest,
      dependencies: Object.freeze({
        before: `${intake.dependencies.before.name}@${intake.dependencies.before.version} ${intake.dependencies.before.targetArtifactDigest}`,
        after: `${intake.dependencies.after.name}@${intake.dependencies.after.version} ${intake.dependencies.after.targetArtifactDigest}`,
      }),
      references: Object.freeze({ R0: intake.references.R0.bundleDigest, R1: intake.references.R1.bundleDigest }),
      scenarios: Object.freeze(intake.scenarios.map((s) => Object.freeze({ scenarioId: s.scenarioId, inputDigest: s.inputDigest }))),
    }),
  };
  if (stage === 'intake') return Object.freeze({ ok: true as const, summary: Object.freeze(summary), intake });

  // 2. Pinned static policy (loadStaticPolicy checks the pinned SHA-256 itself; no expected value is passed).
  let policy: StaticPolicy;
  try {
    policy = loadStaticPolicy(sources.staticPolicy);
  } catch (error) {
    return refuse('static_policy', [{ code: generatorCode(error), at: '/staticPolicy' }]);
  }
  // 3. Engine code digest over the generator source (the generator's own sourceTreeDigest rule).
  const names = sources.generatorSources.map((f) => f.path);
  if (names.length === 0 || names.some((p) => !/^src\/[a-z0-9][a-z0-9-]*\.ts$/.test(p)) || new Set(names).size !== names.length || [...names].sort().join('\n') !== names.join('\n'))
    return refuse('engine_code_digest', [{ code: 'generator_source_listing_invalid', at: '/generatorSources' }]);
  const codeDigest = sourceTreeDigest(sources.generatorSources);

  // 4. The plan draft first (when planning): limits and runtime are refused before any Candidate is generated.
  const draft = stage === 'plan'
    ? planFourCellDraft({ runId: `cli-${intake.caseId}`.slice(0, 48), intake, runtimeProfile: parsed.runtimeProfile, limits: parsed.runnerLimits as never })
    : undefined;
  if (draft !== undefined && !draft.ok) return refuse('plan_draft', draft.errors);

  // 5. Phantom Engine: P0, P1 = P0 + ChangeSet; then re-verification (integrity, derivation, reproducibility).
  const engineInput = { intake, policy, codeDigest };
  const generated: { ok: true; value: AnyPair } | { ok: false; failures: readonly { code: string; location: string }[] } =
    expectedKind === 'authored_harness' ? generatePurePhantomPair(engineInput) : generatePhantomPair(engineInput);
  if (!generated.ok) return refuse('phantom_engine', generated.failures.map((f) => ({ code: f.code, at: f.location })));
  const pair = generated.value;
  const reverified = verifyPhantomPair(engineInput, pair);
  if (reverified.length > 0) return refuse('phantom_verification', reverified.map((f) => ({ code: f.code, at: f.location })));
  if (pair.P0.manifest.provenance.engine.codeDigest !== codeDigest || pair.P1.manifest.provenance.engine.codeDigest !== codeDigest)
    return refuse('engine_code_digest', [{ code: 'engine_code_digest_mismatch', at: '/engine/codeDigest' }]);
  if (reread !== undefined) {
    let again: string | undefined;
    try {
      again = sourceTreeDigest(reread());
    } catch {
      again = undefined;
    }
    if (again !== codeDigest) return refuse('engine_code_digest', [{ code: 'engine_code_changed', at: '/generatorSources' }]);
  }
  summary.engine = Object.freeze({
    engineId: pair.P0.manifest.provenance.engine.engineId,
    engineVersion: pair.P0.manifest.provenance.engine.engineVersion,
    codeDigest,
    staticPolicySha256: policy.sha256,
    relation: 'factoryExport' in pair.relation.interaction
      ? Object.freeze({
        caseShape: pair.relation.caseShape, driverModule: pair.relation.driverModule, driverExport: pair.relation.driverExport,
        factoryExport: pair.relation.interaction.factoryExport, feedMethod: pair.relation.interaction.feedMethod, totalMethod: pair.relation.interaction.totalMethod,
      })
      : Object.freeze({
        caseShape: pair.relation.caseShape, driverModule: pair.relation.driverModule, driverExport: pair.relation.driverExport,
        importForm: pair.relation.interaction.importForm, inputKey: pair.relation.interaction.inputKey, resultField: (pair.relation as PurePair['relation']).resultField,
      }),
    relationDigest: pair.relationDigest,
    P0: candidateSummary(pair.P0),
    P1: candidateSummary(pair.P1),
  });
  if (stage === 'generate' || draft === undefined) return Object.freeze({ ok: true as const, summary: Object.freeze(summary), intake, pair });

  // 6. Binding: the Runner re-checks P0 / P1 independently and binds them to the draft. Still NOT_RUN.
  const bound = bindCandidatesToPlan({ draft: draft.plan, draftDigest: draft.planDigest, intake, candidates: { P0: pair.P0, P1: pair.P1 } });
  if (!bound.ok) return refuse('plan_binding', bound.errors);
  const p = bound.plan;
  if (p.executable !== false || p.executionStatus !== 'NOT_RUN' || p.engine.codeDigest !== codeDigest || p.trials.some((t) => t.executionStatus !== 'NOT_RUN'))
    return refuse('plan_binding', [{ code: 'plan_invariant_violated', at: '/plan' }]);
  const dep = (d: { name: string; version: string }) => `${d.name}@${d.version}`;
  summary.plan = Object.freeze({
    planDigest: bound.planDigest,
    draftPlanDigest: p.draftPlanDigest,
    runId: p.runId,
    status: p.status,
    cells: Object.freeze([
      Object.freeze({ cell: 'R0', role: p.cells.R0.role, status: p.cells.R0.status, bundleDigest: p.cells.R0.bundleDigest, dependency: dep(p.cells.R0.dependency) }),
      Object.freeze({ cell: 'R1', role: p.cells.R1.role, status: p.cells.R1.status, bundleDigest: p.cells.R1.bundleDigest, dependency: dep(p.cells.R1.dependency) }),
      Object.freeze({ cell: 'P0', role: p.cells.P0.role, status: p.cells.P0.status, bundleDigest: p.cells.P0.bundleDigest, candidateDigest: p.cells.P0.candidateDigest, dependency: dep(p.cells.P0.dependency) }),
      Object.freeze({ cell: 'P1', role: p.cells.P1.role, status: p.cells.P1.status, bundleDigest: p.cells.P1.bundleDigest, candidateDigest: p.cells.P1.candidateDigest, dependency: dep(p.cells.P1.dependency) }),
    ]),
    totals: Object.freeze({ trials: p.totals.trials, vms: p.totals.vms, trialsByCell: Object.freeze({ ...p.totals.trialsByCell }) }),
    trials: Object.freeze(p.trials.map((t) => Object.freeze({ trialId: t.trialId, cell: t.cell, scenarioId: t.scenarioId, trialNumber: t.trialNumber, vmName: t.vmName, executionStatus: t.executionStatus }))),
  });
  return Object.freeze({ ok: true as const, summary: Object.freeze(summary), intake, pair, plan: p });
}

// WP-M1-L1: the runtime profile of a bundled case package (the same parse as the flow; nothing else is read or kept).
export function bundledRuntimeProfile(sources: CaseFlowSources): unknown {
  const parsed = parseCasePackage(sources.caseId, sources.casePackage);
  return 'code' in parsed ? undefined : parsed.runtimeProfile;
}

// The case flow over the fixed layout under a repository root, with the generator source re-read after generation.
export function runCaseFlowFrom(repositoryRoot: string, caseId: CasePackageId, stage: CaseFlowStage): CaseFlowResult {
  const sources = readCaseFlowSourcesFrom(repositoryRoot, caseId);
  const root = checkedRoot(repositoryRoot);
  return runCaseFlow(sources, stage, () => readSourceDirectory(generatorSourceDir(root)));
}

// The CLI entry: the bundled case package and the fixed repository files of this source tree; nothing comes from an
// argument but the case id, which must be a bundled one.
export function runBundledCaseFlow(caseId: CasePackageId, stage: CaseFlowStage): CaseFlowResult {
  return runCaseFlowFrom(sourceRepositoryRoot(), caseId, stage);
}
