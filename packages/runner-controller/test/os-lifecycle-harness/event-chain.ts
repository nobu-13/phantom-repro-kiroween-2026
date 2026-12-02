// B2 HS-01 real OS safety closure: the lifecycle event chain of one HS-01 start (TEST ONLY).
// Three kinds of input are kept apart:
//   - self-declared candidate data (booleans / strings in a candidate): never evidence on its own;
//   - binding-issued observations: the opaque trace of createHs01ProcessPrimitive, read through bindingTraceOf (only
//     the binding appends to it; a plain object, array or copy is not a trace);
//   - journal-backed lifecycle: the run's ownership journal, replayed from its text and read line by line.
// assembleHs01EventChain joins the binding events to the journal entries of the single HS-01 record and checks the
// invariants:
//   1 a CLOSE before the EXIT is not success (NOT_PROVEN)          2 an EXIT before START_CONFIRMED is RECOVERY_REQUIRED
//   3 no REAP_CONFIRMED -> RECOVERY_REQUIRED                         4 no CLOSE -> lifecycle not complete (NOT_PROVEN)
//   5 no HANDLE_RELEASED after the exit -> RECOVERY_REQUIRED       6 binding events and journal entries must correspond
//   7 an incomplete trace is NOT_PROVEN or RECOVERY_REQUIRED       8 a trace not issued by the HS-01 binding is REFUSED
// Start identity (final audit fix): the record is the one the BINDING bound before the start (START_INTENT_BOUND:
// session, record id, command), never a record id supplied by a candidate. It must exist in the replayed journal as
// the START_INTENT of that session / record / command, the binding's START_CONFIRMED must name the same intent, and the
// journal's START_CONFIRMED pid must equal the pid the binding observed. A trace and a journal of different starts are
// RECOVERY_REQUIRED. These are consistency checks between independent sources, not an authentication.
// Process group (A04) is reported as three separate facts: CONFIGURED (detached: true in the binding's options),
// OBSERVED live (a PRESENT probe before the exit; short-lived /usr/bin/true may make this NOT_PROVEN without being a
// failure) and GONE after the exit (required). Binding provenance is reported, not trusted: INJECTED operations make a
// complete chain still non-real (see real-os-evidence.ts).
// CWD contract (B2 HS-01 CWD preflight): the first binding event is the single CWD_CONTRACT_BOUND the factory recorded
// at creation; the cwd the binding configured for the start must be that contract. A record of the binding, not proof
// that the OS applied it (NOT_PROVEN).
import { bindingTraceOf, bindingTracePairsWith, type BindingEvent, type BindingProvenance } from '../../src/os-process-binding.ts';
import { replayOwnershipJournal } from '../../src/ownership-journal.ts';
import { scenarioById } from './scenarios.ts';

export type ChainStatus = 'COMPLETE' | 'NOT_PROVEN' | 'RECOVERY_REQUIRED' | 'REFUSED';

export interface LifecycleChainEvent {
  readonly run: { readonly ciRunId: string; readonly attempt: number };
  readonly recordId: number;
  readonly seq: number;
  readonly type: string;
  readonly source: 'BINDING' | 'JOURNAL_REPLAY';
  // Absent when the event has no counterpart in that source (no nulls: the chain is canonical JSON data).
  readonly bindingOrder?: number;
  readonly journalSeq?: number;
  readonly detail: Readonly<Record<string, string | number | boolean>>;
}

export interface LifecycleChain {
  readonly status: ChainStatus;
  readonly reasons: readonly string[];
  readonly provenance: BindingProvenance | null;
  readonly events: readonly LifecycleChainEvent[];
  readonly claims: { readonly groupConfigured: boolean; readonly groupObservedLive: 'OBSERVED' | 'NOT_PROVEN'; readonly groupGoneAfterExit: boolean; readonly cwd: string | null; readonly intentSource: 'JOURNAL_CAPABILITY' | 'CALLER_FUNCTION' | 'NONE' };
}

export interface ChainInput {
  readonly trace: unknown;
  readonly journalText: string;
  readonly journalRunId: string;
  readonly session: string;
  readonly run: { readonly ciRunId: string; readonly attempt: number };
}

