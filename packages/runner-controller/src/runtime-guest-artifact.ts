// Stage 2B preparation (WP3, H-08): the exact Node.js runtime artifact the guest uses, as closed data, and the
// readiness of the human-acquired archive. Nothing is downloaded, read from the network or installed here.
//   artifact   the approved pin (runtime-pin.ts): version, platform, architecture, archive name and format, SHA-256,
//              provenance, the guest install root and binary, and the extraction checks of
//              guest-agent/provision-runtime.sh (which repeats the SHA-256 and the identity checks inside the guest).
//   readiness  the archive is a Human prerequisite. Only a verification by verifyNodeRuntimeAsset (runtime-pin.ts) of
//              the bytes the human supplied makes it MET; a missing archive is UNMET_HUMAN_PREREQUISITE, never a pass.
//   compatibility  the host's own runtime is never a substitute: the guest binary must be the linux-arm64 ELF of the pin,
//              and whether it runs on the approved image (its C library) is only known after it ran (NOT_PROVEN).
import { BOOTSTRAP_RUNTIME_ARCHIVE } from './candidate-lima-transfer.ts';
import { GUEST_NODE_BINARY } from './candidate-invocation.ts';
import { LIMA_VERSION_LINE } from './lima-command.ts';
import { NODE_RUNTIME_PIN, isRuntimeVerifiedOffline, type RuntimeVerification } from './runtime-pin.ts';

export const GUEST_RUNTIME_ARTIFACT_FORMAT = 'phantom-repro/guest-runtime-artifact/v1' as const;
export const GUEST_RUNTIME_INSTALL_ROOT = '/opt/phantom/node' as const;

export const GUEST_RUNTIME_ARTIFACT = Object.freeze({
  format: GUEST_RUNTIME_ARTIFACT_FORMAT,
  version: NODE_RUNTIME_PIN.version,
  platform: NODE_RUNTIME_PIN.platform,
  arch: NODE_RUNTIME_PIN.arch,
  elfMachine: NODE_RUNTIME_PIN.elfMachine,
  archive: NODE_RUNTIME_PIN.archive,
  archiveFormat: 'tar+gzip' as const,
  archiveRoot: NODE_RUNTIME_PIN.archiveRoot,
  binaryMember: NODE_RUNTIME_PIN.binaryMember,
  sha256: NODE_RUNTIME_PIN.sha256,
  provenance: Object.freeze({
    url: NODE_RUNTIME_PIN.url,
    shasumsUrl: NODE_RUNTIME_PIN.shasumsUrl,
    shasumsReadBy: String(NODE_RUNTIME_PIN.source.readBy),
    shasumsReadDate: String(NODE_RUNTIME_PIN.source.date),
    humanIndependentVerification: NODE_RUNTIME_PIN.source.humanIndependentVerification === true,
    pgpSignatureVerification: 'NOT_PERFORMED' as const,
    archiveAcquisition: 'HUMAN_PREREQUISITE' as const,
  }),
  guestInstallRoot: GUEST_RUNTIME_INSTALL_ROOT,
  guestBinary: `${GUEST_RUNTIME_INSTALL_ROOT}/bin/node`,
  guestIdentity: Object.freeze({ processVersion: `v${NODE_RUNTIME_PIN.version}`, platform: 'linux', arch: 'arm64' }),
  extractionChecks: Object.freeze([
    'target_absent_before_install', 'archive_regular_file_not_link', 'archive_sha256_equals_pin', 'members_under_archive_root',
    'no_absolute_or_parent_member', 'member_types_file_directory_or_link_only', 'extract_without_archive_owners',
    'binary_regular_file', 'links_stay_inside_root', 'runtime_identity_equals_pin', 'installed_root_owned_read_only',
  ] as const),
  guestCompatibility: 'NOT_PROVEN_UNTIL_RUN' as const,
});

// The artifact must agree with every other place that names it; a disagreement is a refusal, not a correction.
export function checkGuestRuntimeArtifact(a: typeof GUEST_RUNTIME_ARTIFACT = GUEST_RUNTIME_ARTIFACT): readonly string[] {
  const rules: string[] = [];
  if (a.guestBinary !== GUEST_NODE_BINARY) rules.push('guest_binary_differs_from_invocation');
  if (a.archive !== BOOTSTRAP_RUNTIME_ARCHIVE) rules.push('bootstrap_archive_name_differs');
  if (a.archive !== `node-v${a.version}-${a.platform}-${a.arch}.tar.gz` || a.archiveRoot !== `node-v${a.version}-${a.platform}-${a.arch}`) rules.push('archive_name_not_derived_from_identity');
  if (a.binaryMember !== `${a.archiveRoot}/bin/node`) rules.push('binary_member_unexpected');
  if (a.platform !== 'linux' || a.arch !== 'arm64' || a.elfMachine !== 'AARCH64') rules.push('guest_platform_not_linux_arm64');
  if (!/^[0-9a-f]{64}$/.test(a.sha256) || a.sha256 !== NODE_RUNTIME_PIN.sha256) rules.push('archive_sha256_not_pin');
  if (a.guestIdentity.processVersion !== `v${a.version}`) rules.push('guest_identity_version_mismatch');
  return Object.freeze(rules);
}

