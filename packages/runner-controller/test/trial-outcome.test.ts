// B2P-ACC-09: trial outcomes (U) and, through Task A's public Gate Layer, that missing RunRecords
// never become PASS (I). All inputs are synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGateLayer, type GateLayerResult } from '@phantom-repro/verifier-core';
import { classifyTrialOutcome, decideAdmission, type TrialFacts } from '../src/index.ts';
import {
  gateRunRecord,
  policyWith,
  syntheticGateInput,
  syntheticReproContract,
  syntheticRuntimeProfile,
} from './support/fixtures.ts';

const facts = (f: Partial<TrialFacts>): TrialFacts => ({
  runAdmission: 'ADMITTED',
  trialStartDecision: 'START_TRIAL',
  targetPreExecRecorded: true,
  stoppedBy: 'NONE',
  ...f,
});

test('B2P-ACC-09 a started trial stopped by the trial wall or the run deadline creates an interrupted / TIMEOUT RunRecord', () => {
  for (const scope of ['TRIAL_WALL', 'RUN_DEADLINE'] as const) {
    assert.deepEqual(classifyTrialOutcome(facts({ stoppedBy: scope })), {
      outcome: 'STARTED_TIMEOUT',
      runRecord: 'CREATE',
      executionStatus: 'interrupted',
      terminationCause: 'TIMEOUT',
      timeoutScope: scope,
    });
  }
});

test('B2P-ACC-09 trials that never started the target create no RunRecord', () => {
  assert.deepEqual(classifyTrialOutcome(facts({ trialStartDecision: 'DO_NOT_START', targetPreExecRecorded: false })), {
    outcome: 'NOT_STARTED_RUN_DEADLINE',
    runRecord: 'DO_NOT_CREATE',
  });
  assert.deepEqual(classifyTrialOutcome(facts({ targetPreExecRecorded: false, stoppedBy: 'RUN_DEADLINE' })), {
    outcome: 'STOPPED_BEFORE_TARGET_RUN_DEADLINE',
    runRecord: 'DO_NOT_CREATE',
  });
  assert.deepEqual(
    classifyTrialOutcome(facts({ runAdmission: 'ADMISSION_REJECTED', trialStartDecision: 'DO_NOT_START', targetPreExecRecorded: false })),
    { outcome: 'RUN_ADMISSION_REJECTED', runRecord: 'DO_NOT_CREATE' },
  );
});

test('B2P-ACC-09 outcomes outside B2-P1a are not guessed', () => {
  assert.deepEqual(classifyTrialOutcome(facts({})), { outcome: 'NOT_DECIDED_IN_P1A', runRecord: 'NOT_DECIDED_IN_P1A' });
  assert.deepEqual(classifyTrialOutcome(facts({ targetPreExecRecorded: false })), { outcome: 'NOT_DECIDED_IN_P1A', runRecord: 'NOT_DECIDED_IN_P1A' });
});

