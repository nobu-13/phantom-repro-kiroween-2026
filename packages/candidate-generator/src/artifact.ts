// Candidate artifact: the Candidate files, the artifact manifest (per-file SHA-256, origin and trace, dependency
// inventory, provenance), the Task A Candidate and the identity file binding them by digest.
//
// On disk (only ever inside a test temporary directory):
//   files/<candidate files>
//   phantom-candidate-manifest.json   manifest (pretty canonical JSON)
//   candidate.json                    Task A Candidate (validateCandidate, self digest)
//   artifact-identity.json            { manifestDigest, candidateDigest }
// The artifact is integrity-checked, not signed: a consistent rewrite of every file passes the integrity check. Such a
// rewrite is caught by admission, which regenerates from the same validated input and requires a byte-identical
// manifest.
import { computeArtifactDigest, validateCandidate } from '../../verifier-core/src/index.ts';
import { canonicalDigest, prettyCanonicalJson, sha256Hex } from './canonical-json.ts';
import { GeneratorError, failure, type Failure } from './errors.ts';
import type { TreeFile } from './fixture-io.ts';
import { isSafeRelativePath } from './fixture-io.ts';
import type { FileOrigin, GeneratedSourceSet, GeneratorIdentity } from './generator.ts';
import type { PreparedGeneration, ReferenceRead } from './input.ts';
import { DIGEST, ID, PACKAGE_NAME, PINNED_VERSION, Reader, SHA256_HEX, decodeUtf8, isRecord, parseJsonObject, pointer, type JsonRecord } from './schema.ts';

export const MANIFEST_FILE = 'phantom-candidate-manifest.json';
export const CANDIDATE_FILE = 'candidate.json';
export const IDENTITY_FILE = 'artifact-identity.json';
export const FILES_DIR = 'files';
export const MANIFEST_FORMAT = 'phantom-repro/candidate-artifact-manifest/v1';

export const ARTIFACT_LIMITATIONS = Object.freeze([
  'Synthetic Stage 1 artifact. Never executed by the generator, its tests or admission. Not REAL_OS verified, not measured evidence, not shareable.',
  'Integrity-checked by SHA-256, not signed. Structural independence is a static token-level property; runtime independence and behavioural equivalence are NOT_PROVEN.',
]);

export interface ManifestFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly mode: '0644';
  readonly origin: FileOrigin;
  readonly trace: { readonly ruleId: string; readonly specItems: readonly string[]; readonly contractRefs: readonly string[] };
}

export interface ManifestDependency {
  readonly name: string;
  readonly version: string;
  readonly artifactDigest: string;
  readonly declaredIn: 'package.json';
  readonly pinSource: 'reproContract.targetDependencies';
  readonly changeSetAfter: { readonly version: string; readonly artifactDigest: string };
  readonly vendored: false;
}

export interface ManifestProvenance {
  readonly generator: { readonly generatorId: string; readonly generatorVersion: string; readonly kind: string; readonly codeDigest: string };
  readonly staticPolicySha256: string;
  readonly requestId: string;
  readonly requestDigest: string;
  readonly reproContractDigest: string;
  readonly projectRequestDigest: string;
  readonly changeSetDigest: string;
  readonly referenceId: string;
  readonly referenceSnapshotDigest: string;
  readonly specDigest: string;
  readonly referenceTextPassedToGenerator: false;
  readonly referenceReads: readonly ReferenceRead[];
}

export interface CandidateManifest {
  readonly manifestFormat: typeof MANIFEST_FORMAT;
  readonly synthetic: true;
  readonly candidateId: string;
  readonly entrypoint: string;
  readonly files: readonly ManifestFile[];
  readonly dependencies: readonly ManifestDependency[];
  readonly builtinModules: readonly string[];
  readonly provenance: ManifestProvenance;
  readonly candidateDigest: string;
  readonly limitations: readonly string[];
}

export interface CandidateArtifact {
  readonly files: readonly TreeFile[]; // Candidate files (paths relative to files/)
  readonly manifest: CandidateManifest;
  readonly manifestDigest: string;
  readonly candidate: JsonRecord; // Task A Candidate
  readonly candidateDigest: string;
}

const enc = new TextEncoder();

