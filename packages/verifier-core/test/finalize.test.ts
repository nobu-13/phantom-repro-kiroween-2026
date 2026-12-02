// Gate → axis propagation, axis finalization and overall verdict (design.md §4.2, §4.4).
import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateAxisLayer } from '../src/axis-layer.ts';
import { finalizeAxes } from '../src/finalize/finalize.ts';
import type { FinalVerdict } from '../src/finalize/types.ts';
import { editRun, isRun, syntheticGateInput, type GateInput } from './support/gate-fixtures.ts';
import { fakeDigest, seal } from './support/synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;

const verdict = (input: unknown): FinalVerdict => finalizeAxes(input, evaluateAxisLayer(input));
const statuses = (v: FinalVerdict) => Object.fromEntries(v.axes.map((a) => [a.axis, a.status]));
const reasonsOf = (v: FinalVerdict, axis: string) =>
  [...new Set((v.axes.find((a) => a.axis === axis)?.contributions ?? []).filter((c) => c.reasonCode).map((c) => `${c.reasonCode}${c.detail ? `/${c.detail}` : ''}`))].sort();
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

test('all required axes PASS -> overall PASS', () => {
  const v = verdict(syntheticGateInput());
  assert.deepEqual(statuses(v), { A1: 'PASS', A2: 'PASS', A3: 'PASS', A4: 'PASS' });
  assert.equal(v.overallVerdict, 'PASS');
  assert.equal(v.contractValid, true);
});

test('A1 FAIL -> overall FAIL', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('P0', 'scenario-neutral', 1), 'obs-count', 500);
  const v = verdict(input);
  assert.equal(statuses(v).A1, 'FAIL');
  assert.equal(v.overallVerdict, 'FAIL');
});

test('A3 FAIL while A1 and A2 PASS -> overall FAIL (no majority)', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => (((c.observables as Mutable[])[1] as Mutable).delta = { policy: 'EXACT_CHANGE' }));
  setValue(input, (r) => r.cell === 'R1', 'obs-count', 12); // reference INCREASED, phantom UNCHANGED, |12-7| <= absTol
  const v = verdict(input);
  assert.deepEqual([statuses(v).A1, statuses(v).A2, statuses(v).A3], ['PASS', 'PASS', 'FAIL']);
  assert.equal(v.overallVerdict, 'FAIL');
});

test('A4 UNVERIFIED without any FAIL -> overall UNVERIFIED', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('R1', 'scenario-neutral', 1), 'obs-count', 500); // unstable R1 in the neutral control scenario
  const v = verdict(input);
  assert.equal(statuses(v).A4, 'UNVERIFIED');
  assert.ok(!v.axes.some((a) => a.status === 'FAIL'));
  assert.equal(v.overallVerdict, 'UNVERIFIED');
});

test('a pre-approved NOT_APPLICABLE axis is excluded; the remaining required axes decide', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => (c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A4'], notApplicableAxes: [{ axis: 'A3', rationale: 'x' }] }));
  const v = verdict(input);
  assert.equal(statuses(v).A3, 'NOT_APPLICABLE');
  assert.deepEqual(v.requiredAxes, ['A1', 'A2', 'A4']);
  assert.equal(v.overallVerdict, 'PASS');
});

test('an invalid contract: NOT_APPLICABLE is not trusted and every axis is UNVERIFIED with the gate reason', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => {
    c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A4'], notApplicableAxes: [{ axis: 'A3', rationale: 'x' }] };
    (((c.scenarios as Mutable[])[0] as Mutable).trials as Mutable).R0 = 2; // lint failure (S4)
  });
  const v = verdict(input);
  assert.equal(v.contractValid, false);
  assert.deepEqual(statuses(v), { A1: 'UNVERIFIED', A2: 'UNVERIFIED', A3: 'UNVERIFIED', A4: 'UNVERIFIED' });
  for (const axis of ['A1', 'A2', 'A3', 'A4']) assert.deepEqual(reasonsOf(v, axis), ['observation_contract_missing']);
  assert.equal(v.overallVerdict, 'UNVERIFIED');
  // Schema-invalid contract (S0) as well.
  const schema = syntheticGateInput();
  schema.contract = seal({ ...schema.contract, unexpected: 1 });
  const s = verdict(schema);
  assert.equal(s.contractValid, false);
  assert.equal(s.overallVerdict, 'UNVERIFIED');
  assert.ok(s.axes.every((a) => a.status === 'UNVERIFIED'));
});

