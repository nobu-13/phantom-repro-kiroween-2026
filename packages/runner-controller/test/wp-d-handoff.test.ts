// HD-0036-B2-P3-B: the Handoff contract (reference-probe-handoff.ts). Plain data only: records are built and verified in
// memory; nothing is read or written. A verified set is consistent text, never an authentic, rooted or durable one.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  HANDOFF_FILE_NAMES, HANDOFF_ISSUER_BOUND, HANDOFF_ROOT_BINDING_BOUND, MAX_HANDOFF_RECORD_BYTES, buildHandoffRecord, buildHumanGateRecordAfterDecision, isHandoffKind, parseHandoffRecord, verifyHandoffSet,
  type HandoffFile, type HumanGateFields,
} from '../src/reference-probe-handoff.ts';
import { BINDING, EXPECT, d, h01, h02gate, h02grant, h99 } from './support/handoff-fixtures.ts';

// A record text re-encoded with one field changed and a correct digest (consistent forgery).
function reforge(f: HandoffFile, change: (r: Record<string, unknown>) => void): HandoffFile {
  const r = JSON.parse(f.text) as Record<string, unknown>;
  change(r);
  delete r.digest;
  const keys = Object.keys(r).sort();
  const canon = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : typeof v === 'object' && v !== null ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v));
  const body = `{${keys.map((k) => `${JSON.stringify(k)}:${canon(r[k])}`).join(',')}}`;
  const digest = `sha256:${createHash('sha256').update(body).digest('hex')}`;
  return { name: f.name, text: `${canon({ ...r, digest })}\n` };
}

test('B2-P3-B handoff: the three records build as canonical closed JSON with one final newline; a full set verifies; nothing is authentic, rooted or durable', () => {
  const a = h01();
  const b = h02grant(a);
  assert.deepEqual([a.name, b.name], [HANDOFF_FILE_NAMES.WATCH_STARTED, HANDOFF_FILE_NAMES.START_DECISION]);
  assert.ok(a.text.endsWith('}\n') && a.text.indexOf('\n') === a.text.length - 1);
  assert.ok(new TextEncoder().encode(a.text).length <= MAX_HANDOFF_RECORD_BYTES);
  const v1 = verifyHandoffSet([a], EXPECT);
  assert.equal(v1.status, 'WATCH_STARTED_ONLY'); assert.deepEqual([...v1.rules], []);
  const v2 = verifyHandoffSet([a, b], EXPECT);
  assert.equal(v2.status, 'START_GRANTED'); assert.equal(v2.decision, 'START_GRANT');
  assert.deepEqual([v2.authenticity, v2.issuer, v2.rootBinding, v2.durability, v2.exclusivityOnRealFileSystem], ['NOT_PROVEN', 'NOT_BOUND', 'NOT_BOUND', 'NOT_PROVEN_ON_REAL_OS', 'NOT_PROVEN']);
  assert.equal(v2.records[1]!.observedRegistration!.trust, 'RUNNER_CLAIM_NOT_VERIFIED');
  assert.equal(verifyHandoffSet([], EXPECT).status, 'NONE');
  assert.equal(HANDOFF_ISSUER_BOUND, false); assert.equal(HANDOFF_ROOT_BINDING_BOUND, false);
  // The given observation of the identities must agree.
  assert.equal(verifyHandoffSet([a, b], { ...EXPECT, handoffRootIdentity: { dev: 16777230, ino: 100 }, runDirectoryIdentity: { dev: 16777230, ino: 101 } }).status, 'START_GRANTED');
  assert.ok(verifyHandoffSet([a, b], { ...EXPECT, runDirectoryIdentity: { dev: 16777230, ino: 999 } }).rules.includes('handoff_binding_mismatch:observed_run_directory_identity'));
});

