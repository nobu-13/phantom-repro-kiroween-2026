// HD-0029 WP-C C2: guest transfer commands through the real asynchronous transport class over a registered FAKE process
// adapter (REAL_WITH_TEST_ADAPTER) and the supervisor on a virtual clock. Nothing starts a program, no file is written,
// no network is used. A fake process proves nothing about a real OS process.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AsyncRealLimaTransport, transferOutcomeOf } from '../src/async-process-transport.ts';
import { SupervisedAsyncProcessAdapter, type OwnershipJournalEntry } from '../src/async-process-supervisor.ts';
import type { ProcessRunSpec } from '../src/process-transport.ts';
import { buildLimaCommand, type LimaCommandContext } from '../src/lima-command.ts';
import { bindTransferScope, transferScopeOrigin, transferScopeView } from '../src/transfer-scope.ts';
import { bindReferenceProbePermit, consumeReferenceProbeRunPermit, recordReferenceProbePermit, REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED } from '../src/reference-probe-permit.ts';
import { referenceProbeTransferRule } from '../src/async-process-transport.ts';
import { asyncRealTransportWithFakeAdapterForTests } from '../src/testing/async-transports-for-tests.ts';
import { issueTransferScopeForTests } from '../src/testing/transfer-scope-for-tests.ts';
import { FakeAsyncPrimitive, VirtualCancellation, VirtualWorld, type FakeProcBehaviour } from './support/async-fakes.ts';
import { CONTEXT } from './support/lima-fakes.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const INPUT = { lima: CONTEXT, stagingRoot: '/Users/op/.prc-private/staging', timeoutsMs: { 'copy-in': 60_000, agent: 36_000 }, probeRunId: 'rp-ctl-plain-0001', limits: { trialWallMs: 5000, graceMs: 1000 } };
const isTransfer = (spec: ProcessRunSpec) => spec.args[0] === 'copy' || spec.args[0] === 'shell';

class MemoryJournal {
  readonly durable: boolean;
  readonly entries: OwnershipJournalEntry[] = [];
  constructor(durable = true) {
    this.durable = durable;
  }
  append(entry: OwnershipJournalEntry): boolean {
    this.entries.push(entry);
    return true;
  }
}

function setup(opts: { durable?: boolean; journal?: boolean; scope?: boolean; context?: LimaCommandContext; transfer?: (spec: ProcessRunSpec, n: number) => FakeProcBehaviour | undefined } = {}) {
  const world = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(world);
  primitive.behaviour = (spec, n) => {
    if (isTransfer(spec)) return opts.transfer?.(spec, n) ?? { exitAfterMs: 5, exit: { code: 0 }, stdout: 'ok\n' };
    if (spec.args[0] === 'start' || spec.args[0] === 'delete') return { exitAfterMs: 5, exit: { code: 0 } };
    return undefined;
  };
  const adapter = new SupervisedAsyncProcessAdapter(primitive, world);
  const transport = asyncRealTransportWithFakeAdapterForTests(adapter, opts.context ?? CONTEXT);
  const journal = new MemoryJournal(opts.durable ?? true);
  if (opts.journal !== false) assert.equal(transport.attachOwnershipJournal(journal), true);
  const issued = issueTransferScopeForTests(INPUT);
  assert.ok(issued.ok);
  const scope = (issued as { scope: object }).scope;
  if (opts.scope !== false) assert.equal(transport.attachTransferScope(scope), opts.context === undefined);
  const view = () => transferScopeView(scope)!;
  const vm = view().identity.executionVmName;
  const lima = (op: 'start' | 'delete') => (buildLimaCommand(opts.context ?? CONTEXT, op, { vmName: vm }) as { command: Parameters<AsyncRealLimaTransport['run']>[0] }).command;
  const cmd = (i: number) => view().expected[i]!.command;
  const transferSpecs = () => primitive.specs.filter(isTransfer);
  return { world, primitive, adapter, transport, journal, scope, view, vm, lima, cmd, transferSpecs };
}
const status = (r: unknown) => (r as { status: string }).status;

