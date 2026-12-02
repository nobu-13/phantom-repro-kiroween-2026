// HD-0036-B1 (WP_D_PRODUCTION_BINDING_B1_CODE_ONLY): the pure decision core of the Lima executable identity (the
// HD-0036-A3 executable provenance item). It judges an observation of the executable file that a caller hands over
// (in the future: a read-only port; here: test data only). It reads no file, hashes no file and starts nothing.
//
// What an observation says: the path the commands use, its real path, the file facts (device, inode, size, mode, owner,
// modification and change times), the SHA-256 of the bytes, every ancestor directory of the real path, and the file
// facts read again right before and right after each start of a command (startChecks).
//
// What the assessment can say: FAIL (the observation contradicts the pin or itself) or NOT_PROVEN. It is never a pass:
//   - the observation is self-reported (observation SELF_REPORTED): any process with the same user's rights can produce
//     a consistent one, and an issued assessment (WeakSet) only says that this module computed it, not that it is true;
//   - the pin is the source constant LIMA_EXECUTABLE_PIN, which is null until a human decision approves its values
//     (lima_executable_pin_not_approved); a caller-supplied pin is used to check consistency only, never as trust;
//   - Node.js starts a program by path (no exec of an already verified open file): the file checked and the file the
//     operating system starts can differ between the check and the start (startTargetIdentity NOT_PROVEN), even when
//     every check before and after matches;
//   - no trusted independent identity is issued in this scope (TRUSTED_EXECUTABLE_IDENTITY_ISSUANCE_AVAILABLE false).
// The audit (reference-probe-evidence-audit.ts) uses the assessment: an identity FAIL is an A10 FAIL; anything else
// leaves A10 NOT_PROVEN for a journal with commands. The authenticity of the Lima executable is a separate question
// from the Node.js runtime archive pin (runtime-pin.ts); this module says nothing about the runtime archive.
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { isSafeAbsolutePath } from './lima-command.ts';

export interface LimaExecutablePin {
  readonly version: string;
  readonly platform: 'darwin-arm64';
  readonly sha256: string;
  readonly bytes: number;
  readonly source: { readonly kind: 'GITHUB_RELEASE' | 'HOMEBREW_BOTTLE'; readonly artifact: string; readonly artifactSha256: string };
  readonly approvalRecord: string;
}
// Not approved: no value is pinned until a human decision records it (HD-0036-B0 section 5, D2).
export const LIMA_EXECUTABLE_PIN: LimaExecutablePin | null = null;
export const TRUSTED_EXECUTABLE_IDENTITY_ISSUANCE_AVAILABLE = false as const;
export const EXECUTABLE_IDENTITY_OBSERVATION_SCHEMA = 'phantom-repro/reference-probe-executable-identity-observation/v1' as const;

export interface FileIdentityFacts {
  readonly dev: number;
  readonly ino: number;
  readonly size: number;
  readonly mode: number;
  readonly uid: number;
  // Nanosecond times as decimal strings (no number precision loss).
  readonly mtimeNs: string;
  readonly ctimeNs: string;
}
export interface AncestorFacts {
  readonly path: string;
  readonly uid: number;
  readonly mode: number;
  readonly symbolicLink: boolean;
}
export interface ExecutableIdentityObservation {
  readonly schema: typeof EXECUTABLE_IDENTITY_OBSERVATION_SCHEMA;
  readonly path: string;
  readonly realPath: string;
  readonly file: FileIdentityFacts;
  readonly symbolicLink: boolean;
  readonly sha256: string;
  readonly ancestors: readonly AncestorFacts[];
  readonly startChecks: readonly { readonly before: FileIdentityFacts; readonly after: FileIdentityFacts }[];
  readonly observedBy: 'TEST_FAKE' | 'PORT_REPORTED';
}
export interface ExecutableIdentityAssessment {
  readonly verdict: 'FAIL' | 'NOT_PROVEN';
  readonly failRules: readonly string[];
  readonly unprovenRules: readonly string[];
  // The path and digest of the observation (undefined when the observation is invalid).
  readonly path: string | undefined;
  readonly sha256: string | undefined;
  readonly provenance: 'NOT_PROVEN';
  readonly startTargetIdentity: 'NOT_PROVEN';
  readonly observation: 'SELF_REPORTED';
  readonly trustedIndependent: false;
  readonly assessmentDigest: string;
}

