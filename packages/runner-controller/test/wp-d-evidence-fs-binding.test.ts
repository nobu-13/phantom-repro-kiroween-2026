// HD-0036-B2-P2 (P2B): the file system binding of port v3.1 (reference-probe-evidence-fs-binding.ts) over the in-memory
// syscall table of test/support/evidence-fs-fake.ts. This file imports no node:fs and no node:os: no real file is
// opened, written, synced or read. Every result is the fake's answer, never a real-OS result; the production entry is
// REFUSED and never reached. The static boundary of the binding is in boundary.test.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  EVIDENCE_FS_BINDING_CONTRACT_STATUS, EVIDENCE_FS_BINDING_NOT_PROVEN, REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED, createEvidenceStorePortV31, openProductionEvidenceStorePortV31,
  type EvidenceFsSyscalls,
} from '../src/reference-probe-evidence-fs-binding.ts';
import { EVIDENCE_STORE_WRITER_CONTRACT, storeEvidenceArtifactV31, type EvidenceStorePortV31 } from '../src/reference-probe-evidence-store.ts';
import { DEV, fakeFs, type FakeInjection, type FakeOp } from './support/evidence-fs-fake.ts';

const ROOT = '/Users/op/evidence/run';
const KEY = '0000000000.json';
const BYTES = new TextEncoder().encode('{"event":"synthetic lifecycle event for the fake"}\n');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
function world(injection: FakeInjection = {}) {
  const f = fakeFs(injection);
  f.tree.makeDir('/Users', 0o40755, 0); f.tree.makeDir('/Users/op', 0o40750); f.tree.makeDir('/Users/op/evidence'); f.tree.makeDir(ROOT);
  const b = createEvidenceStorePortV31('TEST', f.syscalls);
  assert.equal(b.status, 'BOUND');
  return { f, port: (b as { port: EvidenceStorePortV31 }).port };
}
const store = (w: ReturnType<typeof world>, key = KEY, bytes = BYTES) => storeEvidenceArtifactV31({ root: ROOT, key, bytes }, w.port);
// The n-th call of an operation (with an optional descriptor kind filter) runs the hook once.
const once = (w: ReturnType<typeof world>, op: FakeOp, nth: number, fn: () => void) => {
  let n = 0;
  w.f.setHook((o) => { if (o === op && ++n === nth) fn(); });
};

test('B2-P2 fs binding: one store through the fake syscall table: exclusive create 0600, full write, syncs, closes once each, read back, receipt; no descriptor left open', () => {
  const w = world();
  const r = store(w);
  assert.equal(r.state, 'RECEIPTED');
  assert.deepEqual(r.handles, { root: 'CLOSED', file: 'CLOSED', readback: 'CLOSED' });
  assert.equal(sha(w.f.tree.read(`${ROOT}/${KEY}`)!), sha(BYTES));
  assert.equal(w.f.openFds(), 0); assert.equal(w.f.closeCalls(), 3, 'root, file and read back descriptors, each closed once');
  assert.equal(r.receipt!.handleRelativeResolution, 'NOT_MET'); assert.equal(r.receipt!.durability, 'NOT_PROVEN_ON_REAL_OS'); assert.equal(r.receipt!.osResult, 'PORT_REPORTED_NOT_REAL_OS');
  assert.equal(r.receipt!.fileIdentity.dev, DEV);
  // Write once: a second store of the key is refused and leaves the first entry as it is.
  const again = store(w, KEY, new TextEncoder().encode('other\n'));
  assert.equal(again.state, 'REFUSED_EXISTS'); assert.equal(sha(w.f.tree.read(`${ROOT}/${KEY}`)!), sha(BYTES));
  // Short writes are completed by the loop (a short write is a normal POSIX answer); no progress is SHORT_WRITE.
  const s = world({ maxWrite: 5 });
  assert.equal(store(s).state, 'RECEIPTED');
  const z = world({ maxWrite: 0 });
  const zr = store(z);
  assert.equal(zr.state, 'FAILED_SHORT_WRITE'); assert.equal(zr.residue, 'PARTIAL_POSSIBLE'); assert.equal(z.f.openFds(), 0);
});

