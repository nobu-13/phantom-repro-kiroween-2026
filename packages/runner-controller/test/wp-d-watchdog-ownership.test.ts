// HD-0036-B1: the VerifiedOwnershipView (reference-probe-watchdog-ownership.ts) derived from synthetic registry, ledger
// and ownership journal texts (chains computed as the real writers do; nothing is written or read from disk). A view is
// consistency of the texts, never authenticity: a consistent rewrite by the same user is NOT_PROVEN.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical-digest.ts';
import { buildLedgerRecord, checkAppend, serializeLedgerRecord, type LedgerView } from '../src/ledger.ts';
import { vmNameFor } from '../src/lima-command.ts';
import { deriveVerifiedOwnershipView, isVerifiedOwnershipView, watchdogTargetBindingRules, type OwnershipViewInput } from '../src/reference-probe-watchdog-ownership.ts';
// HD-0036-B2-P1: the Runner identity core (it reads the view, never the other way).
import { assessRunnerIdentity } from '../src/reference-probe-runner-identity.ts';

const RUN = 'rp-ctl-plain-0001';
const VM = vmNameFor('r-trial-0');
const NONCE = 'synthetic-nonce-0001';
const SESSION = '0123456789abcdef';
const shaHex = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
function chain(lines: readonly Record<string, unknown>[]): string {
  let prev = 'GENESIS';
  return lines.map((l, seq) => { const body = { ...l, seq, prev }; const digest = `sha256:${shaHex(canonicalJson(body)!)}`; prev = digest; return `${canonicalJson({ ...body, digest })}\n`; }).join('');
}
const registry = (lines: readonly [string, Record<string, unknown>][]) => chain(lines.map(([kind, data]) => ({ v: 'run-registry/v1', kind, data })));
function ledger(runId = RUN, resources: readonly string[] = ['r-trial-0']): string {
  let view: LedgerView | undefined; let text = '';
  const add = (kind: string, data: Record<string, unknown>) => { const r = buildLedgerRecord(view, runId, kind as never, data); const c = checkAppend(view, r); assert.ok(c.ok, kind); view = c.view; text += serializeLedgerRecord(r); };
  add('RUN_OPENED', { policyDigest: `sha256:${'0'.repeat(64)}` });
  add('ADMISSION_DECIDED', { decision: 'ADMITTED', reasons: [] });
  add('TRANSITION', { cause: 'PREFLIGHT_OK', from: 'preflight', to: 'materializing' });
  add('TRANSITION', { cause: 'MATERIALIZED', from: 'materializing', to: 'ready' });
  add('TRANSITION', { cause: 'TRIAL_START', from: 'ready', to: 'starting' });
  for (const [i, id] of resources.entries()) if (i === 0) add('RESOURCE_INTENT', { resourceId: id, resourceKind: 'TRIAL_VM', trialIndex: 0 });
  return text;
}
const j = (event: string, extra: Record<string, unknown> = {}, runId = RUN) => ({ v: 'ownership-journal/v1', runId, session: SESSION, recordId: 1, attempt: 1, event, ...extra });
const journal = (command = `/l start --tty=false ${VM}`, resolved = true, runId = RUN) =>
  chain([j('START_INTENT', { command }, runId), j('START_CONFIRMED', { pid: 777 }, runId), ...(resolved ? [j('REAP_CONFIRMED', {}, runId), j('GROUP_GONE', {}, runId), j('HANDLE_RELEASED', {}, runId), j('RESOLVED', {}, runId)] : [])]);
const base = (): OwnershipViewInput => ({
  origin: 'TEST', registryText: registry([['RUN_REGISTERED', { runId: RUN, nonce: NONCE }]]), ledgerText: ledger(), journalText: journal(), runId: RUN, vmName: VM, nonceDigest: `sha256:${shaHex(NONCE)}`,
});

