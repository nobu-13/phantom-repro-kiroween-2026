// Reference-copy and normalized-token similarity rejection. Copies are built at test time from the reference text
// (read as data) and given to admission as Candidate files; nothing is executed.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  admit,
  assembleCandidateArtifact,
  assessSimilarity,
  generate,
  longestCommonRun,
  structuralStream,
  tokenize,
  type CandidateGenerator,
  type GeneratedFile,
} from '../src/index.ts';
import { CODE_DIGEST, generator, policy, prepared, reference, text, unwrap } from './support.ts';

const consumer = text(reference.files.find((f) => f.path === 'consumer/trick-or-treat-tally.js')!.bytes);
const library = text(reference.files.find((f) => f.path === 'lib/candy-counter-1.1.0/index.js')!.bytes);

// Renames identifiers, changes strings, removes comments and changes layout: the normalized stream stays the same.
function disguise(source: string): string {
  return source
    .split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
    .replace(/\btallyBag\b/g, 'countSack').replace(/\bcounter\b/g, 'meter').replace(/\bitem\b/g, 'piece').replace(/\bbag\b/g, 'sack')
    .replace(/\berror\b/g, 'problem').replace(/'ok'/g, "'fine'")
    .replace(/\n\s*/g, '\n    ').replace(/ \{/g, '{');
}

function copying(entryText: (base: string) => string, origin: GeneratedFile['origin'] = 'generated'): CandidateGenerator {
  return {
    identity: generator.identity,
    generate: (spec) => {
      const base = generator.generate(spec);
      return { ...base, files: base.files.map((f) => (f.path === spec.candidate.entrypoint ? { ...f, text: entryText(f.text), origin } : f)) };
    },
  };
}

function admitWith(g: CandidateGenerator) {
  const p = prepared();
  const artifact = assembleCandidateArtifact(p, g.generate(p.spec), g.identity, CODE_DIGEST);
  return admit(p, artifact, g, CODE_DIGEST);
}

const codes = (r: ReturnType<typeof admitWith>) => r.failures.map((f) => f.code);

test('longestCommonRun finds the longest contiguous shared run', () => {
  assert.equal(longestCommonRun(['a', 'b', 'c', 'd'], ['x', 'b', 'c', 'y']).length, 2);
  assert.equal(longestCommonRun([], ['a']).length, 0);
  assert.equal(longestCommonRun(['a', 'a', 'a'], ['a', 'a']).length, 2);
});

test('the disguised copy has the same normalized token stream as the reference consumer', () => {
  const a = structuralStream(tokenize(consumer, 'consumer'));
  const b = structuralStream(tokenize(disguise(consumer), 'copy'));
  assert.deepEqual(b, a);
  assert.ok(a.length > 60);
});

test('generated Candidate: shared runs stay below both windows and are reported as evidence', () => {
  const record = admitWith(generator);
  assert.equal(record.decision, 'ADMITTED');
  const sim = record.staticEvidence.similarity!;
  assert.equal(sim.literalWindowTokens, 24);
  assert.equal(sim.structuralWindowTokens, 24);
  const entry = sim.files.find((f) => f.path === 'src/phantom-tally.mjs')!;
  assert.equal(entry.identicalTo, null);
  assert.ok(entry.maxLiteralRun!.length < 24 && entry.maxStructuralRun!.length < 24);
  // Fixed evidence values for the fixture: a template change that moves closer to the reference shows up here.
  // Generator 1.1.0 against the H-12 reference (2026-11-09; previously 7 / 14 against trick-or-treat-tally.js).
  assert.equal(entry.maxLiteralRun!.length, 10);
  assert.equal(entry.maxStructuralRun!.length, 15);
  assert.equal(entry.maxStructuralRun!.referencePath, 'consumer/run-scenario.js');
  for (const f of sim.files) assert.equal(f.identicalTo, null, f.path);
});

test('byte-identical copy of a reference file is rejected (reference_file_copy), whatever its declared origin', () => {
  for (const origin of ['generated', 'contract_fixture'] as const) {
    const r = admitWith(copying(() => consumer, origin));
    assert.equal(r.decision, 'REJECTED');
    assert.ok(codes(r).includes('reference_file_copy'), origin);
  }
  const lib = admitWith(copying(() => library));
  assert.ok(codes(lib).includes('reference_file_copy'));
});

test('renamed, re-laid-out copy without comments is rejected (reference_structure_copy)', () => {
  const r = admitWith(copying(() => disguise(consumer)));
  assert.equal(r.decision, 'REJECTED');
  assert.ok(codes(r).includes('reference_structure_copy'));
  assert.ok(!codes(r).includes('reference_file_copy'));
  assert.equal(r.properties.structuralIndependence.status, 'FAILED');
});

test('a partial copy (the consumer function body) appended to the generated module is rejected', () => {
  const start = consumer.indexOf('export function tallyBag');
  const body = disguise(consumer.slice(start));
  const r = admitWith(copying((base) => `${base}\n${body}\n`));
  assert.ok(codes(r).includes('reference_structure_copy'));
});

test('a literal copy of reference data inside generated JSON is rejected (reference_token_copy)', () => {
  const p = prepared();
  const summary = (reference.definition as unknown as { packages: unknown[] }).packages;
  const g: CandidateGenerator = {
    identity: generator.identity,
    generate: (spec) => {
      const base = generator.generate(spec);
      return { ...base, files: [...base.files, { path: 'data/copied.json', text: `${JSON.stringify(summary, null, 2)}\n`, origin: 'generated', trace: { ruleId: 'test', specItems: ['test'], contractRefs: [] } }] };
    },
  };
  const r = admit(p, assembleCandidateArtifact(p, g.generate(p.spec), g.identity, CODE_DIGEST), g, CODE_DIGEST);
  assert.ok(r.failures.some((f) => f.code === 'reference_token_copy'));
});

test('contract_fixture origin cannot launder a copy: its bytes must equal the bound contract data', () => {
  const g: CandidateGenerator = {
    identity: generator.identity,
    generate: (spec) => {
      const base = generator.generate(spec);
      // Generator 1.1.0 emits no contract_fixture file: add one that is not the bound contract data.
      return { ...base, files: [...base.files, { path: 'scenarios/laundered.json', text: `${JSON.stringify(['changed'])}\n`, origin: 'contract_fixture' as const, trace: { ruleId: 'test', specItems: ['test'], contractRefs: [] } }] };
    },
  };
  const p = prepared();
  // Admission with the honest generator as the regeneration reference.
  const r = admit(p, assembleCandidateArtifact(p, g.generate(p.spec), g.identity, CODE_DIGEST), generator, CODE_DIGEST);
  assert.ok(r.failures.some((f) => f.code === 'contract_fixture_mismatch'));
  assert.equal(r.decision, 'REJECTED');
});

test('the similarity checker reports on files it was not asked to token-check only by byte identity', () => {
  const a = unwrap(generate(prepared(), generator, CODE_DIGEST));
  const report = assessSimilarity(a.files, new Set(), reference.files, policy);
  assert.deepEqual(report.failures, []);
  for (const f of report.files) assert.equal(f.maxLiteralRun, null);
});
