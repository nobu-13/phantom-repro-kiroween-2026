// B2 OS binding safety closure WP6 / B2 process ownership closure WP4: the VM configuration writer, only in fresh OS
// temporary directories. The production configuration directory is never created or written. Faults are injected
// through the writer's `fault` seam; a "crash" is simulated by restoring a directory snapshot and re-opening.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { renderInstanceConfig, vmNameFor } from '../src/index.ts';
import {
  CONFIG_WRITE_STEPS,
  PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED,
  PrivateVmConfigWriter,
  VM_CONFIG_TEST_DIR_PREFIX,
  VmConfigWriterRefused,
  type ConfigWriteStep,
} from '../src/vm-config-writer.ts';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const refusedWith = (rule: string) => (e: unknown) => e instanceof VmConfigWriterRefused && e.rule === rule;

function dir(t: TestContext, prefix = VM_CONFIG_TEST_DIR_PREFIX): string {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  fs.chmodSync(d, 0o700);
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const CONFIG = renderInstanceConfig('/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img') as string;
const failAt = (target: ConfigWriteStep) => (step: ConfigWriteStep) => {
  if (step === target) throw new Error(`injected:${step}`);
};
const ls = (d: string) => fs.readdirSync(d).sort();
const rules = (w: PrivateVmConfigWriter) => w.reconcile().problems.map((p) => p.rule);
const PRE_PUBLISH: readonly ConfigWriteStep[] = ['tmp_create', 'intent_write', 'intent_fsync', 'dir_fsync_intent', 'tmp_write', 'tmp_fsync', 'publish_link'];
// Whether this file system reports a usable birth time (non-zero and unchanged by a hard link). Without one, ownership
// after a restart is unverifiable and the writer fails closed (B2 durable ownership final safety): the tests that expect
// an adoption after a restart are skipped there (reported as SKIP), and the fail-closed outcome is tested below on every
// platform through the observeBirth seam.
function birthTimeStable(): boolean {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), VM_CONFIG_TEST_DIR_PREFIX));
  try {
    const f = path.join(d, 'a');
    fs.writeFileSync(f, 'x');
    const before = fs.lstatSync(f, { bigint: true }).birthtimeNs;
    fs.linkSync(f, path.join(d, 'b'));
    return before !== 0n && fs.lstatSync(f, { bigint: true }).birthtimeNs === before;
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
}
const NEEDS_STABLE_BIRTH = birthTimeStable() ? false : 'this file system reports no stable birth time: ownership after a restart is unverifiable (fail-closed, tested below)';
const POST_PUBLISH: readonly ConfigWriteStep[] = ['owned_write', 'owned_fsync', 'dir_fsync_owned', 'tmp_unlink', 'intent_unlink', 'dir_fsync_final'];

test('WP6 config writer: atomic, owner-only, never overwrites, integrity verified, cleanup of owned files only', (t) => {
  assert.equal(PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED, false);
  const d = dir(t);
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  const name = `${vmNameFor('run-1-trial-0')}.yaml`;
  const file = path.join(d, name);
  assert.equal(w.write(file, CONFIG), 'WRITTEN');
  assert.equal(fs.readFileSync(file, 'utf8'), CONFIG);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(ls(d), [`.${name}.owned`, name], 'only the file and its durable owned record; no temporary file or intent left');
  assert.equal(w.verify(file), true);
  assert.equal(w.recoveryRequired(), false);
  assert.deepEqual(w.ownedFiles(), [file]);
  assert.equal(w.write(file, 'other'), 'FAILED', 'no overwrite');
  assert.equal(fs.readFileSync(file, 'utf8'), CONFIG);
  // Tampering is detected and an altered file is not removed as owned.
  fs.appendFileSync(file, '# changed\n');
  assert.equal(w.verify(file), false);
  assert.deepEqual(w.removeOwned(), [file]);
  assert.ok(fs.existsSync(file));
  assert.equal(w.recoveryRequired(), true);
  fs.writeFileSync(file, CONFIG);
  assert.equal(w.verify(file), true);
  assert.deepEqual(w.removeOwned(), []);
  assert.deepEqual(ls(d), [], 'the file and its owned record are removed');
  // A file this writer did not write is never removed.
  const foreign = path.join(d, `${vmNameFor('run-1-trial-1')}.yaml`);
  fs.writeFileSync(foreign, 'x', { mode: 0o600 });
  assert.equal(w.verify(foreign), false);
  assert.deepEqual(w.removeOwned(), []);
  assert.ok(fs.existsSync(foreign));
});

