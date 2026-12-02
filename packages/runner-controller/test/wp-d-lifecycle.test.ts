// HD-0036-B2-P1: the Lifecycle decision core (reference-probe-lifecycle.ts). Every record is a synthetic in-memory list
// of {name, text}; nothing is read, written, created or synced. The phase is derived from the replay only; a record
// that cannot be replayed, a restart and an open run without a record are the Human Gate; there is no DONE.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical-digest.ts';
import { HEARTBEAT_FORMAT, nextHeartbeatLine } from '../src/reference-probe-heartbeat.ts';
import {
  LIFECYCLE_EVENTS,
  LIFECYCLE_PHASES,
  LIFECYCLE_RESERVED_EVENTS,
  MAX_LIFECYCLE_EVENTS,
  MAX_LIFECYCLE_HEARTBEAT_EVENTS,
  LIFECYCLE_STORE_PATH_CONTRACT,
  LIFECYCLE_WRITER_BOUND,
  RUNNER_END_DECLARATION_AVAILABLE,
  decideLifecycleStart,
  lifecycleEventFileName,
  nextLifecycleEvent,
  replayLifecycle,
  summarizeLifecycle,
  type LifecycleEvent,
  type LifecycleEventFields,
  type LifecycleEventFile,
} from '../src/reference-probe-lifecycle.ts';

const RUN = 'rp-ctl-plain-0001';
const NONCE = `sha256:${createHash('sha256').update('synthetic-nonce-0001', 'utf8').digest('hex')}`;
const WD = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const WD2 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const RS = '0123456789abcdef0123456789abcdef';
const BOOT = '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B';
const BOOT2 = '00000000-1111-2222-3333-444444444444';
const EXPECT = { runId: RUN, nonceDigest: NONCE };

type Step = Partial<LifecycleEventFields> & { readonly event: LifecycleEventFields['event'] };
// A record of events built as a future writer would (chained); nothing is written.
function record(steps: readonly Step[]): { files: LifecycleEventFile[]; events: LifecycleEvent[] } {
  const files: LifecycleEventFile[] = [];
  const events: LifecycleEvent[] = [];
  let prev: LifecycleEvent | undefined;
  let mono = 1_000;
  for (const s of steps) {
    mono += 1_000;
    const n = nextLifecycleEvent(prev, {
      runId: RUN, nonceDigest: NONCE, watchdogSession: WD, runnerSession: s.event === 'WATCH_STARTED' ? 'UNBOUND' : (prev?.runnerSession ?? 'UNBOUND'), bootSessionId: BOOT, reasons: [], heartbeatSeq: -1,
      watchdogMonoMs: mono, ...s,
    } as LifecycleEventFields);
    assert.ok(n !== undefined, JSON.stringify(s));
    files.push(n.file); events.push(n.event); prev = n.event;
  }
  return { files, events };
}
const started = () => record([{ event: 'WATCH_STARTED' }]);
const monitoring = () => record([{ event: 'WATCH_STARTED' }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: RS }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 3, runnerSession: RS }]);
// A text rewritten with a recomputed digest (a consistent edit of one event, the chain after it not recomputed).
function rewrite(file: LifecycleEventFile, change: (e: Record<string, unknown>) => void, redigest = true): LifecycleEventFile {
  const e = JSON.parse(file.text) as Record<string, unknown>;
  change(e);
  if (redigest) { const { digest: _d, ...body } = e; e.digest = `sha256:${createHash('sha256').update(canonicalJson(body)!, 'utf8').digest('hex')}`; }
  return { name: file.name, text: `${canonicalJson(e)}\n` };
}
const shapeOf = (r: ReturnType<typeof replayLifecycle>) => [r.status, r.phase, r.signalAuthority, r.authenticity, r.consistentRewrite, r.outOfBandDigest];

