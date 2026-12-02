// Stage 2B WP4 (non-executing): the guest Runner Agent's RUNTIME_VALIDATION_1VM path and its Controller mirror. Only
// the pure protocol (guest-agent/protocol.ts) and src/runtime-validation-guest.ts are exercised, with synthetic facts;
// guest-agent/main.ts and unit-init.sh are only inspected as text. No workload, guest process, VM, Lima or network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as agent from '../guest-agent/protocol.ts';
import { STAGE_2B_APPROVED_LIMITS } from '../src/runtime-validation-authorization.ts';
import { executeRuntimeValidation } from '../src/runtime-validation-entry.ts';
import {
  RV_GUEST_INVOCATION, RV_GUEST_TRIAL_LIMITS, RV_GUEST_WORKLOAD, assessRuntimeValidationTrial, buildRuntimeValidationAgentRequest, checkRuntimeValidationControls,
  parseRuntimeValidationAgentResponse, parseRuntimeValidationControlReport, runtimeValidationControlPlan, runtimeValidationGuestAuthorityOf,
} from '../src/runtime-validation-guest.ts';
import { RUNTIME_VALIDATION_WORKLOAD, RUNTIME_VALIDATION_WORKLOAD_EXPECTED } from '../src/runtime-validation-workload.ts';
import { registerTestRuntimeValidationGuest } from '../src/testing/runtime-validation-guest-for-tests.ts';
import { repositoryRoot } from './support/candidate-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const agentDir = path.resolve(here, '../guest-agent');
const MAIN = fs.readFileSync(path.join(agentDir, 'main.ts'), 'utf8');
const INIT = fs.readFileSync(path.join(agentDir, 'unit-init.sh'), 'utf8');
const enc = new TextEncoder();
const TRIAL = 'rv-1-trial-0';
const built = buildRuntimeValidationAgentRequest(TRIAL);
if (!built.ok) throw new Error(built.rule);
const parsed = agent.parseRvRequest(built.bytes);
if (!parsed.ok) throw new Error(parsed.rules.join());
const REQUEST = parsed.request;
const PLAN = agent.rvControlPlan(REQUEST.limits)!;
const GOOD_READBACK = Object.fromEntries(PLAN.map((c) => [c.name, c.expected]));
const requestObject = () => JSON.parse(new TextDecoder().decode(built.bytes)) as Record<string, any>;
const canonicalBytes = (v: unknown) => enc.encode(`${agent.canonicalJson(v)}\n`);

function facts(over: Partial<agent.RvTrialFacts> = {}): agent.RvTrialFacts {
  const stdout = enc.encode(RUNTIME_VALIDATION_WORKLOAD_EXPECTED.stdout);
  return {
    runtimeVerified: true, workloadVerified: true, controlsBeforeRun: GOOD_READBACK, controlsAfterRun: GOOD_READBACK, started: true, exit: { kind: 'exited', code: 0 },
    stdout: { kept: stdout, observedBytes: stdout.length }, stderr: { kept: new Uint8Array(), observedBytes: 0 },
    events: { timedOut: false, cancelled: false, outputLimitHit: false },
    measured: { memoryPeakBytes: 123_456_789, pidsPeak: 11, cpuUsageUsec: 456_789, egressPackets: 0, oomKills: 0, pidsMaxEvents: 0 }, unitRemoved: true, ...over,
  };
}
const respond = (f: agent.RvTrialFacts) => agent.rvTrialResponse(REQUEST, parsed.digest, f);
const assess = (text: string, guest: unknown = registerTestRuntimeValidationGuest({})) => assessRuntimeValidationTrial(guest, parseRuntimeValidationAgentResponse(text, { trialId: TRIAL, requestDigest: built.digest }));

