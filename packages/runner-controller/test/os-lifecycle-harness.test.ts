// B2 limited OS process lifecycle harness (Authorization TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY): synthetic
// acceptance of the fixed scenarios (WP5) and the negative tests (WP7). Fake primitives, the virtual clock and fresh OS
// temporary directories only (the private run registry creates the run's ownership journal there). Nothing is started,
// no signal is delivered, no production directory is written. The real-OS entry point is asserted to refuse.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  PRIVATE_ROOT_TEST_DIR_PREFIX,
  PrivateRunRegistry,
  canonicalJson,
  ProcessOwnershipRegistry,
  productionExecutionCapabilities,
  type OwnershipJournal,
  type OwnershipJournalEntry,
  type OwnershipJournalEvent,
  type ProcessRunSpec,
  type SupervisedRun,
} from '../src/index.ts';
import { DurableOwnershipJournal, OWNERSHIP_JOURNAL_FILE_NAME } from '../src/ownership-journal.ts';
import { COMMAND_REJECTION_RULES, FIXED_EXECUTABLES, HARNESS_ENVIRONMENT, assessExecutableIdentity, checkCommandRequest, specForCommand, type ExecutableProbe, type FixedCommand } from './os-lifecycle-harness/allowlist.ts';
import { EMERGENCY_STOP_CONDITIONS, EMERGENCY_STOP_OUTCOME, EmergencyStop, OPERATOR_RECOVERY_PROCEDURE } from './os-lifecycle-harness/emergency-stop.ts';
import { HARNESS_EVIDENCE_STATES, issueScenarioEvidence, serializeHarnessEvidence, syntheticEnvironment, validateHarnessEvidence } from './os-lifecycle-harness/evidence.ts';
import { HARNESS_GATE_REASONS, LIVE_PRODUCTION_FLAGS, OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED, PROPOSED_EXECUTION_SCOPE, EXECUTION_ITEMS_REQUIRED, evaluateHarnessGate, runRealOsLifecycleHarness, type ProductionFlags } from './os-lifecycle-harness/gate.ts';
import { assessAfterControllerCrash, assessCleanup, runSyntheticHarness, type SyntheticHarnessInput } from './os-lifecycle-harness/harness.ts';
import { HARNESS_LIMITS, assessHarnessRoot, assessWriteTarget, type RootProbe } from './os-lifecycle-harness/isolation.ts';
import { JournalTap, ObservingPrimitive, type StartObservation } from './os-lifecycle-harness/observer.ts';
import { syntheticPrimitiveProvenance } from './os-lifecycle-harness/provenance.ts';
import { HS01_ACCEPTANCE_STEPS, HS01_EXECUTION_CONTRACT, HS01_FAILURE_DISPOSITION, HS01_OPEN_ITEMS, HS01_POLICY_ITEMS_REQUIRED, HS01_SAFETY_CONSTRAINTS, prepareRealOsHs01Execution, validateRealOsHs01Request } from './os-lifecycle-harness/real-entry.ts';
import { REAL_OS_EVIDENCE_FORMAT, assessRealOsEvidenceEligibility, issueRealOsVerifiedEvidence, realOsCandidateDigest } from './os-lifecycle-harness/real-os-evidence.ts';
import { HARNESS_SCENARIOS, ROS_MATRIX, scenarioById, type HarnessScenario } from './os-lifecycle-harness/scenarios.ts';
import { FakeAsyncPrimitive, VirtualCancellation, VirtualWorld, type FakeProcBehaviour } from './support/async-fakes.ts';
import { fakeRepo, newNonce, privateRoot } from './support/hardening-fixtures.ts';

const SHA = 'a9a6f17e7f7bf0b9f7b1e975a1cf03731ccba45d';
const LIVE_POLICY = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../prep-policy.json'), 'utf8')) as Record<string, unknown>;

// --- fakes ---------------------------------------------------------------------------------------------------------
// Root-owned, 0755, regular files at the fixed paths (what a hosted Ubuntu runner shows). Read-only fake.
const GOOD_EXECUTABLES: ExecutableProbe = {
  realpath: (f) => f,
  lstat: (f) => ({ isFile: true, isSymbolicLink: false, uid: 0, mode: 0o100755, dev: 1, ino: f.length }),
};
// The identities GOOD_EXECUTABLES reports (what a run records at its start; every start re-checks them).
const IDENTITY = { executableProbe: GOOD_EXECUTABLES, expectedIdentity: new Map([['TRUE', { dev: 1, ino: '/usr/bin/true'.length }], ['SLEEP', { dev: 1, ino: '/usr/bin/sleep'.length }]] as const) };
// The real root, read only (realpath / lstat of the fresh test directory).
const LIVE_ROOT_PROBE: RootProbe = {
  tmpdirRealpath: () => fs.realpathSync(os.tmpdir()),
  realpath: (p) => fs.realpathSync(p),
  lstat: (p) => {
    const s = fs.lstatSync(p);
    return { isDirectory: s.isDirectory(), isSymbolicLink: s.isSymbolicLink(), uid: s.uid, mode: s.mode };
  },
  uid: () => (typeof process.getuid === 'function' ? process.getuid() : -1),
};
// A fake OS that behaves like true / sleep: true exits at once, sleep N after N s, sleep honours SIGTERM.
function osLike(override: (spec: ProcessRunSpec) => FakeProcBehaviour | undefined = () => undefined) {
  return (spec: ProcessRunSpec): FakeProcBehaviour => {
    const o = override(spec);
    if (o !== undefined) return o;
    if (spec.file === FIXED_EXECUTABLES.TRUE.file) return { exitAfterMs: 5, exit: { code: 0 } };
    const n = Number(spec.args[0]);
    if (spec.graceMs === 1) return { exitAfterMs: n * 1000, termExitAfterMs: 50 };
    return { exitAfterMs: n * 1000, exit: { code: 0 }, termExitAfterMs: 10 };
  };
}
function noUnhandled(t: TestContext): unknown[] {
  const seen: unknown[] = [];
  const on = (e: unknown) => seen.push(e);
  process.on('unhandledRejection', on);
  t.after(() => process.off('unhandledRejection', on));
  return seen;
}
class MemoryJournal implements OwnershipJournal {
  readonly durable: boolean;
  readonly entries: OwnershipJournalEntry[] = [];
  constructor(durable: boolean) {
    this.durable = durable;
  }
  append(e: OwnershipJournalEntry): boolean {
    this.entries.push(e);
    return true;
  }
}
// Stops writing after `stop` (inclusive): the disk then looks like a Controller crash right after that entry.
class CrashAfter implements OwnershipJournal {
  readonly durable = true;
  readonly inner: DurableOwnershipJournal;
  readonly stop: OwnershipJournalEvent;
  crashed = false;
  constructor(inner: DurableOwnershipJournal, stop: OwnershipJournalEvent) {
    this.inner = inner;
    this.stop = stop;
  }
  get session(): string {
    return this.inner.session;
  }
  append(e: OwnershipJournalEntry): boolean {
    if (this.crashed) return false;
    const ok = this.inner.append(e);
    if (e.event === this.stop) this.crashed = true;
    return ok;
  }
}

interface World {
  readonly world: VirtualWorld;
  readonly fake: FakeAsyncPrimitive;
  readonly root: string;
  readonly repo: string;
  readonly registry: PrivateRunRegistry;
  readonly runId: string;
  readonly handle: Extract<ReturnType<PrivateRunRegistry['beginRun']>, { ok: true }>['handle'];
  readonly journalFile: string;
  input(over?: Partial<SyntheticHarnessInput>): SyntheticHarnessInput;
}
function harnessWorld(t: TestContext, behaviour = osLike(), runId = 'harness-run'): World {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const registry = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => {
    try {
      registry.close();
    } catch {
      // already closed by the test
    }
  });
  const begun = registry.beginRun(runId, newNonce());
  assert.ok(begun.ok);
  const world = new VirtualWorld();
  const fake = new FakeAsyncPrimitive(world);
  fake.behaviour = behaviour;
  const journalFile = path.join(root, 'runs', runId, OWNERSHIP_JOURNAL_FILE_NAME);
  const input = (over: Partial<SyntheticHarnessInput> = {}): SyntheticHarnessInput => ({
    primitive: fake,
    timer: world,
    journal: begun.handle.journal,
    runId,
    rootAssessment: assessHarnessRoot(root, repo, LIVE_ROOT_PROBE),
    workingDirectory: () => root,
    executableProbe: GOOD_EXECUTABLES,
    journalText: () => fs.readFileSync(journalFile, 'utf8'),
    repositoryCommitSha: SHA,
    ...over,
  });
  return { world, fake, root, repo, registry, runId, handle: begun.handle, journalFile, input };
}
const only = (...ids: string[]) => ids.map((id) => scenarioById(id) as HarnessScenario);

// --- WP5: synthetic acceptance of every fixed scenario ------------------------------------------------------------
test('WP5 every fixed scenario is SYNTHETICALLY_VERIFIED in one run; the run succeeds, the journal replays fully resolved and the registry closes the run cleaned', async (t) => {
  const unhandled = noUnhandled(t);
  const w = harnessWorld(t);
  const summary = await w.world.run(runSyntheticHarness(w.input()));
  assert.equal(summary.runVerdict, 'SYNTHETICALLY_VERIFIED', JSON.stringify({ stop: summary.emergencyStop, cleanup: summary.cleanup, s: summary.scenarios.map((s) => [s.scenarioId, s.failures]) }));
  assert.equal(summary.harnessSuccess, true);
  assert.equal(summary.scenarios.length, HARNESS_SCENARIOS.length);
  for (const s of summary.scenarios) assert.equal(s.verdict, 'SYNTHETICALLY_VERIFIED', `${s.scenarioId}: ${s.failures.join(',')}`);
  assert.deepEqual(summary.cleanup.rules, []);
  assert.equal(summary.cleanup.journalReplay, 'OK');
  assert.equal(summary.recoveryRequired, false);
  assert.deepEqual(summary.operatorProcedure, []);
  assert.equal(validateHarnessEvidence(summary).ok, true);
  for (const s of summary.scenarios) assert.equal(validateHarnessEvidence(s).ok, true, s.scenarioId);
  // Only the two fixed executables with their fixed arguments and the fixed environment reached the primitive.
  for (const spec of w.fake.specs) {
    assert.ok(([FIXED_EXECUTABLES.TRUE.file, FIXED_EXECUTABLES.SLEEP.file] as readonly string[]).includes(spec.file), spec.file);
    assert.deepEqual(spec.env, HARNESS_ENVIRONMENT);
    assert.equal(spec.shell, false);
  }
  // HS-06 refused its third start before any request: 9 scenarios-worth of starts = 1+1+1+1+1+2+1+1.
  assert.equal(w.fake.specs.length, 9);
  // Signals only while unreaped: SIGTERM for HS-02 / HS-03, SIGTERM + SIGKILL for HS-07, nothing else.
  assert.deepEqual(w.fake.signals, ['SIGTERM', 'SIGTERM', 'SIGTERM', 'SIGKILL']);
  assert.equal(w.fake.alive, 0);
  assert.equal(w.fake.live, 0);
  assert.equal(w.world.pendingTimers, 0, 'no timer leak');
  // The registry accepts the run as cleaned (journal replayed from disk, every record resolved).
  assert.deepEqual(w.registry.closeRun(w.handle), { finalState: 'cleaned', ledgerDigest: 'NO_LEDGER_RECORDS' });
  // Evidence is bounded: no output text, no environment value, synthetic only, never product measured evidence.
  const text = serializeHarnessEvidence(summary);
  assert.ok(!text.includes('LC_ALL') && !text.includes('REAL_OS_VERIFIED') && !text.includes('"measured"'));
  for (const s of summary.scenarios) {
    assert.equal(s.environment.kind, 'SYNTHETIC_FAKE_PRIMITIVE_VIRTUAL_CLOCK');
    assert.equal(s.productMeasuredEvidence, false);
    assert.ok(s.limitations.some((l) => l.includes('real-OS status of every ROS item stays NOT_RUN')));
  }
  assert.deepEqual(unhandled, []);
});

