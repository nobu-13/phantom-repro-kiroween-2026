// Write-ahead run ledger, pure part (design.md §7.2, b2-p0 §3.2.4・§3.2.6・§4.1; B2-P1b).
// The ledger is an append-only list of records, one canonical JSON line each, chained by SHA-256. Replaying it
// gives the run state and the lifecycle of every resource the Controller ever intended to create. Every rule is
// checked on replay, so a ledger written by a buggy or crashed Controller, a torn write or an edited file is
// detected instead of trusted. This module does no I/O (ledger-store.ts does the file part).
//
// Resource lifecycle (one trial VM per trial, FRESH_VM_PER_TRIAL, parallelism 1):
//   INTENT_RECORDED -> CREATED | CREATE_REPORTED_FAILED -> DELETE_REQUESTED -> DELETE_VERIFIED | DELETE_UNCONFIRMED
//   DELETE_UNCONFIRMED -> DELETE_REQUESTED (retry). Only DELETE_VERIFIED is collected; everything else is
//   outstanding. A creation the backend reported as failed is still outstanding: absence is never assumed.
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';
import { isNonNegativeSafeInteger } from './numeric.ts';
import { ALLOWED_TRANSITIONS, isAllowedTransition, isRunState, type RunState } from './state-machine.ts';

export const LEDGER_VERSION = 'run-ledger/v1' as const;
export const LEDGER_GENESIS = 'GENESIS' as const;

export const LEDGER_RECORD_KINDS = Object.freeze([
  'RUN_OPENED',
  'ADMISSION_DECIDED',
  'TRANSITION',
  'RESOURCE_INTENT',
  'RESOURCE_CREATED',
  'RESOURCE_CREATE_FAILED',
  'DELETE_REQUESTED',
  'DELETE_VERIFIED',
  'DELETE_UNCONFIRMED',
  'TRIAL_RECORDED',
  'CRASH_RECOVERY_OPENED',
  'TAIL_REPAIRED',
] as const);
export type LedgerRecordKind = (typeof LEDGER_RECORD_KINDS)[number];

export const TRANSITION_CAUSES = Object.freeze([
  'ADMISSION_REJECTED',
  'RUNTIME_NOT_VERIFIED',
  'PREFLIGHT_OK',
  'MATERIALIZED',
  'TRIAL_START',
  'TARGET_STARTED',
  'TARGET_ENDED',
  'NEXT_TRIAL',
  'ALL_TRIALS_DONE',
  'RUN_DEADLINE',
  'CLOCK_INVALID',
  'RESOURCE_NOT_RECOVERED',
  'VM_CREATE_FAILED',
  'STOPPED_BEFORE_TARGET',
  'CANCEL_REQUESTED',
  'CANCEL_DONE',
  'CLEANUP_START',
  'CLEANUP_VERIFIED',
  'CLEANUP_UNCONFIRMED',
  'RECOVERY_VERIFIED',
  'BACKEND_FACTS_INVALID',
  'UNIT_PREPARE_FAILED',
] as const);
export type TransitionCause = (typeof TRANSITION_CAUSES)[number];

// Ledger trial outcomes: the P1a classification plus the user cancellation of design.md §7.1 / §9.4.
// CANCELLED (user) and TIMEOUT (trial wall / run deadline) are different outcomes and never merged.
export const LEDGER_TRIAL_OUTCOMES = Object.freeze([
  'STARTED_TIMEOUT_TRIAL_WALL',
  'STARTED_TIMEOUT_RUN_DEADLINE',
  'STARTED_CANCELLED',
  'OUTCOME_DEFERRED_TO_LATER_WP',
  'TRIAL_FACTS_INVALID',
  'NOT_STARTED_RUN_DEADLINE',
  'STOPPED_BEFORE_TARGET_RUN_DEADLINE',
  'NOT_STARTED_CANCELLED',
  'NOT_STARTED_RESOURCE_NOT_RECOVERED',
  'NOT_STARTED_VM_CREATE_FAILED',
  'NOT_STARTED_RUN_FAILED',
  'NOT_STARTED_UNIT_PREPARE_FAILED',
] as const);
export type LedgerTrialOutcome = (typeof LEDGER_TRIAL_OUTCOMES)[number];

