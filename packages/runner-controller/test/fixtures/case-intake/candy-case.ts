// HD-0023 T1 test support: the synthetic candy-counter Case Package v1. The manifest is case-package.json; the bytes of
// every part are read (read only) from the existing Candidate Generator reference fixture named in file-sources.json.
// Nothing is copied, executed, imported or evaluated. Every helper returns fresh copies, so a test may edit them.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeArtifactDigest } from '@phantom-repro/verifier-core';
import { CASE_PART_PREFIXES, intakeCasePackage, type CaseFileInput, type CaseIntake, type CaseIntakeResult } from '../../../src/case-intake.ts';
import type { FourCellPlanLimits } from '../../../src/four-cell-plan.ts';
import { packageArtifactDigest } from '../../../../candidate-generator/src/reference.ts';
import { buildDependencyTree } from '../../../src/candidate-dependency-tree.ts';
import * as gen from '../../../../candidate-generator/src/index.ts';

export type Json = Record<string, any>;

const here = path.dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = path.resolve(here, '../../../../..');
const CASE_DIR = path.join(here, 'candy-counter');
const MANIFEST_TEXT = fs.readFileSync(path.join(CASE_DIR, 'case-package.json'), 'utf8');
const PARTS = JSON.parse(fs.readFileSync(path.join(CASE_DIR, 'file-sources.json'), 'utf8')).parts as Record<string, string>;

export const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
export const utf8 = (s: string) => new TextEncoder().encode(s);
export const CANARY = 'PHANTOM-CANARY-7f3a';

export interface CaseInput {
  manifest: Json;
  files: CaseFileInput[];
}

const BYTES = (() => {
  const m = JSON.parse(MANIFEST_TEXT) as Json;
  const out = new Map<string, Uint8Array>();
  const read = (prefix: string, list: Json[]) => {
    const dir = PARTS[prefix];
    if (dir === undefined) throw new Error('fixture_part_unknown');
    for (const f of list) out.set(`${prefix}${f.path}`, new Uint8Array(fs.readFileSync(path.join(repositoryRoot, dir, f.path))));
  };
  read(CASE_PART_PREFIXES.application, m.application.files);
  read(CASE_PART_PREFIXES.before, m.dependencies.before.files);
  read(CASE_PART_PREFIXES.after, m.dependencies.after.files);
  return out;
})();

export function candyInput(): CaseInput {
  return { manifest: JSON.parse(MANIFEST_TEXT) as Json, files: [...BYTES].map(([p, b]) => ({ path: p, bytes: new Uint8Array(b) })) };
}

export function seal(artifact: Json): Json {
  const { digest: _old, ...rest } = artifact;
  const r = computeArtifactDigest(rest);
  if (!r.ok) throw new Error('fixture_not_digestible');
  return { ...rest, digest: r.value };
}

// The generator's fixture package listing rule (candidate-generator packageArtifactDigest), for edited dependency sides.
export function fixturePackageDigest(name: string, version: string, files: readonly { path: string; sha256: string }[]): string {
  return packageArtifactDigest(name, version, files);
}

const partOf = (full: string): { listing: (m: Json) => Json[]; rel: string; dep?: 'before' | 'after' } => {
  if (full.startsWith(CASE_PART_PREFIXES.application)) return { listing: (m) => m.application.files, rel: full.slice(CASE_PART_PREFIXES.application.length) };
  if (full.startsWith(CASE_PART_PREFIXES.before)) return { listing: (m) => m.dependencies.before.files, rel: full.slice(CASE_PART_PREFIXES.before.length), dep: 'before' };
  if (full.startsWith(CASE_PART_PREFIXES.after)) return { listing: (m) => m.dependencies.after.files, rel: full.slice(CASE_PART_PREFIXES.after.length), dep: 'after' };
  throw new Error('fixture_part_unknown');
};