test('a full transfer sequence runs through the supervisor; every command is journaled (START_INTENT) before its start', async () => {
  const h = setup();
  assert.equal(status(await h.world.run(h.transport.run(h.lima('start')))), 'EXITED');
  for (let i = 0; i < 19; i += 1) {
    const r = await h.world.run(h.transport.run(h.cmd(i)));
    assert.deepEqual(r, { status: 'EXITED', exitCode: 0, stdout: 'ok\n', stderr: '' }, String(i));
  }
  assert.equal(h.view().state, 'CLOSED');
  assert.equal(h.transferSpecs().length, 19);
  assert.deepEqual(h.transferSpecs().map((s) => [s.file, ...s.args]), Array.from({ length: 19 }, (_, i) => [...h.cmd(i).argv]));
  for (const s of h.transferSpecs()) assert.ok(s.shell === false && s.stdin === 'ignore', 'argv only, no shell, no stdin');
  const intents = h.journal.entries.filter((e) => e.event === 'START_INTENT').map((e) => e.command);
  for (let i = 0; i < 19; i += 1) assert.ok(intents.includes(h.cmd(i).argv.join(' ')), `START_INTENT ${i}`);
  assert.equal(h.transport.unconfirmedProcesses, 0);
  assert.equal(h.transport.unresolvedOwnerships, 0);
  assert.equal(h.transport.classifications.filter((c) => c.reason !== 'EXITED_ZERO').length, 0);
});

test('without a scope, without a durable journal, before the start or after the delete no transfer reaches the adapter', async () => {
  for (const [name, opts] of [['no scope', { scope: false }], ['journal not durable', { durable: false }], ['no journal', { journal: false }]] as const) {
    const h = setup(opts);
    await h.world.run(h.transport.run(h.lima('start')));
    assert.deepEqual(await h.world.run(h.transport.run(h.cmd(0))), { status: 'FAILED_TO_RUN' }, name);
    assert.equal(h.transferSpecs().length, 0, name);
    assert.equal(h.transport.classifications.at(-1)!.reason, 'COMMAND_REJECTED', name);
  }
  const before = setup();
  assert.deepEqual(await before.world.run(before.transport.run(before.cmd(0))), { status: 'FAILED_TO_RUN' });
  assert.equal(before.transferSpecs().length, 0);
  assert.deepEqual(before.view().refusals, ['vm_not_started']);
  const after = setup();
  await after.world.run(after.transport.run(after.lima('start')));
  await after.world.run(after.transport.run(after.cmd(0)));
  await after.world.run(after.transport.run(after.lima('delete')));
  assert.deepEqual(await after.world.run(after.transport.run(after.cmd(1))), { status: 'FAILED_TO_RUN' });
  assert.equal(after.transferSpecs().length, 1);
  assert.deepEqual(after.view().refusals, ['vm_deletion_started']);
});

