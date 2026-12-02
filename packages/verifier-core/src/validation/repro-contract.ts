// ReproContract schema validation and contract lint (design.md §4.1, §4.2 S4, §4.7, §4.9).
// Core-1 scope: checks that need no RunRecord and no axis evaluation. A1–A4 are not evaluated here.
// Every failure is observation_contract_missing (TA-REQ-25).
import type { ReproContract } from '../contracts/artifacts.ts';
import {
  AXES,
  CELLS,
  CELLS_BY_AXIS,
  CELLS_BY_EVALUATION_PAIR,
  CONTROL_EVALUATION_PAIRS,
  CONTROL_KINDS,
  CORRESPONDENCE_RELATIONS,
  DELTA_POLICIES,
  DELTA_POLICIES_BY_OBSERVABLE_TYPE,
  DISCLOSURE_CLASSES,
  DOMAIN_KINDS,
  DOMAINS_BY_OBSERVABLE_TYPE,
  ENTRY_KINDS,
  MINIMUM_TRIALS,
  OBSERVABLE_TYPES,
  RELATIONS_BY_OBSERVABLE_TYPE,
  UNSUPPORTED_V1_DOMAIN_KINDS,
  type Cell,
  type ControlEvaluationPair,
  type CorrespondenceRelation,
  type DeltaPolicy,
  type DomainKind,
  type ObservableType,
} from '../contracts/enums.ts';
import { IssueCollector, type ValidationResult } from './issues.ts';
import { checkJsonValue, isPlainRecord, jsonEquals } from './json-value.ts';
import {
  ENVELOPE_FIELDS,
  arrayOf,
  boolean,
  checkEnvelope,
  checkFields,
  checkUnique,
  childPath,
  checkSelfDigest,
  digest,
  enumOf,
  expectRecord,
  field,
  finiteNumber,
  has,
  identifier,
  pinnedVersion,
  recordOf,
  safeIntegerAtLeast,
  text,
  textList,
  type UnknownRecord,
} from './schema.ts';
import { isCanonicalIntegerString } from './primitives.ts';

// Keys that would smuggle an arbitrary predicate or executable comparison (TA-ACC-16).
const ARBITRARY_COMPARISON_KEYS = ['predicate', 'comparator', 'compare', 'function', 'code', 'script', 'expression', 'regex'];

// Core-1 supported subset: normalizationRules must be []. Core-1 implements no normalization, so a
// non-empty list is reported as unsupported_in_core_1, not as dangerous content. R-06 is not exercised.
export const CORE_1_SUPPORTS_NORMALIZATION = false;

const CONTRACT_FIELDS = {
  required: [
    ...ENVELOPE_FIELDS,
    'contractId',
    'contractVersion',
    'mode',
    'scenarios',
    'observables',
    'normalizationRules',
    'controls',
    'engagementObservations',
    'targetDependencies',
    'limitations',
    'approvalRef',
  ],
  // requirements.md §3.3 禁止: expectations derived from candidates / P cells, arbitrary predicates, secrets.
  forbidden: ['expectedValues', 'expectedFromCandidate', 'expectedFromPhantom', 'secrets', 'credentials', ...ARBITRARY_COMPARISON_KEYS],
} as const;

export function validateReproContract(input: unknown): ValidationResult<ReproContract> {
  const issues = new IssueCollector('observation_contract_missing');
  checkJsonValue(input, '', issues);
  const record = expectRecord(issues, input, '');
  if (record !== undefined) {
    lintContract(issues, record);
    checkSelfDigest(issues, record);
  }
  return issues.result(input as ReproContract);
}

