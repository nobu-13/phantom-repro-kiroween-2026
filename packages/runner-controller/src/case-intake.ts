// HD-0023 T1: Case Intake. A Case Package v1 (a JSON manifest plus the bytes of every file it lists) is checked and
// turned into the R0 / R1 Reference Bundles and a deterministic Case Digest. Pure function:
//   - the caller supplies every byte; this module opens no file, starts nothing, uses no network and no clock;
//   - nothing is executed, imported or evaluated: file bytes are hashed, package.json files are parsed as JSON data;
//   - every failure is a closed reason code with a schema location (field names and array indexes only). No input value,
//     file path, key or byte is copied into an error;
//   - fail-closed: what the package does not show is not assumed. A public source and its licence are recorded as
//     declared, not verified (there is no network); a missing field is an error, never a default.
// The result carries no execution permission. P0 / P1 are not produced here (four-cell-plan.ts marks them
// CANDIDATE_REQUIRED). Reused Runner rules (unchanged): TargetArtifactManifest (candidate-dependency-tree.ts), the
// reference application snapshot and the reference-side bundle (candidate-runtime-bundle.ts), the invocation entry and
// the scenario file (candidate-invocation.ts), the extractor registry and the engagement method.
//
// Case Package v1 layout. Files are given as a flat list; each path starts with the part it belongs to:
//   application/<path>          the reference application (its package.json, the run entry, its sources)
//   dependencies/before/<path>  the target dependency before the change (ChangeSet before side, R0 / P0)
//   dependencies/after/<path>   the target dependency after the change (ChangeSet after side, R1 / P1)
//   source/<path>               licence and notice files of the case source
//
// Case Package v2 (HD-0024, OFFLINE_PUBLIC_CASE_CODE_ONLY): the same layout for an offline public case. v1 keeps its exact
// meaning (a synthetic fixture; a public source in v1 is still refused) and its digests. v2 is only for a public source:
//   - "source" is the reference application's source (repository URL and commit, licence);
//   - each dependency side has its own "provenance" (repository URL and commit of that package side) and a
//     packageContentDigest of the supplied bytes (candidate-dependency-tree.ts publicPackageContentDigest), in place of
//     the synthetic fixturePackageDigest. A side's provenance may not be the reference application's source;
//   - every repository and commit is DECLARED_NOT_VERIFIED_OFFLINE: nothing is fetched, cloned or compared with a
//     repository, and the supplied bytes are not trusted to be what the commit holds;
//   - the Case Digest uses phantom-repro/case-digest/v2 and binds both provenances and content digests.
//
// Case Package v3 (HD-0025, REAL_OSS_OFFLINE_CASE_CODE_ONLY): a real public dependency with an authored harness. v1 and v2
// keep their exact meaning and digests. v3 differs from v2 as follows:
//   - "caseShape" is declared (only dependency-pure-function/v1); nothing is inferred;
//   - there is no top-level "source": the reference application is an authored harness ("application.provenance",
//     kind authored_harness, authoredBy human | agent). It has no repository and is never presented as code of the
//     public repository; its licence is its own declared licence, separate from the dependency's;
//   - each dependency side lists its runtime "files" (package.json, .js / .mjs) and its "attachments" (licence, readme,
//     type declarations at the package root, candidate-dependency-tree.ts isAttachmentPath) separately, and declares
//     its own licence file among the attachments. Both lists are bound by the packageContentDigest, the
//     TargetArtifactManifest, the inventory and the Case Digest; the class of every file is part of the Case Digest;
//   - each side's "exports" is resolved by the limited rule (candidate-dependency-tree.ts resolvePackageEntry);
//   - the Case Digest uses phantom-repro/case-digest/v3.
import { createHash } from 'node:crypto';
import {
  isDigestString,
  validateChangeSet,
  validateReproContract,
  type ChangeSet,
  type ReproContract,
  type ValidationIssue,
} from '@phantom-repro/verifier-core';
import { canonicalSha256Digest, isPlainDataRecord } from './canonical-digest.ts';
import {
  COMMIT_SHA,
  PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE,
  PUBLIC_REPOSITORY_URL,
  buildDependencyTree,
  compareUtf8,
  isAttachmentPath,
  isManifestPath,
  isRuntimeFilePath,
  publicPackageContentDigest,
  resolvePackageEntry,
  type DependencySourceFile,
  type TargetArtifactManifest,
} from './candidate-dependency-tree.ts';
import { isExtractorId } from './candidate-extractors.ts';
import { buildInvocation, buildScenarioFile, type ScenarioFile } from './candidate-invocation.ts';
import { buildReferenceBundle, referenceAppSnapshotDigest, type ReferenceBundle } from './candidate-runtime-bundle.ts';
import { RUNNER_ENGAGEMENT_METHOD_ID } from './method-consistency.ts';

export const CASE_PACKAGE_FORMAT = 'phantom-repro/case-package/v1' as const;
export const CASE_INTAKE_FORMAT = 'phantom-repro/case-intake/v1' as const;
export const CASE_DIGEST_FORMAT = 'phantom-repro/case-digest/v1' as const;
// HD-0024: the explicit new version for an offline public case, and its Case Digest rule.
export const PUBLIC_CASE_PACKAGE_FORMAT = 'phantom-repro/case-package/v2' as const;
export const PUBLIC_CASE_DIGEST_FORMAT = 'phantom-repro/case-digest/v2' as const;
// HD-0025: the real OSS offline case with an authored harness, and its Case Digest rule.
export const REAL_OSS_CASE_PACKAGE_FORMAT = 'phantom-repro/case-package/v3' as const;
export const REAL_OSS_CASE_DIGEST_FORMAT = 'phantom-repro/case-digest/v3' as const;
export const V3_CASE_SHAPES = Object.freeze(['dependency-pure-function/v1'] as const);
export type V3CaseShape = (typeof V3_CASE_SHAPES)[number];
export const HARNESS_AUTHORS = Object.freeze(['human', 'agent'] as const);
// The generator's fixture package listing rule (candidate-generator reference.ts packageArtifactDigest), recomputed.
export const FIXTURE_PACKAGE_FORMAT = 'phantom-repro/synthetic-package/v1' as const;

export const SUPPORTED_CASE_PROFILES = Object.freeze(['node-local-process/v1'] as const);
export type CaseProfile = (typeof SUPPORTED_CASE_PROFILES)[number];
export const CASE_SOURCE_KINDS = Object.freeze(['synthetic_fixture', 'public_repository'] as const);
export type CaseSourceKind = (typeof CASE_SOURCE_KINDS)[number];
// Licences a public case may declare (SPDX identifiers). Declared, not verified: see CaseIntake.source.assurance.
export const ALLOWED_CASE_LICENSES = Object.freeze(['0BSD', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'MIT'] as const);

export const CASE_PART_PREFIXES = Object.freeze({
  application: 'application/',
  before: 'dependencies/before/',
  after: 'dependencies/after/',
  source: 'source/',
} as const);

export const CASE_INTAKE_LIMITS = Object.freeze({
  maxFiles: 512,
  maxFilesPerPart: 256,
  maxFileBytes: 1024 * 1024,
  maxTotalBytes: 8 * 1024 * 1024,
  maxPathLength: 256,
  maxPathDepth: 16,
  maxScenarios: 16,
  maxPackageJsonBytes: 64 * 1024,
  maxTextLength: 512,
  maxJsonDepth: 64,
  maxJsonNodes: 200_000,
  maxJsonStringChars: 4 * 1024 * 1024,
});

