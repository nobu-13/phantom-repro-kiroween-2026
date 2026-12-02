// B2 pre-smoke hardening WP5: the supervision logic over a FAKE process primitive. No program is started; the fake
// simulates time and exits. The outcomes are checked through classifyProcessOutcome (the transport's own classifier).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RealLimaTransport } from '../src/process-transport.ts';
import { realTransportWithFakeAdapterForTests } from '../src/testing/transports-for-tests.ts';
import { CONTEXT } from './support/lima-fakes.ts';
import { STOP_POLICY, SupervisedProcessAdapter, buildLimaCommand, classifyProcessOutcome, superviseProcess, type PrimitiveExit, type ProcessPrimitive, type ProcessRunSpec } from '../src/index.ts';

const SPEC: ProcessRunSpec = Object.freeze({
  file: '/opt/phantom/tools/lima-2.2.1/bin/limactl',
  args: ['list', '--json'],
  env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
  shell: false,
  stdin: 'ignore',
  timeoutMs: 1000,
  graceMs: STOP_POLICY.graceMs,
  killReapBoundMs: STOP_POLICY.killReapBoundMs,
  maxStdoutBytes: 16,
  maxStderrBytes: 16,
});

interface Script {
  startOk?: boolean;
  // Elapsed time at which the process exits by itself (undefined = never).
  exitsAt?: number;
  exit?: { code: number } | { signal: string };
  // Exit after SIGTERM / SIGKILL at this elapsed time (undefined = ignores the signal).
  onTerm?: number;
  onKill?: number;
  signalFails?: boolean;
  stdout?: string;
  stdoutTruncated?: boolean;
  throwIn?: 'waitForExit' | 'output' | 'signal';
}