test('WP6 config writer: names, traversal, size and symbolic links are refused', (t) => {
  const d = dir(t);
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  const vm = vmNameFor('run-2-trial-0');
  for (const bad of [path.join(d, 'x.yaml'), path.join(d, `${vm}.yml`), path.join(d, '..', `${vm}.yaml`), path.join(d, 'sub', `${vm}.yaml`), `${vm}.yaml`, path.join(os.tmpdir(), `${vm}.yaml`)])
    assert.equal(w.write(bad, CONFIG), 'FAILED', bad);
  assert.equal(w.write(path.join(d, `${vm}.yaml`), 'x'.repeat(64 * 1024 + 1)), 'FAILED');
  // A symbolic link already at the final name is not followed or replaced.
  const target = path.join(dir(t, 'phantom-rc-elsewhere-'), 'victim');
  fs.writeFileSync(target, 'victim');
  fs.symlinkSync(target, path.join(d, `${vm}.yaml`));
  assert.equal(w.write(path.join(d, `${vm}.yaml`), CONFIG), 'FAILED');
  assert.equal(fs.readFileSync(target, 'utf8'), 'victim');
  assert.deepEqual(ls(d), [`${vm}.yaml`], 'no temporary file left after a refusal');
});

test('WP6 config writer: only an owner-only test directory outside the repository; changes after open are caught', (t) => {
  assert.throws(() => PrivateVmConfigWriter.open({ configDir: dir(t, 'phantom-rc-not-config-'), repositoryRoot: REPO }), refusedWith('production_config_write_not_authorized'));
  assert.throws(() => PrivateVmConfigWriter.open({ configDir: 'relative', repositoryRoot: REPO }), refusedWith('config_dir_not_normalized_absolute'));
  assert.throws(() => PrivateVmConfigWriter.open({ configDir: path.join(os.tmpdir(), `${VM_CONFIG_TEST_DIR_PREFIX}missing-x`), repositoryRoot: REPO }), (e: unknown) => e instanceof VmConfigWriterRefused);
  const d = dir(t);
  assert.throws(() => PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: d }), refusedWith('config_dir_overlaps_repository'));
  fs.chmodSync(d, 0o755);
  assert.throws(() => PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO }), refusedWith('config_dir_not_owner_only'));
  fs.chmodSync(d, 0o700);
  const link = path.join(fs.realpathSync(os.tmpdir()), `${path.basename(d)}-link`);
  fs.symlinkSync(d, link);
  t.after(() => fs.rmSync(link, { force: true }));
  assert.throws(() => PrivateVmConfigWriter.open({ configDir: link, repositoryRoot: REPO }), refusedWith('config_dir_not_plain_directory'));
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  fs.chmodSync(d, 0o755);
  assert.equal(w.write(path.join(d, `${vmNameFor('run-3-trial-0')}.yaml`), CONFIG), 'FAILED', 'the directory is checked again on every write');
  fs.chmodSync(d, 0o700);
  assert.equal(w.write(path.join(d, `${vmNameFor('run-3-trial-0')}.yaml`), CONFIG), 'WRITTEN');
});

