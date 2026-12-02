// HD-0036-A WP-1 (WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY): the decision core of the Reference Probe Evidence Store.
// Pure: every storage operation goes through an injected port supplied by the caller; this module opens, writes,
// syncs, reads and deletes nothing itself. No production writer exists and none is bound here
// (PRODUCTION_EVIDENCE_STORE_WRITER_BOUND false; storeEvidenceArtifactProduction is always REFUSED). Binding a real
// file system writer is HD-0036-B.
//
// One store operation writes one artifact once (write once). The state machine, one transition per port answer
// (HD-0036-B1 port v2: the file sync and the directory sync are separate results, every operation names the root
// handle the port opened, and the read back carries the root and file identities):
//   EMPTY --root checked and opened--> ROOT_CHECKED --absent--> RESERVED --created (all bytes)--> WRITTEN --file
//   synced--> FILE_SYNCED --directory synced--> SYNCED --same root and file identity, same digest and size-->
//   VERIFIED --receipt issued--> RECEIPTED (terminal)
// Every other answer ends in a failed terminal state, never a retry, never an overwrite, never a removal:
//   REFUSED_ROOT        the root fact fails the shared root rules (reference-probe-production-config.ts rootFactRules)
//   REFUSED_EXISTS      an artifact with the key exists (also when the port reports it only at creation): it is never
//                       replaced, truncated or read as this artifact
//   FAILED_DISK_FULL    the port reports no space; part of the bytes may be on disk (PARTIAL_POSSIBLE)
//   FAILED_PARTIAL_WRITE fewer bytes than requested were written
//   FAILED_FILE_SYNC    the file sync (before close) failed or is not supported (HD-0036-B1)
//   FAILED_SYNC         the directory sync failed or is not supported (the entry may not survive a power loss)
//   FAILED_IDENTITY_MISMATCH the read back names another root or another file than the ones opened and created
//                       (HD-0036-B1: a replaced root directory or entry)
//   FAILED_READBACK     the read back is unavailable
//   FAILED_DIGEST_MISMATCH the read back differs from the bytes (digest or size)
//   FAILED_PORT_ERROR   a port operation threw or answered outside its closed form
// A failed state after the creation leaves the entry for the operator (recovery OPERATOR_REQUIRED, cleanup NONE).
//
// A receipt (issued only for VERIFIED) binds the key, the size and the SHA-256 of the bytes and of the read back. It
// proves what the port answered: integrity of the read back against the bytes held in memory. It does not prove who
// wrote the bytes (authenticity NOT_PROVEN) nor that they survive a crash or a power loss on a real OS (durability
// NOT_PROVEN_ON_REAL_OS): a fake port can answer anything, SYNCED included. A SYNCED answer is what the port reported
// (fileSync / directorySync SYNC_REPORTED_BY_PORT), never a durability proof. No receipt without both syncs.
// Whether Node.js can meet the handle contract below (relative opens, no symbolic link in any component) is decided
// with the production writer in HD-0036-B (B2); no real file system writer exists here.
//
// Contract of the future production writer (EVIDENCE_STORE_WRITER_CONTRACT; required before any binding, HD-0036-B):
// exclusive creation that never replaces an existing entry; no symbolic link followed in any component; every open
// relative to an already verified directory handle (no check-then-use by path, TOCTOU); owner-only permissions; the file
// synced before close and the directory synced after the creation; no rename, truncate or delete; a read back of the
// written entry compared by digest after the sync.
import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-digest.ts';
import { rootFactRules, isNormalizedAbsolutePath, type RootFact } from './reference-probe-production-config.ts';

export const PRODUCTION_EVIDENCE_STORE_WRITER_BOUND = false as const;
export const EVIDENCE_STORE_WRITER_CONTRACT = Object.freeze([
  'exclusive_create_never_replace_existing',
  'no_symbolic_link_followed_in_any_component',
  'open_relative_to_verified_directory_handle_no_toctou',
  'owner_only_permissions',
  'file_sync_before_close',
  'directory_sync_after_create',
  'no_rename_truncate_or_delete',
  'read_back_digest_after_sync',
] as const);
export const EVIDENCE_STORE_STATES = Object.freeze([
  'EMPTY', 'ROOT_CHECKED', 'RESERVED', 'WRITTEN', 'SYNCED', 'VERIFIED', 'RECEIPTED',
  'REFUSED_REQUEST', 'REFUSED_ROOT', 'REFUSED_EXISTS', 'REFUSED_PRODUCTION', 'FAILED_DISK_FULL', 'FAILED_PARTIAL_WRITE', 'FAILED_SYNC', 'FAILED_READBACK', 'FAILED_DIGEST_MISMATCH',
  'FAILED_PORT_ERROR', 'FILE_SYNCED', 'FAILED_FILE_SYNC', 'FAILED_IDENTITY_MISMATCH',
] as const);
export type EvidenceStoreState = (typeof EVIDENCE_STORE_STATES)[number];
export const EVIDENCE_STORE_EVENTS = Object.freeze([
  'ROOT_OK', 'ROOT_REFUSED', 'ABSENT', 'EXISTS', 'CREATED', 'DISK_FULL', 'PARTIAL', 'SYNCED', 'SYNC_FAILED', 'READBACK_MATCH', 'READBACK_MISMATCH', 'READBACK_UNAVAILABLE',
  'RECEIPT_ISSUED', 'PORT_ERROR', 'FILE_SYNCED', 'FILE_SYNC_FAILED', 'IDENTITY_MISMATCH',
] as const);
export type EvidenceStoreEvent = (typeof EVIDENCE_STORE_EVENTS)[number];
const TERMINAL = new Set<EvidenceStoreState>(['RECEIPTED', 'REFUSED_REQUEST', 'REFUSED_ROOT', 'REFUSED_EXISTS', 'REFUSED_PRODUCTION', 'FAILED_DISK_FULL', 'FAILED_PARTIAL_WRITE',
  'FAILED_SYNC', 'FAILED_READBACK', 'FAILED_DIGEST_MISMATCH', 'FAILED_PORT_ERROR', 'FAILED_FILE_SYNC', 'FAILED_IDENTITY_MISMATCH']);
const T: Readonly<Partial<Record<EvidenceStoreState, Readonly<Partial<Record<EvidenceStoreEvent, EvidenceStoreState>>>>>> = Object.freeze({
  EMPTY: { ROOT_OK: 'ROOT_CHECKED', ROOT_REFUSED: 'REFUSED_ROOT', PORT_ERROR: 'FAILED_PORT_ERROR' },
  ROOT_CHECKED: { ABSENT: 'RESERVED', EXISTS: 'REFUSED_EXISTS', PORT_ERROR: 'FAILED_PORT_ERROR' },
  RESERVED: { CREATED: 'WRITTEN', EXISTS: 'REFUSED_EXISTS', DISK_FULL: 'FAILED_DISK_FULL', PARTIAL: 'FAILED_PARTIAL_WRITE', PORT_ERROR: 'FAILED_PORT_ERROR' },
  WRITTEN: { FILE_SYNCED: 'FILE_SYNCED', FILE_SYNC_FAILED: 'FAILED_FILE_SYNC', PORT_ERROR: 'FAILED_PORT_ERROR' },
  FILE_SYNCED: { SYNCED: 'SYNCED', SYNC_FAILED: 'FAILED_SYNC', PORT_ERROR: 'FAILED_PORT_ERROR' },
  SYNCED: { READBACK_MATCH: 'VERIFIED', READBACK_MISMATCH: 'FAILED_DIGEST_MISMATCH', READBACK_UNAVAILABLE: 'FAILED_READBACK', IDENTITY_MISMATCH: 'FAILED_IDENTITY_MISMATCH', PORT_ERROR: 'FAILED_PORT_ERROR' },
  VERIFIED: { RECEIPT_ISSUED: 'RECEIPTED' },
});
export type EvidenceStoreTransition = { readonly ok: true; readonly next: EvidenceStoreState } | { readonly ok: false; readonly rule: 'transition_not_allowed' | 'state_or_event_invalid' };
// The only transitions. A terminal state has none (no retry, no second write of the same key by this operation).
export function transitionEvidenceStoreState(state: unknown, event: unknown): EvidenceStoreTransition {
  if (!(EVIDENCE_STORE_STATES as readonly unknown[]).includes(state) || !(EVIDENCE_STORE_EVENTS as readonly unknown[]).includes(event))
    return Object.freeze({ ok: false as const, rule: 'state_or_event_invalid' as const });
  const next = TERMINAL.has(state as EvidenceStoreState) ? undefined : T[state as EvidenceStoreState]?.[event as EvidenceStoreEvent];
  return next === undefined ? Object.freeze({ ok: false as const, rule: 'transition_not_allowed' as const }) : Object.freeze({ ok: true as const, next });
}