const HEX64 = /^[0-9a-f]{64}$/;
const NS = /^(0|[1-9][0-9]{0,24})$/;
const FILE_KEYS = 'ctimeNs,dev,ino,mode,mtimeNs,size,uid';
const S_IFMT = 0o170000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const int = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const keys = (v: Record<string, unknown>) => Object.keys(v).sort().join(',');
const ISSUED = new WeakSet<object>();
export function isIssuedExecutableIdentityAssessment(v: unknown): v is ExecutableIdentityAssessment {
  return typeof v === 'object' && v !== null && ISSUED.has(v);
}

// A plain-data snapshot (functions, accessors, symbols, non-integers and cycles are refused; a Proxy is read once).
function snapshot(v: unknown): unknown {
  try {
    const c = canonicalJson(v);
    return c === undefined ? undefined : JSON.parse(c);
  } catch {
    return undefined;
  }
}
function fileFacts(v: unknown): FileIdentityFacts | undefined {
  if (!isPlainDataRecord(v) || keys(v) !== FILE_KEYS) return undefined;
  if (![v.dev, v.ino, v.size, v.mode, v.uid].every(int) || typeof v.mtimeNs !== 'string' || !NS.test(v.mtimeNs) || typeof v.ctimeNs !== 'string' || !NS.test(v.ctimeNs)) return undefined;
  return v as unknown as FileIdentityFacts;
}
const sameFile = (a: FileIdentityFacts, b: FileIdentityFacts) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mode === b.mode && a.uid === b.uid && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
function parseObservation(v: unknown): ExecutableIdentityObservation | undefined {
  const o = snapshot(v);
  if (!isPlainDataRecord(o) || keys(o) !== 'ancestors,file,observedBy,path,realPath,schema,sha256,startChecks,symbolicLink') return undefined;
  if (o.schema !== EXECUTABLE_IDENTITY_OBSERVATION_SCHEMA || !isSafeAbsolutePath(o.path) || !isSafeAbsolutePath(o.realPath) || typeof o.sha256 !== 'string' || !HEX64.test(o.sha256)) return undefined;
  if (typeof o.symbolicLink !== 'boolean' || (o.observedBy !== 'TEST_FAKE' && o.observedBy !== 'PORT_REPORTED') || fileFacts(o.file) === undefined) return undefined;
  if (!Array.isArray(o.ancestors) || o.ancestors.length > 64 || !Array.isArray(o.startChecks) || o.startChecks.length > 1024) return undefined;
  for (const a of o.ancestors) if (!isPlainDataRecord(a) || keys(a) !== 'mode,path,symbolicLink,uid' || !(a.path === '/' || isSafeAbsolutePath(a.path)) || !int(a.uid) || !int(a.mode) || typeof a.symbolicLink !== 'boolean') return undefined;
  for (const c of o.startChecks) if (!isPlainDataRecord(c) || keys(c) !== 'after,before' || fileFacts(c.before) === undefined || fileFacts(c.after) === undefined) return undefined;
  return o as unknown as ExecutableIdentityObservation;
}
function parsePin(v: unknown): LimaExecutablePin | undefined {
  const p = snapshot(v);
  if (!isPlainDataRecord(p) || keys(p) !== 'approvalRecord,bytes,platform,sha256,source,version') return undefined;
  if (typeof p.version !== 'string' || p.platform !== 'darwin-arm64' || typeof p.sha256 !== 'string' || !HEX64.test(p.sha256) || !int(p.bytes) || typeof p.approvalRecord !== 'string') return undefined;
  const s = p.source;
  if (!isPlainDataRecord(s) || keys(s) !== 'artifact,artifactSha256,kind' || (s.kind !== 'GITHUB_RELEASE' && s.kind !== 'HOMEBREW_BOTTLE') || typeof s.artifact !== 'string' || typeof s.artifactSha256 !== 'string' || !HEX64.test(s.artifactSha256)) return undefined;
  return p as unknown as LimaExecutablePin;
}
// The directories from / to the parent of the real path, in order.
function ancestorsOf(realPath: string): string[] {
  const parts = realPath.split('/').slice(1, -1);
  const out = ['/'];
  for (let i = 1; i <= parts.length; i += 1) out.push(`/${parts.slice(0, i).join('/')}`);
  return out;
}

