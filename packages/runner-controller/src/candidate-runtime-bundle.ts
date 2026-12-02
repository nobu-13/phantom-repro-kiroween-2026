// Stage 2A (G-10): the immutable runtime bundle of one cell, as a manifest of guest paths.
//   phantom side (P0 / P1): built only from an admitted Candidate artifact and the cell's dependency tree;
//   reference side (R0 / R1): built only from the reference application snapshot and the cell's dependency tree.
// Layout (H-10): application files read-only under /phantom/app/<path>, the dependency read-only under
// /phantom/node_modules/<name>/<path>. Every byte is bound by SHA-256; the bundle digest binds the whole plan.
// Boundaries:
//   - Reference / Candidate: no reference application file and no reference definition (expected observations) may enter
//     a phantom bundle (reference_snapshot_in_candidate_vm is denied); no Candidate file may enter a reference bundle;
//   - neither side may shadow the dependency with its own node_modules;
//   - dependency substitution: the placed artifact must be exactly the cell's expected target artifact.
// The scenario input is placed per trial (candidate-invocation.ts), not here. Moving the bundle into the guest is the
// transfer plan (candidate-lima-transfer.ts). Nothing is written or copied by this module.
import { createHash } from 'node:crypto';
import { isDigestString } from '@phantom-repro/verifier-core';
import { canonicalSha256Digest } from './canonical-digest.ts';
import { GUEST_NODE_MODULES_ROOT, compareUtf8, isManifestPath, type DependencySourceFile, type TargetArtifactManifest } from './candidate-dependency-tree.ts';

export const PHANTOM_BUNDLE_FORMAT = 'phantom-repro/phantom-runtime-bundle/v1' as const;
export const REFERENCE_BUNDLE_FORMAT = 'phantom-repro/reference-runtime-bundle/v1' as const;
export const REFERENCE_APP_SNAPSHOT_FORMAT = 'phantom-repro/reference-app-snapshot/v1' as const;
export const GUEST_APP_ROOT = '/phantom/app' as const;

