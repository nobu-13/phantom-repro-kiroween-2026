// HD-0023 T2: the Phantom Engine. From a Case Intake (T1, runner-controller case-intake.ts, read here as plain data) to
// P0 and P1, deterministically and without executing anything:
//
//   case       every byte the engine uses is re-checked against the case digests: dependency sides against their
//              TargetArtifactManifest digests (ChangeSet sides and contract pin), the reference application against its
//              snapshot digest, scenario files against their input digests; contract and ChangeSet by Task A
//   runtime    profile node-local-process/v1; ES modules only (application and both dependency sides)
//   relation   relation.ts: how the application drives the target dependency, extracted from the text (names, labels,
//              line ranges only)
//   P0         the template generator (deterministic-generator.ts) builds the phantom from a GenerationSpec made of the
//              relation and the contract. The application's own logic is not carried over: the phantom is the minimal
//              driver of the real target dependency that reports the contract observables. No reference text reaches
//              the generator.
//   P1         P0 with the same ChangeSet applied: package.json pins the after version; every other file is
//              byte-identical. P1 is never generated on its own.
//   checks     each Candidate: integrity (files = manifest = Task A Candidate), the static reader (imports, constructs,
//              literals, package.json), reference independence (no reference application or dependency file, literal
//              or structural token run, no reference identity literal) and, for P1, the derivation from P0. A failure
//              returns no Candidate (fail-closed).
//
// Offline public case (HD-0024, OFFLINE_PUBLIC_CASE_CODE_ONLY): source kind public_repository (Case Package v2). Each
// dependency side carries its own declared provenance (repository URL and commit) and a content digest of its bytes;
// both digests are recomputed here from the bytes (reference.ts publicTargetArtifactManifest). The provenance stays
// DECLARED_NOT_VERIFIED_OFFLINE (any other claimed state is refused); the two sides must name one repository at two
// commits, neither being the reference application's source. A synthetic identity in a public case, or a public one
// in a synthetic case, is refused. Relation extraction is unchanged (dependency-feed-sequence/v1 only).
//
// Real OSS offline case (HD-0025, REAL_OSS_OFFLINE_CASE_CODE_ONLY): Case Package v3, source kind authored_harness, case
// shape dependency-pure-function/v1 (relation-pure-function.ts, pure-function-generator.ts). Only through
// generatePurePhantomPair; generatePhantomPair keeps the feed-sequence shape only. Each side's file classes and its
// entry (the limited exports rule) are re-checked here independently of the Runner. Attachments are never read as
// code: they are part of every digest and of the byte-identity check, and of the token checks whenever the static
// reader can read them; only an attachment it cannot read (prose) is limited to the byte-identity check. Thresholds
// and copy rules are unchanged.
//
// Pure: no file system, process, network, clock or model. The caller supplies the pinned static policy and the
// generator code digest (computed from the generator source, as for Stage 1). executionPermission is NOT_GRANTED.
import { computeArtifactDigest, validateCandidate, validateChangeSet, validateReproContract } from '../../verifier-core/src/index.ts';
import { canonicalDigest, canonicalJson, prettyCanonicalJson, sha256Hex } from './canonical-json.ts';
import type { ManifestFile } from './artifact.ts';
import { DETERMINISTIC_GENERATOR_ID, DETERMINISTIC_GENERATOR_VERSION, generateFeedSequence } from './deterministic-generator.ts';
import { GeneratorError, failure, guard, type Failure, type Outcome } from './errors.ts';
import { isSafeRelativePath } from './fixture-io.ts';
import {
  CASE_SHAPE_FEED_SEQUENCE,
  CASE_SHAPE_PURE_FUNCTION,
  PURE_FUNCTION_LIMITS,
  SUPPORTED_ENGAGEMENT_METHODS,
  SUPPORTED_EXTRACTORS,
  checkBinding,
  checkPureFunctionBinding,
  type ContractObservable,
  type GenerationSpec,
  type PureFunctionGenerationSpec,
} from './input.ts';
import { tokenize } from './lexer.ts';
import { PURE_FUNCTION_GENERATOR_ID, PURE_FUNCTION_GENERATOR_VERSION, generatePureFunction } from './pure-function-generator.ts';
import { extractPureFunctionRelation, pureFunctionRelationDigest, type ExtractedPureFunctionRelation } from './relation-pure-function.ts';
import {
  PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE,
  packageArtifactDigest,
  publicPackageContentDigest,
  publicTargetArtifactManifest,
  scenarioInputDigest,
  targetArtifactManifest,
} from './reference.ts';
import { extractRelation, relationDigest, type ExtractedRelation } from './relation.ts';
import { DIGEST, PACKAGE_NAME, PINNED_VERSION, decodeUtf8, isRecord, type JsonRecord } from './schema.ts';
import { analyseCandidateFiles } from './static-analysis.ts';
import { assessSimilarity } from './similarity.ts';
import { STATIC_POLICY_SHA256, isPinnedStaticPolicy, type StaticPolicy } from './static-policy.ts';

export const PHANTOM_ENGINE_ID = 'phantom-engine';
export const PHANTOM_ENGINE_VERSION = '1.0.0';
export const PHANTOM_MANIFEST_FORMAT = 'phantom-repro/phantom-engine-candidate/v1' as const;
export const PHANTOM_PAIR_FORMAT = 'phantom-repro/phantom-pair/v1' as const;
export const ENGINE_PROFILE = 'node-local-process/v1' as const;
// The reference application snapshot rule of the Runner (runner-controller candidate-runtime-bundle.ts
// referenceAppSnapshotDigest), recomputed here; a cross-package test checks both agree.
export const REFERENCE_APP_SNAPSHOT_FORMAT = 'phantom-repro/reference-app-snapshot/v1' as const;
export const PHANTOM_ENTRYPOINT = 'src/phantom-entry.mjs';
export const PHANTOM_PACKAGE_NAME = 'phantom-candidate';
export const ENGINE_LIMITS = Object.freeze({ maxAppFiles: 256, maxDependencyFiles: 256, maxScenarios: 16, maxFileBytes: 1024 * 1024 });

const CASE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
// The Runner's public repository identity rules (runner-controller candidate-dependency-tree.ts), restated.
const REPOSITORY_URL = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){1,8}$/;
const COMMIT_SHA = /^[0-9a-f]{40}$/;
const LIMITATIONS = Object.freeze([
  'Generated by the Phantom Engine from a case intake. Never executed by the engine or its tests; not REAL_OS verified, not measured evidence, not shareable.',
  'The relation is a static reading of the reference text (dependency-feed-sequence/v1). Runtime independence and behavioural equivalence are NOT_PROVEN until an authorized Runner executes R0 / R1 / P0 / P1 and the Verifier evaluates measured records.',
]);

// --- input (a structural view of runner-controller CaseIntake) --------------------------------------------------------

export interface EngineFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface EngineDependency {
  readonly name: string;
  readonly version: string;
  // A synthetic case side.
  readonly fixturePackageDigest?: string;
  // An offline public case side (HD-0024).
  readonly provenance?: { readonly kind: string; readonly repository: { readonly url: string; readonly commit: string }; readonly assurance: string };
  readonly packageContentDigest?: string;
  readonly targetArtifactDigest: string;
  readonly files: readonly EngineFile[];
  // Case Package v3 sides (HD-0025): the attachment paths among `files`, the declared licence and the resolved entry.
  readonly attachmentPaths?: readonly string[];
  readonly license?: { readonly spdx: string; readonly file: string };
  readonly entry?: string;
}

