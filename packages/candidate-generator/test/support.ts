// Test helpers. Reads only packages/candidate-generator (fixtures and own source for the code identity) and writes
// only to fresh directories under the OS temporary directory, removed after each test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { computeArtifactDigest } from '../../verifier-core/src/index.ts';
import {
  FIXTURES_ROOT,
  createDeterministicGenerator,
  loadReferenceFromDirectory,
  loadStaticPolicyFromFixtures,
  prepare,
  sourceTreeDigest,
  type LoadedReference,
  type Outcome,
  type PreparedGeneration,
  type StaticPolicy,
} from '../src/index.ts';

export const PACKAGE_ROOT = path.resolve(FIXTURES_ROOT, '..');
export const REFERENCE_DIR = path.join(FIXTURES_ROOT, 'reference/candy-counter-synthetic');
export const REQUEST_FILE = path.join(FIXTURES_ROOT, 'requests/candy-counter-phantom.request.json');

export function unwrap<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) assert.fail(`unexpected failure: ${JSON.stringify(outcome.failures)}`);
  return outcome.value;
}

export function codesOf(outcome: Outcome<unknown>): string[] {
  return outcome.ok ? [] : outcome.failures.map((f) => f.code);
}

export const policy: StaticPolicy = unwrap(loadStaticPolicyFromFixtures());
export const reference: LoadedReference = unwrap(loadReferenceFromDirectory(REFERENCE_DIR, policy));
export const requestBytes = new Uint8Array(fs.readFileSync(REQUEST_FILE));
export const requestJson = (): Record<string, any> => JSON.parse(new TextDecoder().decode(requestBytes));
export const generator = createDeterministicGenerator();

// Code identity of the generator: the digest of its own src/*.ts files, computed here (the generator never reads its
// own source).
export function codeDigest(): string {
  const dir = path.join(PACKAGE_ROOT, 'src');
  const entries = fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).sort().map((f) => ({ path: `src/${f}`, bytes: new Uint8Array(fs.readFileSync(path.join(dir, f))) }));
  return sourceTreeDigest(entries);
}

export const CODE_DIGEST = codeDigest();

export function prepared(bytes: Uint8Array = requestBytes, ref: LoadedReference = reference): PreparedGeneration {
  return unwrap(prepare(bytes, ref, policy));
}

// Recomputes the Task A self digest after a test changed an artifact, so the change reaches the cross-checks instead
// of failing Task A validation first.
export function reseal(artifact: Record<string, any>): void {
  artifact.digest = `sha256:${'0'.repeat(64)}`;
  const result = computeArtifactDigest(artifact);
  if (!result.ok) assert.fail('artifact not digestible');
  artifact.digest = result.value;
}

export function bytesOf(json: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(json, null, 2));
}

export function mutated(fn: (request: Record<string, any>) => void): Uint8Array {
  const r = requestJson();
  fn(r);
  return bytesOf(r);
}

export function tempDir(t: TestContext, prefix = 'phantom-generator-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Copies a fixture directory into a fresh temporary directory (regular files only).
export function copyTree(t: TestContext, source: string): string {
  const dir = tempDir(t);
  fs.cpSync(source, dir, { recursive: true });
  return dir;
}

export function readTreeBytes(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (abs: string, rel: string) => {
    for (const name of fs.readdirSync(abs).sort()) {
      const a = path.join(abs, name);
      const r = rel ? `${rel}/${name}` : name;
      if (fs.lstatSync(a).isDirectory()) walk(a, r);
      else out.set(r, fs.readFileSync(a));
    }
  };
  walk(dir, '');
  return out;
}

export const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