export interface CandidateFileInput {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface BundleDependencyInput {
  readonly manifest: TargetArtifactManifest;
  readonly files: readonly DependencySourceFile[];
}

export interface ExpectedArtifact {
  readonly name: string;
  readonly version: string;
  readonly targetArtifactDigest: string;
}

export interface PhantomBundleInput {
  readonly cell: 'P0' | 'P1';
  readonly candidate: {
    readonly manifestDigest: string;
    readonly candidateDigest: string;
    readonly files: readonly CandidateFileInput[];
    readonly manifestFiles: readonly { readonly path: string; readonly sha256: string; readonly bytes: number }[];
    readonly dependencyNames: readonly string[];
  };
  readonly dependency: BundleDependencyInput;
  // The cell's expected target artifact: before (P0) or after (P1) of the approved ChangeSet.
  readonly expected: ExpectedArtifact;
  // SHA-256 of every reference application file and of the reference definition. None may appear in the bundle.
  readonly referenceExclusions: readonly string[];
}

export interface ReferenceBundleInput {
  readonly cell: 'R0' | 'R1';
  readonly referenceApp: {
    readonly snapshotDigest: string;
    readonly files: readonly CandidateFileInput[];
    readonly dependencyNames: readonly string[];
  };
  readonly dependency: BundleDependencyInput;
  readonly expected: ExpectedArtifact;
  // SHA-256 of every Candidate file and of the reference definition. None may appear in the bundle.
  readonly candidateExclusions: readonly string[];
}

export interface BundleEntry {
  readonly guestPath: string;
  readonly type: 'directory' | 'file';
  readonly mode: 0o555 | 0o444;
  readonly origin: 'candidate' | 'reference_app' | 'dependency';
  readonly sha256?: string;
  readonly size?: number;
}

export interface PhantomBundle {
  readonly format: typeof PHANTOM_BUNDLE_FORMAT;
  readonly side: 'phantom';
  readonly cell: 'P0' | 'P1';
  readonly candidateManifestDigest: string;
  readonly candidateDigest: string;
  readonly dependency: ExpectedArtifact;
  readonly entries: readonly BundleEntry[];
}

export interface ReferenceBundle {
  readonly format: typeof REFERENCE_BUNDLE_FORMAT;
  readonly side: 'reference';
  readonly cell: 'R0' | 'R1';
  readonly referenceAppSnapshotDigest: string;
  readonly dependency: ExpectedArtifact;
  readonly entries: readonly BundleEntry[];
}

export type RuntimeBundle = PhantomBundle | ReferenceBundle;

export type BundleResult = { readonly ok: true; readonly bundle: PhantomBundle; readonly bundleDigest: string } | { readonly ok: false; readonly rules: readonly string[] };
export type ReferenceBundleResult = { readonly ok: true; readonly bundle: ReferenceBundle; readonly bundleDigest: string } | { readonly ok: false; readonly rules: readonly string[] };

const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// design.md §4.2: the reference snapshot digest uses the TargetArtifactManifest entry rules (relative POSIX path, type,
// content SHA-256, size, executable; no host metadata). This is the referenceSnapshotDigest of R0 / R1 RunRecords.
// It is not the Generator's input snapshot (ProjectRequest.inputSnapshotDigest), which covers the whole fixture.
export function referenceAppSnapshotDigest(referenceId: string, files: readonly CandidateFileInput[]): string | undefined {
  if (files.length === 0 || files.some((f) => !isManifestPath(f.path))) return undefined;
  const entries = files.map((f) => ({ path: f.path, type: 'file', sha256: sha256Hex(f.bytes), size: f.bytes.length, executable: false })).sort((a, b) => compareUtf8(a.path, b.path));
  for (let i = 1; i < entries.length; i += 1) if (entries[i]!.path === entries[i - 1]!.path) return undefined;
  return canonicalSha256Digest({ formatVersion: REFERENCE_APP_SNAPSHOT_FORMAT, referenceId, entries });
}

const shadows = (p: string) => p === 'node_modules' || p.startsWith('node_modules/') || p.includes('/node_modules/');

function checkDependency(dependencyNames: readonly string[], d: BundleDependencyInput, e: ExpectedArtifact, rules: string[]): void {
  if (dependencyNames.length !== 1 || dependencyNames[0] !== e.name) rules.push('dependency_inventory_mismatch');
  if (d.manifest.packageName !== e.name || d.manifest.packageVersion !== e.version) rules.push('dependency_substitution:name_or_version');
  const recomputed = canonicalSha256Digest(d.manifest);
  if (recomputed === undefined || recomputed !== e.targetArtifactDigest) rules.push('dependency_substitution:target_artifact_digest');
  const fileEntries = new Map(d.manifest.entries.filter((x) => x.type === 'file').map((x) => [x.path, x] as const));
  if (d.files.length !== fileEntries.size) rules.push('dependency_file_set_mismatch');
  for (const f of d.files) {
    const m = fileEntries.get(f.path);
    if (m === undefined || m.type !== 'file' || sha256Hex(f.bytes) !== m.sha256 || f.bytes.length !== m.size || f.executable !== m.executable)
      rules.push(`dependency_substitution:file:${f.path}`);
  }
}

function layout(appFiles: readonly CandidateFileInput[], appOrigin: 'candidate' | 'reference_app', d: BundleDependencyInput, e: ExpectedArtifact): BundleEntry[] | undefined {
  const entries: BundleEntry[] = [];
  const dirs = new Set<string>();
  for (const f of appFiles) {
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
  }
  entries.push(Object.freeze({ guestPath: GUEST_APP_ROOT, type: 'directory', mode: 0o555, origin: appOrigin }));
  for (const dir of dirs) entries.push(Object.freeze({ guestPath: `${GUEST_APP_ROOT}/${dir}`, type: 'directory', mode: 0o555, origin: appOrigin }));
  // Application files are data for the Runner: read-only, never executable (the entry is started by the pinned runtime).
  for (const f of appFiles) entries.push(Object.freeze({ guestPath: `${GUEST_APP_ROOT}/${f.path}`, type: 'file', mode: 0o444, origin: appOrigin, sha256: sha256Hex(f.bytes), size: f.bytes.length }));
  const depRoot = `${GUEST_NODE_MODULES_ROOT}/${e.name}`;
  entries.push(Object.freeze({ guestPath: GUEST_NODE_MODULES_ROOT, type: 'directory', mode: 0o555, origin: 'dependency' }));
  entries.push(Object.freeze({ guestPath: depRoot, type: 'directory', mode: 0o555, origin: 'dependency' }));
  for (const x of d.manifest.entries)
    entries.push(x.type === 'directory'
      ? Object.freeze({ guestPath: `${depRoot}/${x.path}`, type: 'directory' as const, mode: 0o555 as const, origin: 'dependency' as const })
      : Object.freeze({ guestPath: `${depRoot}/${x.path}`, type: 'file' as const, mode: x.executable ? (0o555 as const) : (0o444 as const), origin: 'dependency' as const, sha256: x.sha256, size: x.size }));
  entries.sort((a, b) => compareUtf8(a.guestPath, b.guestPath));
  for (let i = 1; i < entries.length; i += 1) if (entries[i]!.guestPath === entries[i - 1]!.guestPath) return undefined;
  return entries;
}

export function buildPhantomBundle(input: PhantomBundleInput): BundleResult {
  const rules: string[] = [];
  const c = input.candidate;
  if (input.cell !== 'P0' && input.cell !== 'P1') rules.push('cell_not_phantom');
  if (!isDigestString(c.manifestDigest) || !isDigestString(c.candidateDigest)) rules.push('candidate_identity_invalid');
  // Candidate files: exactly the manifest set, byte for byte.
  const listed = new Map(c.manifestFiles.map((f) => [f.path, f] as const));
  const given = new Map<string, CandidateFileInput>();
  for (const f of c.files) {
    if (!isManifestPath(f.path)) { rules.push('candidate_path_invalid'); continue; }
    if (given.has(f.path)) rules.push('candidate_path_duplicate');
    given.set(f.path, f);
    const m = listed.get(f.path);
    if (m === undefined) rules.push(`candidate_file_not_in_manifest:${f.path}`);
    else if (sha256Hex(f.bytes) !== m.sha256 || f.bytes.length !== m.bytes) rules.push(`candidate_digest_mismatch:${f.path}`);
    if (shadows(f.path)) rules.push(`candidate_shadows_dependency:${f.path}`);
  }
  for (const p of listed.keys()) if (!given.has(p)) rules.push(`candidate_file_missing:${p}`);
  checkDependency(c.dependencyNames, input.dependency, input.expected, rules);
  const excluded = new Set(input.referenceExclusions);
  for (const f of [...c.files, ...input.dependency.files]) if (excluded.has(sha256Hex(f.bytes))) rules.push(`reference_snapshot_in_candidate_vm:${f.path}`);
  if (rules.length > 0) return Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });
  const entries = layout(c.files, 'candidate', input.dependency, input.expected);
  if (entries === undefined) return Object.freeze({ ok: false as const, rules: Object.freeze(['guest_path_collision']) });
  const bundle: PhantomBundle = Object.freeze({
    format: PHANTOM_BUNDLE_FORMAT, side: 'phantom', cell: input.cell, candidateManifestDigest: c.manifestDigest, candidateDigest: c.candidateDigest,
    dependency: Object.freeze({ ...input.expected }), entries: Object.freeze(entries),
  });
  const bundleDigest = canonicalSha256Digest(bundle);
  if (bundleDigest === undefined) return Object.freeze({ ok: false as const, rules: Object.freeze(['bundle_not_canonical']) });
  return Object.freeze({ ok: true as const, bundle, bundleDigest });
}

