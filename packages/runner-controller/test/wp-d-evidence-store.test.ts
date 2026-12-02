// HD-0036-A WP-1, HD-0036-B1 port v2: the Evidence Store decision core (reference-probe-evidence-store.ts) over an
// in-memory fake port. No file is opened, written, synced or read: the "disk" is a Map, the handle a plain object, a file
// identity a pair of numbers. A SYNCED answer of the fake is only what it said. A receipt says what the fake answered; durability on a
// real OS stays NOT_PROVEN_ON_REAL_OS, and no production writer exists.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  EVIDENCE_STORE_EVENTS,
  EVIDENCE_STORE_STATES,
  EVIDENCE_STORE_WRITER_CONTRACT,
  PRODUCTION_EVIDENCE_STORE_WRITER_BOUND,
  evidenceStoreReceiptMatches,
  isIssuedEvidenceStoreReceipt,
  storeEvidenceArtifact,
  storeEvidenceArtifactProduction,
  transitionEvidenceStoreState,
  type EvidenceStorePort,
  // HD-0036-B2-P1: port v3.
  EVIDENCE_STORE_V3_EVENTS,
  EVIDENCE_STORE_V3_STATES,
  evidenceStoreReceiptV3Matches,
  isIssuedEvidenceStoreReceiptV3,
  storeEvidenceArtifactV3,
  storeEvidenceArtifactV3Production,
  transitionEvidenceStoreV3State,
  type EvidenceStorePortV3,
} from '../src/reference-probe-evidence-store.ts';
import { checkProductionConfig, rootFactRules, type RootFact } from '../src/reference-probe-production-config.ts';

const ROOT = '/Users/op/.prc-private/evidence';
const UID = 501;
const BYTES = new TextEncoder().encode('{"schema":"synthetic evidence"}\n');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
type Behaviour = Partial<{ fact: RootFact | undefined; exists: boolean | 'throw'; create: 'ok' | 'exists' | 'disk_full' | 'disk_full_0' | 'partial' | 'throw' | 'bad' | 'no_identity' | 'bad_identity';
  fileSync: 'SYNCED' | 'FAILED' | 'NOT_SUPPORTED' | 'weird' | 'absent';
  sync: 'SYNCED' | 'FAILED' | 'NOT_SUPPORTED' | 'throw' | 'weird'; readBack: 'same' | 'flipped' | 'short' | 'absent' | 'throw' | 'bare' | 'other_root' | 'other_file' | 'no_identity';
  open: 'ok' | 'refused' | 'throw' | 'bad' | 'bad_identity' }>;
const ROOT_ID = { dev: 16777230, ino: 4242 };
const FILE_ID = { dev: 16777230, ino: 9001 };
function fake(b: Behaviour = {}) {
  const disk = new Map<string, Uint8Array>();
  const calls: string[] = [];
  const handle = Object.freeze({ fakeHandle: ROOT });
  const keyOf = (h: object, k: string) => { assert.equal(h, handle, 'every operation names the opened handle'); return `${ROOT}/${k}`; };
  const port: EvidenceStorePort = {
    describeRoot: (r) => { calls.push('describeRoot'); return 'fact' in b ? b.fact : { kind: 'DIRECTORY', realPath: r, ownerUid: UID, mode: 0o40700, ancestorHasLink: false }; },
    effectiveUid: () => UID,
    openRoot: () => {
      calls.push('openRoot');
      switch (b.open ?? 'ok') {
        case 'refused': return undefined;
        case 'throw': throw new Error('io');
        case 'bad': return { handle } as never;
        case 'bad_identity': return { handle, root: { dev: 1, ino: 0 } };
        default: return { handle, root: ROOT_ID };
      }
    },
    exists: (h, k) => { calls.push('exists'); if (b.exists === 'throw') throw new Error('io'); return b.exists ?? disk.has(keyOf(h, k)); },
    createExclusive: (h, k, bytes) => {
      calls.push('create');
      const key = keyOf(h, k);
      const fileSync = (b.fileSync ?? 'SYNCED') as 'SYNCED';
      switch (b.create ?? 'ok') {
        case 'exists': return { status: 'EXISTS' };
        case 'disk_full': disk.set(key, bytes.slice(0, 3)); return { status: 'DISK_FULL', bytesWritten: 3 };
        case 'disk_full_0': return { status: 'DISK_FULL', bytesWritten: 0 };
        case 'partial': disk.set(key, bytes.slice(0, bytes.length - 1)); return { status: 'CREATED', bytesWritten: bytes.length - 1, fileSync, file: FILE_ID };
        case 'throw': throw new Error('ENOSPC /Users/op secret');
        case 'bad': return { status: 'CREATED' } as never;
        case 'no_identity': disk.set(key, bytes.slice()); return { status: 'CREATED', bytesWritten: bytes.length, fileSync } as never;
        case 'bad_identity': disk.set(key, bytes.slice()); return { status: 'CREATED', bytesWritten: bytes.length, fileSync, file: { dev: 1.5, ino: -2 } };
        default:
          if (disk.has(key)) return { status: 'EXISTS' };
          disk.set(key, bytes.slice());
          if (b.fileSync === 'absent') return { status: 'CREATED', bytesWritten: bytes.length, file: FILE_ID } as never;
          return { status: 'CREATED', bytesWritten: bytes.length, fileSync, file: FILE_ID };
      }
    },
    syncDirectory: (h) => { calls.push('sync'); assert.equal(h, handle); if (b.sync === 'throw') throw new Error('io'); return (b.sync ?? 'SYNCED') as 'SYNCED'; },
    readBack: (h, k) => {
      calls.push('readBack');
      const v = disk.get(keyOf(h, k));
      const wrap = (bytes: Uint8Array) => ({ bytes, file: FILE_ID, root: ROOT_ID });
      switch (b.readBack ?? 'same') {
        case 'flipped': { const c = v!.slice(); c[0] = c[0]! ^ 1; return wrap(c); }
        case 'short': return wrap(v!.slice(1));
        case 'absent': return undefined;
        case 'throw': throw new Error('io');
        case 'bare': return v as never;
        case 'other_root': return { bytes: v!, file: FILE_ID, root: { ...ROOT_ID, ino: ROOT_ID.ino + 1 } };
        case 'other_file': return { bytes: v!, file: { ...FILE_ID, ino: FILE_ID.ino + 1 }, root: ROOT_ID };
        case 'no_identity': return { bytes: v!, file: { dev: -1, ino: 0 }, root: ROOT_ID };
        default: return wrap(v!);
      }
    },
  };
  return { port, disk, calls };
}
const store = (f: ReturnType<typeof fake>, over: Record<string, unknown> = {}) => storeEvidenceArtifact({ root: ROOT, key: 'manifest.json', bytes: BYTES, ...over } as never, f.port);

