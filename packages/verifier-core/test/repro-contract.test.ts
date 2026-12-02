// ReproContract schema + Core-1 contract lint (TA-ACC-15/16/18/32 contract side/38 first half/41, design.md §2.6, §4.1, §4.7).
import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveRequiredCells, validateReproContract } from '../src/validation/repro-contract.ts';
import { assertAccepted, assertRejected } from './support/assert-result.ts';
import { seal, syntheticReproContract } from './support/synthetic-fixtures.ts';

type Mutable = Record<string, unknown>;
const CODE = 'observation_contract_missing';

function observable(contract: Mutable, index: number): Mutable {
  return (contract.observables as Mutable[])[index] as Mutable;
}

function rejectsWith(mutate: (contract: Mutable) => void, rule: string): void {
  const contract = syntheticReproContract();
  mutate(contract);
  assertRejected(validateReproContract(contract), rule, CODE);
}

test('synthetic contract fixture is accepted', () => {
  assertAccepted(validateReproContract(syntheticReproContract()));
});

test('missing required field is rejected', () => {
  for (const key of ['mode', 'scenarios', 'observables', 'controls', 'engagementObservations', 'limitations', 'digest'])
    rejectsWith((c) => delete c[key], 'required_field_missing');
});

test('forbidden and unknown fields are rejected', () => {
  rejectsWith((c) => (c.expectedFromCandidate = []), 'forbidden_field');
  rejectsWith((c) => (c.extra = true), 'unknown_field');
});

test('unknown correspondenceRelation is rejected', () => {
  rejectsWith((c) => (observable(c, 0).correspondence = { relation: 'FUZZY' }), 'unknown_correspondence_relation');
  rejectsWith((c) => (observable(c, 0).correspondence = { relation: 'exact' }), 'unknown_correspondence_relation');
});

test('arbitrary predicates and executable comparisons are rejected', () => {
  rejectsWith((c) => (observable(c, 0).correspondence = { relation: 'EXACT', predicate: 'a === b' }), 'arbitrary_comparison_forbidden');
  rejectsWith((c) => (observable(c, 0).correspondence = { relation: 'EXACT', regex: '.*' }), 'arbitrary_comparison_forbidden');
  rejectsWith((c) => (observable(c, 0).delta = { policy: 'EXACT_CHANGE', comparator: 'x' }), 'arbitrary_comparison_forbidden');
  rejectsWith((c) => (observable(c, 0).script = 'return true'), 'forbidden_field');
});

test('invalid relation / observableType combination is rejected', () => {
  rejectsWith((c) => (observable(c, 0).correspondence = { relation: 'STRUCTURAL' }), 'relation_not_allowed_for_observable_type');
  rejectsWith((c) => (observable(c, 3).correspondence = { relation: 'NUMERIC_TOLERANCE', absTol: 1 }), 'relation_not_allowed_for_observable_type');
});

test('unknown deltaPolicy is rejected', () => {
  rejectsWith((c) => (observable(c, 0).delta = { policy: 'ANY_CHANGE' }), 'unknown_delta_policy');
});

test('invalid deltaPolicy / observableType combination is rejected', () => {
  // D-05: presence allows EXACT_CHANGE only.
  rejectsWith((c) => (observable(c, 0).delta = { policy: 'STRUCTURAL_CHANGE' }), 'delta_policy_not_allowed_for_observable_type');
  rejectsWith((c) => (observable(c, 2).delta = { policy: 'NUMERIC_DELTA_TOLERANCE', deltaAbsTol: 1 }), 'delta_policy_not_allowed_for_observable_type');
});

test('axis 3 required: every required observable needs a deltaPolicy', () => {
  rejectsWith((c) => delete observable(c, 1).delta, 'delta_policy_missing');
});

test('axis 3 declared NOT_APPLICABLE: deltaPolicy may be omitted', () => {
  const contract = syntheticReproContract();
  contract.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A4'], notApplicableAxes: [{ axis: 'A3', rationale: '合成fixture' }] };
  delete observable(contract, 1).delta;
  assertAccepted(validateReproContract(seal(contract)));
});

