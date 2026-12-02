// A4 Control / counterfactual and engagement (design.md §4.8, HD-A4-01) on synthetic inputs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateAxisLayer } from '../src/axis-layer.ts';
import type { ControlAxisResult } from '../src/control/types.ts';
import { editRun, gateRunRecord, isRun, syntheticGateInput, type GateInput } from './support/gate-fixtures.ts';
import { seal } from './support/synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;

const a4 = (input: GateInput): ControlAxisResult => evaluateAxisLayer(input).control;
function setValue(input: GateInput, predicate: (r: Mutable) => boolean, observableId: string, value: unknown): void {
  editRun(input, predicate, (r) => (((r.observations as Mutable[]).find((o) => o.observableId === observableId) as Mutable).value = value));
}
function setContract(input: GateInput, mutate: (c: Mutable) => void): void {
  const contract = structuredClone(input.contract);
  mutate(contract);
  input.contract = seal(contract);
  editRun(input, () => true, (r) => (r.contractDigest = input.contract.digest));
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
}
const setPairs = (input: GateInput, pairs: readonly string[]) =>
  setContract(input, (c) => (c.controls = (c.controls as Mutable[]).map((ctl) => ({ ...ctl, evaluationPairs: [...pairs] }))));
const engagementFalse = (r: Mutable): void => {
  (((r.engagement as Mutable[])[0]) as Mutable).value = false;
};

test('baseline: A4 PASS; only the declared pairs are evaluated, each with all pairs of trials', () => {
  const result = a4(syntheticGateInput());
  assert.equal(result.status, 'PASS', JSON.stringify(result));
  // counterfactual: [BEFORE]; neutral: [BEFORE, AFTER]
  assert.deepEqual(result.controlPairResults.map((p) => [p.controlId, p.pair, p.referenceCell, p.phantomCell]), [
    ['control-counterfactual', 'BEFORE', 'R0', 'P0'],
    ['control-neutral', 'BEFORE', 'R0', 'P0'],
    ['control-neutral', 'AFTER', 'R1', 'P1'],
  ]);
  for (const pair of result.controlPairResults) for (const r of pair.observableResults) assert.equal(r.comparisonCount, 9);
  assert.equal(result.engagement?.status, 'PASS');
  assert.equal(result.engagement?.checkedRecordCount, 24);
});

test('BEFORE only / AFTER only / BEFORE + AFTER', () => {
  const before = syntheticGateInput();
  setPairs(before, ['BEFORE']);
  assert.ok(a4(before).controlPairResults.every((p) => p.pair === 'BEFORE'));
  const after = syntheticGateInput();
  setPairs(after, ['AFTER']);
  const afterResult = a4(after);
  assert.ok(afterResult.controlPairResults.every((p) => p.pair === 'AFTER' && p.referenceCell === 'R1' && p.phantomCell === 'P1'));
  assert.equal(afterResult.status, 'PASS');
  // BEFORE + AFTER are independent: an AFTER-only mismatch leaves the BEFORE pair PASS.
  const both = syntheticGateInput();
  setPairs(both, ['BEFORE', 'AFTER']);
  setValue(both, isRun('P1', 'scenario-neutral', 2), 'obs-count', 300);
  const r = a4(both);
  const neutral = r.controlPairResults.filter((p) => p.controlId === 'control-neutral');
  assert.deepEqual(neutral.map((p) => [p.pair, p.status]), [['BEFORE', 'PASS'], ['AFTER', 'FAIL']]);
  assert.equal(r.status, 'FAIL');
});

test('one control pair mismatch -> A4 FAIL behavioral_mismatch', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('P0', 'scenario-main', 3), 'obs-threw', false);
  const result = a4(input);
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.reasons, [{ reasonCode: 'behavioral_mismatch' }]);
  const failing = result.controlPairResults.filter((p) => p.status === 'FAIL');
  assert.deepEqual(failing.map((p) => [p.controlId, p.pair]), [['control-counterfactual', 'BEFORE']]);
});

