// B2 async boundary hardening WP5: Execution Integrity Manifest v2 over a fake repository (fresh OS temporary
// directory). Read only on the real repository; no git command.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  EXECUTION_INTEGRITY_MANIFEST_FORMAT,
  INTEGRITY_FILES,
  computeCodeDigest,
  computeExecutionIntegrityManifest,
  parseIntegrityDigest,
  sameSnapshot,
  snapshotExecutionContext,
  verifyExecutionIntegrity,
} from '../src/index.ts';
import { fakeRepo } from './support/hardening-fixtures.ts';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const digestOf = (repo: string) => {
  const m = computeExecutionIntegrityManifest(repo);
  assert.ok(m.ok, m.ok ? '' : m.rule);
  return m.digest;
};
const ruleOf = (repo: string) => {
  const m = computeExecutionIntegrityManifest(repo);
  return m.ok ? 'OK' : m.rule;
};

test('WP5 manifest v2: deterministic, versioned, covering both packages, the lockfile, the policy, the dependency and the workspace link', (t) => {
  const r = fakeRepo(t);
  const m = computeExecutionIntegrityManifest(r.repo);
  assert.ok(m.ok);
  assert.equal(m.manifest.format, EXECUTION_INTEGRITY_MANIFEST_FORMAT);
  assert.match(m.digest, /^eim-v2:sha256:[0-9a-f]{64}$/);
  assert.equal(digestOf(r.repo), m.digest);
  const paths = m.manifest.entries.filter((e) => e.role === 'TRUST_BOUNDARY').map((e) => e.path);
  for (const p of [...INTEGRITY_FILES, 'packages/runner-controller/src/index.ts', 'packages/verifier-core/src/index.ts', 'node_modules/canonicalize/package.json', 'node_modules/canonicalize/lib/canonicalize.js', 'node_modules/@phantom-repro/verifier-core'])
    assert.ok(paths.includes(p), p);
  assert.deepEqual(m.manifest.entries.filter((e) => e.role === 'EVIDENCE_ONLY').map((e) => `${e.path}=${e.value}`), ['node_modules/@types/node=NOT_LOCKED', 'node_modules/typescript=5.9.3', 'node_modules/undici-types=NOT_LOCKED']);
  // The real repository is covered the same way (read only).
  assert.equal(computeExecutionIntegrityManifest(REPO).ok, true);
});

test('WP5 manifest v2: every execution-relevant change changes the digest', (t) => {
  const r = fakeRepo(t);
  const base = digestOf(r.repo);
  const changes: [string, string][] = [
    ['packages/runner-controller/src/index.ts', 'export const x = 2;\n'],
    ['packages/runner-controller/src/runtime-pin.ts', 'export const NODE_RUNTIME_PIN = { sha256: "0" };\n'],
    ['packages/verifier-core/src/index.ts', 'export const v = 2;\n'],
    ['packages/runner-controller/package.json', '{"name":"fake","version":"9"}\n'],
    ['package.json', '{"name":"fake-root","private":true,"scripts":{"x":"y"}}\n'],
    ['package-lock.json', '{"lockfileVersion":3,"packages":{"node_modules/canonicalize":{"version":"5.1.0"},"node_modules/typescript":{"version":"5.9.4"}}}\n'],
    ['prep-policy.json', '{"schemaVersion":1,"phase":"other"}\n'],
    ['node_modules/canonicalize/lib/canonicalize.js', 'export default () => "x";\n'],
    ['packages/verifier-core/src/deep/new-gate.ts', 'export const g = 1;\n'],
  ];
  const seen = new Set([base]);
  for (const [file, text] of changes) {
    const full = path.join(r.repo, ...file.split('/'));
    const before = fs.existsSync(full) ? fs.readFileSync(full) : undefined;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    const d = digestOf(r.repo);
    assert.ok(!seen.has(d), file);
    seen.add(d);
    if (before === undefined) fs.rmSync(full);
    else fs.writeFileSync(full, before);
    assert.equal(digestOf(r.repo), base, `restored ${file}`);
  }
});