test('B2-P2 fs binding: the contract items Node.js cannot meet stay NOT_MET / NOT_PROVEN; the production entry is REFUSED; an open table is refused in TEST; a bound TEST table\'s side effects are NOT_PROVEN', () => {
  assert.equal(EVIDENCE_FS_BINDING_CONTRACT_STATUS.open_relative_to_verified_directory_handle_no_toctou, 'NOT_MET');
  assert.equal(EVIDENCE_FS_BINDING_CONTRACT_STATUS.no_symbolic_link_followed_in_any_component, 'NOT_MET_LAST_COMPONENT_ONLY');
  assert.deepEqual(Object.keys(EVIDENCE_FS_BINDING_CONTRACT_STATUS).sort(), [...EVIDENCE_STORE_WRITER_CONTRACT].sort(), 'every contract item has a status');
  assert.ok(!Object.values(EVIDENCE_FS_BINDING_CONTRACT_STATUS).some((v: string) => v === 'MET' || v === 'PASS'));
  assert.deepEqual([...EVIDENCE_FS_BINDING_NOT_PROVEN], ['path_re_resolution_toctou', 'aba_replacement', 'same_uid_tampering', 'real_os_durability', 'acl_and_file_flags', 'test_syscall_table_side_effects']);
  assert.equal(REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED, false);
  const p = openProductionEvidenceStorePortV31();
  assert.equal(p.status, 'REFUSED'); assert.deepEqual([...(p as { readonly rules: readonly string[] }).rules], ['real_evidence_fs_execution_not_authorized', 'execution_permission_not_granted']);
  const f = fakeFs();
  assert.equal(createEvidenceStorePortV31('PRODUCTION', f.syscalls).status, 'REFUSED');
  assert.equal(createEvidenceStorePortV31(undefined, f.syscalls).status, 'REFUSED');
  assert.equal(createEvidenceStorePortV31('TEST', { ...f.syscalls, extra: () => 0 }).status, 'REFUSED');
  assert.equal(createEvidenceStorePortV31('TEST', { ...f.syscalls, flags: { ...f.syscalls.flags, O_NOFOLLOW: -1 } }).status, 'REFUSED');
  assert.equal(createEvidenceStorePortV31('TEST', { ...f.syscalls, read: 1 } as never).status, 'REFUSED');
  assert.equal(f.calls.length, 0, 'binding a table asks nothing of it');
});

test('B2-P2 fs binding: a symbolic link as the root, in an ancestor or as the entry is refused; a link planted at create time is never followed', () => {
  const a = world();
  a.f.tree.makeDir('/Users/op/real'); a.f.tree.symlink('/Users/op/real', '/Users/op/evidence/linked');
  const ra = storeEvidenceArtifactV31({ root: '/Users/op/evidence/linked', key: KEY, bytes: BYTES }, a.port);
  assert.equal(ra.state, 'REFUSED_ROOT'); assert.ok(ra.rules.includes('root:root_is_symlink')); assert.ok(!a.f.calls.includes('open'));
  const b = world();
  b.f.tree.makeDir('/Users/op/real2'); b.f.tree.makeDir('/Users/op/real2/run'); b.f.tree.symlink('/Users/op/real2', '/Users/op/anc');
  const rb = storeEvidenceArtifactV31({ root: '/Users/op/anc/run', key: KEY, bytes: BYTES }, b.port);
  assert.equal(rb.state, 'REFUSED_ROOT'); assert.ok(rb.rules.includes('root:root_path_has_symlink') && rb.rules.includes('root:root_ancestor_link_or_unknown'));
  const c = world();
  c.f.tree.symlink('/Users/op/elsewhere', `${ROOT}/${KEY}`);
  assert.equal(store(c).state, 'REFUSED_EXISTS');
  const d = world();
  once(d, 'open', 2, () => d.f.tree.symlink('/Users/op/target', `${ROOT}/${KEY}`));
  const rd = store(d);
  assert.equal(rd.state, 'REFUSED_EXISTS', 'O_CREAT | O_EXCL refuses a link planted between the check and the create');
  assert.equal(d.f.tree.read('/Users/op/target'), undefined, 'nothing written through the link'); assert.equal(d.f.openFds(), 0);
});