export interface PhantomEngineCase {
  readonly caseId: string;
  readonly caseDigest: string;
  readonly profile: string;
  // Case Package v3 only (HD-0025).
  readonly caseShape?: string;
  readonly source: { readonly kind: string; readonly referenceId: string; readonly repository?: { readonly url: string; readonly commit: string }; readonly assurance?: { readonly repository: string } };
  readonly reproContract: unknown;
  readonly changeSet: unknown;
  readonly dependencies: { readonly before: EngineDependency; readonly after: EngineDependency };
  readonly referenceApp: { readonly referenceId: string; readonly snapshotDigest: string; readonly entry: string; readonly files: readonly EngineFile[] };
  readonly scenarios: readonly { readonly scenarioId: string; readonly inputDigest: string; readonly sha256: string; readonly bytes: Uint8Array }[];
}

export interface PhantomEngineInput {
  readonly intake: PhantomEngineCase;
  readonly policy: StaticPolicy;
  // sourceTreeDigest of packages/candidate-generator/src/*.ts, computed by the caller from the source.
  readonly codeDigest: string;
}

// --- output ----------------------------------------------------------------------------------------------------------

export interface PhantomManifest {
  readonly manifestFormat: typeof PHANTOM_MANIFEST_FORMAT;
  readonly cell: 'P0' | 'P1';
  readonly candidateId: string;
  readonly entrypoint: string;
  readonly files: readonly ManifestFile[];
  readonly dependency: {
    readonly name: string;
    readonly version: string;
    readonly artifactDigest: string;
    readonly side: 'before' | 'after';
    readonly declaredIn: 'package.json';
    readonly vendored: false;
  };
  readonly builtinModules: readonly string[];
  readonly provenance: {
    readonly engine: { readonly engineId: string; readonly engineVersion: string; readonly codeDigest: string };
    readonly template: { readonly generatorId: string; readonly generatorVersion: string; readonly kind: 'deterministic_template' };
    readonly staticPolicySha256: string;
    readonly caseId: string;
    readonly caseDigest: string;
    readonly profile: typeof ENGINE_PROFILE;
    readonly reproContractDigest: string;
    readonly changeSetDigest: string;
    readonly referenceId: string;
    readonly referenceAppSnapshotDigest: string;
    readonly relationDigest: string;
    readonly specDigest: string;
    readonly referenceTextPassedToGenerator: false;
  };
  readonly derivation:
    | { readonly rule: 'generated_from_relation'; readonly relationDigest: string }
    | {
        readonly rule: 'apply_same_change_set_to_p0';
        readonly fromCell: 'P0';
        readonly fromManifestDigest: string;
        readonly fromCandidateDigest: string;
        readonly changeSetDigest: string;
        readonly changedFiles: readonly ['package.json'];
      };
  readonly candidateDigest: string;
  readonly limitations: readonly string[];
}

export interface PhantomCandidate {
  readonly cell: 'P0' | 'P1';
  readonly files: readonly EngineFile[];
  readonly manifest: PhantomManifest;
  readonly manifestDigest: string;
  readonly candidate: JsonRecord; // Task A Candidate
  readonly candidateDigest: string;
}

export interface PhantomPair<R = ExtractedRelation> {
  readonly format: typeof PHANTOM_PAIR_FORMAT;
  readonly caseId: string;
  readonly caseDigest: string;
  readonly executionPermission: 'NOT_GRANTED';
  readonly relation: R;
  readonly relationDigest: string;
  readonly specDigest: string;
  readonly P0: PhantomCandidate;
  readonly P1: PhantomCandidate;
}

// --- case reading ----------------------------------------------------------------------------------------------------

interface ReadCase {
  readonly caseId: string;
  readonly caseDigest: string;
  readonly referenceId: string;
  readonly contract: JsonRecord;
  readonly changeSet: JsonRecord;
  readonly before: EngineDependency & { readonly entry: string; readonly attachments: ReadonlySet<string> };
  readonly after: EngineDependency & { readonly entry: string; readonly attachments: ReadonlySet<string> };
  readonly caseShape: typeof CASE_SHAPE_FEED_SEQUENCE | typeof CASE_SHAPE_PURE_FUNCTION;
  readonly appFiles: readonly EngineFile[];
  readonly runEntry: string;
  readonly snapshotDigest: string;
  readonly scenarios: readonly { readonly scenarioId: string; readonly items: readonly unknown[] }[];
}

const bad = (at: string): never => { throw new GeneratorError('engine_input_invalid', at); };
const str = (v: unknown, at: string, pattern?: RegExp): string => (typeof v === 'string' && v.length > 0 && v.length <= 512 && (pattern === undefined || pattern.test(v)) ? v : bad(at));
const obj = (v: unknown, at: string): Readonly<Record<string, unknown>> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Readonly<Record<string, unknown>>) : bad(at));

function files(v: unknown, at: string, max: number): EngineFile[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > max) bad(at);
  const out: EngineFile[] = [];
  const seen = new Set<string>();
  (v as unknown[]).forEach((f, i) => {
    const r = obj(f, `${at}/${i}`);
    const p = str(r.path, `${at}/${i}/path`);
    if (!isSafeRelativePath(p) || seen.has(p) || p.split('/').includes('node_modules')) bad(`${at}/${i}/path`);
    if (!(r.bytes instanceof Uint8Array) || r.bytes.length > ENGINE_LIMITS.maxFileBytes) bad(`${at}/${i}/bytes`);
    seen.add(p);
    out.push(Object.freeze({ path: p, bytes: new Uint8Array(r.bytes as Uint8Array) }));
  });
  return out.sort((a, b) => compareUtf8(a.path, b.path));
}

