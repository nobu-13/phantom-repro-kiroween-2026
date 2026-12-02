// S5 RuntimeProfile / ChangeSet support (design.md §4.2 S5, §4.3, §5.6; HD-G-05).
import { CURRENT_REPOSITORY_POLICY } from '../policy/repository-policy.ts';
import { ACTIVE_VERIFIER_POLICY } from '../policy/verifier-policy.ts';
import { FindingCollector } from './common.ts';
import type { GateResult, VerificationInput } from './types.ts';

export function runS5(input: VerificationInput, collector: FindingCollector): GateResult {
  const { runtimeProfile: profile, contract } = input;
  const all = collector.requiredCells;
  const unsupported = (locator: string, rule: string, detail?: 'engagement_observation_unavailable' | 'measured_pass_disabled'): void =>
    collector.add({
      reasonCode: 'unsupported_runtime',
      ...(detail === undefined ? {} : { detail }),
      cells: all,
      references: [{ source: 'runtimeProfile', locator, rule }],
    });

  // unverified is treated as unsupported (requirements.md §3.2).
  if (profile.supportStatus !== 'supported') unsupported('/supportStatus', `runtime_${profile.supportStatus}`);

  // RQ-01: the profile cannot provide the required engagement observation.
  const engagementRequired = contract.engagementObservations.some((entry) => entry.required);
  if (engagementRequired && !profile.capabilities.engagementObservation.available)
    unsupported('/capabilities/engagementObservation/available', 'engagement_capability_missing', 'engagement_observation_unavailable');

  // Measured PASS is available only if the Verifier policy, the repository policy and the profile all allow it.
  const measuredUsable =
    ACTIVE_VERIFIER_POLICY.measuredPassAvailable && CURRENT_REPOSITORY_POLICY.measuredPassAllowed && profile.measuredPassEnabled;
  if (input.runRecords.some((record) => record.evidenceClass === 'measured') && !measuredUsable)
    unsupported('/measuredPassEnabled', 'measured_input_not_enabled', 'measured_pass_disabled');
  // A profile that declares measuredPassEnabled=true is not usable while measured PASS is not allowed.
  if (profile.measuredPassEnabled && !(ACTIVE_VERIFIER_POLICY.measuredPassAvailable && CURRENT_REPOSITORY_POLICY.measuredPassAllowed))
    unsupported('/measuredPassEnabled', 'measured_pass_not_allowed_by_policy', 'measured_pass_disabled');

  // HD-G-05: only an explicit mappingStatus=UNSUPPORTED is change_mapping_unsupported.
  // A failed application with mappingStatus=SUPPORTED is not a mapping problem (see S6).
  input.runRecords.forEach((record, index) => {
    if (!('changeApplicationEvidence' in record)) return;
    if (record.changeApplicationEvidence.mappingStatus !== 'UNSUPPORTED') return;
    collector.add({
      reasonCode: 'change_mapping_unsupported',
      cells: [record.cell],
      references: [
        { source: 'runRecords', index, runId: record.runId, locator: '/changeApplicationEvidence/mappingStatus', rule: 'mapping_unsupported' },
      ],
    });
  });
  return collector.result([
    'Before/after artifact identity of the ChangeSet is enforced by its schema (S0).',
    'Whether the declared capabilities are real is not verified (Task B/C).',
  ]);
}