test('WP4 one approved source: the Controller request, workload identity, limits and control plan equal the Agent protocol byte for byte', () => {
  assert.equal(parsed.digest, built.digest);
  assert.deepEqual(agent.validateRvRequest(requestObject()), []);
  // Limits: exactly the Stage 2B per-trial limits on both sides.
  const { maxVms: _v, maxTrials: _t, runBudgetMs: _b, ...trial } = STAGE_2B_APPROVED_LIMITS;
  assert.deepEqual({ ...RV_GUEST_TRIAL_LIMITS }, trial);
  assert.equal(agent.canonicalJson(agent.RV_TRIAL_LIMITS), agent.canonicalJson(trial));
  // Workload: the WP3 identity, digest and size, also the actual file.
  assert.deepEqual({ ...agent.RV_WORKLOAD }, { ...RV_GUEST_WORKLOAD });
  assert.equal(RV_GUEST_WORKLOAD.sha256, RUNTIME_VALIDATION_WORKLOAD.sha256);
  assert.equal(RV_GUEST_WORKLOAD.size, fs.statSync(path.join(repositoryRoot, RUNTIME_VALIDATION_WORKLOAD.path)).size);
  assert.deepEqual([...agent.RV_INVOCATION.argv], [...RV_GUEST_INVOCATION.argv]);
  assert.deepEqual(agent.RV_INVOCATION.env, {});
  // The control plan is the same on both sides and carries the approved values.
  assert.equal(agent.canonicalJson(PLAN.map((c) => ({ ...c }))), agent.canonicalJson(runtimeValidationControlPlan().map((c) => ({ ...c }))));
  const want = { 'cgroup.cpu.max': '100000 100000', 'cgroup.memory.max': String(512 * 1024 * 1024), 'cgroup.memory.swap.max': '0', 'cgroup.memory.oom.group': '1', 'cgroup.pids.max': '128',
    'tmpfs.bytes': String(64 * 1024 * 1024), 'netns.links': 'lo', 'netns.routes': '', 'nft.egress.packets': '0', 'run.wallMs': '5000', 'run.graceMs': '1000', 'run.stdoutBytes': '65536', 'run.stderrBytes': '65536' };
  for (const [k, v] of Object.entries(want)) assert.equal(GOOD_READBACK[k], v, k);
  assert.equal(agent.rvControlPlan({ ...REQUEST.limits, pids: 129 }), undefined);
  assert.equal(buildRuntimeValidationAgentRequest('Bad Id').ok, false);
});

test('WP4 missing or modified limits, an invalid workload digest and non-canonical requests are refused by the Agent', () => {
  for (const k of Object.keys(agent.RV_TRIAL_LIMITS)) {
    for (const d of [-1, 1]) {
      const r = requestObject();
      r.limits[k] += d;
      assert.ok(agent.validateRvRequest(r).includes('rv_limits_not_stage2b_approved'), `${k}${d}`);
    }
    const r = requestObject();
    delete r.limits[k];
    assert.ok(agent.validateRvRequest(r).includes('rv_limits_not_stage2b_approved'), `missing ${k}`);
  }
  for (const [k, v] of [['sha256', '0'.repeat(64)], ['size', 4146], ['guestPath', '/phantom/app/workload.mjs'], ['id', 'phantom-repro/other']] as const) {
    const r = requestObject();
    r.workload[k] = v;
    assert.ok(agent.validateRvRequest(r).includes('rv_workload_not_reviewed'), k);
  }
  const r = requestObject();
  r.network = 'allow';
  assert.ok(agent.validateRvRequest(r).includes('network_not_deny'));
  assert.ok(!agent.parseRvRequest(enc.encode(JSON.stringify(requestObject(), null, 1))).ok);
  assert.ok(!agent.parseRvRequest(new Uint8Array()).ok);
});

