// A1 / A2 correspondence on synthetic inputs (Core-2 Stage 2). No A3, A4 or overall verdict.
import assert from 'node:assert/strict';
import test from 'node:test';
import canonicalize from 'canonicalize';
import { evaluateCorrespondence } from '../src/correspondence/a1-a2.ts';
import type { AxisCorrespondenceResult, ObservableCorrespondenceResult } from '../src/correspondence/types.ts';
import { editRun, isRun, syntheticGateInput, type GateInput } from './support/gate-fixtures.ts';
import { seal } from './support/synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;

function axis(input: GateInput, name: 'A1' | 'A2'): AxisCorrespondenceResult {
  const result = evaluateCorrespondence(input).axes.find((a) => a.axis === name);
  if (result === undefined) throw new Error('axis missing');
  return result;
}

function unit(result: AxisCorrespondenceResult, observableId: string, scenarioId = 'scenario-main'): ObservableCorrespondenceResult {
  const found = result.observableResults.find((r) => r.observableId === observableId && r.scenarioId === scenarioId);
  if (found === undefined) throw new Error(`unit ${scenarioId}/${observableId} missing`);
  return found;
}

// Sets the value of one observable in the selected records (the record is re-sealed).
function setValue(input: GateInput, predicate: (r: Mutable) => boolean, observableId: string, value: unknown): void {
  editRun(input, predicate, (r) => {
    const obs = (r.observations as Mutable[]).find((o) => o.observableId === observableId);
    if (obs === undefined) throw new Error('observation missing');
    obs.value = value;
  });
}

function setContract(input: GateInput, mutate: (c: Mutable) => void): void {
  const contract = structuredClone(input.contract);
  mutate(contract);
  input.contract = seal(contract);
  editRun(input, () => true, (r) => (r.contractDigest = input.contract.digest));
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
}

const observable = (c: Mutable, id: string): Mutable => (c.observables as Mutable[]).find((o) => o.observableId === id) as Mutable;

test('baseline: A1 and A2 PASS over all scenarios × required observables', () => {
  for (const name of ['A1', 'A2'] as const) {
    const result = axis(syntheticGateInput(), name);
    assert.equal(result.status, 'PASS', JSON.stringify(result));
    assert.deepEqual(result.reasons, []);
    // 2 scenarios × 3 required observables (obs-shape is optional and not used).
    assert.equal(result.observableResults.length, 6);
    assert.ok(result.observableResults.every((r) => r.observableId !== 'obs-shape'));
    assert.equal(result.evidenceClass, 'synthetic');
  }
});

test('all pairs: 3 reference trials × 3 phantom trials = 9 comparisons, 3 stability pairs', () => {
  const r = unit(axis(syntheticGateInput(), 'A1'), 'obs-count');
  assert.equal(r.comparisonCount, 9);
  assert.equal(r.referenceStabilityComparisonCount, 3);
  assert.equal(r.referenceTrialIds.length, 3);
  assert.equal(r.phantomTrialIds.length, 3);
});

test('all pairs: 1 mismatching pair out of 9 is FAIL behavioral_mismatch', () => {
  const input = syntheticGateInput();
  // obs-count uses NUMERIC_TOLERANCE absTol=10; 7 vs 30 is outside.
  setValue(input, isRun('P0', 'scenario-main', 3), 'obs-count', 30);
  const result = axis(input, 'A1');
  const r = unit(result, 'obs-count');
  assert.equal(r.status, 'FAIL');
  assert.equal(r.reasonCode, 'behavioral_mismatch');
  assert.equal(r.comparisonCount, 9);
  assert.equal(r.evidenceReferences.length, 3); // P0 trial 3 against each of the 3 R0 trials
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.reasons, [{ reasonCode: 'behavioral_mismatch' }]);
});

test('all pairs: only the first trials match, the rest do not -> FAIL (no first-trial shortcut)', () => {
  const input = syntheticGateInput();
  setValue(input, (r) => r.cell === 'P0' && r.scenarioId === 'scenario-main' && r.trialNumber !== 1, 'obs-count', 500);
  const r = unit(axis(input, 'A1'), 'obs-count');
  assert.equal(r.status, 'FAIL');
  assert.equal(r.evidenceReferences.length, 6);
});