test('B2-P1 lifecycle: the closed event set, the four phases, no DONE, no writer, no Runner end declaration in heartbeat v1, the store path is a contract only', () => {
  assert.deepEqual([...LIFECYCLE_EVENTS], ['WATCH_STARTED', 'HEARTBEAT_ADVANCED', 'HUMAN_GATE_OPENED', 'WATCH_STOPPED']);
  assert.deepEqual([...LIFECYCLE_PHASES], ['NOT_STARTED', 'MONITORING', 'HUMAN_GATE', 'END_OBSERVED_PENDING_HUMAN']);
  assert.ok(!(LIFECYCLE_PHASES as readonly string[]).includes('DONE') && !(LIFECYCLE_EVENTS as readonly string[]).some((e) => /SIGNAL|KILL|REAP|GROUP|VM|DONE|RUNNER_END/.test(e)));
  assert.deepEqual([LIFECYCLE_WRITER_BOUND, RUNNER_END_DECLARATION_AVAILABLE], [false, false]);
  // Heartbeat v1 carries no end declaration (its line has exactly these fields).
  const hb = nextHeartbeatLine(undefined, { runId: RUN, session: RS, monotonicMs: 0 })!;
  assert.deepEqual(Object.keys(hb.record).sort(), ['digest', 'monotonicMs', 'prev', 'runId', 'seq', 'session', 'v']);
  assert.equal(hb.record.v, HEARTBEAT_FORMAT);
  assert.equal(LIFECYCLE_STORE_PATH_CONTRACT, '<evidenceRoot>/lifecycle/<runId>/<seq:10 digits>.json');
  assert.deepEqual([lifecycleEventFileName(0), lifecycleEventFileName(42), lifecycleEventFileName(-1), lifecycleEventFileName(1.5)], ['0000000000.json', '0000000042.json', undefined, undefined]);
  // A field outside the schema builds nothing (unknown event, reasons on a non-gate, seq on a non-heartbeat, ...).
  const base: LifecycleEventFields = { runId: RUN, nonceDigest: NONCE, watchdogSession: WD, runnerSession: 'UNBOUND', bootSessionId: BOOT, event: 'WATCH_STARTED', reasons: [], heartbeatSeq: -1, watchdogMonoMs: 0 };
  for (const bad of [{ event: 'DONE' }, { event: 'GROUP_CHECKED' }, { event: 'RUNNER_END_OBSERVED' }, { reasons: ['x'] }, { heartbeatSeq: 0 }, { runnerSession: RS }, { runnerSession: null }, { heartbeatSeq: null }, { event: 'HUMAN_GATE_OPENED' },
    { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0 }, { bootSessionId: BOOT.toLowerCase() }, { runId: 'RP' }, { watchdogMonoMs: -1 }, { reasons: ['Bad Reason'] }])
    assert.equal(nextLifecycleEvent(undefined, { ...base, ...bad } as LifecycleEventFields), undefined, JSON.stringify(bad));
});