test('B2-P2 fs binding: a root replaced between describe and open is detected; a root swapped before the store and back after it is NOT detected (ABA, NOT_PROVEN)', () => {
  const w = world();
  once(w, 'open', 1, () => { w.f.tree.rename(ROOT, '/Users/op/evidence/run.old'); w.f.tree.makeDir(ROOT); });
  const r = store(w);
  assert.equal(r.state, 'FAILED_ROOT_OPEN_IDENTITY'); assert.equal(r.recovery, 'OPERATOR_REQUIRED'); assert.equal(w.f.openFds(), 0);
  // ABA: a decoy owner-only directory is put in place before the store and the original put back afterwards. Every
  // check passes against the decoy; the receipt names the decoy's identity (a caller that pinned the original identity
  // could see the difference; nothing here can).
  const x = world();
  const original = x.f.syscalls.lstat(ROOT);
  x.f.tree.rename(ROOT, '/Users/op/evidence/run.real'); x.f.tree.makeDir(ROOT);
  const rx = store(x);
  x.f.tree.rename(ROOT, '/Users/op/evidence/decoy'); x.f.tree.rename('/Users/op/evidence/run.real', ROOT);
  assert.equal(rx.state, 'RECEIPTED');
  assert.notEqual(rx.receipt!.rootIdentity.ino, original.ino, 'the receipt names the decoy root');
  assert.equal(x.f.tree.read(`${ROOT}/${KEY}`), undefined, 'the entry is not under the original root');
  assert.equal(rx.receipt!.pathResolution, 'PATH_BASED_TOCTOU_NOT_PROVEN');
});

test('B2-P2 fs binding: an entry created by a competitor at create time is never replaced; a file replaced after the write or a root replaced after the read back fails', () => {
  const w = world();
  once(w, 'open', 2, () => w.f.tree.putFile(`${ROOT}/${KEY}`, new TextEncoder().encode('competitor\n')));
  assert.equal(store(w).state, 'REFUSED_EXISTS');
  assert.equal(new TextDecoder().decode(w.f.tree.read(`${ROOT}/${KEY}`)), 'competitor\n');
  // The entry swapped for a copy with the same bytes after the file close (before the directory sync).
  const s = world();
  s.f.setHook((op, args) => { if (op === 'fsync' && s.f.calls.filter((c) => c === 'fsync').length === 2) { const b = s.f.tree.read(`${ROOT}/${KEY}`)!; s.f.tree.remove(`${ROOT}/${KEY}`); s.f.tree.putFile(`${ROOT}/${KEY}`, b); } void args; });
  const rs = store(s);
  assert.equal(rs.state, 'FAILED_IDENTITY_MISMATCH'); assert.ok(rs.rules.includes('file_identity_changed') && rs.rules.includes('entry_identity_changed'));
  // The root renamed away while the read back handle closes: the reverification sees another path identity.
  const t = world();
  once(t, 'close', 2, () => { t.f.tree.rename(ROOT, '/Users/op/evidence/moved'); t.f.tree.makeDir(ROOT); });
  const rt = store(t);
  assert.equal(rt.state, 'FAILED_ROOT_IDENTITY'); assert.ok(rt.rules.includes('root_path_identity_changed')); assert.equal(t.f.openFds(), 0);
  // The bytes changed on disk after the directory sync: digest mismatch, no receipt.
  const d = world();
  d.f.setHook((op) => { if (op === 'open' && d.f.calls.filter((c) => c === 'open').length === 3) d.f.tree.flip(`${ROOT}/${KEY}`); });
  assert.equal(store(d).state, 'FAILED_DIGEST_MISMATCH');
  // The created entry is not owner-only (a mode changed between create and fstat): invalid, closed, left for the operator.
  const m = world();
  once(m, 'fstat', 2, () => m.f.tree.chmod(`${ROOT}/${KEY}`, 0o100644));
  const rm = store(m);
  assert.equal(rm.state, 'FAILED_CREATED_ENTRY_INVALID'); assert.ok(rm.rules.includes('created_entry_not_owner_only')); assert.equal(m.f.openFds(), 0);
});

