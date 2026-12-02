// Isolated user data for human-run GUI acceptance (unpackaged builds only).
//   electron . --phantom-studio-test-user-data=<dir>
// The directory must already exist inside the OS temporary directory, must not be a symbolic link and must
// contain the marker file written by test/e2e/prepare-workspace.ts. Anything else is refused and the app exits,
// so a GUI test can never fall back to the real ~/Library/Application Support/Phantom Studio or to another
// directory. Packaged builds refuse the switch.
import fs from 'node:fs';
import path from 'node:path';

export const TEST_USER_DATA_SWITCH = 'phantom-studio-test-user-data';
export const TEST_USER_DATA_MARKER = '.phantom-studio-e2e-user-data';

export type TestUserDataResult = { readonly ok: true; readonly directory: string } | { readonly ok: false; readonly reason: string };

export function resolveTestUserData(raw: string, tmpdir: string, packaged: boolean): TestUserDataResult {
  if (packaged) return { ok: false, reason: 'packaged_build' };
  if (raw.length === 0 || raw.length > 1024 || raw.includes('\0')) return { ok: false, reason: 'invalid_value' };
  if (!path.isAbsolute(raw)) return { ok: false, reason: 'not_absolute' };
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(raw);
  } catch {
    return { ok: false, reason: 'missing' };
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return { ok: false, reason: 'not_a_directory' };
  let real: string;
  let tmp: string;
  try {
    real = fs.realpathSync(raw);
    tmp = fs.realpathSync(tmpdir);
  } catch {
    return { ok: false, reason: 'unresolvable' };
  }
  if (!real.startsWith(`${tmp}${path.sep}`)) return { ok: false, reason: 'outside_tmpdir' };
  try {
    const marker = fs.lstatSync(path.join(real, TEST_USER_DATA_MARKER));
    if (!marker.isFile()) return { ok: false, reason: 'marker_missing' };
  } catch {
    return { ok: false, reason: 'marker_missing' };
  }
  return { ok: true, directory: real };
}
