// Stage 2B (HP-03-a follow-up): durable cross-run clock high-water mark in the private run registry. Real registry files
// in fresh OS temporary test roots (hardening fixtures privateRoot / fakeRepo); clock samples are scripted data. No VM,
// Lima, guest, process or network.
import assert from 'node:assert/strict';
import { createHash, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { canonicalJson } from '../src/canonical-digest.ts';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { HostClockAdapter, type HostClockReading } from '../src/host-clock.ts';
import { CLOCK_HEAD_PREFIX, PrivateRunRegistry } from '../src/run-registry.ts';
import { STAGE_2B_APPROVED_LIMITS, STAGE_2B_RUNTIME_IDENTITY, authorizeRuntimeValidationCore, type OperationScopedTrustAnchor, type RuntimeValidationExpected } from '../src/runtime-validation-authorization.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';
import { HOUR, NOW, fakeRepo, privateRoot, testKey } from './support/hardening-fixtures.ts';

const REG = 'registry.jsonl';
function readingAt(epochMs: number, bracketMs = 2): HostClockReading {
  const samples = [{ wallEpochMs: epochMs, monotonicNs: 1_000_000_000n }, { wallEpochMs: epochMs + bracketMs, monotonicNs: 1_000_000_000n + BigInt(bracketMs) * 1_000_000n }];
  const r = new HostClockAdapter({ sample: () => samples.shift() }).read();
  if (!r.ok) assert.fail(r.rule);
  return r.reading;
}
function setup(t: TestContext) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const open = () => PrivateRunRegistry.open({ root, repositoryRoot: repo });
  const heads = () => fs.readdirSync(root).filter((n) => n.startsWith(CLOCK_HEAD_PREFIX)).sort();
  const file = path.join(root, REG);
  const refusesOpen = (rule: string) => assert.throws(open, (e: unknown) => (e as { rule?: string }).rule === rule, rule);
  return { repo, root, open, heads, file, refusesOpen };
}
const initialized = (r: PrivateRunRegistry, at = NOW - 300_000) => {
  const i = r.initializeClock(readingAt(at));
  if (!i.ok) assert.fail(i.rule);
  return i.anchor;
};
const hw = (r: PrivateRunRegistry) => { const c = r.clockState(); return c.initialized ? c.highWaterEpochMs : -1; };