test('WP4 fault injection before the publish: nothing is published, leftovers removed, writer not dirty', (t) => {
  assert.ok(PRE_PUBLISH.every((s) => CONFIG_WRITE_STEPS.includes(s)) && POST_PUBLISH.every((s) => CONFIG_WRITE_STEPS.includes(s)));
  for (const step of PRE_PUBLISH) {
    const d = dir(t);
    const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault: failAt(step) });
    const file = path.join(d, `${vmNameFor(`pre-${step}`)}.yaml`);
    assert.equal(w.write(file, CONFIG), 'FAILED', step);
    assert.deepEqual(ls(d), [], `${step}: no file, tmp or intent left`);
    assert.equal(w.recoveryRequired(), false, step);
    assert.equal(w.verify(file), false, step);
    assert.deepEqual(w.ownedFiles(), [], step);
  }
});

test('WP4 fault injection after the publish: the published file is never deleted; recovery required until reconcile adopts it', { skip: NEEDS_STABLE_BIRTH }, (t) => {
  for (const step of POST_PUBLISH) {
    const d = dir(t);
    const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault: failAt(step) });
    const name = `${vmNameFor(`post-${step}`)}.yaml`;
    const file = path.join(d, name);
    assert.equal(w.write(file, CONFIG), 'FAILED', step);
    assert.equal(fs.readFileSync(file, 'utf8'), CONFIG, `${step}: published file kept`);
    assert.equal(w.recoveryRequired(), true, `${step}: dirty`);
    // Restart: a new writer reconciles. Every post-publish crash point is provably this writer's own publish.
    const again = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
    assert.equal(again.recoveryRequired(), false, step);
    assert.equal(again.verify(file), true, step);
    assert.deepEqual(ls(d), [`.${name}.owned`, name], `${step}: leftovers repaired`);
    assert.deepEqual(again.removeOwned(), [], step);
    assert.deepEqual(ls(d), [], step);
  }
});

test('WP4 crash right after the publish: adopted only when the temporary file is the same inode; otherwise an orphan, never deleted', { skip: NEEDS_STABLE_BIRTH }, (t) => {
  // tmp still present (same inode as the published file) -> adopted.
  const d1 = dir(t);
  const n1 = `${vmNameFor('crash-1')}.yaml`;
  assert.equal(PrivateVmConfigWriter.open({ configDir: d1, repositoryRoot: REPO, fault: failAt('owned_write') }).write(path.join(d1, n1), CONFIG), 'FAILED');
  assert.equal(ls(d1).length, 3, 'file, intent and tmp');
  const r1 = PrivateVmConfigWriter.open({ configDir: d1, repositoryRoot: REPO }).reconcile();
  assert.equal(r1.status, 'CLEAN');
  assert.deepEqual(r1.owned, [n1]);
  // The adoption itself happened during open(); a second reconcile sees the durable owned record.
  assert.deepEqual(ls(d1), [`.${n1}.owned`, n1]);

  // tmp gone: identity cannot be proven -> ORPHAN_PUBLISHED, the file stays.
  const d2 = dir(t);
  const n2 = `${vmNameFor('crash-2')}.yaml`;
  assert.equal(PrivateVmConfigWriter.open({ configDir: d2, repositoryRoot: REPO, fault: failAt('owned_write') }).write(path.join(d2, n2), CONFIG), 'FAILED');
  for (const e of ls(d2)) if (e.includes('.tmp-')) fs.unlinkSync(path.join(d2, e));
  const w2 = PrivateVmConfigWriter.open({ configDir: d2, repositoryRoot: REPO });
  assert.equal(w2.recoveryRequired(), true);
  assert.deepEqual(rules(w2), ['ORPHAN_PUBLISHED']);
  assert.deepEqual(w2.ownedFiles(), []);
  assert.deepEqual(w2.removeOwned(), []);
  assert.ok(fs.existsSync(path.join(d2, n2)), 'an orphan is never deleted');

  // tmp present but a DIFFERENT inode with the same content (substituted) -> orphan.
  const d3 = dir(t);
  const n3 = `${vmNameFor('crash-3')}.yaml`;
  assert.equal(PrivateVmConfigWriter.open({ configDir: d3, repositoryRoot: REPO, fault: failAt('owned_write') }).write(path.join(d3, n3), CONFIG), 'FAILED');
  const tmp = ls(d3).find((e) => e.includes('.tmp-')) as string;
  fs.unlinkSync(path.join(d3, tmp));
  fs.writeFileSync(path.join(d3, tmp), CONFIG, { mode: 0o600 });
  const w3 = PrivateVmConfigWriter.open({ configDir: d3, repositoryRoot: REPO });
  assert.deepEqual(rules(w3), ['ORPHAN_PUBLISHED']);
  assert.ok(fs.existsSync(path.join(d3, n3)));
});

