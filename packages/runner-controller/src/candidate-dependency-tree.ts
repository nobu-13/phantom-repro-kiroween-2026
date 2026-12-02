// Stage 2A (G-09, Human Decisions H-09 and H-10): the synthetic dependency tree, built locally without network.
//   - TargetArtifactManifest (design.md §8.2): format, package name and version, source identity, entries sorted by
//     UTF-8 byte order; regular files carry SHA-256, size and executable; directories carry nothing else.
//     targetArtifactDigest = sha256(JCS(manifest)).
//   - Source identity for a synthetic fixture (H-09): no registry and no tarball exist, so sourcePackageIntegrity names
//     the fixture (reference id and the fixture's own package listing digest). It does not contain the reference
//     snapshot digest: the snapshot covers reference.json, which records this manifest's digest (H-12), so including
//     it would be circular. A registry source is not accepted (registry_dependency_materialization is denied).
//   - Source identity for an offline public case (HD-0024, OFFLINE_PUBLIC_CASE_CODE_ONLY): kind public_repository names
//     the repository URL and commit the caller declares for this package side, and a content digest of the supplied
//     bytes (phantom-repro/public-package-content/v1, recomputed here). Nothing is fetched or cloned: that the commit
//     holds these bytes is DECLARED_NOT_VERIFIED_OFFLINE, and that state is part of the manifest (and so of its digest).
//     It is the identity of one dependency side, never of the reference application.
//   - The Candidate Generator computes the same manifest for the pins (candidate-generator reference.ts); a test checks
//     that both digests agree.
//   - Placement (H-10): read-only under /phantom/node_modules/<name> in the guest, with the normalized permissions of
//     §8.2 (directories 0555, files 0444, executable files 0555). This module only computes the plan; it writes
//     nothing and copies nothing.
import { createHash } from 'node:crypto';
import { isDigestString } from '@phantom-repro/verifier-core';
import { canonicalSha256Digest } from './canonical-digest.ts';

export const TARGET_ARTIFACT_MANIFEST_FORMAT = 'phantom-repro/target-artifact-manifest/v1' as const;
export const GUEST_NODE_MODULES_ROOT = '/phantom/node_modules' as const;
const PACKAGE_NAME = /^[a-z0-9][a-z0-9._-]{0,213}$/;
const PINNED_VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const MAX_ENTRIES = 512;
const MAX_FILE_BYTES = 4 * 1024 * 1024;

export interface DependencySourceFile {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly executable: boolean;
}

export interface SyntheticFixtureSource {
  readonly kind: 'synthetic_fixture';
  readonly referenceId: string;
  readonly fixturePackageDigest: string;
}

// HD-0024: the only provenance state an offline intake can give a public source. There is no verified state here.
export const PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE = 'DECLARED_NOT_VERIFIED_OFFLINE' as const;
export const PUBLIC_PACKAGE_CONTENT_FORMAT = 'phantom-repro/public-package-content/v1' as const;
// An https URL of a public repository: a DNS host name and 1..8 path segments; no port, query, fragment or user info.
export const PUBLIC_REPOSITORY_URL = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){1,8}$/;
// A full 40 hex digit (SHA-1) Git commit id; abbreviated ids, branch and tag names are not identities.
export const COMMIT_SHA = /^[0-9a-f]{40}$/;

export interface PublicRepositorySource {
  readonly kind: 'public_repository';
  readonly referenceId: string;
  readonly repositoryUrl: string;
  readonly commit: string;
  readonly packageContentDigest: string;
  readonly assurance: typeof PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE;
}

export type DependencySourceIdentity = SyntheticFixtureSource | PublicRepositorySource;

export type ManifestEntry =
  | { readonly path: string; readonly type: 'directory' }
  | { readonly path: string; readonly type: 'file'; readonly sha256: string; readonly size: number; readonly executable: boolean };

export interface TargetArtifactManifest {
  readonly formatVersion: typeof TARGET_ARTIFACT_MANIFEST_FORMAT;
  readonly packageName: string;
  readonly packageVersion: string;
  readonly sourcePackageIntegrity: DependencySourceIdentity;
  readonly entries: readonly ManifestEntry[];
}

