// Stage 2A Final Closure (WP1-WP5), non-executing: the guest Agent protocol (guest-agent/protocol.ts) against the
// Controller's request builder and response parsers, the strace engagement observer over synthetic trace text, the
// Candidate executor behind the B2 Controller + Ledger + LimaBackend with fake Lima and fake transfer transports, and
// the chain Generator -> handoff -> bundles -> plan -> executor requests -> Agent protocol -> synthetic responses ->
// RunRecords. No VM, guest, Agent, Candidate or reference program is run; every response is built from test data by the
// Agent's pure protocol builders. Fixture artifacts are written only into fresh OS temporary directories (support).
import assert from 'node:assert/strict';
import { createHash, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CELLS, validateRunRecord, type Cell } from '@phantom-repro/verifier-core';
import * as agent from '../guest-agent/protocol.ts';
import { ENGAGEMENT_REASONS, STRACE_ARGUMENTS, engagementRecordForStage2A, observeEngagement, parseStraceText, type ObserverFacts } from '../src/candidate-engagement.ts';
import { CandidateGuestAgent, bundleContents, checkExecutorInput, createCandidateGuestAgent, type CandidateExecutorInput, type StagingWriter, type TransferTransport } from '../src/candidate-executor.ts';
import { readGuestAgentTree } from '../src/code-integrity.ts';
import { AGENT_OPERATION_RESPONSE_FORMAT, AGENT_REQUEST_FORMAT, AGENT_RESPONSE_FORMAT, MAX_TRACE_BYTES, parseAgentOperationResponse, parseAgentResponse } from '../src/candidate-guest-agent.ts';
import { GUEST_NODE_BINARY, GUEST_SCENARIO_PATH, INVOCATION_ENV, SAFE_ARG, validateInvocation } from '../src/candidate-invocation.ts';
import { AGENT_OPERATIONS, GUEST_AGENT_PATH, argvIsShellInert, buildAgentCommand, buildCopyInCommand, guestStageDir, type TransferCommand } from '../src/candidate-lima-transfer.ts';
import { CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, candidateAuthorizationSigningBytes } from '../src/candidate-run-authorization.ts';
import { assembleSyntheticTrialRecords, executeCandidateRun, type PlannedTrial } from '../src/candidate-run-orchestrator.ts';
import { LimaBackend, REAL_EXECUTION_ENABLED, vmNameFor, type RunReport } from '../src/index.ts';
import { LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, type GuestAgent } from '../src/lima-backend.ts';
import { NODE_RUNTIME_PIN } from '../src/runtime-pin.ts';
import { createCandidateGuestAgentForTests, type TestAuthorization } from '../src/testing/candidate-executor-for-tests.ts';
import { startRunForTests } from '../src/testing/controller-for-tests.ts';
import { MemoryLedgerStore } from '../src/testing/test-ledger-stores.ts';
import { LIMITS, RUN_ID, TX, bundles, plan, recordBinding, repositoryRoot, type Bundles } from './support/candidate-fixtures.ts';
import { syntheticPolicy } from './support/fixtures.ts';
import { HOUR, NOW, testKey } from './support/hardening-fixtures.ts';
import { CONTEXT, FakeConfigWriter, FakeLimaTransport, PASSING_HOST_CHECKS } from './support/lima-fakes.ts';
import { FakeCancellation, FakeClock, verifiedSyntheticRuntime } from './support/p1bd-fixtures.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const agentDir = path.resolve(here, '../guest-agent');
const enc = new TextEncoder();
const dec = new TextDecoder();
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const STDOUT = '{"obs-threw":false,"obs-count":7,"obs-status":"ok"}\n';

// --- the Agent's view of a trial (pure protocol builders; facts are test data) --------------------------------------

const EVENTS = Object.freeze({ cancelled: false, diskFull: false, egressAttempts: 0, oomKilled: false, outputLimitHit: false, pidsLimitHit: false, timedOut: false });
const stream = (s: string) => ({ kept: enc.encode(s), observedBytes: enc.encode(s).length });
function depFile(req: agent.AgentRequest): string {
  return req.bundleEntries.find((e) => e.type === 'file' && e.origin === 'dependency')!.guestPath;
}
function traceFor(req: agent.AgentRequest, opts: { engage?: boolean } = {}): string {
  const lines = [
    `100 execve("${GUEST_NODE_BINARY}", ["${GUEST_NODE_BINARY}", "${req.invocation.argv[1]}", "${GUEST_SCENARIO_PATH}"], 0xffffd0c8 /* 5 vars */) = 0`,
    '100 openat(AT_FDCWD</phantom/app>, "/etc/ld.so.cache", O_RDONLY|O_CLOEXEC) = 3</etc/ld.so.cache>',
    `100 openat(AT_FDCWD</phantom/app>, "${req.invocation.argv[1]}", O_RDONLY|O_CLOEXEC) = 18<${req.invocation.argv[1]}>`,
    '101 openat(AT_FDCWD</phantom/app>, "/phantom/app/package.json", O_RDONLY|O_CLOEXEC <unfinished ...>',
    '101 <... openat resumed>)                 = -1 ENOENT (No such file or directory)',
    ...(opts.engage === false ? [] : [`100 openat(AT_FDCWD</phantom/app>, "${depFile(req)}", O_RDONLY|O_CLOEXEC) = 21<${depFile(req)}>`]),
    '101 +++ exited with 0 +++',
    '100 +++ exited with 0 +++',
  ];
  return `${lines.join('\n')}\n`;
}
function facts(req: agent.AgentRequest, over: Partial<agent.TrialFacts> = {}): agent.TrialFacts {
  return {
    bundleVerified: true, runtimeVerified: true, scenarioVerified: true, networkDenyVerified: true, started: true, exit: { kind: 'exited', code: 0 },
    stdout: stream(STDOUT), stderr: stream(''), events: EVENTS,
    engagement: { method: 'strace', available: true, started: true, exitClean: true, trace: stream(traceFor(req)) }, unitRemoved: true, ...over,
  };
}
const asAgentRequest = (t: PlannedTrial) => t.agentRequest as unknown as agent.AgentRequest;

// --- WP1: Agent request / response compatibility ---------------------------------------------------------------------

test('WP1 the Agent accepts every Controller request byte for byte with the same digest, and the constants agree', (t) => {
  const { p } = plan(t);
  assert.equal(p.trials.length, 24);
  for (const tr of p.trials) {
    const r = agent.parseRequest(tr.agentRequestBytes);
    assert.ok(r.ok, `${tr.trialId}: ${JSON.stringify(!r.ok && r.rules)}`);
    if (r.ok) assert.equal(r.digest, tr.agentRequestDigest);
  }
  assert.equal(agent.AGENT_REQUEST_FORMAT, AGENT_REQUEST_FORMAT);
  assert.equal(agent.AGENT_RESPONSE_FORMAT, AGENT_RESPONSE_FORMAT);
  assert.equal(agent.AGENT_OPERATION_RESPONSE_FORMAT, AGENT_OPERATION_RESPONSE_FORMAT);
  assert.deepEqual([...agent.AGENT_OPERATIONS], [...AGENT_OPERATIONS]);
  assert.equal(agent.GUEST_ROOTS.node, GUEST_NODE_BINARY);
  assert.equal(agent.GUEST_ROOTS.scenario, GUEST_SCENARIO_PATH);
  assert.equal(agent.stageDir('trial-x'), guestStageDir('trial-x'));
  assert.deepEqual(agent.INVOCATION_ENV, INVOCATION_ENV);
  assert.equal(agent.SAFE_ARG.source, SAFE_ARG.source);
  assert.equal(agent.MAX_TRACE_BYTES, MAX_TRACE_BYTES);
  assert.equal(agent.RUNTIME_IDENTITY.version, `v${NODE_RUNTIME_PIN.version}`);
  // The staged file names the Agent reads are the plan's staged files.
  const tr = p.trials[0]!;
  const files = tr.agentRequest.bundleEntries.filter((e) => e.type === 'file').length;
  // Host <stagingRoot>/<trialId>/<x> lands at /tmp/phantom-stage-<trialId>/<x> (one recursive copy).
  const guestOf = (rel: string) => `${guestStageDir(tr.trialId)}/${rel.slice(tr.trialId.length + 1)}`;
  assert.deepEqual(tr.stagedFiles.slice(0, files).map(guestOf), Array.from({ length: files }, (_, i) => agent.stagedFilePath(tr.trialId, i)));
  assert.equal(guestOf(tr.stagedFiles[files]!), agent.stagedScenarioPath(tr.trialId));
  assert.equal(guestOf(tr.stagedFiles[files + 1]!), agent.stagedRequestPath(tr.trialId));
});