test('NUMERIC_DELTA_TOLERANCE needs its own parameters and cannot borrow absTol/relTol', () => {
  rejectsWith((c) => (observable(c, 1).delta = { policy: 'NUMERIC_DELTA_TOLERANCE' }), 'delta_tolerance_missing');
  rejectsWith((c) => (observable(c, 1).delta = { policy: 'NUMERIC_DELTA_TOLERANCE', absTol: 1 }), 'correspondence_parameter_in_delta');
});

test('invalid tolerances are rejected', () => {
  for (const absTol of [-1, -0, Number.NaN, Number.POSITIVE_INFINITY, '1'])
    rejectsWith((c) => (observable(c, 1).correspondence = { relation: 'NUMERIC_TOLERANCE', absTol }), 'invalid_tolerance');
  rejectsWith((c) => (observable(c, 1).correspondence = { relation: 'NUMERIC_TOLERANCE' }), 'tolerance_missing');
  rejectsWith((c) => (observable(c, 1).delta = { policy: 'NUMERIC_DELTA_TOLERANCE', deltaRelTol: -0.5 }), 'invalid_tolerance');
});

test('overlapping equivalence classes are rejected', () => {
  rejectsWith(
    (c) =>
      (observable(c, 2).correspondence = {
        relation: 'ENUM_EQUIVALENCE',
        classes: [
          { classId: 'a', members: ['ok'] },
          { classId: 'b', members: ['ok', 'error'] },
        ],
      }),
    'overlapping_equivalence_class',
  );
  rejectsWith(
    (c) =>
      (observable(c, 2).delta = {
        policy: 'EQUIVALENCE_CLASS_CHANGE',
        classes: [
          { classId: 'a', members: ['ok'] },
          { classId: 'b', members: ['ok'] },
        ],
      }),
    'overlapping_equivalence_class',
  );
  rejectsWith(
    (c) => (observable(c, 2).correspondence = { relation: 'ENUM_EQUIVALENCE', classes: [{ classId: 'a', members: [1] }] }),
    'class_member_outside_domain',
  );
});

test('trials below 3 for a required scenario are rejected', () => {
  rejectsWith((c) => (((c.scenarios as Mutable[])[0] as Mutable).trials = { R0: 3, R1: 2, P0: 3, P1: 3 }), 'trials_below_minimum');
  rejectsWith((c) => (((c.scenarios as Mutable[])[0] as Mutable).trials = { R0: 3, R1: 3, P0: 3.5, P1: 3 }), 'expected_safe_integer');
});

test('missing control is rejected', () => {
  rejectsWith((c) => (c.controls = []), 'control_missing');
  rejectsWith((c) => (c.controls = [{ controlId: 'x', kind: 'random', scenarioId: 'scenario-main' }]), 'unknown_enum_value');
  rejectsWith((c) => (c.controls = [{ controlId: 'x', kind: 'neutral', scenarioId: 'nope' }]), 'unknown_scenario_reference');
});

test('missing required engagement declaration is rejected', () => {
  rejectsWith((c) => (c.engagementObservations = []), 'engagement_declaration_missing');
  rejectsWith(
    (c) => (c.engagementObservations = [{ engagementId: 'e', required: false, methodId: 'm' }]),
    'engagement_declaration_missing',
  );
});