test('B1 ownership view: consistent texts of this run, VM and nonce give an issued view; replay is consistency, not authenticity', () => {
  const r = deriveVerifiedOwnershipView(base());
  assert.equal(r.status, 'VERIFIED', JSON.stringify(r));
  if (r.status === 'VERIFIED') {
    const v = r.view;
    assert.deepEqual([v.origin, v.runId, v.vmName, v.ownership, v.unresolved, v.replay, v.authenticity, v.consistentRewrite], ['TEST', RUN, VM, 'ALL_RESOLVED_PER_JOURNAL', 0, 'CHAINS_CONSISTENT', 'NOT_PROVEN', 'NOT_PROVEN']);
    // HD-0036-B1-A3: the ownership speaks about the journal's children only, never about the Runner's end.
    assert.deepEqual([v.ownershipScope, v.runnerEnd], ['JOURNAL_CHILD_PROCESSES', 'NOT_PROVEN']);
    assert.deepEqual(v.records, [{ session: SESSION, recordId: 1, attempt: 1, pid: 777, resolved: true }]);
    assert.equal(isVerifiedOwnershipView(v), true);
    assert.equal(isVerifiedOwnershipView({ ...v }), false, 'a copy (a self-declared view) is not verified');
    assert.ok(Object.isFrozen(v));
  }
  const u = deriveVerifiedOwnershipView({ ...base(), journalText: journal(undefined, false) });
  assert.ok(u.status === 'VERIFIED' && u.view.ownership === 'UNCONFIRMED' && u.view.unresolved === 1);
  const n = deriveVerifiedOwnershipView({ ...base(), journalText: '' });
  assert.ok(n.status === 'VERIFIED' && n.view.ownership === 'NONE_RECORDED' && n.view.runnerEnd === 'NOT_PROVEN' && n.view.ownershipScope === 'JOURNAL_CHILD_PROCESSES');
  // A consistent rewrite (the journal rebuilt with the chain recomputed, the start removed) is still VERIFIED: the same
  // user can do that; the view never claims to detect it.
  assert.ok(deriveVerifiedOwnershipView({ ...base(), journalText: '' }).status === 'VERIFIED');
});

test('B1 ownership view: another run, another VM or another nonce is REFUSED; PRODUCTION and malformed requests too', () => {
  const cases: [Partial<OwnershipViewInput>, string][] = [
    [{ registryText: registry([['RUN_REGISTERED', { runId: 'rp-other', nonce: NONCE }]]) }, 'run_not_registered'],
    [{ nonceDigest: `sha256:${shaHex('other-nonce')}` }, 'nonce_not_this_run'],
    [{ ledgerText: ledger('rp-other') }, 'ledger_other_run'],
    [{ ledgerText: ledger(RUN, ['r-trial-9']) }, 'ledger_other_vm'],
    [{ journalText: journal(undefined, true, 'rp-other') }, 'journal_other_run'],
    [{ journalText: journal(`/l start --tty=false ${vmNameFor('r-trial-9')}`) }, 'journal_other_vm'],
    [{ vmName: vmNameFor('r-trial-9') }, 'ledger_other_vm'],
    [{ origin: 'PRODUCTION' }, 'production_ownership_view_not_bound'],
    [{ origin: 'OTHER' }, 'ownership_view_origin_unknown'],
    [{ runId: '../x' }, 'ownership_view_request_invalid'],
    [{ vmName: 'default' }, 'ownership_view_request_invalid'],
    [{ nonceDigest: 'x' }, 'ownership_view_request_invalid'],
  ];
  for (const [over, rule] of cases) assert.deepEqual(deriveVerifiedOwnershipView({ ...base(), ...over }), { status: 'REFUSED', rules: [rule] }, rule);
});