test('B2-P1 lifecycle: the phase is derived from the replay (NOT_STARTED, MONITORING, HUMAN_GATE terminal, END_OBSERVED_PENDING_HUMAN); the summary uses the Watchdog times only', () => {
  const empty = replayLifecycle([], EXPECT);
  assert.deepEqual(shapeOf(empty), ['REPLAYED', 'NOT_STARTED', 'NONE', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN']);
  assert.equal(empty.appendable, true);
  const m = replayLifecycle(monitoring().files, EXPECT);
  assert.deepEqual([...shapeOf(m), m.appendable, m.events.length], ['REPLAYED', 'MONITORING', 'NONE', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN', true, 3]);
  assert.deepEqual(summarizeLifecycle(m), { firstWatchdogMonoMs: 2_000, lastWatchdogMonoMs: 4_000, lastHeartbeatSeq: 3, lastAdvanceMonoMs: 4_000, runnerSession: RS, heartbeatAdvancedEvents: 2,
    watchdogSession: WD, bootSessionId: BOOT });
  // The files are read in name order whatever order the caller lists them in.
  assert.equal(replayLifecycle([...monitoring().files].reverse(), EXPECT).phase, 'MONITORING');
  const g = record([{ event: 'WATCH_STARTED' }, { event: 'HUMAN_GATE_OPENED', reasons: ['heartbeat_stalled'] }]);
  const gr = replayLifecycle(g.files, EXPECT);
  assert.deepEqual([...shapeOf(gr), gr.appendable, [...gr.rules]], ['REPLAYED', 'HUMAN_GATE', 'NONE', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN', false, ['human_gate_open']]);
  const s = record([{ event: 'WATCH_STARTED' }, { event: 'WATCH_STOPPED' }]);
  const sr = replayLifecycle(s.files, EXPECT);
  assert.deepEqual([sr.status, sr.phase, sr.appendable], ['REPLAYED', 'END_OBSERVED_PENDING_HUMAN', false]);
  // A record may open with its Human Gate (an open run found without a record).
  assert.equal(replayLifecycle(record([{ event: 'HUMAN_GATE_OPENED', reasons: ['open_run_without_lifecycle'] }]).files, EXPECT).phase, 'HUMAN_GATE');
});

test('B2-P1 L3-L10: a missing, torn, partial, duplicated, reordered, re-chained, unknown or post-terminal event is the Human Gate (never repaired, never MONITORING)', () => {
  const m = monitoring().files;
  const gateOf = (files: unknown, expected: object = EXPECT) => { const r = replayLifecycle(files, expected as never); assert.deepEqual([r.status, r.phase, r.appendable, r.head], ['HUMAN_GATE', 'HUMAN_GATE', false, undefined]); return [...r.rules]; };
  // L3 torn and partial writes.
  assert.deepEqual(gateOf([m[0], { name: m[1]!.name, text: m[1]!.text.slice(0, -1) }]), ['lifecycle_event_torn']);
  assert.deepEqual(gateOf([m[0], { name: m[1]!.name, text: m[1]!.text.slice(0, 40) }]), ['lifecycle_event_torn']);
  assert.deepEqual(gateOf([m[0], { name: m[1]!.name, text: '' }]), ['lifecycle_event_torn']);
  assert.deepEqual(gateOf([m[0], { name: m[1]!.name, text: `${m[1]!.text}${m[2]!.text}` }]), ['lifecycle_event_torn']);
  // L4 gaps and duplicates (also a duplicated name), a missing first file.
  assert.deepEqual(gateOf([m[0], m[2]]), ['lifecycle_event_gap']);
  assert.deepEqual(gateOf([m[1], m[2]]), ['lifecycle_event_missing']);
  assert.deepEqual(gateOf([m[0], m[1], m[1]]), ['lifecycle_event_duplicated']);
  assert.deepEqual(gateOf([m[0], { name: m[1]!.name, text: m[2]!.text }]), ['lifecycle_event_order_invalid']);
  assert.deepEqual(gateOf([m[0], m[1], { name: 'x.json', text: m[2]!.text }]), ['lifecycle_file_name_invalid']);
  // L5 the chain: an edited event with a recomputed digest breaks the next prev; an edit without it breaks its digest.
  assert.deepEqual(gateOf([m[0], rewrite(m[1]!, (e) => { e.heartbeatSeq = 1; }), m[2]]), ['lifecycle_chain_broken']);
  assert.deepEqual(gateOf([m[0], rewrite(m[1]!, (e) => { e.heartbeatSeq = 1; }, false), m[2]]), ['lifecycle_digest_mismatch']);
  assert.deepEqual(gateOf([rewrite(m[0]!, (e) => { e.prev = `sha256:${'0'.repeat(64)}`; })]), ['lifecycle_chain_broken']);
  // L10 unknown events (DONE, a signal, a reap, a Runner end) and a malformed one.
  for (const ev of ['DONE', 'SIGNAL_INTENT', 'REAP_OBSERVED', 'GROUP_CHECKED', 'KILL_REQUESTED', 'RUNNER_END_OBSERVED'])
    assert.deepEqual(gateOf([m[0], rewrite(m[1]!, (e) => { e.event = ev; })]), ['lifecycle_event_unknown'], ev);
  assert.deepEqual(gateOf([m[0], rewrite(m[1]!, (e) => { e.extra = 1; })]), ['lifecycle_event_malformed']);
  assert.deepEqual(gateOf([m[0], { name: m[1]!.name, text: `${JSON.stringify(JSON.parse(m[1]!.text), null, 1)}\n` }]), ['lifecycle_event_torn']);
  // L6 nothing after the Human Gate or after WATCH_STOPPED; WATCH_STARTED only first.
  const after = (terminal: Step) => record([{ event: 'WATCH_STARTED' }, terminal, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: RS }]).files;
  assert.deepEqual(gateOf(after({ event: 'HUMAN_GATE_OPENED', reasons: ['heartbeat_stalled'] })), ['lifecycle_event_after_human_gate']);
  assert.deepEqual(gateOf(after({ event: 'WATCH_STOPPED' })), ['lifecycle_event_after_watch_stopped']);
  assert.deepEqual(gateOf(record([{ event: 'WATCH_STARTED' }, { event: 'WATCH_STARTED' }]).files), ['lifecycle_watch_started_not_first']);
  assert.deepEqual(gateOf(record([{ event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: RS }]).files), ['lifecycle_first_event_invalid']);
  // The heartbeat sequence never goes back or repeats in the record.
  assert.deepEqual(gateOf(record([{ event: 'WATCH_STARTED' }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 3, runnerSession: RS }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 3, runnerSession: RS }]).files),
    ['lifecycle_heartbeat_seq_not_advancing']);
  // Inputs outside the form.
  for (const bad of [undefined, null, 'x', [{ name: '0000000000.json' }], [{ name: '0000000000.json', text: 'x', extra: 1 }], [1]]) assert.deepEqual(gateOf(bad), ['lifecycle_files_invalid']);
  assert.deepEqual(gateOf(m, { runId: 'RP', nonceDigest: NONCE }), ['lifecycle_expectation_invalid']);
});

test('B2-P1 L9: another run, nonce, boot session, Watchdog session or Runner heartbeat session in the record is the Human Gate', () => {
  const m = monitoring().files;
  const rules = (files: unknown, expected: object = EXPECT) => { const r = replayLifecycle(files, expected as never); assert.equal(r.phase, 'HUMAN_GATE'); return [...r.rules]; };
  assert.deepEqual(rules(m, { ...EXPECT, runId: 'rp-ctl-plain-0002' }), ['lifecycle_binding_mismatch:run']);
  assert.deepEqual(rules(m, { ...EXPECT, nonceDigest: `sha256:${'1'.repeat(64)}` }), ['lifecycle_binding_mismatch:nonce']);
  assert.deepEqual(rules(m, { ...EXPECT, bootSessionId: BOOT2 }), ['boot_session_changed']);
  // Consistent records built with a second boot session, Watchdog session or Runner session in the middle.
  const mixed = (s: Partial<LifecycleEventFields>) => record([{ event: 'WATCH_STARTED' }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: RS }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 1, runnerSession: RS, ...s }]).files;
  assert.deepEqual(rules(mixed({ bootSessionId: BOOT2 })), ['lifecycle_binding_mismatch:boot_session']);
  assert.deepEqual(rules(mixed({ watchdogSession: WD2 })), ['lifecycle_binding_mismatch:watchdog_session']);
  assert.deepEqual(rules(mixed({ runnerSession: 'f'.repeat(32) })), ['lifecycle_binding_mismatch:runner_session']);
  // A gate of another Watchdog session that is not the last event, and a Runner session named before any heartbeat.
  assert.deepEqual(rules(record([{ event: 'WATCH_STARTED' }, { event: 'HUMAN_GATE_OPENED', reasons: ['x'], watchdogSession: WD2 }, { event: 'WATCH_STOPPED' }]).files), ['lifecycle_binding_mismatch:watchdog_session']);
  assert.deepEqual(rules(record([{ event: 'WATCH_STARTED' }, { event: 'WATCH_STOPPED', runnerSession: RS }]).files), ['lifecycle_binding_mismatch:runner_session']);
  // A gate recorded by another Watchdog session is the one exception (terminal only).
  const restart = record([{ event: 'WATCH_STARTED' }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: RS }, { event: 'HUMAN_GATE_OPENED', reasons: ['previous_watch_not_stopped'], watchdogSession: WD2, runnerSession: RS }]);
  assert.equal(replayLifecycle(restart.files, EXPECT).phase, 'HUMAN_GATE');
  // The Watchdog's own clock never goes back within its session.
  assert.deepEqual(rules(record([{ event: 'WATCH_STARTED', watchdogMonoMs: 9_000 }, { event: 'HEARTBEAT_ADVANCED', heartbeatSeq: 0, runnerSession: RS, watchdogMonoMs: 8_000 }]).files), ['lifecycle_watchdog_clock_regressed']);
});