// The injected port v2 (HD-0036-B1; TEST: an in-memory fake; production: none). Each operation answers in a closed
// form. Every operation after openRoot names the handle openRoot returned (never the root path again). A file identity
// is the device and inode the port reports.
export interface EvidenceFileIdentity { readonly dev: number; readonly ino: number }
export type EvidenceSyncAnswer = 'SYNCED' | 'FAILED' | 'NOT_SUPPORTED';
export interface EvidenceStorePort {
  readonly describeRoot: (root: string) => RootFact | undefined;
  readonly effectiveUid: () => number | undefined;
  // Opens the checked root once (production: a directory handle, no symbolic link followed). undefined: refused.
  readonly openRoot: (root: string) => { readonly handle: object; readonly root: EvidenceFileIdentity } | undefined;
  readonly exists: (handle: object, key: string) => boolean;
  // Exclusive creation of the entry, all bytes written, the file synced before close (fileSync is that sync's result).
  readonly createExclusive: (handle: object, key: string, bytes: Uint8Array) =>
    | { readonly status: 'CREATED'; readonly bytesWritten: number; readonly fileSync: EvidenceSyncAnswer; readonly file: EvidenceFileIdentity }
    | { readonly status: 'EXISTS' }
    | { readonly status: 'DISK_FULL'; readonly bytesWritten: number };
  readonly syncDirectory: (handle: object) => EvidenceSyncAnswer;
  readonly readBack: (handle: object, key: string) => { readonly bytes: Uint8Array; readonly file: EvidenceFileIdentity; readonly root: EvidenceFileIdentity } | undefined;
}
export interface EvidenceStoreRequest {
  readonly root: string;
  // A file name only: [a-z0-9][a-z0-9._-]{0,127}, no "/", not "." or "..".
  readonly key: string;
  readonly bytes: Uint8Array;
  // The SHA-256 the caller expects of the bytes (optional; a mismatch refuses before anything is asked).
  readonly expectedSha256?: string;
}
export const MAX_EVIDENCE_ARTIFACT_BYTES = 16 * 1024 * 1024;
export const EVIDENCE_STORE_RECEIPT_SCHEMA = 'phantom-repro/reference-probe-evidence-store-receipt/v2' as const;
export interface EvidenceStoreReceipt {
  readonly schema: typeof EVIDENCE_STORE_RECEIPT_SCHEMA;
  readonly rootDigest: string;
  readonly key: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly readbackSha256: string;
  readonly writer: 'INJECTED_PORT';
  readonly integrity: 'DIGEST_AND_READBACK_MATCHED';
  // HD-0036-B1: what the port reported (never a durability proof) and the identity check of the read back.
  readonly fileSync: 'SYNC_REPORTED_BY_PORT';
  readonly directorySync: 'SYNC_REPORTED_BY_PORT';
  readonly identity: 'ROOT_AND_FILE_IDENTITY_MATCHED_PER_PORT';
  readonly authenticity: 'NOT_PROVEN';
  readonly durability: 'NOT_PROVEN_ON_REAL_OS';
  readonly receiptDigest: string;
}
export interface EvidenceStoreResult {
  readonly state: EvidenceStoreState;
  readonly trail: readonly EvidenceStoreState[];
  readonly rules: readonly string[];
  readonly receipt: EvidenceStoreReceipt | undefined;
  // After the creation was attempted: what may be left behind (never removed here).
  readonly residue: 'NONE' | 'PARTIAL_POSSIBLE' | 'ENTRY_LEFT_FOR_OPERATOR';
  readonly recovery: 'NONE' | 'OPERATOR_REQUIRED';
  readonly cleanup: 'NONE';
  readonly durability: 'NOT_PROVEN_ON_REAL_OS';
}

const KEY = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const identityOf = (v: unknown): EvidenceFileIdentity | undefined => {
  if (typeof v !== 'object' || v === null || Object.keys(v).sort().join(',') !== 'dev,ino') return undefined;
  const { dev, ino } = v as Record<string, unknown>;
  return typeof dev === 'number' && Number.isSafeInteger(dev) && dev >= 0 && typeof ino === 'number' && Number.isSafeInteger(ino) && ino > 0 ? { dev, ino } : undefined;
};
const sameIdentity = (a: EvidenceFileIdentity, b: EvidenceFileIdentity) => a.dev === b.dev && a.ino === b.ino;
const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const ISSUED = new WeakSet<object>();
export function isIssuedEvidenceStoreReceipt(v: unknown): v is EvidenceStoreReceipt {
  return typeof v === 'object' && v !== null && ISSUED.has(v);
}
const receiptBody = (r: Omit<EvidenceStoreReceipt, 'receiptDigest'>) => canonicalJson({ ...r }) as string;

export function storeEvidenceArtifact(request: EvidenceStoreRequest, port: EvidenceStorePort): EvidenceStoreResult {
  let state: EvidenceStoreState = 'EMPTY';
  const trail: EvidenceStoreState[] = [state];
  const rules: string[] = [];
  let residue: EvidenceStoreResult['residue'] = 'NONE';
  let receipt: EvidenceStoreReceipt | undefined;
  const step = (event: EvidenceStoreEvent) => {
    const t = transitionEvidenceStoreState(state, event);
    // Unreachable by construction; a wrong transition fails closed.
    state = t.ok ? t.next : 'FAILED_PORT_ERROR';
    trail.push(state);
  };
  const end = (): EvidenceStoreResult => Object.freeze({
    state, trail: Object.freeze([...trail]), rules: Object.freeze([...new Set(rules)]), receipt, residue,
    recovery: residue === 'NONE' ? 'NONE' as const : 'OPERATOR_REQUIRED' as const, cleanup: 'NONE' as const, durability: 'NOT_PROVEN_ON_REAL_OS' as const,
  });
  // The request (nothing is asked of the port before it is well formed).
  const root = request?.root;
  const key = request?.key;
  const bytes = request?.bytes;
  if (!isNormalizedAbsolutePath(root)) rules.push('root_not_normalized_absolute');
  if (typeof key !== 'string' || !KEY.test(key) || key === '.' || key === '..') rules.push('key_invalid');
  if (!(bytes instanceof Uint8Array)) rules.push('bytes_invalid');
  else if (bytes.length > MAX_EVIDENCE_ARTIFACT_BYTES) rules.push('bytes_too_large');
  const sha = bytes instanceof Uint8Array ? sha256Hex(bytes) : undefined;
  if (request?.expectedSha256 !== undefined && (typeof request.expectedSha256 !== 'string' || !HEX64.test(request.expectedSha256) || request.expectedSha256 !== sha)) rules.push('expected_digest_mismatch');
  if (typeof port !== 'object' || port === null || ['describeRoot', 'effectiveUid', 'openRoot', 'exists', 'createExclusive', 'syncDirectory', 'readBack'].some((k) => typeof (port as unknown as Record<string, unknown>)[k] !== 'function'))
    rules.push('store_port_absent');
  if (rules.length > 0) { state = 'REFUSED_REQUEST'; trail.push(state); return end(); }
  const r = root as string;
  const k = key as string;
  const b = bytes as Uint8Array;
  const portError = (rule: string) => { rules.push(rule); step('PORT_ERROR'); return end(); };
  // Root: the shared root rules over the port's fact.
  let fact: unknown;
  let uid: unknown;
  try { fact = port.describeRoot(r); uid = port.effectiveUid(); } catch { return portError('port_describe_threw'); }
  const rootRules = rootFactRules(r, fact, typeof uid === 'number' && Number.isSafeInteger(uid) && uid >= 0 ? uid : undefined);
  if (rootRules.length > 0) { rules.push(...rootRules.map((x) => `root:${x}`)); step('ROOT_REFUSED'); return end(); }
  // HD-0036-B1: the checked root is opened once; every later operation names its handle.
  let opened: unknown;
  try { opened = port.openRoot(r); } catch { return portError('port_open_root_threw'); }
  if (opened === undefined) { rules.push('root_open_refused'); step('ROOT_REFUSED'); return end(); }
  const o = opened as Record<string, unknown>;
  const rootIdentity = typeof o === 'object' && o !== null && Object.keys(o).sort().join(',') === 'handle,root' && typeof o.handle === 'object' && o.handle !== null ? identityOf(o.root) : undefined;
  if (rootIdentity === undefined) return portError('port_open_root_answer_invalid');
  const handle = o.handle as object;
  step('ROOT_OK');
  // Write once: an existing key is never replaced.
  let present: unknown;
  try { present = port.exists(handle, k); } catch { return portError('port_exists_threw'); }
  if (present === true) { rules.push('artifact_exists_write_once'); step('EXISTS'); return end(); }
  if (present !== false) return portError('port_exists_answer_invalid');
  step('ABSENT');
  let created: unknown;
  try { created = port.createExclusive(handle, k, b); } catch { residue = 'PARTIAL_POSSIBLE'; return portError('port_create_threw'); }
  const c = created as Record<string, unknown>;
  const written = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= b.length;
  if (typeof c !== 'object' || c === null) { residue = 'PARTIAL_POSSIBLE'; return portError('port_create_answer_invalid'); }
  if (c.status === 'EXISTS' && Object.keys(c).length === 1) { rules.push('artifact_exists_write_once'); step('EXISTS'); return end(); }
  if (c.status === 'DISK_FULL' && Object.keys(c).length === 2 && written(c.bytesWritten)) {
    residue = (c.bytesWritten as number) > 0 ? 'PARTIAL_POSSIBLE' : 'ENTRY_LEFT_FOR_OPERATOR';
    rules.push('disk_full'); step('DISK_FULL'); return end();
  }
  const fileIdentity = identityOf(c.file);
  if (c.status !== 'CREATED' || Object.keys(c).sort().join(',') !== 'bytesWritten,file,fileSync,status' || !written(c.bytesWritten) || fileIdentity === undefined) {
    residue = 'PARTIAL_POSSIBLE'; return portError('port_create_answer_invalid');
  }
  residue = 'ENTRY_LEFT_FOR_OPERATOR';
  if (c.bytesWritten !== b.length) { residue = 'PARTIAL_POSSIBLE'; rules.push('partial_write'); step('PARTIAL'); return end(); }
  step('CREATED');
  // HD-0036-B1: the file sync (before close) and the directory sync are two results; both must be SYNCED.
  const fileSync = c.fileSync;
  if (fileSync !== 'SYNCED') { rules.push(fileSync === 'NOT_SUPPORTED' ? 'file_sync_not_supported' : fileSync === 'FAILED' ? 'file_sync_failed' : 'port_file_sync_answer_invalid'); step('FILE_SYNC_FAILED'); return end(); }
  step('FILE_SYNCED');
  let synced: unknown;
  try { synced = port.syncDirectory(handle); } catch { return portError('port_sync_threw'); }
  if (synced !== 'SYNCED') { rules.push(synced === 'NOT_SUPPORTED' ? 'directory_sync_not_supported' : synced === 'FAILED' ? 'directory_sync_failed' : 'port_sync_answer_invalid'); step('SYNC_FAILED'); return end(); }
  step('SYNCED');
  let answer: unknown;
  try { answer = port.readBack(handle, k); } catch { return portError('port_readback_threw'); }
  const a = answer as Record<string, unknown> | undefined;
  const back = typeof a === 'object' && a !== null && Object.keys(a).sort().join(',') === 'bytes,file,root' && a.bytes instanceof Uint8Array ? a.bytes : undefined;
  if (back === undefined) { rules.push('readback_unavailable'); step('READBACK_UNAVAILABLE'); return end(); }
  const backRoot = identityOf(a!.root);
  const backFile = identityOf(a!.file);
  if (backRoot === undefined || !sameIdentity(backRoot, rootIdentity)) rules.push('root_identity_changed');
  if (backFile === undefined || !sameIdentity(backFile, fileIdentity)) rules.push('file_identity_changed');
  if (rules.length > 0) { step('IDENTITY_MISMATCH'); return end(); }
  const backSha = sha256Hex(back);
  if (back.length !== b.length || backSha !== sha) { rules.push('readback_digest_mismatch'); step('READBACK_MISMATCH'); return end(); }
  step('READBACK_MATCH');
  const body = {
    schema: EVIDENCE_STORE_RECEIPT_SCHEMA, rootDigest: `sha256:${sha256Hex(r)}`, key: k, sha256: sha as string, bytes: b.length, readbackSha256: backSha,
    writer: 'INJECTED_PORT' as const, integrity: 'DIGEST_AND_READBACK_MATCHED' as const, fileSync: 'SYNC_REPORTED_BY_PORT' as const, directorySync: 'SYNC_REPORTED_BY_PORT' as const,
    identity: 'ROOT_AND_FILE_IDENTITY_MATCHED_PER_PORT' as const, authenticity: 'NOT_PROVEN' as const, durability: 'NOT_PROVEN_ON_REAL_OS' as const,
  };
  receipt = Object.freeze({ ...body, receiptDigest: `sha256:${sha256Hex(receiptBody(body))}` });
  ISSUED.add(receipt);
  step('RECEIPT_ISSUED');
  residue = 'NONE';
  return end();
}