test('B1 ownership view: a missing record, a broken or torn chain, a double registration, an unknown command or a closed run with an open ownership is a Human Gate', () => {
  const flip = (t: string) => t.replace('"seq":0', '"seq":1');
  const cases: [Partial<OwnershipViewInput>, string][] = [
    [{ registryText: undefined }, 'registry_record_missing'],
    [{ ledgerText: undefined }, 'ledger_record_missing'],
    [{ journalText: undefined }, 'journal_record_missing'],
    [{ registryText: flip(base().registryText as string) }, 'registry_registry_chain_broken'],
    [{ registryText: `${base().registryText as string}{"torn"` }, 'registry_torn_tail'],
    [{ registryText: registry([['RUN_REGISTERED', { runId: RUN, nonce: NONCE }], ['RUN_REGISTERED', { runId: RUN, nonce: NONCE }]]) }, 'run_registered_more_than_once'],
    [{ ledgerText: `${ledger()}{"torn"` }, 'ledger_torn_tail'],
    [{ ledgerText: flip(ledger()) }, 'ledger_sequence_gap'],
    [{ journalText: (journal() as string).slice(0, -1) }, 'ownership_journal_incomplete'],
    [{ journalText: flip(journal() as string) }, 'ownership_journal_corrupt'],
    [{ journalText: journal(`/l stop ${VM}`) }, 'journal_command_unknown'],
    [{ registryText: registry([['RUN_REGISTERED', { runId: RUN, nonce: NONCE }], ['RUN_CLOSED', { runId: RUN }]]), journalText: journal(undefined, false) }, 'closed_run_with_unresolved_ownership'],
  ];
  for (const [over, rule] of cases) {
    const r = deriveVerifiedOwnershipView({ ...base(), ...over });
    assert.equal(r.status, 'HUMAN_GATE', `${rule}: ${JSON.stringify(r)}`);
    assert.ok((r as { rules: readonly string[] }).rules.some((x) => x === rule || x.endsWith(rule)), `${rule}: ${JSON.stringify(r.rules)}`);
  }
  const trap = new Proxy(base(), { get: () => { throw new Error('trap'); } });
  assert.deepEqual(deriveVerifiedOwnershipView(trap), { status: 'HUMAN_GATE', rules: ['ownership_view_internal_error'] });
});

// Defence in depth that no dynamic input reaches alone: two ledger resources always have two VM names (vmNameFor of two
// distinct resource ids; the ledger refuses a reused id), so the other-VM refusal comes first. Pinned here; "static:" is
// not dynamic evidence.
test('static: the ownership view also refuses a ledger with more than one VM, after the other-VM check', () => {
  const c = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/reference-probe-watchdog-ownership.ts'), 'utf8');
  const other = c.indexOf("return refused(['ledger_other_vm']);");
  const more = c.indexOf("if (ledger.view.resources.length > 1) return gate(['ledger_more_than_one_vm']);");
  assert.ok(other > 0 && more > other);
});