test('B2-P2 fs binding: disk full, quota, sync failures, close failures and a read failure in the middle each end in their state; every descriptor closed at most once; never a receipt', () => {
  const cases: [FakeInjection, string, string[]][] = [
    [{ spaceLeft: 10 }, 'FAILED_DISK_FULL', ['disk_full']],
    [{ quotaLeft: 7 }, 'FAILED_QUOTA_EXCEEDED', ['quota_exceeded']],
    [{ fail: { fsync: { code: 'EIO', nth: 1 } } }, 'FAILED_FILE_SYNC', ['file_sync_failed']],
    [{ fail: { fsync: { code: 'ENOTSUP', nth: 1 } } }, 'FAILED_FILE_SYNC', ['file_sync_not_supported']],
    [{ dirSyncCode: 'EIO' }, 'FAILED_DIR_SYNC', ['directory_sync_failed']],
    [{ dirSyncCode: 'ENOTSUP' }, 'FAILED_DIR_SYNC', ['directory_sync_not_supported']],
    [{ closeThrows: 'file' }, 'FAILED_FILE_CLOSE', ['file_close_unknown']],
    [{ closeThrows: 'root' }, 'FAILED_ROOT_CLOSE', ['root_close_unknown']],
    [{ closeThrows: 'read' }, 'FAILED_READBACK_CLOSE', ['readback_close_unknown']],
    [{ readFailAfter: 4 }, 'FAILED_READBACK', ['readback_read_failed']],
    [{ readFailAfter: 4, closeThrows: 'read' }, 'FAILED_READBACK_CLOSE', ['readback_read_failed', 'readback_close_unknown']],
    [{ fail: { open: { code: 'EACCES', nth: 3 } } }, 'FAILED_READBACK', ['readback_open_failed']],
    [{ fail: { write: { code: 'EIO', nth: 1 } } }, 'FAILED_PORT_ERROR', ['port_write_threw']],
    [{ fail: { open: { code: 'EACCES', nth: 2 } } }, 'FAILED_PORT_ERROR', ['port_create_threw']],
    [{ fail: { open: { code: 'EACCES', nth: 1 } } }, 'REFUSED_ROOT', ['root_open_refused']],
    [{ fail: { lstat: { code: 'EIO', nth: 'every' } } }, 'REFUSED_ROOT', ['root:root_fact_unavailable']],
  ];
  for (const [inj, state, rules] of cases) {
    const w = world(inj);
    let threw = false;
    let r;
    try { r = store(w); } catch { threw = true; }
    assert.equal(threw, false, `${JSON.stringify(inj)}: the core never throws`);
    assert.equal(r!.state, state, JSON.stringify(inj));
    for (const rule of rules) assert.ok(r!.rules.includes(rule), `${JSON.stringify(inj)} ${rule} ${r!.rules}`);
    assert.equal(r!.receipt, undefined, JSON.stringify(inj)); assert.equal(r!.retry, 'NONE'); assert.equal(r!.cleanup, 'NONE');
    assert.equal(w.f.openFds(), 0, `${JSON.stringify(inj)}: no descriptor left open`);
    if (state !== 'REFUSED_ROOT' && state !== 'FAILED_PORT_ERROR') assert.equal(r!.recovery, 'OPERATOR_REQUIRED', JSON.stringify(inj));
  }
  // Disk full leaves the partial entry for the operator; nothing removes it.
  const w = world({ spaceLeft: 10 });
  const r = store(w);
  assert.equal(r.residue, 'PARTIAL_POSSIBLE'); assert.equal(w.f.tree.read(`${ROOT}/${KEY}`)!.length, 10); assert.deepEqual(w.f.tree.names(ROOT), [KEY]);
});

test('B2-P2 fs binding: a descriptor is never closed twice, even when a close throws; an unissued handle is never mapped to a descriptor', () => {
  for (const which of ['file', 'root', 'read', 'all'] as const) {
    const w = world({ closeThrows: which });
    store(w);
    // The fake throws EBADF on a second close of the same descriptor; a second close would show as an extra call.
    const closes = w.f.calls.filter((c) => c === 'close').length;
    assert.ok(closes <= 3, `${which}: ${closes}`);
  }
  const w = world();
  assert.throws(() => w.port.entryStatus({}, KEY));
  assert.equal(w.port.closeRoot({}), 'UNKNOWN');
  assert.equal(w.port.closeFile({}), 'UNKNOWN');
  const sys: EvidenceFsSyscalls = w.f.syscalls;
  assert.equal(typeof sys.open, 'function');
});

