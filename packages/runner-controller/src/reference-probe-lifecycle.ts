// HD-0036-B2-P1 (WP_D_PRODUCTION_BINDING_B2_P1_CODE_ONLY): the Lifecycle decision core of the external Watchdog of one
// Reference Probe run (Architecture C, Human Gate centred: the Watchdog only observes and decides the Human Gate). Pure:
// the event texts are passed in; nothing is read, written, created, synced, timed or signalled here. No writer exists
// (LIFECYCLE_WRITER_BOUND false); a future writer is the write-once Evidence Store (HD-0036-B2-P2, not authorized).
//
// Storage contract (a design contract only; no directory is created here): one event per file, write once, under
//   <evidence root>/lifecycle/<runId>/<seq as 10 digits>.json      (LIFECYCLE_STORE_PATH_CONTRACT)
// Each file holds exactly one canonical JSON object and a final "\n". A file without the final newline, or whose text
// is not that canonical form, is a torn or partial record.
//
// Event phantom-repro/reference-probe-lifecycle/v1 (closed schema):
//   {v, seq, runId, nonceDigest, watchdogSession, runnerSession, bootSessionId, event, reasons, heartbeatSeq,
//    watchdogMonoMs, prev, digest}
//   event           WATCH_STARTED      the Watchdog started watching this run (seq 0 only; before the run is registered)
//                   HEARTBEAT_ADVANCED the Watchdog saw the Runner's heartbeat sequence advance (heartbeatSeq) at its
//                                      own monotonic time watchdogMonoMs; binds the Runner's heartbeat session
//                   HUMAN_GATE_OPENED  terminal: reasons recorded; nothing may follow. The only event a later Watchdog
//                                      session may append (a restart that records the gate), and the only event that may
//                                      open a record (an open run found without a lifecycle record)
//                   WATCH_STOPPED      terminal: a stop of the watch was recorded; nothing may follow. It does not say that
//                                      an authorized operator stopped it (no operator stop authorization exists in this
//                                      scope; HD-0036-B2-P1-A1: the Watchdog step issues none) and it is not the end of
//                                      the run (END_OBSERVED_PENDING_HUMAN; the end is the Human Final Review's)
//   runnerSession   UNBOUND until the first HEARTBEAT_ADVANCED, then that heartbeat session on every later event
//   heartbeatSeq    the heartbeat seq of a HEARTBEAT_ADVANCED, -1 otherwise (canonical JSON has no null)
//   watchdogMonoMs  the Watchdog's own monotonic time; never compared with the Runner's monotonic values
//   prev / digest   GENESIS or the previous digest; sha256 over the canonical JSON of the event without digest
// There is no Runner end event: heartbeat v1 (reference-probe-heartbeat.ts) has no end declaration, so nothing here can
// observe or verify the Runner's end (RUNNER_END_DECLARATION_AVAILABLE false). No signal, reap, process group or VM event
// exists in v1: such an event is unknown, and an unknown event is a Human Gate.
//
// Replay (replayLifecycle) derives the phase; a caller's phase is never read:
//   NOT_STARTED                 no event
//   MONITORING                  WATCH_STARTED, then HEARTBEAT_ADVANCED only
//   HUMAN_GATE                  the last event is HUMAN_GATE_OPENED, or the record cannot be replayed (a missing, torn,
//                               duplicated or reordered file, a broken chain, an unknown event, a mismatch of the run,
//                               the nonce, the sessions or the boot session, an event after a terminal event)
//   END_OBSERVED_PENDING_HUMAN  the last event is WATCH_STOPPED (a stop was recorded; neither an authorized stop nor the
//                               run's end is proven)
// HD-0036-B2-P1-A1 (capacity): a record holds at most MAX_LIFECYCLE_EVENTS events; LIFECYCLE_RESERVED_EVENTS of them are
// kept for WATCH_STARTED and one terminal event, so a record has at most MAX_LIFECYCLE_HEARTBEAT_EVENTS HEARTBEAT_ADVANCED
// events and its Human Gate can always be appended. A record with more is the Human Gate (not recordable): nothing is
// removed, overwritten or retried.
// There is no DONE. A replay that succeeds proves the consistency of the texts only: a process with the same user's
// rights can write a consistent record from GENESIS (authenticity NOT_PROVEN, consistentRewrite NOT_PROVEN), and a digest
// kept out of band is a human record, never a proof (outOfBandDigest NOT_PROVEN). Whatever a record says, it never
// grants a signal, a VM operation, a cleanup, a recovery or an end (signalAuthority NONE, the phases above only).
import { createHash } from 'node:crypto';
import { canonicalJson, isPlainDataRecord } from './canonical-digest.ts';

