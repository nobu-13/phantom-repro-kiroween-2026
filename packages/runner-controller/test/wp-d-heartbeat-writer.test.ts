// HD-0036-B2-P2 (P2A): the Heartbeat Writer decision core over an in-memory append port (no file is touched; the "file"
// is a byte array). Heartbeat v1 is unchanged: what the writer leaves is read back with parseHeartbeatText /
// assessHeartbeat. A partial line stops the writer for good and stays a torn tail; nothing proves authenticity or an end.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEARTBEAT_FORMAT, assessHeartbeat, parseHeartbeatText } from '../src/reference-probe-heartbeat.ts';
import { HEARTBEAT_PATH_CONTRACT, HEARTBEAT_WRITER_BOUND, closeHeartbeatWriter, openHeartbeatWriter, writeHeartbeatLine, type HeartbeatAppendPort } from '../src/reference-probe-heartbeat-writer.ts';

const RUN = 'rp-ctl-plain-0001';
const S = '0123456789abcdef0123456789abcdef';
const PATH = '/Users/op/.prc-private/evidence/heartbeat/rp-ctl-plain-0001.ndjson';
function fakeAppend(plan: readonly string[] = [], exists = false) {
  const calls: string[] = [];
  let file = new Uint8Array();
  const handle = Object.freeze({ fakeHeartbeat: 1 });
  let i = 0;
  const port: HeartbeatAppendPort = {
    createExclusive: () => { calls.push('create'); return exists ? { status: 'EXISTS' } : { status: 'CREATED', handle }; },
    writeOnce: (_h, bytes) => {
      calls.push('write');
      const mode = plan[i++] ?? 'ok';
      const keep = mode === 'partial' ? bytes.length - 7 : mode === 'disk_full' ? 4 : mode === 'ok' ? bytes.length : 0;
      const next = new Uint8Array(file.length + keep); next.set(file); next.set(bytes.subarray(0, keep), file.length); file = next;
      if (mode === 'throw') throw new Error('io /Users/op');
      if (mode === 'bad') return { status: 'WRITTEN' } as never;
      return { status: mode === 'disk_full' ? 'DISK_FULL' : mode === 'quota' ? 'QUOTA_EXCEEDED' : mode === 'failed' ? 'FAILED' : 'WRITTEN', bytesWritten: keep };
    },
    close: () => { calls.push('close'); return 'CLOSED'; },
  };
  return { port, calls, text: () => new TextDecoder().decode(file) };
}
const open = (port: HeartbeatAppendPort, over: Record<string, unknown> = {}) => openHeartbeatWriter({ origin: 'TEST', path: PATH, runId: RUN, session: S, ...over } as never, port);

test('B2-P2 heartbeat writer: canonical v1 lines, one write each, seq 0..n, one session; the file reads back as a valid v1 chain; nothing proves authenticity or the end', () => {
  const f = fakeAppend();
  const { result, writer } = open(f.port);
  assert.equal(result.status, 'OPEN');
  for (const t of [100, 200, 200, 350]) assert.equal(writeHeartbeatLine(writer, t).status, 'WRITTEN');
  const parsed = parseHeartbeatText(f.text(), RUN);
  assert.ok(parsed.ok && parsed.records.length === 4 && parsed.tailBytes === 0);
  assert.deepEqual(parsed.ok && parsed.records.map((r) => [r.seq, r.session, r.v]), [[0, S, HEARTBEAT_FORMAT], [1, S, HEARTBEAT_FORMAT], [2, S, HEARTBEAT_FORMAT], [3, S, HEARTBEAT_FORMAT]]);
  assert.equal(f.calls.filter((c) => c === 'write').length, 4);
  const w = writeHeartbeatLine(writer, 400);
  assert.equal(w.authenticity, 'NOT_PROVEN'); assert.equal(w.runnerEnd, 'NOT_PROVEN'); assert.equal(w.retry, 'NONE'); assert.equal(w.autoRestart, 'NONE');
  assert.equal(closeHeartbeatWriter(writer).status, 'CLOSED');
  assert.equal(closeHeartbeatWriter(writer).status, 'REFUSED', 'one close attempt'); assert.equal(f.calls.filter((c) => c === 'close').length, 1);
  assert.equal(writeHeartbeatLine(writer, 500).status, 'REFUSED');
  assert.ok(!/end|stop|done/i.test(f.text().replace(/"v":"[^"]+"/g, '')), 'no end declaration in v1 lines');
  assert.equal(HEARTBEAT_WRITER_BOUND, false); assert.equal(HEARTBEAT_PATH_CONTRACT, null);
});

test('B2-P2 heartbeat writer: a partial, failed, thrown, full-disk or quota write stops the writer for good; a partial line stays a torn tail (the Watchdog sees it); no retry, no restart', () => {
  for (const mode of ['partial', 'throw', 'disk_full', 'quota', 'failed', 'bad']) {
    const f = fakeAppend(['ok', mode]);
    const { writer } = open(f.port);
    assert.equal(writeHeartbeatLine(writer, 1).status, 'WRITTEN');
    const r = writeHeartbeatLine(writer, 2);
    assert.equal(r.status, 'STOPPED', mode); assert.equal(r.seq, 0, mode);
    assert.deepEqual([...r.rules], [{ partial: 'heartbeat_partial_write', throw: 'heartbeat_write_threw', disk_full: 'heartbeat_disk_full', quota: 'heartbeat_quota_exceeded', failed: 'heartbeat_write_failed', bad: 'heartbeat_write_answer_invalid' }[mode]], mode);
    assert.equal(writeHeartbeatLine(writer, 3).status, 'REFUSED', mode); assert.ok(writeHeartbeatLine(writer, 4).rules.includes('heartbeat_writer_stopped'), mode);
    assert.equal(f.calls.filter((c) => c === 'write').length, 2, `${mode}: never retried, nothing after the stop`);
    if (mode === 'partial' || mode === 'disk_full') {
      assert.equal(r.tornTailPossible, true, mode);
      const a = assessHeartbeat({ text: f.text(), runId: RUN, expectedSession: S, nowMonotonicMs: 3, timeoutMs: 1000 });
      assert.equal(a.status, 'TORN_TAIL', mode); assert.equal(a.escalate, true, mode);
    }
  }
  // A regressed monotonic time is not written (nextHeartbeatLine refuses it): the writer stops.
  const g = fakeAppend();
  const { writer } = open(g.port);
  writeHeartbeatLine(writer, 10);
  assert.equal(writeHeartbeatLine(writer, 9).status, 'STOPPED'); assert.equal(g.calls.filter((c) => c === 'write').length, 1);
});

test('B2-P2 heartbeat writer: an existing file is never replaced; PRODUCTION, a bad request or an unissued writer is refused before any write', () => {
  const e = fakeAppend([], true);
  assert.ok(open(e.port).result.rules.includes('heartbeat_file_exists_never_replaced')); assert.equal(open(e.port).writer, undefined);
  const f = fakeAppend();
  assert.deepEqual([...open(f.port, { origin: 'PRODUCTION' }).result.rules], ['production_heartbeat_writer_not_bound']);
  assert.equal(f.calls.length, 0, 'production asks nothing');
  for (const over of [{ origin: 'X' }, { path: 'relative.ndjson' }, { session: 'ABC' }, { runId: 'Bad Id' }]) assert.equal(open(fakeAppend().port, over).result.status, 'REFUSED', JSON.stringify(over));
  assert.equal(writeHeartbeatLine({ heartbeatWriter: true }, 1).status, 'REFUSED');
  assert.equal(closeHeartbeatWriter({ heartbeatWriter: true }).status, 'REFUSED');
});