export const CASE_INTAKE_REASONS = Object.freeze([
  // structure
  'manifest_not_data',
  'field_missing',
  'field_not_allowed',
  'field_type_invalid',
  'format_unsupported',
  'case_id_invalid',
  'profile_unsupported',
  'text_invalid',
  // source and licence
  'source_kind_unsupported',
  'source_synthetic_flag_mismatch',
  'source_repository_required',
  'source_repository_not_allowed',
  'source_repository_url_invalid',
  'source_commit_invalid',
  'reference_id_invalid',
  'license_not_allowed',
  'license_file_required',
  'license_file_missing',
  // paths and inventory
  'path_invalid',
  'path_absolute',
  'path_traversal',
  'path_duplicate',
  'path_case_collision',
  'path_part_unknown',
  'node_modules_not_allowed',
  'native_addon_not_supported',
  'digest_format_invalid',
  'size_invalid',
  'too_many_files',
  'file_too_large',
  'total_size_exceeded',
  'file_missing',
  'file_not_declared',
  'file_sha256_mismatch',
  'file_size_mismatch',
  // package.json and execution form
  'package_json_missing',
  'package_json_invalid',
  'package_identity_mismatch',
  'module_type_not_supported',
  'lifecycle_script_not_allowed',
  'dependency_spec_not_pinned',
  'dependency_set_mismatch',
  'transitive_dependency_not_supported',
  'run_entry_not_allowed',
  'run_entry_missing',
  // target dependency and ChangeSet
  'dependency_name_invalid',
  'dependency_name_mismatch',
  'dependency_version_invalid',
  'dependency_versions_identical',
  'dependency_source_identity_unsupported',
  'dependency_provenance_kind_unsupported',
  'dependency_provenance_mismatch',
  'dependency_provenance_commit_identical',
  'dependency_provenance_is_reference_source',
  'package_content_digest_mismatch',
  'case_shape_unsupported',
  'harness_provenance_invalid',
  'dependency_file_class_invalid',
  'dependency_attachment_invalid',
  'dependency_license_invalid',
  'dependency_exports_unsupported',
  'dependency_tree_invalid',
  'fixture_package_digest_mismatch',
  'dependency_change_without_difference',
  'change_set_invalid',
  'change_set_target_mismatch',
  'change_set_version_mismatch',
  'change_set_digest_mismatch',
  'change_set_scope_not_supported',
  'change_set_patch_not_supported',
  // Repro Contract and scenarios
  'repro_contract_invalid',
  'contract_pin_mismatch',
  'contract_scenario_mismatch',
  'observation_definition_missing',
  'engagement_definition_missing',
  'engagement_method_not_supported',
  'extractor_not_supported',
  'too_many_scenarios',
  'scenario_id_invalid',
  'scenario_duplicate',
  'scenario_input_invalid',
  'scenario_input_digest_mismatch',
  // reference side
  'reference_snapshot_not_computable',
  'reference_bundle_invalid',
  'case_digest_not_computable',
] as const);
export type CaseIntakeReason = (typeof CASE_INTAKE_REASONS)[number];

// One failure: a closed reason code, the schema location and, when an existing validator supplied one, its fixed rule
// name (Task A issue rule or a Runner rule without its data suffix). Never an input value.
export interface CaseIntakeError {
  readonly code: CaseIntakeReason;
  readonly at: string;
  readonly rule?: string;
}

export interface CaseFileInput {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface CaseIntakeInput {
  readonly manifest: unknown;
  readonly files: readonly CaseFileInput[];
}

export interface CaseSource {
  // authored_harness: Case Package v3 only (never accepted in v1 / v2).
  readonly kind: CaseSourceKind | 'authored_harness';
  readonly synthetic: boolean;
  readonly referenceId: string;
  readonly license: { readonly spdx: string; readonly file?: string };
  readonly repository?: { readonly url: string; readonly commit: string };
  // v3: who wrote the harness, as declared. It is not code of the public repository.
  readonly authorship?: { readonly kind: 'authored_harness'; readonly authoredBy: (typeof HARNESS_AUTHORS)[number]; readonly notice: string };
  // What this intake could check. A repository is never contacted and a licence text is never interpreted.
  readonly assurance: {
    readonly repository: 'NOT_APPLICABLE' | 'DECLARED_NOT_VERIFIED_OFFLINE';
    readonly license: 'DECLARED_NOT_VERIFIED';
  };
}

interface CaseDependencyBase {
  readonly side: 'before' | 'after';
  readonly name: string;
  readonly version: string;
  readonly targetArtifactDigest: string;
  readonly manifest: TargetArtifactManifest;
  readonly files: readonly DependencySourceFile[];
}

// A dependency side of a synthetic case (Case Package v1).
export interface SyntheticCaseDependency extends CaseDependencyBase {
  readonly fixturePackageDigest: string;
  readonly provenance?: never;
  readonly packageContentDigest?: never;
  readonly attachmentPaths?: never;
  readonly license?: never;
  readonly entry?: never;
}

// HD-0024: the declared source of one dependency side of a public case. It is not the reference application's source.
export interface CaseDependencyProvenance {
  readonly kind: 'public_repository';
  readonly repository: { readonly url: string; readonly commit: string };
  readonly assurance: typeof PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE;
}

// A dependency side of an offline public case (Case Package v2).
export interface PublicCaseDependency extends CaseDependencyBase {
  readonly provenance: CaseDependencyProvenance;
  readonly packageContentDigest: string;
  readonly fixturePackageDigest?: never;
  // v3 only: the attachment paths among `files` (sorted), the side's declared licence and its resolved entry.
  readonly attachmentPaths?: readonly string[];
  readonly license?: { readonly spdx: string; readonly file: string };
  readonly entry?: string;
}

export type CaseDependency = SyntheticCaseDependency | PublicCaseDependency;

export interface CaseReferenceApp {
  readonly referenceId: string;
  readonly snapshotDigest: string;
  readonly entry: string;
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly dependencyNames: readonly string[];
}

export interface CaseReferenceCell {
  readonly bundle: ReferenceBundle;
  readonly bundleDigest: string;
}

export interface CaseIntake {
  readonly format: typeof CASE_INTAKE_FORMAT;
  readonly caseId: string;
  readonly profile: CaseProfile;
  // v3 only: the declared case shape.
  readonly caseShape?: V3CaseShape;
  readonly caseDigest: string;
  readonly executionPermission: 'NOT_GRANTED';
  readonly source: CaseSource;
  readonly reproContract: ReproContract;
  readonly reproContractDigest: string;
  readonly changeSet: ChangeSet;
  readonly changeSetDigest: string;
  readonly dependencies: { readonly before: CaseDependency; readonly after: CaseDependency };
  readonly referenceApp: CaseReferenceApp;
  // In Repro Contract scenario order.
  readonly scenarios: readonly ScenarioFile[];
  readonly references: { readonly R0: CaseReferenceCell; readonly R1: CaseReferenceCell };
}

export type CaseIntakeResult =
  | { readonly ok: true; readonly intake: CaseIntake }
  | { readonly ok: false; readonly errors: readonly CaseIntakeError[] };

// Intakes issued by intakeCasePackage in this module instance. four-cell-plan.ts accepts only these (a caller cannot hand in a
// look-alike object with its own digests).
const ISSUED = new WeakSet<object>();
export function isIssuedCaseIntake(value: unknown): value is CaseIntake {
  return typeof value === 'object' && value !== null && ISSUED.has(value);
}

// --- primitives ----------------------------------------------------------------------------------------------------

const CASE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SCENARIO_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PACKAGE_NAME = /^[a-z0-9][a-z0-9._-]{0,213}$/;
const PINNED_VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
// https only, host and path from a conservative character set; no credentials, port, query or fragment. One rule with
// the dependency source identity (candidate-dependency-tree.ts).
const COMMIT = COMMIT_SHA;
const REPOSITORY_URL = PUBLIC_REPOSITORY_URL;
const CONTROL = /[\u0000-\u001f\u007f]/;
const RULE = /^[a-z0-9_]{1,64}$/;
const LIFECYCLE_SCRIPTS = Object.freeze(['preinstall', 'install', 'postinstall', 'prepare', 'preprepare', 'postprepare', 'prepublish']);
const DEPENDENCY_FIELDS = Object.freeze(['dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies']);

const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const pointer = (at: string, key: string | number) => `${at}/${key}`;

class Errors {
  readonly list: CaseIntakeError[] = [];
  readonly #seen = new Set<string>();
  add(code: CaseIntakeReason, at: string, rule?: string): void {
    const safeRule = rule === undefined ? undefined : rule.split(':')[0];
    const key = `${code}\u0000${at}\u0000${safeRule ?? ''}`;
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    this.list.push(Object.freeze(safeRule !== undefined && RULE.test(safeRule) ? { code, at, rule: safeRule } : { code, at }));
  }
  get size(): number {
    return this.list.length;
  }
}

const fail = (errors: Errors): CaseIntakeResult => Object.freeze({ ok: false as const, errors: Object.freeze([...errors.list]) });

// JSON data only: plain records with enumerable data properties, dense plain arrays, strings, booleans, finite numbers
// (not -0) and null. Accessors, symbols, class instances, sparse arrays and cycles are refused before anything is read.
function isJsonData(value: unknown): boolean {
  let nodes = 0;
  let chars = 0;
  const onPath = new Set<object>();
  const visit = (v: unknown, depth: number): boolean => {
    nodes += 1;
    if (nodes > CASE_INTAKE_LIMITS.maxJsonNodes || depth > CASE_INTAKE_LIMITS.maxJsonDepth) return false;
    if (typeof v === 'string') {
      chars += v.length;
      return chars <= CASE_INTAKE_LIMITS.maxJsonStringChars;
    }
    if (v === null || typeof v === 'boolean') return true;
    if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0);
    if (typeof v !== 'object') return false;
    if (onPath.has(v)) return false;
    onPath.add(v);
    let ok: boolean;
    if (Array.isArray(v)) {
      ok = Object.getPrototypeOf(v) === Array.prototype && Reflect.ownKeys(v).length === v.length + 1;
      for (let i = 0; ok && i < v.length; i += 1) {
        const d = Object.getOwnPropertyDescriptor(v, i);
        ok = d !== undefined && 'value' in d && visit(d.value, depth + 1);
      }
    } else {
      ok = isPlainDataRecord(v);
      if (ok) for (const k of Object.keys(v)) {
        chars += k.length;
        if (!visit((v as Record<string, unknown>)[k], depth + 1)) { ok = false; break; }
      }
    }
    onPath.delete(v);
    return ok;
  };
  return visit(value, 0);
}

