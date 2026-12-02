// HD-0036-B2-P2 (P2D): the real file system trial of the Evidence Writer: its cases, failure injections, preflight,
// Human Authorization Gate, evidence collection and post-trial plan. PREPARATION ONLY: REAL_FS_TEST_AUTHORIZED is a literal
// false; runRealFsTrial refuses before anything else, and even past it the production port of the binding is refused by
// its own constant (REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED false). No CLI argument, environment variable or caller value
// changes either (this file reads none). This file imports no file system, OS or process module and is not a test file
// (no ".test.ts"): npm test never runs it; only wp-d-real-fs-trial-plan.test.ts imports it, with the in-memory fake.
//
// Each case body runs against a TrialContext. With the fake (the only context in this scope) it verifies the contract
// that a fake can show. The real-OS property of each case (realOs) is what only a real trial can show; it stays NOT_RUN.
import { openProductionEvidenceStorePortV31 } from '../../src/reference-probe-evidence-fs-binding.ts';
import { storeEvidenceArtifactV31, type EvidenceStorePortV31 } from '../../src/reference-probe-evidence-store.ts';
import { decideLifecycleStartV2, expectedLifecycleRoot, nextLifecycleEvent, type LifecycleEventFile } from '../../src/reference-probe-lifecycle.ts';
import { appendLifecycleEventFile, decideRunRegistration, persistHumanGate } from '../../src/reference-probe-lifecycle-writer.ts';

export const REAL_FS_TEST_AUTHORIZED = false as const;
export const REAL_FS_TRIAL_STATUS = 'NOT_RUN' as const;
// What a fake can inject (the in-memory syscall table of test/support/evidence-fs-fake.ts reads this shape).
export interface TrialFakeInjection {
  readonly fail?: Readonly<Record<string, { readonly code: string; readonly nth?: number | 'every'; readonly path?: string }>>;
  readonly maxWrite?: number;
  readonly spaceLeft?: number;
  readonly quotaLeft?: number;
  readonly readFailAfter?: number;
  readonly closeThrows?: 'file' | 'root' | 'read' | 'all';
  readonly dirSyncCode?: string;
}
// The race actions a context offers (fake: tree operations; real: an operator procedure, never automated here).
export interface TrialActions {
  readonly replaceRoot: () => void;
  readonly rootToLink: () => void;
  readonly decoyRoot: () => void;
  readonly restoreRoot: () => void;
  readonly competitor: (key: string) => void;
  readonly flip: (key: string) => void;
  readonly removeLifecycleDirectory: () => void;
  readonly files: () => readonly LifecycleEventFile[];
  readonly rootIdentity: () => { readonly dev: number; readonly ino: number };
}
export interface TrialContext {
  readonly origin: 'TEST';
  readonly port: EvidenceStorePortV31;
  // The run's lifecycle directory (the store root) and the evidence root it lies under (HD-0036-B2-P2-A2: RF16 states it).
  readonly root: string;
  readonly evidenceRoot: string;
  // Runs the action once before the n-th call of a syscall (fake: a hook; real: not available).
  readonly at: (op: string, nth: number, action: () => void) => void;
  readonly actions: TrialActions;
  readonly openDescriptors: () => number;
}
// detail: the raw answers a composite case judged (checked independently by the test, so a case cannot force its outcome).
export interface TrialObservation { readonly outcome: string; readonly rules: readonly string[]; readonly descriptorsLeft: number; readonly detail?: Readonly<Record<string, string | number | boolean>> }
export interface RealFsTrialCase {
  readonly id: string;
  readonly title: string;
  readonly fake: TrialFakeInjection;
  // The fail-closed outcome the case must end in.
  readonly expected: string;
  // What the fake can show / what only a real trial can show / how the real trial would inject the failure.
  readonly fakeContract: string;
  readonly realOs: string;
  readonly realInjection: string;
  readonly realTestable: 'YES_WITH_SEPARATE_APPROVAL' | 'NEEDS_DISK_IMAGE' | 'NEEDS_SECOND_PROCESS' | 'NEEDS_SIGNAL_APPROVAL' | 'NOT_INDUCIBLE_ON_STOCK_MACOS';
  readonly run: (ctx: TrialContext) => TrialObservation;
}