test('WP4 crash before the publish: the intent and the temporary file are this writer\'s own leftovers and are removed on restart', { skip: NEEDS_STABLE_BIRTH }, (t) => {
  const d = dir(t);
  const hold = dir(t, 'phantom-rc-hold-');
  const name = `${vmNameFor('crash-pre')}.yaml`;
  // Snapshot the directory at the publish step (the "crash"), then let the write fail and restore the snapshot. The
  // snapshot is taken by hard links: a real crash keeps the files' inodes (a copy would be another file).
  const fault = (step: ConfigWriteStep) => {
    if (step !== 'publish_link') return;
    for (const e of fs.readdirSync(d)) fs.linkSync(path.join(d, e), path.join(hold, e));
    throw new Error('crash');
  };
  assert.equal(PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault }).write(path.join(d, name), CONFIG), 'FAILED');
  for (const e of fs.readdirSync(hold)) fs.linkSync(path.join(hold, e), path.join(d, e));
  assert.equal(ls(d).length, 2, 'intent and tmp restored');
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  assert.equal(w.recoveryRequired(), false);
  assert.deepEqual(ls(d), []);
});

test('WP4 crash before the publish with a temporary file that is NOT the recorded inode: never deleted, recovery required', (t) => {
  const d = dir(t);
  const hold = dir(t, 'phantom-rc-hold-');
  const name = `${vmNameFor('crash-pre-copy')}.yaml`;
  const fault = (step: ConfigWriteStep) => {
    if (step !== 'publish_link') return;
    for (const e of fs.readdirSync(d)) fs.copyFileSync(path.join(d, e), path.join(hold, e));
    throw new Error('crash');
  };
  assert.equal(PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault }).write(path.join(d, name), CONFIG), 'FAILED');
  // Restored as copies: same names and content, other inodes (what a substitution after the crash would look like).
  for (const e of fs.readdirSync(hold)) {
    fs.copyFileSync(path.join(hold, e), path.join(d, e));
    fs.chmodSync(path.join(d, e), 0o600);
  }
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  assert.equal(w.recoveryRequired(), true);
  assert.deepEqual(rules(w), ['UNEXPECTED']);
  assert.equal(ls(d).length, 2, 'neither the foreign tmp nor its intent is deleted');
});

test('WP4 same-content replacement: SHA-256 alone is not ownership; a replaced file is REPLACED and never deleted', (t) => {
  const d = dir(t);
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  const name = `${vmNameFor('replace')}.yaml`;
  const file = path.join(d, name);
  assert.equal(w.write(file, CONFIG), 'WRITTEN');
  const before = fs.statSync(file).ino;
  // Another file with the SAME content atomically replaces it (both exist at once, so the inode differs).
  const other = path.join(d, 'substitute');
  fs.writeFileSync(other, CONFIG, { mode: 0o600 });
  fs.renameSync(other, file);
  assert.notEqual(fs.statSync(file).ino, before);
  assert.equal(w.verify(file), false, 'same content, other identity');
  assert.deepEqual(w.removeOwned(), [file]);
  assert.ok(fs.existsSync(file), 'never deleted');
  assert.equal(w.recoveryRequired(), true);
  const again = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  assert.deepEqual(rules(again), ['REPLACED']);
  assert.deepEqual(again.removeOwned(), []);
  assert.ok(fs.existsSync(file));
});