function lintContract(issues: IssueCollector, contract: UnknownRecord): void {
  checkFields(issues, contract, '', CONTRACT_FIELDS);
  checkEnvelope(issues, contract, 'ReproContract');
  field(issues, contract, 'contractId', '', identifier);
  field(issues, contract, 'contractVersion', '', identifier);
  field(issues, contract, 'approvalRef', '', identifier);
  field(issues, contract, 'limitations', '', textList(1));
  field(issues, contract, 'normalizationRules', '', (c, value, path) => {
    if (!Array.isArray(value)) c.add(path, 'expected_array');
    else if (value.length > 0 && !CORE_1_SUPPORTS_NORMALIZATION) c.add(path, 'normalization_unsupported_in_core_1', 'unsupported_in_core_1');
  });
  field(
    issues,
    contract,
    'targetDependencies',
    '',
    arrayOf(
      recordOf({ required: ['name', 'version', 'artifactDigest'] }, (c, dep, path) => {
        field(c, dep, 'name', path, text);
        field(c, dep, 'version', path, pinnedVersion);
        field(c, dep, 'artifactDigest', path, digest);
      }),
      1,
    ),
  );
  // TA-ACC-47: a dependency name pins exactly one artifact (S7 must never pick one of several).
  checkUnique(issues, contract.targetDependencies, '/targetDependencies', 'name');

  const requiredAxes = lintMode(issues, contract);
  lintControls(issues, contract, collectScenarioIds(contract), requiredAxes.has('A4'));
  lintScenarios(issues, contract, deriveRequiredCells(contract));
  lintObservables(issues, contract, requiredAxes.has('A3'));
  lintEngagement(issues, contract);
  lintMessageOnly(issues, contract);
  if (isPlainRecord(contract.mode) && contract.mode.entry === 'bug_reproduction') lintBugReproduction(issues, contract);
}

// TA-ACC-07 (contract-lint part), OQ-F-01 (Human Decision: APPROVED, every mode): a contract whose
// required observations all are the exception message is invalid. An optional non-message
// observation does not satisfy this; at least one required non-message observation is needed.
// A contract with no required observation is reported separately (no_required_observable).
function lintMessageOnly(issues: IssueCollector, contract: UnknownRecord): void {
  const observables = Array.isArray(contract.observables) ? (contract.observables as unknown[]) : [];
  const required = observables.filter((o) => isPlainRecord(o) && o.required === true) as UnknownRecord[];
  if (required.length > 0 && required.every((o) => o.isExceptionMessage === true)) issues.add('/observables', 'message_only_observation');
}

// design.md §4.1: a bug-reproduction contract also needs a control.
function lintBugReproduction(issues: IssueCollector, contract: UnknownRecord): void {
  if (!Array.isArray(contract.controls) || contract.controls.length === 0) issues.add('/controls', 'control_missing');
}

function lintMode(issues: IssueCollector, contract: UnknownRecord): Set<string> {
  const required = new Set<string>();
  if (!has(contract, 'mode')) return required;
  const mode = expectRecord(issues, contract.mode, '/mode');
  if (mode === undefined) return required;
  checkFields(issues, mode, '/mode', { required: ['entry', 'requiredAxes', 'notApplicableAxes'] });
  field(issues, mode, 'entry', '/mode', enumOf(ENTRY_KINDS));
  const declared = new Map<string, number>();
  const count = (axis: unknown): void => {
    if (typeof axis === 'string') declared.set(axis, (declared.get(axis) ?? 0) + 1);
  };
  field(issues, mode, 'requiredAxes', '/mode', arrayOf(enumOf(AXES), 1, 'no_required_axis'));
  if (Array.isArray(mode.requiredAxes))
    for (const axis of mode.requiredAxes as unknown[]) {
      count(axis);
      if (typeof axis === 'string') required.add(axis);
    }
  field(
    issues,
    mode,
    'notApplicableAxes',
    '/mode',
    arrayOf(
      recordOf({ required: ['axis', 'rationale'] }, (c, entry, path) => {
        field(c, entry, 'axis', path, enumOf(AXES));
        field(c, entry, 'rationale', path, text);
      }),
    ),
  );
  if (Array.isArray(mode.notApplicableAxes))
    for (const entry of mode.notApplicableAxes as unknown[]) if (isPlainRecord(entry)) count(entry.axis);
  // Every axis is either required or explicitly NOT_APPLICABLE, exactly once (TA-REQ-04).
  for (const axis of AXES) {
    const times = declared.get(axis) ?? 0;
    if (times === 0) issues.add('/mode', 'axis_mode_undeclared');
    if (times > 1) issues.add('/mode', 'duplicate_axis');
  }
  return required;
}

function collectScenarioIds(contract: UnknownRecord): Set<string> {
  const ids = new Set<string>();
  if (Array.isArray(contract.scenarios))
    for (const scenario of contract.scenarios as unknown[])
      if (isPlainRecord(scenario) && typeof scenario.scenarioId === 'string') ids.add(scenario.scenarioId);
  return ids;
}