test('WP5 per-scenario details: the journal events, the post-exit refusal, the live probe, the concurrency bound and the late completion are observed', async (t) => {
  const w = harnessWorld(t);
  const summary = await w.world.run(runSyntheticHarness(w.input()));
  const by = (id: string) => summary.scenarios.find((s) => s.scenarioId === id)!;
  assert.deepEqual(by('HS-01-start-exit').journal.events, [['START_INTENT', 'START_CONFIRMED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED']]);
  assert.deepEqual(by('HS-02-timeout-sigterm').lifecycle[0]?.exit, 'signal:SIGTERM');
  assert.ok(by('HS-04-signal-after-exit').signalAttempts.some((x) => x.result === 'REFUSED_AFTER_EXIT' && !x.forwarded && x.afterExit));
  assert.ok(by('HS-05-probe-while-running').groupProbes.some((p) => !p.afterExit && p.result === 'PRESENT_OR_REUSED'));
  assert.equal(by('HS-06-concurrent-bound').traces.length, 3);
  assert.deepEqual(by('HS-06-concurrent-bound').traces.filter((x) => x.includes('START_REFUSED_UNRESOLVED_OWNERSHIP')), [['START_REQUESTED', 'START_REFUSED_UNRESOLVED_OWNERSHIP']]);
  assert.equal(by('HS-06-concurrent-bound').journal.events.length, 2);
  assert.deepEqual(by('HS-07-unreaped-late-exit').journal.events[0], ['START_INTENT', 'START_CONFIRMED', 'TERMINATION_REQUESTED', 'OWNERSHIP_UNCONFIRMED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED']);
  assert.deepEqual(by('HS-08-monotonic-timer').elapsedMs, [1000]);
  assert.match(by('HS-01-start-exit').journal.digest, /^sha256:[0-9a-f]{64}$/);
});

// --- WP2 / WP3: allowlist, isolation ---------------------------------------------------------------------------------
const TRUE_CMD: FixedCommand = { executable: 'TRUE', args: [] };
const SLEEP_1: FixedCommand = { executable: 'SLEEP', args: ['1'] };
const req = (over: Record<string, unknown>, cwd = '/tmp/root') => ({ file: '/usr/bin/true', args: [], env: { ...HARNESS_ENVIRONMENT }, cwd, ...over });
const rulesOf = (c: ReturnType<typeof checkCommandRequest>) => (c.ok ? [] : c.rules);

test('WP7 command allowlist bypass: arbitrary executables, arguments, shells, traversal, relative paths, network / limactl / AWS / git and scripts are rejected', () => {
  assert.deepEqual(checkCommandRequest(req({}), TRUE_CMD, '/tmp/root'), { ok: true });
  assert.deepEqual(checkCommandRequest(req({ file: '/usr/bin/sleep', args: ['1'] }), SLEEP_1, '/tmp/root'), { ok: true });
  const cases: [Record<string, unknown>, FixedCommand, string][] = [
    [{ file: '/bin/sh', args: ['-c', 'sleep 1'] }, TRUE_CMD, 'forbidden_tool'],
    [{ file: '/bin/sh', args: ['-c', 'sleep 1'] }, TRUE_CMD, 'shell_metacharacter'],
    [{ file: '/usr/bin/../bin/true' }, TRUE_CMD, 'path_traversal'],
    [{ file: '/usr/bin//true' }, TRUE_CMD, 'path_traversal'],
    [{ file: 'true' }, TRUE_CMD, 'relative_path'],
    [{ file: './true' }, TRUE_CMD, 'relative_path'],
    [{ file: '/opt/phantom/tools/lima-2.2.1/bin/limactl', args: ['list'] }, TRUE_CMD, 'forbidden_tool'],
    [{ file: '/usr/local/bin/aws', args: ['sts'] }, TRUE_CMD, 'forbidden_tool'],
    [{ file: '/usr/bin/git', args: ['status'] }, TRUE_CMD, 'forbidden_tool'],
    [{ file: '/usr/bin/curl', args: ['example.invalid'] }, TRUE_CMD, 'network_command'],
    [{ file: '/tmp/user-provided.sh' }, TRUE_CMD, 'user_script'],
    [{ file: '/usr/bin/sleep', args: ['31'] }, SLEEP_1, 'arguments_not_fixed'],
    [{ file: '/usr/bin/sleep', args: ['1', '1'] }, SLEEP_1, 'arguments_not_fixed'],
    [{ file: '/usr/bin/sleep', args: ['1;reboot'] }, SLEEP_1, 'shell_metacharacter'],
    [{ file: '/usr/bin/sleep', args: ['$(id)'] }, SLEEP_1, 'shell_metacharacter'],
    [{ file: '/usr/bin/sleep', args: ['/tmp/x.js'] }, SLEEP_1, 'user_script'],
    [{ file: '/usr/bin/sleep', args: ['1'] }, TRUE_CMD, 'executable_not_allowlisted'],
    [{ file: '/bin/true' }, TRUE_CMD, 'executable_not_allowlisted'],
    [{ shell: true }, TRUE_CMD, 'shell_requested'],
    [{ cwd: '/Users/someone/project' }, TRUE_CMD, 'working_directory_not_approved'],
    [{ args: 'not-an-array' }, TRUE_CMD, 'request_shape_invalid'],
  ];
  for (const [over, cmd, rule] of cases) assert.ok(rulesOf(checkCommandRequest(req(over), cmd, '/tmp/root')).includes(rule as never), `${JSON.stringify(over)} -> ${rule}: ${rulesOf(checkCommandRequest(req(over), cmd, '/tmp/root'))}`);
  for (const rule of COMMAND_REJECTION_RULES) assert.ok(cases.some((c) => c[2] === rule) || ['environment_injection', 'environment_not_approved'].includes(rule), rule);
  // The harness builds every spec from a fixed command only.
  const spec = specForCommand(SLEEP_1, HARNESS_SCENARIOS[0]!.limits);
  assert.deepEqual({ file: spec.file, args: spec.args, env: spec.env, shell: spec.shell, stdin: spec.stdin }, { file: '/usr/bin/sleep', args: ['1'], env: { LC_ALL: 'C' }, shell: false, stdin: 'ignore' });
});

test('WP7 environment injection: loader / runtime variables, PATH, extra or missing keys are rejected', () => {
  for (const env of [{ LC_ALL: 'C', LD_PRELOAD: '/tmp/x.so' }, { LC_ALL: 'C', DYLD_INSERT_LIBRARIES: '/tmp/x' }, { LC_ALL: 'C', NODE_OPTIONS: '--require /tmp/x' }, { LC_ALL: 'C', PATH: '/tmp' }, { LC_ALL: 'C', BASH_ENV: '/tmp/x' }, { LC_ALL: 'C', IFS: ' ' }])
    assert.ok(rulesOf(checkCommandRequest(req({ env }), TRUE_CMD, '/tmp/root')).includes('environment_injection'), JSON.stringify(env));
  for (const env of [{}, { LC_ALL: 'en_US.UTF-8' }, { LC_ALL: 'C', EXTRA: '1' }, { LANG: 'C' }])
    assert.ok(rulesOf(checkCommandRequest(req({ env }), TRUE_CMD, '/tmp/root')).includes('environment_not_approved'), JSON.stringify(env));
});

test('WP2 executable identity: symbolic links, other targets, non-root owners, writable, setuid, non-executable or unreadable executables are refused and nothing starts', async (t) => {
  const base = GOOD_EXECUTABLES.lstat('/usr/bin/true');
  const probe = (over: Partial<typeof base>, real?: string): ExecutableProbe => ({ realpath: (f) => real ?? f, lstat: () => ({ ...base, ...over }) });
  assert.equal(assessExecutableIdentity('TRUE', GOOD_EXECUTABLES).ok, true);
  const cases: [ExecutableProbe, string][] = [
    [probe({ isSymbolicLink: true }), 'symbolic_link'],
    [probe({}, '/tmp/evil'), 'resolves_elsewhere'],
    [probe({ isFile: false }), 'not_regular_file'],
    [probe({ uid: 501 }), 'not_root_owned'],
    [probe({ mode: 0o100777 }), 'writable_by_group_or_others'],
    [probe({ mode: 0o100644 }), 'not_executable'],
    [probe({ mode: 0o104755 }), 'setuid_or_setgid'],
    [{ realpath: () => { throw new Error('ENOENT'); }, lstat: () => { throw new Error('ENOENT'); } }, 'identity_unverifiable'],
  ];
  for (const [p, rule] of cases) {
    const r = assessExecutableIdentity('SLEEP', p);
    assert.ok(!r.ok && r.rules.includes(rule as never), rule);
  }
  const w = harnessWorld(t);
  const summary = await w.world.run(runSyntheticHarness(w.input({ executableProbe: probe({ uid: 501 }) })));
  assert.equal(summary.runVerdict, 'REFUSED');
  assert.ok(summary.preconditionFailures.includes('executable_TRUE:not_root_owned'));
  assert.equal(w.fake.specs.length, 0);
  assert.ok(summary.scenarios.every((s) => s.verdict === 'REFUSED'));
});

test('WP3 isolation: only an owner-only test root directly under the OS tmpdir, outside the repository, is accepted; writes only strictly inside it', (t) => {
  const root = privateRoot(t);
  const repo = fakeRepo(t).repo;
  assert.deepEqual(assessHarnessRoot(root, repo, LIVE_ROOT_PROBE), { ok: true, root });
  const tmp = fs.realpathSync(os.tmpdir());
  const fake = (over: Partial<ReturnType<RootProbe['lstat']>>, real?: (p: string) => string): RootProbe => ({ tmpdirRealpath: () => tmp, realpath: real ?? ((p) => p), lstat: () => ({ isDirectory: true, isSymbolicLink: false, uid: 7, mode: 0o40700, ...over }), uid: () => 7 });
  const good = path.join(tmp, `${PRIVATE_ROOT_TEST_DIR_PREFIX}x`);
  assert.equal(assessHarnessRoot(good, repo, fake({})).ok, true);
  const cases: [unknown, RootProbe, string, string?][] = [
    ['relative/root', fake({}), 'root_not_absolute'],
    [`${good}/../x`, fake({}), 'root_path_traversal'],
    [path.join(tmp, 'other-prefix'), fake({}), 'root_prefix_invalid'],
    [path.join(os.homedir(), `${PRIVATE_ROOT_TEST_DIR_PREFIX}x`), fake({}), 'root_not_under_os_tmpdir'],
    [good, fake({ isSymbolicLink: true }), 'root_symbolic_link'],
    [good, fake({ isDirectory: false }), 'root_not_directory'],
    [good, fake({ uid: 8 }), 'root_not_owner'],
    [good, fake({ mode: 0o40755 }), 'root_not_owner_only'],
    [good, fake({}, () => '/elsewhere'), 'root_not_canonical'],
    [good, { ...fake({}), lstat: () => { throw new Error('EACCES'); } }, 'root_unverifiable'],
    [good, fake({}), 'root_overlaps_repository', good],
    [path.join(tmp, '.phantom-private', 'b1'), fake({}), 'root_inside_private_evidence'],
  ];
  for (const [r, p, rule, repoOver] of cases) {
    const a = assessHarnessRoot(r, repoOver ?? repo, p);
    assert.ok(!a.ok && a.rules.includes(rule as never), `${String(r)} -> ${rule}: ${JSON.stringify(a)}`);
  }
  assert.deepEqual(assessWriteTarget(path.join(root, 'evidence.json'), root), { ok: true });
  for (const [target, rule] of [
    ['evidence.json', 'write_target_not_absolute'],
    [path.join(root, '..', 'x'), 'write_target_outside_root'],
    [`${root}/../x`, 'write_target_traversal'],
    [root, 'write_target_outside_root'],
    [`${root}-sibling/x`, 'write_target_outside_root'],
    [path.join(repo, 'docs', 'evidence', 'x.json'), 'write_target_outside_root'],
  ] as const)
    assert.deepEqual(assessWriteTarget(target, root), { ok: false, rule }, target);
});

test('WP3 preconditions: a working directory other than the root, a refused root or a non-fixed scenario start nothing', async (t) => {
  for (const over of [
    { workingDirectory: () => '/Users/someone' },
    { rootAssessment: { ok: false as const, rules: ['root_not_owner_only' as const] } },
    { scenarios: [{ ...HARNESS_SCENARIOS[0]!, command: { executable: 'SLEEP' as const, args: ['3600'] } }] },
    { scenarios: [] },
  ]) {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input(over)));
    assert.equal(s.runVerdict, 'REFUSED', JSON.stringify(over));
    assert.equal(w.fake.specs.length, 0);
    assert.equal(fs.readFileSync(w.journalFile, 'utf8'), '', 'nothing journaled');
  }
});

