// HD-0036-B2-P3-C1: the Start Authority Safety Contract (reference-probe-start-authority.ts). Pure transitions over
// plain-data events (answers of a FAKE port); nothing is read, written, locked, sent, started or signalled. Every result
// is checked with its rules and the actions it asks for.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  GO_IS_MESSAGE_NOT_OS_ENFORCEMENT, PRODUCTION_START_AUTHORITY_BLOCKERS, RUNNER_GO_BYPASS_PREVENTION, START_AUTHORITY_DRIVER_BOUND, START_AUTHORITY_EVENT_FIELDS, START_AUTHORITY_LINEARITY,
  START_AUTHORITY_OR_GATE_FENCE_BOUND, START_AUTHORITY_TRUST_BOUNDARY, START_CAPABILITY_HOLDER_BOUND, START_CAPABILITY_HOLDER_REQUIRED, START_GRANT_AUTHORITY_BOUND, assessAuthorityRestart,
  isConsumedStartAuthorityState, isIssuedStartAuthorityState, startAuthority, startAuthorityEventSchemaRules, stepStartAuthority, type AuthorityJournalFacts, type StartAuthorityStep,
} from '../src/reference-probe-start-authority.ts';

const d = (s: string) => `sha256:${createHash('sha256').update(s).digest('hex')}`;
const B = Object.freeze({ runId: 'rp-ctl-plain-0001', nonceDigest: d('nonce-1'), authorizationDigest: d('authorization-1') });
const E = 1; // fencing epoch: the fake journal's last epoch 0 + 1
const ev = {
  authz: { kind: 'AUTHZ_VERIFIED', ok: true, ...B },
  replay: { kind: 'JOURNAL_REPLAYED', result: 'CLEAN_NO_PRIOR_RECORD', lastEpoch: 0 },
  reserved: { kind: 'RUN_RESERVED', runId: B.runId, nonceDigest: B.nonceDigest, epoch: E, lock: 'ACQUIRED_PER_FAKE_PORT', reservation: 'CREATED_PER_FAKE_PORT' },
  ready: { kind: 'RUNNER_READY', ...B, epoch: E, peerIdentity: 'MATCHES_RUNNER_UID_PER_FAKE_PORT' },
  grant: { kind: 'GRANT_REQUEST', ...B, epoch: E, claimDigest: d('claim') },
  tick: { kind: 'SERIAL_STEP', epoch: E },
  commitOk: { kind: 'COMMIT_RESULT', epoch: E, persistence: 'PERSISTED_PER_FAKE_PORT' },
  intentOk: { kind: 'GO_INTENT_RESULT', epoch: E, persistence: 'PERSISTED_PER_FAKE_PORT' },
  delivered: { kind: 'GO_DELIVERY_RESULT', epoch: E, delivery: 'DELIVERED_PER_FAKE_PORT' },
  ack: { kind: 'START_ACK', runId: B.runId, nonceDigest: B.nonceDigest, epoch: E, claim: 'WORKLOAD_STARTED' },
  gate: (sourceSeq = 1) => ({ kind: 'GATE_REQUEST', runId: B.runId, nonceDigest: B.nonceDigest, epoch: E, reasons: ['heartbeat_stalled'], sourceSeq }),
} as const;
type Ev = Record<string, unknown>;
// The prefixes of the normal path, by the phase they reach.
const TO = {
  RUN_RESERVED: [ev.authz, ev.replay, ev.reserved],
  RUNNER_CONNECTED: [ev.authz, ev.replay, ev.reserved, ev.ready],
  GRANT_RECEIVED: [ev.authz, ev.replay, ev.reserved, ev.ready, ev.grant],
  COMMIT_REQUESTED: [ev.authz, ev.replay, ev.reserved, ev.ready, ev.grant, ev.tick],
  COMMIT_PERSISTED: [ev.authz, ev.replay, ev.reserved, ev.ready, ev.grant, ev.tick, ev.commitOk],
  GO_ELIGIBLE: [ev.authz, ev.replay, ev.reserved, ev.ready, ev.grant, ev.tick, ev.commitOk, ev.tick],
  GO_INTENT_ASKED: [ev.authz, ev.replay, ev.reserved, ev.ready, ev.grant, ev.tick, ev.commitOk, ev.tick, ev.tick],
  GO_REQUESTED: [ev.authz, ev.replay, ev.reserved, ev.ready, ev.grant, ev.tick, ev.commitOk, ev.tick, ev.tick, ev.intentOk],
} as const;
function drive(events: readonly Ev[]): { steps: StartAuthorityStep[]; last: StartAuthorityStep } {
  let s = startAuthority('TEST', B);
  const steps = [s];
  for (const e of events) { s = stepStartAuthority(s.state, e); steps.push(s); }
  return { steps, last: s };
}
const kinds = (x: StartAuthorityStep) => x.actions.map((a) => (a.kind === 'OPERATOR_NOTICE' ? `NOTICE:${a.notice}` : a.kind));
const allActions = (xs: readonly StartAuthorityStep[]) => xs.flatMap(kinds);
const has = (x: StartAuthorityStep, ...rules: string[]) => { for (const r of rules) assert.ok(x.rules.includes(r), `${r}: ${x.rules}`); };
const then = (x: StartAuthorityStep, events: readonly Ev[]) => { const out: StartAuthorityStep[] = []; let s = x; for (const e of events) { s = stepStartAuthority(s.state, e); out.push(s); } return out; };
const ACTION_KINDS = new Set(['ACQUIRE_LOCK_AND_RESERVE_RUN', 'WRITE_COMMIT', 'WRITE_GO_INTENT', 'SEND_GO_TEST_ONLY', 'WRITE_ACK_CLAIM', 'WRITE_GATE_RECORD', 'OPERATOR_NOTICE']);

