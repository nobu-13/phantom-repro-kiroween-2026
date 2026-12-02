// Task A 0.5.0 integrity amendment (TA-ACC-46〜48). Synthetic inputs only.
// Expected results were registered before the product code was changed (red tests first).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { generateVerificationReport } from '../src/report/generate.ts';
import { runGateLayer } from '../src/gates/run-gates.ts';
import { checkReportSelfConsistency } from '../src/gates/s2-integrity.ts';
import { FindingCollector } from '../src/gates/common.ts';
import type { GateResult } from '../src/gates/types.ts';
import type { ReproContract } from '../src/contracts/artifacts.ts';
import { TRUSTED_APPROVAL_CHECK_VERSION, TRUSTED_VERIFIER_IDENTITY, ACTIVE_VERIFIER_POLICY } from '../src/policy/verifier-policy.ts';
import { validateCandidate } from '../src/validation/artifacts.ts';
import { validateReproContract } from '../src/validation/repro-contract.ts';
import { validateRunRecord } from '../src/validation/run-record.ts';
import { editRun, gate, isRun, rules, syntheticGateInput, type GateInput } from './support/gate-fixtures.ts';
import { fakeDigest, seal, syntheticCandidate, syntheticReproContract, syntheticRunRecord } from './support/synthetic-fixtures.ts';
import { assertRejected } from './support/assert-result.ts';

type Mutable = Record<string, unknown>;

const overall = (input: unknown) => generateVerificationReport(input).verdict.overallVerdict;
const gateRules = (input: unknown, stage: Parameters<typeof gate>[1]) => rules(gate(runGateLayer(input), stage));
const reasonsOf = (result: GateResult) => result.findings.map((f) => f.reasonCode);

function setContract(input: GateInput, mutate: (c: Mutable) => void): void {
  const contract = structuredClone(input.contract);
  mutate(contract);
  input.contract = seal(contract);
  editRun(input, () => true, (r) => (r.contractDigest = input.contract.digest));
  input.approvals = [seal({ ...(input.approvals[0] as Mutable), targetDigest: input.contract.digest })];
}

function setCandidate(input: GateInput, mutate: (c: Mutable) => void): void {
  const candidate = structuredClone(input.candidate);
  mutate(candidate);
  input.candidate = seal(candidate);
  editRun(input, (r) => r.cell === 'P0' || r.cell === 'P1', (r) => {
    r.candidateDigest = input.candidate.digest;
    if (r.cell === 'P1') (r.changeApplicationEvidence as Mutable).beforeArtifactDigest = input.candidate.digest;
  });
}

// ---------------------------------------------------------------- TA-ACC-46

test('TA-ACC-46: a required trial with initialState.recreated=false is UNVERIFIED evidence_incomplete, never PASS or FAIL', () => {
  assert.equal(overall(syntheticGateInput()), 'PASS');
  const input = syntheticGateInput();
  editRun(input, isRun('P0', 'scenario-main', 1), (r) => ((r.initialState as Mutable).recreated = false));
  const result = generateVerificationReport(input);
  assert.equal(result.verdict.overallVerdict, 'UNVERIFIED');
  const s6 = gate(runGateLayer(input), 'S6');
  assert.ok(rules(s6).includes('initial_state_not_recreated'), JSON.stringify(s6.findings));
  assert.ok(s6.findings.filter((f) => f.evidenceReferences.some((r) => r.rule === 'initial_state_not_recreated')).every((f) => f.reasonCode === 'evidence_incomplete' && f.kind !== 'FAIL_EVIDENCE'));
  assert.ok(result.verdict.axes.every((a) => a.status !== 'FAIL'));
});

test('TA-ACC-46: the rule applies to measured records as well as synthetic ones', () => {
  const input = syntheticGateInput();
  editRun(input, isRun('R1', 'scenario-neutral', 2), (r) => {
    r.evidenceClass = 'measured';
    (r.initialState as Mutable).recreated = false;
  });
  assert.notEqual(overall(input), 'PASS');
  assert.ok(gateRules(input, 'S6').includes('initial_state_not_recreated'));
});

test('TA-ACC-46: a schema-missing initialState or recreated stays artifact_invalid (TA-ACC-24 unchanged)', () => {
  const noState = syntheticRunRecord('R0');
  delete noState.initialState;
  assertRejected(validateRunRecord(seal(noState)), 'required_field_missing', 'artifact_invalid');
  const noFlag = syntheticRunRecord('R0');
  delete (noFlag.initialState as Mutable).recreated;
  assertRejected(validateRunRecord(seal(noFlag)), 'required_field_missing', 'artifact_invalid');
});