export function buildReferenceBundle(input: ReferenceBundleInput, referenceId: string): ReferenceBundleResult {
  const rules: string[] = [];
  const a = input.referenceApp;
  if (input.cell !== 'R0' && input.cell !== 'R1') rules.push('cell_not_reference');
  const seen = new Set<string>();
  for (const f of a.files) {
    if (!isManifestPath(f.path)) { rules.push('reference_path_invalid'); continue; }
    if (seen.has(f.path)) rules.push('reference_path_duplicate');
    seen.add(f.path);
    if (shadows(f.path)) rules.push(`reference_shadows_dependency:${f.path}`);
  }
  if (referenceAppSnapshotDigest(referenceId, a.files) !== a.snapshotDigest) rules.push('reference_snapshot_digest_mismatch');
  checkDependency(a.dependencyNames, input.dependency, input.expected, rules);
  const excluded = new Set(input.candidateExclusions);
  for (const f of [...a.files, ...input.dependency.files]) if (excluded.has(sha256Hex(f.bytes))) rules.push(`candidate_file_in_reference_vm:${f.path}`);
  if (rules.length > 0) return Object.freeze({ ok: false as const, rules: Object.freeze([...new Set(rules)]) });
  const entries = layout(a.files, 'reference_app', input.dependency, input.expected);
  if (entries === undefined) return Object.freeze({ ok: false as const, rules: Object.freeze(['guest_path_collision']) });
  const bundle: ReferenceBundle = Object.freeze({
    format: REFERENCE_BUNDLE_FORMAT, side: 'reference', cell: input.cell, referenceAppSnapshotDigest: a.snapshotDigest,
    dependency: Object.freeze({ ...input.expected }), entries: Object.freeze(entries),
  });
  const bundleDigest = canonicalSha256Digest(bundle);
  if (bundleDigest === undefined) return Object.freeze({ ok: false as const, rules: Object.freeze(['bundle_not_canonical']) });
  return Object.freeze({ ok: true as const, bundle, bundleDigest });
}

