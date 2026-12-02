// B2-P1c: read-only host checks of the Lima preflight, on synthetic files in a fresh real OS tmpdir. The file named
// "limactl" here is an empty synthetic file; it is never executed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { READ_ONLY_HOST_CHECKS as C } from '../src/index.ts';

function dir(t: TestContext, mode = 0o700): string {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-host-')));
  fs.chmodSync(d, mode);
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('B2-P1c limactl binary checks: regular, not a link, owner, not writable by others, executable', (t) => {
  const d = dir(t);
  const bin = path.join(d, 'limactl');
  fs.writeFileSync(bin, '');
  fs.chmodSync(bin, 0o755);
  assert.deepEqual(C.limactl(bin), []);
  fs.chmodSync(bin, 0o775);
  assert.ok(C.limactl(bin).includes('limactl_writable_by_others'));
  fs.chmodSync(bin, 0o644);
  assert.ok(C.limactl(bin).includes('limactl_not_executable'));
  const link = path.join(dir(t), 'limactl');
  fs.symlinkSync(bin, link);
  assert.deepEqual(C.limactl(link), ['limactl_not_regular_file']);
  assert.deepEqual(C.limactl(path.join(d, 'missing', 'limactl')), ['limactl_missing']);
  assert.deepEqual(C.limactl(path.join(d, 'lima')), ['limactl_path_unsafe']);
  assert.deepEqual(C.limactl('limactl'), ['limactl_path_unsafe']);
});

test('B2-P1c LIMA_HOME / config dir checks: owner-only real directory outside the repository, no link on the path', (t) => {
  const repo = dir(t);
  const home = dir(t);
  assert.deepEqual(C.limaHome(home, repo), []);
  assert.deepEqual(C.configDir(home, repo), []);
  fs.chmodSync(home, 0o750);
  assert.ok(C.limaHome(home, repo).includes('lima_home_not_owner_only'));
  fs.chmodSync(home, 0o700);
  const inside = path.join(repo, 'lima');
  fs.mkdirSync(inside, { mode: 0o700 });
  assert.ok(C.limaHome(inside, repo).includes('lima_home_overlaps_repository'));
  assert.ok(C.limaHome(repo, inside).includes('lima_home_overlaps_repository'));
  const link = path.join(dir(t), 'home-link');
  fs.symlinkSync(home, link);
  assert.deepEqual(C.limaHome(link, repo), ['lima_home_not_plain_directory']);
  assert.deepEqual(C.limaHome(path.join(home, 'missing'), repo), ['lima_home_missing']);
  assert.deepEqual(C.limaHome('/tmp/x;y', repo), ['lima_home_path_unsafe']);
  // A missing home is never evidence that a VM is gone.
  assert.equal(C.limaHomePresent(home), true);
  assert.equal(C.limaHomePresent(path.join(home, 'missing')), false);
  assert.equal(C.limaHomePresent(link), false);
});

test('B2-P1c image checks: regular file, not a link, not writable by others', (t) => {
  const d = dir(t);
  const img = path.join(d, 'ubuntu.img');
  fs.writeFileSync(img, 'synthetic');
  fs.chmodSync(img, 0o644);
  assert.deepEqual(C.image(img), []);
  fs.chmodSync(img, 0o666);
  assert.ok(C.image(img).includes('image_writable_by_others'));
  const link = path.join(d, 'link.img');
  fs.symlinkSync(img, link);
  assert.deepEqual(C.image(link), ['image_not_regular_file']);
});