test('WP5 manifest v2: missing files, unexpected files, links, dependency drift and lock mismatch fail closed', (t) => {
  const r = fakeRepo(t);
  const file = (p: string) => path.join(r.repo, ...p.split('/'));
  for (const f of INTEGRITY_FILES) {
    const keep = fs.readFileSync(file(f));
    fs.rmSync(file(f));
    assert.notEqual(ruleOf(r.repo), 'OK', f);
    fs.writeFileSync(file(f), keep);
  }
  assert.equal(ruleOf(r.repo), 'OK');
  fs.writeFileSync(file('packages/runner-controller/src/.DS_Store'), 'x');
  assert.equal(ruleOf(r.repo), 'integrity_unexpected_file');
  fs.rmSync(file('packages/runner-controller/src/.DS_Store'));
  fs.writeFileSync(file('packages/verifier-core/src/helper.js'), 'x');
  assert.equal(ruleOf(r.repo), 'integrity_unexpected_file');
  fs.rmSync(file('packages/verifier-core/src/helper.js'));
  fs.symlinkSync(file('package.json'), file('packages/runner-controller/src/link.ts'));
  assert.equal(ruleOf(r.repo), 'integrity_tree_unreadable_or_has_link');
  fs.rmSync(file('packages/runner-controller/src/link.ts'));
  // Workspace link pointing elsewhere, or replaced by a directory.
  const link = file('node_modules/@phantom-repro/verifier-core');
  fs.rmSync(link);
  fs.symlinkSync('../../packages/runner-controller', link);
  assert.equal(ruleOf(r.repo), 'workspace_link_target_mismatch');
  fs.rmSync(link);
  fs.mkdirSync(link);
  assert.equal(ruleOf(r.repo), 'workspace_link_not_a_link');
  fs.rmSync(link, { recursive: true });
  assert.equal(ruleOf(r.repo), 'workspace_link_missing');
  fs.symlinkSync('../../packages/verifier-core', link);
  assert.equal(ruleOf(r.repo), 'OK');
  // Installed dependency differs from the lockfile; declared dependency differs from the lockfile.
  const dep = file('node_modules/canonicalize/package.json');
  fs.writeFileSync(dep, '{"name":"canonicalize","version":"5.2.0"}\n');
  assert.equal(ruleOf(r.repo), 'dependency_drift');
  fs.writeFileSync(dep, '{"name":"canonicalize","version":"5.1.0"}\n');
  const declaring = file('packages/verifier-core/package.json');
  fs.writeFileSync(declaring, '{"name":"fake-verifier","dependencies":{"canonicalize":"^5.1.0"}}\n');
  assert.equal(ruleOf(r.repo), 'dependency_lock_mismatch');
  fs.writeFileSync(declaring, '{"name":"fake-verifier","dependencies":{"canonicalize":"5.1.0"}}\n');
  fs.writeFileSync(file('package-lock.json'), '{"lockfileVersion":2,"packages":{}}\n');
  assert.equal(ruleOf(r.repo), 'lockfile_unreadable_or_unsupported');
  // A linked parent directory of a tree is refused.
  const real = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-rc-elsewhere-')));
  t.after(() => fs.rmSync(real, { recursive: true, force: true }));
  fs.renameSync(file('packages/verifier-core/src'), path.join(real, 'src'));
  fs.symlinkSync(path.join(real, 'src'), file('packages/verifier-core/src'));
  assert.equal(ruleOf(r.repo), 'integrity_tree_unreadable_or_has_link');
});

test('WP5 manifest v2: verification fails closed on v1, unknown formats and tampered digests (no fallback)', (t) => {
  const r = fakeRepo(t);
  const d = digestOf(r.repo);
  assert.deepEqual(verifyExecutionIntegrity(r.repo, d), { ok: true });
  assert.deepEqual(verifyExecutionIntegrity(r.repo, `${d.slice(0, -1)}${d.endsWith('0') ? '1' : '0'}`), { ok: false, rule: 'integrity_digest_mismatch' });
  const v1 = computeCodeDigest(r.pkg);
  assert.ok(v1.ok);
  assert.deepEqual(verifyExecutionIntegrity(r.repo, v1.digest), { ok: false, rule: 'integrity_digest_v1_not_accepted' });
  for (const bad of ['eim-v3:sha256:' + '0'.repeat(64), 'eim-v2:sha512:' + '0'.repeat(64), d.toUpperCase(), '', undefined, 42])
    assert.deepEqual(verifyExecutionIntegrity(r.repo, bad), { ok: false, rule: 'integrity_digest_format_unknown' }, String(bad));
  assert.deepEqual(parseIntegrityDigest(d), { version: 2 });
});

test('WP5 snapshot: HEAD + v2 manifest; before / after consistency detects drift of any covered artifact', (t) => {
  const r = fakeRepo(t);
  const a = snapshotExecutionContext(r.repo);
  assert.ok(a.ok && a.snapshot.codeDigest.startsWith('eim-v2:'));
  fs.writeFileSync(path.join(r.repo, 'packages', 'verifier-core', 'src', 'index.ts'), 'export const v = 3;\n');
  const b = snapshotExecutionContext(r.repo);
  assert.ok(a.ok && b.ok && b.snapshot.headSha === a.snapshot.headSha && !sameSnapshot(a.snapshot, b.snapshot));
});
