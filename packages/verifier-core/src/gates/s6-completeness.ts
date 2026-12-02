// S6 Completeness and provenance (design.md §4.2 S6, §4.3, §5.2, §5.5; HD-A4-01, HD-A4-02).
// The plan is: every scenario × every cell in requiredCells × the declared trials (>= 3).
// Supplemental trial counts outside requiredCells add nothing to the plan (HD-A4-02).
// Synthetic "runner_recorded" values are fixture states, not real Runner evidence.
// TA-ACC-46 (0.5.0): a required trial whose initial state was not recreated is evidence_incomplete,
// whatever its evidenceClass. A schema-missing initialState stays artifact_invalid (S0, TA-ACC-24).
import type { RunRecord } from '../contracts/artifacts.ts';
import type { ReasonCode } from '../reasons/registry.ts';
import { FindingCollector } from './common.ts';
import type { EvidenceReference, GateResult, VerificationInput } from './types.ts';

const EXECUTION_REASON: Readonly<Partial<Record<RunRecord['executionStatus'], ReasonCode>>> = {
  runtime_preflight_failed: 'runtime_preflight_failed',
  dependency_materialization_failed: 'dependency_materialization_failed',
  interrupted: 'run_interrupted',
  // The Runner started but execution failed or aborted unexpectedly.
  runner_error: 'run_interrupted',
};

export function runS6(input: VerificationInput, collector: FindingCollector): GateResult {
  const { contract } = input;
  const requiredCells = collector.requiredCells;
  const requiredObservables = contract.observables.filter((o) => o.required).map((o) => o.observableId);
  const requiredEngagement = contract.engagementObservations.filter((e) => e.required).map((e) => e.engagementId);

  for (const scenario of contract.scenarios)
    for (const cell of requiredCells) {
      const expected = scenario.trials[cell] ?? 0;
      const records = input.runRecords
        .map((record, index) => ({ record, index }))
        .filter(({ record }) => record.scenarioId === scenario.scenarioId && record.cell === cell);
      const completedTrials = new Set<number>();
      for (const { record, index } of records) {
        const ref = (locator: string, rule: string): EvidenceReference => ({
          source: 'runRecords',
          index,
          runId: record.runId,
          locator,
          rule,
        });
        const add = (reasonCode: ReasonCode, locator: string, rule: string): void =>
          collector.add({ reasonCode, cells: [cell], references: [ref(locator, rule)] });

        // TA-ACC-46: without a recreated initial state the trial is not independent; comparing it is not trustworthy.
        if (record.initialState.recreated !== true) add('evidence_incomplete', '/initialState/recreated', 'initial_state_not_recreated');

        // reference_unavailable on a reference cell is reported by S7 (reference_unavailable).
        if (record.executionStatus !== 'completed') {
          const reason = EXECUTION_REASON[record.executionStatus];
          if (reason !== undefined) add(reason, '/executionStatus', `execution_${record.executionStatus}`);
          continue;
        }
        completedTrials.add(record.trialNumber);
        if (record.provenanceAssurance !== 'runner_recorded')
          add('observation_provenance_insufficient', '/provenanceAssurance', 'record_not_runner_recorded');

        for (const observableId of requiredObservables) {
          const at = record.observations.findIndex((o) => o.observableId === observableId);
          const observation = record.observations[at];
          if (observation === undefined || observation.extractionStatus !== 'ok')
            add('evidence_incomplete', at < 0 ? '/observations' : `/observations/${at}`, 'required_observation_missing');
          else if (observation.provenanceAssurance !== 'runner_recorded')
            add('observation_provenance_insufficient', `/observations/${at}/provenanceAssurance`, 'observation_not_runner_recorded');
        }
        // HD-A4-01: engagement observation is required for every cell in requiredCells.
        for (const engagementId of requiredEngagement) {
          const at = record.engagement.findIndex((e) => e.engagementId === engagementId);
          const engagement = record.engagement[at];
          if (engagement === undefined || engagement.extractionStatus !== 'ok')
            add('evidence_incomplete', at < 0 ? '/engagement' : `/engagement/${at}`, 'engagement_observation_missing');
          else if (engagement.provenanceAssurance !== 'runner_recorded')
            add('observation_provenance_insufficient', `/engagement/${at}/provenanceAssurance`, 'engagement_not_runner_recorded');
        }
        if ('changeApplicationEvidence' in record) {
          const evidence = record.changeApplicationEvidence;
          if (evidence.provenanceAssurance !== 'runner_recorded')
            add('observation_provenance_insufficient', '/changeApplicationEvidence/provenanceAssurance', 'change_application_not_runner_recorded');
          // mappingStatus=UNSUPPORTED is S5. A supported mapping that failed to apply is a materialization failure.
          if (evidence.mappingStatus === 'SUPPORTED' && evidence.result === 'failed')
            add('dependency_materialization_failed', '/changeApplicationEvidence/result', 'change_application_failed');
          if (evidence.mappingStatus === 'SUPPORTED' && evidence.result === 'not_applicable')
            add('evidence_incomplete', '/changeApplicationEvidence/result', 'change_application_not_recorded');
        }
      }
      if (completedTrials.size < expected)
        collector.add({
          reasonCode: 'evidence_incomplete',
          cells: [cell],
          references: [
            { source: 'contract', locator: `/scenarios/${contract.scenarios.indexOf(scenario)}/trials/${cell}`, rule: 'trials_missing' },
          ],
        });
    }
  return collector.result([
    'Trials are counted as distinct trial numbers of completed records; trial order and numbering do not matter.',
    'Records for cells outside requiredCells and for undeclared scenarios are not evaluated.',
    'Synthetic runner_recorded values are fixture states, not evidence produced by a real Runner.',
    'initialState.recreated=true is a recorded claim of the producer; S6 checks the claim, not the actual isolation.',
  ]);
}
