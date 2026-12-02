// Security boundary of the generator package itself:
//   - imports of src/ and test/ are limited to fixed lists (no process, network, worker or VM module);
//   - no src/ or test/ file names a fixture or an output path as a module;
//   - at run time, the whole pipeline (prepare, generate, write, read, admit) loads no module: in particular no
//     generated Candidate file and no reference fixture is imported or evaluated (checked with a module resolve hook);
//   - every admission record keeps executionPermission NOT_GRANTED and runtime / behaviour NOT_PROVEN.
// The repository-level scan in tools/prep/check.test.mjs additionally rejects process, network, dynamic code,
// environment, home-directory and protected-path tokens in every code file of this package.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { FIXTURES_ROOT, admit, generate, readArtifact, writeArtifact } from '../src/index.ts';
import { CODE_DIGEST, PACKAGE_ROOT, generator, policy, prepared, tempDir, unwrap } from './support.ts';

const SRC_IMPORTS = new Set(['node:fs', 'node:os', 'node:path', 'node:url', 'node:crypto', 'node:module', '../../verifier-core/src/index.ts']);
const TEST_IMPORTS = new Set([...SRC_IMPORTS, 'node:test', 'node:assert/strict', '../src/index.ts', '../src/fixture-io.ts']);

const files = (dir: string) => fs.readdirSync(path.join(PACKAGE_ROOT, dir)).filter((f) => f.endsWith('.ts')).sort().map((f) => path.join(PACKAGE_ROOT, dir, f));
const specifiers = (source: string) => [
  ...[...source.matchAll(/^\s*(?:import|export)\s[^'";]*?from\s+'([^']+)'/gm)].map((m) => m[1]!),
  ...[...source.matchAll(/^\s*import\s+'([^']+)'/gm)].map((m) => m[1]!),
];

test('src/ imports only node:fs, node:os, node:path, node:url, node:crypto, node:module, the Verifier public API and its own modules', () => {
  const list = files('src');
  assert.ok(list.length >= 14);
  for (const file of list)
    for (const s of specifiers(fs.readFileSync(file, 'utf8')))
      assert.ok(SRC_IMPORTS.has(s) || /^\.\/[a-z-]+\.ts$/.test(s), `${path.basename(file)}: ${s}`);
});

test('test/ imports only the test runner, assert, the same built-ins, the Verifier public API, the package and its helpers', () => {
  for (const file of files('test'))
    for (const s of specifiers(fs.readFileSync(file, 'utf8')))
      assert.ok(TEST_IMPORTS.has(s) || /^\.\/[a-z-]+\.ts$/.test(s), `${path.basename(file)}: ${s}`);
});

test('no module specifier in src/ or test/ names a fixture, the reference, a .mjs/.js file or an output directory', () => {
  for (const file of [...files('src'), ...files('test')])
    for (const s of specifiers(fs.readFileSync(file, 'utf8')))
      // Own TypeScript modules (./x.ts, ../src/x.ts) are code of this package; everything else must not look like data.
      assert.ok(/^(\.\/|\.\.\/src\/)[a-z-]+\.ts$/.test(s) || !/fixtures|reference|\.m?js$|\.json$|candidate|tmp/.test(s), `${path.basename(file)}: ${s}`);
});

test('the package has no package.json, no node_modules, no symlink and no executable file', () => {
  assert.equal(fs.existsSync(path.join(PACKAGE_ROOT, 'package.json')), false);
  assert.equal(fs.existsSync(path.join(PACKAGE_ROOT, 'node_modules')), false);
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      assert.ok(!entry.isSymbolicLink(), p);
      if (entry.isDirectory()) walk(p);
      else assert.equal(fs.statSync(p).mode & 0o111, 0, p);
    }
  };
  walk(PACKAGE_ROOT);
});

test('the full pipeline loads no module: no generated Candidate and no reference fixture is imported or evaluated', (t) => {
  const resolved: string[] = [];
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context);
      resolved.push(result.url);
      return result;
    },
  });
  try {
    // Control: the hook sees resolutions made while it is registered (import.meta.resolve resolves without loading).
    import.meta.resolve('../src/index.ts');
    assert.equal(resolved.length, 1);
    resolved.length = 0;
    const p = prepared();
    const artifact = unwrap(generate(p, generator, CODE_DIGEST));
    const dir = tempDir(t);
    unwrap(writeArtifact(artifact, dir));
    const loaded = unwrap(readArtifact(dir, policy));
    const record = admit(p, loaded, generator, CODE_DIGEST);
    assert.equal(record.decision, 'ADMITTED');
  } finally {
    hooks.deregister();
  }
  const tmp = fs.realpathSync(os.tmpdir());
  const fixtures = fs.realpathSync(FIXTURES_ROOT);
  const offending = resolved.filter((url) => url.startsWith('file:') && [tmp, os.tmpdir(), fixtures].some((root) => fileURLToPath(url).startsWith(root)));
  assert.deepEqual(offending, []);
  assert.deepEqual(resolved, []);
});

test('admission never grants execution, whatever the decision', () => {
  const p = prepared();
  const good = unwrap(generate(p, generator, CODE_DIGEST));
  const records = [admit(p, good, generator, CODE_DIGEST), admit(p, { ...good, manifestDigest: `sha256:${'0'.repeat(64)}` }, generator, CODE_DIGEST),
    admit(p, good, { ...generator, identity: { ...generator.identity, kind: 'model_assisted' } }, CODE_DIGEST)];
  assert.deepEqual(records.map((r) => r.decision), ['ADMITTED', 'REJECTED', 'REJECTED']);
  assert.ok(records[2]!.failures.some((f) => f.code === 'unsupported_generator_kind'));
  for (const r of records) {
    assert.equal(r.executionPermission, 'NOT_GRANTED');
    assert.equal(r.properties.runtimeIndependence.status, 'NOT_PROVEN');
    assert.equal(r.properties.behavioralEquivalence.status, 'NOT_PROVEN');
    assert.equal(r.synthetic, true);
    assert.ok(!JSON.stringify(r).includes('"measured"') && !JSON.stringify(r).includes('REAL_OS_VERIFIED'));
  }
});

test('a model-assisted generator kind is refused by generate() in Stage 1 (no model connectivity exists in this package)', () => {
  const p = prepared();
  const model = { ...generator, identity: { ...generator.identity, kind: 'model_assisted' as const } };
  const outcome = generate(p, model, CODE_DIGEST);
  assert.equal(outcome.ok, false);
  assert.ok(!outcome.ok && outcome.failures[0]!.code === 'unsupported_generator_kind');
});
