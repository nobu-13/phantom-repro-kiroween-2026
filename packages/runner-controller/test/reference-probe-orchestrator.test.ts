// HD-0031 WP-C C5 + C6: one synthetic Reference Probe run through the TEST wiring (fresh registry and staging test roots
// under the OS tmpdir, a FAKE process adapter on a virtual clock, synthetic runtime archive bytes), the crash points
// around the durable consumption, and the production entry. Nothing starts a program; nothing is written outside the two
// tmp roots; no network is used. A synthetic run is never a production result.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayLedgerText } from '../src/ledger.ts';
import { executeReferenceProbe } from '../src/reference-probe-orchestrator.ts';
import fs from 'node:fs';
import path from 'node:path';
import { breakStaleLedgerLock } from '../src/private-ledger-store.ts';
import { PrivateRunRegistry, breakStaleRegistryLock } from '../src/run-registry.ts';
import { recoverRunAsyncForTests } from '../src/testing/controller-for-tests.ts';
import { runReferenceProbeForTests } from '../src/testing/reference-probe-orchestrator-for-tests.ts';
import { REPO, harness, removeStagingResidueForTests, replaceStagingRunDirWithLinkForTests } from './support/reference-probe-c5c6-fixtures.ts';
import { isTransfer, stepNameOf } from './support/reference-probe-c3c4-fixtures.ts';

const limaOps = (h: ReturnType<typeof harness>, op: string) => h.primitive.specs.filter((s) => s.args[0] === op).length;

test('one synthetic probe run: admitted for one trial, one VM, the 19 transfers, trial index 0 only in the ledger, staging removed, run closed cleaned', async (t) => {
  const h = harness(t);
  const r = await h.world.run(runReferenceProbeForTests(h.request, h.context));
  if (r.result !== 'RUN_FINISHED') return assert.fail(JSON.stringify(r));
  assert.equal(r.origin, 'TEST');
  assert.equal(r.run.result, 'RUN_ENDED');
  if (r.run.result !== 'RUN_ENDED') return;
  assert.equal(r.run.finalState, 'cleaned');
  assert.equal(r.run.endedVia, 'completed');
  assert.deepEqual(r.run.trials.map((x) => x.trialIndex), [0]);
  assert.equal(r.run.admission.decision, 'ADMITTED');
  assert.deepEqual(r.closed, { finalState: 'cleaned', ledgerDigest: r.run.ledgerDigest });
  assert.equal(r.staging, 'REMOVED');
  assert.deepEqual(r.guard, []);
  assert.equal(r.guest.state, 'COLLECTED');
  assert.equal(r.guest.runtimeArchiveEvidence, 'SYNTHETIC_TEST_PIN');
  assert.deepEqual([r.executionPermission, r.evidence], ['NOT_GRANTED', 'NONE']);
  assert.equal(limaOps(h, 'create'), 1);
  assert.equal(limaOps(h, 'delete') >= 1, true);
  assert.deepEqual(h.primitive.specs.filter(isTransfer).map((s) => stepNameOf(h.fixture.execution, s)), h.fixture.execution.transferSteps.map((s) => s.name));
  // The registry: exactly this run, with this nonce, closed cleaned to the ledger digest; the ledger has trial 0 only.
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  const runs = reg.runs();
  assert.deepEqual(runs.map((x) => [x.runId, x.closed?.finalState]), [['rp-ctl-plain-0001', 'cleaned']]);
  assert.deepEqual(reg.audit(), []);
  assert.deepEqual(reg.openRunForRecovery('rp-ctl-plain-0001'), { ok: false, rule: 'run_already_closed_cleaned' });
});

test('the same authorization (the same nonce and probe run id) is never run twice; a re-run needs a new probe run id, nonce and authorization', async (t) => {
  const h = harness(t);
  const first = await h.world.run(runReferenceProbeForTests(h.request, h.context));
  assert.equal(first.result, 'RUN_FINISHED');
  const again = await h.world.run(runReferenceProbeForTests(h.request, h.context));
  assert.equal(again.result, 'REFUSED');
  if (again.result === 'REFUSED') {
    assert.equal(again.stage, 'GATE');
    assert.ok(again.rules.includes('nonce_replayed') && again.rules.includes('probe_run_id_reused'), JSON.stringify(again.rules));
  }
  // A new nonce with the same probe run id is still refused (the run id is consumed).
  const sameRun = await h.world.run(runReferenceProbeForTests({ ...h.request, envelopeBytes: h.envelope({ nonce: 'fedcba9876543210fedcba9876543210' }) }, h.context));
  assert.ok(sameRun.result === 'REFUSED' && sameRun.rules.includes('probe_run_id_reused') && !sameRun.rules.includes('nonce_replayed'), JSON.stringify(sameRun));
  assert.equal(limaOps(h, 'create'), 1, 'no second VM');
  // A new probe run id with a new nonce and a new authorization over the new binding runs (same registry, new staging run directory).
  const h2 = harness(t, { probeRunId: 'rp-ctl-plain-0002', registryRoot: h.registryRoot, stagingRoot: h.stagingRoot });
  const fresh = await h2.world.run(runReferenceProbeForTests({ ...h2.request, envelopeBytes: h2.envelope({ nonce: '00112233445566778899aabbccddeeff' }) }, h2.context));
  assert.equal(fresh.result, 'RUN_FINISHED', JSON.stringify(fresh));
});