// Checks a receipt against bytes held by the caller: the receipt is an issued one, unchanged, and names these bytes.
export function evidenceStoreReceiptMatches(receipt: unknown, bytes: unknown): boolean {
  if (!isIssuedEvidenceStoreReceipt(receipt) || !(bytes instanceof Uint8Array)) return false;
  const { receiptDigest, ...body } = receipt;
  return receiptDigest === `sha256:${sha256Hex(receiptBody(body))}` && receipt.sha256 === sha256Hex(bytes) && receipt.readbackSha256 === receipt.sha256 && receipt.bytes === bytes.length;
}

// The production entry: no production writer is bound in this scope. Always REFUSED; nothing is asked or touched.
export function storeEvidenceArtifactProduction(_request: EvidenceStoreRequest): EvidenceStoreResult {
  const bound: boolean = PRODUCTION_EVIDENCE_STORE_WRITER_BOUND;
  return Object.freeze({
    state: 'REFUSED_PRODUCTION' as const, trail: Object.freeze(['EMPTY', 'REFUSED_PRODUCTION'] as const), rules: Object.freeze([bound ? 'production_writer_unexpectedly_bound' : 'production_evidence_store_writer_not_bound']),
    receipt: undefined, residue: 'NONE' as const, recovery: 'NONE' as const, cleanup: 'NONE' as const, durability: 'NOT_PROVEN_ON_REAL_OS' as const,
  });
}

// --- HD-0036-B2-P1 (WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY): Port v3 ------------------------------------------------
// The state machine of the future production writer with every handle close as its own step (HD-0036-B1-A2 section 5:
// the root handle closed for certain, the state and the receipt when a close fails, the order of the syncs). Pure: the
// port is injected (TEST: a fake); no production writer exists (storeEvidenceArtifactV3Production always REFUSED). A
// fake port's success is not a real-OS success (osResult PORT_REPORTED_NOT_REAL_OS, durability NOT_PROVEN_ON_REAL_OS).
// The fixed order, one transition per port answer:
//   EMPTY --root checked and opened (handle)--> ROOT_OPENED --entry absent--> ENTRY_ABSENT --exclusive create (regular,
//   one link, owner, 0600, on the root's device)--> CREATED --all bytes written--> WRITTEN --file synced--> FILE_SYNCED
//   --file handle closed--> FILE_CLOSED --directory synced--> DIR_SYNCED --read back through a new handle, that handle
//   closed, the read handle's file and the entry by name are the created file, same digest and size--> READ_BACK --the
//   root handle and the root path are still the opened root--> ROOT_REVERIFIED --root handle closed--> ROOT_CLOSED
//   --receipt--> RECEIPTED (terminal)
// Every other answer ends in a failed terminal state. No step is retried (a close in particular is never repeated: the
// descriptor may already be reused), nothing is overwritten, truncated, renamed or removed (cleanup NONE), and any
// failure after the root was opened waits for the operator (recovery OPERATOR_REQUIRED). Every handle that was opened
// gets exactly one close attempt, also on a failure path (handles: what each close answered). A receipt exists only for
// RECEIPTED, that is after the file, read back and root handles all answered CLOSED.
export const EVIDENCE_STORE_V3_STATES = Object.freeze([
  'EMPTY', 'ROOT_OPENED', 'ENTRY_ABSENT', 'CREATED', 'WRITTEN', 'FILE_SYNCED', 'FILE_CLOSED', 'DIR_SYNCED', 'READ_BACK', 'ROOT_REVERIFIED', 'ROOT_CLOSED', 'RECEIPTED',
  'REFUSED_REQUEST', 'REFUSED_ROOT', 'REFUSED_EXISTS', 'REFUSED_PRODUCTION', 'FAILED_CREATED_ENTRY_INVALID', 'FAILED_DISK_FULL', 'FAILED_PARTIAL_WRITE', 'FAILED_FILE_SYNC',
  'FAILED_FILE_CLOSE', 'FAILED_DIR_SYNC', 'FAILED_READBACK', 'FAILED_READBACK_CLOSE', 'FAILED_IDENTITY_MISMATCH', 'FAILED_DIGEST_MISMATCH', 'FAILED_ROOT_IDENTITY',
  'FAILED_ROOT_CLOSE', 'FAILED_PORT_ERROR',
] as const);
export type EvidenceStoreV3State = (typeof EVIDENCE_STORE_V3_STATES)[number];
export const EVIDENCE_STORE_V3_EVENTS = Object.freeze([
  'ROOT_OPENED', 'ROOT_REFUSED', 'ENTRY_ABSENT', 'ENTRY_EXISTS', 'CREATED', 'CREATED_INVALID', 'WRITTEN', 'DISK_FULL', 'PARTIAL', 'FILE_SYNCED', 'FILE_SYNC_FAILED', 'FILE_CLOSED',
  'FILE_CLOSE_FAILED', 'DIR_SYNCED', 'DIR_SYNC_FAILED', 'READBACK_MATCH', 'READBACK_UNAVAILABLE', 'READBACK_CLOSE_FAILED', 'IDENTITY_MISMATCH', 'DIGEST_MISMATCH', 'ROOT_REVERIFIED',
  'ROOT_IDENTITY_CHANGED', 'ROOT_CLOSED', 'ROOT_CLOSE_FAILED', 'RECEIPT_ISSUED', 'PORT_ERROR',
] as const);
export type EvidenceStoreV3Event = (typeof EVIDENCE_STORE_V3_EVENTS)[number];
const V3_TERMINAL = new Set<EvidenceStoreV3State>(['RECEIPTED', 'REFUSED_REQUEST', 'REFUSED_ROOT', 'REFUSED_EXISTS', 'REFUSED_PRODUCTION', 'FAILED_CREATED_ENTRY_INVALID', 'FAILED_DISK_FULL',
  'FAILED_PARTIAL_WRITE', 'FAILED_FILE_SYNC', 'FAILED_FILE_CLOSE', 'FAILED_DIR_SYNC', 'FAILED_READBACK', 'FAILED_READBACK_CLOSE', 'FAILED_IDENTITY_MISMATCH', 'FAILED_DIGEST_MISMATCH',
  'FAILED_ROOT_IDENTITY', 'FAILED_ROOT_CLOSE', 'FAILED_PORT_ERROR']);
