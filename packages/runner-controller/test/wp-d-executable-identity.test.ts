// HD-0036-B1: the pure Lima executable identity core (reference-probe-executable-identity.ts) and its use by the A10
// audit rule. Every observation here is synthetic test data (no file is read or hashed, nothing is started). The
// assessment is FAIL or NOT_PROVEN, never a pass: the observation is self-reported, the pin is not approved
// (LIMA_EXECUTABLE_PIN null) and the identity of the started file stays NOT_PROVEN.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  EXECUTABLE_IDENTITY_OBSERVATION_SCHEMA,
  LIMA_EXECUTABLE_PIN,
  TRUSTED_EXECUTABLE_IDENTITY_ISSUANCE_AVAILABLE,
  assessLimaExecutableIdentity,
  // HD-0036-B2-P1: the ROOT_OWNED placement.
  assessLimaExecutableRootPlacement,
  isIssuedExecutablePlacementAssessment,
  executableIdentityAuditRules,
  isIssuedExecutableIdentityAssessment,
  type ExecutableIdentityObservation,
  type FileIdentityFacts,
} from '../src/reference-probe-executable-identity.ts';

const EXE = '/usr/local/libexec/phantom-lima/2.2.1/bin/lima-tool';
const SHA = 'd'.repeat(64);
const FILE: FileIdentityFacts = { dev: 16777230, ino: 77, size: 4096, mode: 0o100755, uid: 0, mtimeNs: '1763500000000000000', ctimeNs: '1763500000000000000' };
const ancestors = (p: string, uid = 0, mode = 0o40755) => ['/', ...p.split('/').slice(1, -1).map((_, i, a) => `/${a.slice(0, i + 1).join('/')}`)].map((x) => ({ path: x, uid, mode, symbolicLink: false }));
const OBS = (over: Partial<ExecutableIdentityObservation> = {}): ExecutableIdentityObservation => ({
  schema: EXECUTABLE_IDENTITY_OBSERVATION_SCHEMA, path: EXE, realPath: EXE, file: FILE, symbolicLink: false, sha256: SHA, ancestors: ancestors(EXE),
  startChecks: [{ before: FILE, after: FILE }], observedBy: 'TEST_FAKE', ...over,
});
const PIN = { version: '2.2.1', platform: 'darwin-arm64', sha256: SHA, bytes: 4096, source: { kind: 'GITHUB_RELEASE', artifact: 'lima-2.2.1-Darwin-arm64.tar.gz', artifactSha256: 'e'.repeat(64) }, approvalRecord: 'HD-TEST' };
const RUNNER = 501;

test('B1 identity: a consistent observation matching a candidate pin is still NOT_PROVEN (self-reported, pin not approved, started file not proven); never trusted', () => {
  const a = assessLimaExecutableIdentity({ pin: PIN, observation: OBS(), runnerUid: RUNNER });
  assert.deepEqual([a.verdict, a.failRules], ['NOT_PROVEN', []]);
  assert.deepEqual([...a.unprovenRules], ['executable_observation_self_reported', 'lima_executable_pin_not_approved', 'start_target_identity_not_proven']);
  assert.deepEqual([a.provenance, a.startTargetIdentity, a.observation, a.trustedIndependent], ['NOT_PROVEN', 'NOT_PROVEN', 'SELF_REPORTED', false]);
  assert.equal(isIssuedExecutableIdentityAssessment(a), true);
  assert.equal(isIssuedExecutableIdentityAssessment({ ...a }), false, 'a copy is not issued');
  assert.equal(LIMA_EXECUTABLE_PIN, null);
  assert.equal(TRUSTED_EXECUTABLE_IDENTITY_ISSUANCE_AVAILABLE, false);
  // The source constant pin (null) never counts as approved either.
  assert.ok(assessLimaExecutableIdentity({ pin: LIMA_EXECUTABLE_PIN, observation: OBS(), runnerUid: RUNNER }).unprovenRules.includes('lima_executable_pin_not_approved'));
});

