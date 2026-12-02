// G-15 (Human Decision: Candidate-specific eim-v3, eim-v2 preserved). The Execution Integrity Manifest v3 binds,
// for a Candidate run only:
//   - the eim-v2 digest of the Runner and the Verifier (code-integrity.ts, unchanged; B2 Smoke keeps using it),
//   - the Candidate Generator source (packages/candidate-generator/src/*.ts) and its code digest, computed here
//     independently with the generator's published source-tree rule (never taken from the caller or the artifact),
//   - every generation-affecting fixture (reference, generation requests, static policy) by SHA-256.
// Digest string: `eim-v3:sha256:<64 hex>`. A Candidate run accepts only v3: an eim-v2 digest is version confusion and is
// refused, there is no fallback from v3 to v2, and v2 users never see v3.
import { createHash } from 'node:crypto';
import { canonicalJson, canonicalSha256Digest } from './canonical-digest.ts';
import { computeExecutionIntegrityManifest, readCandidateGenerationTree } from './code-integrity.ts';

export const CANDIDATE_INTEGRITY_FORMAT = 'phantom-repro/execution-integrity-manifest/v3' as const;
const V3 = /^eim-v3:sha256:[0-9a-f]{64}$/;
const V2 = /^eim-v2:sha256:[0-9a-f]{64}$/;
const GENERATOR_ROOT = 'packages/candidate-generator';

export interface CandidateIntegrityManifest {
  readonly format: typeof CANDIDATE_INTEGRITY_FORMAT;
  readonly baseManifestDigest: string;
  readonly generatorCodeDigest: string;
  readonly generationFiles: readonly { readonly path: string; readonly sha256: string }[];
}

export type CandidateIntegrityResult =
  | { readonly ok: true; readonly manifest: CandidateIntegrityManifest; readonly digest: string }
  | { readonly ok: false; readonly rule: string };

const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

// The generator's source-tree digest rule (candidate-generator canonical-json.ts sourceTreeDigest), recomputed here:
// sha256 of the canonical JSON {format: 'phantom-repro/source-tree/v1', files: [{path, sha256}] sorted by path}, with
// paths relative to the generator package ("src/<name>.ts"). A test checks that both implementations agree.
export function generatorSourceTreeDigest(files: readonly { readonly path: string; readonly bytes: Uint8Array }[]): string | undefined {
  const listing = files.map((f) => ({ path: f.path, sha256: sha256Hex(f.bytes) })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return canonicalSha256Digest({ format: 'phantom-repro/source-tree/v1', files: listing });
}

export function computeCandidateIntegrityManifest(repositoryRoot: string): CandidateIntegrityResult {
  const base = computeExecutionIntegrityManifest(repositoryRoot);
  if (!base.ok) return { ok: false, rule: `base:${base.rule}` };
  const tree = readCandidateGenerationTree(repositoryRoot);
  if (!tree.ok) return { ok: false, rule: tree.rule };
  const src = tree.files.filter((f) => f.path.startsWith(`${GENERATOR_ROOT}/src/`)).map((f) => ({ path: f.path.slice(GENERATOR_ROOT.length + 1), bytes: f.bytes }));
  const generatorCodeDigest = generatorSourceTreeDigest(src);
  if (generatorCodeDigest === undefined) return { ok: false, rule: 'generator_code_digest_not_computable' };
  const manifest: CandidateIntegrityManifest = Object.freeze({
    format: CANDIDATE_INTEGRITY_FORMAT,
    baseManifestDigest: base.digest,
    generatorCodeDigest,
    generationFiles: Object.freeze(tree.files.map((f) => Object.freeze({ path: f.path, sha256: sha256Hex(f.bytes) }))),
  });
  const text = canonicalJson(manifest);
  if (text === undefined) return { ok: false, rule: 'manifest_not_canonical' };
  return { ok: true, manifest, digest: `eim-v3:sha256:${sha256Hex(`${CANDIDATE_INTEGRITY_FORMAT}\n${text}`)}` };
}

export type IntegrityDigestCheck = { readonly ok: true } | { readonly ok: false; readonly rule: string };

// Candidate runs accept exactly v3. v2 is recognised only to name the confusion; anything else is malformed.
export function parseCandidateIntegrityDigest(value: unknown): IntegrityDigestCheck {
  if (typeof value === 'string' && V3.test(value)) return { ok: true };
  if (typeof value === 'string' && V2.test(value)) return { ok: false, rule: 'integrity_manifest_version_confusion' };
  return { ok: false, rule: 'integrity_digest_malformed' };
}

export function verifyCandidateIntegrity(repositoryRoot: string, expected: unknown): IntegrityDigestCheck {
  const parsed = parseCandidateIntegrityDigest(expected);
  if (!parsed.ok) return parsed;
  const actual = computeCandidateIntegrityManifest(repositoryRoot);
  if (!actual.ok) return { ok: false, rule: actual.rule };
  return actual.digest === expected ? { ok: true } : { ok: false, rule: 'integrity_manifest_mismatch' };
}

// The SHA-256 a generation file must have according to the manifest (undefined when the file is not covered).
export function generationFileSha256(manifest: CandidateIntegrityManifest, repositoryRelativePath: string): string | undefined {
  return manifest.generationFiles.find((f) => f.path === repositoryRelativePath)?.sha256;
}