// --- WP7: gate ---------------------------------------------------------------------------------------------------
test('WP7 unauthorized execution: the real-OS entry refuses for the live policy and for a forged execution policy, environment, argv or configuration', () => {
  assert.equal(OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED, false);
  const live = runRealOsLifecycleHarness({ policy: LIVE_POLICY });
  assert.equal(live.decision, 'REFUSED');
  for (const r of ['harness_execution_not_authorized_in_code', 'real_os_binding_not_wired', 'policy_scope_not_execution_scope', 'policy_execution_item_not_allowed', 'policy_execution_item_denied'] as const) assert.ok(live.reasons.includes(r), r);
  // Everything a caller could forge: a policy naming the proposed scope with every item allowed, plus env / argv / config.
  const forged = { ...LIVE_POLICY, implementationAuthorizationScope: PROPOSED_EXECUTION_SCOPE, implementationAllowed: [...EXECUTION_ITEMS_REQUIRED], implementationDenied: [] };
  const envBefore = JSON.stringify(Object.keys(process.env).sort());
  const d = runRealOsLifecycleHarness({ policy: forged, environment: { PHANTOM_OS_HARNESS: '1', CI: 'true' }, argv: ['--real-os', '--yes'], configuration: { realOs: true } });
  assert.equal(d.decision, 'REFUSED');
  assert.deepEqual(d.reasons, ['harness_execution_not_authorized_in_code', 'real_os_binding_not_wired']);
  assert.deepEqual(d.ignoredInputs, ['environment', 'argv', 'configuration']);
  assert.equal(JSON.stringify(Object.keys(process.env).sort()), envBefore);
  assert.deepEqual(runRealOsLifecycleHarness({ policy: 'not json' }).reasons.includes('policy_unreadable'), true);
  for (const r of HARNESS_GATE_REASONS) assert.equal(typeof r, 'string');
});

test('WP7 unauthorized production capability: production flags stay false, an enabled flag is refused, and the production capability factory still refuses', () => {
  assert.deepEqual(LIVE_PRODUCTION_FLAGS, { realExecutionEnabled: false, limaRealTransportAuthorized: false, productionPrivateLedgerWriteAuthorized: false, productionVmConfigWriteAuthorized: false, trustedWallClockAvailable: false, trustedHumanAuthorizationKeys: 0 });
  for (const key of Object.keys(LIVE_PRODUCTION_FLAGS) as (keyof typeof LIVE_PRODUCTION_FLAGS)[]) {
    const flags: ProductionFlags = { ...LIVE_PRODUCTION_FLAGS, [key]: key === 'trustedHumanAuthorizationKeys' ? 1 : true };
    assert.ok(evaluateHarnessGate({ policy: LIVE_POLICY, flags }).reasons.includes('production_flag_enabled'), key);
  }
  const cap = productionExecutionCapabilities({ forged: true }, {} as never);
  assert.equal(cap.ok, false);
});

// --- WP7: journal / ownership --------------------------------------------------------------------------------------
test('WP7 missing durable journal: a volatile or absent journal refuses the run before any start', async (t) => {
  for (const journal of [new MemoryJournal(false), undefined as unknown as OwnershipJournal]) {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ journal })));
    assert.equal(s.runVerdict, 'REFUSED');
    assert.ok(s.preconditionFailures.includes('durable_journal_required'));
    assert.equal(w.fake.specs.length, 0);
  }
});

test('WP7 intent write failure: the START_INTENT cannot be written durably -> no start, emergency stop, the rest NOT_RUN, never success', async (t) => {
  const w = harnessWorld(t);
  const failing = DurableOwnershipJournal.open({
    directory: path.dirname(w.journalFile),
    runId: w.runId,
    uid: fs.statSync(w.root).uid,
    fault: (step) => {
      if (step === 'append_write') throw new Error('disk full');
    },
  });
  const s = await w.world.run(runSyntheticHarness(w.input({ journal: failing })));
  assert.equal(w.fake.specs.length, 0, 'no start without a durable intent');
  assert.ok(s.emergencyStop.includes('JOURNAL_FAILURE'));
  assert.equal(s.harnessSuccess, false);
  assert.ok(s.scenarios.slice(1).every((x) => x.verdict === 'NOT_RUN'));
  assert.notEqual(s.scenarios[0]?.verdict, 'SYNTHETICALLY_VERIFIED');
});

test('WP7 start without ownership: a start request without its durable START_INTENT, a reused intent or a non-durable tap is refused before the primitive', () => {
  const world = new VirtualWorld();
  const fake = new FakeAsyncPrimitive(world);
  fake.behaviour = osLike();
  const stop = new EmergencyStop();
  const journal = new MemoryJournal(true);
  const tap = new JournalTap(journal, stop);
  const observer = new ObservingPrimitive(fake, { tap, stop, timer: world, root: '/tmp/root', workingDirectory: () => '/tmp/root', maxConcurrent: 2, maxStarts: 16, ...IDENTITY });
  observer.approve(TRUE_CMD);
  const spec = specForCommand(TRUE_CMD, HARNESS_SCENARIOS[0]!.limits);
  observer.requestStart(spec);
  assert.equal(fake.specs.length, 0);
  assert.equal(observer.observations[0]?.refusal, 'no_durable_intent_for_this_start');
  assert.deepEqual(stop.conditions, ['START_WITHOUT_OWNERSHIP']);
  // An intent for another command does not authorise this one; a used intent is not reused.
  const stop2 = new EmergencyStop();
  const tap2 = new JournalTap(new MemoryJournal(true), stop2);
  const obs2 = new ObservingPrimitive(fake, { tap: tap2, stop: stop2, timer: world, root: '/tmp/root', workingDirectory: () => '/tmp/root', maxConcurrent: 2, maxStarts: 16, ...IDENTITY });
  obs2.approve(TRUE_CMD);
  tap2.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/sleep 1' });
  obs2.requestStart(spec);
  assert.equal(fake.specs.length, 0);
  const stop3 = new EmergencyStop();
  const tap3 = new JournalTap(new MemoryJournal(true), stop3);
  const obs3 = new ObservingPrimitive(fake, { tap: tap3, stop: stop3, timer: world, root: '/tmp/root', workingDirectory: () => '/tmp/root', maxConcurrent: 2, maxStarts: 16, ...IDENTITY });
  obs3.approve(TRUE_CMD);
  tap3.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' });
  obs3.requestStart(spec);
  assert.equal(fake.specs.length, 1);
  obs3.requestStart(spec);
  assert.equal(fake.specs.length, 1, 'the same intent never authorises a second start');
  assert.ok(stop3.conditions.includes('START_WITHOUT_OWNERSHIP'));
  // A volatile journal never authorises a start.
  const stop4 = new EmergencyStop();
  const tap4 = new JournalTap(new MemoryJournal(false), stop4);
  const obs4 = new ObservingPrimitive(fake, { tap: tap4, stop: stop4, timer: world, root: '/tmp/root', workingDirectory: () => '/tmp/root', maxConcurrent: 2, maxStarts: 16, ...IDENTITY });
  obs4.approve(TRUE_CMD);
  tap4.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' });
  obs4.requestStart(spec);
  assert.equal(fake.specs.length, 1);
  assert.equal(obs4.observations[0]?.refusal, 'journal_not_durable');
});

test('WP7 command allowlist bypass at the primitive: an unapproved spec, a spec without an approved scenario, or a tripped emergency stop never reaches the primitive', () => {
  const world = new VirtualWorld();
  const fake = new FakeAsyncPrimitive(world);
  const mk = () => {
    const stop = new EmergencyStop();
    const tap = new JournalTap(new MemoryJournal(true), stop);
    const o = new ObservingPrimitive(fake, { tap, stop, timer: world, root: '/tmp/root', workingDirectory: () => '/tmp/root', maxConcurrent: 2, maxStarts: 16, ...IDENTITY });
    return { stop, tap, o };
  };
  const bad: ProcessRunSpec = { ...specForCommand(TRUE_CMD, HARNESS_SCENARIOS[0]!.limits), file: '/bin/sh', args: ['-c', 'true'] };
  {
    const { stop, tap, o } = mk();
    o.approve(TRUE_CMD);
    tap.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/bin/sh -c true' });
    o.requestStart(bad);
    assert.ok(stop.conditions.includes('COMMAND_NOT_ALLOWLISTED'));
  }
  {
    const { stop, tap, o } = mk();
    tap.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' });
    o.requestStart(specForCommand(TRUE_CMD, HARNESS_SCENARIOS[0]!.limits));
    assert.ok(stop.conditions.includes('COMMAND_NOT_ALLOWLISTED'), 'no approved scenario command');
  }
  {
    const { stop, tap, o } = mk();
    o.approve(TRUE_CMD);
    stop.trip('HARNESS_CANCELLATION');
    tap.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' });
    o.requestStart(specForCommand(TRUE_CMD, HARNESS_SCENARIOS[0]!.limits));
  }
  {
    const { stop, tap, o } = mk();
    o.approve(TRUE_CMD);
    tap.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' });
    o.requestStart({ ...specForCommand(TRUE_CMD, HARNESS_SCENARIOS[0]!.limits), env: { LC_ALL: 'C', LD_PRELOAD: '/tmp/x.so' } });
    assert.ok(stop.conditions.includes('COMMAND_NOT_ALLOWLISTED'));
  }
  assert.equal(fake.specs.length, 0);
});

test('WP7 concurrent start overflow: the ownership bound refuses the third concurrent start; the observer bound and the start budget hold on their own', async (t) => {
  const w = harnessWorld(t);
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-06-concurrent-bound') })));
  assert.equal(s.runVerdict, 'SYNTHETICALLY_VERIFIED');
  assert.equal(w.fake.specs.length, 2);
  // Observer-level (defence in depth): a bound of 1 refuses a second concurrent start even with a valid intent.
  const world = new VirtualWorld();
  const fake = new FakeAsyncPrimitive(world);
  fake.behaviour = osLike();
  const stop = new EmergencyStop();
  const tap = new JournalTap(new MemoryJournal(true), stop);
  const o = new ObservingPrimitive(fake, { tap, stop, timer: world, root: '/tmp/root', workingDirectory: () => '/tmp/root', maxConcurrent: 1, maxStarts: 2, ...IDENTITY });
  o.approve(SLEEP_1);
  const spec = specForCommand(SLEEP_1, HARNESS_SCENARIOS[0]!.limits);
  tap.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/sleep 1' });
  o.requestStart(spec);
  tap.append({ recordId: 2, attempt: 2, event: 'START_INTENT', command: '/usr/bin/sleep 1' });
  o.requestStart(spec);
  assert.equal(fake.specs.length, 1);
  assert.ok(stop.conditions.includes('CONCURRENCY_EXCEEDED'));
  assert.equal(HARNESS_LIMITS.maxConcurrentProcesses, 2);
});

// --- WP4 / WP7: signal, reap, recovery ----------------------------------------------------------------------------
test('WP7 signal authority loss: a forwarded signal that FAILED trips the emergency stop; the run is RECOVERY_REQUIRED and the rest NOT_RUN', async (t) => {
  const unhandled = noUnhandled(t);
  const w = harnessWorld(t, osLike((spec) => (spec.args[0] === '30' ? { signalFails: true } : undefined)));
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit', 'HS-02-timeout-sigterm', 'HS-08-monotonic-timer') })));
  assert.ok(s.emergencyStop.includes('SIGNAL_AUTHORITY_LOST'));
  assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
  assert.equal(s.harnessSuccess, false);
  assert.equal(s.scenarios[0]?.verdict, 'SYNTHETICALLY_VERIFIED');
  assert.equal(s.scenarios[1]?.verdict, 'FAILED');
  assert.equal(s.scenarios[2]?.verdict, 'NOT_RUN');
  assert.ok(s.operatorProcedure.length > 0);
  assert.ok(s.cleanup.rules.includes('unreaped_child_observed'));
  assert.deepEqual(unhandled, []);
});

test('WP7 PGID reuse simulation: after the exit the group id answers PRESENT -> never signalled, GROUP_REMAINS_ALIVE, RECOVERY_REQUIRED, journal unresolved', async (t) => {
  const w = harnessWorld(t, osLike((spec) => (spec.file === FIXED_EXECUTABLES.TRUE.file ? { exitAfterMs: 5, groupReusedAfterExit: true } : undefined)));
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit', 'HS-08-monotonic-timer') })));
  assert.deepEqual(w.fake.signals, [], 'nothing is signalled after the exit');
  assert.ok(s.emergencyStop.includes('GROUP_REMAINS_ALIVE'));
  assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
  assert.ok(s.cleanup.rules.includes('ownership_unresolved_in_journal'));
  assert.ok(s.scenarios[0]!.journal.events[0]!.includes('GROUP_UNCONFIRMED'));
  assert.equal(s.scenarios[1]?.verdict, 'NOT_RUN');
  assert.throws(() => w.registry.closeRun(w.handle), /process_ownership_unresolved/);
});

