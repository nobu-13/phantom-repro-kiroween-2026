// HD-0034 WP-D1 (WP_D_UNIFIED_READINESS_CODE_ONLY): production readiness of the Reference Probe root layout. Pure: every
// file system fact comes from a read-only fact port supplied by the caller; this module reads nothing, writes nothing,
// opens nothing and starts nothing. The result says what the port reported, never that the real host is safe:
// `osProof` is always NOT_PROVEN_ON_REAL_OS (a port can be wrong, and nothing here can check it).
//
// The five roots of one probe run: registry (private run registry), staging (staging writer), evidence (the private
// Evidence collection), vmConfig (the Lima instance configuration directory) and limaHome (the dedicated LIMA_HOME).
// Each root must be: an absolute normalized path, a plain directory (no symbolic link, also no ancestor link), owned by
// the expected user, owner-only (0700), outside the repository (neither inside it nor containing it), different from
// every other root and not nested in or around another root. The origin decides the name:
//   TEST        every root is a direct child of the OS temporary directory with its own test prefix; the two Lima-side
//               roots (vmConfig, limaHome) of a FAKE Lima may instead be a direct child of /private/tmp (the macOS
//               temporary directory is too long for a Lima socket path; nothing is created there in TEST)
//   PRODUCTION  no root is under the OS temporary directory or a system temporary directory, and no root carries a
//               test prefix
// PRODUCTION only (TEST: the Lima is FAKE): the Lima sockets of the probe VM must fit the macOS sun_path limit: the existing rule of lima-command.ts
// (socketPathFits: <limaHome>/<vm name>/ssh.sock.<16 digits> shorter than UNIX_PATH_MAX 104); the socket name is the
// assumed Lima name (NOT_PROVEN without real Lima).
// A missing fact is a refusal (fail-closed), never a pass.
// HD-0036-A WP-1 (root rule de-duplication): the per-root fact rules (kind, real path, ancestors, owner, mode) are one
// exported function, rootFactRules, used by this layout check and by the Evidence Store core
// (reference-probe-evidence-store.ts); the path form is one exported predicate, isNormalizedAbsolutePath; the probe VM
// name is the one pattern of lima-command.ts (VM_NAME_PATTERN). The rule codes and their order are unchanged.
import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-digest.ts';
import { VM_NAME_PATTERN, socketPathFits } from './lima-command.ts';

export type ReadinessOrigin = 'TEST' | 'PRODUCTION';
export const PRODUCTION_ROOT_ROLES = Object.freeze(['registry', 'staging', 'evidence', 'vmConfig', 'limaHome'] as const);
export type ProductionRootRole = (typeof PRODUCTION_ROOT_ROLES)[number];

// The test prefixes. registry and staging equal PRIVATE_ROOT_TEST_DIR_PREFIX (private-ledger-store.ts) and
// STAGING_ROOT_TEST_DIR_PREFIX (reference-probe-staging-writer.ts); a test pins the equality (no import, so this module
// stays a leaf that reaches no file module).
export const READINESS_TEST_ROOT_PREFIXES: Readonly<Record<ProductionRootRole, string>> = Object.freeze({
  registry: 'phantom-rc-private-root-',
  staging: 'phantom-rc-staging-root-',
  evidence: 'phantom-rc-evidence-root-',
  vmConfig: 'phantom-rc-vm-config-root-',
  limaHome: 'phantom-rc-lima-home-',
});
// System temporary directories (never a production root).
export const SYSTEM_TEMPORARY_ROOTS = Object.freeze(['/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp', '/var/folders', '/private/var/folders'] as const);
// The short parent a TEST run may use for the FAKE Lima-side roots.
export const TEST_SHORT_LIMA_PARENT = '/private/tmp' as const;

