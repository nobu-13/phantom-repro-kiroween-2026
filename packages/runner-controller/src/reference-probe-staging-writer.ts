// HD-0031 WP-C C6 (REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY): the host staging writer of one Reference Probe
// trial. The guest path (reference-probe-guest.ts) receives it as its injected ReferenceProbeStagingWriter.
//   root      its own private root, never the run registry's (the registry audit refuses unexpected entries in run
//             directories): owner-only (0700), owned by this user, a real directory with no symbolic link on its path.
//             PRODUCTION_STAGING_WRITE_AUTHORIZED is false: only a test root (<os tmpdir>/phantom-rc-staging-root-...) can
//             be opened in this scope.
//   layout    <root>/<runId>/<stagingTrialId>/{files/fNNN, scenario.json, agent-request.json, bootstrap/<closed set>}.
//             <root>/<runId> is the TransferContext stagingRoot (copy-in copies <stagingRoot>/<stagingTrialId>). A run
//             directory that already exists is a residue of an earlier run and refuses the open (never reused).
//   write     exactly the closed relative names; exclusive create (O_EXCL | O_NOFOLLOW), mode 0600, directories 0700,
//             per-file and total size limits, fsync, read-back of size; anything else is refused and nothing is
//             overwritten.
//   cleanup   removes exactly the run directory (lstat-checked, no link followed) and confirms it is gone; a failure
//             or an unconfirmed removal is reported, and the residue then refuses the next run (auditReferenceProbeStaging).
//   origin    HD-0032 C6: the root is bound to the origin of the run, never decided by its name alone. open takes the
//             issued Reference Probe permit (origin, run id and staging trial id come from it). A TEST permit opens only a
//             test root; a PRODUCTION permit needs PRODUCTION_STAGING_WRITE_AUTHORIZED (false) and never opens a root with
//             the test name. The audit takes the origin of the issued orchestrator capabilities the same way.
//   seal      HD-0032 C6: stops every further write without removing anything (unconfirmed ownership, hard deadline).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { referenceProbePermitFacts, type ReferenceProbePermitOrigin } from './reference-probe-permit.ts';

export const PRODUCTION_STAGING_WRITE_AUTHORIZED = false as const;
export const STAGING_ROOT_TEST_DIR_PREFIX = 'phantom-rc-staging-root-' as const;
export const MAX_STAGED_FILE_BYTES = 128 * 1024 * 1024;
export const MAX_STAGED_TOTAL_BYTES = 256 * 1024 * 1024;
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const TRIAL_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const BOOTSTRAP = new Set(['agent', 'join-cgroup.sh', 'main.ts', 'protocol.ts', 'provision-runtime.sh', 'unit-init.sh', 'node-v26.13.0-linux-arm64.tar.gz']);
const OPEN_NEW = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW;

export class ReferenceProbeStagingRefused extends Error {
  readonly rule: string;
  constructor(rule: string) {
    super(rule);
    this.rule = rule;
  }
}

const uid = () => (typeof os.userInfo === 'function' ? os.userInfo().uid : -1);

// Every component below the root and the root itself: a real directory, no link, owned by this user, not writable by
// group or others.
function checkDir(p: string): void {
  let st: fs.Stats;
  try { st = fs.lstatSync(p); } catch { throw new ReferenceProbeStagingRefused('staging_path_missing'); }
  if (st.isSymbolicLink()) throw new ReferenceProbeStagingRefused('staging_path_has_link');
  if (!st.isDirectory()) throw new ReferenceProbeStagingRefused('staging_path_not_directory');
  if (st.uid !== uid()) throw new ReferenceProbeStagingRefused('staging_path_foreign_owner');
  if ((st.mode & 0o077) !== 0) throw new ReferenceProbeStagingRefused('staging_path_not_owner_only');
}

// The test-name shape of a root (a fresh directory directly under the OS tmpdir with the test prefix). Pure path test.
function hasTestRootName(root: string): boolean {
  if (typeof root !== 'string' || !path.isAbsolute(root) || root !== path.normalize(root)) return false;
  let tmp: string;
  try { tmp = fs.realpathSync(os.tmpdir()); } catch { return false; }
  return path.dirname(root) === tmp && path.basename(root).startsWith(STAGING_ROOT_TEST_DIR_PREFIX);
}

// The origin decides, never the name alone: TEST only for a test root; PRODUCTION only while the production write is
// authorized (false here) and never for a test root.
function originRule(root: string, origin: unknown): string | undefined {
  if (origin === 'TEST') return hasTestRootName(root) ? undefined : 'test_origin_requires_test_root';
  if (origin === 'PRODUCTION') {
    if (!PRODUCTION_STAGING_WRITE_AUTHORIZED) return 'production_staging_write_not_authorized';
    return hasTestRootName(root) ? 'test_root_in_production' : undefined;
  }
  return 'staging_origin_invalid';
}

