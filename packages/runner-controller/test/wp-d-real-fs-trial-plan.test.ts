// HD-0036-B2-P2 (P2D): the real file system trial plan (test/real-fs/real-fs-trial-plan.ts), verified with the in-memory
// fake only. This file imports no node:fs and no node:os; no real file is touched. The real trial is NOT_RUN: its entry
// refuses, and every case's real-OS property stays unproven.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEvidenceStorePortV31 } from '../src/reference-probe-evidence-fs-binding.ts';
import type { EvidenceStorePortV31 } from '../src/reference-probe-evidence-store.ts';
import {
  REAL_FS_TEST_AUTHORIZED, REAL_FS_TRIAL_CASES, REAL_FS_TRIAL_EVIDENCE, REAL_FS_TRIAL_POST, REAL_FS_TRIAL_STATUS, realFsTrialAuthorizationRules, realFsTrialPreflightRules, runRealFsTrial,
  type TrialContext,
} from './real-fs/real-fs-trial-plan.ts';
import { fakeFs, type FakeInjection, type FakeOp } from './support/evidence-fs-fake.ts';

const ROOT = '/Users/op/evidence/lifecycle/rp-ctl-plain-0001';
// HD-0036-B2-P3-A: the context counts every Writer Port operation (portCalls) and every fake syscall (syscalls).
type CountedContext = TrialContext & { readonly portCalls: () => number; readonly syscalls: () => number; readonly entries: () => number };
function context(injection: FakeInjection): CountedContext {
  const f = fakeFs(injection);
  f.tree.makeDir('/Users', 0o40755, 0); f.tree.makeDir('/Users/op', 0o40750); f.tree.makeDir('/Users/op/evidence'); f.tree.makeDir('/Users/op/evidence/lifecycle'); f.tree.makeDir(ROOT);
  const inner = (createEvidenceStorePortV31('TEST', f.syscalls) as { port: EvidenceStorePortV31 }).port;
  let portCalls = 0;
  const port = Object.freeze(Object.fromEntries(Object.entries(inner).map(([k, fn]) => [k, (...args: unknown[]) => { portCalls += 1; return (fn as (...a: unknown[]) => unknown)(...args); }]))) as unknown as EvidenceStorePortV31;
  const hooks: { op: string; nth: number; action: () => void; n: number }[] = [];
  f.setHook((op) => { for (const h of hooks) if (h.op === op && ++h.n === h.nth) h.action(); });
  return {
    origin: 'TEST', port, root: ROOT, evidenceRoot: '/Users/op/evidence', openDescriptors: () => f.openFds(),
    portCalls: () => portCalls, syscalls: () => f.calls.length, entries: () => f.tree.names(ROOT).length,
    at: (op, nth, action) => { hooks.push({ op: op as FakeOp, nth, action, n: 0 }); },
    actions: {
      replaceRoot: () => { f.tree.rename(ROOT, `${ROOT}.old`); f.tree.makeDir(ROOT); },
      rootToLink: () => { f.tree.rename(ROOT, `${ROOT}.real`); f.tree.symlink(`${ROOT}.real`, ROOT); },
      decoyRoot: () => { f.tree.rename(ROOT, `${ROOT}.orig`); f.tree.makeDir(ROOT); },
      restoreRoot: () => { f.tree.rename(ROOT, `${ROOT}.decoy`); f.tree.rename(`${ROOT}.orig`, ROOT); },
      competitor: (key) => { f.tree.putFile(`${ROOT}/${key}`, new TextEncoder().encode('competitor\n')); },
      flip: (key) => f.tree.flip(`${ROOT}/${key}`),
      removeLifecycleDirectory: () => { f.tree.rename(ROOT, '/Users/op/evidence/removed-by-operator'); },
      files: () => f.tree.names(ROOT).map((name) => ({ name, text: new TextDecoder().decode(f.tree.read(`${ROOT}/${name}`)) })),
      rootIdentity: () => { const s = f.syscalls.lstat(ROOT); return { dev: s.dev, ino: s.ino }; },
    },
  };
}