export interface PlacementEntry {
  readonly guestPath: string;
  readonly type: 'directory' | 'file';
  readonly mode: 0o555 | 0o444;
  readonly sha256?: string;
  readonly size?: number;
}

export type DependencyTree =
  | { readonly ok: true; readonly manifest: TargetArtifactManifest; readonly targetArtifactDigest: string; readonly placement: readonly PlacementEntry[] }
  | { readonly ok: false; readonly rules: readonly string[] };

const utf8 = new TextEncoder();

export function compareUtf8(a: string, b: string): number {
  const x = utf8.encode(a);
  const y = utf8.encode(b);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

// §8.2 path rules: "/" separated, no leading "/", no empty / "." / ".." segment, no NUL, no backslash, well-formed
// Unicode (lone surrogates are not valid UTF-8).
export function isManifestPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024 || !value.isWellFormed()) return false;
  if (value.startsWith('/') || value.includes('\\') || value.includes('\u0000')) return false;
  return value.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// Content digest of the supplied bytes of one public package side: name, version and every file (path, SHA-256, size,
// executable) in UTF-8 path order. undefined when the input is not canonical data.
export function publicPackageContentDigest(name: string, version: string, files: readonly DependencySourceFile[]): string | undefined {
  const listing = files.map((f) => ({ path: f.path, sha256: sha256Hex(f.bytes), size: f.bytes.length, executable: f.executable })).sort((a, b) => compareUtf8(a.path, b.path));
  return canonicalSha256Digest({ format: PUBLIC_PACKAGE_CONTENT_FORMAT, name, version, files: listing });
}

const PUBLIC_SOURCE_KEYS = 'assurance,commit,kind,packageContentDigest,referenceId,repositoryUrl';
function sourceRules(s: DependencySourceIdentity): readonly string[] {
  if (typeof s !== 'object' || s === null) return ['source_kind_unsupported'];
  if (s.kind === 'synthetic_fixture')
    return Object.keys(s).length !== 3 || !isDigestString(s.fixturePackageDigest) || !PACKAGE_NAME.test(s.referenceId) ? ['source_not_synthetic_fixture'] : [];
  if (s.kind === 'public_repository') {
    const p = s as PublicRepositorySource;
    const ok = Object.keys(p).sort().join(',') === PUBLIC_SOURCE_KEYS && typeof p.referenceId === 'string' && PACKAGE_NAME.test(p.referenceId)
      && typeof p.repositoryUrl === 'string' && PUBLIC_REPOSITORY_URL.test(p.repositoryUrl) && typeof p.commit === 'string' && COMMIT_SHA.test(p.commit)
      && isDigestString(p.packageContentDigest) && p.assurance === PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE;
    return ok ? [] : ['source_public_repository_invalid'];
  }
  // A registry source is not accepted (registry_dependency_materialization is denied), nor any other kind.
  return ['source_kind_unsupported'];
}

