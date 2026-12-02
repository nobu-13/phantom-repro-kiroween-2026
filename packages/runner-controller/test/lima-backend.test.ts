// B2-P1c: Lima backend over a fake transport (no limactl, no VM). Driven through the test-only Controller entry
// with a memory ledger. All synthetic; real-machine acceptance is NOT_RUN.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LimaBackend,
  LimaBackendRefused,
  computeTrialVmOverhead,
  replayLedgerText,
  summarizeVmOverhead,
  vmNameFor,
  type LimaTransport,
  type RunReport,
} from '../src/index.ts';
import { recoverRunForTests, startRunForTests } from '../src/testing/controller-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { policyWith, syntheticPolicy, syntheticReproContract } from './support/fixtures.ts';
import { CONTEXT, FakeConfigWriter, FakeGuest, FakeLimaTransport, PASSING_HOST_CHECKS, VALID_CONFIG, type FakeGuestScript, type FakeLimaScript } from './support/lima-fakes.ts';
import { FakeCancellation, FakeClock, FakeCrash, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const runtime = verifiedSyntheticRuntime();
const TOTAL = 24;

function setup(opts: { lima?: FakeLimaScript; guest?: FakeGuestScript; store?: MemoryLedgerStore; transport?: FakeLimaTransport; hostChecks?: typeof PASSING_HOST_CHECKS; writer?: FakeConfigWriter } = {}) {
  const store = opts.store ?? new MemoryLedgerStore();
  const transport = opts.transport ?? new FakeLimaTransport(opts.lima);
  const writer = opts.writer ?? new FakeConfigWriter();
  const guest = new FakeGuest(opts.guest);
  const backend = new LimaBackend({
    transport,
    context: CONTEXT,
    repositoryRoot: '/Users/op/src/phantom-repro',
    configDir: '/Users/op/.prc-private/configs',
    imagePath: '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img',
    configWriter: writer,
    guest,
    ledger: store,
    clock: new FakeClock(0, 7),
    hostChecks: opts.hostChecks ?? PASSING_HOST_CHECKS,
  });
  return { store, transport, writer, guest, backend };
}

function run(h: ReturnType<typeof setup>, extra: { policy?: Record<string, unknown>; clock?: FakeClock; cancel?: () => boolean; runId?: string } = {}): RunReport {
  const cancellation = new FakeCancellation();
  if (extra.cancel !== undefined) cancellation.isRequested = extra.cancel;
  return startRunForTests(
    { runId: extra.runId ?? 'run-1', runnerPolicy: extra.policy ?? syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
    { store: h.store, priorLedgers: [], backend: h.backend, clock: extra.clock ?? new FakeClock(), cancellation, syntheticPin: runtime.pin },
  );
}
const ended = (r: RunReport) => {
  if (r.result !== 'RUN_ENDED') throw new Error(`not ended: ${JSON.stringify(r)}`);
  return r;
};

test('B2-P1c FRESH_VM_PER_TRIAL over Lima: one new VM per trial, never reused, never two at once, all deleted and confirmed', () => {
  const h = setup();
  assert.deepEqual(h.backend.preflight(), { status: 'PASS', mode: 'RUN' });
  const r = ended(run(h));
  assert.equal(r.finalState, 'cleaned');
  assert.equal(r.endedVia, 'completed');
  assert.equal(h.transport.ops('create'), TOTAL);
  assert.equal(h.transport.ops('start'), TOTAL);
  assert.equal(h.transport.ops('delete'), TOTAL);
  assert.equal(new Set(h.transport.everCreated).size, TOTAL);
  assert.equal(h.transport.maxConcurrent, 1);
  assert.equal(h.transport.instances.size, 0);
  assert.deepEqual(h.transport.violations, []);
  // Exact command shapes: argv arrays, no shell, exact environment.
  const create = h.transport.commands.find((c) => c.op === 'create');
  const vm = vmNameFor('run-1-trial-0');
  assert.deepEqual(create?.argv, [CONTEXT.limactlPath, 'create', '--tty=false', '--name', vm, `/Users/op/.prc-private/configs/${vm}.yaml`]);
  assert.deepEqual(create?.env, { LIMA_HOME: CONTEXT.limaHome, HOME: CONTEXT.homeDir, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C' });
  assert.deepEqual(h.transport.commands.find((c) => c.op === 'delete')?.argv, [CONTEXT.limactlPath, 'delete', '--force', vm]);
  // The written configuration is the fixed, isolated one.
  const config = h.writer.written.get(`/Users/op/.prc-private/configs/${vm}.yaml`) ?? '';
  for (const line of ['vmType: vz', 'plain: true', 'mounts: []', 'portForwards: []', 'networks: []', '  forwardAgent: false', 'propagateProxyEnv: false', '  enabled: false'])
    assert.ok(config.split('\n').includes(line), line);
  assert.ok(config.includes('NOT_AVAILABLE_ON_LIMA_2_2_1'));
  assert.ok(!/hostLoopback|mountType|location: "~|\/Users\/op\/src/.test(config));
});

test('B2-P1c VM overhead segments are recorded per trial and exclude TRIAL from vmOverhead', () => {
  const h = setup();
  h.backend.preflight();
  ended(run(h));
  const records = Array.from({ length: TOTAL }, (_, i) => computeTrialVmOverhead(h.backend.overheadRecord(`run-1-trial-${i}`)));
  assert.ok(records.every((r) => r.status === 'OK'), JSON.stringify(records.find((r) => r.status !== 'OK')));
  const summary = summarizeVmOverhead(records);
  assert.equal(summary.verifyErrors, 0);
  assert.equal(summary.vmOverhead.count, TOTAL);
  // A trial whose deletion was not confirmed has no complete record.
  const u = setup({ lima: { override: (c, s) => (c.op === 'delete' ? (s.instances.clear(), { status: 'EXITED', exitCode: 1, stdout: '', stderr: '' }) : undefined) } });
  u.backend.preflight();
  ended(run(u));
  assert.equal(computeTrialVmOverhead(u.backend.overheadRecord('run-1-trial-0')).status, 'VERIFY_ERROR');
});

test('B2-P1c preflight blocks: wrong version, failed listing, leftover trial VM, host checks; nothing is created', () => {
  const cases: [Parameters<typeof setup>[0], string][] = [
    [{ lima: { version: () => ({ status: 'EXITED', exitCode: 0, stdout: 'limactl version 2.3.0\n', stderr: '' }) } }, 'lima_version_not_2_2_1'],
    [{ lima: { version: () => ({ status: 'TIMED_OUT' }) } }, 'version_transport_timed_out'],
    [{ lima: { override: (c) => (c.op === 'list' ? { status: 'EXITED', exitCode: 0, stdout: 'not json\n', stderr: '' } : undefined) } }, 'list_list_line_not_json'],
    [{ hostChecks: { ...PASSING_HOST_CHECKS, limaHome: () => ['lima_home_not_owner_only'] } }, 'lima_home_not_owner_only'],
    [{ hostChecks: { ...PASSING_HOST_CHECKS, limactl: () => ['limactl_path_has_symlink'] } }, 'limactl_path_has_symlink'],
  ];
  for (const [opts, rule] of cases) {
    const h = setup(opts);
    const p = h.backend.preflight();
    assert.ok(p.status === 'BLOCKED' && p.rules.includes(rule), `${rule}: ${JSON.stringify(p)}`);
    const r = ended(run(h));
    assert.equal(r.failureCause, 'VM_CREATE_FAILED');
    assert.equal(h.transport.ops('create'), 0);
  }
  const leftover = setup();
  leftover.transport.instances.set('prc-0123456789abcdef', { config: VALID_CONFIG, running: true });
  const p = leftover.backend.preflight('RUN');
  assert.ok(p.status === 'BLOCKED' && p.rules.includes('leftover_trial_vm_present'));
  assert.deepEqual(leftover.backend.preflight('RECOVERY'), { status: 'PASS', mode: 'RECOVERY' });
  assert.equal(leftover.backend.createTrialVm('x', { trialIndex: 0, scenarioId: 's', cell: 'R0', trialNumber: 1 }), 'FAILED'); // RECOVERY mode never creates
});

test('B2-P1c a real transport cannot be used under this authorization; a self-declared kind is never trusted', () => {
  const real: LimaTransport = { kind: 'real', run: () => ({ status: 'FAILED_TO_RUN' }) };
  assert.throws(() => new LimaBackend({ ...setupOptions(), transport: real }), (e: unknown) => e instanceof LimaBackendRefused && e.rule === 'transport_not_authorized');
  // B2 real readiness: an unregistered object claiming kind "fake" is refused as well.
  const selfDeclaredFake: LimaTransport = { kind: 'fake', run: () => ({ status: 'EXITED', exitCode: 0, stdout: '', stderr: '' }) };
  assert.throws(() => new LimaBackend({ ...setupOptions(), transport: selfDeclaredFake }), (e: unknown) => e instanceof LimaBackendRefused && e.rule === 'transport_not_authorized');
  const odd = { kind: 'other', run: () => undefined } as unknown as LimaTransport;
  assert.throws(() => new LimaBackend({ ...setupOptions(), transport: odd }), LimaBackendRefused);
});
function setupOptions() {
  const h = setup();
  return { transport: h.transport, context: CONTEXT, repositoryRoot: '/r', configDir: '/c', imagePath: '/i.img', configWriter: h.writer, guest: h.guest, ledger: h.store, clock: new FakeClock(), hostChecks: PASSING_HOST_CHECKS };
}

test('B2-P1c write-ahead at the backend: no create without a durable intent, no delete without a durable request', () => {
  const h = setup();
  h.backend.preflight();
  const slot = { trialIndex: 0, scenarioId: 's', cell: 'R0', trialNumber: 1 };
  assert.equal(h.backend.createTrialVm('run-1-trial-0', slot), 'FAILED');
  assert.equal(h.backend.deleteTrialVm('run-1-trial-0'), 'UNCONFIRMED');
  assert.equal(h.transport.ops('create') + h.transport.ops('delete'), 0);
  assert.ok(h.backend.diagnostics.includes('no_durable_intent') && h.backend.diagnostics.includes('no_durable_delete_request'));
});

test('B2-P1c another trial VM in LIMA_HOME blocks creation (no parallel VMs); a name already present is never reused', () => {
  let injected = false;
  const h = setup({
    lima: {
      override: (c, s) => {
        if (c.op === 'list' && !injected && s.commands.filter((x) => x.op === 'list').length === 2) {
          injected = true;
          s.instances.set('prc-ffffffffffffffff', { config: VALID_CONFIG, running: true });
        }
        return undefined;
      },
    },
  });
  h.backend.preflight();
  const r = ended(run(h));
  assert.equal(r.failureCause, 'VM_CREATE_FAILED');
  assert.ok(h.backend.diagnostics.includes('other_trial_vm_present'));
  assert.equal(h.transport.ops('create'), 0);
  const vm = vmNameFor('run-1-trial-0');
  // The derived name is already present (for example left by another process): never reused.
  const s2 = setup({ lima: { override: (c, s) => (c.op === 'list' && s.commands.filter((x) => x.op === 'list').length === 2 ? { status: 'EXITED', exitCode: 0, stdout: `${JSON.stringify({ name: vm, config: VALID_CONFIG })}\n`, stderr: '' } : undefined) } });
  s2.backend.preflight();
  assert.equal(ended(run(s2)).failureCause, 'VM_CREATE_FAILED');
  assert.ok(s2.backend.diagnostics.includes('vm_name_already_present'));
});

test('B2-P1c deletion false positives are rejected: exit 0 but still listed, exit non-zero, failed listing, missing LIMA_HOME', () => {
  const variants: [FakeLimaScript['override'] | undefined, typeof PASSING_HOST_CHECKS | undefined, string][] = [
    [(c) => (c.op === 'delete' ? { status: 'EXITED', exitCode: 0, stdout: '', stderr: '' } : undefined), undefined, 'vm_still_listed'],
    [(c, s) => (c.op === 'delete' ? (s.instances.clear(), { status: 'EXITED', exitCode: 1, stdout: '', stderr: '' }) : undefined), undefined, 'delete_exit_nonzero'],
    [(c) => (c.op === 'delete' ? { status: 'TIMED_OUT' } : undefined), undefined, 'delete_transport_timed_out'],
    [(c, s) => (c.op === 'list' && s.commands.at(-2)?.op === 'delete' ? { status: 'EXITED', exitCode: 0, stdout: '{"name":', stderr: '' } : undefined), undefined, 'list_list_line_not_json'],
    [(c, s) => (c.op === 'list' && s.commands.at(-2)?.op === 'delete' ? { status: 'EXITED', exitCode: 2, stdout: '', stderr: '' } : undefined), undefined, 'list_list_exit_nonzero'],
    [undefined, { ...PASSING_HOST_CHECKS, limaHomePresent: () => false }, 'lima_home_missing'],
  ];
  for (const [override, hostChecks, rule] of variants) {
    const h = setup({ lima: override === undefined ? {} : { override }, ...(hostChecks === undefined ? {} : { hostChecks }) });
    h.backend.preflight();
    const r = ended(run(h));
    assert.equal(r.finalState, 'recovery_required', rule);
    assert.ok(h.backend.diagnostics.includes(rule), `${rule}: ${h.backend.diagnostics.join()}`);
    // The next trial was never started.
    assert.equal(h.transport.ops('create'), 1, rule);
    assert.ok(r.trials.slice(1).every((t) => t.outcome === 'NOT_STARTED_RESOURCE_NOT_RECOVERED'));
    // B2 readiness: no false DELETE_VERIFIED was ever written for the unconfirmed VM.
    const replay = replayLedgerText(h.store.read());
    assert.ok(replay.ok && !replay.view.records.some((x) => x.kind === 'DELETE_VERIFIED' && x.data.resourceId === 'run-1-trial-0'), rule);
  }
});

test('B2 readiness: an UNCONFIRMED deletion never turns a failed creation into a created VM (and vice versa)', () => {
  // Creation timed out (no VM appeared); the first deletion check fails (listing broken), the second sees it absent.
  let lists = 0;
  const h = setup({
    lima: {
      override: (c) => {
        if (c.op === 'create') return { status: 'TIMED_OUT' };
        if (c.op === 'list') {
          lists += 1;
          if (lists === 3) return { status: 'EXITED', exitCode: 1, stdout: '', stderr: '' };
        }
        return undefined;
      },
    },
  });
  h.backend.preflight();
  const r = ended(run(h));
  assert.equal(r.failureCause, 'VM_CREATE_FAILED');
  assert.equal(r.finalState, 'recovery_required');
  // Retry through recovery with the same backend (it remembers the UNCONFIRMED state). Intent-only: absence confirmed by
  // a successful listing is enough (B1 INTENT_ABSENT_CONFIRMED); no delete command, no "created" assumption.
  const rec = recoverRunForTests({ store: h.store, backend: h.backend });
  assert.ok(rec.result === 'RECOVERED' && rec.finalState === 'cleaned', JSON.stringify(rec));
  assert.equal(h.transport.ops('delete'), 0);
  // A created VM whose first deletion was unconfirmed still needs delete exit 0 + absence on the retry.
  let deletes = 0;
  const c = setup({ lima: { override: (cmd, st) => (cmd.op === 'delete' && ++deletes === 1 ? (st.instances.clear(), { status: 'EXITED', exitCode: 1, stdout: '', stderr: '' }) : undefined) } });
  c.backend.preflight();
  const r2 = ended(run(c));
  assert.equal(r2.finalState, 'recovery_required');
  assert.ok(c.backend.diagnostics.filter((d) => d === 'delete_exit_nonzero').length >= 2);
});

test('B2-P1c unsafe instance configuration after start fails the unit; the VM is still deleted', () => {
  for (const [key, bad] of [
    ['mounts', [{ location: '~', writable: true }]],
    ['portForwards', [{ guestPort: 22 }]],
    ['plain', false],
    ['propagateProxyEnv', true],
    ['networks', [{ lima: 'shared' }]],
    ['ssh', { forwardAgent: true, forwardX11: false, loadDotSSHPubKeys: false }],
    ['hostResolver', {}],
  ] as const) {
    const h = setup({ lima: { configFor: () => ({ ...structuredClone(VALID_CONFIG), [key]: bad }) } });
    h.backend.preflight();
    const r = ended(run(h));
    assert.equal(r.failureCause, 'UNIT_PREPARE_FAILED', key);
    assert.equal(r.trials[0]?.outcome, 'NOT_STARTED_UNIT_PREPARE_FAILED');
    assert.equal(h.guest.calls.length, 0, key);
    assert.equal(r.finalState, 'cleaned');
    assert.equal(h.transport.instances.size, 0);
  }
  const noRuntime = setup({ guest: { verifyRuntime: () => 'NOT_VERIFIED' } });
  noRuntime.backend.preflight();
  assert.equal(ended(run(noRuntime)).failureCause, 'UNIT_PREPARE_FAILED');
});

test('B2-P1c timeouts and unknown transport / guest results fail closed', () => {
  const outcomes: [NonNullable<FakeLimaScript['override']>, string][] = [
    [(c) => (c.op === 'create' ? { status: 'TIMED_OUT' } : undefined), 'VM_CREATE_FAILED'],
    [(c) => (c.op === 'create' ? { status: 'EXITED', exitCode: 0.5, stdout: '', stderr: '' } : undefined), 'VM_CREATE_FAILED'],
    [(c) => (c.op === 'create' ? { status: 'EXITED', exitCode: 0, stdout: 1, stderr: '' } : undefined), 'VM_CREATE_FAILED'],
    [(c) => (c.op === 'create' ? { status: 'EXITED', exitCode: 0, stdout: '', stderr: '', extra: true } : undefined), 'VM_CREATE_FAILED'],
    [(c) => (c.op === 'create' ? 'ok' : undefined), 'VM_CREATE_FAILED'],
    [(c) => (c.op === 'start' ? { status: 'FAILED_TO_RUN' } : undefined), 'UNIT_PREPARE_FAILED'],
    [(c) => (c.op === 'start' ? { status: 'EXITED', exitCode: 1, stdout: '', stderr: '' } : undefined), 'UNIT_PREPARE_FAILED'],
    [
      (c) => {
        if (c.op === 'start') throw new Error('transport exploded');
        return undefined;
      },
      'UNIT_PREPARE_FAILED',
    ],
  ];
  for (const [override, cause] of outcomes) {
    const h = setup({ lima: { override } });
    h.backend.preflight();
    const r = ended(run(h));
    assert.equal(r.failureCause, cause);
    assert.equal(r.finalState, 'cleaned');
    assert.equal(h.transport.instances.size, 0);
  }
  for (const [guest, cause] of [
    [{ prepareUnit: () => 'MAYBE' }, 'UNIT_PREPARE_FAILED'],
    [{ runTarget: () => null }, 'BACKEND_FACTS_INVALID'],
    [{ runTarget: () => ({ targetPreExecRecorded: true, stoppedBy: 'KILLED' }) }, 'BACKEND_FACTS_INVALID'],
  ] as const) {
    const h = setup({ guest: guest as FakeGuestScript });
    h.backend.preflight();
    assert.equal(ended(run(h)).failureCause, cause);
  }
});

test('B2-P1c run deadline and cancellation reach the VM: stopped before PRE_EXEC or during the target, TIMEOUT != CANCELLED', () => {
  const policy = policyWith((p) => (p.time.runBudgetMs = 5_610_000));
  // Deadline during unit preparation (between boot and runtime check).
  const clock = new FakeClock(0, 1);
  const prep = setup({ guest: { verifyRuntime: () => ((clock.value = 10_000_000), 'RUNTIME_VERIFIED'), prepareUnit: (_v, _t, probe) => (probe() === 'CONTINUE' ? 'UNIT_READY' : 'STOPPED_RUN_DEADLINE') } });
  prep.backend.preflight();
  const r1 = ended(run(prep, { policy, clock }));
  assert.equal(r1.trials[0]?.outcome, 'STOPPED_BEFORE_TARGET_RUN_DEADLINE');
  assert.equal(r1.finalState, 'cleaned');
  // Deadline during the target.
  const clock2 = new FakeClock(0, 1);
  const target = setup({ guest: { runTarget: (_v, t, probe) => (t.trialIndex === 1 && (clock2.value = 10_000_000), probe() === 'STOP_RUN_DEADLINE' ? { targetPreExecRecorded: true, stoppedBy: 'RUN_DEADLINE' } : { targetPreExecRecorded: true, stoppedBy: 'NONE' }) } });
  target.backend.preflight();
  const r2 = ended(run(target, { policy, clock: clock2 }));
  assert.equal(r2.trials[1]?.outcome, 'STARTED_TIMEOUT_RUN_DEADLINE');
  assert.equal(target.transport.ops('create'), 2);
  // Cancellation during the target.
  let cancel = false;
  const c = setup({ guest: { runTarget: (_v, t, probe) => ((cancel = t.trialIndex === 2 || cancel), probe() === 'STOP_CANCELLED' ? { targetPreExecRecorded: true, stoppedBy: 'CANCELLED' } : { targetPreExecRecorded: true, stoppedBy: 'NONE' }) } });
  c.backend.preflight();
  const r3 = ended(run(c, { cancel: () => cancel }));
  assert.equal(r3.endedVia, 'cancelled');
  assert.equal(r3.trials[2]?.outcome, 'STARTED_CANCELLED');
  assert.ok(!r3.trials.some((t) => t.outcome.includes('TIMEOUT')));
  assert.equal(c.transport.instances.size, 0);
});

test('B2-P1c Controller crash and recovery with a restarted backend: ledger-recorded VMs are deleted once and confirmed', () => {
  let recoveredLeftover = 0;
  let stuck = 0;
  for (let crashAt = 3; crashAt <= 30; crashAt += 1) {
    const transport = new FakeLimaTransport();
    const inner = new MemoryLedgerStore();
    let appends = 0;
    const crashing = {
      read: () => inner.read(),
      truncateTo: (n: number) => inner.truncateTo(n),
      append: (t: string) => {
        appends += 1;
        if (appends === crashAt) throw new FakeCrash(`append ${crashAt}`);
        inner.append(t);
      },
    };
    const first = setup({ transport, store: inner });
    first.backend.preflight();
    assert.throws(
      () =>
        startRunForTests(
          { runId: 'run-1', runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: syntheticReproContract(), runtimeVerification: runtime.verification },
          { store: crashing, priorLedgers: [], backend: first.backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
        ),
      FakeCrash,
    );
    // Restart: a new backend instance knows nothing; a RUN preflight is blocked while a trial VM is left over.
    const restarted = setup({ transport, store: inner });
    const run1 = restarted.backend.preflight('RUN');
    assert.equal(run1.status === 'BLOCKED' && run1.rules.includes('leftover_trial_vm_present'), transport.instances.size > 0, `crash ${crashAt}`);
    assert.equal(restarted.backend.preflight('RECOVERY').status, 'PASS');
    const vmBefore = transport.instances.size;
    const r = recoverRunForTests({ store: inner, backend: restarted.backend });
    assert.equal(r.result, 'RECOVERED', `crash ${crashAt}`);
    assert.equal(transport.instances.size, 0, `crash ${crashAt}`);
    assert.ok(transport.maxConcurrent <= 1);
    assert.deepEqual(transport.violations, []);
    const replay = replayLedgerText(inner.read());
    assert.ok(replay.ok);
    if (r.result !== 'RECOVERED' || !replay.ok) continue;
    if (r.finalState === 'cleaned') {
      assert.equal(replay.view.outstanding.length, 0);
      if (vmBefore > 0) recoveredLeftover += 1;
    } else {
      // Crash after a successful delete but before DELETE_VERIFIED was durable: the VM was created, so the B1 rule
      // requires `delete --force` exit 0 + absence; the repeated delete of the missing VM fails, and the run stays
      // recovery_required for a human instead of claiming a deletion it did not confirm.
      assert.equal(r.finalState, 'recovery_required', `crash ${crashAt}`);
      assert.ok(restarted.backend.diagnostics.includes('delete_exit_nonzero'), `crash ${crashAt}`);
      assert.ok(replay.view.resources.some((x) => x.status === 'DELETE_UNCONFIRMED'));
      stuck += 1;
    }
  }
  assert.ok(recoveredLeftover > 0, 'some crash points left a VM that recovery deleted');
  assert.ok(stuck > 0, 'some crash points needed human recovery');
});