test('B2-P1 L11 / L6: a consistent rewrite from GENESIS replays (detectable by nothing here) but only ever yields one of the four phases: no signal, VM operation, cleanup or DONE', () => {
  // A same-user writer erases the Human Gate and writes a fresh, consistent MONITORING record (case 6 of HD-0036-B2-D0).
  const gated = record([{ event: 'WATCH_STARTED' }, { event: 'HUMAN_GATE_OPENED', reasons: ['heartbeat_stalled'] }]);
  assert.equal(replayLifecycle(gated.files, EXPECT).phase, 'HUMAN_GATE');
  const forged = monitoring();
  const r = replayLifecycle(forged.files, EXPECT);
  assert.deepEqual(shapeOf(r), ['REPLAYED', 'MONITORING', 'NONE', 'NOT_PROVEN', 'NOT_PROVEN', 'NOT_PROVEN']);
  // Whatever the record, the result names no action: only a phase, rules, events and NOT_PROVEN labels.
  for (const files of [gated.files, forged.files, record([{ event: 'WATCH_STARTED' }, { event: 'WATCH_STOPPED' }]).files, []]) {
    const x = replayLifecycle(files, EXPECT);
    assert.deepEqual(Object.keys(x).sort(), ['appendable', 'authenticity', 'consistentRewrite', 'events', 'head', 'outOfBandDigest', 'phase', 'rules', 'signalAuthority', 'status']);
    assert.ok((LIFECYCLE_PHASES as readonly string[]).includes(x.phase) && x.signalAuthority === 'NONE');
  }
  // A digest kept out of band is not a proof: the replay never takes one and never reports PROVEN.
  assert.ok(!/"PROVEN"/.test(JSON.stringify(r)));
});

