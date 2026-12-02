// HD-0031 WP-C C5: the Controller's one-slot probe path, the production probe Controller entry and the probe slot guard
// (ProbeSlotGuardBackend, the "probe backend" of HD-0031-A1 section 5). In-memory ledgers and fake backends only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LedgerInvariantViolation, runProbeControllerAsync, type AsyncTrialVmBackend, type TrialSlot } from '../src/controller-core.ts';
import { replayLedgerText } from '../src/ledger.ts';
import { REFERENCE_PROBE_TRIAL_SLOT, decideReferenceProbeAdmission, type ReferenceProbeAdmission } from '../src/reference-probe-admission.ts';
import { ProbeSlotGuardBackend, startProbeRunAsync } from '../src/reference-probe-orchestrator.ts';
import { bindReferenceProbePermit, recordReferenceProbePermit } from '../src/reference-probe-permit.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { issuedVerificationMatchesPinForTests } from '../src/runtime-pin.ts';
import { FakeCancellation, FakeClock } from './support/p1bd-fixtures.ts';
import { INTAKE, fixture } from './support/reference-probe-c3c4-fixtures.ts';
import { PROBE_POLICY, RUNTIME } from './support/reference-probe-c5c6-fixtures.ts';

const F = fixture();
const ID = F.execution.record.execution;
const ADMISSION = decideReferenceProbeAdmission({ runnerPolicy: PROBE_POLICY, runtimeProfile: RUNTIME.runtimeProfile, reproContract: INTAKE.reproContract, execution: F.execution,
  plan: F.plan.plan, planDigest: F.plan.planDigest }) as ReferenceProbeAdmission;
const INPUT = { runId: ID.probeRunId, runnerPolicy: PROBE_POLICY, runtimeProfile: RUNTIME.runtimeProfile, reproContract: INTAKE.reproContract, runtimeVerification: RUNTIME.verification };
const gate = (v: unknown, p: unknown) => issuedVerificationMatchesPinForTests(v, p, RUNTIME.pin);

class RecordingBackend implements AsyncTrialVmBackend {
  readonly calls: string[] = [];
  async createTrialVm(id: string, trial: TrialSlot) { this.calls.push(`create:${id}:${trial.trialIndex}:${trial.cell}:${trial.scenarioId}:${trial.trialNumber}`); return 'CREATED' as const; }
  async prepareTrialUnit(id: string) { this.calls.push(`prepare:${id}`); return 'UNIT_READY' as const; }
  async runTarget(id: string) { this.calls.push(`run:${id}`); return { targetPreExecRecorded: true, stoppedBy: 'NONE' as const }; }
  async deleteTrialVm(id: string) { this.calls.push(`delete:${id}`); return 'DELETED' as const; }
}

test('the one-slot probe path runs exactly trial index 0 (R1 x ctl-plain x 1) and records only it; the 48-trial contract is not enumerated', async () => {
  const store = new MemoryLedgerStore();
  const backend = new RecordingBackend();
  const r = await runProbeControllerAsync(INPUT, { store, priorLedgers: [], backend, clock: new FakeClock(0, 3), cancellation: new FakeCancellation() }, gate,
    { admission: ADMISSION.result, slots: [REFERENCE_PROBE_TRIAL_SLOT] });
  assert.equal(r.result, 'RUN_ENDED');
  if (r.result !== 'RUN_ENDED') return;
  assert.equal(r.finalState, 'cleaned');
  assert.deepEqual(r.trials.map((x) => [x.trialIndex, x.outcome]), [[0, 'OUTCOME_DEFERRED_TO_LATER_WP']]);
  assert.deepEqual(backend.calls, [`create:${ID.executionResourceId}:0:R1:ctl-plain:1`, `prepare:${ID.executionResourceId}`, `run:${ID.executionResourceId}`, `delete:${ID.executionResourceId}`]);
  const replay = replayLedgerText(store.read());
  assert.ok(replay.ok);
  if (!replay.ok) return;
  assert.equal(replay.view.admission, 'ADMITTED');
  assert.equal(replay.view.trials.length, 1);
  assert.deepEqual(replay.view.resources.map((x) => [x.resourceId, x.trialIndex, x.status]), [[ID.executionResourceId, 0, 'DELETE_VERIFIED']]);
  assert.equal(r.admission.admissionEstimateMs, ADMISSION.probe.admissionEstimateMs);
});

test('a broken probe source (no slot, two slots, another trial index) throws before any ledger record', async () => {
  for (const slots of [[], [REFERENCE_PROBE_TRIAL_SLOT, REFERENCE_PROBE_TRIAL_SLOT], [{ ...REFERENCE_PROBE_TRIAL_SLOT, trialIndex: 1 }]]) {
    const store = new MemoryLedgerStore();
    await assert.rejects(runProbeControllerAsync(INPUT, { store, priorLedgers: [], backend: new RecordingBackend(), clock: new FakeClock(0, 3), cancellation: new FakeCancellation() }, gate,
      { admission: ADMISSION.result, slots }), (e: unknown) => e instanceof LedgerInvariantViolation);
    assert.equal(store.read(), '');
  }
});