class FakePrimitive implements ProcessPrimitive {
  readonly s: Script;
  readonly log: string[] = [];
  released = 0;
  #now = 0;
  #exitAt: number | undefined;
  #exit: { code: number } | { signal: string } | undefined;
  constructor(s: Script) {
    this.s = s;
    this.#exitAt = s.exitsAt;
    this.#exit = s.exit ?? { code: 0 };
  }
  start(spec: ProcessRunSpec) {
    this.log.push(`start:${spec.args.join(' ')}`);
    return this.s.startOk === false ? { ok: false as const } : { ok: true as const, handle: this };
  }
  waitForExit(_h: unknown, until: number): PrimitiveExit {
    this.log.push(`wait:${until}`);
    if (this.s.throwIn === 'waitForExit') throw new Error('primitive failure');
    if (this.#exitAt !== undefined && this.#exitAt <= until) {
      this.#now = this.#exitAt;
      return { exited: true, exit: this.#exit as { code: number } };
    }
    this.#now = until;
    return { exited: false };
  }
  signal(_h: unknown, sig: 'SIGTERM' | 'SIGKILL'): boolean {
    this.log.push(`signal:${sig}`);
    if (this.s.throwIn === 'signal') throw new Error('primitive failure');
    if (this.s.signalFails === true) return false;
    const at = sig === 'SIGTERM' ? this.s.onTerm : this.s.onKill;
    if (at !== undefined && (this.#exitAt === undefined || this.#exitAt > at)) {
      this.#exitAt = at;
      this.#exit = { signal: sig };
    }
    return true;
  }
  output() {
    if (this.s.throwIn === 'output') throw new Error('primitive failure');
    return { stdout: this.s.stdout ?? '', stderr: '', stdoutTruncated: this.s.stdoutTruncated ?? false, stderrTruncated: false };
  }
  elapsedMs(): number {
    return this.#now;
  }
  release(): void {
    this.released += 1;
  }
}

const reasonOf = (s: Script) => {
  const p = new FakePrimitive(s);
  const out = superviseProcess(p, SPEC);
  assert.equal(p.released, s.startOk === false ? 0 : 1, 'released exactly once after a start');
  return { reason: classifyProcessOutcome(SPEC, out).reason, out, log: p.log };
};

test('WP5 supervision: a normal exit, a non-zero exit and a signal death', () => {
  assert.equal(reasonOf({ exitsAt: 10 }).reason, 'EXITED_ZERO');
  assert.equal(reasonOf({ exitsAt: 10, exit: { code: 3 } }).reason, 'EXITED_NONZERO');
  assert.equal(reasonOf({ exitsAt: 10, exit: { signal: 'SIGSEGV' } }).reason, 'KILLED_BY_SIGNAL');
  const n = reasonOf({ exitsAt: 10 });
  assert.deepEqual(n.log, ['start:list --json', 'wait:1000']);
});

test('WP5 supervision: timeout -> SIGTERM -> exit within grace is TIMED_OUT_TERMINATED', () => {
  const r = reasonOf({ onTerm: 1500 });
  assert.equal(r.reason, 'TIMED_OUT_TERMINATED');
  assert.deepEqual(r.log, ['start:list --json', 'wait:1000', 'signal:SIGTERM', `wait:${1000 + STOP_POLICY.graceMs}`]);
  assert.ok(r.out.timedOut && r.out.termSent && !r.out.killSent && r.out.reaped);
});

test('WP5 supervision: SIGTERM ignored -> SIGKILL -> reaped within the bound is TIMED_OUT_KILLED', () => {
  const r = reasonOf({ onKill: 1000 + STOP_POLICY.graceMs + 100 });
  assert.equal(r.reason, 'TIMED_OUT_KILLED');
  assert.deepEqual(r.log.slice(-3), [`wait:${1000 + STOP_POLICY.graceMs}`, 'signal:SIGKILL', `wait:${1000 + STOP_POLICY.graceMs + STOP_POLICY.killReapBoundMs}`]);
});

test('WP5 supervision: never reaped is REAP_UNCONFIRMED; a failed signal is never success', () => {
  assert.equal(reasonOf({}).reason, 'REAP_UNCONFIRMED');
  const r = reasonOf({ signalFails: true });
  assert.equal(r.reason, 'REAP_UNCONFIRMED');
  assert.ok(!r.out.termSent && !r.out.killSent);
});

test('WP5 supervision: start failure, output overflow, primitive throwing', () => {
  const s = reasonOf({ startOk: false });
  assert.equal(s.reason, 'START_FAILED');
  assert.deepEqual(s.log, ['start:list --json']);
  assert.equal(reasonOf({ exitsAt: 5, stdout: 'x'.repeat(17) }).reason, 'OUTPUT_LIMIT_EXCEEDED');
  const big = reasonOf({ exitsAt: 5, stdout: 'y'.repeat(1000) });
  assert.equal(big.out.stdout.length, 16, 'bounded even if the primitive returned more');
  assert.equal(reasonOf({ exitsAt: 5, stdoutTruncated: true }).reason, 'OUTPUT_LIMIT_EXCEEDED');
  for (const where of ['waitForExit', 'output', 'signal'] as const) {
    const p = new FakePrimitive(where === 'signal' ? { throwIn: where } : { throwIn: where, exitsAt: 5 });
    assert.throws(() => superviseProcess(p, SPEC), /primitive failure/);
    assert.equal(p.released, 1, `released after ${where} threw`);
  }
});

test('WP5 supervision: the adapter shape; a throwing primitive reaches the transport as ADAPTER_THREW', () => {
  const adapter = new SupervisedProcessAdapter(new FakePrimitive({ exitsAt: 1 }));
  assert.equal(classifyProcessOutcome(SPEC, adapter.run(SPEC)).reason, 'EXITED_ZERO');
  const built = buildLimaCommand(CONTEXT, 'list');
  assert.ok(built.ok);
  const throwing = realTransportWithFakeAdapterForTests(new SupervisedProcessAdapter(new FakePrimitive({ throwIn: 'waitForExit' })), CONTEXT);
  assert.equal(throwing.run(built.command).status, 'FAILED_TO_RUN');
  assert.equal(throwing.classifications.at(-1)?.reason, 'ADAPTER_THREW');
  // An unregistered supervised adapter cannot even be used by the test construction path.
  assert.throws(() => RealLimaTransport.withTestAdapter(new SupervisedProcessAdapter(new FakePrimitive({})), CONTEXT), /process_adapter_not_registered_for_tests/);
});
