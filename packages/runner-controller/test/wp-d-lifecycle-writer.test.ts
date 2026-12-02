// HD-0036-B2-P2 (P2A): the Lifecycle start V2 (directory fact) and the Lifecycle Writer decision core over the in-memory
// port v3.1 fake. Nothing is read, written, created or synced on a file system: the "directory" is a Map. A fake receipt
// is what the fake said, never real-OS persistence. Deciding the Human Gate and persisting it are kept apart.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  LIFECYCLE_DIRECTORY_FACTS, PREVIOUS_START_ATTEMPT_PROOF_AVAILABLE, LIFECYCLE_WRITER_BOUND, checkLifecycleEventFile, decideLifecycleStartV2, isIssuedLifecycleStartDecisionV2,
  nextLifecycleEvent, replayLifecycle, type LifecycleEventFile,
} from '../src/reference-probe-lifecycle.ts';
import { appendLifecycleEventFile, decideRunRegistration, persistHumanGate } from '../src/reference-probe-lifecycle-writer.ts';
import { driveWatchdogLifecycleStep, issueFakeWatchdogOperations } from '../src/reference-probe-watchdog-driver.ts';
import { V31_ROOT, fakeV31, type V31Behaviour } from './support/evidence-store-v31-fake.ts';

const RUN = 'rp-ctl-plain-0001';
const NONCE = `sha256:${createHash('sha256').update('synthetic-nonce-0001', 'utf8').digest('hex')}`;
const WD = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const WD2 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const BOOT = '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B';
// HD-0036-B2-P2-A1: the start states its evidence root; its expected lifecycle root is V31_ROOT.
const EVIDENCE_ROOT = '/Users/op/.prc-private/evidence';
const base = { runId: RUN, nonceDigest: NONCE, watchdogSession: WD, bootSessionId: BOOT, runRegistration: 'NOT_REGISTERED', watchdogMonoMs: 10, origin: 'TEST', evidenceRoot: EVIDENCE_ROOT };
const start = (over: Record<string, unknown> = {}) => decideLifecycleStartV2({ files: [], directory: 'ABSENT', ...base, ...over } as never);
// The record's files as the directory holds them (name, text).
const filesOf = (disk: Map<string, Uint8Array>): LifecycleEventFile[] => [...disk].map(([name, b]) => ({ name, text: new TextDecoder().decode(b) }));
const directoryOf = (disk: Map<string, Uint8Array> | undefined) => (disk === undefined ? 'ABSENT' : disk.size === 0 ? 'PRESENT_EMPTY' : 'PRESENT_WITH_RECORD');

test('B2-P2 start V2: ABSENT starts only in TEST (an assumption); PRODUCTION never starts: an absent directory does not prove that no earlier start was attempted', () => {
  assert.equal(PREVIOUS_START_ATTEMPT_PROOF_AVAILABLE, false);
  assert.deepEqual([...LIFECYCLE_DIRECTORY_FACTS], ['ABSENT', 'PRESENT_EMPTY', 'PRESENT_WITH_RECORD', 'UNKNOWN']);
  const t = start();
  assert.equal(t.decision, 'START_MONITORING'); assert.equal(t.startAttemptProof, 'TEST_ASSUMPTION'); assert.equal(t.createDirectory, 'EXCLUSIVE_REQUIRED');
  assert.equal(t.productionMonitoring, 'REFUSED'); assert.ok(isIssuedLifecycleStartDecisionV2(t)); assert.equal(isIssuedLifecycleStartDecisionV2({ ...t }), false);
  assert.match(t.appendEvent!.text, /"event":"WATCH_STARTED"/);
  const p = start({ origin: 'PRODUCTION' });
  assert.equal(p.decision, 'HUMAN_GATE'); assert.ok(p.reasons.includes('previous_start_attempt_not_proven')); assert.equal(p.appendEvent, undefined); assert.equal(p.gatePersistence, 'NOT_RECORDABLE');
  for (const reg of ['REGISTERED_OPEN', 'CLOSED', 'UNKNOWN', undefined]) assert.equal(start({ runRegistration: reg }).decision, 'HUMAN_GATE', String(reg));
});