test('B2-P3-C1 control: the normal path through every phase; each phase asks for exactly its action; nothing is a start permission, a proof of a start or a bound capability', () => {
  const { steps, last } = drive([...TO.GO_REQUESTED, ev.delivered, ev.ack]);
  assert.deepEqual(steps.map((x) => x.state?.phase), ['IDLE', 'AUTHZ_VERIFIED', 'JOURNAL_REPLAYED', 'RUN_RESERVED', 'RUNNER_CONNECTED', 'GRANT_RECEIVED', 'COMMIT_REQUESTED',
    'COMMIT_PERSISTED_PER_FAKE_PORT', 'GO_ELIGIBLE_TEST_ONLY', 'GO_ELIGIBLE_TEST_ONLY', 'GO_REQUESTED_TEST_ONLY', 'GO_REQUESTED_TEST_ONLY', 'RUNNER_START_CLAIMED_TEST_ONLY']);
  assert.ok(steps.every((x) => x.status === 'ADVANCED'), steps.map((x) => x.rules).join('|'));
  assert.deepEqual(steps.map(kinds), [[], [], ['ACQUIRE_LOCK_AND_RESERVE_RUN'], [], [], [], ['WRITE_COMMIT'], [], [], ['WRITE_GO_INTENT'], ['SEND_GO_TEST_ONLY'], [], ['WRITE_ACK_CLAIM']]);
  const commit = steps[6]!.actions[0] as { epoch: number; grantClaimDigest: string; runId: string };
  assert.equal(commit.epoch, E); assert.equal(commit.grantClaimDigest, d('claim')); assert.equal(commit.runId, B.runId);
  // The workload start: not excluded before the GO (bypass), UNKNOWN from the GO request, a Runner claim after the ACK.
  assert.deepEqual(steps.map((x) => x.workloadStart), [...Array(10).fill('NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED'), 'UNKNOWN', 'UNKNOWN', 'RUNNER_CLAIMED_NOT_VERIFIED']);
  has(steps[10]!, 'go_is_message_not_os_enforcement', 'workload_start_unknown', 'gate_absence_not_proven_only_none_received');
  has(steps[11]!, 'go_delivered_is_not_a_start'); has(last, 'start_ack_is_runner_claim_not_proof', 'workload_start_not_independently_verified');
  assert.equal(steps[8]!.state!.goIntent, 'NOT_REQUESTED'); has(steps[8]!, 'go_eligible_test_only_not_a_start');
  for (const x of steps) {
    assert.equal(x.startAllowed, false); assert.equal(x.ackIsProofOfStart, false); assert.equal(x.humanGateIsStop, false); assert.equal(x.autoRetry, 'NONE');
    assert.equal(x.goIsMessageNotOsEnforcement, true); assert.equal(x.runnerGoBypassPrevention, 'NOT_PROVEN'); assert.equal(x.startCapabilityHolderRequired, 'AUTHORITY_UID_ONLY');
    assert.equal(x.startCapabilityHolderBound, false); assert.equal(x.linearity, 'IN_MEMORY_SINGLE_PROCESS_ONLY'); assert.equal(x.perRunExclusivity, 'NOT_PROVEN');
    assert.equal(x.gateOccurrenceOrder, 'NOT_PROVEN'); assert.equal(x.gateAbsenceBeforeGo, 'NOT_PROVEN');
    for (const a of x.actions) assert.ok(ACTION_KINDS.has(a.kind), a.kind);
  }
  assert.equal(last.commitRecord, 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED');
  // Later events after the claim: no second ACK, no retry.
  const after = then(last, [ev.tick])[0]!;
  assert.deepEqual(kinds(after), []); has(after, 'go_not_retried');
  assert.equal(then(drive([...TO.GO_REQUESTED, ev.delivered, ev.ack]).last, [ev.ack])[0]!.status, 'HUMAN_GATE');
});

test('B2-P3-C1 trust boundary and GO bypass: the contract discloses what it cannot show; PRODUCTION is refused with runner_vm_capability_not_separated among its blockers', () => {
  assert.equal(GO_IS_MESSAGE_NOT_OS_ENFORCEMENT, true); assert.equal(RUNNER_GO_BYPASS_PREVENTION, 'NOT_PROVEN');
  assert.equal(START_CAPABILITY_HOLDER_REQUIRED, 'AUTHORITY_UID_ONLY'); assert.equal(START_CAPABILITY_HOLDER_BOUND, false);
  assert.equal(START_AUTHORITY_DRIVER_BOUND, false); assert.equal(START_AUTHORITY_OR_GATE_FENCE_BOUND, false); assert.equal(START_GRANT_AUTHORITY_BOUND, false);
  assert.equal(START_AUTHORITY_LINEARITY, 'IN_MEMORY_SINGLE_PROCESS_ONLY');
  assert.deepEqual({ ...START_AUTHORITY_TRUST_BOUNDARY }, { authoritySingleWriter: 'NOT_PROVEN', runnerGoBypassPrevention: 'NOT_PROVEN', lockOnRealOs: 'NOT_PROVEN', peerIdentity: 'NOT_PROVEN',
    journalDurability: 'NOT_PROVEN', realWorkloadStart: 'NOT_RUN', startGateRaceOnRealOs: 'NOT_PROVEN', nativeHelperInterface: 'FAKE_ONLY' });
  const p = startAuthority('PRODUCTION', B);
  assert.equal(p.status, 'REFUSED'); assert.equal(p.state, undefined); assert.deepEqual([...p.rules], [...PRODUCTION_START_AUTHORITY_BLOCKERS]);
  has(p, 'runner_vm_capability_not_separated', 'start_capability_holder_not_bound', 'production_start_authority_not_bound', 'native_helper_not_bound', 'start_authority_or_gate_fence_not_bound');
  assert.deepEqual(p.actions, []);
  const pr = assessAuthorityRestart('PRODUCTION', B, 0, { reservation: 'PRESENT_PER_FAKE_PORT', commit: 'ABSENT_PER_FAKE_PORT', goIntent: 'ABSENT_PER_FAKE_PORT', ackClaim: 'ABSENT_PER_FAKE_PORT', gateRecord: 'ABSENT_PER_FAKE_PORT' });
  assert.equal(pr.status, 'REFUSED'); has(pr, 'runner_vm_capability_not_separated');
  assert.equal(startAuthority('STAGING', B).status, 'REFUSED'); assert.equal(startAuthority('TEST', { ...B, nonceDigest: 'x' }).status, 'REFUSED');
  // A START_ACK the Authority sent no GO for: the bypass is suspected and recorded (the claim is not a proof either way).
  for (const [name, prefix] of [['connected', TO.RUNNER_CONNECTED], ['commit persisted', TO.COMMIT_PERSISTED], ['GO eligible, intent asked', TO.GO_INTENT_ASKED]] as const) {
    const r = drive([...prefix, ev.ack]).last;
    assert.equal(r.status, 'HUMAN_GATE', name); assert.equal(r.workloadStart, 'RUNNER_CLAIMED_NOT_VERIFIED', name); assert.equal(r.goMessage, 'NOT_SENT', name);
    has(r, 'start_ack_without_go', 'runner_go_bypass_suspected', 'start_ack_is_runner_claim_not_proof');
    assert.deepEqual(kinds(r), ['WRITE_ACK_CLAIM', 'NOTICE:RUNNER_GO_BYPASS_SUSPECTED', 'WRITE_GATE_RECORD', 'NOTICE:HUMAN_GATE_DECIDED'], name);
  }
  // After a gate (no GO ever), a Runner that claims a start is the bypass case too; the gate stays.
  const g = drive([...TO.RUNNER_CONNECTED, ev.gate()]).last;
  const late = then(g, [ev.ack])[0]!;
  assert.equal(late.status, 'HUMAN_GATE'); has(late, 'human_gate_terminal', 'runner_go_bypass_suspected', 'start_ack_without_go'); assert.equal(late.workloadStart, 'RUNNER_CLAIMED_NOT_VERIFIED');
  assert.deepEqual(kinds(late), ['NOTICE:RUNNER_GO_BYPASS_SUSPECTED', 'WRITE_ACK_CLAIM']);
  // With no ACK at all, no phase before the GO excludes a start: the bypass is not excluded.
  for (const x of drive(TO.GO_INTENT_ASKED).steps) assert.equal(x.workloadStart, 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED');
  has(g, 'runner_go_bypass_not_excluded');
});

test('B2-P3-C1 A: a gate received before the commit refuses the commit: no WRITE_COMMIT and no GO ever, the Human Gate BEFORE_COMMIT', () => {
  for (const [name, prefix] of [['reserved', TO.RUN_RESERVED], ['connected', TO.RUNNER_CONNECTED], ['grant received', TO.GRANT_RECEIVED]] as const) {
    const g = drive([...prefix, ev.gate()]).last;
    assert.equal(g.status, 'HUMAN_GATE', name); assert.equal(g.state!.gatePhase, 'BEFORE_COMMIT', name); has(g, 'human_gate_requested', 'heartbeat_stalled', 'commit_not_requested_no_go');
    assert.deepEqual(kinds(g), ['WRITE_GATE_RECORD', 'NOTICE:HUMAN_GATE_DECIDED'], name); assert.equal(g.state!.gatesReceived, 1);
    assert.equal((g.actions[0] as { phase: string }).phase, 'BEFORE_COMMIT');
    // The commit step, its answer, a GO intent answer, a grant: all stay the gate and ask for nothing.
    const later = then(g, [ev.grant, ev.tick, ev.commitOk, ev.tick, ev.intentOk, ev.delivered]);
    assert.deepEqual(allActions(later), [], name); assert.ok(later.every((x) => x.status === 'HUMAN_GATE' && x.rules.includes('human_gate_terminal')), name);
    assert.equal(later.at(-1)!.commitRecord, 'NOT_REQUESTED', name);
  }
});

test('B2-P3-C1 B: a commit answered FAILED or UNKNOWN never leads to a GO; its existence is NOT_PROVEN', () => {
  for (const [p, record, rule] of [['FAILED', 'FAILED_EXISTENCE_NOT_PROVEN', 'commit_not_persisted'], ['UNKNOWN', 'UNKNOWN_EXISTENCE_NOT_PROVEN', 'commit_persistence_unknown']] as const) {
    const r = drive([...TO.COMMIT_REQUESTED, { kind: 'COMMIT_RESULT', epoch: E, persistence: p }]).last;
    assert.equal(r.status, 'HUMAN_GATE', p); assert.equal(r.commitRecord, record, p); assert.equal(r.state!.gatePhase, 'COMMIT_UNCONFIRMED', p);
    has(r, rule, 'commit_existence_not_proven', 'no_go_after_unconfirmed_commit'); assert.deepEqual(kinds(r), ['WRITE_GATE_RECORD', 'NOTICE:HUMAN_GATE_DECIDED'], p);
    assert.deepEqual(allActions(then(r, [ev.tick, ev.tick, ev.intentOk, ev.commitOk])), [], p);
  }
  // A gate while the commit is unanswered: no GO; the answer arriving later changes nothing.
  const g = drive([...TO.COMMIT_REQUESTED, ev.gate()]).last;
  assert.equal(g.state!.gatePhase, 'COMMIT_UNCONFIRMED'); has(g, 'commit_existence_not_proven');
  const late = then(g, [ev.commitOk, ev.tick, ev.tick]);
  assert.deepEqual(allActions(late), []); assert.equal(late.at(-1)!.commitRecord, 'REQUESTED_UNCONFIRMED');
});

test('B2-P3-C1 C: a gate after the persisted commit and before the GO is the Human Gate without a GO; the commit is kept (never deleted, overwritten or reused), the start unconfirmed', () => {
  for (const [name, prefix] of [['commit persisted', TO.COMMIT_PERSISTED], ['GO eligible', TO.GO_ELIGIBLE], ['GO intent asked', TO.GO_INTENT_ASKED]] as const) {
    const g = drive([...prefix, ev.gate()]).last;
    assert.equal(g.status, 'HUMAN_GATE', name); assert.equal(g.state!.gatePhase, 'AFTER_COMMIT_BEFORE_GO', name);
    has(g, 'commit_kept_start_unconfirmed', 'commit_not_deleted_overwritten_or_reused', 'no_go_after_gate', 'runner_go_bypass_not_excluded');
    assert.equal(g.commitRecord, 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED', name); assert.equal(g.goMessage, 'NOT_SENT', name);
    assert.deepEqual(kinds(g), ['WRITE_GATE_RECORD', 'NOTICE:HUMAN_GATE_DECIDED'], name);
    const later = then(g, [ev.intentOk, ev.tick, ev.delivered, ev.grant]);
    assert.ok(!allActions(later).includes('SEND_GO_TEST_ONLY') && !allActions(later).includes('WRITE_COMMIT'), name);
    assert.equal(later.at(-1)!.commitRecord, 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED', name);
  }
  // The GO intent write failing: no GO, the commit kept.
  for (const p of ['FAILED', 'UNKNOWN'] as const) {
    const r = drive([...TO.GO_INTENT_ASKED, { kind: 'GO_INTENT_RESULT', epoch: E, persistence: p }]).last;
    assert.equal(r.status, 'HUMAN_GATE', p); has(r, 'go_not_sent', 'commit_kept_start_unconfirmed', p === 'UNKNOWN' ? 'go_intent_persistence_unknown' : 'go_intent_not_persisted');
    assert.equal(r.state!.goIntent, 'NOT_PERSISTED_EXISTENCE_NOT_PROVEN'); assert.equal(r.goMessage, 'NOT_SENT'); assert.ok(!kinds(r).includes('SEND_GO_TEST_ONLY'));
  }
});

test('B2-P3-C1 GO delivery: FAILED or UNKNOWN is GO_DELIVERY_UNKNOWN (it may have been delivered), the workload start UNKNOWN, never retried; a delivered GO is not a start', () => {
  for (const delivery of ['FAILED', 'UNKNOWN'] as const) {
    const u = drive([...TO.GO_REQUESTED, { kind: 'GO_DELIVERY_RESULT', epoch: E, delivery }]).last;
    assert.equal(u.status, 'ADVANCED', delivery); assert.equal(u.state!.phase, 'GO_DELIVERY_UNKNOWN', delivery); assert.equal(u.goMessage, 'DELIVERY_UNKNOWN');
    assert.equal(u.workloadStart, 'UNKNOWN'); has(u, 'go_delivery_unknown', 'workload_start_unknown', 'go_not_retried'); assert.deepEqual(kinds(u), ['NOTICE:GO_DELIVERY_UNKNOWN']);
    const ticks = then(u, [ev.tick, ev.tick]);
    assert.deepEqual(allActions(ticks), [], 'no retry'); assert.ok(ticks.every((x) => x.state!.phase === 'GO_DELIVERY_UNKNOWN'));
    const ack = then(ticks.at(-1)!, [ev.ack])[0]!;
    assert.equal(ack.state!.phase, 'RUNNER_START_CLAIMED_TEST_ONLY'); assert.equal(ack.workloadStart, 'RUNNER_CLAIMED_NOT_VERIFIED');
    assert.equal(then(drive([...TO.GO_REQUESTED, { kind: 'GO_DELIVERY_RESULT', epoch: E, delivery }]).last, [ev.delivered])[0]!.status, 'HUMAN_GATE', 'a second delivery answer');
  }
  const ok = drive([...TO.GO_REQUESTED, ev.delivered]).last;
  assert.equal(ok.goMessage, 'DELIVERED_PER_FAKE_PORT'); assert.equal(ok.workloadStart, 'UNKNOWN'); has(ok, 'go_delivered_is_not_a_start');
  assert.equal(then(ok, [ev.delivered])[0]!.status, 'HUMAN_GATE');
});

test('B2-P3-C1 gate vs GO: the Authority serialises them; a gate received before the GO request means no GO; after it the gate is AFTER_GO_REQUESTED, the start UNKNOWN, and the gate is not a stop', () => {
  // The two orders of the same two events at GO eligibility.
  const first = drive([...TO.GO_INTENT_ASKED, ev.gate(), ev.intentOk]);
  assert.ok(!allActions(first.steps).includes('SEND_GO_TEST_ONLY')); assert.equal(first.last.goMessage, 'NOT_SENT');
  const second = drive([...TO.GO_INTENT_ASKED, ev.intentOk, ev.gate()]);
  assert.ok(allActions(second.steps).includes('SEND_GO_TEST_ONLY'));
  const g = second.last;
  assert.equal(g.status, 'HUMAN_GATE'); assert.equal(g.state!.gatePhase, 'AFTER_GO_REQUESTED'); assert.equal(g.workloadStart, 'UNKNOWN'); assert.equal(g.humanGateIsStop, false);
  has(g, 'workload_start_unknown', 'human_gate_is_not_a_stop', 'go_not_retried', 'gate_received_after_go_request');
  assert.deepEqual(kinds(g), ['WRITE_GATE_RECORD', 'NOTICE:HUMAN_GATE_DECIDED', 'NOTICE:WORKLOAD_START_UNKNOWN']);
  // After the claim, a gate is still not a stop and asks for no stop.
  const c = drive([...TO.GO_REQUESTED, ev.delivered, ev.ack, ev.gate()]).last;
  assert.equal(c.workloadStart, 'RUNNER_CLAIMED_NOT_VERIFIED'); has(c, 'human_gate_is_not_a_stop'); assert.deepEqual(kinds(c), ['WRITE_GATE_RECORD', 'NOTICE:HUMAN_GATE_DECIDED']);
  // The runner connection closing after the GO does not take the GO back.
  const eof = drive([...TO.GO_REQUESTED, { kind: 'RUNNER_DISCONNECTED', epoch: E }]).last;
  has(eof, 'runner_disconnected', 'eof_does_not_take_back_go', 'workload_start_unknown'); assert.equal(eof.workloadStart, 'UNKNOWN');
  const eofBefore = drive([...TO.COMMIT_PERSISTED, { kind: 'RUNNER_DISCONNECTED', epoch: E }]).last;
  assert.ok(!eofBefore.rules.includes('eof_does_not_take_back_go')); assert.equal(eofBefore.state!.gatePhase, 'AFTER_COMMIT_BEFORE_GO');
});

test('B2-P3-C1 F: the receive order is the Authority\'s, the occurrence order is NOT_PROVEN: a gate that happened earlier but arrives after the GO is recorded as received after it; no gate received is never proof that none happened', () => {
  const go = drive(TO.GO_REQUESTED).last;
  assert.equal(go.state!.gatesReceived, 0); assert.equal(go.gateAbsenceBeforeGo, 'NOT_PROVEN'); has(go, 'gate_absence_not_proven_only_none_received');
  // The Watchdog's gate (its own sequence 1, i.e. claimed before its grant) delivered late.
  const late = then(go, [ev.gate(1)])[0]!;
  has(late, 'gate_received_after_go_request', 'gate_occurrence_order_not_proven'); assert.equal(late.gateOccurrenceOrder, 'NOT_PROVEN');
  assert.equal(late.state!.gatePhase, 'AFTER_GO_REQUESTED'); assert.equal(late.state!.receiveSeq, go.state!.receiveSeq + 1); assert.equal(late.workloadStart, 'UNKNOWN');
  // The same gate received before the GO: no GO.
  const early = drive([...TO.GO_ELIGIBLE, ev.gate(1)]).last;
  assert.ok(!early.rules.includes('gate_received_after_go_request')); assert.equal(early.goMessage, 'NOT_SENT');
  // A second gate after the gate is recorded as such, nothing new asked.
  const again = then(early, [ev.gate(2)])[0]!;
  has(again, 'human_gate_terminal', 'gate_request_after_gate'); assert.deepEqual(again.actions, []);
});

test('B2-P3-C1 crash: an Authority crash is the Human Gate on restart, never a resume; before / right after the GO request / after delivery / before or after the ACK each keeps what is known', () => {
  // A fake journal: the test applies the write actions as a fake port would (ABSENT is no proof).
  const journalOf = (steps: readonly StartAuthorityStep[], fail: ReadonlySet<string> = new Set()): AuthorityJournalFacts => {
    const ks = allActions(steps);
    const f = (kind: string) => (ks.includes(kind) ? (fail.has(kind) ? 'UNKNOWN' : 'PRESENT_PER_FAKE_PORT') : 'ABSENT_PER_FAKE_PORT') as AuthorityJournalFacts['commit'];
    return { reservation: f('ACQUIRE_LOCK_AND_RESERVE_RUN'), commit: f('WRITE_COMMIT'), goIntent: f('WRITE_GO_INTENT'), ackClaim: f('WRITE_ACK_CLAIM'), gateRecord: f('WRITE_GATE_RECORD') };
  };
  const cases: [string, readonly Ev[], ReadonlySet<string>, string, string][] = [
    ['before the commit', TO.GRANT_RECEIVED, new Set(), 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED', 'NOT_REQUESTED'],
    ['commit answer lost', TO.COMMIT_REQUESTED, new Set(['WRITE_COMMIT']), 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED', 'UNKNOWN_EXISTENCE_NOT_PROVEN'],
    ['before the GO request', TO.GO_ELIGIBLE, new Set(), 'NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED', 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED'],
    ['GO intent answer lost', TO.GO_INTENT_ASKED, new Set(['WRITE_GO_INTENT']), 'UNKNOWN', 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED'],
    ['right after the GO request', TO.GO_REQUESTED, new Set(), 'UNKNOWN', 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED'],
    ['after the GO reached the Runner (before the ACK)', [...TO.GO_REQUESTED, ev.delivered], new Set(), 'UNKNOWN', 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED'],
    ['after the ACK', [...TO.GO_REQUESTED, ev.delivered, ev.ack], new Set(), 'RUNNER_CLAIMED_NOT_VERIFIED', 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED'],
    ['ACK claim write lost', [...TO.GO_REQUESTED, ev.delivered, ev.ack], new Set(['WRITE_ACK_CLAIM']), 'UNKNOWN', 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED'],
  ];
  for (const [name, events, fail, start, commit] of cases) {
    const before = drive(events).steps;
    const j = journalOf(before, fail);
    const r = assessAuthorityRestart('TEST', B, E, j);
    assert.equal(r.status, 'HUMAN_GATE', name); assert.equal(r.workloadStart, start, name); assert.equal(r.commitRecord, commit, name);
    has(r, 'authority_restart_not_resumed', 'journal_absence_not_proof', 'go_not_retried');
    if (commit === 'PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED') has(r, 'commit_kept_start_unconfirmed', 'commit_not_deleted_overwritten_or_reused');
    if (start === 'UNKNOWN') { has(r, 'workload_start_unknown', 'go_delivery_not_known_after_crash'); assert.deepEqual(kinds(r), ['NOTICE:HUMAN_GATE_DECIDED', 'NOTICE:WORKLOAD_START_UNKNOWN'], name); }
    else assert.deepEqual(kinds(r), ['NOTICE:HUMAN_GATE_DECIDED'], name);
    assert.equal(r.state!.epoch, E + 1, `${name}: a new incarnation has a new fencing epoch`);
    // Nothing resumes from the restart state: every event stays the gate and asks for no commit or GO.
    const later = then(r, [{ kind: 'SERIAL_STEP', epoch: E + 1 }, { ...ev.intentOk, epoch: E + 1 }, { ...ev.commitOk, epoch: E + 1 }]);
    assert.ok(later.every((x) => x.status === 'HUMAN_GATE'), name); assert.ok(!allActions(later).some((k) => ['WRITE_COMMIT', 'SEND_GO_TEST_ONLY', 'WRITE_GO_INTENT'].includes(k)), name);
    // An event of the old incarnation (its epoch) against the new one stays the gate and asks for nothing.
    const old = then(assessAuthorityRestart('TEST', B, E, j), [ev.tick, ev.intentOk])[1]!;
    assert.equal(old.status, 'HUMAN_GATE', name); assert.deepEqual(old.actions, [], name);
    // The restart state itself is used once.
    assert.deepEqual([...stepStartAuthority(r.state, ev.tick).rules], ['start_authority_state_already_consumed', 'human_gate_terminal'], name);
  }
  // An ACK claim without a GO intent in the journal: the bypass case after a crash.
  const by = assessAuthorityRestart('TEST', B, E, { reservation: 'PRESENT_PER_FAKE_PORT', commit: 'ABSENT_PER_FAKE_PORT', goIntent: 'ABSENT_PER_FAKE_PORT', ackClaim: 'PRESENT_PER_FAKE_PORT', gateRecord: 'ABSENT_PER_FAKE_PORT' });
  has(by, 'start_ack_without_go', 'runner_go_bypass_suspected');
  // Invalid journal facts are refused.
  for (const j of [{}, { reservation: 'MAYBE', commit: 'ABSENT_PER_FAKE_PORT', goIntent: 'ABSENT_PER_FAKE_PORT', ackClaim: 'ABSENT_PER_FAKE_PORT', gateRecord: 'ABSENT_PER_FAKE_PORT' }, null])
    assert.deepEqual([...assessAuthorityRestart('TEST', B, E, j).rules], ['journal_facts_invalid']);
  assert.deepEqual([...assessAuthorityRestart('TEST', B, -1, journalOf([])).rules], ['journal_last_epoch_invalid']);
  // A restart within the live machine: the journal has a record of this run: refused, never resumed.
  const rr = drive([ev.authz, { ...ev.replay, result: 'PRIOR_RECORD_FOR_RUN' }]).last;
  assert.equal(rr.status, 'REFUSED'); has(rr, 'journal_prior_record_for_run', 'restart_or_replay_not_resumed'); assert.deepEqual(rr.actions, []);
});

test('B2-P3-C1 double start, replay and fencing: same run twice, a second Authority, another run / nonce / authorization, a stale or unknown epoch, a reused state', () => {
  // The same run reserved again (replay or double start), and a second Authority instance: refused, nothing asked.
  const twice = drive([ev.authz, ev.replay, { ...ev.reserved, reservation: 'ALREADY_EXISTS' }]).last;
  assert.equal(twice.status, 'REFUSED'); has(twice, 'run_reservation_exists', 'replay_or_double_start'); assert.deepEqual(twice.actions, []);
  const other = drive([ev.authz, ev.replay, { ...ev.reserved, lock: 'HELD_BY_OTHER' }]).last;
  assert.equal(other.status, 'REFUSED'); has(other, 'authority_lock_held_by_other', 'second_authority_instance'); assert.deepEqual(other.actions, []);
  for (const [field, value, rule] of [['lock', 'FAILED', 'authority_lock_failed'], ['lock', 'UNKNOWN', 'authority_lock_unknown'], ['reservation', 'FAILED', 'run_reservation_failed'], ['reservation', 'UNKNOWN', 'run_reservation_unknown']] as const)
    assert.deepEqual([...drive([ev.authz, ev.replay, { ...ev.reserved, [field]: value }]).last.rules], [rule]);
  // Another run, nonce or authorization: refused before the reservation, the Human Gate after it.
  for (const [k, v, rule] of [['runId', 'rp-other-0002', 'binding_mismatch:run'], ['nonceDigest', d('nonce-0'), 'binding_mismatch:nonce'], ['authorizationDigest', d('authorization-0'), 'binding_mismatch:authorization']] as const) {
    const pre = drive([{ ...ev.authz, [k]: v }]).last;
    assert.equal(pre.status, 'REFUSED', k); assert.deepEqual([...pre.rules], [rule]);
    const post = drive([...TO.RUNNER_CONNECTED, { ...ev.grant, [k]: v }]).last;
    assert.equal(post.status, 'HUMAN_GATE', k); has(post, rule); assert.ok(!kinds(post).includes('WRITE_COMMIT'), k);
  }
  assert.ok(drive([...TO.RUN_RESERVED, { ...ev.ready, authorizationDigest: d('authorization-0') }]).last.rules.includes('binding_mismatch:authorization'));
  assert.ok(drive([...TO.GO_REQUESTED, { ...ev.ack, nonceDigest: d('nonce-0') }]).last.rules.includes('binding_mismatch:nonce'));
  assert.deepEqual([...drive([{ ...ev.authz, ok: false }]).last.rules], ['authorization_not_verified']);
  // Fencing: an event of an older incarnation (epoch 0 is invalid; the stale epoch of a later one) or an unknown later one.
  let s = startAuthority('TEST', B);
  for (const e of [ev.authz, { ...ev.replay, lastEpoch: 4 }]) s = stepStartAuthority(s.state, e);
  assert.equal(s.state!.epoch, 5); assert.equal((s.actions[0] as { epoch: number }).epoch, 5);
  const stale = stepStartAuthority(s.state, { ...ev.reserved, epoch: 4 });
  assert.equal(stale.status, 'REFUSED'); assert.deepEqual([...stale.rules], ['fencing_epoch_stale']);
  for (const [epoch, rule] of [[E + 1, 'fencing_epoch_unknown']] as const) {
    for (const e of [ev.grant, ev.tick, ev.commitOk]) {
      const prefix = e === ev.grant ? TO.RUNNER_CONNECTED : e === ev.tick ? TO.GRANT_RECEIVED : TO.COMMIT_REQUESTED;
      const r = drive([...prefix, { ...e, epoch }]).last;
      assert.equal(r.status, 'HUMAN_GATE'); has(r, rule); assert.ok(!kinds(r).includes('WRITE_COMMIT') && !kinds(r).includes('SEND_GO_TEST_ONLY'));
    }
  }
  let t = startAuthority('TEST', B);
  for (const e of [ev.authz, { ...ev.replay, lastEpoch: 4 }, { ...ev.reserved, epoch: 5 }, { ...ev.ready, epoch: 5 }]) t = stepStartAuthority(t.state, e);
  const staleGrant = stepStartAuthority(t.state, { ...ev.grant, epoch: 4 });
  assert.equal(staleGrant.status, 'HUMAN_GATE'); has(staleGrant, 'fencing_epoch_stale');
  // A gate of a stale epoch or another run is still honoured (fail-closed).
  const staleGate = drive([...TO.COMMIT_PERSISTED, { ...ev.gate(), runId: 'rp-other-0002' }]).last;
  assert.equal(staleGate.status, 'HUMAN_GATE'); has(staleGate, 'human_gate_requested', 'gate_request_binding_mismatch:run'); assert.ok(!kinds(staleGate).includes('SEND_GO_TEST_ONLY'));
  // Single use: a stepped state is refused; an older state of the chain too; a forged state is not issued.
  const { steps } = drive(TO.COMMIT_PERSISTED);
  for (const x of steps.slice(0, -1)) {
    assert.equal(isConsumedStartAuthorityState(x.state), true);
    const r = stepStartAuthority(x.state, ev.tick);
    assert.equal(r.status, 'REFUSED'); assert.deepEqual([...r.rules], ['start_authority_state_already_consumed']); assert.deepEqual(r.actions, []);
  }
  const g = drive([...TO.RUNNER_CONNECTED, ev.gate()]).last;
  then(g, [ev.tick]);
  assert.deepEqual([...stepStartAuthority(g.state, ev.tick).rules], ['start_authority_state_already_consumed', 'human_gate_terminal']);
  const forged = { ...steps.at(-1)!.state! };
  assert.equal(isIssuedStartAuthorityState(forged), false); assert.deepEqual([...stepStartAuthority(forged, ev.tick).rules], ['start_authority_state_not_issued']);
  // A second protocol for the same run in this module instance is not prevented here: only the fake reservation refuses it.
  assert.equal(startAuthority('TEST', B).status, 'ADVANCED'); assert.equal(steps[0]!.perRunExclusivity, 'NOT_PROVEN');
  // Out of order and duplicates.
  has(drive([...TO.RUNNER_CONNECTED, ev.ready]).last, 'runner_connected_twice');
  has(drive([...TO.GRANT_RECEIVED, ev.grant]).last, 'grant_received_twice');
  has(drive([...TO.GO_INTENT_ASKED, ev.tick]).last, 'go_intent_requested_twice');
  has(drive([...TO.RUN_RESERVED, ev.grant]).last, 'authority_event_out_of_order');
  has(drive([...TO.RUN_RESERVED, { ...ev.ready, peerIdentity: 'MISMATCH' }]).last, 'runner_peer_identity_mismatch');
  has(drive([...TO.RUN_RESERVED, { ...ev.ready, peerIdentity: 'UNAVAILABLE' }]).last, 'runner_peer_identity_unavailable');
  has(drive([ev.authz, { ...ev.replay, result: 'TORN_OR_INVALID' }]).last, 'journal_torn_or_invalid');
  has(drive([ev.authz, { ...ev.replay, result: 'UNKNOWN' }]).last, 'journal_replay_unknown');
  has(drive([ev.replay]).last, 'authority_event_out_of_order');
  has(drive([...TO.GRANT_RECEIVED, { kind: 'WATCHDOG_LOST', epoch: E }]).last, 'watchdog_lost');
  has(drive([...TO.GRANT_RECEIVED, { kind: 'TIMEOUT', epoch: E, what: 'commit' }]).last, 'start_authority_timeout', 'timeout:commit');
});

// One valid example per event kind.
const VALID: Ev[] = [ev.authz, ev.replay, ev.reserved, ev.ready, ev.grant, ev.gate(), ev.tick, ev.commitOk, ev.intentOk, ev.delivered, ev.ack,
  { kind: 'RUNNER_DISCONNECTED', epoch: E }, { kind: 'WATCHDOG_LOST', epoch: E }, { kind: 'TIMEOUT', epoch: E, what: 'go' }];
const WRONG: Ev = { ok: 'true', runId: 'Bad Id', nonceDigest: 'x', authorizationDigest: 1, result: 'CLEAN', lastEpoch: -1, epoch: 0, lock: 'MAYBE', reservation: 'MAYBE', peerIdentity: 'ROOT',
  claimDigest: 'x', reasons: [], sourceSeq: 1.5, persistence: 'PERSISTED', delivery: 'MAYBE', claim: 'STARTED', what: 'Bad What' };

test('B2-P3-C1 closed event schemas: an unknown key, a missing key, a wrong type, a field of another event, an unknown kind and non-plain data are refused before the reservation and the Human Gate after it, with their rules', () => {
  assert.deepEqual(VALID.map((x) => x.kind).sort(), Object.keys(START_AUTHORITY_EVENT_FIELDS).sort());
  for (const x of VALID) assert.deepEqual([...startAuthorityEventSchemaRules(x)], [], x.kind as string);
  const check = (e: unknown, rule: string, label: string) => {
    assert.ok(startAuthorityEventSchemaRules(e).includes(rule), `${label}: ${startAuthorityEventSchemaRules(e)}`);
    const pre = stepStartAuthority(startAuthority('TEST', B).state, e);
    assert.equal(pre.status, 'REFUSED', label); assert.ok(pre.rules.includes(rule), label);
    const post = stepStartAuthority(drive(TO.COMMIT_PERSISTED).last.state, e);
    assert.equal(post.status, 'HUMAN_GATE', label); assert.ok(post.rules.includes(rule), label); assert.ok(!kinds(post).includes('SEND_GO_TEST_ONLY'), label);
  };
  for (const x of VALID) {
    const k = (x.kind as string).toLowerCase();
    check({ ...x, extra: 1 }, `authority_event_keys_invalid:${k}`, `${x.kind} unknown key`);
    check({ ...x, ...(Object.hasOwn(x, 'persistence') ? { delivery: 'UNKNOWN' } : { persistence: 'UNKNOWN' }) }, `authority_event_keys_invalid:${k}`, `${x.kind} field of another event`);
    for (const f of Object.keys(x).filter((y) => y !== 'kind')) {
      const { [f]: _drop, ...missing } = x;
      check(missing, `authority_event_keys_invalid:${k}`, `${x.kind} missing ${f}`);
      check({ ...x, [f]: WRONG[f] }, `authority_event_field_invalid:${k}.${f.toLowerCase()}`, `${x.kind} wrong ${f}`);
      check({ ...x, [f]: { nested: x[f] } }, `authority_event_field_invalid:${k}.${f.toLowerCase()}`, `${x.kind} nested ${f}`);
    }
  }
  check({ kind: 'START_WORKLOAD', epoch: E }, 'authority_event_kind_unknown', 'unknown kind');
  check({ epoch: E }, 'authority_event_kind_unknown', 'no kind');
  check(null, 'authority_event_not_plain_data', 'null');
  check([ev.tick], 'authority_event_not_plain_data', 'array');
  // In the gate, an invalid event keeps the gate and names its rule.
  const g = drive([...TO.GRANT_RECEIVED, ev.gate()]).last;
  const r = then(g, [{ ...ev.tick, extra: 1 }])[0]!;
  assert.equal(r.status, 'HUMAN_GATE'); has(r, 'human_gate_terminal', 'authority_event_keys_invalid:serial_step'); assert.deepEqual(r.actions, []);
});

// --- HD-0036-B2-P3-C1-A1: START_ACK after the Human Gate is recorded at most once; the schema is immutable ---------------
const ackTimes = (x: StartAuthorityStep, n: number) => then(x, Array(n).fill(ev.ack));
const OBSERVATION = new Set(['WRITE_ACK_CLAIM', 'NOTICE:RUNNER_GO_BYPASS_SUSPECTED']);

test('B2-P3-C1-A1 Human Gate terminality: the first valid START_ACK after the gate is recorded once (bypass suspected when no GO); 2, 3 and 10 repeats ask for nothing more, with start_ack_duplicate_ignored', () => {
  for (const n of [1, 2, 3, 10]) {
    const g = drive([...TO.RUNNER_CONNECTED, ev.gate()]).last;
    const acks = ackTimes(g, n);
    const first = acks[0]!;
    assert.equal(first.status, 'HUMAN_GATE'); assert.deepEqual(kinds(first), ['NOTICE:RUNNER_GO_BYPASS_SUSPECTED', 'WRITE_ACK_CLAIM']);
    has(first, 'human_gate_terminal', 'start_ack_observation_recorded_once', 'runner_go_bypass_suspected', 'start_ack_is_runner_claim_not_proof');
    assert.equal(first.state!.ackClaim, 'RECORDED_ONCE'); assert.equal(first.workloadStart, 'RUNNER_CLAIMED_NOT_VERIFIED'); assert.equal(first.ackIsProofOfStart, false);
    for (const [i, x] of acks.slice(1).entries()) {
      assert.equal(x.status, 'HUMAN_GATE', `${n}:${i}`); assert.deepEqual(x.actions, [], `${n}:${i}`);
      has(x, 'human_gate_terminal', 'start_ack_duplicate_ignored', 'ack_deduplication_in_memory_only'); assert.ok(!x.rules.includes('start_ack_observation_recorded_once'));
      assert.equal(x.ackDeduplication, 'IN_MEMORY_SINGLE_PROCESS_ONLY');
    }
    // Over all repeats: one observation record, one notice; never a commit, GO, retry or recovery.
    const all = allActions(acks);
    assert.equal(all.filter((k) => k === 'WRITE_ACK_CLAIM').length, 1, `n=${n}`); assert.equal(all.filter((k) => k === 'NOTICE:RUNNER_GO_BYPASS_SUSPECTED').length, 1, `n=${n}`);
    assert.ok(all.every((k) => OBSERVATION.has(k)), `n=${n}: ${all}`);
  }
});

test('B2-P3-C1-A1 an ACK accepted before the gate (after the GO, or before the GO as a suspected bypass) is never recorded again after it; an ACK after the GO request but first seen in the gate is recorded once without a bypass notice', () => {
  // Accepted after the GO request, then a gate, then the same ACK re-sent.
  const claimed = drive([...TO.GO_REQUESTED, ev.delivered, ev.ack, ev.gate()]).last;
  assert.equal(claimed.state!.ackClaim, 'RECORDED_ONCE');
  const resent = ackTimes(claimed, 3);
  assert.deepEqual(allActions(resent), []); for (const x of resent) has(x, 'start_ack_duplicate_ignored');
  // Accepted before the GO request (the bypass gate records it once), then re-sent.
  const bypass = drive([...TO.COMMIT_PERSISTED, ev.ack]).last;
  assert.equal(allActions([bypass]).filter((k) => k === 'WRITE_ACK_CLAIM').length, 1); assert.equal(bypass.state!.ackClaim, 'RECORDED_ONCE');
  const again = ackTimes(bypass, 10);
  assert.deepEqual(allActions(again), []); has(again.at(-1)!, 'start_ack_duplicate_ignored');
  // A second ACK while live (after the claim): the gate, no second claim record.
  const twice = drive([...TO.GO_REQUESTED, ev.delivered, ev.ack, ev.ack]).last;
  assert.equal(twice.status, 'HUMAN_GATE'); has(twice, 'start_ack_twice', 'start_ack_duplicate_ignored'); assert.ok(!kinds(twice).includes('WRITE_ACK_CLAIM'));
  assert.deepEqual(allActions(ackTimes(twice, 3)), []);
  // After the GO request, gated before any ACK: the first ACK is recorded once, no bypass notice (a GO was sent).
  const afterGo = drive([...TO.GO_REQUESTED, ev.gate()]).last;
  const acks = ackTimes(afterGo, 3);
  assert.deepEqual(kinds(acks[0]!), ['WRITE_ACK_CLAIM']); assert.ok(!acks[0]!.rules.includes('runner_go_bypass_suspected'));
  assert.deepEqual(allActions(acks.slice(1)), []);
  // Before the GO request, gated before any ACK: recorded once with the bypass notice.
  const beforeGo = ackTimes(drive([...TO.GO_ELIGIBLE, ev.gate()]).last, 3);
  assert.deepEqual(allActions(beforeGo), ['NOTICE:RUNNER_GO_BYPASS_SUSPECTED', 'WRITE_ACK_CLAIM']);
  // A mismatching ACK in the gate (another nonce or epoch) asks for nothing and does not use up the one record.
  const g = drive([...TO.RUNNER_CONNECTED, ev.gate()]).last;
  const [foreign, stale, real] = then(g, [{ ...ev.ack, nonceDigest: d('nonce-0') }, { ...ev.ack, epoch: E + 1 }, ev.ack]);
  for (const x of [foreign!, stale!]) { assert.deepEqual(x.actions, []); has(x, 'start_ack_binding_or_epoch_mismatch_ignored'); assert.equal(x.state!.ackClaim, 'NONE'); }
  assert.deepEqual(kinds(real!), ['NOTICE:RUNNER_GO_BYPASS_SUSPECTED', 'WRITE_ACK_CLAIM']);
});

test('B2-P3-C1-A1 after a crash (the restart gate): an ACK already in the fake journal is a duplicate; one not in it is recorded once; nothing else is asked for', () => {
  const base = { reservation: 'PRESENT_PER_FAKE_PORT', commit: 'PRESENT_PER_FAKE_PORT', goIntent: 'PRESENT_PER_FAKE_PORT', gateRecord: 'ABSENT_PER_FAKE_PORT' } as const;
  const ackNew = { ...ev.ack, epoch: E + 1 };
  const present = assessAuthorityRestart('TEST', B, E, { ...base, ackClaim: 'PRESENT_PER_FAKE_PORT' });
  assert.equal(present.state!.ackClaim, 'RECORDED_ONCE');
  const dup = then(present, Array(10).fill(ackNew));
  assert.deepEqual(allActions(dup), []); for (const x of dup) has(x, 'start_ack_duplicate_ignored', 'human_gate_terminal');
  for (const fact of ['ABSENT_PER_FAKE_PORT', 'UNKNOWN'] as const) {
    const r = assessAuthorityRestart('TEST', B, E, { ...base, ackClaim: fact });
    assert.equal(r.state!.ackClaim, 'NONE', fact);
    const acks = then(r, Array(10).fill(ackNew));
    assert.deepEqual(allActions(acks), ['WRITE_ACK_CLAIM'], fact); assert.equal(acks[0]!.workloadStart, 'RUNNER_CLAIMED_NOT_VERIFIED'); assert.equal(acks[0]!.ackIsProofOfStart, false);
    for (const x of acks.slice(1)) has(x, 'start_ack_duplicate_ignored');
  }
  // A crash before any GO (no GO intent): the ACK is recorded once with the bypass notice.
  const noGo = then(assessAuthorityRestart('TEST', B, E, { ...base, goIntent: 'ABSENT_PER_FAKE_PORT', commit: 'ABSENT_PER_FAKE_PORT', ackClaim: 'ABSENT_PER_FAKE_PORT' }), Array(3).fill(ackNew));
  assert.deepEqual(allActions(noGo), ['NOTICE:RUNNER_GO_BYPASS_SUSPECTED', 'WRITE_ACK_CLAIM']);
  assert.equal(startAuthority('PRODUCTION', B).status, 'REFUSED'); assert.equal(assessAuthorityRestart('PRODUCTION', B, E, { ...base, ackClaim: 'ABSENT_PER_FAKE_PORT' }).status, 'REFUSED');
});

test('B2-P3-C1-A1 schema immutability: the outer table and every event field table are frozen; a check cannot be replaced, added or removed through the published table; the 14 events keep their acceptance', () => {
  assert.equal(Object.isFrozen(START_AUTHORITY_EVENT_FIELDS), true);
  assert.equal(Object.keys(START_AUTHORITY_EVENT_FIELDS).length, 14);
  const table = START_AUTHORITY_EVENT_FIELDS as unknown as Record<string, Record<string, unknown>>;
  for (const [kind, fields] of Object.entries(table)) {
    assert.equal(Object.isFrozen(fields), true, kind);
    const before = { ...fields };
    for (const name of Object.keys(fields)) {
      assert.throws(() => { fields[name] = () => true; }, TypeError, `${kind}.${name} replaced`);
      assert.throws(() => { delete fields[name]; }, TypeError, `${kind}.${name} deleted`);
      assert.throws(() => Object.defineProperty(fields, name, { value: () => true }), TypeError, `${kind}.${name} redefined`);
    }
    assert.throws(() => { fields.extra = () => true; }, TypeError, `${kind} extended`);
    assert.deepEqual({ ...fields }, before, kind);
  }
  assert.throws(() => { table.SERIAL_STEP = {}; }, TypeError); assert.throws(() => { table.START_WORKLOAD = {}; }, TypeError);
  // The checks still reject what they rejected: wrong values, types, unknown and missing keys; the 14 valid examples pass.
  for (const x of VALID) assert.deepEqual([...startAuthorityEventSchemaRules(x)], [], x.kind as string);
  assert.deepEqual([...startAuthorityEventSchemaRules({ kind: 'SERIAL_STEP', epoch: 0 })], ['authority_event_field_invalid:serial_step.epoch']);
  assert.deepEqual([...startAuthorityEventSchemaRules({ kind: 'SERIAL_STEP', epoch: '1' })], ['authority_event_field_invalid:serial_step.epoch']);
  assert.deepEqual([...startAuthorityEventSchemaRules({ kind: 'SERIAL_STEP', epoch: E, extra: 1 })], ['authority_event_keys_invalid:serial_step']);
  assert.deepEqual([...startAuthorityEventSchemaRules({ kind: 'SERIAL_STEP' })], ['authority_event_keys_invalid:serial_step']);
  assert.deepEqual([...startAuthorityEventSchemaRules({ ...ev.ack, claim: 'STARTED' })], ['authority_event_field_invalid:start_ack.claim']);
  assert.deepEqual([...startAuthorityEventSchemaRules({ ...ev.commitOk, persistence: 'PERSISTED' })], ['authority_event_field_invalid:commit_result.persistence']);
});