test('WP4 Candidate, reference and arbitrary executable requests are refused; the Agent serves RUNTIME_VALIDATION_1VM only', () => {
  for (const extra of [{ bundleEntries: [] }, { cell: 'P1' }, { scenario: {} }, { invocation: { argv: ['/bin/sh', '-c', 'id'], cwd: '/', env: {} } }, { bundleDigest: 'sha256:00' }]) {
    const v = { ...requestObject(), ...extra };
    assert.deepEqual(agent.validateRvRequest(v), ['candidate_or_reference_request_refused'], JSON.stringify(extra));
    assert.ok(!agent.parseRvRequest(canonicalBytes(v)).ok);
  }
  for (const op of ['CANDIDATE_RUN', 'B2_SMOKE_1VM', 'reference']) assert.ok(agent.validateRvRequest({ ...requestObject(), operation: op }).includes('rv_operation_not_runtime_validation'), op);
  assert.ok(agent.validateRvRequest({ ...requestObject(), format: agent.AGENT_REQUEST_FORMAT }).includes('rv_request_format_unsupported'));
  // main.ts: still disabled first; when enabled, a non-RV request is refused before the Candidate parser is reached.
  assert.match(MAIN, /^export const AGENT_EXECUTION_ENABLED = false;$/m);
  assert.match(MAIN, /^export const CANDIDATE_REQUESTS_ACCEPTED = false;$/m);
  const gate = MAIN.indexOf('if (!AGENT_EXECUTION_ENABLED)');
  const rv = MAIN.indexOf('if (rv !== undefined && rv.ok) return rvMain(op, requestPath, rv.request, rv.digest);');
  const refuse = MAIN.indexOf('if (!CANDIDATE_REQUESTS_ACCEPTED) {');
  const candidate = MAIN.indexOf('const parsed = bytes === undefined ? undefined : parseRequest(new Uint8Array(bytes));');
  assert.ok(gate > 0 && gate < rv && rv < refuse && refuse < candidate);
  // The RV run uses the fixed invocation, never a request field; unit-init.sh accepts exactly that pair with an empty
  // environment and the workload read-only.
  assert.ok(MAIN.includes('await runTrial({ trialId: r.trialId, limits: r.limits, invocation: { argv: RV_INVOCATION.argv } }, st);'));
  for (const s of [`[ "$1" = /opt/phantom/node/bin/node ] && [ "$2" = ${RV_GUEST_WORKLOAD.guestPath} ] || exit 70`, 'mount -o remount,bind,ro /phantom/rv', '--bounding-set=-all env -i "$@"'])
    assert.ok(INIT.includes(s), s);
});

test('WP4 correct controls: a full read-back equal to the approved plan verifies on both sides', () => {
  const g = agent.verifyRvControls(PLAN, GOOD_READBACK);
  const h = checkRuntimeValidationControls(GOOD_READBACK);
  assert.ok(g.verified && h.verified && g.rules.length === 0 && h.rules.length === 0);
  assert.ok(h.controls.every((c) => c.status === 'VERIFIED'));
  const a = assess(respond(facts()));
  assert.equal(a.status, 'CONTROLS_AND_WORKLOAD_VERIFIED', a.rules.join());
  assert.equal(a.workloadOutcome, 'SUCCESS');
  assert.equal(a.guestAuthority, 'TEST_DOUBLE');
  assert.equal(a.productionEvidence, false);
  // Measured usage is reported apart from the configured limits and never replaces them.
  assert.deepEqual(a.measured, facts().measured);
  assert.deepEqual({ ...a.configured }, { ...RV_GUEST_TRIAL_LIMITS });
});