test('B2-P2 fs binding: precise answers: a second close of a handle never reaches the OS; no progress is one write call; a root swapped for a link at open is refused unopened; an entry lstat error is a port error', () => {
  const w = world();
  const opened = w.port.openRoot(ROOT)!;
  assert.equal(w.port.closeRoot(opened.handle), 'CLOSED');
  assert.equal(w.port.closeRoot(opened.handle), 'UNKNOWN');
  assert.equal(w.f.closeCalls(), 1, 'the second close is answered UNKNOWN without a close call');
  const z = world({ maxWrite: 0 });
  store(z);
  assert.equal(z.f.calls.filter((c) => c === 'write').length, 1, 'no progress ends at once');
  const l = world();
  once(l, 'open', 1, () => { l.f.tree.rename(ROOT, '/Users/op/evidence/run.real'); l.f.tree.symlink('/Users/op/evidence/run.real', ROOT); });
  const rl = store(l);
  assert.equal(rl.state, 'REFUSED_ROOT'); assert.ok(rl.rules.includes('root_open_refused'), 'O_NOFOLLOW on the root: a link is not opened');
  const e = world({ fail: { lstat: { code: 'EIO', nth: 'every', path: `${ROOT}/${KEY}` } } });
  const re = store(e);
  assert.equal(re.state, 'FAILED_PORT_ERROR'); assert.ok(re.rules.includes('port_entry_status_threw'));
  const f = fakeFs();
  assert.deepEqual([...(createEvidenceStorePortV31('PRODUCTION', f.syscalls) as { readonly rules: readonly string[] }).rules], ['production_evidence_fs_binding_not_bound', 'use_the_production_entry']);
});

test('B2-P2 fs binding: an ancestor swapped for a link to the same root inode is caught by the real path at reverification; a failed fstat after create leaves no descriptor open', () => {
  const w = world();
  once(w, 'close', 2, () => { w.f.tree.rename('/Users/op/evidence', '/Users/op/ev2'); w.f.tree.symlink('/Users/op/ev2', '/Users/op/evidence'); });
  const r = store(w);
  assert.equal(r.state, 'FAILED_ROOT_IDENTITY'); assert.ok(r.rules.includes('root_path_identity_changed') && !r.rules.includes('root_handle_identity_changed'));
  const f = world({ fail: { fstat: { code: 'EIO', nth: 2 } } });
  const rf = store(f);
  assert.equal(rf.state, 'FAILED_PORT_ERROR'); assert.ok(rf.rules.includes('port_create_answer_invalid')); assert.equal(rf.handles.file, 'CLOSED');
  assert.equal(f.f.openFds(), 0, 'the created file descriptor is closed once even without its identity');
});

// --- HD-0036-B2-P2-A1 (P2): the limit of the TEST table check ----------------------------------------------------------
import { TEST_SYSCALL_TABLE_CHECK, TEST_SYSCALL_TABLE_SIDE_EFFECTS } from '../src/reference-probe-evidence-fs-binding.ts';
test('B2-P2-A1 P2: the TEST table check is the identity of node:fs functions only; a wrapping callback is bound (its side effects are NOT_PROVEN), shown without any I/O', () => {
  assert.equal(TEST_SYSCALL_TABLE_SIDE_EFFECTS, 'NOT_PROVEN'); assert.equal(TEST_SYSCALL_TABLE_CHECK, 'DIRECT_NODE_FS_FUNCTION_IDENTITY_ONLY');
  const f = fakeFs();
  let wrapped = 0;
  // A wrapper around the fake's open stands for any wrapper: the binding cannot see what a callback does.
  const table = { ...f.syscalls, open: (p: string, fl: number, m: number) => { wrapped += 1; return f.syscalls.open(p, fl, m); } };
  const b = createEvidenceStorePortV31('TEST', table);
  assert.equal(b.status, 'BOUND');
  assert.equal((b as { sideEffects: string }).sideEffects, 'NOT_PROVEN'); assert.equal((b as { check: string }).check, 'DIRECT_NODE_FS_FUNCTION_IDENTITY_ONLY');
  assert.equal(wrapped, 0, 'binding calls nothing'); assert.equal(f.calls.length, 0);
});