// HD-0036-B1-A2 (P1): the view is evidence about the run's child processes (journal pid 777), never about the Runner the
// Watchdog watches (pid 4321, heartbeat session 32 hex). The binding rules are never empty in this scope.
test('B1-A2 target binding: unconfirmed, unrecorded, another run / VM / session, a child pid, a consistent rewrite and an unverified Runner identity source each refuse the signal', () => {
  const RUNNER = { runId: RUN, vmName: VM, session: '0123456789abcdef0123456789abcdef', pid: 4321 };
  const view = (over: Partial<OwnershipViewInput>) => { const r = deriveVerifiedOwnershipView({ ...base(), ...over }); assert.equal(r.status, 'VERIFIED'); return (r as { view: unknown }).view; };
  const rules = (v: unknown, t: Partial<typeof RUNNER> = {}) => [...watchdogTargetBindingRules(v, { ...RUNNER, ...t })];
  // Resolved child (777): the Runner 4321 is in no evidence; the heartbeat session is not the journal's Controller session.
  assert.deepEqual(rules(view({})), ['watchdog_session_not_bound_to_view', 'watchdog_target_not_bound_to_run', 'runner_identity_source_not_verified']);
  assert.deepEqual(rules(view({ journalText: journal(undefined, false) })), ['ownership_unconfirmed', 'watchdog_session_not_bound_to_view', 'watchdog_target_not_bound_to_run', 'runner_identity_source_not_verified']);
  assert.deepEqual(rules(view({ journalText: '' })), ['runner_ownership_not_recorded', 'watchdog_session_not_bound_to_view', 'watchdog_target_not_bound_to_run', 'runner_identity_source_not_verified']);
  assert.ok(rules(view({}), { runId: 'rp-other' }).includes('ownership_view_mismatch'));
  assert.ok(rules(view({}), { vmName: vmNameFor('r-trial-9') }).includes('ownership_view_mismatch'));
  // Target pid = the child's pid: a child process, not the Runner.
  assert.ok(rules(view({}), { pid: 777 }).includes('watchdog_target_is_journal_child'));
  // A session the journal names (a Controller session) still leaves the Runner identity unverified.
  assert.deepEqual(rules(view({}), { session: SESSION }), ['watchdog_target_not_bound_to_run', 'runner_identity_source_not_verified']);
  // A consistent rewrite of journal, registry and ledger that names 4321 with that session: VERIFIED as a view, still not
  // the Runner's identity (4321 now reads as a child).
  const rewritten = view({ journalText: chain([j('START_INTENT', { command: `/l start --tty=false ${VM}` }), { ...j('START_CONFIRMED'), pid: 4321 }, j('REAP_CONFIRMED'), j('GROUP_GONE'), j('HANDLE_RELEASED'), j('RESOLVED')]) });
  assert.deepEqual(rules(rewritten, { session: SESSION }), ['watchdog_target_is_journal_child', 'runner_identity_source_not_verified']);
  // An unissued (copied, self-declared) view.
  assert.deepEqual(rules({ ...(view({}) as object) }), ['ownership_view_not_verified', 'runner_identity_source_not_verified']);
});

// HD-0036-B2-P1: the view speaks about the Controller's children; the Runner identity core never takes a child for the
// Runner and never gains a signal authority from a verified view (resolved, unresolved or rewritten consistently).
test('B2-P1 view and Runner identity: a verified view of the children makes the child pid INCONSISTENT as a Runner and leaves the Runner NOT_PROVEN; the signal authority stays NONE', () => {
  const r = deriveVerifiedOwnershipView(base());
  assert.equal(r.status, 'VERIFIED');
  const view = (r as Extract<typeof r, { status: 'VERIFIED' }>).view;
  assert.deepEqual([view.ownershipScope, view.runnerEnd], ['JOURNAL_CHILD_PROCESSES', 'NOT_PROVEN']);
  const claim = { runId: RUN, runnerSession: '0123456789abcdef0123456789abcdef', pgid: 4321, startTimeToken: '2026-11-19T09:45:00', bootSessionId: '6F1C2A3B-1D2E-4F50-8A9B-0C1D2E3F4A5B', source: 'RUNNER_SELF_REPORT' };
  const child = assessRunnerIdentity({ claim: { ...claim, pid: 777 }, runId: RUN, heartbeatText: undefined, ownershipView: view, identityBinding: undefined, observation: undefined });
  assert.deepEqual([child.status, child.rules.includes('runner_pid_is_journal_child'), child.signalAuthority], ['INCONSISTENT', true, 'NONE']);
  const runner = assessRunnerIdentity({ claim: { ...claim, pid: 4321 }, runId: RUN, heartbeatText: undefined, ownershipView: view, identityBinding: undefined, observation: undefined });
  assert.deepEqual([runner.status, runner.signalAuthority, runner.rules.includes('runner_identity_source_not_verified')], ['NOT_PROVEN', 'NONE', true]);
  assert.ok(watchdogTargetBindingRules(view, { runId: RUN, vmName: VM, session: claim.runnerSession, pid: 4321 }).includes('runner_identity_source_not_verified'));
});