// pin: a candidate pin to check the observation against (consistency only). Only the source constant, once a human
// decision has set it, could ever be the approved pin; it is null in this scope.
export function assessLimaExecutableIdentity(input: { readonly pin: unknown; readonly observation: unknown; readonly runnerUid: unknown }): ExecutableIdentityAssessment {
  const fail = new Set<string>();
  const unproven = new Set<string>(['executable_observation_self_reported', 'start_target_identity_not_proven']);
  const o = parseObservation(input?.observation);
  if (o === undefined) unproven.add('executable_identity_observation_invalid');
  else {
    const f = o.file;
    if (o.symbolicLink || o.path !== o.realPath) fail.add('executable_path_not_real_path');
    if ((f.mode & S_IFMT) !== S_IFREG || (f.mode & 0o111) === 0) fail.add('executable_not_regular_executable_file');
    if ((f.mode & 0o022) !== 0) fail.add('executable_writable_by_group_or_others');
    const expected = ancestorsOf(o.realPath);
    if (o.ancestors.length !== expected.length || o.ancestors.some((a, i) => a.path !== expected[i])) unproven.add('executable_ancestor_chain_incomplete');
    for (const a of o.ancestors) {
      if (a.symbolicLink) fail.add('executable_ancestor_symbolic_link');
      if ((a.mode & S_IFMT) !== S_IFDIR) fail.add('executable_ancestor_not_directory');
      // A sticky directory writable by others (such as /tmp) still lets others create entries: refused as well.
      if ((a.mode & 0o022) !== 0) fail.add('executable_ancestor_writable_by_group_or_others');
    }
    const uid = input?.runnerUid;
    if (!int(uid)) unproven.add('runner_uid_unavailable');
    else if (f.uid === uid || o.ancestors.some((a) => a.uid === uid)) unproven.add('executable_replaceable_by_runner_uid');
    if (o.startChecks.length === 0) unproven.add('executable_start_checks_absent');
    for (const c of o.startChecks) if (!sameFile(c.before, f) || !sameFile(c.after, f)) fail.add('executable_changed_between_checks');
    // The pin: consistency with a candidate pin; trust only from the approved source constant (null here).
    const pin = parsePin(input?.pin);
    if (input?.pin !== undefined && input?.pin !== null && pin === undefined) unproven.add('lima_executable_pin_invalid');
    if (pin !== undefined) {
      if (pin.sha256 !== o.sha256) fail.add('executable_sha256_not_pin');
      if (pin.bytes !== f.size) fail.add('executable_size_not_pin');
    }
    if (LIMA_EXECUTABLE_PIN === null || input?.pin !== LIMA_EXECUTABLE_PIN) unproven.add('lima_executable_pin_not_approved');
  }
  const failRules = Object.freeze([...fail].sort());
  const unprovenRules = Object.freeze([...unproven].sort());
  const body = {
    verdict: failRules.length > 0 ? 'FAIL' as const : 'NOT_PROVEN' as const, failRules, unprovenRules, path: o?.path, sha256: o?.sha256,
    provenance: 'NOT_PROVEN' as const, startTargetIdentity: 'NOT_PROVEN' as const, observation: 'SELF_REPORTED' as const, trustedIndependent: false as const,
  };
  const a = Object.freeze({ ...body, assessmentDigest: `sha256:${createHash('sha256').update(canonicalJson({ ...body, path: body.path ?? '', sha256: body.sha256 ?? '' }) as string).digest('hex')}` });
  ISSUED.add(a);
  return a;
}

