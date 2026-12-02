#!/usr/bin/env node
// RC-01 (EC-ACC-28): structural check of the verified harness bundle (ustar) before it is copied into a trial VM.
// Every directory must be 0755 and every regular file 0644 (explicitly normalized by b2e_stage_bundle, never
// inherited from the host umask or cp -R); no symlink, hard link, device or other entry; relative names only; and
// every file the unprivileged target reads must be present. In the guest the tree is then root:root and a-w
// (directories 0555, files 0444): readable and traversable by the target, never writable.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIR_MODE = 0o755;
export const FILE_MODE = 0o644;
export const TARGET_REQUIRED = Object.freeze(['guest/fixtures/engagement-fixture.mjs', 'guest/fixtures/resource-workload.mjs', 'guest/fixtures/path-shadow.sh']);
export const CONTROLLER_REQUIRED = Object.freeze(['guest/entry-guest.sh', 'b1/probe-guest.sh', 'lib/engagement.mjs', 'lib/capture.mjs', 'lib/diagnostics.mjs', 'lib/workload-result.mjs']);

const field = (h, off, len) => h.subarray(off, off + len).toString('latin1').replace(/\0.*$/s, '');
const octal = (s) => (/^[0-7]+$/.test(s.trim()) ? parseInt(s.trim(), 8) : NaN);

// [{ name, type: 'file' | 'dir' | 'other', mode }] or throws on a malformed archive.
export function listUstar(buf) {
  const out = [];
  for (let off = 0; off + 512 <= buf.length;) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    if (field(h, 257, 6) !== 'ustar') throw new Error('not_ustar');
    const name = [field(h, 345, 155), field(h, 0, 100)].filter(Boolean).join('/');
    const mode = octal(field(h, 100, 8)), size = octal(field(h, 124, 12)), tf = field(h, 156, 1) || '0';
    if (!Number.isFinite(mode) || !Number.isFinite(size)) throw new Error('header_malformed');
    out.push({ name: name.replace(/\/$/, ''), type: tf === '0' ? 'file' : tf === '5' ? 'dir' : 'other', mode: mode & 0o7777 });
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

export function bundleViolations(entries) {
  const v = [];
  for (const e of entries) {
    if (e.name === '' || e.name.startsWith('/') || e.name.split('/').includes('..')) v.push(`unsafe_name`);
    else if (e.type === 'other') v.push(`not_file_or_dir:${e.name}`);
    else if (e.type === 'dir' && e.mode !== DIR_MODE) v.push(`dir_mode:${e.name}`);
    else if (e.type === 'file' && e.mode !== FILE_MODE) v.push(`file_mode:${e.name}`);
  }
  const files = new Set(entries.filter((e) => e.type === 'file').map((e) => e.name));
  for (const f of [...TARGET_REQUIRED, ...CONTROLLER_REQUIRED]) if (!files.has(f)) v.push(`missing:${f}`);
  return v;
}

// Main-module detection through realpath.   <bundle.tar> -> B2E_BUNDLE_MODES_OK | B2E_BUNDLE_MODES_FAILED:<n>
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  let v;
  try { v = bundleViolations(listUstar(fs.readFileSync(process.argv[2]))); } catch { v = ['unreadable']; }
  console.log(v.length === 0 ? 'B2E_BUNDLE_MODES_OK' : `B2E_BUNDLE_MODES_FAILED:${v.length}`);
  process.exit(v.length === 0 ? 0 : 1);
}