// Human Decision HD-A4-01 (APPROVED, 2026-11-02): requiredCells is the union of the cells of the
// required axes A1–A3 and, when A4 is required, the cells named by each control's evaluationPairs.
// There is no "always four cells" shortcut. Invalid declarations contribute no cells (and are reported
// by the lint), so they never widen the set.
export function deriveRequiredCells(contract: unknown): readonly Cell[] {
  const cells = new Set<Cell>();
  if (!isPlainRecord(contract) || !isPlainRecord(contract.mode) || !Array.isArray(contract.mode.requiredAxes)) return [];
  const requiredAxes = new Set(contract.mode.requiredAxes as unknown[]);
  for (const axis of ['A1', 'A2', 'A3'] as const) if (requiredAxes.has(axis)) for (const cell of CELLS_BY_AXIS[axis]) cells.add(cell);
  if (requiredAxes.has('A4') && Array.isArray(contract.controls))
    for (const control of contract.controls as unknown[]) {
      if (!isPlainRecord(control) || !Array.isArray(control.evaluationPairs)) continue;
      for (const pair of control.evaluationPairs as unknown[])
        if ((CONTROL_EVALUATION_PAIRS as readonly unknown[]).includes(pair))
          for (const cell of CELLS_BY_EVALUATION_PAIR[pair as ControlEvaluationPair]) cells.add(cell);
    }
  return CELLS.filter((cell) => cells.has(cell));
}

function lintScenarios(issues: IssueCollector, contract: UnknownRecord, requiredCells: readonly Cell[]): void {
  const optionalCells = CELLS.filter((cell) => !requiredCells.includes(cell));
  field(
    issues,
    contract,
    'scenarios',
    '',
    arrayOf(
      // v1 has no optional scenarios: every scenario in the contract is required.
      recordOf({ required: ['scenarioId', 'trials'] }, (c, scenario, path) => {
        field(c, scenario, 'scenarioId', path, identifier);
        field(
          c,
          scenario,
          'trials',
          path,
          recordOf({ required: requiredCells, optional: optionalCells }, (c2, trials, trialsPath) => {
            // TA-REQ-19 / HD-A4-01: every scenario needs at least 3 trials for each required cell only.
            for (const cell of requiredCells) field(c2, trials, cell, trialsPath, safeIntegerAtLeast(MINIMUM_TRIALS, 'trials_below_minimum'));
            // A cell outside requiredCells is not required. If declared, it must still be an exact count.
            for (const cell of optionalCells) field(c2, trials, cell, trialsPath, safeIntegerAtLeast(0));
          }),
        );
      }),
      1,
    ),
  );
  checkUnique(issues, contract.scenarios, '/scenarios', 'scenarioId');
}

function lintObservables(issues: IssueCollector, contract: UnknownRecord, axis3Required: boolean): void {
  field(
    issues,
    contract,
    'observables',
    '',
    arrayOf(
      recordOf(
        {
          required: [
            'observableId',
            'observableType',
            'required',
            'isExceptionMessage',
            'correspondence',
            'domain',
            'extractorId',
            'disclosure',
          ],
          optional: ['delta'],
          forbidden: ARBITRARY_COMPARISON_KEYS,
        },
        (c, observable, path) => lintObservable(c, observable, path, axis3Required),
      ),
      1,
    ),
  );
  checkUnique(issues, contract.observables, '/observables', 'observableId');
  if (Array.isArray(contract.observables) && !contract.observables.some((o: unknown) => isPlainRecord(o) && o.required === true))
    issues.add('/observables', 'no_required_observable');
}

