// B2-P1b: the Controller with the file ledger in a fresh OS tmpdir: crash, restart (new store instance), torn write.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { LEDGER_FILE_NAME, replayLedgerText } from '../src/index.ts';
import { recoverRunForTests, startRunForTests } from '../src/testing/controller-for-tests.ts';
import { TEST_LEDGER_DIR_PREFIX, openTestTempdirLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { FakeBackend, FakeCancellation, FakeClock, FakeCrash, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

function tempdir(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), TEST_LEDGER_DIR_PREFIX));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const runtime = verifiedSyntheticRuntime();
const input = { runId: 'run-file-1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification };

test('B2-P1b file ledger: a full run ends cleaned and the file replays to the same digest', (t) => {
  const dir = tempdir(t);
  const store = openTestTempdirLedgerStore(dir);
  const backend = new FakeBackend({}, store);
  const r = startRunForTests(input, { store, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin });
  assert.ok(r.result === 'RUN_ENDED' && r.finalState === 'cleaned');
  const replay = replayLedgerText(fs.readFileSync(path.join(dir, LEDGER_FILE_NAME), 'utf8'));
  assert.ok(replay.ok && r.result === 'RUN_ENDED' && replay.view.lastDigest === r.ledgerDigest);
  assert.deepEqual(backend.violations, []);
});

test('B2-P1b file ledger: crash, then a restarted Controller (new store instance) recovers from the file only', (t) => {
  const dir = tempdir(t);
  const backend = new FakeBackend({ crashAtCall: 7 }, openTestTempdirLedgerStore(dir));
  assert.throws(() => startRunForTests(input, { store: openTestTempdirLedgerStore(dir), priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin }), FakeCrash);
  // Restart: nothing in memory survives; only the file is read.
  const restarted = openTestTempdirLedgerStore(dir);
  const refused = startRunForTests({ ...input, runId: 'run-file-2' }, { store: openTestTempdirLedgerStore(tempdir(t)), priorLedgers: [restarted], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin });
  assert.deepEqual(refused, { result: 'RUN_START_REFUSED', rule: 'prior_run_not_recovered' });
  const r = recoverRunForTests({ store: restarted, backend });
  assert.ok(r.result === 'RECOVERED' && r.finalState === 'cleaned');
  assert.equal(backend.live.size, 0);
  assert.deepEqual(backend.violations, []);
  // After recovery the next run may start.
  const next = startRunForTests({ ...input, runId: 'run-file-3' }, { store: openTestTempdirLedgerStore(tempdir(t)), priorLedgers: [restarted], backend: new FakeBackend(), clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin });
  assert.ok(next.result === 'RUN_ENDED' && next.finalState === 'cleaned');
});

test('B2-P1b file ledger: a torn final line on disk is truncated by recovery and recorded', (t) => {
  const dir = tempdir(t);
  const store = openTestTempdirLedgerStore(dir);
  const backend = new FakeBackend({ crashAtCall: 2 }, store);
  assert.throws(() => startRunForTests(input, { store, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin }), FakeCrash);
  fs.appendFileSync(path.join(dir, LEDGER_FILE_NAME), '{"data":{"from":"starting"');
  const r = recoverRunForTests({ store: openTestTempdirLedgerStore(dir), backend });
  assert.ok(r.result === 'RECOVERED' && r.finalState === 'cleaned');
  const replay = replayLedgerText(fs.readFileSync(path.join(dir, LEDGER_FILE_NAME), 'utf8'));
  assert.ok(replay.ok && replay.tailPartialBytes === 0);
  assert.ok(replay.ok && replay.view.records.some((x) => x.kind === 'TAIL_REPAIRED' && x.data.droppedBytes === 26));
});
