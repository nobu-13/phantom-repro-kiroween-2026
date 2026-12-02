// B2 pre-smoke hardening WP2: HEAD and code integrity, read only. Fake repositories in fresh OS temporary directories;
// no git command is run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { computeCodeDigest, readGitHead, sameSnapshot, snapshotExecutionContext } from '../src/index.ts';
import { fakeRepo } from './support/hardening-fixtures.ts';

test('WP2 code integrity: HEAD from a loose ref, a detached HEAD and packed-refs', (t) => {
  const r = fakeRepo(t);
  assert.deepEqual(readGitHead(r.repo), { ok: true, sha: r.head, ref: 'refs/heads/main' });
  fs.writeFileSync(path.join(r.repo, '.git', 'HEAD'), `${'b'.repeat(40)}\n`);
  assert.deepEqual(readGitHead(r.repo), { ok: true, sha: 'b'.repeat(40), ref: null });
  fs.writeFileSync(path.join(r.repo, '.git', 'HEAD'), 'ref: refs/heads/packed\n');
  assert.deepEqual(readGitHead(r.repo), { ok: false, rule: 'git_ref_missing' });
  fs.writeFileSync(path.join(r.repo, '.git', 'packed-refs'), `# pack-refs with: peeled\n${'c'.repeat(40)} refs/heads/packed\n`);
  assert.deepEqual(readGitHead(r.repo), { ok: true, sha: 'c'.repeat(40), ref: 'refs/heads/packed' });
  fs.writeFileSync(path.join(r.repo, '.git', 'packed-refs'), `${'c'.repeat(40)} refs/heads/packed\n${'d'.repeat(40)} refs/heads/packed\n`);
  assert.deepEqual(readGitHead(r.repo), { ok: false, rule: 'git_ref_ambiguous' });
});

test('WP2 code integrity: malformed or unsafe HEAD is refused, never guessed', (t) => {
  const r = fakeRepo(t);
  const head = path.join(r.repo, '.git', 'HEAD');
  for (const [text, rule] of [
    ['ref: refs/heads/../../etc\n', 'git_head_malformed'],
    ['ref: refs/tags/v1\n', 'git_head_malformed'],
    ['HEAD\n', 'git_head_malformed'],
  ] as const) {
    fs.writeFileSync(head, text);
    assert.deepEqual(readGitHead(r.repo), { ok: false, rule }, text);
  }
  fs.writeFileSync(head, 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(r.repo, '.git', 'refs', 'heads', 'main'), 'not-a-sha\n');
  assert.deepEqual(readGitHead(r.repo), { ok: false, rule: 'git_ref_malformed' });
  // A symbolic link HEAD and a .git file (worktree) are refused.
  fs.rmSync(head);
  fs.symlinkSync(path.join(r.repo, '.git', 'refs', 'heads', 'main'), head);
  assert.deepEqual(readGitHead(r.repo), { ok: false, rule: 'git_head_unreadable' });
  const wt = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-fake-worktree-')));
  t.after(() => fs.rmSync(wt, { recursive: true, force: true }));
  fs.writeFileSync(path.join(wt, '.git'), 'gitdir: /elsewhere\n');
  assert.deepEqual(readGitHead(wt), { ok: false, rule: 'git_dir_not_plain_directory' });
  assert.deepEqual(readGitHead(path.join(wt, 'missing')), { ok: false, rule: 'git_dir_missing' });
});

test('WP2 code integrity: the code digest covers every src file and package.json, and refuses links', (t) => {
  const r = fakeRepo(t);
  const d0 = computeCodeDigest(r.pkg);
  assert.ok(d0.ok && d0.files === 3 && /^sha256:[0-9a-f]{64}$/.test(d0.digest));
  assert.deepEqual(computeCodeDigest(r.pkg), d0, 'deterministic');
  const changed = (edit: () => void) => {
    edit();
    const d = computeCodeDigest(r.pkg);
    assert.ok(d.ok && d0.ok && d.digest !== d0.digest);
    return d;
  };
  changed(() => fs.writeFileSync(path.join(r.pkg, 'src', 'testing', 'helper.ts'), 'export const y = 3;\n'));
  changed(() => fs.writeFileSync(path.join(r.pkg, 'src', 'new.ts'), ''));
  changed(() => fs.writeFileSync(path.join(r.pkg, 'package.json'), '{"name":"fake2"}\n'));
  fs.symlinkSync(path.join(r.pkg, 'package.json'), path.join(r.pkg, 'src', 'link.ts'));
  assert.deepEqual(computeCodeDigest(r.pkg), { ok: false, rule: 'code_tree_unreadable_or_has_link' });
  fs.rmSync(path.join(r.pkg, 'src', 'link.ts'));
  fs.rmSync(path.join(r.pkg, 'package.json'));
  assert.deepEqual(computeCodeDigest(r.pkg), { ok: false, rule: 'code_file_unreadable' });
});

test('WP2 code integrity: a snapshot binds HEAD and code; any change is a different snapshot', (t) => {
  const r = fakeRepo(t);
  const a = snapshotExecutionContext(r.repo);
  assert.ok(a.ok && a.snapshot.headSha === r.head);
  fs.writeFileSync(path.join(r.repo, '.git', 'refs', 'heads', 'main'), `${'e'.repeat(40)}\n`);
  const b = snapshotExecutionContext(r.repo);
  assert.ok(a.ok && b.ok && !sameSnapshot(a.snapshot, b.snapshot));
  fs.writeFileSync(path.join(r.repo, '.git', 'refs', 'heads', 'main'), `${r.head}\n`);
  const c = snapshotExecutionContext(r.repo);
  assert.ok(a.ok && c.ok && sameSnapshot(a.snapshot, c.snapshot));
  fs.writeFileSync(path.join(r.pkg, 'src', 'index.ts'), 'export const x = 2;\n');
  const d = snapshotExecutionContext(r.repo);
  assert.ok(a.ok && d.ok && d.snapshot.headSha === r.head && !sameSnapshot(a.snapshot, d.snapshot));
  // The real repository can be read the same way (read only).
  const real = snapshotExecutionContext(path.resolve(r.pkg, '../../does-not-exist'));
  assert.deepEqual(real, { ok: false, rule: 'git_dir_missing' });
});