test('WP1 / WP4 the Agent refuses non-canonical, extended, traversing, injected, substituted and unbounded requests', (t) => {
  const { p } = plan(t);
  const tr = p.trials.find((x) => x.cell === 'P1')!;
  const base = JSON.parse(dec.decode(tr.agentRequestBytes)) as Record<string, any>;
  const bytesOf = (v: unknown) => enc.encode(`${agent.canonicalJson(v)}\n`);
  const rulesOf = (b: Uint8Array) => { const r = agent.parseRequest(b); return r.ok ? [] : r.rules; };
  const mutate = (f: (r: Record<string, any>) => void) => { const c = structuredClone(base); f(c); return bytesOf(c); };
  assert.deepEqual(rulesOf(Uint8Array.from([0xef, 0xbb, 0xbf, ...tr.agentRequestBytes])), ['request_not_json']);
  assert.deepEqual(rulesOf(enc.encode(`${JSON.stringify(base, null, 1)}\n`)), ['request_not_canonical']);
  assert.deepEqual(rulesOf(tr.agentRequestBytes.subarray(0, tr.agentRequestBytes.length - 1)), ['request_not_canonical']);
  assert.deepEqual(rulesOf(tr.agentRequestBytes.subarray(0, 100)), ['request_not_json']);
  assert.deepEqual(rulesOf(new Uint8Array()), ['request_size_invalid']);
  assert.deepEqual(rulesOf(Uint8Array.from([0xff, 0xfe])), ['request_not_utf8']);
  const cases: [string, Uint8Array, string][] = [
    ['extra field', mutate((r) => { r.verdict = 'PASS'; }), 'request_schema_invalid'],
    ['format version', mutate((r) => { r.format = 'phantom-repro/guest-agent-request/v2'; }), 'request_format_unsupported'],
    ['traversal in a bundle path', mutate((r) => { r.bundleEntries[1].guestPath = '/phantom/app/../../etc'; }), 'bundle_entry_invalid'],
    ['bundle path outside the roots', mutate((r) => { r.bundleEntries[1].guestPath = '/etc/cron.d/x'; }), 'bundle_entry_invalid'],
    ['writable mode', mutate((r) => { r.bundleEntries.find((e: any) => e.type === 'file').mode = 0o666; }), 'bundle_entry_invalid'],
    ['argument injection in argv', mutate((r) => { r.invocation.argv[1] = '/phantom/app/x.mjs;id'; }), 'invocation_argv_invalid'],
    ['command substitution in argv', mutate((r) => { r.invocation.argv[2] = '$(id)'; }), 'invocation_argv_invalid'],
    ['extra argv element', mutate((r) => { r.invocation.argv.push('--inspect'); }), 'invocation_argv_invalid'],
    ['entry not in the bundle (substitution)', mutate((r) => { r.invocation.argv[1] = '/phantom/app/other.mjs'; }), 'invocation_argv_invalid'],
    ['another runtime binary', mutate((r) => { r.invocation.argv[0] = '/usr/bin/node'; }), 'invocation_argv_invalid'],
    ['unexpected environment variable', mutate((r) => { r.invocation.env.LD_PRELOAD = '/tmp/x.so'; }), 'invocation_env_invalid'],
    ['NODE_OPTIONS', mutate((r) => { r.invocation.env.NODE_OPTIONS = '--require=/tmp/x'; }), 'invocation_env_invalid'],
    ['cwd', mutate((r) => { r.invocation.cwd = '/'; }), 'invocation_cwd_invalid'],
    ['scenario elsewhere', mutate((r) => { r.scenario.guestPath = '/tmp/scenario.json'; }), 'scenario_invalid'],
    ['network allowed', mutate((r) => { r.network = 'allow'; }), 'network_not_deny'],
    ['trial wall above the measured bound', mutate((r) => { r.limits.trialWallMs = 60000; }), 'limits_invalid'],
    ['memory not above disk', mutate((r) => { r.limits.memoryMiB = r.limits.diskMiB; }), 'limits_invalid'],
    ['trial id with a slash', mutate((r) => { r.trialId = '../x'; }), 'trial_id_invalid'],
    ['unknown cell', mutate((r) => { r.cell = 'X0'; }), 'cell_invalid'],
  ];
  for (const [name, bytes, rule] of cases) assert.ok(rulesOf(bytes).includes(rule), `${name}: ${JSON.stringify(rulesOf(bytes))}`);
  // The Controller refuses the same invocation shapes before a request exists (defence on both sides).
  const files = tr.agentRequest.bundleEntries.filter((e) => e.type === 'file').map((e) => e.guestPath);
  assert.ok(validateInvocation({ ...tr.agentRequest.invocation, env: { ...INVOCATION_ENV, LD_PRELOAD: '/tmp/x.so' } }, files).length > 0);
  assert.ok(validateInvocation({ ...tr.agentRequest.invocation, argv: [GUEST_NODE_BINARY, '/phantom/app/x;id', GUEST_SCENARIO_PATH] }, files).length > 0);
});

test('WP1 Agent trial responses parse in the Controller; streams are bounded and separate; a target that did not start has no output', (t) => {
  const { p } = plan(t);
  const tr = p.trials[0]!;
  const req = asAgentRequest(tr);
  const ok = parseAgentResponse(enc.encode(agent.trialResponse(req, tr.agentRequestDigest, facts(req, { stderr: stream('warn\n') }))), tr.agentRequest, tr.agentRequestDigest);
  assert.ok(ok.ok, JSON.stringify(!ok.ok && ok.rules));
  if (!ok.ok) return;
  assert.equal(dec.decode(ok.result.output.stdout.bytes), STDOUT);
  assert.equal(dec.decode(ok.result.output.stderr.bytes), 'warn\n');
  assert.equal(ok.result.executionStatus, 'completed');
  assert.ok(ok.result.engagement.available && ok.result.engagement.started && ok.result.engagement.exitClean);
  // Truncated stdout: the Agent keeps the limit and reports the true count; the Controller accepts it as truncated.
  const big = 'x'.repeat(LIMITS.stdoutBytes + 10);
  const tr2 = parseAgentResponse(enc.encode(agent.trialResponse(req, tr.agentRequestDigest, facts(req, { stdout: stream(big), events: { ...EVENTS, outputLimitHit: true } }))), tr.agentRequest, tr.agentRequestDigest);
  assert.ok(tr2.ok && tr2.result.output.stdout.truncated && tr2.result.output.stdout.bytes.length === LIMITS.stdoutBytes);
  assert.ok(tr2.ok && tr2.result.terminationCause === 'RESOURCE_LIMIT' && tr2.result.executionStatus === 'interrupted');
  // A truncated stream without the output-limit event is an inconsistent (untrusted) report.
  const lie = parseAgentResponse(enc.encode(agent.trialResponse(req, tr.agentRequestDigest, facts(req, { stdout: stream(big) }))), tr.agentRequest, tr.agentRequestDigest);
  assert.ok(!lie.ok && lie.rules.includes('response_output_limit_inconsistent'));
  // Not started: whatever facts the Agent had, the response carries no exit and no output.
  const ns = parseAgentResponse(enc.encode(agent.trialResponse(req, tr.agentRequestDigest, facts(req, { started: false, engagement: { method: 'strace', available: true, started: false, exitClean: false, trace: stream('') } }))), tr.agentRequest, tr.agentRequestDigest);
  assert.ok(ns.ok && ns.result.executionStatus === 'runtime_preflight_failed' && ns.result.output.exit.kind === 'not_observed' && ns.result.output.stdout.bytes.length === 0);
  // Engagement block negatives.
  const withEngagement = (e: unknown) => {
    const v = JSON.parse(agent.trialResponse(req, tr.agentRequestDigest, facts(req))) as Record<string, unknown>;
    v.engagement = e;
    return parseAgentResponse(enc.encode(JSON.stringify(v)), tr.agentRequest, tr.agentRequestDigest);
  };
  const emptyTrace = { base64: '', observedBytes: 0, truncated: false };
  for (const [e, rule] of [
    [{ method: 'fanotify', available: true, started: true, exitClean: true, trace: emptyTrace }, 'response_engagement_method_unsupported'],
    [{ method: 'strace', available: false, started: true, exitClean: true, trace: emptyTrace }, 'response_engagement_inconsistent'],
    [{ method: 'strace', available: true, started: false, exitClean: false, trace: { base64: 'eA==', observedBytes: 1, truncated: false } }, 'response_engagement_inconsistent'],
    [{ method: 'strace', available: true, started: true, exitClean: true, trace: { base64: 'eA==', observedBytes: 9, truncated: false } }, 'trace_counts_inconsistent'],
    [{ method: 'strace', available: true, started: true, exitClean: true, trace: emptyTrace, extra: 1 }, 'response_engagement_invalid'],
  ] as const) {
    const r = withEngagement(e);
    assert.ok(!r.ok && r.rules.includes(rule), `${rule}: ${JSON.stringify(r)}`);
  }
});