test('B1 identity: a symbolic link, another real path, writable file or directory, a changed file between checks, another digest or size is FAIL', () => {
  const cases: [Partial<ExecutableIdentityObservation>, unknown, string][] = [
    [{ symbolicLink: true }, PIN, 'executable_path_not_real_path'],
    [{ path: '/opt/homebrew/bin/lima-tool', ancestors: ancestors(EXE) }, PIN, 'executable_path_not_real_path'],
    [{ file: { ...FILE, mode: 0o100775 }, startChecks: [{ before: { ...FILE, mode: 0o100775 }, after: { ...FILE, mode: 0o100775 } }] }, PIN, 'executable_writable_by_group_or_others'],
    [{ file: { ...FILE, mode: 0o100644 }, startChecks: [{ before: { ...FILE, mode: 0o100644 }, after: { ...FILE, mode: 0o100644 } }] }, PIN, 'executable_not_regular_executable_file'],
    [{ ancestors: ancestors(EXE).map((x, i) => (i === 2 ? { ...x, symbolicLink: true } : x)) }, PIN, 'executable_ancestor_symbolic_link'],
    [{ ancestors: ancestors(EXE).map((x, i) => (i === 3 ? { ...x, mode: 0o41777 } : x)) }, PIN, 'executable_ancestor_writable_by_group_or_others'],
    [{ ancestors: ancestors(EXE).map((x, i) => (i === 3 ? { ...x, mode: 0o100755 } : x)) }, PIN, 'executable_ancestor_not_directory'],
    [{ startChecks: [{ before: FILE, after: { ...FILE, ino: 78 } }] }, PIN, 'executable_changed_between_checks'],
    [{ startChecks: [{ before: { ...FILE, ctimeNs: '1763500000000000001' }, after: FILE }] }, PIN, 'executable_changed_between_checks'],
    [{ sha256: 'f'.repeat(64) }, PIN, 'executable_sha256_not_pin'],
    [{}, { ...PIN, bytes: 4097 }, 'executable_size_not_pin'],
  ];
  for (const [over, pin, rule] of cases) {
    const a = assessLimaExecutableIdentity({ pin, observation: OBS(over), runnerUid: RUNNER });
    assert.equal(a.verdict, 'FAIL', rule);
    assert.ok(a.failRules.includes(rule), `${rule}: ${JSON.stringify(a.failRules)}`);
    assert.ok(a.unprovenRules.includes('start_target_identity_not_proven'));
  }
});

test('B1 identity: a replaceable file, an incomplete chain, no start checks, no runner uid, an invalid pin or observation is NOT_PROVEN', () => {
  const cases: [Partial<ExecutableIdentityObservation> | 'invalid', unknown, unknown, string][] = [
    [{ file: { ...FILE, uid: RUNNER }, startChecks: [{ before: { ...FILE, uid: RUNNER }, after: { ...FILE, uid: RUNNER } }] }, PIN, RUNNER, 'executable_replaceable_by_runner_uid'],
    [{ ancestors: ancestors(EXE, RUNNER) }, PIN, RUNNER, 'executable_replaceable_by_runner_uid'],
    [{ ancestors: ancestors(EXE).slice(1) }, PIN, RUNNER, 'executable_ancestor_chain_incomplete'],
    [{ startChecks: [] }, PIN, RUNNER, 'executable_start_checks_absent'],
    [{}, PIN, undefined, 'runner_uid_unavailable'],
    [{}, { ...PIN, sha256: 'x' }, RUNNER, 'lima_executable_pin_invalid'],
    ['invalid', PIN, RUNNER, 'executable_identity_observation_invalid'],
  ];
  for (const [over, pin, uid, rule] of cases) {
    const observation = over === 'invalid' ? { ...OBS(), sha256: 'not hex' } : OBS(over);
    const a = assessLimaExecutableIdentity({ pin, observation, runnerUid: uid });
    assert.equal(a.verdict, 'NOT_PROVEN', rule);
    assert.ok(a.unprovenRules.includes(rule), `${rule}: ${JSON.stringify(a.unprovenRules)}`);
  }
  // Functions, getters and extra keys are not an observation (read once as plain data).
  let ran = 0;
  const getter = { ...OBS() };
  Object.defineProperty(getter, 'sha256', { get: () => { ran += 1; return SHA; }, enumerable: true });
  for (const bad of [getter, { ...OBS(), extra: 1 }, { ...OBS(), file: { ...FILE, mtimeNs: 1 } }, { ...OBS(), path: 'relative' }, null, 'x'])
    assert.ok(assessLimaExecutableIdentity({ pin: PIN, observation: bad, runnerUid: RUNNER }).unprovenRules.includes('executable_identity_observation_invalid'));
  assert.equal(ran, 0);
});

