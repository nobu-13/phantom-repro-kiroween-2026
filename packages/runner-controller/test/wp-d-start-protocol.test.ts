// HD-0036-B2-P3-B: the Start Decision Protocol (reference-probe-start-protocol.ts). Pure transitions over plain-data
// events; nothing is called back, read, written, signalled or started. Every refusal and gate is checked with its reason.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  START_AUTHORITY_OR_GATE_FENCE_BOUND, START_GRANT_AUTHORITY_BOUND, START_PROTOCOL_DRIVER_BOUND, START_REQUIRES_INDEPENDENT_START_AUTHORITY_OR_GATE_FENCE, START_STATE_LINEARITY, WATCHDOG_START_PHASES, isConsumedRunnerStartState, isConsumedWatchdogStartState, isIssuedWatchdogStartState,
  startRunnerProtocol, startWatchdogProtocol, stepRunnerStart, stepWatchdogStart, stepWatchdogStartDecisionWritten, type Persistence, type WatchdogStartState, type WatchdogStep,
} from '../src/reference-probe-start-protocol.ts';
import { BINDING, EXPECT, d, h01, h02gate, h02grant, h99 } from './support/handoff-fixtures.ts';
import { verifyHandoffSet, type HandoffFile } from '../src/reference-probe-handoff.ts';

const RUN = { runId: BINDING.runId, nonceDigest: BINDING.nonceDigest, authorizationDigest: BINDING.authorizationDigest };
const CLAIM = { ...RUN, claimText: '{"kind":"RUN_REGISTERED_AT","runId":"rp-ctl-plain-0001"}' };
const PRE: readonly Record<string, unknown>[] = [
  { kind: 'AUTH_VERIFIED', ok: true }, { kind: 'FACTS_COLLECTED', ok: true }, { kind: 'CONSUMED', persistence: 'PERSISTED_PER_PORT' },
  { kind: 'LIFECYCLE_CREATED', persistence: 'PERSISTED_PER_PORT' }, { kind: 'WATCH_STARTED_PERSISTED', persistence: 'PERSISTED_PER_PORT' },
  { kind: 'HANDOFF_01_PERSISTED', persistence: 'PERSISTED_PER_PORT' }, { kind: 'REGISTRATION_WAIT_STARTED' },
];
function drive(events: readonly Record<string, unknown>[]): { steps: WatchdogStep[]; last: WatchdogStep } {
  let s = startWatchdogProtocol('TEST', RUN);
  const steps = [s];
  for (const e of events) { s = stepWatchdogStart(s.state, e); steps.push(s); }
  return { steps, last: s };
}
const phaseOf = (x: WatchdogStep) => x.state?.phase;
const GRANT_OK = { kind: 'START_DECISION_WRITTEN', decision: 'START_GRANT', persistence: 'PERSISTED_PER_PORT' };

test('B2-P3-B watchdog: the normal path up to MONITORING; the grant is asked once, after 01 and a matching claim, and the claim stays a Runner claim; nothing signals, stops a VM or ends', () => {
  const { steps, last } = drive([...PRE, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }, GRANT_OK, { kind: 'MONITORING_STARTED' }]);
  assert.deepEqual(steps.map(phaseOf), ['IDLE', 'AUTH_VERIFIED', 'FACTS_COLLECTED', 'CONSUMED', 'LIFECYCLE_CREATED', 'WATCH_STARTED_PERSISTED', 'HANDOFF_01_PERSISTED',
    'AWAITING_REGISTRATION_CLAIM', 'AWAITING_REGISTRATION_CLAIM', 'START_DECISION_GRANTED', 'MONITORING']);
  const claim = steps[8]!;
  assert.deepEqual(claim.actions.map((a) => a.kind), ['WRITE_START_DECISION']);
  assert.equal((claim.actions[0] as { decision: string }).decision, 'START_GRANT');
  assert.equal(claim.registration, 'RUNNER_CLAIM_NOT_VERIFIED'); assert.ok(claim.rules.includes('registration_claim_not_verified'));
  assert.equal(claim.state!.decisionSlot, 'CLAIMED_START_GRANT');
  for (const s of steps) {
    assert.equal(s.signalAuthority, 'NONE'); assert.equal(s.vmOperation, 'NONE'); assert.equal(s.autoRecovery, 'NONE'); assert.equal(s.runEnd, 'NOT_PROVEN');
    assert.equal(s.oneWriterOnRealOs, 'NOT_PROVEN'); assert.equal(s.exclusivityOnRealFileSystem, 'NOT_PROVEN');
  }
  assert.ok(!WATCHDOG_START_PHASES.includes('DONE' as never));
  assert.equal(last.status, 'ADVANCED'); assert.equal(START_PROTOCOL_DRIVER_BOUND, false); assert.equal(START_GRANT_AUTHORITY_BOUND, false);
});

test('B2-P3-B watchdog: a gate decided before the grant takes the one decision slot (02 BEFORE_START_GRANT_GATE) and no grant is ever asked afterwards; a gate after the grant is 99 AFTER_START_GRANT only', () => {
  // Before the grant (01 persisted, claim pending): the gate claims the slot.
  const before = drive([...PRE, { kind: 'GATE', reasons: ['heartbeat_absent'] }]).last;
  assert.equal(before.status, 'HUMAN_GATE'); assert.equal(before.state!.gatePhase, 'BEFORE_START_GRANT'); assert.equal(before.state!.decisionSlot, 'CLAIMED_BEFORE_START_GRANT_GATE');
  assert.deepEqual(before.actions.map((a) => a.kind), ['WRITE_START_DECISION', 'OPERATOR_NOTICE']); assert.equal((before.actions[0] as { decision: string }).decision, 'BEFORE_START_GRANT_GATE');
  assert.equal(before.gateDecided, true); assert.equal(before.gateRecord, 'REQUESTED_02_BEFORE_START_GRANT_GATE');
  // A claim arriving after the gate: no grant, the gate stays terminal (each step on a fresh gate state; each is used once).
  const late = stepWatchdogStart(before.state, { kind: 'REGISTRATION_CLAIM', claim: CLAIM });
  assert.equal(late.status, 'HUMAN_GATE'); assert.deepEqual(late.actions, []); assert.ok(late.rules.includes('human_gate_terminal'));
  const lateGrant = stepWatchdogStart(late.state, GRANT_OK);
  assert.equal(lateGrant.status, 'HUMAN_GATE'); assert.deepEqual(lateGrant.actions, []); assert.ok(lateGrant.rules.includes('start_decision_answer_unexpected'));
  // After the grant was asked for but before its write answered: the gate is AFTER_START_GRANT, never a second 02, and
  // no 99 (02 may or may not exist: nothing to chain 99 to); the gate is decided, its record not persisted.
  const asked = drive([...PRE, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }]).last;
  assert.equal(asked.state!.decision02, 'REQUESTED_ANSWER_PENDING');
  const afterAsk = stepWatchdogStart(asked.state, { kind: 'GATE', reasons: ['heartbeat_stalled'] });
  assert.equal(afterAsk.state!.gatePhase, 'AFTER_START_GRANT'); assert.deepEqual(afterAsk.actions.map((a) => a.kind), ['OPERATOR_NOTICE', 'OPERATOR_NOTICE', 'OPERATOR_NOTICE']);
  assert.deepEqual(afterAsk.actions.map((a) => (a as { notice: string }).notice), ['HUMAN_GATE_DECIDED', 'HUMAN_GATE_RECORD_NOT_PERSISTED', 'START_GRANT_GATE_CONFLICT_UNRESOLVED']);
  assert.equal(afterAsk.grantGateConflict, 'POSSIBLE_UNRESOLVED'); assert.equal(afterAsk.decision02Existence, 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE');
  assert.ok(afterAsk.rules.includes('start_decision_02_unconfirmed_gate_not_recordable')); assert.equal(afterAsk.gateDecided, true); assert.equal(afterAsk.gateRecord, 'NOT_PERSISTED');
  const monitoring = drive([...PRE, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }, GRANT_OK, { kind: 'MONITORING_STARTED' }]).last;
  const afterGrant = stepWatchdogStart(monitoring.state, { kind: 'GATE', reasons: ['heartbeat_stalled'] });
  assert.equal(afterGrant.state!.gatePhase, 'AFTER_START_GRANT'); assert.equal((afterGrant.actions[0] as { phase: string }).phase, 'AFTER_START_GRANT');
  assert.ok(!afterGrant.actions.some((a) => a.kind === 'WRITE_START_DECISION')); assert.equal(afterGrant.gateRecord, 'REQUESTED_99');
  // A second claim after the grant was asked: the slot is taken, the gate, no second decision.
  const second = stepWatchdogStart(drive([...PRE, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }]).last.state, { kind: 'REGISTRATION_CLAIM', claim: CLAIM });
  assert.equal(second.status, 'HUMAN_GATE'); assert.ok(!second.actions.some((a) => a.kind === 'WRITE_START_DECISION')); assert.ok(second.rules.includes('start_decision_slot_already_claimed'));
  // Before 01 there is no handoff: the gate asks for no decision record (the Runner finds no 01 and never registers).
  const early = drive([PRE[0]!, PRE[1]!, { kind: 'CONSUMED', persistence: 'FAILED' }]).last;
  assert.equal(early.state!.gatePhase, 'BEFORE_START_GRANT'); assert.deepEqual(early.actions.map((a) => (a as { notice: string }).notice), ['HUMAN_GATE_DECIDED', 'HUMAN_GATE_RECORD_NOT_PERSISTED']);
  assert.ok(early.rules.includes('consumed_not_persisted')); assert.ok(early.rules.includes('human_gate_no_handoff_record'));
});