test('WP1 operation responses: OK only for the exact trial, request and operation; early Agent refusals stay refusals', (t) => {
  const { p } = plan(t);
  const [tr, other] = [p.trials[0]!, p.trials[1]!];
  const parse = (s: string, op = 'install-bundle') => parseAgentOperationResponse(enc.encode(s), op, tr.agentRequest, tr.agentRequestDigest);
  assert.deepEqual(parse(agent.operationResponse('install-bundle', tr.trialId, tr.agentRequestDigest, true, [])), { status: 'OK' });
  assert.deepEqual(parse(agent.operationResponse('install-bundle', 'not-read', 'not-read', false, ['agent_execution_not_enabled'])), { status: 'REFUSED_BY_AGENT', rules: ['agent_execution_not_enabled'] });
  assert.equal(parse(agent.operationResponse('install-bundle', 'not-read', 'not-read', true, [])).status, 'INVALID');
  assert.equal(parse(agent.operationResponse('install-bundle', other.trialId, other.agentRequestDigest, true, [])).status, 'INVALID');
  assert.equal(parse(agent.operationResponse('install-bundle', tr.trialId, tr.agentRequestDigest, true, [])).status, 'OK');
  assert.equal(parse(agent.operationResponse('install-bundle', tr.trialId, tr.agentRequestDigest, true, []), 'run-trial').status, 'INVALID');
  assert.equal(parse(agent.operationResponse('install-bundle', tr.trialId, tr.agentRequestDigest, true, ['x'])).status, 'INVALID');
  assert.equal(parse(agent.operationResponse('install-bundle', tr.trialId, tr.agentRequestDigest, false, ['Rule With Space'])).status, 'INVALID');
  assert.equal(parse(`${agent.operationResponse('install-bundle', tr.trialId, tr.agentRequestDigest, true, [])}{}`).status, 'INVALID');
  assert.equal(parse('x'.repeat(20000)).status, 'INVALID');
});

test('WP1 the Agent source is present but disabled and unreachable: no product or test module imports its execution path', () => {
  const main = fs.readFileSync(path.join(agentDir, 'main.ts'), 'utf8');
  const protocol = fs.readFileSync(path.join(agentDir, 'protocol.ts'), 'utf8');
  assert.match(main, /^export const AGENT_EXECUTION_ENABLED = false;$/m);
  // The disabled answer comes before the request file is read, before the root check and before any guest change.
  const disabled = main.indexOf('if (!AGENT_EXECUTION_ENABLED)');
  assert.ok(disabled > 0);
  for (const later of ['readRegular(requestPath', 'process.getuid', 'loadState(r.trialId', 'installBundle(r)', 'prepareUnit(r)', 'await runTrial(r, s)'])
    assert.ok(main.indexOf(later) > disabled, later);
  // protocol.ts is self-contained (only this directory would be copied into a guest) and pure.
  const imports = [...protocol.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['node:crypto']);
  for (const token of ['node:fs', 'process.', 'Date']) assert.ok(!protocol.includes(token), token);
  // The strace invocation in the Agent is exactly the observer's (candidate-engagement.ts).
  assert.ok(main.includes(`'${STRACE_ARGUMENTS.join("', '")}'`));
  // Nothing in src/ or test/ imports the execution path; only tests import protocol.ts.
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of [...walk(path.resolve(here, '../src')), ...walk(here)].filter((x) => x.endsWith('.ts'))) {
    const text = fs.readFileSync(f, 'utf8');
    const specs = [...text.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((m) => m[1]!);
    assert.ok(!specs.some((x) => /guest-agent\/main/.test(x)), f);
    if (f.includes(`${path.sep}src${path.sep}`)) assert.ok(!specs.some((x) => x.includes('/guest-agent/')), f);
  }
  // The launcher runs only the pinned runtime on the fixed main.ts; the helpers take no free-form command.
  const launcher = fs.readFileSync(path.join(agentDir, 'agent'), 'utf8');
  assert.ok(launcher.includes(GUEST_NODE_BINARY) && launcher.includes('/opt/phantom/agent/main.ts'));
  assert.equal(GUEST_AGENT_PATH, '/opt/phantom/agent/agent');
});

// --- WP3: the engagement observer -----------------------------------------------------------------------------------

const observer = (text: string, over: Partial<ObserverFacts> = {}): ObserverFacts =>
  ({ available: true, started: true, exitClean: true, trace: { bytes: enc.encode(text), observedBytes: enc.encode(text).length, truncated: false }, ...over });

test('WP3 strace observer: bound successful access -> ENGAGED_TRUE; none or failed only -> ENGAGED_FALSE; closed output', (t) => {
  const { p, b } = plan(t);
  const tr = p.trials.find((x) => x.cell === 'P0')!;
  const req = asAgentRequest(tr);
  const bundle = b.P0.bundle;
  const yes = observeEngagement({ observer: observer(traceFor(req)), bundle, targetCompleted: true });
  assert.equal(yes.result, 'ENGAGED_TRUE');
  assert.equal(yes.reason, 'NONE');
  assert.equal(yes.counts.successfulBoundAccesses, 1);
  assert.equal(yes.counts.tasks, 2);
  const no = observeEngagement({ observer: observer(traceFor(req, { engage: false })), bundle, targetCompleted: true });
  assert.equal(no.result, 'ENGAGED_FALSE');
  const enoent = traceFor(req, { engage: false }).replace('101 +++', `100 openat(AT_FDCWD</phantom/app>, "${depFile(req)}", O_RDONLY) = -1 EACCES (Permission denied)\n101 +++`);
  assert.equal(observeEngagement({ observer: observer(enoent), bundle, targetCompleted: true }).result, 'ENGAGED_FALSE');
  // Shareable: closed tokens and counts only, no guest path and no trace text.
  const text = JSON.stringify(yes);
  for (const leak of ['/phantom/', 'candy-counter', 'index.js', 'openat', 'ld.so']) assert.ok(!text.includes(leak), leak);
  assert.ok(ENGAGEMENT_REASONS.includes(yes.reason));
  // Stage 2A: even ENGAGED_TRUE never becomes a RunRecord value.
  assert.deepEqual(engagementRecordForStage2A('engagement-candy-counter', yes), { engagementId: 'engagement-candy-counter', extractionStatus: 'extractor_failed', provenanceAssurance: 'absent' });
});