// Binding event -> the journal event it corresponds to (in this order in both sources).
const CORRESPONDENCE: readonly (readonly [string, string])[] = Object.freeze([
  ['START_CONFIRMED', 'START_CONFIRMED'],
  ['REAP_CONFIRMED', 'REAP_CONFIRMED'],
  ['GROUP_PROBE_RESULT:GONE', 'GROUP_GONE'],
  ['HANDLE_RELEASED', 'HANDLE_RELEASED'],
]);

const rank = (s: ChainStatus) => ({ COMPLETE: 0, NOT_PROVEN: 1, RECOVERY_REQUIRED: 2, REFUSED: 3 })[s];

export function assembleHs01EventChain(input: ChainInput): LifecycleChain {
  const reasons: string[] = [];
  let status: ChainStatus = 'COMPLETE';
  const raise = (s: ChainStatus, reason: string) => {
    reasons.push(reason);
    if (rank(s) > rank(status)) status = s;
  };
  const noClaims = { groupConfigured: false, groupObservedLive: 'NOT_PROVEN' as const, groupGoneAfterExit: false, cwd: null, intentSource: 'NONE' as const };
  const refused = (reason: string, provenance: BindingProvenance | null = null): LifecycleChain => Object.freeze({ status: 'REFUSED' as const, reasons: Object.freeze([reason]), provenance, events: Object.freeze([]), claims: Object.freeze(noClaims) });
  // 8: only a trace issued by the HS-01 binding.
  const t = bindingTraceOf(input?.trace);
  if (t === undefined) return refused('trace_not_binding_issued');
  if (t.provenance.factory !== 'HS01') return refused('trace_not_hs01_binding', t.provenance);
  const ev = t.events;
  const first = (type: string, pred: (e: BindingEvent) => boolean = () => true) => ev.find((e) => e.type === type && pred(e));
  // Journal: replayed (fail-closed), then read line by line for the sequence numbers of the single record.
  const replay = replayOwnershipJournal(input.journalText, input.journalRunId);
  const lines: { seq: number; event: string; recordId: number; session: string; digest: string; command?: string; pid?: number }[] = [];
  if (!replay.ok) raise('RECOVERY_REQUIRED', `journal_not_replayable:${replay.rule}`);
  else {
    for (const line of input.journalText === '' ? [] : input.journalText.slice(0, -1).split('\n')) {
      const r = JSON.parse(line) as { seq: number; event: string; recordId: number; session: string; digest: string; command?: string; pid?: number };
      lines.push({ seq: r.seq, event: r.event, recordId: r.recordId, session: r.session, digest: r.digest, ...(r.command !== undefined ? { command: r.command } : {}), ...(r.pid !== undefined ? { pid: r.pid } : {}) });
    }
    const mine = replay.records.filter((r) => r.session === input.session && r.session === first('START_INTENT_BOUND')?.detail.session);
    if (replay.records.length !== 1 || mine.length !== 1) raise('RECOVERY_REQUIRED', 'journal_record_count');
    const expected = scenarioById('HS-01-start-exit')?.expectedJournal ?? [];
    const rec = mine[0];
    if (rec === undefined || rec.events.length !== expected.length || rec.events.some((e, i) => e !== expected[i]) || !rec.resolved) raise('RECOVERY_REQUIRED', 'journal_lifecycle_mismatch');
  }
  // The start identity, from the binding only.
  const bound = first('START_INTENT_BOUND');
  const boundSession = typeof bound?.detail.session === 'string' ? bound.detail.session : undefined;
  const boundRecord = typeof bound?.detail.recordId === 'number' ? bound.detail.recordId : undefined;
  if (bound === undefined || boundSession === undefined || boundRecord === undefined) raise('RECOVERY_REQUIRED', 'start_not_bound_to_intent');
  else if (boundSession !== input.session) raise('RECOVERY_REQUIRED', 'session_mismatch');
  const recordId = boundRecord ?? 0;
  const jl = lines.filter((l) => l.recordId === recordId && l.session === boundSession);
  const intentLine = jl.find((l) => l.event === 'START_INTENT');
  if (bound !== undefined && (intentLine === undefined || intentLine.command !== bound.detail.command)) raise('RECOVERY_REQUIRED', 'intent_not_in_journal');
  // A journal-backed intent also fixes the run and the exact intent line (digest) the binding read back before the start.
  if (bound?.detail.source === 'JOURNAL_CAPABILITY' && (bound.detail.runId !== input.journalRunId || intentLine === undefined || bound.detail.intentDigest !== intentLine.digest)) raise('RECOVERY_REQUIRED', 'intent_digest_mismatch');
  const startEv = first('START_CONFIRMED');
  const journalStart = jl.find((l) => l.event === 'START_CONFIRMED');
  if (startEv !== undefined && (startEv.detail.intentRecordId !== boundRecord || startEv.detail.intentSession !== boundSession || journalStart === undefined || journalStart.pid === undefined || journalStart.pid !== startEv.detail.pid))
    raise('RECOVERY_REQUIRED', 'start_identity_mismatch');
  // Binding facts.
  const refusedStart = first('START_REFUSED');
  if (refusedStart !== undefined) raise('REFUSED', `start_refused:${String(refusedStart.detail.reason)}`);
  const start = first('START_CONFIRMED');
  const exit = first('EXIT_OBSERVED');
  const reap = first('REAP_CONFIRMED');
  const close = first('CLOSE_OBSERVED');
  const configured = first('PROCESS_GROUP_CONFIGURED');
  const cwd = first('CHILD_CWD_CONFIGURED');
  const gone = first('GROUP_PROBE_RESULT', (e) => e.detail.result === 'GONE' && e.detail.afterExit === true);
  const live = first('GROUP_PROBE_RESULT', (e) => e.detail.afterExit === false);
  const release = first('HANDLE_RELEASED');
  if (start === undefined) raise('RECOVERY_REQUIRED', 'start_not_confirmed');
  if (exit === undefined) raise('RECOVERY_REQUIRED', 'exit_not_observed');
  if (start !== undefined && exit !== undefined && (exit.order < start.order || start.detail.exitAlreadySeen === true)) raise('RECOVERY_REQUIRED', 'exit_before_start');
  if (reap === undefined || (exit !== undefined && reap.order < exit.order)) raise('RECOVERY_REQUIRED', 'reap_not_confirmed');
  if (close === undefined) raise('NOT_PROVEN', 'close_not_observed');
  else if (exit === undefined || close.order < exit.order || close.detail.afterExit !== true) raise('NOT_PROVEN', 'close_before_exit');
  if (gone === undefined || (exit !== undefined && gone.order < exit.order)) raise('RECOVERY_REQUIRED', 'group_not_gone');
  if (release === undefined || exit === undefined || release.order < exit.order) raise('RECOVERY_REQUIRED', 'release_not_confirmed');
  if (ev.some((e) => e.type === 'SIGNAL_REFUSED')) raise('RECOVERY_REQUIRED', 'unexpected_signal_request');
  if (ev.some((e) => e.type === 'ERROR_AFTER_START' || e.type === 'START_FAILED' || e.type === 'OBSERVER_RETAINED')) raise('RECOVERY_REQUIRED', 'lifecycle_anomaly');
  // A non-GONE answer after the exit (members, or a reused id) before the GONE: ambiguous, never success.
  if (ev.some((e) => e.type === 'GROUP_PROBE_RESULT' && e.detail.afterExit === true && e.detail.result !== 'GONE' && e.detail.errno !== 'NOT_ATTEMPTED')) raise('NOT_PROVEN', 'group_probe_not_gone_after_exit');
  if (configured === undefined || configured.detail.detached !== true) raise('RECOVERY_REQUIRED', 'group_not_configured');
  if (cwd === undefined || typeof cwd.detail.cwd !== 'string' || cwd.detail.cwd === '') raise('RECOVERY_REQUIRED', 'cwd_not_configured');
  const contract = ev[0];
  if (ev.filter((e) => e.type === 'CWD_CONTRACT_BOUND').length !== 1 || contract?.type !== 'CWD_CONTRACT_BOUND' || contract.order !== 1) raise('RECOVERY_REQUIRED', 'cwd_contract_not_bound');
  else if (cwd !== undefined && cwd.detail.cwd !== contract.detail.cwd) raise('RECOVERY_REQUIRED', 'cwd_contract_mismatch');
  // A live probe that did not answer PRESENT is not a failure (short-lived child), but a GONE while unreaped is odd.
  if (live !== undefined && live.detail.result === 'GONE') reasons.push('group_probe_gone_before_exit_observed');
  // 6: correspondence between binding events and journal entries, in the same relative order.
  const keyOf = (e: BindingEvent) => (e.type === 'GROUP_PROBE_RESULT' ? `GROUP_PROBE_RESULT:${String(e.detail.result)}` : e.type);
  const pairs: { b: BindingEvent | undefined; j: (typeof jl)[number] | undefined; type: string }[] = CORRESPONDENCE.map(([bk, jk]) => ({ b: ev.find((e) => keyOf(e) === bk && (bk !== 'GROUP_PROBE_RESULT:GONE' || e.detail.afterExit === true)), j: jl.find((l) => l.event === jk), type: jk }));
  if (pairs.some((p) => p.b === undefined || p.j === undefined)) raise('RECOVERY_REQUIRED', 'journal_event_correspondence_missing');
  for (let i = 1; i < pairs.length; i += 1) {
    const a = pairs[i - 1];
    const b = pairs[i];
    if (a?.b !== undefined && b?.b !== undefined && a.j !== undefined && b.j !== undefined && (a.b.order > b.b.order || a.j.seq > b.j.seq)) raise('RECOVERY_REQUIRED', 'journal_event_order_mismatch');
  }
  const intent = jl.find((l) => l.event === 'START_INTENT');
  const resolved = jl.find((l) => l.event === 'RESOLVED');
  if (intent === undefined || resolved === undefined) raise('RECOVERY_REQUIRED', 'journal_intent_or_resolution_missing');
  // The chain (binding events, then the journal replay confirmation).
  const events: LifecycleChainEvent[] = ev.map((e, i) => {
    const pair = pairs.find((p) => p.b === e);
    const journalSeq = pair?.j?.seq ?? (e.type === 'START_REQUESTED' ? intent?.seq : undefined);
    return Object.freeze({ run: input.run, recordId, seq: i + 1, type: e.type, source: 'BINDING' as const, bindingOrder: e.order, ...(journalSeq !== undefined ? { journalSeq } : {}), detail: e.detail });
  });
  if (replay.ok && resolved !== undefined) events.push(Object.freeze({ run: input.run, recordId, seq: events.length + 1, type: 'JOURNAL_REPLAY_CONFIRMED', source: 'JOURNAL_REPLAY' as const, journalSeq: resolved.seq, detail: Object.freeze({ records: replay.records.length, unresolved: replay.unresolved.length }) }));
  else raise('RECOVERY_REQUIRED', 'journal_replay_not_confirmed');
  const claims = Object.freeze({
    groupConfigured: configured?.detail.detached === true,
    groupObservedLive: live !== undefined && live.detail.result === 'PRESENT_OR_REUSED' && exit !== undefined && live.order < exit.order ? ('OBSERVED' as const) : ('NOT_PROVEN' as const),
    groupGoneAfterExit: gone !== undefined,
    cwd: typeof cwd?.detail.cwd === 'string' ? cwd.detail.cwd : null,
    intentSource: bound?.detail.source === 'JOURNAL_CAPABILITY' ? ('JOURNAL_CAPABILITY' as const) : bound?.detail.source === 'CALLER_FUNCTION' ? ('CALLER_FUNCTION' as const) : ('NONE' as const),
  });
  return Object.freeze({ status, reasons: Object.freeze([...new Set(reasons)]), provenance: t.provenance, events: Object.freeze(events), claims });
}

// B2 HS-01 execution entry (pre-start check): the provenance of a binding-issued trace and how many events it already
// holds. undefined for anything the binding did not issue. Read-only (a copy through bindingTraceOf).
export function hs01TraceStateOf(trace: unknown): { readonly provenance: BindingProvenance; readonly events: number } | undefined {
  const t = bindingTraceOf(trace);
  return t === undefined ? undefined : Object.freeze({ provenance: t.provenance, events: t.events.length });
}

// The number of start requests a binding-issued trace recorded (0 for anything else).
export function hs01StartRequestsOf(trace: unknown): number {
  return bindingTraceOf(trace)?.events.filter((e) => e.type === 'START_REQUESTED').length ?? 0;
}

// B2 HS-01 CWD preflight (before the start): the pairing of a primitive with a binding-issued trace and a copy of the
// trace's events. undefined when the trace was not issued by the binding.
export function hs01PreflightOf(primitive: unknown, trace: unknown): { readonly provenance: BindingProvenance; readonly paired: boolean; readonly events: readonly BindingEvent[] } | undefined {
  const t = bindingTraceOf(trace);
  return t === undefined ? undefined : Object.freeze({ provenance: t.provenance, paired: bindingTracePairsWith(trace, primitive), events: t.events });
}