const V3: Readonly<Partial<Record<EvidenceStoreV3State, Readonly<Partial<Record<EvidenceStoreV3Event, EvidenceStoreV3State>>>>>> = Object.freeze({
  EMPTY: { ROOT_OPENED: 'ROOT_OPENED', ROOT_REFUSED: 'REFUSED_ROOT', PORT_ERROR: 'FAILED_PORT_ERROR' },
  ROOT_OPENED: { ENTRY_ABSENT: 'ENTRY_ABSENT', ENTRY_EXISTS: 'REFUSED_EXISTS', PORT_ERROR: 'FAILED_PORT_ERROR' },
  ENTRY_ABSENT: { CREATED: 'CREATED', ENTRY_EXISTS: 'REFUSED_EXISTS', CREATED_INVALID: 'FAILED_CREATED_ENTRY_INVALID', PORT_ERROR: 'FAILED_PORT_ERROR' },
  CREATED: { WRITTEN: 'WRITTEN', DISK_FULL: 'FAILED_DISK_FULL', PARTIAL: 'FAILED_PARTIAL_WRITE', PORT_ERROR: 'FAILED_PORT_ERROR' },
  WRITTEN: { FILE_SYNCED: 'FILE_SYNCED', FILE_SYNC_FAILED: 'FAILED_FILE_SYNC', PORT_ERROR: 'FAILED_PORT_ERROR' },
  FILE_SYNCED: { FILE_CLOSED: 'FILE_CLOSED', FILE_CLOSE_FAILED: 'FAILED_FILE_CLOSE', PORT_ERROR: 'FAILED_PORT_ERROR' },
  FILE_CLOSED: { DIR_SYNCED: 'DIR_SYNCED', DIR_SYNC_FAILED: 'FAILED_DIR_SYNC', PORT_ERROR: 'FAILED_PORT_ERROR' },
  DIR_SYNCED: { READBACK_MATCH: 'READ_BACK', READBACK_UNAVAILABLE: 'FAILED_READBACK', READBACK_CLOSE_FAILED: 'FAILED_READBACK_CLOSE', IDENTITY_MISMATCH: 'FAILED_IDENTITY_MISMATCH',
    DIGEST_MISMATCH: 'FAILED_DIGEST_MISMATCH', PORT_ERROR: 'FAILED_PORT_ERROR' },
  READ_BACK: { ROOT_REVERIFIED: 'ROOT_REVERIFIED', ROOT_IDENTITY_CHANGED: 'FAILED_ROOT_IDENTITY', PORT_ERROR: 'FAILED_PORT_ERROR' },
  ROOT_REVERIFIED: { ROOT_CLOSED: 'ROOT_CLOSED', ROOT_CLOSE_FAILED: 'FAILED_ROOT_CLOSE', PORT_ERROR: 'FAILED_PORT_ERROR' },
  ROOT_CLOSED: { RECEIPT_ISSUED: 'RECEIPTED' },
});
export type EvidenceStoreV3Transition = { readonly ok: true; readonly next: EvidenceStoreV3State } | { readonly ok: false; readonly rule: 'transition_not_allowed' | 'state_or_event_invalid' };
export function transitionEvidenceStoreV3State(state: unknown, event: unknown): EvidenceStoreV3Transition {
  if (!(EVIDENCE_STORE_V3_STATES as readonly unknown[]).includes(state) || !(EVIDENCE_STORE_V3_EVENTS as readonly unknown[]).includes(event))
    return Object.freeze({ ok: false as const, rule: 'state_or_event_invalid' as const });
  const next = V3_TERMINAL.has(state as EvidenceStoreV3State) ? undefined : V3[state as EvidenceStoreV3State]?.[event as EvidenceStoreV3Event];
  return next === undefined ? Object.freeze({ ok: false as const, rule: 'transition_not_allowed' as const }) : Object.freeze({ ok: true as const, next });
}

export type EvidenceCloseAnswer = 'CLOSED' | 'FAILED' | 'UNKNOWN';
export interface EvidenceCreatedFacts { readonly regular: boolean; readonly nlink: number; readonly uid: number; readonly mode: number }
// The injected port v3 (TEST: an in-memory fake; production: none). Each operation is asked at most once per store.
export interface EvidenceStorePortV3 {
  readonly describeRoot: (root: string) => RootFact | undefined;
  readonly effectiveUid: () => number | undefined;
  // Opens the checked root once (production: a directory handle, no symbolic link followed). undefined: refused.
  readonly openRoot: (root: string) => { readonly handle: object; readonly root: EvidenceFileIdentity } | undefined;
  readonly entryStatus: (root: object, key: string) => 'ABSENT' | 'PRESENT';
  // Exclusive creation (never replaces an entry, no link followed); the new file's handle, identity and facts.
  readonly createExclusive: (root: object, key: string) =>
    | { readonly status: 'CREATED'; readonly file: object; readonly identity: EvidenceFileIdentity; readonly facts: EvidenceCreatedFacts }
    | { readonly status: 'EXISTS' };
  readonly write: (file: object, bytes: Uint8Array) => { readonly status: 'WRITTEN' | 'DISK_FULL'; readonly bytesWritten: number };
  readonly syncFile: (file: object) => EvidenceSyncAnswer;
  readonly closeFile: (file: object) => EvidenceCloseAnswer;
  readonly syncDirectory: (root: object) => EvidenceSyncAnswer;
  // A read through a new handle: the bytes, that handle's file identity, the entry's identity by name, that handle's close.
  readonly readBack: (root: object, key: string) => { readonly bytes: Uint8Array; readonly file: EvidenceFileIdentity; readonly entry: EvidenceFileIdentity; readonly close: EvidenceCloseAnswer } | undefined;
  // The identity of the open root handle and of the root path now.
  readonly reverifyRoot: (root: object) => { readonly handle: EvidenceFileIdentity; readonly path: EvidenceFileIdentity } | undefined;
  readonly closeRoot: (root: object) => EvidenceCloseAnswer;
}
export const EVIDENCE_STORE_PORT_V3_OPERATIONS = Object.freeze(['describeRoot', 'effectiveUid', 'openRoot', 'entryStatus', 'createExclusive', 'write', 'syncFile', 'closeFile',
  'syncDirectory', 'readBack', 'reverifyRoot', 'closeRoot'] as const);
export const EVIDENCE_STORE_RECEIPT_V3_SCHEMA = 'phantom-repro/reference-probe-evidence-store-receipt/v3' as const;
export interface EvidenceStoreReceiptV3 {
  readonly schema: typeof EVIDENCE_STORE_RECEIPT_V3_SCHEMA;
  readonly rootDigest: string;
  readonly key: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly readbackSha256: string;
  readonly rootIdentity: EvidenceFileIdentity;
  readonly fileIdentity: EvidenceFileIdentity;
  readonly trailDigest: string;
  readonly writer: 'INJECTED_PORT';
  readonly integrity: 'DIGEST_AND_READBACK_MATCHED';
  readonly fileSync: 'SYNC_REPORTED_BY_PORT';
  readonly directorySync: 'SYNC_REPORTED_BY_PORT';
  readonly closes: 'FILE_READBACK_AND_ROOT_CLOSED_PER_PORT';
  readonly identity: 'ROOT_FILE_AND_ENTRY_IDENTITY_MATCHED_PER_PORT';
  readonly osResult: 'PORT_REPORTED_NOT_REAL_OS';
  readonly authenticity: 'NOT_PROVEN';
  readonly durability: 'NOT_PROVEN_ON_REAL_OS';
  readonly receiptDigest: string;
}
export type EvidenceHandleState = 'NOT_OPENED' | 'CLOSED' | 'CLOSE_FAILED' | 'CLOSE_UNKNOWN';
export interface EvidenceStoreV3Result {
  readonly state: EvidenceStoreV3State;
  readonly trail: readonly EvidenceStoreV3State[];
  readonly rules: readonly string[];
  readonly receipt: EvidenceStoreReceiptV3 | undefined;
  readonly handles: { readonly root: EvidenceHandleState; readonly file: EvidenceHandleState; readonly readback: EvidenceHandleState };
  readonly residue: 'NONE' | 'PARTIAL_POSSIBLE' | 'ENTRY_LEFT_FOR_OPERATOR';
  readonly recovery: 'NONE' | 'OPERATOR_REQUIRED';
  readonly retry: 'NONE';
  readonly cleanup: 'NONE';
  readonly osResult: 'PORT_REPORTED_NOT_REAL_OS';
  readonly durability: 'NOT_PROVEN_ON_REAL_OS';
}
const ISSUED_V3 = new WeakSet<object>();
export function isIssuedEvidenceStoreReceiptV3(v: unknown): v is EvidenceStoreReceiptV3 {
  return typeof v === 'object' && v !== null && ISSUED_V3.has(v);
}
const closeState = (a: unknown): EvidenceHandleState => (a === 'CLOSED' ? 'CLOSED' : a === 'FAILED' ? 'CLOSE_FAILED' : 'CLOSE_UNKNOWN');

