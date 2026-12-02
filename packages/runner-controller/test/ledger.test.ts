// B2-P1b: write-ahead ledger rules (order, FRESH_VM_PER_TRIAL, double cleanup, corruption, torn writes, recovery).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildLedgerRecord,
  checkAppend,
  decideRecovery,
  replayLedgerText,
  serializeLedgerRecord,
  type LedgerRecordKind,
  type LedgerView,
} from '../src/index.ts';

class Builder {
  view: LedgerView | undefined;
  text = '';
  readonly runId: string;
  constructor(runId = 'run-1') {
    this.runId = runId;
  }
  add(kind: LedgerRecordKind, data: Record<string, unknown>): this {
    const record = buildLedgerRecord(this.view, this.runId, kind, data);
    const r = checkAppend(this.view, record);
    if (!r.ok) throw new Error(`unexpected rejection ${r.rule}`);
    this.view = r.view;
    this.text += serializeLedgerRecord(record);
    return this;
  }
  rule(kind: LedgerRecordKind, data: Record<string, unknown>): string | undefined {
    const r = checkAppend(this.view, buildLedgerRecord(this.view, this.runId, kind, data));
    return r.ok ? undefined : r.rule;
  }
  t(from: string, to: string, cause: string): this {
    return this.add('TRANSITION', { from, to, cause });
  }
}

const opened = () => new Builder().add('RUN_OPENED', { policyDigest: 'sha256:' + 'a'.repeat(64) });
const admitted = () => opened().add('ADMISSION_DECIDED', { decision: 'ADMITTED', reasons: [] });
const ready = () => admitted().t('preflight', 'materializing', 'PREFLIGHT_OK').t('materializing', 'ready', 'MATERIALIZED');
const vmCreated = () =>
  ready().t('ready', 'starting', 'TRIAL_START').add('RESOURCE_INTENT', { resourceId: 'vm-0', resourceKind: 'TRIAL_VM', trialIndex: 0 }).add('RESOURCE_CREATED', { resourceId: 'vm-0' });
const collected = () =>
  vmCreated()
    .t('starting', 'running', 'TARGET_STARTED')
    .t('running', 'collecting', 'TARGET_ENDED')
    .add('DELETE_REQUESTED', { resourceId: 'vm-0' })
    .add('DELETE_VERIFIED', { resourceId: 'vm-0' })
    .add('TRIAL_RECORDED', { trialIndex: 0, outcome: 'OUTCOME_DEFERRED_TO_LATER_WP', runRecord: 'NOT_DECIDED_IN_P1B' });
const cleaned = () => collected().t('collecting', 'completed', 'ALL_TRIALS_DONE').t('completed', 'cleaning', 'CLEANUP_START').t('cleaning', 'cleaned', 'CLEANUP_VERIFIED');

test('B2-P1b a complete one-trial ledger replays to cleaned with nothing outstanding', () => {
  const b = cleaned();
  const replay = replayLedgerText(b.text);
  assert.ok(replay.ok);
  if (!replay.ok) return;
  assert.equal(replay.view.state, 'cleaned');
  assert.deepEqual(replay.view.outstanding, []);
  assert.equal(replay.view.records.length, b.view?.records.length);
  assert.deepEqual(decideRecovery(replay), { action: 'NONE', mayStartNewRun: true });
});