type Rec = Record<string, unknown>;

// A closed record: missing fields and fields outside the schema are errors. The unknown field's name is not reported.
function record(errors: Errors, value: unknown, at: string, required: readonly string[], optional: readonly string[] = []): Rec | undefined {
  if (!isPlainDataRecord(value)) {
    errors.add('field_type_invalid', at);
    return undefined;
  }
  for (const key of required) if (!Object.hasOwn(value, key)) errors.add('field_missing', pointer(at, key));
  const allowed = new Set([...required, ...optional]);
  if (Object.keys(value).some((k) => !allowed.has(k))) errors.add('field_not_allowed', at);
  return value;
}

function text(errors: Errors, value: unknown, at: string): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > CASE_INTAKE_LIMITS.maxTextLength || !value.isWellFormed() || CONTROL.test(value)) {
    errors.add('text_invalid', at);
    return undefined;
  }
  return value;
}

function matching(errors: Errors, value: unknown, at: string, pattern: RegExp, code: CaseIntakeReason): string | undefined {
  if (typeof value !== 'string' || !pattern.test(value)) {
    errors.add(code, at);
    return undefined;
  }
  return value;
}

// The path rule of a Case Package file (relative to its part). The TargetArtifactManifest path rule (isManifestPath) is
// applied as well; this rule is stricter (length, depth, control characters, node_modules, native add-ons).
function pathRule(value: unknown): CaseIntakeReason | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > CASE_INTAKE_LIMITS.maxPathLength || !value.isWellFormed() || CONTROL.test(value) || value.includes('\\'))
    return 'path_invalid';
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return 'path_absolute';
  const segments = value.split('/');
  if (segments.some((s) => s === '.' || s === '..')) return 'path_traversal';
  if (segments.some((s) => s === '') || segments.length > CASE_INTAKE_LIMITS.maxPathDepth || !isManifestPath(value)) return 'path_invalid';
  if (segments.some((s) => s.toLowerCase() === 'node_modules')) return 'node_modules_not_allowed';
  const last = segments[segments.length - 1]!.toLowerCase();
  if (last.endsWith('.node') || last === 'binding.gyp') return 'native_addon_not_supported';
  return undefined;
}

interface ListedFile {
  readonly path: string; // relative to the part
  readonly sha256: string;
  readonly size: number;
}

function fileListing(errors: Errors, value: unknown, at: string): ListedFile[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    errors.add('field_type_invalid', at);
    return undefined;
  }
  if (value.length > CASE_INTAKE_LIMITS.maxFilesPerPart) {
    errors.add('too_many_files', at);
    return undefined;
  }
  const out: ListedFile[] = [];
  const exact = new Set<string>();
  const folded = new Set<string>();
  value.forEach((item: unknown, i: number) => {
    const iat = pointer(at, i);
    const r = record(errors, item, iat, ['path', 'sha256', 'size']);
    if (r === undefined) return;
    const rule = pathRule(r.path);
    if (rule !== undefined) errors.add(rule, pointer(iat, 'path'));
    const sha = matching(errors, r.sha256, pointer(iat, 'sha256'), SHA256_HEX, 'digest_format_invalid');
    const size = r.size;
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) errors.add('size_invalid', pointer(iat, 'size'));
    else if (size > CASE_INTAKE_LIMITS.maxFileBytes) errors.add('file_too_large', pointer(iat, 'size'));
    if (rule !== undefined || sha === undefined || typeof size !== 'number') return;
    const p = r.path as string;
    if (exact.has(p)) errors.add('path_duplicate', pointer(iat, 'path'));
    else if (folded.has(p.toLowerCase())) errors.add('path_case_collision', pointer(iat, 'path'));
    exact.add(p);
    folded.add(p.toLowerCase());
    out.push({ path: p, sha256: sha, size });
  });
  return out;
}

const decoder = new TextDecoder('utf-8', { fatal: true });

function parsePackageJson(errors: Errors, bytes: Uint8Array | undefined, at: string): Rec | undefined {
  if (bytes === undefined) {
    errors.add('package_json_missing', at);
    return undefined;
  }
  if (bytes.length > CASE_INTAKE_LIMITS.maxPackageJsonBytes || (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)) {
    errors.add('package_json_invalid', at);
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(bytes));
  } catch {
    errors.add('package_json_invalid', at);
    return undefined;
  }
  if (!isPlainDataRecord(parsed)) {
    errors.add('package_json_invalid', at);
    return undefined;
  }
  return parsed;
}