test('a cross-state pair cannot be evaluated: only BEFORE / AFTER exist', () => {
  const input = syntheticGateInput();
  setPairs(input, ['R0+P1']);
  const layer = evaluateAxisLayer(input);
  assert.equal(layer.gateLayer.gates.find((g) => g.stage === 'S4')?.status, 'UNVERIFIED_CONDITION');
  assert.equal(layer.control.status, 'NOT_EVALUATED');
});

test('reference control instability is UNVERIFIED reference_not_reproducible, not a phantom failure', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('R1', 'scenario-neutral', 1), 'obs-count', 500);
  const result = a4(input);
  const after = result.controlPairResults.find((p) => p.pair === 'AFTER');
  assert.equal(after?.status, 'UNVERIFIED');
  assert.equal(result.status, 'UNVERIFIED');
  assert.deepEqual(result.reasons, [{ reasonCode: 'reference_not_reproducible' }]);
});

test('phantom engagement=false -> A4 FAIL behavioral_mismatch / target_not_engaged, never target_was_mocked', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P1', 'scenario-main', 2), engagementFalse);
  const layer = evaluateAxisLayer(input);
  const result = layer.control;
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.reasons, [{ reasonCode: 'behavioral_mismatch', detail: 'target_not_engaged' }]);
  assert.deepEqual(result.engagement?.findings.map((f) => [f.cell, f.runId]), [['P1', 'run-scenario-main-P1-2']]);
  assert.ok(!JSON.stringify(layer).includes('target_was_mocked'));
  // The control pairs themselves still pass: the engagement portion fails on its own.
  assert.ok(result.controlPairResults.every((p) => p.status === 'PASS'));
});

test('engagement conditions reported by the gates make A4 UNVERIFIED with the gate reason (not re-judged)', () => {
  const cases: [(i: GateInput) => void, string, string | undefined, 'R0' | 'R1' | 'P0'][] = [
    [(i) => editRun(i, isRun('R0', 'scenario-main', 1), engagementFalse), 'reference_not_reproducible', 'reference_target_not_engaged', 'R0'],
    [(i) => editRun(i, isRun('P0', 'scenario-neutral', 2), (r) => (r.engagement = [])), 'evidence_incomplete', undefined, 'P0'],
    [
      (i) => editRun(i, isRun('R1', 'scenario-main', 3), (r) => ((((r.engagement as Mutable[])[0]) as Mutable).provenanceAssurance = 'claim')),
      'observation_provenance_insufficient',
      undefined,
      'R1',
    ],
  ];
  for (const [mutate, reason, detail, cell] of cases) {
    const input = syntheticGateInput();
    mutate(input);
    const result = a4(input);
    assert.equal(result.status, 'UNVERIFIED', reason);
    assert.deepEqual(result.reasons, [{ reasonCode: reason, ...(detail === undefined ? {} : { detail }) }]);
    assert.equal(result.engagement?.status, 'UNVERIFIED');
    assert.deepEqual(result.engagement?.gateConditions.map((c) => c.affectedCells), [[cell]]);
    assert.deepEqual(result.blockingGates, []);
    // Pairs using the affected cell are not compared; the others are compared and pass.
    for (const pair of result.controlPairResults) {
      const affected = pair.referenceCell === cell || pair.phantomCell === cell;
      assert.equal(pair.status, affected ? 'UNVERIFIED' : 'PASS');
      assert.equal(pair.observableResults.length, affected ? 0 : 3);
    }
    assert.ok(!JSON.stringify(result).includes('target_was_mocked'));
  }
  // Missing engagement capability is a global S5 finding.
  const capability = syntheticGateInput();
  capability.runtimeProfile = seal({ ...capability.runtimeProfile, capabilities: { engagementObservation: { available: false }, changeApplicationEvidence: true } });
  editRun(capability, () => true, (r) => (r.runtimeProfileDigest = capability.runtimeProfile.digest));
  const c = a4(capability);
  assert.equal(c.status, 'NOT_EVALUATED');
  assert.deepEqual(c.blockingGates.map((g) => [g.stage, g.reasonCodes]), [['S5', ['unsupported_runtime']]]);
});