test('WP4 missing cgroup controls, read-back mismatches and network namespace failures are never verified', () => {
  const cases: [Record<string, string | undefined>, string][] = [
    [{ 'cgroup.pids.max': undefined }, 'control_unverifiable:cgroup.pids.max'],
    [{ 'cgroup.cpu.max': undefined }, 'control_unverifiable:cgroup.cpu.max'],
    [{ 'cgroup.controllers': 'cpu memory' }, 'control_mismatch:cgroup.controllers'],
    [{ 'cgroup.memory.max': 'max' }, 'control_mismatch:cgroup.memory.max'],
    [{ 'cgroup.memory.swap.max': 'max' }, 'control_mismatch:cgroup.memory.swap.max'],
    [{ 'cgroup.cpu.max': 'max 100000' }, 'control_mismatch:cgroup.cpu.max'],
    [{ 'tmpfs.type': 'ef53' }, 'control_mismatch:tmpfs.type'],
    [{ 'tmpfs.bytes': String(128 * 1024 * 1024) }, 'control_mismatch:tmpfs.bytes'],
    [{ 'netns.links': 'd0,lo' }, 'control_mismatch:netns.links'],
    [{ 'netns.links': 'eth0,lo' }, 'control_mismatch:netns.links'],
    [{ 'netns.lo': 'DOWN' }, 'control_mismatch:netns.lo'],
    [{ 'netns.routes': 'default dev d0' }, 'control_mismatch:netns.routes'],
    [{ 'netns.routes': undefined }, 'control_unverifiable:netns.routes'],
    [{ 'nft.ruleset': 'other' }, 'control_mismatch:nft.ruleset'],
    [{ 'nft.egress.packets': '3' }, 'control_mismatch:nft.egress.packets'],
    [{ 'run.wallMs': '6000' }, 'control_mismatch:run.wallMs'],
    [{ 'run.stdoutBytes': '1048576' }, 'control_mismatch:run.stdoutBytes'],
  ];
  for (const [change, rule] of cases) {
    const observed: Record<string, string> = { ...GOOD_READBACK };
    for (const [k, v] of Object.entries(change)) { if (v === undefined) delete observed[k]; else observed[k] = v; }
    for (const r of [agent.verifyRvControls(PLAN, observed), checkRuntimeValidationControls(observed)]) assert.ok(!r.verified && r.rules.includes(rule), `${rule}: ${r.rules.join()}`);
    // Before the run or after it: either refuses the assessment.
    for (const f of [facts({ controlsBeforeRun: observed }), facts({ controlsAfterRun: observed })]) {
      const a = assess(respond(f));
      assert.equal(a.status, 'NOT_VERIFIED', rule);
      assert.ok(a.rules.some((x) => x.startsWith('controls_not_verified_')), rule);
    }
  }
  assert.ok(!checkRuntimeValidationControls({ ...GOOD_READBACK, 'extra.control': '1' }).verified);
  assert.ok(!checkRuntimeValidationControls(undefined).verified);
  assert.ok(!agent.verifyRvControls(undefined, GOOD_READBACK).verified);
});

test('WP4 the egress table read-back recognizes exactly the loaded drop table', () => {
  const good = { nftables: [{ metainfo: { version: '1.1.1' } }, { table: { family: 'inet', name: 'phantom', handle: 1 } }, { counter: { family: 'inet', name: 'egress', table: 'phantom', handle: 2, packets: 0, bytes: 0 } },
    { chain: { family: 'inet', table: 'phantom', name: 'out', handle: 3, type: 'filter', hook: 'output', prio: 0, policy: 'accept' } },
    { rule: { family: 'inet', table: 'phantom', chain: 'out', handle: 4, expr: [{ match: { op: '==', left: { meta: { key: 'oifname' } }, right: 'lo' } }, { accept: null }] } },
    { rule: { family: 'inet', table: 'phantom', chain: 'out', handle: 5, expr: [{ counter: 'egress' }, { drop: null }] } }] };
  assert.equal(agent.nftRulesetIsPhantomEgressDrop(good), true);
  const variants = [
    (j: any) => { j.nftables[3].chain.hook = 'input'; },
    (j: any) => { j.nftables[3].chain.policy = 'drop'; },
    (j: any) => { j.nftables.pop(); },
    (j: any) => { j.nftables.push({ rule: { family: 'inet', table: 'phantom', chain: 'out', handle: 6, expr: [{ accept: null }] } }); },
    (j: any) => { j.nftables[4].rule.expr[1] = { drop: null }; },
    (j: any) => { j.nftables.splice(2, 1); },
    (j: any) => { j.nftables.push({ table: { family: 'ip', name: 'other', handle: 9 } }); },
    (j: any) => { j.nftables[5].rule.expr = [{ drop: null }]; },
  ];
  for (const v of variants) { const j = structuredClone(good); v(j); assert.equal(agent.nftRulesetIsPhantomEgressDrop(j), false); }
  for (const x of [undefined, {}, { nftables: {} }, []]) assert.equal(agent.nftRulesetIsPhantomEgressDrop(x), false);
});

