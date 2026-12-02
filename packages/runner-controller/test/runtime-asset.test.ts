// B2-P1d: offline read of an acquired runtime asset, with synthetic files in a fresh OS tmpdir. The real
// archive (kept outside the repository's tracked tree) is not read by any test: real-archive verification is NOT_RUN.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { readNodeRuntimeAsset, verifyNodeRuntimeAsset } from '../src/index.ts';
import { syntheticRuntimeProfile } from './support/fixtures.ts';
import { syntheticRuntimeAsset } from './support/p1bd-fixtures.ts';

function tempdir(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-asset-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('B2-P1d reading a synthetic acquired asset and verifying it offline', (t) => {
  const dir = tempdir(t);
  const { archive, pin, shasums } = syntheticRuntimeAsset();
  const archivePath = path.join(dir, 'node-v26.13.0-linux-arm64.tar.gz');
  const shasumsPath = path.join(dir, 'SHASUMS256.txt');
  fs.writeFileSync(archivePath, archive);
  fs.writeFileSync(shasumsPath, shasums);
  const before = fs.statSync(archivePath).mtimeMs;
  const read = readNodeRuntimeAsset({ archivePath, shasumsPath });
  assert.ok(read.ok);
  if (!read.ok) return;
  const v = verifyNodeRuntimeAsset({ pin, shasumsText: read.shasumsText, archiveBytes: read.archiveBytes, runtimeProfile: syntheticRuntimeProfile() });
  assert.equal(v.status, 'VERIFIED_OFFLINE');
  // Read only: the files are unchanged and nothing else appeared.
  assert.equal(fs.statSync(archivePath).mtimeMs, before);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['SHASUMS256.txt', 'node-v26.13.0-linux-arm64.tar.gz']);
});

test('B2-P1d missing, symbolic-link, non-regular, relative and non-UTF-8 inputs are refused', (t) => {
  const dir = tempdir(t);
  const { archive, shasums } = syntheticRuntimeAsset();
  const archivePath = path.join(dir, 'a.tar.gz');
  const shasumsPath = path.join(dir, 'SHASUMS256.txt');
  fs.writeFileSync(archivePath, archive);
  fs.writeFileSync(shasumsPath, shasums);
  const rule = (p: { archivePath: string; shasumsPath: string }) => {
    const r = readNodeRuntimeAsset(p);
    return r.ok ? 'OK' : r.rule;
  };
  assert.equal(rule({ archivePath: path.join(dir, 'missing'), shasumsPath }), 'archive_file_missing');
  assert.equal(rule({ archivePath, shasumsPath: path.join(dir, 'missing') }), 'shasums_file_missing');
  const link = path.join(dir, 'link.tar.gz');
  fs.symlinkSync(archivePath, link);
  assert.equal(rule({ archivePath: link, shasumsPath }), 'archive_file_is_symlink');
  assert.equal(rule({ archivePath: dir, shasumsPath }), 'archive_file_not_regular');
  assert.equal(rule({ archivePath: 'a.tar.gz', shasumsPath }), 'archive_path_not_absolute');
  const latin = path.join(dir, 'latin1.txt');
  fs.writeFileSync(latin, Buffer.from([0xff, 0xfe, 0x41]));
  assert.equal(rule({ archivePath, shasumsPath: latin }), 'shasums_not_utf8');
  assert.equal(rule({ archivePath, shasumsPath }), 'OK');
});
