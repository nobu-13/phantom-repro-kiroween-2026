// The GUI-acceptance user-data switch must never point outside a prepared temporary directory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TEST_USER_DATA_MARKER, resolveTestUserData } from '../../src/main/test-user-data.ts';
import { cleanupTempDirs, tempDir } from '../support/bundles.ts';

afterEach(cleanupTempDirs);

const prepared = () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, TEST_USER_DATA_MARKER), '');
  return dir;
};

describe('resolveTestUserData', () => {
  it('accepts a prepared directory inside the OS temporary directory', () => {
    const dir = prepared();
    expect(resolveTestUserData(dir, os.tmpdir(), false)).toEqual({ ok: true, directory: fs.realpathSync(dir) });
  });
  it('is refused in packaged builds', () => {
    expect(resolveTestUserData(prepared(), os.tmpdir(), true)).toEqual({ ok: false, reason: 'packaged_build' });
  });
  it('refuses relative, empty, NUL and missing paths', () => {
    expect(resolveTestUserData('relative/dir', os.tmpdir(), false)).toMatchObject({ reason: 'not_absolute' });
    expect(resolveTestUserData('', os.tmpdir(), false)).toMatchObject({ reason: 'invalid_value' });
    expect(resolveTestUserData('/tmp/a\0b', os.tmpdir(), false)).toMatchObject({ reason: 'invalid_value' });
    expect(resolveTestUserData(path.join(tempDir(), 'nope'), os.tmpdir(), false)).toMatchObject({ reason: 'missing' });
  });
  it('refuses a directory without the marker (an arbitrary temp dir)', () => {
    expect(resolveTestUserData(tempDir(), os.tmpdir(), false)).toMatchObject({ reason: 'marker_missing' });
  });
  it('refuses symbolic links, files and directories outside the temporary directory', () => {
    const dir = prepared();
    const link = path.join(tempDir(), 'link');
    fs.symlinkSync(dir, link);
    expect(resolveTestUserData(link, os.tmpdir(), false)).toMatchObject({ reason: 'not_a_directory' });
    const file = path.join(dir, 'f');
    fs.writeFileSync(file, '');
    expect(resolveTestUserData(file, os.tmpdir(), false)).toMatchObject({ reason: 'not_a_directory' });
    // A "tmpdir" that does not contain the directory: the real user data location can never be chosen.
    expect(resolveTestUserData(dir, path.join(tempDir(), 'other'), false)).toMatchObject({ reason: 'unresolvable' });
    expect(resolveTestUserData(dir, tempDir(), false)).toMatchObject({ reason: 'outside_tmpdir' });
    expect(resolveTestUserData(os.homedir(), os.tmpdir(), false).ok).toBe(false);
  });
  it('refuses the temporary directory itself', () => {
    fs.writeFileSync(path.join(tempDir(), TEST_USER_DATA_MARKER), '');
    expect(resolveTestUserData(os.tmpdir(), os.tmpdir(), false)).toMatchObject({ ok: false });
  });
});
