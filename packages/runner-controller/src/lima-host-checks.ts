// Read-only host checks for the Lima backend preflight (B2-P1c). lstat / realpath / stat only: nothing is created,
// changed or executed here. Mirrors the B1 rules (b1_lima_home_check, b1_runtime_home_present): a real directory owned
// by the user with mode 0700, no symbolic link anywhere, and a missing home is never evidence that a VM is gone.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REQUIRED_ISOLATION_LINES, VM_NAME_PATTERN, instanceConfigDigest, isSafeAbsolutePath, renderInstanceConfig } from './lima-command.ts';
import { LIMA_HOME_OWN_ENTRIES, classifyPrivateRuntimeRoot, type DirectoryFact } from './private-runtime-root.ts';

export interface HostChecks {
  limactl(file: string): readonly string[];
  limaHome(dir: string, repositoryRoot: string): readonly string[];
  configDir(dir: string, repositoryRoot: string): readonly string[];
  image(file: string): readonly string[];
  limaHomePresent(dir: string): boolean;
}

const uid = () => os.userInfo().uid;
const within = (child: string, parent: string) => child === parent || child.startsWith(`${parent}${path.sep}`);

function stat(file: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file);
  } catch {
    return undefined;
  }
}

function noSymlinkPath(file: string): boolean {
  try {
    return fs.realpathSync(file) === file;
  } catch {
    return false;
  }
}

function privateDirectory(dir: string, repositoryRoot: string, label: string): string[] {
  const rules: string[] = [];
  if (!isSafeAbsolutePath(dir)) return [`${label}_path_unsafe`];
  const s = stat(dir);
  if (s === undefined) return [`${label}_missing`];
  if (s.isSymbolicLink() || !s.isDirectory()) return [`${label}_not_plain_directory`];
  if (!noSymlinkPath(dir)) rules.push(`${label}_path_has_symlink`);
  if (s.uid !== uid()) rules.push(`${label}_not_owned_by_user`);
  if ((s.mode & 0o777) !== 0o700) rules.push(`${label}_not_owner_only`);
  let repo: string | undefined;
  try {
    repo = fs.realpathSync(repositoryRoot);
  } catch {
    rules.push('repository_root_unreadable');
  }
  if (repo !== undefined && (within(dir, repo) || within(repo, dir))) rules.push(`${label}_overlaps_repository`);
  return rules;
}

export const READ_ONLY_HOST_CHECKS: HostChecks = Object.freeze({
  limactl(file: string): readonly string[] {
    if (!isSafeAbsolutePath(file) || path.basename(file) !== 'limactl') return ['limactl_path_unsafe'];
    const s = stat(file);
    if (s === undefined) return ['limactl_missing'];
    if (s.isSymbolicLink() || !s.isFile()) return ['limactl_not_regular_file'];
    const rules: string[] = [];
    if (!noSymlinkPath(file)) rules.push('limactl_path_has_symlink');
    if (s.uid !== uid()) rules.push('limactl_not_owned_by_user');
    if ((s.mode & 0o022) !== 0) rules.push('limactl_writable_by_others');
    if ((s.mode & 0o100) === 0) rules.push('limactl_not_executable');
    return rules;
  },
  limaHome: (dir: string, repositoryRoot: string) => privateDirectory(dir, repositoryRoot, 'lima_home'),
  configDir: (dir: string, repositoryRoot: string) => privateDirectory(dir, repositoryRoot, 'config_dir'),
  image(file: string): readonly string[] {
    if (!isSafeAbsolutePath(file)) return ['image_path_unsafe'];
    const s = stat(file);
    if (s === undefined) return ['image_missing'];
    if (s.isSymbolicLink() || !s.isFile()) return ['image_not_regular_file'];
    const rules: string[] = [];
    if (!noSymlinkPath(file)) rules.push('image_path_has_symlink');
    if ((s.mode & 0o022) !== 0) rules.push('image_writable_by_others');
    return rules;
  },
  limaHomePresent(dir: string): boolean {
    const s = stat(dir);
    return s !== undefined && !s.isSymbolicLink() && s.isDirectory();
  },
});

