// HD-0036-B1: the Process Identity Record schema and its binding to the ownership journal
// (reference-probe-process-identity-record.ts). Synthetic texts only; no writer exists, nothing is read from disk.
// Even a BOUND binding authorizes no signal (signalEligible false) and proves no writer (authenticity NOT_PROVEN).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical-digest.ts';
import {
  PROCESS_IDENTITY_RECORD_VERSION,
  bindProcessIdentityRecords,
  nextProcessIdentityLine,
  parseProcessIdentityRecordText,
  type ProcessIdentityFields,
  type ProcessIdentityLine,
} from '../src/reference-probe-process-identity-record.ts';

const RUN = 'rp-ctl-plain-0001';
const SESSION = '0123456789abcdef';
const BOOT = '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B';
const shaHex = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
function chain(lines: readonly Record<string, unknown>[]): string {
  let prev = 'GENESIS';
  return lines.map((l, seq) => { const body = { ...l, seq, prev }; const digest = `sha256:${shaHex(canonicalJson(body)!)}`; prev = digest; return `${canonicalJson({ ...body, digest })}\n`; }).join('');
}
const j = (recordId: number, event: string, extra: Record<string, unknown> = {}) => ({ v: 'ownership-journal/v1', runId: RUN, session: SESSION, recordId, attempt: 1, event, ...extra });
const JOURNAL = chain([j(1, 'START_INTENT', { command: '/l --version' }), j(1, 'START_CONFIRMED', { pid: 701 }), j(2, 'START_INTENT', { command: '/l list --json' }), j(2, 'START_CONFIRMED', { pid: 702 }),
  j(3, 'START_INTENT', { command: '/l list --json' }), j(3, 'NO_CHILD_CONFIRMED'), j(3, 'RESOLVED')]);
const F = (recordId: number, pid: number, over: Partial<ProcessIdentityFields> = {}): ProcessIdentityFields => ({
  runId: RUN, session: SESSION, recordId, attempt: 1, pid, pgid: pid, startTimeToken: '2026-11-19T09:45:00', bootSessionId: BOOT, ...over,
});
function record(fields: readonly ProcessIdentityFields[]): string {
  let prev: ProcessIdentityLine | undefined;
  let text = '';
  for (const f of fields) { const n = nextProcessIdentityLine(prev, f); assert.ok(n !== undefined, JSON.stringify(f)); text += n.line; prev = n.record; }
  return text;
}

test('B1 identity record: every confirmed start bound by (pid, start time, boot session) is BOUND; it still authorizes no signal', () => {
  const b = bindProcessIdentityRecords({ recordText: record([F(1, 701), F(2, 702)]), journalText: JOURNAL, runId: RUN });
  assert.deepEqual([b.status, b.rules], ['BOUND', []]);
  assert.deepEqual(b.bindings.map((x) => [x.recordId, x.pid, x.status, x.identity?.startTimeToken]), [[1, 701, 'BOUND', '2026-11-19T09:45:00'], [2, 702, 'BOUND', '2026-11-19T09:45:00']]);
  assert.deepEqual([b.signalEligible, b.authenticity, b.startTimeResolution, b.pidReuseWithinOneSecond], [false, 'NOT_PROVEN', 'ONE_SECOND', 'NOT_PROVEN']);
  // Record 3 never started a child: it needs no identity.
  assert.ok(!b.bindings.some((x) => x.recordId === 3));
  const parsed = parseProcessIdentityRecordText(record([F(1, 701)]), RUN);
  assert.ok(parsed.ok && parsed.lines[0]!.v === PROCESS_IDENTITY_RECORD_VERSION && parsed.lines[0]!.prev === 'GENESIS' && !parsed.tornTail);
});