export const LIFECYCLE_EVENT_VERSION = 'phantom-repro/reference-probe-lifecycle/v1' as const;
export const LIFECYCLE_EVENTS = Object.freeze(['WATCH_STARTED', 'HEARTBEAT_ADVANCED', 'HUMAN_GATE_OPENED', 'WATCH_STOPPED'] as const);
export type LifecycleEventKind = (typeof LIFECYCLE_EVENTS)[number];
export const LIFECYCLE_PHASES = Object.freeze(['NOT_STARTED', 'MONITORING', 'HUMAN_GATE', 'END_OBSERVED_PENDING_HUMAN'] as const);
export type LifecyclePhase = (typeof LIFECYCLE_PHASES)[number];
export const LIFECYCLE_WRITER_BOUND = false as const;
// Heartbeat v1 has no end declaration (checked in reference-probe-heartbeat.ts: {v, runId, session, seq, monotonicMs,
// prev, digest} only). No Runner end can be observed or verified from it.
export const RUNNER_END_DECLARATION_AVAILABLE = false as const;
export const LIFECYCLE_STORE_PATH_CONTRACT = '<evidenceRoot>/lifecycle/<runId>/<seq:10 digits>.json' as const;
export const MAX_LIFECYCLE_EVENTS = 100_000;
// HD-0036-B2-P1-A1: WATCH_STARTED and one terminal event (HUMAN_GATE_OPENED or WATCH_STOPPED) always have room.
export const LIFECYCLE_RESERVED_EVENTS = 2;
export const MAX_LIFECYCLE_HEARTBEAT_EVENTS = MAX_LIFECYCLE_EVENTS - LIFECYCLE_RESERVED_EVENTS;
export const MAX_LIFECYCLE_EVENT_BYTES = 8 * 1024;
export const MAX_LIFECYCLE_REASONS = 32;
export const UNBOUND_RUNNER_SESSION = 'UNBOUND' as const;
export const NO_HEARTBEAT_SEQ = -1 as const;

export interface LifecycleEvent {
  readonly v: typeof LIFECYCLE_EVENT_VERSION;
  readonly seq: number;
  readonly runId: string;
  readonly nonceDigest: string;
  readonly watchdogSession: string;
  readonly runnerSession: string;
  readonly bootSessionId: string;
  readonly event: LifecycleEventKind;
  readonly reasons: readonly string[];
  readonly heartbeatSeq: number;
  readonly watchdogMonoMs: number;
  readonly prev: string;
  readonly digest: string;
}
export type LifecycleEventFields = Pick<LifecycleEvent, 'runId' | 'nonceDigest' | 'watchdogSession' | 'runnerSession' | 'bootSessionId' | 'event' | 'reasons' | 'heartbeatSeq' | 'watchdogMonoMs'>;
export interface LifecycleEventFile { readonly name: string; readonly text: string }