export interface ObservedGuestEntry {
  readonly guestPath: string;
  readonly type: 'file' | 'directory' | 'other';
  readonly mode: number;
  readonly bytes?: Uint8Array;
}

// Re-verification of what was placed in the guest against the bundle (design.md §4.2, TB-ACC-28): a later Runner
// Agent reports what it sees; any extra, missing, changed or differently permissioned entry means: do not run.
export function verifyRuntimeBundle(bundle: RuntimeBundle, bundleDigest: string, observed: readonly ObservedGuestEntry[]): readonly string[] {
  const rules: string[] = [];
  if (canonicalSha256Digest(bundle) !== bundleDigest) rules.push('bundle_digest_mismatch');
  const want = new Map(bundle.entries.map((x) => [x.guestPath, x] as const));
  const seen = new Set<string>();
  for (const o of observed) {
    if (seen.has(o.guestPath)) rules.push(`duplicate:${o.guestPath}`);
    seen.add(o.guestPath);
    const x = want.get(o.guestPath);
    if (x === undefined) { rules.push(`unexpected_entry:${o.guestPath}`); continue; }
    if (o.type !== x.type) { rules.push(`entry_type_mismatch:${o.guestPath}`); continue; }
    if ((o.mode & 0o7777) !== x.mode) rules.push(`mode_mismatch:${o.guestPath}`);
    if (x.type === 'file' && (o.bytes === undefined || sha256Hex(o.bytes) !== x.sha256 || o.bytes.length !== x.size)) rules.push(`content_mismatch:${o.guestPath}`);
  }
  for (const p of want.keys()) if (!seen.has(p)) rules.push(`missing_entry:${p}`);
  return Object.freeze(rules);
}

// Kept for the phantom-only callers of the first 2A batch.
export const verifyPhantomBundle = verifyRuntimeBundle;