export type RuntimeArchiveReadiness =
  | { readonly status: 'MET'; readonly sha256: string }
  | { readonly status: 'UNMET_HUMAN_PREREQUISITE'; readonly rule: 'runtime_archive_not_supplied' }
  | { readonly status: 'REJECTED'; readonly rules: readonly string[] };

// `verification` is the result of verifyNodeRuntimeAsset over the bytes the human supplied (with the official
// SHASUMS256.txt text the human supplied), or undefined when no archive was supplied. Kiro never supplies, fetches or
// invents either. MET needs a verification issued by verifyNodeRuntimeAsset for exactly the approved pin and profile.
export function runtimeArchiveReadiness(verification: RuntimeVerification | undefined, runtimeProfile: unknown): RuntimeArchiveReadiness {
  if (verification === undefined) return Object.freeze({ status: 'UNMET_HUMAN_PREREQUISITE' as const, rule: 'runtime_archive_not_supplied' as const });
  if (verification.status !== 'VERIFIED_OFFLINE') return Object.freeze({ status: 'REJECTED' as const, rules: Object.freeze([...verification.rules]) });
  if (verification.pinTrust !== 'APPROVED_PIN' || verification.version !== GUEST_RUNTIME_ARTIFACT.version || !isRuntimeVerifiedOffline(verification, runtimeProfile))
    return Object.freeze({ status: 'REJECTED' as const, rules: Object.freeze(['verification_not_for_approved_pin']) });
  return Object.freeze({ status: 'MET' as const, sha256: GUEST_RUNTIME_ARTIFACT.sha256 });
}

// The guest image and the Lima CLI, exactly as the human recorded them (tools/b1/config/pins.json, decidedBy human,
// 2026-11-03; used by the accepted B1 and B2 Entry runs). Not re-derived here, not downloaded. Both files are Human
// prerequisites: only the human's SHA-256 check of the actual files makes them present (stage2b-final-gate-closure.md).
export const GUEST_IMAGE_ARTIFACT = Object.freeze({
  file: 'ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img',
  os: 'Ubuntu 26.04 LTS',
  arch: 'aarch64',
  snapshot: '2026-09-27',
  sha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7',
  provenance: 'tools/b1/config/pins.json (decidedBy human, 2026-11-03)',
  acquisition: 'HUMAN_PREREQUISITE' as const,
});
export const LIMA_ARTIFACT = Object.freeze({
  version: '2.2.1',
  archive: 'lima-2.2.1-Darwin-arm64.tar.gz',
  url: 'https://github.com/lima-vm/lima/releases/download/v2.2.1/lima-2.2.1-Darwin-arm64.tar.gz',
  sha256: '9e9eacce88f37e185c346bad73aa6136f738d8cdf8c3bb23cd42b071824bc66e',
  versionLine: LIMA_VERSION_LINE,
  provenance: 'tools/b1/config/pins.json (decidedBy human, 2026-11-03)',
  acquisition: 'HUMAN_PREREQUISITE' as const,
});

// Readiness of every external artifact stays NOT_PROVEN until the human reports the checks; a report is accepted only
// when every digest equals the recorded one exactly. A missing report is UNMET, never a pass.
export type ArtifactReport = { readonly archiveSha256?: string; readonly imageSha256?: string; readonly limaArchiveSha256?: string; readonly limaVersionLine?: string };
export function externalArtifactReadiness(report: ArtifactReport | undefined): { readonly status: 'REPORTED_MATCHING' | 'UNMET_HUMAN_PREREQUISITE' | 'MISMATCH'; readonly rules: readonly string[] } {
  if (report === undefined) return Object.freeze({ status: 'UNMET_HUMAN_PREREQUISITE' as const, rules: Object.freeze(['artifact_report_absent']) });
  const rules: string[] = [];
  const check = (got: string | undefined, want: string, name: string) => { if (got === undefined) rules.push(`${name}_not_reported`); else if (got !== want) rules.push(`${name}_mismatch`); };
  check(report.archiveSha256, GUEST_RUNTIME_ARTIFACT.sha256, 'node_archive_sha256');
  check(report.imageSha256, GUEST_IMAGE_ARTIFACT.sha256, 'guest_image_sha256');
  check(report.limaArchiveSha256, LIMA_ARTIFACT.sha256, 'lima_archive_sha256');
  check(report.limaVersionLine, LIMA_ARTIFACT.versionLine, 'lima_version_line');
  if (rules.some((r) => r.endsWith('_mismatch'))) return Object.freeze({ status: 'MISMATCH' as const, rules: Object.freeze(rules) });
  if (rules.length > 0) return Object.freeze({ status: 'UNMET_HUMAN_PREREQUISITE' as const, rules: Object.freeze(rules) });
  return Object.freeze({ status: 'REPORTED_MATCHING' as const, rules: Object.freeze([]) });
}