test('B2-P2 P2D: the real trial is NOT_RUN: the constant is false, the entry refuses every case, a human record alone never authorizes', () => {
  assert.equal(REAL_FS_TEST_AUTHORIZED, false); assert.equal(REAL_FS_TRIAL_STATUS, 'NOT_RUN');
  for (const c of [...REAL_FS_TRIAL_CASES.map((x) => x.id), 'RF99', undefined]) {
    const r = runRealFsTrial(c);
    assert.equal(r.status, 'REFUSED'); assert.equal(r.executed, false); assert.deepEqual([...r.rules], ['real_fs_test_not_authorized', 'separate_human_decision_required']);
  }
  const rec = realFsTrialAuthorizationRules({ decisionId: 'HD-X', authorizedBy: 'human', caseIds: ['RF01'], root: '/x' });
  assert.deepEqual([...rec], ['real_fs_test_not_authorized', 'separate_human_decision_required']);
  assert.ok(realFsTrialAuthorizationRules({ authorizedBy: 'kiro', caseIds: ['RF00'] }).includes('authorization_record_not_human'));
});

test('B2-P2 P2D: the plan covers every required failure case; each fake run ends fail-closed in its expected outcome with no descriptor left open', () => {
  const ids = REAL_FS_TRIAL_CASES.map((c) => c.id);
  assert.deepEqual(ids, Array.from({ length: 19 }, (_, i) => `RF${String(i + 1).padStart(2, '0')}`));
  for (const c of REAL_FS_TRIAL_CASES) {
    const o = c.run(context(c.fake as FakeInjection));
    assert.equal(o.outcome, c.expected, `${c.id} ${c.title}: ${o.outcome} ${o.rules}`);
    assert.equal(o.descriptorsLeft, 0, `${c.id}: no descriptor left open`);
    assert.ok(c.fakeContract.length > 0 && c.realOs.length > 0 && c.realInjection.length > 0, c.id);
  }
  // The composite cases' raw answers, checked here (a case cannot force its own outcome).
  const detail = (id: string) => REAL_FS_TRIAL_CASES.find((c) => c.id === id)!.run(context(REAL_FS_TRIAL_CASES.find((c) => c.id === id)!.fake as FakeInjection)).detail!;
  const d3 = detail('RF03');
  assert.equal(d3.state, 'RECEIPTED'); assert.notEqual(d3.receiptRootIno, d3.originalRootIno); assert.equal(d3.pathResolution, 'PATH_BASED_TOCTOU_NOT_PROVEN');
  assert.deepEqual({ ...detail('RF16') }, { rootMatches: true, persistence: 'PERSIST_FAILED', registration: 'REFUSED', registrationRules: 'watch_started_not_persisted', nextStart: 'HUMAN_GATE', files: 0 });
  assert.deepEqual({ ...detail('RF17') }, { gatePersistence: 'GATE_PERSIST_FAILED', operatorNotice: 'HUMAN_GATE_NOT_PERSISTED', monitoring: 'STOPPED', nextStart: 'HUMAN_GATE' });
  // Each kind of real-OS property is named; none is claimed as shown by the fake.
  assert.ok(REAL_FS_TRIAL_CASES.some((c) => c.realTestable === 'NOT_INDUCIBLE_ON_STOCK_MACOS'));
  assert.ok(REAL_FS_TRIAL_CASES.find((c) => c.id === 'RF03')!.expected.startsWith('NOT_DETECTED'), 'ABA stays undetected (NOT_PROVEN)');
  assert.equal(REAL_FS_TRIAL_CASES.find((c) => c.id === 'RF18')!.realTestable, 'NEEDS_SIGNAL_APPROVAL');
});