const GENESIS = 'GENESIS';
const KEYS = 'bootSessionId,digest,event,heartbeatSeq,nonceDigest,prev,reasons,runId,runnerSession,seq,v,watchdogMonoMs,watchdogSession';
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const SESSION = /^[0-9a-f]{32}$/;
const NONCE_DIGEST = /^sha256:[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const BOOT = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const REASON = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;
const FILE_NAME = /^[0-9]{10}\.json$/;
const nonNeg = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const digestOf = (body: Omit<LifecycleEvent, 'digest'>) => `sha256:${createHash('sha256').update(canonicalJson({ ...body }) as string, 'utf8').digest('hex')}`;
export const lifecycleEventFileName = (seq: number): string | undefined => (nonNeg(seq) && seq < MAX_LIFECYCLE_EVENTS ? `${String(seq).padStart(10, '0')}.json` : undefined);
const normalReasons = (r: readonly string[]) => [...new Set(r)].sort();

function fieldsValid(f: Partial<LifecycleEventFields>): boolean {
  if (typeof f.runId !== 'string' || !RUN_ID.test(f.runId) || typeof f.nonceDigest !== 'string' || !NONCE_DIGEST.test(f.nonceDigest)) return false;
  if (typeof f.watchdogSession !== 'string' || !SESSION.test(f.watchdogSession) || !(f.runnerSession === UNBOUND_RUNNER_SESSION || (typeof f.runnerSession === 'string' && SESSION.test(f.runnerSession)))) return false;
  if (typeof f.bootSessionId !== 'string' || !BOOT.test(f.bootSessionId) || !(LIFECYCLE_EVENTS as readonly unknown[]).includes(f.event) || !nonNeg(f.watchdogMonoMs)) return false;
  if (!Array.isArray(f.reasons) || f.reasons.length > MAX_LIFECYCLE_REASONS || f.reasons.some((r) => typeof r !== 'string' || !REASON.test(r))) return false;
  if (JSON.stringify(f.reasons) !== JSON.stringify(normalReasons(f.reasons))) return false;
  if (!(f.heartbeatSeq === NO_HEARTBEAT_SEQ || nonNeg(f.heartbeatSeq))) return false;
  // The per-event shape: a heartbeat seq only on HEARTBEAT_ADVANCED (with its session), reasons only on HUMAN_GATE_OPENED.
  if ((f.event === 'HEARTBEAT_ADVANCED') !== (f.heartbeatSeq !== NO_HEARTBEAT_SEQ)) return false;
  if (f.event === 'HEARTBEAT_ADVANCED' && f.runnerSession === UNBOUND_RUNNER_SESSION) return false;
  if ((f.event === 'HUMAN_GATE_OPENED') !== f.reasons.length > 0) return false;
  if (f.event === 'WATCH_STARTED' && f.runnerSession !== UNBOUND_RUNNER_SESSION) return false;
  return true;
}

// The next event (for the driver's returned data and the tests). undefined: a field is outside the schema.
export function nextLifecycleEvent(previous: LifecycleEvent | undefined, fields: LifecycleEventFields): { readonly file: LifecycleEventFile; readonly event: LifecycleEvent } | undefined {
  const f = { ...fields, reasons: Array.isArray(fields?.reasons) ? normalReasons(fields.reasons) : fields?.reasons };
  if (!fieldsValid(f)) return undefined;
  const seq = previous === undefined ? 0 : previous.seq + 1;
  const name = lifecycleEventFileName(seq);
  if (name === undefined) return undefined;
  const body = {
    v: LIFECYCLE_EVENT_VERSION, seq, runId: f.runId, nonceDigest: f.nonceDigest, watchdogSession: f.watchdogSession, runnerSession: f.runnerSession, bootSessionId: f.bootSessionId,
    event: f.event, reasons: Object.freeze([...f.reasons]), heartbeatSeq: f.heartbeatSeq, watchdogMonoMs: f.watchdogMonoMs, prev: previous === undefined ? GENESIS : previous.digest,
  };
  const event: LifecycleEvent = Object.freeze({ ...body, digest: digestOf(body) });
  return Object.freeze({ file: Object.freeze({ name, text: `${canonicalJson(event) as string}\n` }), event });
}

export interface LifecycleExpectation {
  readonly runId: unknown;
  readonly nonceDigest: unknown;
  // The Watchdog session that reads the record now (a record of another session is a restart; see decideLifecycleStart).
  readonly watchdogSession?: unknown;
  // The current boot session (the record's must be the same).
  readonly bootSessionId?: unknown;
}
export interface LifecycleReplay {
  readonly status: 'REPLAYED' | 'HUMAN_GATE';
  readonly phase: LifecyclePhase;
  readonly rules: readonly string[];
  readonly events: readonly LifecycleEvent[];
  // The last event (to chain the next one); undefined for an empty or an unreplayable record.
  readonly head: LifecycleEvent | undefined;
  // True when an event can still be appended (a replayed, non-terminal record).
  readonly appendable: boolean;
  readonly authenticity: 'NOT_PROVEN';
  readonly consistentRewrite: 'NOT_PROVEN';
  readonly outOfBandDigest: 'NOT_PROVEN';
  readonly signalAuthority: 'NONE';
}

function parseEventText(text: unknown): LifecycleEvent | 'TORN' | 'MALFORMED' {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_LIFECYCLE_EVENT_BYTES) return 'MALFORMED';
  if (!text.endsWith('\n') || text.indexOf('\n') !== text.length - 1) return 'TORN';
  const raw = text.slice(0, -1);
  let r: unknown;
  try { r = JSON.parse(raw); } catch { return 'TORN'; }
  if (!isPlainDataRecord(r) || canonicalJson(r) !== raw) return 'MALFORMED';
  if (Object.keys(r).sort().join(',') !== KEYS || r.v !== LIFECYCLE_EVENT_VERSION || !nonNeg(r.seq) || typeof r.prev !== 'string' || typeof r.digest !== 'string' || !DIGEST.test(r.digest)) return 'MALFORMED';
  if (!fieldsValid(r as Partial<LifecycleEventFields>)) return 'MALFORMED';
  return r as unknown as LifecycleEvent;
}
const unknownEvent = (text: unknown): boolean => {
  if (typeof text !== 'string') return false;
  try { const r = JSON.parse(text.trim()) as Record<string, unknown>; return typeof r === 'object' && r !== null && typeof r.event === 'string' && !(LIFECYCLE_EVENTS as readonly unknown[]).includes(r.event); } catch { return false; }
};

