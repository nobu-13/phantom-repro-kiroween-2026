// HD-0031 WP-C C5 + C6: single-point data mutation. Every field of a Reference Probe permit binding, every leaf of its
// Execution Identity, every run object the permit is consumed for, every field of the probe trial slot and each staged
// name is mutated one at a time; each mutant must be refused, and the unmutated value must then still pass (so a refusal
// is the mutation's effect, not a broken fixture). Pure data and in-memory fakes: nothing is executed or written.
// (Source-code mutants of the C5 / C6 modules are a separate, recorded development check; they are not part of this file.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AsyncTrialVmBackend, TrialSlot } from '../src/controller-core.ts';
import { canonicalJson } from '../src/canonical-digest.ts';
import { REFERENCE_PROBE_TRIAL_SLOT } from '../src/reference-probe-admission.ts';
import { ProbeSlotGuardBackend } from '../src/reference-probe-orchestrator.ts';
import { bindReferenceProbePermit, consumeReferenceProbeRunPermit, recordReferenceProbePermit, referenceProbePermitFacts } from '../src/reference-probe-permit.ts';
import { isStagedName } from '../src/reference-probe-staging-writer.ts';
import { referenceProbeScopeIssueRule, type TransferScopeInput } from '../src/transfer-scope.ts';
import { fixture } from './support/reference-probe-c3c4-fixtures.ts';

const F = fixture();
const ID = F.execution.record.execution;
const T = F.execution.transferContext;
const SCOPE_INPUT: TransferScopeInput = Object.freeze({
  lima: T.lima, stagingRoot: T.stagingRoot, timeoutsMs: { 'copy-in': T.timeoutsMs['copy-in'], agent: T.timeoutsMs.agent }, probeRunId: ID.probeRunId,
  limits: { trialWallMs: F.execution.record.limits.trialWallMs, graceMs: F.execution.record.limits.graceMs },
});
const objects = () => ({ store: {}, backend: {}, clock: {}, cancellation: {} });
const binding = (o = objects()) => ({
  runId: ID.probeRunId, ...o, authorizationDigest: `sha256:${'1'.repeat(64)}`, executionBindingDigest: F.execution.executionBindingDigest,
  transferPlanDigest: F.execution.record.transfer.transferPlanDigest, probeAdmissionDigest: `sha256:${'4'.repeat(64)}`, executionIdentity: { ...ID },
});
const mutantOf = (v: unknown): unknown => (typeof v === 'string' ? `${v}x` : typeof v === 'number' ? v + 1 : typeof v === 'object' && v !== null ? {} : 'x');

class Recording implements AsyncTrialVmBackend {
  readonly calls: string[] = [];
  async createTrialVm(id: string) { this.calls.push(`create:${id}`); return 'CREATED' as const; }
  async prepareTrialUnit(id: string) { this.calls.push(`prepare:${id}`); return 'UNIT_READY' as const; }
  async runTarget(id: string) { this.calls.push(`run:${id}`); return { targetPreExecRecorded: true, stoppedBy: 'NONE' as const }; }
  async deleteTrialVm(id: string) { this.calls.push(`delete:${id}`); return 'DELETED' as const; }
}
const guardFor = (permit: object) => {
  const inner = new Recording();
  const g = new ProbeSlotGuardBackend({ resourceId: ID.executionResourceId, identity: canonicalJson({ ...ID })!, draftRunId: F.plan.plan.runId, probeRunId: ID.probeRunId }, () => permit, () => undefined);
  g.attach(inner);
  return { g, inner };
};

test('mutation: every field of the permit binding; a malformed binding records nothing; the original records', () => {
  const base = binding() as unknown as Record<string, unknown>;
  let killed = 0;
  const keys = Object.keys(base);
  for (const k of keys) {
    const removed = { ...base };
    delete removed[k];
    assert.equal(recordReferenceProbePermit('PRODUCTION', removed as never), undefined, `removed ${k}`);
    const changed = { ...base, [k]: k === 'runId' ? `${base[k]}x` : typeof base[k] === 'string' ? 'sha256:short' : k === 'executionIdentity' ? { ...ID, executionTrialIndex: 1 } : null };
    assert.equal(recordReferenceProbePermit('PRODUCTION', changed as never), undefined, `changed ${k}`);
    killed += 1;
  }
  assert.equal(recordReferenceProbePermit('PRODUCTION', { ...base, extra: 1 } as never), undefined);
  assert.equal(recordReferenceProbePermit('OTHER' as never, base as never), undefined);
  assert.equal(killed, 10);
  assert.ok(recordReferenceProbePermit('PRODUCTION', base as never) !== undefined);
});