test('B2-P1b write-ahead order: no create result without intent, no running without a created VM', () => {
  const b = ready().t('ready', 'starting', 'TRIAL_START');
  assert.equal(b.rule('RESOURCE_CREATED', { resourceId: 'vm-0' }), 'unknown_resource');
  assert.equal(b.rule('TRANSITION', { from: 'starting', to: 'running', cause: 'TARGET_STARTED' }), 'running_without_created_trial_vm');
  b.add('RESOURCE_INTENT', { resourceId: 'vm-0', resourceKind: 'TRIAL_VM', trialIndex: 0 });
  assert.equal(b.rule('TRANSITION', { from: 'starting', to: 'running', cause: 'TARGET_STARTED' }), 'running_without_created_trial_vm');
  b.add('RESOURCE_CREATE_FAILED', { resourceId: 'vm-0' });
  assert.equal(b.rule('TRANSITION', { from: 'starting', to: 'running', cause: 'TARGET_STARTED' }), 'running_without_created_trial_vm');
  assert.equal(b.rule('RESOURCE_CREATED', { resourceId: 'vm-0' }), 'create_result_out_of_order');
  // An intent outside starting is rejected.
  assert.equal(ready().rule('RESOURCE_INTENT', { resourceId: 'vm-0', resourceKind: 'TRIAL_VM', trialIndex: 0 }), 'intent_outside_starting');
});

test('B2-P1b FRESH_VM_PER_TRIAL / parallelism 1: no second VM while one is outstanding, no reuse, trials in order', () => {
  const b = vmCreated();
  assert.equal(b.rule('RESOURCE_INTENT', { resourceId: 'vm-1', resourceKind: 'TRIAL_VM', trialIndex: 1 }), 'second_resource_while_outstanding');
  const c = collected();
  assert.equal(c.rule('TRANSITION', { from: 'collecting', to: 'starting', cause: 'NEXT_TRIAL' }), undefined);
  c.t('collecting', 'starting', 'NEXT_TRIAL');
  assert.equal(c.rule('RESOURCE_INTENT', { resourceId: 'vm-0', resourceKind: 'TRIAL_VM', trialIndex: 1 }), 'resource_id_reused');
  assert.equal(c.rule('RESOURCE_INTENT', { resourceId: 'vm-2', resourceKind: 'TRIAL_VM', trialIndex: 2 }), 'trial_index_out_of_order');
  assert.equal(c.rule('RESOURCE_INTENT', { resourceId: 'vm-1', resourceKind: 'WARM_VM', trialIndex: 1 }), 'record_data_malformed');
});

test('B2-P1b the next trial and cleaned require every resource DELETE_VERIFIED', () => {
  const b = vmCreated().t('starting', 'running', 'TARGET_STARTED').t('running', 'collecting', 'TARGET_ENDED').add('DELETE_REQUESTED', { resourceId: 'vm-0' }).add('DELETE_UNCONFIRMED', { resourceId: 'vm-0' });
  assert.equal(b.rule('TRANSITION', { from: 'collecting', to: 'starting', cause: 'NEXT_TRIAL' }), 'next_trial_with_outstanding_resource');
  b.t('collecting', 'failed', 'RESOURCE_NOT_RECOVERED').t('failed', 'cleaning', 'CLEANUP_START');
  assert.equal(b.rule('TRANSITION', { from: 'cleaning', to: 'cleaned', cause: 'CLEANUP_VERIFIED' }), 'cleaned_with_outstanding_resource');
  b.t('cleaning', 'recovery_required', 'CLEANUP_UNCONFIRMED');
  assert.equal(b.rule('TRANSITION', { from: 'recovery_required', to: 'cleaned', cause: 'RECOVERY_VERIFIED' }), 'cleaned_with_outstanding_resource');
  // A retry after an unconfirmed deletion is allowed; it is not a double cleanup.
  b.add('DELETE_REQUESTED', { resourceId: 'vm-0' }).add('DELETE_VERIFIED', { resourceId: 'vm-0' }).t('recovery_required', 'cleaned', 'RECOVERY_VERIFIED');
  assert.equal(b.view?.state, 'cleaned');
  // recovery_required without anything outstanding is rejected.
  const c = collected().t('collecting', 'completed', 'ALL_TRIALS_DONE').t('completed', 'cleaning', 'CLEANUP_START');
  assert.equal(c.rule('TRANSITION', { from: 'cleaning', to: 'recovery_required', cause: 'CLEANUP_UNCONFIRMED' }), 'recovery_required_without_outstanding');
});

