// HD-0023 T4: fixture-io initialises without throwing (CommonJS bundles) and keeps its fixtures root in source runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FIXTURES_ROOT, acceptInputRoot } from '../src/fixture-io.ts';
import { PACKAGE_ROOT } from './support.ts';

test('T4 fixture-io: in a source run FIXTURES_ROOT is still packages/candidate-generator/fixtures and is accepted', () => {
  assert.equal(FIXTURES_ROOT, path.join(PACKAGE_ROOT, 'fixtures'));
  assert.equal(acceptInputRoot(FIXTURES_ROOT), fs.realpathSync(FIXTURES_ROOT));
});

test('T4 fixture-io: the fallback root of a bundle without a file module URL is refused (fail-closed), never resolved against the cwd', () => {
  assert.throws(() => acceptInputRoot(''), (e: any) => e.failure?.code === 'input_root_refused');
  // The module computes the root inside a guarded function; nothing at initialisation can throw.
  const src = fs.readFileSync(path.join(PACKAGE_ROOT, 'src/fixture-io.ts'), 'utf8');
  assert.match(src, /export const FIXTURES_ROOT = moduleFixturesRoot\(\);/);
  assert.match(src, /if \(typeof url !== 'string' \|\| !url\.startsWith\('file:'\)\) return '';/);
  assert.equal((src.match(/import\.meta/g) ?? []).length, 1);
});