test('B2-P1 restart (L2, L7, L8, case 3): only a first start on an empty record of an unregistered run monitors; every restart and an open run without a record is the Human Gate, recorded when possible', () => {
  const start = (files: unknown, over: Partial<Parameters<typeof decideLifecycleStart>[0]> = {}) => decideLifecycleStart({ files, runId: RUN, nonceDigest: NONCE, watchdogSession: WD, bootSessionId: BOOT,
    runRegistration: 'NOT_REGISTERED', watchdogMonoMs: 5_000, ...over });
  const first = start([]);
  assert.deepEqual([first.decision, first.phase, first.reasons, first.gatePersistence, first.signalAuthority, first.runEnd], ['START_MONITORING', 'MONITORING', [], 'NOT_APPLICABLE', 'NONE', 'NOT_PROVEN']);
  const ev = JSON.parse(first.appendEvent!.text);
  assert.deepEqual([first.appendEvent!.name, ev.event, ev.seq, ev.runnerSession, ev.heartbeatSeq, ev.watchdogMonoMs], ['0000000000.json', 'WATCH_STARTED', 0, 'UNBOUND', -1, 5_000]);
  assert.equal(replayLifecycle([first.appendEvent], EXPECT).phase, 'MONITORING');
  // L2 an open (or closed, or unknown) run without a lifecycle record: the gate opens the record.
  for (const [reg, reason] of [['REGISTERED_OPEN', 'open_run_without_lifecycle'], ['CLOSED', 'closed_run_without_lifecycle'], ['UNKNOWN', 'run_registration_unknown'], [undefined, 'run_registration_unknown']] as const) {
    const d = start([], { runRegistration: reg });
    assert.deepEqual([d.decision, d.phase, d.reasons, d.gatePersistence], ['HUMAN_GATE', 'HUMAN_GATE', [reason], 'APPEND_EVENT_RETURNED'], String(reg));
    const r = replayLifecycle([d.appendEvent], EXPECT);
    assert.deepEqual([r.phase, JSON.parse(d.appendEvent!.text).event], ['HUMAN_GATE', 'HUMAN_GATE_OPENED']);
  }
  // L7 a Watchdog restart over its own or another session's MONITORING record (the earlier watch never stopped).
  const m = monitoring().files;
  const other = start(m, { watchdogSession: WD2, watchdogMonoMs: 1 });
  assert.deepEqual([other.decision, other.reasons, other.gatePersistence], ['HUMAN_GATE', ['previous_watch_not_stopped'], 'APPEND_EVENT_RETURNED']);
  assert.equal(replayLifecycle([...m, other.appendEvent!], EXPECT).phase, 'HUMAN_GATE', 'the appended gate replays');
  assert.deepEqual([...start(m).reasons], ['watchdog_restarted_same_session']);
  // Case 3: a Human Gate, then a restart: the gate stays (already recorded, never MONITORING again).
  const g = record([{ event: 'WATCH_STARTED' }, { event: 'HUMAN_GATE_OPENED', reasons: ['heartbeat_stalled'] }]).files;
  for (const reg of ['NOT_REGISTERED', 'REGISTERED_OPEN'] as const) {
    const d = start(g, { runRegistration: reg });
    assert.deepEqual([d.decision, d.phase, d.reasons, d.gatePersistence, d.appendEvent], ['HUMAN_GATE', 'HUMAN_GATE', ['human_gate_open'], 'ALREADY_RECORDED', undefined]);
  }
  // A restart after the operator stopped the watch.
  assert.deepEqual([...start(record([{ event: 'WATCH_STARTED' }, { event: 'WATCH_STOPPED' }]).files).reasons], ['watch_restart_after_stop']);
  // L8 another boot session since the record.
  const b = start(m, { bootSessionId: BOOT2, watchdogSession: WD2 });
  assert.deepEqual([b.decision, b.reasons], ['HUMAN_GATE', ['boot_session_changed']]);
  assert.equal(JSON.parse(b.appendEvent!.text).bootSessionId, BOOT, 'the appended gate keeps the record\'s boot session');
  // A record that does not replay: the gate cannot be appended to it (deterministically gated again on every start).
  const torn = start([m[0], { name: m[1]!.name, text: m[1]!.text.slice(0, -1) }]);
  assert.deepEqual([torn.decision, torn.reasons, torn.gatePersistence, torn.appendEvent], ['HUMAN_GATE', ['lifecycle_event_torn'], 'NOT_RECORDABLE', undefined]);
  for (const bad of [{ watchdogSession: 'x' }, { bootSessionId: 'x' }, { watchdogMonoMs: -1 }, { runId: 'RP' }, { nonceDigest: 'x' }])
    assert.deepEqual([...start([], bad as never).reasons], ['lifecycle_start_input_invalid'], JSON.stringify(bad));
  assert.deepEqual([...decideLifecycleStart(undefined as never).reasons], ['lifecycle_start_input_invalid']);
});

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
test('static: the lifecycle core reads no phase from a caller, has no DONE, no writer and no file, clock or process access', () => {
  const t = fs.readFileSync(path.join(SRC, 'reference-probe-lifecycle.ts'), 'utf8');
  const code = t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  // File operation names are joined at run time (the WP-B boundary test forbids their literal names in a non-writing test).
  for (const token of ["'DONE'", 'node:fs', ['write', 'File'].join(''), ['open', 'Sync'].join(''), 'Date', 'hrtime', 'kill', 'signal(', 'input.phase', 'expected.phase', 'i.phase', 'e.phase'])
    assert.ok(!code.includes(token), token);
  assert.ok(code.includes('export const LIFECYCLE_WRITER_BOUND = false as const;') && code.includes('export const RUNNER_END_DECLARATION_AVAILABLE = false as const;'));
});