// The files of one run's lifecycle directory as the caller read them (names and texts; nothing is read here).
export function replayLifecycle(files: unknown, expected: LifecycleExpectation): LifecycleReplay {
  const out = (status: LifecycleReplay['status'], phase: LifecyclePhase, rules: readonly string[], events: readonly LifecycleEvent[]): LifecycleReplay => Object.freeze({
    status, phase, rules: Object.freeze([...new Set(rules)].sort()), events: Object.freeze([...events]), head: status === 'REPLAYED' ? events[events.length - 1] : undefined,
    appendable: status === 'REPLAYED' && (phase === 'NOT_STARTED' || phase === 'MONITORING'),
    authenticity: 'NOT_PROVEN' as const, consistentRewrite: 'NOT_PROVEN' as const, outOfBandDigest: 'NOT_PROVEN' as const, signalAuthority: 'NONE' as const,
  });
  const gate = (rules: readonly string[], events: readonly LifecycleEvent[] = []) => out('HUMAN_GATE', 'HUMAN_GATE', rules, events);
  try {
    const e = (typeof expected === 'object' && expected !== null ? expected : {}) as Partial<LifecycleExpectation>;
    if (typeof e.runId !== 'string' || !RUN_ID.test(e.runId) || typeof e.nonceDigest !== 'string' || !NONCE_DIGEST.test(e.nonceDigest)) return gate(['lifecycle_expectation_invalid']);
    if (e.watchdogSession !== undefined && (typeof e.watchdogSession !== 'string' || !SESSION.test(e.watchdogSession))) return gate(['lifecycle_expectation_invalid']);
    if (e.bootSessionId !== undefined && (typeof e.bootSessionId !== 'string' || !BOOT.test(e.bootSessionId))) return gate(['lifecycle_expectation_invalid']);
    if (!Array.isArray(files) || files.length > MAX_LIFECYCLE_EVENTS) return gate(['lifecycle_files_invalid']);
    const entries: { name: string; text: unknown }[] = [];
    for (const f of files as unknown[]) {
      if (!isPlainDataRecord(f) || Object.keys(f).sort().join(',') !== 'name,text' || typeof f.name !== 'string') return gate(['lifecycle_files_invalid']);
      entries.push({ name: f.name, text: f.text });
    }
    if (entries.length === 0) return out('REPLAYED', 'NOT_STARTED', [], []);
    if (entries.some((x) => !FILE_NAME.test(x.name))) return gate(['lifecycle_file_name_invalid']);
    const names = entries.map((x) => x.name);
    if (new Set(names).size !== names.length) return gate(['lifecycle_event_duplicated']);
    const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : 1));
    const events: LifecycleEvent[] = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const x = sorted[i]!;
      if (x.name !== lifecycleEventFileName(i)) return gate([i === 0 ? 'lifecycle_event_missing' : 'lifecycle_event_gap'], events);
      const p = parseEventText(x.text);
      if (p === 'TORN') return gate(['lifecycle_event_torn'], events);
      if (p === 'MALFORMED') return gate([unknownEvent(x.text) ? 'lifecycle_event_unknown' : 'lifecycle_event_malformed'], events);
      if (p.seq !== i) return gate(['lifecycle_event_order_invalid'], events);
      const prev = events[i - 1];
      if (p.prev !== (prev === undefined ? GENESIS : prev.digest)) return gate(['lifecycle_chain_broken'], events);
      const { digest, ...body } = p;
      if (digest !== digestOf(body)) return gate(['lifecycle_digest_mismatch'], events);
      events.push(Object.freeze({ ...p, reasons: Object.freeze([...p.reasons]) }));
    }
    // The bindings of every event: this run, this nonce, one boot session, the first event's Watchdog session.
    const first = events[0]!;
    const rules: string[] = [];
    if (events.some((x) => x.runId !== e.runId)) rules.push('lifecycle_binding_mismatch:run');
    if (events.some((x) => x.nonceDigest !== e.nonceDigest)) rules.push('lifecycle_binding_mismatch:nonce');
    if (events.some((x) => x.bootSessionId !== first.bootSessionId)) rules.push('lifecycle_binding_mismatch:boot_session');
    if (e.bootSessionId !== undefined && first.bootSessionId !== e.bootSessionId) rules.push('boot_session_changed');
    // Only a terminal HUMAN_GATE_OPENED may name another Watchdog session (a later observer that records the gate).
    events.forEach((x, i) => { if (x.watchdogSession !== first.watchdogSession && !(x.event === 'HUMAN_GATE_OPENED' && i === events.length - 1)) rules.push('lifecycle_binding_mismatch:watchdog_session'); });
    if (rules.length > 0) return gate(rules, events);
    // The order: WATCH_STARTED or HUMAN_GATE_OPENED first; WATCH_STARTED only first; nothing after a terminal event.
    let phase: LifecyclePhase = 'NOT_STARTED';
    let runnerSession: string = UNBOUND_RUNNER_SESSION;
    let lastSeq = -1;
    let lastMono = -1;
    for (let i = 0; i < events.length; i += 1) {
      const x = events[i]!;
      if (phase === 'HUMAN_GATE') return gate(['lifecycle_event_after_human_gate'], events);
      if (phase === 'END_OBSERVED_PENDING_HUMAN') return gate(['lifecycle_event_after_watch_stopped'], events);
      if (x.event === 'WATCH_STARTED' && i !== 0) return gate(['lifecycle_watch_started_not_first'], events);
      if (i === 0 && x.event !== 'WATCH_STARTED' && x.event !== 'HUMAN_GATE_OPENED') return gate(['lifecycle_first_event_invalid'], events);
      if (x.watchdogMonoMs < lastMono && x.watchdogSession === first.watchdogSession) return gate(['lifecycle_watchdog_clock_regressed'], events);
      // Once bound by a HEARTBEAT_ADVANCED, every later event names the same Runner heartbeat session.
      if (runnerSession !== UNBOUND_RUNNER_SESSION && x.runnerSession !== runnerSession) return gate(['lifecycle_binding_mismatch:runner_session'], events);
      if (x.event === 'HEARTBEAT_ADVANCED') {
        if ((x.heartbeatSeq as number) <= lastSeq) return gate(['lifecycle_heartbeat_seq_not_advancing'], events);
        lastSeq = x.heartbeatSeq as number;
        runnerSession = x.runnerSession;
      } else if (x.runnerSession !== UNBOUND_RUNNER_SESSION && runnerSession === UNBOUND_RUNNER_SESSION) return gate(['lifecycle_binding_mismatch:runner_session'], events);
      if (x.watchdogSession === first.watchdogSession) lastMono = x.watchdogMonoMs;
      phase = x.event === 'HUMAN_GATE_OPENED' ? 'HUMAN_GATE' : x.event === 'WATCH_STOPPED' ? 'END_OBSERVED_PENDING_HUMAN' : 'MONITORING';
    }
    // HD-0036-B2-P1-A1: more heartbeat events than the reserved capacity allows: the gate could not be appended any more.
    if (events.filter((x) => x.event === 'HEARTBEAT_ADVANCED').length > MAX_LIFECYCLE_HEARTBEAT_EVENTS) return gate(['lifecycle_record_capacity_exceeded'], events);
    // A record that ends in its Human Gate replays: the gate is its phase (terminal), never MONITORING again.
    return out('REPLAYED', phase, phase === 'HUMAN_GATE' ? ['human_gate_open'] : [], events);
  } catch {
    return gate(['lifecycle_replay_internal_error']);
  }
}

