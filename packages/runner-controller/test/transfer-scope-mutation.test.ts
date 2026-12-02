// HD-0029 WP-C C2: single-point mutation of every expected transfer command. At each of the 19 positions every mutant
// of the expected command (one argv element changed, dropped, added or moved; one env value changed, added or
// removed; the timeout, the op or the key set changed) must be refused, and the unmutated command must then still be
// accepted (so a refusal is the mutation's effect, not a broken fixture). Pure state: nothing is executed or written.
// (Source-code mutants of the C2 modules are a separate, recorded development check; they are not part of this file.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TransferCommand } from '../src/candidate-lima-transfer.ts';
import { buildLimaCommand } from '../src/lima-command.ts';
import { bindTransferScope, completeTransfer, noteLimaCommandResult, reserveTransfer, transferScopeView } from '../src/transfer-scope.ts';
import { issueTransferScopeForTests } from '../src/testing/transfer-scope-for-tests.ts';
import { CONTEXT } from './support/lima-fakes.ts';

const INPUT = { lima: CONTEXT, stagingRoot: '/Users/op/.prc-private/staging', timeoutsMs: { 'copy-in': 60_000, agent: 36_000 }, probeRunId: 'rp-ctl-plain-0001', limits: { trialWallMs: 5000, graceMs: 1000 } };

function at(index: number) {
  const scope = (issueTransferScopeForTests(INPUT) as { scope: object }).scope;
  const transport = {};
  bindTransferScope(scope, transport, CONTEXT);
  const v = transferScopeView(scope)!;
  noteLimaCommandResult(scope, (buildLimaCommand(CONTEXT, 'start', { vmName: v.identity.executionVmName }) as { command: { op: string; argv: readonly string[] } }).command, { status: 'EXITED', exitCode: 0, stdout: '', stderr: '' });
  const before = index === 18 ? 17 : index;
  for (let i = 0; i < before; i += 1) {
    const r = reserveTransfer(scope, transport, v.expected[i]!.command);
    assert.ok(r.ok, String(i));
    if (r.ok) completeTransfer(r.ticket, 'SUCCEEDED');
  }
  return { scope, transport, command: v.expected[index]!.command };
}

function mutants(c: TransferCommand): [string, unknown][] {
  const out: [string, unknown][] = [];
  c.argv.forEach((a, i) => {
    out.push([`argv[${i}] changed`, { ...c, argv: c.argv.map((x, j) => (j === i ? `${x}x` : x)) }]);
    out.push([`argv[${i}] case`, { ...c, argv: c.argv.map((x, j) => (j === i ? (x.toUpperCase() === x ? x.toLowerCase() : x.toUpperCase()) : x)) }]);
    out.push([`argv[${i}] dropped`, { ...c, argv: c.argv.filter((_, j) => j !== i) }]);
    if (i > 0) out.push([`argv[${i}] swapped`, { ...c, argv: c.argv.map((x, j) => (j === i ? c.argv[i - 1]! : j === i - 1 ? c.argv[i]! : x)) }]);
    out.push([`argv inserted at ${i}`, { ...c, argv: [...c.argv.slice(0, i), '--x', ...c.argv.slice(i)] }]);
  });
  out.push(['argv appended', { ...c, argv: [...c.argv, '--x'] }]);
  for (const k of Object.keys(c.env)) {
    out.push([`env.${k} changed`, { ...c, env: { ...c.env, [k]: `${c.env[k]}x` } }]);
    const { [k]: _drop, ...rest } = c.env;
    out.push([`env.${k} removed`, { ...c, env: rest }]);
  }
  out.push(['env added', { ...c, env: { ...c.env, LD_PRELOAD: '/x' } }]);
  out.push(['timeout +1', { ...c, timeoutMs: c.timeoutMs + 1 }], ['timeout -1', { ...c, timeoutMs: c.timeoutMs - 1 }], ['timeout string', { ...c, timeoutMs: String(c.timeoutMs) }]);
  out.push(['op flipped', { ...c, op: c.op === 'agent' ? 'copy-in' : 'agent' }], ['extra key', { ...c, cancellable: false }]);
  const { timeoutMs: _t, ...noTimeout } = c;
  out.push(['timeout missing', noTimeout], ['argv not an array', { ...c, argv: c.argv.join(' ') }]);
  return out;
}

test('mutation: every single-point mutant of each of the 19 expected commands is refused at its position; the original then passes', () => {
  let killed = 0;
  let total = 0;
  for (let index = 0; index < 19; index += 1) {
    const h = at(index);
    for (const [name, m] of mutants(h.command)) {
      // An equivalent mutant (identical to the original, e.g. the case of a path without letters) is not a mutant.
      if (JSON.stringify(m) === JSON.stringify(h.command)) continue;
      total += 1;
      const r = reserveTransfer(h.scope, h.transport, m);
      assert.equal(r.ok, false, `#${index} ${name} survived`);
      if (!r.ok) killed += 1;
    }
    assert.ok(reserveTransfer(h.scope, h.transport, h.command).ok, `#${index} control`);
  }
  assert.equal(killed, total);
  assert.ok(total > 700, `${total} mutants`);
});

test('mutation: the expected command of every other position is refused at each position (no reordering, no skipping, no repeat)', () => {
  let killed = 0;
  for (let index = 0; index < 19; index += 1) {
    const h = at(index);
    const all = transferScopeView(h.scope)!.expected;
    for (const other of all) {
      if (other.index === index) continue;
      // After prepare-unit (positions 17 and 18) the other of the two is legitimately next.
      if ((index === 17 && other.index === 18) || (index === 18 && other.index === 17)) continue;
      assert.equal(reserveTransfer(h.scope, h.transport, other.command).ok, false, `#${other.index} at #${index}`);
      killed += 1;
    }
    assert.ok(reserveTransfer(h.scope, h.transport, h.command).ok, `#${index} control`);
  }
  assert.equal(killed, 19 * 18 - 2);
});

test('mutation: the scope identity (run id, Lima context, timeouts) changes every one of the 19 commands; the staging root changes copy-in', () => {
  const base = transferScopeView((issueTransferScopeForTests(INPUT) as { scope: object }).scope)!.expected.map((s) => JSON.stringify(s.command));
  // The host staging root appears only in copy-in (the guest paths derive from the staging trial id): it changes #0 only,
  // which is the first command, so no command of a scope with another staging root can ever be reserved.
  const root = transferScopeView((issueTransferScopeForTests({ ...INPUT, stagingRoot: '/Users/op/.prc-private/staging2' }) as { scope: object }).scope)!.expected.map((s) => JSON.stringify(s.command));
  assert.notEqual(root[0], base[0]);
  assert.deepEqual(root.slice(1), base.slice(1));
  const variants = [
    { ...INPUT, probeRunId: 'rp-ctl-plain-0002' },
    { ...INPUT, lima: { ...CONTEXT, limaHome: '/Users/op/.prc-lima-2' } }, { ...INPUT, timeoutsMs: { 'copy-in': 60_001, agent: 36_001 } },
  ];
  for (const v of variants) {
    assert.ok(issueTransferScopeForTests(v).ok, JSON.stringify(v).slice(0, 80));
    const other = transferScopeView((issueTransferScopeForTests(v) as { scope: object }).scope)!.expected.map((s) => JSON.stringify(s.command));
    other.forEach((c, i) => assert.notEqual(c, base[i], `${JSON.stringify(v).slice(0, 60)} #${i}`));
  }
});