test('B2-P3-B handoff: the decision slot: one 02 per run; a grant and a gate before the grant are values of one slot; 99 follows the decision with the matching phase', () => {
  const a = h01();
  const grant = h02grant(a);
  const gate = h02gate(a);
  assert.equal(verifyHandoffSet([a, gate], EXPECT).status, 'GATED_BEFORE_START_GRANT');
  assert.ok(verifyHandoffSet([a, gate], EXPECT).rules.includes('start_decision_is_gate'));
  assert.equal(verifyHandoffSet([a, grant, h99(grant, 'AFTER_START_GRANT')], EXPECT).status, 'GATED_AFTER_START_GRANT');
  assert.equal(verifyHandoffSet([a, gate, h99(gate, 'BEFORE_START_GRANT')], EXPECT).status, 'GATED_BEFORE_START_GRANT');
  // Two decisions for one run (a grant and a gate, or the same decision twice) cannot be one directory's set.
  assert.deepEqual([...verifyHandoffSet([a, grant, gate], EXPECT).rules], ['handoff_record_duplicated']);
  assert.deepEqual([...verifyHandoffSet([a, grant, grant], EXPECT).rules], ['handoff_record_duplicated']);
  // A phase that does not follow the decision.
  assert.deepEqual([...verifyHandoffSet([a, grant, h99(grant, 'BEFORE_START_GRANT')], EXPECT).rules], ['human_gate_phase_not_decision']);
  assert.deepEqual([...verifyHandoffSet([a, gate, h99(gate, 'AFTER_START_GRANT')], EXPECT).rules], ['human_gate_phase_not_decision']);
  // A grant cannot carry gate reasons; a gate cannot grant.
  assert.equal(buildHandoffRecord('START_DECISION', BINDING, { decision: 'START_GRANT', observedRegistration: { source: 'RUNNER_REGISTRY_CLAIM', claimDigest: d('c'), trust: 'RUNNER_CLAIM_NOT_VERIFIED' }, grant: 'SINGLE_START', gateReasons: ['x'] }, d('p')), undefined);
  assert.equal(buildHandoffRecord('START_DECISION', BINDING, { decision: 'BEFORE_START_GRANT_GATE', observedRegistration: { source: 'NONE', claimDigest: 'NOT_RECORDED', trust: 'NOT_OBSERVED' }, grant: 'SINGLE_START', gateReasons: ['x'] }, d('p')), undefined);
  assert.equal(buildHandoffRecord('START_DECISION', BINDING, { decision: 'START_GRANT', observedRegistration: { source: 'RUNNER_REGISTRY_CLAIM', claimDigest: d('c'), trust: 'VERIFIED' as never }, grant: 'SINGLE_START', gateReasons: [] }, d('p')), undefined,
    'a registry claim is never verified');
  // A consistently forged grant that turns a gate into a grant still verifies as text (authenticity NOT_PROVEN).
  const forged = reforge(gate, (r) => { r.decision = 'START_GRANT'; r.grant = 'SINGLE_START'; r.gateReasons = []; r.observedRegistration = { source: 'RUNNER_REGISTRY_CLAIM', claimDigest: d('c'), trust: 'RUNNER_CLAIM_NOT_VERIFIED' }; });
  const fv = verifyHandoffSet([a, forged], EXPECT);
  assert.equal(fv.status, 'START_GRANTED'); assert.equal(fv.authenticity, 'NOT_PROVEN');
});