export interface LifecycleSummary {
  readonly firstWatchdogMonoMs: number | undefined;
  readonly lastWatchdogMonoMs: number | undefined;
  readonly lastHeartbeatSeq: number | undefined;
  readonly lastAdvanceMonoMs: number | undefined;
  readonly runnerSession: string | null;
  readonly heartbeatAdvancedEvents: number;
  readonly watchdogSession: string | undefined;
  readonly bootSessionId: string | undefined;
}
// What the Watchdog needs from a replayed record (the Watchdog's own times only).
export function summarizeLifecycle(replay: LifecycleReplay): LifecycleSummary {
  const ev = replay.status === 'REPLAYED' ? replay.events : [];
  const own = ev.filter((x) => x.watchdogSession === ev[0]?.watchdogSession);
  const adv = ev.filter((x) => x.event === 'HEARTBEAT_ADVANCED');
  const lastAdv = adv[adv.length - 1];
  return Object.freeze({
    firstWatchdogMonoMs: own[0]?.watchdogMonoMs, lastWatchdogMonoMs: own[own.length - 1]?.watchdogMonoMs, lastHeartbeatSeq: lastAdv?.heartbeatSeq,
    lastAdvanceMonoMs: lastAdv?.watchdogMonoMs, runnerSession: lastAdv?.runnerSession ?? null, heartbeatAdvancedEvents: adv.length, watchdogSession: ev[0]?.watchdogSession,
    bootSessionId: ev[0]?.bootSessionId,
  });
}

export type RunRegistrationFact = 'NOT_REGISTERED' | 'REGISTERED_OPEN' | 'CLOSED' | 'UNKNOWN';
export interface LifecycleStartInput {
  readonly files: unknown;
  readonly runId: unknown;
  readonly nonceDigest: unknown;
  // This Watchdog process's session and the current boot session (observations of this process; TEST: fixed values).
  readonly watchdogSession: unknown;
  readonly bootSessionId: unknown;
  // What the registry says of the run (a reading; it can only move the decision towards the Human Gate).
  readonly runRegistration: unknown;
  readonly watchdogMonoMs: unknown;
}
export interface LifecycleStartDecision {
  readonly decision: 'START_MONITORING' | 'HUMAN_GATE';
  readonly phase: LifecyclePhase;
  readonly reasons: readonly string[];
  // The event a writer would append (data only; no writer is called). undefined: nothing can be appended.
  readonly appendEvent: LifecycleEventFile | undefined;
  readonly gatePersistence: 'APPEND_EVENT_RETURNED' | 'ALREADY_RECORDED' | 'NOT_RECORDABLE' | 'NOT_APPLICABLE';
  readonly signalAuthority: 'NONE';
  readonly runEnd: 'NOT_PROVEN';
}