test('WP-1 / B1 store: one write once through the port: root checked and opened, created, file synced, directory synced, same identities, read back equal -> receipt; durability and authenticity NOT_PROVEN', () => {
  const f = fake();
  const r = store(f, { expectedSha256: sha(BYTES) });
  assert.equal(r.state, 'RECEIPTED', JSON.stringify(r.rules));
  assert.deepEqual(r.trail, ['EMPTY', 'ROOT_CHECKED', 'RESERVED', 'WRITTEN', 'FILE_SYNCED', 'SYNCED', 'VERIFIED', 'RECEIPTED']);
  assert.deepEqual(f.calls, ['describeRoot', 'openRoot', 'exists', 'create', 'sync', 'readBack']);
  const c = r.receipt!;
  assert.deepEqual([c.sha256, c.readbackSha256, c.bytes, c.key], [sha(BYTES), sha(BYTES), BYTES.length, 'manifest.json']);
  assert.deepEqual([c.writer, c.integrity, c.authenticity, c.durability, r.durability], ['INJECTED_PORT', 'DIGEST_AND_READBACK_MATCHED', 'NOT_PROVEN', 'NOT_PROVEN_ON_REAL_OS', 'NOT_PROVEN_ON_REAL_OS']);
  // HD-0036-B1: a SYNCED answer of the port is reported, never a durability proof.
  assert.deepEqual([c.schema, c.fileSync, c.directorySync, c.identity], ['phantom-repro/reference-probe-evidence-store-receipt/v2', 'SYNC_REPORTED_BY_PORT', 'SYNC_REPORTED_BY_PORT', 'ROOT_AND_FILE_IDENTITY_MATCHED_PER_PORT']);
  assert.ok(!JSON.stringify(c).includes(ROOT), 'the root path is kept as a digest only');
  assert.ok(isIssuedEvidenceStoreReceipt(c) && !isIssuedEvidenceStoreReceipt({ ...c }));
  assert.equal(evidenceStoreReceiptMatches(c, BYTES), true);
  assert.equal(evidenceStoreReceiptMatches(c, new TextEncoder().encode('other')), false);
  const same = BYTES.slice(); same[1] = same[1]! ^ 1;
  assert.equal(evidenceStoreReceiptMatches(c, same), false, 'same size, other bytes');
  assert.equal(evidenceStoreReceiptMatches({ ...c }, BYTES), false);
  assert.deepEqual([r.residue, r.recovery, r.cleanup], ['NONE', 'NONE', 'NONE']);
});

test('WP-1 store: write once: an existing key is never replaced, also when the port reports it only at creation; the old bytes stay', () => {
  const f = fake();
  assert.equal(store(f).state, 'RECEIPTED');
  const old = f.disk.get(`${ROOT}/manifest.json`)!;
  const again = store(f, { bytes: new TextEncoder().encode('changed') });
  assert.deepEqual([again.state, again.rules, again.receipt], ['REFUSED_EXISTS', ['artifact_exists_write_once'], undefined]);
  assert.deepEqual(f.disk.get(`${ROOT}/manifest.json`), old);
  // The absence check comes first: a reported existing key is never handed to the creation at all.
  const pre = fake({ exists: true });
  const preR = store(pre);
  assert.deepEqual([preR.state, pre.calls], ['REFUSED_EXISTS', ['describeRoot', 'openRoot', 'exists']]);
  assert.equal(pre.disk.size, 0);
  const race = store(fake({ create: 'exists' }));
  assert.deepEqual([race.state, race.trail.at(-1)], ['REFUSED_EXISTS', 'REFUSED_EXISTS']);
});

test('WP-1 store: disk full, partial write, sync failure, read back missing or different, a throwing port: no receipt, nothing removed, operator recovery', () => {
  const cases: [Behaviour, string, string, string][] = [
    [{ create: 'disk_full' }, 'FAILED_DISK_FULL', 'disk_full', 'PARTIAL_POSSIBLE'],
    [{ create: 'disk_full_0' }, 'FAILED_DISK_FULL', 'disk_full', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ create: 'partial' }, 'FAILED_PARTIAL_WRITE', 'partial_write', 'PARTIAL_POSSIBLE'],
    [{ create: 'throw' }, 'FAILED_PORT_ERROR', 'port_create_threw', 'PARTIAL_POSSIBLE'],
    [{ create: 'bad' }, 'FAILED_PORT_ERROR', 'port_create_answer_invalid', 'PARTIAL_POSSIBLE'],
    // HD-0036-B1: the file sync result, separate from the directory sync result; neither failure gets a receipt.
    [{ fileSync: 'FAILED' }, 'FAILED_FILE_SYNC', 'file_sync_failed', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ fileSync: 'NOT_SUPPORTED' }, 'FAILED_FILE_SYNC', 'file_sync_not_supported', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ fileSync: 'weird' }, 'FAILED_FILE_SYNC', 'port_file_sync_answer_invalid', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ fileSync: 'absent' }, 'FAILED_PORT_ERROR', 'port_create_answer_invalid', 'PARTIAL_POSSIBLE'],
    [{ create: 'no_identity' }, 'FAILED_PORT_ERROR', 'port_create_answer_invalid', 'PARTIAL_POSSIBLE'],
    [{ create: 'bad_identity' }, 'FAILED_PORT_ERROR', 'port_create_answer_invalid', 'PARTIAL_POSSIBLE'],
    [{ sync: 'FAILED' }, 'FAILED_SYNC', 'directory_sync_failed', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ sync: 'NOT_SUPPORTED' }, 'FAILED_SYNC', 'directory_sync_not_supported', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ sync: 'weird' }, 'FAILED_SYNC', 'port_sync_answer_invalid', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ sync: 'throw' }, 'FAILED_PORT_ERROR', 'port_sync_threw', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ readBack: 'absent' }, 'FAILED_READBACK', 'readback_unavailable', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ readBack: 'flipped' }, 'FAILED_DIGEST_MISMATCH', 'readback_digest_mismatch', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ readBack: 'short' }, 'FAILED_DIGEST_MISMATCH', 'readback_digest_mismatch', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ readBack: 'throw' }, 'FAILED_PORT_ERROR', 'port_readback_threw', 'ENTRY_LEFT_FOR_OPERATOR'],
    // HD-0036-B1: the read back must name the opened root and the created file (a replaced directory or entry).
    [{ readBack: 'other_root' }, 'FAILED_IDENTITY_MISMATCH', 'root_identity_changed', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ readBack: 'other_file' }, 'FAILED_IDENTITY_MISMATCH', 'file_identity_changed', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ readBack: 'no_identity' }, 'FAILED_IDENTITY_MISMATCH', 'file_identity_changed', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ readBack: 'bare' }, 'FAILED_READBACK', 'readback_unavailable', 'ENTRY_LEFT_FOR_OPERATOR'],
    [{ open: 'refused' }, 'REFUSED_ROOT', 'root_open_refused', 'NONE'],
    [{ open: 'throw' }, 'FAILED_PORT_ERROR', 'port_open_root_threw', 'NONE'],
    [{ open: 'bad' }, 'FAILED_PORT_ERROR', 'port_open_root_answer_invalid', 'NONE'],
    [{ open: 'bad_identity' }, 'FAILED_PORT_ERROR', 'port_open_root_answer_invalid', 'NONE'],
    [{ exists: 'throw' }, 'FAILED_PORT_ERROR', 'port_exists_threw', 'NONE'],
  ];
  for (const [b, state, rule, residue] of cases) {
    const f = fake(b);
    const before = new Map(f.disk);
    const r = store(f);
    assert.deepEqual([r.state, r.rules, r.receipt, r.residue], [state, [rule], undefined, residue], JSON.stringify(b));
    assert.equal(r.recovery, residue === 'NONE' ? 'NONE' : 'OPERATOR_REQUIRED');
    assert.equal(r.cleanup, 'NONE');
    if (b.create !== 'disk_full' && b.create !== 'partial') for (const [k, v] of f.disk) assert.ok(!before.has(k) || before.get(k) === v, 'nothing removed or replaced');
    assert.ok(!JSON.stringify(r).includes('secret'), 'no port message is kept');
    // Never a retry: a terminal state has no next transition.
    assert.equal(transitionEvidenceStoreState(r.state, 'CREATED').ok, false);
  }
  // A partial write keeps its bytes for the operator (never removed or truncated here).
  const p = fake({ create: 'partial' });
  store(p);
  assert.equal(p.disk.get(`${ROOT}/manifest.json`)!.length, BYTES.length - 1);
});