function checkScripts(errors: Errors, pj: Rec, at: string): void {
  if (Object.hasOwn(pj, 'scripts')) {
    const scripts = pj.scripts;
    if (!isPlainDataRecord(scripts)) errors.add('package_json_invalid', at);
    else if (LIFECYCLE_SCRIPTS.some((s) => Object.hasOwn(scripts, s))) errors.add('lifecycle_script_not_allowed', at);
  }
  if (Object.hasOwn(pj, 'gypfile') && pj.gypfile !== false) errors.add('native_addon_not_supported', at);
}

const nonEmptyDependencyField = (pj: Rec, field: string) => {
  if (!Object.hasOwn(pj, field)) return false;
  const v = pj[field];
  return !(isPlainDataRecord(v) && Object.keys(v).length === 0) && !(Array.isArray(v) && v.length === 0);
};

function mapIssues(errors: Errors, code: CaseIntakeReason, base: string, issues: readonly ValidationIssue[]): void {
  for (const issue of issues) errors.add(code, `${base}${issue.path}`, issue.rule);
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || Object.isFrozen(value)) return value;
  for (const k of Reflect.ownKeys(value)) deepFreeze((value as Record<string | symbol, unknown>)[k]);
  return Object.freeze(value);
}

// --- intake --------------------------------------------------------------------------------------------------------

const TOP_FIELDS = ['format', 'caseId', 'profile', 'source', 'application', 'dependencies', 'scenarios', 'reproContract', 'changeSet'] as const;
const V3_TOP_FIELDS = ['format', 'caseId', 'profile', 'caseShape', 'application', 'dependencies', 'scenarios', 'reproContract', 'changeSet'] as const;

interface PartDependency {
  readonly name: string;
  readonly version: string;
  // v1 (synthetic) only.
  readonly fixturePackageDigest?: string;
  // v2 (public) only.
  readonly provenance?: { readonly url: string; readonly commit: string };
  readonly packageContentDigest?: string;
  // Every file of the side (v3: runtime files and attachments together).
  readonly files: readonly ListedFile[];
  // v3 only.
  readonly attachmentPaths?: readonly string[];
  readonly license?: { readonly spdx: string; readonly file: string };
}