test('B1 identity in A10: an unissued value, a path not the journal executable, an identity FAIL; never a pass', () => {
  const ok = assessLimaExecutableIdentity({ pin: PIN, observation: OBS(), runnerUid: RUNNER });
  const same = executableIdentityAuditRules(ok, [EXE]);
  assert.deepEqual(same.fail, []);
  assert.ok(same.unproven.includes('lima_executable_identity:start_target_identity_not_proven') && same.unproven.includes('lima_executable_trusted_identity_not_available'));
  assert.deepEqual(executableIdentityAuditRules(ok, ['/other/lima-tool']).fail, ['journal_executable_not_identity_path']);
  assert.deepEqual(executableIdentityAuditRules({ ...ok }, [EXE]).unproven, ['lima_executable_identity_not_issued', 'lima_executable_trusted_identity_not_available']);
  const bad = assessLimaExecutableIdentity({ pin: PIN, observation: OBS({ sha256: 'f'.repeat(64) }), runnerUid: RUNNER });
  assert.deepEqual(executableIdentityAuditRules(bad, [EXE]).fail, ['lima_executable_identity:executable_sha256_not_pin']);
});

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
test('static: the identity core reads no file, starts nothing, issues no trusted identity; the pin stays null', () => {
  const c = fs.readFileSync(path.join(SRC, 'reference-probe-executable-identity.ts'), 'utf8');
  assert.ok(c.includes('export const LIMA_EXECUTABLE_PIN: LimaExecutablePin | null = null;'));
  assert.ok(c.includes('export const TRUSTED_EXECUTABLE_IDENTITY_ISSUANCE_AVAILABLE = false as const;'));
  assert.ok(c.includes("trustedIndependent: false as const,") && !/trustedIndependent:\s*true/.test(c) && !/'TRUSTED_INDEPENDENT'/.test(c));
  // (the tokens are built from parts: this test file itself must not name a process or write API)
  for (const t of ["'node:fs'", `'node:child${'_'}process'`, 'readFileSync', 'statSync', `open${'Sync'}`]) assert.ok(!c.includes(t), t);
  const a = fs.readFileSync(path.join(SRC, 'reference-probe-evidence-audit.ts'), 'utf8');
  assert.ok(a.includes("readonly executableProvenance: 'NOT_PROVEN';"), 'the audit report keeps executableProvenance NOT_PROVEN');
});

// --- HD-0036-B2-P1: the ROOT_OWNED placement (a separate judgement; the existing Lima host check is unchanged) --------
test('B2-P1 X: a consistent root-owned placement that matches a candidate pin is still NOT_PROVEN: started file, TOCTOU, root replacement and the distribution source are not proven', () => {
  const a = assessLimaExecutableRootPlacement({ pin: PIN, observation: OBS(), runnerUid: RUNNER });
  assert.deepEqual([a.verdict, a.placement, a.failRules], ['NOT_PROVEN', 'ROOT_OWNED_AS_OBSERVED', []]);
  assert.deepEqual([...a.unprovenRules], ['distribution_source_authenticity_not_proven', 'executable_observation_self_reported', 'lima_executable_pin_not_approved',
    'path_based_execution_toctou_not_excluded', 'replacement_by_root_or_administrator_not_excluded', 'start_target_identity_not_proven']);
  assert.deepEqual([a.startTargetIdentity, a.toctou, a.distributionAuthenticity, a.replacementByRoot, a.observation, a.trustedIndependent],
    ['NOT_PROVEN', 'NOT_EXCLUDED', 'NOT_PROVEN', 'NOT_EXCLUDED', 'SELF_REPORTED', false]);
  assert.ok(isIssuedExecutablePlacementAssessment(a) && !isIssuedExecutablePlacementAssessment({ ...a }));
  // Not an A10 input: the audit rule reads only assessLimaExecutableIdentity results.
  assert.ok(executableIdentityAuditRules(a, [EXE]).unproven.includes('lima_executable_identity_not_issued'));
  assert.equal(LIMA_EXECUTABLE_PIN, null);
});

