// Stage 2B WP6-4A A2 (HD-0007): the Phase B comparison of a Phase A host binding with the run's backend and the files.
// Read only and pure apart from the read-only file checks of lima-host-checks.ts (lstat, a read-only open for the
// digests). It decides nothing by itself: runtime-validation-entry.ts (checkPhaseBHostBinding) applies the result to
// the lease (CLEANUP_ONLY before a VM exists, RECOVERY_REQUIRED at the deletion). Not imported by the readiness module
// (Phase A stays backend-free) and not reachable from the package entry.
//
// What it compares, by stage (S4 before the first Lima command, S7 right before VM creation, S10 before deletion):
//   - the backend's provenance strings: Lima CLI path, Lima home, image path, configuration directory, and its bound
//     configuration digest, with the binding's; for a VERIFIER binding also the read-only host checks;
//   - S7: that the given config writer is the writer this backend uses;
//   - the files: identity (S4, S7, S10 for the CLI and the Lima home; S4, S7 for the image), content digest (S4 for the
//     CLI; S4 and S7 for the image), and the ancestor directories (S4).
// Limits (not claimed as solved): equal identities and digests at a check do not prevent a replacement between the check
// and the later use by path (TOCTOU), in particular by the same user; Lima's own image digest check at creation is
// Lima behaviour, not proven here.
import { limaBackendProvenance, limaBackendUsesConfigWriter } from './lima-backend.ts';
import { ancestorDirectoryRules, hostFileIdentity, sha256OfRegularFile, type HostFileIdentity } from './lima-host-checks.ts';

export type PhaseBStage = 'S4' | 'S7' | 'S10';
export interface PhaseBExpected {
  readonly origin: 'VERIFIER' | 'TEST';
  readonly limaCliPath: string;
  readonly limaCliIdentity: HostFileIdentity;
  readonly limaCliSha256: string;
  readonly limaHome: string;
  readonly limaHomeIdentity: HostFileIdentity;
  readonly imagePath: string;
  readonly imageIdentity: HostFileIdentity;
  readonly imageSha256: string;
  readonly configDir: string;
  readonly vmConfigDigest: string;
}

const same = (a: HostFileIdentity | undefined, b: HostFileIdentity): boolean =>
  a !== undefined && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.mode === b.mode && a.uid === b.uid;

export function phaseBHostBindingRules(expected: PhaseBExpected, backend: unknown, stage: PhaseBStage, configWriter?: unknown): readonly string[] {
  if (stage !== 'S4' && stage !== 'S7' && stage !== 'S10') return Object.freeze(['phase_b_stage_unknown']);
  const p = limaBackendProvenance(backend);
  if (p === undefined) return Object.freeze(['backend_not_lima']);
  const rules: string[] = [];
  if (expected.origin === 'VERIFIER' && !p.readOnlyHostChecks) rules.push('backend_host_checks_not_read_only');
  if (p.limactlPath !== expected.limaCliPath) rules.push('backend_lima_cli_path_mismatch');
  if (p.limaHome !== expected.limaHome) rules.push('backend_lima_home_mismatch');
  if (p.imagePath !== expected.imagePath) rules.push('backend_image_path_mismatch');
  if (p.configDir !== expected.configDir) rules.push('backend_config_dir_mismatch');
  if (p.configBinding?.digest !== expected.vmConfigDigest) rules.push('backend_config_not_bound_to_host_binding');
  if (stage === 'S7' && !limaBackendUsesConfigWriter(backend, configWriter)) rules.push('config_writer_not_backend_writer');
  if (!same(hostFileIdentity(expected.limaCliPath), expected.limaCliIdentity)) rules.push('lima_cli_identity_changed');
  if (!same(hostFileIdentity(expected.limaHome), expected.limaHomeIdentity)) rules.push('lima_home_identity_changed');
  if (stage === 'S4' || stage === 'S7') {
    if (!same(hostFileIdentity(expected.imagePath), expected.imageIdentity)) rules.push('image_identity_changed');
    if (sha256OfRegularFile(expected.imagePath) !== expected.imageSha256) rules.push('image_digest_changed');
  }
  if (stage === 'S4') {
    if (sha256OfRegularFile(expected.limaCliPath) !== expected.limaCliSha256) rules.push('lima_cli_digest_changed');
    for (const f of [expected.limaCliPath, expected.imagePath, expected.limaHome]) for (const r of ancestorDirectoryRules(f)) rules.push(r);
  }
  return Object.freeze([...new Set(rules)]);
}