test('mutation: every leaf of the Execution Identity is refused by the permit record, the scope issue rule or the slot guard; the original passes all three', async () => {
  const leaves = Object.keys(ID) as (keyof typeof ID)[];
  assert.deepEqual([...leaves].sort(), ['executionResourceId', 'executionTrialIndex', 'executionVmName', 'probeRunId', 'stagingTrialId']);
  const caught: Record<string, string> = {};
  for (const k of leaves) {
    const identity = { ...ID, [k]: mutantOf(ID[k]) };
    const permit = recordReferenceProbePermit('PRODUCTION', { ...binding(), executionIdentity: identity } as never);
    if (permit === undefined) { caught[k] = 'record'; continue; }
    const scopeRule = referenceProbeScopeIssueRule(SCOPE_INPUT, referenceProbePermitFacts(permit));
    const { g, inner } = guardFor(permit);
    const created = await g.createTrialVm(ID.executionResourceId, REFERENCE_PROBE_TRIAL_SLOT);
    assert.equal(scopeRule, 'execution_identity_mismatch', k);
    assert.equal(created, 'FAILED', k);
    assert.deepEqual(g.refusals, ['create:identity_not_permit_identity'], k);
    assert.deepEqual(inner.calls, [], k);
    caught[k] = 'scope+guard';
  }
  assert.deepEqual(caught, { executionResourceId: 'record', executionTrialIndex: 'record', executionVmName: 'scope+guard', probeRunId: 'record', stagingTrialId: 'record' });
  // The original passes the scope rule and the guard.
  const permit = recordReferenceProbePermit('PRODUCTION', binding() as never)!;
  assert.equal(referenceProbeScopeIssueRule(SCOPE_INPUT, referenceProbePermitFacts(permit)), undefined);
  const { g, inner } = guardFor(permit);
  assert.equal(await g.createTrialVm(ID.executionResourceId, REFERENCE_PROBE_TRIAL_SLOT), 'CREATED');
  assert.deepEqual(inner.calls, [`create:${ID.executionResourceId}`]);
});

test('mutation: the Transfer Plan Digest and each scope input leaf; a changed plan never matches the permit', () => {
  const permit = recordReferenceProbePermit('PRODUCTION', binding() as never)!;
  const facts = referenceProbePermitFacts(permit)!;
  const mutants: [string, TransferScopeInput][] = [
    ['copy-in timeout', { ...SCOPE_INPUT, timeoutsMs: { ...SCOPE_INPUT.timeoutsMs, 'copy-in': SCOPE_INPUT.timeoutsMs['copy-in'] + 1 } }],
    ['agent timeout', { ...SCOPE_INPUT, timeoutsMs: { ...SCOPE_INPUT.timeoutsMs, agent: SCOPE_INPUT.timeoutsMs.agent + 1 } }],
    ['staging root', { ...SCOPE_INPUT, stagingRoot: `${SCOPE_INPUT.stagingRoot}x` }],
    ['probe run id', { ...SCOPE_INPUT, probeRunId: 'rp-ctl-plain-0002' }],
    // The limits are not part of the 19 commands; the scope uses them only to check that the agent timeout covers the
    // trial bound, so a longer trial than the agent timeout covers is refused. (The orchestrator takes them from the
    // bound Execution Binding record, whose digest the permit carries.)
    ['trial wall', { ...SCOPE_INPUT, limits: { ...SCOPE_INPUT.limits, trialWallMs: SCOPE_INPUT.timeoutsMs.agent } }],
  ];
  for (const [name, input] of mutants) assert.notEqual(referenceProbeScopeIssueRule(input, facts), undefined, name);
  const other = recordReferenceProbePermit('PRODUCTION', { ...binding(), transferPlanDigest: `sha256:${'3'.repeat(64)}` } as never)!;
  assert.equal(referenceProbeScopeIssueRule(SCOPE_INPUT, referenceProbePermitFacts(other)), 'transfer_plan_digest_mismatch');
  assert.equal(referenceProbeScopeIssueRule(SCOPE_INPUT, facts), undefined);
});