test('B2-P2 start V2: PRESENT_EMPTY is an earlier start without WATCH_STARTED (Human Gate, recorded as seq 0); UNKNOWN, an invalid origin and contradicting facts are the Human Gate', () => {
  const e = start({ directory: 'PRESENT_EMPTY' });
  assert.equal(e.decision, 'HUMAN_GATE'); assert.deepEqual([...e.reasons], ['lifecycle_directory_empty_previous_attempt']); assert.equal(e.gatePersistence, 'APPEND_EVENT_RETURNED');
  assert.equal(e.appendEvent!.name, '0000000000.json'); assert.match(e.appendEvent!.text, /"event":"HUMAN_GATE_OPENED"/);
  const replay = replayLifecycle([e.appendEvent], { runId: RUN, nonceDigest: NONCE });
  assert.equal(replay.phase, 'HUMAN_GATE', 'a record opened by its gate replays as the Human Gate');
  for (const [over, rule] of [[{ directory: 'UNKNOWN' }, 'lifecycle_directory_state_unknown'], [{ directory: 'SOMETHING' }, 'lifecycle_directory_state_unknown'],
    [{ directory: undefined }, 'lifecycle_directory_state_unknown'], [{ origin: 'X' }, 'lifecycle_start_origin_invalid'], [{ origin: undefined }, 'lifecycle_start_origin_invalid'],
    [{ directory: 'PRESENT_WITH_RECORD' }, 'lifecycle_directory_fact_inconsistent'], [{ files: [{ name: '0000000000.json', text: 'x' }] }, 'lifecycle_directory_fact_inconsistent'],
    [{ files: undefined }, 'lifecycle_directory_fact_inconsistent'], [{ directory: 'PRESENT_EMPTY', watchdogSession: 'x' }, 'lifecycle_start_input_invalid']] as const) {
    const d = start(over);
    assert.equal(d.decision, 'HUMAN_GATE', JSON.stringify(over)); assert.ok(d.reasons.includes(rule), `${JSON.stringify(over)} ${d.reasons}`);
    if (rule !== 'lifecycle_start_input_invalid') assert.equal(d.appendEvent, undefined);
  }
  assert.equal(decideLifecycleStartV2(undefined as never).decision, 'HUMAN_GATE');
});

test('B2-P2 writer: WATCH_STARTED is appended through the port; the run is registered only after its receipt, only in TEST; a failed or foreign append never registers', () => {
  const f = fakeV31();
  const s = start();
  const a = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: V31_ROOT, file: s.appendEvent }, f.port);
  assert.equal(a.persistence, 'PERSISTED_PER_PORT'); assert.equal(a.event, 'WATCH_STARTED'); assert.equal(a.seq, 0); assert.equal(a.osPersistence, 'NOT_PROVEN_ON_REAL_OS');
  assert.deepEqual(new TextDecoder().decode(f.disk.get('0000000000.json')), s.appendEvent!.text, 'the exact bytes, not re-serialised');
  assert.equal(decideRunRegistration({ origin: 'TEST', start: s, append: a }).decision, 'REGISTER_TEST_ONLY');
  assert.deepEqual(decideRunRegistration({ origin: 'PRODUCTION', start: s, append: a }).rules, ['production_run_registration_not_authorized', 'port_receipt_not_real_os_persistence',
    'independent_lifecycle_root_binding_not_available']);
  assert.equal(decideRunRegistration({ origin: 'TEST', start: { ...s }, append: a }).decision, 'REFUSED', 'an unissued start');
  assert.equal(decideRunRegistration({ origin: 'TEST', start: s, append: { ...a } }).decision, 'REFUSED', 'an unissued append');
  const other = start({ watchdogMonoMs: 11 });
  assert.ok(decideRunRegistration({ origin: 'TEST', start: other, append: a }).rules.includes('watch_started_append_not_of_this_start'));
  const gate = start({ directory: 'PRESENT_EMPTY' });
  assert.deepEqual(decideRunRegistration({ origin: 'TEST', start: gate, append: a }).rules, ['start_decision_not_a_start'], 'a gate decision is never a start');
  for (const b of [{ write: 'partial' }, { closeFile: 'UNKNOWN' }, { syncDir: 'FAILED' }, { readBack: 'read_failed' }, { closeRoot: 'UNKNOWN' }, { entry: 'present' }] as V31Behaviour[]) {
    const g = fakeV31(b);
    const s2 = start();
    const a2 = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: V31_ROOT, file: s2.appendEvent }, g.port);
    assert.equal(a2.persistence, 'PERSIST_FAILED', JSON.stringify(b)); assert.equal(a2.receipt, undefined); assert.equal(a2.retry, 'NONE');
    const reg = decideRunRegistration({ origin: 'TEST', start: s2, append: a2 });
    assert.equal(reg.decision, 'REFUSED', JSON.stringify(b)); assert.ok(reg.rules.includes('watch_started_not_persisted'));
  }
  const p = appendLifecycleEventFile({ origin: 'PRODUCTION', lifecycleRoot: V31_ROOT, file: s.appendEvent }, f.port);
  assert.equal(p.persistence, 'NOT_ATTEMPTED'); assert.deepEqual([...p.rules], ['production_lifecycle_writer_not_bound']);
  const tampered = { name: s.appendEvent!.name, text: s.appendEvent!.text.replace('WATCH_STARTED', 'WATCH_STOPPED') };
  assert.equal(appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: V31_ROOT, file: tampered }, fakeV31().port).persistence, 'NOT_ATTEMPTED');
  assert.equal(LIFECYCLE_WRITER_BOUND, false);
});