// One root as the port observed it (lstat without following, realpath, owner, permission bits, ancestors).
export interface RootFact {
  readonly kind: 'DIRECTORY' | 'FILE' | 'SYMLINK' | 'OTHER' | 'MISSING';
  readonly realPath: string | undefined;
  readonly ownerUid: number | undefined;
  readonly mode: number | undefined;
  // false only when the port checked every ancestor and found no symbolic link.
  readonly ancestorHasLink: boolean | undefined;
}
// The read-only fact port. Production: none is bound in this scope (HA-2b); TEST: a fake from the TEST support module.
export interface ProductionConfigFactPort {
  readonly describe: (absolutePath: string) => RootFact | undefined;
  readonly effectiveUid: () => number | undefined;
  // The real path of the OS temporary directory.
  readonly tmpRoot: () => string | undefined;
}
export interface ProductionConfigInput {
  readonly origin: ReadinessOrigin;
  readonly repositoryRoot: string;
  readonly roots: Readonly<Record<ProductionRootRole, string>>;
  // The probe VM name (Execution Binding executionVmName), for the socket path length.
  readonly vmName: string;
}
export interface ProductionConfigCheck {
  readonly status: 'READY_FROM_PORT_FACTS' | 'REFUSED';
  readonly origin: ReadinessOrigin;
  readonly rules: readonly string[];
  // sha256 of the canonical root layout (roles and paths); private, never in a public summary.
  readonly layoutDigest: string | undefined;
  // Rules that do not apply to the origin (TEST: the Lima is FAKE, so the socket path length of a real Lima home is
  // not checked; it is checked for PRODUCTION only).
  readonly notApplicable: readonly string[];
  readonly osFactSource: 'PORT_REPORTED';
  readonly osProof: 'NOT_PROVEN_ON_REAL_OS';
}

const ISSUED = new WeakSet<object>();
export function isIssuedProductionConfigCheck(v: unknown): v is ProductionConfigCheck {
  return typeof v === 'object' && v !== null && ISSUED.has(v);
}

// An absolute normalized path: starts with "/", no trailing "/", no empty, "." or ".." segment, no NUL or line break.
export function isNormalizedAbsolutePath(p: unknown): p is string {
  return typeof p === 'string' && p.length > 1 && p.startsWith('/') && !p.endsWith('/') && !p.includes('//') && !p.split('/').some((s) => s === '.' || s === '..') && !/[\0\n\r]/.test(p);
}
const isNormalizedAbsolute = isNormalizedAbsolutePath;
const inside = (child: string, parent: string) => child === parent || child.startsWith(`${parent}/`);
const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);

function rootRules(role: ProductionRootRole, root: unknown, origin: ReadinessOrigin, port: ProductionConfigFactPort, uid: number | undefined, tmp: string | undefined, repo: string | undefined): string[] {
  const out: string[] = [];
  const r = (rule: string) => out.push(`${role}:${rule}`);
  if (!isNormalizedAbsolute(root)) { r('root_not_normalized_absolute'); return out; }
  // The origin decides the name, before any fact is asked.
  const parent = parentOf(root);
  const limaSide = role === 'limaHome' || role === 'vmConfig';
  const testName = tmp !== undefined && (parent === tmp || (limaSide && parent === TEST_SHORT_LIMA_PARENT)) && baseOf(root).startsWith(READINESS_TEST_ROOT_PREFIXES[role]);
  const anyTestPrefix = Object.values(READINESS_TEST_ROOT_PREFIXES).some((p) => baseOf(root).startsWith(p));
  if (tmp === undefined) r('tmp_root_fact_unavailable');
  else if (origin === 'TEST' && !testName) r('test_origin_requires_test_root');
  else if (origin === 'PRODUCTION' && (anyTestPrefix || inside(root, tmp) || SYSTEM_TEMPORARY_ROOTS.some((t) => inside(root, t)))) r('test_root_in_production');
  if (repo !== undefined && (inside(root, repo) || inside(repo, root))) r('root_overlaps_repository');
  let fact: RootFact | undefined;
  try {
    fact = port.describe(root);
  } catch {
    fact = undefined;
  }
  for (const rule of rootFactRules(root, fact, uid)) r(rule);
  return out;
}

// The rules over one root's reported fact (shared by the layout check and the Evidence Store core). A missing or
// malformed fact is root_fact_unavailable and nothing else is judged.
export function rootFactRules(root: string, fact: unknown, uid: number | undefined): readonly string[] {
  const out: string[] = [];
  if (fact === undefined || typeof fact !== 'object' || fact === null) return Object.freeze(['root_fact_unavailable']);
  const f = fact as RootFact;
  if (f.kind === 'MISSING') out.push('root_missing');
  else if (f.kind === 'SYMLINK') out.push('root_is_symlink');
  else if (f.kind !== 'DIRECTORY') out.push('root_not_directory');
  if (f.realPath !== root) out.push('root_path_has_symlink');
  if (f.ancestorHasLink !== false) out.push('root_ancestor_link_or_unknown');
  if (uid === undefined || f.ownerUid !== uid) out.push('root_not_owned_by_user');
  if (typeof f.mode !== 'number' || (f.mode & 0o777) !== 0o700) out.push('root_not_owner_only');
  return Object.freeze(out);
}