export function buildDependencyTree(input: {
  readonly packageName: string;
  readonly packageVersion: string;
  readonly source: DependencySourceIdentity;
  readonly files: readonly DependencySourceFile[];
}): DependencyTree {
  const rules: string[] = [];
  if (!PACKAGE_NAME.test(input.packageName)) rules.push('package_name_unsupported');
  if (!PINNED_VERSION.test(input.packageVersion)) rules.push('package_version_not_pinned');
  const s = input.source;
  rules.push(...sourceRules(s));
  if (input.files.length === 0) rules.push('package_without_files');
  if (input.files.length > MAX_ENTRIES) rules.push('package_too_many_files');
  const seen = new Set<string>();
  for (const f of input.files) {
    if (!isManifestPath(f.path)) { rules.push('entry_path_invalid'); continue; }
    if (seen.has(f.path)) rules.push('entry_path_duplicate');
    seen.add(f.path);
    if (f.bytes.length > MAX_FILE_BYTES) rules.push('entry_too_large');
    if (typeof f.executable !== 'boolean') rules.push('entry_executable_not_boolean');
  }
  // A path cannot be both a file and the parent directory of another file.
  for (const p of seen) for (const q of seen) if (q.startsWith(`${p}/`)) rules.push('entry_file_is_directory');
  // A public source is bound to the supplied bytes: its declared content digest is recomputed here.
  if (rules.length === 0 && s.kind === 'public_repository' && publicPackageContentDigest(input.packageName, input.packageVersion, input.files) !== s.packageContentDigest)
    rules.push('source_content_digest_mismatch');
  if (rules.length > 0) return Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });
  const dirs = new Set<string>();
  for (const p of seen) {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
  }
  const entries: ManifestEntry[] = [
    ...[...dirs].map((path) => Object.freeze({ path, type: 'directory' as const })),
    ...input.files.map((f) => Object.freeze({ path: f.path, type: 'file' as const, sha256: sha256Hex(f.bytes), size: f.bytes.length, executable: f.executable })),
  ].sort((a, b) => compareUtf8(a.path, b.path));
  const manifest: TargetArtifactManifest = Object.freeze({
    formatVersion: TARGET_ARTIFACT_MANIFEST_FORMAT,
    packageName: input.packageName,
    packageVersion: input.packageVersion,
    sourcePackageIntegrity: Object.freeze({ ...s }),
    entries: Object.freeze(entries),
  });
  const targetArtifactDigest = canonicalSha256Digest(manifest);
  if (targetArtifactDigest === undefined) return Object.freeze({ ok: false as const, rules: Object.freeze(['manifest_not_canonical']) });
  const root = `${GUEST_NODE_MODULES_ROOT}/${input.packageName}`;
  const placement: PlacementEntry[] = [
    Object.freeze({ guestPath: root, type: 'directory' as const, mode: 0o555 as const }),
    ...entries.map((e) => (e.type === 'directory'
      ? Object.freeze({ guestPath: `${root}/${e.path}`, type: 'directory' as const, mode: 0o555 as const })
      : Object.freeze({ guestPath: `${root}/${e.path}`, type: 'file' as const, mode: e.executable ? (0o555 as const) : (0o444 as const), sha256: e.sha256, size: e.size }))),
  ];
  return Object.freeze({ ok: true as const, manifest, targetArtifactDigest, placement: Object.freeze(placement) });
}

export interface ObservedEntry {
  readonly path: string;
  readonly type: 'file' | 'directory' | 'other';
  readonly bytes?: Uint8Array;
  readonly executable?: boolean;
}

// Re-verification of a materialized tree against its manifest (design.md §8.2: "Executionの前に manifest と再照合").
// Returns every mismatch; an empty list means the tree is exactly the manifest. A substituted package (same name,
// other bytes), an extra or missing file, a symlink or special file, or a changed executable bit is a mismatch.
export function verifyDependencyTree(manifest: TargetArtifactManifest, observed: readonly ObservedEntry[]): readonly string[] {
  const rules: string[] = [];
  const want = new Map(manifest.entries.map((e) => [e.path, e] as const));
  const got = new Map<string, ObservedEntry>();
  for (const o of observed) {
    if (got.has(o.path)) rules.push(`duplicate:${o.path}`);
    got.set(o.path, o);
  }
  for (const [p, o] of got) {
    const e = want.get(p);
    if (e === undefined) { rules.push(`unexpected_entry:${p}`); continue; }
    if (o.type === 'other') { rules.push(`unsupported_entry_type:${p}`); continue; }
    if (o.type !== e.type) { rules.push(`entry_type_mismatch:${p}`); continue; }
    if (e.type === 'file') {
      if (o.bytes === undefined || sha256Hex(o.bytes) !== e.sha256 || o.bytes.length !== e.size) rules.push(`content_mismatch:${p}`);
      if (o.executable !== e.executable) rules.push(`executable_mismatch:${p}`);
    }
  }
  for (const p of want.keys()) if (!got.has(p)) rules.push(`missing_entry:${p}`);
  return Object.freeze(rules);
}