test('all pairs: no representative value — a phantom median that matches cannot hide an outlier', () => {
  const input = syntheticGateInput();
  // Reference 7, 7, 7. Phantom 7, 7, 40: median 7 and mode 7 match, one trial does not.
  setValue(input, isRun('P1', 'scenario-neutral', 2), 'obs-count', 40);
  const r = unit(axis(input, 'A2'), 'obs-count', 'scenario-neutral');
  assert.equal(r.status, 'FAIL');
  // An averaging / majority shortcut would also pass here: 6 of 9 pairs match.
  assert.equal(r.comparisonCount - r.evidenceReferences.length, 6);
});

test('all pairs: 9 / 9 matches within tolerance -> PASS', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('P0', 'scenario-main', 1), 'obs-count', 17); // |7-17| = 10 = absTol (boundary)
  setValue(input, isRun('P0', 'scenario-main', 2), 'obs-count', 0);
  assert.equal(unit(axis(input, 'A1'), 'obs-count').status, 'PASS');
});

test('reference stability: unstable R0 -> A1 UNVERIFIED reference_not_reproducible, not a phantom mismatch', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('R0', 'scenario-main', 2), 'obs-count', 100);
  const result = axis(input, 'A1');
  const r = unit(result, 'obs-count');
  assert.equal(r.status, 'UNVERIFIED');
  assert.equal(r.reasonCode, 'reference_not_reproducible');
  assert.equal(r.comparisonCount, 0); // reference × phantom not evaluated
  assert.ok(r.evidenceReferences.every((e) => e.kind === 'reference_unstable'));
  assert.equal(result.status, 'UNVERIFIED');
  assert.ok(result.reasons.every((x) => x.reasonCode !== 'behavioral_mismatch'));
  // A2 is untouched by R0.
  assert.equal(axis(input, 'A2').status, 'PASS');
});

test('reference stability: unstable R1 -> A2 UNVERIFIED reference_not_reproducible; stable R1 is evaluated', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('R1', 'scenario-neutral', 3), 'obs-category', 'error');
  const r = unit(axis(input, 'A2'), 'obs-category', 'scenario-neutral');
  assert.equal(r.status, 'UNVERIFIED');
  assert.equal(r.reasonCode, 'reference_not_reproducible');
  assert.equal(axis(input, 'A1').status, 'PASS');
  assert.equal(unit(axis(syntheticGateInput(), 'A2'), 'obs-category').comparisonCount, 9);
});

test('reference stability uses all three trials (the third trial alone breaks it)', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('R0', 'scenario-main', 3), 'obs-threw', false);
  const r = unit(axis(input, 'A1'), 'obs-threw');
  assert.equal(r.reasonCode, 'reference_not_reproducible');
  assert.equal(r.evidenceReferences.length, 2); // trial 3 against trials 1 and 2
});

test('an unstable reference is UNVERIFIED even if the phantom would mismatch', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('R0', 'scenario-main', 1), 'obs-count', 900);
  setValue(input, (r) => r.cell === 'P0' && r.scenarioId === 'scenario-main', 'obs-count', 600);
  const r = unit(axis(input, 'A1'), 'obs-count');
  assert.equal(r.status, 'UNVERIFIED');
  assert.equal(r.reasonCode, 'reference_not_reproducible');
});

test('healthy reference outside the declared domain -> observation_contract_missing / reference_domain_mismatch (TA-ACC-33)', () => {
  const input = syntheticGateInput();
  setValue(input, (r) => r.cell === 'R0' && r.scenarioId === 'scenario-main', 'obs-count', 5000); // domain max 1000
  const r = unit(axis(input, 'A1'), 'obs-count');
  assert.equal(r.status, 'UNVERIFIED');
  assert.equal(r.reasonCode, 'observation_contract_missing');
  assert.equal(r.detail, 'reference_domain_mismatch');
});

test('healthy type / domain difference on the phantom -> FAIL behavioral_mismatch (TA-ACC-10)', () => {
  for (const value of ['7', 7.5, true, null, 1001]) {
    const input = syntheticGateInput();
    setValue(input, isRun('P1', 'scenario-main', 1), 'obs-count', value);
    const r = unit(axis(input, 'A2'), 'obs-count');
    assert.equal(r.status, 'FAIL', String(value));
    assert.equal(r.reasonCode, 'behavioral_mismatch');
    assert.ok(r.evidenceReferences.every((e) => e.kind === 'phantom_outside_domain'));
  }
});

