// HD-0036-A WP-1: the Heartbeat format and its integrity / liveness check (reference-probe-heartbeat.ts). Synthetic
// heartbeat texts in memory only; no file, no clock, no watcher. ALIVE is a statement about the text at a declared
// observer time; the shared monotonic clock and the authenticity of the writer stay NOT_PROVEN.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEARTBEAT_RULES, assessHeartbeat, nextHeartbeatLine, parseHeartbeatText, type HeartbeatRecord } from '../src/reference-probe-heartbeat.ts';

const RUN = 'rp-ctl-plain-0001';
const SESSION = '0123456789abcdef0123456789abcdef';
function chain(times: readonly number[], session = SESSION, runId = RUN): { text: string; records: HeartbeatRecord[] } {
  let prev: HeartbeatRecord | undefined;
  let text = '';
  const records: HeartbeatRecord[] = [];
  for (const t of times) {
    const n = nextHeartbeatLine(prev, { runId, session, monotonicMs: t })!;
    assert.ok(n !== undefined);
    text += n.line;
    records.push(n.record);
    prev = n.record;
  }
  return { text, records };
}
const assess = (text: string | undefined, now: number, over: Record<string, unknown> = {}) =>
  assessHeartbeat({ text, runId: RUN, expectedSession: SESSION, nowMonotonicMs: now, timeoutMs: 5_000, ...over });

test('WP-1 heartbeat: a well-formed chain younger than the timeout is ALIVE; at the timeout it is STALE; nothing proves the writer or the shared clock', () => {
  const { text, records } = chain([1_000, 2_000, 3_000]);
  assert.deepEqual(records.map((r) => r.seq), [0, 1, 2]);
  assert.equal(records[0]!.prev, 'GENESIS');
  assert.equal(records[1]!.prev, records[0]!.digest);
  const p = parseHeartbeatText(text, RUN);
  assert.ok(p.ok && p.records.length === 3 && p.tailBytes === 0);
  const alive = assess(text, 7_999);
  assert.deepEqual([alive.liveness, alive.status, alive.lastSeq, alive.ageMs, alive.escalate], ['ALIVE', 'ALIVE', 2, 4_999, false]);
  assert.deepEqual([alive.authenticity, alive.sharedMonotonicClock], ['NOT_PROVEN', 'NOT_PROVEN']);
  const stale = assess(text, 8_000);
  assert.deepEqual([stale.liveness, stale.status, stale.escalate, stale.rules], ['NOT_ALIVE', 'STALE', true, ['heartbeat_stale']]);
  assert.deepEqual([assess(undefined, 1).status, assess('', 1).status], ['ABSENT', 'ABSENT']);
});

test('WP-1 heartbeat: tampering, a gap, a second writer, a regression and a torn tail are never ALIVE', () => {
  const { text } = chain([1_000, 2_000, 3_000]);
  const lines = text.split('\n').slice(0, -1);
  const join = (l: string[]) => `${l.join('\n')}\n`;
  const cases: [string, string][] = [
    [join([lines[0]!, lines[2]!]), 'heartbeat_seq_gap'],
    [join([lines[0]!, lines[1]!.replace('"monotonicMs":2000', '"monotonicMs":2500')]), 'heartbeat_digest_mismatch'],
    [join([lines[0]!, lines[1]!.replace(/"prev":"sha256:[0-9a-f]+"/, `"prev":"sha256:${'0'.repeat(64)}"`)]), 'heartbeat_prev_mismatch'],
    [join([lines[0]!, ' ' + lines[1]!]), 'heartbeat_line_not_canonical'],
    [join([lines[0]!, '{not json']), 'heartbeat_line_not_json'],
    [join([lines[0]!.replace(RUN, 'rp-other-0001')]), 'heartbeat_run_mismatch'],
    [join([lines[0]!.replace('"v":"phantom-repro/reference-probe-heartbeat/v1"', '"v":"x"')]), 'heartbeat_format_unknown'],
  ];
  for (const [t, rule] of cases) {
    const p = parseHeartbeatText(t, RUN);
    assert.ok(!p.ok && p.rule === rule, `${rule}: ${JSON.stringify(p)}`);
    const a = assess(t, 3_100);
    assert.deepEqual([a.liveness, a.escalate], ['UNVERIFIABLE', true], rule);
  }
  // A second session in the same file (a restarted or a second writer).
  const other = chain([2_000], 'f'.repeat(32));
  const mixed = parseHeartbeatText(chain([1_000]).text + other.text.replace('"seq":0', '"seq":1'), RUN);
  assert.ok(!mixed.ok && (mixed.rule === 'heartbeat_session_changed'), JSON.stringify(mixed));
  // A monotonic regression cannot be built by the writer, and a hand-built one is refused by the parser.
  assert.equal(nextHeartbeatLine(chain([5_000]).records[0], { runId: RUN, session: SESSION, monotonicMs: 4_999 }), undefined);
  // A torn final line: the complete lines are read, liveness is not proven by a partial write.
  const torn = assess(text + '{"digest":"sha', 3_100);
  assert.deepEqual([torn.liveness, torn.status, torn.lastSeq], ['UNVERIFIABLE', 'TORN_TAIL', 2]);
  assert.deepEqual(assess('{"digest', 1).status, 'TORN_TAIL');
  // A session other than the recorded one, or none recorded.
  assert.equal(assess(other.text, 2_100).status, 'INVALID');
  assert.equal(assess(text, 3_100, { expectedSession: undefined }).status, 'SESSION_UNKNOWN');
});

test('WP-1 heartbeat: a heartbeat after the observer time is a clock anomaly (FUTURE), invalid inputs are UNVERIFIABLE, size and form are bounded', () => {
  const { text } = chain([1_000, 9_000]);
  const f = assess(text, 8_999);
  assert.deepEqual([f.liveness, f.status, f.rules], ['UNVERIFIABLE', 'FUTURE', ['heartbeat_after_observer_time']]);
  for (const over of [{ nowMonotonicMs: -1 }, { timeoutMs: 0 }, { runId: 'Bad Run' }, { nowMonotonicMs: 1.5 }]) assert.equal(assess(text, 9_000, over).status, 'INPUT_INVALID', JSON.stringify(over));
  assert.deepEqual(parseHeartbeatText(42, RUN), { ok: false, rule: 'heartbeat_text_invalid', line: -1 });
  assert.equal((parseHeartbeatText('x'.repeat(1024 * 1024 + 1), RUN) as { rule: string }).rule, 'heartbeat_text_too_large');
  for (const bad of [{ runId: 'Bad', session: SESSION, monotonicMs: 1 }, { runId: RUN, session: 'short', monotonicMs: 1 }, { runId: RUN, session: SESSION, monotonicMs: -1 }])
    assert.equal(nextHeartbeatLine(undefined, bad), undefined, JSON.stringify(bad));
  const extra = `${JSON.stringify({ a: 1 })}\n`;
  assert.equal((parseHeartbeatText(extra, RUN) as { rule: string }).rule, 'heartbeat_fields_not_closed');
  assert.equal(new Set(HEARTBEAT_RULES).size, HEARTBEAT_RULES.length);
});