test('the production probe Controller entry refuses without a PRODUCTION permit, with a TEST permit, an incomplete chain or other objects', async () => {
  const env = () => ({ store: new MemoryLedgerStore(), priorLedgers: [], backend: new RecordingBackend(), clock: new FakeClock(0, 3), cancellation: new FakeCancellation() });
  const binding = (e: ReturnType<typeof env>) => ({ runId: ID.probeRunId, store: e.store, backend: e.backend, clock: e.clock, cancellation: e.cancellation,
    authorizationDigest: `sha256:${'1'.repeat(64)}`, executionBindingDigest: ADMISSION.executionBindingDigest, transferPlanDigest: F.execution.record.transfer.transferPlanDigest,
    probeAdmissionDigest: ADMISSION.probeAdmissionDigest, executionIdentity: ID });
  const refusedWith = async (permit: unknown, e: ReturnType<typeof env>, rule: string, admission: unknown = ADMISSION) => {
    const r = await startProbeRunAsync(INPUT, { ...e, permit, admission });
    assert.deepEqual(r, { result: 'RUN_START_REFUSED', rule });
    assert.equal(e.store.read(), '');
    assert.deepEqual(e.backend.calls, []);
  };
  const e1 = env();
  await refusedWith(undefined, e1, 'probe_run_permit_required');
  await refusedWith(recordReferenceProbePermit('TEST', binding(e1)), e1, 'probe_run_permit_required');
  const prod = recordReferenceProbePermit('PRODUCTION', binding(e1))!;
  await refusedWith(prod, e1, 'probe_admission_not_for_permit', { ...ADMISSION });
  await refusedWith(prod, e1, 'permit_chain_incomplete');
  for (const part of ['scope', 'transport', 'guest'] as const) bindReferenceProbePermit(prod, part, { part }, 'PRODUCTION');
  await refusedWith(prod, env(), 'permit_binding_mismatch');
  // With the whole chain and the exact objects the permit is consumed; the in-memory store is not private: refused, and
  // the permit is spent (single use).
  await refusedWith(prod, e1, 'ledger_store_not_private');
  await refusedWith(prod, e1, 'permit_already_used');
});

test('the probe slot guard refuses before the step: another slot, another resource, another identity, a draft run id, a second VM', async () => {
  const permit = recordReferenceProbePermit('TEST', { runId: ID.probeRunId, store: {}, backend: {}, clock: {}, cancellation: {}, authorizationDigest: `sha256:${'1'.repeat(64)}`,
    executionBindingDigest: `sha256:${'2'.repeat(64)}`, transferPlanDigest: `sha256:${'3'.repeat(64)}`, probeAdmissionDigest: `sha256:${'4'.repeat(64)}`, executionIdentity: ID })!;
  const make = (over: Partial<{ draftRunId: string; identity: string }> = {}) => {
    const inner = new RecordingBackend();
    const g = new ProbeSlotGuardBackend({ resourceId: ID.executionResourceId, identity: JSON.stringify(Object.fromEntries(Object.entries(ID).sort())), draftRunId: F.plan.plan.runId, probeRunId: ID.probeRunId, ...over },
      () => permit, () => undefined);
    return { g, inner };
  };
  const { g, inner } = make();
  assert.equal(await g.createTrialVm(ID.executionResourceId, REFERENCE_PROBE_TRIAL_SLOT), 'FAILED', 'not attached');
  assert.equal(g.attach(inner), true);
  assert.equal(g.attach(inner), false);
  for (const slot of [{ ...REFERENCE_PROBE_TRIAL_SLOT, cell: 'R0' }, { ...REFERENCE_PROBE_TRIAL_SLOT, scenarioId: 'bug-cr' }, { ...REFERENCE_PROBE_TRIAL_SLOT, trialNumber: 2 }, { ...REFERENCE_PROBE_TRIAL_SLOT, trialIndex: 1 }])
    assert.equal(await g.createTrialVm(ID.executionResourceId, slot), 'FAILED');
  assert.equal(await g.createTrialVm(`${ID.probeRunId}-trial-1`, REFERENCE_PROBE_TRIAL_SLOT), 'FAILED');
  assert.equal(await g.prepareTrialUnit(ID.executionResourceId, { ...REFERENCE_PROBE_TRIAL_SLOT, cell: 'P1' }, () => 'CONTINUE'), 'UNIT_PREPARE_FAILED');
  assert.deepEqual(inner.calls, [], 'nothing reached the backend');
  assert.ok(g.refusals.includes('create:slot_not_probe_slot') && g.refusals.includes('create:resource_not_probe_execution') && g.refusals.includes('prepare:slot_not_probe_slot'));
  assert.equal(await g.createTrialVm(ID.executionResourceId, REFERENCE_PROBE_TRIAL_SLOT), 'CREATED');
  assert.equal(await g.createTrialVm(ID.executionResourceId, REFERENCE_PROBE_TRIAL_SLOT), 'FAILED');
  assert.ok(g.refusals.includes('create:second_vm_refused'));
  assert.equal(g.createdVms, 1);
  assert.equal(await g.deleteTrialVm(ID.executionResourceId), 'DELETED', 'deletion is always allowed');
  for (const [over, rule] of [[{ draftRunId: ID.probeRunId }, 'probe_run_id_equals_draft_run_id'], [{ identity: '{}' }, 'identity_not_permit_identity']] as const) {
    const m = make(over);
    m.g.attach(m.inner);
    assert.equal(await m.g.createTrialVm(ID.executionResourceId, REFERENCE_PROBE_TRIAL_SLOT), 'FAILED');
    assert.ok(m.g.refusals.includes(`create:${rule}`), rule);
    assert.deepEqual(m.inner.calls, []);
  }
});