test('B2-P2 writer: deciding the Human Gate is not persisting it; a failed gate write is GATE_PERSIST_FAILED with an operator notice, monitoring stops and the next start is the Human Gate', () => {
  // A record: WATCH_STARTED persisted, then a gate decided by the Watchdog step.
  const f = fakeV31();
  const s = start();
  appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: V31_ROOT, file: s.appendEvent }, f.port);
  const ops = issueFakeWatchdogOperations(JSON.stringify({ nowMs: 20, heartbeatText: null, bootSessionText: BOOT, statusText: null, reaped: null, processGroupGone: null, vm: null, instanceDirectory: null, hostagent: null, signal: null, unavailable: [] }));
  const step = driveWatchdogLifecycleStep({ lifecycleFiles: filesOf(f.disk), runId: RUN, nonceDigest: NONCE, watchdogSession: WD, ownershipView: undefined, limits: undefined }, ops!);
  assert.equal(step.outcome, 'HUMAN_GATE'); assert.equal(step.gatePersistence, 'APPEND_EVENT_RETURNED');
  for (const [b, expected] of [[{}, 'GATE_PERSISTED_PER_PORT'], [{ write: 'disk_full' }, 'GATE_PERSIST_FAILED'], [{ closeFile: 'UNKNOWN' }, 'GATE_PERSIST_FAILED'],
    [{ create: 'throw' }, 'GATE_PERSIST_FAILED'], [{ readBack: 'throw' }, 'GATE_PERSIST_FAILED'], [{ closeRoot: 'FAILED' }, 'GATE_PERSIST_FAILED']] as const) {
    const disk = new Map(f.disk);
    const g = fakeV31(b as V31Behaviour, disk);
    const r = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: step }, g.port);
    assert.equal(r.outcome, 'HUMAN_GATE'); assert.equal(r.gateDecided, true); assert.equal(r.gatePersistence, expected, JSON.stringify(b));
    assert.equal(r.monitoring, 'STOPPED'); assert.equal(r.nextStart, 'HUMAN_GATE'); assert.equal(r.osPersistence, 'NOT_PROVEN_ON_REAL_OS');
    assert.equal(r.operatorNotice, expected === 'GATE_PERSISTED_PER_PORT' ? 'NONE' : 'HUMAN_GATE_NOT_PERSISTED');
    assert.ok(g.calls.filter((c) => c === 'createExclusive').length <= 1, 'never retried');
    // The next start over what the directory now holds: always the Human Gate, never monitoring.
    const next = decideLifecycleStartV2({ files: filesOf(disk), directory: directoryOf(disk), ...base, watchdogSession: WD2 } as never);
    assert.equal(next.decision, 'HUMAN_GATE', JSON.stringify(b));
  }
  // Not recordable and already recorded stay so; production is refused; anything else is never a continue.
  assert.equal(persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: { outcome: 'HUMAN_GATE', gatePersistence: 'NOT_RECORDABLE' } }, f.port).gatePersistence, 'NOT_RECORDABLE');
  // HD-0036-B2-P2-A1 (P1-1): a caller-stated ALREADY_RECORDED is not accepted (no independent record reader in this scope).
  const forged = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: { outcome: 'HUMAN_GATE', gatePersistence: 'ALREADY_RECORDED' } }, f.port);
  assert.equal(forged.gatePersistence, 'NOT_RECORDABLE'); assert.equal(forged.operatorNotice, 'HUMAN_GATE_NOT_PERSISTED');
  assert.equal(persistHumanGate({ origin: 'PRODUCTION', lifecycleRoot: V31_ROOT, gate: step }, f.port).gatePersistence, 'GATE_PERSIST_REFUSED');
  const cont = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: { outcome: 'CONTINUE', gatePersistence: 'APPEND_EVENT_RETURNED', appendEvent: s.appendEvent } }, f.port);
  assert.equal(cont.gatePersistence, 'NOT_RECORDABLE'); assert.equal(cont.outcome, 'HUMAN_GATE');
  // A continue that carries a gate event is not a gate decision: nothing is written.
  const gateEvent = start({ directory: 'PRESENT_EMPTY' }).appendEvent;
  const g0 = fakeV31();
  const contGate = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: { outcome: 'CONTINUE', gatePersistence: 'APPEND_EVENT_RETURNED', appendEvent: gateEvent } }, g0.port);
  assert.equal(contGate.gatePersistence, 'NOT_RECORDABLE'); assert.deepEqual([...contGate.rules], ['gate_decision_invalid']); assert.equal(g0.calls.length, 0);
  const notGate = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: { outcome: 'HUMAN_GATE', gatePersistence: 'APPEND_EVENT_RETURNED', appendEvent: s.appendEvent } }, f.port);
  assert.ok(notGate.rules.includes('gate_event_not_human_gate_opened'));
});

