// Controller run state machine (design.md §7.1, Human Decision APPROVED; HD-B2P-17 decided in B2-P1b).
// The 13 states and the allowed transitions are exactly the design table. Nothing else is allowed.
//
// HD-B2P-17 (FRESH_VM_PER_TRIAL, b2-p0 §4.1): the table is kept unchanged. The per-trial VM lifecycle is not a
// run state; it is a resource lifecycle recorded in the write-ahead ledger (ledger.ts):
//   ready      = the bundle is ready; no trial VM exists yet (each trial creates its own fresh VM).
//   starting   = create this trial's fresh VM (ledger intent first), boot, verify the runtime, create the unit.
//   running    = the target runs in that VM.
//   collecting = collect, delete this trial's VM and confirm the deletion (DELETED). collecting -> starting
//                (next trial) is allowed only when every ledger resource is DELETE_VERIFIED.
// The only entry into recovery_required that is not in the table is a Controller crash detected from the ledger
// (design.md §7.2: "recovery_required と、次回起動時の回収を正式のmodelとする"); see ledger.ts CRASH_RECOVERY_OPENED.

export const RUN_STATES = Object.freeze([
  'preflight',
  'materializing',
  'ready',
  'starting',
  'running',
  'collecting',
  'completed',
  'failed',
  'cancelling',
  'cancelled',
  'cleaning',
  'cleaned',
  'recovery_required',
] as const);
export type RunState = (typeof RUN_STATES)[number];

export const INITIAL_RUN_STATE: RunState = 'preflight';

// design.md §7.1 "許される遷移". cleaned is terminal.
export const ALLOWED_TRANSITIONS: Readonly<Record<RunState, readonly RunState[]>> = Object.freeze({
  preflight: Object.freeze(['materializing', 'failed', 'cancelling'] as const),
  materializing: Object.freeze(['ready', 'failed', 'cancelling'] as const),
  ready: Object.freeze(['starting', 'cancelling'] as const),
  starting: Object.freeze(['running', 'failed', 'cancelling'] as const),
  running: Object.freeze(['collecting', 'cancelling'] as const),
  collecting: Object.freeze(['starting', 'completed', 'failed', 'cancelling'] as const),
  completed: Object.freeze(['cleaning'] as const),
  failed: Object.freeze(['cleaning'] as const),
  cancelling: Object.freeze(['cancelled'] as const),
  cancelled: Object.freeze(['cleaning'] as const),
  cleaning: Object.freeze(['cleaned', 'recovery_required'] as const),
  cleaned: Object.freeze([] as const),
  recovery_required: Object.freeze(['cleaned'] as const),
});

export function isRunState(value: unknown): value is RunState {
  return typeof value === 'string' && (RUN_STATES as readonly string[]).includes(value);
}

export function isAllowedTransition(from: unknown, to: unknown): boolean {
  return isRunState(from) && isRunState(to) && (ALLOWED_TRANSITIONS[from] as readonly string[]).includes(to);
}

export const TERMINAL_RUN_STATES: readonly RunState[] = Object.freeze(['cleaned'] as const);