test('WP4 directory replacement after open: every operation is refused and nothing in either directory is deleted', (t) => {
  const d = dir(t);
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  const name = `${vmNameFor('dir-a')}.yaml`;
  assert.equal(w.write(path.join(d, name), CONFIG), 'WRITTEN');
  const moved = `${d}-moved`;
  t.after(() => fs.rmSync(moved, { recursive: true, force: true }));
  fs.renameSync(d, moved);
  fs.mkdirSync(d, { mode: 0o700 });
  fs.writeFileSync(path.join(d, name), CONFIG, { mode: 0o600 });
  assert.equal(w.write(path.join(d, `${vmNameFor('dir-b')}.yaml`), CONFIG), 'FAILED');
  assert.deepEqual(w.removeOwned(), [path.join(d, name)]);
  assert.equal(w.recoveryRequired(), true);
  assert.deepEqual(rules(w), ['DIRECTORY_REPLACED']);
  assert.ok(fs.existsSync(path.join(d, name)) && fs.existsSync(path.join(moved, name)));
});

test('WP4 untracked, unexpected and malformed entries make the directory recovery-required and are never deleted', (t) => {
  const d = dir(t);
  const untracked = `${vmNameFor('untracked')}.yaml`;
  const malformed = `${vmNameFor('malformed')}.yaml`;
  const strayTmp = `.${vmNameFor('stray')}.yaml.tmp-0123456789abcdef`;
  fs.writeFileSync(path.join(d, untracked), CONFIG, { mode: 0o600 });
  fs.writeFileSync(path.join(d, 'notes.txt'), 'x', { mode: 0o600 });
  fs.writeFileSync(path.join(d, strayTmp), CONFIG, { mode: 0o600 });
  fs.writeFileSync(path.join(d, malformed), CONFIG, { mode: 0o600 });
  fs.writeFileSync(path.join(d, `.${malformed}.owned`), '{not json', { mode: 0o600 });
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  const report = w.reconcile();
  assert.equal(report.status, 'RECOVERY_REQUIRED');
  assert.deepEqual(
    report.problems.map((p) => `${p.rule}:${p.name}`).sort(),
    [`RECORD_MALFORMED:${malformed}`, `UNEXPECTED:${strayTmp}`, 'UNEXPECTED:notes.txt', `UNTRACKED:${untracked}`].sort(),
  );
  assert.deepEqual(w.ownedFiles(), []);
  assert.deepEqual(w.removeOwned(), []);
  assert.equal(ls(d).length, 5, 'nothing deleted');
});

test('WP4 cleanup failure keeps the file recovery-required; an interrupted record removal is repaired on restart', (t) => {
  const d = dir(t);
  const name = `${vmNameFor('cleanup')}.yaml`;
  const file = path.join(d, name);
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault: failAt('remove_unlink') });
  assert.equal(w.write(file, CONFIG), 'WRITTEN');
  assert.deepEqual(w.removeOwned(), [file]);
  assert.ok(fs.existsSync(file));
  assert.equal(w.recoveryRequired(), true);
  // The file removal succeeds but the owned-record removal fails: stale record, dirty until the next reconcile.
  const d2 = dir(t);
  const file2 = path.join(d2, name);
  const w2 = PrivateVmConfigWriter.open({ configDir: d2, repositoryRoot: REPO, fault: failAt('owned_unlink') });
  assert.equal(w2.write(file2, CONFIG), 'WRITTEN');
  assert.deepEqual(w2.removeOwned(), []);
  assert.equal(fs.existsSync(file2), false);
  assert.equal(w2.recoveryRequired(), true);
  assert.deepEqual(ls(d2), [`.${name}.owned`]);
  const again = PrivateVmConfigWriter.open({ configDir: d2, repositoryRoot: REPO });
  assert.equal(again.recoveryRequired(), false);
  assert.deepEqual(ls(d2), [], 'stale owned record of a missing file removed');
});