test('WP3 / WP4 strace observer fails closed: truncated, malformed, incomplete, out-of-boundary, escaped and oversized traces', (t) => {
  const { p, b } = plan(t);
  const req = asAgentRequest(p.trials.find((x) => x.cell === 'R0')!);
  const bundle = b.R0.bundle;
  const good = traceFor(req);
  const dep = depFile(req);
  const depRoot = dep.slice(0, dep.lastIndexOf('/') + 1);
  const reasonOf = (text: string, over: Partial<ObserverFacts> = {}, targetCompleted = true) => {
    const o = observeEngagement({ observer: observer(text, over), bundle, targetCompleted });
    return `${o.result}:${o.reason}`;
  };
  const cases: [string, string, Partial<ObserverFacts>?, boolean?][] = [
    ['NOT_RUN:OBSERVER_NOT_AVAILABLE', good, { available: false, started: false }],
    ['EXTRACTOR_FAILED:OBSERVER_NOT_STARTED', good, { started: false }],
    ['EXTRACTOR_FAILED:OBSERVER_EXIT_NOT_CLEAN', good, { exitClean: false }],
    ['EXTRACTOR_FAILED:TRACE_TRUNCATED', good, { trace: { bytes: enc.encode(good), observedBytes: enc.encode(good).length + 5, truncated: true } }],
    ['EXTRACTOR_FAILED:TRACE_TRUNCATED', good, { trace: { bytes: enc.encode(good), observedBytes: 3, truncated: false } }],
    ['EXTRACTOR_FAILED:TARGET_NOT_COMPLETED', good, {}, false],
    ['EXTRACTOR_FAILED:EMPTY_TRACE', ''],
    ['EXTRACTOR_FAILED:LINE_WITHOUT_PID', `garbage\n${good}`],
    ['EXTRACTOR_FAILED:MALFORMED_CALL', good.replace(' = 0\n', ' = PASS\n')],
    ['EXTRACTOR_FAILED:MALFORMED_CALL', `${good}100 +++ exited with 0 +++\n`],
    ['EXTRACTOR_FAILED:RESUMED_WITHOUT_UNFINISHED', good.replace(/^101 openat.*<unfinished \.\.\.>\n/m, '')],
    ['EXTRACTOR_FAILED:UNRESOLVED_UNFINISHED', good.replace(/^101 <\.\.\. openat resumed>.*\n/m, '')],
    ['EXTRACTOR_FAILED:TRACE_INCOMPLETE', good.replace('101 +++ exited with 0 +++\n', '')],
    ['EXTRACTOR_FAILED:TRACE_INCOMPLETE', good.slice(0, good.lastIndexOf('100 +++'))],
    ['EXTRACTOR_FAILED:PATH_NOT_NORMALIZED', good.replace(`"${dep}", O_RDONLY|O_CLOEXEC) = 21<${dep}>`, `"${depRoot}../../app/x", O_RDONLY) = 21<${depRoot}../../app/x>`)],
    ['EXTRACTOR_FAILED:PATH_NOT_NORMALIZED', good.replace(`= 21<${dep}>`, `= 21<${depRoot}./index.js>`)],
    ['EXTRACTOR_FAILED:PATH_DIVERGENCE', good.replace(`= 21<${dep}>`, '= 21</tmp/evil.js>')],
    ['EXTRACTOR_FAILED:UNLISTED_FILE_IN_DEPENDENCY_ROOT', good.replace(`= 21<${dep}>`, `= 21<${depRoot}injected.js>`).replace(`"${dep}"`, `"${depRoot}injected.js"`)],
    ['EXTRACTOR_FAILED:TRACE_LINE_TOO_LONG', `100 openat(AT_FDCWD, "/${'a'.repeat(9000)}", O_RDONLY) = 3\n${good}`],
    ['EXTRACTOR_FAILED:TRACE_TOO_MANY_LINES', '1 x\n'.repeat(50_001)],
  ];
  for (const [want, text, over, done] of cases) assert.equal(reasonOf(text, over ?? {}, done ?? true), want, want);
  const notUtf8 = observeEngagement({ observer: { ...observer(''), trace: { bytes: Uint8Array.from([0x31, 0x30, 0x30, 0x20, 0xff]), observedBytes: 5, truncated: false } }, bundle, targetCompleted: true });
  assert.equal(`${notUtf8.result}:${notUtf8.reason}`, 'EXTRACTOR_FAILED:TRACE_NOT_UTF8');
  const huge = observeEngagement({ observer: { ...observer(''), trace: { bytes: new Uint8Array(MAX_TRACE_BYTES + 1), observedBytes: MAX_TRACE_BYTES + 1, truncated: false } }, bundle, targetCompleted: true });
  assert.equal(huge.result, 'EXTRACTOR_FAILED');
  // A symlink in front of the dependency is still the dependency file (the kernel's resolved path decides).
  const viaLink = good.replace(`"${dep}", O_RDONLY|O_CLOEXEC) = 21<${dep}>`, `"/tmp/link.js", O_RDONLY) = 21<${dep}>`);
  assert.equal(reasonOf(viaLink), 'ENGAGED_TRUE:NONE');
  // The parser reports a line number, never the line.
  const bad = parseStraceText('100 openat(\n');
  assert.ok(!bad.parsed && bad.line === 1 && !JSON.stringify(bad).includes('openat'));
});

// --- WP2 / WP5: executor behind the B2 Controller and LimaBackend ----------------------------------------------------

class MemoryStaging implements StagingWriter {
  readonly files = new Map<string, Uint8Array>();
  failOn?: string;
  write(rel: string, bytes: Uint8Array): unknown {
    if (rel === this.failOn || this.files.has(rel)) return 'FAILED';
    this.files.set(rel, bytes);
    return 'WRITTEN';
  }
}

interface GuestState { staged: Map<string, Uint8Array>; installed: Map<string, Uint8Array>; provisioned: boolean; runtime: boolean; bundle: boolean; unit: boolean; ran: boolean; digest?: string }
// A synthetic stand-in for the runtime archive (tests never have the real one; its digest replaces the pin's in the test factory).
const SYNTHETIC_ARCHIVE = enc.encode('synthetic runtime archive stand-in; not Node.js\n');
const SYNTHETIC_ARCHIVE_SHA256 = sha(SYNTHETIC_ARCHIVE);
const AGENT_TREE = readGuestAgentTree(repositoryRoot);
assert.ok(AGENT_TREE.ok, JSON.stringify(AGENT_TREE));
interface GuestScript {
  transfer?: (cmd: TransferCommand, g: FakeGuestTransfer) => unknown;
  respond?: (op: string, req: agent.AgentRequest, digest: string, vm: string) => string | undefined;
  facts?: (req: agent.AgentRequest) => Partial<agent.TrialFacts>;
}
const exited = (stdout: string, exitCode = 0) => ({ status: 'EXITED', exitCode, stdout, stderr: '' });