test('B2-P1b double cleanup and delete results without a request are rejected', () => {
  const b = collected();
  assert.equal(b.rule('DELETE_REQUESTED', { resourceId: 'vm-0' }), 'double_cleanup');
  assert.equal(b.rule('DELETE_VERIFIED', { resourceId: 'vm-0' }), 'delete_result_without_request');
  const c = vmCreated().t('starting', 'running', 'TARGET_STARTED').t('running', 'collecting', 'TARGET_ENDED').add('DELETE_REQUESTED', { resourceId: 'vm-0' });
  assert.equal(c.rule('DELETE_REQUESTED', { resourceId: 'vm-0' }), 'delete_already_pending');
  assert.equal(c.rule('DELETE_REQUESTED', { resourceId: 'vm-9' }), 'unknown_resource');
  assert.equal(vmCreated().rule('DELETE_REQUESTED', { resourceId: 'vm-0' }), 'delete_in_wrong_state');
});

test('B2-P1b transitions follow the table and the current state; nothing after cleaned', () => {
  const b = ready();
  assert.equal(b.rule('TRANSITION', { from: 'ready', to: 'running', cause: 'TARGET_STARTED' }), 'transition_not_allowed');
  assert.equal(b.rule('TRANSITION', { from: 'preflight', to: 'materializing', cause: 'PREFLIGHT_OK' }), 'transition_from_mismatch');
  assert.equal(b.rule('TRANSITION', { from: 'ready', to: 'starting', cause: 'TIMED_OUT' }), 'record_data_malformed');
  assert.equal(b.rule('TRANSITION', { from: 'ready', to: 'CANCELLED', cause: 'CANCEL_REQUESTED' }), 'record_data_malformed');
  const done = cleaned();
  assert.equal(done.rule('TRIAL_RECORDED', { trialIndex: 1, outcome: 'NOT_STARTED_RUN_DEADLINE', runRecord: 'DO_NOT_CREATE' }), 'record_after_cleaned');
  assert.equal(done.rule('CRASH_RECOVERY_OPENED', { fromState: 'cleaned' }), 'record_after_cleaned');
});

test('B2-P1b Admission rules: decided once in preflight, materializing only when admitted, rejection fails the run', () => {
  const o = opened();
  assert.equal(o.rule('TRANSITION', { from: 'preflight', to: 'materializing', cause: 'PREFLIGHT_OK' }), 'materializing_without_admission');
  assert.equal(o.rule('TRANSITION', { from: 'preflight', to: 'failed', cause: 'ADMISSION_REJECTED' }), 'preflight_failure_cause_invalid');
  assert.equal(o.rule('ADMISSION_DECIDED', { decision: 'ADMITTED', reasons: ['NO_TRIALS'] }), 'admission_reasons_inconsistent');
  assert.equal(o.rule('ADMISSION_DECIDED', { decision: 'ADMISSION_REJECTED', reasons: [] }), 'admission_reasons_inconsistent');
  const rejected = opened().add('ADMISSION_DECIDED', { decision: 'ADMISSION_REJECTED', reasons: ['POLICY_INVALID'] });
  assert.equal(rejected.rule('ADMISSION_DECIDED', { decision: 'ADMITTED', reasons: [] }), 'admission_out_of_order');
  assert.equal(rejected.rule('TRANSITION', { from: 'preflight', to: 'materializing', cause: 'PREFLIGHT_OK' }), 'materializing_without_admission');
  assert.equal(rejected.rule('TRIAL_RECORDED', { trialIndex: 0, outcome: 'NOT_STARTED_RUN_DEADLINE', runRecord: 'DO_NOT_CREATE' }), 'trial_without_admission');
  rejected.t('preflight', 'failed', 'ADMISSION_REJECTED').t('failed', 'cleaning', 'CLEANUP_START').t('cleaning', 'cleaned', 'CLEANUP_VERIFIED');
  assert.equal(rejected.view?.resources.length, 0);
  assert.equal(admitted().rule('TRANSITION', { from: 'preflight', to: 'failed', cause: 'ADMISSION_REJECTED' }), 'preflight_failure_cause_invalid');
  assert.equal(admitted().rule('TRANSITION', { from: 'preflight', to: 'failed', cause: 'RUN_DEADLINE' }), 'preflight_failure_cause_invalid');
});