// Checks the root layout of one probe run. The port is asked only for the roots that pass the name rules' form check.
export function checkProductionConfig(input: ProductionConfigInput, port: ProductionConfigFactPort | undefined): ProductionConfigCheck {
  const rules: string[] = [];
  const origin = input?.origin;
  const finish = (layoutDigest: string | undefined): ProductionConfigCheck => {
    const c = Object.freeze({
      status: rules.length === 0 ? 'READY_FROM_PORT_FACTS' as const : 'REFUSED' as const,
      origin: origin === 'PRODUCTION' ? 'PRODUCTION' as const : 'TEST' as const,
      rules: Object.freeze([...new Set(rules)]),
      layoutDigest,
      notApplicable: Object.freeze(origin === 'PRODUCTION' ? [] : ['limaHome:socket_path_length:fake_lima']),
      osFactSource: 'PORT_REPORTED' as const,
      osProof: 'NOT_PROVEN_ON_REAL_OS' as const,
    });
    ISSUED.add(c);
    return c;
  };
  if (origin !== 'TEST' && origin !== 'PRODUCTION') { rules.push('origin_invalid'); return finish(undefined); }
  if (port === undefined || typeof port !== 'object' || typeof port.describe !== 'function' || typeof port.effectiveUid !== 'function' || typeof port.tmpRoot !== 'function') {
    rules.push('fact_port_absent');
    return finish(undefined);
  }
  const roots = input.roots;
  if (typeof roots !== 'object' || roots === null || Object.keys(roots).sort().join(',') !== [...PRODUCTION_ROOT_ROLES].sort().join(',')) {
    rules.push('roots_not_closed');
    return finish(undefined);
  }
  const ask = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };
  const uid = ask(port.effectiveUid);
  const tmp = ask(port.tmpRoot);
  if (!(typeof uid === 'number' && Number.isSafeInteger(uid) && uid >= 0)) rules.push('effective_uid_unavailable');
  const tmpOk = isNormalizedAbsolute(tmp) ? tmp : undefined;
  const repo = isNormalizedAbsolute(input.repositoryRoot) ? input.repositoryRoot : undefined;
  if (repo === undefined) rules.push('repository_root_invalid');
  for (const role of PRODUCTION_ROOT_ROLES) rules.push(...rootRules(role, roots[role], origin, port, typeof uid === 'number' ? uid : undefined, tmpOk, repo));
  // Distinct and never nested.
  for (let i = 0; i < PRODUCTION_ROOT_ROLES.length; i += 1)
    for (let j = i + 1; j < PRODUCTION_ROOT_ROLES.length; j += 1) {
      const a = PRODUCTION_ROOT_ROLES[i] as ProductionRootRole;
      const b = PRODUCTION_ROOT_ROLES[j] as ProductionRootRole;
      const pa = roots[a];
      const pb = roots[b];
      if (typeof pa === 'string' && typeof pb === 'string' && (inside(pa, pb) || inside(pb, pa))) rules.push(`roots_overlap:${a}:${b}`);
    }
  // The default Lima home is never the probe's.
  if (typeof roots.limaHome === 'string' && baseOf(roots.limaHome) === '.lima') rules.push('limaHome:lima_home_is_default');
  if (typeof input.vmName !== 'string' || !VM_NAME_PATTERN.test(input.vmName)) rules.push('vm_name_invalid');
  else if (origin === 'PRODUCTION' && typeof roots.limaHome === 'string' && !socketPathFits(roots.limaHome, input.vmName)) rules.push('limaHome:socket_path_too_long');
  const layout = canonicalJson({ origin, roots: { ...roots } });
  return finish(layout === undefined ? undefined : `sha256:${createHash('sha256').update(layout, 'utf8').digest('hex')}`);
}

// The fail-closed reading of a production precondition: only an empty array of rules passes; anything else (absent,
// not an array, a non-string entry, any rule) refuses.
export function productionPreconditionHolds(rules: unknown): boolean {
  return Array.isArray(rules) && rules.length === 0;
}