// A fake guest: copy-in places host staging bytes in the VM's /phantom/stage; agent operations run the Agent's pure
// request parser and builders over test facts, enforcing the Agent's order and run-once rules. The VM must exist and run
// in the fake Lima transport. Nothing is executed.
class FakeGuestTransfer implements TransferTransport {
  readonly commands: TransferCommand[] = [];
  readonly guests = new Map<string, GuestState>();
  readonly violations: string[] = [];
  readonly staging: MemoryStaging;
  readonly lima: FakeLimaTransport;
  readonly script: GuestScript;
  constructor(staging: MemoryStaging, lima: FakeLimaTransport, script: GuestScript = {}) {
    this.staging = staging;
    this.lima = lima;
    this.script = script;
  }
  ops(op: string): number { return this.commands.filter((c) => c.op === op || c.argv[8] === op).length; }
  run(cmd: TransferCommand): unknown {
    this.commands.push(cmd);
    if (!argvIsShellInert(cmd.argv) || cmd.argv[0] !== CONTEXT.limactlPath) this.violations.push('argv_not_inert');
    const o = this.script.transfer?.(cmd, this);
    if (o !== undefined) return o;
    const vm = cmd.op === 'copy-in' ? cmd.argv[5]!.split(':')[0]! : cmd.argv[4]!;
    if (this.lima.instances.get(vm)?.running !== true) return exited('', 255);
    const g: GuestState = this.guests.get(vm) ?? { staged: new Map(), installed: new Map(), provisioned: false, runtime: false, bundle: false, unit: false, ran: false };
    this.guests.set(vm, g);
    if (cmd.op === 'copy-in') {
      // scp -r of <stagingRoot>/<trialId> to a destination that does not exist yet: the destination becomes the copy.
      const trialId = cmd.argv[4]!.slice(TX.stagingRoot.length + 1);
      if (cmd.argv.slice(1, 4).join(' ') !== 'copy --backend=scp -r' || cmd.argv[5] !== `${vm}:${guestStageDir(trialId)}`) return exited('', 1);
      const files = [...this.staging.files].filter(([rel]) => rel.startsWith(`${trialId}/`));
      if (files.length === 0) return exited('', 1);
      for (const [rel, bytes] of files) g.staged.set(`${guestStageDir(trialId)}/${rel.slice(trialId.length + 1)}`, bytes);
      return exited('');
    }
    // Bootstrap: install a root-owned copy, read its digest back, provision the runtime from the staged archive.
    if (cmd.argv[7] === '/usr/bin/install') {
      const [src, dst] = [cmd.argv[15]!, cmd.argv[16]!];
      const b = g.staged.get(src);
      if (b === undefined || cmd.argv.length !== 17 || !dst.startsWith('/opt/phantom/agent/')) return exited('', 1);
      g.installed.set(dst, b);
      return exited('');
    }
    if (cmd.argv[7] === '/usr/bin/sha256sum') {
      const b = g.installed.get(cmd.argv[9]!);
      return b === undefined ? exited('', 1) : exited(`${sha(b)}  ${cmd.argv[9]}\n`);
    }
    if (cmd.argv[7] === '/opt/phantom/agent/provision-runtime.sh') {
      const a = g.staged.get(cmd.argv[8]!);
      if (!g.installed.has(cmd.argv[7]) || a === undefined || sha(a) !== SYNTHETIC_ARCHIVE_SHA256 || g.provisioned) return exited('', 65);
      g.provisioned = true;
      return exited('provision:ok\n');
    }
    const [op, reqPath] = [cmd.argv[8]!, cmd.argv[9]!];
    if (cmd.argv.slice(5, 8).join(' ') !== `sudo -n ${GUEST_AGENT_PATH}` || cmd.argv.length !== 10) return exited('', 64);
    if (!g.provisioned || !g.installed.has(GUEST_AGENT_PATH)) return exited('', 127);
    const bytes = g.staged.get(reqPath);
    const parsed = bytes === undefined ? undefined : agent.parseRequest(bytes);
    if (parsed === undefined || !parsed.ok) return exited(agent.operationResponse(op as agent.AgentOperation, 'invalid', 'invalid', false, ['request_unreadable']), 65);
    const req = parsed.request;
    if (g.digest !== undefined && g.digest !== parsed.digest) return exited(agent.operationResponse(op as agent.AgentOperation, req.trialId, parsed.digest, false, ['state_request_mismatch']), 1);
    g.digest = parsed.digest;
    const custom = this.script.respond?.(op, req, parsed.digest, vm);
    if (custom !== undefined) return exited(custom);
    const reply = (ok: boolean, rules: string[] = []) => exited(agent.operationResponse(op as agent.AgentOperation, req.trialId, parsed.digest, ok, rules), ok ? 0 : 1);
    switch (op) {
      case 'verify-runtime': g.runtime = true; return reply(true);
      case 'install-bundle': {
        if (!g.runtime) return reply(false, ['order_runtime_not_verified']);
        const files = req.bundleEntries.filter((e) => e.type === 'file');
        const okFiles = files.every((e, i) => { const s = g.staged.get(agent.stagedFilePath(req.trialId, i)); return s !== undefined && sha(s) === e.sha256 && s.length === e.size; });
        const sc = g.staged.get(agent.stagedScenarioPath(req.trialId));
        if (!okFiles || sc === undefined || sha(sc) !== req.scenario.sha256) return reply(false, ['staged_file_mismatch']);
        g.bundle = true;
        return reply(true);
      }
      case 'prepare-unit': if (!g.bundle) return reply(false, ['order_bundle_not_verified']); g.unit = true; return reply(true);
      case 'run-trial': if (g.ran) return reply(false, ['trial_already_run']); if (!g.unit) return reply(false, ['order_unit_not_prepared']); g.ran = true; return reply(true);
      case 'cleanup-unit': {
        const f = g.ran ? facts(req, this.script.facts?.(req) ?? {}) : facts(req, { started: false, engagement: { method: 'strace', available: true, started: false, exitClean: false, trace: stream('') } });
        return exited(agent.trialResponse(req, parsed.digest, f), f.unitRemoved ? 0 : 1);
      }
      default: this.violations.push(`unknown_operation:${op}`); return exited('', 64);
    }
  }
}

function signedAuthorization(h: ReturnType<typeof plan>['h'], over: Record<string, unknown> = {}) {
  const key = testKey();
  const payload = {
    format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, operation: 'CANDIDATE_RUN', decisionId: 'hd-candidate-run-test-1', principal: { keyId: key.anchor.keyId, role: 'human_maintainer' },
    auditedCommitSha: 'a'.repeat(40), integrityManifestDigest: h.integrityManifestDigest,
    runtime: { nodeVersion: NODE_RUNTIME_PIN.version, nodeArchiveSha256: NODE_RUNTIME_PIN.sha256, limaVersion: '2.2.1', vmType: 'vz', trialModel: 'FRESH_VM_PER_TRIAL', guestImageSha256: 'b'.repeat(64) },
    limits: { ...LIMITS }, privateDataRoot: '/private/var/phantom-data', nonce: 'c'.repeat(32), notBeforeEpochMs: NOW - 1000, notAfterEpochMs: NOW + HOUR,
    candidateManifestDigest: h.manifestDigest, candidateDigest: h.candidateDigest, referenceAppSnapshotDigest: h.referenceApp.snapshotDigest,
    generationRequestDigest: h.generationRequestDigest, contractDigest: (h.reproContract as any).digest, changeSetDigest: (h.changeSet as any).digest,
    admissionRecordDigest: h.admissionRecordDigest, ...over,
  };
  const envelope = { format: CANDIDATE_OPERATION_AUTHORIZATION_FORMAT, keyId: key.anchor.keyId, payload, signatureBase64: sign(null, candidateAuthorizationSigningBytes(payload)!, key.privateKey).toString('base64') };
  return { envelope, anchors: [key.anchor], nowEpochMs: NOW, consumedNonces: new Set<string>(), limits: LIMITS } satisfies TestAuthorization;
}

function executorInput(t: TestContext) {
  const pl = plan(t);
  const contents = Object.fromEntries(CELLS.map((c) => [c, bundleContents(pl.h, c)])) as Record<Cell, ReadonlyMap<string, Uint8Array>>;
  const bootstrap = { agentFiles: AGENT_TREE.ok ? AGENT_TREE.files : [], guestAgentDigest: AGENT_TREE.ok ? AGENT_TREE.digest : '', runtimeArchive: SYNTHETIC_ARCHIVE };
  const input: CandidateExecutorInput = { plan: pl.p, planDigest: pl.planDigest, handoff: pl.h, bundles: pl.b, contents, transfer: TX, bootstrap };
  return { ...pl, input };
}