test('B2P-ACC-09 contradictory, unknown or malformed facts fail closed without a RunRecord', () => {
  const cases: unknown[] = [
    facts({ targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' }),
    facts({ trialStartDecision: 'DO_NOT_START' }),
    facts({ trialStartDecision: 'DO_NOT_START', targetPreExecRecorded: false, stoppedBy: 'RUN_DEADLINE' }),
    facts({ runAdmission: 'ADMISSION_REJECTED' }),
    facts({ runAdmission: 'ADMISSION_REJECTED', trialStartDecision: 'DO_NOT_START', targetPreExecRecorded: false, stoppedBy: 'TRIAL_WALL' }),
    { ...facts({}), stoppedBy: 'CANCELLED' },
    { ...facts({}), stoppedBy: 'TIMEOUT' },
    { ...facts({}), runAdmission: 'MAYBE' },
    { ...facts({}), trialStartDecision: 'START' },
    { ...facts({}), targetPreExecRecorded: 'yes' },
    { ...facts({}), extra: 1 },
    { runAdmission: 'ADMITTED' },
    null,
    [],
    'facts',
  ];
  for (const input of cases) {
    const outcome = classifyTrialOutcome(input);
    assert.equal(outcome.outcome, 'TRIAL_FACTS_INVALID', JSON.stringify(input));
    assert.equal(outcome.runRecord, 'DO_NOT_CREATE');
  }
});

// --- Integration with Task A (public API, synthetic inputs) ---------------------------------------

function s6(result: GateLayerResult) {
  const found = result.gates.find((g) => g.stage === 'S6');
  assert.ok(found !== undefined);
  return found;
}

test('B2P-ACC-09 (I) the synthetic complete input is CLEAR at every Task A gate (fixture sanity)', () => {
  const result = runGateLayer(syntheticGateInput());
  for (const g of result.gates) assert.equal(g.status, 'CLEAR', `${g.stage} ${JSON.stringify(g.findings.map((f) => f.reasonCode))}`);
});

test('B2P-ACC-09 (I) trials not started because of the run deadline leave Task A S6 evidence_incomplete', () => {
  // Each trial goes through the classifier; only CREATE outcomes produce a RunRecord.
  const input = syntheticGateInput((base, cell, scenarioId, trial) => {
    const notStarted = scenarioId === 'scenario-neutral' && trial === 3;
    const outcome = classifyTrialOutcome(
      notStarted ? facts({ trialStartDecision: 'DO_NOT_START', targetPreExecRecorded: false }) : facts({ stoppedBy: 'NONE' }),
    );
    if (outcome.runRecord === 'DO_NOT_CREATE') return undefined;
    return gateRunRecord(base, cell, scenarioId, trial);
  });
  assert.equal(input.runRecords.length, 24 - 4);
  const gate = s6(runGateLayer(input));
  assert.notEqual(gate.status, 'CLEAR');
  assert.ok(gate.findings.some((f) => f.reasonCode === 'evidence_incomplete'));
});

test('B2P-ACC-09 (I) a trial stopped before the target leaves S6 evidence_incomplete', () => {
  const input = syntheticGateInput((base, cell, scenarioId, trial) => {
    const outcome = classifyTrialOutcome(
      cell === 'P1' && scenarioId === 'scenario-main' && trial === 2 ? facts({ targetPreExecRecorded: false, stoppedBy: 'RUN_DEADLINE' }) : facts({}),
    );
    return outcome.runRecord === 'DO_NOT_CREATE' ? undefined : gateRunRecord(base, cell, scenarioId, trial);
  });
  const gate = s6(runGateLayer(input));
  assert.notEqual(gate.status, 'CLEAR');
  assert.ok(gate.findings.some((f) => f.reasonCode === 'evidence_incomplete' && f.affectedCells.includes('P1')));
});

test('B2P-ACC-09 (I) a started TIMEOUT trial is recorded interrupted and Task A reports run_interrupted', () => {
  const input = syntheticGateInput((base, cell, scenarioId, trial) => {
    const timedOut = cell === 'R0' && scenarioId === 'scenario-main' && trial === 1;
    const outcome = classifyTrialOutcome(timedOut ? facts({ stoppedBy: 'TRIAL_WALL' }) : facts({}));
    const status = outcome.outcome === 'STARTED_TIMEOUT' ? outcome.executionStatus : 'completed';
    return gateRunRecord(base, cell, scenarioId, trial, status);
  });
  const gate = s6(runGateLayer(input));
  assert.notEqual(gate.status, 'CLEAR');
  assert.ok(gate.findings.some((f) => f.reasonCode === 'run_interrupted'));
  // The private timeoutScope / terminationCause are not RunRecord fields.
  for (const record of input.runRecords) assert.ok(!('timeoutScope' in record) && !('terminationCause' in record));
});

test('B2P-ACC-09 (I) a run-wide Admission rejection yields no RunRecord and Task A does not clear S6', () => {
  const admission = decideAdmission({
    runnerPolicy: policyWith((p) => (p.time.runBudgetMs = 1)),
    runtimeProfile: syntheticRuntimeProfile(),
    reproContract: syntheticReproContract(),
  });
  assert.equal(admission.decision.decision, 'ADMISSION_REJECTED');
  const input = syntheticGateInput((_, cell, scenarioId, trial) => {
    const outcome = classifyTrialOutcome(
      facts({ runAdmission: admission.decision.decision, trialStartDecision: 'DO_NOT_START', targetPreExecRecorded: false }),
    );
    assert.equal(outcome.runRecord, 'DO_NOT_CREATE', `${cell} ${scenarioId} ${trial}`);
    return undefined;
  });
  assert.equal(input.runRecords.length, 0);
  const result = runGateLayer(input);
  assert.ok(result.gates.some((g) => g.status !== 'CLEAR'));
  const gate = s6(result);
  assert.notEqual(gate.status, 'CLEAR');
});