export function intakeCasePackage(input: CaseIntakeInput): CaseIntakeResult {
  const errors = new Errors();
  if (!isPlainDataRecord(input) || !Object.hasOwn(input, 'manifest') || !Object.hasOwn(input, 'files')) {
    errors.add('field_type_invalid', '');
    return fail(errors);
  }
  // 1. The manifest is JSON data; it is copied once and only the copy is read afterwards.
  if (!isJsonData(input.manifest)) {
    errors.add('manifest_not_data', '/manifest');
    return fail(errors);
  }
  let manifest: unknown;
  try {
    manifest = structuredClone(input.manifest);
  } catch {
    errors.add('manifest_not_data', '/manifest');
    return fail(errors);
  }
  const isV3 = isPlainDataRecord(manifest) && manifest.format === REAL_OSS_CASE_PACKAGE_FORMAT;
  const top = record(errors, manifest, '', isV3 ? V3_TOP_FIELDS : TOP_FIELDS);
  if (top === undefined) return fail(errors);
  if (!isV3 && top.format !== CASE_PACKAGE_FORMAT && top.format !== PUBLIC_CASE_PACKAGE_FORMAT) errors.add('format_unsupported', '/format');
  const isPublic = top.format === PUBLIC_CASE_PACKAGE_FORMAT;
  // Every dependency side of v2 and v3 has a public_repository identity.
  const publicDeps = isPublic || isV3;
  const caseShape = isV3 ? ((V3_CASE_SHAPES as readonly unknown[]).includes(top.caseShape) ? (top.caseShape as V3CaseShape) : undefined) : undefined;
  if (isV3 && caseShape === undefined) errors.add('case_shape_unsupported', '/caseShape');
  const caseId = matching(errors, top.caseId, '/caseId', CASE_ID, 'case_id_invalid');
  const profile = (SUPPORTED_CASE_PROFILES as readonly unknown[]).includes(top.profile) ? (top.profile as CaseProfile) : undefined;
  if (profile === undefined) errors.add('profile_unsupported', '/profile');

  // 2. Source and licence.
  const source = isV3 ? readHarnessSource(errors, top.application) : readSource(errors, top.source, isPublic);

  // 3. Inventory of the manifest.
  const app = record(errors, top.application, '/application', isV3 ? ['referenceId', 'provenance', 'license', 'runEntry', 'files'] : ['runEntry', 'files']);
  const deps = record(errors, top.dependencies, '/dependencies', ['before', 'after']);
  const appFiles = app === undefined ? undefined : fileListing(errors, app.files, '/application/files');
  const readDep = (side: 'before' | 'after'): PartDependency | undefined => {
    if (deps === undefined) return undefined;
    const at = `/dependencies/${side}`;
    const d = record(errors, deps[side], at, isV3 ? ['name', 'version', 'provenance', 'license', 'packageContentDigest', 'files', 'attachments']
      : isPublic ? ['name', 'version', 'provenance', 'packageContentDigest', 'files'] : ['name', 'version', 'fixturePackageDigest', 'files']);
    if (d === undefined) return undefined;
    const name = matching(errors, d.name, pointer(at, 'name'), PACKAGE_NAME, 'dependency_name_invalid');
    const version = matching(errors, d.version, pointer(at, 'version'), PINNED_VERSION, 'dependency_version_invalid');
    const files = fileListing(errors, d.files, pointer(at, 'files'));
    if (isV3) {
      const provenance = readProvenance(errors, d.provenance, pointer(at, 'provenance'));
      const packageContentDigest = isDigestString(d.packageContentDigest) ? d.packageContentDigest : undefined;
      if (packageContentDigest === undefined) errors.add('digest_format_invalid', pointer(at, 'packageContentDigest'));
      const attachments = fileListing(errors, d.attachments, pointer(at, 'attachments'));
      if (files === undefined || attachments === undefined) return undefined;
      // Classes: runtime files and attachments are disjoint closed sets; a file on the wrong list is refused.
      files.forEach((f, i) => { if (!isRuntimeFilePath(f.path)) errors.add('dependency_file_class_invalid', pointer(pointer(pointer(at, 'files'), i), 'path')); });
      attachments.forEach((f, i) => { if (!isAttachmentPath(f.path)) errors.add('dependency_attachment_invalid', pointer(pointer(pointer(at, 'attachments'), i), 'path')); });
      const folded = new Set(files.map((f) => f.path.toLowerCase()));
      attachments.forEach((f, i) => { if (folded.has(f.path.toLowerCase())) errors.add('path_duplicate', pointer(pointer(pointer(at, 'attachments'), i), 'path')); });
      const lic = record(errors, d.license, pointer(at, 'license'), ['spdx', 'file']);
      let license: { spdx: string; file: string } | undefined;
      if (lic !== undefined) {
        const spdx = (ALLOWED_CASE_LICENSES as readonly unknown[]).includes(lic.spdx) ? (lic.spdx as string) : undefined;
        if (spdx === undefined) errors.add('license_not_allowed', pointer(pointer(at, 'license'), 'spdx'));
        const file = typeof lic.file === 'string' && attachments.some((f) => f.path === lic.file) && /^(?:license|licence)/i.test(lic.file) ? lic.file : undefined;
        if (file === undefined) errors.add('dependency_license_invalid', pointer(pointer(at, 'license'), 'file'));
        if (spdx !== undefined && file !== undefined) license = { spdx, file };
      }
      if (name === undefined || version === undefined || provenance === undefined || packageContentDigest === undefined || license === undefined) return undefined;
      return { name, version, provenance, packageContentDigest, files: [...files, ...attachments], attachmentPaths: attachments.map((f) => f.path).sort(compareUtf8), license };
    }
    if (isPublic) {
      const provenance = readProvenance(errors, d.provenance, pointer(at, 'provenance'));
      const packageContentDigest = isDigestString(d.packageContentDigest) ? d.packageContentDigest : undefined;
      if (packageContentDigest === undefined) errors.add('digest_format_invalid', pointer(at, 'packageContentDigest'));
      if (name === undefined || version === undefined || provenance === undefined || packageContentDigest === undefined || files === undefined) return undefined;
      return { name, version, provenance, packageContentDigest, files };
    }
    const fixturePackageDigest = isDigestString(d.fixturePackageDigest) ? d.fixturePackageDigest : undefined;
    if (fixturePackageDigest === undefined) errors.add('digest_format_invalid', pointer(at, 'fixturePackageDigest'));
    if (name === undefined || version === undefined || fixturePackageDigest === undefined || files === undefined) return undefined;
    return { name, version, fixturePackageDigest, files };
  };
  const before = readDep('before');
  const after = readDep('after');
  if (errors.size > 0 || caseId === undefined || profile === undefined || source === undefined || app === undefined || appFiles === undefined || before === undefined || after === undefined)
    return fail(errors);
  // HD-0024: the two sides of one public package come from one repository at two commits, and neither is the
  // reference application's own source (the application and the dependency are separate identities).
  if (publicDeps) {
    const b = before.provenance!;
    const a = after.provenance!;
    if (b.url !== a.url) errors.add('dependency_provenance_mismatch', '/dependencies/after/provenance/repository/url');
    else if (b.commit === a.commit) errors.add('dependency_provenance_commit_identical', '/dependencies/after/provenance/repository/commit');
    const app = source.repository;
    for (const [side, p] of [['before', b], ['after', a]] as const)
      if (app !== undefined && p.url === app.url && p.commit === app.commit) errors.add('dependency_provenance_is_reference_source', `/dependencies/${side}/provenance/repository`);
    if (errors.size > 0) return fail(errors);
  }

  const listed = new Map<string, ListedFile & { readonly at: string }>();
  const addPart = (prefix: string, files: readonly ListedFile[], at: string) =>
    files.forEach((f, i) => listed.set(`${prefix}${f.path}`, { ...f, at: pointer(pointer(at, i), 'path') }));
  addPart(CASE_PART_PREFIXES.application, appFiles, '/application/files');
  addPart(CASE_PART_PREFIXES.before, before.files, '/dependencies/before/files');
  addPart(CASE_PART_PREFIXES.after, after.files, '/dependencies/after/files');
  if (source.license.file !== undefined) listed.set(`${CASE_PART_PREFIXES.source}${source.license.file}`, { path: source.license.file, sha256: '', size: -1, at: '/source/license/file' });
  if (listed.size > CASE_INTAKE_LIMITS.maxFiles) {
    errors.add('too_many_files', '');
    return fail(errors);
  }

  // 4. The supplied bytes: exactly the listed files, byte for byte (copied; the caller's buffers are not kept).
  const bytesOf = readFiles(errors, input.files, listed);
  if (bytesOf === undefined || errors.size > 0) return fail(errors);
  // Part files in UTF-8 path order, whatever order the package listed them in.
  const part = (prefix: string, files: readonly ListedFile[]) =>
    [...files].sort((a, b) => compareUtf8(a.path, b.path)).map((f) => Object.freeze({ path: f.path, bytes: bytesOf.get(`${prefix}${f.path}`)! }));
  const application = part(CASE_PART_PREFIXES.application, appFiles);
  const beforeFiles = part(CASE_PART_PREFIXES.before, before.files);
  const afterFiles = part(CASE_PART_PREFIXES.after, after.files);
  const fileAt = (prefix: string, rel: string) => listed.get(`${prefix}${rel}`)?.at ?? '';

  // 5. Target dependency identity, package.json files and the allowed execution form.
  if (before.name !== after.name) errors.add('dependency_name_mismatch', '/dependencies/after/name');
  if (before.version === after.version) errors.add('dependency_versions_identical', '/dependencies/after/version');
  const depName = before.name;
  const runEntry = typeof app.runEntry === 'string' && buildInvocation(app.runEntry).ok && pathRule(app.runEntry) === undefined ? app.runEntry : undefined;
  if (runEntry === undefined) errors.add('run_entry_not_allowed', '/application/runEntry');
  else if (!appFiles.some((f) => f.path === runEntry)) errors.add('run_entry_missing', '/application/runEntry');
  const appPj = parsePackageJson(errors, bytesOf.get(`${CASE_PART_PREFIXES.application}package.json`), '/application/files');
  if (appPj !== undefined) {
    const at = fileAt(CASE_PART_PREFIXES.application, 'package.json');
    if (appPj.type !== 'module') errors.add('module_type_not_supported', at);
    if (typeof appPj.name !== 'string' || !PACKAGE_NAME.test(appPj.name) || typeof appPj.version !== 'string' || !PINNED_VERSION.test(appPj.version)) errors.add('package_identity_mismatch', at);
    checkScripts(errors, appPj, at);
    const declared = appPj.dependencies;
    if (!isPlainDataRecord(declared) || Object.keys(declared).length !== 1 || !Object.hasOwn(declared, depName)) errors.add('dependency_set_mismatch', at);
    else if (typeof declared[depName] !== 'string' || !PINNED_VERSION.test(declared[depName] as string)) errors.add('dependency_spec_not_pinned', at);
    else if (declared[depName] !== before.version) errors.add('dependency_set_mismatch', at);
    if (DEPENDENCY_FIELDS.filter((f) => f !== 'dependencies').some((f) => nonEmptyDependencyField(appPj, f))) errors.add('dependency_set_mismatch', at);
  }
  const depPj: Partial<Record<'before' | 'after', Rec>> = {};
  for (const [side, d, prefix] of [['before', before, CASE_PART_PREFIXES.before], ['after', after, CASE_PART_PREFIXES.after]] as const) {
    const pj = parsePackageJson(errors, bytesOf.get(`${prefix}package.json`), `/dependencies/${side}/files`);
    if (pj === undefined) continue;
    depPj[side] = pj;
    const at = fileAt(prefix, 'package.json');
    if (pj.name !== d.name || pj.version !== d.version) errors.add('package_identity_mismatch', at);
    checkScripts(errors, pj, at);
    if (DEPENDENCY_FIELDS.some((f) => nonEmptyDependencyField(pj, f))) errors.add('transitive_dependency_not_supported', at);
  }
  // v3: each side's entry by the limited exports rule (runtime files only; "types" must be an attachment).
  const entries: Partial<Record<'before' | 'after', string>> = {};
  if (isV3) for (const [side, d] of [['before', before], ['after', after]] as const) {
    const pj = depPj[side];
    if (pj === undefined) continue;
    const attached = new Set(d.attachmentPaths);
    const runtime = new Set(d.files.map((f) => f.path).filter((x) => !attached.has(x)));
    const r = resolvePackageEntry(pj, runtime, attached);
    if (!r.ok) errors.add('dependency_exports_unsupported', fileAt(side === 'before' ? CASE_PART_PREFIXES.before : CASE_PART_PREFIXES.after, 'package.json'), r.rule);
    else entries[side] = r.entry;
  }
  if (errors.size > 0 || runEntry === undefined) return fail(errors);

  // 6. Dependency trees of both ChangeSet sides (TargetArtifactManifest, H-09). A v1 package has only the synthetic
  // fixture source identity (a registry source is denied); a public source in v1 is refused, as before HD-0024. A v2
  // package gives each side its own public_repository identity, bound to the supplied bytes by a content digest.
  if (!publicDeps && source.kind !== 'synthetic_fixture') {
    errors.add('dependency_source_identity_unsupported', '/source/kind');
    return fail(errors);
  }
  const trees: Partial<Record<'before' | 'after', CaseDependency>> = {};
  for (const [side, d, files] of [['before', before, beforeFiles], ['after', after, afterFiles]] as const) {
    const at = `/dependencies/${side}`;
    if (publicDeps) {
      const sourceFiles: DependencySourceFile[] = files.map((f) => Object.freeze({ path: f.path, bytes: f.bytes, executable: false }));
      const content = publicPackageContentDigest(d.name, d.version, sourceFiles);
      if (content === undefined || content !== d.packageContentDigest) {
        errors.add('package_content_digest_mismatch', pointer(at, 'packageContentDigest'));
        continue;
      }
      const p = d.provenance!;
      const tree = buildDependencyTree({
        packageName: d.name, packageVersion: d.version,
        source: { kind: 'public_repository', referenceId: source.referenceId, repositoryUrl: p.url, commit: p.commit, packageContentDigest: content, assurance: PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE },
        files: sourceFiles,
      });
      if (!tree.ok) {
        for (const rule of tree.rules) errors.add('dependency_tree_invalid', at, rule);
        continue;
      }
      trees[side] = {
        side, name: d.name, version: d.version,
        provenance: { kind: 'public_repository', repository: { url: p.url, commit: p.commit }, assurance: PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE },
        packageContentDigest: content, targetArtifactDigest: tree.targetArtifactDigest, manifest: tree.manifest, files: Object.freeze(sourceFiles),
        ...(isV3 ? { attachmentPaths: Object.freeze([...d.attachmentPaths!]), license: Object.freeze({ ...d.license! }), entry: entries[side]! } : {}),
      };
      continue;
    }
    const listing = d.files.map((f) => ({ path: f.path, sha256: f.sha256 })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    if (canonicalSha256Digest({ format: FIXTURE_PACKAGE_FORMAT, name: d.name, version: d.version, files: listing }) !== d.fixturePackageDigest)
      errors.add('fixture_package_digest_mismatch', pointer(at, 'fixturePackageDigest'));
    const sourceFiles: DependencySourceFile[] = files.map((f) => Object.freeze({ path: f.path, bytes: f.bytes, executable: false }));
    const tree = buildDependencyTree({
      packageName: d.name, packageVersion: d.version,
      source: { kind: 'synthetic_fixture', referenceId: source.referenceId, fixturePackageDigest: d.fixturePackageDigest! },
      files: sourceFiles,
    });
    if (!tree.ok) {
      for (const rule of tree.rules) errors.add('dependency_tree_invalid', at, rule);
      continue;
    }
    trees[side] = { side, name: d.name, version: d.version, fixturePackageDigest: d.fixturePackageDigest!, targetArtifactDigest: tree.targetArtifactDigest, manifest: tree.manifest, files: Object.freeze(sourceFiles) };
  }
  if (errors.size > 0 || trees.before === undefined || trees.after === undefined) return fail(errors);
  if (!dependencySidesDiffer(before, after, depPj.before!, depPj.after!)) {
    errors.add('dependency_change_without_difference', '/dependencies/after/files');
    return fail(errors);
  }
  const beforeDep = trees.before;
  const afterDep = trees.after;

  // 7. ChangeSet: Task A validation (including its self digest), then exactly the supported change form.
  const changeSet = validateChangeSet(top.changeSet);
  if (!changeSet.ok) mapIssues(errors, 'change_set_invalid', '/changeSet', changeSet.issues);
  else {
    const cs = changeSet.value;
    if (cs.targetDependency.name !== depName) errors.add('change_set_target_mismatch', '/changeSet/targetDependency/name');
    if (cs.beforeVersion !== beforeDep.version) errors.add('change_set_version_mismatch', '/changeSet/beforeVersion');
    if (cs.afterVersion !== afterDep.version) errors.add('change_set_version_mismatch', '/changeSet/afterVersion');
    if (cs.beforeArtifactDigest !== beforeDep.targetArtifactDigest) errors.add('change_set_digest_mismatch', '/changeSet/beforeArtifactDigest');
    if (cs.afterArtifactDigest !== afterDep.targetArtifactDigest) errors.add('change_set_digest_mismatch', '/changeSet/afterArtifactDigest');
    if (cs.patchDigest !== undefined) errors.add('change_set_patch_not_supported', '/changeSet/patchDigest');
    if (cs.applicationScope.length !== 1 || cs.applicationScope[0] !== `node_modules/${depName}`) errors.add('change_set_scope_not_supported', '/changeSet/applicationScope');
  }

  // 8. Repro Contract: Task A validation, then consistency with this package and with what this Runner can observe.
  const contract = validateReproContract(top.reproContract);
  if (!contract.ok) mapIssues(errors, 'repro_contract_invalid', '/reproContract', contract.issues);
  else checkContract(errors, contract.value, beforeDep);

  // 9. Scenarios: the Runner-built scenario file, bound to the declared input digest, in contract order.
  const scenarioFiles = contract.ok ? readScenarios(errors, top.scenarios, contract.value) : undefined;
  if (errors.size > 0 || !changeSet.ok || !contract.ok || scenarioFiles === undefined) return fail(errors);

  // 10. Reference side: application snapshot and the R0 / R1 bundles (existing Runner rules, unchanged).
  const snapshotDigest = referenceAppSnapshotDigest(source.referenceId, application);
  if (snapshotDigest === undefined) {
    errors.add('reference_snapshot_not_computable', '/application/files');
    return fail(errors);
  }
  const referenceApp: CaseReferenceApp = { referenceId: source.referenceId, snapshotDigest, entry: runEntry, files: Object.freeze(application), dependencyNames: Object.freeze([depName]) };
  const references: Partial<Record<'R0' | 'R1', CaseReferenceCell>> = {};
  for (const [cell, dep] of [['R0', beforeDep], ['R1', afterDep]] as const) {
    const r = buildReferenceBundle({
      cell,
      referenceApp: { snapshotDigest, files: application, dependencyNames: referenceApp.dependencyNames },
      dependency: { manifest: dep.manifest, files: dep.files },
      expected: { name: dep.name, version: dep.version, targetArtifactDigest: dep.targetArtifactDigest },
      // No Candidate exists at intake. The exclusion is re-checked when a Candidate is bound (T2).
      candidateExclusions: [],
    }, source.referenceId);
    if (!r.ok) for (const rule of r.rules) errors.add('reference_bundle_invalid', `/references/${cell}`, rule);
    else references[cell] = { bundle: r.bundle, bundleDigest: r.bundleDigest };
  }
  if (errors.size > 0 || references.R0 === undefined || references.R1 === undefined) return fail(errors);

  // 11. Case Digest: every input that defines the case, in a canonical order.
  const inventory = [...listed.keys()].map((p) => ({ path: p, sha256: sha256Hex(bytesOf.get(p)!), size: bytesOf.get(p)!.length })).sort((a, b) => compareUtf8(a.path, b.path));
  const { assurance: _assurance, ...declaredSource } = source;
  // v1: unchanged. v2: its own format, and each side's declared provenance and content digest.
  // v3: its own format, the declared case shape, and each side's file classes, licence and entry as well.
  const depDigestPart = (d: CaseDependency) => (d.provenance === undefined
    ? { name: d.name, version: d.version, targetArtifactDigest: d.targetArtifactDigest }
    : isV3
      ? { name: d.name, version: d.version, provenance: { kind: d.provenance.kind, repository: d.provenance.repository }, packageContentDigest: d.packageContentDigest, targetArtifactDigest: d.targetArtifactDigest,
        attachmentPaths: d.attachmentPaths, license: d.license, entry: d.entry }
      : { name: d.name, version: d.version, provenance: { kind: d.provenance.kind, repository: d.provenance.repository }, packageContentDigest: d.packageContentDigest, targetArtifactDigest: d.targetArtifactDigest });
  const caseDigest = canonicalSha256Digest({
    format: isV3 ? REAL_OSS_CASE_DIGEST_FORMAT : isPublic ? PUBLIC_CASE_DIGEST_FORMAT : CASE_DIGEST_FORMAT,
    caseId,
    profile,
    ...(isV3 ? { caseShape } : {}),
    source: declaredSource,
    files: inventory,
    application: { runEntry, snapshotDigest },
    dependencies: { before: depDigestPart(beforeDep), after: depDigestPart(afterDep) },
    reproContractDigest: contract.value.digest,
    changeSetDigest: changeSet.value.digest,
    scenarios: scenarioFiles.map((s) => ({ scenarioId: s.scenarioId, inputDigest: s.inputDigest, sha256: s.sha256 })),
    references: { R0: references.R0.bundleDigest, R1: references.R1.bundleDigest },
  });
  if (caseDigest === undefined) {
    errors.add('case_digest_not_computable', '');
    return fail(errors);
  }
  const intake: CaseIntake = deepFreeze({
    format: CASE_INTAKE_FORMAT,
    caseId,
    profile,
    ...(isV3 && caseShape !== undefined ? { caseShape } : {}),
    caseDigest,
    executionPermission: 'NOT_GRANTED' as const,
    source,
    reproContract: contract.value,
    reproContractDigest: contract.value.digest,
    changeSet: changeSet.value,
    changeSetDigest: changeSet.value.digest,
    dependencies: { before: beforeDep, after: afterDep },
    referenceApp,
    scenarios: scenarioFiles,
    references: { R0: references.R0, R1: references.R1 },
  });
  ISSUED.add(intake);
  return Object.freeze({ ok: true as const, intake });
}

function readSource(errors: Errors, value: unknown, isPublic: boolean): CaseSource | undefined {
  const at = '/source';
  const s = record(errors, value, at, ['kind', 'synthetic', 'referenceId', 'license'], ['repository']);
  if (s === undefined) return undefined;
  // v2 (HD-0024) is only for a public source; a synthetic fixture keeps v1.
  const kind = (CASE_SOURCE_KINDS as readonly unknown[]).includes(s.kind) && (!isPublic || s.kind === 'public_repository') ? (s.kind as CaseSourceKind) : undefined;
  if (kind === undefined) errors.add('source_kind_unsupported', '/source/kind');
  if (typeof s.synthetic !== 'boolean') errors.add('field_type_invalid', '/source/synthetic');
  else if (kind !== undefined && s.synthetic !== (kind === 'synthetic_fixture')) errors.add('source_synthetic_flag_mismatch', '/source/synthetic');
  const referenceId = matching(errors, s.referenceId, '/source/referenceId', CASE_ID, 'reference_id_invalid');
  const lic = record(errors, s.license, '/source/license', ['spdx'], ['file']);
  let license: { spdx: string; file?: string } | undefined;
  if (lic !== undefined) {
    const spdx = (ALLOWED_CASE_LICENSES as readonly unknown[]).includes(lic.spdx) ? (lic.spdx as string) : undefined;
    if (spdx === undefined) errors.add('license_not_allowed', '/source/license/spdx');
    let file: string | undefined;
    if (Object.hasOwn(lic, 'file')) {
      const rule = pathRule(lic.file);
      if (rule !== undefined) errors.add(rule, '/source/license/file');
      else file = lic.file as string;
    } else if (kind === 'public_repository') errors.add('license_file_required', '/source/license/file');
    if (spdx !== undefined) license = file === undefined ? { spdx } : { spdx, file };
  }
  let repository: { url: string; commit: string } | undefined;
  if (Object.hasOwn(s, 'repository')) {
    if (kind === 'synthetic_fixture') errors.add('source_repository_not_allowed', '/source/repository');
    const r = record(errors, s.repository, '/source/repository', ['url', 'commit']);
    if (r !== undefined) {
      const url = matching(errors, r.url, '/source/repository/url', REPOSITORY_URL, 'source_repository_url_invalid');
      const commit = matching(errors, r.commit, '/source/repository/commit', COMMIT, 'source_commit_invalid');
      if (url !== undefined && commit !== undefined) repository = { url, commit };
    }
  } else if (kind === 'public_repository') errors.add('source_repository_required', '/source/repository');
  if (kind === undefined || typeof s.synthetic !== 'boolean' || referenceId === undefined || license === undefined) return undefined;
  return {
    kind,
    synthetic: s.synthetic,
    referenceId,
    license,
    ...(repository === undefined ? {} : { repository }),
    assurance: { repository: kind === 'public_repository' ? 'DECLARED_NOT_VERIFIED_OFFLINE' : 'NOT_APPLICABLE', license: 'DECLARED_NOT_VERIFIED' },
  };
}

// HD-0025: the source of a v3 case is the authored harness itself. It has no repository and its licence is its own
// declared licence (no file: the harness is not distributed with the dependency's licence).
function readHarnessSource(errors: Errors, value: unknown): CaseSource | undefined {
  if (!isPlainDataRecord(value)) return undefined; // reported by the application record check
  const referenceId = matching(errors, value.referenceId, '/application/referenceId', CASE_ID, 'reference_id_invalid');
  const p = record(errors, value.provenance, '/application/provenance', ['kind', 'authoredBy', 'notice']);
  let authorship: CaseSource['authorship'];
  if (p !== undefined) {
    const notice = text(errors, p.notice, '/application/provenance/notice');
    if (p.kind !== 'authored_harness' || !(HARNESS_AUTHORS as readonly unknown[]).includes(p.authoredBy)) errors.add('harness_provenance_invalid', '/application/provenance');
    else if (notice !== undefined) authorship = { kind: 'authored_harness', authoredBy: p.authoredBy as (typeof HARNESS_AUTHORS)[number], notice };
  }
  const lic = record(errors, value.license, '/application/license', ['spdx']);
  const spdx = lic !== undefined && (ALLOWED_CASE_LICENSES as readonly unknown[]).includes(lic.spdx) ? (lic.spdx as string) : undefined;
  if (lic !== undefined && spdx === undefined) errors.add('license_not_allowed', '/application/license/spdx');
  if (referenceId === undefined || authorship === undefined || spdx === undefined) return undefined;
  return { kind: 'authored_harness', synthetic: false, referenceId, license: { spdx }, authorship, assurance: { repository: 'NOT_APPLICABLE', license: 'DECLARED_NOT_VERIFIED' } };
}

// HD-0024: the declared source of one dependency side (Case Package v2). Kind public_repository only: a registry or any
// other kind would need materialization from outside the package, which is denied.
function readProvenance(errors: Errors, value: unknown, at: string): { url: string; commit: string } | undefined {
  const p = record(errors, value, at, ['kind', 'repository']);
  if (p === undefined) return undefined;
  if (p.kind !== 'public_repository') errors.add('dependency_provenance_kind_unsupported', pointer(at, 'kind'));
  const r = record(errors, p.repository, pointer(at, 'repository'), ['url', 'commit']);
  if (r === undefined) return undefined;
  const url = matching(errors, r.url, pointer(pointer(at, 'repository'), 'url'), REPOSITORY_URL, 'source_repository_url_invalid');
  const commit = matching(errors, r.commit, pointer(pointer(at, 'repository'), 'commit'), COMMIT, 'source_commit_invalid');
  if (p.kind !== 'public_repository' || url === undefined || commit === undefined) return undefined;
  return { url, commit };
}

function readFiles(errors: Errors, value: unknown, listed: ReadonlyMap<string, ListedFile & { readonly at: string }>): Map<string, Uint8Array> | undefined {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    errors.add('field_type_invalid', '/files');
    return undefined;
  }
  if (value.length > CASE_INTAKE_LIMITS.maxFiles) {
    errors.add('too_many_files', '/files');
    return undefined;
  }
  const out = new Map<string, Uint8Array>();
  const folded = new Set<string>();
  let total = 0;
  for (let i = 0; i < value.length; i += 1) {
    const at = pointer('/files', i);
    const item: unknown = value[i];
    if (!isPlainDataRecord(item) || Object.keys(item).sort().join(',') !== 'bytes,path' || !(item.bytes instanceof Uint8Array)) {
      errors.add('field_type_invalid', at);
      continue;
    }
    // The part prefix first, then the part-relative path under the same rule as the manifest listing.
    const p = item.path;
    const prefix = typeof p === 'string' ? Object.values(CASE_PART_PREFIXES).find((x) => p.startsWith(x)) : undefined;
    const rule = prefix === undefined ? pathRule(p) : pathRule((p as string).slice(prefix.length));
    if (rule !== undefined) {
      errors.add(rule, pointer(at, 'path'));
      continue;
    }
    if (prefix === undefined) {
      errors.add('path_part_unknown', pointer(at, 'path'));
      continue;
    }
    const full = p as string;
    if (out.has(full)) {
      errors.add('path_duplicate', pointer(at, 'path'));
      continue;
    }
    if (folded.has(full.toLowerCase())) {
      errors.add('path_case_collision', pointer(at, 'path'));
      continue;
    }
    folded.add(full.toLowerCase());
    const bytes = item.bytes;
    if (bytes.length > CASE_INTAKE_LIMITS.maxFileBytes) {
      errors.add('file_too_large', pointer(at, 'bytes'));
      continue;
    }
    total += bytes.length;
    if (total > CASE_INTAKE_LIMITS.maxTotalBytes) {
      errors.add('total_size_exceeded', '/files');
      return undefined;
    }
    const entry = listed.get(full);
    if (entry === undefined) {
      errors.add('file_not_declared', pointer(at, 'path'));
      continue;
    }
    const copy = new Uint8Array(bytes);
    // The licence file is listed by path only; its bytes are taken as supplied (and bound by the Case Digest).
    if (entry.size >= 0) {
      if (copy.length !== entry.size) errors.add('file_size_mismatch', entry.at);
      else if (sha256Hex(copy) !== entry.sha256) errors.add('file_sha256_mismatch', entry.at);
    }
    out.set(full, copy);
  }
  for (const [full, entry] of listed) if (!out.has(full)) errors.add(entry.size < 0 ? 'license_file_missing' : 'file_missing', entry.at);
  return out;
}