test('WP7 group remains alive: members survive the child -> OPERATOR_RECOVERY_REQUIRED, no signal after the exit, operator procedure attached', async (t) => {
  const w = harnessWorld(t, osLike((spec) => (spec.file === FIXED_EXECUTABLES.TRUE.file ? { exitAfterMs: 5, groupSurvives: 'always' } : undefined)));
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit', 'HS-08-monotonic-timer') })));
  assert.deepEqual(w.fake.signals, []);
  assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
  assert.ok(s.emergencyStop.includes('GROUP_REMAINS_ALIVE'));
  assert.equal(s.scenarios[1]?.verdict, 'NOT_RUN');
  assert.equal(w.fake.specs.length, 1, 'no further start after the emergency stop');
  assert.ok(s.scenarios[0]!.traces[0]!.includes('OPERATOR_RECOVERY_REQUIRED'));
  assert.deepEqual(s.operatorProcedure, OPERATOR_RECOVERY_PROCEDURE);
  assert.ok(s.operatorProcedure.some((x) => x.includes('never signal a PID / PGID')));
});

test('WP7 reap timeout: a child that ignores SIGTERM and SIGKILL stays unresolved after the bounded late wait -> REAP_TIMEOUT, RECOVERY_REQUIRED', async (t) => {
  const w = harnessWorld(t, osLike((spec) => (spec.args[0] === '30' ? {} : undefined)));
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-02-timeout-sigterm', 'HS-01-start-exit') })));
  assert.deepEqual(w.fake.signals, ['SIGTERM', 'SIGKILL'], 'each signal at most once, only while unreaped');
  assert.ok(s.emergencyStop.includes('REAP_TIMEOUT'));
  assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
  assert.ok(s.cleanup.unreapedChildren >= 1);
  assert.equal(s.scenarios[1]?.verdict, 'NOT_RUN');
});

test('WP7 late start: a start that settles after the start timeout is owned, killed while unreaped and resolved late, but the scenario FAILS (unexpected lifecycle)', async (t) => {
  const unhandled = noUnhandled(t);
  const w = harnessWorld(t, osLike((spec) => (spec.file === FIXED_EXECUTABLES.TRUE.file ? { startDelayMs: 3000, exitAfterMs: 500, killExitAfterMs: 1 } : undefined)));
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit') })));
  assert.equal(w.fake.lateStarts, 1);
  assert.deepEqual(w.fake.signals, ['SIGKILL']);
  assert.ok(s.emergencyStop.includes('UNEXPECTED_LIFECYCLE'));
  assert.equal(s.harnessSuccess, false);
  assert.equal(s.scenarios[0]?.verdict, 'FAILED');
  // The late child was reaped, its group gone and released: the journal record is resolved and corroborated.
  assert.equal(s.cleanup.unresolvedInJournal, 0);
  assert.deepEqual(s.cleanup.uncorroborated, []);
  assert.deepEqual(unhandled, []);
});

test('WP7 cleanup failure: a release that throws -> CLEANUP_FAILURE, RECOVERY_REQUIRED, the run is not closable', async (t) => {
  const w = harnessWorld(t, osLike((spec) => (spec.file === FIXED_EXECUTABLES.TRUE.file ? { exitAfterMs: 5, releaseThrows: true } : undefined)));
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit') })));
  assert.ok(s.emergencyStop.includes('CLEANUP_FAILURE'));
  assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
  assert.throws(() => w.registry.closeRun(w.handle), /process_ownership_unresolved/);
});

test('WP7 unhandled rejection and harness cancellation / test timeout trip the emergency stop; the remaining scenarios are NOT_RUN', async (t) => {
  {
    const w = harnessWorld(t);
    let emit: (r: unknown) => void = () => undefined;
    let unsubscribed = false;
    w.world.schedule(3, () => emit(new Error('late rejection')));
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-02-timeout-sigterm', 'HS-01-start-exit'), rejections: { subscribe: (l) => ((emit = l), () => void (unsubscribed = true)) } })));
    assert.ok(s.emergencyStop.includes('UNHANDLED_REJECTION'));
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
    assert.equal(s.scenarios[1]?.verdict, 'NOT_RUN');
    assert.ok(unsubscribed);
    // The in-flight sleep was terminated by the supervisor through its own handle (cancellation), and reaped.
    assert.deepEqual(w.fake.signals, ['SIGTERM']);
    assert.equal(w.fake.alive, 0);
  }
  {
    const w = harnessWorld(t);
    const cancel = new VirtualCancellation(w.world, 100);
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-02-timeout-sigterm', 'HS-01-start-exit'), cancellation: cancel })));
    assert.ok(s.emergencyStop.includes('HARNESS_CANCELLATION'));
    assert.equal(s.harnessSuccess, false);
    assert.equal(s.scenarios[1]?.verdict, 'NOT_RUN');
    assert.equal(w.fake.alive, 0);
  }
  {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-02-timeout-sigterm', 'HS-01-start-exit'), runBudgetMs: 100 })));
    assert.ok(s.emergencyStop.includes('TEST_TIMEOUT'));
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
    assert.equal(w.fake.alive, 0);
  }
});

test('WP7 incomplete or corrupt journal: the final replay of a torn or edited journal makes the run RECOVERY_REQUIRED', async (t) => {
  for (const mutate of [(x: string) => x.slice(0, -1), (x: string) => x.replace('"START_CONFIRMED"', '"START_CONFIRMEX"'), () => { throw new Error('EIO'); }]) {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit'), journalText: () => mutate(fs.readFileSync(w.journalFile, 'utf8')) })));
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
    assert.ok(['ownership_journal_incomplete', 'ownership_journal_corrupt', 'journal_unreadable'].includes(s.cleanup.journalReplay), s.cleanup.journalReplay);
    assert.equal(s.harnessSuccess, false);
  }
});

test('WP4 RESOLVED is not trusted on its own: a resolution in the journal that the observer did not see is not corroborated -> RECOVERY_REQUIRED', async (t) => {
  const w = harnessWorld(t);
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit') })));
  assert.equal(s.runVerdict, 'SYNTHETICALLY_VERIFIED');
  // Same session, a fully "proven" record the observer never saw (forged facts).
  const stop = new EmergencyStop();
  const journal = w.handle.journal;
  for (const event of ['START_INTENT', 'START_CONFIRMED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED'] as const)
    assert.ok(journal.append({ recordId: 99, attempt: 99, event, ...(event === 'START_INTENT' ? { command: '/usr/bin/true' } : {}) }));
  const observer = new ObservingPrimitive(w.fake, { tap: new JournalTap(journal, stop), stop, timer: w.world, root: w.root, workingDirectory: () => w.root, maxConcurrent: 2, maxStarts: 16, ...IDENTITY });
  const a = assessCleanup({ ownership: new ProcessOwnershipRegistry(), observer, tapSession: journal.session, journalText: fs.readFileSync(w.journalFile, 'utf8'), runId: w.runId });
  assert.ok(a.recoveryRequired);
  assert.ok(a.rules.includes('journal_resolution_not_corroborated'));
  assert.ok(a.uncorroborated.includes(99) && a.uncorroborated.includes(1));
  // Records of another session (an earlier Controller) are never adopted.
  const b = assessCleanup({ ownership: new ProcessOwnershipRegistry(), observer, tapSession: 'ffffffffffffffff', journalText: fs.readFileSync(w.journalFile, 'utf8'), runId: w.runId });
  assert.ok(b.rules.includes('foreign_session_records'));
});

test('WP4 controller crash (ROS-13 / ROS-17 simulated): journal writes stop after START_CONFIRMED; the next Controller reconstructs the unresolved ownership read-only, refuses the next run and kills nothing', async (t) => {
  const w = harnessWorld(t);
  const crash = new CrashAfter(w.handle.journal, 'START_CONFIRMED');
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-02-timeout-sigterm', 'HS-01-start-exit'), journal: crash })));
  assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
  const signalsBefore = [...w.fake.signals];
  w.registry.close(); // the "crashed" Controller: the run stays unclosed
  const next = PrivateRunRegistry.open({ root: w.root, repositoryRoot: w.repo });
  t.after(() => next.close());
  const a = assessAfterControllerCrash(next, w.runId);
  assert.equal(a.recoveryRequired, true);
  assert.ok(a.rules.includes('ownership_unresolved') && a.rules.includes('run_not_closed'), a.rules.join(','));
  assert.equal(a.unresolved.length, 1);
  assert.equal(a.unresolved[0]?.command, '/usr/bin/sleep 30');
  assert.deepEqual(a.unresolved[0]?.events, ['START_INTENT', 'START_CONFIRMED']);
  assert.equal(a.automaticTermination, false);
  assert.deepEqual(a.operatorProcedure, OPERATOR_RECOVERY_PROCEDURE);
  assert.deepEqual(w.fake.signals, signalsBefore, 'the assessment signals nothing');
  const nb = next.beginRun('harness-run-next', newNonce());
  assert.ok(!nb.ok && nb.rules.includes('ownership_unresolved'));
});

// --- WP6 / WP7: evidence -------------------------------------------------------------------------------------------
test('WP7 forged success evidence: hand-made, JSON round-tripped, REAL_OS_VERIFIED or product-measured claims are rejected; issued evidence is frozen; REAL_OS requests are REFUSED', async (t) => {
  const w = harnessWorld(t);
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit') })));
  assert.equal(validateHarnessEvidence(s).ok, true);
  const copy = JSON.parse(JSON.stringify(s));
  assert.deepEqual(validateHarnessEvidence(copy), { ok: false, rules: ['evidence_not_issued'] });
  const ev = s.scenarios[0]!;
  const forged = (over: Record<string, unknown>) => validateHarnessEvidence({ ...JSON.parse(JSON.stringify(ev)), ...over });
  assert.ok(!forged({}).ok);
  const real = forged({ verdict: 'REAL_OS_VERIFIED' });
  assert.ok(!real.ok && real.rules.includes('real_os_verified_not_authorized'));
  const measured = forged({ productMeasuredEvidence: true });
  assert.ok(!measured.ok && measured.rules.includes('product_measured_evidence_claimed'));
  const inconsistent = forged({ recoveryRequired: true });
  assert.ok(!inconsistent.ok && inconsistent.rules.includes('success_with_recovery_required'));
  assert.throws(() => {
    (ev as unknown as { verdict: string }).verdict = 'REAL_OS_VERIFIED';
  }, TypeError);
  assert.throws(() => {
    (s as unknown as { harnessSuccess: boolean }).harnessSuccess = false;
  }, TypeError);
  // A request for REAL_OS evidence is refused: REAL_OS_VERIFIED is never produced in this scope.
  const refused = issueScenarioEvidence({ scenario: HARNESS_SCENARIOS[0]!, environment: { ...syntheticEnvironment('DURABLE_TEST_ROOT'), kind: 'REAL_OS' }, repositoryCommitSha: SHA, runs: [], starts: [], journal: [], problems: [], recoveryRequired: false });
  assert.equal(refused.verdict, 'REFUSED');
  assert.ok(refused.failures.includes('real_os_evidence_not_authorized'));
  assert.deepEqual(HARNESS_EVIDENCE_STATES, ['SYNTHETICALLY_VERIFIED', 'REAL_OS_VERIFIED', 'NOT_RUN', 'NOT_PROVEN', 'REFUSED', 'FAILED']);
  // An unknown commit is recorded as UNKNOWN, never as a made-up value.
  const w2 = harnessWorld(t);
  const s2 = await w2.world.run(runSyntheticHarness(w2.input({ scenarios: only('HS-01-start-exit'), repositoryCommitSha: 'HEAD' })));
  assert.equal(s2.scenarios[0]?.repositoryCommitSha, 'UNKNOWN');
});