test('B2-P2 P2D: the preflight refuses while not authorized and names the root, repository, protected area and free space rules; the evidence and post-trial lists are fixed', () => {
  const ok = realFsTrialPreflightRules({ root: '/Volumes/phantom-trial/phantom-rc-realfs-trial-01', repositoryRoot: '/Users/op/repo', freeBytes: 128 * 1024 * 1024, caseIds: ['RF06'] });
  assert.deepEqual([...ok], ['real_fs_test_not_authorized', 'separate_human_decision_required']);
  const bad = realFsTrialPreflightRules({ root: '/Users/op/Desktop/phantom-rc-realfs-trial-01', repositoryRoot: '/Users/op/Desktop', freeBytes: 1, caseIds: ['RF77'] });
  for (const r of ['trial_root_overlaps_repository', 'trial_root_in_protected_or_user_area', 'trial_free_space_not_recorded_or_too_small', 'authorization_case_ids_invalid']) assert.ok(bad.includes(r), r);
  assert.ok(realFsTrialPreflightRules({ root: '/tmp/x', repositoryRoot: '/r', freeBytes: 1e9, caseIds: ['RF01'] }).includes('trial_root_not_dedicated'));
  assert.ok(realFsTrialPreflightRules({ root: 'rel', repositoryRoot: '/r', freeBytes: 1e9, caseIds: ['RF01'] }).includes('trial_root_not_normalized_absolute'));
  assert.ok(REAL_FS_TRIAL_EVIDENCE.includes('receipt_digests_only_never_raw_bytes') && REAL_FS_TRIAL_EVIDENCE.includes('exit_code'));
  assert.ok(REAL_FS_TRIAL_POST.includes('no_automatic_cleanup') && REAL_FS_TRIAL_POST.includes('removal_only_by_the_human_by_hand_after_review'));
});

test('B2-P2-A2 P2: RF16 against its control: the same start with the stated evidence root registers when the save succeeds and is refused only because the save failed; the next start is the Human Gate in both; the real trial stays NOT_RUN', () => {
  const rf16 = REAL_FS_TRIAL_CASES.find((c) => c.id === 'RF16')!;
  // The control: no injection.
  const control = rf16.run(context({}));
  assert.equal(control.outcome, 'REGISTERED_TEST_ONLY_NEXT_START_HUMAN_GATE');
  assert.deepEqual({ ...control.detail }, { rootMatches: true, persistence: 'PERSISTED_PER_PORT', registration: 'REGISTER_TEST_ONLY', registrationRules: '', nextStart: 'HUMAN_GATE', files: 1 });
  assert.ok(control.rules.includes('watchdog_restarted_same_session'), 'a restart over the saved WATCH_STARTED is the Human Gate');
  // The injected failure: refused for the failed save, not for a missing root.
  const failed = rf16.run(context(rf16.fake as FakeInjection));
  assert.equal(failed.outcome, 'REGISTRATION_REFUSED_NEXT_START_HUMAN_GATE');
  assert.equal(failed.detail!.persistence, 'PERSIST_FAILED'); assert.equal(failed.detail!.registrationRules, 'watch_started_not_persisted');
  assert.ok(!failed.rules.includes('expected_lifecycle_root_not_bound') && !control.rules.includes('expected_lifecycle_root_not_bound'));
  assert.ok(failed.rules.includes('lifecycle_directory_empty_previous_attempt'));
  assert.notEqual(control.detail!.registration, failed.detail!.registration);
  // A context whose root is not the expected lifecycle root of the stated evidence root is reported, never judged.
  const c = context({});
  const off = rf16.run({ ...c, evidenceRoot: '/Users/op/other-evidence' });
  assert.equal(off.outcome, 'EXPECTED_ROOT_NOT_CONTEXT_ROOT');
  assert.equal(c.portCalls(), 0, 'HD-0036-B2-P3-A: no port operation on a mismatch');
  assert.equal(runRealFsTrial('RF16').status, 'REFUSED'); assert.equal(REAL_FS_TRIAL_STATUS, 'NOT_RUN');
});