test('B2-P2 crash cases: WATCH_STARTED not saved (empty directory), a torn first event, a vanished directory of a registered run: the next start is never monitoring', () => {
  // Crash after the directory was created, before WATCH_STARTED existed.
  assert.equal(start({ directory: 'PRESENT_EMPTY' }).decision, 'HUMAN_GATE');
  // A torn WATCH_STARTED (a partial write left part of the bytes).
  const s = start();
  const torn = [{ name: '0000000000.json', text: s.appendEvent!.text.slice(0, 20) }];
  const t = decideLifecycleStartV2({ files: torn, directory: 'PRESENT_WITH_RECORD', ...base } as never);
  assert.equal(t.decision, 'HUMAN_GATE'); assert.ok(t.reasons.includes('lifecycle_event_torn')); assert.equal(t.gatePersistence, 'NOT_RECORDABLE');
  // A full WATCH_STARTED without a receipt (a crash after the directory sync): a restart, the Human Gate.
  const full = decideLifecycleStartV2({ files: [s.appendEvent], directory: 'PRESENT_WITH_RECORD', ...base } as never);
  assert.equal(full.decision, 'HUMAN_GATE'); assert.ok(full.reasons.includes('watchdog_restarted_same_session'));
  // The directory vanished after the run was registered.
  assert.ok(start({ runRegistration: 'REGISTERED_OPEN' }).reasons.includes('open_run_without_lifecycle'));
});