function sealCandidate(draft: Record<string, unknown>): JsonRecord {
  const sealed = { ...draft, digest: `sha256:${'0'.repeat(64)}` };
  const digest = computeArtifactDigest(sealed);
  if (!digest.ok) throw new GeneratorError('candidate_contract_invalid', CANDIDATE_FILE);
  sealed.digest = digest.value;
  if (!validateCandidate(sealed).ok) throw new GeneratorError('candidate_contract_invalid', CANDIDATE_FILE);
  return sealed;
}

export function manifestDigestOf(manifest: CandidateManifest): string {
  return canonicalDigest(manifest);
}

// Builds the artifact from a generated source set. Pure: no I/O.
export function assembleCandidateArtifact(prepared: PreparedGeneration, sourceSet: GeneratedSourceSet, identity: GeneratorIdentity, codeDigest: string): CandidateArtifact {
  if (!DIGEST.test(codeDigest)) throw new GeneratorError('provenance_mismatch', '/provenance/generator/codeDigest');
  const files: TreeFile[] = [];
  const manifestFiles: ManifestFile[] = [];
  const seen = new Set<string>();
  for (const f of sourceSet.files) {
    if (!isSafeRelativePath(f.path) || seen.has(f.path)) throw new GeneratorError('unsafe_path', 'generated');
    if (f.origin !== 'generated' && f.origin !== 'contract_fixture') throw new GeneratorError('origin_not_allowed', f.path);
    seen.add(f.path);
    const bytes = enc.encode(f.text);
    files.push(Object.freeze({ path: f.path, bytes }));
    manifestFiles.push(Object.freeze({ path: f.path, sha256: sha256Hex(bytes), bytes: bytes.length, mode: '0644', origin: f.origin,
      trace: Object.freeze({ ruleId: f.trace.ruleId, specItems: [...f.trace.specItems], contractRefs: [...f.trace.contractRefs] }) }));
  }
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  manifestFiles.sort((a, b) => (a.path < b.path ? -1 : 1));
  if (!seen.has(sourceSet.entrypoint)) throw new GeneratorError('unresolved_relative_import', sourceSet.entrypoint);
  const spec = prepared.spec;
  const candidate = sealCandidate({
    artifactType: 'Candidate',
    schemaVersion: '1',
    candidateId: spec.candidate.candidateId,
    files: manifestFiles.map((f) => ({ path: f.path, digest: `sha256:${f.sha256}` })),
    transformationRecord: [...sourceSet.transformationRecord],
    remainingConstraints: [...sourceSet.remainingConstraints],
    candidateOrigin: 'generated',
    generatorId: identity.generatorId,
    sourceInputSnapshotDigest: prepared.reference.snapshotDigest,
  });
  const manifest: CandidateManifest = Object.freeze({
    manifestFormat: MANIFEST_FORMAT,
    synthetic: true,
    candidateId: spec.candidate.candidateId,
    entrypoint: sourceSet.entrypoint,
    files: Object.freeze(manifestFiles),
    dependencies: Object.freeze([Object.freeze({
      name: spec.dependency.name, version: spec.dependency.version, artifactDigest: spec.dependency.artifactDigest,
      declaredIn: 'package.json' as const, pinSource: 'reproContract.targetDependencies' as const,
      changeSetAfter: Object.freeze({ version: spec.dependency.afterVersion, artifactDigest: spec.dependency.afterArtifactDigest }), vendored: false as const,
    })]),
    builtinModules: Object.freeze([...prepared.policy.imports.allowedBuiltinModules].sort()),
    provenance: Object.freeze({
      generator: Object.freeze({ generatorId: identity.generatorId, generatorVersion: identity.generatorVersion, kind: identity.kind, codeDigest }),
      staticPolicySha256: prepared.policy.sha256,
      requestId: prepared.request.requestId,
      requestDigest: prepared.requestDigest,
      reproContractDigest: prepared.reproContractDigest,
      projectRequestDigest: prepared.projectRequestDigest,
      changeSetDigest: prepared.changeSetDigest,
      referenceId: prepared.reference.definition.referenceId,
      referenceSnapshotDigest: prepared.reference.snapshotDigest,
      specDigest: prepared.specDigest,
      referenceTextPassedToGenerator: false as const,
      referenceReads: prepared.referenceReads,
    }),
    candidateDigest: String(candidate.digest),
    limitations: ARTIFACT_LIMITATIONS,
  });
  return Object.freeze({ files: Object.freeze(files), manifest, manifestDigest: manifestDigestOf(manifest), candidate, candidateDigest: String(candidate.digest) });
}