test('TA-ACC-46: a supplemental cell outside requiredCells with recreated=false does not change the verdict', () => {
  const build = (falseOnSupplemental: boolean): GateInput => {
    const input = syntheticGateInput();
    setContract(input, (c) => {
      c.mode = {
        entry: 'bug_reproduction',
        requiredAxes: ['A1'],
        notApplicableAxes: [
          { axis: 'A2', rationale: 'synthetic' },
          { axis: 'A3', rationale: 'synthetic' },
          { axis: 'A4', rationale: 'synthetic' },
        ],
      };
    });
    if (falseOnSupplemental) editRun(input, isRun('R1', 'scenario-main', 1), (r) => ((r.initialState as Mutable).recreated = false));
    return input;
  };
  const baseline = build(false);
  const supplemental = build(true);
  assert.equal(overall(supplemental), overall(baseline));
  assert.ok(!gateRules(supplemental, 'S6').includes('initial_state_not_recreated'));
});

// ---------------------------------------------------------------- TA-ACC-47

test('TA-ACC-47: a contract that declares the same target dependency twice is observation_contract_missing', () => {
  const contract = syntheticReproContract();
  const deps = contract.targetDependencies as Mutable[];
  contract.targetDependencies = [...deps, { ...(deps[0] as Mutable), artifactDigest: fakeDigest('other-artifact') }];
  assertRejected(validateReproContract(seal(contract)), 'duplicate_identifier', 'observation_contract_missing');
  const input = syntheticGateInput();
  setContract(input, (c) => {
    const list = c.targetDependencies as Mutable[];
    c.targetDependencies = [...list, { ...(list[0] as Mutable), artifactDigest: fakeDigest('other-artifact') }];
  });
  assert.notEqual(overall(input), 'PASS');
  assert.equal(gate(runGateLayer(input), 'S7').status, 'NOT_EVALUATED');
});

test('TA-ACC-47: a RunRecord that records the same target dependency twice is artifact_invalid', () => {
  const record = syntheticRunRecord('R0');
  const deps = (record.environment as Mutable).targetDependencies as Mutable[];
  (record.environment as Mutable).targetDependencies = [...deps, { ...(deps[0] as Mutable), artifactDigest: fakeDigest('other-artifact') }];
  assertRejected(validateRunRecord(seal(record)), 'duplicate_identifier', 'artifact_invalid');
  const input = syntheticGateInput();
  editRun(input, isRun('P0', 'scenario-main', 1), (r) => {
    const env = r.environment as Mutable;
    const list = env.targetDependencies as Mutable[];
    env.targetDependencies = [...list, { ...(list[0] as Mutable), artifactDigest: fakeDigest('other-artifact') }];
  });
  assert.notEqual(overall(input), 'PASS');
});

test('TA-ACC-47: a Candidate that lists the same normalized path twice is artifact_invalid (no first/last wins)', () => {
  for (const second of ['src/index.js', './src/index.js', 'src//index.js', 'src/./index.js']) {
    const candidate = syntheticCandidate();
    candidate.files = [...(candidate.files as Mutable[]), { path: second, digest: fakeDigest(`other-${second}`) }];
    assertRejected(validateCandidate(seal(candidate)), 'duplicate_identifier', 'artifact_invalid');
  }
  const input = syntheticGateInput();
  setCandidate(input, (c) => (c.files = [...(c.files as Mutable[]), { path: 'src/index.js', digest: fakeDigest('other-file') }]));
  assert.notEqual(overall(input), 'PASS');
});

test('TA-ACC-47: duplicate runId in runRecords is artifact_invalid', () => {
  const input = syntheticGateInput();
  const target = input.runRecords.find(isRun('R0', 'scenario-main', 1)) as Mutable;
  editRun(input, isRun('P0', 'scenario-main', 1), (r) => (r.runId = target.runId));
  assert.notEqual(overall(input), 'PASS');
  const s0 = gate(runGateLayer(input), 'S0');
  assert.ok(rules(s0).includes('duplicate_run_id'), JSON.stringify(s0.findings));
  assert.ok(reasonsOf(s0).every((r) => r === 'artifact_invalid'));
});

test('TA-ACC-47: the same (cell, scenarioId, trialNumber) supplied twice is artifact_invalid duplicate_trial_identity', () => {
  const input = syntheticGateInput();
  const original = input.runRecords.find(isRun('P0', 'scenario-main', 1)) as Mutable;
  input.runRecords = [...input.runRecords, seal({ ...structuredClone(original), runId: 'run-duplicate-trial' })];
  assert.notEqual(overall(input), 'PASS');
  const s0 = gate(runGateLayer(input), 'S0');
  assert.ok(rules(s0).includes('duplicate_trial_identity'), JSON.stringify(s0.findings));
  assert.ok(reasonsOf(s0).every((r) => r === 'artifact_invalid'));
});