export function storeEvidenceArtifactV3(request: EvidenceStoreRequest, port: EvidenceStorePortV3): EvidenceStoreV3Result {
  let state: EvidenceStoreV3State = 'EMPTY';
  const trail: EvidenceStoreV3State[] = [state];
  const rules: string[] = [];
  let residue: EvidenceStoreV3Result['residue'] = 'NONE';
  let receipt: EvidenceStoreReceiptV3 | undefined;
  const handles: { root: EvidenceHandleState; file: EvidenceHandleState; readback: EvidenceHandleState } = { root: 'NOT_OPENED', file: 'NOT_OPENED', readback: 'NOT_OPENED' };
  let rootHandle: object | undefined;
  let fileHandle: object | undefined;
  let rootOpen = false;
  let fileOpen = false;
  const step = (event: EvidenceStoreV3Event) => {
    const t = transitionEvidenceStoreV3State(state, event);
    state = t.ok ? t.next : 'FAILED_PORT_ERROR';
    trail.push(state);
  };
  // One close attempt for each open handle (never repeated); a throw is an unknown close.
  const closeFileOnce = (): EvidenceHandleState => {
    if (!fileOpen) return handles.file;
    fileOpen = false;
    let a: unknown;
    try { a = port.closeFile(fileHandle as object); } catch { a = undefined; }
    handles.file = closeState(a);
    if (handles.file !== 'CLOSED') rules.push(handles.file === 'CLOSE_FAILED' ? 'file_close_failed' : 'file_close_unknown');
    return handles.file;
  };
  const closeRootOnce = (): EvidenceHandleState => {
    if (!rootOpen) return handles.root;
    rootOpen = false;
    let a: unknown;
    try { a = port.closeRoot(rootHandle as object); } catch { a = undefined; }
    handles.root = closeState(a);
    if (handles.root !== 'CLOSED') rules.push(handles.root === 'CLOSE_FAILED' ? 'root_close_failed' : 'root_close_unknown');
    return handles.root;
  };
  const end = (): EvidenceStoreV3Result => {
    // Failure paths: the open handles get their one close attempt (the state stays the failure).
    if (state !== 'RECEIPTED') { closeFileOnce(); closeRootOnce(); }
    const opened = trail.includes('ROOT_OPENED');
    const operator = state !== 'RECEIPTED' && (opened || handles.root === 'CLOSE_FAILED' || handles.root === 'CLOSE_UNKNOWN');
    return Object.freeze({
      state, trail: Object.freeze([...trail]), rules: Object.freeze([...new Set(rules)]), receipt, handles: Object.freeze({ ...handles }), residue,
      recovery: operator ? 'OPERATOR_REQUIRED' as const : 'NONE' as const, retry: 'NONE' as const, cleanup: 'NONE' as const, osResult: 'PORT_REPORTED_NOT_REAL_OS' as const,
      durability: 'NOT_PROVEN_ON_REAL_OS' as const,
    });
  };
  const portError = (rule: string) => { rules.push(rule); step('PORT_ERROR'); return end(); };
  // The request (nothing is asked of the port before it is well formed).
  const root = request?.root;
  const key = request?.key;
  const bytes = request?.bytes;
  if (!isNormalizedAbsolutePath(root)) rules.push('root_not_normalized_absolute');
  if (typeof key !== 'string' || !KEY.test(key) || key === '.' || key === '..') rules.push('key_invalid');
  if (!(bytes instanceof Uint8Array)) rules.push('bytes_invalid');
  else if (bytes.length > MAX_EVIDENCE_ARTIFACT_BYTES) rules.push('bytes_too_large');
  const sha = bytes instanceof Uint8Array ? sha256Hex(bytes) : undefined;
  if (request?.expectedSha256 !== undefined && (typeof request.expectedSha256 !== 'string' || !HEX64.test(request.expectedSha256) || request.expectedSha256 !== sha)) rules.push('expected_digest_mismatch');
  if (typeof port !== 'object' || port === null || EVIDENCE_STORE_PORT_V3_OPERATIONS.some((k) => typeof (port as unknown as Record<string, unknown>)[k] !== 'function')) rules.push('store_port_absent');
  if (rules.length > 0) { state = 'REFUSED_REQUEST'; trail.push(state); return end(); }
  const r = root as string;
  const k = key as string;
  const b = bytes as Uint8Array;
  // ROOT_OPENED: the shared root rules over the port's fact, then one open.
  let fact: unknown;
  let uid: unknown;
  try { fact = port.describeRoot(r); uid = port.effectiveUid(); } catch { return portError('port_describe_threw'); }
  const effectiveUid = typeof uid === 'number' && Number.isSafeInteger(uid) && uid >= 0 ? uid : undefined;
  const rootRules = rootFactRules(r, fact, effectiveUid);
  if (rootRules.length > 0) { rules.push(...rootRules.map((x) => `root:${x}`)); step('ROOT_REFUSED'); return end(); }
  let opened: unknown;
  try { opened = port.openRoot(r); } catch { return portError('port_open_root_threw'); }
  if (opened === undefined) { rules.push('root_open_refused'); step('ROOT_REFUSED'); return end(); }
  const o = opened as Record<string, unknown>;
  // A handle the port returned is closed once even when the rest of its answer is malformed.
  const hasHandle = typeof o === 'object' && o !== null && typeof o.handle === 'object' && o.handle !== null;
  if (hasHandle) { rootHandle = o.handle as object; rootOpen = true; }
  const rootIdentity = hasHandle && Object.keys(o).sort().join(',') === 'handle,root' ? identityOf(o.root) : undefined;
  if (rootIdentity === undefined) return portError('port_open_root_answer_invalid');
  step('ROOT_OPENED');
  // ENTRY_ABSENT: write once.
  let status: unknown;
  try { status = port.entryStatus(rootHandle as object, k); } catch { return portError('port_entry_status_threw'); }
  if (status === 'PRESENT') { rules.push('artifact_exists_write_once'); step('ENTRY_EXISTS'); return end(); }
  if (status !== 'ABSENT') return portError('port_entry_status_answer_invalid');
  step('ENTRY_ABSENT');
  // CREATED: exclusive; the new file must be a regular file with one link, the runner's, 0600, on the root's device.
  let created: unknown;
  try { created = port.createExclusive(rootHandle as object, k); } catch { residue = 'PARTIAL_POSSIBLE'; return portError('port_create_threw'); }
  const c = created as Record<string, unknown>;
  if (typeof c !== 'object' || c === null) { residue = 'PARTIAL_POSSIBLE'; return portError('port_create_answer_invalid'); }
  if (c.status === 'EXISTS' && Object.keys(c).length === 1) { rules.push('artifact_exists_write_once'); step('ENTRY_EXISTS'); return end(); }
  // A file handle the port returned is closed once even when the rest of its answer is malformed.
  if (c.status === 'CREATED' && typeof c.file === 'object' && c.file !== null) { fileHandle = c.file as object; fileOpen = true; }
  if (c.status !== 'CREATED' || Object.keys(c).sort().join(',') !== 'facts,file,identity,status' || !fileOpen) {
    residue = 'PARTIAL_POSSIBLE'; return portError('port_create_answer_invalid');
  }
  residue = 'ENTRY_LEFT_FOR_OPERATOR';
  const fileIdentity = identityOf(c.identity);
  const f = c.facts as Record<string, unknown> | null;
  const factsOk = typeof f === 'object' && f !== null && Object.keys(f).sort().join(',') === 'mode,nlink,regular,uid' && typeof f.regular === 'boolean' &&
    [f.nlink, f.uid, f.mode].every((x) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0);
  if (fileIdentity === undefined || !factsOk) return portError('port_create_answer_invalid');
  const facts = f as unknown as EvidenceCreatedFacts;
  if (!facts.regular) rules.push('created_entry_not_regular_file');
  if (facts.nlink !== 1) rules.push('created_entry_link_count_not_one');
  if (effectiveUid === undefined || facts.uid !== effectiveUid) rules.push('created_entry_not_owned_by_runner');
  if ((facts.mode & 0o7777) !== 0o600) rules.push('created_entry_not_owner_only');
  if (fileIdentity.dev !== rootIdentity.dev) rules.push('created_entry_other_device');
  if (rules.length > 0) { step('CREATED_INVALID'); return end(); }
  step('CREATED');
  // WRITTEN: all bytes.
  let w: unknown;
  try { w = port.write(fileHandle as object, b); } catch { residue = 'PARTIAL_POSSIBLE'; return portError('port_write_threw'); }
  const wa = w as Record<string, unknown>;
  const written = typeof wa === 'object' && wa !== null && Object.keys(wa).sort().join(',') === 'bytesWritten,status' && typeof wa.bytesWritten === 'number' &&
    Number.isSafeInteger(wa.bytesWritten) && wa.bytesWritten >= 0 && wa.bytesWritten <= b.length;
  if (!written || (wa.status !== 'WRITTEN' && wa.status !== 'DISK_FULL')) { residue = 'PARTIAL_POSSIBLE'; return portError('port_write_answer_invalid'); }
  if (wa.status === 'DISK_FULL') { residue = 'PARTIAL_POSSIBLE'; rules.push('disk_full'); step('DISK_FULL'); return end(); }
  if (wa.bytesWritten !== b.length) { residue = 'PARTIAL_POSSIBLE'; rules.push('partial_write'); step('PARTIAL'); return end(); }
  step('WRITTEN');
  // FILE_SYNCED, then FILE_CLOSED (the sync before the close; a close that is not CLOSED ends here, no receipt).
  let fs1: unknown;
  try { fs1 = port.syncFile(fileHandle as object); } catch { return portError('port_file_sync_threw'); }
  if (fs1 !== 'SYNCED') { rules.push(fs1 === 'NOT_SUPPORTED' ? 'file_sync_not_supported' : fs1 === 'FAILED' ? 'file_sync_failed' : 'port_file_sync_answer_invalid'); step('FILE_SYNC_FAILED'); return end(); }
  step('FILE_SYNCED');
  if (closeFileOnce() !== 'CLOSED') { step('FILE_CLOSE_FAILED'); return end(); }
  step('FILE_CLOSED');
  // DIR_SYNCED: the directory entry, after the file is closed.
  let ds: unknown;
  try { ds = port.syncDirectory(rootHandle as object); } catch { return portError('port_dir_sync_threw'); }
  if (ds !== 'SYNCED') { rules.push(ds === 'NOT_SUPPORTED' ? 'directory_sync_not_supported' : ds === 'FAILED' ? 'directory_sync_failed' : 'port_dir_sync_answer_invalid'); step('DIR_SYNC_FAILED'); return end(); }
  step('DIR_SYNCED');
  // READ_BACK: the read handle closed, then the identities (read handle and entry by name), then the digest.
  let rb: unknown;
  try { rb = port.readBack(rootHandle as object, k); } catch { handles.readback = 'CLOSE_UNKNOWN'; return portError('port_readback_threw'); }
  const a = rb as Record<string, unknown> | undefined;
  const back = typeof a === 'object' && a !== null && Object.keys(a).sort().join(',') === 'bytes,close,entry,file' && a.bytes instanceof Uint8Array ? a.bytes : undefined;
  if (back === undefined) { rules.push('readback_unavailable'); step('READBACK_UNAVAILABLE'); return end(); }
  handles.readback = closeState(a!.close);
  if (handles.readback !== 'CLOSED') { rules.push(handles.readback === 'CLOSE_FAILED' ? 'readback_close_failed' : 'readback_close_unknown'); step('READBACK_CLOSE_FAILED'); return end(); }
  const backFile = identityOf(a!.file);
  const backEntry = identityOf(a!.entry);
  if (backFile === undefined || !sameIdentity(backFile, fileIdentity)) rules.push('file_identity_changed');
  if (backEntry === undefined || !sameIdentity(backEntry, fileIdentity)) rules.push('entry_identity_changed');
  if (rules.length > 0) { step('IDENTITY_MISMATCH'); return end(); }
  const backSha = sha256Hex(back);
  if (back.length !== b.length || backSha !== sha) { rules.push('readback_digest_mismatch'); step('DIGEST_MISMATCH'); return end(); }
  step('READBACK_MATCH');
  // ROOT_REVERIFIED: the open handle and the path still name the opened root.
  let rv: unknown;
  try { rv = port.reverifyRoot(rootHandle as object); } catch { return portError('port_reverify_root_threw'); }
  const v = rv as Record<string, unknown> | undefined;
  const okRv = typeof v === 'object' && v !== null && Object.keys(v).sort().join(',') === 'handle,path';
  const vh = okRv ? identityOf(v!.handle) : undefined;
  const vp = okRv ? identityOf(v!.path) : undefined;
  if (!okRv) return portError('port_reverify_root_answer_invalid');
  if (vh === undefined || !sameIdentity(vh, rootIdentity)) rules.push('root_handle_identity_changed');
  if (vp === undefined || !sameIdentity(vp, rootIdentity)) rules.push('root_path_identity_changed');
  if (rules.length > 0) { step('ROOT_IDENTITY_CHANGED'); return end(); }
  step('ROOT_REVERIFIED');
  // ROOT_CLOSED: the last handle; only then a receipt.
  if (closeRootOnce() !== 'CLOSED') { step('ROOT_CLOSE_FAILED'); return end(); }
  step('ROOT_CLOSED');
  const trailDigest = `sha256:${sha256Hex(canonicalJson([...trail, 'RECEIPTED']) as string)}`;
  const body = {
    schema: EVIDENCE_STORE_RECEIPT_V3_SCHEMA, rootDigest: `sha256:${sha256Hex(r)}`, key: k, sha256: sha as string, bytes: b.length, readbackSha256: backSha,
    rootIdentity: Object.freeze({ ...rootIdentity }), fileIdentity: Object.freeze({ ...fileIdentity }), trailDigest, writer: 'INJECTED_PORT' as const,
    integrity: 'DIGEST_AND_READBACK_MATCHED' as const, fileSync: 'SYNC_REPORTED_BY_PORT' as const, directorySync: 'SYNC_REPORTED_BY_PORT' as const,
    closes: 'FILE_READBACK_AND_ROOT_CLOSED_PER_PORT' as const, identity: 'ROOT_FILE_AND_ENTRY_IDENTITY_MATCHED_PER_PORT' as const, osResult: 'PORT_REPORTED_NOT_REAL_OS' as const,
    authenticity: 'NOT_PROVEN' as const, durability: 'NOT_PROVEN_ON_REAL_OS' as const,
  };
  receipt = Object.freeze({ ...body, receiptDigest: `sha256:${sha256Hex(canonicalJson({ ...body }) as string)}` });
  ISSUED_V3.add(receipt);
  step('RECEIPT_ISSUED');
  residue = 'NONE';
  return end();
}