test('WP4 the published name must be the inode of the writer\'s own temporary file (substitution before the link)', (t) => {
  const d = dir(t);
  const name = `${vmNameFor('substitute-tmp')}.yaml`;
  // Just before the link, the temporary file is replaced by another file with the same content (another inode).
  const fault = (step: ConfigWriteStep) => {
    if (step !== 'publish_link') return;
    const tmp = fs.readdirSync(d).find((e) => e.includes('.tmp-')) as string;
    fs.unlinkSync(path.join(d, tmp));
    fs.writeFileSync(path.join(d, tmp), CONFIG, { mode: 0o600 });
  };
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault });
  assert.equal(w.write(path.join(d, name), CONFIG), 'FAILED');
  assert.equal(w.recoveryRequired(), true);
  assert.deepEqual(w.ownedFiles(), []);
  assert.ok(fs.existsSync(path.join(d, name)), 'the published file is not deleted');
  // Restart: the substituted file cannot be proven to be the writer's own -> orphan, nothing deleted.
  const again = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  assert.deepEqual(rules(again), ['ORPHAN_PUBLISHED']);
  assert.deepEqual(again.ownedFiles(), []);
  assert.deepEqual(again.removeOwned(), []);
  assert.ok(fs.existsSync(path.join(d, name)));
  assert.ok(ls(d).some((e) => e.includes('.tmp-')), 'the substituted temporary file is not deleted either');
});

// Inode reuse: on ext4 / tmpfs a freed inode number is reused at once, so a file created right after an unlink can
// carry the same dev / ino. The writer holds its temporary file's descriptor until the write ends (the inode cannot be
// freed) and records the birth time for comparisons after a restart.
test('WP4 inode reuse: a temporary file replaced (unlink + create) before the text is written is detected; the substitute is not deleted', (t) => {
  const d = dir(t);
  const name = `${vmNameFor('reuse-tmp')}.yaml`;
  let substitute: string | undefined;
  const fault = (step: ConfigWriteStep) => {
    if (step !== 'tmp_write') return;
    const tmp = fs.readdirSync(d).find((e) => e.includes('.tmp-')) as string;
    fs.unlinkSync(path.join(d, tmp));
    // With the writer's descriptor still open, the old inode is alive: this file can never get its number.
    fs.writeFileSync(path.join(d, tmp), CONFIG, { mode: 0o600 });
    substitute = tmp;
  };
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault });
  assert.equal(w.write(path.join(d, name), CONFIG), 'FAILED');
  assert.equal(w.recoveryRequired(), true);
  assert.deepEqual(w.ownedFiles(), []);
  assert.ok(substitute !== undefined && fs.existsSync(path.join(d, substitute)), 'the substitute is not deleted');
  assert.equal(fs.existsSync(path.join(d, name)), true, 'published (a link of the substitute) and kept');
  assert.deepEqual(rules(PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO })), ['ORPHAN_PUBLISHED']);
});

test('WP4 a temporary file substituted before the publish and a failing write: the substitute is not deleted, recovery required', (t) => {
  const d = dir(t);
  const name = `${vmNameFor('reuse-pre')}.yaml`;
  let substitute: string | undefined;
  const fault = (step: ConfigWriteStep) => {
    if (step !== 'tmp_write') return;
    substitute = fs.readdirSync(d).find((e) => e.includes('.tmp-')) as string;
    fs.unlinkSync(path.join(d, substitute));
    fs.writeFileSync(path.join(d, substitute), 'foreign', { mode: 0o600 });
    throw new Error('write failed');
  };
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault });
  assert.equal(w.write(path.join(d, name), CONFIG), 'FAILED');
  assert.equal(fs.existsSync(path.join(d, name)), false, 'nothing published');
  assert.ok(substitute !== undefined && fs.readFileSync(path.join(d, substitute), 'utf8') === 'foreign', 'the substitute is not deleted');
  assert.equal(w.recoveryRequired(), true);
});