test('B2-P1b per-trial RunRecord decisions are closed and consistent with the outcome', () => {
  const c = collected();
  assert.equal(c.rule('TRIAL_RECORDED', { trialIndex: 1, outcome: 'NOT_STARTED_RUN_DEADLINE', runRecord: 'CREATE' }), 'run_record_decision_inconsistent');
  assert.equal(c.rule('TRIAL_RECORDED', { trialIndex: 1, outcome: 'STARTED_TIMEOUT_RUN_DEADLINE', runRecord: 'DO_NOT_CREATE' }), 'run_record_decision_inconsistent');
  assert.equal(c.rule('TRIAL_RECORDED', { trialIndex: 1, outcome: 'STARTED_TIMEOUT', runRecord: 'CREATE' }), 'record_data_malformed');
  assert.equal(c.rule('TRIAL_RECORDED', { trialIndex: 3, outcome: 'NOT_STARTED_RUN_DEADLINE', runRecord: 'DO_NOT_CREATE' }), 'trial_index_out_of_order');
  assert.equal(c.rule('TRIAL_RECORDED', { trialIndex: 0, outcome: 'NOT_STARTED_RUN_DEADLINE', runRecord: 'DO_NOT_CREATE' }), 'trial_index_out_of_order');
});

// --- corruption and torn writes --------------------------------------------------------------------------
const lines = (text: string) => text.slice(0, -1).split('\n');
const join = (ls: string[]) => `${ls.join('\n')}\n`;

test('B2-P1b corrupt ledgers are untrusted: digest, chain, sequence, canonical form, JSON, fields, kind, run id', () => {
  const base = lines(cleaned().text);
  const edit = (i: number, fn: (r: Record<string, unknown>) => void, keepDigest = true) => {
    const ls = [...base];
    const r = JSON.parse(ls[i] as string) as Record<string, unknown>;
    fn(r);
    if (!keepDigest) delete r.digest;
    ls[i] = JSON.stringify(r);
    return join(ls);
  };
  const cases: [string, string][] = [
    [edit(2, (r) => ((r.data as Record<string, unknown>).to = 'failed')), 'digest_mismatch'],
    [edit(2, (r) => (r.prev = 'sha256:' + '0'.repeat(64))), 'chain_broken'],
    [join(base.filter((_, i) => i !== 4)), 'sequence_gap'],
    [join([...base.slice(0, 3), base[4] as string, base[3] as string, ...base.slice(5)]), 'sequence_gap'],
    [join([...base.slice(0, 5), base[4] as string, ...base.slice(5)]), 'sequence_gap'],
    [join([base[0] as string, '{not json', ...base.slice(1)]), 'line_not_json'],
    [join([base[0] as string, ' ' + (base[1] as string), ...base.slice(2)]), 'line_not_canonical'],
    ['', 'ledger_empty'],
  ];
  for (const [text, rule] of cases) {
    const replay = replayLedgerText(text);
    assert.equal(replay.ok, false, rule);
    if (!replay.ok) assert.equal(replay.rule, rule);
    assert.equal(decideRecovery(replay).action, 'LEDGER_UNTRUSTED');
    assert.equal(decideRecovery(replay).mayStartNewRun, false);
  }
  // Re-serialised in canonical form but with a changed value: the digest no longer matches.
  const parsed = JSON.parse(base[5] as string) as { data: Record<string, unknown> };
  parsed.data.resourceId = 'vm-x';
  const forged = [...base];
  forged[5] = JSON.stringify(Object.fromEntries(Object.entries(parsed).sort(([a], [b]) => (a < b ? -1 : 1))));
  const keySorted = (v: unknown): unknown =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, keySorted((v as Record<string, unknown>)[k])])) : v;
  forged[5] = JSON.stringify(keySorted(parsed));
  const replay = replayLedgerText(join(forged));
  assert.ok(!replay.ok && replay.rule === 'digest_mismatch');
  // A different run id in the middle, an unknown kind, an extra field and an unknown version.
  const other = new Builder('run-2').add('RUN_OPENED', { policyDigest: 'x' });
  for (const [text, rule] of [
    [join([base[0] as string, ...lines(other.text).slice(0, 1), ...base.slice(1)]), 'sequence_gap'],
    [join([JSON.stringify(keySorted({ ...JSON.parse(base[0] as string), extra: 1 }))]), 'record_malformed'],
    [join([JSON.stringify(keySorted({ ...JSON.parse(base[0] as string), v: 'run-ledger/v2' }))]), 'unknown_ledger_version'],
    [join([JSON.stringify(keySorted({ ...JSON.parse(base[0] as string), kind: 'VM_REUSED' }))]), 'unknown_record_kind'],
  ] as const) {
    const r = replayLedgerText(text);
    assert.ok(!r.ok, rule);
    if (!r.ok) assert.equal(r.rule, rule);
  }
});