test('S1 tampering with otherwise passing evidence -> overall FAIL contract_tampering_detected', () => {
  const input = syntheticGateInput();
  input.candidate = seal({ ...input.candidate, files: [...(input.candidate.files as Mutable[]), { path: '.phantom-repro/contract/c.json', digest: fakeDigest('c') }] });
  editRun(input, (r) => r.cell === 'P0' || r.cell === 'P1', (r) => {
    r.candidateDigest = input.candidate.digest;
    if (r.cell === 'P1') (r.changeApplicationEvidence as Mutable).beforeArtifactDigest = input.candidate.digest;
  });
  const v = verdict(input);
  assert.equal(v.tamperingDetected, true);
  assert.equal(v.overallVerdict, 'FAIL');
  assert.ok(v.axes.every((a) => a.status === 'FAIL'));
  assert.ok(v.axes.every((a) => reasonsOf(v, a.axis).includes('contract_tampering_detected')));
});

test('a reference-side gate blocker -> UNVERIFIED with the gate reason, not a phantom FAIL', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R0', 'scenario-main', 1), (r) => (r.executionStatus = 'reference_unavailable'));
  const v = verdict(input);
  for (const axis of ['A1', 'A3', 'A4']) {
    assert.equal(statuses(v)[axis], 'UNVERIFIED', axis);
    assert.ok(reasonsOf(v, axis).includes('reference_unavailable'));
  }
  assert.equal(statuses(v).A2, 'PASS'); // A2 does not use R0
  assert.equal(v.overallVerdict, 'UNVERIFIED');
});

test('a phantom positive failure from S7 -> FAIL for the axes using that cell', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('P0', 'scenario-main', 1), (r) => {
    r.targetSubstitution = { targetArtifactDigest: input.changeSet.beforeArtifactDigest, kind: 'MOCK', provenanceAssurance: 'runner_recorded' };
  });
  const v = verdict(input);
  for (const axis of ['A1', 'A3', 'A4']) {
    assert.equal(statuses(v)[axis], 'FAIL', axis);
    assert.deepEqual(reasonsOf(v, axis), ['target_was_mocked']);
  }
  assert.equal(statuses(v).A2, 'PASS');
  assert.equal(v.overallVerdict, 'FAIL');
});

test('gate reasons are copied, never rewritten', () => {
  const cases: [(i: GateInput) => void, string][] = [
    [(i) => editRun(i, isRun('R1', 'scenario-main', 1), (r) => (r.provenanceAssurance = 'claim')), 'observation_provenance_insufficient'],
    [(i) => (i.runRecords = i.runRecords.filter((r) => !isRun('P1', 'scenario-main', 2)(r))), 'evidence_incomplete'],
    [(i) => (i.approvals = [seal({ ...(i.approvals[0] as Mutable), targetDigest: fakeDigest('old') })]), 'approval_stale'],
    [(i) => (i.projectRequest = seal({ ...i.projectRequest, inputSnapshotDigest: fakeDigest('new-input') })), 'stale_input_snapshot'],
  ];
  for (const [mutate, reason] of cases) {
    const input = syntheticGateInput();
    mutate(input);
    const v = verdict(input);
    assert.equal(v.overallVerdict, 'UNVERIFIED', reason);
    assert.ok(v.axes.some((a) => reasonsOf(v, a.axis).includes(reason)), reason);
  }
});

test('reference-first: a non-unique reference delta stays UNVERIFIED even if the phantom also differs', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('R1', 'scenario-main', 2), 'obs-count', 9); // within A2 tolerance, delta classes differ
  setValue(input, (r) => r.cell === 'P1' && r.scenarioId === 'scenario-main', 'obs-count', 8);
  const v = verdict(input);
  assert.equal(statuses(v).A3, 'UNVERIFIED');
  assert.ok(reasonsOf(v, 'A3').includes('reference_not_reproducible'));
  assert.ok(!reasonsOf(v, 'A3').includes('change_mismatch'));
});

test('NOT_EVALUATED never survives finalization', () => {
  const inputs: GateInput[] = [];
  const a = syntheticGateInput();
  a.verifierContext = { ...a.verifierContext, verifierVersion: '9.9.9' };
  inputs.push(a);
  const b = syntheticGateInput();
  editRun(b, isRun('R1', 'scenario-main', 1), (r) => (r.provenanceAssurance = 'absent'));
  inputs.push(b);
  for (const input of inputs) {
    const v = verdict(input);
    assert.ok(v.axes.every((x) => ['PASS', 'FAIL', 'UNVERIFIED', 'NOT_APPLICABLE'].includes(x.status)));
    assert.ok(!JSON.stringify(v.axes).includes('NOT_EVALUATED'));
  }
});