test('WP4 timeout, cancellation and output truncation never assess as verified; the WP3 outcome contract decides the workload', () => {
  const timeout = assess(respond(facts({ events: { timedOut: true, cancelled: false, outputLimitHit: false }, exit: { kind: 'signaled', signal: 'SIGKILL' } })));
  assert.ok(timeout.status === 'NOT_VERIFIED' && timeout.workloadOutcome === 'TIMEOUT');
  const cancelled = assess(respond(facts({ events: { timedOut: false, cancelled: true, outputLimitHit: false }, exit: { kind: 'signaled', signal: 'SIGTERM' } })));
  assert.ok(cancelled.status === 'NOT_VERIFIED' && cancelled.workloadOutcome === 'CANCELLED');
  const big = new Uint8Array(70_000).fill(65);
  const truncated = assess(respond(facts({ stdout: { kept: big, observedBytes: big.length }, events: { timedOut: false, cancelled: false, outputLimitHit: true } })));
  assert.ok(truncated.status === 'NOT_VERIFIED' && truncated.workloadOutcome === 'INVALID');
  const fail = enc.encode(`${JSON.stringify({ format: 'phantom-repro/runtime-validation-workload-result/v1', workload: RUNTIME_VALIDATION_WORKLOAD.id, status: 'FAIL', phases: {}, failures: ['network_interfaces_not_loopback_only'] })}\n`);
  const failed = assess(respond(facts({ exit: { kind: 'exited', code: 1 }, stdout: { kept: fail, observedBytes: fail.length } })));
  assert.ok(failed.status === 'NOT_VERIFIED' && failed.workloadOutcome === 'FAILURE');
  const stderr = assess(respond(facts({ stderr: { kept: enc.encode('warning'), observedBytes: 7 } })));
  assert.ok(stderr.status === 'NOT_VERIFIED' && stderr.workloadOutcome === 'INVALID');
  const notRun = assess(respond(facts({ started: false })));
  assert.ok(notRun.status === 'NOT_VERIFIED' && notRun.workloadOutcome === 'NOT_RUN');
  // The run loop's timeout, grace, cancellation and output limits are the ones read back (run.*) and come from the
  // validated limits; the timer starts after the child (existing Agent run loop, reused for RV).
  for (const s of ['}, r.limits.trialWallMs);', '}, r.limits.graceMs);', "process.once('SIGTERM', onCancel);", 'if (out.observed > out.limit) overflow();', ['fs.write', "FileSync(`${cg}/cgroup.kill`, '1')"].join('')]) assert.ok(MAIN.includes(s), s);
});