// A v3 receipt against bytes held by the caller: issued here, unchanged, naming these bytes.
export function evidenceStoreReceiptV3Matches(receipt: unknown, bytes: unknown): boolean {
  if (!isIssuedEvidenceStoreReceiptV3(receipt) || !(bytes instanceof Uint8Array)) return false;
  const { receiptDigest, ...body } = receipt;
  return receiptDigest === `sha256:${sha256Hex(canonicalJson({ ...body }) as string)}` && receipt.sha256 === sha256Hex(bytes) && receipt.readbackSha256 === receipt.sha256 && receipt.bytes === bytes.length;
}

// The production entry of port v3: no production writer is bound. Always REFUSED; nothing is asked or touched.
export function storeEvidenceArtifactV3Production(_request: EvidenceStoreRequest): EvidenceStoreV3Result {
  const bound: boolean = PRODUCTION_EVIDENCE_STORE_WRITER_BOUND;
  return Object.freeze({
    state: 'REFUSED_PRODUCTION' as const, trail: Object.freeze(['EMPTY', 'REFUSED_PRODUCTION'] as const), rules: Object.freeze([bound ? 'production_writer_unexpectedly_bound' : 'production_evidence_store_writer_not_bound']),
    receipt: undefined, handles: Object.freeze({ root: 'NOT_OPENED' as const, file: 'NOT_OPENED' as const, readback: 'NOT_OPENED' as const }), residue: 'NONE' as const,
    recovery: 'NONE' as const, retry: 'NONE' as const, cleanup: 'NONE' as const, osResult: 'PORT_REPORTED_NOT_REAL_OS' as const, durability: 'NOT_PROVEN_ON_REAL_OS' as const,
  });
}

// --- HD-0036-B2-P2 (WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY, P2A Contract Hardening): Port v3.1 ------------------------
// Port v3 above is unchanged (compatibility). Port v3.1 is the contract the file system binding answers
// (reference-probe-evidence-fs-binding.ts); the core is still pure (no file is touched here). Differences to v3:
//   - Root Fact v2: the described root carries its device and inode; the handle openRoot returns must name the same
//     identity (a root replaced between the description and the open is FAILED_ROOT_OPEN_IDENTITY, OPERATOR_REQUIRED).
//     A fact without a valid identity is refused before anything is opened (root_fact_identity_unavailable).
//   - write: WRITTEN (all bytes), SHORT_WRITE (the write made no progress without an error), DISK_FULL, QUOTA_EXCEEDED,
//     each with the bytes written so far; WRITTEN with fewer bytes is a PARTIAL write. Every one but a full WRITTEN ends.
//   - readBack: READ (bytes, identities and the read handle's close), OPEN_FAILED (no read handle was opened) or
//     READ_FAILED (a read handle was opened, the read failed inside the port, and its one close answered). A throw or an
//     answer outside these forms leaves the read handle CLOSE_UNKNOWN (HD-0036-B2-P1-A1 section 5.2): never a receipt.
// Unchanged from v3: the fixed order, one close attempt per handle (never repeated), no receipt unless every close
// answered CLOSED, no retry, no cleanup, OPERATOR_REQUIRED after any failure once the root was opened. A port answer is
// never a real-OS result (osResult PORT_REPORTED_NOT_REAL_OS, durability NOT_PROVEN_ON_REAL_OS). The handle-relative
// contract item (open_relative_to_verified_directory_handle_no_toctou) is NOT met by a path-based binding: the receipt
// says so (handleRelativeResolution NOT_MET, pathResolution PATH_BASED_TOCTOU_NOT_PROVEN); see the binding module.
export interface EvidenceRootFactV2 extends RootFact { readonly dev: number; readonly ino: number }
export type EvidenceWriteAnswerV31 = { readonly status: 'WRITTEN' | 'SHORT_WRITE' | 'DISK_FULL' | 'QUOTA_EXCEEDED'; readonly bytesWritten: number };
export type EvidenceReadBackAnswerV31 =
  | { readonly status: 'READ'; readonly bytes: Uint8Array; readonly file: EvidenceFileIdentity; readonly entry: EvidenceFileIdentity; readonly close: EvidenceCloseAnswer }
  | { readonly status: 'OPEN_FAILED' }
  | { readonly status: 'READ_FAILED'; readonly close: EvidenceCloseAnswer };
export interface EvidenceStorePortV31 {
  readonly describeRoot: (root: string) => EvidenceRootFactV2 | undefined;
  readonly effectiveUid: () => number | undefined;
  readonly openRoot: (root: string) => { readonly handle: object; readonly root: EvidenceFileIdentity } | undefined;
  readonly entryStatus: (root: object, key: string) => 'ABSENT' | 'PRESENT';
  readonly createExclusive: (root: object, key: string) =>
    | { readonly status: 'CREATED'; readonly file: object; readonly identity: EvidenceFileIdentity; readonly facts: EvidenceCreatedFacts }
    | { readonly status: 'EXISTS' };
  readonly write: (file: object, bytes: Uint8Array) => EvidenceWriteAnswerV31;
  readonly syncFile: (file: object) => EvidenceSyncAnswer;
  readonly closeFile: (file: object) => EvidenceCloseAnswer;
  readonly syncDirectory: (root: object) => EvidenceSyncAnswer;
  readonly readBack: (root: object, key: string) => EvidenceReadBackAnswerV31;
  readonly reverifyRoot: (root: object) => { readonly handle: EvidenceFileIdentity; readonly path: EvidenceFileIdentity } | undefined;
  readonly closeRoot: (root: object) => EvidenceCloseAnswer;
}
export const EVIDENCE_STORE_PORT_V31_OPERATIONS = EVIDENCE_STORE_PORT_V3_OPERATIONS;
export const EVIDENCE_STORE_V31_STATES = Object.freeze([...EVIDENCE_STORE_V3_STATES, 'FAILED_ROOT_OPEN_IDENTITY', 'FAILED_SHORT_WRITE', 'FAILED_QUOTA_EXCEEDED'] as const);
export type EvidenceStoreV31State = (typeof EVIDENCE_STORE_V31_STATES)[number];
export const EVIDENCE_STORE_V31_EVENTS = Object.freeze([...EVIDENCE_STORE_V3_EVENTS, 'ROOT_OPEN_IDENTITY_MISMATCH', 'SHORT_WRITE', 'QUOTA_EXCEEDED'] as const);
export type EvidenceStoreV31Event = (typeof EVIDENCE_STORE_V31_EVENTS)[number];
const V31_TERMINAL = new Set<EvidenceStoreV31State>([...V3_TERMINAL, 'FAILED_ROOT_OPEN_IDENTITY', 'FAILED_SHORT_WRITE', 'FAILED_QUOTA_EXCEEDED']);
const V31: Readonly<Partial<Record<EvidenceStoreV31State, Readonly<Partial<Record<EvidenceStoreV31Event, EvidenceStoreV31State>>>>>> = Object.freeze({
  ...V3,
  EMPTY: { ...V3.EMPTY, ROOT_OPEN_IDENTITY_MISMATCH: 'FAILED_ROOT_OPEN_IDENTITY' },
  CREATED: { ...V3.CREATED, SHORT_WRITE: 'FAILED_SHORT_WRITE', QUOTA_EXCEEDED: 'FAILED_QUOTA_EXCEEDED' },
});
export function transitionEvidenceStoreV31State(state: unknown, event: unknown): { readonly ok: true; readonly next: EvidenceStoreV31State } | { readonly ok: false; readonly rule: 'transition_not_allowed' | 'state_or_event_invalid' } {
  if (!(EVIDENCE_STORE_V31_STATES as readonly unknown[]).includes(state) || !(EVIDENCE_STORE_V31_EVENTS as readonly unknown[]).includes(event))
    return Object.freeze({ ok: false as const, rule: 'state_or_event_invalid' as const });
  const next = V31_TERMINAL.has(state as EvidenceStoreV31State) ? undefined : V31[state as EvidenceStoreV31State]?.[event as EvidenceStoreV31Event];
  return next === undefined ? Object.freeze({ ok: false as const, rule: 'transition_not_allowed' as const }) : Object.freeze({ ok: true as const, next });
}
export const EVIDENCE_STORE_RECEIPT_V31_SCHEMA = 'phantom-repro/reference-probe-evidence-store-receipt/v3.1' as const;
export interface EvidenceStoreReceiptV31 extends Omit<EvidenceStoreReceiptV3, 'schema'> {
  readonly schema: typeof EVIDENCE_STORE_RECEIPT_V31_SCHEMA;
  readonly rootFactIdentity: 'DESCRIBED_AND_OPENED_ROOT_IDENTITY_MATCHED_PER_PORT';
  readonly handleRelativeResolution: 'NOT_MET';
  readonly pathResolution: 'PATH_BASED_TOCTOU_NOT_PROVEN';
  readonly sameUidTampering: 'NOT_PROVEN';
}
export interface EvidenceStoreV31Result extends Omit<EvidenceStoreV3Result, 'state' | 'trail' | 'receipt'> {
  readonly state: EvidenceStoreV31State;
  readonly trail: readonly EvidenceStoreV31State[];
  readonly receipt: EvidenceStoreReceiptV31 | undefined;
}
const ISSUED_V31 = new WeakSet<object>();
export function isIssuedEvidenceStoreReceiptV31(v: unknown): v is EvidenceStoreReceiptV31 {
  return typeof v === 'object' && v !== null && ISSUED_V31.has(v);
}
const keysOf = (v: unknown) => (typeof v === 'object' && v !== null ? Object.keys(v).sort().join(',') : '');