const runtime = verifiedSyntheticRuntime();
function harness(t: TestContext, script: GuestScript = {}) {
  const x = executorInput(t);
  const store = new MemoryLedgerStore();
  const lima = new FakeLimaTransport();
  const staging = new MemoryStaging();
  const transfer = new FakeGuestTransfer(staging, lima, script);
  const made = createCandidateGuestAgentForTests(x.input, signedAuthorization(x.h), transfer, staging, SYNTHETIC_ARCHIVE_SHA256);
  if (!made.ok) assert.fail(JSON.stringify(made.rules));
  const guest: GuestAgent = made.agent; // the executor has the backend's GuestAgent shape
  const backend = new LimaBackend({
    transport: lima, context: CONTEXT, repositoryRoot: '/Users/op/src/phantom-repro', configDir: '/Users/op/.prc-private/configs',
    imagePath: '/Users/op/.prc-private/images/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img', configWriter: new FakeConfigWriter(), guest, ledger: store,
    clock: new FakeClock(0, 7), hostChecks: PASSING_HOST_CHECKS,
  });
  const run = (): RunReport => {
    assert.deepEqual(backend.preflight(), { status: 'PASS', mode: 'RUN' });
    return startRunForTests(
      { runId: RUN_ID, runnerPolicy: syntheticPolicy(), runtimeProfile: runtime.runtimeProfile, reproContract: x.h.reproContract, runtimeVerification: runtime.verification },
      { store, priorLedgers: [], backend, clock: new FakeClock(), cancellation: new FakeCancellation(), syntheticPin: runtime.pin },
    );
  };
  return { ...x, store, lima, staging, transfer, executor: made.agent, backend, run };
}

test('WP2 / WP5 non-executing chain: Generator -> handoff -> bundles -> plan -> executor -> Agent protocol -> 24 synthetic RunRecords', (t) => {
  const hx = harness(t);
  const r = hx.run();
  assert.equal(r.result, 'RUN_ENDED', JSON.stringify(r));
  if (r.result !== 'RUN_ENDED') return;
  assert.equal(r.finalState, 'cleaned');
  assert.equal(r.endedVia, 'completed');
  // The plan's VM names are the Controller's (resource id <runId>-trial-<index>), one fresh VM per trial, all deleted.
  assert.deepEqual(hx.p.trials.map((x) => x.vmName), hx.p.trials.map((_, i) => vmNameFor(`${RUN_ID}-trial-${i}`)));
  assert.equal(hx.lima.ops('create'), 24);
  assert.equal(hx.lima.ops('delete'), 24);
  assert.equal(hx.lima.instances.size, 0);
  assert.deepEqual([...hx.lima.violations, ...hx.transfer.violations], []);
  // Fixed operation order per VM: copy-ins, then the five Agent operations exactly once each.
  for (const tr of hx.p.trials) {
    const mine = hx.transfer.commands.filter((c) => (c.op === 'copy-in' ? c.argv[5]!.startsWith(`${tr.vmName}:`) : c.argv[4] === tr.vmName));
    const label = (c: TransferCommand) => c.op === 'copy-in' ? 'copy-in' : c.argv[7] === '/usr/bin/install' ? 'install' : c.argv[7] === '/usr/bin/sha256sum' ? 'digest' : c.argv[7] === GUEST_AGENT_PATH ? c.argv[8] : 'provision';
    assert.deepEqual(mine.map(label), ['copy-in', ...Array.from({ length: 6 }, () => ['install', 'digest']).flat(), 'provision', ...AGENT_OPERATIONS]);
  }
  const outcomes = hx.executor.outcomes();
  assert.ok(outcomes.every((o) => o.state === 'COLLECTED' && o.cleanupConfirmed && o.engagement?.result === 'ENGAGED_TRUE'), JSON.stringify(outcomes.find((o) => o.state !== 'COLLECTED')));
  const factsMap = new Map(outcomes.map((o) => [o.trialId, { responseBytes: o.responseBytes!, freshVmConfirmed: true }] as const));
  const records = assembleSyntheticTrialRecords(hx.p, hx.h, recordBinding(hx.h, hx.b), factsMap);
  assert.ok(records.ok, JSON.stringify(!records.ok && records.rules));
  if (!records.ok) return;
  assert.equal(records.records.length, 24);
  for (const rec of records.records) {
    assert.equal(validateRunRecord(rec).ok, true);
    assert.equal(rec.evidenceClass, 'synthetic');
    // H-13: the synthetic observer result never becomes an engagement value.
    assert.deepEqual(rec.engagement, [{ engagementId: 'engagement-candy-counter', extractionStatus: 'extractor_failed', provenanceAssurance: 'absent' }]);
  }
  // The product entry is still refused, and execution constants are unchanged.
  assert.equal(executeCandidateRun(undefined).result, 'REFUSED');
  assert.equal(REAL_EXECUTION_ENABLED, false);
  assert.equal(LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, false);
});

test('WP2 authorization fails closed: the production factory always refuses; the test factory needs a valid, unused, bound authorization', (t) => {
  const x = executorInput(t);
  const staging = new MemoryStaging();
  const transfer = new FakeGuestTransfer(staging, new FakeLimaTransport());
  const auth = signedAuthorization(x.h);
  const prod = createCandidateGuestAgent(x.input, auth.envelope, transfer, staging);
  assert.ok(!prod.ok && ['trust_anchor_absent', 'trusted_clock_absent', 'operation_not_enabled', 'candidate_operations_not_enabled'].every((r) => prod.rules.includes(r)), JSON.stringify(prod));
  assert.equal(transfer.commands.length, 0);
  const refused = (a: TestAuthorization, rule: string, input = x.input) => {
    const r = createCandidateGuestAgentForTests(input, a, transfer, staging, SYNTHETIC_ARCHIVE_SHA256);
    assert.ok(!r.ok && r.rules.includes(rule), `${rule}: ${JSON.stringify(r)}`);
  };
  refused({ ...auth, envelope: undefined }, 'envelope_schema_invalid');
  refused({ ...auth, anchors: [] }, 'trust_anchor_absent');
  refused({ ...auth, nowEpochMs: NOW + 2 * HOUR }, 'expired');
  refused(signedAuthorization(x.h, { candidateDigest: `sha256:${'d'.repeat(64)}` }), 'binding_mismatch');
  refused({ ...auth, limits: { ...LIMITS, trialWallMs: 4000 } }, 'binding_mismatch');
  // A handoff admission alone is never permission: no envelope, no executor.
  assert.equal(x.h.executionPermission, 'NOT_GRANTED');
  const ok = createCandidateGuestAgentForTests(x.input, auth, transfer, staging, SYNTHETIC_ARCHIVE_SHA256);
  assert.ok(ok.ok);
  refused(auth, 'nonce_replayed');
  assert.equal(transfer.commands.length, 0);
});