// Order-independent JSON text of a value produced by JSON.parse (records with sorted keys).
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isPlainDataRecord(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}

// The two sides must differ in more than their version label: some file other than package.json differs, or package.json
// differs in a field other than "version".
function dependencySidesDiffer(before: PartDependency, after: PartDependency, beforePj: Rec, afterPj: Rec): boolean {
  const listing = (d: PartDependency) => stableJson(d.files.filter((f) => f.path !== 'package.json').map((f) => ({ path: f.path, sha256: f.sha256 })).sort((a, b) => compareUtf8(a.path, b.path)));
  if (listing(before) !== listing(after)) return true;
  const { version: _bv, ...b } = beforePj;
  const { version: _av, ...a } = afterPj;
  return stableJson(b) !== stableJson(a);
}

function checkContract(errors: Errors, contract: ReproContract, before: CaseDependency): void {
  const pins = contract.targetDependencies;
  const pin = pins[0];
  if (pins.length !== 1 || pin === undefined || pin.name !== before.name || pin.version !== before.version || pin.artifactDigest !== before.targetArtifactDigest)
    errors.add('contract_pin_mismatch', '/reproContract/targetDependencies');
  if (contract.observables.length === 0 || !contract.observables.some((o) => o.required && !o.isExceptionMessage))
    errors.add('observation_definition_missing', '/reproContract/observables');
  contract.observables.forEach((o, i) => {
    if (!isExtractorId(o.extractorId)) errors.add('extractor_not_supported', `/reproContract/observables/${i}/extractorId`);
  });
  if (!contract.engagementObservations.some((e) => e.required)) errors.add('engagement_definition_missing', '/reproContract/engagementObservations');
  contract.engagementObservations.forEach((e, i) => {
    if (e.methodId !== RUNNER_ENGAGEMENT_METHOD_ID) errors.add('engagement_method_not_supported', `/reproContract/engagementObservations/${i}/methodId`);
  });
}