test('B2-P3-B watchdog: unknown or failed persistence, a crash, a timeout, a mismatching or forged claim and an out-of-order event are the Human Gate with their reasons; nothing is retried', () => {
  const cases: [string, Record<string, unknown>[], string, string][] = [
    ['01 persistence unknown', [...PRE.slice(0, 5), { kind: 'HANDOFF_01_PERSISTED', persistence: 'UNKNOWN' }], 'handoff_01_persisted_persistence_unknown', 'BEFORE_START_GRANT'],
    ['WATCH_STARTED not persisted', [...PRE.slice(0, 4), { kind: 'WATCH_STARTED_PERSISTED', persistence: 'FAILED' }], 'watch_started_persisted_not_persisted', 'BEFORE_START_GRANT'],
    ['grant persistence unknown', [...PRE, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }, { kind: 'START_DECISION_WRITTEN', decision: 'START_GRANT', persistence: 'UNKNOWN' }], 'start_grant_persistence_unknown', 'AFTER_START_GRANT'],
    ['grant not persisted', [...PRE, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }, { kind: 'START_DECISION_WRITTEN', decision: 'START_GRANT', persistence: 'FAILED' }], 'start_grant_not_persisted', 'AFTER_START_GRANT'],
    ['claim of another nonce (forged)', [...PRE, { kind: 'REGISTRATION_CLAIM', claim: { ...CLAIM, nonceDigest: d('other') } }], 'registration_claim_mismatch:nonce', 'BEFORE_START_GRANT'],
    ['claim of another run', [...PRE, { kind: 'REGISTRATION_CLAIM', claim: { ...CLAIM, runId: 'rp-other-0002' } }], 'registration_claim_mismatch:run', 'BEFORE_START_GRANT'],
    ['claim of another authorization', [...PRE, { kind: 'REGISTRATION_CLAIM', claim: { ...CLAIM, authorizationDigest: d('other') } }], 'registration_claim_mismatch:authorization', 'BEFORE_START_GRANT'],
    ['claim with an empty text', [...PRE, { kind: 'REGISTRATION_CLAIM', claim: { ...CLAIM, claimText: '' } }], 'registration_claim_text_invalid', 'BEFORE_START_GRANT'],
    ['claim without text', [...PRE, { kind: 'REGISTRATION_CLAIM', claim: { ...RUN } }], 'start_event_field_invalid:registration_claim.claim.keys_invalid', 'BEFORE_START_GRANT'],
    ['a claim before 01', [...PRE.slice(0, 5), { kind: 'REGISTRATION_CLAIM', claim: CLAIM }], 'start_protocol_event_out_of_order', 'BEFORE_START_GRANT'],
    ['crash while awaiting the claim', [...PRE, { kind: 'CRASH_DETECTED' }], 'watchdog_crash_detected', 'BEFORE_START_GRANT'],
    ['crash after the grant', [...PRE, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }, GRANT_OK, { kind: 'CRASH_DETECTED' }], 'watchdog_crash_detected', 'AFTER_START_GRANT'],
    ['timeout awaiting the claim', [...PRE, { kind: 'TIMEOUT', what: 'registration_claim' }], 'start_protocol_timeout', 'BEFORE_START_GRANT'],
    ['authorization not verified', [{ kind: 'AUTH_VERIFIED', ok: false }], 'auth_verified_failed', 'BEFORE_START_GRANT'],
    ['an unknown event', [...PRE, { kind: 'RESUME' }], 'start_protocol_event_out_of_order', 'BEFORE_START_GRANT'],
    ['a persistence answer outside its form', [...PRE.slice(0, 2), { kind: 'CONSUMED', persistence: 'MAYBE' }], 'persistence_answer_invalid', 'BEFORE_START_GRANT'],
  ];
  for (const [name, events, rule, phase] of cases) {
    const r = drive(events).last;
    assert.equal(r.status, 'HUMAN_GATE', name); assert.ok(r.rules.includes(rule), `${name}: ${r.rules}`); assert.equal(r.state!.gatePhase, phase, name);
    // Terminal: every further event stays the gate and asks for nothing new (each gate state is stepped once).
    let cur = r.state;
    for (const e of [{ kind: 'REGISTRATION_WAIT_STARTED' }, { kind: 'MONITORING_STARTED' }, GRANT_OK, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }]) {
      const n = stepWatchdogStart(cur, e);
      assert.equal(n.status, 'HUMAN_GATE', `${name} then ${e.kind}`); assert.ok(!n.actions.some((a) => a.kind === 'WRITE_START_DECISION' || a.kind === 'WRITE_HUMAN_GATE_99'), name);
      cur = n.state;
    }
    // The old gate state replayed: refused, nothing asked for.
    const replay = stepWatchdogStart(r.state, GRANT_OK);
    assert.equal(replay.status, 'REFUSED', name); assert.deepEqual([...replay.rules], ['start_state_already_consumed', 'human_gate_terminal']); assert.deepEqual(replay.actions, []);
  }
  // The gate's own decision write failing: the operator is told; the state stays the gate.
  const gated = drive([...PRE, { kind: 'GATE', reasons: ['x_gate'] }]).last;
  const failed = stepWatchdogStart(gated.state, { kind: 'START_DECISION_WRITTEN', decision: 'BEFORE_START_GRANT_GATE', persistence: 'UNKNOWN' });
  assert.equal(failed.status, 'HUMAN_GATE'); assert.ok(failed.rules.includes('gate_decision_not_persisted')); assert.deepEqual(failed.actions.map((a) => a.kind), ['OPERATOR_NOTICE']);
});