test('every axis must be required or declared NOT_APPLICABLE exactly once', () => {
  rejectsWith((c) => (c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A3'], notApplicableAxes: [] }), 'axis_mode_undeclared');
  rejectsWith(
    (c) => (c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A3', 'A4'], notApplicableAxes: [{ axis: 'A4', rationale: 'x' }] }),
    'duplicate_axis',
  );
});

test('exact decimal domains are unsupported in v1', () => {
  rejectsWith((c) => (observable(c, 1).domain = { kind: 'exact_decimal' }), 'exact_decimal_unsupported_v1');
  rejectsWith((c) => (observable(c, 1).domain = { kind: 'decimal128' }), 'unknown_domain_kind');
});

test('decimal-string domains allow only EXACT / EXACT_CHANGE', () => {
  const asIntegerString = (c: Mutable, correspondence: Mutable, delta: Mutable): void => {
    const o = observable(c, 1);
    o.domain = { kind: 'integer_string' };
    o.correspondence = correspondence;
    o.delta = delta;
  };
  const ok = syntheticReproContract();
  asIntegerString(ok, { relation: 'EXACT' }, { policy: 'EXACT_CHANGE' });
  assertAccepted(validateReproContract(seal(ok)));
  rejectsWith((c) => asIntegerString(c, { relation: 'NUMERIC_TOLERANCE', absTol: 1 }, { policy: 'EXACT_CHANGE' }), 'integer_string_requires_exact');
  rejectsWith(
    (c) => asIntegerString(c, { relation: 'EXACT' }, { policy: 'NUMERIC_DELTA_TOLERANCE', deltaAbsTol: 1 }),
    'integer_string_requires_exact_change',
  );
});

test('unsafe integers in a numeric domain are a contract defect', () => {
  rejectsWith((c) => (observable(c, 1).domain = { kind: 'safe_integer', min: 0, max: 2 ** 53 }), 'invalid_domain_bound');
  rejectsWith((c) => (observable(c, 1).domain = { kind: 'safe_integer', min: 10, max: 1 }), 'invalid_domain_bounds');
});

test('classification-like values do not leak into the contract', () => {
  rejectsWith((c) => (observable(c, 0).disclosure = 'public'), 'unknown_enum_value');
  rejectsWith((c) => (observable(c, 0).observableType = 'boolean'), 'unknown_observable_type');
});

test('non-empty normalizationRules are unsupported in Core-1 (not judged dangerous)', () => {
  const contract = syntheticReproContract();
  contract.normalizationRules = ['trim-whitespace'];
  const result = validateReproContract(seal(contract));
  assertRejected(result, 'normalization_unsupported_in_core_1', CODE);
  assert.ok(!result.ok && result.issues.every((issue) => issue.category === 'unsupported_in_core_1'));
});

test('v1 has no optional scenarios: every scenario needs 3 trials per cell', () => {
  rejectsWith((c) => (((c.scenarios as Mutable[])[1] as Mutable).required = false), 'unknown_field');
  rejectsWith((c) => (((c.scenarios as Mutable[])[1] as Mutable).trials = { R0: 1, R1: 1, P0: 1, P1: 1 }), 'trials_below_minimum');
});

test('mode.entry is required and closed', () => {
  rejectsWith((c) => delete (c.mode as Mutable).entry, 'required_field_missing');
  rejectsWith((c) => ((c.mode as Mutable).entry = 'exploration'), 'unknown_enum_value');
});

test('TA-ACC-07 (contract lint): a contract cannot rest on the exception message alone', () => {
  const messageOnly = (c: Mutable): void => {
    c.observables = [
      {
        observableId: 'obs-message',
        observableType: 'categorical',
        required: true,
        isExceptionMessage: true,
        correspondence: { relation: 'EXACT' },
        domain: { kind: 'string' },
        delta: { policy: 'EXACT_CHANGE' },
        extractorId: 'extractor-message',
        disclosure: 'private',
      },
      { ...observable(c, 0), required: false },
    ];
  };
  rejectsWith(messageOnly, 'message_only_observation');
  rejectsWith((c) => delete observable(c, 0).isExceptionMessage, 'required_field_missing');
  rejectsWith((c) => (c.controls = []), 'control_missing');
});

test('TA-ACC-07 (contract lint): a required non-message observation satisfies the lint', () => {
  const contract = syntheticReproContract();
  observable(contract, 0).isExceptionMessage = true;
  // obs-count and obs-category remain required non-message observations.
  assertAccepted(validateReproContract(seal(contract)));
});

// OQ-F-01 (Human Decision: APPROVED): the message-only rule applies in every mode.
// Expected results registered before the first run.
const MESSAGE_OBSERVABLE = {
  observableId: 'obs-message',
  observableType: 'categorical',
  required: true,
  isExceptionMessage: true,
  correspondence: { relation: 'EXACT' },
  domain: { kind: 'string' },
  delta: { policy: 'EXACT_CHANGE' },
  extractorId: 'extractor-message',
  disclosure: 'private',
};
const withObservables = (entry: string, rest: (c: Mutable) => Mutable[]): Mutable => {
  const contract = syntheticReproContract();
  (contract.mode as Mutable).entry = entry;
  contract.observables = [{ ...MESSAGE_OBSERVABLE }, ...rest(contract)];
  return seal(contract);
};
const rulesOf = (contract: Mutable): string[] => {
  const result = validateReproContract(contract);
  return result.ok ? [] : result.issues.map((issue) => issue.rule);
};

test('OQ-F-01 Case 1: bug_reproduction, required observations are message only -> message_only_observation', () => {
  assertRejected(validateReproContract(withObservables('bug_reproduction', () => [])), 'message_only_observation', CODE);
});

test('OQ-F-01 Case 2: change_comparison, required observations are message only -> message_only_observation', () => {
  assertRejected(validateReproContract(withObservables('change_comparison', () => [])), 'message_only_observation', CODE);
});

test('OQ-F-01 Case 3: change_comparison, required message + required non-message -> not rejected by message_only_observation', () => {
  const contract = withObservables('change_comparison', (c) => [{ ...observable(c, 0), required: true }]);
  assert.ok(!rulesOf(contract).includes('message_only_observation'));
  assertAccepted(validateReproContract(contract));
});

test('OQ-F-01 Case 4: change_comparison, required message + optional non-message only -> message_only_observation', () => {
  for (const entry of ['change_comparison', 'bug_reproduction'])
    assertRejected(
      validateReproContract(withObservables(entry, (c) => [{ ...observable(c, 0), required: false }, { ...observable(c, 1), required: false }])),
      'message_only_observation',
      CODE,
    );
});

// Human Decision HD-A4-01 / TA-ACC-45: requiredCells = union(required A1–A3 cells, A4 evaluationPairs cells).
type Axis = 'A1' | 'A2' | 'A3' | 'A4';
const ALL_AXES: readonly Axis[] = ['A1', 'A2', 'A3', 'A4'];

function contractWith(requiredAxes: readonly Axis[], pairs: readonly unknown[] | undefined, trials: Mutable): Mutable {
  const contract = syntheticReproContract();
  contract.mode = {
    entry: 'bug_reproduction',
    requiredAxes,
    notApplicableAxes: ALL_AXES.filter((axis) => !requiredAxes.includes(axis)).map((axis) => ({ axis, rationale: '合成fixture' })),
  };
  contract.controls = [
    pairs === undefined
      ? { controlId: 'control-1', kind: 'counterfactual', scenarioId: 'scenario-main' }
      : { controlId: 'control-1', kind: 'counterfactual', scenarioId: 'scenario-main', evaluationPairs: pairs },
  ];
  contract.scenarios = [{ scenarioId: 'scenario-main', trials }];
  return seal(contract);
}

const THREE_EACH = { R0: 3, R1: 3, P0: 3, P1: 3 };

test('Case A: A1 + A4[BEFORE] needs R0/P0 only; missing R1/P1 trials is not a trial-count defect', () => {
  const contract = contractWith(['A1', 'A4'], ['BEFORE'], { R0: 3, P0: 3 });
  assert.deepEqual(deriveRequiredCells(contract), ['R0', 'P0']);
  assertAccepted(validateReproContract(contract));
});

test('Case B: A3 + A4[BEFORE] needs all four cells with at least 3 trials', () => {
  const contract = contractWith(['A3', 'A4'], ['BEFORE'], THREE_EACH);
  assert.deepEqual(deriveRequiredCells(contract), ['R0', 'R1', 'P0', 'P1']);
  assertAccepted(validateReproContract(contract));
  for (const cell of ['R0', 'R1', 'P0', 'P1']) {
    const trials: Mutable = { ...THREE_EACH };
    delete trials[cell];
    assertRejected(validateReproContract(contractWith(['A3', 'A4'], ['BEFORE'], trials)), 'required_field_missing', CODE);
  }
});

test('Case C: one required cell with 2 trials makes the contract invalid', () => {
  assertRejected(validateReproContract(contractWith(['A1', 'A4'], ['BEFORE'], { R0: 3, P0: 2 })), 'trials_below_minimum', CODE);
  assertRejected(validateReproContract(contractWith(['A3', 'A4'], ['BEFORE'], { ...THREE_EACH, R1: 2 })), 'trials_below_minimum', CODE);
});

test('Case D: A1 + A4[AFTER] needs R0/P0 (A1) and R1/P1 (A4); omitting any of them is rejected', () => {
  const contract = contractWith(['A1', 'A4'], ['AFTER'], THREE_EACH);
  assert.deepEqual(deriveRequiredCells(contract), ['R0', 'R1', 'P0', 'P1']);
  assertAccepted(validateReproContract(contract));
  for (const cell of ['R0', 'R1', 'P0', 'P1']) {
    const trials: Mutable = { ...THREE_EACH };
    delete trials[cell];
    assertRejected(validateReproContract(contractWith(['A1', 'A4'], ['AFTER'], trials)), 'required_field_missing', CODE);
  }
});

test('Case E: A4 required and evaluationPairs missing is a contract defect', () => {
  const contract = contractWith(['A1', 'A4'], undefined, { R0: 3, P0: 3 });
  assertRejected(validateReproContract(contract), 'evaluation_pairs_missing', CODE);
  // An invalid declaration adds no cells.
  assert.deepEqual(deriveRequiredCells(contract), ['R0', 'P0']);
});

test('Case F: duplicate evaluationPairs are a contract defect', () => {
  assertRejected(validateReproContract(contractWith(['A1', 'A4'], ['BEFORE', 'BEFORE'], { R0: 3, P0: 3 })), 'duplicate_evaluation_pair', CODE);
});

test('Case G: unknown, single-cell, cross-state or empty evaluationPairs are contract defects', () => {
  for (const pair of ['DURING', 'R0', 'R0+P1', 'before', 1, null])
    assertRejected(validateReproContract(contractWith(['A1', 'A4'], [pair], { R0: 3, P0: 3 })), 'unknown_evaluation_pair', CODE);
  assertRejected(validateReproContract(contractWith(['A1', 'A4'], [], { R0: 3, P0: 3 })), 'evaluation_pairs_empty', CODE);
  assertRejected(validateReproContract(contractWith(['A1', 'A4'], 'BEFORE' as never, { R0: 3, P0: 3 })), 'expected_array', CODE);
});

test('requiredCells never defaults to four cells', () => {
  assert.deepEqual(deriveRequiredCells(contractWith(['A1', 'A4'], ['BEFORE'], { R0: 3, P0: 3 })), ['R0', 'P0']);
  assert.deepEqual(deriveRequiredCells(contractWith(['A2', 'A4'], ['AFTER'], { R1: 3, P1: 3 })), ['R1', 'P1']);
  assert.deepEqual(deriveRequiredCells(contractWith(['A1', 'A2', 'A4'], ['BEFORE'], THREE_EACH)), ['R0', 'R1', 'P0', 'P1']);
  assert.deepEqual(deriveRequiredCells({}), []);
});

test('a declared trial count for a non-required cell must still be an exact count', () => {
  assertAccepted(validateReproContract(contractWith(['A1', 'A4'], ['BEFORE'], { R0: 3, P0: 3, R1: 1 })));
  assertRejected(validateReproContract(contractWith(['A1', 'A4'], ['BEFORE'], { R0: 3, P0: 3, R1: 1.5 })), 'expected_safe_integer', CODE);
});
