// HD-0029 WP-C C2: the Transfer Scope as pure state (no transport, no process). Reads source files for the static rules;
// writes nothing and starts nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as runner from '../src/index.ts';
import { AGENT_TIMEOUT_MARGIN_MS } from '../src/candidate-executor.ts';
import {
  AGENT_OPERATIONS, BOOTSTRAP_AGENT_FILES, buildAgentCommand, buildBootstrapDigestCommand, buildBootstrapInstallCommand, buildCopyInCommand, buildProvisionRuntimeCommand,
  type TransferCommand,
} from '../src/candidate-lima-transfer.ts';
import { buildLimaCommand, vmNameFor } from '../src/lima-command.ts';
import {
  TRANSFER_AGENT_TIMEOUT_MARGIN_MS, TRANSFER_SCOPE_COMMAND_COUNT, bindTransferScope, completeTransfer, expectedTransferSteps, isIssuedTransferScope, noteLimaCommandIssued,
  noteLimaCommandResult, probeExecutionIdentity, reserveTransfer, transferScopeBoundTo, transferScopeView, type TransferScopeInput,
} from '../src/transfer-scope.ts';
import { issueTransferScopeForTests } from '../src/testing/transfer-scope-for-tests.ts';
import { CONTEXT } from './support/lima-fakes.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const PROBE_RUN_ID = 'rp-ctl-plain-0001';
const STAGING = '/Users/op/.prc-private/staging';
const INPUT: TransferScopeInput = Object.freeze({
  lima: CONTEXT, stagingRoot: STAGING, timeoutsMs: Object.freeze({ 'copy-in': 60_000, agent: 36_000 }), probeRunId: PROBE_RUN_ID, limits: Object.freeze({ trialWallMs: 5000, graceMs: 1000 }),
});
const EXITED_0 = Object.freeze({ status: 'EXITED', exitCode: 0, stdout: '', stderr: '' });

function newScope(input: TransferScopeInput = INPUT) {
  const r = issueTransferScopeForTests(input);
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.rules));
  return (r as { scope: object }).scope;
}
// An attached scope whose VM was started (the transport here is a plain token object: the scope only compares identity).
function started() {
  const scope = newScope();
  const transport = {};
  assert.deepEqual(bindTransferScope(scope, transport, CONTEXT), []);
  const vm = transferScopeView(scope)!.identity.executionVmName;
  noteLimaCommandResult(scope, limaCommand('start', vm), EXITED_0);
  return { scope, transport, view: () => transferScopeView(scope)!, cmd: (i: number) => transferScopeView(scope)!.expected[i]!.command };
}
function limaCommand(op: 'start' | 'delete', vmName: string): { readonly op: string; readonly argv: readonly string[] } {
  const b = buildLimaCommand(CONTEXT, op, { vmName });
  assert.ok(b.ok);
  return (b as { command: { op: string; argv: readonly string[] } }).command;
}
const rules = (r: ReturnType<typeof reserveTransfer>) => (r.ok ? [] : r.rules);
function runAll(h: ReturnType<typeof started>, indices: readonly number[]) {
  for (const i of indices) {
    const r = reserveTransfer(h.scope, h.transport, h.cmd(i));
    assert.ok(r.ok, `${i}: ${JSON.stringify(rules(r))}`);
    if (r.ok) completeTransfer(r.ticket, 'SUCCEEDED');
  }
}
const SEQ = Array.from({ length: 19 }, (_, i) => i);

test('identity: the probe slot is trial index 0 of its own run id; resource id, VM name and staging trial id follow the existing rules', () => {
  const id = probeExecutionIdentity(PROBE_RUN_ID)!;
  assert.deepEqual(id, { probeRunId: PROBE_RUN_ID, executionTrialIndex: 0, executionResourceId: `${PROBE_RUN_ID}-trial-0`, executionVmName: vmNameFor(`${PROBE_RUN_ID}-trial-0`), stagingTrialId: `${PROBE_RUN_ID}-trial-0` });
  for (const bad of ['RP-1', 'rp_1', '', '-rp', 'a'.repeat(49), 1, undefined]) assert.equal(probeExecutionIdentity(bad), undefined, String(bad));
  assert.deepEqual(transferScopeView(newScope())!.identity, id);
});