test('B2-P2 event file check: only a canonical v1 event whose name is its seq is written', () => {
  const s = start();
  assert.equal(checkLifecycleEventFile(s.appendEvent).ok, true);
  for (const bad of [undefined, {}, { name: '0000000001.json', text: s.appendEvent!.text }, { name: 'x.json', text: s.appendEvent!.text }, { ...s.appendEvent, extra: 1 },
    { name: s.appendEvent!.name, text: s.appendEvent!.text.slice(0, -1) }, { name: s.appendEvent!.name, text: `${s.appendEvent!.text}\n` }])
    assert.equal(checkLifecycleEventFile(bad).ok, false, JSON.stringify(bad));
  const n = nextLifecycleEvent(undefined, { runId: RUN, nonceDigest: NONCE, watchdogSession: WD, runnerSession: 'UNBOUND', bootSessionId: BOOT, event: 'WATCH_STARTED', reasons: [], heartbeatSeq: -1, watchdogMonoMs: 1 })!;
  const forged = { name: n.file.name, text: n.file.text.replace(/"digest":"sha256:[0-9a-f]{64}"/, `"digest":"sha256:${'0'.repeat(64)}"`) };
  assert.deepEqual(checkLifecycleEventFile(forged), { ok: false, rule: 'lifecycle_digest_mismatch' });
});

test('static: the start V2 keeps a record from ever being a start (defence in depth no input reaches)', () => {
  const lc = fs.readFileSync(new URL('../src/reference-probe-lifecycle.ts', import.meta.url), 'utf8');
  assert.ok(lc.includes("    if (v1.decision !== 'HUMAN_GATE') return gate(['lifecycle_record_present_not_a_start']);\n"));
});

// --- HD-0036-B2-P2-A1 (P1-1 / P1-2) ------------------------------------------------------------------------------------
import { GATE_RECORD_VERIFICATION_AVAILABLE } from '../src/reference-probe-lifecycle-writer.ts';
import { INDEPENDENT_LIFECYCLE_ROOT_BINDING_AVAILABLE, expectedLifecycleRoot } from '../src/reference-probe-lifecycle.ts';

test('B2-P2-A1 P1-1: a forged ALREADY_RECORDED is never accepted; PRODUCTION is refused before any judgement; an unpersisted or unproven gate always carries the operator notice; nothing is asked of the port', () => {
  assert.equal(GATE_RECORD_VERIFICATION_AVAILABLE, false);
  const s = start({ directory: 'PRESENT_EMPTY' });
  for (const gate of [{ outcome: 'HUMAN_GATE', gatePersistence: 'ALREADY_RECORDED' }, { decision: 'HUMAN_GATE', gatePersistence: 'ALREADY_RECORDED', appendEvent: s.appendEvent },
    { outcome: 'HUMAN_GATE', gatePersistence: 'ALREADY_RECORDED', phase: 'HUMAN_GATE', reasons: ['human_gate_open'] }]) {
    const f = fakeV31();
    const r = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate }, f.port);
    assert.equal(r.gatePersistence, 'NOT_RECORDABLE', JSON.stringify(gate)); assert.deepEqual([...r.rules], ['gate_already_recorded_not_verifiable', 'caller_stated_record_not_accepted']);
    assert.equal(r.operatorNotice, 'HUMAN_GATE_NOT_PERSISTED'); assert.equal(r.outcome, 'HUMAN_GATE'); assert.equal(r.monitoring, 'STOPPED'); assert.equal(r.nextStart, 'HUMAN_GATE');
    assert.equal(r.signalAuthority, 'NONE'); assert.equal(r.runEnd, 'NOT_PROVEN'); assert.equal(f.calls.length, 0, 'no port operation');
  }
  // PRODUCTION: refused first, whatever the gate says (forged record, append event, garbage, nothing).
  for (const gate of [{ outcome: 'HUMAN_GATE', gatePersistence: 'ALREADY_RECORDED' }, { outcome: 'HUMAN_GATE', gatePersistence: 'APPEND_EVENT_RETURNED', appendEvent: s.appendEvent }, { outcome: 'CONTINUE' }, undefined]) {
    const f = fakeV31();
    const r = persistHumanGate({ origin: 'PRODUCTION', lifecycleRoot: V31_ROOT, gate }, f.port);
    assert.equal(r.gatePersistence, 'GATE_PERSIST_REFUSED', JSON.stringify(gate)); assert.deepEqual([...r.rules], ['production_lifecycle_writer_not_bound']);
    assert.equal(r.operatorNotice, 'HUMAN_GATE_NOT_PERSISTED'); assert.equal(f.calls.length, 0);
  }
  assert.ok(persistHumanGate({ origin: 'STAGING', lifecycleRoot: V31_ROOT, gate: { outcome: 'HUMAN_GATE', gatePersistence: 'ALREADY_RECORDED' } }, fakeV31().port).rules.includes('gate_persistence_origin_invalid'));
  // The only result without the notice is a gate persisted through the port (its real-OS persistence stays NOT_PROVEN).
  const ok = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: s }, fakeV31().port);
  assert.equal(ok.gatePersistence, 'GATE_PERSISTED_PER_PORT'); assert.equal(ok.operatorNotice, 'NONE'); assert.equal(ok.osPersistence, 'NOT_PROVEN_ON_REAL_OS');
  for (const b of [{ write: 'disk_full' }, { closeRoot: 'UNKNOWN' }, { create: 'race_exists' }] as V31Behaviour[]) {
    const r = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: s }, fakeV31(b).port);
    assert.equal(r.gatePersistence, 'GATE_PERSIST_FAILED', JSON.stringify(b)); assert.equal(r.operatorNotice, 'HUMAN_GATE_NOT_PERSISTED');
  }
});

