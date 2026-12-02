// HEAD and code integrity (B2 pre-smoke hardening). Read only: no version-control command, no process, nothing is modified.
// The audited commit SHA alone does not bind the code that runs (the working tree can differ from HEAD), so an
// execution context is (HEAD commit SHA read from the repository's own .git files, digest of every file of this
// package's src/ and package.json). The orchestrator snapshots the context before verification, again right before the
// transport would be built, and after the run; any difference refuses / unbinds (time-of-check / time-of-use).
// Residual risk (documented): modules already loaded in memory are not re-read; a change between process start and the
// first snapshot is caught only through the audited code digest of the authorization.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalJson } from './canonical-digest.ts';

const SHA1 = /^[0-9a-f]{40}$/;
const REF = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/;
const MAX_FILE = 4 * 1024 * 1024;

function readRegular(file: string): string | undefined {
  try {
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_FILE) return undefined;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

export type GitHead = { readonly ok: true; readonly sha: string; readonly ref: string | null } | { readonly ok: false; readonly rule: string };

// HEAD from .git/HEAD, a loose ref file or packed-refs. A .git file (worktree / submodule), a symlink, an unknown
// format or a missing ref is refused, never guessed.
export function readGitHead(repositoryRoot: string): GitHead {
  const gitDir = path.join(repositoryRoot, '.git');
  let st: fs.Stats;
  try {
    st = fs.lstatSync(gitDir);
  } catch {
    return { ok: false, rule: 'git_dir_missing' };
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, rule: 'git_dir_not_plain_directory' };
  const head = readRegular(path.join(gitDir, 'HEAD'));
  if (head === undefined) return { ok: false, rule: 'git_head_unreadable' };
  const line = head.trim();
  if (SHA1.test(line)) return { ok: true, sha: line, ref: null };
  const m = line.match(/^ref: (.+)$/);
  if (m === null || !REF.test(m[1] as string) || (m[1] as string).split('/').includes('..')) return { ok: false, rule: 'git_head_malformed' };
  const ref = m[1] as string;
  const loose = readRegular(path.join(gitDir, ...ref.split('/')));
  if (loose !== undefined) {
    const sha = loose.trim();
    return SHA1.test(sha) ? { ok: true, sha, ref } : { ok: false, rule: 'git_ref_malformed' };
  }
  const packed = readRegular(path.join(gitDir, 'packed-refs'));
  if (packed !== undefined) {
    const hits = packed.split('\n').filter((l) => l.endsWith(` ${ref}`)).map((l) => l.split(' ')[0] as string);
    if (hits.length === 1 && SHA1.test(hits[0] as string)) return { ok: true, sha: hits[0] as string, ref };
    if (hits.length > 1) return { ok: false, rule: 'git_ref_ambiguous' };
  }
  return { ok: false, rule: 'git_ref_missing' };
}

export type CodeDigest = { readonly ok: true; readonly digest: string; readonly files: number } | { readonly ok: false; readonly rule: string };

function listFiles(dir: string, base: string, out: string[]): boolean {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) return false;
    if (e.isDirectory()) {
      if (!listFiles(full, base, out)) return false;
    } else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
    else return false;
  }
  return true;
}

// v1 (legacy, kept for comparison only): digest of package.json and every file under src/ (sorted, path + SHA-256 each).
// Not accepted by the authorization, the gate or the snapshot (see the v2 manifest below). A symlink, a special file or an
// unreadable file refuses the digest.
export function computeCodeDigest(packageRoot: string): CodeDigest {
  const files: string[] = [];
  if (!listFiles(path.join(packageRoot, 'src'), packageRoot, files)) return { ok: false, rule: 'code_tree_unreadable_or_has_link' };
  files.push('package.json');
  files.sort();
  const manifest: Record<string, string> = {};
  for (const f of files) {
    const text = readRegular(path.join(packageRoot, ...f.split('/')));
    if (text === undefined) return { ok: false, rule: 'code_file_unreadable' };
    manifest[f] = createHash('sha256').update(text, 'utf8').digest('hex');
  }
  const canonical = canonicalJson(manifest);
  if (canonical === undefined) return { ok: false, rule: 'code_manifest_not_canonical' };
  return { ok: true, digest: `sha256:${createHash('sha256').update(`phantom-repro/code-digest/v1\n${canonical}`, 'utf8').digest('hex')}`, files: files.length };
}