test('the 19 expected commands are exactly the existing builders, in order; only cleanup-unit is not cancellable', () => {
  const v = transferScopeView(newScope())!;
  assert.equal(v.expected.length, TRANSFER_SCOPE_COMMAND_COUNT);
  assert.equal(TRANSFER_SCOPE_COMMAND_COUNT, 19);
  const vmName = v.identity.executionVmName;
  const trialId = v.identity.stagingTrialId;
  const ctx = { lima: CONTEXT, stagingRoot: STAGING, timeoutsMs: { 'copy-in': 60_000, agent: 36_000 } };
  const want: [string, unknown][] = [['copy-in', buildCopyInCommand(ctx, { vmName, trialId })]];
  for (const file of BOOTSTRAP_AGENT_FILES) {
    want.push([`install:${file}`, buildBootstrapInstallCommand(ctx, { vmName, trialId, file })], [`digest:${file}`, buildBootstrapDigestCommand(ctx, { vmName, file })]);
  }
  want.push(['provision-runtime', buildProvisionRuntimeCommand(ctx, { vmName, trialId })]);
  for (const operation of AGENT_OPERATIONS) want.push([`agent:${operation}`, buildAgentCommand(ctx, { vmName, operation, trialId })]);
  assert.deepEqual(v.expected.map((s) => s.name), want.map((w) => w[0]));
  for (const [i, [, b]] of want.entries()) assert.deepEqual(v.expected[i]!.command, (b as { command: TransferCommand }).command, String(i));
  assert.deepEqual(v.expected.map((s) => s.cancellable), [...Array(18).fill(true), false]);
  assert.deepEqual(v.expected.map((s) => s.kind), ['COPY_IN', ...Array.from({ length: 6 }, () => ['BOOTSTRAP_INSTALL', 'BOOTSTRAP_DIGEST']).flat(), 'PROVISION_RUNTIME', ...Array(5).fill('AGENT')]);
  // Two op values only: copy-in for #1, agent for every other command (the op alone never identifies a step).
  assert.deepEqual([...new Set(v.expected.map((s) => s.command.op))], ['copy-in', 'agent']);
  assert.equal(TRANSFER_AGENT_TIMEOUT_MARGIN_MS, AGENT_TIMEOUT_MARGIN_MS);
  assert.deepEqual(expectedTransferSteps(ctx, vmName, trialId), v.expected);
});

test('issuance refuses a malformed input, an invalid run id, an Agent timeout below the trial bound and unbuildable commands', () => {
  const refused = (over: Partial<Record<keyof TransferScopeInput, unknown>>, rule: string) => {
    const r = issueTransferScopeForTests({ ...INPUT, ...over } as TransferScopeInput);
    assert.ok(!r.ok && r.rules.includes(rule as never), `${rule}: ${JSON.stringify(r)}`);
  };
  refused({ probeRunId: 'RP-1' }, 'probe_run_id_invalid');
  refused({ timeoutsMs: { 'copy-in': 60_000, agent: 35_999 } }, 'agent_timeout_below_trial_bound');
  refused({ timeoutsMs: { 'copy-in': 60_000 } }, 'input_invalid');
  refused({ limits: { trialWallMs: 5000 } }, 'input_invalid');
  refused({ stagingRoot: 'relative/staging' }, 'command_not_buildable');
  refused({ lima: { ...CONTEXT, limactlPath: 'limactl' } }, 'command_not_buildable');
  const extra = issueTransferScopeForTests({ ...INPUT, extra: 1 } as never);
  assert.ok(!extra.ok && extra.rules.includes('input_invalid'));
  assert.equal(isIssuedTransferScope({ transferScope: `${PROBE_RUN_ID}-trial-0` }), false);
  assert.equal(isIssuedTransferScope(structuredClone(newScope())), false);
});