// Stage 2B readiness (P0-1): the SHA-256 of a regular file, read in 1 MiB chunks without following a link. Read only;
// undefined when the file is missing, linked, special or unreadable.
export function sha256OfRegularFile(file: string): string | undefined {
  if (!isSafeAbsolutePath(file)) return undefined;
  const s = stat(file);
  if (s === undefined || s.isSymbolicLink() || !s.isFile()) return undefined;
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const hash = createHash('sha256');
    const chunk = Buffer.alloc(1024 * 1024);
    for (;;) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (n === 0) break;
      hash.update(chunk.subarray(0, n));
    }
    return hash.digest('hex');
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* read-only descriptor */ }
  }
}

// --- Stage 2B WP6-3 (HD-0005): Phase A host facts, shared by readiness (Phase A) and the non-authorizing precheck -----
// Read only (lstat / realpath / readdir / one read-only open for a digest) or pure. Nothing here runs Lima, creates,
// changes or deletes anything, or reads a process, network or transport. The pins are parameters: readiness and the
// precheck pass the approved constants; only tests pass synthetic pins (with files in fresh OS temporary directories).

// HDR-07 is not decided: no SHA-256 pin of the Lima 2.2.1 limactl binary exists. Kiro never derives one (the human's
// archive and binary are not read). Without a pin the binary is never VERIFIED (lima_binary_pin_absent).
export const LIMA_BINARY_SHA256_PIN: string | undefined = undefined;
const SHA256_HEX = /^[0-9a-f]{64}$/;

// The limactl file: path, owner, mode and links (READ_ONLY_HOST_CHECKS.limactl), then its SHA-256 against the pin.
export function limaBinaryRules(file: string, pinSha256: string | undefined): readonly string[] {
  const rules = [...READ_ONLY_HOST_CHECKS.limactl(file)];
  if (pinSha256 === undefined) rules.push('lima_binary_pin_absent');
  else if (!SHA256_HEX.test(pinSha256)) rules.push('lima_binary_pin_invalid');
  else if (rules.length === 0) {
    const sha = sha256OfRegularFile(file);
    if (sha === undefined) rules.push('lima_binary_unreadable');
    else if (sha !== pinSha256) rules.push('lima_binary_digest_mismatch');
  }
  return Object.freeze(rules);
}

// The guest image file: path, mode and links (READ_ONLY_HOST_CHECKS.image), the .img name the configuration needs, then
// its SHA-256 against the pin.
export function guestImageRules(file: string, pinSha256: string): readonly string[] {
  const rules = [...READ_ONLY_HOST_CHECKS.image(file)];
  if (rules.length === 0 && !file.endsWith('.img')) rules.push('image_name_not_img');
  if (!SHA256_HEX.test(pinSha256)) rules.push('image_pin_invalid');
  else if (rules.length === 0) {
    const sha = sha256OfRegularFile(file);
    if (sha === undefined) rules.push('image_unreadable');
    else if (sha !== pinSha256) rules.push('image_digest_mismatch');
  }
  return Object.freeze(rules);
}

// The direct entry names of a Lima home (readdir only; no other directory is listed). A missing home is no evidence
// that a VM is gone (B1 rule): it is a rule, never an empty list.
export function readLimaHomeEntries(dir: string): { readonly ok: true; readonly entries: readonly string[] } | { readonly ok: false; readonly rule: string } {
  if (!isSafeAbsolutePath(dir)) return Object.freeze({ ok: false as const, rule: 'lima_home_path_unsafe' });
  const s = stat(dir);
  if (s === undefined) return Object.freeze({ ok: false as const, rule: 'lima_home_missing' });
  if (s.isSymbolicLink() || !s.isDirectory()) return Object.freeze({ ok: false as const, rule: 'lima_home_not_plain_directory' });
  let names: string[];
  try { names = fs.readdirSync(dir).sort(); } catch { return Object.freeze({ ok: false as const, rule: 'lima_home_unreadable' }); }
  if (names.length > 64) return Object.freeze({ ok: false as const, rule: 'lima_home_unexpected_entry' });
  return Object.freeze({ ok: true as const, entries: Object.freeze(names) });
}