// Serialises an artifact to the on-disk tree layout.
export function artifactTree(artifact: CandidateArtifact): TreeFile[] {
  const json = (value: unknown) => enc.encode(prettyCanonicalJson(value));
  return [
    ...artifact.files.map((f) => ({ path: `${FILES_DIR}/${f.path}`, bytes: f.bytes })),
    { path: MANIFEST_FILE, bytes: json(artifact.manifest) },
    { path: CANDIDATE_FILE, bytes: json(artifact.candidate) },
    { path: IDENTITY_FILE, bytes: json({ identityFormat: 'phantom-repro/candidate-artifact-identity/v1', manifestDigest: artifact.manifestDigest, candidateDigest: artifact.candidateDigest }) },
  ];
}

// --- strict parse of an artifact read back from disk -------------------------------------------------------------

const list = (r: Reader, v: unknown, at: string, pattern?: RegExp) => r.stringList(v, at, 0, 64, pattern);

function parseManifest(value: JsonRecord): CandidateManifest {
  const r = new Reader('manifest_invalid');
  r.record(value, '', ['manifestFormat', 'synthetic', 'candidateId', 'entrypoint', 'files', 'dependencies', 'builtinModules', 'provenance', 'candidateDigest', 'limitations']);
  r.literal(value.manifestFormat, '/manifestFormat', MANIFEST_FORMAT);
  r.literal(value.synthetic, '/synthetic', true);
  const files = r.array(value.files, '/files', 1, 64).map((f, i) => {
    const at = pointer('/files', i);
    const rec = r.record(f, at, ['path', 'sha256', 'bytes', 'mode', 'origin', 'trace']);
    const tr = r.record(rec.trace, pointer(at, 'trace'), ['ruleId', 'specItems', 'contractRefs']);
    const origin = rec.origin === 'generated' || rec.origin === 'contract_fixture' ? rec.origin : r.fail(pointer(at, 'origin'));
    const p = r.string(rec.path, pointer(at, 'path'));
    if (!isSafeRelativePath(p)) r.fail(pointer(at, 'path'));
    return Object.freeze({ path: p, sha256: r.string(rec.sha256, pointer(at, 'sha256'), SHA256_HEX), bytes: r.safeInteger(rec.bytes, pointer(at, 'bytes'), 0, 1 << 26),
      mode: r.literal(rec.mode, pointer(at, 'mode'), '0644'), origin,
      trace: Object.freeze({ ruleId: r.string(tr.ruleId, pointer(pointer(at, 'trace'), 'ruleId')), specItems: list(r, tr.specItems, pointer(pointer(at, 'trace'), 'specItems')),
        contractRefs: list(r, tr.contractRefs, pointer(pointer(at, 'trace'), 'contractRefs')) }) });
  });
  if (new Set(files.map((f) => f.path)).size !== files.length) r.fail('/files');
  const dependencies = r.array(value.dependencies, '/dependencies', 0, 16).map((d, i) => {
    const at = pointer('/dependencies', i);
    const rec = r.record(d, at, ['name', 'version', 'artifactDigest', 'declaredIn', 'pinSource', 'changeSetAfter', 'vendored']);
    const after = r.record(rec.changeSetAfter, pointer(at, 'changeSetAfter'), ['version', 'artifactDigest']);
    return Object.freeze({ name: r.string(rec.name, pointer(at, 'name'), PACKAGE_NAME), version: r.string(rec.version, pointer(at, 'version'), PINNED_VERSION),
      artifactDigest: r.string(rec.artifactDigest, pointer(at, 'artifactDigest'), DIGEST), declaredIn: r.literal(rec.declaredIn, pointer(at, 'declaredIn'), 'package.json'),
      pinSource: r.literal(rec.pinSource, pointer(at, 'pinSource'), 'reproContract.targetDependencies'),
      changeSetAfter: Object.freeze({ version: r.string(after.version, pointer(at, 'changeSetAfter'), PINNED_VERSION), artifactDigest: r.string(after.artifactDigest, pointer(at, 'changeSetAfter'), DIGEST) }),
      vendored: r.literal(rec.vendored, pointer(at, 'vendored'), false) });
  });
  const p = r.record(value.provenance, '/provenance', ['generator', 'staticPolicySha256', 'requestId', 'requestDigest', 'reproContractDigest', 'projectRequestDigest',
    'changeSetDigest', 'referenceId', 'referenceSnapshotDigest', 'specDigest', 'referenceTextPassedToGenerator', 'referenceReads']);
  const g = r.record(p.generator, '/provenance/generator', ['generatorId', 'generatorVersion', 'kind', 'codeDigest']);
  const reads = r.array(p.referenceReads, '/provenance/referenceReads', 0, 64).map((x, i) => {
    const at = pointer('/provenance/referenceReads', i);
    const rec = r.record(x, at, ['path', 'sha256', 'lineStart', 'lineEnd', 'purpose', 'specItem']);
    return Object.freeze({ path: r.string(rec.path, pointer(at, 'path')), sha256: r.string(rec.sha256, pointer(at, 'sha256'), SHA256_HEX),
      lineStart: r.safeInteger(rec.lineStart, pointer(at, 'lineStart'), 1, 1 << 20), lineEnd: r.safeInteger(rec.lineEnd, pointer(at, 'lineEnd'), 1, 1 << 20),
      purpose: r.string(rec.purpose, pointer(at, 'purpose')), specItem: r.string(rec.specItem, pointer(at, 'specItem')) });
  });
  const digest = (v: unknown, at: string) => r.string(v, at, DIGEST);
  return Object.freeze({
    manifestFormat: MANIFEST_FORMAT,
    synthetic: true,
    candidateId: r.string(value.candidateId, '/candidateId', ID),
    entrypoint: r.string(value.entrypoint, '/entrypoint'),
    files: Object.freeze(files),
    dependencies: Object.freeze(dependencies),
    builtinModules: list(r, value.builtinModules, '/builtinModules', /^node:[a-z_/]+$/),
    provenance: Object.freeze({
      generator: Object.freeze({ generatorId: r.string(g.generatorId, '/provenance/generator/generatorId', ID), generatorVersion: r.string(g.generatorVersion, '/provenance/generator/generatorVersion', PINNED_VERSION),
        kind: r.string(g.kind, '/provenance/generator/kind'), codeDigest: digest(g.codeDigest, '/provenance/generator/codeDigest') }),
      staticPolicySha256: r.string(p.staticPolicySha256, '/provenance/staticPolicySha256', SHA256_HEX),
      requestId: r.string(p.requestId, '/provenance/requestId', ID),
      requestDigest: digest(p.requestDigest, '/provenance/requestDigest'),
      reproContractDigest: digest(p.reproContractDigest, '/provenance/reproContractDigest'),
      projectRequestDigest: digest(p.projectRequestDigest, '/provenance/projectRequestDigest'),
      changeSetDigest: digest(p.changeSetDigest, '/provenance/changeSetDigest'),
      referenceId: r.string(p.referenceId, '/provenance/referenceId', ID),
      referenceSnapshotDigest: digest(p.referenceSnapshotDigest, '/provenance/referenceSnapshotDigest'),
      specDigest: digest(p.specDigest, '/provenance/specDigest'),
      referenceTextPassedToGenerator: r.literal(p.referenceTextPassedToGenerator, '/provenance/referenceTextPassedToGenerator', false),
      referenceReads: Object.freeze(reads),
    }),
    candidateDigest: digest(value.candidateDigest, '/candidateDigest'),
    limitations: r.stringList(value.limitations, '/limitations', 1, 16),
  });
}