test('B2-P2-A1 P1-2: WATCH_STARTED registers only when stored under the start\'s expected lifecycle root and key; the same bytes under another root, a swapped receipt or a start without a root never register', () => {
  assert.equal(INDEPENDENT_LIFECYCLE_ROOT_BINDING_AVAILABLE, false);
  assert.equal(expectedLifecycleRoot(EVIDENCE_ROOT, RUN), V31_ROOT);
  const s = start();
  assert.equal(s.lifecycleRoot, V31_ROOT); assert.equal(s.lifecycleRootBinding, 'CALLER_STATED_TEST_ONLY');
  // The valid TEST registration.
  const good = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: V31_ROOT, file: s.appendEvent }, fakeV31().port);
  const reg = decideRunRegistration({ origin: 'TEST', start: s, append: good });
  assert.equal(reg.decision, 'REGISTER_TEST_ONLY'); assert.equal(reg.rootBinding, 'CALLER_STATED_TEST_ONLY'); assert.equal(reg.authenticity, 'NOT_PROVEN'); assert.equal(reg.osPersistence, 'NOT_PROVEN_ON_REAL_OS');
  // The same bytes for another directory. HD-0036-B2-P2-A2: a directory that is not this run's lifecycle directory is
  // refused before the port (never stored); one of this run id under another evidence root is stored and then refused.
  for (const other of ['/Users/op/elsewhere', '/Users/op/.prc-private/evidence/lifecycle/rp-other-0002', `${V31_ROOT}x`]) {
    const f = fakeV31();
    const a = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: other, file: s.appendEvent }, f.port);
    assert.equal(a.persistence, 'NOT_ATTEMPTED', other); assert.equal(f.calls.length, 0, other);
    const d = decideRunRegistration({ origin: 'TEST', start: s, append: a });
    assert.equal(d.decision, 'REFUSED', other); assert.deepEqual([...d.rules], ['watch_started_append_not_of_this_start'], other); assert.equal(d.rootBinding, 'NONE');
  }
  const sameRunOtherEvidence = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: '/Users/op/other-evidence/lifecycle/rp-ctl-plain-0001', file: s.appendEvent }, fakeV31().port);
  assert.equal(sameRunOtherEvidence.persistence, 'PERSISTED_PER_PORT');
  const dr = decideRunRegistration({ origin: 'TEST', start: s, append: sameRunOtherEvidence });
  assert.equal(dr.decision, 'REFUSED'); assert.deepEqual([...dr.rules], ['watch_started_root_not_expected']); assert.equal(dr.rootBinding, 'NONE');
  // A swapped receipt (from another root) or a copied append is not an issued append of this start.
  const elsewhere = sameRunOtherEvidence;
  assert.ok(decideRunRegistration({ origin: 'TEST', start: s, append: { ...good, receipt: elsewhere.receipt } }).rules.includes('watch_started_append_not_of_this_start'));
  assert.ok(decideRunRegistration({ origin: 'TEST', start: s, append: { ...elsewhere, receipt: good.receipt } }).rules.includes('watch_started_append_not_of_this_start'));
  // A start without a stated evidence root carries no expected root: never registered.
  const noRoot = decideLifecycleStartV2({ files: [], directory: 'ABSENT', ...base, evidenceRoot: undefined } as never);
  assert.equal(noRoot.decision, 'START_MONITORING'); assert.equal(noRoot.lifecycleRoot, undefined);
  const a0 = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: V31_ROOT, file: noRoot.appendEvent }, fakeV31().port);
  assert.deepEqual([...decideRunRegistration({ origin: 'TEST', start: noRoot, append: a0 }).rules], ['expected_lifecycle_root_not_bound']);
  for (const bad of ['relative', '/a/../b', '/a//b', '/a/']) assert.equal(decideLifecycleStartV2({ files: [], directory: 'ABSENT', ...base, evidenceRoot: bad } as never).lifecycleRoot, undefined, bad);
  // PRODUCTION: refused, with the missing independent binding named.
  assert.deepEqual([...decideRunRegistration({ origin: 'PRODUCTION', start: s, append: good }).rules],
    ['production_run_registration_not_authorized', 'port_receipt_not_real_os_persistence', 'independent_lifecycle_root_binding_not_available']);
  // A gate decision carries no expected root.
  assert.equal(start({ directory: 'PRESENT_EMPTY' }).lifecycleRoot, undefined);
});