function lintObservable(issues: IssueCollector, observable: UnknownRecord, path: string, axis3Required: boolean): void {
  field(issues, observable, 'observableId', path, identifier);
  field(issues, observable, 'required', path, boolean);
  // Whether this observable is the exception message string (used by the message-only lint, TA-ACC-07).
  field(issues, observable, 'isExceptionMessage', path, boolean);
  field(issues, observable, 'extractorId', path, identifier);
  field(issues, observable, 'disclosure', path, enumOf(DISCLOSURE_CLASSES));

  const rawType = observable.observableType;
  const type = (OBSERVABLE_TYPES as readonly unknown[]).includes(rawType) ? (rawType as ObservableType) : undefined;
  if (has(observable, 'observableType') && type === undefined) issues.add(childPath(path, 'observableType'), 'unknown_observable_type');

  const domainKind = lintDomain(issues, observable, path, type);
  lintCorrespondence(issues, observable, path, type, domainKind);

  if (has(observable, 'delta')) lintDelta(issues, observable.delta, childPath(path, 'delta'), type, domainKind);
  else if (axis3Required && observable.required === true) issues.add(childPath(path, 'delta'), 'delta_policy_missing');
}

function lintDomain(
  issues: IssueCollector,
  observable: UnknownRecord,
  path: string,
  type: ObservableType | undefined,
): DomainKind | undefined {
  if (!has(observable, 'domain')) return undefined;
  const domainPath = childPath(path, 'domain');
  const domain = expectRecord(issues, observable.domain, domainPath);
  if (domain === undefined) return undefined;
  const kind = domain.kind;
  if ((UNSUPPORTED_V1_DOMAIN_KINDS as readonly unknown[]).includes(kind)) {
    // FQ-03: exact decimal semantics are not supported in v1 and are never converted implicitly.
    issues.add(childPath(domainPath, 'kind'), 'exact_decimal_unsupported_v1');
    return undefined;
  }
  if (!(DOMAIN_KINDS as readonly unknown[]).includes(kind)) {
    issues.add(childPath(domainPath, 'kind'), 'unknown_domain_kind');
    return undefined;
  }
  const domainKind = kind as DomainKind;
  const bounded = domainKind === 'finite_number' || domainKind === 'safe_integer';
  checkFields(issues, domain, domainPath, { required: ['kind'], optional: bounded ? ['min', 'max'] : [] });
  if (bounded) {
    const bounds: number[] = [];
    for (const key of ['min', 'max'] as const) {
      if (!has(domain, key)) continue;
      const value = domain[key];
      const boundPath = childPath(domainPath, key);
      if (!finiteNumber(issues, value, boundPath, 'invalid_domain_bound')) continue;
      if (domainKind === 'safe_integer' && !Number.isSafeInteger(value)) {
        issues.add(boundPath, 'invalid_domain_bound');
        continue;
      }
      bounds.push(value);
    }
    if (has(domain, 'min') && has(domain, 'max') && bounds.length === 2 && (bounds[0] as number) > (bounds[1] as number))
      issues.add(domainPath, 'invalid_domain_bounds');
  }
  if (type !== undefined && !DOMAINS_BY_OBSERVABLE_TYPE[type].includes(domainKind))
    issues.add(domainPath, 'domain_not_allowed_for_observable_type');
  return domainKind;
}

function lintCorrespondence(
  issues: IssueCollector,
  observable: UnknownRecord,
  path: string,
  type: ObservableType | undefined,
  domainKind: DomainKind | undefined,
): void {
  if (!has(observable, 'correspondence')) return;
  const specPath = childPath(path, 'correspondence');
  const spec = expectRecord(issues, observable.correspondence, specPath);
  if (spec === undefined) return;
  if (ARBITRARY_COMPARISON_KEYS.some((key) => has(spec, key))) issues.add(specPath, 'arbitrary_comparison_forbidden');
  const relation = spec.relation;
  if (!(CORRESPONDENCE_RELATIONS as readonly unknown[]).includes(relation)) {
    issues.add(childPath(specPath, 'relation'), 'unknown_correspondence_relation');
    return;
  }
  const known = relation as CorrespondenceRelation;
  switch (known) {
    case 'EXACT':
    case 'STRUCTURAL':
      checkFields(issues, spec, specPath, { required: ['relation'], forbidden: ARBITRARY_COMPARISON_KEYS });
      break;
    case 'ENUM_EQUIVALENCE':
      checkFields(issues, spec, specPath, { required: ['relation', 'classes'], forbidden: ARBITRARY_COMPARISON_KEYS });
      lintClasses(issues, spec.classes, childPath(specPath, 'classes'), domainKind);
      break;
    case 'NUMERIC_TOLERANCE':
      checkFields(issues, spec, specPath, {
        required: ['relation'],
        optional: ['absTol', 'relTol'],
        forbidden: ARBITRARY_COMPARISON_KEYS,
      });
      lintTolerances(issues, spec, specPath, ['absTol', 'relTol'], 'tolerance_missing');
      break;
  }
  if (type !== undefined && !RELATIONS_BY_OBSERVABLE_TYPE[type].includes(known))
    issues.add(specPath, 'relation_not_allowed_for_observable_type');
  // design.md §2.6: values carried as decimal strings allow only EXACT / EXACT_CHANGE.
  if (domainKind === 'integer_string' && known !== 'EXACT') issues.add(specPath, 'integer_string_requires_exact');
}