test('EXACT through A1: key order does not matter, coercion is not allowed', () => {
  const exactStructural = (c: Mutable): void => {
    const o = observable(c, 'obs-shape');
    o.required = true;
    o.correspondence = { relation: 'EXACT' };
  };
  const input = syntheticGateInput();
  setContract(input, exactStructural);
  editRun(input, () => true, (r) => {
    (r.observations as Mutable[]).push({
      observableId: 'obs-shape',
      extractionStatus: 'ok',
      provenanceAssurance: 'runner_recorded',
      value: r.cell === 'P0' ? { b: [1, { c: 'x' }], a: 1 } : { a: 1, b: [1, { c: 'x' }] },
    });
  });
  assert.equal(unit(axis(input, 'A1'), 'obs-shape').status, 'PASS');
  for (const value of [{ a: '1', b: [1, { c: 'x' }] }, { a: 1, b: [1, { c: 'x' }], d: null }, { a: true, b: [1, { c: 'x' }] }]) {
    const changed = structuredClone(input);
    setValue(changed, isRun('P0', 'scenario-main', 2), 'obs-shape', value);
    assert.equal(unit(axis(changed, 'A1'), 'obs-shape').status, 'FAIL', JSON.stringify(value));
  }
});

test('STRUCTURAL through A2: same shape with different leaf values passes, different shape fails', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => (observable(c, 'obs-shape').required = true));
  editRun(input, () => true, (r) => {
    (r.observations as Mutable[]).push({
      observableId: 'obs-shape',
      extractionStatus: 'ok',
      provenanceAssurance: 'runner_recorded',
      value: { items: [r.trialNumber, 'v'], ok: r.cell === 'P1' },
    });
  });
  assert.equal(unit(axis(input, 'A2'), 'obs-shape').status, 'PASS');
  const changed = structuredClone(input);
  setValue(changed, isRun('P1', 'scenario-main', 1), 'obs-shape', { items: [1, 'v', 'extra'], ok: true });
  assert.equal(unit(axis(changed, 'A2'), 'obs-shape').status, 'FAIL');
});

test('ENUM_EQUIVALENCE through A1 (HD-S3-01)', () => {
  // same class + different values -> PASS
  const input = syntheticGateInput();
  setValue(input, (r) => r.cell === 'P0', 'obs-category', 'OK'); // same declared class as "ok"
  assert.equal(unit(axis(input, 'A1'), 'obs-category').status, 'PASS');
  // exact equal + outside every class -> PASS
  const custom = syntheticGateInput();
  setValue(custom, (r) => r.cell === 'R0' || r.cell === 'P0', 'obs-category', 'custom');
  const c = unit(axis(custom, 'A1'), 'obs-category');
  assert.equal(c.status, 'PASS', JSON.stringify(c));
  // outside every class + different values -> FAIL behavioral_mismatch (not a domain problem)
  const other = structuredClone(custom);
  setValue(other, isRun('P0', 'scenario-main', 1), 'obs-category', 'other');
  const o = unit(axis(other, 'A1'), 'obs-category');
  assert.equal(o.status, 'FAIL');
  assert.equal(o.reasonCode, 'behavioral_mismatch');
  assert.ok(o.evidenceReferences.every((e) => e.kind === 'relation_not_satisfied'));
  // different declared classes -> FAIL
  const classes = syntheticGateInput();
  setValue(classes, isRun('P0', 'scenario-main', 1), 'obs-category', 'error');
  assert.equal(unit(axis(classes, 'A1'), 'obs-category').status, 'FAIL');
  // a true domain violation of the reference (not a string) -> reference_domain_mismatch
  const domain = syntheticGateInput();
  setValue(domain, (r) => r.cell === 'R0' && r.scenarioId === 'scenario-main', 'obs-category', 7);
  const d = unit(axis(domain, 'A1'), 'obs-category');
  assert.equal(d.status, 'UNVERIFIED');
  assert.equal(d.reasonCode, 'observation_contract_missing');
  assert.equal(d.detail, 'reference_domain_mismatch');
  // a reference value outside every class is NOT a domain mismatch
  assert.notEqual(c.detail, 'reference_domain_mismatch');
});

