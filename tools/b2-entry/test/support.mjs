// Shared helpers of the B2 Entry Closure PREP tests. No network, no Lima, no VM.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const B2E = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.resolve(B2E, '../..');
// B2-P1a Authorization Migration (HD_B2P_14A, 2026-11-05): the exact B2 Entry Closure authorization, frozen byte-for-byte
// from prep-policy.json at 7c6cfe3. The B2 Entry harness tests run against this copy; the live policy is now B2-P1a.
export const FROZEN_B2_ENTRY_POLICY = path.join(B2E, 'test/fixtures/b2-entry-closure-prep-policy.json');
export const FROZEN_B2_ENTRY_POLICY_SHA256 = '37a71dc2973e77503fa9be933ccd5f74ba820031799dabe334950e2600715089';
export const isDarwinArm = process.platform === 'darwin' && process.arch === 'arm64';
export const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
export function tmp(t, prefix = 'b2e-') { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
export const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 60000, ...opts, env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1', ...(opts.env ?? {}) } });

// A synthetic artifact tree like the guest's (pkg/lib/index.js + pkg/run.sh) and its manifest.
export function artifact(t) {
  const root = tmp(t, 'b2e-art-');
  fs.mkdirSync(path.join(root, 'pkg/lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'pkg/lib/index.js'), 'module.exports = "b1-synthetic";\n');
  fs.writeFileSync(path.join(root, 'pkg/run.sh'), '#!/bin/sh\necho B1_EXEC_OK\n', { mode: 0o755 });
  return root;
}
// A controller-owned observer file (owner = this process, mode 0600).
export function observerFile(t, text) {
  const d = tmp(t, 'b2e-obs-'); const f = path.join(d, 'observer.out');
  fs.writeFileSync(f, text, { mode: 0o600 }); fs.chmodSync(f, 0o600);
  return f;
}
export const uid = () => process.getuid();

// Realistic strace -f -q -y output fragments (EC-ACC-48: -q keeps the process exit records).
export const ART = '/run/b1u/artifact/pkg/lib/index.js';
export const strace = {
  positive: [
    '100 execve("/opt/b2e/node/bin/node", ["node", "/opt/b2e/harness/guest/fixtures/e"...], 0xffffd8a8 /* 6 vars */) = 0',
    '100 openat(AT_FDCWD</run/b1u/work>, "/etc/ld.so.cache", O_RDONLY|O_CLOEXEC) = 3</etc/ld.so.cache>',
    '101 execve("/opt/b2e/node/bin/node", ["/opt/b2e/node/bin/node", "-e", "process.stdout.write(String(requ"...], 0xffffd8a8 /* 6 vars */) = 0',
    `101 openat(AT_FDCWD</run/b1u/work>, "${ART}", O_RDONLY|O_CLOEXEC <unfinished ...>`,
    '100 openat(AT_FDCWD</run/b1u/work>, "/proc/self/maps", O_RDONLY) = 4</proc/100/maps>',
    `101 <... openat resumed>) = 5<${ART}>`,
    '101 +++ exited with 0 +++',
    '100 +++ exited with 0 +++',
  ].join('\n') + '\n',
  noAccess: [
    '100 execve("/opt/b2e/node/bin/node", ["node", "x"], 0xffffd8a8 /* 6 vars */) = 0',
    '100 openat(AT_FDCWD</run/b1u/work>, "/etc/ld.so.cache", O_RDONLY|O_CLOEXEC) = 3</etc/ld.so.cache>',
    '100 +++ exited with 0 +++',
  ].join('\n') + '\n',
  mock: [
    '100 execve("/opt/b2e/node/bin/node", ["node", "x"], 0xffffd8a8 /* 6 vars */) = 0',
    '100 openat(AT_FDCWD</run/b1u/work>, "/run/b1u/work/node_modules/pkg/lib/index.js", O_RDONLY|O_CLOEXEC) = 3</run/b1u/work/node_modules/pkg/lib/index.js>',
    '100 +++ exited with 0 +++',
  ].join('\n') + '\n',
  failedOpen: [
    `100 openat(AT_FDCWD</run/b1u/work>, "${ART}", O_RDONLY) = -1 EACCES (Permission denied)`,
    '100 +++ exited with 0 +++',
  ].join('\n') + '\n',
};
// target_execution=COMPLETED: the controller confirmed the target itself ran normally (EC-ACC-29); tests of a failed
// target override it.
export const STATUS_OK = { available: 'YES', observer_started: 'YES', observer_exit_clean: 'YES', artifact_unchanged: 'YES', target_execution: 'COMPLETED' };