function compareUtf8(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function packageJsonOf(list: readonly EngineFile[], at: string): JsonRecord {
  const f = list.find((x) => x.path === 'package.json');
  if (f === undefined) throw new GeneratorError('engine_runtime_unsupported', at);
  let v: unknown;
  try {
    v = JSON.parse(decodeUtf8(f.bytes, 'engine_runtime_unsupported', at));
  } catch (error) {
    if (error instanceof GeneratorError) throw error;
    throw new GeneratorError('engine_runtime_unsupported', at);
  }
  if (!isRecord(v) || v.type !== 'module') throw new GeneratorError('engine_runtime_unsupported', at);
  return v;
}

// The ES module entry of a dependency side: "exports" (a string, or { ".": string }), else "main", else index.js.
function dependencyEntry(pj: JsonRecord, list: readonly EngineFile[], at: string): string {
  const exp = pj.exports;
  const raw = typeof exp === 'string' ? exp : isRecord(exp) && typeof exp['.'] === 'string' ? (exp['.'] as string) : exp === undefined ? (typeof pj.main === 'string' ? pj.main : './index.js') : undefined;
  if (raw === undefined) throw new GeneratorError('engine_runtime_unsupported', at);
  const entry = raw.startsWith('./') ? raw.slice(2) : raw;
  if (!isSafeRelativePath(entry) || !/\.(m?js)$/.test(entry) || !list.some((f) => f.path === entry)) throw new GeneratorError('engine_runtime_unsupported', at);
  return entry;
}

// HD-0025: the v3 file classes and the limited exports rule, restated here independently of the Runner
// (runner-controller candidate-dependency-tree.ts isRuntimeFilePath / isAttachmentPath / resolvePackageEntry).
const V3_RUNTIME_FILE = /^(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.(?:js|mjs)$/;
const V3_ATTACHMENT = /^(?:(?:license|licence)(?:\.md|\.txt)?|readme(?:\.md|\.txt)?|[a-z0-9][a-z0-9.-]*\.d\.ts)$/i;
const isV3Runtime = (p: string) => p === 'package.json' || (V3_RUNTIME_FILE.test(p) && !p.toLowerCase().endsWith('.d.ts'));
const isV3Attachment = (p: string) => !p.includes('/') && V3_ATTACHMENT.test(p) && !/\.(?:js|mjs|cjs|json|node|wasm)$/i.test(p);
function v3Entry(pj: JsonRecord, runtime: ReadonlySet<string>, attachments: ReadonlySet<string>, at: string): string {
  const refuse = (): never => { throw new GeneratorError('dependency_exports_unsupported', at); };
  const target = (v: unknown): string => (typeof v === 'string' && v.startsWith('./') && isSafeRelativePath(v.slice(2)) ? v.slice(2) : refuse());
  const exp = pj.exports;
  let entry: string;
  if (typeof exp === 'string') entry = target(exp);
  else if (isRecord(exp) && Object.keys(exp).length === 1 && Object.hasOwn(exp, '.')) entry = typeof exp['.'] === 'string' ? target(exp['.']) : refuse();
  else if (isRecord(exp)) {
    const keys = Object.keys(exp);
    if (keys.length === 0 || keys.some((k) => !['types', 'import', 'default'].includes(k) || typeof exp[k] !== 'string')) refuse();
    const imp = Object.hasOwn(exp, 'import') ? target(exp.import) : undefined;
    const def = Object.hasOwn(exp, 'default') ? target(exp.default) : undefined;
    if (imp !== undefined && def !== undefined && imp !== def) refuse();
    entry = imp ?? def ?? refuse();
    if (Object.hasOwn(exp, 'types')) {
      const types = target(exp.types);
      if (!types.toLowerCase().endsWith('.d.ts') || !attachments.has(types)) refuse();
    }
  } else return refuse();
  if (!/\.(?:js|mjs)$/.test(entry) || !runtime.has(entry) || attachments.has(entry)) refuse();
  return entry;
}

interface Repository { readonly url: string; readonly commit: string }
const repositoryOf = (v: unknown, at: string): Repository => {
  const r = obj(v, at);
  if (Object.keys(r).sort().join(',') !== 'commit,url') bad(at);
  return Object.freeze({ url: str(r.url, `${at}/url`, REPOSITORY_URL), commit: str(r.commit, `${at}/commit`, COMMIT_SHA) });
};

function readDependency(v: unknown, side: 'before' | 'after', referenceId: string, publicCase: boolean, v3 = false): EngineDependency & { readonly entry: string; readonly repository?: Repository; readonly attachments: ReadonlySet<string> } {
  const at = `/dependencies/${side}`;
  const d = obj(v, at);
  const name = str(d.name, `${at}/name`, PACKAGE_NAME);
  const version = str(d.version, `${at}/version`, PINNED_VERSION);
  // The side's identity must be of the case's kind: no synthetic identity in a public case and the reverse.
  const hasPublic = Object.hasOwn(d, 'provenance') || Object.hasOwn(d, 'packageContentDigest');
  if (publicCase !== hasPublic || (publicCase && Object.hasOwn(d, 'fixturePackageDigest'))) throw new GeneratorError('dependency_source_identity_unsupported', at);
  if (publicCase) {
    const p = obj(d.provenance, `${at}/provenance`);
    if (p.kind !== 'public_repository') throw new GeneratorError('dependency_source_identity_unsupported', `${at}/provenance/kind`);
    if (p.assurance !== PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE) throw new GeneratorError('provenance_mismatch', `${at}/provenance/assurance`);
    const repository = repositoryOf(p.repository, `${at}/provenance/repository`);
    const declaredContent = str(d.packageContentDigest, `${at}/packageContentDigest`, DIGEST);
    const declaredTarget = str(d.targetArtifactDigest, `${at}/targetArtifactDigest`, DIGEST);
    const list = files(d.files, `${at}/files`, ENGINE_LIMITS.maxDependencyFiles);
    // Recompute both digests from the bytes: a changed byte is a different dependency, whatever the declared commit.
    const packageContentDigest = publicPackageContentDigest(name, version, list);
    const targetArtifactDigest = canonicalDigest(publicTargetArtifactManifest(referenceId, name, version, { repositoryUrl: repository.url, commit: repository.commit }, list));
    if (packageContentDigest !== declaredContent || targetArtifactDigest !== declaredTarget) throw new GeneratorError('case_dependency_digest_mismatch', at);
    const pj = packageJsonOf(list, `${at}/files`);
    if (pj.name !== name || pj.version !== version) throw new GeneratorError('case_dependency_digest_mismatch', at);
    if (!v3) {
      if (Object.hasOwn(d, 'attachmentPaths') || Object.hasOwn(d, 'entry')) throw new GeneratorError('dependency_source_identity_unsupported', at);
      return Object.freeze({ name, version, packageContentDigest, targetArtifactDigest, repository, files: Object.freeze(list), entry: dependencyEntry(pj, list, `${at}/files`), attachments: Object.freeze(new Set<string>()) });
    }
    // v3: every file is in exactly one class; the licence is an attachment; the entry is resolved by the limited rule
    // and must be the one the intake recorded.
    if (!Array.isArray(d.attachmentPaths) || !d.attachmentPaths.every((x) => typeof x === 'string')) bad(`${at}/attachmentPaths`);
    const attached = new Set(d.attachmentPaths as string[]);
    if (attached.size !== (d.attachmentPaths as string[]).length || [...attached].some((x) => !list.some((f) => f.path === x))) throw new GeneratorError('dependency_attachment_invalid', `${at}/attachmentPaths`);
    for (const f of list) if (attached.has(f.path) ? !isV3Attachment(f.path) : !isV3Runtime(f.path)) throw new GeneratorError('dependency_attachment_invalid', `${at}/files`);
    const lic = obj(d.license, `${at}/license`);
    if (typeof lic.file !== 'string' || !attached.has(lic.file) || !/^(?:license|licence)/i.test(lic.file)) throw new GeneratorError('dependency_attachment_invalid', `${at}/license`);
    const runtime = new Set(list.map((f) => f.path).filter((x) => !attached.has(x)));
    const entry = v3Entry(pj, runtime, attached, `${at}/files`);
    if (d.entry !== entry) throw new GeneratorError('dependency_exports_unsupported', `${at}/entry`);
    return Object.freeze({ name, version, packageContentDigest, targetArtifactDigest, repository, files: Object.freeze(list), entry, attachments: Object.freeze(attached) });
  }
  const declaredFixture = str(d.fixturePackageDigest, `${at}/fixturePackageDigest`, DIGEST);
  const declaredTarget = str(d.targetArtifactDigest, `${at}/targetArtifactDigest`, DIGEST);
  const list = files(d.files, `${at}/files`, ENGINE_LIMITS.maxDependencyFiles);
  // Recompute both digests from the bytes: a changed byte is a different dependency.
  const fixturePackageDigest = packageArtifactDigest(name, version, list.map((f) => ({ path: f.path, sha256: sha256Hex(f.bytes) })));
  const targetArtifactDigest = canonicalDigest(targetArtifactManifest(referenceId, name, version, fixturePackageDigest, list));
  if (fixturePackageDigest !== declaredFixture || targetArtifactDigest !== declaredTarget) throw new GeneratorError('case_dependency_digest_mismatch', at);
  const pj = packageJsonOf(list, `${at}/files`);
  if (pj.name !== name || pj.version !== version) throw new GeneratorError('case_dependency_digest_mismatch', at);
  return Object.freeze({ name, version, fixturePackageDigest, targetArtifactDigest, files: Object.freeze(list), entry: dependencyEntry(pj, list, `${at}/files`), attachments: Object.freeze(new Set<string>()) });
}

function readCase(input: PhantomEngineCase): ReadCase {
  const c = obj(input, '/intake');
  const caseId = str(c.caseId, '/caseId', CASE_ID);
  const caseDigest = str(c.caseDigest, '/caseDigest', DIGEST);
  if (c.profile !== ENGINE_PROFILE) throw new GeneratorError('engine_profile_unsupported', '/profile');
  const source = obj(c.source, '/source');
  const referenceId = str(source.referenceId, '/source/referenceId', CASE_ID);
  if (source.kind !== 'synthetic_fixture' && source.kind !== 'public_repository' && source.kind !== 'authored_harness') throw new GeneratorError('dependency_source_identity_unsupported', '/source/kind');
  // HD-0025: an authored harness (Case Package v3) drives public dependency sides and declares the pure-function shape;
  // only that shape, and that shape only with an authored harness.
  const harnessCase = source.kind === 'authored_harness';
  const caseShape = Object.hasOwn(c, 'caseShape') ? c.caseShape : CASE_SHAPE_FEED_SEQUENCE;
  if (harnessCase !== (caseShape === CASE_SHAPE_PURE_FUNCTION) || (caseShape !== CASE_SHAPE_FEED_SEQUENCE && caseShape !== CASE_SHAPE_PURE_FUNCTION))
    throw new GeneratorError('unsupported_case_shape', '/caseShape');
  const publicCase = source.kind === 'public_repository' || harnessCase;
  if (source.kind !== 'public_repository' && Object.hasOwn(source, 'repository')) throw new GeneratorError('dependency_source_identity_unsupported', '/source/repository');
  if (harnessCase) {
    const a = obj(source.authorship, '/source/authorship');
    if (a.kind !== 'authored_harness' || (a.authoredBy !== 'human' && a.authoredBy !== 'agent')) bad('/source/authorship');
  }
  // Task A artifacts, then the Runner-supported observation methods.
  if (!validateReproContract(c.reproContract).ok) throw new GeneratorError('contract_invalid', '/reproContract');
  if (!validateChangeSet(c.changeSet).ok) throw new GeneratorError('change_set_invalid', '/changeSet');
  const contract = c.reproContract as JsonRecord;
  const changeSet = c.changeSet as JsonRecord;
  (contract.observables as readonly JsonRecord[]).forEach((o, i) => {
    if (!(SUPPORTED_EXTRACTORS as readonly unknown[]).includes(o.extractorId)) throw new GeneratorError('unsupported_extractor', `/reproContract/observables/${i}/extractorId`);
  });
  (contract.engagementObservations as readonly JsonRecord[]).forEach((e, i) => {
    if (!(SUPPORTED_ENGAGEMENT_METHODS as readonly unknown[]).includes(e.methodId)) throw new GeneratorError('unsupported_engagement_method', `/reproContract/engagementObservations/${i}/methodId`);
  });
  const deps = obj(c.dependencies, '/dependencies');
  const before = readDependency(deps.before, 'before', referenceId, publicCase, harnessCase);
  const after = readDependency(deps.after, 'after', referenceId, publicCase, harnessCase);
  if (before.name !== after.name || before.version === after.version) throw new GeneratorError('case_contract_mismatch', '/dependencies');
  if (harnessCase) {
    // One package: one repository at two commits. The harness has no repository, so it cannot be mistaken for one.
    const b = before.repository!;
    const a = after.repository!;
    if (b.url !== a.url || b.commit === a.commit) throw new GeneratorError('provenance_mismatch', '/dependencies');
  } else if (publicCase) {
    // The reference application's own declared repository, never verified offline (read after both sides, so a
    // synthetic side in a public case is reported as an identity mix first).
    const appRepository = repositoryOf(source.repository, '/source/repository');
    if (obj(source.assurance, '/source/assurance').repository !== PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE) throw new GeneratorError('provenance_mismatch', '/source/assurance/repository');
    // One package: one repository at two commits; neither side is the reference application's source.
    const b = before.repository!;
    const a = after.repository!;
    if (b.url !== a.url || b.commit === a.commit) throw new GeneratorError('provenance_mismatch', '/dependencies');
    for (const [side, r] of [['before', b], ['after', a]] as const)
      if (r.url === appRepository.url && r.commit === appRepository.commit) throw new GeneratorError('provenance_mismatch', `/dependencies/${side}/provenance/repository`);
  }
  // ChangeSet and contract pin: exactly these two sides.
  const target = changeSet.targetDependency as JsonRecord;
  if (target.name !== before.name || changeSet.beforeVersion !== before.version || changeSet.afterVersion !== after.version)
    throw new GeneratorError('case_contract_mismatch', '/changeSet');
  if (changeSet.beforeArtifactDigest !== before.targetArtifactDigest || changeSet.afterArtifactDigest !== after.targetArtifactDigest)
    throw new GeneratorError('case_dependency_digest_mismatch', '/changeSet');
  const scope = changeSet.applicationScope as readonly unknown[];
  if (Object.hasOwn(changeSet, 'patchDigest') || scope.length !== 1 || scope[0] !== `node_modules/${before.name}`) throw new GeneratorError('engine_change_set_unsupported', '/changeSet');
  const pins = contract.targetDependencies as readonly JsonRecord[];
  if (pins.length !== 1 || pins[0]!.name !== before.name || pins[0]!.version !== before.version || pins[0]!.artifactDigest !== before.targetArtifactDigest)
    throw new GeneratorError('case_contract_mismatch', '/reproContract/targetDependencies');
  // Reference application: the files of the declared snapshot.
  const app = obj(c.referenceApp, '/referenceApp');
  if (app.referenceId !== referenceId) bad('/referenceApp/referenceId');
  const appFiles = files(app.files, '/referenceApp/files', ENGINE_LIMITS.maxAppFiles);
  const runEntry = str(app.entry, '/referenceApp/entry');
  if (!appFiles.some((f) => f.path === runEntry)) bad('/referenceApp/entry');
  const snapshotDigest = str(app.snapshotDigest, '/referenceApp/snapshotDigest', DIGEST);
  if (referenceAppSnapshot(referenceId, appFiles) !== snapshotDigest) throw new GeneratorError('case_reference_snapshot_mismatch', '/referenceApp');
  const appPj = packageJsonOf(appFiles, '/referenceApp/files');
  if (!isRecord(appPj.dependencies) || appPj.dependencies[before.name] !== before.version) throw new GeneratorError('case_contract_mismatch', '/referenceApp/files');
  // Scenarios: canonical bytes, bound to their input digests, in contract order.
  if (!Array.isArray(c.scenarios) || c.scenarios.length === 0 || c.scenarios.length > ENGINE_LIMITS.maxScenarios) bad('/scenarios');
  const contractIds = (contract.scenarios as readonly JsonRecord[]).map((s) => String(s.scenarioId));
  const scenarios = (c.scenarios as unknown[]).map((s, i) => {
    const at = `/scenarios/${i}`;
    const r = obj(s, at);
    const scenarioId = str(r.scenarioId, `${at}/scenarioId`);
    if (!(r.bytes instanceof Uint8Array)) bad(`${at}/bytes`);
    const bytes = r.bytes as Uint8Array;
    let items: unknown;
    try {
      items = JSON.parse(decodeUtf8(bytes, 'case_scenario_mismatch', at));
    } catch (error) {
      if (error instanceof GeneratorError) throw error;
      throw new GeneratorError('case_scenario_mismatch', at);
    }
    let canonical: string | undefined;
    try { canonical = `${canonicalJson(items)}\n`; } catch { canonical = undefined; }
    if (!Array.isArray(items) || items.length > 256 || !items.every((x) => isRecord(x)) || canonical === undefined || Buffer.compare(Buffer.from(canonical, 'utf8'), Buffer.from(bytes)) !== 0 ||
      sha256Hex(bytes) !== r.sha256 || scenarioInputDigest(items) !== r.inputDigest) throw new GeneratorError('case_scenario_mismatch', at);
    return Object.freeze({ scenarioId, items: Object.freeze(items as unknown[]) });
  });
  if (JSON.stringify(scenarios.map((s) => s.scenarioId)) !== JSON.stringify(contractIds)) throw new GeneratorError('case_scenario_mismatch', '/scenarios');
  return Object.freeze({ caseId, caseDigest, referenceId, contract, changeSet, before, after, caseShape: caseShape as ReadCase['caseShape'], appFiles: Object.freeze(appFiles), runEntry, snapshotDigest, scenarios: Object.freeze(scenarios) });
}

export function referenceAppSnapshot(referenceId: string, list: readonly EngineFile[]): string {
  const entries = list.map((f) => ({ path: f.path, type: 'file', sha256: sha256Hex(f.bytes), size: f.bytes.length, executable: false })).sort((a, b) => compareUtf8(a.path, b.path));
  return canonicalDigest({ formatVersion: REFERENCE_APP_SNAPSHOT_FORMAT, referenceId, entries });
}

// --- generation ------------------------------------------------------------------------------------------------------

function sealCandidate(draft: Record<string, unknown>): JsonRecord {
  const sealed: Record<string, unknown> = { ...draft, digest: `sha256:${'0'.repeat(64)}` };
  const digest = computeArtifactDigest(sealed);
  if (!digest.ok) throw new GeneratorError('candidate_contract_invalid', '/candidate');
  sealed.digest = digest.value;
  if (!validateCandidate(sealed).ok) throw new GeneratorError('candidate_contract_invalid', '/candidate');
  return Object.freeze(sealed);
}

interface Built {
  readonly files: readonly { path: string; bytes: Uint8Array; trace: ManifestFile['trace'] }[];
}

const enc = new TextEncoder();

function assemble(cell: 'P0' | 'P1', rc: ReadCase, built: Built, base: Omit<PhantomManifest, 'cell' | 'candidateId' | 'files' | 'dependency' | 'derivation' | 'candidateDigest'>,
  derivation: PhantomManifest['derivation'], transformationRecord: readonly string[]): PhantomCandidate {
  const side = cell === 'P0' ? rc.before : rc.after;
  const candidateId = `phantom-${rc.caseId}-${cell.toLowerCase()}`;
  const list = [...built.files].sort((a, b) => compareUtf8(a.path, b.path));
  const manifestFiles: ManifestFile[] = list.map((f) => Object.freeze({ path: f.path, sha256: sha256Hex(f.bytes), bytes: f.bytes.length, mode: '0644' as const, origin: 'generated' as const, trace: f.trace }));
  const candidate = sealCandidate({
    artifactType: 'Candidate',
    schemaVersion: '1',
    candidateId,
    files: manifestFiles.map((f) => ({ path: f.path, digest: `sha256:${f.sha256}` })),
    transformationRecord: [...transformationRecord],
    remainingConstraints: [
      'Not executed. Runtime independence and behavioural equivalence are NOT_PROVEN until an authorized Runner executes the four cells in isolation and the Verifier evaluates measured records.',
      `The target dependency ${side.name} ${side.version} is not vendored; the Runner places the pinned artifact (TargetArtifactManifest digest) read-only.`,
    ],
    candidateOrigin: 'generated',
    generatorId: PHANTOM_ENGINE_ID,
    sourceInputSnapshotDigest: rc.snapshotDigest,
  });
  const manifest: PhantomManifest = Object.freeze({
    ...base,
    cell,
    candidateId,
    files: Object.freeze(manifestFiles),
    dependency: Object.freeze({ name: side.name, version: side.version, artifactDigest: side.targetArtifactDigest, side: cell === 'P0' ? 'before' as const : 'after' as const, declaredIn: 'package.json' as const, vendored: false as const }),
    derivation: Object.freeze(derivation),
    candidateDigest: String(candidate.digest),
  });
  return Object.freeze({
    cell,
    files: Object.freeze(list.map((f) => Object.freeze({ path: f.path, bytes: f.bytes }))),
    manifest,
    manifestDigest: canonicalDigest(manifest),
    candidate,
    candidateDigest: String(candidate.digest),
  });
}

// P1 = P0 + ChangeSet: the one change is the target dependency version in package.json. Pure function of P0 and the
// ChangeSet; it never calls the generator.
export function applyChangeSetToP0(p0: PhantomCandidate, changeSet: { readonly name: string; readonly beforeVersion: string; readonly afterVersion: string }): Uint8Array[] {
  const pj = p0.files.find((f) => f.path === 'package.json');
  if (pj === undefined) throw new GeneratorError('p1_derivation_invalid', 'package.json');
  const json = JSON.parse(decodeUtf8(pj.bytes, 'p1_derivation_invalid', 'package.json')) as Record<string, unknown>;
  const deps = json.dependencies;
  if (!isRecord(deps) || Object.keys(deps).length !== 1 || deps[changeSet.name] !== changeSet.beforeVersion) throw new GeneratorError('p1_derivation_invalid', 'package.json');
  json.dependencies = { [changeSet.name]: changeSet.afterVersion };
  return p0.files.map((f) => (f.path === 'package.json' ? enc.encode(prettyCanonicalJson(json)) : f.bytes));
}

function deriveP1(rc: ReadCase, p0: PhantomCandidate, base: Parameters<typeof assemble>[3]): PhantomCandidate {
  const bytes = applyChangeSetToP0(p0, { name: rc.before.name, beforeVersion: rc.before.version, afterVersion: rc.after.version });
  const changeSetDigest = String(rc.changeSet.digest);
  const files = p0.files.map((f, i) => {
    const trace = p0.manifest.files.find((m) => m.path === f.path)!.trace;
    return { path: f.path, bytes: bytes[i]!, trace: f.path === 'package.json'
      ? Object.freeze({ ruleId: 'apply-change-set/v1', specItems: ['changeSet.targetDependency', 'changeSet.afterVersion'], contractRefs: [`dependency:${rc.before.name}`, `changeSet:${changeSetDigest}`] })
      : trace };
  });
  return assemble('P1', rc, { files }, base, {
    rule: 'apply_same_change_set_to_p0', fromCell: 'P0', fromManifestDigest: p0.manifestDigest, fromCandidateDigest: p0.candidateDigest, changeSetDigest, changedFiles: ['package.json'],
  }, [
    ...(p0.candidate.transformationRecord as readonly string[]),
    `P1 derived from P0 ${p0.candidateDigest} by applying ChangeSet ${changeSetDigest}: package.json dependency ${rc.before.name} ${rc.before.version} -> ${rc.after.version}; every other file byte-identical to P0.`,
  ]);
}

function generatePair(input: PhantomEngineInput): PhantomPair {
  if (!isPinnedStaticPolicy(input.policy) || input.policy.sha256 !== STATIC_POLICY_SHA256) throw new GeneratorError('engine_policy_not_loaded', '/policy');
  if (typeof input.codeDigest !== 'string' || !DIGEST.test(input.codeDigest)) throw new GeneratorError('engine_code_digest_invalid', '/codeDigest');
  const policy = input.policy;
  const rc = readCase(input.intake);
  if (rc.caseShape !== CASE_SHAPE_FEED_SEQUENCE) throw new GeneratorError('unsupported_case_shape', '/caseShape');
  // Runtime form and the relation.
  const relation = extractRelation({
    appFiles: rc.appFiles, runEntry: rc.runEntry, dependencyName: rc.before.name,
    dependencySides: [{ side: 'before', entry: rc.before.entry, files: rc.before.files }, { side: 'after', entry: rc.after.entry, files: rc.after.files }],
    observableIds: (rc.contract.observables as readonly JsonRecord[]).map((o) => String(o.observableId)),
    policy,
  });
  const observables = rc.contract.observables as readonly ContractObservable[];
  relation.observables.forEach((b, i) => {
    try {
      checkBinding(b, observables[i]!, `/relation/observables/${i}`);
    } catch (error) {
      if (error instanceof GeneratorError) throw new GeneratorError('relation_observable_unmapped', `/relation/observables/${i}`);
      throw error;
    }
  });
  const rDigest = relationDigest(relation);
  // The generation spec: relation names, contract identity and scenario items only. No reference text.
  const spec: GenerationSpec = Object.freeze({
    specFormat: 'phantom-repro/generation-spec/v1',
    requestId: `engine-${rc.caseId}`,
    caseShape: CASE_SHAPE_FEED_SEQUENCE,
    candidate: Object.freeze({ candidateId: `phantom-${rc.caseId}-p0`, packageName: PHANTOM_PACKAGE_NAME, entrypoint: PHANTOM_ENTRYPOINT }),
    contract: Object.freeze({ contractId: String(rc.contract.contractId), contractVersion: String(rc.contract.contractVersion), scenarioIds: Object.freeze(rc.scenarios.map((s) => s.scenarioId)) }),
    dependency: Object.freeze({ name: rc.before.name, version: rc.before.version, artifactDigest: rc.before.targetArtifactDigest, afterVersion: rc.after.version, afterArtifactDigest: rc.after.targetArtifactDigest }),
    interaction: relation.interaction,
    observables: relation.observables,
    scenarioInputs: rc.scenarios,
  });
  const specDigest = canonicalDigest(spec);
  const sourceSet = generateFeedSequence(spec);
  const base = {
    manifestFormat: PHANTOM_MANIFEST_FORMAT,
    entrypoint: sourceSet.entrypoint,
    builtinModules: Object.freeze([...policy.imports.allowedBuiltinModules].sort()),
    provenance: Object.freeze({
      engine: Object.freeze({ engineId: PHANTOM_ENGINE_ID, engineVersion: PHANTOM_ENGINE_VERSION, codeDigest: input.codeDigest }),
      template: Object.freeze({ generatorId: DETERMINISTIC_GENERATOR_ID, generatorVersion: DETERMINISTIC_GENERATOR_VERSION, kind: 'deterministic_template' as const }),
      staticPolicySha256: policy.sha256,
      caseId: rc.caseId,
      caseDigest: rc.caseDigest,
      profile: ENGINE_PROFILE,
      reproContractDigest: String(rc.contract.digest),
      changeSetDigest: String(rc.changeSet.digest),
      referenceId: rc.referenceId,
      referenceAppSnapshotDigest: rc.snapshotDigest,
      relationDigest: rDigest,
      specDigest,
      referenceTextPassedToGenerator: false as const,
    }),
    limitations: LIMITATIONS,
  };
  const p0 = assemble('P0', rc, { files: sourceSet.files.map((f) => ({ path: f.path, bytes: enc.encode(f.text), trace: Object.freeze({ ruleId: f.trace.ruleId, specItems: [...f.trace.specItems], contractRefs: [...f.trace.contractRefs] }) })) },
    base, { rule: 'generated_from_relation', relationDigest: rDigest }, [
      `Generated by ${PHANTOM_ENGINE_ID} ${PHANTOM_ENGINE_VERSION} from case ${rc.caseId} (${rc.caseDigest}): relation ${RELATION_SHAPE} extracted statically from the reference application, then the ${DETERMINISTIC_GENERATOR_ID} ${DETERMINISTIC_GENERATOR_VERSION} templates.`,
      'The reference application logic is not carried over: the phantom drives the real target dependency with the scenario items and reports the contract observables. No reference source text was passed to the generator.',
    ]);
  const p1 = deriveP1(rc, p0, base);
  const failures = [...checkCandidate(p0, rc, policy), ...checkCandidate(p1, rc, policy), ...checkDerivation(p0, p1, rc)];
  if (failures.length > 0) throw new EngineFailures(failures);
  return Object.freeze({
    format: PHANTOM_PAIR_FORMAT, caseId: rc.caseId, caseDigest: rc.caseDigest, executionPermission: 'NOT_GRANTED' as const,
    relation, relationDigest: rDigest, specDigest, P0: p0, P1: p1,
  });
}

const RELATION_SHAPE = CASE_SHAPE_FEED_SEQUENCE;

// HD-0025: dependency-pure-function/v1. Same steps and checks as the feed shape: relation, spec (names and scenario
// items only, no reference text), P0 from the pure-function template, P1 = P0 + the same ChangeSet, then integrity,
// static reader, reference independence and derivation checks. All or nothing.
function generatePurePair(input: PhantomEngineInput): PhantomPair<ExtractedPureFunctionRelation> {
  if (!isPinnedStaticPolicy(input.policy) || input.policy.sha256 !== STATIC_POLICY_SHA256) throw new GeneratorError('engine_policy_not_loaded', '/policy');
  if (typeof input.codeDigest !== 'string' || !DIGEST.test(input.codeDigest)) throw new GeneratorError('engine_code_digest_invalid', '/codeDigest');
  const policy = input.policy;
  const rc = readCase(input.intake);
  if (rc.caseShape !== CASE_SHAPE_PURE_FUNCTION) throw new GeneratorError('unsupported_case_shape', '/caseShape');
  // One scenario item {"input": <well-formed string of at most 4096 code units>} per scenario.
  rc.scenarios.forEach((sc, i) => {
    const only = sc.items[0];
    const value = isRecord(only) ? only[PURE_FUNCTION_LIMITS.inputKey] : undefined;
    if (sc.items.length !== 1 || !isRecord(only) || Object.keys(only).length !== 1 || typeof value !== 'string' || value.length > PURE_FUNCTION_LIMITS.maxInputLength || !value.isWellFormed())
      throw new GeneratorError('pure_function_scenario_unsupported', `/scenarios/${i}`);
  });
  const relation = extractPureFunctionRelation({
    appFiles: rc.appFiles, runEntry: rc.runEntry, dependencyName: rc.before.name,
    dependencySides: [{ side: 'before', entry: rc.before.entry, files: rc.before.files }, { side: 'after', entry: rc.after.entry, files: rc.after.files }],
    observableIds: (rc.contract.observables as readonly JsonRecord[]).map((o) => String(o.observableId)),
    policy,
  });
  const observables = rc.contract.observables as readonly ContractObservable[];
  relation.observables.forEach((b, i) => {
    try {
      checkPureFunctionBinding(b, observables[i]!, `/relation/observables/${i}`);
    } catch (error) {
      if (error instanceof GeneratorError) throw new GeneratorError('relation_observable_unmapped', `/relation/observables/${i}`);
      throw error;
    }
  });
  const rDigest = pureFunctionRelationDigest(relation);
  const spec: PureFunctionGenerationSpec = Object.freeze({
    specFormat: 'phantom-repro/generation-spec/pure-function/v1',
    requestId: `engine-${rc.caseId}`,
    caseShape: CASE_SHAPE_PURE_FUNCTION,
    candidate: Object.freeze({ candidateId: `phantom-${rc.caseId}-p0`, packageName: PHANTOM_PACKAGE_NAME, entrypoint: PHANTOM_ENTRYPOINT }),
    contract: Object.freeze({ contractId: String(rc.contract.contractId), contractVersion: String(rc.contract.contractVersion), scenarioIds: Object.freeze(rc.scenarios.map((s) => s.scenarioId)) }),
    dependency: Object.freeze({ name: rc.before.name, version: rc.before.version, artifactDigest: rc.before.targetArtifactDigest, afterVersion: rc.after.version, afterArtifactDigest: rc.after.targetArtifactDigest }),
    interaction: relation.interaction,
    observables: relation.observables,
    scenarioInputs: rc.scenarios,
  });
  const specDigest = canonicalDigest(spec);
  const sourceSet = generatePureFunction(spec);
  const base = {
    manifestFormat: PHANTOM_MANIFEST_FORMAT,
    entrypoint: sourceSet.entrypoint,
    builtinModules: Object.freeze([...policy.imports.allowedBuiltinModules].sort()),
    provenance: Object.freeze({
      engine: Object.freeze({ engineId: PHANTOM_ENGINE_ID, engineVersion: PHANTOM_ENGINE_VERSION, codeDigest: input.codeDigest }),
      template: Object.freeze({ generatorId: PURE_FUNCTION_GENERATOR_ID, generatorVersion: PURE_FUNCTION_GENERATOR_VERSION, kind: 'deterministic_template' as const }),
      staticPolicySha256: policy.sha256,
      caseId: rc.caseId,
      caseDigest: rc.caseDigest,
      profile: ENGINE_PROFILE,
      reproContractDigest: String(rc.contract.digest),
      changeSetDigest: String(rc.changeSet.digest),
      referenceId: rc.referenceId,
      referenceAppSnapshotDigest: rc.snapshotDigest,
      relationDigest: rDigest,
      specDigest,
      referenceTextPassedToGenerator: false as const,
    }),
    limitations: LIMITATIONS_PURE_FUNCTION,
  };
  const p0 = assemble('P0', rc, { files: sourceSet.files.map((f) => ({ path: f.path, bytes: enc.encode(f.text), trace: Object.freeze({ ruleId: f.trace.ruleId, specItems: [...f.trace.specItems], contractRefs: [...f.trace.contractRefs] }) })) },
    base, { rule: 'generated_from_relation', relationDigest: rDigest }, [
      `Generated by ${PHANTOM_ENGINE_ID} ${PHANTOM_ENGINE_VERSION} from case ${rc.caseId} (${rc.caseDigest}): relation ${CASE_SHAPE_PURE_FUNCTION} extracted statically from the authored harness, then the ${PURE_FUNCTION_GENERATOR_ID} ${PURE_FUNCTION_GENERATOR_VERSION} templates.`,
      'The harness logic is not carried over: the phantom calls the real target dependency with the scenario input and reports the contract observable. No reference source text was passed to the generator.',
    ]);
  const p1 = deriveP1(rc, p0, base);
  const failures = [...checkCandidate(p0, rc, policy), ...checkCandidate(p1, rc, policy), ...checkDerivation(p0, p1, rc)];
  if (failures.length > 0) throw new EngineFailures(failures);
  return Object.freeze({
    format: PHANTOM_PAIR_FORMAT, caseId: rc.caseId, caseDigest: rc.caseDigest, executionPermission: 'NOT_GRANTED' as const,
    relation, relationDigest: rDigest, specDigest, P0: p0, P1: p1,
  });
}

const LIMITATIONS_PURE_FUNCTION = Object.freeze([
  'Generated by the Phantom Engine from a real OSS offline case intake (authored harness, public dependency bytes with declared, not verified, provenance). Never executed by the engine or its tests; not REAL_OS verified, not measured evidence, not shareable.',
  'The relation is a static reading of the harness text (dependency-pure-function/v1). Runtime independence and behavioural equivalence are NOT_PROVEN until an authorized Runner executes R0 / R1 / P0 / P1 and the Verifier evaluates measured records.',
]);

class EngineFailures extends Error {
  readonly failures: readonly Failure[];
  constructor(failures: readonly Failure[]) {
    super('engine_candidate_invalid');
    this.failures = failures;
  }
}

// --- checks ----------------------------------------------------------------------------------------------------------

// Integrity: files = manifest = Task A Candidate; recorded digests = recomputed digests.
export function verifyPhantomCandidate(c: PhantomCandidate): Failure[] {
  const out: Failure[] = [];
  const at = `/${c.cell}`;
  const m = c.manifest;
  if (m.cell !== c.cell) out.push(failure('manifest_invalid', `${at}/cell`));
  if (JSON.stringify(c.files.map((f) => f.path)) !== JSON.stringify(m.files.map((f) => f.path))) out.push(failure('file_set_mismatch', at));
  for (const entry of m.files) {
    const f = c.files.find((x) => x.path === entry.path);
    if (f !== undefined && (sha256Hex(f.bytes) !== entry.sha256 || f.bytes.length !== entry.bytes)) out.push(failure('digest_mismatch', `${at}/${entry.path}`));
  }
  if (!m.files.some((f) => f.path === m.entrypoint)) out.push(failure('manifest_invalid', `${at}/entrypoint`));
  if (!validateCandidate(c.candidate).ok) out.push(failure('candidate_contract_invalid', `${at}/candidate`));
  else {
    const listed = (c.candidate.files as readonly { path: string; digest: string }[]).map((f) => `${f.path} ${f.digest}`).sort();
    if (JSON.stringify(listed) !== JSON.stringify(m.files.map((f) => `${f.path} sha256:${f.sha256}`).sort())) out.push(failure('candidate_contract_invalid', `${at}/candidate/files`));
    if (c.candidate.candidateId !== m.candidateId || c.candidate.generatorId !== PHANTOM_ENGINE_ID || c.candidate.candidateOrigin !== 'generated' ||
      c.candidate.sourceInputSnapshotDigest !== m.provenance.referenceAppSnapshotDigest) out.push(failure('candidate_contract_invalid', `${at}/candidate`));
  }
  if (c.candidate.digest !== c.candidateDigest || m.candidateDigest !== c.candidateDigest) out.push(failure('manifest_mismatch', `${at}/candidateDigest`));
  let digest: string | undefined;
  try { digest = canonicalDigest(m); } catch { digest = undefined; }
  if (digest !== c.manifestDigest) out.push(failure('manifest_mismatch', `${at}/manifestDigest`));
  return out;
}

// Integrity, the static reader and reference independence of one Candidate.
function checkCandidate(c: PhantomCandidate, rc: ReadCase, policy: StaticPolicy): Failure[] {
  const out = verifyPhantomCandidate(c);
  const declared = new Map([[c.manifest.dependency.name, c.manifest.dependency.version]]);
  out.push(...analyseCandidateFiles(c.files, policy, declared).failures);
  // Reference independence against everything the engine read: the application and both dependency sides.
  const all = [
    ...rc.appFiles.map((f) => ({ path: `application/${f.path}`, bytes: f.bytes, attachment: false })),
    ...rc.before.files.map((f) => ({ path: `dependencies/before/${f.path}`, bytes: f.bytes, attachment: rc.before.attachments.has(f.path) })),
    ...rc.after.files.map((f) => ({ path: `dependencies/after/${f.path}`, bytes: f.bytes, attachment: rc.after.attachments.has(f.path) })),
  ];
  // HD-0025: an attachment the static reader cannot read (prose) is held to the byte-identity check only; every other
  // reference file, attachment or not, takes the unchanged token checks. Without attachments (v1 / v2) nothing changes.
  const readable = (b: Uint8Array, p: string): boolean => {
    try {
      tokenize(new TextDecoder('utf-8', { fatal: true }).decode(b), p);
      return true;
    } catch (error) {
      if (error instanceof GeneratorError || error instanceof TypeError) return false;
      throw error;
    }
  };
  const byteOnly = all.filter((f) => f.attachment && !readable(f.bytes, f.path));
  const reference = all.filter((f) => !byteOnly.includes(f)).map((f) => ({ path: f.path, bytes: f.bytes }));
  try {
    out.push(...assessSimilarity(c.files, new Set(c.files.map((f) => f.path)), reference, policy).failures);
  } catch (error) {
    if (!(error instanceof GeneratorError)) throw error;
    out.push(error.failure);
  }
  for (const f of c.files) if (byteOnly.some((r) => sha256Hex(r.bytes) === sha256Hex(f.bytes))) out.push(failure('reference_file_copy', f.path));
  // No reference identity in a Candidate string literal or JSON value (the application package name and its files).
  const appName = (() => { try { return String(JSON.parse(decodeUtf8(rc.appFiles.find((f) => f.path === 'package.json')!.bytes, 'reference_invalid', '/referenceApp')).name); } catch { return ''; } })();
  const identities = [rc.referenceId, appName, ...rc.appFiles.map((f) => f.path).filter((p) => p !== 'package.json')].filter((x) => x.length >= 4);
  for (const f of c.files) {
    const text = new TextDecoder().decode(f.bytes);
    const literals = [...text.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g)].map((m) => m[1] ?? m[2] ?? '');
    if (literals.some((l) => identities.some((id) => l.includes(id)))) out.push(failure('reference_path_reference', `/${c.cell}/${f.path}`));
  }
  return out;
}

// P1 is exactly P0 + ChangeSet: recomputed from P0 and compared file by file and by digest.
function checkDerivation(p0: PhantomCandidate, p1: PhantomCandidate, rc: ReadCase): Failure[] {
  const out: Failure[] = [];
  let expected: Uint8Array[];
  try {
    expected = applyChangeSetToP0(p0, { name: rc.before.name, beforeVersion: rc.before.version, afterVersion: rc.after.version });
  } catch (error) {
    if (error instanceof GeneratorError) return [error.failure];
    throw error;
  }
  if (p1.files.length !== p0.files.length) out.push(failure('p1_derivation_invalid', '/P1'));
  p0.files.forEach((f, i) => {
    const g = p1.files[i];
    if (g === undefined || g.path !== f.path || Buffer.compare(Buffer.from(g.bytes), Buffer.from(expected[i]!)) !== 0) out.push(failure('p1_derivation_invalid', `/P1/${f.path}`));
    else if (f.path !== 'package.json' && Buffer.compare(Buffer.from(f.bytes), Buffer.from(g.bytes)) !== 0) out.push(failure('p1_derivation_invalid', `/P1/${f.path}`));
  });
  const d = p1.manifest.derivation;
  if (d.rule !== 'apply_same_change_set_to_p0' || d.fromCandidateDigest !== p0.candidateDigest || d.fromManifestDigest !== p0.manifestDigest || d.changeSetDigest !== String(rc.changeSet.digest))
    out.push(failure('p1_derivation_invalid', '/P1/derivation'));
  if (p0.manifest.dependency.artifactDigest !== rc.before.targetArtifactDigest || p1.manifest.dependency.artifactDigest !== rc.after.targetArtifactDigest)
    out.push(failure('p1_derivation_invalid', '/P1/dependency'));
  return out;
}

// --- public entry points ---------------------------------------------------------------------------------------------

function run<T>(fn: () => T): Outcome<T> {
  try {
    return guard(fn);
  } catch (error) {
    if (error instanceof EngineFailures) return Object.freeze({ ok: false as const, failures: Object.freeze([failure('engine_candidate_invalid', '/'), ...error.failures]) });
    throw error;
  }
}

// Case Intake -> relation -> P0 -> P1 (= P0 + ChangeSet) -> checks. All or nothing.
export function generatePhantomPair(input: PhantomEngineInput): Outcome<PhantomPair> {
  if (typeof input !== 'object' || input === null) return Object.freeze({ ok: false as const, failures: Object.freeze([failure('engine_input_invalid', '/')]) });
  return run(() => generatePair(input));
}

// HD-0025: Case Package v3 (authored harness) -> dependency-pure-function/v1 -> P0 -> P1 (= P0 + ChangeSet) -> checks.
export function generatePurePhantomPair(input: PhantomEngineInput): Outcome<PhantomPair<ExtractedPureFunctionRelation>> {
  if (typeof input !== 'object' || input === null) return Object.freeze({ ok: false as const, failures: Object.freeze([failure('engine_input_invalid', '/')]) });
  return run(() => generatePurePair(input));
}

const declaresPureShape = (input: PhantomEngineInput): boolean =>
  typeof input === 'object' && input !== null && isRecord(input.intake) && input.intake.caseShape === CASE_SHAPE_PURE_FUNCTION;

// Re-verification of a pair (for example one handed over by another component): integrity of both Candidates, the P1
// derivation and reproducibility (regeneration from the same case, policy and code digest gives the same digests).
export function verifyPhantomPair(input: PhantomEngineInput, pair: PhantomPair<ExtractedRelation | ExtractedPureFunctionRelation>): readonly Failure[] {
  const out: Failure[] = [...verifyPhantomCandidate(pair.P0), ...verifyPhantomCandidate(pair.P1)];
  const again: Outcome<PhantomPair<ExtractedRelation | ExtractedPureFunctionRelation>> = declaresPureShape(input) ? generatePurePhantomPair(input) : generatePhantomPair(input);
  if (!again.ok) return Object.freeze([...out, ...again.failures]);
  const v = again.value;
  if (v.P0.manifestDigest !== pair.P0.manifestDigest || v.P0.candidateDigest !== pair.P0.candidateDigest || v.P1.manifestDigest !== pair.P1.manifestDigest ||
    v.P1.candidateDigest !== pair.P1.candidateDigest || v.relationDigest !== pair.relationDigest || v.caseDigest !== pair.caseDigest)
    out.push(failure('engine_candidate_not_reproducible', '/'));
  return Object.freeze(out);
}