export function storeEvidenceArtifactV31(request: EvidenceStoreRequest, port: EvidenceStorePortV31): EvidenceStoreV31Result {
  let state: EvidenceStoreV31State = 'EMPTY';
  const trail: EvidenceStoreV31State[] = [state];
  const rules: string[] = [];
  let residue: EvidenceStoreV31Result['residue'] = 'NONE';
  let receipt: EvidenceStoreReceiptV31 | undefined;
  const handles: { root: EvidenceHandleState; file: EvidenceHandleState; readback: EvidenceHandleState } = { root: 'NOT_OPENED', file: 'NOT_OPENED', readback: 'NOT_OPENED' };
  let rootHandle: object | undefined;
  let fileHandle: object | undefined;
  let rootOpen = false;
  let fileOpen = false;
  const step = (event: EvidenceStoreV31Event) => {
    const t = transitionEvidenceStoreV31State(state, event);
    state = t.ok ? t.next : 'FAILED_PORT_ERROR';
    trail.push(state);
  };
  // One close attempt for each open handle (never repeated); a throw is an unknown close.
  const closeOnce = (which: 'file' | 'root'): EvidenceHandleState => {
    if (which === 'file' ? !fileOpen : !rootOpen) return handles[which];
    if (which === 'file') fileOpen = false; else rootOpen = false;
    let a: unknown;
    try { a = which === 'file' ? port.closeFile(fileHandle as object) : port.closeRoot(rootHandle as object); } catch { a = undefined; }
    handles[which] = closeState(a);
    if (handles[which] !== 'CLOSED') rules.push(`${which}_close_${handles[which] === 'CLOSE_FAILED' ? 'failed' : 'unknown'}`);
    return handles[which];
  };
  const end = (): EvidenceStoreV31Result => {
    if (state !== 'RECEIPTED') { closeOnce('file'); closeOnce('root'); }
    const opened = trail.includes('ROOT_OPENED') || state === 'FAILED_ROOT_OPEN_IDENTITY';
    const operator = state !== 'RECEIPTED' && (opened || handles.root === 'CLOSE_FAILED' || handles.root === 'CLOSE_UNKNOWN');
    return Object.freeze({
      state, trail: Object.freeze([...trail]), rules: Object.freeze([...new Set(rules)]), receipt, handles: Object.freeze({ ...handles }), residue,
      recovery: operator ? 'OPERATOR_REQUIRED' as const : 'NONE' as const, retry: 'NONE' as const, cleanup: 'NONE' as const, osResult: 'PORT_REPORTED_NOT_REAL_OS' as const,
      durability: 'NOT_PROVEN_ON_REAL_OS' as const,
    });
  };
  const portError = (rule: string) => { rules.push(rule); step('PORT_ERROR'); return end(); };
  const root = request?.root;
  const key = request?.key;
  const bytes = request?.bytes;
  if (!isNormalizedAbsolutePath(root)) rules.push('root_not_normalized_absolute');
  if (typeof key !== 'string' || !KEY.test(key) || key === '.' || key === '..') rules.push('key_invalid');
  if (!(bytes instanceof Uint8Array)) rules.push('bytes_invalid');
  else if (bytes.length > MAX_EVIDENCE_ARTIFACT_BYTES) rules.push('bytes_too_large');
  const sha = bytes instanceof Uint8Array ? sha256Hex(bytes) : undefined;
  if (request?.expectedSha256 !== undefined && (typeof request.expectedSha256 !== 'string' || !HEX64.test(request.expectedSha256) || request.expectedSha256 !== sha)) rules.push('expected_digest_mismatch');
  if (typeof port !== 'object' || port === null || EVIDENCE_STORE_PORT_V31_OPERATIONS.some((k) => typeof (port as unknown as Record<string, unknown>)[k] !== 'function')) rules.push('store_port_absent');
  if (rules.length > 0) { state = 'REFUSED_REQUEST'; trail.push(state); return end(); }
  const r = root as string;
  const k = key as string;
  const b = bytes as Uint8Array;
  // Root Fact v2: the shared root rules and a valid identity, before anything is opened.
  let fact: unknown;
  let uid: unknown;
  try { fact = port.describeRoot(r); uid = port.effectiveUid(); } catch { return portError('port_describe_threw'); }
  const effectiveUid = typeof uid === 'number' && Number.isSafeInteger(uid) && uid >= 0 ? uid : undefined;
  const rootRules = [...rootFactRules(r, fact, effectiveUid)];
  const factIdentity = typeof fact === 'object' && fact !== null ? identityOf({ dev: (fact as Record<string, unknown>).dev, ino: (fact as Record<string, unknown>).ino }) : undefined;
  if (factIdentity === undefined && !rootRules.includes('root_fact_unavailable')) rootRules.push('root_fact_identity_unavailable');
  if (rootRules.length > 0) { rules.push(...rootRules.map((x) => `root:${x}`)); step('ROOT_REFUSED'); return end(); }
  let opened: unknown;
  try { opened = port.openRoot(r); } catch { return portError('port_open_root_threw'); }
  if (opened === undefined) { rules.push('root_open_refused'); step('ROOT_REFUSED'); return end(); }
  const o = opened as Record<string, unknown>;
  const hasHandle = typeof o === 'object' && o !== null && typeof o.handle === 'object' && o.handle !== null;
  if (hasHandle) { rootHandle = o.handle as object; rootOpen = true; }
  const rootIdentity = hasHandle && keysOf(o) === 'handle,root' ? identityOf(o.root) : undefined;
  if (rootIdentity === undefined) return portError('port_open_root_answer_invalid');
  // The opened root is the described root (a replacement between the two is detected; one in the other direction and
  // back, ABA, is not: NOT_PROVEN).
  if (!sameIdentity(rootIdentity, factIdentity as EvidenceFileIdentity)) { rules.push('root_identity_changed_between_describe_and_open'); step('ROOT_OPEN_IDENTITY_MISMATCH'); return end(); }
  step('ROOT_OPENED');
  let status: unknown;
  try { status = port.entryStatus(rootHandle as object, k); } catch { return portError('port_entry_status_threw'); }
  if (status === 'PRESENT') { rules.push('artifact_exists_write_once'); step('ENTRY_EXISTS'); return end(); }
  if (status !== 'ABSENT') return portError('port_entry_status_answer_invalid');
  step('ENTRY_ABSENT');
  let created: unknown;
  try { created = port.createExclusive(rootHandle as object, k); } catch { residue = 'PARTIAL_POSSIBLE'; return portError('port_create_threw'); }
  const c = created as Record<string, unknown>;
  if (typeof c !== 'object' || c === null) { residue = 'PARTIAL_POSSIBLE'; return portError('port_create_answer_invalid'); }
  if (c.status === 'EXISTS' && Object.keys(c).length === 1) { rules.push('artifact_exists_write_once'); step('ENTRY_EXISTS'); return end(); }
  if (c.status === 'CREATED' && typeof c.file === 'object' && c.file !== null) { fileHandle = c.file as object; fileOpen = true; }
  if (c.status !== 'CREATED' || keysOf(c) !== 'facts,file,identity,status' || !fileOpen) { residue = 'PARTIAL_POSSIBLE'; return portError('port_create_answer_invalid'); }
  residue = 'ENTRY_LEFT_FOR_OPERATOR';
  const fileIdentity = identityOf(c.identity);
  const f = c.facts as Record<string, unknown> | null;
  const factsOk = typeof f === 'object' && f !== null && keysOf(f) === 'mode,nlink,regular,uid' && typeof f.regular === 'boolean' &&
    [f.nlink, f.uid, f.mode].every((x) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0);
  if (fileIdentity === undefined || !factsOk) return portError('port_create_answer_invalid');
  const facts = f as unknown as EvidenceCreatedFacts;
  if (!facts.regular) rules.push('created_entry_not_regular_file');
  if (facts.nlink !== 1) rules.push('created_entry_link_count_not_one');
  if (effectiveUid === undefined || facts.uid !== effectiveUid) rules.push('created_entry_not_owned_by_runner');
  if ((facts.mode & 0o7777) !== 0o600) rules.push('created_entry_not_owner_only');
  if (fileIdentity.dev !== rootIdentity.dev) rules.push('created_entry_other_device');
  if (rules.length > 0) { step('CREATED_INVALID'); return end(); }
  step('CREATED');
  // WRITTEN: all bytes; a short write, a full disk and an exceeded quota are told apart (each ends).
  let w: unknown;
  try { w = port.write(fileHandle as object, b); } catch { residue = 'PARTIAL_POSSIBLE'; return portError('port_write_threw'); }
  const wa = w as Record<string, unknown>;
  const writeOk = keysOf(wa) === 'bytesWritten,status' && typeof wa.bytesWritten === 'number' && Number.isSafeInteger(wa.bytesWritten) && wa.bytesWritten >= 0 && wa.bytesWritten <= b.length;
  if (!writeOk || !['WRITTEN', 'SHORT_WRITE', 'DISK_FULL', 'QUOTA_EXCEEDED'].includes(wa.status as string)) { residue = 'PARTIAL_POSSIBLE'; return portError('port_write_answer_invalid'); }
  if (wa.status !== 'WRITTEN' || wa.bytesWritten !== b.length) residue = 'PARTIAL_POSSIBLE';
  if (wa.status === 'DISK_FULL') { rules.push('disk_full'); step('DISK_FULL'); return end(); }
  if (wa.status === 'QUOTA_EXCEEDED') { rules.push('quota_exceeded'); step('QUOTA_EXCEEDED'); return end(); }
  if (wa.status === 'SHORT_WRITE') { rules.push('short_write'); step('SHORT_WRITE'); return end(); }
  if (wa.bytesWritten !== b.length) { rules.push('partial_write'); step('PARTIAL'); return end(); }
  step('WRITTEN');
  let fs1: unknown;
  try { fs1 = port.syncFile(fileHandle as object); } catch { return portError('port_file_sync_threw'); }
  if (fs1 !== 'SYNCED') { rules.push(fs1 === 'NOT_SUPPORTED' ? 'file_sync_not_supported' : fs1 === 'FAILED' ? 'file_sync_failed' : 'port_file_sync_answer_invalid'); step('FILE_SYNC_FAILED'); return end(); }
  step('FILE_SYNCED');
  if (closeOnce('file') !== 'CLOSED') { step('FILE_CLOSE_FAILED'); return end(); }
  step('FILE_CLOSED');
  let ds: unknown;
  try { ds = port.syncDirectory(rootHandle as object); } catch { return portError('port_dir_sync_threw'); }
  if (ds !== 'SYNCED') { rules.push(ds === 'NOT_SUPPORTED' ? 'directory_sync_not_supported' : ds === 'FAILED' ? 'directory_sync_failed' : 'port_dir_sync_answer_invalid'); step('DIR_SYNC_FAILED'); return end(); }
  step('DIR_SYNCED');
  // READ_BACK: success, open failure and read failure are separate answers; the read handle's close is always stated.
  let rb: unknown;
  try { rb = port.readBack(rootHandle as object, k); } catch { handles.readback = 'CLOSE_UNKNOWN'; rules.push('readback_close_unknown'); return portError('port_readback_threw'); }
  const a = rb as Record<string, unknown>;
  const rk = keysOf(a);
  if (a?.status === 'OPEN_FAILED' && rk === 'status') { rules.push('readback_open_failed'); step('READBACK_UNAVAILABLE'); return end(); }
  if (a?.status === 'READ_FAILED' && rk === 'close,status') {
    handles.readback = closeState(a.close);
    rules.push('readback_read_failed');
    if (handles.readback !== 'CLOSED') { rules.push(handles.readback === 'CLOSE_FAILED' ? 'readback_close_failed' : 'readback_close_unknown'); step('READBACK_CLOSE_FAILED'); return end(); }
    step('READBACK_UNAVAILABLE'); return end();
  }
  if (a?.status !== 'READ' || rk !== 'bytes,close,entry,file,status' || !(a.bytes instanceof Uint8Array)) {
    // An answer outside the closed forms: whether a read handle is open is not known.
    handles.readback = 'CLOSE_UNKNOWN'; rules.push('readback_close_unknown'); return portError('port_readback_answer_invalid');
  }
  const back = a.bytes;
  handles.readback = closeState(a.close);
  if (handles.readback !== 'CLOSED') { rules.push(handles.readback === 'CLOSE_FAILED' ? 'readback_close_failed' : 'readback_close_unknown'); step('READBACK_CLOSE_FAILED'); return end(); }
  const backFile = identityOf(a.file);
  const backEntry = identityOf(a.entry);
  if (backFile === undefined || !sameIdentity(backFile, fileIdentity)) rules.push('file_identity_changed');
  if (backEntry === undefined || !sameIdentity(backEntry, fileIdentity)) rules.push('entry_identity_changed');
  if (rules.length > 0) { step('IDENTITY_MISMATCH'); return end(); }
  const backSha = sha256Hex(back);
  if (back.length !== b.length || backSha !== sha) { rules.push('readback_digest_mismatch'); step('DIGEST_MISMATCH'); return end(); }
  step('READBACK_MATCH');
  let rv: unknown;
  try { rv = port.reverifyRoot(rootHandle as object); } catch { return portError('port_reverify_root_threw'); }
  const v = rv as Record<string, unknown> | undefined;
  if (keysOf(v) !== 'handle,path') return portError('port_reverify_root_answer_invalid');
  const vh = identityOf(v!.handle);
  const vp = identityOf(v!.path);
  if (vh === undefined || !sameIdentity(vh, rootIdentity)) rules.push('root_handle_identity_changed');
  if (vp === undefined || !sameIdentity(vp, rootIdentity)) rules.push('root_path_identity_changed');
  if (rules.length > 0) { step('ROOT_IDENTITY_CHANGED'); return end(); }
  step('ROOT_REVERIFIED');
  if (closeOnce('root') !== 'CLOSED') { step('ROOT_CLOSE_FAILED'); return end(); }
  step('ROOT_CLOSED');
  const trailDigest = `sha256:${sha256Hex(canonicalJson([...trail, 'RECEIPTED']) as string)}`;
  const body = {
    schema: EVIDENCE_STORE_RECEIPT_V31_SCHEMA, rootDigest: `sha256:${sha256Hex(r)}`, key: k, sha256: sha as string, bytes: b.length, readbackSha256: backSha,
    rootIdentity: Object.freeze({ ...rootIdentity }), fileIdentity: Object.freeze({ ...fileIdentity }), trailDigest, writer: 'INJECTED_PORT' as const,
    integrity: 'DIGEST_AND_READBACK_MATCHED' as const, fileSync: 'SYNC_REPORTED_BY_PORT' as const, directorySync: 'SYNC_REPORTED_BY_PORT' as const,
    closes: 'FILE_READBACK_AND_ROOT_CLOSED_PER_PORT' as const, identity: 'ROOT_FILE_AND_ENTRY_IDENTITY_MATCHED_PER_PORT' as const, osResult: 'PORT_REPORTED_NOT_REAL_OS' as const,
    authenticity: 'NOT_PROVEN' as const, durability: 'NOT_PROVEN_ON_REAL_OS' as const, rootFactIdentity: 'DESCRIBED_AND_OPENED_ROOT_IDENTITY_MATCHED_PER_PORT' as const,
    handleRelativeResolution: 'NOT_MET' as const, pathResolution: 'PATH_BASED_TOCTOU_NOT_PROVEN' as const, sameUidTampering: 'NOT_PROVEN' as const,
  };
  receipt = Object.freeze({ ...body, receiptDigest: `sha256:${sha256Hex(canonicalJson({ ...body }) as string)}` });
  ISSUED_V31.add(receipt);
  step('RECEIPT_ISSUED');
  residue = 'NONE';
  return end();
}