// The start of a Watchdog process (first start or restart). The only way to MONITORING is a first start on an empty
// record of a run that is not registered yet; every restart, and every record that cannot be replayed, is the Human Gate.
export function decideLifecycleStart(input: LifecycleStartInput): LifecycleStartDecision {
  const i = (typeof input === 'object' && input !== null ? input : {}) as Partial<LifecycleStartInput>;
  const res = (decision: LifecycleStartDecision['decision'], phase: LifecyclePhase, reasons: readonly string[], appendEvent: LifecycleEventFile | undefined,
    gatePersistence: LifecycleStartDecision['gatePersistence']): LifecycleStartDecision => Object.freeze({
    decision, phase, reasons: Object.freeze([...new Set(reasons)].sort()), appendEvent, gatePersistence, signalAuthority: 'NONE' as const, runEnd: 'NOT_PROVEN' as const,
  });
  const valid = typeof i.watchdogSession === 'string' && SESSION.test(i.watchdogSession) && typeof i.bootSessionId === 'string' && BOOT.test(i.bootSessionId) && nonNeg(i.watchdogMonoMs) &&
    typeof i.runId === 'string' && RUN_ID.test(i.runId) && typeof i.nonceDigest === 'string' && NONCE_DIGEST.test(i.nonceDigest);
  if (!valid) return res('HUMAN_GATE', 'HUMAN_GATE', ['lifecycle_start_input_invalid'], undefined, 'NOT_RECORDABLE');
  const replay = replayLifecycle(i.files, { runId: i.runId, nonceDigest: i.nonceDigest });
  const fields = (previous: LifecycleEvent | undefined, event: LifecycleEventKind, reasons: readonly string[]) => nextLifecycleEvent(previous, {
    runId: i.runId as string, nonceDigest: i.nonceDigest as string, watchdogSession: i.watchdogSession as string, runnerSession: previous?.runnerSession ?? UNBOUND_RUNNER_SESSION,
    bootSessionId: i.bootSessionId as string, event, reasons, heartbeatSeq: NO_HEARTBEAT_SEQ, watchdogMonoMs: i.watchdogMonoMs as number,
  });
  // A gate on a replayed, appendable record is appended to it; otherwise it is only returned.
  const gate = (reasons: readonly string[]) => {
    if (replay.status === 'REPLAYED' && replay.appendable) {
      const head = replay.head;
      // An appended gate keeps the record's boot session (a gate of another boot is the reason, not a rebinding).
      const n = nextLifecycleEvent(head, { runId: i.runId as string, nonceDigest: i.nonceDigest as string, watchdogSession: i.watchdogSession as string,
        runnerSession: head?.runnerSession ?? UNBOUND_RUNNER_SESSION, bootSessionId: head?.bootSessionId ?? (i.bootSessionId as string),
        event: 'HUMAN_GATE_OPENED', reasons, heartbeatSeq: NO_HEARTBEAT_SEQ, watchdogMonoMs: i.watchdogMonoMs as number });
      return res('HUMAN_GATE', 'HUMAN_GATE', reasons, n?.file, n === undefined ? 'NOT_RECORDABLE' : 'APPEND_EVENT_RETURNED');
    }
    return res('HUMAN_GATE', 'HUMAN_GATE', reasons, undefined, replay.phase === 'HUMAN_GATE' && replay.status === 'REPLAYED' ? 'ALREADY_RECORDED' : 'NOT_RECORDABLE');
  };
  if (replay.status !== 'REPLAYED') return gate(replay.rules);
  const head = replay.head;
  if (head !== undefined && head.bootSessionId !== i.bootSessionId) return gate(['boot_session_changed']);
  switch (replay.phase) {
    case 'HUMAN_GATE': return gate(['human_gate_open']);
    case 'END_OBSERVED_PENDING_HUMAN': return gate(['watch_restart_after_stop']);
    // A record this process did not write, or one it wrote before a restart: the earlier watch did not end cleanly.
    case 'MONITORING': return gate([head?.watchdogSession === i.watchdogSession ? 'watchdog_restarted_same_session' : 'previous_watch_not_stopped']);
    case 'NOT_STARTED': {
      const reg = i.runRegistration;
      if (reg === 'REGISTERED_OPEN') return gate(['open_run_without_lifecycle']);
      if (reg === 'CLOSED') return gate(['closed_run_without_lifecycle']);
      if (reg !== 'NOT_REGISTERED') return gate(['run_registration_unknown']);
      const n = fields(undefined, 'WATCH_STARTED', []);
      if (n === undefined) return res('HUMAN_GATE', 'HUMAN_GATE', ['lifecycle_start_event_invalid'], undefined, 'NOT_RECORDABLE');
      return res('START_MONITORING', 'MONITORING', [], n.file, 'NOT_APPLICABLE');
    }
    default: return gate(['lifecycle_phase_unknown']);
  }
}