test('B2-P3-B watchdog: PRODUCTION and invalid inputs are refused; a state not issued here is refused (no forged state can be driven)', () => {
  assert.deepEqual([...startWatchdogProtocol('PRODUCTION', RUN).rules], ['production_start_protocol_not_bound']);
  assert.equal(startWatchdogProtocol('PRODUCTION', RUN).state, undefined);
  assert.equal(startWatchdogProtocol('STAGING', RUN).status, 'REFUSED');
  assert.equal(startWatchdogProtocol('TEST', { ...RUN, nonceDigest: 'x' }).status, 'REFUSED');
  const ok = drive(PRE).last;
  const forged = { ...ok.state } as WatchdogStartState;
  assert.equal(isIssuedWatchdogStartState(forged), false);
  assert.deepEqual([...stepWatchdogStart(forged, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }).rules], ['start_state_not_issued']);
  assert.deepEqual([...stepWatchdogStart({ ...ok.state, origin: 'PRODUCTION' }, { kind: 'MONITORING_STARTED' }).rules], ['start_state_not_issued']);
});

// --- Runner ---------------------------------------------------------------------------------------------------------
const a01 = h01();
const g02 = h02grant(a01);
function runner(events: readonly Record<string, unknown>[]) {
  let s = startRunnerProtocol('TEST', EXPECT);
  const steps = [s];
  for (const e of events) { s = stepRunnerStart(s.state, e); steps.push(s); }
  return { steps, last: s };
}
const R_OK: Record<string, unknown>[] = [
  { kind: 'AUTH_VERIFIED', ok: true }, { kind: 'HANDOFF_READ', files: [a01] }, { kind: 'REGISTRY_READ', consumedNonceDigests: [d('older-nonce')] },
  { kind: 'REGISTERED', persistence: 'PERSISTED_PER_PORT' }, { kind: 'HANDOFF_READ', files: [a01, g02] }, { kind: 'HANDOFF_READ', files: [a01, g02] },
];

test('B2-P3-B runner: the normal path ends in START_ELIGIBLE_TEST_ONLY, which is never a permission to start; PRODUCTION is refused', () => {
  const { steps, last } = runner(R_OK);
  assert.deepEqual(steps.map((x) => x.state?.phase), ['IDLE', 'AUTH_VERIFIED', 'HANDOFF_01_VERIFIED', 'HANDOFF_01_VERIFIED', 'REGISTERED_TEST_ONLY', 'START_DECISION_VERIFIED', 'START_ELIGIBLE_TEST_ONLY']);
  assert.equal(last.status, 'ADVANCED'); assert.ok(last.rules.includes('start_eligible_test_only_not_a_start_permission'));
  for (const s of steps) { assert.equal(s.startAllowed, false); assert.equal(s.startRaceWithLaterGate, 'NOT_PROVEN'); assert.equal(s.authenticity, 'NOT_PROVEN'); }
  assert.deepEqual([...startRunnerProtocol('PRODUCTION', EXPECT).rules], ['production_start_protocol_not_bound', 'production_start_not_allowed']);
  assert.equal(startRunnerProtocol('PRODUCTION', EXPECT).state, undefined);
  assert.equal(stepRunnerStart(last.state, { kind: 'HANDOFF_READ', files: [a01, g02] }).status, 'REFUSED', 'eligibility is terminal: no further step');
});

test('B2-P3-B runner: every unmet condition refuses with its reason (missing 01 / 02, gate decision, gate after grant, replayed nonce, unknown registration, invalid records, other run / nonce / authorization / boot session, crash, timeout, order)', () => {
  const gate02 = h02gate(a01);
  const cases: [string, Record<string, unknown>[], string][] = [
    ['01 absent', [R_OK[0]!, { kind: 'HANDOFF_READ', files: [] }], 'handoff_01_absent'],
    ['01 torn', [R_OK[0]!, { kind: 'HANDOFF_READ', files: [{ name: a01.name, text: a01.text.slice(0, 30) }] }], 'handoff_record_torn'],
    ['02 already there before registration', [R_OK[0]!, { kind: 'HANDOFF_READ', files: [a01, g02] }], 'handoff_not_watch_started_only'],
    ['01 of another nonce (replay)', [R_OK[0]!, { kind: 'HANDOFF_READ', files: [h01({ ...BINDING, nonceDigest: d('nonce-0') })] }], 'handoff_replay_or_foreign_record'],
    ['01 of another boot session', [R_OK[0]!, { kind: 'HANDOFF_READ', files: [h01({ ...BINDING, bootSessionId: '00000000-1111-2222-3333-444444444444' })] }], 'handoff_binding_mismatch:boot_session'],
    ['nonce already in the registry (replay)', [R_OK[0]!, R_OK[1]!, { kind: 'REGISTRY_READ', consumedNonceDigests: [BINDING.nonceDigest] }], 'registry_nonce_already_consumed'],
    ['duplicate nonces in the registry', [R_OK[0]!, R_OK[1]!, { kind: 'REGISTRY_READ', consumedNonceDigests: [d('x'), d('x')] }], 'registry_duplicate_nonce'],
    ['registration without the registry reading', [R_OK[0]!, R_OK[1]!, { kind: 'REGISTERED', persistence: 'PERSISTED_PER_PORT' }], 'registry_not_read_before_registration'],
    ['registration persistence unknown', [R_OK[0]!, R_OK[1]!, R_OK[2]!, { kind: 'REGISTERED', persistence: 'UNKNOWN' }], 'registration_persistence_unknown'],
    ['registration failed', [R_OK[0]!, R_OK[1]!, R_OK[2]!, { kind: 'REGISTERED', persistence: 'FAILED' }], 'registration_not_persisted'],
    ['02 absent', [...R_OK.slice(0, 4), { kind: 'HANDOFF_READ', files: [a01] }], 'start_decision_absent'],
    ['02 is the gate', [...R_OK.slice(0, 4), { kind: 'HANDOFF_READ', files: [a01, gate02] }], 'start_decision_is_gate'],
    ['99 after the grant', [...R_OK.slice(0, 4), { kind: 'HANDOFF_READ', files: [a01, g02, h99(g02, 'AFTER_START_GRANT')] }], 'human_gate_after_start_grant'],
    ['99 appears before eligibility', [...R_OK.slice(0, 5), { kind: 'HANDOFF_READ', files: [a01, g02, h99(g02, 'AFTER_START_GRANT')] }], 'start_decision_changed_or_gated'],
    ['02 partial', [...R_OK.slice(0, 4), { kind: 'HANDOFF_READ', files: [a01, { name: g02.name, text: g02.text.slice(0, -1) }] }], 'handoff_record_torn'],
    ['02 with a broken prev', [...R_OK.slice(0, 4), { kind: 'HANDOFF_READ', files: [a01, h02grant(h01({ ...BINDING, watchdogSession: 'c'.repeat(32) }))] }], 'handoff_prev_mismatch'],
    ['two 02', [...R_OK.slice(0, 4), { kind: 'HANDOFF_READ', files: [a01, g02, gate02] }], 'handoff_record_duplicated'],
    ['02 of another authorization', [...R_OK.slice(0, 4), { kind: 'HANDOFF_READ', files: [a01, h02grant(a01, { ...BINDING, authorizationDigest: d('authorization-0') })] }], 'handoff_binding_mismatch:authorization'],
    ['runner crash', [R_OK[0]!, R_OK[1]!, { kind: 'CRASH_DETECTED' }], 'runner_crash_detected'],
    ['timeout', [R_OK[0]!, { kind: 'TIMEOUT', what: 'handoff_01' }], 'runner_start_protocol_timeout'],
    ['authorization not verified', [{ kind: 'AUTH_VERIFIED', ok: false }], 'runner_authorization_not_verified'],
    ['out of order', [{ kind: 'REGISTERED', persistence: 'PERSISTED_PER_PORT' }], 'runner_event_out_of_order'],
    ['registry read twice', [R_OK[0]!, R_OK[1]!, R_OK[2]!, R_OK[2]!], 'registry_read_twice'],
  ];
  for (const [name, events, rule] of cases) {
    const r = runner(events).last;
    assert.equal(r.status, 'REFUSED', name); assert.ok(r.rules.includes(rule), `${name}: ${r.rules}`); assert.equal(r.startAllowed, false);
    const n = stepRunnerStart(r.state, { kind: 'HANDOFF_READ', files: [a01, g02] });
    assert.equal(n.status, 'REFUSED', `${name}: refused is terminal`); assert.ok(n.rules.includes('runner_refused_terminal'));
  }
  assert.deepEqual([...stepRunnerStart({ origin: 'TEST', phase: 'START_DECISION_VERIFIED', expected: EXPECT, registryChecked: true, reasons: [] }, { kind: 'HANDOFF_READ', files: [a01, g02] }).rules], ['start_state_not_issued']);
  assert.equal(startRunnerProtocol('TEST', { ...EXPECT, bootSessionId: 'x' }).status, 'REFUSED');
});

