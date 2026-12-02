// HD-0024 T5-A: the offline public source identity of a TargetArtifactManifest (公開形式を模したテスト). Synthetic bytes
// only (the candy-counter dependency sides); every repository URL is under .invalid and every commit id is made up.
// Passing shows the code path, not a verification against a real public repository. Reads files; writes nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as gen from '../../candidate-generator/src/index.ts';
import { publicPackageContentDigest as genContentDigest, publicTargetArtifactManifest } from '../../candidate-generator/src/reference.ts';
import {
  COMMIT_SHA,
  PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE,
  PUBLIC_PACKAGE_CONTENT_FORMAT,
  PUBLIC_REPOSITORY_URL,
  buildDependencyTree,
  publicPackageContentDigest,
  verifyDependencyTree,
  type DependencySourceFile,
  type PublicRepositorySource,
} from '../src/candidate-dependency-tree.ts';
import { CASE_PART_PREFIXES } from '../src/case-intake.ts';
import { CANARY, candyInput, type Json } from './fixtures/case-intake/candy-case.ts';
import { PUBLIC_FORMAT, PUBLIC_FORMAT_LABEL } from './fixtures/case-intake/public-format-case.ts';

// The synthetic golden TargetArtifactManifest digests (reference.json artifactDigest): unchanged by HD-0024.
const SYNTHETIC_GOLDEN = Object.freeze({
  before: 'sha256:c1cc468eb8eb9155f9e8f34ba64eff3e1b027d22162d57c387fd584e2b504e08',
  after: 'sha256:a0a52f9c57353859988124497518b57924cb59191b454494c1ec6b3de82bd746',
});

function side(name: 'before' | 'after'): { name: string; version: string; fixturePackageDigest: string; files: DependencySourceFile[] } {
  const c = candyInput();
  const d = c.manifest.dependencies[name] as Json;
  const prefix = name === 'before' ? CASE_PART_PREFIXES.before : CASE_PART_PREFIXES.after;
  const files = (d.files as Json[]).map((f) => ({ path: f.path as string, bytes: c.files.find((x) => x.path === `${prefix}${f.path}`)!.bytes, executable: false }));
  return { name: d.name, version: d.version, fixturePackageDigest: d.fixturePackageDigest, files };
}

function publicSource(s: ReturnType<typeof side>, commit: string = PUBLIC_FORMAT.dependency.before): PublicRepositorySource {
  return {
    kind: 'public_repository', referenceId: PUBLIC_FORMAT.referenceId, repositoryUrl: PUBLIC_FORMAT.dependency.url, commit,
    packageContentDigest: publicPackageContentDigest(s.name, s.version, s.files)!, assurance: PROVENANCE_DECLARED_NOT_VERIFIED_OFFLINE,
  };
}
const build = (s: ReturnType<typeof side>, source: unknown, files = s.files) =>
  buildDependencyTree({ packageName: s.name, packageVersion: s.version, source: source as PublicRepositorySource, files });
const rulesOf = (r: ReturnType<typeof build>) => (r.ok ? [] : r.rules);

test(`T5-A tree (${PUBLIC_FORMAT_LABEL}): the synthetic fixture identity and its golden digests are unchanged`, () => {
  for (const name of ['before', 'after'] as const) {
    const s = side(name);
    const r = build(s, { kind: 'synthetic_fixture', referenceId: 'candy-counter-synthetic', fixturePackageDigest: s.fixturePackageDigest });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.targetArtifactDigest, SYNTHETIC_GOLDEN[name]);
    assert.deepEqual(Object.keys(r.manifest.sourcePackageIntegrity), ['kind', 'referenceId', 'fixturePackageDigest']);
  }
});

test(`T5-A tree (${PUBLIC_FORMAT_LABEL}): a public_repository side is bound to its bytes, its repository and commit, and stays DECLARED_NOT_VERIFIED_OFFLINE`, () => {
  const s = side('before');
  const r = build(s, publicSource(s));
  assert.ok(r.ok);
  if (!r.ok) return;
  const id = r.manifest.sourcePackageIntegrity as PublicRepositorySource;
  assert.equal(id.kind, 'public_repository');
  assert.equal(id.assurance, 'DECLARED_NOT_VERIFIED_OFFLINE');
  assert.equal(id.repositoryUrl, PUBLIC_FORMAT.dependency.url);
  assert.equal(id.commit, PUBLIC_FORMAT.dependency.before);
  assert.ok(!JSON.stringify(r.manifest).includes('"VERIFIED"'));
  // A different identity than the synthetic one for the same bytes.
  assert.notEqual(r.targetArtifactDigest, SYNTHETIC_GOLDEN.before);
  // Same bytes, other declared commit: another artifact identity (the provenance is part of the manifest digest).
  const other = build(s, publicSource(s, 'c'.repeat(40)));
  assert.ok(other.ok && other.targetArtifactDigest !== r.targetArtifactDigest);
  // Deterministic, whatever the file order.
  const again = build(s, publicSource(s), [...s.files].reverse());
  assert.ok(again.ok && again.targetArtifactDigest === r.targetArtifactDigest);
  // The Generator computes the same content digest and the same manifest independently (reference.ts).
  assert.equal(genContentDigest(s.name, s.version, s.files), id.packageContentDigest);
  assert.equal(gen.canonicalDigest(publicTargetArtifactManifest(PUBLIC_FORMAT.referenceId, s.name, s.version, { repositoryUrl: id.repositoryUrl, commit: id.commit }, s.files)), r.targetArtifactDigest);
  assert.equal(PUBLIC_PACKAGE_CONTENT_FORMAT, 'phantom-repro/public-package-content/v1');
});