test('WP-1 store: the root uses the shared root rules (symlink, owner, mode, ancestor link); a bad request asks the port nothing', () => {
  for (const [fact, rule] of [
    [{ kind: 'SYMLINK', realPath: '/x', ownerUid: UID, mode: 0o40700, ancestorHasLink: false }, 'root:root_is_symlink'],
    [{ kind: 'DIRECTORY', realPath: ROOT, ownerUid: 0, mode: 0o40700, ancestorHasLink: false }, 'root:root_not_owned_by_user'],
    [{ kind: 'DIRECTORY', realPath: ROOT, ownerUid: UID, mode: 0o40755, ancestorHasLink: false }, 'root:root_not_owner_only'],
    [{ kind: 'DIRECTORY', realPath: ROOT, ownerUid: UID, mode: 0o40700, ancestorHasLink: undefined }, 'root:root_ancestor_link_or_unknown'],
    [undefined, 'root:root_fact_unavailable'],
  ] as const) {
    const f = fake({ fact: fact as RootFact | undefined });
    const r = store(f);
    assert.equal(r.state, 'REFUSED_ROOT');
    assert.ok(r.rules.includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
    assert.deepEqual(f.calls, ['describeRoot'], 'nothing is created under a refused root');
    // The same rule function the layout check uses (one rule, no duplicate).
    assert.deepEqual(rootFactRules(ROOT, fact, UID).map((x) => `root:${x}`), r.rules);
  }
  for (const over of [{ key: '../x' }, { key: 'a/b' }, { key: '' }, { key: '.' }, { root: 'relative' }, { root: '/a/../b' }, { bytes: 'text' }, { expectedSha256: '0'.repeat(64) }]) {
    const f = fake();
    const r = store(f, over);
    assert.equal(r.state, 'REFUSED_REQUEST', JSON.stringify(over));
    assert.deepEqual(f.calls, [], JSON.stringify(over));
  }
  assert.equal(storeEvidenceArtifact({ root: ROOT, key: 'k', bytes: BYTES }, {} as never).rules[0], 'store_port_absent');
  // The layout check and the store agree on the same fact (shared rule).
  const facts = { kind: 'DIRECTORY', realPath: '/elsewhere', ownerUid: UID, mode: 0o40700, ancestorHasLink: false } as const;
  assert.deepEqual(rootFactRules(ROOT, facts, UID), ['root_path_has_symlink']);
  assert.equal(typeof checkProductionConfig, 'function');
});

test('WP-1 store: the state machine has only the listed transitions; production is REFUSED (no writer bound) and the writer contract is stated', () => {
  assert.equal(transitionEvidenceStoreState('EMPTY', 'CREATED').ok, false, 'no write before the root check');
  assert.equal(transitionEvidenceStoreState('ROOT_CHECKED', 'CREATED').ok, false, 'no write before the absence check');
  assert.equal(transitionEvidenceStoreState('WRITTEN', 'READBACK_MATCH').ok, false, 'no read back before the sync');
  // HD-0036-B1: the directory sync never replaces the file sync, and no receipt without both.
  assert.equal(transitionEvidenceStoreState('WRITTEN', 'SYNCED').ok, false, 'no directory sync before the file sync');
  assert.equal(transitionEvidenceStoreState('FILE_SYNCED', 'READBACK_MATCH').ok, false, 'no read back before the directory sync');
  assert.equal(transitionEvidenceStoreState('FILE_SYNCED', 'RECEIPT_ISSUED').ok, false);
  assert.equal(transitionEvidenceStoreState('FAILED_FILE_SYNC', 'FILE_SYNCED').ok, false);
  assert.equal(transitionEvidenceStoreState('FAILED_IDENTITY_MISMATCH', 'READBACK_MATCH').ok, false);
  assert.equal(transitionEvidenceStoreState('SYNCED', 'RECEIPT_ISSUED').ok, false, 'no receipt before the read back');
  assert.equal(transitionEvidenceStoreState('RECEIPTED', 'CREATED').ok, false);
  assert.equal(transitionEvidenceStoreState('BOGUS', 'CREATED').ok, false);
  let reachable = 0;
  for (const s of EVIDENCE_STORE_STATES) for (const e of EVIDENCE_STORE_EVENTS) if (transitionEvidenceStoreState(s, e).ok) reachable += 1;
  assert.equal(reachable, 23, "3 + 3 + 5 + 3 + 3 + 5 + 1 transitions (HD-0036-B1: the file sync step and the identity mismatch)");
  const p = storeEvidenceArtifactProduction({ root: ROOT, key: 'manifest.json', bytes: BYTES });
  assert.deepEqual([p.state, p.rules, p.receipt], ['REFUSED_PRODUCTION', ['production_evidence_store_writer_not_bound'], undefined]);
  assert.equal(PRODUCTION_EVIDENCE_STORE_WRITER_BOUND, false);
  for (const c of ['exclusive_create_never_replace_existing', 'no_symbolic_link_followed_in_any_component', 'open_relative_to_verified_directory_handle_no_toctou', 'directory_sync_after_create'])
    assert.ok(EVIDENCE_STORE_WRITER_CONTRACT.includes(c as never), c);
});

// --- HD-0036-B2-P1: Port v3 (every close a step; no receipt before the root handle answered CLOSED) ----------------
type V3Behaviour = Partial<Record<'describe' | 'open' | 'entry' | 'create' | 'facts' | 'write' | 'syncFile' | 'closeFile' | 'syncDir' | 'readBack' | 'readClose' | 'reverify' | 'closeRoot', string>>;
function fakeV3(b: V3Behaviour = {}) {
  const calls: string[] = [];
  const disk = new Map<string, Uint8Array>();
  const root = Object.freeze({ fakeRoot: ROOT });
  const file = Object.freeze({ fakeFile: 1 });
  const named = (h: object, expected: object, op: string) => assert.equal(h, expected, `${op}: names the opened handle`);
  const thrower = (op: string) => { throw new Error(`${op} /Users/op secret`); };
  const port: EvidenceStorePortV3 = {
    describeRoot: (r) => { calls.push('describeRoot'); if (b.describe === 'throw') thrower('describe'); return { kind: 'DIRECTORY', realPath: r, ownerUid: UID, mode: 0o40700, ancestorHasLink: false }; },
    effectiveUid: () => UID,
    openRoot: () => {
      calls.push('openRoot');
      if (b.open === 'refused') return undefined;
      if (b.open === 'throw') thrower('open');
      if (b.open === 'bad') return { handle: root } as never;
      return { handle: root, root: ROOT_ID };
    },
    entryStatus: (h, k) => { calls.push('entryStatus'); named(h, root, 'entryStatus'); if (b.entry === 'throw') thrower('entry'); if (b.entry === 'weird') return 'MAYBE' as never; return b.entry === 'present' || disk.has(k) ? 'PRESENT' : 'ABSENT'; },
    createExclusive: (h, k) => {
      calls.push('createExclusive'); named(h, root, 'createExclusive');
      if (b.create === 'exists') return { status: 'EXISTS' };
      if (b.create === 'throw') thrower('create');
      if (b.create === 'bad') return { status: 'CREATED', file } as never;
      disk.set(k, new Uint8Array());
      const facts = { regular: true, nlink: 1, uid: UID, mode: 0o100600 };
      if (b.facts === 'directory') facts.regular = false;
      if (b.facts === 'hardlink') facts.nlink = 2;
      if (b.facts === 'other_uid') facts.uid = 0;
      if (b.facts === 'mode_644') facts.mode = 0o100644;
      return { status: 'CREATED', file, identity: b.facts === 'other_device' ? { dev: 7, ino: FILE_ID.ino } : FILE_ID, facts };
    },
    write: (f, bytes) => {
      calls.push('write'); named(f, file, 'write');
      if (b.write === 'throw') thrower('write');
      if (b.write === 'disk_full') { disk.set('k', bytes.slice(0, 2)); return { status: 'DISK_FULL', bytesWritten: 2 }; }
      if (b.write === 'partial') return { status: 'WRITTEN', bytesWritten: bytes.length - 1 };
      if (b.write === 'bad') return { status: 'WRITTEN' } as never;
      disk.set('k', bytes.slice());
      return { status: 'WRITTEN', bytesWritten: bytes.length };
    },
    syncFile: (f) => { calls.push('syncFile'); named(f, file, 'syncFile'); if (b.syncFile === 'throw') thrower('sync'); return (b.syncFile ?? 'SYNCED') as 'SYNCED'; },
    closeFile: (f) => { calls.push('closeFile'); named(f, file, 'closeFile'); if (b.closeFile === 'throw') thrower('close'); return (b.closeFile ?? 'CLOSED') as 'CLOSED'; },
    syncDirectory: (h) => { calls.push('syncDirectory'); named(h, root, 'syncDirectory'); if (b.syncDir === 'throw') thrower('dirsync'); return (b.syncDir ?? 'SYNCED') as 'SYNCED'; },
    readBack: (h) => {
      calls.push('readBack'); named(h, root, 'readBack');
      if (b.readBack === 'throw') thrower('readback');
      if (b.readBack === 'absent') return undefined;
      const stored = disk.get('k') ?? new Uint8Array();
      const bytes = b.readBack === 'flipped' ? Uint8Array.from(stored, (x, i) => (i === 0 ? x ^ 1 : x)) : stored.slice();
      return { bytes, file: b.readBack === 'other_file' ? { dev: FILE_ID.dev, ino: 1 } : FILE_ID, entry: b.readBack === 'other_entry' ? { dev: FILE_ID.dev, ino: 2 } : FILE_ID,
        close: (b.readClose ?? 'CLOSED') as 'CLOSED' };
    },
    reverifyRoot: (h) => {
      calls.push('reverifyRoot'); named(h, root, 'reverifyRoot');
      if (b.reverify === 'throw') thrower('reverify');
      if (b.reverify === 'absent') return undefined;
      return { handle: b.reverify === 'handle_changed' ? { dev: 1, ino: 2 } : ROOT_ID, path: b.reverify === 'path_changed' ? { dev: ROOT_ID.dev, ino: 3 } : ROOT_ID };
    },
    closeRoot: (h) => { calls.push('closeRoot'); named(h, root, 'closeRoot'); if (b.closeRoot === 'throw') thrower('closeRoot'); return (b.closeRoot ?? 'CLOSED') as 'CLOSED'; },
  };
  return { port, calls };
}
const REQ = { root: ROOT, key: 'manifest.json', bytes: BYTES };
const V3_ORDER = ['describeRoot', 'openRoot', 'entryStatus', 'createExclusive', 'write', 'syncFile', 'closeFile', 'syncDirectory', 'readBack', 'reverifyRoot', 'closeRoot'];

test('B2-P1 port v3: the fixed order up to RECEIPTED; every handle closed once; the receipt only after the root close; a fake success is not a real-OS result', () => {
  const { port, calls } = fakeV3();
  const r = storeEvidenceArtifactV3(REQ, port);
  assert.deepEqual([...r.trail], ['EMPTY', 'ROOT_OPENED', 'ENTRY_ABSENT', 'CREATED', 'WRITTEN', 'FILE_SYNCED', 'FILE_CLOSED', 'DIR_SYNCED', 'READ_BACK', 'ROOT_REVERIFIED', 'ROOT_CLOSED', 'RECEIPTED']);
  assert.deepEqual(calls, V3_ORDER, 'file sync, file close, directory sync, read back, identity, root close: in this order, each once');
  assert.deepEqual([r.state, r.rules, r.handles, r.residue, r.recovery, r.retry, r.cleanup, r.osResult, r.durability],
    ['RECEIPTED', [], { root: 'CLOSED', file: 'CLOSED', readback: 'CLOSED' }, 'NONE', 'NONE', 'NONE', 'NONE', 'PORT_REPORTED_NOT_REAL_OS', 'NOT_PROVEN_ON_REAL_OS']);
  const rc = r.receipt!;
  assert.deepEqual([rc.schema, rc.sha256, rc.bytes, rc.readbackSha256, rc.closes, rc.identity, rc.osResult, rc.authenticity, rc.durability, rc.fileSync, rc.directorySync],
    ['phantom-repro/reference-probe-evidence-store-receipt/v3', sha(BYTES), BYTES.length, sha(BYTES), 'FILE_READBACK_AND_ROOT_CLOSED_PER_PORT', 'ROOT_FILE_AND_ENTRY_IDENTITY_MATCHED_PER_PORT',
      'PORT_REPORTED_NOT_REAL_OS', 'NOT_PROVEN', 'NOT_PROVEN_ON_REAL_OS', 'SYNC_REPORTED_BY_PORT', 'SYNC_REPORTED_BY_PORT']);
  assert.ok(!JSON.stringify(rc).includes('PROCESS_CRASH_SURVIVABLE') && !/"(DURABLE|PROVEN|VERIFIED_ON_REAL_OS)"/.test(JSON.stringify(rc)));
  assert.ok(isIssuedEvidenceStoreReceiptV3(rc) && evidenceStoreReceiptV3Matches(rc, BYTES));
  assert.equal(evidenceStoreReceiptV3Matches({ ...rc }, BYTES), false);
  assert.equal(evidenceStoreReceiptV3Matches(rc, BYTES.slice(1)), false);
  assert.equal(isIssuedEvidenceStoreReceipt(rc), false, 'a v3 receipt is not a v2 receipt');
  // Every transition not in the table is refused; a terminal state has none.
  assert.deepEqual(transitionEvidenceStoreV3State('ROOT_OPENED', 'RECEIPT_ISSUED'), { ok: false, rule: 'transition_not_allowed' });
  assert.deepEqual(transitionEvidenceStoreV3State('FILE_SYNCED', 'DIR_SYNCED'), { ok: false, rule: 'transition_not_allowed' }, 'no directory sync before the file close');
  assert.deepEqual(transitionEvidenceStoreV3State('READ_BACK', 'ROOT_CLOSED'), { ok: false, rule: 'transition_not_allowed' }, 'no root close before the root re-verification');
  assert.deepEqual(transitionEvidenceStoreV3State('ROOT_REVERIFIED', 'RECEIPT_ISSUED'), { ok: false, rule: 'transition_not_allowed' }, 'no receipt before the root close');
  for (const s of ['RECEIPTED', 'FAILED_FILE_CLOSE', 'FAILED_ROOT_CLOSE']) for (const e of EVIDENCE_STORE_V3_EVENTS) assert.equal(transitionEvidenceStoreV3State(s, e).ok, false, `${s} ${e}`);
  assert.deepEqual(transitionEvidenceStoreV3State('X', 'ROOT_OPENED'), { ok: false, rule: 'state_or_event_invalid' });
  for (const s of ['ROOT_OPENED', 'ENTRY_ABSENT', 'CREATED', 'WRITTEN', 'FILE_SYNCED', 'FILE_CLOSED', 'DIR_SYNCED', 'READ_BACK', 'ROOT_REVERIFIED', 'ROOT_CLOSED', 'RECEIPTED'])
    assert.ok((EVIDENCE_STORE_V3_STATES as readonly string[]).includes(s), s);
});

test('B2-P1 port v3 (10.7 / 10.8 / S): a file close or root close that fails or is unknown ends without a receipt, never retried, waiting for the operator', () => {
  const cases: [V3Behaviour, string, string[], { root: string; file: string; readback: string }][] = [
    [{ closeFile: 'FAILED' }, 'FAILED_FILE_CLOSE', ['file_close_failed'], { root: 'CLOSED', file: 'CLOSE_FAILED', readback: 'NOT_OPENED' }],
    [{ closeFile: 'UNKNOWN' }, 'FAILED_FILE_CLOSE', ['file_close_unknown'], { root: 'CLOSED', file: 'CLOSE_UNKNOWN', readback: 'NOT_OPENED' }],
    [{ closeFile: 'throw' }, 'FAILED_FILE_CLOSE', ['file_close_unknown'], { root: 'CLOSED', file: 'CLOSE_UNKNOWN', readback: 'NOT_OPENED' }],
    [{ closeFile: 'weird' }, 'FAILED_FILE_CLOSE', ['file_close_unknown'], { root: 'CLOSED', file: 'CLOSE_UNKNOWN', readback: 'NOT_OPENED' }],
    [{ closeRoot: 'FAILED' }, 'FAILED_ROOT_CLOSE', ['root_close_failed'], { root: 'CLOSE_FAILED', file: 'CLOSED', readback: 'CLOSED' }],
    [{ closeRoot: 'UNKNOWN' }, 'FAILED_ROOT_CLOSE', ['root_close_unknown'], { root: 'CLOSE_UNKNOWN', file: 'CLOSED', readback: 'CLOSED' }],
    [{ closeRoot: 'throw' }, 'FAILED_ROOT_CLOSE', ['root_close_unknown'], { root: 'CLOSE_UNKNOWN', file: 'CLOSED', readback: 'CLOSED' }],
    [{ readClose: 'FAILED' }, 'FAILED_READBACK_CLOSE', ['readback_close_failed'], { root: 'CLOSED', file: 'CLOSED', readback: 'CLOSE_FAILED' }],
    [{ readClose: 'UNKNOWN' }, 'FAILED_READBACK_CLOSE', ['readback_close_unknown'], { root: 'CLOSED', file: 'CLOSED', readback: 'CLOSE_UNKNOWN' }],
    [{ closeFile: 'FAILED', closeRoot: 'UNKNOWN' }, 'FAILED_FILE_CLOSE', ['file_close_failed', 'root_close_unknown'], { root: 'CLOSE_UNKNOWN', file: 'CLOSE_FAILED', readback: 'NOT_OPENED' }],
  ];
  for (const [b, state, rules, handles] of cases) {
    const { port, calls } = fakeV3(b);
    const r = storeEvidenceArtifactV3(REQ, port);
    assert.deepEqual([r.state, [...r.rules], r.handles, r.receipt, r.recovery, r.retry, r.cleanup], [state, rules, handles, undefined, 'OPERATOR_REQUIRED', 'NONE', 'NONE'], JSON.stringify(b));
    assert.equal(calls.filter((c) => c === 'closeFile').length, 1, 'the file close is asked exactly once');
    assert.equal(calls.filter((c) => c === 'closeRoot').length, 1, 'the root close is asked exactly once');
    assert.ok(r.residue !== 'NONE');
    if (state === 'FAILED_FILE_CLOSE') assert.ok(!calls.includes('syncDirectory') && !calls.includes('readBack'), 'nothing after an unknown file close but the root close');
  }
});

test('B2-P1 port v3 (10.9 / S): disk full, partial write, sync failures, read back, identity and root changes end in their failure state; open handles closed once; no recovery, retry or cleanup', () => {
  const cases: [V3Behaviour, string, string, string][] = [
    [{ open: 'refused' }, 'REFUSED_ROOT', 'root_open_refused', 'NOT_OPENED'],
    [{ open: 'bad' }, 'FAILED_PORT_ERROR', 'port_open_root_answer_invalid', 'NOT_OPENED'],
    [{ open: 'throw' }, 'FAILED_PORT_ERROR', 'port_open_root_threw', 'NOT_OPENED'],
    [{ describe: 'throw' }, 'FAILED_PORT_ERROR', 'port_describe_threw', 'NOT_OPENED'],
    [{ entry: 'present' }, 'REFUSED_EXISTS', 'artifact_exists_write_once', 'NOT_OPENED'],
    [{ entry: 'weird' }, 'FAILED_PORT_ERROR', 'port_entry_status_answer_invalid', 'NOT_OPENED'],
    [{ create: 'exists' }, 'REFUSED_EXISTS', 'artifact_exists_write_once', 'NOT_OPENED'],
    [{ create: 'throw' }, 'FAILED_PORT_ERROR', 'port_create_threw', 'NOT_OPENED'],
    [{ create: 'bad' }, 'FAILED_PORT_ERROR', 'port_create_answer_invalid', 'CLOSED'],
    [{ facts: 'directory' }, 'FAILED_CREATED_ENTRY_INVALID', 'created_entry_not_regular_file', 'CLOSED'],
    [{ facts: 'hardlink' }, 'FAILED_CREATED_ENTRY_INVALID', 'created_entry_link_count_not_one', 'CLOSED'],
    [{ facts: 'other_uid' }, 'FAILED_CREATED_ENTRY_INVALID', 'created_entry_not_owned_by_runner', 'CLOSED'],
    [{ facts: 'mode_644' }, 'FAILED_CREATED_ENTRY_INVALID', 'created_entry_not_owner_only', 'CLOSED'],
    [{ facts: 'other_device' }, 'FAILED_CREATED_ENTRY_INVALID', 'created_entry_other_device', 'CLOSED'],
    [{ write: 'disk_full' }, 'FAILED_DISK_FULL', 'disk_full', 'CLOSED'],
    [{ write: 'partial' }, 'FAILED_PARTIAL_WRITE', 'partial_write', 'CLOSED'],
    [{ write: 'throw' }, 'FAILED_PORT_ERROR', 'port_write_threw', 'CLOSED'],
    [{ write: 'bad' }, 'FAILED_PORT_ERROR', 'port_write_answer_invalid', 'CLOSED'],
    [{ syncFile: 'FAILED' }, 'FAILED_FILE_SYNC', 'file_sync_failed', 'CLOSED'],
    [{ syncFile: 'NOT_SUPPORTED' }, 'FAILED_FILE_SYNC', 'file_sync_not_supported', 'CLOSED'],
    [{ syncFile: 'throw' }, 'FAILED_PORT_ERROR', 'port_file_sync_threw', 'CLOSED'],
    [{ syncDir: 'FAILED' }, 'FAILED_DIR_SYNC', 'directory_sync_failed', 'CLOSED'],
    [{ syncDir: 'NOT_SUPPORTED' }, 'FAILED_DIR_SYNC', 'directory_sync_not_supported', 'CLOSED'],
    [{ syncDir: 'weird' }, 'FAILED_DIR_SYNC', 'port_dir_sync_answer_invalid', 'CLOSED'],
    [{ readBack: 'absent' }, 'FAILED_READBACK', 'readback_unavailable', 'CLOSED'],
    [{ readBack: 'throw' }, 'FAILED_PORT_ERROR', 'port_readback_threw', 'CLOSED'],
    [{ readBack: 'flipped' }, 'FAILED_DIGEST_MISMATCH', 'readback_digest_mismatch', 'CLOSED'],
    [{ readBack: 'other_file' }, 'FAILED_IDENTITY_MISMATCH', 'file_identity_changed', 'CLOSED'],
    [{ readBack: 'other_entry' }, 'FAILED_IDENTITY_MISMATCH', 'entry_identity_changed', 'CLOSED'],
    [{ reverify: 'handle_changed' }, 'FAILED_ROOT_IDENTITY', 'root_handle_identity_changed', 'CLOSED'],
    [{ reverify: 'path_changed' }, 'FAILED_ROOT_IDENTITY', 'root_path_identity_changed', 'CLOSED'],
    [{ reverify: 'absent' }, 'FAILED_PORT_ERROR', 'port_reverify_root_answer_invalid', 'CLOSED'],
    [{ reverify: 'throw' }, 'FAILED_PORT_ERROR', 'port_reverify_root_threw', 'CLOSED'],
  ];
  for (const [b, state, rule, fileHandle] of cases) {
    const { port, calls } = fakeV3(b);
    const r = storeEvidenceArtifactV3(REQ, port);
    assert.equal(r.state, state, rule);
    assert.ok(r.rules.includes(rule), `${rule}: ${JSON.stringify(r.rules)}`);
    assert.deepEqual([r.receipt, r.retry, r.cleanup, r.osResult], [undefined, 'NONE', 'NONE', 'PORT_REPORTED_NOT_REAL_OS'], rule);
    const rootOpened = calls.includes('openRoot') && !['refused', 'throw'].includes(b.open ?? '') && b.describe !== 'throw';
    assert.equal(calls.filter((c) => c === 'closeRoot').length, rootOpened ? 1 : 0, `${rule}: root close once if opened`);
    assert.equal(r.handles.root, rootOpened ? 'CLOSED' : 'NOT_OPENED', rule);
    assert.equal(r.handles.file, fileHandle, `${rule}: file handle`);
    assert.ok(calls.filter((c) => c === 'closeFile').length <= 1);
    // The operator after any failure once the root was opened (a malformed open answer: its handle is closed, nothing created).
    assert.equal(r.recovery, r.trail.includes('ROOT_OPENED') ? 'OPERATOR_REQUIRED' : 'NONE', rule);
    for (const op of V3_ORDER) assert.ok(calls.filter((c) => c === op).length <= 1, `${rule}: ${op} at most once`);
  }
  for (const [b, residue] of [[{ write: 'disk_full' }, 'PARTIAL_POSSIBLE'], [{ write: 'partial' }, 'PARTIAL_POSSIBLE'], [{ create: 'throw' }, 'PARTIAL_POSSIBLE'], [{ syncDir: 'FAILED' }, 'ENTRY_LEFT_FOR_OPERATOR']] as const)
    assert.equal(storeEvidenceArtifactV3(REQ, fakeV3(b).port).residue, residue);
  // The request is checked before the port is asked anything; the production entry is always refused.
  for (const req of [{ ...REQ, root: 'rel' }, { ...REQ, key: '../x' }, { ...REQ, bytes: 'x' as never }, { ...REQ, expectedSha256: '0'.repeat(64) }]) {
    const { port, calls } = fakeV3();
    assert.deepEqual([storeEvidenceArtifactV3(req, port).state, calls], ['REFUSED_REQUEST', []]);
  }
  const { calls: none } = fakeV3();
  assert.equal(storeEvidenceArtifactV3(REQ, { ...fakeV3().port, closeRoot: undefined } as never).state, 'REFUSED_REQUEST');
  const p = storeEvidenceArtifactV3Production(REQ);
  assert.deepEqual([p.state, [...p.rules], p.receipt, none], ['REFUSED_PRODUCTION', ['production_evidence_store_writer_not_bound'], undefined, []]);
  assert.equal(PRODUCTION_EVIDENCE_STORE_WRITER_BOUND, false);
});

// --- HD-0036-B2-P2 (P2A): Port v3.1 (Root Fact v2 identity, write outcomes, read back answers, closes stated) ----------
import {
  EVIDENCE_STORE_V31_EVENTS, EVIDENCE_STORE_V31_STATES, evidenceStoreReceiptV31Matches, isIssuedEvidenceStoreReceiptV31, storeEvidenceArtifactV31,
  storeEvidenceArtifactV31Production, transitionEvidenceStoreV31State,
} from '../src/reference-probe-evidence-store.ts';
import { V31_ROOT, fakeV31, type V31Behaviour } from './support/evidence-store-v31-fake.ts';

const REQ31 = { root: V31_ROOT, key: '0000000000.json', bytes: BYTES };
const store31 = (b: V31Behaviour = {}) => { const f = fakeV31(b); return { r: storeEvidenceArtifactV31(REQ31, f.port), calls: f.calls, disk: f.disk }; };
const count = (calls: readonly string[], op: string) => calls.filter((c) => c === op).length;

test('B2-P2 port v3.1: the fixed order up to RECEIPTED; the receipt names the unmet handle-relative contract; a fake success is not a real-OS result', () => {
  const { r, calls } = store31();
  assert.equal(r.state, 'RECEIPTED');
  assert.deepEqual(calls, ['describeRoot', 'openRoot', 'entryStatus', 'createExclusive', 'write', 'syncFile', 'closeFile', 'syncDirectory', 'readBack', 'reverifyRoot', 'closeRoot']);
  assert.deepEqual(r.handles, { root: 'CLOSED', file: 'CLOSED', readback: 'CLOSED' });
  const rc = r.receipt!;
  assert.ok(isIssuedEvidenceStoreReceiptV31(rc) && evidenceStoreReceiptV31Matches(rc, BYTES));
  assert.equal(rc.schema, 'phantom-repro/reference-probe-evidence-store-receipt/v3.1');
  assert.deepEqual([rc.handleRelativeResolution, rc.pathResolution, rc.sameUidTampering, rc.durability, rc.osResult, rc.authenticity, rc.rootFactIdentity],
    ['NOT_MET', 'PATH_BASED_TOCTOU_NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN_ON_REAL_OS', 'PORT_REPORTED_NOT_REAL_OS', 'NOT_PROVEN', 'DESCRIBED_AND_OPENED_ROOT_IDENTITY_MATCHED_PER_PORT']);
  assert.equal(evidenceStoreReceiptV31Matches({ ...rc }, BYTES), false, 'a copy is not an issued receipt');
  assert.equal(evidenceStoreReceiptV31Matches(rc, new Uint8Array([1])), false);
  assert.equal(r.recovery, 'NONE'); assert.equal(r.retry, 'NONE'); assert.equal(r.cleanup, 'NONE');
});

test('B2-P2 port v3.1: Root Fact v2 without an identity is refused before any open; a root replaced between describe and open fails and its handle is closed once', () => {
  const none = store31({ describe: 'no_identity' });
  assert.equal(none.r.state, 'REFUSED_ROOT'); assert.ok(none.r.rules.includes('root:root_fact_identity_unavailable')); assert.equal(count(none.calls, 'openRoot'), 0);
  const sw = store31({ open: 'swapped' });
  assert.equal(sw.r.state, 'FAILED_ROOT_OPEN_IDENTITY'); assert.ok(sw.r.rules.includes('root_identity_changed_between_describe_and_open'));
  assert.equal(count(sw.calls, 'closeRoot'), 1); assert.equal(count(sw.calls, 'entryStatus'), 0); assert.equal(sw.r.recovery, 'OPERATOR_REQUIRED'); assert.equal(sw.r.receipt, undefined);
  const link = store31({ describe: 'symlink' });
  assert.equal(link.r.state, 'REFUSED_ROOT'); assert.ok(link.r.rules.includes('root:root_is_symlink'));
});

test('B2-P2 port v3.1: short write, partial write, full disk and exceeded quota are told apart; each ends with residue and OPERATOR_REQUIRED, no retry', () => {
  for (const [w, state, rule] of [['short', 'FAILED_SHORT_WRITE', 'short_write'], ['partial', 'FAILED_PARTIAL_WRITE', 'partial_write'], ['disk_full', 'FAILED_DISK_FULL', 'disk_full'],
    ['quota', 'FAILED_QUOTA_EXCEEDED', 'quota_exceeded']] as const) {
    const { r, calls } = store31({ write: w });
    assert.equal(r.state, state, w); assert.ok(r.rules.includes(rule), w); assert.equal(r.residue, 'PARTIAL_POSSIBLE', w);
    assert.equal(r.recovery, 'OPERATOR_REQUIRED', w); assert.equal(count(calls, 'write'), 1, w); assert.equal(count(calls, 'closeFile'), 1, w); assert.equal(count(calls, 'closeRoot'), 1, w);
    assert.equal(count(calls, 'syncFile'), 0, w); assert.equal(r.receipt, undefined, w);
  }
  const bad = store31({ write: 'bad' });
  assert.equal(bad.r.state, 'FAILED_PORT_ERROR'); assert.ok(bad.r.rules.includes('port_write_answer_invalid'));
});

test('B2-P2 port v3.1: the read back answers success, open failure and read failure apart; a throw or an unknown form leaves the read handle CLOSE_UNKNOWN; never a receipt', () => {
  const open = store31({ readBack: 'open_failed' });
  assert.equal(open.r.state, 'FAILED_READBACK'); assert.equal(open.r.handles.readback, 'NOT_OPENED'); assert.ok(open.r.rules.includes('readback_open_failed'));
  const read = store31({ readBack: 'read_failed' });
  assert.equal(read.r.state, 'FAILED_READBACK'); assert.equal(read.r.handles.readback, 'CLOSED'); assert.ok(read.r.rules.includes('readback_read_failed'));
  for (const c of ['FAILED', 'UNKNOWN'] as const) {
    const x = store31({ readBack: 'read_failed', readClose: c });
    assert.equal(x.r.state, 'FAILED_READBACK_CLOSE', c); assert.equal(x.r.handles.readback, c === 'FAILED' ? 'CLOSE_FAILED' : 'CLOSE_UNKNOWN', c);
  }
  for (const rb of ['throw', 'legacy_undefined', 'legacy_v3'] as const) {
    const x = store31({ readBack: rb });
    assert.equal(x.r.state, 'FAILED_PORT_ERROR', rb); assert.equal(x.r.handles.readback, 'CLOSE_UNKNOWN', rb); assert.ok(x.r.rules.includes('readback_close_unknown'), rb);
    assert.equal(x.r.receipt, undefined, rb); assert.equal(count(x.calls, 'closeRoot'), 1, rb); assert.equal(count(x.calls, 'readBack'), 1, rb);
  }
  const close = store31({ readClose: 'UNKNOWN' });
  assert.equal(close.r.state, 'FAILED_READBACK_CLOSE'); assert.equal(close.r.receipt, undefined);
  for (const rb of ['flipped', 'other_file', 'other_entry'] as const) assert.notEqual(store31({ readBack: rb }).r.state, 'RECEIPTED', rb);
  assert.equal(store31({ readBack: 'flipped' }).r.state, 'FAILED_DIGEST_MISMATCH');
});

test('B2-P2 port v3.1: every close once; a file, root or read back close that is not CLOSED gives no receipt; nothing is retried', () => {
  for (const [b, state] of [[{ closeFile: 'FAILED' }, 'FAILED_FILE_CLOSE'], [{ closeFile: 'UNKNOWN' }, 'FAILED_FILE_CLOSE'], [{ closeFile: 'throw' }, 'FAILED_FILE_CLOSE'],
    [{ closeRoot: 'FAILED' }, 'FAILED_ROOT_CLOSE'], [{ closeRoot: 'UNKNOWN' }, 'FAILED_ROOT_CLOSE'], [{ closeRoot: 'throw' }, 'FAILED_ROOT_CLOSE'],
    [{ syncFile: 'FAILED' }, 'FAILED_FILE_SYNC'], [{ syncDir: 'FAILED' }, 'FAILED_DIR_SYNC'], [{ syncDir: 'NOT_SUPPORTED' }, 'FAILED_DIR_SYNC'], [{ reverify: 'path_changed' }, 'FAILED_ROOT_IDENTITY'],
    [{ entry: 'present' }, 'REFUSED_EXISTS'], [{ create: 'race_exists' }, 'REFUSED_EXISTS'], [{ facts: 'mode_644' }, 'FAILED_CREATED_ENTRY_INVALID']] as const) {
    const { r, calls } = store31(b as V31Behaviour);
    assert.equal(r.state, state, JSON.stringify(b)); assert.equal(r.receipt, undefined, JSON.stringify(b)); assert.equal(r.recovery, 'OPERATOR_REQUIRED', JSON.stringify(b));
    assert.ok(count(calls, 'closeFile') <= 1 && count(calls, 'closeRoot') === 1, JSON.stringify(b));
    for (const op of ['write', 'syncFile', 'syncDirectory', 'readBack', 'createExclusive']) assert.ok(count(calls, op) <= 1, `${op} ${JSON.stringify(b)}`);
  }
  // A second store of the same key: write once (the entry left by the first is never replaced).
  const f = fakeV31();
  assert.equal(storeEvidenceArtifactV31(REQ31, f.port).state, 'RECEIPTED');
  const again = storeEvidenceArtifactV31(REQ31, f.port);
  assert.equal(again.state, 'REFUSED_EXISTS'); assert.equal(count(f.calls, 'createExclusive'), 1);
});

test('B2-P2 port v3.1: the transitions are closed; terminal states have none; production is always REFUSED and asks nothing', () => {
  for (const s of ['FAILED_ROOT_OPEN_IDENTITY', 'FAILED_SHORT_WRITE', 'FAILED_QUOTA_EXCEEDED', 'RECEIPTED']) for (const e of EVIDENCE_STORE_V31_EVENTS) assert.equal(transitionEvidenceStoreV31State(s, e).ok, false, `${s} ${e}`);
  assert.deepEqual(transitionEvidenceStoreV31State('EMPTY', 'ROOT_OPEN_IDENTITY_MISMATCH'), { ok: true, next: 'FAILED_ROOT_OPEN_IDENTITY' });
  assert.deepEqual(transitionEvidenceStoreV31State('CREATED', 'QUOTA_EXCEEDED'), { ok: true, next: 'FAILED_QUOTA_EXCEEDED' });
  assert.equal(transitionEvidenceStoreV31State('WRITTEN', 'SHORT_WRITE').ok, false);
  assert.equal(transitionEvidenceStoreV31State('X', 'ROOT_OPENED').ok, false);
  assert.ok(EVIDENCE_STORE_V31_STATES.length === EVIDENCE_STORE_V3_STATES.length + 3);
  const p = storeEvidenceArtifactV31Production(REQ31);
  assert.equal(p.state, 'REFUSED_PRODUCTION'); assert.deepEqual([...p.rules], ['production_evidence_store_writer_not_bound']); assert.equal(PRODUCTION_EVIDENCE_STORE_WRITER_BOUND, false);
  assert.equal(storeEvidenceArtifactV31(REQ31, {} as never).state, 'REFUSED_REQUEST');
  assert.equal(storeEvidenceArtifactV31({ ...REQ31, key: '../x' }, fakeV31().port).state, 'REFUSED_REQUEST');
});

test('static: the Port v3.1 failure states are listed terminal (defence in depth: the table has no entry for them either)', () => {
  const st = fs.readFileSync(new URL('../src/reference-probe-evidence-store.ts', import.meta.url), 'utf8');
  assert.ok(st.includes("const V31_TERMINAL = new Set<EvidenceStoreV31State>([...V3_TERMINAL, 'FAILED_ROOT_OPEN_IDENTITY', 'FAILED_SHORT_WRITE', 'FAILED_QUOTA_EXCEEDED']);"));
});