test('A1/A2 NUMERIC_TOLERANCE with large opposite-sign values does not rely on subtraction overflow', () => {
  const input = syntheticGateInput();
  const contract = structuredClone(input.contract);
  const o = (contract.observables as Mutable[]).find((x) => x.observableId === 'obs-count') as Mutable;
  o.domain = { kind: 'finite_number' };
  o.correspondence = { relation: 'NUMERIC_TOLERANCE', absTol: Number.MAX_VALUE };
  o.delta = { policy: 'NUMERIC_DELTA_TOLERANCE', deltaAbsTol: 0 };
  setContract(input, (c) => Object.assign(c, contract));
  setValue(input, (r) => r.cell === 'R0', 'obs-count', -1e308);
  setValue(input, (r) => r.cell === 'P0' && r.scenarioId === 'scenario-main', 'obs-count', 1e308);
  setValue(input, (r) => r.cell === 'P0' && r.scenarioId === 'scenario-neutral', 'obs-count', 7e307);
  const a1 = axis(input, 'A1');
  assert.equal(unit(a1, 'obs-count').status, 'FAIL'); // |2e308| > MAX_VALUE
  assert.equal(unit(a1, 'obs-count', 'scenario-neutral').status, 'PASS'); // 1.7e308 <= MAX_VALUE
});

test('NUMERIC_TOLERANCE uses correspondence parameters only, never deltaPolicy tolerances', () => {
  // obs-count: correspondence absTol=10, delta NUMERIC_DELTA_TOLERANCE deltaAbsTol=0.
  const input = syntheticGateInput();
  setValue(input, isRun('P0', 'scenario-main', 1), 'obs-count', 16);
  assert.equal(unit(axis(input, 'A1'), 'obs-count').status, 'PASS');
  // Widening the delta tolerance changes nothing; narrowing the correspondence tolerance does.
  const delta = structuredClone(input);
  setContract(delta, (c) => (observable(c, 'obs-count').delta = { policy: 'NUMERIC_DELTA_TOLERANCE', deltaAbsTol: 1000 }));
  setValue(delta, isRun('P0', 'scenario-main', 1), 'obs-count', 18);
  assert.equal(unit(axis(delta, 'A1'), 'obs-count').status, 'FAIL');
  const corr = structuredClone(input);
  setContract(corr, (c) => (observable(c, 'obs-count').correspondence = { relation: 'NUMERIC_TOLERANCE', absTol: 1 }));
  assert.equal(unit(axis(corr, 'A1'), 'obs-count').status, 'FAIL');
});

test('NOT_APPLICABLE axes declared by the contract are not evaluated', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => {
    c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A4'], notApplicableAxes: ['A2', 'A3'].map((a) => ({ axis: a, rationale: 'x' })) };
    c.controls = (c.controls as Mutable[]).map((ctl) => ({ ...ctl, evaluationPairs: ['BEFORE'] }));
  });
  input.runRecords = input.runRecords.filter((r) => r.cell === 'R0' || r.cell === 'P0');
  const a2 = axis(input, 'A2');
  assert.equal(a2.status, 'NOT_APPLICABLE');
  assert.equal(a2.observableResults.length, 0);
  assert.equal(axis(input, 'A1').status, 'PASS');
});

test('preconditions: a non-clear global gate blocks A1/A2 without re-judging it', () => {
  const input = syntheticGateInput();
  input.verifierContext = { ...input.verifierContext, verifierVersion: '9.9.9' }; // S2
  for (const name of ['A1', 'A2'] as const) {
    const result = axis(input, name);
    assert.equal(result.status, 'NOT_EVALUATED');
    assert.equal(result.observableResults.length, 0);
    assert.deepEqual(result.blockingGates.map((g) => [g.stage, g.reasonCodes]), [['S2', ['verifier_integrity_failure']]]);
    assert.deepEqual(result.reasons, []);
  }
});