test('B2-P3-B race model: whatever the order of a gate and a grant in W, R never becomes eligible from a gate decision; a gate after the grant is recorded as AFTER_START_GRANT (it does not stop anything)', () => {
  // Order 1: the gate first. The decision slot holds the gate; R reads 02 = gate and refuses.
  const g = drive([...PRE, { kind: 'GATE', reasons: ['heartbeat_absent'] }]).last;
  assert.equal((g.actions[0] as { decision: string }).decision, 'BEFORE_START_GRANT_GATE');
  assert.ok(runner([...R_OK.slice(0, 4), { kind: 'HANDOFF_READ', files: [a01, h02gate(a01)] }]).last.rules.includes('start_decision_is_gate'));
  // Order 2: the grant first, the gate later. The slot holds the grant; the gate is 99 AFTER_START_GRANT; R, if it reads after
  // 99, refuses; if it read before, it is eligible and the later gate does not stop it (NOT_PROVEN, human supervision).
  const m = drive([...PRE, { kind: 'REGISTRATION_CLAIM', claim: CLAIM }, GRANT_OK, { kind: 'MONITORING_STARTED' }]).last;
  const after = stepWatchdogStart(m.state, { kind: 'GATE', reasons: ['heartbeat_stalled'] });
  assert.equal((after.actions[0] as { phase: string }).phase, 'AFTER_START_GRANT');
  assert.ok(runner([...R_OK.slice(0, 5), { kind: 'HANDOFF_READ', files: [a01, g02, h99(g02, 'AFTER_START_GRANT')] }]).last.rules.includes('start_decision_changed_or_gated'));
  const eligible = runner(R_OK).last;
  assert.equal(eligible.state!.phase, 'START_ELIGIBLE_TEST_ONLY'); assert.equal(eligible.startRaceWithLaterGate, 'NOT_PROVEN'); assert.equal(eligible.startAllowed, false);
});

// --- HD-0036-B2-P3-B-A1: single use of issued states, the gate record after 02, closed event schemas --------------------
const CLAIM_EVENT = { kind: 'REGISTRATION_CLAIM', claim: CLAIM };
const awaiting = () => drive(PRE).last.state!;
const kindsOf = (x: WatchdogStep) => x.actions.map((a) => `${a.kind}:${(a as { decision?: string; phase?: string; notice?: string }).decision ?? (a as { phase?: string }).phase ?? (a as { notice?: string }).notice}`);

test('B2-P3-B-A1 watchdog: one issued state is stepped once; a second step (the same grant again, a gate, an old state after a gate) is REFUSED start_state_already_consumed and asks for nothing', () => {
  // The same state asking for the grant twice.
  const w = awaiting();
  const grant = stepWatchdogStart(w, CLAIM_EVENT);
  assert.deepEqual(kindsOf(grant), ['WRITE_START_DECISION:START_GRANT']);
  assert.equal(isConsumedWatchdogStartState(w), true); assert.equal(isConsumedWatchdogStartState(grant.state), false);
  const again = stepWatchdogStart(w, CLAIM_EVENT);
  assert.equal(again.status, 'REFUSED'); assert.deepEqual([...again.rules], ['start_state_already_consumed']); assert.deepEqual(again.actions, []); assert.equal(again.state, undefined);
  // The grant and a gate before the grant from the same state: the second is refused (never both decisions).
  const gateFromSame = stepWatchdogStart(w, { kind: 'GATE', reasons: ['heartbeat_absent'] });
  assert.equal(gateFromSame.status, 'REFUSED'); assert.deepEqual(gateFromSame.actions, []);
  // The other order: a gate first, then the grant from the same (old) state.
  const w2 = awaiting();
  const gate = stepWatchdogStart(w2, { kind: 'GATE', reasons: ['heartbeat_absent'] });
  assert.deepEqual(kindsOf(gate), ['WRITE_START_DECISION:BEFORE_START_GRANT_GATE', 'OPERATOR_NOTICE:HUMAN_GATE_DECIDED']);
  const oldGrant = stepWatchdogStart(w2, CLAIM_EVENT);
  assert.equal(oldGrant.status, 'REFUSED'); assert.deepEqual(oldGrant.actions, []); assert.ok(oldGrant.rules.includes('start_state_already_consumed'));
  // Any older state of the chain is refused too (replay of a state before the gate).
  const { steps } = drive([...PRE, { kind: 'GATE', reasons: ['x_gate'] }]);
  for (const old of steps.slice(0, -1)) {
    const r = stepWatchdogStart(old.state, CLAIM_EVENT);
    assert.equal(r.status, 'REFUSED'); assert.deepEqual(r.actions, []); assert.deepEqual([...r.rules], ['start_state_already_consumed']);
  }
  // The decision write answer entry checks once, too: the grant's answer through it advances; a second answer is refused.
  const g = stepWatchdogStart(awaiting(), CLAIM_EVENT);
  const ans = stepWatchdogStartDecisionWritten(g.state, GRANT_OK);
  assert.equal(ans.status, 'ADVANCED'); assert.equal(ans.state!.phase, 'START_DECISION_GRANTED'); assert.equal(ans.state!.decision02, 'PERSISTED_PER_PORT');
  assert.deepEqual([...stepWatchdogStartDecisionWritten(g.state, GRANT_OK).rules], ['start_state_already_consumed']);
  assert.deepEqual([...stepWatchdogStart(g.state, GRANT_OK).rules], ['start_state_already_consumed']);
  // Disclosure: an in-memory constraint of this process; per-run exclusivity (restart, another process) is not proven.
  assert.equal(START_STATE_LINEARITY, 'IN_MEMORY_SINGLE_PROCESS_ONLY');
  for (const x of [grant, again, gate, ans]) { assert.equal(x.linearity, 'IN_MEMORY_SINGLE_PROCESS_ONLY'); assert.equal(x.perRunExclusivity, 'NOT_PROVEN'); assert.equal(x.decision02ReadBack, 'NOT_CONNECTED'); }
  // A second protocol for the same run is a separate chain: single use does not make the run exclusive (NOT_PROVEN).
  assert.equal(startWatchdogProtocol('TEST', RUN).status, 'ADVANCED');
});