test('WP4 fail-closed recovery and cleanup: forged statuses, foreign responses, unremoved units and unauthorized guests never verify', () => {
  // A response whose controls claim VERIFIED but whose observed values differ: the Controller recomputes and refuses.
  const forged = JSON.parse(respond(facts({ controlsAfterRun: { ...GOOD_READBACK, 'cgroup.memory.max': 'max' } })));
  forged.controls.afterRun.verified = true;
  forged.controls.afterRun.rules = [];
  for (const c of forged.controls.afterRun.controls) c.status = 'VERIFIED';
  const f = assess(`${JSON.stringify(forged)}\n`);
  // WP4-P1: the contradiction is refused at parse (the guest's status is never a result).
  assert.ok(f.status === 'NOT_VERIFIED' && f.rules[0] === 'after_run_control_status_contradicts_observation', f.rules.join());
  // A changed configured plan, another trial or request, a broken frame or schema: refused at parse.
  const plan = JSON.parse(respond(facts()));
  plan.controls.configured[0].expected = 'max 100000';
  for (const [text, rule] of [[`${JSON.stringify(plan)}\n`, 'configured_controls_not_approved_plan'], [respond(facts()).replace(TRIAL, 'rv-2-trial-0'), 'response_not_for_request'],
    [respond(facts()).trimEnd(), 'response_framing_invalid'], [`${respond(facts())}${respond(facts())}`, 'response_framing_invalid'], ['{}\n', 'response_schema_invalid']] as const) {
    const p = parseRuntimeValidationAgentResponse(text, { trialId: TRIAL, requestDigest: built.digest });
    assert.ok(!p.ok && p.rules[0] === rule, `${rule}: ${JSON.stringify(p)}`);
    assert.equal(assessRuntimeValidationTrial(registerTestRuntimeValidationGuest({}), p).status, 'NOT_VERIFIED');
  }
  // A stream whose counts disagree with its bytes is refused.
  const lie = JSON.parse(respond(facts()));
  lie.stdout.observedBytes = 1;
  assert.ok(!parseRuntimeValidationAgentResponse(`${JSON.stringify(lie)}\n`, { trialId: TRIAL, requestDigest: built.digest }).ok);
  // Cleanup failure, unverified runtime or workload: not verified.
  for (const [over, rule] of [[{ unitRemoved: false }, 'unit_not_removed'], [{ runtimeVerified: false }, 'runtime_not_verified'], [{ workloadVerified: false }, 'workload_not_verified']] as const) {
    const a = assess(respond(facts(over)));
    assert.ok(a.status === 'NOT_VERIFIED' && a.rules.includes(rule), rule);
  }
  // A guest that is not a registered test double (a look-alike object) has no authority; no guest is ever production.
  const plain = assess(respond(facts()), {});
  assert.ok(plain.status === 'NOT_VERIFIED' && plain.guestAuthority === 'NONE' && plain.rules.includes('guest_not_authorized'));
  assert.equal(runtimeValidationGuestAuthorityOf({}), undefined);
  // The Agent's cleanup reads the controls back and the measured usage before it removes the unit.
  const cleanup = MAIN.slice(MAIN.indexOf("    case 'cleanup-unit': {\n      const after = readRvControls(r);"));
  const removedAt = cleanup.indexOf('const removed = cleanupUnit(r);');
  assert.ok(cleanup.indexOf('const after = readRvControls(r);') >= 0 && cleanup.indexOf('const measured = rvMeasured(r);') > 0 && removedAt > cleanup.indexOf('const measured = rvMeasured(r);'));
  // The run re-reads the controls right before the start and refuses on any difference.
  const run = MAIN.slice(MAIN.indexOf('const now = readRvControls(r);'));
  const refuseChanged = run.indexOf("if (!v.verified) return reply(false, ['controls_changed_before_run', ...v.rules]);");
  assert.ok(refuseChanged > 0 && refuseChanged < run.indexOf('await runTrial('));
});

test('WP4 boundaries: no src module imports the Agent; only src/testing/ registers guest test doubles; the production entry is REFUSED', () => {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(path.resolve(here, '../src')).filter((x) => x.endsWith('.ts'))) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!/from '\.\.?\/(\.\.\/)?guest-agent\//.test(text), f);
    if (/recordTestRuntimeValidationGuest\(/.test(text)) assert.ok(f.endsWith('runtime-validation-guest.ts') || f.includes(`${path.sep}testing${path.sep}`), f);
  }
  const guest = fs.readFileSync(path.resolve(here, '../src/runtime-validation-guest.ts'), 'utf8');
  assert.ok(guest.includes('productionEvidence: false as const') && !/'APPROVED'/.test(guest));
  // The protocol stays self-contained and pure.
  const protocol = fs.readFileSync(path.join(agentDir, 'protocol.ts'), 'utf8');
  assert.deepEqual([...protocol.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]), ['node:crypto']);
  assert.deepEqual(executeRuntimeValidation({}).result, 'REFUSED');
});

