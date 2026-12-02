// Trial outcome classification (b2-p0-design-closure.md §3.2.5, B2P-ACC-09).
// Decides, from controller-owned facts only, whether a RunRecord may be created for a trial.
// "Started" means the trial's execution unit recorded the target's PRE_EXEC.
//
// | situation                                              | RunRecord | private record                            |
// | started, stopped by the trial wall                     | create    | interrupted / TIMEOUT, TRIAL_WALL         |
// | started, stopped by the run deadline                   | create    | interrupted / TIMEOUT, RUN_DEADLINE       |
// | run-wide Admission rejected                            | none      | AdmissionDecision ADMISSION_REJECTED      |
// | admitted, not started because of the run deadline      | none      | NOT_STARTED_RUN_DEADLINE                  |
// | started preparing, stopped by the deadline before PRE_EXEC | none  | STOPPED_BEFORE_TARGET_RUN_DEADLINE        |
// Other started / pre-target outcomes are decided in later work packages (B2-P2, B2-P4a); this module
// reports them as NOT_DECIDED_IN_P1A and never guesses an execution status for them.
import { isPlainDataRecord } from './canonical-digest.ts';
import { TIMEOUT_SCOPES, isMemberOf, type TerminationCause, type TimeoutScope, type TrialNotRunRecord } from './reasons.ts';

const RUN_ADMISSIONS = ['ADMITTED', 'ADMISSION_REJECTED'] as const;
const TRIAL_START_DECISIONS = ['START_TRIAL', 'DO_NOT_START'] as const;
const STOPPED_BY = ['NONE', ...TIMEOUT_SCOPES] as const;

export interface TrialFacts {
  readonly runAdmission: 'ADMITTED' | 'ADMISSION_REJECTED';
  // The Run Deadline decision taken before the trial (decideRunDeadline at BEFORE_TRIAL).
  readonly trialStartDecision: 'START_TRIAL' | 'DO_NOT_START';
  readonly targetPreExecRecorded: boolean;
  // What stopped the trial, as recorded by the Controller / unit watchdog.
  readonly stoppedBy: 'NONE' | 'TRIAL_WALL' | 'RUN_DEADLINE';
}

export type TrialOutcome =
  | {
      readonly outcome: 'STARTED_TIMEOUT';
      readonly runRecord: 'CREATE';
      readonly executionStatus: 'interrupted';
      readonly terminationCause: Extract<TerminationCause, 'TIMEOUT'>;
      readonly timeoutScope: TimeoutScope;
    }
  | { readonly outcome: TrialNotRunRecord; readonly runRecord: 'DO_NOT_CREATE' }
  | { readonly outcome: 'RUN_ADMISSION_REJECTED'; readonly runRecord: 'DO_NOT_CREATE' }
  | { readonly outcome: 'NOT_DECIDED_IN_P1A'; readonly runRecord: 'NOT_DECIDED_IN_P1A' }
  | { readonly outcome: 'TRIAL_FACTS_INVALID'; readonly runRecord: 'DO_NOT_CREATE'; readonly rule: string };

const invalid = (rule: string): TrialOutcome => Object.freeze({ outcome: 'TRIAL_FACTS_INVALID' as const, runRecord: 'DO_NOT_CREATE' as const, rule });

export function classifyTrialOutcome(facts: unknown): TrialOutcome {
  if (!isPlainDataRecord(facts)) return invalid('expected_trial_facts');
  const keys = Object.keys(facts).sort().join(',');
  if (keys !== 'runAdmission,stoppedBy,targetPreExecRecorded,trialStartDecision') return invalid('trial_facts_fields');
  const { runAdmission, trialStartDecision, targetPreExecRecorded, stoppedBy } = facts;
  if (!isMemberOf(RUN_ADMISSIONS, runAdmission)) return invalid('unknown_run_admission');
  if (!isMemberOf(TRIAL_START_DECISIONS, trialStartDecision)) return invalid('unknown_trial_start_decision');
  if (typeof targetPreExecRecorded !== 'boolean') return invalid('expected_boolean_pre_exec');
  if (!isMemberOf(STOPPED_BY, stoppedBy)) return invalid('unknown_stopped_by');

  if (runAdmission === 'ADMISSION_REJECTED') {
    // Nothing runs after a run-wide rejection. Facts that claim otherwise are contradictory.
    if (trialStartDecision !== 'DO_NOT_START' || targetPreExecRecorded || stoppedBy !== 'NONE') return invalid('activity_after_admission_rejection');
    return Object.freeze({ outcome: 'RUN_ADMISSION_REJECTED' as const, runRecord: 'DO_NOT_CREATE' as const });
  }
  if (trialStartDecision === 'DO_NOT_START') {
    if (targetPreExecRecorded || stoppedBy !== 'NONE') return invalid('activity_without_trial_start');
    return Object.freeze({ outcome: 'NOT_STARTED_RUN_DEADLINE' as const, runRecord: 'DO_NOT_CREATE' as const });
  }
  if (!targetPreExecRecorded) {
    if (stoppedBy === 'RUN_DEADLINE') return Object.freeze({ outcome: 'STOPPED_BEFORE_TARGET_RUN_DEADLINE' as const, runRecord: 'DO_NOT_CREATE' as const });
    // The unit watchdog measures the target's wall clock; it cannot fire before the target started.
    if (stoppedBy === 'TRIAL_WALL') return invalid('trial_wall_before_target_start');
    return Object.freeze({ outcome: 'NOT_DECIDED_IN_P1A' as const, runRecord: 'NOT_DECIDED_IN_P1A' as const });
  }
  if (stoppedBy === 'NONE') return Object.freeze({ outcome: 'NOT_DECIDED_IN_P1A' as const, runRecord: 'NOT_DECIDED_IN_P1A' as const });
  return Object.freeze({
    outcome: 'STARTED_TIMEOUT' as const,
    runRecord: 'CREATE' as const,
    executionStatus: 'interrupted' as const,
    terminationCause: 'TIMEOUT' as const,
    timeoutScope: stoppedBy,
  });
}
