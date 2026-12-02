// Offline read of an already-acquired Node.js runtime asset (B2-P1d, `node_runtime_asset_offline_verification`).
// Read only: no download, no extraction to disk, no execution, nothing on disk is changed. Symlinks, non-regular files and files over
// the size limits are refused.
import fs from 'node:fs';
import path from 'node:path';
import { MAX_ARCHIVE_BYTES, MAX_SHASUMS_BYTES } from './runtime-pin.ts';

export type AssetRead =
  | { readonly ok: true; readonly archiveBytes: Uint8Array; readonly shasumsText: string }
  | { readonly ok: false; readonly rule: string };

function readRegular(file: string, limit: number): Buffer | string {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return 'path_not_absolute';
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch {
    return 'file_missing';
  }
  if (stat.isSymbolicLink()) return 'file_is_symlink';
  if (!stat.isFile()) return 'file_not_regular';
  if (stat.size > limit) return 'file_too_large';
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const bytes = fs.readFileSync(fd);
    return bytes.length > limit ? 'file_too_large' : bytes;
  } finally {
    fs.closeSync(fd);
  }
}

export function readNodeRuntimeAsset(paths: { readonly archivePath: string; readonly shasumsPath: string }): AssetRead {
  const archive = readRegular(paths.archivePath, MAX_ARCHIVE_BYTES);
  if (typeof archive === 'string') return { ok: false, rule: `archive_${archive}` };
  const shasums = readRegular(paths.shasumsPath, MAX_SHASUMS_BYTES);
  if (typeof shasums === 'string') return { ok: false, rule: `shasums_${shasums}` };
  const text = new TextDecoder('utf-8', { fatal: true });
  let shasumsText: string;
  try {
    shasumsText = text.decode(shasums);
  } catch {
    return { ok: false, rule: 'shasums_not_utf8' };
  }
  return { ok: true, archiveBytes: new Uint8Array(archive), shasumsText };
}