test('preconditions: a cell-scoped gate finding blocks only the axes it affects', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R1', 'scenario-main', 2), (r) => (r.provenanceAssurance = 'claim')); // S6, R1
  assert.equal(axis(input, 'A2').status, 'NOT_EVALUATED');
  assert.deepEqual(axis(input, 'A2').blockingGates.map((g) => [g.stage, g.reasonCodes]), [['S6', ['observation_provenance_insufficient']]]);
  assert.equal(axis(input, 'A1').status, 'PASS');
  // A positive mock finding (S7) is not turned into behavioral_mismatch by A1.
  const mocked = syntheticGateInput();
  editRun(mocked, isRun('P0', 'scenario-main', 1), (r) => {
    r.targetSubstitution = { targetArtifactDigest: mocked.changeSet.beforeArtifactDigest, kind: 'MOCK', provenanceAssurance: 'runner_recorded' };
  });
  const a1 = axis(mocked, 'A1');
  assert.equal(a1.status, 'NOT_EVALUATED');
  assert.deepEqual(a1.blockingGates.map((g) => g.reasonCodes), [['target_was_mocked']]);
});

test('monotonicity (TA-ACC-01, A1/A2 part): removing or breaking required data never yields PASS', () => {
  // Each mutation lists the axes that depend on the removed / broken data.
  const mutations: [(i: GateInput) => void, readonly ('A1' | 'A2')[]][] = [
    [(i) => (i.runRecords = i.runRecords.filter((r) => !isRun('P0', 'scenario-main', 1)(r))), ['A1']],
    [(i) => editRun(i, isRun('R0', 'scenario-main', 1), (r) => (r.observations = [])), ['A1']],
    [(i) => editRun(i, isRun('P1', 'scenario-main', 1), (r) => (r.engagement = [])), ['A2']],
    [(i) => editRun(i, isRun('R1', 'scenario-main', 1), (r) => (((r.observations as Mutable[])[0] as Mutable).provenanceAssurance = 'absent')), ['A2']],
    [(i) => (i.approvals = []), ['A1', 'A2']],
    [(i) => (i.candidate = { ...i.candidate, generatorId: 'tampered' }), ['A1', 'A2']],
  ];
  for (const [mutate, dependent] of mutations) {
    const input = syntheticGateInput();
    mutate(input);
    const result = evaluateCorrespondence(input);
    for (const name of dependent) {
      const status = result.axes.find((a) => a.axis === name)?.status;
      assert.notEqual(status, 'PASS', `${name}: ${JSON.stringify(result.axes.map((a) => a.status))}`);
    }
  }
});

test('determinism and order invariance (TA-ACC-02, 23): same JCS output, regardless of record order and trial numbering', () => {
  const input = syntheticGateInput();
  setValue(input, isRun('P0', 'scenario-main', 2), 'obs-count', 50);
  const first = canonicalize(evaluateCorrespondence(input).axes);
  assert.equal(canonicalize(evaluateCorrespondence(structuredClone(input)).axes), first);
  const reordered = structuredClone(input);
  reordered.runRecords.reverse();
  assert.equal(canonicalize(evaluateCorrespondence(reordered).axes), first);
  const renumbered = structuredClone(input);
  editRun(renumbered, (r) => r.cell === 'P0', (r) => (r.trialNumber = 10 - (r.trialNumber as number)));
  const a = evaluateCorrespondence(renumbered).axes[0];
  assert.equal(a.status, 'FAIL');
  assert.equal(unit(a, 'obs-count').evidenceReferences.length, 3);
});

test('results carry no observation values, no independence claim and no overall verdict', () => {
  const canary = 'SYNTHETIC_PRIVATE_VALUE_DO_NOT_COPY';
  const input = syntheticGateInput();
  setContract(input, (c) => {
    const o = observable(c, 'obs-shape');
    o.required = true;
    o.correspondence = { relation: 'EXACT' };
  });
  editRun(input, () => true, (r) => {
    (r.observations as Mutable[]).push({ observableId: 'obs-shape', extractionStatus: 'ok', provenanceAssurance: 'runner_recorded', value: { secret: canary } });
  });
  const result = evaluateCorrespondence(input);
  const text = JSON.stringify(result);
  assert.equal(text.includes(canary), false);
  for (const forbidden of ['overallVerdict', 'independence', 'third_party_verified', 'replayable_by_recipient', 'A3', 'A4'])
    assert.equal(text.includes(`"${forbidden}"`), false, forbidden);
  assert.equal(result.axes.length, 2);
});

test('synthetic evidence is never reported as measured (TA-ACC-05, A1/A2 part)', () => {
  const result = evaluateCorrespondence(syntheticGateInput());
  assert.ok(result.axes.every((a) => a.evidenceClass === 'synthetic'));
});