function checkRoot(root: string, origin: unknown): string {
  if (typeof root !== 'string' || !path.isAbsolute(root) || root !== path.normalize(root)) throw new ReferenceProbeStagingRefused('staging_root_invalid');
  const rule = originRule(root, origin);
  if (rule !== undefined) throw new ReferenceProbeStagingRefused(rule);
  let real: string;
  try { real = fs.realpathSync(root); } catch { throw new ReferenceProbeStagingRefused('staging_path_missing'); }
  if (real !== root) throw new ReferenceProbeStagingRefused('staging_path_has_link');
  checkDir(root);
  return root;
}

// The relative names of one trial (exactly the guest's staging layout).
export function isStagedName(trialId: string, rel: unknown): rel is string {
  if (typeof rel !== 'string') return false;
  const parts = rel.split('/');
  if (parts[0] !== trialId) return false;
  if (parts.length === 2) return parts[1] === 'scenario.json' || parts[1] === 'agent-request.json';
  if (parts.length !== 3) return false;
  if (parts[1] === 'files') return /^f\d{3}$/.test(parts[2]!);
  return parts[1] === 'bootstrap' && BOOTSTRAP.has(parts[2]!);
}

// Residues of earlier runs under a staging root (run directories). Empty = no residue.
export function auditReferenceProbeStaging(root: string, origin: ReferenceProbePermitOrigin): readonly string[] {
  const r = checkRoot(root, origin);
  return Object.freeze(fs.readdirSync(r).sort());
}

export class ReferenceProbeStagingWriter {
  readonly #runDir: string;
  readonly #trialId: string;
  #total = 0;
  #closed = false;
  readonly written: string[] = [];

  private constructor(runDir: string, trialId: string) {
    this.#runDir = runDir;
    this.#trialId = trialId;
  }

  // Opens a fresh run directory under the root for the run of an issued permit; a residue refuses.
  static open(root: string, permit: unknown): ReferenceProbeStagingWriter {
    const facts = referenceProbePermitFacts(permit);
    if (facts === undefined || facts.state !== 'ISSUED') throw new ReferenceProbeStagingRefused('staging_permit_required');
    const r = checkRoot(root, facts.origin);
    const runId = facts.runId;
    const stagingTrialId = facts.executionIdentity.stagingTrialId;
    if (typeof runId !== 'string' || !RUN_ID.test(runId) || typeof stagingTrialId !== 'string' || !TRIAL_ID.test(stagingTrialId) || !stagingTrialId.startsWith(`${runId}-`))
      throw new ReferenceProbeStagingRefused('staging_identity_invalid');
    const runDir = path.join(r, runId);
    try { fs.mkdirSync(runDir, { mode: 0o700 }); } catch { throw new ReferenceProbeStagingRefused('staging_residue_present'); }
    fs.chmodSync(runDir, 0o700);
    checkDir(runDir);
    return new ReferenceProbeStagingWriter(runDir, stagingTrialId);
  }

  // The TransferContext stagingRoot of this run.
  get stagingRoot(): string {
    return this.#runDir;
  }

  write(rel: string, bytes: Uint8Array): 'WRITTEN' | 'REFUSED' {
    try {
      if (this.#closed) return 'REFUSED';
      if (!isStagedName(this.#trialId, rel) || !(bytes instanceof Uint8Array) || bytes.length > MAX_STAGED_FILE_BYTES || this.#total + bytes.length > MAX_STAGED_TOTAL_BYTES) return 'REFUSED';
      const parts = rel.split('/');
      let dir = this.#runDir;
      for (const seg of parts.slice(0, -1)) {
        dir = path.join(dir, seg);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
        checkDir(dir);
      }
      const file = path.join(this.#runDir, ...parts);
      const fd = fs.openSync(file, OPEN_NEW, 0o600);
      try {
        let off = 0;
        while (off < bytes.length) off += fs.writeSync(fd, bytes, off, bytes.length - off);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.size !== bytes.length || (st.mode & 0o777) !== 0o600) return 'REFUSED';
      this.#total += bytes.length;
      this.written.push(rel);
      return 'WRITTEN';
    } catch {
      return 'REFUSED';
    }
  }

  // Stops every further write; removes nothing. Idempotent.
  seal(): void {
    this.#closed = true;
  }

  // Removes the run directory (no link followed) and confirms that it is gone.
  cleanup(): 'REMOVED' | 'UNCONFIRMED' {
    this.#closed = true;
    try {
      const st = fs.lstatSync(this.#runDir);
      if (st.isSymbolicLink() || !st.isDirectory()) return 'UNCONFIRMED';
      fs.rmSync(this.#runDir, { recursive: true, force: false });
    } catch {
      return fs.existsSync(this.#runDir) ? 'UNCONFIRMED' : 'REMOVED';
    }
    return fs.existsSync(this.#runDir) ? 'UNCONFIRMED' : 'REMOVED';
  }
}