function lintDelta(
  issues: IssueCollector,
  value: unknown,
  specPath: string,
  type: ObservableType | undefined,
  domainKind: DomainKind | undefined,
): void {
  const spec = expectRecord(issues, value, specPath);
  if (spec === undefined) return;
  if (ARBITRARY_COMPARISON_KEYS.some((key) => has(spec, key))) issues.add(specPath, 'arbitrary_comparison_forbidden');
  // TA-ACC-38: correspondence parameters are never borrowed by the delta policy.
  if (['absTol', 'relTol'].some((key) => has(spec, key))) issues.add(specPath, 'correspondence_parameter_in_delta');
  const policy = spec.policy;
  if (!(DELTA_POLICIES as readonly unknown[]).includes(policy)) {
    issues.add(childPath(specPath, 'policy'), 'unknown_delta_policy');
    return;
  }
  const known = policy as DeltaPolicy;
  const extra = { forbidden: [...ARBITRARY_COMPARISON_KEYS, 'absTol', 'relTol'] };
  switch (known) {
    case 'EXACT_CHANGE':
    case 'STRUCTURAL_CHANGE':
      checkFields(issues, spec, specPath, { required: ['policy'], ...extra });
      break;
    case 'EQUIVALENCE_CLASS_CHANGE':
      checkFields(issues, spec, specPath, { required: ['policy', 'classes'], ...extra });
      lintClasses(issues, spec.classes, childPath(specPath, 'classes'), domainKind);
      break;
    case 'NUMERIC_DELTA_TOLERANCE':
      checkFields(issues, spec, specPath, { required: ['policy'], optional: ['deltaAbsTol', 'deltaRelTol'], ...extra });
      lintTolerances(issues, spec, specPath, ['deltaAbsTol', 'deltaRelTol'], 'delta_tolerance_missing');
      break;
  }
  if (type !== undefined && !DELTA_POLICIES_BY_OBSERVABLE_TYPE[type].includes(known))
    issues.add(specPath, 'delta_policy_not_allowed_for_observable_type');
  if (domainKind === 'integer_string' && known !== 'EXACT_CHANGE') issues.add(specPath, 'integer_string_requires_exact_change');
}

function lintTolerances(
  issues: IssueCollector,
  spec: UnknownRecord,
  specPath: string,
  keys: readonly [string, string],
  missingRule: string,
): void {
  let declared = 0;
  for (const key of keys) {
    if (!has(spec, key)) continue;
    declared++;
    const value = spec[key];
    const tolerancePath = childPath(specPath, key);
    // Finite, non-negative, not -0 (design.md §4.1, §4.7).
    if (finiteNumber(issues, value, tolerancePath, 'invalid_tolerance') && value < 0) issues.add(tolerancePath, 'invalid_tolerance');
  }
  if (declared === 0) issues.add(specPath, missingRule);
}

