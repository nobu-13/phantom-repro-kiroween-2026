// Stage 2B preparation (WP5, H-04): the private runtime root and the Lima home of a RUNTIME_VALIDATION_1VM run, as a
// pure decision over facts that lima-host-checks.ts collects read-only (lstat / realpath / readdir). Nothing is created,
// changed or deleted here, and nothing outside the two given paths is inspected.
//   root      absolute, normalized, no symlink on the path, a real directory owned by the user, mode 0700; outside the
//             repository (neither contains the other); not in a cloud-synchronized folder (iCloud Desktop & Documents,
//             iCloud Drive, CloudStorage providers, Dropbox, OneDrive, Google Drive); not a shared or temporary location
//             (/, the home itself, /Users/Shared, /tmp, /var/tmp, the user temporary directory); only the closed layout
//             (ledger, registry, raw, stage, configs), each a 0700 directory of the user (no collision with other data).
//   limaHome  absolute, a real 0700 directory of the user, not the shared default ~/.lima, not inside the root's
//             repository, short enough for the VM sockets.
//   cleanup   only explicitly owned targets: a path inside root / limaHome, or a VM name in the run's owned set.
import { isSafeAbsolutePath, socketPathFits, VM_NAME_PATTERN } from './lima-command.ts';

export const PRIVATE_ROOT_LAYOUT = Object.freeze(['configs', 'ledger', 'raw', 'registry', 'stage'] as const);
export const CLOUD_SYNCED_HOME_FOLDERS = Object.freeze(['Desktop', 'Documents', 'Library/Mobile Documents', 'Library/CloudStorage', 'Dropbox', 'OneDrive', 'Google Drive', 'iCloud Drive'] as const);
export const SHARED_OR_TEMPORARY_ROOTS = Object.freeze(['/', '/Users/Shared', '/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp', '/var/folders', '/private/var/folders'] as const);
const LONGEST_VM_NAME = 'prc-0123456789abcdef';

// Two directory classes with separate rules (Human Decision H-04 / Stage 2B final gate):
export const DIRECTORY_CLASSES = Object.freeze({
  PRIVATE_DATA_ROOT: Object.freeze({
    location: 'repository-external, human-chosen, never temporary or cloud-synchronized',
    ownership: 'the operator uid, mode 0700, each layout directory 0700',
    lifecycle: 'persistent across runs: ledger, registry (consumed nonces), raw output, staging, VM configs',
    cleanup: 'never deleted by the Runner; only appended (ledger, registry) or written once (raw, configs); retention is a human decision',
  }),
  LIMA_HOME: Object.freeze({
    location: 'the designated temporary directory /private/tmp/prv2b or /private/tmp/prv2b-<id> (short for the VM sockets)',
    ownership: 'the operator uid, mode 0700',
    lifecycle: 'per run: created by the human before the run, empty of instances at preflight, lost at reboot',
    cleanup: 'the Runner deletes only the VM instances it created and recorded (ledger + ownership journal); the directory itself is removed by the human',
  }),
});
export const LIMA_HOME_PATTERN = /^\/private\/tmp\/prv2b(?:-[a-z0-9]{1,12})?$/;
// Entries Lima itself keeps in its home; anything else is foreign data (a shared-home collision).
export const LIMA_HOME_OWN_ENTRIES = Object.freeze(['_config', '_networks'] as const);

export interface DirectoryFact {
  readonly path: string;
  readonly exists: boolean;
  readonly isDirectory: boolean;
  readonly isSymbolicLink: boolean;
  readonly realPath: string | undefined;
  readonly uid: number;
  readonly mode: number;
}

export interface PrivateRootFacts {
  readonly root: DirectoryFact;
  readonly entries: readonly DirectoryFact[];
  readonly limaHome: DirectoryFact;
  // Direct entries of the Lima home (names only): at the RUN preflight it must hold no instance.
  readonly limaHomeEntries: readonly string[];
  readonly repositoryRealPath: string;
  readonly homeDir: string;
  readonly userTempDir: string;
  readonly userUid: number;
}