// A crashed session leaves its locks; the operator breaks them only once the crashed process is gone.
function breakLocks(h: ReturnType<typeof harness>): void {
  breakStaleRegistryLock({ root: h.registryRoot, repositoryRoot: REPO, lockToken: fs.readFileSync(path.join(h.registryRoot, 'registry.lock'), 'utf8').trim() });
  const dir = path.join(h.registryRoot, 'runs', 'rp-ctl-plain-0001');
  const ledgerLock = path.join(dir, 'run-ledger.lock');
  if (fs.existsSync(ledgerLock)) breakStaleLedgerLock({ dataDir: dir, repositoryRoot: REPO, lockToken: fs.readFileSync(ledgerLock, 'utf8').trim() });
}

test('crash right after the durable consumption, after the permit or before the Controller: no VM, every next run refused, the nonce stays consumed', async (t) => {
  for (const point of ['after_run_registration', 'after_permit', 'before_controller']) {
    const h = harness(t, { crashAt: point });
    await assert.rejects(h.world.run(runReferenceProbeForTests(h.request, h.context)), new RegExp(`simulated_crash:${point}`));
    assert.equal(limaOps(h, 'create'), 0, `${point}: no VM`);
    // The crashed session still holds the registry lock: a new session is refused at REGISTRY.
    const locked = await h.world.run(runReferenceProbeForTests(h.request, { ...h.context, checkpoint: () => undefined }));
    assert.ok(locked.result === 'REFUSED' && locked.stage === 'REGISTRY', `${point}: ${JSON.stringify(locked)}`);
    breakLocks(h);
    // The run is registered and not closed: the audit refuses any new run, with any nonce.
    const audited = await h.world.run(runReferenceProbeForTests({ ...h.request, envelopeBytes: h.envelope({ nonce: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }) }, { ...h.context, checkpoint: () => undefined }));
    assert.ok(audited.result === 'REFUSED' && audited.stage === 'RECOVERY_AUDIT', `${point}: ${JSON.stringify(audited)}`);
    // Recovery of the empty ledger closes the run; the consumed nonce and run id are never usable again.
    const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
    const hd = reg.openRunForRecovery('rp-ctl-plain-0001');
    assert.ok(hd.ok, `${point}: ${JSON.stringify(hd)}`);
    if (hd.ok) assert.equal(reg.recordRecovery(hd.handle).finalState, 'cleaned');
    reg.close();
    if (point === 'before_controller') {
      // The staging writer had opened its run directory: the residue refuses the next run until the operator removes it.
      const residue = await h.world.run(runReferenceProbeForTests({ ...h.request, envelopeBytes: h.envelope({ nonce: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }) }, { ...h.context, checkpoint: () => undefined }));
      assert.ok(residue.result === 'REFUSED' && residue.stage === 'STAGING_AUDIT', `${point}: ${JSON.stringify(residue)}`);
      removeStagingResidueForTests(h, 'rp-ctl-plain-0001');
    }
    const replay = await h.world.run(runReferenceProbeForTests(h.request, { ...h.context, checkpoint: () => undefined }));
    assert.ok(replay.result === 'REFUSED' && replay.stage === 'GATE' && replay.rules.includes('nonce_replayed') && replay.rules.includes('probe_run_id_reused'), `${point}: ${JSON.stringify(replay)}`);
    assert.equal(limaOps(h, 'create'), 0, `${point}: still no VM`);
  }
});