test('WP2 / WP4 identity re-check: Candidate / reference substitution, content substitution, eim-v2, plan and request tampering', (t) => {
  const x = executorInput(t);
  const has = (input: CandidateExecutorInput, rule: string) => assert.ok(checkExecutorInput(input, SYNTHETIC_ARCHIVE_SHA256).some((r) => r.startsWith(rule)), `${rule}: ${JSON.stringify(checkExecutorInput(input, SYNTHETIC_ARCHIVE_SHA256))}`);
  assert.deepEqual(checkExecutorInput(x.input, SYNTHETIC_ARCHIVE_SHA256), []);
  // Without the synthetic stand-in the pin's real digest is required: the stand-in is refused.
  assert.ok(checkExecutorInput(x.input).includes('runtime_archive_not_pinned'));
  const b: Bundles = x.b;
  has({ ...x.input, bundles: { ...b, P0: b.R0 } }, 'bundle_invalid:P0');
  has({ ...x.input, bundles: { ...b, R1: { ...b.R1, bundle: { ...b.R1.bundle, referenceAppSnapshotDigest: `sha256:${'e'.repeat(64)}` } as never } } }, 'bundle_invalid:R1');
  has({ ...x.input, handoff: { ...x.h, candidateDigest: `sha256:${'d'.repeat(64)}` } }, 'candidate_substitution:P0');
  has({ ...x.input, handoff: { ...x.h, referenceApp: { ...x.h.referenceApp, snapshotDigest: `sha256:${'d'.repeat(64)}` } } }, 'reference_substitution:R0');
  has({ ...x.input, handoff: { ...x.h, integrityManifestDigest: `eim-v2:sha256:${'1'.repeat(64)}` } }, 'integrity_integrity_manifest_version_confusion');
  has({ ...x.input, planDigest: `sha256:${'0'.repeat(64)}` }, 'plan_digest_mismatch');
  // Candidate file bytes swapped for the reference file bytes (same path set, other content).
  const p0 = new Map(x.input.contents.P0);
  const app = [...p0.keys()].find((k) => k.startsWith('/phantom/app/'))!;
  p0.set(app, enc.encode('export default 1;\n'));
  has({ ...x.input, contents: { ...x.input.contents, P0: p0 } }, 'contents_substitution:P0');
  const r1 = new Map(x.input.contents.R1);
  r1.set('/phantom/app/extra.js', enc.encode('x'));
  has({ ...x.input, contents: { ...x.input.contents, R1: r1 } }, 'contents_set_mismatch:R1');
  // A planned request whose bytes were changed after planning (stale or forged request).
  const trials = [...x.p.trials];
  const t0 = trials[0]!;
  trials[0] = { ...t0, agentRequestBytes: enc.encode(dec.decode(t0.agentRequestBytes).replace('"network":"deny"', '"network":"deny" ')) };
  has({ ...x.input, plan: { ...x.p, trials } }, 'trial_request_bytes_mismatch');
  trials[0] = { ...t0, agentRequest: { ...t0.agentRequest, network: 'allow' as never } };
  has({ ...x.input, plan: { ...x.p, trials } }, 'trial_request_digest_mismatch');
  trials[0] = { ...t0, scenarioBytes: enc.encode('[]') };
  has({ ...x.input, plan: { ...x.p, trials } }, 'trial_scenario_mismatch');
  trials[0] = { ...t0, vmName: x.p.trials[1]!.vmName };
  has({ ...x.input, plan: { ...x.p, trials } }, 'plan_trial_duplicate');
});

test('WP2 / WP4 executor state machine: replayed, unknown, out-of-order and mismatched-slot requests are refused', (t) => {
  const hx = harness(t);
  const ex = hx.executor;
  const tr = hx.p.trials[0]!;
  const slot = { trialIndex: 0, scenarioId: tr.scenarioId, cell: tr.cell, trialNumber: tr.trialNumber };
  const go = () => 'CONTINUE' as const;
  assert.equal(ex.verifyRuntime('prc-0000000000000000'), 'NOT_VERIFIED');
  assert.ok(ex.diagnostics.includes('vm_not_in_plan'));
  // No VM in the fake Lima: the copy-in fails, nothing is verified.
  assert.equal(ex.verifyRuntime(tr.vmName), 'NOT_VERIFIED');
  assert.ok(ex.outcomes()[0]!.rules.includes('copy_in_exit_nonzero'));
  // A second request for the same trial is a replay.
  assert.equal(ex.verifyRuntime(tr.vmName), 'NOT_VERIFIED');
  assert.ok(ex.outcomes()[0]!.rules.includes('trial_request_replayed'));
  assert.equal(ex.prepareUnit(tr.vmName, slot, go), 'UNIT_PREPARE_FAILED');
  assert.deepEqual(ex.runTarget(tr.vmName, slot, go), { targetPreExecRecorded: null, stoppedBy: null });
  const t1 = hx.p.trials[1]!;
  assert.equal(ex.prepareUnit(t1.vmName, { ...slot, trialIndex: 1, trialNumber: t1.trialNumber }, go), 'UNIT_PREPARE_FAILED');
  assert.ok(ex.outcomes()[1]!.rules.includes('order_runtime_not_verified'));
  const t2 = hx.p.trials[2]!;
  assert.equal(ex.prepareUnit(t2.vmName, { ...slot, trialIndex: 5 }, go), 'UNIT_PREPARE_FAILED');
  assert.ok(ex.outcomes()[2]!.rules.includes('slot_not_planned_trial'));
  assert.equal(hx.transfer.ops('agent'), 0);
});

test('WP4 Agent refusals and hostile answers end the run fail-closed with every VM deleted', (t) => {
  const endedWith = (script: GuestScript, check: (r: Extract<RunReport, { result: 'RUN_ENDED' }>, hx: ReturnType<typeof harness>) => void) => {
    const hx = harness(t, script);
    const r = hx.run();
    assert.equal(r.result, 'RUN_ENDED');
    if (r.result !== 'RUN_ENDED') return;
    assert.equal(hx.lima.instances.size, 0, 'every created VM is deleted');
    assert.equal(hx.lima.ops('create'), hx.lima.ops('delete'));
    check(r, hx);
  };
  // The Agent as shipped in Stage 2A: every operation answers agent_execution_not_enabled.
  endedWith({ respond: (op) => agent.operationResponse(op as agent.AgentOperation, 'not-read', 'not-read', false, ['agent_execution_not_enabled']) }, (r, hx) => {
    assert.equal(r.failureCause, 'UNIT_PREPARE_FAILED');
    assert.equal(hx.lima.ops('create'), 1);
    assert.ok(hx.executor.outcomes()[0]!.rules.includes('agent_execution_not_enabled'));
  });
  // Unauthorized / unknown operation answer (the Agent echoes another operation).
  endedWith({ respond: (op, req, digest) => (op === 'install-bundle' ? agent.operationResponse('run-trial', req.trialId, digest, true, []) : undefined) }, (r, hx) => {
    assert.equal(r.failureCause, 'UNIT_PREPARE_FAILED');
    assert.ok(hx.executor.outcomes()[0]!.rules.includes('operation_response_operation_mismatch'));
  });
  // A stale / replayed trial response (another trial's digest) is not accepted as this trial's facts.
  endedWith({ respond: (op, req) => (op === 'cleanup-unit' ? agent.trialResponse(req, `sha256:${'0'.repeat(64)}`, facts(req)) : undefined) }, (r, hx) => {
    assert.equal(r.failureCause, 'BACKEND_FACTS_INVALID');
    assert.ok(hx.executor.outcomes()[0]!.rules.includes('response_request_digest_mismatch'));
    assert.equal(hx.executor.outcomes()[0]!.responseBytes, undefined);
  });
  // A transfer that times out in the middle of the copy-in.
  endedWith({ transfer: (c) => (c.op === 'copy-in' ? { status: 'TIMED_OUT' } : undefined) }, (r, hx) => {
    assert.equal(r.failureCause, 'UNIT_PREPARE_FAILED');
    assert.ok(hx.executor.outcomes()[0]!.rules.includes('copy_in_transfer_timed_out'));
    assert.equal(hx.transfer.ops('agent'), 0);
  });
  // run-trial refused: cleanup-unit is still sent exactly once, the facts are invalid, the run fails.
  endedWith({ respond: (op, req, digest) => (op === 'run-trial' ? agent.operationResponse('run-trial', req.trialId, digest, false, ['trial_already_run']) : undefined) }, (r, hx) => {
    assert.equal(r.failureCause, 'BACKEND_FACTS_INVALID');
    assert.equal(hx.transfer.ops('cleanup-unit'), 1);
  });
});