test('B2-P2-A1 P1-2: an append whose receipt names another location than its request is not persisted (the receipt is checked against the store root and key)', () => {
  const s = start();
  // A port that answers for a different root path than the one requested cannot happen with the v3.1 core (the receipt
  // digest is the requested root); the location check is defence in depth and the request root is what is recorded.
  const a = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: V31_ROOT, file: s.appendEvent }, fakeV31().port);
  assert.equal(a.persistence, 'PERSISTED_PER_PORT');
  assert.equal(a.receipt!.key, '0000000000.json');
  assert.equal(a.receipt!.rootDigest, `sha256:${createHash('sha256').update(V31_ROOT).digest('hex')}`);
});

// --- HD-0036-B2-P2-A2 (P1): the event's run owns the store root ---------------------------------------------------------
import { lifecycleRootRulesForEvent } from '../src/reference-probe-lifecycle-writer.ts';

test('B2-P2-A2 P1: a Human Gate is persisted only into its own run\'s lifecycle directory; another run, a prefix-only match, a run id mismatch or a bad root is refused before the port with the operator notice; production always refused', () => {
  const gateOf = (runId: string) => nextLifecycleEvent(undefined, { runId, nonceDigest: NONCE, watchdogSession: WD, runnerSession: 'UNBOUND', bootSessionId: BOOT, event: 'HUMAN_GATE_OPENED',
    reasons: ['a2_trial_gate'], heartbeatSeq: -1, watchdogMonoMs: 1 })!.file;
  const gate = (file: LifecycleEventFile) => ({ outcome: 'HUMAN_GATE', gatePersistence: 'APPEND_EVENT_RETURNED', appendEvent: file });
  // The correct run.
  const ok = fakeV31();
  const good = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: gate(gateOf(RUN)) }, ok.port);
  assert.equal(good.gatePersistence, 'GATE_PERSISTED_PER_PORT'); assert.equal(good.operatorNotice, 'NONE');
  assert.deepEqual({ ...good.eventAttribution }, { run: 'EVENT_RUN_ID_MATCHES_LIFECYCLE_ROOT_PATH', nonce: 'NOT_PROVEN', session: 'NOT_PROVEN', issuer: 'NOT_PROVEN' });
  assert.equal(good.signalAuthority, 'NONE'); assert.equal(good.nextStart, 'HUMAN_GATE');
  const cases: [string, string, LifecycleEventFile, string][] = [
    ['another run\'s gate into this run\'s directory', V31_ROOT, gateOf('rp-other-0002'), 'lifecycle_root_not_of_event_run'],
    ['this run\'s gate into another run\'s directory', '/Users/op/.prc-private/evidence/lifecycle/rp-other-0002', gateOf(RUN), 'lifecycle_root_not_of_event_run'],
    ['a directory with the run id as a prefix only', `${V31_ROOT}x`, gateOf(RUN), 'lifecycle_root_not_of_event_run'],
    ['a run id that is a prefix of the directory name', '/Users/op/.prc-private/evidence/lifecycle/rp-ctl-plain-00011', gateOf(RUN), 'lifecycle_root_not_of_event_run'],
    ['not a lifecycle directory', '/Users/op/elsewhere/rp-ctl-plain-0001', gateOf(RUN), 'lifecycle_root_not_lifecycle_directory'],
    ['a relative root', 'lifecycle/rp-ctl-plain-0001', gateOf(RUN), 'lifecycle_root_invalid'],
    ['a root with ..', '/Users/op/x/../lifecycle/rp-ctl-plain-0001', gateOf(RUN), 'lifecycle_root_invalid'],
    ['a trailing slash', `${V31_ROOT}/`, gateOf(RUN), 'lifecycle_root_invalid'],
  ];
  for (const [name, root, file, rule] of cases) {
    const f = fakeV31();
    const r = persistHumanGate({ origin: 'TEST', lifecycleRoot: root, gate: gate(file) }, f.port);
    assert.equal(r.gatePersistence, 'NOT_RECORDABLE', name); assert.deepEqual([...r.rules], ['gate_event_not_of_lifecycle_root_run', rule], name);
    assert.equal(r.operatorNotice, 'HUMAN_GATE_NOT_PERSISTED', name); assert.equal(f.calls.length, 0, `${name}: no port call`);
    assert.equal(r.outcome, 'HUMAN_GATE', name); assert.equal(r.monitoring, 'STOPPED', name); assert.equal(r.eventAttribution.run, 'NOT_CHECKED', name);
    // The append path refuses the same input before the port.
    const g = fakeV31();
    const a = appendLifecycleEventFile({ origin: 'TEST', lifecycleRoot: root, file }, g.port);
    assert.equal(a.persistence, 'NOT_ATTEMPTED', name); assert.deepEqual([...a.rules], [rule], name); assert.equal(g.calls.length, 0, name);
    assert.equal(a.eventAttribution.run, 'NOT_CHECKED', name); assert.equal(a.eventAttribution.issuer, 'NOT_PROVEN', name);
  }
  // Not persisted for a port failure: the notice; production: always refused, nothing asked.
  const full = persistHumanGate({ origin: 'TEST', lifecycleRoot: V31_ROOT, gate: gate(gateOf(RUN)) }, fakeV31({ write: 'disk_full' }).port);
  assert.equal(full.gatePersistence, 'GATE_PERSIST_FAILED'); assert.equal(full.operatorNotice, 'HUMAN_GATE_NOT_PERSISTED');
  for (const root of [V31_ROOT, '/Users/op/elsewhere']) {
    const f = fakeV31();
    const p = persistHumanGate({ origin: 'PRODUCTION', lifecycleRoot: root, gate: gate(gateOf(RUN)) }, f.port);
    assert.equal(p.gatePersistence, 'GATE_PERSIST_REFUSED'); assert.equal(p.operatorNotice, 'HUMAN_GATE_NOT_PERSISTED'); assert.equal(f.calls.length, 0);
    assert.equal(appendLifecycleEventFile({ origin: 'PRODUCTION', lifecycleRoot: root, file: gateOf(RUN) }, f.port).persistence, 'NOT_ATTEMPTED');
  }
  assert.deepEqual([...lifecycleRootRulesForEvent(V31_ROOT, { runId: RUN })], []);
  assert.deepEqual([...lifecycleRootRulesForEvent('/lifecycle/rp-ctl-plain-0001', { runId: RUN })], ['lifecycle_root_not_lifecycle_directory']);
  assert.deepEqual([...lifecycleRootRulesForEvent(undefined, { runId: RUN })], ['lifecycle_root_invalid']);
});
