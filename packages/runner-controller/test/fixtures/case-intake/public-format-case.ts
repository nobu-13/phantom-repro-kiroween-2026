// HD-0024 T5-A test support (公開形式を模したテスト): an offline public case in the Case Package v2 format, made from the
// synthetic candy-counter case. Every repository URL is under the reserved .invalid domain and every commit id is a
// made-up value: nothing here names, or was read from, a real public repository. Passing these tests shows only that the
// public-format code path works on synthetic bytes; it is not a verification against a real public repository.
// Nothing is fetched, copied, executed, imported or evaluated. Every helper returns fresh copies.
import { CASE_PART_PREFIXES, PUBLIC_CASE_PACKAGE_FORMAT } from '../../../src/case-intake.ts';
import { buildDependencyTree, publicPackageContentDigest, PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE } from '../../../src/candidate-dependency-tree.ts';
import { candyInput, putFile, seal, utf8, type CaseInput, type Json } from './candy-case.ts';

export const PUBLIC_FORMAT_LABEL = '公開形式を模したテスト' as const;
export const PUBLIC_FORMAT = Object.freeze({
  caseId: 'candy-counter-public-format',
  referenceId: 'candy-counter-public-format',
  app: Object.freeze({ url: 'https://git.example.invalid/phantom-fixtures/candy-counter-app', commit: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b' }),
  dependency: Object.freeze({ url: 'https://git.example.invalid/phantom-fixtures/candy-feed', before: 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0', after: 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1' }),
  licenseText: 'MIT License (synthetic test text for a public-format test; not a real project licence)\n',
});

const prefixOf = (side: 'before' | 'after') => (side === 'before' ? CASE_PART_PREFIXES.before : CASE_PART_PREFIXES.after);
const sideFiles = (c: CaseInput, side: 'before' | 'after') =>
  (c.manifest.dependencies[side].files as Json[]).map((f) => ({ path: f.path as string, bytes: c.files.find((x) => x.path === `${prefixOf(side)}${f.path}`)!.bytes, executable: false }));

// Recomputes each side's content digest from its bytes, then pins the ChangeSet sides and the contract to the public
// TargetArtifactManifest digests and re-seals both artifacts (the same rules as the Runner).
export function resealPublic(c: CaseInput): void {
  const target = (side: 'before' | 'after') => {
    const d = c.manifest.dependencies[side];
    const files = sideFiles(c, side);
    d.packageContentDigest = publicPackageContentDigest(d.name, d.version, files);
    const tree = buildDependencyTree({
      packageName: d.name, packageVersion: d.version,
      source: { kind: 'public_repository', referenceId: c.manifest.source.referenceId, repositoryUrl: d.provenance.repository.url, commit: d.provenance.repository.commit, packageContentDigest: d.packageContentDigest, assurance: PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE },
      files,
    });
    if (!tree.ok) throw new Error(`public_fixture_tree_invalid ${tree.rules.join(',')}`);
    return tree.targetArtifactDigest;
  };
  const before = target('before');
  const after = target('after');
  c.manifest.changeSet = seal({ ...c.manifest.changeSet, beforeArtifactDigest: before, afterArtifactDigest: after });
  const k = c.manifest.reproContract;
  k.targetDependencies[0].artifactDigest = before;
  c.manifest.reproContract = seal(k);
}

export function publicFormatInput(): CaseInput {
  const c = candyInput();
  const m = c.manifest;
  m.format = PUBLIC_CASE_PACKAGE_FORMAT;
  m.caseId = PUBLIC_FORMAT.caseId;
  m.source = {
    kind: 'public_repository', synthetic: false, referenceId: PUBLIC_FORMAT.referenceId,
    license: { spdx: 'MIT', file: 'LICENSE' },
    repository: { url: PUBLIC_FORMAT.app.url, commit: PUBLIC_FORMAT.app.commit },
  };
  c.files.push({ path: `${CASE_PART_PREFIXES.source}LICENSE`, bytes: utf8(PUBLIC_FORMAT.licenseText) });
  for (const side of ['before', 'after'] as const) {
    const d = m.dependencies[side];
    delete d.fixturePackageDigest;
    d.provenance = { kind: 'public_repository', repository: { url: PUBLIC_FORMAT.dependency.url, commit: PUBLIC_FORMAT.dependency[side] } };
    d.packageContentDigest = '';
    // Field order of the v1 listing: name, version, provenance, packageContentDigest, files.
    m.dependencies[side] = { name: d.name, version: d.version, provenance: d.provenance, packageContentDigest: d.packageContentDigest, files: d.files };
  }
  resealPublic(c);
  return c;
}

// Replaces (or adds / removes) one file of a public-format case and re-seals: bytes, listing and content digests.
export function putPublicFile(c: CaseInput, full: string, bytes: Uint8Array | undefined): void {
  // putFile also recomputes a synthetic fixture digest for a dependency side; that field is removed again here.
  putFile(c, full, bytes);
  for (const side of ['before', 'after'] as const) delete c.manifest.dependencies[side].fixturePackageDigest;
  resealPublic(c);
}