test('WP4 truncated output and trace, and an unconfirmed guest cleanup, are carried as facts and never as success', (t) => {
  const hx = harness(t, { facts: (req) => ({
    stdout: stream('x'.repeat(LIMITS.stdoutBytes + 1)), events: { ...EVENTS, outputLimitHit: true },
    engagement: { method: 'strace', available: true, started: true, exitClean: true, trace: { kept: enc.encode(traceFor(req)).subarray(0, 40), observedBytes: enc.encode(traceFor(req)).length } },
    unitRemoved: false,
  }) });
  const r = hx.run();
  assert.equal(r.result, 'RUN_ENDED');
  const outcomes = hx.executor.outcomes();
  assert.equal(outcomes.length, 24);
  for (const o of outcomes) {
    assert.equal(o.state, 'COLLECTED', JSON.stringify(o.rules));
    assert.equal(o.cleanupConfirmed, false);
    assert.equal(o.result!.output.stdout.truncated, true);
    assert.equal(`${o.engagement!.result}:${o.engagement!.reason}`, 'EXTRACTOR_FAILED:TRACE_TRUNCATED');
  }
  assert.ok(hx.executor.diagnostics.some((d) => d.endsWith('guest_unit_cleanup_unconfirmed')));
  const records = assembleSyntheticTrialRecords(hx.p, hx.h, recordBinding(hx.h, hx.b), new Map(outcomes.map((o) => [o.trialId, { responseBytes: o.responseBytes!, freshVmConfirmed: true }] as const)));
  assert.ok(records.ok && records.recoveryRequired.length === 24);
  // A truncated stdout is not a stdout-json/v1 observation.
  if (records.ok) assert.ok(records.records.every((rec) => (rec.observations as any[]).every((x) => x.extractionStatus !== 'ok')));
});

test('WP4 cleanup and staging failures, and argv that a guest shell could interpret, are refused before any Agent call', (t) => {
  const x = executorInput(t);
  const staging = new MemoryStaging();
  const lima = new FakeLimaTransport();
  const transfer = new FakeGuestTransfer(staging, lima);
  const made = createCandidateGuestAgentForTests(x.input, signedAuthorization(x.h), transfer, staging, SYNTHETIC_ARCHIVE_SHA256);
  assert.ok(made.ok);
  if (!made.ok) return;
  staging.failOn = x.p.trials[0]!.stagedFiles[0]!;
  assert.equal(made.agent.verifyRuntime(x.p.trials[0]!.vmName), 'NOT_VERIFIED');
  assert.ok(made.agent.outcomes()[0]!.rules.includes('staging_write_failed'));
  assert.equal(transfer.commands.length, 0);
  for (const trialId of ['t;reboot', 't$(id)', 't`id`', '../t', 't b', 't\n', '-t', 't/../../etc'])
    assert.equal(buildAgentCommand(TX, { vmName: x.p.trials[0]!.vmName, operation: 'run-trial', trialId }).ok, false, trialId);
  assert.equal(buildAgentCommand(TX, { vmName: x.p.trials[0]!.vmName, operation: 'sh' as never, trialId: 't' }).ok, false);
});

// --- WP4: what the guest shell receives from `limactl shell` (static model, nothing is run) ---------------------------
// Model of Lima v2.2.1 cmd/limactl/shell.go (public source): the arguments after the instance name are quoted one by one
// with shellescape.Quote (unchanged when they match ^[\w@%+=:,./-]+$, single-quoted otherwise); LEADING arguments that
// contain "=" are treated as environment assignments (only the value is quoted); the joined text is quoted again and
// run by the guest user's login shell as `cd <workdir> || exit 1 ; exec "$SHELL" -l -c <text>` over ssh. So the guest
// shell does parse the text. The model is not proof of the real behavior (NOT_PROVEN until Stage 2B runs it).
const SHELLESCAPE_SAFE = /^[\w@%+=:,./-]+$/;
const shellQuote = (s: string) => (s.length > 0 && SHELLESCAPE_SAFE.test(s) ? s : `'${s.replace(/'/g, `'"'"'`)}'`);

test('WP4 limactl shell model: every planned Agent command reaches the guest shell as plain words equal to the argv', (t) => {
  const { p } = plan(t);
  for (const tr of p.trials) {
    for (const operation of AGENT_OPERATIONS) {
      const c = buildAgentCommand(TX, { vmName: tr.vmName, operation, trialId: tr.trialId });
      assert.ok(c.ok);
      if (!c.ok) continue;
      const guestArgs = c.command.argv.slice(5);
      // No leading environment assignment: the first guest word is the fixed `sudo`.
      assert.equal(guestArgs[0], 'sudo');
      assert.ok(!guestArgs[0]!.includes('='));
      const text = guestArgs.map(shellQuote).join(' ');
      // Every word is shell-inert: quoting changes nothing, and splitting the text on spaces gives the argv back.
      assert.equal(text, guestArgs.join(' '));
      assert.deepEqual(text.split(' '), guestArgs);
      assert.ok(guestArgs.every((a) => SHELLESCAPE_SAFE.test(a) && !/[\s'"`$;&|<>(){}*?[\]~!#\\]/.test(a)), guestArgs.join(' '));
    }
  }
  // A word that a shell would interpret is quoted by Lima, but the builder refuses it before Lima sees it.
  assert.equal(shellQuote('$(id)'), `'$(id)'`);
  assert.equal(buildAgentCommand(TX, { vmName: p.trials[0]!.vmName, operation: 'run-trial', trialId: 'x$(id)' }).ok, false);
});

test('WP2 / WP3 bootstrap: a substituted Agent file or a failed runtime provisioning stops the trial before any Agent operation', (t) => {
  const agentCalls = (hx: ReturnType<typeof harness>) => hx.transfer.commands.filter((c) => c.argv[7] === GUEST_AGENT_PATH).length;
  // The guest reports another digest for main.ts (a substituted or corrupted root-owned copy).
  const swapped = harness(t, { transfer: (c) => (c.argv[7] === '/usr/bin/sha256sum' && c.argv[9] === '/opt/phantom/agent/main.ts' ? exited(`${'0'.repeat(64)}  /opt/phantom/agent/main.ts\n`) : undefined) });
  const r1 = swapped.run();
  assert.ok(r1.result === 'RUN_ENDED' && r1.failureCause === 'UNIT_PREPARE_FAILED', JSON.stringify(r1));
  assert.ok(swapped.executor.outcomes()[0]!.rules.includes('bootstrap_digest_mismatch'));
  assert.equal(agentCalls(swapped), 0);
  assert.equal(swapped.lima.instances.size, 0);
  // A digest line for another path is not a digest.
  const otherPath = harness(t, { transfer: (c) => (c.argv[7] === '/usr/bin/sha256sum' ? exited(`${'0'.repeat(64)}  /tmp/x\n`) : undefined) });
  otherPath.run();
  assert.ok(otherPath.executor.outcomes()[0]!.rules.includes('bootstrap_digest_mismatch'));
  // Provisioning refused inside the guest (for example the archive digest differs from the pin).
  const noRuntime = harness(t, { transfer: (c) => (c.argv[7] === '/opt/phantom/agent/provision-runtime.sh' ? exited('', 65) : undefined) });
  const r3 = noRuntime.run();
  assert.ok(r3.result === 'RUN_ENDED' && r3.failureCause === 'UNIT_PREPARE_FAILED');
  assert.ok(noRuntime.executor.outcomes()[0]!.rules.includes('runtime_provision_failed'));
  assert.equal(agentCalls(noRuntime), 0);
  // A bootstrap set with a changed Agent file no longer matches the authorized guest Agent digest.
  const x = executorInput(t);
  const changed = { ...x.input, bootstrap: { ...x.input.bootstrap, agentFiles: x.input.bootstrap.agentFiles.map((f) => (f.name === 'main.ts' ? { ...f, bytes: enc.encode('// other\n') } : f)) } };
  assert.ok(checkExecutorInput(changed, SYNTHETIC_ARCHIVE_SHA256).includes('guest_agent_digest_mismatch'));
  assert.ok(checkExecutorInput({ ...x.input, transfer: { ...TX, timeoutsMs: { ...TX.timeoutsMs, agent: 6000 } } }, SYNTHETIC_ARCHIVE_SHA256).includes('agent_timeout_below_trial_bound'));
});