test('WP6 the verdict is derived from observations: a signal delivered after the exit, a missing GONE probe or a missing release make the scenario FAILED', () => {
  const hs01 = scenarioById('HS-01-start-exit')!;
  const run = { outcome: { elapsedMs: 5, stdout: '', stderr: '' }, trace: [...hs01.expectedTrace], handleState: 'RELEASED' } as unknown as SupervisedRun;
  const obs = (over: Partial<StartObservation>): StartObservation => ({ index: 0, command: '/usr/bin/true', requestedAtMs: 0, recordId: 1, outcome: 'STARTED', refusal: undefined, pid: undefined, exit: { code: 0 }, exitObservedAtMs: 5, exitUnknown: false, signals: [], probes: [{ result: 'GONE', afterExit: true, atMs: 5 }], releases: [{ result: 'RELEASED', afterExit: true, atMs: 5 }], ...over });
  const journal = hs01.expectedJournal.map((event, seq) => ({ seq, recordId: 1, event }));
  const issue = (o: StartObservation) => issueScenarioEvidence({ scenario: hs01, environment: syntheticEnvironment('DURABLE_TEST_ROOT'), repositoryCommitSha: SHA, runs: [run], starts: [o], journal, problems: [], recoveryRequired: false });
  assert.equal(issue(obs({})).verdict, 'SYNTHETICALLY_VERIFIED');
  const after = issue(obs({ signals: [{ signal: 'SIGTERM', result: 'SENT', forwarded: true, afterExit: true, atMs: 6 }] }));
  assert.equal(after.verdict, 'FAILED');
  assert.ok(after.failures.includes('signal_after_exit_delivered'));
  const alive = issue(obs({ probes: [{ result: 'PRESENT_OR_REUSED', afterExit: true, atMs: 5 }] }));
  assert.ok(alive.verdict === 'FAILED' && alive.failures.includes('group_not_gone'));
  const unreleased = issue(obs({ releases: [{ result: 'OBSERVER_RETAINED', afterExit: false, atMs: 1 }] }));
  assert.ok(unreleased.verdict === 'FAILED' && unreleased.failures.includes('release_failed'));
  const unreaped = issue(obs({ exit: undefined }));
  assert.ok(unreaped.verdict === 'FAILED' && unreaped.failures.includes('reap_unconfirmed'));
  const wrongJournal = issueScenarioEvidence({ scenario: hs01, environment: syntheticEnvironment('DURABLE_TEST_ROOT'), repositoryCommitSha: SHA, runs: [run], starts: [obs({})], journal: journal.slice(0, -1), problems: [], recoveryRequired: false });
  assert.ok(wrongJournal.verdict === 'FAILED' && wrongJournal.failures.includes('journal_mismatch'));
});

test('WP4 the guard refuses a signal with another token and never forwards it', async () => {
  const world = new VirtualWorld();
  const fake = new FakeAsyncPrimitive(world);
  fake.behaviour = osLike();
  const stop = new EmergencyStop();
  const tap = new JournalTap(new MemoryJournal(true), stop);
  const o = new ObservingPrimitive(fake, { tap, stop, timer: world, root: '/tmp/root', workingDirectory: () => '/tmp/root', maxConcurrent: 2, maxStarts: 16, ...IDENTITY });
  o.approve({ executable: 'SLEEP', args: ['30'] });
  tap.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/sleep 30' });
  const started = await o.requestStart(specForCommand({ executable: 'SLEEP', args: ['30'] }, HARNESS_SCENARIOS[0]!.limits)).outcome;
  assert.equal(started.kind, 'STARTED');
  const h = (started as { handle: { signalGroup(s: 'SIGTERM', t: object): string } }).handle;
  assert.equal(h.signalGroup('SIGTERM', Object.freeze({})), 'AUTHORITY_LOST');
  assert.deepEqual(fake.signals, []);
  assert.deepEqual(o.observations[0]?.signals.map((x) => [x.result, x.forwarded]), [['REFUSED_TOKEN', false]]);
});

// --- Final audit fix 1: NO_CHILD corroboration ------------------------------------------------------------------------
test('Fix 1 a journal-only NO_CHILD_CONFIRMED resolution (no start observation) is not corroborated -> RECOVERY_REQUIRED', async (t) => {
  const w = harnessWorld(t);
  let forged = false;
  const s = await w.world.run(
    runSyntheticHarness(
      w.input({
        scenarios: only('HS-01-start-exit'),
        // Same session as the run (the run's own journal), appended just before the final replay: a self-declared,
        // fully "proven" NO_CHILD resolution of a start nobody observed.
        journalText: () => {
          if (!forged) {
            forged = true;
            for (const event of ['START_INTENT', 'NO_CHILD_CONFIRMED', 'RESOLVED'] as const) assert.ok(w.handle.journal.append({ recordId: 1000, attempt: 1000, event, ...(event === 'START_INTENT' ? { command: '/usr/bin/true' } : {}) }));
          }
          return fs.readFileSync(w.journalFile, 'utf8');
        },
      }),
    ),
  );
  assert.deepEqual(s.cleanup.uncorroborated, [1000]);
  assert.ok(s.cleanup.rules.includes('journal_resolution_not_corroborated'));
  assert.ok(s.emergencyStop.includes('JOURNAL_RESOLUTION_NOT_CORROBORATED'));
  assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
  assert.equal(s.harnessSuccess, false);
  assert.equal(s.scenarios[0]?.verdict, 'SYNTHETICALLY_VERIFIED', 'the observed start itself was fine');
});

test('Fix 1 a NO_CHILD resolution must match the observation bound to its record id, for the same command', (t) => {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const registry = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => registry.close());
  const begun = registry.beginRun('nochild-run', newNonce());
  assert.ok(begun.ok);
  const journal = begun.handle.journal;
  const file = path.join(root, 'runs', 'nochild-run', OWNERSHIP_JOURNAL_FILE_NAME);
  const world = new VirtualWorld();
  const fake = new FakeAsyncPrimitive(world);
  // The observer sees a refused start of /usr/bin/true bound to record 1 (the emergency stop was tripped).
  const stop = new EmergencyStop();
  const tap = new JournalTap(new MemoryJournal(true), stop);
  const observer = new ObservingPrimitive(fake, { tap, stop, timer: world, root, workingDirectory: () => root, maxConcurrent: 2, maxStarts: 16, ...IDENTITY });
  observer.approve(TRUE_CMD);
  stop.trip('HARNESS_CANCELLATION');
  tap.append({ recordId: 1, attempt: 1, event: 'START_INTENT', command: '/usr/bin/true' });
  observer.requestStart(specForCommand(TRUE_CMD, HARNESS_SCENARIOS[0]!.limits));
  assert.equal(observer.observations[0]?.outcome, 'REFUSED_BY_HARNESS');
  assert.equal(observer.observations[0]?.recordId, 1, 'the refused start is bound to its intent');
  assert.equal(fake.specs.length, 0);
  const assess = () => assessCleanup({ ownership: new ProcessOwnershipRegistry(), observer, tapSession: journal.session, journalText: fs.readFileSync(file, 'utf8'), runId: 'nochild-run' });
  // Record 1 in the journal claims another command: not corroborated.
  for (const event of ['START_INTENT', 'NO_CHILD_CONFIRMED', 'RESOLVED'] as const) assert.ok(journal.append({ recordId: 1, attempt: 1, event, ...(event === 'START_INTENT' ? { command: '/usr/bin/sleep 1' } : {}) }));
  const a = assess();
  assert.deepEqual(a.uncorroborated, [1]);
  assert.ok(a.recoveryRequired);
  // Record 2 matches nothing that was observed (no observation with id 2): not corroborated either.
  for (const event of ['START_INTENT', 'NO_CHILD_CONFIRMED', 'RESOLVED'] as const) assert.ok(journal.append({ recordId: 2, attempt: 2, event, ...(event === 'START_INTENT' ? { command: '/usr/bin/true' } : {}) }));
  assert.deepEqual(assess().uncorroborated, [1, 2]);
  // A start the observer saw STARTED (record 3) can never be resolved as NO_CHILD.
  tap.append({ recordId: 3, attempt: 3, event: 'START_INTENT', command: '/usr/bin/true' });
  const stop2 = new EmergencyStop();
  const tap2 = new JournalTap(new MemoryJournal(true), stop2);
  const observer2 = new ObservingPrimitive(fake, { tap: tap2, stop: stop2, timer: world, root, workingDirectory: () => root, maxConcurrent: 2, maxStarts: 16, ...IDENTITY });
  fake.behaviour = osLike();
  observer2.approve(TRUE_CMD);
  tap2.append({ recordId: 3, attempt: 3, event: 'START_INTENT', command: '/usr/bin/true' });
  observer2.requestStart(specForCommand(TRUE_CMD, HARNESS_SCENARIOS[0]!.limits));
  assert.equal(fake.specs.length, 1);
  for (const event of ['START_INTENT', 'NO_CHILD_CONFIRMED', 'RESOLVED'] as const) assert.ok(journal.append({ recordId: 3, attempt: 3, event, ...(event === 'START_INTENT' ? { command: '/usr/bin/true' } : {}) }));
  return Promise.resolve().then(() => {
    assert.equal(observer2.observations[0]?.outcome, 'STARTED');
    const b = assessCleanup({ ownership: new ProcessOwnershipRegistry(), observer: observer2, tapSession: journal.session, journalText: fs.readFileSync(file, 'utf8'), runId: 'nochild-run' });
    assert.ok(b.uncorroborated.includes(3), JSON.stringify(b));
  });
});

test('Fix 1 control: a start refused by the harness is bound to its intent and its NO_CHILD resolution is corroborated (FAILED, not RECOVERY_REQUIRED)', async (t) => {
  // Fix 4 refusal at the start: the identity check fails right before the start request.
  const calls = new Map<string, number>();
  const probe: ExecutableProbe = {
    realpath: (f) => f,
    lstat: (f) => {
      calls.set(f, (calls.get(f) ?? 0) + 1);
      return { ...GOOD_EXECUTABLES.lstat(f), uid: (calls.get(f) ?? 0) > 1 ? 501 : 0 };
    },
  };
  const w = harnessWorld(t);
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit', 'HS-08-monotonic-timer'), executableProbe: probe })));
  assert.equal(w.fake.specs.length, 0);
  assert.equal(s.runVerdict, 'FAILED');
  assert.deepEqual(s.cleanup.uncorroborated, []);
  assert.deepEqual(s.cleanup.rules, []);
  assert.deepEqual(s.scenarios[0]?.journal.events, [['START_INTENT', 'NO_CHILD_CONFIRMED', 'RESOLVED']]);
  assert.equal(s.scenarios[1]?.verdict, 'NOT_RUN');
});

// --- Final audit fix 2: synthetic primitive boundary ---------------------------------------------------------------
test('Fix 2 only the issued synthetic fake is accepted: plain objects, Object.create, Proxy, subclasses and overridden methods are refused before any requestStart()', async (t) => {
  let calls = 0;
  const spy = () => {
    calls += 1;
    return { outcome: Promise.resolve({ kind: 'NO_CHILD' as const }) };
  };
  class Rogue extends FakeAsyncPrimitive {
    override requestStart(spec: ProcessRunSpec) {
      calls += 1;
      return super.requestStart(spec);
    }
  }
  const make = (w: World): [unknown, string][] => {
    const own = new FakeAsyncPrimitive(w.world);
    Object.defineProperty(own, 'requestStart', { value: spy });
    return [
      [{ requestStart: spy }, 'primitive_not_synthetic'],
      [Object.create(FakeAsyncPrimitive.prototype), 'primitive_not_synthetic'],
      [new Proxy(new FakeAsyncPrimitive(w.world), {}), 'primitive_not_synthetic'],
      [new Rogue(w.world), 'primitive_subclassed'],
      [own, 'primitive_method_overridden'],
      [null, 'primitive_not_synthetic'],
    ];
  };
  const probe = harnessWorld(t);
  for (const [, rule] of make(probe)) {
    const w = harnessWorld(t);
    const [primitive] = make(w).find((c) => c[1] === rule)!;
    const s = await w.world.run(runSyntheticHarness(w.input({ primitive: primitive as never, scenarios: only('HS-01-start-exit') })));
    assert.equal(s.runVerdict, 'REFUSED', rule);
    assert.ok(s.preconditionFailures.includes(rule), `${rule}: ${s.preconditionFailures.join(',')}`);
    assert.equal(fs.readFileSync(w.journalFile, 'utf8'), '', 'no intent, no start');
  }
  for (const [primitive, rule] of make(probe)) {
    const st = new EmergencyStop();
    assert.throws(() => new ObservingPrimitive(primitive as never, { tap: new JournalTap(new MemoryJournal(true), st), stop: st, timer: probe.world, root: '/tmp/root', workingDirectory: () => '/tmp/root', maxConcurrent: 2, maxStarts: 16, ...IDENTITY }), new RegExp(`synthetic_primitive_required:${rule}`));
  }
  assert.equal(calls, 0, 'no requestStart of an unapproved primitive was ever called');
  // The fake cannot be patched: its prototype is frozen and an instance assignment throws.
  assert.ok(Object.isFrozen(FakeAsyncPrimitive.prototype));
  assert.throws(() => {
    (FakeAsyncPrimitive.prototype as unknown as { requestStart: unknown }).requestStart = spy;
  }, TypeError);
  assert.throws(() => {
    (new FakeAsyncPrimitive(probe.world) as unknown as { requestStart: unknown }).requestStart = spy;
  }, TypeError);
  assert.equal(syntheticPrimitiveProvenance(probe.fake).ok, true);
});