const within = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`);
const strictlyWithin = (child: string, parent: string) => child !== parent && within(child, parent);

function directoryRules(f: DirectoryFact, uid: number, label: string): string[] {
  if (!isSafeAbsolutePath(f.path)) return [`${label}_path_unsafe`];
  if (!f.exists) return [`${label}_missing`];
  const rules: string[] = [];
  if (f.isSymbolicLink || !f.isDirectory) rules.push(`${label}_not_plain_directory`);
  if (f.realPath !== f.path) rules.push(`${label}_path_has_symlink`);
  if (f.uid !== uid) rules.push(`${label}_not_owned_by_user`);
  if ((f.mode & 0o7777) !== 0o700) rules.push(`${label}_not_owner_only`);
  return rules;
}

export function classifyPrivateRuntimeRoot(f: PrivateRootFacts): readonly string[] {
  const rules: string[] = [];
  const root = f.root.path;
  rules.push(...directoryRules(f.root, f.userUid, 'private_root'));
  if (!isSafeAbsolutePath(f.homeDir) || !isSafeAbsolutePath(f.repositoryRealPath)) return Object.freeze(['context_path_unsafe']);
  if (within(root, f.repositoryRealPath) || within(f.repositoryRealPath, root)) rules.push('private_root_overlaps_repository');
  for (const c of CLOUD_SYNCED_HOME_FOLDERS) if (within(root, `${f.homeDir}/${c}`)) rules.push('private_root_in_cloud_synchronized_folder');
  if (root === f.homeDir || within(f.homeDir, root)) rules.push('private_root_is_or_contains_home');
  for (const s of [...SHARED_OR_TEMPORARY_ROOTS, f.userTempDir]) if (s === '/' ? root === '/' : within(root, s)) rules.push('private_root_shared_or_temporary');
  // Closed layout: only the expected directories, each owner-only; a missing one is created by the human (runbook).
  const names = new Set<string>();
  for (const e of f.entries) {
    const name = e.path.startsWith(`${root}/`) ? e.path.slice(root.length + 1) : '';
    if (!(PRIVATE_ROOT_LAYOUT as readonly string[]).includes(name)) { rules.push('private_root_unexpected_entry'); continue; }
    names.add(name);
    rules.push(...directoryRules(e, f.userUid, `private_root_${name}`));
  }
  for (const n of PRIVATE_ROOT_LAYOUT) if (!names.has(n)) rules.push(`private_root_${n}_missing`);
  // The Lima home: its own short owner-only directory, never the user's default ~/.lima, never inside the repository.
  rules.push(...directoryRules(f.limaHome, f.userUid, 'lima_home'));
  const lh = f.limaHome.path;
  if (lh === `${f.homeDir}/.lima` || within(lh, `${f.homeDir}/.lima`)) rules.push('lima_home_is_user_default');
  if (within(lh, f.repositoryRealPath) || within(f.repositoryRealPath, lh)) rules.push('lima_home_overlaps_repository');
  if (within(lh, root) || within(root, lh)) rules.push('lima_home_overlaps_private_root');
  for (const c of CLOUD_SYNCED_HOME_FOLDERS) if (within(lh, `${f.homeDir}/${c}`)) rules.push('lima_home_in_cloud_synchronized_folder');
  if (isSafeAbsolutePath(lh) && !socketPathFits(lh, LONGEST_VM_NAME)) rules.push('lima_home_socket_path_too_long');
  if (!LIMA_HOME_PATTERN.test(lh)) rules.push('lima_home_not_designated_temporary');
  for (const n of f.limaHomeEntries) {
    if ((LIMA_HOME_OWN_ENTRIES as readonly string[]).includes(n)) continue;
    rules.push(VM_NAME_PATTERN.test(n) ? 'lima_home_has_instance' : 'lima_home_unexpected_entry');
  }
  return Object.freeze([...new Set(rules)]);
}

// Cleanup is restricted to what this run owns: a VM name it derived and recorded, or a path strictly inside its own
// private root or Lima home. Anything else (another VM, an unrelated temporary directory, the root itself) is refused.
export function isOwnedCleanupTarget(target: { readonly kind: 'vm'; readonly name: string } | { readonly kind: 'path'; readonly path: string },
  owned: { readonly root: string; readonly limaHome: string; readonly vmNames: ReadonlySet<string> }): boolean {
  if (target.kind === 'vm') return VM_NAME_PATTERN.test(target.name) && owned.vmNames.has(target.name);
  return isSafeAbsolutePath(target.path) && !target.path.split('/').includes('..') && (strictlyWithin(target.path, owned.root) || strictlyWithin(target.path, owned.limaHome));
}