test('attachment: only over a registered TEST adapter, once, before the first command, with the same Lima context; REAL_GATED cannot exist', async () => {
  const h = setup({ scope: false });
  const issued = issueTransferScopeForTests(INPUT);
  const fresh = (issued as { scope: object }).scope;
  await h.world.run(h.transport.run(h.lima('start')));
  assert.equal(h.transport.attachTransferScope(fresh), false, 'after a command');
  const a = setup();
  assert.equal(a.transport.attachTransferScope((issueTransferScopeForTests(INPUT) as { scope: object }).scope), false, 'twice');
  const b = setup({ scope: false });
  assert.equal(b.transport.attachTransferScope(a.scope), false, 'a scope bound to another transport');
  assert.equal(b.transport.attachTransferScope({}), false, 'not issued');
  assert.equal(b.transport.attachTransferScope(structuredClone(a.scope)), false, 'a copy');
  const other = setup({ context: { ...CONTEXT, limaHome: '/Users/op/.prc-lima-2' } });
  assert.equal(other.view().attached, false, 'context mismatch');
  assert.equal(a.transport.transferScopeIs(a.scope), true);
  assert.equal(a.transport.transferScopeIs(b.scope), false);
  assert.throws(() => AsyncRealLimaTransport.fromExecutionDecision(a.adapter, CONTEXT, {}), /real_transport_not_authorized/);
  // The transfer branch and the attachment both require REAL_WITH_TEST_ADAPTER over a registered TEST adapter.
  const text = fs.readFileSync(path.join(SRC, 'async-process-transport.ts'), 'utf8');
  assert.ok(text.includes("if (this.#authority !== 'REAL_WITH_TEST_ADAPTER' || !isTestProcessAdapter(this.#adapter)) return false;"));
  assert.ok(text.includes("if (this.#authority !== 'REAL_WITH_TEST_ADAPTER' || !isTestProcessAdapter(this.#adapter) || scope === undefined) return record(failed('COMMAND_REJECTED'));"));
  assert.equal((text.match(/this\.#transferScope = /g) ?? []).length, 1);
});

test('one transfer at a time: a second command while one is in flight is refused synchronously and never starts', async () => {
  const h = setup();
  await h.world.run(h.transport.run(h.lima('start')));
  const p1 = h.transport.run(h.cmd(0));
  const p2 = h.transport.run(h.cmd(1));
  const p3 = h.transport.run(h.cmd(0));
  const [r1, r2, r3] = await h.world.run(Promise.all([p1, p2, p3]));
  assert.equal(status(r1), 'EXITED');
  assert.equal(status(r2), 'FAILED_TO_RUN');
  assert.equal(status(r3), 'FAILED_TO_RUN');
  assert.equal(h.transferSpecs().length, 1);
  assert.deepEqual(h.view().refusals, ['transfer_in_flight', 'transfer_in_flight']);
});

test('an unreaped transfer faults the scope: no later transfer, not even cleanup-unit; the process stays counted as unconfirmed', async () => {
  // prepare-unit (index 16) never exits and ignores TERM / KILL: the supervisor reports REAP_UNCONFIRMED.
  const h = setup({ transfer: (spec) => (spec.args.includes('prepare-unit') ? {} : undefined) });
  await h.world.run(h.transport.run(h.lima('start')));
  for (let i = 0; i < 16; i += 1) assert.equal(status(await h.world.run(h.transport.run(h.cmd(i)))), 'EXITED', String(i));
  const r = await h.world.run(h.transport.run(h.cmd(16)));
  assert.notEqual(status(r), 'EXITED');
  assert.equal(h.transport.classifications.at(-1)!.reason, 'REAP_UNCONFIRMED');
  assert.equal(h.view().state, 'FAULTED');
  assert.ok(h.transport.unconfirmedProcesses >= 1);
  for (const i of [17, 18]) assert.deepEqual(await h.world.run(h.transport.run(h.cmd(i))), { status: 'FAILED_TO_RUN' }, String(i));
  assert.equal(h.transferSpecs().length, 17);
  assert.deepEqual(h.view().refusals, ['scope_faulted', 'scope_faulted']);
});

test('cancellation: cancellable transfers stop (never a success); cleanup-unit is not cancellable and still runs once', async () => {
  // Requested before the command: no start at all.
  const pre = setup();
  await pre.world.run(pre.transport.run(pre.lima('start')));
  const c = new VirtualCancellation();
  c.request();
  assert.deepEqual(await pre.world.run(pre.transport.run(pre.cmd(0), c)), { status: 'CANCELLED' });
  assert.equal(pre.transferSpecs().length, 0);
  assert.equal(pre.view().state, 'CLOSED', 'a cancellation before prepare-unit closes the scope');
  // During run-trial: TERM stops it (reaped), the scope allows only cleanup-unit, which runs even with the request set.
  const h = setup({ transfer: (spec) => (spec.args.includes('run-trial') ? { exitAfterMs: 20_000, termExitAfterMs: 10 } : undefined) });
  await h.world.run(h.transport.run(h.lima('start')));
  for (let i = 0; i < 17; i += 1) await h.world.run(h.transport.run(h.cmd(i)));
  const cancel = new VirtualCancellation(h.world, h.world.now() + 100);
  assert.deepEqual(await h.world.run(h.transport.run(h.cmd(17), cancel)), { status: 'CANCELLED' });
  assert.equal(h.view().state, 'CLEANUP_ONLY');
  assert.ok(cancel.isRequested());
  assert.deepEqual(await h.world.run(h.transport.run(h.cmd(18), cancel)), { status: 'EXITED', exitCode: 0, stdout: 'ok\n', stderr: '' });
  assert.equal(h.view().state, 'CLOSED');
  assert.equal(h.transport.unconfirmedProcesses, 0);
});

test('a failed transfer (non-zero exit) before prepare-unit closes the scope; after it only cleanup-unit remains', async () => {
  const early = setup({ transfer: (spec) => (spec.args.includes('/usr/bin/sha256sum') ? { exitAfterMs: 5, exit: { code: 1 } } : undefined) });
  await early.world.run(early.transport.run(early.lima('start')));
  await early.world.run(early.transport.run(early.cmd(0)));
  await early.world.run(early.transport.run(early.cmd(1)));
  assert.equal(status(await early.world.run(early.transport.run(early.cmd(2)))), 'EXITED');
  assert.equal(early.view().state, 'CLOSED');
  assert.equal(status(await early.world.run(early.transport.run(early.cmd(18)))), 'FAILED_TO_RUN');
  const late = setup({ transfer: (spec) => (spec.args.includes('run-trial') ? { exitAfterMs: 5, exit: { code: 1 } } : undefined) });
  await late.world.run(late.transport.run(late.lima('start')));
  for (let i = 0; i < 18; i += 1) await late.world.run(late.transport.run(late.cmd(i)));
  assert.equal(late.view().state, 'CLEANUP_ONLY');
  assert.equal(status(await late.world.run(late.transport.run(late.cmd(18)))), 'EXITED');
  assert.equal(late.view().state, 'CLOSED');
});

test('the scope outcome of every classification: only an exit 0 succeeds; unconfirmed ownership never counts as failed or succeeded', () => {
  const r = (reason: string, result: unknown) => transferOutcomeOf({ reason, result } as never);
  assert.equal(r('EXITED_ZERO', { status: 'EXITED', exitCode: 0 }), 'SUCCEEDED');
  assert.equal(r('EXITED_NONZERO', { status: 'EXITED', exitCode: 1 }), 'FAILED');
  for (const reason of ['KILLED_BY_SIGNAL', 'TIMED_OUT_TERMINATED', 'TIMED_OUT_KILLED', 'OUTPUT_LIMIT_EXCEEDED', 'START_FAILED']) assert.equal(r(reason, { status: 'FAILED_TO_RUN' }), 'FAILED', reason);
  assert.equal(r('CANCELLED', { status: 'CANCELLED' }), 'CANCELLED');
  for (const reason of ['REAP_UNCONFIRMED', 'CHILD_STATE_UNKNOWN', 'GROUP_STATE_UNCONFIRMED', 'RELEASE_FAILED', 'ADAPTER_THREW', 'ADAPTER_CONTRACT_VIOLATION', 'OUTPUT_UNAVAILABLE', 'STOP_BOUND_EXCEEDED', 'COMMAND_REJECTED'])
    assert.equal(r(reason, { status: 'FAILED_TO_RUN' }), 'OWNERSHIP_UNCONFIRMED', reason);
  // A forged success with a non-zero exit, or an exit 0 under another reason, is not a success.
  assert.equal(r('EXITED_ZERO', { status: 'EXITED', exitCode: 1 }), 'OWNERSHIP_UNCONFIRMED');
  assert.equal(r('CANCELLED', { status: 'EXITED', exitCode: 0 }), 'OWNERSHIP_UNCONFIRMED');
});

test('Lima commands are unchanged by an attached scope; a Lima command never passes as a transfer and a transfer never as a Lima command', async () => {
  const h = setup();
  assert.equal(status(await h.world.run(h.transport.run((buildLimaCommand(CONTEXT, 'version') as { command: Parameters<AsyncRealLimaTransport['run']>[0] }).command))), 'EXITED');
  assert.equal(h.transport.classifications.at(-1)!.reason, 'EXITED_ZERO');
  // A transfer-shaped command with a Lima op is a Lima command and must match the context; a Lima-shaped command with a transfer op is a transfer.
  assert.equal(status(await h.world.run(h.transport.run({ ...h.cmd(0), op: 'list' } as never))), 'FAILED_TO_RUN');
  assert.equal(h.transport.classifications.at(-1)!.reason, 'COMMAND_REJECTED');
  assert.equal(h.transferSpecs().length, 0);
});

test('an adapter that throws during a transfer faults the scope (a child may exist); nothing else is sent', async () => {
  const w = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(w);
  primitive.behaviour = (spec) => (spec.args[0] === 'start' ? { exitAfterMs: 5, exit: { code: 0 } } : undefined);
  class ThrowingOnTransfer extends SupervisedAsyncProcessAdapter {
    override run(spec: ProcessRunSpec, cancellation?: Parameters<SupervisedAsyncProcessAdapter['run']>[1]) {
      if (isTransfer(spec)) throw new Error('adapter exploded');
      return super.run(spec, cancellation);
    }
  }
  const transport = asyncRealTransportWithFakeAdapterForTests(new ThrowingOnTransfer(primitive, w), CONTEXT);
  assert.equal(transport.attachOwnershipJournal(new MemoryJournal()), true);
  const scope = (issueTransferScopeForTests(INPUT) as { scope: object }).scope;
  assert.equal(transport.attachTransferScope(scope), true);
  const view = transferScopeView(scope)!;
  await w.run(transport.run((buildLimaCommand(CONTEXT, 'start', { vmName: view.identity.executionVmName }) as { command: Parameters<AsyncRealLimaTransport['run']>[0] }).command));
  assert.deepEqual(await w.run(transport.run(view.expected[0]!.command)), { status: 'FAILED_TO_RUN' });
  assert.equal(transport.classifications.at(-1)!.reason, 'ADAPTER_THREW');
  assert.equal(transferScopeView(scope)!.state, 'FAULTED');
  assert.ok(transport.unconfirmedProcesses >= 1);
  assert.deepEqual(await w.run(transport.run(view.expected[1]!.command)), { status: 'FAILED_TO_RUN' });
  assert.deepEqual(transferScopeView(scope)!.refusals, ['scope_faulted']);
});

// HD-0029 C2-F1: the first call of run() closes both attachments at once (synchronously, before its first await), so a
// command still in flight (no classification recorded yet) cannot be followed by a scope or a journal.
function bare(behaviour?: (spec: ProcessRunSpec) => FakeProcBehaviour | undefined) {
  const w = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(w);
  primitive.behaviour = (spec) => behaviour?.(spec) ?? (spec.args[0] === 'start' ? { exitAfterMs: 1000, exit: { code: 0 } } : undefined);
  const transport = asyncRealTransportWithFakeAdapterForTests(new SupervisedAsyncProcessAdapter(primitive, w), CONTEXT);
  const scope = () => (issueTransferScopeForTests(INPUT) as { scope: object }).scope;
  const start = (buildLimaCommand(CONTEXT, 'start', { vmName: transferScopeView(scope())!.identity.executionVmName }) as { command: Parameters<AsyncRealLimaTransport['run']>[0] }).command;
  const version = (buildLimaCommand(CONTEXT, 'version') as { command: Parameters<AsyncRealLimaTransport['run']>[0] }).command;
  return { w, primitive, transport, scope, start, version };
}

test('C2-F1: before any command both attachments succeed; while the first command is in flight both are refused, and stay refused', async () => {
  const ok = bare();
  assert.equal(ok.transport.attachOwnershipJournal(new MemoryJournal()), true, 'journal before any command');
  assert.equal(ok.transport.attachTransferScope(ok.scope()), true, 'scope before any command');
  const h = bare();
  const pending = h.transport.run(h.start);
  // The promise is unresolved and no classification is recorded yet.
  let settled = false;
  void pending.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(h.transport.classifications.length, 0, 'still in flight');
  assert.equal(h.transport.attachTransferScope(h.scope()), false, 'scope while the first command is in flight');
  assert.equal(h.transport.attachOwnershipJournal(new MemoryJournal()), false, 'journal while the first command is in flight');
  assert.equal(h.primitive.specs.length, 1);
  assert.equal(status(await h.w.run(pending)), 'EXITED');
  assert.equal(h.transport.attachTransferScope(h.scope()), false, 'scope after it completed');
  assert.equal(h.transport.attachOwnershipJournal(new MemoryJournal()), false, 'journal after it completed');
});

test('C2-F1: after a completed, failed, refused or cancelled first command neither a scope nor a journal can be attached', async () => {
  const cases: [string, (h: ReturnType<typeof bare>) => Promise<unknown>][] = [
    ['completed', (h) => h.w.run(h.transport.run(h.version))],
    ['exit non-zero', (h) => h.w.run(h.transport.run(h.start))],
    ['refused (not a valid command)', (h) => h.w.run(h.transport.run({ op: 'list', argv: ['x'], env: {}, timeoutMs: 1 } as never))],
    ['refused transfer (no scope)', (h) => h.w.run(h.transport.run({ op: 'copy-in', argv: ['x'], env: {}, timeoutMs: 1 } as never))],
    ['cancelled', (h) => { const c = new VirtualCancellation(); c.request(); return h.w.run(h.transport.run(h.start, c)); }],
  ];
  for (const [name, first] of cases) {
    const h = bare(name === 'exit non-zero' ? (spec) => (spec.args[0] === 'start' ? { exitAfterMs: 5, exit: { code: 1 } } : undefined) : undefined);
    await first(h);
    assert.equal(h.transport.classifications.length, 1, name);
    assert.equal(h.transport.attachTransferScope(h.scope()), false, `${name}: scope`);
    assert.equal(h.transport.attachOwnershipJournal(new MemoryJournal()), false, `${name}: journal`);
  }
  // The flag is set on entry to run(), before any check or await (static).
  const text = fs.readFileSync(path.join(SRC, 'async-process-transport.ts'), 'utf8');
  assert.ok(/async run\(command: LimaCommand \| TransferCommand, cancellation\?: SupervisorCancellation\): Promise<TransportResult> \{\n {4}this\.#commandStarted = true;\n/.test(text));
});

test('C2-F1: the journal refusal does not depend on the adapter: an adapter that defers its start keeps the registry empty while in flight', async () => {
  const w = new VirtualWorld();
  const primitive = new FakeAsyncPrimitive(w);
  primitive.behaviour = (spec) => (spec.args[0] === 'start' ? { exitAfterMs: 1000, exit: { code: 0 } } : undefined);
  // A supervising adapter that reaches the supervisor only after one turn: during that turn nothing is registered.
  class DeferredStart extends SupervisedAsyncProcessAdapter {
    override async run(spec: ProcessRunSpec, cancellation?: Parameters<SupervisedAsyncProcessAdapter['run']>[1]) {
      await Promise.resolve();
      return super.run(spec, cancellation);
    }
  }
  const transport = asyncRealTransportWithFakeAdapterForTests(new DeferredStart(primitive, w), CONTEXT);
  const scope = (issueTransferScopeForTests(INPUT) as { scope: object }).scope;
  const start = (buildLimaCommand(CONTEXT, 'start', { vmName: transferScopeView(scope)!.identity.executionVmName }) as { command: Parameters<AsyncRealLimaTransport['run']>[0] }).command;
  const pending = transport.run(start);
  assert.equal(transport.classifications.length, 0);
  assert.equal(primitive.specs.length, 0, 'nothing registered or started yet');
  assert.equal(transport.attachOwnershipJournal(new MemoryJournal()), false, 'journal while the first command is in flight');
  assert.equal(transport.attachTransferScope(scope), false, 'scope while the first command is in flight');
  assert.equal(status(await w.run(pending)), 'EXITED');
  assert.equal(transport.attachOwnershipJournal(new MemoryJournal()), false);
});

// --- HD-0031-A1 section 4: REAL_GATED_PROBE is a separate branch; the TEST and REAL_GATED rules above are unchanged -------

const probeIdentity = { probeRunId: 'rp-ctl-plain-0001', executionTrialIndex: 0 as const, executionResourceId: 'rp-ctl-plain-0001-trial-0', executionVmName: 'prc-0000000000000000', stagingTrialId: 'rp-ctl-plain-0001-trial-0' };
const probeBinding = () => ({ runId: 'rp-ctl-plain-0001', store: {}, backend: {}, clock: {}, cancellation: {}, authorizationDigest: `sha256:${'1'.repeat(64)}`, executionBindingDigest: `sha256:${'2'.repeat(64)}`,
  transferPlanDigest: `sha256:${'3'.repeat(64)}`, probeAdmissionDigest: `sha256:${'4'.repeat(64)}`, executionIdentity: probeIdentity });

test('REAL_GATED_PROBE: separate branches in front of the unchanged TEST conditions; REAL_GATED still never accepts a transfer', () => {
  const text = fs.readFileSync(path.join(SRC, 'async-process-transport.ts'), 'utf8');
  // The TEST conditions are the existing lines (also checked above); the probe branch is an else-if in front of them.
  assert.ok(text.includes("    if (this.#authority === 'REAL_GATED_PROBE') { if (this.#probeRule(scope) !== undefined) return false; }\n    else if (this.#authority !== 'REAL_WITH_TEST_ADAPTER' || !isTestProcessAdapter(this.#adapter)) return false;"));
  assert.ok(text.includes("    if (this.#authority === 'REAL_GATED_PROBE') { if (scope === undefined || this.#probeRule(scope) !== undefined || !transferScopeBoundTo(scope, this)) return record(failed('COMMAND_REJECTED')); }\n    else if (this.#authority !== 'REAL_WITH_TEST_ADAPTER' || !isTestProcessAdapter(this.#adapter) || scope === undefined) return record(failed('COMMAND_REJECTED'));"));
  // A scope binds only a transport of its own origin; the durable ownership journal and the reservation apply to both.
  assert.ok(text.includes("if (bindTransferScope(scope, this, this.#context, this.#authority === 'REAL_GATED_PROBE' ? 'PRODUCTION' : 'TEST').length !== 0) return false;"));
  const branch = text.indexOf("if (this.#authority === 'REAL_GATED_PROBE') { if (scope === undefined");
  assert.ok(branch > 0 && branch < text.indexOf('if (!this.ownershipJournalDurable) return record(failed(\'COMMAND_REJECTED\'));') && branch < text.indexOf('const reserved = reserveTransfer(scope, this, command);'));
  // Execution itself: the switch, a PRODUCTION permit bound to this transport, an approved adapter (never true here).
  assert.ok(text.includes("return REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED && referenceProbePermitFacts(this.#decision)?.origin === 'PRODUCTION' && referenceProbePermitBoundTo(this.#decision, 'transport', this) && isApprovedProcessAdapter(this.#adapter);"));
  assert.ok(text.includes("if (authority === 'REAL_GATED') return REAL_EXECUTION_ENABLED && isExecutionDecisionAuthorized(this.#decision) && isApprovedProcessAdapter(this.#adapter);"));
  assert.equal(REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED, false);
  const h = setup({ scope: false });
  assert.throws(() => AsyncRealLimaTransport.fromExecutionDecision(h.adapter, CONTEXT, {}), /real_transport_not_authorized/);
});

test('REAL_GATED_PROBE rule: the switch, a PRODUCTION permit, an approved adapter, the transport and the scope bound to that permit, a PRODUCTION scope', () => {
  const prod = recordReferenceProbePermit('PRODUCTION', probeBinding())!;
  const testPermit = recordReferenceProbePermit('TEST', probeBinding())!;
  const t = {};
  const testScope = (issueTransferScopeForTests(INPUT) as { scope: object }).scope;
  const base = { enabled: true, permit: prod, transport: t, scope: testScope, adapterApproved: true };
  assert.equal(referenceProbeTransferRule({ ...base, enabled: REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED }), 'probe_transport_authority_not_enabled');
  for (const permit of [undefined, testPermit, { ...prod }, new Proxy(prod, {})]) assert.equal(referenceProbeTransferRule({ ...base, permit }), 'production_permit_required');
  assert.equal(referenceProbeTransferRule({ ...base, adapterApproved: false }), 'adapter_not_approved');
  assert.equal(referenceProbeTransferRule(base), 'transport_not_bound_to_permit');
  assert.equal(bindReferenceProbePermit(prod, 'transport', t, 'PRODUCTION'), undefined);
  // A TEST scope never connects to a production transport.
  assert.equal(transferScopeOrigin(testScope), 'TEST');
  assert.equal(referenceProbeTransferRule(base), 'production_scope_required');
  // A PRODUCTION transport binding never connects a TEST scope; a TEST transport never binds anything but a TEST scope.
  assert.deepEqual(bindTransferScope(testScope, {}, CONTEXT, 'PRODUCTION'), ['scope_origin_mismatch']);
  // A transport is bound once; another transport, a TEST permit or a used permit binds nothing.
  assert.equal(bindReferenceProbePermit(prod, 'transport', {}, 'PRODUCTION'), 'chain_part_already_bound');
  assert.equal(bindReferenceProbePermit(testPermit, 'transport', {}, 'PRODUCTION'), 'permit_origin_mismatch');
  const used = recordReferenceProbePermit('TEST', probeBinding())!;
  for (const part of ['scope', 'transport', 'guest'] as const) assert.equal(bindReferenceProbePermit(used, part, { part }, 'TEST'), undefined);
  const b = probeBinding();
  assert.equal(consumeReferenceProbeRunPermit(used, 'TEST', { runId: b.runId, store: {}, backend: {}, clock: {}, cancellation: {} }), 'permit_binding_mismatch');
  const used2 = recordReferenceProbePermit('TEST', b)!;
  for (const part of ['scope', 'transport', 'guest'] as const) bindReferenceProbePermit(used2, part, { part }, 'TEST');
  assert.equal(consumeReferenceProbeRunPermit(used2, 'TEST', { runId: b.runId, store: b.store, backend: b.backend, clock: b.clock, cancellation: b.cancellation }), undefined);
  assert.equal(bindReferenceProbePermit(used2, 'scope', {}, 'TEST'), 'permit_already_used');
  // The probe factory refuses a used permit as well as everything else while the switch is false.
  const h = setup({ scope: false });
  assert.throws(() => AsyncRealLimaTransport.fromReferenceProbePermit(h.adapter, CONTEXT, used2), /real_transport_not_authorized/);
});

test('REAL_GATED_PROBE never reaches a TEST transport: a TEST transport refuses a TEST scope after an unconfirmed ownership and keeps refusing', async () => {
  // Ownership unconfirmed (a start whose child state is unknown) faults the TEST scope: nothing else is accepted, the same
  // rule a REAL_GATED_PROBE transport inherits (its branch only adds conditions in front of the shared reservation).
  const h = setup({ transfer: () => ({ startUnknown: true }) });
  await h.world.run(h.transport.run(h.lima('start')));
  const v = h.view();
  const r = await h.world.run(h.transport.run(v.expected[0]!.command));
  assert.equal(r.status, 'FAILED_TO_RUN');
  assert.equal(h.view().state, 'FAULTED');
  const again = await h.world.run(h.transport.run(v.expected[1]!.command));
  assert.equal(again.status, 'FAILED_TO_RUN');
  assert.equal(AsyncRealLimaTransport.isReferenceProbeTransport(h.transport), false);
  assert.equal(AsyncRealLimaTransport.authorityOf(h.transport), 'REAL_WITH_TEST_ADAPTER');
});