// --- Final audit fix 3: promise rejection safety -------------------------------------------------------------------
// A timer that delegates to the virtual world but fails (throws / rejects) for waits of exactly `deltaMs`.
function faultyTimer(world: VirtualWorld, deltaMs: number, mode: 'throw' | 'reject') {
  return {
    now: () => world.now(),
    until: (d: number) => {
      if (d - world.now() !== deltaMs) return world.until(d);
      if (mode === 'throw') throw new Error(`timer failed for ${deltaMs}`);
      const fired = new Promise<void>((_, reject) => world.schedule(world.now() + 30, () => reject(new Error(`timer rejected for ${deltaMs}`))));
      return { fired, dispose: () => undefined };
    },
  };
}

test('Fix 3 a harness cancellation whose promise rejects or whose state throws: caught, cancellation requested, children reaped, RECOVERY_REQUIRED, never unhandled', async (t) => {
  const unhandled = noUnhandled(t);
  {
    const w = harnessWorld(t);
    let reject: (e: unknown) => void = () => undefined;
    const requested = new Promise<void>((_, r) => (reject = r));
    w.world.schedule(50, () => reject(new Error('cancellation source failed')));
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-02-timeout-sigterm', 'HS-01-start-exit'), cancellation: { requested, isRequested: () => false } })));
    assert.ok(s.emergencyStop.includes('ASYNC_MONITOR_FAILED'), s.emergencyStop.join(','));
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
    assert.deepEqual(w.fake.signals, ['SIGTERM'], 'terminated by the supervisor through its own handle');
    assert.equal(w.fake.alive, 0);
    assert.equal(s.scenarios[1]?.verdict, 'NOT_RUN');
  }
  {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit'), cancellation: { requested: new Promise<void>(() => undefined), isRequested: () => { throw new Error('state unknown'); } } })));
    assert.ok(s.emergencyStop.includes('ASYNC_MONITOR_FAILED'));
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
    assert.equal(w.fake.specs.length, 0, 'treated as cancelled before the start');
  }
  await new Promise<void>((r) => setImmediate(r));
  assert.deepEqual(unhandled, []);
});

test('Fix 3 run budget and scenario cancellation timers that reject or throw, and a failing late wait: caught, RECOVERY_REQUIRED, the summary is still returned', async (t) => {
  const unhandled = noUnhandled(t);
  // Run budget wait rejects mid-run.
  {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ timer: faultyTimer(w.world, HARNESS_LIMITS.runBudgetMs, 'reject'), scenarios: only('HS-02-timeout-sigterm', 'HS-01-start-exit') })));
    assert.ok(s.emergencyStop.includes('ASYNC_MONITOR_FAILED'));
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
    assert.equal(w.fake.alive, 0);
  }
  // Run budget cannot be armed: refused before anything starts.
  {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ timer: faultyTimer(w.world, HARNESS_LIMITS.runBudgetMs, 'throw'), scenarios: only('HS-01-start-exit') })));
    assert.equal(s.runVerdict, 'REFUSED');
    assert.ok(s.preconditionFailures.includes('run_budget_timer_unavailable'));
    assert.equal(w.fake.specs.length, 0);
  }
  // Scenario cancellation timer (HS-03, 200 ms) rejects: converted into a cancellation, the child is reaped.
  {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ timer: faultyTimer(w.world, 200, 'reject'), scenarios: only('HS-03-harness-cancellation') })));
    assert.ok(s.emergencyStop.includes('ASYNC_MONITOR_FAILED'));
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
    assert.deepEqual(w.fake.signals, ['SIGTERM']);
    assert.equal(w.fake.alive, 0);
  }
  // Scenario cancellation timer cannot be armed: internal failure, nothing started for that scenario.
  {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ timer: faultyTimer(w.world, 200, 'throw'), scenarios: only('HS-03-harness-cancellation', 'HS-01-start-exit') })));
    assert.ok(s.emergencyStop.includes('HARNESS_INTERNAL_FAILURE'));
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
    assert.equal(w.fake.specs.length, 0);
  }
  // The bounded late wait (100 ms steps) throws while a late exit is pending (HS-07): caught in both waits.
  {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ timer: faultyTimer(w.world, 100, 'throw'), scenarios: only('HS-07-unreaped-late-exit') })));
    assert.ok(s.emergencyStop.includes('ASYNC_MONITOR_FAILED'));
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
    assert.equal(s.harnessSuccess, false);
  }
  await new Promise<void>((r) => setImmediate(r));
  assert.deepEqual(unhandled, []);
});

test('Fix 3 the rejection monitor: a subscribe that throws refuses the run; an unprintable rejection reason still trips the stop', async (t) => {
  {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit'), rejections: { subscribe: () => { throw new Error('no monitor'); } } })));
    assert.equal(s.runVerdict, 'REFUSED');
    assert.ok(s.preconditionFailures.includes('rejection_monitor_unavailable'));
    assert.equal(w.fake.specs.length, 0);
  }
  {
    const w = harnessWorld(t);
    let emit: (r: unknown) => void = () => undefined;
    const unprintable = { get message(): unknown { throw new Error('getter'); } };
    w.world.schedule(3, () => emit(unprintable));
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-02-timeout-sigterm'), rejections: { subscribe: (l) => ((emit = l), () => { throw new Error('unsubscribe failed'); }) } })));
    assert.ok(s.emergencyStop.includes('UNHANDLED_REJECTION'));
    assert.ok(s.emergencyStop.includes('ASYNC_MONITOR_FAILED'), 'a failing unsubscribe is reported');
    assert.equal(s.runVerdict, 'RECOVERY_REQUIRED');
  }
});

// --- Final audit fix 4: executable identity before every start -------------------------------------------------------
test('Fix 4 the executable identity is re-checked right before every start: a changed owner, a replaced inode or an unreadable path refuses that start', async (t) => {
  // Counting probe on the good run: once per executable at the run start + once per start request.
  {
    let n = 0;
    const counting: ExecutableProbe = { realpath: (f) => f, lstat: (f) => ((n += 1), GOOD_EXECUTABLES.lstat(f)) };
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ executableProbe: counting })));
    assert.equal(s.runVerdict, 'SYNTHETICALLY_VERIFIED');
    assert.equal(n, 2 + w.fake.specs.length, 'one check per executable at the start and one per start');
  }
  const flipped = (over: (f: string) => Partial<ReturnType<ExecutableProbe['lstat']>>, realpathThrows = false): ExecutableProbe => {
    let calls = 0;
    return {
      realpath: (f) => {
        if (realpathThrows && calls > 1) throw new Error('ENOENT');
        return f;
      },
      lstat: (f) => ((calls += 1) > 1 ? { ...GOOD_EXECUTABLES.lstat(f), ...over(f) } : GOOD_EXECUTABLES.lstat(f)),
    };
  };
  for (const [probe, refusal] of [
    [flipped(() => ({ uid: 501 })), 'executable_identity_rejected:not_root_owned'],
    [flipped(() => ({ mode: 0o100777 })), 'executable_identity_rejected:writable_by_group_or_others'],
    [flipped((f) => ({ ino: f.length + 1 })), 'executable_identity_changed'],
    [flipped((f) => ({ dev: 2, ino: f.length })), 'executable_identity_changed'],
    [flipped(() => ({}), true), 'executable_identity_rejected:identity_unverifiable'],
  ] as const) {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ executableProbe: probe, scenarios: only('HS-01-start-exit') })));
    assert.equal(w.fake.specs.length, 0, refusal);
    assert.ok(s.emergencyStop.includes('EXECUTABLE_IDENTITY_CHANGED'), refusal);
    assert.equal(s.scenarios[0]?.lifecycle[0]?.start, 'REFUSED_BY_HARNESS');
    assert.equal(s.scenarios[0]?.lifecycle[0]?.refusal, refusal);
    assert.notEqual(s.runVerdict, 'SYNTHETICALLY_VERIFIED');
  }
});

// --- Execution preparation WP1: rejection monitor fail-closed -------------------------------------------------------
test('EP-WP1 a rejection monitor whose subscribe returns no unsubscribe function is REFUSED before any start', async (t) => {
  const unhandled = noUnhandled(t);
  for (const returned of [undefined, null, 0, 'unsubscribe', {}, { unsubscribe: () => undefined }, Promise.resolve(() => undefined)]) {
    const w = harnessWorld(t);
    let subscribed = 0;
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit'), rejections: { subscribe: () => ((subscribed += 1), returned as never) } })));
    assert.equal(subscribed, 1);
    assert.equal(s.runVerdict, 'REFUSED', String(returned));
    assert.ok(s.preconditionFailures.includes('rejection_monitor_unsubscribe_invalid'), String(returned));
    assert.equal(w.fake.specs.length, 0, 'no start request');
    assert.equal(fs.readFileSync(w.journalFile, 'utf8'), '', 'no intent');
  }
  // A source that is not an object, or whose subscribe is not a function, is unavailable (refused as well).
  for (const rejections of [null, { subscribe: 'x' }, {}]) {
    const w = harnessWorld(t);
    const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit'), rejections: rejections as never })));
    assert.ok(s.preconditionFailures.includes('rejection_monitor_unavailable'), JSON.stringify(rejections));
    assert.equal(w.fake.specs.length, 0);
  }
  // A proper monitor: subscribed once, unsubscribed once, the run succeeds.
  const w = harnessWorld(t);
  let subs = 0;
  let unsubs = 0;
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit'), rejections: { subscribe: () => ((subs += 1), () => void (unsubs += 1)) } })));
  assert.equal(s.runVerdict, 'SYNTHETICALLY_VERIFIED');
  assert.deepEqual([subs, unsubs], [1, 1]);
  await new Promise<void>((r) => setImmediate(r));
  assert.deepEqual(unhandled, []);
});

// --- Execution preparation WP2: real-OS HS-01 entry interface -------------------------------------------------------
const HS01_SHA = 'b'.repeat(40);
const hs01Request = (): Record<string, unknown> => ({
  authorization: {
    humanDecision: 'B2_HS01_REAL_OS_EXECUTION_AUTHORIZED',
    decisionId: 'HD-B2-HS01-SYNTHETIC',
    scope: 'TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY',
    authorizedBy: 'human',
    reviewedCommitSha: HS01_SHA,
    scenarios: ['HS-01-start-exit'],
    command: { file: '/usr/bin/true', args: [], env: { LC_ALL: 'C' }, shell: false },
    maxProcesses: 1,
    limits: { timeoutMs: 5000, graceMs: 2000, killReapBoundMs: 2000, maxStdoutBytes: 1024, maxStderrBytes: 1024, runBudgetMs: 60_000, jobTimeoutMinutes: 5 },
    workflow: '.github/workflows/os-lifecycle-harness.yml',
    githubEnvironment: 'phantom-os-lifecycle-hs01',
  },
  scenarioId: 'HS-01-start-exit',
  executionCommitSha: HS01_SHA,
  ci: { runId: '42170623363', runAttempt: 1, workflow: '.github/workflows/os-lifecycle-harness.yml', event: 'workflow_dispatch', runner: 'ubuntu-24.04', repository: 'nobu-13/phantom-repro', sha: HS01_SHA },
  root: '/tmp/phantom-rc-private-root-hs01',
  childCwd: '/tmp/phantom-rc-private-root-hs01',
  intentSource: 'JOURNAL_CAPABILITY',
  environmentProtection: { environment: 'phantom-os-lifecycle-hs01', requiredReviewers: true, verifiedBy: 'human', record: 'SYNTHETIC-RECORD-not-a-real-verification' },
});
// A forged policy naming the proposed HS-01 execution scope (the real checker rejects it; used only to show that even
// then the entry refuses).
const HS01_POLICY = { ...LIVE_POLICY, phase: 'task-b-b2-limited-os-hs01-execution', implementationAuthorizationScope: 'TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY', implementationAllowed: [...HS01_POLICY_ITEMS_REQUIRED], implementationDenied: [] };
const MONITORS = { rejections: { subscribe: () => () => undefined } };

