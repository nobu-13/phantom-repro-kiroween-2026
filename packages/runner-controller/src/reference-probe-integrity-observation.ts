// HD-0030 WP-C C4 (REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY): the Integrity Observation of one
// Reference Probe authorization check. Read only: it reads the repository's HEAD and Execution Integrity Manifest v2
// (code-integrity.ts snapshotExecutionContext) and the guest Agent tree bytes (code-integrity.ts readGuestAgentTree), and
// hashes the runtime archive bytes its caller supplies. It writes nothing, runs nothing and reaches no network.
//   integrity      HEAD and the eim-v2 digest recomputed from the files now
//   guestAgent     the tree digest and the per-file SHA-256 and size recomputed from the bytes now
//   runtimeArchive OBSERVED with the SHA-256 of the supplied bytes and whether it equals the pin (runtime-pin.ts), or
//                  NOT_OBSERVED when no bytes are supplied. NOT_OBSERVED is never a match: a probe authorization can only
//                  be valid with the archive bytes themselves (reference-probe-authorization-v2.ts).
// The record is issued (module-private WeakSet): a copy or a look-alike with the same fields is not an observation, so a
// caller cannot hand in digest strings of its own choosing.
import { createHash } from 'node:crypto';
import { readGuestAgentTree, snapshotExecutionContext } from './code-integrity.ts';
import { NODE_RUNTIME_PIN } from './runtime-pin.ts';

export const REFERENCE_PROBE_INTEGRITY_OBSERVATION_FORMAT = 'phantom-repro/reference-probe-integrity-observation/v1' as const;

export type ReferenceProbeRuntimeArchiveObservation =
  | { readonly status: 'OBSERVED'; readonly sha256: string; readonly size: number; readonly matchesPin: boolean }
  | { readonly status: 'NOT_OBSERVED' };

export interface ReferenceProbeIntegrityObservation {
  readonly format: typeof REFERENCE_PROBE_INTEGRITY_OBSERVATION_FORMAT;
  readonly headSha: string;
  readonly integrityManifestDigest: string;
  readonly guestAgent: { readonly guestAgentDigest: string; readonly files: readonly { readonly name: string; readonly sha256: string; readonly size: number }[] };
  readonly runtimeArchive: ReferenceProbeRuntimeArchiveObservation;
}

export type ReferenceProbeIntegrityObservationResult =
  | { readonly ok: true; readonly observation: ReferenceProbeIntegrityObservation }
  | { readonly ok: false; readonly rule: string };

const ISSUED = new WeakSet<object>();
const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export function observeReferenceProbeIntegrity(repositoryRoot: string, runtimeArchive?: Uint8Array): ReferenceProbeIntegrityObservationResult {
  if (typeof repositoryRoot !== 'string' || repositoryRoot.length === 0) return Object.freeze({ ok: false as const, rule: 'repository_root_invalid' });
  if (runtimeArchive !== undefined && !(runtimeArchive instanceof Uint8Array)) return Object.freeze({ ok: false as const, rule: 'runtime_archive_not_bytes' });
  const snap = snapshotExecutionContext(repositoryRoot);
  if (!snap.ok) return Object.freeze({ ok: false as const, rule: `integrity_${snap.rule}` });
  const tree = readGuestAgentTree(repositoryRoot);
  if (!tree.ok) return Object.freeze({ ok: false as const, rule: tree.rule });
  const archive: ReferenceProbeRuntimeArchiveObservation = runtimeArchive === undefined
    ? Object.freeze({ status: 'NOT_OBSERVED' as const })
    : Object.freeze({ status: 'OBSERVED' as const, sha256: sha256Hex(runtimeArchive), size: runtimeArchive.length, matchesPin: sha256Hex(runtimeArchive) === NODE_RUNTIME_PIN.sha256 });
  const observation: ReferenceProbeIntegrityObservation = Object.freeze({
    format: REFERENCE_PROBE_INTEGRITY_OBSERVATION_FORMAT,
    headSha: snap.snapshot.headSha,
    integrityManifestDigest: snap.snapshot.codeDigest,
    guestAgent: Object.freeze({
      guestAgentDigest: tree.digest,
      files: Object.freeze(tree.files.map((f) => Object.freeze({ name: f.name, sha256: sha256Hex(f.bytes), size: f.bytes.length }))),
    }),
    runtimeArchive: archive,
  });
  ISSUED.add(observation);
  return Object.freeze({ ok: true as const, observation });
}

export function isIssuedReferenceProbeIntegrityObservation(value: unknown): value is ReferenceProbeIntegrityObservation {
  return typeof value === 'object' && value !== null && ISSUED.has(value);
}