test('first run: the clock must be initialized explicitly, exactly once; nothing clock-bearing is accepted before', (t) => {
  const x = setup(t);
  const r = x.open();
  assert.deepEqual(r.clockState(), { initialized: false });
  assert.deepEqual(r.observeClock(readingAt(NOW)), { ok: false, rule: 'clock_not_initialized' });
  assert.deepEqual(r.beginRun('rv-0', '0'.repeat(32), readingAt(NOW)), { ok: false, rules: ['clock_not_initialized'] });
  assert.deepEqual(r.initializeClock({ source: 'MACOS_HOST_CLOCK', epochMs: NOW, uncertaintyMs: 1 }), { ok: false, rule: 'clock_reading_not_issued' });
  const anchor = initialized(r);
  assert.match(anchor, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(x.heads(), [`${CLOCK_HEAD_PREFIX}000000000000`]);
  assert.equal(fs.statSync(path.join(x.root, x.heads()[0]!)).mode & 0o777, 0o600);
  assert.deepEqual(r.initializeClock(readingAt(NOW)), { ok: false, rule: 'clock_already_initialized' });
  assert.deepEqual(r.audit(), []);
  r.close();
});

test('sequential observations advance the mark; inside the tolerance the mark is kept; a rollback is refused and writes nothing', (t) => {
  const x = setup(t);
  const r = x.open();
  initialized(r, NOW);
  assert.deepEqual(r.observeClock(readingAt(NOW + 5000)), { ok: true, highWaterEpochMs: NOW + 5000 });
  assert.deepEqual(r.observeClock(readingAt(NOW + 4200)), { ok: true, highWaterEpochMs: NOW + 5000 });
  assert.equal(hw(r), NOW + 5000);
  const before = fs.readFileSync(x.file);
  assert.deepEqual(r.observeClock(readingAt(NOW + 3000)), { ok: false, rule: 'clock_rollback_detected' });
  assert.deepEqual(r.beginRun('rv-1', '1'.repeat(32), readingAt(NOW + 3000)), { ok: false, rules: ['clock_rollback_detected'] });
  assert.deepEqual(fs.readFileSync(x.file), before);
  assert.equal(hw(r), NOW + 5000);
  r.close();
  // Across a restart the mark is the same and still refuses the rollback.
  const r2 = x.open();
  assert.equal(hw(r2), NOW + 5000);
  assert.deepEqual(r2.observeClock(readingAt(NOW + 3999)), { ok: false, rule: 'clock_rollback_detected' });
  r2.close();
});

test('a clock jump inside a process is refused by the adapter; elapsed time is monotonic only', () => {
  const samples = [{ wallEpochMs: NOW, monotonicNs: 0n }, { wallEpochMs: NOW, monotonicNs: 1_000_000n }, { wallEpochMs: NOW + 60_000, monotonicNs: 2_000_000_000n }, { wallEpochMs: NOW + 60_000, monotonicNs: 2_001_000_000n }];
  const c = new HostClockAdapter({ sample: () => samples.shift() });
  const a = c.read();
  assert.ok(a.ok);
  const b = c.read();
  assert.ok(!b.ok && b.rule === 'clock_discontinuity');
});

test('registry corruption, truncation, missing state, missing / corrupt / foreign heads and replacement refuse to open', (t) => {
  const x = setup(t);
  const r = x.open();
  const anchor = initialized(r, NOW);
  r.observeClock(readingAt(NOW + 1000));
  const snapshot = fs.readFileSync(x.file);
  r.observeClock(readingAt(NOW + 9000));
  r.close();
  const good = fs.readFileSync(x.file);
  const headName = x.heads()[0]!;
  const head = fs.readFileSync(path.join(x.root, headName));
  const restore = () => {
    fs.writeFileSync(x.file, good, { mode: 0o600 });
    for (const h of x.heads()) fs.unlinkSync(path.join(x.root, h));
    fs.writeFileSync(path.join(x.root, headName), head, { mode: 0o600 });
  };
  // A changed byte breaks the digest chain.
  fs.writeFileSync(x.file, Buffer.from(good.toString('utf8').replace(`"wallEpochMs":${NOW + 9000}`, `"wallEpochMs":${NOW + 1}`)), { mode: 0o600 });
  x.refusesOpen('registry_digest_mismatch');
  // An older but valid copy of the registry (a stale write / rollback of the file): the head is ahead of it.
  fs.writeFileSync(x.file, snapshot, { mode: 0o600 });
  x.refusesOpen('clock_registry_truncated');
  restore();
  // The registry is gone after initialization: never silently recreated.
  fs.unlinkSync(x.file);
  x.refusesOpen('clock_registry_state_missing');
  restore();
  fs.unlinkSync(path.join(x.root, headName));
  x.refusesOpen('clock_head_missing');
  restore();
  fs.writeFileSync(path.join(x.root, headName), 'clock-head/v1 nonsense\n', { mode: 0o600 });
  x.refusesOpen('clock_head_corrupt');
  restore();
  fs.chmodSync(path.join(x.root, headName), 0o644);
  x.refusesOpen('clock_head_corrupt');
  restore();
  // Another initialized registry put in place of this one (its anchor differs from the head's).
  const other = setup(t);
  const o = other.open();
  initialized(o, NOW + 20_000);
  o.observeClock(readingAt(NOW + 30_000));
  o.observeClock(readingAt(NOW + 40_000));
  o.close();
  fs.writeFileSync(x.file, fs.readFileSync(other.file), { mode: 0o600 });
  x.refusesOpen('clock_registry_replaced');
  restore();
  const ok = x.open();
  assert.equal(hw(ok), NOW + 9000);
  const st = ok.clockState();
  assert.ok(st.initialized && st.anchor === anchor);
  ok.close();
});

test('a forged but well-chained record with an earlier time is refused; a second initialization record is refused', (t) => {
  const x = setup(t);
  const r = x.open();
  initialized(r, NOW);
  r.observeClock(readingAt(NOW + 5000));
  r.close();
  const lines = fs.readFileSync(x.file, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, any>);
  const lastRec = lines[lines.length - 1]!;
  const forge = (kind: string, data: Record<string, unknown>) => {
    const base = { v: 'run-registry/v1', seq: lastRec.seq + 1, kind, data, prev: lastRec.digest };
    const digest = `sha256:${createHash('sha256').update(canonicalJson(base) as string, 'utf8').digest('hex')}`;
    return `${canonicalJson({ ...base, digest })}\n`;
  };
  const good = fs.readFileSync(x.file);
  fs.appendFileSync(x.file, forge('CLOCK_ADVANCED', { wallEpochMs: NOW + 1000, uncertaintyMs: 2 }));
  x.refusesOpen('registry_clock_regressed');
  fs.writeFileSync(x.file, good, { mode: 0o600 });
  fs.appendFileSync(x.file, forge('CLOCK_INITIALIZED', { instance: '00000000-0000-4000-8000-000000000000', source: 'MACOS_HOST_CLOCK', wallEpochMs: NOW + 9000, uncertaintyMs: 2 }));
  x.refusesOpen('registry_clock_reinitialized');
  fs.writeFileSync(x.file, good, { mode: 0o600 });
  // A well-chained record the registry never wrote, beyond the head: the head check refuses it (head lagging).
  fs.appendFileSync(x.file, forge('CLOCK_ADVANCED', { wallEpochMs: NOW + 90_000, uncertaintyMs: 2 }));
  const reopened = x.open();
  // At open a lagging head is moved forward only under the lock: an appended record by the operator is not detectable
  // (the documented host / operator trust assumption); the mark never moves backwards.
  assert.equal(hw(reopened), NOW + 90_000);
  reopened.close();
  // More than one clock record beyond the head is never a crash: refused.
  const now = fs.readFileSync(x.file, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, any>);
  const tip = now[now.length - 1]!;
  const forge2 = (seq: number, prev: string, wall: number) => {
    const base = { v: 'run-registry/v1', seq, kind: 'CLOCK_ADVANCED', data: { wallEpochMs: wall, uncertaintyMs: 2 }, prev };
    const digest = `sha256:${createHash('sha256').update(canonicalJson(base) as string, 'utf8').digest('hex')}`;
    return { line: `${canonicalJson({ ...base, digest })}\n`, digest };
  };
  const f1 = forge2(tip.seq + 1, tip.digest, NOW + 100_000);
  const f2 = forge2(tip.seq + 2, f1.digest, NOW + 110_000);
  fs.appendFileSync(x.file, f1.line + f2.line);
  x.refusesOpen('clock_head_lagging');
});

test('an interrupted append consumes nothing; a crash between append and head write is repaired forward; two heads collapse to the newest', (t) => {
  const x = setup(t);
  const r = x.open();
  initialized(r, NOW);
  r.close();
  const good = fs.readFileSync(x.file);
  // Torn RUN_REGISTERED_AT line: dropped at open (TAIL_REPAIRED), the nonce is not consumed, the mark is unchanged.
  fs.appendFileSync(x.file, '{"data":{"nonce":"2222222222222222222222222222222');
  const a = x.open();
  assert.ok(!a.consumedNonces().has('2'.repeat(32)));
  assert.equal(hw(a), NOW);
  assert.deepEqual(a.audit(), []);
  // Crash after the append but before the head write: simulated by putting the previous head back.
  const prevHead = x.heads();
  const prevBytes = prevHead.map((h) => fs.readFileSync(path.join(x.root, h)));
  a.observeClock(readingAt(NOW + 2000));
  a.close();
  for (const h of x.heads()) fs.unlinkSync(path.join(x.root, h));
  prevHead.forEach((h, i) => fs.writeFileSync(path.join(x.root, h), prevBytes[i]!, { mode: 0o600 }));
  const b = x.open();
  assert.equal(hw(b), NOW + 2000);
  assert.equal(x.heads().length, 1);
  assert.notDeepEqual(x.heads(), prevHead);
  b.close();
  // Crash after the new head but before the old head's removal: two heads, the older is removed at open.
  const cur = x.heads()[0]!;
  prevHead.forEach((h, i) => fs.writeFileSync(path.join(x.root, h), prevBytes[i]!, { mode: 0o600 }));
  assert.equal(x.heads().length, 2);
  const c = x.open();
  assert.deepEqual(x.heads(), [cur]);
  c.close();
  void good;
});

test('concurrent sessions are excluded by the lock; a stale writer cannot roll the mark back', (t) => {
  const x = setup(t);
  const a = x.open();
  initialized(a, NOW);
  assert.throws(x.open, (e: unknown) => (e as { rule?: string }).rule === 'registry_locked');
  const stale = fs.readFileSync(x.file);
  a.observeClock(readingAt(NOW + 7000));
  // A second writer that kept the old file and writes it back (bypassing the lock) rolls back nothing: refused at open.
  a.close();
  fs.writeFileSync(x.file, stale, { mode: 0o600 });
  x.refusesOpen('clock_registry_truncated');
});

// --- authorization over the real registry ----------------------------------------------------------------------------

const V2 = computeExecutionIntegrityManifest(repositoryRoot);
const TREE = readGuestAgentTree(repositoryRoot);
const EXPECTED: RuntimeValidationExpected = {
  integrityManifestDigest: V2.ok ? V2.digest : '', guestAgentDigest: TREE.ok ? TREE.digest : '', workloadDigest: `sha256:${'9'.repeat(64)}`,
  guestImageSha256: '63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7', privateDataRoot: '/Users/op/PhantomReproPrivate', auditedCommitSha: 'a'.repeat(40),
};
function envelope(key: ReturnType<typeof testKey>, anchor: string, nonce: string) {
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'RUNTIME_VALIDATION_1VM', decisionId: 'hd-stage2b-runtime-validation-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: EXPECTED.auditedCommitSha, integrityManifestDigest: EXPECTED.integrityManifestDigest, runtime: { ...STAGE_2B_RUNTIME_IDENTITY, guestImageSha256: EXPECTED.guestImageSha256 },
    limits: { ...STAGE_2B_APPROVED_LIMITS }, privateDataRoot: EXPECTED.privateDataRoot, nonce, notBeforeEpochMs: NOW - 60_000, notAfterEpochMs: NOW + HOUR, issuedAtEpochMs: NOW - 120_000,
    workloadDigest: EXPECTED.workloadDigest, guestAgentDigest: EXPECTED.guestAgentDigest, registryAnchor: anchor,
  };
  return { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
}

test('authorization: nonce and clock in one durable record; replay after restart, replaced registry and rollback are refused', (t) => {
  const x = setup(t);
  const key = testKey('hd-stage2b-runtime-validation-1');
  const anchors = [{ ...key.anchor, operations: ['RUNTIME_VALIDATION_1VM'] } as OperationScopedTrustAnchor];
  const r = x.open();
  const anchor = initialized(r, NOW - 300_000);
  const env = envelope(key, anchor, '3'.repeat(32));
  const ok = authorizeRuntimeValidationCore(env, { anchors, clock: readingAt(NOW), record: r, runId: 'rv-1', expected: EXPECTED });
  assert.equal(ok.status, 'AUTHORIZED_AND_CONSUMED', JSON.stringify(ok));
  // One line carries both: the last registry record is RUN_REGISTERED_AT with the nonce and the time.
  const last = JSON.parse(fs.readFileSync(x.file, 'utf8').trimEnd().split('\n').at(-1)!);
  assert.equal(last.kind, 'RUN_REGISTERED_AT');
  assert.deepEqual([last.data.nonce, last.data.wallEpochMs], ['3'.repeat(32), NOW]);
  assert.equal(hw(r), NOW);
  r.close();
  const r2 = x.open();
  const replay = authorizeRuntimeValidationCore(env, { anchors, clock: readingAt(NOW + 10), record: r2, runId: 'rv-2', expected: EXPECTED });
  assert.ok(replay.status === 'REFUSED' && replay.rules.includes('nonce_replayed'));
  // A new nonce with the host clock set back past the tolerance: refused before anything is consumed.
  const back = authorizeRuntimeValidationCore(envelope(key, anchor, '4'.repeat(32)), { anchors, clock: readingAt(NOW - 1500), record: r2, runId: 'rv-3', expected: EXPECTED });
  assert.ok(back.status === 'REFUSED' && back.rules.includes('clock_rollback_detected'), JSON.stringify(back));
  assert.ok(!r2.consumedNonces().has('4'.repeat(32)));
  r2.close();
  // Unauthorized replacement: a freshly initialized registry has another anchor; the signed envelope no longer fits.
  const y = setup(t);
  const ry = y.open();
  initialized(ry, NOW - 300_000);
  const moved = authorizeRuntimeValidationCore(envelope(key, anchor, '5'.repeat(32)), { anchors, clock: readingAt(NOW), record: ry, runId: 'rv-4', expected: EXPECTED });
  assert.ok(moved.status === 'REFUSED' && moved.rules.includes('binding_mismatch'));
  assert.ok(!ry.consumedNonces().has('5'.repeat(32)));
  ry.close();
});