test(`T5-A tree negative (${PUBLIC_FORMAT_LABEL}): source kind, repository URL, commit, assurance, shape and content digest`, () => {
  const s = side('before');
  const ok = publicSource(s);
  for (const kind of ['registry', 'npm_registry', 'public_registry_tarball', 'git', 'synthetic', '', CANARY])
    assert.deepEqual(rulesOf(build(s, { ...ok, kind })), ['source_kind_unsupported'], kind);
  assert.deepEqual(rulesOf(build(s, null)), ['source_kind_unsupported']);
  for (const url of ['http://git.example.invalid/a/b', `https://${CANARY}:x@git.example.invalid/a/b`, 'https://git.example.invalid/a/b?x=1', 'https://git.example.invalid/a/b#x',
    'https://git.example.invalid:8443/a/b', 'https://git.example.invalid', 'https://localhost/a', 'file:///tmp/a', 'https://git.example.invalid/a/../b', ' https://git.example.invalid/a'])
    assert.deepEqual(rulesOf(build(s, { ...ok, repositoryUrl: url })), ['source_public_repository_invalid'], url);
  for (const commit of ['main', 'v1.0.0', 'a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), 'g'.repeat(40), 'a'.repeat(64), ''])
    assert.deepEqual(rulesOf(build(s, { ...ok, commit })), ['source_public_repository_invalid'], commit);
  // Only the offline declared state exists: a verified claim is refused, not trusted.
  for (const assurance of ['VERIFIED', 'VERIFIED_ONLINE', 'NOT_APPLICABLE', '', undefined])
    assert.deepEqual(rulesOf(build(s, { ...ok, assurance })), ['source_public_repository_invalid'], String(assurance));
  assert.deepEqual(rulesOf(build(s, { ...ok, fixturePackageDigest: s.fixturePackageDigest })), ['source_public_repository_invalid']);
  const { packageContentDigest: _drop, ...missing } = ok;
  assert.deepEqual(rulesOf(build(s, missing)), ['source_public_repository_invalid']);
  assert.deepEqual(rulesOf(build(s, { ...ok, referenceId: 'Bad/Id' })), ['source_public_repository_invalid']);
  // Tampering: one byte changed, or the content digest of the other side, does not match the declared digest.
  const tampered = s.files.map((f, i) => (i === 0 ? { ...f, bytes: new Uint8Array([...f.bytes, 0x20]) } : f));
  assert.deepEqual(rulesOf(build(s, ok, tampered)), ['source_content_digest_mismatch']);
  const a = side('after');
  assert.deepEqual(rulesOf(build(s, { ...ok, packageContentDigest: publicPackageContentDigest(a.name, a.version, a.files) })), ['source_content_digest_mismatch']);
  // Traversal and other invalid paths are refused before any digest.
  for (const p of ['../escape.js', '/abs.js', 'a//b.js', 'a\\b.js', './x.js'])
    assert.ok(rulesOf(build(s, ok, [{ path: p, bytes: s.files[0]!.bytes, executable: false }])).includes('entry_path_invalid'), p);
  // The rules exported for Case Intake are the same strings.
  assert.ok(PUBLIC_REPOSITORY_URL.test(PUBLIC_FORMAT.dependency.url) && COMMIT_SHA.test(PUBLIC_FORMAT.dependency.after));
  for (const r of [build(s, { ...ok, repositoryUrl: `https://${CANARY}.invalid/x` })]) assert.ok(!JSON.stringify(r).includes(CANARY));
});

test(`T5-A tree (${PUBLIC_FORMAT_LABEL}): a materialized public tree is re-verified like a synthetic one (symlink, extra file, changed byte)`, () => {
  const s = side('before');
  const r = build(s, publicSource(s));
  assert.ok(r.ok);
  if (!r.ok) return;
  const exact = s.files.map((f) => ({ path: f.path, type: 'file' as const, bytes: f.bytes, executable: false }));
  assert.deepEqual(verifyDependencyTree(r.manifest, exact), []);
  assert.deepEqual(verifyDependencyTree(r.manifest, [{ ...exact[0]!, type: 'other' as const }, exact[1]!]), [`unsupported_entry_type:${exact[0]!.path}`]);
  assert.deepEqual(verifyDependencyTree(r.manifest, [...exact, { path: 'extra.js', type: 'file', bytes: new Uint8Array(), executable: false }]), ['unexpected_entry:extra.js']);
  assert.deepEqual(verifyDependencyTree(r.manifest, [{ ...exact[0]!, bytes: new Uint8Array([1]) }, exact[1]!]), [`content_mismatch:${exact[0]!.path}`]);
});

// --- HD-0025 T5-B3: v3 file classes and the limited exports rule ---------------------------------------------------
import { isAttachmentPath, isRuntimeFilePath, resolvePackageEntry } from '../src/candidate-dependency-tree.ts';

test('T5-B3 file classes: runtime files and attachments are disjoint closed sets', () => {
  for (const p of ['package.json', 'index.js', 'lib/a.mjs', 'src/x.js']) assert.ok(isRuntimeFilePath(p) && !isAttachmentPath(p), p);
  for (const p of ['license', 'LICENSE', 'license.md', 'licence.txt', 'readme.md', 'README', 'readme.txt', 'index.d.ts', 'types.d.ts']) assert.ok(isAttachmentPath(p) && !isRuntimeFilePath(p), p);
  for (const p of ['index.cjs', 'x.json', 'addon.node', 'm.wasm', 'index.ts', 'helper.js.md', 'readme.js', 'license.json', 'lib/license', 'docs/readme.md', 'types/index.d.ts', 'changelog.md', '.npmrc', 'index.d.ts.js'])
    assert.ok(!isAttachmentPath(p), `attachment: ${p}`);
  for (const p of ['index.d.ts', 'readme.md', 'index.cjs', 'x.json', 'a.ts']) assert.ok(!isRuntimeFilePath(p), `runtime: ${p}`);
});

test('T5-B3 exports: only a string, {".": string} or a flat types / import / default object resolving to a runtime file', () => {
  const rt = new Set(['index.js', 'package.json', 'other.js']);
  const att = new Set(['index.d.ts', 'license']);
  const ok = (exp: unknown) => resolvePackageEntry({ exports: exp }, rt, att);
  assert.deepEqual(ok('./index.js'), { ok: true, entry: 'index.js' });
  assert.deepEqual(ok({ '.': './index.js' }), { ok: true, entry: 'index.js' });
  assert.deepEqual(ok({ types: './index.d.ts', default: './index.js' }), { ok: true, entry: 'index.js', types: 'index.d.ts' });
  assert.deepEqual(ok({ import: './other.js' }), { ok: true, entry: 'other.js' });
  assert.deepEqual(ok({ default: './index.js', import: './index.js' }), { ok: true, entry: 'index.js' });
  const rule = (exp: unknown, pj: Record<string, unknown> = { exports: exp }) => { const r = resolvePackageEntry(pj, rt, att); return r.ok ? 'OK' : r.rule; };
  assert.equal(rule(undefined, { main: './index.js' }), 'exports_missing_or_unsupported');
  assert.equal(rule(['./index.js']), 'exports_missing_or_unsupported');
  assert.equal(rule({ '.': { default: './index.js' } }), 'exports_form_unsupported');
  assert.equal(rule({ require: './index.js' }), 'exports_condition_unsupported');
  assert.equal(rule({ node: './index.js', default: './index.js' }), 'exports_condition_unsupported');
  assert.equal(rule({ './sub': './index.js' }), 'exports_condition_unsupported');
  assert.equal(rule({}), 'exports_condition_unsupported');
  assert.equal(rule({ default: { import: './index.js' } }), 'exports_form_unsupported');
  assert.equal(rule({ import: './index.js', default: './other.js' }), 'exports_conditions_disagree');
  assert.equal(rule({ types: './index.d.ts' }), 'exports_target_invalid');
  assert.equal(rule({ types: './missing.d.ts', default: './index.js' }), 'exports_types_invalid');
  assert.equal(rule({ types: './index.js', default: './index.js' }), 'exports_types_invalid');
  for (const t of ['../index.js', 'index.js', '/index.js', './a/../index.js', './'])
    assert.equal(rule(t), 'exports_target_invalid', t);
  assert.equal(rule('./missing.js'), 'exports_target_not_runtime');
  assert.equal(rule('./index.d.ts'), 'exports_target_not_runtime');
  assert.equal(rule('./package.json'), 'exports_target_not_runtime');
});