test('B2-P3-B handoff: fail-closed with its reason: missing, torn, partial, oversized, open keys, wrong types, bad digest, gap, wrong prev, another run / nonce / authorization / boot session (replay)', () => {
  const a = h01();
  const b = h02grant(a);
  const cases: [string, unknown, string][] = [
    ['02 without 01', [b], 'handoff_sequence_gap'],
    ['99 without 02', [a, h99(b, 'AFTER_START_GRANT')], 'handoff_sequence_gap'],
    ['torn 01', [{ name: a.name, text: a.text.slice(0, 40) }], 'handoff_record_torn'],
    ['partial 02 (no newline)', [a, { name: b.name, text: b.text.slice(0, -1) }], 'handoff_record_torn'],
    ['two newlines', [{ name: a.name, text: `${a.text}\n` }], 'handoff_record_torn'],
    ['oversized', [{ name: a.name, text: `${' '.repeat(MAX_HANDOFF_RECORD_BYTES)}\n` }], 'handoff_record_too_large'],
    ['not canonical (spaces)', [{ name: a.name, text: `${JSON.stringify(JSON.parse(a.text), null, 1)}\n`.replace(/\n(?=.)/g, ' ') }], 'handoff_record_not_canonical'],
    ['unknown key', [reforge(a, (r) => { r.extra = 'x'; })], 'handoff_record_keys_not_closed'],
    ['missing key', [reforge(a, (r) => { delete r.watchStartedDigest; })], 'handoff_record_keys_not_closed'],
    ['wrong type seq', [reforge(a, (r) => { r.seq = '1'; })], 'handoff_sequence_invalid'],
    ['wrong seq', [reforge(a, (r) => { r.seq = 2; })], 'handoff_sequence_invalid'],
    ['wrong schema', [reforge(a, (r) => { r.schema = 'phantom-repro/other'; })], 'handoff_record_schema_unknown'],
    ['wrong version', [reforge(a, (r) => { r.version = 2; })], 'handoff_record_schema_unknown'],
    ['bad identity type', [reforge(a, (r) => { r.runDirectoryIdentity = { dev: 1, ino: '2' }; })], 'handoff_record_binding_form_invalid'],
    ['digest mismatch', [{ name: a.name, text: a.text.replace(/"digest":"sha256:[0-9a-f]{64}"/, `"digest":"${d('other')}"`) }], 'handoff_digest_mismatch'],
    ['value changed without the digest', [{ name: a.name, text: a.text.replace(BINDING.watchdogSession, 'b'.repeat(32)) }], 'handoff_digest_mismatch'],
    ['prev of 01 not GENESIS', [reforge(a, (r) => { r.prev = d('x'); })], 'handoff_prev_mismatch'],
    ['prev of 02 not 01', [a, reforge(b, (r) => { r.prev = d('x'); })], 'handoff_prev_mismatch'],
    ['another run', [h01({ ...BINDING, runId: 'rp-other-0002' })], 'handoff_binding_mismatch:run'],
    ['another nonce (replay)', [h01({ ...BINDING, nonceDigest: d('nonce-0') })], 'handoff_replay_or_foreign_record'],
    ['another authorization', [h01({ ...BINDING, authorizationDigest: d('authorization-0') })], 'handoff_binding_mismatch:authorization'],
    ['another boot session', [h01({ ...BINDING, bootSessionId: '00000000-1111-2222-3333-444444444444' })], 'handoff_binding_mismatch:boot_session'],
    ['another watchdog session in 02', [a, h02grant(a, { ...BINDING, watchdogSession: 'c'.repeat(32) })], 'handoff_binding_mismatch:watchdog_session'],
    ['another run directory in 02', [a, h02grant(a, { ...BINDING, runDirectoryIdentity: { dev: 16777230, ino: 102 } })], 'handoff_binding_mismatch:run_directory_identity'],
    ['unknown file name', [{ name: '03-extra.json', text: a.text }], 'handoff_file_name_unknown'],
    ['not a list', 'x', 'handoff_files_invalid'],
  ];
  for (const [name, files, rule] of cases) {
    const v = verifyHandoffSet(files, EXPECT);
    assert.equal(v.status, 'INVALID', name); assert.ok(v.rules.includes(rule), `${name}: ${v.rules}`); assert.equal(v.decision, 'NONE', name);
  }
  assert.ok(verifyHandoffSet([a], { ...EXPECT, nonceDigest: 'x' }).rules.includes('expectation_nonce_digest_invalid'));
  assert.deepEqual(parseHandoffRecord('WATCH_STARTED', undefined), { ok: false, rule: 'handoff_text_invalid' });
  assert.equal(buildHandoffRecord('WATCH_STARTED', { ...BINDING, runId: 'Bad Id' }, { lifecycleIdentity: { dev: 1, ino: 2 }, watchStartedDigest: d('a'), watchStartedReceiptDigest: d('b') }, 'GENESIS'), undefined);
  assert.equal(buildHandoffRecord('WATCH_STARTED', BINDING, { lifecycleIdentity: { dev: 1, ino: 2 }, watchStartedDigest: d('a'), watchStartedReceiptDigest: d('b') }, d('not genesis')), undefined);
});