test('engagement is required in every cell of requiredCells, even outside the A4 pairs (HD-A4-01)', () => {
  // A4 evaluates BEFORE only, but A2 makes R1 required: a missing R1 engagement still affects A4.
  const input = syntheticGateInput();
  setPairs(input, ['BEFORE']);
  editRun(input, isRun('R1', 'scenario-main', 1), (r) => (r.engagement = []));
  const r = a4(input);
  assert.equal(r.status, 'UNVERIFIED');
  assert.deepEqual(r.reasons, [{ reasonCode: 'evidence_incomplete' }]);
  assert.ok(r.controlPairResults.every((p) => p.status === 'PASS')); // BEFORE pairs do not use R1
  const phantom = syntheticGateInput();
  setPairs(phantom, ['BEFORE']);
  editRun(phantom, isRun('P1', 'scenario-main', 1), engagementFalse);
  assert.equal(a4(phantom).status, 'FAIL');
});

test('supplemental data outside requiredCells does not change A4 (HD-A4-02)', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => {
    c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A4'], notApplicableAxes: ['A2', 'A3'].map((a) => ({ axis: a, rationale: 'x' })) };
    c.controls = (c.controls as Mutable[]).map((ctl) => ({ ...ctl, evaluationPairs: ['BEFORE'] }));
  });
  input.runRecords = input.runRecords.filter((r) => r.cell === 'R0' || r.cell === 'P0');
  const baseline = a4(input);
  assert.equal(baseline.status, 'PASS');
  // A supplemental P1 record with engagement=false and a mismatching value.
  const extra = gateRunRecord(input, 'P1', 'scenario-main', 1);
  extra.engagement = [{ engagementId: 'engagement-target', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: false }];
  ((extra.observations as Mutable[])[1] as Mutable).value = 999;
  input.runRecords.push(seal(extra));
  const after = a4(input);
  assert.equal(after.status, 'PASS', JSON.stringify(after));
  assert.equal(after.engagement?.checkedRecordCount, baseline.engagement?.checkedRecordCount);
});

test('phantom engagement=false wins over an UNVERIFIED engagement condition (conservative aggregation)', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R0', 'scenario-main', 1), engagementFalse);
  editRun(input, isRun('P1', 'scenario-neutral', 1), engagementFalse);
  const r = a4(input);
  assert.equal(r.status, 'FAIL');
  assert.deepEqual(r.reasons, [
    { reasonCode: 'behavioral_mismatch', detail: 'target_not_engaged' },
    { reasonCode: 'reference_not_reproducible', detail: 'reference_target_not_engaged' },
  ]);
});

test('A4 NOT_APPLICABLE when declared by the contract', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => {
    c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A3'], notApplicableAxes: [{ axis: 'A4', rationale: 'x' }] };
  });
  assert.equal(a4(input).status, 'NOT_APPLICABLE');
});

test('the axis layer never claims independence, an overall verdict or a report (all axes)', () => {
  const layer = evaluateAxisLayer(syntheticGateInput());
  assert.deepEqual(
    [layer.correspondence[0].status, layer.correspondence[1].status, layer.delta.status, layer.control.status],
    ['PASS', 'PASS', 'PASS', 'PASS'],
  );
  const text = JSON.stringify(layer);
  // Keys and values only: the limitation text itself mentions that no VerificationReport is produced.
  for (const forbidden of ['"independence":', '"overallVerdict":', '"third_party_verified"', '"replayable_by_recipient"', '"artifactType":"VerificationReport"'])
    assert.equal(text.includes(forbidden), false, forbidden);
});