test('B2-P1 X: not root-owned (file or ancestor), replaceable by the Runner uid, a Runner running as root, a link, a writable ancestor, a changed file or another digest is FAIL', () => {
  const cases: [Partial<ExecutableIdentityObservation>, unknown, unknown, string][] = [
    [{ file: { ...FILE, uid: 501 }, startChecks: [{ before: { ...FILE, uid: 501 }, after: { ...FILE, uid: 501 } }] }, PIN, RUNNER, 'executable_not_root_owned'],
    [{ file: { ...FILE, uid: 501 }, startChecks: [{ before: { ...FILE, uid: 501 }, after: { ...FILE, uid: 501 } }] }, PIN, RUNNER, 'executable_replaceable_by_runner_uid'],
    [{ ancestors: ancestors(EXE).map((x, i) => (i === 3 ? { ...x, uid: 501 } : x)) }, PIN, RUNNER, 'executable_ancestor_not_root_owned'],
    [{ ancestors: ancestors(EXE).map((x, i) => (i === 3 ? { ...x, uid: 501 } : x)) }, PIN, RUNNER, 'executable_replaceable_by_runner_uid'],
    [{ ancestors: ancestors(EXE).map((x, i) => (i === 2 ? { ...x, uid: 77 } : x)) }, PIN, RUNNER, 'executable_ancestor_not_root_owned'],
    [{}, PIN, 0, 'runner_uid_is_root'],
    [{ symbolicLink: true }, PIN, RUNNER, 'executable_path_not_real_path'],
    [{ ancestors: ancestors(EXE).map((x, i) => (i === 1 ? { ...x, symbolicLink: true } : x)) }, PIN, RUNNER, 'executable_ancestor_symbolic_link'],
    [{ ancestors: ancestors(EXE).map((x, i) => (i === 1 ? { ...x, mode: 0o41777 } : x)) }, PIN, RUNNER, 'executable_ancestor_writable_by_group_or_others'],
    [{ ancestors: ancestors(EXE).map((x, i) => (i === 1 ? { ...x, mode: 0o100755 } : x)) }, PIN, RUNNER, 'executable_ancestor_not_directory'],
    [{ file: { ...FILE, mode: 0o100775 }, startChecks: [{ before: { ...FILE, mode: 0o100775 }, after: { ...FILE, mode: 0o100775 } }] }, PIN, RUNNER, 'executable_writable_by_group_or_others'],
    [{ file: { ...FILE, mode: 0o100644 }, startChecks: [{ before: { ...FILE, mode: 0o100644 }, after: { ...FILE, mode: 0o100644 } }] }, PIN, RUNNER, 'executable_not_regular_executable_file'],
    [{ startChecks: [{ before: FILE, after: { ...FILE, ino: 78 } }] }, PIN, RUNNER, 'executable_changed_between_checks'],
    [{ startChecks: [{ before: { ...FILE, ctimeNs: '1763500000000000001' }, after: FILE }] }, PIN, RUNNER, 'executable_changed_between_checks'],
    [{}, { ...PIN, sha256: 'a'.repeat(64) }, RUNNER, 'executable_sha256_not_pin'],
    [{}, { ...PIN, bytes: 1 }, RUNNER, 'executable_size_not_pin'],
  ];
  for (const [over, pin, runnerUid, rule] of cases) {
    const a = assessLimaExecutableRootPlacement({ pin, observation: OBS(over), runnerUid });
    assert.equal(a.verdict, 'FAIL', rule);
    assert.ok(a.failRules.includes(rule), `${rule}: ${JSON.stringify(a.failRules)}`);
    assert.deepEqual([a.startTargetIdentity, a.trustedIndependent], ['NOT_PROVEN', false]);
  }
  assert.equal(assessLimaExecutableRootPlacement({ pin: PIN, observation: OBS({ file: { ...FILE, uid: 501 }, startChecks: [{ before: { ...FILE, uid: 501 }, after: { ...FILE, uid: 501 } }] }), runnerUid: RUNNER }).placement, 'NOT_ROOT_OWNED');
  // Missing evidence never improves the result.
  for (const [input, rule] of [[{ pin: PIN, observation: OBS({ startChecks: [] }), runnerUid: RUNNER }, 'executable_start_checks_absent'],
    [{ pin: PIN, observation: OBS(), runnerUid: undefined }, 'runner_uid_unavailable'], [{ pin: PIN, observation: OBS({ ancestors: ancestors(EXE).slice(1) }), runnerUid: RUNNER }, 'executable_ancestor_chain_incomplete'],
    [{ pin: { ...PIN, extra: 1 }, observation: OBS(), runnerUid: RUNNER }, 'lima_executable_pin_invalid'], [{ pin: PIN, observation: { ...OBS(), extra: 1 }, runnerUid: RUNNER }, 'executable_identity_observation_invalid']] as const) {
    const a = assessLimaExecutableRootPlacement(input as never);
    assert.ok(a.unprovenRules.includes(rule) && a.verdict !== ('PASS' as string), rule);
  }
  assert.equal(assessLimaExecutableRootPlacement({ pin: PIN, observation: { ...OBS(), extra: 1 }, runnerUid: RUNNER }).placement, 'UNKNOWN');
});

test('static: the placement core reads no file and does not touch the existing Lima host check', () => {
  const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
  const t = fs.readFileSync(path.join(SRC, 'reference-probe-executable-identity.ts'), 'utf8');
  for (const token of ['node:fs', 'readFileSync', 'statSync', 'lima-host-checks.ts\'', "verdict: 'PASS'"]) assert.ok(!t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').includes(token), token);
  assert.ok(fs.readFileSync(path.join(SRC, 'lima-host-checks.ts'), 'utf8').includes("if (s.uid !== uid()) rules.push('limactl_not_owned_by_user');"), 'the existing host check is unchanged');
});
