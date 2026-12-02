// B2 real readiness: the real Lima transport over a FAKE process adapter. No program is started anywhere.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LimaBackend,
  LimaBackendRefused,
  REAL_EXECUTION_ENABLED,
  STOP_POLICY,
  buildLimaCommand,
  classifyProcessOutcome,
  createRealLimaTransport,
  evaluateExecutionGate,
  vmNameFor,
  type LimaCommand,
  type ProcessRunSpec,
} from '../src/index.ts';
import { RealLimaTransport } from '../src/process-transport.ts';
import { realTransportWithFakeAdapterForTests, registerTestTransport } from '../src/testing/transports-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { FakeProcessAdapter, outcome } from './support/fake-process.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, FakeLimaTransport, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeClock } from './support/p1bd-fixtures.ts';

const SPEC: ProcessRunSpec = Object.freeze({
  file: CONTEXT.limactlPath,
  args: ['list', '--json'],
  env: { LIMA_HOME: CONTEXT.limaHome, HOME: CONTEXT.homeDir, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C' },
  shell: false,
  stdin: 'ignore',
  timeoutMs: 1000,
  graceMs: 2000,
  killReapBoundMs: 5000,
  maxStdoutBytes: 100,
  maxStderrBytes: 100,
});
const reason = (o: unknown) => classifyProcessOutcome(SPEC, o).reason;
const list = (): LimaCommand => {
  const r = buildLimaCommand(CONTEXT, 'list');
  if (!r.ok) throw new Error('build');
  return r.command;
};

test('B2 readiness: process outcomes are classified into closed reasons', () => {
  assert.deepEqual(classifyProcessOutcome(SPEC, outcome({ stdout: 'ok' })), { reason: 'EXITED_ZERO', result: { status: 'EXITED', exitCode: 0, stdout: 'ok', stderr: '' } });
  assert.equal(reason(outcome({ exit: { code: 3 } })), 'EXITED_NONZERO');
  assert.equal(reason(outcome({ exit: { signal: 'SIGSEGV' } })), 'KILLED_BY_SIGNAL');
  assert.equal(reason(outcome({ timedOut: true, termSent: true, exit: { signal: 'SIGTERM' }, elapsedMs: 1500 })), 'TIMED_OUT_TERMINATED');
  assert.equal(reason(outcome({ timedOut: true, termSent: true, killSent: true, exit: { signal: 'SIGKILL' }, elapsedMs: 3500 })), 'TIMED_OUT_KILLED');
  assert.equal(reason(outcome({ timedOut: true, termSent: true, killSent: true, exit: { signal: 'SIGKILL' }, elapsedMs: 8001 })), 'STOP_BOUND_EXCEEDED');
  assert.equal(reason(outcome({ timedOut: true, termSent: true, killSent: true, reaped: false, exit: null, elapsedMs: 8000 })), 'REAP_UNCONFIRMED');
  assert.equal(reason(outcome({ reaped: false, exit: null })), 'REAP_UNCONFIRMED');
  assert.equal(reason(outcome({ stdoutTruncated: true })), 'OUTPUT_LIMIT_EXCEEDED');
  assert.equal(reason(outcome({ stderr: 'x'.repeat(101) })), 'OUTPUT_LIMIT_EXCEEDED');
  assert.equal(reason(outcome({ started: false, exit: null, reaped: false })), 'START_FAILED');
  for (const r of ['TIMED_OUT_TERMINATED', 'TIMED_OUT_KILLED']) assert.equal(classifyProcessOutcome(SPEC, outcome(r === 'TIMED_OUT_KILLED' ? { timedOut: true, termSent: true, killSent: true, exit: { signal: 'SIGKILL' }, elapsedMs: 3000 } : { timedOut: true, termSent: true, exit: { code: 143 }, elapsedMs: 1200 })).result.status, 'TIMED_OUT');
  for (const r of ['KILLED_BY_SIGNAL', 'STOP_BOUND_EXCEEDED', 'REAP_UNCONFIRMED', 'OUTPUT_LIMIT_EXCEEDED', 'START_FAILED']) assert.ok(r);
});

test('B2 readiness: contradictory or incomplete adapter facts are an adapter contract violation (fail-closed)', () => {
  const violations: unknown[] = [
    null,
    'EXITED',
    { ...outcome(), extra: 1 },
    outcome({ killSent: true, timedOut: true }), // KILL without TERM
    outcome({ termSent: true }), // TERM without timeout
    outcome({ timedOut: true, termSent: true, exit: { signal: 'SIGTERM' }, elapsedMs: 999 }), // timeout before timeoutMs
    outcome({ timedOut: true, termSent: false, exit: { signal: 'SIGTERM' }, elapsedMs: 1500 }),
    outcome({ elapsedMs: 1001 }), // ran longer than the timeout without a timeout
    outcome({ exit: { code: 256 } }),
    outcome({ exit: { code: -1 } }),
    outcome({ exit: { code: 0, signal: 'SIGKILL' } }),
    outcome({ exit: { signal: 'kill' } }),
    outcome({ reaped: true, exit: null }),
    outcome({ started: false, exit: { code: 0 }, reaped: true }),
    outcome({ started: false, exit: null, reaped: false, stdout: 'x' }),
    outcome({ started: 'yes' }),
    outcome({ stdout: 1 }),
    outcome({ elapsedMs: -1 }),
    outcome({ elapsedMs: 1.5 }),
    outcome({ timedOut: true, termSent: true, killSent: true, exit: { signal: 'SIGTERM' }, elapsedMs: 3000 }),
  ];
  for (const v of violations) {
    const c = classifyProcessOutcome(SPEC, v);
    assert.equal(c.reason, 'ADAPTER_CONTRACT_VIOLATION', JSON.stringify(v));
    assert.equal(c.result.status, 'FAILED_TO_RUN');
  }
});

test('B2 readiness: the transport passes argv only, no shell, stdin ignored, the exact environment and the stop bounds', () => {
  const adapter = new FakeProcessAdapter();
  const t = realTransportWithFakeAdapterForTests(adapter, CONTEXT);
  assert.equal(t.run(list()).status, 'EXITED');
  const spec = adapter.specs[0];
  assert.ok(spec !== undefined);
  assert.equal(spec.file, CONTEXT.limactlPath);
  assert.deepEqual(spec.args, ['list', '--json']);
  assert.equal(spec.shell, false);
  assert.equal(spec.stdin, 'ignore');
  assert.deepEqual(spec.env, { LIMA_HOME: CONTEXT.limaHome, HOME: CONTEXT.homeDir, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C' });
  assert.equal(spec.timeoutMs, CONTEXT.timeoutsMs.list);
  assert.equal(spec.graceMs, STOP_POLICY.graceMs);
  assert.equal(spec.killReapBoundMs, STOP_POLICY.killReapBoundMs);
  assert.ok(Object.isFrozen(spec) && Object.isFrozen(spec.args) && Object.isFrozen(spec.env));
  assert.deepEqual(t.classifications.map((c) => c.reason), ['EXITED_ZERO']);
});

test('B2 readiness: commands that buildLimaCommand would not produce never reach the adapter', () => {
  const adapter = new FakeProcessAdapter();
  const t = realTransportWithFakeAdapterForTests(adapter, CONTEXT);
  const base = list();
  const vm = vmNameFor('r');
  const tampered: unknown[] = [
    { ...base, env: { ...base.env, SSH_AUTH_SOCK: '/tmp/agent' } },
    { ...base, env: { ...base.env, PATH: '/tmp/evil:/usr/bin' } },
    { ...base, argv: [...base.argv, '--tty=true'] },
    { ...base, argv: ['/bin/sh', '-c', 'limactl list'] },
    { ...base, timeoutMs: 10 ** 9 },
    { ...base, op: 'shell' },
    { op: 'delete', argv: [CONTEXT.limactlPath, 'delete', '--force', `${vm};id`], env: base.env, timeoutMs: CONTEXT.timeoutsMs.delete },
    { op: 'create', argv: [CONTEXT.limactlPath, 'create', '--tty=false', '--name', vm, '/c/x.yaml', '--set', '.mounts=[{}]'], env: base.env, timeoutMs: CONTEXT.timeoutsMs.create },
    { ...base, extra: true },
    null,
  ];
  for (const c of tampered) assert.equal(t.run(c as LimaCommand).status, 'FAILED_TO_RUN', JSON.stringify(c)?.slice(0, 80));
  assert.equal(adapter.specs.length, 0);
  assert.ok(t.classifications.every((c) => c.reason === 'COMMAND_REJECTED'));
  adapter.override = () => {
    throw new Error('adapter exploded');
  };
  assert.equal(t.run(base).status, 'FAILED_TO_RUN');
  assert.equal(t.classifications.at(-1)?.reason, 'ADAPTER_THREW');
});

test('B2 readiness: without an execution authorization nothing can run (no gated transport, unregistered adapters refused)', () => {
  assert.equal(REAL_EXECUTION_ENABLED, false);
  const adapter = new FakeProcessAdapter();
  const refused = evaluateExecutionGate({ phase: 'BEFORE_TRANSPORT', humanAuthorization: undefined, livePolicy: undefined, context: undefined, limaPreflight: undefined, runtimeVerification: undefined, runtimeProfile: undefined, registry: undefined, runnerPolicy: undefined, reproContract: undefined, maxVms: 1 });
  assert.throws(() => createRealLimaTransport(adapter, CONTEXT, refused), /real_transport_not_authorized/);
  assert.throws(() => createRealLimaTransport(adapter, CONTEXT, { decision: 'AUTHORIZED', decisionId: 'forged', auditedCommitSha: '0'.repeat(40) }), /real_transport_not_authorized/);
  // The test-adapter construction needs an adapter registered by src/testing/; a plain object is refused.
  assert.throws(() => RealLimaTransport.withTestAdapter({ run: () => outcome() }, CONTEXT), /process_adapter_not_registered_for_tests/);
  // A self-declared fake transport is not accepted by the backend, and registering twice is refused.
  const store = new MemoryLedgerStore();
  const options = { context: CONTEXT, repositoryRoot: '/r', configDir: '/c', imagePath: '/i.img', configWriter: new FakeConfigWriter(), guest: new FakeGuest(), ledger: store, clock: new FakeClock(), hostChecks: PASSING_HOST_CHECKS };
  assert.throws(() => new LimaBackend({ ...options, transport: { kind: 'fake', run: () => ({ status: 'EXITED', exitCode: 0, stdout: '', stderr: '' }) } }), (e: unknown) => e instanceof LimaBackendRefused && e.rule === 'transport_not_authorized');
  const fake = new FakeLimaTransport();
  assert.throws(() => registerTestTransport(fake), /transport_authority_already_recorded/);
  // The real transport over a registered fake adapter is accepted (tests only) and still starts nothing.
  const real = realTransportWithFakeAdapterForTests(adapter, CONTEXT);
  assert.doesNotThrow(() => new LimaBackend({ ...options, transport: real }));
});

test('B2 readiness: timeouts, signals and output limits reach the backend as failures, never as success', () => {
  const adapter = new FakeProcessAdapter();
  const t = realTransportWithFakeAdapterForTests(adapter, CONTEXT);
  adapter.override = () => outcome({ timedOut: true, termSent: true, killSent: true, exit: { signal: 'SIGKILL' }, elapsedMs: CONTEXT.timeoutsMs.list + 3000 });
  assert.equal(t.run(list()).status, 'TIMED_OUT');
  adapter.override = () => outcome({ exit: { signal: 'SIGKILL' } });
  assert.equal(t.run(list()).status, 'FAILED_TO_RUN');
  adapter.override = () => outcome({ stdout: 'x'.repeat(4 * 1024 * 1024 + 1) });
  assert.equal(t.run(list()).status, 'FAILED_TO_RUN');
  adapter.override = () => outcome({ timedOut: true, termSent: true, killSent: true, reaped: false, exit: null, elapsedMs: CONTEXT.timeoutsMs.list + 6000 });
  assert.equal(t.run(list()).status, 'FAILED_TO_RUN');
  assert.deepEqual(t.classifications.map((c) => c.reason), ['TIMED_OUT_KILLED', 'KILLED_BY_SIGNAL', 'OUTPUT_LIMIT_EXCEEDED', 'REAP_UNCONFIRMED']);
});
