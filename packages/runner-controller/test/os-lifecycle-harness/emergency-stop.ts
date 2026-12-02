// B2 limited OS process lifecycle harness: emergency stop (TEST ONLY).
// A latch: once tripped it stays tripped for the run (there is no reset). Tripping
//   1. refuses every further start (the observing primitive checks the latch before each start request);
//   2. requests the cancellation that every in-flight supervision of this run listens to, so the SUPERVISOR terminates
//      its own child through its own handle while it still holds the signal authority (never after the exit);
//   3. makes the run outcome FAILED or RECOVERY_REQUIRED (never success); the remaining scenarios are NOT_RUN.
// The emergency stop never signals anything itself and has no way to name a process: there is no PID / PGID based kill.
// Unknown or orphaned processes are left to the operator recovery procedure (OPERATOR_RECOVERY_PROCEDURE).
import type { SupervisorCancellation } from '../../src/index.ts';

export const EMERGENCY_STOP_CONDITIONS = Object.freeze([
  'TEST_TIMEOUT',
  'HARNESS_CANCELLATION',
  'REAP_TIMEOUT',
  'GROUP_REMAINS_ALIVE',
  'SIGNAL_AUTHORITY_LOST',
  'JOURNAL_FAILURE',
  'CLEANUP_FAILURE',
  'CONTROLLER_CRASH',
  'UNHANDLED_REJECTION',
  'COMMAND_NOT_ALLOWLISTED',
  'START_WITHOUT_OWNERSHIP',
  'CONCURRENCY_EXCEEDED',
  'OWNERSHIP_WATCH_FAILED',
  'UNEXPECTED_LIFECYCLE',
  'JOURNAL_RESOLUTION_NOT_CORROBORATED',
  // Final audit fix.
  'EXECUTABLE_IDENTITY_CHANGED',
  'PRIMITIVE_NOT_SYNTHETIC',
  // A run-level asynchronous monitor (cancellation, budget, scenario cancellation, late wait) rejected or threw: what it
  // was watching is no longer known.
  'ASYNC_MONITOR_FAILED',
  // The harness itself failed while a scenario may have been running: ownership unknown.
  'HARNESS_INTERNAL_FAILURE',
] as const);
export type EmergencyStopCondition = (typeof EMERGENCY_STOP_CONDITIONS)[number];

// Run outcome per condition. RECOVERY_REQUIRED: a child or group may still exist, or its ownership cannot be proven.
export const EMERGENCY_STOP_OUTCOME: Readonly<Record<EmergencyStopCondition, 'FAILED' | 'RECOVERY_REQUIRED'>> = Object.freeze({
  TEST_TIMEOUT: 'RECOVERY_REQUIRED',
  HARNESS_CANCELLATION: 'FAILED',
  REAP_TIMEOUT: 'RECOVERY_REQUIRED',
  GROUP_REMAINS_ALIVE: 'RECOVERY_REQUIRED',
  SIGNAL_AUTHORITY_LOST: 'RECOVERY_REQUIRED',
  JOURNAL_FAILURE: 'RECOVERY_REQUIRED',
  CLEANUP_FAILURE: 'RECOVERY_REQUIRED',
  CONTROLLER_CRASH: 'RECOVERY_REQUIRED',
  UNHANDLED_REJECTION: 'RECOVERY_REQUIRED',
  COMMAND_NOT_ALLOWLISTED: 'FAILED',
  START_WITHOUT_OWNERSHIP: 'FAILED',
  CONCURRENCY_EXCEEDED: 'FAILED',
  OWNERSHIP_WATCH_FAILED: 'RECOVERY_REQUIRED',
  UNEXPECTED_LIFECYCLE: 'FAILED',
  JOURNAL_RESOLUTION_NOT_CORROBORATED: 'RECOVERY_REQUIRED',
  EXECUTABLE_IDENTITY_CHANGED: 'FAILED',
  PRIMITIVE_NOT_SYNTHETIC: 'FAILED',
  ASYNC_MONITOR_FAILED: 'RECOVERY_REQUIRED',
  HARNESS_INTERNAL_FAILURE: 'RECOVERY_REQUIRED',
});

// The operator procedure after RECOVERY_REQUIRED (also in b2-limited-os-harness.md §8). Nothing here is automated.
export const OPERATOR_RECOVERY_PROCEDURE = Object.freeze([
  'R1 Stop: start no further harness run on this runner / root; keep the root and its journal unchanged.',
  'R2 Read only: open the registry of the root and list unresolvedOwnership(runId) and audit(); record command, events, session.',
  'R3 PIDs in the journal are diagnostic only: never signal a PID / PGID taken from the journal or from a listing.',
  'R4 Identify by a human: match command line, start time and parent with the fixed allowlist and the run start time (ps -o pid,pgid,lstart,args); /usr/bin/sleep ends by itself after its fixed argument.',
  'R5 Disposable runner: let the job end (the hosted runner VM is discarded); on any other host a human decides about each process.',
  'R6 Resolution of a journal record needs verifiable evidence and a human gate (no API resolves it in this scope).',
  'R7 Record what was found as NOT_PROVEN / RECOVERY_REQUIRED evidence; never relabel it as success.',
]);

export class EmergencyStop {
  readonly #conditions: EmergencyStopCondition[] = [];
  readonly #details: string[] = [];
  #resolve: () => void = () => undefined;
  readonly cancellation: SupervisorCancellation;
  constructor() {
    const requested = new Promise<void>((r) => {
      this.#resolve = r;
    });
    const self = this;
    this.cancellation = Object.freeze({
      requested,
      isRequested: () => self.tripped,
    });
  }
  get tripped(): boolean {
    return this.#conditions.length > 0;
  }
  get conditions(): readonly EmergencyStopCondition[] {
    return Object.freeze([...this.#conditions]);
  }
  get details(): readonly string[] {
    return Object.freeze([...this.#details]);
  }
  trip(condition: EmergencyStopCondition, detail = ''): void {
    if (!(EMERGENCY_STOP_CONDITIONS as readonly string[]).includes(condition)) condition = 'UNEXPECTED_LIFECYCLE';
    if (!this.#conditions.includes(condition)) this.#conditions.push(condition);
    if (detail !== '' && this.#details.length < 64) this.#details.push(`${condition}:${detail.slice(0, 200)}`);
    this.#resolve();
  }
  outcome(): 'FAILED' | 'RECOVERY_REQUIRED' | undefined {
    if (!this.tripped) return undefined;
    return this.#conditions.some((c) => EMERGENCY_STOP_OUTCOME[c] === 'RECOVERY_REQUIRED') ? 'RECOVERY_REQUIRED' : 'FAILED';
  }
}