// --- HD-0036-B2-P2 (WP_D_PRODUCTION_BINDING_B2_P2_CODE_ONLY, P2A): Lifecycle start V2 and the event file check ---------
// HD-0036-B2-P2-D0 L-1: an absent directory and an empty one were both an empty file list (NOT_STARTED), so a WATCH_STARTED
// that failed before its entry existed let the next start monitor again. The start V2 takes the state of the run's
// lifecycle directory as its own fact (the caller's reading; it can only move the decision towards the Human Gate):
//   ABSENT               no directory: TEST only, the v1 rules decide (a first start on an unregistered run monitors and
//                        must create the directory exclusively); PRODUCTION: an absent directory does not prove that no
//                        earlier start was attempted (PREVIOUS_START_ATTEMPT_PROOF_AVAILABLE false): Human Gate
//   PRESENT_EMPTY        a directory without an event: an earlier start that did not record WATCH_STARTED; Human Gate,
//                        recorded as the record's first event (seq 0 HUMAN_GATE_OPENED; the only other event that may open
//                        a record)
//   PRESENT_WITH_RECORD  the v1 rules over the files (every restart is the Human Gate)
//   UNKNOWN / other      Human Gate, nothing recordable
// A directory fact that contradicts the files (events without a directory, no event in a directory with a record) is the
// Human Gate. No V2 decision starts production monitoring (productionMonitoring REFUSED): the production writer is not
// bound and a fake port's receipt is not real-OS persistence.
export const LIFECYCLE_DIRECTORY_FACTS = Object.freeze(['ABSENT', 'PRESENT_EMPTY', 'PRESENT_WITH_RECORD', 'UNKNOWN'] as const);
export type LifecycleDirectoryFact = (typeof LIFECYCLE_DIRECTORY_FACTS)[number];
export const PREVIOUS_START_ATTEMPT_PROOF_AVAILABLE = false as const;
export interface LifecycleStartInputV2 extends LifecycleStartInput {
  readonly origin: unknown;
  readonly directory: unknown;
  // HD-0036-B2-P2-A1 (P1-2): the evidence root the caller states. A start binds its expected lifecycle root
  // <evidenceRoot>/lifecycle/<runId> (LIFECYCLE_STORE_PATH_CONTRACT); absent or invalid, the start carries none and the run
  // is never registered (decideRunRegistration). A caller-stated root is not an independent binding (TEST only).
  readonly evidenceRoot?: unknown;
}
export interface LifecycleStartDecisionV2 extends LifecycleStartDecision {
  readonly origin: 'TEST' | 'PRODUCTION' | 'INVALID';
  readonly directory: LifecycleDirectoryFact;
  // How the first start was judged: only TEST assumes that an absent directory means no earlier attempt.
  readonly startAttemptProof: 'TEST_ASSUMPTION' | 'NOT_PROVEN' | 'NOT_APPLICABLE';
  readonly createDirectory: 'EXCLUSIVE_REQUIRED' | 'NONE';
  readonly productionMonitoring: 'REFUSED';
  // HD-0036-B2-P2-A1 (P1-2): where WATCH_STARTED must be stored (a start only) and what that binding is worth.
  readonly lifecycleRoot: string | undefined;
  readonly lifecycleRootBinding: 'CALLER_STATED_TEST_ONLY' | 'NONE';
}
// No independent binding of the expected lifecycle root can be issued in this scope (the evidence root is the caller's
// statement; no production facts issuer exists).
export const INDEPENDENT_LIFECYCLE_ROOT_BINDING_AVAILABLE = false as const;
const normalAbsolute = (p: unknown): p is string => typeof p === 'string' && p.length > 1 && p.startsWith('/') && !p.endsWith('/') && !p.includes('//') &&
  !p.split('/').some((x) => x === '.' || x === '..') && !/[\0\n\r]/.test(p);
export function expectedLifecycleRoot(evidenceRoot: unknown, runId: unknown): string | undefined {
  return normalAbsolute(evidenceRoot) && typeof runId === 'string' && RUN_ID.test(runId) ? `${evidenceRoot}/lifecycle/${runId}` : undefined;
}
const ISSUED_START_V2 = new WeakSet<object>();
export function isIssuedLifecycleStartDecisionV2(v: unknown): v is LifecycleStartDecisionV2 {
  return typeof v === 'object' && v !== null && ISSUED_START_V2.has(v);
}