// HD-0025 (REAL_OSS_OFFLINE_CASE_CODE_ONLY): file classes of a dependency side of a Case Package v3, and the limited
// package entry resolution. Pure functions over names and parsed package.json data; nothing is read or executed.
//   runtime     package.json and .js / .mjs files: placed, and read as code by the engine (relation, similarity)
//   attachment  licence, readme and type declaration files at the package root: placed and bound by every digest,
//               never imported, evaluated or used as an entry. Only names on this closed list qualify, so code cannot
//               be declared an attachment (a .js / .mjs / .cjs / .json / .node file never matches).
const RUNTIME_CODE_FILE = /^(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.(?:js|mjs)$/;
const ATTACHMENT_FILE = /^(?:(?:license|licence)(?:\.md|\.txt)?|readme(?:\.md|\.txt)?|[a-z0-9][a-z0-9.-]*\.d\.ts)$/i;
export type DependencyFileClass = 'runtime' | 'attachment';
export function isRuntimeFilePath(p: string): boolean {
  return p === 'package.json' || (RUNTIME_CODE_FILE.test(p) && !p.toLowerCase().endsWith('.d.ts'));
}
export function isAttachmentPath(p: string): boolean {
  return !p.includes('/') && ATTACHMENT_FILE.test(p) && !/\.(?:js|mjs|cjs|json|node|wasm)$/i.test(p);
}

// The ES module entry a v3 dependency side exposes. Accepted "exports" forms only:
//   "./x.js"                                   a string
//   { ".": "./x.js" }                          the root subpath with a string
//   { "types"?, "import"?, "default"? }        a flat object of these conditions (at least import or default)
// "import" is used, else "default"; when both are present they must name the same file, so the result does not depend
// on the condition order Node applies. "types" must name a .d.ts attachment and is never an entry. Nested conditions,
// arrays, other conditions, subpaths and targets outside the package are refused. "main" and the index.js fallback are
// not used. The entry must be a runtime .js / .mjs file of the side.
export type PackageEntry = { readonly ok: true; readonly entry: string; readonly types?: string } | { readonly ok: false; readonly rule: string };
const target = (v: unknown): string | undefined => {
  if (typeof v !== 'string' || !v.startsWith('./')) return undefined;
  const rel = v.slice(2);
  return isManifestPath(rel) ? rel : undefined;
};
export function resolvePackageEntry(pj: Readonly<Record<string, unknown>>, runtimeFiles: ReadonlySet<string>, attachments: ReadonlySet<string>): PackageEntry {
  const exp = pj.exports;
  const refuse = (rule: string): PackageEntry => Object.freeze({ ok: false as const, rule });
  let entry: string | undefined;
  let types: string | undefined;
  const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
  if (typeof exp === 'string') entry = target(exp);
  else if (isRecord(exp)) {
    const keys = Object.keys(exp);
    if (keys.length === 1 && keys[0] === '.') {
      if (typeof exp['.'] !== 'string') return refuse('exports_form_unsupported');
      entry = target(exp['.']);
    } else {
      if (keys.length === 0 || keys.some((k) => k !== 'types' && k !== 'import' && k !== 'default')) return refuse('exports_condition_unsupported');
      if (keys.some((k) => typeof exp[k] !== 'string')) return refuse('exports_form_unsupported');
      const imp = Object.hasOwn(exp, 'import') ? target(exp.import) : undefined;
      const def = Object.hasOwn(exp, 'default') ? target(exp.default) : undefined;
      if ((Object.hasOwn(exp, 'import') && imp === undefined) || (Object.hasOwn(exp, 'default') && def === undefined)) return refuse('exports_target_invalid');
      if (imp !== undefined && def !== undefined && imp !== def) return refuse('exports_conditions_disagree');
      entry = imp ?? def;
      if (Object.hasOwn(exp, 'types')) {
        types = target(exp.types);
        if (types === undefined || !types.toLowerCase().endsWith('.d.ts') || !attachments.has(types)) return refuse('exports_types_invalid');
      }
    }
  } else return refuse('exports_missing_or_unsupported');
  if (entry === undefined) return refuse('exports_target_invalid');
  if (!/\.(?:js|mjs)$/.test(entry) || !runtimeFiles.has(entry) || attachments.has(entry)) return refuse('exports_target_not_runtime');
  return Object.freeze(types === undefined ? { ok: true as const, entry } : { ok: true as const, entry, types });
}