// HD-0036-B2-P1-A1: the record capacity keeps room for WATCH_STARTED and one terminal event; a recorded WATCH_STOPPED is a
// recorded stop only (never an authorized stop or an end).
test('B2-P1-A1 lifecycle: at most MAX_LIFECYCLE_HEARTBEAT_EVENTS heartbeat events; the gate fits after the last one; one more is the Human Gate (not appendable)', () => {
  assert.deepEqual([MAX_LIFECYCLE_EVENTS, LIFECYCLE_RESERVED_EVENTS, MAX_LIFECYCLE_HEARTBEAT_EVENTS], [100_000, 2, 99_998]);
  const files: LifecycleEventFile[] = [];
  let prev: LifecycleEvent | undefined;
  for (let i = 0; i < 100_000; i += 1) {
    const n = nextLifecycleEvent(prev, { runId: RUN, nonceDigest: NONCE, watchdogSession: WD, runnerSession: i === 0 ? 'UNBOUND' : RS, bootSessionId: BOOT,
      event: i === 0 ? 'WATCH_STARTED' : 'HEARTBEAT_ADVANCED', reasons: [], heartbeatSeq: i === 0 ? -1 : i - 1, watchdogMonoMs: i })!;
    files.push(n.file); prev = n.event;
  }
  const atCapacity = replayLifecycle(files.slice(0, 99_999), EXPECT);
  assert.deepEqual([atCapacity.status, atCapacity.phase, atCapacity.appendable], ['REPLAYED', 'MONITORING', true]);
  const gate = nextLifecycleEvent(atCapacity.head, { runId: RUN, nonceDigest: NONCE, watchdogSession: WD, runnerSession: RS, bootSessionId: BOOT, event: 'HUMAN_GATE_OPENED', reasons: ['heartbeat_stalled'],
    heartbeatSeq: -1, watchdogMonoMs: 100_000 });
  assert.equal(gate?.file.name, '0000099999.json');
  assert.equal(replayLifecycle([...files.slice(0, 99_999), gate!.file], EXPECT).phase, 'HUMAN_GATE');
  const beyond = replayLifecycle(files, EXPECT);
  assert.deepEqual([beyond.status, beyond.phase, [...beyond.rules], beyond.appendable, beyond.head], ['HUMAN_GATE', 'HUMAN_GATE', ['lifecycle_record_capacity_exceeded'], false, undefined]);
  // No event beyond the last file name exists (nothing is overwritten): seq 100 000 has no name.
  assert.equal(lifecycleEventFileName(100_000), undefined);
  const start = decideLifecycleStart({ files, runId: RUN, nonceDigest: NONCE, watchdogSession: WD2, bootSessionId: BOOT, runRegistration: 'REGISTERED_OPEN', watchdogMonoMs: 1 });
  assert.deepEqual([start.decision, start.gatePersistence, start.appendEvent], ['HUMAN_GATE', 'NOT_RECORDABLE', undefined]);
});