// CREATE: a RunRecord is required for this trial (generated in B2-P4a, never here).
// DO_NOT_CREATE: the trial never started the target (b2-p0 §3.2.5).
// NOT_DECIDED_IN_P1B: the design leaves it to a later work package (B2-P2 / B2-P4a); never guessed.
export const RUN_RECORD_DECISIONS = Object.freeze(['CREATE', 'DO_NOT_CREATE', 'NOT_DECIDED_IN_P1B'] as const);
export type RunRecordDecision = (typeof RUN_RECORD_DECISIONS)[number];

export const TRIAL_OUTCOME_RUN_RECORD: Readonly<Record<LedgerTrialOutcome, RunRecordDecision>> = Object.freeze({
  STARTED_TIMEOUT_TRIAL_WALL: 'CREATE',
  STARTED_TIMEOUT_RUN_DEADLINE: 'CREATE',
  // design.md §7.1 cancelling / §9.4: a running trial that is cancelled is interrupted (CANCELLED).
  STARTED_CANCELLED: 'CREATE',
  // Started and not timed out / cancelled, or not started for a reason outside P1b (B2-P2 / B2-P4a).
  OUTCOME_DEFERRED_TO_LATER_WP: 'NOT_DECIDED_IN_P1B',
  // The backend reported contradictory facts (for example a trial wall before the target started).
  TRIAL_FACTS_INVALID: 'NOT_DECIDED_IN_P1B',
  NOT_STARTED_RUN_DEADLINE: 'DO_NOT_CREATE',
  STOPPED_BEFORE_TARGET_RUN_DEADLINE: 'DO_NOT_CREATE',
  // design.md §7.1 says unexecuted trials are interrupted (CANCELLED); b2-p0 §3.2.5 creates no RunRecord for
  // trials that never started. The conflict is left to B2-P4a.
  NOT_STARTED_CANCELLED: 'NOT_DECIDED_IN_P1B',
  NOT_STARTED_RESOURCE_NOT_RECOVERED: 'DO_NOT_CREATE',
  // Per-trial preparation failures are decided in B2-P4a (b2-p0 §3.2.3).
  NOT_STARTED_VM_CREATE_FAILED: 'NOT_DECIDED_IN_P1B',
  // A later trial that never started because the run had already failed for another reason.
  NOT_STARTED_RUN_FAILED: 'NOT_DECIDED_IN_P1B',
  // B2-P1c: boot / configuration check / runtime check / unit preparation failed before PRE_EXEC. Per-trial
  // preparation failures are decided in B2-P4a (b2-p0 §3.2.3, design.md §9.3 runtime_preflight_failed).
  NOT_STARTED_UNIT_PREPARE_FAILED: 'NOT_DECIDED_IN_P1B',
});

export type ResourceStatus =
  | 'INTENT_RECORDED'
  | 'CREATED'
  | 'CREATE_REPORTED_FAILED'
  | 'DELETE_REQUESTED'
  | 'DELETE_VERIFIED'
  | 'DELETE_UNCONFIRMED';

export const RESOURCE_KINDS = Object.freeze(['TRIAL_VM'] as const);
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export interface LedgerRecord {
  readonly v: typeof LEDGER_VERSION;
  readonly seq: number;
  readonly runId: string;
  readonly kind: LedgerRecordKind;
  readonly data: Readonly<Record<string, unknown>>;
  readonly prev: string;
  readonly digest: string;
}

export interface ResourceEntry {
  readonly resourceId: string;
  readonly resourceKind: ResourceKind;
  readonly trialIndex: number;
  readonly status: ResourceStatus;
}

export interface TrialEntry {
  readonly trialIndex: number;
  readonly outcome: LedgerTrialOutcome;
  readonly runRecord: RunRecordDecision;
}

export interface LedgerView {
  readonly runId: string;
  readonly state: RunState;
  readonly records: readonly LedgerRecord[];
  readonly resources: readonly ResourceEntry[];
  readonly trials: readonly TrialEntry[];
  readonly outstanding: readonly string[];
  readonly admission: 'NOT_DECIDED' | 'ADMITTED' | 'ADMISSION_REJECTED';
  readonly lastDigest: string;
}