test('binding: one transport, the same Lima context, once; reservation needs the bound transport and a started VM', () => {
  const scope = newScope();
  const t1 = {};
  assert.deepEqual(bindTransferScope(scope, t1, { ...CONTEXT, limaHome: '/Users/op/.other-lima' }), ['context_mismatch']);
  assert.deepEqual(bindTransferScope({}, t1, CONTEXT), ['scope_not_issued']);
  const first = transferScopeView(scope)!.expected[0]!.command;
  assert.deepEqual(rules(reserveTransfer(scope, t1, first)), ['scope_not_attached_to_transport']);
  assert.deepEqual(bindTransferScope(scope, t1, CONTEXT), []);
  assert.deepEqual(bindTransferScope(scope, {}, CONTEXT), ['scope_already_attached']);
  assert.ok(transferScopeBoundTo(scope, t1) && !transferScopeBoundTo(scope, {}));
  assert.deepEqual(rules(reserveTransfer(scope, {}, first)), ['scope_not_attached_to_transport']);
  assert.deepEqual(rules(reserveTransfer(scope, t1, first)), ['vm_not_started']);
  const vm = transferScopeView(scope)!.identity.executionVmName;
  const start = (vmName: string) => limaCommand('start', vmName);
  noteLimaCommandResult(scope, start(vmNameFor('another-trial-0')), EXITED_0);
  noteLimaCommandResult(scope, start(vm), { status: 'EXITED', exitCode: 1, stdout: '', stderr: '' });
  noteLimaCommandResult(scope, start(vm), { status: 'TIMED_OUT' });
  assert.deepEqual(rules(reserveTransfer(scope, t1, first)), ['vm_not_started']);
  noteLimaCommandResult(scope, start(vm), EXITED_0);
  assert.ok(reserveTransfer(scope, t1, first).ok);
});

test('the full sequence: each command once, in order; the scope closes after cleanup-unit', () => {
  const h = started();
  runAll(h, SEQ);
  const v = h.view();
  assert.equal(v.state, 'CLOSED');
  assert.deepEqual(v.reserved, SEQ);
  assert.deepEqual(v.completed.map((c) => c.outcome), Array(19).fill('SUCCEEDED'));
  assert.deepEqual(v.refusals, []);
  for (const i of SEQ) assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(i))), ['scope_closed'], String(i));
});

test('order and count: a command out of turn, a repeated command and a second command while one is in flight are refused', () => {
  const h = started();
  for (const i of SEQ.filter((x) => x !== 0 && x !== 18)) assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(i))), ['command_not_next'], `first ${i}`);
  const r0 = reserveTransfer(h.scope, h.transport, h.cmd(0));
  assert.ok(r0.ok);
  assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(1))), ['transfer_in_flight']);
  if (r0.ok) completeTransfer(r0.ticket, 'SUCCEEDED');
  assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(0))), ['command_not_next'], 'copy-in again');
  runAll(h, [1, 2]);
  // Digest before install, the second file before the first, provision before the last digest: all refused.
  assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(4))), ['command_not_next']);
  assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(13))), ['command_not_next']);
  runAll(h, SEQ.slice(3, 15));
  // run-trial before prepare-unit, install-bundle again after prepare-unit.
  assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(17))), ['command_not_next']);
  runAll(h, [15, 16]);
  assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(15))), ['command_not_next']);
  runAll(h, [17, 18]);
  assert.equal(h.view().state, 'CLOSED');
});

test('exact match: any change of argv, env, timeout, op or the key set, or a command of another VM, trial or staging root is refused', () => {
  const h = started();
  const c = h.cmd(0);
  const variants: unknown[] = [
    { ...c, argv: [...c.argv.slice(0, -1), `${c.argv.at(-1)}x`] }, { ...c, argv: [...c.argv, 'extra'] }, { ...c, argv: c.argv.slice(1) },
    { ...c, env: { ...c.env, PATH: '/tmp' } }, { ...c, env: { ...c.env, EXTRA: '1' } }, { ...c, timeoutMs: c.timeoutMs + 1 }, { ...c, op: 'agent' }, { ...c, extra: true },
    { argv: c.argv, env: c.env, op: c.op }, { ...c, argv: [...c.argv].reverse() },
  ];
  for (const v of variants) assert.ok(!reserveTransfer(h.scope, h.transport, v).ok, JSON.stringify(v).slice(0, 80));
  const other = transferScopeView(newScope({ ...INPUT, probeRunId: 'rp-ctl-plain-0002' }))!.expected[0]!.command;
  const otherRoot = transferScopeView(newScope({ ...INPUT, stagingRoot: '/Users/op/.prc-private/staging-2' }))!.expected[0]!.command;
  const otherTimeout = transferScopeView(newScope({ ...INPUT, timeoutsMs: { 'copy-in': 60_001, agent: 36_000 } }))!.expected[0]!.command;
  for (const v of [other, otherRoot, otherTimeout]) assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, v)), ['command_not_next']);
  for (const v of [null, 'x', { op: 'list', argv: [], env: {}, timeoutMs: 1 }]) assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, v)), ['not_a_transfer_command']);
  assert.ok(reserveTransfer(h.scope, h.transport, c).ok);
});