// Parses an artifact tree (as read by readInputTree from a temporary directory). Structure errors throw.
export function parseArtifactTree(tree: readonly TreeFile[]): { artifact: CandidateArtifact; recorded: { manifestDigest: string; candidateDigest: string } } {
  const byPath = new Map(tree.map((f) => [f.path, f.bytes] as const));
  const json = (name: string, code: 'manifest_invalid') => {
    const bytes = byPath.get(name);
    if (bytes === undefined) throw new GeneratorError(code, name);
    return parseJsonObject(decodeUtf8(bytes, code, name), code, name);
  };
  const manifest = parseManifest(json(MANIFEST_FILE, 'manifest_invalid'));
  const candidate = json(CANDIDATE_FILE, 'manifest_invalid');
  const identity = new Reader('manifest_invalid').record(json(IDENTITY_FILE, 'manifest_invalid'), IDENTITY_FILE, ['identityFormat', 'manifestDigest', 'candidateDigest']);
  if (identity.identityFormat !== 'phantom-repro/candidate-artifact-identity/v1' || typeof identity.manifestDigest !== 'string' || typeof identity.candidateDigest !== 'string')
    throw new GeneratorError('manifest_invalid', IDENTITY_FILE);
  const extra = [...byPath.keys()].filter((p) => p !== MANIFEST_FILE && p !== CANDIDATE_FILE && p !== IDENTITY_FILE && !p.startsWith(`${FILES_DIR}/`));
  if (extra.length > 0) throw new GeneratorError('file_set_mismatch', extra.sort()[0]!);
  const files = [...byPath.entries()].filter(([p]) => p.startsWith(`${FILES_DIR}/`)).map(([p, bytes]) => Object.freeze({ path: p.slice(FILES_DIR.length + 1), bytes }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  return {
    artifact: Object.freeze({ files: Object.freeze(files), manifest, manifestDigest: manifestDigestOf(manifest), candidate, candidateDigest: String(candidate.digest) }),
    recorded: { manifestDigest: identity.manifestDigest, candidateDigest: identity.candidateDigest },
  };
}

// Artifact integrity: files match the manifest exactly; the Task A Candidate is valid, self-consistent and lists the
// same files; the identity digests equal the recomputed ones. Returns every failure found.
export function verifyArtifactIntegrity(artifact: CandidateArtifact, recorded?: { manifestDigest: string; candidateDigest: string }): Failure[] {
  const out: Failure[] = [];
  const m = artifact.manifest;
  const actual = artifact.files.map((f) => f.path).sort();
  const listed = m.files.map((f) => f.path).sort();
  if (JSON.stringify(actual) !== JSON.stringify(listed)) out.push(failure('file_set_mismatch', FILES_DIR));
  for (const entry of m.files) {
    const file = artifact.files.find((f) => f.path === entry.path);
    if (file !== undefined && (sha256Hex(file.bytes) !== entry.sha256 || file.bytes.length !== entry.bytes)) out.push(failure('digest_mismatch', `${FILES_DIR}/${entry.path}`));
  }
  if (!listed.includes(m.entrypoint)) out.push(failure('manifest_invalid', '/entrypoint'));
  const candidate = artifact.candidate;
  if (!validateCandidate(candidate).ok) out.push(failure('candidate_contract_invalid', CANDIDATE_FILE));
  else {
    const candidateFiles = (candidate.files as readonly { path: string; digest: string }[]).map((f) => `${f.path} ${f.digest}`).sort();
    const manifestFiles = m.files.map((f) => `${f.path} sha256:${f.sha256}`).sort();
    if (JSON.stringify(candidateFiles) !== JSON.stringify(manifestFiles)) out.push(failure('candidate_contract_invalid', `${CANDIDATE_FILE}#/files`));
    if (candidate.candidateId !== m.candidateId || candidate.generatorId !== m.provenance.generator.generatorId ||
      candidate.sourceInputSnapshotDigest !== m.provenance.referenceSnapshotDigest || candidate.candidateOrigin !== 'generated')
      out.push(failure('candidate_contract_invalid', CANDIDATE_FILE));
  }
  if (m.candidateDigest !== artifact.candidateDigest) out.push(failure('manifest_mismatch', '/candidateDigest'));
  if (recorded !== undefined) {
    if (recorded.manifestDigest !== artifact.manifestDigest) out.push(failure('manifest_mismatch', `${IDENTITY_FILE}#manifestDigest`));
    if (recorded.candidateDigest !== artifact.candidateDigest) out.push(failure('manifest_mismatch', `${IDENTITY_FILE}#candidateDigest`));
  }
  return out;
}