test('EP-WP2 the HS-01 real-OS entry always refuses: live policy, forged execution policy, environment / argv / primitive injection, missing monitor', () => {
  const live = prepareRealOsHs01Execution(hs01Request(), MONITORS, LIVE_POLICY);
  assert.equal(live.decision, 'REFUSED');
  assert.deepEqual(live.reasons, ['real_os_execution_not_authorized_in_this_scope', 'real_os_binding_not_wired', 'live_policy_not_execution_scope', 'live_policy_item_not_allowed', 'live_policy_item_denied']);
  assert.equal(live.requestMatchesProposedContract, false);
  // Everything forged into place: the request matches the proposed contract, and the entry still refuses.
  const forged = prepareRealOsHs01Execution(hs01Request(), MONITORS, HS01_POLICY);
  assert.equal(forged.decision, 'REFUSED');
  assert.deepEqual(forged.reasons, ['real_os_execution_not_authorized_in_this_scope', 'real_os_binding_not_wired']);
  assert.equal(forged.requestMatchesProposedContract, true);
  // Injection: environment / argv / configuration / a primitive / an operations object are not part of the request.
  for (const extra of [{ environment: { PHANTOM_OS_HARNESS: '1' } }, { argv: ['--real-os'] }, { configuration: { realOs: true } }, { primitive: new FakeAsyncPrimitive(new VirtualWorld()) }, { operations: { startChild: () => undefined } }])
    assert.ok(prepareRealOsHs01Execution({ ...hs01Request(), ...extra }, MONITORS, HS01_POLICY).reasons.includes('request_contains_implementation'), String(Object.keys(extra)[0]));
  // A function or a getter anywhere in the data is refused.
  const withGetter = hs01Request();
  Object.defineProperty(withGetter, 'root', { get: () => '/tmp/x', enumerable: true });
  assert.ok(prepareRealOsHs01Execution(withGetter, MONITORS, HS01_POLICY).reasons.includes('request_contains_implementation'));
  assert.ok(prepareRealOsHs01Execution('{"authorization":{}}', MONITORS, HS01_POLICY).reasons.includes('request_not_plain_data'));
  // The rejection monitor is required, and is never subscribed by the entry.
  let subscribed = 0;
  for (const monitors of [undefined, {}, { rejections: {} }, { rejections: { subscribe: 'x' } }])
    assert.ok(prepareRealOsHs01Execution(hs01Request(), monitors, HS01_POLICY).reasons.includes('rejection_monitor_required'), JSON.stringify(monitors));
  prepareRealOsHs01Execution(hs01Request(), { rejections: { subscribe: () => ((subscribed += 1), () => undefined) } }, HS01_POLICY);
  assert.equal(subscribed, 0);
  // Production flags enabled.
  assert.ok(validateRealOsHs01Request(hs01Request(), MONITORS, HS01_POLICY, { ...LIVE_PRODUCTION_FLAGS, realExecutionEnabled: true }).includes('production_flag_enabled'));
  assert.deepEqual(validateRealOsHs01Request(hs01Request(), MONITORS, HS01_POLICY), []);
});

test('EP-WP2 every future HS-01 condition is validated as data (forged authorization, other scenarios, commands, limits, commit, CI identity)', () => {
  const set = (mut: (r: Record<string, any>) => void) => {
    const r = structuredClone(hs01Request()) as Record<string, any>;
    mut(r);
    return validateRealOsHs01Request(r, MONITORS, HS01_POLICY);
  };
  const cases: [(r: Record<string, any>) => void, string][] = [
    [(r) => (r.authorization.humanDecision = 'B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY_AUTHORIZED'), 'authorization_decision_mismatch'],
    [(r) => (r.authorization.scope = 'TASK_B_B2_LIMITED_OS_PROCESS_LIFECYCLE_ONLY'), 'authorization_scope_mismatch'],
    [(r) => (r.authorization.authorizedBy = 'kiro'), 'authorization_not_human'],
    [(r) => (r.authorization.decisionId = ''), 'authorization_decision_id_missing'],
    [(r) => (r.authorization.reviewedCommitSha = 'HEAD'), 'authorization_commit_invalid'],
    [(r) => (r.authorization.scenarios = ['HS-01-start-exit', 'HS-02-timeout-sigterm']), 'authorization_scenarios_not_hs01_only'],
    [(r) => (r.authorization.command.file = '/usr/bin/sleep'), 'authorization_command_not_fixed'],
    [(r) => (r.authorization.command.args = ['--version']), 'authorization_command_not_fixed'],
    [(r) => (r.authorization.command.shell = true), 'authorization_command_not_fixed'],
    [(r) => (r.authorization.command.env = { LC_ALL: 'C', PATH: '/tmp' }), 'authorization_command_not_fixed'],
    [(r) => (r.authorization.command.cwd = '/'), 'authorization_command_not_fixed'],
    [(r) => (r.authorization.maxProcesses = 2), 'authorization_process_limit_not_one'],
    [(r) => (r.authorization.limits.timeoutMs = 600_000), 'authorization_limits_exceeded'],
    [(r) => (r.authorization.limits.jobTimeoutMinutes = 30), 'authorization_limits_exceeded'],
    [(r) => (r.authorization.workflow = '.github/workflows/verify.yml'), 'authorization_workflow_mismatch'],
    [(r) => (r.authorization.githubEnvironment = 'production'), 'authorization_environment_mismatch'],
    [(r) => (r.scenarioId = 'HS-02-timeout-sigterm'), 'scenario_not_authorized'],
    [(r) => (r.executionCommitSha = 'c'.repeat(40)), 'execution_commit_mismatch'],
    [(r) => (r.ci.event = 'push'), 'ci_identity_invalid'],
    [(r) => (r.ci.workflow = '.github/workflows/verify.yml'), 'ci_identity_invalid'],
    [(r) => (r.ci.runAttempt = 0), 'ci_identity_invalid'],
    [(r) => (r.ci.runner = 'self-hosted'), 'ci_identity_invalid'],
    [(r) => (r.root = 'relative/root'), 'root_not_absolute'],
    // WP3 (wiring preparation).
    [(r) => (r.childCwd = '/tmp'), 'child_cwd_not_root'],
    [(r) => (r.intentSource = 'CALLER_FUNCTION'), 'intent_source_not_trusted'],
    [(r) => (r.environmentProtection.requiredReviewers = false), 'environment_protection_not_confirmed'],
    [(r) => (r.environmentProtection.verifiedBy = 'kiro'), 'environment_protection_not_confirmed'],
    [(r) => (r.environmentProtection.environment = 'production'), 'environment_protection_not_confirmed'],
    [(r) => (r.environmentProtection.record = ''), 'environment_protection_not_confirmed'],
    [(r) => (r.environmentProtection.bypass = true), 'environment_protection_not_confirmed'],
    [(r) => delete r.environmentProtection, 'request_contains_implementation'],
    [(r) => (r.ci.repository = 'someone/fork'), 'ci_identity_invalid'],
    [(r) => (r.ci.sha = 'c'.repeat(40)), 'ci_identity_invalid'],
  ];
  for (const [mut, rule] of cases) assert.ok(set(mut).includes(rule as never), `${rule}: ${set(mut).join(',')}`);
  assert.equal(HS01_EXECUTION_CONTRACT.maxProcesses, 1);
  assert.deepEqual(HS01_EXECUTION_CONTRACT.command.args, []);
  assert.deepEqual(scenarioById(HS01_EXECUTION_CONTRACT.scenarioId)?.command, { executable: 'TRUE', args: [] });
});

// --- Execution preparation WP4: REAL_OS_VERIFIED eligibility --------------------------------------------------------
// FABRICATED CONTRACT FIXTURE: hand-written data shaped like a future real HS-01 candidate, with a journal written by
// the durable journal into a fresh test root. It is not an observation of a real OS and is never issued.
function fabricatedCandidate(t: TestContext) {
  const { repo } = fakeRepo(t);
  const root = privateRoot(t);
  const registry = PrivateRunRegistry.open({ root, repositoryRoot: repo });
  t.after(() => registry.close());
  const begun = registry.beginRun('hs01-fixture', newNonce());
  assert.ok(begun.ok);
  const j = begun.handle.journal;
  for (const event of ['START_INTENT', 'START_CONFIRMED', 'REAP_CONFIRMED', 'GROUP_GONE', 'HANDLE_RELEASED', 'RESOLVED'] as const)
    assert.ok(j.append({ recordId: 1, attempt: 1, event, ...(event === 'START_INTENT' ? { command: '/usr/bin/true' } : {}) }));
  const text = fs.readFileSync(path.join(root, 'runs', 'hs01-fixture', OWNERSHIP_JOURNAL_FILE_NAME), 'utf8');
  const digestOf = (s: string) => `sha256:${createHash('sha256').update(s, 'utf8').digest('hex')}`;
  const base = (): Record<string, any> => ({
    format: REAL_OS_EVIDENCE_FORMAT,
    environmentKind: 'REAL_OS',
    authorization: { humanDecision: 'B2_HS01_REAL_OS_EXECUTION_AUTHORIZED', decisionId: 'HD-B2-HS01-SYNTHETIC', scope: 'TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY', reviewedCommitSha: HS01_SHA, authorizedBy: 'human' },
    execution: { commitSha: HS01_SHA, ci: { runId: '42170623363', runAttempt: 1, workflow: '.github/workflows/os-lifecycle-harness.yml', event: 'workflow_dispatch', conclusion: 'success' }, runner: { os: 'Linux', kernel: '6.8.0-fixture', image: 'ubuntu-24.04' }, nodeVersion: 'v26.13.0' },
    scenarioId: 'HS-01-start-exit',
    command: { file: '/usr/bin/true', args: [], env: { LC_ALL: 'C' }, shell: false },
    binding: { kind: 'NODE_OS_PROCESS_BINDING' },
    journal: { runId: 'hs01-fixture', session: j.session, digest: digestOf(text), text },
    observations: { startIntentRecordId: 1, start: 'STARTED', groupConfigured: true, newProcessGroup: true, exit: { code: 0 }, closeObserved: true, reap: 'REAP_CONFIRMED', group: 'GONE', release: 'RELEASED', signalsSent: [] },
    cleanup: { rules: [], unresolvedInMemory: 0, unreapedChildren: 0, uncorroborated: [] },
    recoveryRequired: false,
    emergencyStop: [],
    scenarioVerdict: 'OBSERVED_AS_EXPECTED',
    limitations: ['FABRICATED CONTRACT FIXTURE (synthetic test data, not a real-OS observation)'],
  });
  const seal = (c: Record<string, any>) => ({ ...c, integrity: { digest: realOsCandidateDigest(c) } });
  return { base, seal, text, digestOf, session: j.session };
}

test('EP-WP4 the eligibility contract: a complete candidate under a forged HS-01 policy satisfies it, and issuance is still REFUSED', (t) => {
  const { base, seal } = fabricatedCandidate(t);
  const good = seal(base());
  assert.deepEqual(assessRealOsEvidenceEligibility(good, HS01_POLICY), { contract: 'SATISFIED', failures: [] });
  // HS-01 safety closure (stricter, reported): the data contract alone is not authenticity; without the live binding
  // observation issuance also reports binding_observation_not_verified.
  const issued = issueRealOsVerifiedEvidence(good, HS01_POLICY);
  assert.deepEqual(issued, { status: 'REFUSED', reasons: ['real_os_verified_issuance_not_authorized_in_this_scope', 'binding_observation_not_verified'], contract: 'SATISFIED', authenticity: 'NOT_VERIFIED' });
  assert.ok(!JSON.stringify(issued).includes('REAL_OS_VERIFIED'));
  // Under the live (preparation) policy: not authorized.
  assert.ok(assessRealOsEvidenceEligibility(good, LIVE_POLICY).failures.includes('execution_not_authorized'));
  assert.equal(issueRealOsVerifiedEvidence(good, LIVE_POLICY).status, 'REFUSED');
});