// Entries of a Lima home before a run: only Lima's own entries; a VM-named entry is a leftover instance.
export function limaHomeEntryRules(entries: readonly string[]): readonly string[] {
  const rules = new Set<string>();
  for (const n of entries) if (!(LIMA_HOME_OWN_ENTRIES as readonly string[]).includes(n)) rules.add(VM_NAME_PATTERN.test(n) ? 'lima_home_has_instance' : 'lima_home_unexpected_entry');
  return Object.freeze([...rules]);
}

// The Lima home for the precheck (no private root is given or read): a private directory owned by the user, mode 0700,
// no link, outside the repository, at a designated temporary path, holding no instance and nothing unexpected.
export function precheckLimaHomeRules(dir: string, repositoryRoot: string, designated: boolean): readonly string[] {
  const rules = [...READ_ONLY_HOST_CHECKS.limaHome(dir, repositoryRoot)];
  if (!designated) rules.push('lima_home_not_designated_temporary');
  if (rules.length === 0) {
    const e = readLimaHomeEntries(dir);
    if (!e.ok) rules.push(e.rule);
    else rules.push(...limaHomeEntryRules(e.entries));
  }
  return Object.freeze(rules);
}

// One VM, one trial in code, and no leftover trial VM in the Lima home (file system only; Lima is not asked).
export function vmLimitRules(limits: { readonly maxVms: number; readonly maxTrials: number }, limaHome: string): readonly string[] {
  const rules: string[] = [];
  if (limits.maxVms !== 1 || limits.maxTrials !== 1) rules.push('vm_limit_not_one');
  const e = readLimaHomeEntries(limaHome);
  if (!e.ok) rules.push(e.rule);
  else if (e.entries.some((n) => VM_NAME_PATTERN.test(n))) rules.push('leftover_instance_present');
  return Object.freeze(rules);
}

// Static isolation of a configuration text: every required isolation line is present, and its key appears exactly once
// (a second `networks:` / `mounts:` / ... line, or another value, is a mismatch). Pure.
export function instanceConfigIsolationRules(text: string): readonly string[] {
  const lines = text.split('\n');
  const rules: string[] = [];
  for (const required of REQUIRED_ISOLATION_LINES) {
    const key = `${required.slice(0, required.indexOf(':'))}:`;
    const same = lines.filter((l) => l.trimStart().startsWith(key));
    if (!lines.includes(required)) rules.push(`isolation_line_missing:${required}`);
    else if (same.length !== 1) rules.push(`isolation_key_repeated:${key}`);
  }
  return Object.freeze(rules);
}

// The configuration the run would render for this image (nothing is written): its isolation rules and its digest.
export function renderedInstanceConfigCheck(imagePath: string): { readonly rules: readonly string[]; readonly digest: string | undefined } {
  const text = renderInstanceConfig(imagePath);
  if (text === undefined) return Object.freeze({ rules: Object.freeze(['instance_config_unrenderable']), digest: undefined });
  const rules = instanceConfigIsolationRules(text);
  return Object.freeze({ rules, digest: rules.length === 0 ? instanceConfigDigest(text) : undefined });
}

// --- Stage 2B WP6-4A A2 (HD-0007): read-only file identity and ancestor facts for the Phase A / Phase B host binding --
// The identity of a regular file or a directory, never followed through a link (lstat with bigint times). Equal
// identities mean the same inode with the same size and times; they do not prove the content (the digest does) and do
// not close the window between a check and a later use by path (TOCTOU; reported, not claimed).
export interface HostFileIdentity {
  readonly dev: string;
  readonly ino: string;
  readonly size: string;
  readonly mtimeNs: string;
  readonly ctimeNs: string;
  readonly mode: number;
  readonly uid: number;
}
export function hostFileIdentity(file: string): HostFileIdentity | undefined {
  if (!isSafeAbsolutePath(file)) return undefined;
  let s: fs.BigIntStats;
  try { s = fs.lstatSync(file, { bigint: true }); } catch { return undefined; }
  if (s.isSymbolicLink() || !(s.isFile() || s.isDirectory())) return undefined;
  return Object.freeze({ dev: String(s.dev), ino: String(s.ino), size: String(s.size), mtimeNs: String(s.mtimeNs), ctimeNs: String(s.ctimeNs), mode: Number(s.mode), uid: Number(s.uid) });
}

