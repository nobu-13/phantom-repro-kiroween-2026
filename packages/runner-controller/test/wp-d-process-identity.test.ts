// HD-0036-A WP-5: the parse of reported OS process identity texts and the comparison with a recorded identity
// (reference-probe-process-identity.ts). The texts are synthetic strings; no process table is read and no system
// value is queried. The real-OS text form and the one-second start-time resolution stay NOT_PROVEN.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observeProcessIdentity, parseBootSession, parseProcessStatusText } from '../src/reference-probe-process-identity.ts';
import { oldRunnerGone } from '../src/reference-probe-recovery.ts';
import { processIdentityMatch } from '../src/reference-probe-watchdog.ts';

const BOOT = '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B';
const OTHER_BOOT = '00000000-1111-2222-3333-444444444444';
const RECORDED = { pid: 4321, startTimeToken: '2026-11-19T09:45:00', bootSessionId: BOOT };
const ROW = '  PID  PPID  PGID STARTED\n 4321     1  4321 Thu Nov 19 09:45:00 2026\n';
const observe = (statusText: unknown, bootSessionText: unknown = `${BOOT}\n`, recorded: unknown = RECORDED) => observeProcessIdentity({ recorded, statusText, bootSessionText });

test('WP-5 identity: a status row is parsed to (pid, ppid, pgid, start time token); no row is NO_ROW; malformed rows are UNPARSEABLE', () => {
  assert.deepEqual(parseProcessStatusText(ROW, 4321), { status: 'ROW', pid: 4321, ppid: 1, pgid: 4321, startTimeToken: '2026-11-19T09:45:00' });
  assert.deepEqual(parseProcessStatusText('4321 0 4321 Mon Jan  5 01:02:03 2026', 4321), { status: 'ROW', pid: 4321, ppid: 0, pgid: 4321, startTimeToken: '2026-01-05T01:02:03' });
  assert.deepEqual(parseProcessStatusText('  PID  PPID  PGID STARTED\n', 4321), { status: 'NO_ROW' });
  assert.deepEqual(parseProcessStatusText('', 4321), { status: 'NO_ROW' });
  for (const [text, rule] of [
    [`${ROW} 4322 1 4322 Thu Nov 19 09:45:01 2026\n`, 'status_more_than_one_row'],
    ['4321 1 4321 Thu Nov 19 2026', 'status_row_form'],
    ['4321 1 4321 Thu Nov 19 09:45:00 2026 extra', 'status_row_form'],
    ['4321 1 4321 Thu Nov 19 09:45 2026', 'status_row_start_time'],
    ['4322 1 4322 Thu Nov 19 09:45:00 2026', 'status_row_other_pid'],
    ['4321 1 0 Thu Nov 19 09:45:00 2026', 'status_row_ids'],
    ['4321 1 4321 Xyz Nov 19 09:45:00 2026', 'status_row_start_time'],
    ['4321 1 4321 Thu Foo 19 09:45:00 2026', 'status_row_start_time'],
    ['4321 1 4321 Thu Nov 32 09:45:00 2026', 'status_row_start_time'],
    ['4321 1 4321 Thu Nov 19 24:45:00 2026', 'status_row_start_time'],
    ['4321 1 4321 Thu Nov 19 09:45:00 26', 'status_row_start_time'],
    [42, 'status_text_invalid'],
    ['x'.repeat(4097), 'status_text_invalid'],
    ['4321 1 4321 Thu Nov 19 09:45:00 2026\r', 'status_text_invalid'],
  ] as const) assert.deepEqual(parseProcessStatusText(text, 4321), { status: 'UNPARSEABLE', rule }, String(text).slice(0, 40));
  assert.deepEqual(parseProcessStatusText(ROW, 0), { status: 'UNPARSEABLE', rule: 'queried_pid_invalid' });
  assert.equal(parseBootSession(` ${BOOT.toLowerCase()}\n`), BOOT);
  for (const b of ['', 'boot-a', `${BOOT}x`, 7]) assert.equal(parseBootSession(b), undefined);
});

test('WP-5 identity: SAME only for the same triple; GONE only without a row in the same boot; a reused pid and another boot are never SAME', () => {
  const same = observe(ROW);
  assert.deepEqual([same.comparison, same.pgid, same.observed], ['SAME', 4321, RECORDED]);
  assert.deepEqual([same.startTimeResolution, same.realOsProof], ['ONE_SECOND', 'NOT_PROVEN']);
  const gone = observe('  PID  PPID  PGID STARTED\n');
  assert.deepEqual([gone.comparison, gone.observed], ['GONE', 'NO_PROCESS_WITH_PID']);
  const reused = observe(' 4321 1 4321 Thu Nov 19 09:45:01 2026\n');
  assert.deepEqual([reused.comparison, reused.rules, reused.pgid], ['PID_REUSE_SUSPECTED', ['start_time_differs'], undefined]);
  const rebooted = observe(ROW, OTHER_BOOT);
  assert.deepEqual([rebooted.comparison, rebooted.rules], ['BOOT_SESSION_CHANGED', ['boot_session_changed']]);
  // The decision cores read these observations conservatively: no signal for a reused pid or another boot; a reboot
  // means the old Runner is gone for the recovery assessment.
  assert.equal(processIdentityMatch(RECORDED, same.observed), 'SAME');
  assert.equal(processIdentityMatch(RECORDED, reused.observed), 'PID_REUSED');
  assert.equal(processIdentityMatch(RECORDED, rebooted.observed), 'PID_REUSED');
  assert.equal(oldRunnerGone(RECORDED, gone.observed), 'CONFIRMED');
  assert.equal(oldRunnerGone(RECORDED, rebooted.observed), 'CONFIRMED');
  assert.equal(oldRunnerGone(RECORDED, same.observed), 'UNCONFIRMED');
});

test('WP-5 identity: missing or malformed records, boot sessions and texts are UNVERIFIABLE (never SAME, never GONE)', () => {
  for (const [r, rule] of [
    [observe(ROW, BOOT, { pid: 4321 }), 'recorded_identity_invalid'],
    [observe(ROW, BOOT, { ...RECORDED, startTimeToken: 'Thu Nov 19' }), 'recorded_identity_invalid'],
    [observe(ROW, BOOT, { ...RECORDED, bootSessionId: 'boot-a' }), 'recorded_identity_invalid'],
    [observe(ROW, null), 'boot_session_unreadable'],
    [observe(undefined), 'status_text_invalid'],
    [observe('4321 1 4321 Thu Nov 19 2026'), 'status_row_form'],
    [observe('4999 1 4999 Thu Nov 19 09:45:00 2026'), 'status_row_other_pid'],
  ] as const) {
    assert.equal(r.comparison, 'UNVERIFIABLE', rule);
    assert.deepEqual(r.rules, [rule]);
    assert.equal(r.observed, undefined, rule);
    assert.equal(processIdentityMatch(RECORDED, r.observed), 'UNVERIFIABLE');
    assert.equal(oldRunnerGone(RECORDED, r.observed), 'UNKNOWN');
  }
});
