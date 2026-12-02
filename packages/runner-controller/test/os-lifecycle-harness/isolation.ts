// B2 limited OS process lifecycle harness: isolation boundary and resource bounds (TEST ONLY, read-only checks).
// The harness writes nothing itself. Its only durable state is the run's ownership journal, which the private run
// registry (src/run-registry.ts) creates inside the isolated root; the registry itself accepts only a test root
// (<realpath(os tmpdir)>/PRIVATE_ROOT_TEST_DIR_PREFIX...) while PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED is false.
// A disposable GitHub-hosted runner is NOT taken as proof of OS isolation: these checks apply on it as well.
import path from 'node:path';
import { PRIVATE_ROOT_TEST_DIR_PREFIX } from '../../src/index.ts';

// Resource bounds of one harness run.
export const HARNESS_LIMITS = Object.freeze({
  // At most this many children at the same time (also the ownership registry bound of the run).
  maxConcurrentProcesses: 2,
  // At most this many start requests in one run.
  maxStartsPerRun: 16,
  maxScenarioTimeoutMs: 10_000,
  maxOutputBytes: 4096,
  // Whole run (virtual time in the synthetic run; a future real run uses the monotonic clock).
  runBudgetMs: 120_000,
  // How long a late resolution (late exit, late start) is awaited after a scenario before it is reported.
  lateResolutionWaitMs: 10_000,
});

export const ROOT_RULES = Object.freeze([
  'root_not_absolute',
  'root_path_traversal',
  'root_unverifiable',
  'root_not_canonical',
  'root_not_under_os_tmpdir',
  'root_prefix_invalid',
  'root_symbolic_link',
  'root_not_directory',
  'root_not_owner',
  'root_not_owner_only',
  'root_overlaps_repository',
  'root_inside_private_evidence',
] as const);
export type RootRule = (typeof ROOT_RULES)[number];

export interface RootProbe {
  tmpdirRealpath(): string;
  realpath(p: string): string;
  lstat(p: string): { readonly isDirectory: boolean; readonly isSymbolicLink: boolean; readonly uid: number; readonly mode: number };
  uid(): number;
  // B2 HS-01 CWD preflight: the device / inode / owner of a directory, read by the entry itself (independent of the
  // binding's injected operations). Optional for the synthetic harness; the HS-01 entry refuses without it.
  identity?(p: string): { readonly dev: string; readonly ino: string; readonly uid: number };
}

export type RootAssessment = { readonly ok: true; readonly root: string } | { readonly ok: false; readonly rules: readonly RootRule[] };

const overlaps = (a: string, b: string) => a === b || a.startsWith(`${b}${path.sep}`) || b.startsWith(`${a}${path.sep}`);

export function assessHarnessRoot(root: unknown, repositoryRoot: string, probe: RootProbe): RootAssessment {
  const rules = new Set<RootRule>();
  if (typeof root !== 'string' || !path.isAbsolute(root)) return { ok: false, rules: ['root_not_absolute'] };
  if (root.split(path.sep).some((s) => s === '..' || s === '.') || path.normalize(root) !== root) rules.add('root_path_traversal');
  if (root.split(path.sep).includes('.phantom-private')) rules.add('root_inside_private_evidence');
  let real: string;
  let tmp: string;
  let st: ReturnType<RootProbe['lstat']>;
  let uid: number;
  try {
    real = probe.realpath(root);
    tmp = probe.tmpdirRealpath();
    st = probe.lstat(root);
    uid = probe.uid();
  } catch {
    rules.add('root_unverifiable');
    return { ok: false, rules: Object.freeze(ROOT_RULES.filter((r) => rules.has(r))) };
  }
  if (real !== root) rules.add('root_not_canonical');
  if (path.dirname(root) !== tmp) rules.add('root_not_under_os_tmpdir');
  if (!path.basename(root).startsWith(PRIVATE_ROOT_TEST_DIR_PREFIX)) rules.add('root_prefix_invalid');
  if (st.isSymbolicLink) rules.add('root_symbolic_link');
  if (!st.isDirectory) rules.add('root_not_directory');
  if (st.uid !== uid) rules.add('root_not_owner');
  if ((st.mode & 0o777) !== 0o700) rules.add('root_not_owner_only');
  if (overlaps(root, repositoryRoot)) rules.add('root_overlaps_repository');
  return rules.size === 0 ? { ok: true, root } : { ok: false, rules: Object.freeze(ROOT_RULES.filter((r) => rules.has(r))) };
}

export const WRITE_TARGET_RULES = Object.freeze(['write_target_not_absolute', 'write_target_traversal', 'write_target_outside_root'] as const);
export type WriteTargetRule = (typeof WRITE_TARGET_RULES)[number];

// Every write a future harness run may make (evidence file, nothing else) must be strictly inside the assessed root.
export function assessWriteTarget(target: unknown, root: string): { readonly ok: true } | { readonly ok: false; readonly rule: WriteTargetRule } {
  if (typeof target !== 'string' || !path.isAbsolute(target)) return { ok: false, rule: 'write_target_not_absolute' };
  if (target.split(path.sep).some((s) => s === '..' || s === '.') || path.normalize(target) !== target) return { ok: false, rule: 'write_target_traversal' };
  const rel = path.relative(root, target);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return { ok: false, rule: 'write_target_outside_root' };
  return { ok: true };
}