// G-15 (Human Decision: Candidate-specific eim-v3, eim-v2 preserved): every file that affects generation, read as bytes.
//   src:      packages/candidate-generator/src/*.ts (top level only)
//   fixtures: packages/candidate-generator/fixtures/** (reference, generation requests, static policy)
// Read only. A symlink anywhere, a special file, an unreadable file, more than MAX_GENERATION_FILES files or a deeper
// tree than MAX_GENERATION_DEPTH refuses the whole read. The eim-v2 manifest below is not changed.
const MAX_GENERATION_FILES = 256;
const MAX_GENERATION_DEPTH = 8;
export type GenerationTreeRead =
  | { readonly ok: true; readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[] }
  | { readonly ok: false; readonly rule: string };

export function readCandidateGenerationTree(repositoryRoot: string): GenerationTreeRead {
  const base = 'packages/candidate-generator';
  const out: { path: string; bytes: Uint8Array }[] = [];
  const walk = (relative: string, depth: number, recurse: boolean, onlyTs: boolean): string | undefined => {
    if (depth > MAX_GENERATION_DEPTH) return 'generation_tree_too_deep';
    // noLinkOnPath checks every component but the last; the placeholder leaf makes it check the directory itself.
    if (!noLinkOnPath(repositoryRoot, `${relative}/_`)) return 'generation_tree_has_link';
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(repositoryRoot, ...relative.split('/')), { withFileTypes: true });
    } catch {
      return 'generation_tree_unreadable';
    }
    for (const e of [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const rel = `${relative}/${e.name}`;
      if (e.isSymbolicLink()) return 'generation_tree_has_link';
      if (e.isDirectory()) {
        if (!recurse) return 'generation_tree_unexpected_entry';
        const r = walk(rel, depth + 1, recurse, onlyTs);
        if (r !== undefined) return r;
        continue;
      }
      if (!e.isFile() || (onlyTs && !e.name.endsWith('.ts'))) return 'generation_tree_unexpected_entry';
      const b = readBytes(path.join(repositoryRoot, ...rel.split('/')));
      if (b === undefined) return 'generation_tree_unreadable';
      if (out.length >= MAX_GENERATION_FILES) return 'generation_tree_too_large';
      out.push({ path: rel, bytes: new Uint8Array(b) });
    }
    return undefined;
  };
  const a = walk(`${base}/src`, 0, false, true);
  if (a !== undefined) return { ok: false, rule: a };
  const b = walk(`${base}/fixtures`, 0, true, false);
  if (b !== undefined) return { ok: false, rule: b };
  if (!out.some((x) => x.path.startsWith(`${base}/src/`)) || !out.some((x) => x.path.startsWith(`${base}/fixtures/`))) return { ok: false, rule: 'generation_tree_incomplete' };
  return { ok: true, files: Object.freeze(out) };
}

// --- Execution Integrity Manifest v2 (B2 async boundary hardening) -----------------------------------------
// v1 (computeCodeDigest above) covers only this package's src/ and package.json. What runs is more than that: Task A
// (verifier-core), the third-party runtime dependency it imports, the workspace link that resolves it, the lockfile
// that pins it and the execution authorization policy. v2 binds all of them.
//   TRUST_BOUNDARY entries are part of the digest: any change, addition, removal or link changes or refuses it.
//   EVIDENCE_ONLY entries are recorded in the manifest (development tooling that does not run at execution time:
//   TypeScript, @types/node, tsconfig) but are not part of the digest.
// Digest string: `eim-v2:sha256:<64 hex>`. Any other form (including the v1 `sha256:<hex>`) is refused: there is no
// fallback from v2 to v1.
export const EXECUTION_INTEGRITY_MANIFEST_FORMAT = 'phantom-repro/execution-integrity-manifest/v2' as const;
const V2_DIGEST = /^eim-v2:sha256:[0-9a-f]{64}$/;