test('EP-WP4 each mandatory condition fails on its own: forged authorization, scenario, commit, binding, journal, reap, GONE, release, cleanup, stop, ownership, integrity', (t) => {
  const { base, seal, text, digestOf } = fabricatedCandidate(t);
  const fails = (mut: (c: Record<string, any>) => void, resealed = true) => {
    const c = base();
    mut(c);
    return assessRealOsEvidenceEligibility(resealed ? seal(c) : { ...c, integrity: { digest: realOsCandidateDigest(base()) } }, HS01_POLICY).failures;
  };
  const cases: [(c: Record<string, any>) => void, string][] = [
    [(c) => (c.authorization.humanDecision = 'B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY_AUTHORIZED'), 'execution_not_authorized'],
    [(c) => (c.authorization.authorizedBy = 'kiro'), 'execution_not_authorized'],
    [(c) => (c.authorization.decisionId = ''), 'execution_not_authorized'],
    [(c) => (c.scenarioId = 'HS-02-timeout-sigterm'), 'scenario_not_approved'],
    [(c) => (c.execution.commitSha = 'c'.repeat(40)), 'commit_mismatch'],
    [(c) => (c.authorization.reviewedCommitSha = 'HEAD'), 'commit_mismatch'],
    [(c) => (c.execution.ci.event = 'push'), 'ci_identity_invalid'],
    [(c) => (c.execution.runner.kernel = ''), 'runner_identity_missing'],
    [(c) => (c.execution.nodeVersion = 'unknown'), 'runner_identity_missing'],
    [(c) => (c.command.args = ['--help']), 'command_not_fixed'],
    [(c) => (c.binding.kind = 'SYNTHETIC_FAKE_PRIMITIVE'), 'real_binding_not_proven'],
    [(c) => (c.journal.text = text.slice(0, -1)), 'journal_digest_mismatch'],
    [(c) => ((c.journal.text = text.slice(0, -1)), (c.journal.digest = digestOf(text.slice(0, -1)))), 'journal_not_replayable'],
    [(c) => ((c.journal.text = ''), (c.journal.digest = digestOf(''))), 'journal_resolution_not_observed'],
    [(c) => (c.journal.session = 'ffffffffffffffff'), 'journal_resolution_not_observed'],
    [(c) => (c.observations.startIntentRecordId = 2), 'journal_resolution_not_observed'],
    [(c) => (c.observations.reap = 'CHILD_STATE_UNCONFIRMED'), 'child_not_reaped'],
    [(c) => (c.observations.closeObserved = false), 'child_not_reaped'],
    [(c) => (c.observations.exit = { code: 1 }), 'exit_not_clean'],
    [(c) => (c.observations.exit = { signal: 'SIGKILL' }), 'exit_not_clean'],
    [(c) => (c.observations.newProcessGroup = false), 'new_process_group_not_observed'],
    [(c) => (c.observations.groupConfigured = false), 'group_not_configured'],
    [(c) => (c.observations.group = 'PRESENT_OR_REUSED'), 'group_not_gone'],
    [(c) => (c.observations.release = 'OBSERVER_RETAINED'), 'handle_not_released'],
    [(c) => (c.observations.signalsSent = ['SIGTERM']), 'unexpected_signal'],
    [(c) => (c.cleanup.rules = ['unreaped_child_observed']), 'cleanup_audit_failed'],
    [(c) => (c.recoveryRequired = true), 'cleanup_audit_failed'],
    [(c) => (c.emergencyStop = ['JOURNAL_FAILURE']), 'emergency_stop_present'],
    [(c) => (c.cleanup.unreapedChildren = 1), 'ownership_unresolved'],
  ];
  for (const [mut, rule] of cases) {
    const f = fails(mut);
    assert.ok(f.includes(rule as never), `${rule}: ${f.join(',')}`);
  }
  // Final audit fix 3: a declared NOT_PROVEN live observation (false + limitation) passes the data contract.
  assert.deepEqual(fails((c) => ((c.observations.newProcessGroup = false), c.limitations.push('A04_GROUP_FORMATION_NOT_PROVEN'))), []);
  // Integrity: an edit without resealing.
  assert.deepEqual(fails((c) => (c.observations.reap = 'REAP_CONFIRMED'), false), []);
  assert.ok(fails((c) => (c.limitations = []), false).includes('evidence_integrity_failed'));
  // A successful CI run alone is no evidence: everything else missing.
  const onlyCi = assessRealOsEvidenceEligibility({ format: REAL_OS_EVIDENCE_FORMAT, environmentKind: 'REAL_OS', execution: { ci: { conclusion: 'success' } } }, HS01_POLICY);
  assert.equal(onlyCi.contract, 'NOT_SATISFIED');
  assert.ok(onlyCi.failures.length >= 15);
});

test('EP-WP4 synthetic evidence is never promoted to REAL_OS; a journal with an unproven RESOLVED is not replayable', async (t) => {
  const w = harnessWorld(t);
  const s = await w.world.run(runSyntheticHarness(w.input({ scenarios: only('HS-01-start-exit') })));
  for (const candidate of [s, s.scenarios[0], { ...JSON.parse(JSON.stringify(s.scenarios[0])), environmentKind: 'REAL_OS', format: REAL_OS_EVIDENCE_FORMAT }]) {
    const a = assessRealOsEvidenceEligibility(candidate, HS01_POLICY);
    assert.equal(a.contract, 'NOT_SATISFIED');
    assert.equal(issueRealOsVerifiedEvidence(candidate, HS01_POLICY).status, 'REFUSED');
  }
  assert.ok(assessRealOsEvidenceEligibility(s, HS01_POLICY).failures.includes('synthetic_evidence_promotion_refused'));
  assert.ok(assessRealOsEvidenceEligibility(s.scenarios[0], HS01_POLICY).failures.includes('synthetic_evidence_promotion_refused'));
  // A journal whose RESOLVED lacks the reap / GONE / release proof is refused by the replay itself.
  const { base, seal, digestOf, session } = fabricatedCandidate(t);
  const line = (seq: number, event: string, prev: string, extra: Record<string, unknown> = {}) => {
    const r = { attempt: 1, event, prev, recordId: 1, runId: 'hs01-fixture', seq, session, v: 'ownership-journal/v1', ...extra };
    const digest = `sha256:${createHash('sha256').update(canonicalJson(r) as string, 'utf8').digest('hex')}`;
    return { text: `${canonicalJson({ ...r, digest }) as string}\n`, digest };
  };
  const l0 = line(0, 'START_INTENT', 'GENESIS', { command: '/usr/bin/true' });
  const l1 = line(1, 'RESOLVED', l0.digest);
  const forgedText = l0.text + l1.text;
  const c = base();
  c.journal.text = forgedText;
  c.journal.digest = digestOf(forgedText);
  assert.ok(assessRealOsEvidenceEligibility(seal(c), HS01_POLICY).failures.includes('journal_not_replayable'));
});

// --- Execution preparation WP5: HS-01 acceptance plan ----------------------------------------------------------------
test('EP-WP5 the HS-01 plan lists the 11 checks, the safety constraints, the failure dispositions and the open blockers', () => {
  assert.deepEqual(HS01_ACCEPTANCE_STEPS.map((s) => s.id), ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'A11']);
  assert.deepEqual(HS01_FAILURE_DISPOSITION, { START_UNKNOWN: 'RECOVERY_REQUIRED', JOURNAL_FAILURE: 'RECOVERY_REQUIRED', REAP_UNCONFIRMED: 'RECOVERY_REQUIRED', GROUP_UNKNOWN: 'RECOVERY_REQUIRED', RELEASE_FAILED: 'RECOVERY_REQUIRED', UNEXPECTED_SIGNAL: 'RECOVERY_REQUIRED', EXIT_CODE_NOT_ZERO: 'FAILED', AUTHORIZATION_MISMATCH: 'REFUSED', IDENTITY_CHANGED: 'REFUSED' });
  const items = Object.fromEntries(HS01_OPEN_ITEMS.map((i) => [i.id, i.status]));
  // HS-01 safety closure (reported): the two code blockers are closed in code; new NOT_PROVEN / BLOCKER items added.
  assert.deepEqual(items, { cwd_not_applied_by_binding: 'CLOSED_IN_CODE_NOT_PROVEN_ON_OS', executable_path_toctou: 'NOT_PROVEN', network_isolation_not_guaranteed: 'NOT_PROVEN', environment_required_reviewer: 'NOT_PROVEN', real_binding_provenance: 'CLOSED_IN_CODE', group_formation_short_lived_child: 'NOT_PROVEN', real_operations_wiring: 'BLOCKER' });
  assert.ok(HS01_SAFETY_CONSTRAINTS.some((c) => c.includes('network use is not the same as network isolation')));
  assert.ok(HS01_SAFETY_CONSTRAINTS.some((c) => c.includes('no recovery kill by PID / PGID')));
  const c = HS01_EXECUTION_CONTRACT.limits;
  assert.ok(c.timeoutMs <= HARNESS_LIMITS.maxScenarioTimeoutMs && c.maxStdoutBytes <= HARNESS_LIMITS.maxOutputBytes && c.runBudgetMs <= HARNESS_LIMITS.runBudgetMs && c.jobTimeoutMinutes <= 5);
});

// --- WP4: emergency stop design ---------------------------------------------------------------------------------
test('WP4 emergency stop: every required condition exists, the latch never resets, and it requests the supervisors\' cancellation', async () => {
  for (const c of ['TEST_TIMEOUT', 'HARNESS_CANCELLATION', 'REAP_TIMEOUT', 'GROUP_REMAINS_ALIVE', 'SIGNAL_AUTHORITY_LOST', 'JOURNAL_FAILURE', 'CLEANUP_FAILURE', 'CONTROLLER_CRASH'] as const) {
    assert.ok(EMERGENCY_STOP_CONDITIONS.includes(c), c);
    assert.ok(EMERGENCY_STOP_OUTCOME[c] === 'FAILED' || EMERGENCY_STOP_OUTCOME[c] === 'RECOVERY_REQUIRED');
  }
  const stop = new EmergencyStop();
  assert.equal(stop.cancellation.isRequested(), false);
  stop.trip('CLEANUP_FAILURE');
  stop.trip('HARNESS_CANCELLATION');
  await stop.cancellation.requested;
  assert.equal(stop.cancellation.isRequested(), true);
  assert.equal(stop.outcome(), 'RECOVERY_REQUIRED');
  assert.ok(!('reset' in stop));
  assert.equal(Object.isFrozen(OPERATOR_RECOVERY_PROCEDURE), true);
});

// --- WP5: matrix -----------------------------------------------------------------------------------------------
test('WP5 the ROS matrix covers ROS-01..19; ROS-04 is a separate track, ROS-12 / ROS-14 are out of scope; every scenario is fully specified and uses only the allowlist', () => {
  const ids = Array.from({ length: 19 }, (_, i) => `ROS-${String(i + 1).padStart(2, '0')}`);
  assert.deepEqual(Object.keys(ROS_MATRIX).sort(), ids);
  assert.equal(ROS_MATRIX['ROS-04']?.kind, 'SEPARATE_TRACK');
  assert.equal(ROS_MATRIX['ROS-12']?.kind, 'OUT_OF_SCOPE');
  assert.equal(ROS_MATRIX['ROS-14']?.kind, 'OUT_OF_SCOPE');
  assert.equal(ROS_MATRIX['ROS-06']?.kind, 'NOT_PROVABLE_WITH_ALLOWLIST');
  for (const h of Object.values(ROS_MATRIX)) if (h.kind === 'HARNESS_SCENARIOS') for (const sid of h.scenarios) assert.ok(scenarioById(sid) !== undefined, sid);
  for (const s of HARNESS_SCENARIOS) {
    assert.ok(Object.isFrozen(s), s.id);
    for (const f of ['objective', 'cleanupRule'] as const) assert.ok(s[f].length > 10, `${s.id}.${f}`);
    assert.ok(s.preconditions.length > 0 && s.evidence.length > 0 && s.expectedTrace.length > 0 && s.expectedJournal.length > 0, s.id);
    assert.ok(Object.keys(s.failureClassification).length > 0, s.id);
    assert.equal(s.expectedRecovery, 'NONE');
    assert.ok(['TRUE', 'SLEEP'].includes(s.command.executable));
    assert.ok(s.command.args.every((a) => /^[0-9]+$/.test(a)), s.id);
    assert.ok(s.limits.timeoutMs <= HARNESS_LIMITS.maxScenarioTimeoutMs && s.limits.maxStdoutBytes <= HARNESS_LIMITS.maxOutputBytes);
    assert.ok(s.expectedJournal[0] === 'START_INTENT' && s.expectedJournal.at(-1) === 'RESOLVED');
    assert.ok(s.ros.every((r) => ids.includes(r)));
  }
});