test('B2-P1-A1 lifecycle: WATCH_STOPPED replays as END_OBSERVED_PENDING_HUMAN only; it is terminal, carries no authorization and names no end', () => {
  const s = replayLifecycle(record([{ event: 'WATCH_STARTED' }, { event: 'WATCH_STOPPED' }]).files, EXPECT);
  assert.deepEqual([s.phase, s.appendable, s.signalAuthority, s.authenticity], ['END_OBSERVED_PENDING_HUMAN', false, 'NONE', 'NOT_PROVEN']);
  assert.deepEqual(Object.keys(s).sort(), ['appendable', 'authenticity', 'consistentRewrite', 'events', 'head', 'outOfBandDigest', 'phase', 'rules', 'signalAuthority', 'status']);
  // A WATCH_STOPPED with reasons (an "authorization" claim) is outside the schema.
  assert.equal(nextLifecycleEvent(undefined, { runId: RUN, nonceDigest: NONCE, watchdogSession: WD, runnerSession: 'UNBOUND', bootSessionId: BOOT, event: 'WATCH_STOPPED', reasons: ['operator_authorized'],
    heartbeatSeq: -1, watchdogMonoMs: 0 }), undefined);
  const t = fs.readFileSync(path.join(SRC, 'reference-probe-lifecycle.ts'), 'utf8');
  assert.ok(t.includes('a stop of the watch was recorded') && t.includes('It does not say that') && !t.includes('the operator ended the watch'));
});