test('B2-P3-B-A1 watchdog: the normal serial path is unaffected by single use (each step consumes its input once, also through the delegated decision answer)', () => {
  const { steps, last } = drive([...PRE, CLAIM_EVENT, GRANT_OK, { kind: 'MONITORING_STARTED' }]);
  assert.ok(steps.every((x) => x.status === 'ADVANCED'), steps.map((x) => x.rules).join('|'));
  assert.equal(last.state!.phase, 'MONITORING'); assert.equal(last.state!.decision02, 'PERSISTED_PER_PORT'); assert.equal(last.gateDecided, false); assert.equal(last.gateRecord, 'NO_GATE');
  for (const x of steps.slice(0, -1)) assert.equal(isConsumedWatchdogStartState(x.state), true);
  assert.equal(isConsumedWatchdogStartState(last.state), false);
});

test('B2-P3-B-A1/A2 watchdog: a grant write FAILED or UNKNOWN (distinct causes; 02 absent, partial or complete) is the gate AFTER_START_GRANT without a 99, HUMAN_GATE_RECORD_NOT_PERSISTED and the possible grant / gate conflict; terminal, nothing retried', () => {
  const cases: [Persistence, string, string, string][] = [
    ['FAILED', 'WRITE_FAILED_PER_PORT', 'start_grant_not_persisted', 'start_decision_02_write_failed_gate_not_recordable'],
    ['UNKNOWN', 'WRITE_UNKNOWN_PER_PORT', 'start_grant_persistence_unknown', 'start_decision_02_write_unknown_gate_not_recordable'],
  ];
  for (const [p, d02, cause, record] of cases) {
    const r = drive([...PRE, CLAIM_EVENT, { kind: 'START_DECISION_WRITTEN', decision: 'START_GRANT', persistence: p }]).last;
    assert.equal(r.status, 'HUMAN_GATE', p); assert.equal(r.state!.gatePhase, 'AFTER_START_GRANT', p); assert.equal(r.state!.decision02, d02, p);
    assert.deepEqual(kindsOf(r), ['OPERATOR_NOTICE:HUMAN_GATE_DECIDED', 'OPERATOR_NOTICE:HUMAN_GATE_RECORD_NOT_PERSISTED', 'OPERATOR_NOTICE:START_GRANT_GATE_CONFLICT_UNRESOLVED'], p);
    // FAILED does not prove absence: for both causes 02 may be absent, partial or complete; no reader confirms either.
    assert.equal(r.decision02Existence, 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE', p); assert.equal(r.decision02ReadBack, 'NOT_CONNECTED', p);
    assert.equal(r.grantGateConflict, 'POSSIBLE_UNRESOLVED', p); assert.ok(r.rules.includes('start_decision_02_existence_unproven'), p);
    assert.ok(r.rules.includes(cause) && r.rules.includes(record) && r.rules.includes('human_gate_record_not_persisted'), `${p}: ${r.rules}`);
    assert.equal(r.gateDecided, true, p); assert.equal(r.gateRecord, 'NOT_PERSISTED', p);
    // A later gate, crash or 99 answer asks for nothing (no 99, no retry of 02).
    let cur = r.state;
    for (const e of [{ kind: 'GATE', reasons: ['heartbeat_stalled'] }, { kind: 'CRASH_DETECTED' }, { kind: 'HUMAN_GATE_WRITTEN', persistence: 'PERSISTED_PER_PORT' }, GRANT_OK]) {
      const n = stepWatchdogStart(cur, e);
      assert.equal(n.status, 'HUMAN_GATE', `${p} then ${e.kind}`); assert.deepEqual(n.actions, [], `${p} then ${e.kind}`); assert.equal(n.gateRecord, 'NOT_PERSISTED');
      cur = n.state;
    }
  }
  // A gate while the grant write is unanswered (02 cannot be verified), and the grant's answer arriving after the gate.
  const asked = drive([...PRE, CLAIM_EVENT]).last;
  const gate = stepWatchdogStart(asked.state, { kind: 'GATE', reasons: ['heartbeat_stalled'] });
  assert.equal(gate.state!.decision02, 'REQUESTED_ANSWER_PENDING'); assert.ok(!gate.actions.some((a) => a.kind === 'WRITE_HUMAN_GATE_99' || a.kind === 'WRITE_START_DECISION'));
  assert.ok(gate.rules.includes('start_decision_02_unconfirmed_gate_not_recordable'));
  const late = stepWatchdogStart(gate.state, GRANT_OK);
  assert.equal(late.status, 'HUMAN_GATE'); assert.deepEqual(kindsOf(late), ['OPERATOR_NOTICE:START_GRANT_GATE_CONFLICT_UNRESOLVED']); assert.equal(late.state!.decision02, 'PERSISTED_PER_PORT'); assert.equal(late.gateRecord, 'NOT_PERSISTED');
  assert.ok(late.rules.includes('start_grant_answer_after_gate'));
  const lateAgain = stepWatchdogStart(late.state, GRANT_OK);
  assert.ok(lateAgain.rules.includes('start_decision_answer_unexpected')); assert.deepEqual(lateAgain.actions, []);
});

test('B2-P3-B-A1 watchdog: the normal Human Gate: decided and recorded are separate; 02 gate and 99 answers are taken once; a failed record tells the operator', () => {
  // Before the grant: 02 BEFORE_START_GRANT_GATE asked, then answered.
  const g = drive([...PRE, { kind: 'GATE', reasons: ['heartbeat_absent'] }]).last;
  assert.equal(g.gateDecided, true); assert.equal(g.gateRecord, 'REQUESTED_02_BEFORE_START_GRANT_GATE'); assert.equal(g.state!.decision02, 'REQUESTED_ANSWER_PENDING');
  const ok = stepWatchdogStart(g.state, { kind: 'START_DECISION_WRITTEN', decision: 'BEFORE_START_GRANT_GATE', persistence: 'PERSISTED_PER_PORT' });
  assert.equal(ok.status, 'HUMAN_GATE'); assert.equal(ok.gateRecord, 'PERSISTED_PER_PORT'); assert.deepEqual(ok.actions, []); assert.ok(ok.rules.includes('human_gate_open'));
  assert.equal(ok.decision02ReadBack, 'NOT_CONNECTED');
  const twice = stepWatchdogStart(ok.state, { kind: 'START_DECISION_WRITTEN', decision: 'BEFORE_START_GRANT_GATE', persistence: 'FAILED' });
  assert.ok(twice.rules.includes('start_decision_answer_unexpected')); assert.equal(twice.gateRecord, 'PERSISTED_PER_PORT'); assert.deepEqual(twice.actions, []);
  for (const p of ['FAILED', 'UNKNOWN'] as const) {
    const bad = stepWatchdogStart(drive([...PRE, { kind: 'GATE', reasons: ['heartbeat_absent'] }]).last.state, { kind: 'START_DECISION_WRITTEN', decision: 'BEFORE_START_GRANT_GATE', persistence: p });
    assert.equal(bad.gateRecord, 'NOT_PERSISTED', p); assert.deepEqual(kindsOf(bad), ['OPERATOR_NOTICE:HUMAN_GATE_RECORD_NOT_PERSISTED'], p); assert.ok(bad.rules.includes('gate_decision_not_persisted'), p);
  }
  // After a persisted grant: 99 asked, then answered.
  const m = drive([...PRE, CLAIM_EVENT, GRANT_OK, { kind: 'MONITORING_STARTED' }, { kind: 'GATE', reasons: ['heartbeat_stalled'] }]).last;
  assert.deepEqual(kindsOf(m), ['WRITE_HUMAN_GATE_99:AFTER_START_GRANT', 'OPERATOR_NOTICE:HUMAN_GATE_DECIDED']); assert.equal(m.gateRecord, 'REQUESTED_99');
  const rec = stepWatchdogStart(m.state, { kind: 'HUMAN_GATE_WRITTEN', persistence: 'PERSISTED_PER_PORT' });
  assert.equal(rec.gateRecord, 'PERSISTED_PER_PORT'); assert.deepEqual(rec.actions, []);
  assert.ok(stepWatchdogStart(rec.state, { kind: 'HUMAN_GATE_WRITTEN', persistence: 'PERSISTED_PER_PORT' }).rules.includes('human_gate_answer_unexpected'));
  const m2 = drive([...PRE, CLAIM_EVENT, GRANT_OK, { kind: 'GATE', reasons: ['heartbeat_stalled'] }]).last;
  const lost = stepWatchdogStart(m2.state, { kind: 'HUMAN_GATE_WRITTEN', persistence: 'UNKNOWN' });
  assert.equal(lost.gateRecord, 'NOT_PERSISTED'); assert.deepEqual(kindsOf(lost), ['OPERATOR_NOTICE:HUMAN_GATE_RECORD_NOT_PERSISTED']); assert.equal(lost.gateDecided, true);
  // A 99 answer outside the gate is out of order.
  assert.ok(drive([...PRE, { kind: 'HUMAN_GATE_WRITTEN', persistence: 'PERSISTED_PER_PORT' }]).last.rules.includes('start_protocol_event_out_of_order'));
});

// One valid example per event kind (closed schemas).
const W_EVENTS: Record<string, unknown>[] = [
  { kind: 'AUTH_VERIFIED', ok: true }, { kind: 'FACTS_COLLECTED', ok: true }, { kind: 'CONSUMED', persistence: 'PERSISTED_PER_PORT' }, { kind: 'LIFECYCLE_CREATED', persistence: 'PERSISTED_PER_PORT' },
  { kind: 'WATCH_STARTED_PERSISTED', persistence: 'PERSISTED_PER_PORT' }, { kind: 'HANDOFF_01_PERSISTED', persistence: 'PERSISTED_PER_PORT' }, { kind: 'HUMAN_GATE_WRITTEN', persistence: 'PERSISTED_PER_PORT' },
  { kind: 'REGISTRATION_WAIT_STARTED' }, CLAIM_EVENT, GRANT_OK, { kind: 'MONITORING_STARTED' }, { kind: 'GATE', reasons: ['x_gate'] }, { kind: 'TIMEOUT', what: 'registration_claim' }, { kind: 'CRASH_DETECTED' },
];
const R_EVENTS: Record<string, unknown>[] = [
  { kind: 'AUTH_VERIFIED', ok: true }, { kind: 'HANDOFF_READ', files: [] }, { kind: 'REGISTRY_READ', consumedNonceDigests: [] }, { kind: 'REGISTERED', persistence: 'PERSISTED_PER_PORT' },
  { kind: 'CRASH_DETECTED' }, { kind: 'TIMEOUT', what: 'handoff_01' },
];
const WRONG: Record<string, unknown> = { ok: 'true', persistence: 'MAYBE', claim: 'claim', decision: 'GRANT', reasons: 'x_gate', what: 'Bad What', files: 'x', consumedNonceDigests: ['nonce'] };

test('B2-P3-B-A1 closed event schemas: an unknown key, a missing key, a wrong type, a field of another event and an invalid nested claim are the Human Gate (W) or a refusal (R) with their rules', () => {
  const wGate = (e: unknown, rule: string, label: string) => {
    const r = stepWatchdogStart(startWatchdogProtocol('TEST', RUN).state, e);
    assert.equal(r.status, 'HUMAN_GATE', label); assert.ok(r.rules.includes(rule), `${label}: ${r.rules}`); assert.ok(!r.actions.some((a) => a.kind !== 'OPERATOR_NOTICE'), label);
  };
  const rRefuse = (e: unknown, rule: string, label: string) => {
    const r = stepRunnerStart(startRunnerProtocol('TEST', EXPECT).state, e);
    assert.equal(r.status, 'REFUSED', label); assert.ok(r.rules.includes(rule), `${label}: ${r.rules}`);
  };
  for (const [check, events, prefix] of [[wGate, W_EVENTS, 'start'], [rRefuse, R_EVENTS, 'runner']] as const) {
    for (const ev of events) {
      const k = (ev.kind as string).toLowerCase();
      check({ ...ev, unknownKey: 1 }, `${prefix}_event_keys_invalid:${k}`, `${ev.kind} unknown key`);
      check({ ...ev, ...(Object.hasOwn(ev, 'persistence') ? { ok: true } : { persistence: 'PERSISTED_PER_PORT' }) }, `${prefix}_event_keys_invalid:${k}`, `${ev.kind} field of another event`);
      for (const f of Object.keys(ev).filter((x) => x !== 'kind')) {
        const { [f]: _drop, ...missing } = ev;
        check(missing, `${prefix}_event_keys_invalid:${k}`, `${ev.kind} missing ${f}`);
        const rule = f === 'persistence' ? 'persistence_answer_invalid' : f === 'consumedNonceDigests' ? 'registry_reading_invalid' : `${prefix}_event_field_invalid:${k}.${f.toLowerCase()}`;
        check({ ...ev, [f]: WRONG[f] }, rule, `${ev.kind} wrong ${f}`);
      }
    }
    check({ kind: 'RESUME' }, `${prefix}_event_kind_unknown`, 'unknown kind');
    check({ ok: true }, `${prefix}_event_kind_unknown`, 'no kind');
    check(null, `${prefix}_event_not_plain_data`, 'null');
    check([{ kind: 'CRASH_DETECTED' }], `${prefix}_event_not_plain_data`, 'array');
  }
  // The nested claim: a closed record of four strings.
  const nested: [unknown, string][] = [
    [{ ...CLAIM, extra: { nested: true } }, 'start_event_field_invalid:registration_claim.claim.keys_invalid'],
    [{ runId: CLAIM.runId, nonceDigest: CLAIM.nonceDigest, authorizationDigest: CLAIM.authorizationDigest }, 'start_event_field_invalid:registration_claim.claim.keys_invalid'],
    [{ ...CLAIM, claimText: 1 }, 'start_event_field_invalid:registration_claim.claim.claimtext_invalid'],
    [{ ...CLAIM, runId: ['rp-ctl-plain-0001'] }, 'start_event_field_invalid:registration_claim.claim.runid_invalid'],
    [{ ...CLAIM, nonceDigest: null }, 'start_event_field_invalid:registration_claim.claim.noncedigest_invalid'],
    [{ ...CLAIM, authorizationDigest: { d: 1 } }, 'start_event_field_invalid:registration_claim.claim.authorizationdigest_invalid'],
    [[CLAIM], 'start_event_field_invalid:registration_claim.claim'],
  ];
  for (const [claim, rule] of nested) {
    const r = stepWatchdogStart(awaiting(), { kind: 'REGISTRATION_CLAIM', claim });
    assert.equal(r.status, 'HUMAN_GATE', rule); assert.ok(r.rules.includes(rule), `${rule}: ${r.rules}`);
    assert.ok(!r.actions.some((a) => a.kind === 'WRITE_START_DECISION' && (a as { decision: string }).decision === 'START_GRANT'), rule);
  }
  // The repro of P2: unknown keys at both levels never become a grant.
  const odd = stepWatchdogStart(awaiting(), { kind: 'REGISTRATION_CLAIM', claim: { ...CLAIM, extra: { nested: true } }, unknownKey: 1 });
  assert.equal(odd.status, 'HUMAN_GATE'); assert.ok(odd.rules.includes('start_event_keys_invalid:registration_claim'));
  // In the gate: an invalid event keeps the gate (terminal) and names its rule.
  const g = drive([...PRE, { kind: 'GATE', reasons: ['x_gate'] }]).last;
  const inGate = stepWatchdogStart(g.state, { kind: 'START_DECISION_WRITTEN', decision: 'BEFORE_START_GRANT_GATE', persistence: 'PERSISTED_PER_PORT', extra: 1 });
  assert.equal(inGate.status, 'HUMAN_GATE'); assert.ok(inGate.rules.includes('human_gate_terminal') && inGate.rules.includes('start_event_keys_invalid:start_decision_written'));
  assert.equal(inGate.gateRecord, 'REQUESTED_02_BEFORE_START_GRANT_GATE'); assert.deepEqual(inGate.actions, []);
  // The runner's file list: closed records of a name and a text.
  for (const files of [[{ name: 'x', text: 'y', extra: 1 }], [{ name: 'x' }], [{ name: 1, text: 'y' }], [null]])
    assert.ok(stepRunnerStart(runner([R_OK[0]!]).last.state, { kind: 'HANDOFF_READ', files }).rules.includes('runner_event_field_invalid:handoff_read.files'));
});

test('B2-P3-B-A1 runner: an old Runner state reused is refused; the refusal and eligibility stay terminal on fresh states; the normal path and PRODUCTION refusal are unchanged', () => {
  const r0 = startRunnerProtocol('TEST', EXPECT).state;
  const r1 = stepRunnerStart(r0, R_OK[0]);
  assert.equal(r1.status, 'ADVANCED'); assert.equal(isConsumedRunnerStartState(r0), true);
  const r1b = stepRunnerStart(r0, R_OK[0]);
  assert.equal(r1b.status, 'REFUSED'); assert.deepEqual([...r1b.rules], ['start_state_already_consumed']); assert.equal(r1b.state, undefined);
  // An old state after a refusal: refused (the refusal is not bypassed by stepping the state before it).
  const a = stepRunnerStart(r1.state, { kind: 'HANDOFF_READ', files: [] });
  assert.equal(a.status, 'REFUSED'); assert.ok(a.rules.includes('handoff_01_absent'));
  assert.deepEqual([...stepRunnerStart(r1.state, { kind: 'HANDOFF_READ', files: [a01] }).rules], ['start_state_already_consumed']);
  const t1 = stepRunnerStart(a.state, R_OK[1]);
  assert.ok(t1.rules.includes('runner_refused_terminal')); assert.deepEqual([...stepRunnerStart(a.state, R_OK[1]).rules], ['start_state_already_consumed']);
  assert.ok(stepRunnerStart(t1.state, R_OK[1]).rules.includes('runner_refused_terminal'));
  // Every state of the normal path is used once; the eligible one is terminal; an older one cannot be stepped again.
  const { steps, last } = runner(R_OK);
  assert.equal(last.state!.phase, 'START_ELIGIBLE_TEST_ONLY'); assert.equal(last.linearity, 'IN_MEMORY_SINGLE_PROCESS_ONLY'); assert.equal(last.perRunExclusivity, 'NOT_PROVEN');
  for (const x of steps.slice(0, -1)) assert.deepEqual([...stepRunnerStart(x.state, { kind: 'HANDOFF_READ', files: [a01, g02] }).rules], ['start_state_already_consumed']);
  assert.equal(startRunnerProtocol('PRODUCTION', EXPECT).status, 'REFUSED'); assert.equal(startWatchdogProtocol('PRODUCTION', RUN).status, 'REFUSED');
});

// --- HD-0036-B2-P3-B-A2: the late grant after a Human Gate, and what a FAILED / UNKNOWN 02 can leave behind --------------
// A fake handoff directory: the test applies W's write actions to an in-memory list as a port would (nothing is written).
// `left` is what the fake port leaves for a grant write: the complete 02, a partial 02 or nothing.
function fakeRun(answer: Persistence, left: 'COMPLETE' | 'PARTIAL' | 'NONE', gateBeforeAnswer: boolean) {
  const disk: HandoffFile[] = [];
  const apply = (x: WatchdogStep) => {
    for (const a of x.actions) {
      if (a.kind === 'WRITE_START_DECISION' && a.decision === 'START_GRANT') {
        const g = h02grant(disk[0]!);
        if (left === 'COMPLETE') disk.push(g); else if (left === 'PARTIAL') disk.push({ name: g.name, text: g.text.slice(0, 60) });
      }
      assert.notEqual(a.kind, 'WRITE_HUMAN_GATE_99', 'no 99 is written for an unconfirmed or late grant');
    }
    return x;
  };
  let w = drive(PRE).last;
  disk.push(h01()); // 01 persisted per port
  w = apply(stepWatchdogStart(w.state, CLAIM_EVENT));
  const steps: WatchdogStep[] = [];
  if (gateBeforeAnswer) { w = apply(stepWatchdogStart(w.state, { kind: 'GATE', reasons: ['heartbeat_stalled'] })); steps.push(w); }
  w = apply(stepWatchdogStart(w.state, { kind: 'START_DECISION_WRITTEN', decision: 'START_GRANT', persistence: answer }));
  steps.push(w);
  // The Runner reads the same fake directory (it never sees W's state).
  const r = runner([R_OK[0]!, { kind: 'HANDOFF_READ', files: [disk[0]!] }, R_OK[2]!, R_OK[3]!, { kind: 'HANDOFF_READ', files: [...disk] }, { kind: 'HANDOFF_READ', files: [...disk] }]).last;
  return { w, r, disk, steps };
}

test('B2-P3-B-A2 integration fake: a grant asked for, the Human Gate decided before its answer, then PERSISTED: W stays the gate with the unresolved conflict while R, reading 01 and 02 only, is START_ELIGIBLE_TEST_ONLY (no start permission)', () => {
  const { w, r, disk, steps } = fakeRun('PERSISTED_PER_PORT', 'COMPLETE', true);
  // The Watchdog: the gate is decided, its record is not persistable, the late grant does not release it.
  const [gate] = steps;
  assert.equal(gate!.status, 'HUMAN_GATE'); assert.equal(gate!.grantGateConflict, 'POSSIBLE_UNRESOLVED');
  assert.equal(w.status, 'HUMAN_GATE'); assert.equal(w.state!.phase, 'HUMAN_GATE'); assert.equal(w.gateDecided, true); assert.equal(w.humanGateRelease, 'NONE');
  assert.equal(w.grantGateConflict, 'UNRESOLVED_LATE_GRANT_PERSISTED'); assert.equal(w.decision02Existence, 'PRESENT_PER_PORT_NOT_READ_BACK'); assert.equal(w.gateRecord, 'NOT_PERSISTED');
  for (const rule of ['late_start_grant_after_human_gate', 'late_grant_not_a_gate_release', 'decision02_cannot_prove_gate_absence', 'start_grant_gate_conflict_unresolved'])
    assert.ok(w.rules.includes(rule), `${rule}: ${w.rules}`);
  assert.deepEqual(kindsOf(w), ['OPERATOR_NOTICE:START_GRANT_GATE_CONFLICT_UNRESOLVED']);
  // The Runner: the directory holds 01 and a valid grant, no 99: eligible, which is not a permission and not a gate absence.
  assert.deepEqual(disk.map((f) => f.name), ['01-watch-started.json', '02-start-decision.json']);
  const v = verifyHandoffSet(disk, EXPECT);
  assert.equal(v.status, 'START_GRANTED'); assert.equal(v.gateAbsence, 'NOT_PROVEN');
  assert.equal(r.status, 'ADVANCED'); assert.equal(r.state!.phase, 'START_ELIGIBLE_TEST_ONLY'); assert.equal(r.startAllowed, false);
  assert.equal(r.gateAbsence, 'NOT_PROVEN'); assert.equal(r.startPrerequisite, 'INDEPENDENT_START_AUTHORITY_OR_GATE_FENCE_NOT_BOUND');
  assert.ok(r.rules.includes('gate_absence_not_proven_from_handoff') && r.rules.includes('independent_start_authority_or_gate_fence_required'));
  // The disagreement is the contract: a real start needs an independent Start Authority or Gate Fence, none is bound.
  assert.equal(START_REQUIRES_INDEPENDENT_START_AUTHORITY_OR_GATE_FENCE, true); assert.equal(START_AUTHORITY_OR_GATE_FENCE_BOUND, false); assert.equal(START_GRANT_AUTHORITY_BOUND, false);
  // Terminal, never released or recovered: every later event stays the gate, writes nothing, the conflict stays.
  let cur = w.state;
  for (const e of [{ kind: 'MONITORING_STARTED' }, GRANT_OK, { kind: 'HUMAN_GATE_WRITTEN', persistence: 'PERSISTED_PER_PORT' }, { kind: 'GATE', reasons: ['x_gate'] }, CLAIM_EVENT, { kind: 'CRASH_DETECTED' }]) {
    const n = stepWatchdogStart(cur, e);
    assert.equal(n.status, 'HUMAN_GATE', e.kind); assert.deepEqual(n.actions, [], e.kind); assert.equal(n.grantGateConflict, 'UNRESOLVED_LATE_GRANT_PERSISTED', e.kind); assert.equal(n.humanGateRelease, 'NONE');
    cur = n.state;
  }
  // Replay of the gate state from before the late answer: refused (the late answer cannot be taken twice or undone).
  const replay = stepWatchdogStart(gate!.state, { kind: 'START_DECISION_WRITTEN', decision: 'START_GRANT', persistence: 'FAILED' });
  assert.equal(replay.status, 'REFUSED'); assert.deepEqual([...replay.rules], ['start_state_already_consumed', 'human_gate_terminal']);
  // Production stays refused on both sides.
  assert.equal(startWatchdogProtocol('PRODUCTION', RUN).status, 'REFUSED'); assert.equal(startRunnerProtocol('PRODUCTION', EXPECT).status, 'REFUSED');
  // The control: without a gate before the answer there is no conflict.
  const ctl = fakeRun('PERSISTED_PER_PORT', 'COMPLETE', false);
  assert.equal(ctl.w.status, 'ADVANCED'); assert.equal(ctl.w.grantGateConflict, 'NONE'); assert.equal(ctl.r.state!.phase, 'START_ELIGIBLE_TEST_ONLY');
});

test('B2-P3-B-A2 integration fake: FAILED and UNKNOWN are distinct causes, neither proves 02 absent: a partial 02 is refused by R, a complete 02 left behind makes R eligible while W is the gate with the possible conflict', () => {
  for (const answer of ['FAILED', 'UNKNOWN'] as const) {
    for (const gateBefore of [false, true]) {
      const cause = answer === 'FAILED' ? 'WRITE_FAILED_PER_PORT' : 'WRITE_UNKNOWN_PER_PORT';
      const complete = fakeRun(answer, 'COMPLETE', gateBefore);
      const label = `${answer} gateBefore=${gateBefore}`;
      assert.equal(complete.w.status, 'HUMAN_GATE', label); assert.equal(complete.w.state!.decision02, cause, label);
      assert.equal(complete.w.decision02Existence, 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE', label); assert.equal(complete.w.grantGateConflict, 'POSSIBLE_UNRESOLVED', label);
      assert.ok(!complete.w.actions.some((a) => a.kind === 'WRITE_HUMAN_GATE_99' || a.kind === 'WRITE_START_DECISION'), label);
      assert.equal(complete.r.state!.phase, 'START_ELIGIBLE_TEST_ONLY', label); assert.equal(complete.r.startAllowed, false, label); assert.equal(complete.r.gateAbsence, 'NOT_PROVEN', label);
      const partial = fakeRun(answer, 'PARTIAL', gateBefore);
      assert.equal(partial.w.state!.decision02, cause, label); assert.equal(partial.w.grantGateConflict, 'POSSIBLE_UNRESOLVED', label);
      assert.equal(partial.r.status, 'REFUSED', label); assert.ok(partial.r.rules.includes('handoff_record_torn'), `${label}: ${partial.r.rules}`);
      const none = fakeRun(answer, 'NONE', gateBefore);
      assert.equal(none.w.decision02Existence, 'UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE', label); assert.ok(none.r.rules.includes('start_decision_absent'), label);
    }
  }
  // The causes stay distinct in the rules, the consequence is the same.
  const f = fakeRun('FAILED', 'NONE', false).w; const u = fakeRun('UNKNOWN', 'NONE', false).w;
  assert.ok(f.rules.includes('start_grant_not_persisted') && f.rules.includes('start_decision_02_write_failed_gate_not_recordable'));
  assert.ok(u.rules.includes('start_grant_persistence_unknown') && u.rules.includes('start_decision_02_write_unknown_gate_not_recordable'));
  assert.equal(f.decision02Existence, u.decision02Existence);
});