const rewriteRecord = (file: string, change: (r: Record<string, unknown>) => void) => {
  const rec = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  change(rec);
  fs.writeFileSync(file, `${JSON.stringify(rec)}\n`);
};

test('WP4 inode reuse after a restart: same dev / ino and content but another birth time is not the owned file (REPLACED, never deleted)', (t) => {
  const d = dir(t);
  const name = `${vmNameFor('reuse-owned')}.yaml`;
  const file = path.join(d, name);
  assert.equal(PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO }).write(file, CONFIG), 'WRITTEN');
  // Simulates a reused inode number: the record's birth time no longer matches the file at that number.
  rewriteRecord(path.join(d, `.${name}.owned`), (r) => {
    r.birth = String(BigInt(r.birth as string) + 1n);
  });
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  assert.deepEqual(rules(w), ['REPLACED']);
  assert.equal(w.verify(file), false);
  assert.deepEqual(w.removeOwned(), []);
  assert.ok(fs.existsSync(file));
  // A record without the identity fields is malformed (never trusted).
  rewriteRecord(path.join(d, `.${name}.owned`), (r) => {
    delete r.birth;
  });
  assert.deepEqual(rules(PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO })), ['RECORD_MALFORMED']);
});

test('WP4 inode reuse after a crash right after the publish: the intent\'s recorded identity must match; otherwise ORPHAN_PUBLISHED', (t) => {
  const d = dir(t);
  const name = `${vmNameFor('reuse-intent')}.yaml`;
  assert.equal(PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault: failAt('owned_write') }).write(path.join(d, name), CONFIG), 'FAILED');
  rewriteRecord(path.join(d, `.${name}.intent`), (r) => {
    r.birth = String(BigInt(r.birth as string) + 1n);
  });
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  assert.deepEqual(rules(w), ['ORPHAN_PUBLISHED']);
  assert.deepEqual(w.ownedFiles(), []);
  assert.equal(ls(d).length, 3, 'nothing deleted');
});

// --- B2 durable ownership final safety WP3: file identity fail-closed ---------------------------------------------------
test('WP3 identity: live descriptor verification in the writing session; after a restart only a stable recorded birth time verifies', (t) => {
  const d = dir(t);
  const name = `${vmNameFor('identity-live')}.yaml`;
  const file = path.join(d, name);
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  assert.equal(w.write(file, CONFIG), 'WRITTEN');
  assert.equal(w.identityStatus(file), 'LIVE_FD_IDENTITY_VERIFIED');
  assert.equal(w.verify(file), true);
  w.close();
  assert.equal(w.identityStatus(file), NEEDS_STABLE_BIRTH === false ? 'RECORDED_IDENTITY_VERIFIED' : 'BIRTH_TIME_UNAVAILABLE');
  assert.equal(w.identityStatus(path.join(d, `${vmNameFor('not-owned')}.yaml`)), 'IDENTITY_UNVERIFIABLE');
  // A same-content replacement is a mismatch for the live descriptor as well.
  const w2 = PrivateVmConfigWriter.open({ configDir: dir(t), repositoryRoot: REPO });
  const f2 = path.join(w2.directory, name);
  assert.equal(w2.write(f2, CONFIG), 'WRITTEN');
  fs.writeFileSync(path.join(w2.directory, 'sub'), CONFIG, { mode: 0o600 });
  fs.renameSync(path.join(w2.directory, 'sub'), f2);
  assert.equal(w2.identityStatus(f2), 'IDENTITY_MISMATCH');
  assert.deepEqual(w2.removeOwned(), [f2]);
  assert.ok(fs.existsSync(f2));
});