export function decideLifecycleStartV2(input: LifecycleStartInputV2): LifecycleStartDecisionV2 {
  const i = (typeof input === 'object' && input !== null ? input : {}) as Partial<LifecycleStartInputV2>;
  const origin = i.origin === 'TEST' || i.origin === 'PRODUCTION' ? i.origin : 'INVALID';
  const directory: LifecycleDirectoryFact = (LIFECYCLE_DIRECTORY_FACTS as readonly unknown[]).includes(i.directory) ? i.directory as LifecycleDirectoryFact : 'UNKNOWN';
  const issue = (d: LifecycleStartDecision, startAttemptProof: LifecycleStartDecisionV2['startAttemptProof'], createDirectory: LifecycleStartDecisionV2['createDirectory']): LifecycleStartDecisionV2 => {
    const lifecycleRoot = d.decision === 'START_MONITORING' ? expectedLifecycleRoot(i.evidenceRoot, i.runId) : undefined;
    const v = Object.freeze({ ...d, origin, directory, startAttemptProof, createDirectory, productionMonitoring: 'REFUSED' as const, lifecycleRoot,
      lifecycleRootBinding: lifecycleRoot === undefined ? 'NONE' as const : 'CALLER_STATED_TEST_ONLY' as const });
    ISSUED_START_V2.add(v);
    return v;
  };
  const gate = (reasons: readonly string[], appendEvent: LifecycleEventFile | undefined = undefined): LifecycleStartDecisionV2 => issue(Object.freeze({
    decision: 'HUMAN_GATE' as const, phase: 'HUMAN_GATE' as const, reasons: Object.freeze([...new Set(reasons)].sort()), appendEvent,
    gatePersistence: appendEvent === undefined ? 'NOT_RECORDABLE' as const : 'APPEND_EVENT_RETURNED' as const, signalAuthority: 'NONE' as const, runEnd: 'NOT_PROVEN' as const,
  }), 'NOT_APPLICABLE', 'NONE');
  if (origin === 'INVALID') return gate(['lifecycle_start_origin_invalid']);
  if (directory === 'UNKNOWN') return gate(['lifecycle_directory_state_unknown']);
  const files = i.files;
  const hasFiles = Array.isArray(files) && files.length > 0;
  if (!Array.isArray(files) || (directory === 'PRESENT_WITH_RECORD') !== hasFiles) return gate(['lifecycle_directory_fact_inconsistent']);
  // The v1 decision checks every field; it is asked before anything is built from the fields.
  const v1 = decideLifecycleStart(i as LifecycleStartInput);
  if (v1.reasons.includes('lifecycle_start_input_invalid')) return gate(['lifecycle_start_input_invalid']);
  if (directory === 'PRESENT_EMPTY') {
    const n = nextLifecycleEvent(undefined, {
      runId: i.runId as string, nonceDigest: i.nonceDigest as string, watchdogSession: i.watchdogSession as string, runnerSession: UNBOUND_RUNNER_SESSION,
      bootSessionId: i.bootSessionId as string, event: 'HUMAN_GATE_OPENED', reasons: ['lifecycle_directory_empty_previous_attempt'], heartbeatSeq: NO_HEARTBEAT_SEQ, watchdogMonoMs: i.watchdogMonoMs as number,
    });
    return gate(['lifecycle_directory_empty_previous_attempt'], n?.file);
  }
  if (directory === 'PRESENT_WITH_RECORD') {
    // Every record is a restart: never a start (defence in depth: v1 starts only on an empty record).
    if (v1.decision !== 'HUMAN_GATE') return gate(['lifecycle_record_present_not_a_start']);
    return issue(v1, 'NOT_APPLICABLE', 'NONE');
  }
  // ABSENT.
  if (origin === 'PRODUCTION') return gate(['previous_start_attempt_not_proven', 'production_lifecycle_writer_not_bound']);
  if (v1.decision === 'START_MONITORING') return issue(v1, 'TEST_ASSUMPTION', 'EXCLUSIVE_REQUIRED');
  // A gate of v1 on an absent directory (an open or a closed run without a record): nothing to append to.
  return gate(v1.reasons);
}

// The check of one event file before it is written (a writer writes only a file of this form, never re-serialised): the
// name is the 10-digit seq, the text one canonical v1 event with its final newline, its seq the name's.
export function checkLifecycleEventFile(file: unknown): { readonly ok: true; readonly event: LifecycleEvent } | { readonly ok: false; readonly rule: string } {
  if (!isPlainDataRecord(file) || Object.keys(file).sort().join(',') !== 'name,text' || typeof file.name !== 'string' || !FILE_NAME.test(file.name))
    return Object.freeze({ ok: false as const, rule: 'lifecycle_event_file_invalid' });
  const p = parseEventText(file.text);
  if (p === 'TORN' || p === 'MALFORMED') return Object.freeze({ ok: false as const, rule: p === 'TORN' ? 'lifecycle_event_torn' : 'lifecycle_event_malformed' });
  const { digest, ...body } = p;
  if (lifecycleEventFileName(p.seq) !== file.name) return Object.freeze({ ok: false as const, rule: 'lifecycle_event_name_not_seq' });
  if (digest !== digestOf(body)) return Object.freeze({ ok: false as const, rule: 'lifecycle_digest_mismatch' });
  return Object.freeze({ ok: true as const, event: p });
}