const KEY = '0000000000.json';
const BYTES = new TextEncoder().encode('{"synthetic":"real fs trial evidence"}\n');
const RUN = 'rp-ctl-plain-0001';
const NONCE = `sha256:${'5'.repeat(64)}`;
const WD = 'c'.repeat(32);
const BOOT = '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B';
const START = { runId: RUN, nonceDigest: NONCE, watchdogSession: WD, bootSessionId: BOOT, watchdogMonoMs: 1 };
const storeOnce = (ctx: TrialContext): TrialObservation => {
  const r = storeEvidenceArtifactV31({ root: ctx.root, key: KEY, bytes: BYTES }, ctx.port);
  return Object.freeze({ outcome: r.state, rules: r.rules, descriptorsLeft: ctx.openDescriptors() });
};
const watchStarted = () => decideLifecycleStartV2({ files: [], directory: 'ABSENT', origin: 'TEST', runRegistration: 'NOT_REGISTERED', ...START } as never);

export const REAL_FS_TRIAL_CASES: readonly RealFsTrialCase[] = Object.freeze([
  { id: 'RF01', title: 'Root replaced between describe and open', fake: {}, expected: 'FAILED_ROOT_OPEN_IDENTITY', realTestable: 'NEEDS_SECOND_PROCESS',
    fakeContract: 'the opened root identity is compared with the described one; the handle is closed once', realOs: 'the race window on APFS and whether a second process can hit it',
    realInjection: 'a second process renames the root and creates a new directory in its place while the store runs (timing not controllable)',
    run: (c) => { c.at('open', 1, c.actions.replaceRoot); return storeOnce(c); } },
  { id: 'RF02', title: 'Root swapped for a symbolic link at open', fake: {}, expected: 'REFUSED_ROOT', realTestable: 'NEEDS_SECOND_PROCESS',
    fakeContract: 'O_NOFOLLOW on the root open refuses a final link', realOs: 'ELOOP of open(O_DIRECTORY | O_NOFOLLOW) on macOS for a link to a directory',
    realInjection: 'replace the root by a link to a directory between describe and open', run: (c) => { c.at('open', 1, c.actions.rootToLink); return storeOnce(c); } },
  { id: 'RF03', title: 'ABA replacement of the root (decoy before, original back after)', fake: {}, expected: 'NOT_DETECTED_RECEIPTED_WITH_DECOY_IDENTITY', realTestable: 'NEEDS_SECOND_PROCESS',
    fakeContract: 'the store cannot detect it: the receipt names the decoy root (NOT_PROVEN)', realOs: 'the same on a real OS (no handle-relative open in Node.js)',
    realInjection: 'swap a decoy owner-only directory in before the store and the original back after it',
    run: (c) => {
      const before = c.actions.rootIdentity();
      c.actions.decoyRoot();
      const r = storeEvidenceArtifactV31({ root: c.root, key: KEY, bytes: BYTES }, c.port);
      c.actions.restoreRoot();
      const decoy = r.receipt !== undefined && r.receipt.rootIdentity.ino !== before.ino;
      return Object.freeze({ outcome: r.state === 'RECEIPTED' && decoy ? 'NOT_DETECTED_RECEIPTED_WITH_DECOY_IDENTITY' : r.state, rules: r.rules, descriptorsLeft: c.openDescriptors(),
        detail: Object.freeze({ state: r.state, receiptRootIno: r.receipt?.rootIdentity.ino ?? -1, originalRootIno: before.ino, pathResolution: r.receipt?.pathResolution ?? 'NONE' }) });
    } },
  { id: 'RF04', title: 'Entry created by a competitor at create time', fake: {}, expected: 'REFUSED_EXISTS', realTestable: 'NEEDS_SECOND_PROCESS',
    fakeContract: 'O_CREAT | O_EXCL never replaces an entry', realOs: 'EEXIST of O_CREAT | O_EXCL on APFS for a file and for a dangling link',
    realInjection: 'a second process creates the key between the entry check and the create', run: (c) => { c.at('open', 2, () => c.actions.competitor(KEY)); return storeOnce(c); } },
  { id: 'RF05', title: 'Partial write (no progress)', fake: { maxWrite: 0 }, expected: 'FAILED_SHORT_WRITE', realTestable: 'NOT_INDUCIBLE_ON_STOCK_MACOS',
    fakeContract: 'a write that makes no progress ends as SHORT_WRITE with residue', realOs: 'short writes on a regular APFS file (not inducible without a fault-injecting file system)',
    realInjection: 'none on stock macOS', run: storeOnce },
  { id: 'RF06', title: 'Disk full', fake: { spaceLeft: 10 }, expected: 'FAILED_DISK_FULL', realTestable: 'NEEDS_DISK_IMAGE',
    fakeContract: 'ENOSPC is DISK_FULL with the bytes written; the partial entry is left for the operator', realOs: 'ENOSPC timing on a full APFS volume; what is on disk after it',
    realInjection: 'a small dedicated disk image filled to a known free size, the root on it (hdiutil; a separate approval)', run: storeOnce },
  { id: 'RF07', title: 'Quota exceeded', fake: { quotaLeft: 7 }, expected: 'FAILED_QUOTA_EXCEEDED', realTestable: 'NOT_INDUCIBLE_ON_STOCK_MACOS',
    fakeContract: 'EDQUOT is QUOTA_EXCEEDED', realOs: 'user quotas on APFS (not configured on a stock macOS client)', realInjection: 'none on stock macOS', run: storeOnce },
  { id: 'RF08', title: 'File sync fails', fake: { fail: { fsync: { code: 'EIO', nth: 1 } } }, expected: 'FAILED_FILE_SYNC', realTestable: 'NOT_INDUCIBLE_ON_STOCK_MACOS',
    fakeContract: 'a failed fsync ends before the close', realOs: 'whether libuv used F_FULLFSYNC, F_BARRIERFSYNC or fsync (not observable from Node.js)', realInjection: 'none', run: storeOnce },
  { id: 'RF09', title: 'File close result unknown', fake: { closeThrows: 'file' }, expected: 'FAILED_FILE_CLOSE', realTestable: 'NOT_INDUCIBLE_ON_STOCK_MACOS',
    fakeContract: 'a throwing close is UNKNOWN, never retried, no receipt', realOs: 'close(2) EIO / EINTR semantics on macOS', realInjection: 'none', run: storeOnce },
  { id: 'RF10', title: 'Directory sync fails', fake: { dirSyncCode: 'EIO' }, expected: 'FAILED_DIR_SYNC', realTestable: 'YES_WITH_SEPARATE_APPROVAL',
    fakeContract: 'a failed directory sync ends the store', realOs: 'whether fsyncSync on a directory descriptor succeeds on APFS at all, and its effect (only the call result is observable)',
    realInjection: 'no injection: record the real answer of the directory sync', run: storeOnce },
  { id: 'RF11', title: 'Read back fails in the middle', fake: { readFailAfter: 4 }, expected: 'FAILED_READBACK', realTestable: 'NOT_INDUCIBLE_ON_STOCK_MACOS',
    fakeContract: 'the read handle is closed once and its close is stated; no receipt', realOs: 'EIO in readSync on APFS', realInjection: 'none', run: storeOnce },
  { id: 'RF12', title: 'Read back close fails', fake: { closeThrows: 'read' }, expected: 'FAILED_READBACK_CLOSE', realTestable: 'NOT_INDUCIBLE_ON_STOCK_MACOS',
    fakeContract: 'a read back close that is not CLOSED gives no receipt', realOs: 'close(2) failure', realInjection: 'none', run: storeOnce },
  { id: 'RF13', title: 'Root close fails', fake: { closeThrows: 'root' }, expected: 'FAILED_ROOT_CLOSE', realTestable: 'NOT_INDUCIBLE_ON_STOCK_MACOS',
    fakeContract: 'no receipt without the root close', realOs: 'close(2) failure', realInjection: 'none', run: storeOnce },
  { id: 'RF14', title: 'Digest mismatch (bytes changed after the directory sync)', fake: {}, expected: 'FAILED_DIGEST_MISMATCH', realTestable: 'NEEDS_SECOND_PROCESS',
    fakeContract: 'the read back digest is compared with the bytes in memory', realOs: 'a same-user process changing the entry in that window', realInjection: 'a second process rewrites one byte',
    run: (c) => { c.at('open', 3, () => c.actions.flip(KEY)); return storeOnce(c); } },
  { id: 'RF15', title: 'Lifecycle directory vanished after the registration', fake: {}, expected: 'HUMAN_GATE', realTestable: 'YES_WITH_SEPARATE_APPROVAL',
    fakeContract: 'an absent directory of a registered run is the Human Gate (open_run_without_lifecycle)', realOs: 'the directory listing after a removal by the operator',
    realInjection: 'the operator removes the run lifecycle directory after WATCH_STARTED (manual, recorded)',
    run: (c) => {
      const s = watchStarted();
      appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: c.root, file: s.appendEvent }, c.port);
      c.actions.removeLifecycleDirectory();
      const d = decideLifecycleStartV2({ files: [], directory: 'ABSENT', origin: 'TEST', runRegistration: 'REGISTERED_OPEN', ...START } as never);
      return Object.freeze({ outcome: d.decision, rules: d.reasons, descriptorsLeft: c.openDescriptors() });
    } },
  // HD-0036-B2-P2-A2: the start states the evidence root, so its expected lifecycle root is the context's root; the same body
  // without the injection (the control) registers, so a refusal here comes from the failed save, not from a missing root.
  // HD-0036-B2-P3-A: order: start decision, expected root, comparison with the context root, refusal on a mismatch, and only
  // then the append, the registration and the next start.
  { id: 'RF16', title: 'WATCH_STARTED not saved', fake: { fail: { open: { code: 'EACCES', nth: 2 } } }, expected: 'REGISTRATION_REFUSED_NEXT_START_HUMAN_GATE', realTestable: 'YES_WITH_SEPARATE_APPROVAL',
    fakeContract: 'a failed WATCH_STARTED never registers the run (watch_started_not_persisted, while the same start without the failure registers); the next start is the Human Gate',
    realOs: 'EACCES of the create in a 0500 directory',
    realInjection: 'the lifecycle directory made read-only (0500) by the operator before the start',
    run: (c) => {
      const s = decideLifecycleStartV2({ files: [], directory: 'ABSENT', origin: 'TEST', runRegistration: 'NOT_REGISTERED', evidenceRoot: c.evidenceRoot, ...START } as never);
      const rootMatches = s.lifecycleRoot !== undefined && s.lifecycleRoot === c.root && expectedLifecycleRoot(c.evidenceRoot, RUN) === c.root;
      // HD-0036-B2-P3-A: the root is checked before any port operation. A root that is not the expected lifecycle root of
      // the stated evidence root (or an invalid one) is refused here: no append, no registration, no read of the directory.
      if (!rootMatches) return Object.freeze({ outcome: 'EXPECTED_ROOT_NOT_CONTEXT_ROOT', rules: Object.freeze(['expected_root_not_context_root']), descriptorsLeft: c.openDescriptors(),
        detail: Object.freeze({ rootMatches, persistence: 'NOT_ATTEMPTED', registration: 'NOT_EVALUATED', registrationRules: '', nextStart: 'NOT_EVALUATED' }) });
      const a = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: c.root, file: s.appendEvent }, c.port);
      const reg = decideRunRegistration({ origin: 'TEST', start: s, append: a });
      const files = c.actions.files();
      const next = decideLifecycleStartV2({ files, directory: files.length === 0 ? 'PRESENT_EMPTY' : 'PRESENT_WITH_RECORD', origin: 'TEST', runRegistration: 'NOT_REGISTERED', ...START } as never);
      const ok = a.persistence === 'PERSIST_FAILED' && reg.decision === 'REFUSED' && next.decision === 'HUMAN_GATE';
      const registered = rootMatches && a.persistence === 'PERSISTED_PER_PORT' && reg.decision === 'REGISTER_TEST_ONLY' && next.decision === 'HUMAN_GATE';
      return Object.freeze({ outcome: ok ? 'REGISTRATION_REFUSED_NEXT_START_HUMAN_GATE' : registered ? 'REGISTERED_TEST_ONLY_NEXT_START_HUMAN_GATE' : `${a.persistence}/${reg.decision}/${next.decision}`,
        rules: [...reg.rules, ...next.reasons], descriptorsLeft: c.openDescriptors(),
        detail: Object.freeze({ rootMatches, persistence: a.persistence, registration: reg.decision, registrationRules: reg.rules.join(','), nextStart: next.decision, files: files.length }) });
    } },
  { id: 'RF17', title: 'Human Gate persistence fails', fake: { spaceLeft: 2 }, expected: 'GATE_PERSIST_FAILED_NEXT_START_HUMAN_GATE', realTestable: 'NEEDS_DISK_IMAGE',
    fakeContract: 'a decided gate that cannot be written is GATE_PERSIST_FAILED with an operator notice; the next start is the gate', realOs: 'ENOSPC during the gate write on a full volume',
    realInjection: 'the disk image of RF06 filled before the gate write',
    run: (c) => {
      const n = nextLifecycleEvent(undefined, { ...START, runnerSession: 'UNBOUND', event: 'HUMAN_GATE_OPENED', reasons: ['real_fs_trial_gate'], heartbeatSeq: -1 })!;
      const g = persistHumanGate({ origin: 'TEST', lifecycleRoot: c.root, gate: { outcome: 'HUMAN_GATE', gatePersistence: 'APPEND_EVENT_RETURNED', appendEvent: n.file } }, c.port);
      const files = c.actions.files();
      const next = decideLifecycleStartV2({ files, directory: files.length === 0 ? 'PRESENT_EMPTY' : 'PRESENT_WITH_RECORD', origin: 'TEST', runRegistration: 'NOT_REGISTERED', ...START } as never);
      const ok = g.gatePersistence === 'GATE_PERSIST_FAILED' && g.operatorNotice === 'HUMAN_GATE_NOT_PERSISTED' && next.decision === 'HUMAN_GATE';
      return Object.freeze({ outcome: ok ? 'GATE_PERSIST_FAILED_NEXT_START_HUMAN_GATE' : `${g.gatePersistence}/${next.decision}`, rules: [...g.rules, ...next.reasons], descriptorsLeft: c.openDescriptors(),
        detail: Object.freeze({ gatePersistence: g.gatePersistence, operatorNotice: g.operatorNotice, monitoring: g.monitoring, nextStart: next.decision }) });
    } },
  { id: 'RF18', title: 'Crash after the directory sync, then restart', fake: {}, expected: 'HUMAN_GATE', realTestable: 'NEEDS_SIGNAL_APPROVAL',
    fakeContract: 'a complete WATCH_STARTED without its receipt replays as a record; a restart is the Human Gate', realOs: 'what survives a kill of the writer process or a power loss (not provable)',
    realInjection: 'a kill of the trial process after the directory sync (a signal: separately approved only)',
    run: (c) => {
      const s = watchStarted();
      appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: c.root, file: s.appendEvent }, c.port);
      const d = decideLifecycleStartV2({ files: c.actions.files(), directory: 'PRESENT_WITH_RECORD', origin: 'TEST', runRegistration: 'NOT_REGISTERED', ...START } as never);
      return Object.freeze({ outcome: d.decision, rules: d.reasons, descriptorsLeft: c.openDescriptors() });
    } },
  { id: 'RF19', title: 'TEST capability handed to production', fake: {}, expected: 'REFUSED', realTestable: 'YES_WITH_SEPARATE_APPROVAL',
    fakeContract: 'the production port is refused; a TEST port is never a production port', realOs: 'none (a code property)', realInjection: 'none',
    run: (c) => {
      const p = openProductionEvidenceStorePortV31();
      return Object.freeze({ outcome: p.status, rules: p.status === 'REFUSED' ? p.rules : [], descriptorsLeft: c.openDescriptors() });
    } },
]);