test('B2-P3-B-A1 handoff: a 99 is built only after a verified 02 of this run (absent, torn, foreign or already gated 02 builds none); the 02 read is caller-supplied, not independent', () => {
  const a = h01();
  const grant = h02grant(a);
  const gate = h02gate(a);
  const after: HumanGateFields = { phase: 'AFTER_START_GRANT', reasons: ['heartbeat_stalled'], lifecycleGateDigest: 'NOT_RECORDED', gatePersistence: 'GATE_PERSIST_FAILED' };
  const before: HumanGateFields = { ...after, phase: 'BEFORE_START_GRANT' };
  const ok = buildHumanGateRecordAfterDecision([a, grant], EXPECT, BINDING, after);
  assert.equal(ok.status, 'BUILT'); assert.equal(ok.rule, undefined); assert.equal(ok.decision02Reader, 'CALLER_SUPPLIED_NOT_INDEPENDENT'); assert.equal(ok.authenticity, 'NOT_PROVEN');
  assert.equal(JSON.parse(ok.file!.text).prev, JSON.parse(grant.text).digest);
  assert.equal(verifyHandoffSet([a, grant, ok.file!], EXPECT).status, 'GATED_AFTER_START_GRANT');
  assert.equal(buildHumanGateRecordAfterDecision([a, gate], EXPECT, BINDING, before).status, 'BUILT');
  const cases: [string, unknown, HumanGateFields, string][] = [
    ['02 absent (grant write failed)', [a], after, 'human_gate_99_decision_02_absent'],
    ['nothing at all', [], after, 'human_gate_99_decision_02_absent'],
    ['02 torn (write unknown, partial)', [a, { name: grant.name, text: grant.text.slice(0, 20) }], after, 'human_gate_99_decision_02_not_verified'],
    ['02 of another nonce', [a, h02grant(a, { ...BINDING, nonceDigest: d('nonce-0') })], after, 'human_gate_99_decision_02_not_verified'],
    ['99 already present', [a, grant, h99(grant, 'AFTER_START_GRANT')], after, 'human_gate_99_already_present'],
    ['phase not the decision (grant)', [a, grant], before, 'human_gate_phase_not_decision'],
    ['phase not the decision (gate)', [a, gate], after, 'human_gate_phase_not_decision'],
    ['invalid fields', [a, grant], { ...after, reasons: [] }, 'human_gate_99_fields_invalid'],
  ];
  for (const [name, files, fields, rule] of cases) {
    const r = buildHumanGateRecordAfterDecision(files, EXPECT, BINDING, fields);
    assert.equal(r.status, 'NOT_BUILT', name); assert.equal(r.file, undefined, name); assert.equal(r.rule, rule, name);
  }
  // A 99 of another watchdog session would not complete this set.
  assert.equal(buildHumanGateRecordAfterDecision([a, grant], EXPECT, { ...BINDING, watchdogSession: 'c'.repeat(32) }, after).rule, 'human_gate_99_not_consistent_with_set');
});

test('B2-P3-B-A2 handoff: a kind outside the three (constructor, toString, __proto__, any unknown name or a non-string) is refused without an exception', () => {
  const a = h01();
  const ws = { lifecycleIdentity: { dev: 16777230, ino: 200 }, watchStartedDigest: d('ws'), watchStartedReceiptDigest: d('receipt') };
  for (const kind of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'UNKNOWN_KIND', 'watch_started', '', 1, undefined, null, {}, ['WATCH_STARTED']] as unknown[]) {
    const label = String(kind);
    assert.equal(isHandoffKind(kind), false, label);
    assert.doesNotThrow(() => buildHandoffRecord(kind as never, BINDING, ws, 'GENESIS'), label);
    assert.equal(buildHandoffRecord(kind as never, BINDING, ws, 'GENESIS'), undefined, label);
    assert.doesNotThrow(() => parseHandoffRecord(kind as never, a.text), label);
    assert.deepEqual(parseHandoffRecord(kind as never, a.text), { ok: false, rule: 'handoff_kind_unknown' }, label);
  }
  for (const kind of ['WATCH_STARTED', 'START_DECISION', 'HUMAN_GATE']) assert.equal(isHandoffKind(kind), true, kind);
  assert.equal(parseHandoffRecord('WATCH_STARTED', a.text).ok, true);
  assert.ok(buildHandoffRecord('WATCH_STARTED', BINDING, ws, 'GENESIS') !== undefined);
});