// Every ancestor directory of `file` (its parent up to /) is a plain directory owned by the user or by root and is not
// writable by group or others unless it is sticky (only the owner of an entry may replace it there). This narrows who
// can swap the file between a check and its use; it does not remove the window for the same user.
export function ancestorDirectoryRules(file: string): readonly string[] {
  if (!isSafeAbsolutePath(file)) return Object.freeze(['ancestor_path_unsafe']);
  const rules = new Set<string>();
  let dir = path.dirname(file);
  for (;;) {
    let s: fs.Stats;
    try { s = fs.lstatSync(dir); } catch { rules.add('ancestor_unreadable'); break; }
    if (s.isSymbolicLink() || !s.isDirectory()) rules.add('ancestor_not_plain_directory');
    else {
      if (s.uid !== uid() && s.uid !== 0) rules.add('ancestor_not_owned_by_user_or_root');
      if ((s.mode & 0o022) !== 0 && (s.mode & 0o1000) === 0) rules.add('ancestor_writable_by_others');
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return Object.freeze([...rules]);
}

// Stage 2B preparation (WP5): read-only facts for classifyPrivateRuntimeRoot. Only the root, its direct entries and the
// Lima home are inspected (lstat / realpath / readdir); nothing is created, changed or deleted, and no other directory
// (in particular no unrelated temporary directory) is listed.
function directoryFact(p: string): DirectoryFact {
  const s = stat(p);
  let real: string | undefined;
  try { real = fs.realpathSync(p); } catch { real = undefined; }
  return Object.freeze({ path: p, exists: s !== undefined, isDirectory: s?.isDirectory() === true, isSymbolicLink: s?.isSymbolicLink() === true, realPath: real, uid: s?.uid ?? -1, mode: s?.mode ?? 0 });
}

export function checkPrivateRuntimeRoot(root: string, limaHome: string, repositoryRoot: string): readonly string[] {
  if (!isSafeAbsolutePath(root) || !isSafeAbsolutePath(limaHome)) return Object.freeze(['private_root_or_lima_home_path_unsafe']);
  let repo: string;
  let tmp: string;
  try { repo = fs.realpathSync(repositoryRoot); tmp = fs.realpathSync(os.tmpdir()); } catch { return Object.freeze(['context_unreadable']); }
  const rootFact = directoryFact(root);
  const entries: DirectoryFact[] = [];
  if (rootFact.exists && rootFact.isDirectory && !rootFact.isSymbolicLink) {
    let names: string[];
    try { names = fs.readdirSync(root).sort(); } catch { return Object.freeze(['private_root_unreadable']); }
    if (names.length > 64) return Object.freeze(['private_root_unexpected_entry']);
    for (const n of names) entries.push(directoryFact(path.join(root, n)));
  }
  const limaFact = directoryFact(limaHome);
  let limaEntries: string[] = [];
  if (limaFact.exists && limaFact.isDirectory && !limaFact.isSymbolicLink) {
    try { limaEntries = fs.readdirSync(limaHome).sort(); } catch { return Object.freeze(['lima_home_unreadable']); }
    if (limaEntries.length > 64) return Object.freeze(['lima_home_unexpected_entry']);
  }
  return classifyPrivateRuntimeRoot({ root: rootFact, entries, limaHome: limaFact, limaHomeEntries: limaEntries, repositoryRealPath: repo, homeDir: os.homedir(), userTempDir: tmp, userUid: uid() });
}