// The Human Authorization Gate of a real trial. A record never authorizes by itself: the constant decides, and it is false.
export interface RealFsTrialAuthorizationRecord { readonly decisionId: string; readonly authorizedBy: string; readonly caseIds: readonly string[]; readonly root: string }
export function realFsTrialAuthorizationRules(record: unknown): readonly string[] {
  const authorized: boolean = REAL_FS_TEST_AUTHORIZED;
  const out = [authorized ? 'real_fs_test_constant_unexpectedly_true' : 'real_fs_test_not_authorized', 'separate_human_decision_required'];
  const r = (typeof record === 'object' && record !== null ? record : {}) as Partial<RealFsTrialAuthorizationRecord>;
  if (r.authorizedBy !== 'human') out.push('authorization_record_not_human');
  if (!Array.isArray(r.caseIds) || r.caseIds.length === 0 || r.caseIds.some((x) => !REAL_FS_TRIAL_CASES.some((c) => c.id === x))) out.push('authorization_case_ids_invalid');
  return Object.freeze(out);
}
// The preflight of a real trial (pure; the facts would come from the operator's recorded observation).
export interface RealFsTrialPreflightInput { readonly root: unknown; readonly repositoryRoot: unknown; readonly freeBytes: unknown; readonly caseIds: unknown }
export const REAL_FS_TRIAL_ROOT_PREFIX = 'phantom-rc-realfs-trial-' as const;
export function realFsTrialPreflightRules(input: RealFsTrialPreflightInput): readonly string[] {
  const out = [...realFsTrialAuthorizationRules({ authorizedBy: 'human', caseIds: input?.caseIds })];
  const root = input?.root;
  const repo = input?.repositoryRoot;
  if (typeof root !== 'string' || !root.startsWith('/') || root.endsWith('/') || root.split('/').some((x) => x === '..' || x === '.')) out.push('trial_root_not_normalized_absolute');
  else {
    if (!(root.split('/').pop() ?? '').startsWith(REAL_FS_TRIAL_ROOT_PREFIX)) out.push('trial_root_not_dedicated');
    if (typeof repo === 'string' && (root === repo || root.startsWith(`${repo}/`) || repo.startsWith(`${root}/`))) out.push('trial_root_overlaps_repository');
    if (/^\/(Users\/[^/]+\/(Desktop|Documents|Downloads)|Library|System|private\/var\/db)(\/|$)/.test(root)) out.push('trial_root_in_protected_or_user_area');
  }
  if (!(Number.isSafeInteger(input?.freeBytes) && (input.freeBytes as number) >= 64 * 1024 * 1024)) out.push('trial_free_space_not_recorded_or_too_small');
  return Object.freeze([...new Set(out)]);
}
// The entry of a real trial. REFUSED first; the production port it would use is refused by the binding as well.
export function runRealFsTrial(caseId: unknown): { readonly status: 'REFUSED'; readonly rules: readonly string[]; readonly executed: false; readonly trial: typeof REAL_FS_TRIAL_STATUS } {
  const authorized: boolean = REAL_FS_TEST_AUTHORIZED;
  if (!authorized) return Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze(['real_fs_test_not_authorized', 'separate_human_decision_required']), executed: false as const, trial: REAL_FS_TRIAL_STATUS });
  const p = openProductionEvidenceStorePortV31();
  const known = REAL_FS_TRIAL_CASES.some((c) => c.id === caseId);
  return Object.freeze({ status: 'REFUSED' as const, rules: Object.freeze([p.status === 'REFUSED' ? 'production_port_refused' : 'production_port_not_used_by_this_preparation', known ? 'real_context_not_implemented' : 'case_unknown']),
    executed: false as const, trial: REAL_FS_TRIAL_STATUS });
}
// What a real trial must record (data; the procedure is in docs/design/core/stage2/wp-d-b2-p2d-real-fs-test-plan.md).
export const REAL_FS_TRIAL_EVIDENCE = Object.freeze(['decision_id_and_case_ids', 'exact_command', 'exit_code', 'node_and_libuv_version', 'macos_version_and_volume_format',
  'trial_root_path_digest_and_identity', 'per_case_store_state_rules_and_handles', 'per_case_descriptors_left', 'directory_listing_names_and_sizes_after_each_case',
  'receipt_digests_only_never_raw_bytes', 'deviations_from_the_plan']);
export const REAL_FS_TRIAL_POST = Object.freeze(['verify_listing_against_expected_per_case', 'human_reviews_residue_before_any_removal', 'removal_only_by_the_human_by_hand_after_review',
  'no_automatic_cleanup', 'no_reuse_of_a_trial_root', 'disk_image_detached_by_the_human']);