function readScenarios(errors: Errors, value: unknown, contract: ReproContract): ScenarioFile[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    errors.add('field_type_invalid', '/scenarios');
    return undefined;
  }
  if (value.length > CASE_INTAKE_LIMITS.maxScenarios) {
    errors.add('too_many_scenarios', '/scenarios');
    return undefined;
  }
  const byId = new Map<string, ScenarioFile>();
  value.forEach((item: unknown, i: number) => {
    const at = pointer('/scenarios', i);
    const s = record(errors, item, at, ['scenarioId', 'inputDigest', 'items']);
    if (s === undefined) return;
    const id = matching(errors, s.scenarioId, pointer(at, 'scenarioId'), SCENARIO_ID, 'scenario_id_invalid');
    const inputDigest = isDigestString(s.inputDigest) ? s.inputDigest : undefined;
    if (inputDigest === undefined) errors.add('digest_format_invalid', pointer(at, 'inputDigest'));
    if (id === undefined || inputDigest === undefined) return;
    if (byId.has(id)) {
      errors.add('scenario_duplicate', pointer(at, 'scenarioId'));
      return;
    }
    const built = buildScenarioFile(id, s.items, inputDigest);
    if (!built.ok) {
      for (const rule of built.rules)
        errors.add(rule === 'scenario_input_digest_mismatch' ? 'scenario_input_digest_mismatch' : 'scenario_input_invalid', pointer(at, rule === 'scenario_input_digest_mismatch' ? 'inputDigest' : 'items'), rule);
      return;
    }
    byId.set(id, built.file);
  });
  const contractIds = contract.scenarios.map((s) => s.scenarioId);
  if (contractIds.length !== byId.size || contractIds.some((id) => !byId.has(id))) errors.add('contract_scenario_mismatch', '/scenarios');
  if (errors.size > 0) return undefined;
  return contractIds.map((id) => byId.get(id)!);
}