test('cleanup-unit: never before prepare-unit, once only (never re-sent), allowed without run-trial after prepare-unit', () => {
  const h = started();
  runAll(h, SEQ.slice(0, 16));
  assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(18))), ['cleanup_not_allowed_yet']);
  runAll(h, [16]);
  runAll(h, [18]);
  assert.equal(h.view().state, 'CLOSED');
  assert.deepEqual(h.view().reserved, [...SEQ.slice(0, 17), 18]);
  assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(18))), ['scope_closed']);
  assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(17))), ['scope_closed']);
});

test('states: a failure before prepare-unit closes; after it only cleanup-unit; a cancellation likewise; an unconfirmed ownership faults everything', () => {
  const early = started();
  runAll(early, [0, 1]);
  const r = reserveTransfer(early.scope, early.transport, early.cmd(2));
  assert.ok(r.ok);
  if (r.ok) assert.equal(completeTransfer(r.ticket, 'FAILED'), 'CLOSED');
  assert.deepEqual(rules(reserveTransfer(early.scope, early.transport, early.cmd(3))), ['scope_closed']);
  assert.deepEqual(rules(reserveTransfer(early.scope, early.transport, early.cmd(18))), ['scope_closed']);
  for (const outcome of ['FAILED', 'CANCELLED'] as const) {
    const h = started();
    runAll(h, SEQ.slice(0, 17));
    const run = reserveTransfer(h.scope, h.transport, h.cmd(17));
    assert.ok(run.ok);
    if (run.ok) assert.equal(completeTransfer(run.ticket, outcome), 'CLEANUP_ONLY', outcome);
    assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(17))), ['command_not_next']);
    runAll(h, [18]);
    assert.equal(h.view().state, 'CLOSED');
  }
  // A failed prepare-unit leaves only cleanup-unit.
  const prep = started();
  runAll(prep, SEQ.slice(0, 16));
  const p = reserveTransfer(prep.scope, prep.transport, prep.cmd(16));
  if (p.ok) assert.equal(completeTransfer(p.ticket, 'FAILED'), 'CLEANUP_ONLY');
  assert.deepEqual(rules(reserveTransfer(prep.scope, prep.transport, prep.cmd(17))), ['command_not_next']);
  runAll(prep, [18]);
  // OWNERSHIP_UNCONFIRMED at any step: FAULTED, nothing else (not even cleanup-unit).
  for (const at of [0, 7, 16, 17]) {
    const h = started();
    runAll(h, SEQ.slice(0, at));
    const x = reserveTransfer(h.scope, h.transport, h.cmd(at));
    assert.ok(x.ok);
    if (x.ok) assert.equal(completeTransfer(x.ticket, 'OWNERSHIP_UNCONFIRMED'), 'FAULTED');
    for (const i of [at + 1, 18].filter((i) => i <= 18)) assert.deepEqual(rules(reserveTransfer(h.scope, h.transport, h.cmd(i))), ['scope_faulted'], `${at}->${i}`);
  }
  // A cleanup-unit whose ownership is unconfirmed also faults (it is never re-sent either way).
  const c = started();
  runAll(c, SEQ.slice(0, 17));
  const cu = reserveTransfer(c.scope, c.transport, c.cmd(18));
  if (cu.ok) assert.equal(completeTransfer(cu.ticket, 'OWNERSHIP_UNCONFIRMED'), 'FAULTED');
});

test('tickets are single use and cannot be forged; a delete of the VM stops every later transfer', () => {
  const h = started();
  const r = reserveTransfer(h.scope, h.transport, h.cmd(0));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(completeTransfer({ transferTicket: 0 }, 'SUCCEEDED'), undefined);
  assert.equal(completeTransfer(structuredClone(r.ticket), 'SUCCEEDED'), undefined);
  assert.equal(completeTransfer(r.ticket, 'SUCCEEDED'), 'OPEN');
  assert.equal(completeTransfer(r.ticket, 'OWNERSHIP_UNCONFIRMED'), undefined, 'a used ticket changes nothing');
  assert.equal(h.view().state, 'OPEN');
  const vm = h.view().identity.executionVmName;
  noteLimaCommandIssued(h.scope, limaCommand('delete', vmNameFor('another-trial-0')));
  assert.ok(reserveTransfer(h.scope, h.transport, h.cmd(1)).ok === true);
  const h2 = started();
  noteLimaCommandIssued(h2.scope, limaCommand('delete', h2.view().identity.executionVmName));
  assert.deepEqual(rules(reserveTransfer(h2.scope, h2.transport, h2.cmd(0))), ['vm_deletion_started']);
  // A start after the delete never reopens the scope.
  noteLimaCommandResult(h2.scope, limaCommand('start', h2.view().identity.executionVmName), EXITED_0);
  assert.deepEqual(rules(reserveTransfer(h2.scope, h2.transport, h2.cmd(0))), ['vm_deletion_started']);
  assert.equal(typeof vm, 'string');
});