// Directories walked completely (only .ts files are allowed inside; anything else is an unexpected file).
export const INTEGRITY_SOURCE_TREES = Object.freeze(['packages/runner-controller/src', 'packages/verifier-core/src'] as const);
// Single files that must exist and are part of the digest.
export const INTEGRITY_FILES = Object.freeze([
  'package.json',
  'package-lock.json',
  'prep-policy.json',
  'packages/runner-controller/package.json',
  'packages/verifier-core/package.json',
] as const);
// Third-party packages imported at execution time: installed version must equal the lockfile and the declaring
// package's exact dependency; their package.json and lib/ are part of the digest.
export const RUNTIME_THIRD_PARTY_DEPENDENCIES = Object.freeze([{ name: 'canonicalize', declaredBy: 'packages/verifier-core/package.json' }] as const);
// Workspace links that resolve an internal package at execution time: must be a symbolic link to exactly this target.
export const INTEGRITY_WORKSPACE_LINKS = Object.freeze([{ link: 'node_modules/@phantom-repro/verifier-core', target: 'packages/verifier-core' }] as const);
export const EVIDENCE_ONLY_LOCKED_PACKAGES = Object.freeze(['node_modules/typescript', 'node_modules/@types/node', 'node_modules/undici-types'] as const);

export type IntegrityDigestVersion = { readonly version: 2 } | { readonly version: 'UNSUPPORTED'; readonly rule: string };

export function parseIntegrityDigest(value: unknown): IntegrityDigestVersion {
  if (typeof value === 'string' && V2_DIGEST.test(value)) return { version: 2 };
  if (typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value)) return { version: 'UNSUPPORTED', rule: 'integrity_digest_v1_not_accepted' };
  return { version: 'UNSUPPORTED', rule: 'integrity_digest_format_unknown' };
}

export interface ManifestEntry {
  readonly path: string;
  readonly role: 'TRUST_BOUNDARY' | 'EVIDENCE_ONLY';
  readonly kind: 'file' | 'workspace_link' | 'locked_package';
  // file: SHA-256 of the bytes; workspace_link: the link target; locked_package: the locked version.
  readonly value: string;
}

export interface ExecutionIntegrityManifest {
  readonly format: typeof EXECUTION_INTEGRITY_MANIFEST_FORMAT;
  readonly entries: readonly ManifestEntry[];
}

export type ManifestResult = { readonly ok: true; readonly manifest: ExecutionIntegrityManifest; readonly digest: string } | { readonly ok: false; readonly rule: string };

function readBytes(file: string): Buffer | undefined {
  try {
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_FILE) return undefined;
    return fs.readFileSync(file);
  } catch {
    return undefined;
  }
}

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