export function evidenceStoreReceiptV31Matches(receipt: unknown, bytes: unknown): boolean {
  if (!isIssuedEvidenceStoreReceiptV31(receipt) || !(bytes instanceof Uint8Array)) return false;
  const { receiptDigest, ...body } = receipt;
  return receiptDigest === `sha256:${sha256Hex(canonicalJson({ ...body }) as string)}` && receipt.sha256 === sha256Hex(bytes) && receipt.readbackSha256 === receipt.sha256 && receipt.bytes === bytes.length;
}

// The production entry of port v3.1: no production writer is bound. Always REFUSED; nothing is asked or touched.
export function storeEvidenceArtifactV31Production(_request: EvidenceStoreRequest): EvidenceStoreV31Result {
  const bound: boolean = PRODUCTION_EVIDENCE_STORE_WRITER_BOUND;
  return Object.freeze({
    state: 'REFUSED_PRODUCTION' as const, trail: Object.freeze(['EMPTY', 'REFUSED_PRODUCTION'] as const), rules: Object.freeze([bound ? 'production_writer_unexpectedly_bound' : 'production_evidence_store_writer_not_bound']),
    receipt: undefined, handles: Object.freeze({ root: 'NOT_OPENED' as const, file: 'NOT_OPENED' as const, readback: 'NOT_OPENED' as const }), residue: 'NONE' as const,
    recovery: 'NONE' as const, retry: 'NONE' as const, cleanup: 'NONE' as const, osResult: 'PORT_REPORTED_NOT_REAL_OS' as const, durability: 'NOT_PROVEN_ON_REAL_OS' as const,
  });
}