test('crash during the target: one VM; recovery deletes it exactly once and closes the run; nothing runs again', async (t) => {
  const h = harness(t, { crashAt: 'guard_target' });
  await assert.rejects(h.world.run(runReferenceProbeForTests(h.request, h.context)), /simulated_crash:guard_target/);
  assert.equal(limaOps(h, 'create'), 1);
  breakLocks(h);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  assert.ok(reg.audit().length > 0, 'the unclosed run refuses the next run');
  const hd = reg.openRunForRecovery('rp-ctl-plain-0001');
  if (!hd.ok) return assert.fail(hd.rule);
  const before = replayLedgerText(hd.handle.store.read());
  assert.ok(before.ok);
  if (!before.ok) return;
  assert.deepEqual([...before.view.outstanding], ['rp-ctl-plain-0001-trial-0']);
  const deleted: string[] = [];
  const backend = { deleteTrialVm: async (id: string) => { deleted.push(id); return 'DELETED' as const; } };
  const rec = await recoverRunAsyncForTests({ store: hd.handle.store, backend });
  assert.equal(rec.result, 'RECOVERED');
  assert.deepEqual(deleted, ['rp-ctl-plain-0001-trial-0']);
  // A second recovery pass deletes nothing (no double deletion).
  const again = await recoverRunAsyncForTests({ store: hd.handle.store, backend });
  assert.equal(again.result, 'NOTHING_TO_RECOVER');
  assert.deepEqual(deleted, ['rp-ctl-plain-0001-trial-0']);
  assert.equal(reg.recordRecovery(hd.handle).finalState, 'cleaned');
  reg.close();
  removeStagingResidueForTests(h, 'rp-ctl-plain-0001');
  const replay = await h.world.run(runReferenceProbeForTests(h.request, { ...h.context, checkpoint: () => undefined }));
  assert.ok(replay.result === 'REFUSED' && replay.rules.includes('nonce_replayed'), JSON.stringify(replay));
  assert.equal(limaOps(h, 'create'), 1, 'no second VM');
});

test('the production entry is always REFUSED before the registry, ledger, staging or any file is touched (HD-0032)', async (t) => {
  const h = harness(t);
  const snapshot = (root: string) => fs.readdirSync(root, { recursive: true }).map(String).sort().map((n) => { const st = fs.lstatSync(path.join(root, n)); return `${n}:${st.size}:${st.mtimeMs}`; });
  const before = [snapshot(h.registryRoot), snapshot(h.stagingRoot)];
  const r = await executeReferenceProbe(h.request);
  assert.equal(r.result, 'REFUSED');
  if (r.result === 'REFUSED') {
    assert.equal(r.stage, 'PRODUCTION_PRECONDITION');
    assert.ok(r.rules.includes('operation_not_enabled') && r.rules.includes('trust_anchor_absent'), JSON.stringify(r.rules));
  }
  assert.deepEqual([snapshot(h.registryRoot), snapshot(h.stagingRoot)], before, 'no registry lock, run, ledger or staging entry was created or changed');
  assert.equal(h.primitive.specs.length, 0);
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  t.after(() => reg.close());
  assert.deepEqual(reg.runs(), [], 'nothing registered, no nonce consumed');
});


test('the run is never closed while the staging removal is unconfirmed; the residue then refuses the next run', async (t) => {
  const h = harness(t);
  let outside = '';
  const r = await h.world.run(runReferenceProbeForTests(h.request, { ...h.context, checkpoint: (p) => { if (p === 'guard_target') outside = replaceStagingRunDirWithLinkForTests(t, h, 'rp-ctl-plain-0001'); } }));
  if (r.result !== 'RUN_FINISHED') return assert.fail(JSON.stringify(r));
  assert.equal(r.staging, 'UNCONFIRMED');
  assert.deepEqual(r.closed, { notClosed: 'staging_removal_unconfirmed' });
  assert.ok(outside !== '' && fs.readdirSync(outside).length === 0, 'no link followed');
  const reg = PrivateRunRegistry.open({ root: h.registryRoot, repositoryRoot: REPO });
  assert.ok(reg.audit().length > 0, 'the unclosed run refuses the next run');
  reg.close();
  const next = await h.world.run(runReferenceProbeForTests({ ...h.request, envelopeBytes: h.envelope({ nonce: 'dddddddddddddddddddddddddddddddd' }) }, { ...h.context, checkpoint: () => undefined }));
  assert.ok(next.result === 'REFUSED' && next.stage === 'RECOVERY_AUDIT', JSON.stringify(next));
});

test('a lost registry lock after the permit stops the run before the Controller (no VM)', async (t) => {
  const h = harness(t);
  const r = await h.world.run(runReferenceProbeForTests(h.request, { ...h.context, checkpoint: (p) => { if (p === 'after_permit') h.registries.at(-1)!.close(); } }));
  assert.ok(r.result === 'REFUSED' && r.stage === 'CONTEXT_CHANGED' && r.rules[0] === 'registry_lock_lost', JSON.stringify(r));
  assert.equal(limaOps(h, 'create'), 0);
});

test('a staging root that is not the Execution Binding\'s refuses before any transport or VM', async (t) => {
  const h = harness(t);
  const other = harness(t);
  const r = await h.world.run(runReferenceProbeForTests({ ...h.request, stagingRoot: other.stagingRoot }, h.context));
  assert.ok(r.result === 'REFUSED' && r.stage === 'STAGING' && r.rules[0] === 'staging_root_not_bound', JSON.stringify(r));
  assert.equal(h.primitive.specs.length, 0);
});
