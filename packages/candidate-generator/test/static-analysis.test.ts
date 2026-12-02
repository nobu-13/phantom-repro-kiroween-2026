// Static import and dependency validation of Candidate files: forbidden imports, undeclared dependencies, forbidden
// constructs, path literals and unsupported syntax. Vectors are JSON data (test/vectors/static-vectors.json).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { admit, analyseCandidateFiles, assembleCandidateArtifact, generate, type CandidateGenerator, type GeneratedSourceSet } from '../src/index.ts';
import { CODE_DIGEST, PACKAGE_ROOT, generator, policy, prepared, unwrap } from './support.ts';

interface Vector { name: string; files: Record<string, string | { bytesHex: string }>; expect?: string }
const VECTORS = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'test/vectors/static-vectors.json'), 'utf8')) as { vectors: Vector[]; clean: Vector[] };
const DECLARED = new Map([['candy-counter', '1.0.0']]);
const enc = new TextEncoder();

function filesWith(overlay: Vector['files']) {
  const base = unwrap(generate(prepared(), generator, CODE_DIGEST)).files.map((f) => ({ path: f.path, bytes: f.bytes }));
  const map = new Map(base.map((f) => [f.path, f.bytes] as const));
  for (const [p, content] of Object.entries(overlay))
    map.set(p, typeof content === 'string' ? enc.encode(content) : Uint8Array.from(Buffer.from(content.bytesHex, 'hex')));
  return [...map.entries()].map(([p, bytes]) => ({ path: p, bytes }));
}

test('the generated Candidate passes the static reader: imports are two allowed built-ins, the pinned dependency and nothing else', () => {
  const a = unwrap(generate(prepared(), generator, CODE_DIGEST));
  const analysis = analyseCandidateFiles(a.files, policy, DECLARED);
  assert.deepEqual(analysis.failures, []);
  assert.deepEqual(analysis.packages, ['candy-counter']);
  assert.deepEqual(analysis.builtins, ['node:fs', 'node:url']);
  assert.deepEqual(analysis.imports.map((i) => [i.file, i.specifier, i.kind]), [
    ['src/phantom-tally.mjs', 'node:fs', 'builtin'], ['src/phantom-tally.mjs', 'node:url', 'builtin'], ['src/phantom-tally.mjs', 'candy-counter', 'package'],
  ]);
});

test(`every negative vector is rejected with its code (${VECTORS.vectors.length} vectors)`, () => {
  assert.ok(VECTORS.vectors.length >= 60);
  for (const v of VECTORS.vectors) {
    const analysis = analyseCandidateFiles(filesWith(v.files), policy, DECLARED);
    const codes: string[] = analysis.failures.map((f) => f.code);
    assert.ok(codes.includes(v.expect!), `${v.name}: expected ${v.expect}, got ${JSON.stringify(codes)}`);
    // Locations name the file (and line), never the offending text.
    for (const f of analysis.failures) assert.ok(f.location.length < 200 && !f.location.includes('\n'), v.name);
  }
});

test('clean vectors produce no failure', () => {
  for (const v of VECTORS.clean) assert.deepEqual(analyseCandidateFiles(filesWith(v.files), policy, DECLARED).failures, [], v.name);
});

test('a Candidate with a forbidden import or an undeclared dependency is REJECTED at admission, never executable', () => {
  const p = prepared();
  for (const v of VECTORS.vectors.filter((x) => ['forbidden_import', 'undeclared_dependency', 'forbidden_construct'].includes(x.expect!)).slice(0, 12)) {
    // A deterministic generator that adds the vector files: admission is reproducible but the static checks fail.
    const extra = Object.entries(v.files).map(([p2, c]) => ({ path: p2, text: typeof c === 'string' ? c : '', origin: 'generated' as const, trace: { ruleId: 'test-vector', specItems: ['test'], contractRefs: [] } }));
    const bad: CandidateGenerator = {
      identity: generator.identity,
      generate: (spec): GeneratedSourceSet => {
        const base = generator.generate(spec);
        return { ...base, files: [...base.files.filter((f) => !Object.hasOwn(v.files, f.path)), ...extra] };
      },
    };
    const artifact = assembleCandidateArtifact(p, bad.generate(p.spec), bad.identity, CODE_DIGEST);
    const record = admit(p, artifact, bad, CODE_DIGEST);
    assert.equal(record.decision, 'REJECTED', v.name);
    assert.equal(record.executionPermission, 'NOT_GRANTED', v.name);
    assert.equal(record.properties.structuralIndependence.status, 'FAILED', v.name);
    assert.ok(record.failures.some((f) => f.code === v.expect), v.name);
  }
});