test('TA-ACC-47: the same (kind, approvalId) supplied twice is artifact_invalid duplicate_approval_identity', () => {
  const input = syntheticGateInput();
  const first = input.approvals[0] as Mutable;
  const second = seal({ ...structuredClone(first), userAction: { actionId: 'user-action-2', kind: 'explicit_user_action' } });
  input.approvals = [first, second];
  assert.notEqual(overall(input), 'PASS');
  const s0 = gate(runGateLayer(input), 'S0');
  assert.ok(rules(s0).includes('duplicate_approval_identity'), JSON.stringify(s0.findings));
  assert.ok(reasonsOf(s0).every((r) => r === 'artifact_invalid'));
});

// ---------------------------------------------------------------- TA-ACC-48

function reportFor(input: GateInput): Mutable {
  const result = generateVerificationReport(input);
  assert.ok(result.ok);
  return structuredClone(result.report) as unknown as Mutable;
}
const consistency = (report: Mutable, contract: Mutable): GateResult =>
  checkReportSelfConsistency(report, contract as unknown as ReproContract, new FindingCollector('S2', undefined, []));
function tampered(report: Mutable, contract: Mutable, mutate: (r: Mutable) => void): GateResult {
  const copy = structuredClone(report);
  mutate(copy);
  return consistency(seal(copy), contract); // re-sealed: the self-digest is correct
}
const axisEntry = (r: Mutable, axis: string) => (r.axes as Mutable[]).find((a) => a.axis === axis) as Mutable;

test('TA-ACC-48: an untouched generated report is CLEAR', () => {
  const input = syntheticGateInput();
  assert.equal(consistency(reportFor(input), input.contract).status, 'CLEAR');
});

test('TA-ACC-48: re-sealed reports whose overallVerdict contradicts their axes are verifier_integrity_failure', () => {
  const input = syntheticGateInput();
  const report = reportFor(input);
  assert.equal(report.overallVerdict, 'PASS');
  const cases: [string, (r: Mutable) => void][] = [
    ['A: axis FAIL, overall PASS', (r) => Object.assign(axisEntry(r, 'A1'), { verdict: 'FAIL', reasonCode: 'behavioral_mismatch' })],
    ['B: axis UNVERIFIED, overall PASS', (r) => Object.assign(axisEntry(r, 'A2'), { verdict: 'UNVERIFIED', reasonCode: 'evidence_incomplete' })],
    ['C: all required axes PASS, overall FAIL', (r) => (r.overallVerdict = 'FAIL')],
    ['overall NOT_APPLICABLE', (r) => (r.overallVerdict = 'NOT_APPLICABLE')],
  ];
  for (const [name, mutate] of cases) {
    const result = tampered(report, input.contract, mutate);
    assert.notEqual(result.status, 'CLEAR', name);
    assert.ok(reasonsOf(result).every((r) => r === 'verifier_integrity_failure'), name);
    assert.ok(rules(result).includes('overall_verdict_mismatch'), `${name}: ${JSON.stringify(rules(result))}`);
  }
});

test('TA-ACC-48: a missing NOT_APPLICABLE axis entry or a required axis turned NOT_APPLICABLE is verifier_integrity_failure', () => {
  const input = syntheticGateInput();
  setContract(input, (c) => (c.mode = { entry: 'bug_reproduction', requiredAxes: ['A1', 'A2', 'A4'], notApplicableAxes: [{ axis: 'A3', rationale: 'synthetic' }] }));
  const report = reportFor(input);
  assert.equal(axisEntry(report, 'A3').verdict, 'NOT_APPLICABLE');
  assert.equal(consistency(report, input.contract).status, 'CLEAR');
  // Case D: the NOT_APPLICABLE entry is removed.
  const d = tampered(report, input.contract, (r) => (r.axes = (r.axes as Mutable[]).filter((a) => a.axis !== 'A3')));
  assert.notEqual(d.status, 'CLEAR');
  assert.ok(rules(d).includes('axis_missing'), JSON.stringify(rules(d)));
  assert.ok(reasonsOf(d).every((r) => r === 'verifier_integrity_failure'));
  // Case E: a required axis is reported as NOT_APPLICABLE.
  const e = tampered(reportFor(syntheticGateInput()), syntheticGateInput().contract, (r) => {
    const entry = axisEntry(r, 'A1');
    entry.verdict = 'NOT_APPLICABLE';
    delete entry.reasonCode;
    delete entry.detail;
    entry.evidenceRefs = [];
  });
  assert.notEqual(e.status, 'CLEAR');
  assert.ok(reasonsOf(e).every((r) => r === 'verifier_integrity_failure'));
});

// ---------------------------------------------------------------- version

test('Verifier version is 0.5.0; approval check version and policy version are unchanged', () => {
  assert.equal(TRUSTED_VERIFIER_IDENTITY.verifierVersion, '0.5.0');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(pkg.version, '0.5.0');
  assert.equal(TRUSTED_APPROVAL_CHECK_VERSION, 'approval-check/v1');
  assert.equal(ACTIVE_VERIFIER_POLICY.policyVersion, '2');
});