function lintClasses(issues: IssueCollector, value: unknown, path: string, domainKind: DomainKind | undefined): void {
  if (!Array.isArray(value)) {
    issues.add(path, 'expected_array');
    return;
  }
  if (value.length === 0) issues.add(path, 'array_too_short');
  const members: { readonly classIndex: number; readonly value: unknown }[] = [];
  value.forEach((entry: unknown, classIndex: number) => {
    const classPath = childPath(path, classIndex);
    const record = expectRecord(issues, entry, classPath);
    if (record === undefined) return;
    checkFields(issues, record, classPath, { required: ['classId', 'members'] });
    field(issues, record, 'classId', classPath, identifier);
    if (!has(record, 'members')) return;
    const memberPath = childPath(classPath, 'members');
    if (!Array.isArray(record.members) || record.members.length === 0) {
      issues.add(memberPath, 'expected_non_empty_array');
      return;
    }
    (record.members as unknown[]).forEach((member, memberIndex) => {
      const itemPath = childPath(memberPath, memberIndex);
      if (domainKind !== undefined && !inDomain(domainKind, member)) issues.add(itemPath, 'class_member_outside_domain');
      for (const previous of members) {
        if (!jsonEquals(previous.value, member)) continue;
        // A value may belong to exactly one class (design.md §4.1, §4.7: classes are disjoint).
        issues.add(itemPath, previous.classIndex === classIndex ? 'duplicate_class_member' : 'overlapping_equivalence_class');
      }
      members.push({ classIndex, value: member });
    });
  });
  checkUnique(issues, value, path, 'classId');
}

// Membership of a single JSON value in a declared domain kind (bounds are not part of class lint).
function inDomain(kind: DomainKind, value: unknown): boolean {
  switch (kind) {
    case 'any_json':
      return true;
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'finite_number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'safe_integer':
      return typeof value === 'number' && Number.isSafeInteger(value);
    case 'integer_string':
      return isCanonicalIntegerString(value);
  }
}

function lintControls(issues: IssueCollector, contract: UnknownRecord, scenarioIds: ReadonlySet<string>, a4Required: boolean): void {
  // TA-REQ-20: at least one counterfactual or neutral control.
  if (Array.isArray(contract.controls) && contract.controls.length === 0) issues.add('/controls', 'control_missing');
  field(
    issues,
    contract,
    'controls',
    '',
    arrayOf(
      recordOf({ required: ['controlId', 'kind', 'scenarioId'], optional: ['evaluationPairs'] }, (c, control, path) => {
        field(c, control, 'controlId', path, identifier);
        field(c, control, 'kind', path, enumOf(CONTROL_KINDS));
        field(c, control, 'scenarioId', path, (c2, value, scenarioPath) => {
          if (typeof value !== 'string' || !scenarioIds.has(value)) c2.add(scenarioPath, 'unknown_scenario_reference');
        });
        // HD-A4-01: when A4 is required, every control declares which state pairs it evaluates.
        if (a4Required && !has(control, 'evaluationPairs')) c.add(childPath(path, 'evaluationPairs'), 'evaluation_pairs_missing');
        field(c, control, 'evaluationPairs', path, evaluationPairs);
      }),
    ),
  );
  checkUnique(issues, contract.controls, '/controls', 'controlId');
}

// Closed set BEFORE (R0+P0) / AFTER (R1+P1); non-empty, no duplicates, no single cells or cross-state pairs.
function evaluationPairs(issues: IssueCollector, value: unknown, path: string): void {
  if (!Array.isArray(value)) {
    issues.add(path, 'expected_array');
    return;
  }
  if (value.length === 0) issues.add(path, 'evaluation_pairs_empty');
  const seen = new Set<unknown>();
  (value as unknown[]).forEach((pair, index) => {
    if (!(CONTROL_EVALUATION_PAIRS as readonly unknown[]).includes(pair)) issues.add(childPath(path, index), 'unknown_evaluation_pair');
    else if (seen.has(pair)) issues.add(childPath(path, index), 'duplicate_evaluation_pair');
    seen.add(pair);
  });
}

function lintEngagement(issues: IssueCollector, contract: UnknownRecord): void {
  field(
    issues,
    contract,
    'engagementObservations',
    '',
    arrayOf(
      recordOf({ required: ['engagementId', 'required', 'methodId'] }, (c, entry, path) => {
        field(c, entry, 'engagementId', path, identifier);
        field(c, entry, 'required', path, boolean);
        field(c, entry, 'methodId', path, identifier);
      }),
    ),
  );
  checkUnique(issues, contract.engagementObservations, '/engagementObservations', 'engagementId');
  // TA-REQ-20: at least one required target engagement observation.
  const list = contract.engagementObservations;
  if (Array.isArray(list) && !list.some((entry: unknown) => isPlainRecord(entry) && entry.required === true))
    issues.add('/engagementObservations', 'engagement_declaration_missing');
}