test('B2-P1b a torn final line is not applied; recovery is required; after cleaned it is untrusted', () => {
  const b = vmCreated();
  const next = serializeLedgerRecord(buildLedgerRecord(b.view, 'run-1', 'TRANSITION', { from: 'starting', to: 'running', cause: 'TARGET_STARTED' }));
  const torn = b.text + next.slice(0, 40);
  const replay = replayLedgerText(torn);
  assert.ok(replay.ok);
  if (!replay.ok) return;
  assert.equal(replay.view.state, 'starting');
  assert.equal(replay.tailPartialBytes, 40);
  const decision = decideRecovery(replay);
  assert.equal(decision.action, 'RECOVER');
  if (decision.action === 'RECOVER') {
    assert.deepEqual(decision.outstanding, ['vm-0']);
    assert.equal(decision.openCrashRecovery, true);
    assert.equal(decision.tailPartialBytes, 40);
  }
  const afterCleaned = replayLedgerText(cleaned().text + '{"v":');
  assert.deepEqual(decideRecovery(afterCleaned), { action: 'LEDGER_UNTRUSTED', mayStartNewRun: false, rule: 'partial_record_after_cleaned' });
});

test('B2-P1b recovery decision: every non-cleaned state needs recovery; intents and failed creations are outstanding', () => {
  const intentOnly = ready().t('ready', 'starting', 'TRIAL_START').add('RESOURCE_INTENT', { resourceId: 'vm-0', resourceKind: 'TRIAL_VM', trialIndex: 0 });
  const d1 = decideRecovery(replayLedgerText(intentOnly.text));
  assert.ok(d1.action === 'RECOVER' && d1.outstanding.join() === 'vm-0' && d1.openCrashRecovery);
  const failedCreate = intentOnly.add('RESOURCE_CREATE_FAILED', { resourceId: 'vm-0' });
  const d2 = decideRecovery(replayLedgerText(failedCreate.text));
  assert.ok(d2.action === 'RECOVER' && d2.outstanding.join() === 'vm-0');
  const midRun = decideRecovery(replayLedgerText(collected().text));
  assert.ok(midRun.action === 'RECOVER' && midRun.outstanding.length === 0 && midRun.openCrashRecovery && midRun.mayStartNewRun === false);
  // Crash recovery is opened once and cannot be opened from another state than the recorded one.
  const c = collected();
  assert.equal(c.rule('CRASH_RECOVERY_OPENED', { fromState: 'running' }), 'crash_from_state_mismatch');
  c.add('CRASH_RECOVERY_OPENED', { fromState: 'collecting' });
  assert.equal(c.rule('CRASH_RECOVERY_OPENED', { fromState: 'recovery_required' }), 'already_recovery_required');
  assert.equal(collected().rule('TAIL_REPAIRED', { droppedBytes: 5 }), 'tail_repair_outside_recovery');
});