// Replaces (or adds) one file consistently: the bytes, the manifest listing (sha256, size) and, for a dependency side,
// its fixture package digest. Removing is `bytes === undefined`.
export function putFile(c: CaseInput, full: string, bytes: Uint8Array | undefined): void {
  const part = partOf(full);
  const listing = part.listing(c.manifest);
  const i = listing.findIndex((f) => f.path === part.rel);
  const fi = c.files.findIndex((f) => f.path === full);
  if (bytes === undefined) {
    if (i >= 0) listing.splice(i, 1);
    if (fi >= 0) c.files.splice(fi, 1);
  } else {
    const entry = { path: part.rel, sha256: sha256Hex(bytes), size: bytes.length };
    if (i >= 0) listing[i] = entry;
    else listing.push(entry);
    if (fi >= 0) c.files[fi] = { path: full, bytes };
    else c.files.push({ path: full, bytes });
  }
  if (part.dep !== undefined) {
    const d = c.manifest.dependencies[part.dep];
    d.fixturePackageDigest = fixturePackageDigest(d.name, d.version, d.files);
  }
}

// After a dependency side was edited: pin the ChangeSet sides and the contract to the new TargetArtifactManifest
// digests (existing Runner rule, candidate-dependency-tree.ts) and re-seal both artifacts.
export function repin(c: CaseInput): void {
  const digest = (side: 'before' | 'after') => {
    const d = c.manifest.dependencies[side];
    const prefix = side === 'before' ? CASE_PART_PREFIXES.before : CASE_PART_PREFIXES.after;
    const files = (d.files as Json[]).map((f) => ({ path: f.path as string, bytes: c.files.find((x) => x.path === `${prefix}${f.path}`)!.bytes, executable: false }));
    const tree = buildDependencyTree({ packageName: d.name, packageVersion: d.version, source: { kind: 'synthetic_fixture', referenceId: c.manifest.source.referenceId, fixturePackageDigest: d.fixturePackageDigest }, files });
    if (!tree.ok) throw new Error('fixture_tree_invalid');
    return tree.targetArtifactDigest;
  };
  c.manifest.changeSet = seal({ ...c.manifest.changeSet, beforeArtifactDigest: digest('before'), afterArtifactDigest: digest('after') });
  const k = c.manifest.reproContract;
  k.targetDependencies[0].artifactDigest = digest('before');
  c.manifest.reproContract = seal(k);
}

export function fileText(c: CaseInput, full: string): string {
  const f = c.files.find((x) => x.path === full);
  if (f === undefined) throw new Error('fixture_file_missing');
  return new TextDecoder().decode(f.bytes);
}

export function editJsonFile(c: CaseInput, full: string, edit: (j: Json) => void): void {
  const j = JSON.parse(fileText(c, full)) as Json;
  edit(j);
  putFile(c, full, utf8(JSON.stringify(j)));
}

export function intake(c: CaseInput = candyInput()): CaseIntakeResult {
  return intakeCasePackage(c);
}

export function candyIntake(c: CaseInput = candyInput()): CaseIntake {
  const r = intakeCasePackage(c);
  if (!r.ok) throw new Error(`candy intake failed: ${JSON.stringify(r.errors)}`);
  return r.intake;
}

// Synthetic limits (the Stage 2A test values of candidate-fixtures.ts): 24 trials, 6000 ms per trial.
export const LIMITS: FourCellPlanLimits = Object.freeze({ trialWallMs: 5000, graceMs: 1000, stdoutBytes: 65536, stderrBytes: 65536, memoryMiB: 512, pids: 128, diskMiB: 64, cpuPercent: 100, maxVms: 24, maxTrials: 24, runBudgetMs: 144000 });

// T2: the Phantom Engine on an intake. The generator code digest is computed from its source, as the Stage 1 tests do.
const GEN_SRC = path.join(repositoryRoot, 'packages/candidate-generator/src');
export const GENERATOR_CODE_DIGEST = gen.sourceTreeDigest(fs.readdirSync(GEN_SRC).filter((f) => f.endsWith('.ts')).sort()
  .map((f) => ({ path: `src/${f}`, bytes: new Uint8Array(fs.readFileSync(path.join(GEN_SRC, f))) })));
const POLICY = (() => {
  const r = gen.loadStaticPolicyFromFixtures();
  if (!r.ok) throw new Error('generator_policy_not_loaded');
  return r.value;
})();

export function candyPhantoms(i: CaseIntake): gen.PhantomPair {
  const r = gen.generatePhantomPair({ intake: i, policy: POLICY, codeDigest: GENERATOR_CODE_DIGEST });
  if (!r.ok) throw new Error(`candy phantoms failed: ${JSON.stringify(r.failures.map((f) => [f.code, f.location]))}`);
  return r.value;
}