function parseJsonFile(file: string): Record<string, unknown> | undefined {
  const b = readBytes(file);
  if (b === undefined) return undefined;
  try {
    const v: unknown = JSON.parse(b.toString('utf8'));
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

// Every path component under the repository must be a plain directory (no link) except the declared workspace links.
function noLinkOnPath(root: string, relative: string): boolean {
  let current = root;
  for (const part of relative.split('/').slice(0, -1)) {
    current = path.join(current, part);
    try {
      const st = fs.lstatSync(current);
      if (st.isSymbolicLink() || !st.isDirectory()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function computeExecutionIntegrityManifest(repositoryRoot: string): ManifestResult {
  const fail = (rule: string): ManifestResult => ({ ok: false, rule });
  const entries: ManifestEntry[] = [];
  const addFile = (relative: string): string | undefined => {
    if (!noLinkOnPath(repositoryRoot, relative)) return 'integrity_path_has_link';
    const b = readBytes(path.join(repositoryRoot, ...relative.split('/')));
    if (b === undefined) return 'integrity_file_missing_or_not_regular';
    entries.push({ path: relative, role: 'TRUST_BOUNDARY', kind: 'file', value: sha256(b) });
    return undefined;
  };
  for (const tree of INTEGRITY_SOURCE_TREES) {
    const files: string[] = [];
    if (!noLinkOnPath(repositoryRoot, `${tree}/x`) || !listFiles(path.join(repositoryRoot, ...tree.split('/')), repositoryRoot, files)) return fail('integrity_tree_unreadable_or_has_link');
    if (files.length === 0) return fail('integrity_tree_empty');
    for (const f of files.sort()) {
      if (!f.endsWith('.ts')) return fail('integrity_unexpected_file');
      const r = addFile(f);
      if (r !== undefined) return fail(r);
    }
  }
  for (const f of INTEGRITY_FILES) {
    const r = addFile(f);
    if (r !== undefined) return fail(r);
  }
  const lock = parseJsonFile(path.join(repositoryRoot, 'package-lock.json'));
  const lockPackages = lock?.packages;
  if (lock === undefined || lock.lockfileVersion !== 3 || typeof lockPackages !== 'object' || lockPackages === null) return fail('lockfile_unreadable_or_unsupported');
  const locked = lockPackages as Record<string, Record<string, unknown> | undefined>;
  for (const dep of RUNTIME_THIRD_PARTY_DEPENDENCIES) {
    const declaring = parseJsonFile(path.join(repositoryRoot, ...dep.declaredBy.split('/')));
    const declared = (declaring?.dependencies as Record<string, unknown> | undefined)?.[dep.name];
    const lockedVersion = locked[`node_modules/${dep.name}`]?.version;
    const base = `node_modules/${dep.name}`;
    const installed = parseJsonFile(path.join(repositoryRoot, ...base.split('/'), 'package.json'));
    if (typeof declared !== 'string' || typeof lockedVersion !== 'string' || declared !== lockedVersion) return fail('dependency_lock_mismatch');
    if (installed === undefined || installed.name !== dep.name || installed.version !== lockedVersion) return fail('dependency_drift');
    const files: string[] = [];
    if (!noLinkOnPath(repositoryRoot, `${base}/lib/x`) || !listFiles(path.join(repositoryRoot, ...base.split('/'), 'lib'), repositoryRoot, files)) return fail('dependency_tree_unreadable_or_has_link');
    for (const f of [`${base}/package.json`, ...files.sort()]) {
      const r = addFile(f);
      if (r !== undefined) return fail(r);
    }
  }
  for (const w of INTEGRITY_WORKSPACE_LINKS) {
    const link = path.join(repositoryRoot, ...w.link.split('/'));
    let target: string;
    try {
      if (!fs.lstatSync(link).isSymbolicLink()) return fail('workspace_link_not_a_link');
      target = path.relative(repositoryRoot, path.resolve(path.dirname(link), fs.readlinkSync(link))).split(path.sep).join('/');
    } catch {
      return fail('workspace_link_missing');
    }
    if (target !== w.target) return fail('workspace_link_target_mismatch');
    entries.push({ path: w.link, role: 'TRUST_BOUNDARY', kind: 'workspace_link', value: target });
  }
  for (const pkg of EVIDENCE_ONLY_LOCKED_PACKAGES) {
    const v = locked[pkg]?.version;
    entries.push({ path: pkg, role: 'EVIDENCE_ONLY', kind: 'locked_package', value: typeof v === 'string' ? v : 'NOT_LOCKED' });
  }
  const sorted = entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (new Set(sorted.map((e) => e.path)).size !== sorted.length) return fail('integrity_duplicate_entry');
  const manifest: ExecutionIntegrityManifest = Object.freeze({ format: EXECUTION_INTEGRITY_MANIFEST_FORMAT, entries: Object.freeze(sorted.map((e) => Object.freeze(e))) });
  const bound = canonicalJson({ format: manifest.format, entries: sorted.filter((e) => e.role === 'TRUST_BOUNDARY') });
  if (bound === undefined) return fail('integrity_manifest_not_canonical');
  return { ok: true, manifest, digest: `eim-v2:sha256:${sha256(`${EXECUTION_INTEGRITY_MANIFEST_FORMAT}\n${bound}`)}` };
}

// Re-computes the manifest and compares it with an expected digest. Unknown or v1 digests fail closed.
export function verifyExecutionIntegrity(repositoryRoot: string, expectedDigest: unknown): { readonly ok: true } | { readonly ok: false; readonly rule: string } {
  const version = parseIntegrityDigest(expectedDigest);
  if (version.version !== 2) return { ok: false, rule: version.rule };
  const m = computeExecutionIntegrityManifest(repositoryRoot);
  if (!m.ok) return m;
  return m.digest === expectedDigest ? { ok: true } : { ok: false, rule: 'integrity_digest_mismatch' };
}

// Reads the live execution authorization policy itself (the caller does not supply it). It is also in the manifest.
export function readLivePolicy(repositoryRoot: string): unknown {
  return parseJsonFile(path.join(repositoryRoot, 'prep-policy.json'));
}
// Stage 2B r7 audit (Policy identity): the live policy bytes themselves, read once, so that the digest and the parsed
// content come from the same bytes.
export function readLivePolicyBytes(repositoryRoot: string): Buffer | undefined {
  return noLinkOnPath(repositoryRoot, 'prep-policy.json') ? readBytes(path.join(repositoryRoot, 'prep-policy.json')) : undefined;
}

export interface ExecutionContextSnapshot {
  readonly headSha: string;
  // The Execution Integrity Manifest v2 digest (`eim-v2:sha256:...`).
  readonly codeDigest: string;
}

export type SnapshotResult = { readonly ok: true; readonly snapshot: ExecutionContextSnapshot } | { readonly ok: false; readonly rule: string };

// HEAD + Execution Integrity Manifest v2 of the repository (no v1 fallback).
export function snapshotExecutionContext(repositoryRoot: string): SnapshotResult {
  const head = readGitHead(repositoryRoot);
  if (!head.ok) return head;
  const m = computeExecutionIntegrityManifest(repositoryRoot);
  if (!m.ok) return m;
  return { ok: true, snapshot: Object.freeze({ headSha: head.sha, codeDigest: m.digest }) };
}

export function sameSnapshot(a: ExecutionContextSnapshot, b: ExecutionContextSnapshot): boolean {
  return a.headSha === b.headSha && a.codeDigest === b.codeDigest;
}

// Stage 2B preparation (WP4): the guest Agent source is outside eim-v2 (it is not under src/), so a RUNTIME_VALIDATION_1VM
// authorization binds it by its own digest. Exactly the closed file set below (the bootstrap set of
// candidate-lima-transfer.ts, checked by tests), read as bytes; a missing, extra, linked or special entry refuses.
export const GUEST_AGENT_TREE = 'packages/runner-controller/guest-agent' as const;
export const GUEST_AGENT_FILE_NAMES = Object.freeze(['agent', 'join-cgroup.sh', 'main.ts', 'protocol.ts', 'provision-runtime.sh', 'unit-init.sh'] as const);
export type GuestAgentTreeRead =
  | { readonly ok: true; readonly files: readonly { readonly name: string; readonly bytes: Uint8Array }[]; readonly digest: string }
  | { readonly ok: false; readonly rule: string };

export function guestAgentDigestOf(files: readonly { readonly name: string; readonly bytes: Uint8Array }[]): string | undefined {
  const names = files.map((f) => f.name);
  if (names.join(',') !== GUEST_AGENT_FILE_NAMES.join(',')) return undefined;
  const text = canonicalJson({ format: 'phantom-repro/guest-agent-tree/v1', files: files.map((f) => ({ name: f.name, sha256: sha256(Buffer.from(f.bytes)), size: f.bytes.length })) });
  return text === undefined ? undefined : `sha256:${sha256(text)}`;
}

export function readGuestAgentTree(repositoryRoot: string): GuestAgentTreeRead {
  if (!noLinkOnPath(repositoryRoot, `${GUEST_AGENT_TREE}/_`)) return { ok: false, rule: 'guest_agent_tree_has_link' };
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(path.join(repositoryRoot, ...GUEST_AGENT_TREE.split('/')), { withFileTypes: true });
  } catch {
    return { ok: false, rule: 'guest_agent_tree_unreadable' };
  }
  const names = entries.map((e) => e.name).sort();
  if (names.join(',') !== [...GUEST_AGENT_FILE_NAMES].sort().join(',')) return { ok: false, rule: 'guest_agent_tree_not_closed' };
  const files: { name: string; bytes: Uint8Array }[] = [];
  for (const name of GUEST_AGENT_FILE_NAMES) {
    const e = entries.find((x) => x.name === name);
    if (e === undefined || !e.isFile()) return { ok: false, rule: 'guest_agent_tree_not_regular' };
    const b = readBytes(path.join(repositoryRoot, ...GUEST_AGENT_TREE.split('/'), name));
    if (b === undefined) return { ok: false, rule: 'guest_agent_tree_unreadable' };
    files.push({ name, bytes: new Uint8Array(b) });
  }
  const digest = guestAgentDigestOf(files);
  if (digest === undefined) return { ok: false, rule: 'guest_agent_tree_not_closed' };
  return { ok: true, files: Object.freeze(files), digest };
}

// Stage 2B readiness (P0-1): the deterministic synthetic runtime-validation workload, bound by the signed workloadDigest
// (sha256 over its bytes). Not authored yet (runtime_validation_workload_authoring needs the Stage 2B Policy); the path
// is provisional and is fixed by the workload review. Read only; a missing, linked or special file is not a workload.
export const RUNTIME_VALIDATION_WORKLOAD_FILE = 'packages/runner-controller/runtime-validation/workload.mjs' as const;
export function readRuntimeValidationWorkload(repositoryRoot: string): { readonly ok: true; readonly digest: string } | { readonly ok: false; readonly rule: string } {
  const r = readWorkloadAt(repositoryRoot, RUNTIME_VALIDATION_WORKLOAD_FILE);
  return r.ok ? { ok: true, digest: r.digest } : r;
}
function readWorkloadAt(repositoryRoot: string, relative: string): { readonly ok: true; readonly bytes: Buffer; readonly digest: string } | { readonly ok: false; readonly rule: string } {
  if (!noLinkOnPath(repositoryRoot, relative)) return { ok: false, rule: 'workload_absent_or_linked' };
  const b = readBytes(path.join(repositoryRoot, ...relative.split('/')));
  if (b === undefined) return { ok: false, rule: 'workload_absent_or_linked' };
  return { ok: true, bytes: b, digest: `sha256:${createHash('sha256').update(b).digest('hex')}` };
}

// Stage 2B WP3: the authored synthetic workload v1 (contract: runtime-validation-workload.ts). Read only. It is not yet
// the file readiness reads (RUNTIME_VALIDATION_WORKLOAD_FILE): binding it there is a reviewed follow-up (HG-WP3-1).
export const RUNTIME_VALIDATION_WORKLOAD_SOURCE_FILE = 'packages/runner-controller/runtime-validation-workload/workload-v1.mjs' as const;
export function readRuntimeValidationWorkloadSource(repositoryRoot: string): { readonly ok: true; readonly bytes: Buffer; readonly digest: string } | { readonly ok: false; readonly rule: string } {
  return readWorkloadAt(repositoryRoot, RUNTIME_VALIDATION_WORKLOAD_SOURCE_FILE);
}