test('B2-P3-A RF16 ordering: the root is checked before any port operation; a mismatch or an invalid root makes no port call, no syscall, no entry and no registration; the control and the EACCES run keep their judgements', () => {
  const rf16 = REAL_FS_TRIAL_CASES.find((x) => x.id === 'RF16')!;
  // A. The control: the root matches, WATCH_STARTED is saved, REGISTER_TEST_ONLY, the next start is the Human Gate.
  const a = context({});
  const ra = rf16.run(a);
  assert.equal(ra.outcome, 'REGISTERED_TEST_ONLY_NEXT_START_HUMAN_GATE');
  assert.deepEqual({ ...ra.detail }, { rootMatches: true, persistence: 'PERSISTED_PER_PORT', registration: 'REGISTER_TEST_ONLY', registrationRules: '', nextStart: 'HUMAN_GATE', files: 1 });
  assert.ok(a.portCalls() > 0 && a.syscalls() > 0, 'the control goes through the port'); assert.equal(a.entries(), 1);
  // B. EACCES: the root matches, PERSIST_FAILED, REFUSED for watch_started_not_persisted, the next start is the Human Gate.
  const b = context(rf16.fake as FakeInjection);
  const rb = rf16.run(b);
  assert.equal(rb.outcome, 'REGISTRATION_REFUSED_NEXT_START_HUMAN_GATE');
  assert.deepEqual({ ...rb.detail }, { rootMatches: true, persistence: 'PERSIST_FAILED', registration: 'REFUSED', registrationRules: 'watch_started_not_persisted', nextStart: 'HUMAN_GATE', files: 0 });
  assert.ok(b.portCalls() > 0);
  // C. A root that is not the expected lifecycle root: refused before the port.
  for (const evidenceRoot of ['/Users/op/other-evidence', '/Users/op', '/Users/op/evidence/lifecycle']) {
    const c = context({});
    const rc = rf16.run({ ...c, evidenceRoot });
    assert.equal(rc.outcome, 'EXPECTED_ROOT_NOT_CONTEXT_ROOT', evidenceRoot); assert.deepEqual([...rc.rules], ['expected_root_not_context_root'], evidenceRoot);
    assert.deepEqual({ ...rc.detail }, { rootMatches: false, persistence: 'NOT_ATTEMPTED', registration: 'NOT_EVALUATED', registrationRules: '', nextStart: 'NOT_EVALUATED' }, evidenceRoot);
    assert.equal(c.portCalls(), 0, `${evidenceRoot}: port calls`); assert.equal(c.syscalls(), 0, `${evidenceRoot}: fake syscalls`); assert.equal(c.entries(), 0, `${evidenceRoot}: entries`);
    assert.equal(rc.descriptorsLeft, 0);
  }
  // The context root differs from the expected root of a correct evidence root.
  const c2 = context({});
  const r2 = rf16.run({ ...c2, root: '/Users/op/evidence/lifecycle/rp-other-0002' });
  assert.equal(r2.outcome, 'EXPECTED_ROOT_NOT_CONTEXT_ROOT'); assert.equal(c2.portCalls(), 0); assert.equal(c2.syscalls(), 0);
  // D. Invalid roots: fail-closed, no port call.
  for (const [over, name] of [[{ evidenceRoot: 'relative/evidence' }, 'relative evidence root'], [{ evidenceRoot: '/Users/op/x/../evidence' }, 'evidence root with ..'],
    [{ evidenceRoot: '/Users/op/evidence/' }, 'trailing slash'], [{ evidenceRoot: '' }, 'empty'], [{ root: 'lifecycle/rp-ctl-plain-0001' }, 'relative context root'],
    [{ root: '/Users/op/evidence/lifecycle/../lifecycle/rp-ctl-plain-0001' }, 'context root with ..']] as const) {
    const d = context({});
    const rd = rf16.run({ ...d, ...over });
    assert.equal(rd.outcome, 'EXPECTED_ROOT_NOT_CONTEXT_ROOT', name); assert.equal(d.portCalls(), 0, name); assert.equal(d.syscalls(), 0, name); assert.equal(d.entries(), 0, name);
  }
  assert.equal(REAL_FS_TEST_AUTHORIZED, false); assert.equal(runRealFsTrial('RF16').status, 'REFUSED');
});