test('static: the issuers are TEST only, the scope functions are used only by the transport and the stepped guest, nothing is exported from the package entry', () => {
  const all = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
  const files = all(SRC).map((f) => ({ file: path.relative(SRC, f), text: fs.readFileSync(f, 'utf8') }));
  const users = (token: string) => files.filter((f) => f.text.includes(token)).map((f) => f.file).sort();
  assert.deepEqual(users('issueTestTransferScope('), ['testing/transfer-scope-for-tests.ts', 'transfer-scope.ts']);
  assert.deepEqual(users('issueTestSteppedGuest('), ['stepped-guest-agent.ts', 'testing/stepped-guest-for-tests.ts']);
  assert.deepEqual(users('reserveTransfer('), ['async-process-transport.ts', 'transfer-scope.ts']);
  assert.deepEqual(users('completeTransfer('), ['async-process-transport.ts', 'transfer-scope.ts']);
  assert.deepEqual(users('bindTransferScope('), ['async-process-transport.ts', 'transfer-scope.ts']);
  // HD-0031 C6 (limited amendment): the Reference Probe orchestrator attaches its permit's scope and names the production
  // issuers; the production issuers are named by it only, and TEST issuance stays with src/testing/.
  assert.deepEqual(users('attachTransferScope('), ['async-process-transport.ts', 'reference-probe-orchestrator.ts']);
  assert.deepEqual(users("from './transfer-scope.ts'"), ['async-process-transport.ts', 'reference-probe-orchestrator.ts', 'stepped-guest-agent.ts']);
  assert.deepEqual(users("from './stepped-guest-agent.ts'"), ['lima-backend.ts', 'reference-probe-orchestrator.ts']);
  assert.deepEqual(users('issueProductionTransferScope('), ['reference-probe-orchestrator.ts', 'transfer-scope.ts']);
  assert.deepEqual(users('issueProductionSteppedGuest('), ['reference-probe-orchestrator.ts', 'stepped-guest-agent.ts']);
  for (const f of ['reference-probe-orchestrator.ts']) for (const t of ['issueTestTransferScope', 'issueTestSteppedGuest', 'issueTransferScopeForTests', 'issueSteppedGuestForTests'])
    assert.ok(!files.find((x) => x.file === f)!.text.includes(t), `${f}: ${t}`);
  for (const name of ['transfer-scope-for-tests', 'stepped-guest-for-tests']) assert.deepEqual(files.filter((f) => new RegExp(`from '[^']*testing/${name}\\.ts'`).test(f.text)).map((f) => f.file), [], name);
  const index = files.find((f) => f.file === 'index.ts')!.text;
  assert.ok(!/transfer-scope|stepped-guest/.test(index));
  for (const k of ['issueTestTransferScope', 'reserveTransfer', 'issueTestSteppedGuest', 'isIssuedSteppedGuest', 'transferOutcomeOf', 'issueProductionTransferScope', 'issueProductionSteppedGuest', 'referenceProbeTransferRule'])
    assert.ok(!Object.keys(runner).includes(k), k);
  // The new modules use no production authority: no REAL_EXECUTION_ENABLED, decision check, approved adapter or OS binding.
  for (const f of ['transfer-scope.ts', 'stepped-guest-agent.ts', 'testing/transfer-scope-for-tests.ts', 'testing/stepped-guest-for-tests.ts']) {
    const text = files.find((x) => x.file === f)!.text;
    for (const t of ['REAL_EXECUTION_ENABLED', 'isExecutionDecisionAuthorized', 'isApprovedProcessAdapter', 'fromExecutionDecision', 'os-process-binding', 'recordTestProcessAdapter']) assert.ok(!text.includes(t), `${f}: ${t}`);
  }
});