test('WP3 identity: an unavailable birth time (0) keeps live ownership but is unverifiable after a restart: REPLACED, never deleted', (t) => {
  const d = dir(t);
  const name = `${vmNameFor('birth-zero')}.yaml`;
  const file = path.join(d, name);
  const zero = () => '0';
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, observeBirth: zero });
  assert.equal(w.write(file, CONFIG), 'WRITTEN');
  assert.equal(w.identityStatus(file), 'LIVE_FD_IDENTITY_VERIFIED', 'the live descriptor still proves the inode');
  w.close();
  assert.equal(w.identityStatus(file), 'BIRTH_TIME_UNAVAILABLE');
  assert.equal(w.verify(file), false, 'dev / ino alone do not prove ownership');
  assert.deepEqual(w.removeOwned(), [file]);
  assert.ok(fs.existsSync(file));
  const again = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, observeBirth: zero });
  assert.deepEqual(rules(again), ['REPLACED']);
  assert.equal(again.recoveryRequired(), true);
  assert.deepEqual(again.ownedFiles(), []);
  assert.deepEqual(again.removeOwned(), []);
  assert.ok(fs.existsSync(file), 'never deleted');
  // Even a writer that does see a birth time now does not trust the record written without one.
  assert.deepEqual(rules(PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO })), ['REPLACED']);
});

test('WP3 identity: a birth time changed by the link (unstable, e.g. a change time) is unverifiable after a restart', (t) => {
  const d = dir(t);
  const name = `${vmNameFor('birth-unstable')}.yaml`;
  const file = path.join(d, name);
  let n = 0;
  const unstable = (b: string) => `${BigInt(b) + BigInt((n += 1))}`;
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, observeBirth: unstable });
  assert.equal(w.write(file, CONFIG), 'WRITTEN');
  assert.equal(w.identityStatus(file), 'LIVE_FD_IDENTITY_VERIFIED');
  const rec = JSON.parse(fs.readFileSync(path.join(d, `.${name}.owned`), 'utf8')) as { birthStatus: string };
  assert.equal(rec.birthStatus, 'UNSTABLE');
  w.close();
  assert.equal(w.identityStatus(file), 'BIRTH_TIME_UNSTABLE');
  assert.equal(w.verify(file), false);
  const again = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO });
  assert.deepEqual(rules(again), ['REPLACED']);
  assert.ok(fs.existsSync(file));
});

test('WP3 identity: a crash right after the publish without a usable birth time is ORPHAN_PUBLISHED; a pre-publish leftover is not deleted', (t) => {
  const zero = () => '0';
  const d = dir(t);
  const name = `${vmNameFor('birth-zero-crash')}.yaml`;
  assert.equal(PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, fault: failAt('owned_write'), observeBirth: zero }).write(path.join(d, name), CONFIG), 'FAILED');
  const w = PrivateVmConfigWriter.open({ configDir: d, repositoryRoot: REPO, observeBirth: zero });
  assert.deepEqual(rules(w), ['ORPHAN_PUBLISHED']);
  assert.equal(ls(d).length, 3, 'file, intent and tmp kept');
  // Before the publish: the temporary file cannot be proven to be the writer's own after the restart -> kept.
  const d2 = dir(t);
  const hold = dir(t, 'phantom-rc-hold-');
  const fault = (step: ConfigWriteStep) => {
    if (step !== 'publish_link') return;
    for (const e of fs.readdirSync(d2)) fs.linkSync(path.join(d2, e), path.join(hold, e));
    throw new Error('crash');
  };
  assert.equal(PrivateVmConfigWriter.open({ configDir: d2, repositoryRoot: REPO, fault, observeBirth: zero }).write(path.join(d2, name), CONFIG), 'FAILED');
  for (const e of fs.readdirSync(hold)) fs.linkSync(path.join(hold, e), path.join(d2, e));
  const w2 = PrivateVmConfigWriter.open({ configDir: d2, repositoryRoot: REPO, observeBirth: zero });
  assert.equal(w2.recoveryRequired(), true);
  assert.deepEqual(rules(w2), ['UNEXPECTED']);
  assert.equal(ls(d2).length, 2, 'nothing deleted');
});