// The A10 reasons of an executable identity for the executables a journal names. Never a pass: an issued assessment
// adds its FAIL rules and its NOT_PROVEN rules; anything else is not an identity at all.
export function executableIdentityAuditRules(assessment: unknown, journalExecutables: readonly string[]): { readonly fail: readonly string[]; readonly unproven: readonly string[] } {
  const fail: string[] = [];
  const unproven: string[] = [];
  if (!isIssuedExecutableIdentityAssessment(assessment)) unproven.push('lima_executable_identity_not_issued');
  else {
    if (assessment.path === undefined || journalExecutables.some((e) => e !== assessment.path)) (assessment.path === undefined ? unproven : fail).push('journal_executable_not_identity_path');
    for (const r of assessment.failRules) fail.push(`lima_executable_identity:${r}`);
    for (const r of assessment.unprovenRules) unproven.push(`lima_executable_identity:${r}`);
  }
  return Object.freeze({ fail: Object.freeze(fail), unproven: Object.freeze([...unproven, 'lima_executable_trusted_identity_not_available']) });
}

// --- HD-0036-B2-P1 (WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY): the ROOT_OWNED placement ---------------------------
// The candidate placement of the Lima executable for the Reference Probe: installed by a human outside Kiro (sudo) in a
// tree that root owns, so that the Runner's uid cannot replace the file or any ancestor. This core judges an
// observation of such a placement (TEST: synthetic data; no file is read). The existing Lima host check
// (lima-host-checks.ts, its rule that the executable is owned by the user) is not changed and is not used here: this is a separate judgement for
// the Reference Probe placement only.
// FAIL when the observation contradicts the placement: the file or an ancestor not owned by root (uid 0), writable by
// group or others, a symbolic link, the path not its real path, not a regular executable file, a file that changed
// between the observation and a check before or after a start, a Runner that runs as root (root ownership protects
// nothing then), or a digest or size that differs from a candidate pin.
// NOT_PROVEN always, even when nothing fails: the observation is self-reported; the file Node.js starts by path can
// differ from the file checked (start_target_identity_not_proven, path_based_execution_toctou_not_excluded); root or an
// administrator can still replace it; the distribution source is not authenticated; LIMA_EXECUTABLE_PIN is null. It is
// never a pass, and it is not an A10 input (the audit uses assessLimaExecutableIdentity only).
export interface ExecutablePlacementAssessment {
  readonly verdict: 'FAIL' | 'NOT_PROVEN';
  readonly placement: 'ROOT_OWNED_AS_OBSERVED' | 'NOT_ROOT_OWNED' | 'UNKNOWN';
  readonly failRules: readonly string[];
  readonly unprovenRules: readonly string[];
  readonly startTargetIdentity: 'NOT_PROVEN';
  readonly toctou: 'NOT_EXCLUDED';
  readonly distributionAuthenticity: 'NOT_PROVEN';
  readonly replacementByRoot: 'NOT_EXCLUDED';
  readonly observation: 'SELF_REPORTED';
  readonly trustedIndependent: false;
  readonly assessmentDigest: string;
}
const ISSUED_PLACEMENT = new WeakSet<object>();
export function isIssuedExecutablePlacementAssessment(v: unknown): v is ExecutablePlacementAssessment {
  return typeof v === 'object' && v !== null && ISSUED_PLACEMENT.has(v);
}
export function assessLimaExecutableRootPlacement(input: { readonly pin: unknown; readonly observation: unknown; readonly runnerUid: unknown }): ExecutablePlacementAssessment {
  const fail = new Set<string>();
  const unproven = new Set<string>(['executable_observation_self_reported', 'start_target_identity_not_proven', 'path_based_execution_toctou_not_excluded',
    'replacement_by_root_or_administrator_not_excluded', 'distribution_source_authenticity_not_proven']);
  let placement: ExecutablePlacementAssessment['placement'] = 'UNKNOWN';
  const o = parseObservation(input?.observation);
  if (o === undefined) unproven.add('executable_identity_observation_invalid');
  else {
    const f = o.file;
    if (o.symbolicLink || o.path !== o.realPath) fail.add('executable_path_not_real_path');
    if ((f.mode & S_IFMT) !== S_IFREG || (f.mode & 0o111) === 0) fail.add('executable_not_regular_executable_file');
    if ((f.mode & 0o022) !== 0) fail.add('executable_writable_by_group_or_others');
    if (f.uid !== 0) fail.add('executable_not_root_owned');
    const expected = ancestorsOf(o.realPath);
    if (o.ancestors.length !== expected.length || o.ancestors.some((a, i) => a.path !== expected[i])) unproven.add('executable_ancestor_chain_incomplete');
    for (const a of o.ancestors) {
      if (a.symbolicLink) fail.add('executable_ancestor_symbolic_link');
      if ((a.mode & S_IFMT) !== S_IFDIR) fail.add('executable_ancestor_not_directory');
      if ((a.mode & 0o022) !== 0) fail.add('executable_ancestor_writable_by_group_or_others');
      if (a.uid !== 0) fail.add('executable_ancestor_not_root_owned');
    }
    const uid = input?.runnerUid;
    if (!int(uid)) unproven.add('runner_uid_unavailable');
    else if (uid === 0) fail.add('runner_uid_is_root');
    else if (f.uid === uid || o.ancestors.some((a) => a.uid === uid)) fail.add('executable_replaceable_by_runner_uid');
    if (o.startChecks.length === 0) unproven.add('executable_start_checks_absent');
    for (const c of o.startChecks) if (!sameFile(c.before, f) || !sameFile(c.after, f)) fail.add('executable_changed_between_checks');
    const pin = parsePin(input?.pin);
    if (input?.pin !== undefined && input?.pin !== null && pin === undefined) unproven.add('lima_executable_pin_invalid');
    if (pin !== undefined) {
      if (pin.sha256 !== o.sha256) fail.add('executable_sha256_not_pin');
      if (pin.bytes !== f.size) fail.add('executable_size_not_pin');
    }
    if (LIMA_EXECUTABLE_PIN === null || input?.pin !== LIMA_EXECUTABLE_PIN) unproven.add('lima_executable_pin_not_approved');
    const rootOwned = f.uid === 0 && o.ancestors.length > 0 && o.ancestors.every((a) => a.uid === 0);
    placement = rootOwned ? 'ROOT_OWNED_AS_OBSERVED' : 'NOT_ROOT_OWNED';
  }
  const failRules = Object.freeze([...fail].sort());
  const unprovenRules = Object.freeze([...unproven].sort());
  const body = {
    verdict: failRules.length > 0 ? 'FAIL' as const : 'NOT_PROVEN' as const, placement, failRules, unprovenRules, startTargetIdentity: 'NOT_PROVEN' as const, toctou: 'NOT_EXCLUDED' as const,
    distributionAuthenticity: 'NOT_PROVEN' as const, replacementByRoot: 'NOT_EXCLUDED' as const, observation: 'SELF_REPORTED' as const, trustedIndependent: false as const,
  };
  const a = Object.freeze({ ...body, assessmentDigest: `sha256:${createHash('sha256').update(canonicalJson(body) as string).digest('hex')}` });
  ISSUED_PLACEMENT.add(a);
  return a;
}
