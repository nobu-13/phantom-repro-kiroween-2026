// Fixtures for the B2 pre-smoke hardening tests. Everything is synthetic: throw-away Ed25519 keys generated per test
// process (never a real trust anchor), fake repositories with hand-written .git files, private roots in fresh OS
// temporary directories. Nothing here starts a program or touches the network.
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { HUMAN_AUTHORIZATION_FORMAT, LIMA_VERSION, NODE_RUNTIME_PIN, PRIVATE_ROOT_TEST_DIR_PREFIX, authorizationSigningBytes, type AuthorizationEnvelope, type AuthorizationPayload, type TrustAnchor } from '../../src/index.ts';

// A fixed synthetic "trusted" clock reading for tests (not a real clock).
export const NOW = 1_800_000_000_000;
export const HOUR = 3_600_000;

export function tempDir(t: TestContext, prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  fs.chmodSync(dir, 0o700);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function privateRoot(t: TestContext): string {
  return tempDir(t, PRIVATE_ROOT_TEST_DIR_PREFIX);
}

export interface FakeRepo {
  readonly repo: string;
  readonly pkg: string;
  readonly head: string;
}

// A repository with .git/HEAD -> refs/heads/main (loose ref) and the layout of the Execution Integrity Manifest v2:
// runner-controller and verifier-core (src/ + package.json), root package.json / package-lock.json / prep-policy.json,
// the third-party runtime dependency canonicalize (node_modules) and the verifier-core workspace link. All synthetic.
export function fakeRepo(t: TestContext, head = 'a'.repeat(40)): FakeRepo {
  const repo = tempDir(t, 'phantom-rc-fake-repo-');
  const write = (relative: string, text: string) => {
    const file = path.join(repo, ...relative.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  write('.git/HEAD', 'ref: refs/heads/main\n');
  write('.git/refs/heads/main', `${head}\n`);
  write('package.json', '{"name":"fake-root","private":true}\n');
  write('package-lock.json', `${JSON.stringify({ name: 'fake-root', lockfileVersion: 3, packages: { 'node_modules/canonicalize': { version: '5.1.0' }, 'node_modules/typescript': { version: '5.9.3' } } })}\n`);
  write('prep-policy.json', '{"schemaVersion":1,"phase":"synthetic"}\n');
  write('packages/runner-controller/package.json', '{"name":"fake"}\n');
  write('packages/runner-controller/src/index.ts', 'export const x = 1;\n');
  write('packages/runner-controller/src/testing/helper.ts', 'export const y = 2;\n');
  write('packages/verifier-core/package.json', '{"name":"fake-verifier","dependencies":{"canonicalize":"5.1.0"}}\n');
  write('packages/verifier-core/src/index.ts', 'export const v = 1;\n');
  write('node_modules/canonicalize/package.json', '{"name":"canonicalize","version":"5.1.0"}\n');
  write('node_modules/canonicalize/lib/canonicalize.js', 'export default () => "";\n');
  fs.mkdirSync(path.join(repo, 'node_modules', '@phantom-repro'), { recursive: true });
  fs.symlinkSync('../../packages/verifier-core', path.join(repo, 'node_modules', '@phantom-repro', 'verifier-core'));
  return { repo, pkg: path.join(repo, 'packages', 'runner-controller'), head };
}

export interface TestKey {
  readonly anchor: TrustAnchor;
  readonly privateKey: KeyObject;
}

export function testKey(keyId = 'test-key-1', validity: { from: number; until: number } = { from: NOW - HOUR, until: NOW + HOUR }): TestKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  return { anchor: Object.freeze({ keyId, publicKeySpkiBase64: spki, validFromEpochMs: validity.from, validUntilEpochMs: validity.until }), privateKey };
}

export const newNonce = () => randomBytes(16).toString('hex');

export function payload(binding: { sha: string; digest: string; root: string }, over: Partial<Record<keyof AuthorizationPayload, unknown>> = {}): AuthorizationPayload {
  return {
    decisionId: 'HD-SYNTHETIC-TEST-ONLY',
    operation: 'B2_SMOKE_1VM',
    scope: 'TASK_B_B2_REAL_SMOKE_1VM_ONLY',
    auditedCommitSha: binding.sha,
    auditedCodeDigest: binding.digest,
    limaVersion: LIMA_VERSION,
    nodePinSha256: NODE_RUNTIME_PIN.sha256,
    maxVms: 1,
    runBudgetMs: 7_200_000,
    privateDataRoot: binding.root,
    nonce: newNonce(),
    notBeforeEpochMs: NOW - HOUR,
    notAfterEpochMs: NOW + HOUR,
    ...over,
  } as AuthorizationPayload;
}

export function signEnvelope(p: unknown, key: TestKey, keyId = key.anchor.keyId): AuthorizationEnvelope {
  const bytes = authorizationSigningBytes(p);
  if (bytes === undefined) throw new Error('payload not canonical');
  return { format: HUMAN_AUTHORIZATION_FORMAT, keyId, payload: p as AuthorizationPayload, signatureBase64: sign(null, bytes, key.privateKey).toString('base64') };
}