// --- WP4-P1 response integrity -------------------------------------------------------------------------------------------

// A response whose before-run or after-run report was edited by `edit` (on the parsed JSON).
function edited(which: 'beforeRun' | 'afterRun', edit: (report: any) => void, f: agent.RvTrialFacts = facts()): string {
  const j = JSON.parse(respond(f));
  edit(j.controls[which]);
  return `${JSON.stringify(j)}\n`;
}
const parseText = (text: string) => parseRuntimeValidationAgentResponse(text, { trialId: TRIAL, requestDigest: built.digest });
const refusedWith = (text: string, rule: string) => {
  const p = parseText(text);
  assert.ok(!p.ok && p.rules[0] === rule, `${rule}: ${JSON.stringify(p)}`);
  const a = assessRuntimeValidationTrial(registerTestRuntimeValidationGuest({}), p);
  assert.ok(a.status === 'NOT_VERIFIED' && a.workloadOutcome === 'NOT_RUN');
};

test('WP4-P1 a valid complete response parses; every planned control appears exactly once and verifies', () => {
  const p = parseText(respond(facts()));
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.deepEqual({ ...p.response.controlsBeforeRun }, GOOD_READBACK);
  assert.deepEqual({ ...p.response.controlsAfterRun }, GOOD_READBACK);
  assert.equal(assessRuntimeValidationTrial(registerTestRuntimeValidationGuest({}), p).status, 'CONTROLS_AND_WORKLOAD_VERIFIED');
  const report = JSON.parse(respond(facts())).controls.beforeRun;
  assert.ok(parseRuntimeValidationControlReport(report).ok);
  assert.equal(report.controls.length, PLAN.length);
});

test('WP4-P1 duplicate control names are refused, with conflicting or identical observations', () => {
  for (const which of ['beforeRun', 'afterRun'] as const) {
    // Conflicting: a second, good entry after a bad one (an overwrite would have hidden the mismatch).
    const conflicting = edited(which, (r) => {
      const i = r.controls.findIndex((c: any) => c.name === 'cgroup.memory.max');
      r.controls[i] = { ...r.controls[i], observed: 'max', status: 'MISMATCH' };
      r.controls.push({ ...r.controls[i], observed: String(512 * 1024 * 1024), status: 'VERIFIED' });
    });
    refusedWith(conflicting, `${which === 'beforeRun' ? 'before' : 'after'}_run_control_entry_duplicated`);
    // Identical duplicate: still refused.
    const identical = edited(which, (r) => { r.controls.push({ ...r.controls[0] }); });
    refusedWith(identical, `${which === 'beforeRun' ? 'before' : 'after'}_run_control_entry_duplicated`);
    // A duplicate that replaces another control (same count, one name twice, one missing).
    const replaced = edited(which, (r) => { r.controls[1] = { ...r.controls[0] }; });
    refusedWith(replaced, `${which === 'beforeRun' ? 'before' : 'after'}_run_control_entry_duplicated`);
  }
});