test('mutation: each run object the permit is consumed for; a substituted object never consumes it; the original consumes it once', () => {
  const o = objects();
  const permit = recordReferenceProbePermit('TEST', binding(o) as never)!;
  for (const part of ['scope', 'transport', 'guest'] as const) assert.equal(bindReferenceProbePermit(permit, part, { part }, 'TEST'), undefined);
  const actual = { runId: ID.probeRunId, ...o };
  for (const k of Object.keys(actual) as (keyof typeof actual)[]) {
    assert.equal(consumeReferenceProbeRunPermit(permit, 'TEST', { ...actual, [k]: k === 'runId' ? `${ID.probeRunId}x` : {} }), 'permit_binding_mismatch', k);
    const missing: Record<string, unknown> = { ...actual };
    delete missing[k];
    assert.equal(consumeReferenceProbeRunPermit(permit, 'TEST', missing), 'permit_binding_mismatch', `missing ${k}`);
  }
  assert.equal(consumeReferenceProbeRunPermit(permit, 'TEST', { ...actual, extra: {} }), 'permit_binding_mismatch');
  assert.equal(consumeReferenceProbeRunPermit(permit, 'PRODUCTION', actual), 'permit_origin_mismatch');
  assert.equal(consumeReferenceProbeRunPermit(permit, 'TEST', actual), undefined);
  assert.equal(consumeReferenceProbeRunPermit(permit, 'TEST', actual), 'permit_already_used');
});

test('mutation: each field of the probe trial slot is refused before create, prepare and target; the original passes', async () => {
  const slot = REFERENCE_PROBE_TRIAL_SLOT;
  const mutants: TrialSlot[] = [{ ...slot, trialIndex: 1 }, { ...slot, cell: 'R0' }, { ...slot, cell: 'P1' }, { ...slot, scenarioId: 'bug-cr' }, { ...slot, trialNumber: 2 }, { ...slot, extra: 1 } as never];
  for (const m of mutants) {
    const { g, inner } = guardFor(recordReferenceProbePermit('TEST', binding() as never)!);
    assert.equal(await g.createTrialVm(ID.executionResourceId, m), 'FAILED');
    assert.equal(await g.prepareTrialUnit(ID.executionResourceId, m, () => 'CONTINUE'), 'UNIT_PREPARE_FAILED');
    assert.deepEqual(await g.runTarget(ID.executionResourceId, m, () => 'CONTINUE'), { targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' });
    assert.deepEqual(g.refusals, ['create:slot_not_probe_slot', 'prepare:slot_not_probe_slot', 'target:slot_not_probe_slot'], JSON.stringify(m));
    assert.deepEqual(inner.calls, []);
  }
  const { g, inner } = guardFor(recordReferenceProbePermit('TEST', binding() as never)!);
  assert.equal(await g.createTrialVm(ID.executionResourceId, slot), 'CREATED');
  assert.equal(await g.prepareTrialUnit(ID.executionResourceId, slot, () => 'CONTINUE'), 'UNIT_READY');
  assert.deepEqual(await g.runTarget(ID.executionResourceId, slot, () => 'CONTINUE'), { targetPreExecRecorded: true, stoppedBy: 'NONE' });
  assert.deepEqual(g.refusals, []);
  assert.equal(inner.calls.length, 3);
});

test('mutation: each segment of every staged name is refused by the staging layout; the originals are accepted', () => {
  const trial = ID.stagingTrialId;
  const names = [`${trial}/scenario.json`, `${trial}/agent-request.json`, `${trial}/files/f000`, `${trial}/files/f123`,
    ...['agent', 'join-cgroup.sh', 'main.ts', 'protocol.ts', 'provision-runtime.sh', 'unit-init.sh', 'node-v26.13.0-linux-arm64.tar.gz'].map((b) => `${trial}/bootstrap/${b}`)];
  let killed = 0;
  for (const n of names) {
    assert.ok(isStagedName(trial, n), n);
    const parts = n.split('/');
    for (let i = 0; i < parts.length; i += 1) {
      for (const seg of [`${parts[i]}x`, '..', '', '.']) {
        const m = [...parts.slice(0, i), seg, ...parts.slice(i + 1)].join('/');
        assert.equal(isStagedName(trial, m), false, m);
        killed += 1;
      }
    }
    assert.equal(isStagedName(trial, `${n}/x`), false);
    assert.equal(isStagedName(`${trial}x`, n), false);
  }
  assert.ok(killed > 100, String(killed));
});