export type LedgerRule = string;

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

function recordDigest(withoutDigest: Omit<LedgerRecord, 'digest'>): string | undefined {
  const canonical = canonicalJson(withoutDigest);
  return canonical === undefined ? undefined : `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
}

// Builds the next record (seq, prev and digest are computed, never supplied).
export function buildLedgerRecord(view: LedgerView | undefined, runId: string, kind: LedgerRecordKind, data: Record<string, unknown>): LedgerRecord {
  const base = {
    v: LEDGER_VERSION,
    seq: view === undefined ? 0 : view.records.length,
    runId,
    kind,
    data,
    prev: view === undefined ? LEDGER_GENESIS : view.lastDigest,
  };
  const digest = recordDigest(base);
  if (digest === undefined) throw new Error('ledger_record_not_canonicalizable');
  return Object.freeze({ ...base, data: Object.freeze({ ...data }), digest });
}

export function serializeLedgerRecord(record: LedgerRecord): string {
  const line = canonicalJson(record);
  if (line === undefined) throw new Error('ledger_record_not_canonicalizable');
  return `${line}\n`;
}

interface MutableView {
  runId: string;
  state: RunState;
  records: LedgerRecord[];
  resources: Map<string, { resourceId: string; resourceKind: ResourceKind; trialIndex: number; status: ResourceStatus }>;
  trials: TrialEntry[];
  admission: LedgerView['admission'];
  lastDigest: string;
  trialVmCount: number;
}

function outstandingOf(view: Pick<MutableView, 'resources'>): string[] {
  return [...view.resources.values()].filter((r) => r.status !== 'DELETE_VERIFIED').map((r) => r.resourceId);
}

function freezeView(m: MutableView): LedgerView {
  return Object.freeze({
    runId: m.runId,
    state: m.state,
    records: Object.freeze([...m.records]),
    resources: Object.freeze([...m.resources.values()].map((r) => Object.freeze({ ...r }))),
    trials: Object.freeze([...m.trials]),
    outstanding: Object.freeze(outstandingOf(m)),
    admission: m.admission,
    lastDigest: m.lastDigest,
  });
}

const DATA_FIELDS: Readonly<Record<LedgerRecordKind, readonly string[]>> = Object.freeze({
  RUN_OPENED: ['policyDigest'],
  ADMISSION_DECIDED: ['decision', 'reasons'],
  TRANSITION: ['cause', 'from', 'to'],
  RESOURCE_INTENT: ['resourceId', 'resourceKind', 'trialIndex'],
  RESOURCE_CREATED: ['resourceId'],
  RESOURCE_CREATE_FAILED: ['resourceId'],
  DELETE_REQUESTED: ['resourceId'],
  DELETE_VERIFIED: ['resourceId'],
  DELETE_UNCONFIRMED: ['resourceId'],
  TRIAL_RECORDED: ['outcome', 'runRecord', 'trialIndex'],
  CRASH_RECOVERY_OPENED: ['fromState'],
  TAIL_REPAIRED: ['droppedBytes'],
});

// Applies one record to the view. Returns a rule name when the record is not allowed at this point.
function apply(m: MutableView | undefined, record: unknown): { view: MutableView } | { rule: LedgerRule } {
  if (!isPlainDataRecord(record) || Object.keys(record).sort().join(',') !== 'data,digest,kind,prev,runId,seq,v') return { rule: 'record_malformed' };
  const { v, seq, runId, kind, data, prev, digest } = record;
  if (v !== LEDGER_VERSION) return { rule: 'unknown_ledger_version' };
  if (!(LEDGER_RECORD_KINDS as readonly unknown[]).includes(kind)) return { rule: 'unknown_record_kind' };
  const k = kind as LedgerRecordKind;
  if (!isPlainDataRecord(data) || Object.keys(data).sort().join(',') !== [...DATA_FIELDS[k]].sort().join(',')) return { rule: 'record_data_malformed' };
  if (typeof runId !== 'string' || !IDENTIFIER.test(runId)) return { rule: 'run_id_invalid' };
  const expectedSeq = m === undefined ? 0 : m.records.length;
  if (seq !== expectedSeq) return { rule: 'sequence_gap' };
  if (prev !== (m === undefined ? LEDGER_GENESIS : m.lastDigest)) return { rule: 'chain_broken' };
  const computed = recordDigest({ v: LEDGER_VERSION, seq: expectedSeq, runId, kind: k, data, prev: prev as string });
  if (computed === undefined || digest !== computed) return { rule: 'digest_mismatch' };
  const typed = record as unknown as LedgerRecord;

  if (m === undefined) {
    if (k !== 'RUN_OPENED') return { rule: 'first_record_not_run_opened' };
    if (typeof data.policyDigest !== 'string') return { rule: 'record_data_malformed' };
    return {
      view: { runId, state: 'preflight', records: [typed], resources: new Map(), trials: [], admission: 'NOT_DECIDED', lastDigest: digest as string, trialVmCount: 0 },
    };
  }
  if (runId !== m.runId) return { rule: 'run_id_changed' };
  if (m.state === 'cleaned') return { rule: 'record_after_cleaned' };
  const next: MutableView = { ...m, records: [...m.records, typed], resources: new Map(m.resources), trials: [...m.trials], lastDigest: digest as string };
  const resource = (id: unknown) => (typeof id === 'string' ? next.resources.get(id) : undefined);
  const setStatus = (id: string, status: ResourceStatus) => {
    const r = next.resources.get(id);
    if (r !== undefined) next.resources.set(id, { ...r, status });
  };

  switch (k) {
    case 'RUN_OPENED':
      return { rule: 'run_opened_twice' };
    case 'ADMISSION_DECIDED': {
      if (m.admission !== 'NOT_DECIDED' || m.state !== 'preflight') return { rule: 'admission_out_of_order' };
      if (data.decision !== 'ADMITTED' && data.decision !== 'ADMISSION_REJECTED') return { rule: 'record_data_malformed' };
      if (!Array.isArray(data.reasons) || !data.reasons.every((r) => typeof r === 'string')) return { rule: 'record_data_malformed' };
      if ((data.decision === 'ADMITTED') !== (data.reasons.length === 0)) return { rule: 'admission_reasons_inconsistent' };
      next.admission = data.decision;
      return { view: next };
    }
    case 'TRANSITION': {
      const { from, to, cause } = data;
      if (!isRunState(from) || !isRunState(to) || !(TRANSITION_CAUSES as readonly unknown[]).includes(cause)) return { rule: 'record_data_malformed' };
      if (from !== m.state) return { rule: 'transition_from_mismatch' };
      if (!isAllowedTransition(from, to)) return { rule: 'transition_not_allowed' };
      const outstanding = outstandingOf(m);
      if (from === 'preflight' && to === 'materializing' && m.admission !== 'ADMITTED') return { rule: 'materializing_without_admission' };
      // preflight -> failed: a run-wide Admission rejection (decided and recorded first), an unverified runtime or an
      // invalid clock. Nothing else fails the run before materializing.
      if (from === 'preflight' && to === 'failed') {
        if (cause === 'ADMISSION_REJECTED' ? m.admission !== 'ADMISSION_REJECTED' : cause !== 'RUNTIME_NOT_VERIFIED' && cause !== 'CLOCK_INVALID')
          return { rule: 'preflight_failure_cause_invalid' };
      }
      if (cause === 'ADMISSION_REJECTED' && !(from === 'preflight' && to === 'failed')) return { rule: 'preflight_failure_cause_invalid' };
      if (to === 'running') {
        const vm = [...m.resources.values()].find((r) => r.trialIndex === m.trialVmCount - 1);
        if (vm === undefined || vm.status !== 'CREATED') return { rule: 'running_without_created_trial_vm' };
      }
      if (from === 'collecting' && to === 'starting' && outstanding.length > 0) return { rule: 'next_trial_with_outstanding_resource' };
      if (to === 'cleaned' && outstanding.length > 0) return { rule: 'cleaned_with_outstanding_resource' };
      if (from === 'cleaning' && to === 'recovery_required' && outstanding.length === 0) return { rule: 'recovery_required_without_outstanding' };
      next.state = to;
      return { view: next };
    }
    case 'RESOURCE_INTENT': {
      const { resourceId, resourceKind, trialIndex } = data;
      if (typeof resourceId !== 'string' || !IDENTIFIER.test(resourceId) || !(RESOURCE_KINDS as readonly unknown[]).includes(resourceKind)) return { rule: 'record_data_malformed' };
      if (m.state !== 'starting') return { rule: 'intent_outside_starting' };
      if (m.resources.has(resourceId)) return { rule: 'resource_id_reused' };
      if (outstandingOf(m).length > 0) return { rule: 'second_resource_while_outstanding' };
      if (trialIndex !== m.trialVmCount) return { rule: 'trial_index_out_of_order' };
      next.resources.set(resourceId, { resourceId, resourceKind: resourceKind as ResourceKind, trialIndex, status: 'INTENT_RECORDED' });
      next.trialVmCount = m.trialVmCount + 1;
      return { view: next };
    }
    case 'RESOURCE_CREATED':
    case 'RESOURCE_CREATE_FAILED': {
      const r = resource(data.resourceId);
      if (r === undefined) return { rule: 'unknown_resource' };
      if (r.status !== 'INTENT_RECORDED') return { rule: 'create_result_out_of_order' };
      if (m.state !== 'starting') return { rule: 'create_result_outside_starting' };
      setStatus(r.resourceId, k === 'RESOURCE_CREATED' ? 'CREATED' : 'CREATE_REPORTED_FAILED');
      return { view: next };
    }
    case 'DELETE_REQUESTED': {
      const r = resource(data.resourceId);
      if (r === undefined) return { rule: 'unknown_resource' };
      if (r.status === 'DELETE_VERIFIED') return { rule: 'double_cleanup' };
      if (r.status === 'DELETE_REQUESTED') return { rule: 'delete_already_pending' };
      if (!['collecting', 'cancelling', 'cleaning', 'recovery_required'].includes(m.state)) return { rule: 'delete_in_wrong_state' };
      setStatus(r.resourceId, 'DELETE_REQUESTED');
      return { view: next };
    }
    case 'DELETE_VERIFIED':
    case 'DELETE_UNCONFIRMED': {
      const r = resource(data.resourceId);
      if (r === undefined) return { rule: 'unknown_resource' };
      if (r.status !== 'DELETE_REQUESTED') return { rule: 'delete_result_without_request' };
      setStatus(r.resourceId, k === 'DELETE_VERIFIED' ? 'DELETE_VERIFIED' : 'DELETE_UNCONFIRMED');
      return { view: next };
    }
    case 'TRIAL_RECORDED': {
      const { trialIndex, outcome, runRecord } = data;
      if (!isNonNegativeSafeInteger(trialIndex) || !(LEDGER_TRIAL_OUTCOMES as readonly unknown[]).includes(outcome)) return { rule: 'record_data_malformed' };
      const o = outcome as LedgerTrialOutcome;
      if (runRecord !== TRIAL_OUTCOME_RUN_RECORD[o]) return { rule: 'run_record_decision_inconsistent' };
      if (m.admission !== 'ADMITTED') return { rule: 'trial_without_admission' };
      if (trialIndex !== m.trials.length) return { rule: 'trial_index_out_of_order' };
      next.trials.push(Object.freeze({ trialIndex, outcome: o, runRecord: runRecord as RunRecordDecision }));
      return { view: next };
    }
    case 'CRASH_RECOVERY_OPENED': {
      if (data.fromState !== m.state) return { rule: 'crash_from_state_mismatch' };
      if (m.state === 'recovery_required') return { rule: 'already_recovery_required' };
      next.state = 'recovery_required';
      return { view: next };
    }
    case 'TAIL_REPAIRED': {
      if (!isNonNegativeSafeInteger(data.droppedBytes) || data.droppedBytes === 0) return { rule: 'record_data_malformed' };
      if (m.state !== 'recovery_required') return { rule: 'tail_repair_outside_recovery' };
      return { view: next };
    }
  }
}

export type LedgerReplay =
  | { readonly ok: true; readonly view: LedgerView; readonly tailPartialBytes: number }
  | { readonly ok: false; readonly rule: LedgerRule; readonly atLine: number };

// Replays ledger text. A final line without a newline is a torn (uncommitted) write: it is reported in
// tailPartialBytes and never applied. Any malformed complete line makes the whole ledger untrusted.
export function replayLedgerText(text: string): LedgerReplay {
  if (typeof text !== 'string') return Object.freeze({ ok: false as const, rule: 'ledger_not_text', atLine: 0 });
  const lastNewline = text.lastIndexOf('\n');
  const complete = lastNewline < 0 ? '' : text.slice(0, lastNewline + 1);
  const tailPartialBytes = Buffer.byteLength(text.slice(lastNewline + 1), 'utf8');
  const lines = complete === '' ? [] : complete.slice(0, -1).split('\n');
  let m: MutableView | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return Object.freeze({ ok: false as const, rule: 'line_not_json', atLine: i });
    }
    // The stored bytes must be exactly the canonical serialization (no reformatting, no duplicate keys).
    if (canonicalJson(parsed) !== line) return Object.freeze({ ok: false as const, rule: 'line_not_canonical', atLine: i });
    const result = apply(m, parsed);
    if ('rule' in result) return Object.freeze({ ok: false as const, rule: result.rule, atLine: i });
    m = result.view;
  }
  if (m === undefined) return Object.freeze({ ok: false as const, rule: 'ledger_empty', atLine: 0 });
  return Object.freeze({ ok: true as const, view: freezeView(m), tailPartialBytes });
}

// Validates that `record` may be appended to `view` (same rules as replay).
export function checkAppend(view: LedgerView | undefined, record: LedgerRecord): { ok: true; view: LedgerView } | { ok: false; rule: LedgerRule } {
  const m: MutableView | undefined =
    view === undefined
      ? undefined
      : {
          runId: view.runId,
          state: view.state,
          records: [...view.records],
          resources: new Map(view.resources.map((r) => [r.resourceId, { ...r }])),
          trials: [...view.trials],
          admission: view.admission,
          lastDigest: view.lastDigest,
          trialVmCount: view.resources.length,
        };
  const result = apply(m, JSON.parse(JSON.stringify(record)));
  return 'rule' in result ? { ok: false, rule: result.rule } : { ok: true, view: freezeView(result.view) };
}

// --- Recovery decision -----------------------------------------------------------------------------
export type RecoveryDecision =
  | { readonly action: 'NONE'; readonly mayStartNewRun: true }
  | {
      readonly action: 'RECOVER';
      readonly mayStartNewRun: false;
      // Resources to delete and confirm, in ledger order. Includes INTENT_RECORDED and CREATE_REPORTED_FAILED.
      readonly outstanding: readonly string[];
      readonly openCrashRecovery: boolean;
      readonly tailPartialBytes: number;
    }
  | { readonly action: 'LEDGER_UNTRUSTED'; readonly mayStartNewRun: false; readonly rule: LedgerRule };

export function decideRecovery(replay: LedgerReplay): RecoveryDecision {
  if (!replay.ok) return Object.freeze({ action: 'LEDGER_UNTRUSTED' as const, mayStartNewRun: false as const, rule: replay.rule });
  const { view, tailPartialBytes } = replay;
  // Nothing is ever written after cleaned, so bytes after it mean the file was changed outside the Controller.
  if (view.state === 'cleaned' && tailPartialBytes > 0)
    return Object.freeze({ action: 'LEDGER_UNTRUSTED' as const, mayStartNewRun: false as const, rule: 'partial_record_after_cleaned' });
  if (view.state === 'cleaned' && view.outstanding.length === 0)
    return Object.freeze({ action: 'NONE' as const, mayStartNewRun: true as const });
  return Object.freeze({
    action: 'RECOVER' as const,
    mayStartNewRun: false as const,
    outstanding: view.outstanding,
    openCrashRecovery: view.state !== 'recovery_required' && view.state !== 'cleaned',
    tailPartialBytes,
  });
}

export const LEDGER_ALLOWED_TRANSITIONS = ALLOWED_TRANSITIONS;