test('WP4-P1 missing, unexpected, reordered and malformed control entries are refused', () => {
  refusedWith(edited('beforeRun', (r) => { r.controls = r.controls.filter((c: any) => c.name !== 'netns.routes'); }), 'before_run_control_entry_missing');
  refusedWith(edited('afterRun', (r) => { r.controls = r.controls.filter((c: any) => c.name !== 'nft.egress.packets'); }), 'after_run_control_entry_missing');
  refusedWith(edited('beforeRun', (r) => { r.controls.push({ name: 'extra.control', expected: '1', observed: '1', status: 'VERIFIED' }); }), 'before_run_control_entry_unexpected');
  refusedWith(edited('beforeRun', (r) => { [r.controls[0], r.controls[1]] = [r.controls[1], r.controls[0]]; }), 'before_run_control_entry_order_invalid');
  refusedWith(edited('beforeRun', (r) => { r.controls[0].expected = 'max 100000'; }), 'before_run_control_entry_expected_not_plan');
  const malformed: [(r: any) => void, string][] = [
    [(r) => { r.controls[0] = 'cgroup.cpu.max=100000 100000'; }, 'control_entry_malformed'],
    [(r) => { r.controls[0] = null; }, 'control_entry_malformed'],
    [(r) => { delete r.controls[0].status; }, 'control_entry_malformed'],
    [(r) => { r.controls[0].extra = true; }, 'control_entry_malformed'],
    [(r) => { r.controls[0].observed = 100000; }, 'control_entry_malformed'],
    [(r) => { r.controls[0].observed = ['100000 100000']; }, 'control_entry_malformed'],
    [(r) => { r.controls[0].observed = 'x'.repeat(5000); }, 'control_entry_malformed'],
    [(r) => { r.controls[0].status = 'OK'; }, 'control_entry_malformed'],
    [(r) => { r.controls[0].name = 7; }, 'control_entry_malformed'],
    [(r) => { r.controls = {}; }, 'control_report_schema_invalid'],
    [(r) => { r.verified = 'true'; }, 'control_report_schema_invalid'],
    [(r) => { delete r.rules; }, 'control_report_schema_invalid'],
    [(r) => { r.extra = 1; }, 'control_report_schema_invalid'],
  ];
  for (const [edit, rule] of malformed) refusedWith(edited('afterRun', edit), `after_run_${rule}`);
  for (const bad of [null, [], 'VERIFIED', { verified: true }]) {
    const j = JSON.parse(respond(facts()));
    j.controls.beforeRun = bad;
    refusedWith(`${JSON.stringify(j)}\n`, 'before_run_control_report_schema_invalid');
  }
});

test('WP4-P1 forged VERIFIED statuses and null / mistyped observations never verify; the Controller recomputes every status', () => {
  // Forged status on a mismatching observation.
  refusedWith(edited('beforeRun', (r) => { const c = r.controls.find((x: any) => x.name === 'cgroup.memory.max'); c.observed = 'max'; c.status = 'VERIFIED'; }), 'before_run_control_status_contradicts_observation');
  // Forged status on a missing observation (null).
  refusedWith(edited('afterRun', (r) => { const c = r.controls.find((x: any) => x.name === 'nft.ruleset'); c.observed = null; c.status = 'VERIFIED'; }), 'after_run_control_status_contradicts_observation');
  // A consistent entry-level report but a forged report-level verified flag.
  const missing = { ...GOOD_READBACK } as Record<string, string>;
  delete missing['cgroup.pids.max'];
  refusedWith(edited('beforeRun', (r) => { r.verified = true; r.rules = []; }, facts({ controlsBeforeRun: missing })), 'before_run_control_verified_contradicts_observation');
  // A guest that understates (claims MISMATCH for a good value) is also contradictory, not a quiet pass or fail.
  refusedWith(edited('afterRun', (r) => { r.controls[0].status = 'MISMATCH'; }), 'after_run_control_status_contradicts_observation');
  // Honest null observations parse but stay UNVERIFIABLE: the assessment is NOT_VERIFIED.
  const p = parseText(respond(facts({ controlsAfterRun: missing })));
  assert.ok(p.ok);
  const a = assessRuntimeValidationTrial(registerTestRuntimeValidationGuest({}), p);
  assert.ok(a.status === 'NOT_VERIFIED' && a.controlsAfterRun.controls.find((c) => c.name === 'cgroup.pids.max')!.status === 'UNVERIFIABLE');
  // The Controller never reads the guest's statuses into its result: Object.fromEntries is not used on guest data.
  const guest = fs.readFileSync(path.resolve(here, '../src/runtime-validation-guest.ts'), 'utf8');
  assert.ok(!guest.includes('Object.fromEntries'));
});