test('B1 identity record: a missing identity, a torn tail, an unreplayable journal or another boot session is NOT_PROVEN (never identified by the pid alone)', () => {
  const cases: [unknown, unknown, string][] = [
    [record([F(1, 701)]), JOURNAL, 'identity_record_missing'],
    [undefined, JOURNAL, 'identity_record_not_available'],
    [`${record([F(1, 701), F(2, 702)])}{"torn"`, JOURNAL, 'identity_record_torn_tail'],
    [record([F(1, 701), F(2, 702)]), JOURNAL.slice(0, -1), 'journal_not_replayable:ownership_journal_incomplete'],
    [record([F(1, 701), F(2, 702)]), undefined, 'journal_not_available'],
    [record([F(1, 701), F(2, 702, { bootSessionId: '00000000-1111-2222-3333-444444444444' })]), JOURNAL, 'boot_session_differs_between_records'],
  ];
  for (const [recordText, journalText, rule] of cases) {
    const b = bindProcessIdentityRecords({ recordText, journalText, runId: RUN });
    assert.equal(b.status, 'NOT_PROVEN', rule);
    assert.ok(b.rules.includes(rule), `${rule}: ${JSON.stringify(b.rules)}`);
    assert.equal(b.signalEligible, false);
  }
  const missing = bindProcessIdentityRecords({ recordText: record([F(1, 701)]), journalText: JOURNAL, runId: RUN });
  assert.deepEqual(missing.bindings.map((x) => [x.recordId, x.status, x.identity]), [[1, 'BOUND', { pid: 701, startTimeToken: '2026-11-19T09:45:00', bootSessionId: BOOT }], [2, 'IDENTITY_MISSING', undefined]]);
});

test('B1 identity record: a broken chain, another run, a line without a journal start, another pid, a group not led by the process or a duplicate is INCONSISTENT', () => {
  const good = record([F(1, 701), F(2, 702)]);
  const cases: [string, string][] = [
    [good.replace('"seq":1', '"seq":2'), 'identity_record_chain_broken'],
    [good.replace('"pid":702', '"pid":703'), 'identity_record_digest_mismatch'],
    [record([F(1, 701, { runId: 'rp-other' })]), 'identity_record_run_mismatch'],
    [record([F(1, 701), F(2, 702), F(3, 703)]), 'identity_record_without_journal_start'],
    [record([F(9, 709)]), 'identity_record_without_journal_start'],
    [record([F(1, 799), F(2, 702)]), 'identity_record_pid_not_journal_pid'],
    [record([F(1, 701, { pgid: 1 }), F(2, 702)]), 'pgid_not_process_group_leader'],
    [record([F(1, 701), F(1, 701), F(2, 702)]), 'identity_record_duplicated'],
    ['not json\n', 'identity_record_line_malformed'],
  ];
  for (const [recordText, rule] of cases) {
    const b = bindProcessIdentityRecords({ recordText, journalText: JOURNAL, runId: RUN });
    assert.equal(b.status, 'INCONSISTENT', rule);
    assert.ok(b.rules.includes(rule), `${rule}: ${JSON.stringify(b.rules)}`);
  }
  // Fields outside the schema build no line.
  for (const over of [{ pid: 0 }, { pgid: -1 }, { startTimeToken: 'Thu Nov 19 09:45:00 2026' }, { bootSessionId: 'boot' }, { session: 'x' }, { recordId: 0 }] as Partial<ProcessIdentityFields>[])
    assert.equal(nextProcessIdentityLine(undefined, F(1, 701, over)), undefined, JSON.stringify(over));
});

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
test('static: the identity record module has no writer, changes no journal or manifest format and never makes a record signal-eligible', () => {
  const c = fs.readFileSync(path.join(SRC, 'reference-probe-process-identity-record.ts'), 'utf8');
  // (the write tokens are built from parts: this test file itself must not name a write API)
  for (const t of ["'node:fs'", `write${'File'}Sync`, `append${'File'}Sync`, `open${'Sync'}`, 'signalEligible: true']) assert.ok(!c.includes(t), t);
  assert.ok(c.includes('signalEligible: false as const,'));
});
