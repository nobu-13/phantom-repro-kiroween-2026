// HD-0030 WP-C C3: the fixed Reference Probe request and the strict parsers of the Agent's answers, against the guest
// side (guest-agent/protocol.ts, imported as data only). Nothing runs the Agent, the harness, a VM or a transport; no file
// is written.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as agent from '../guest-agent/protocol.ts';
import { canonicalJson, canonicalSha256Digest } from '../src/canonical-digest.ts';
import { AGENT_OPERATION_RESPONSE_FORMAT } from '../src/candidate-guest-agent.ts';
import { REFERENCE_PROBE_TARGET, planReferenceProbe } from '../src/reference-probe-plan.ts';
import { STAGE_2B_APPROVED_LIMITS } from '../src/runtime-validation-authorization.ts';
import { syntheticRuntimeProfile } from './support/fixtures.ts';
import {
  REFERENCE_PROBE_REQUEST_FORMAT,
  REFERENCE_PROBE_REQUEST_PIN,
  REFERENCE_PROBE_RESPONSE_FORMAT,
  buildReferenceProbeRequest,
  parseReferenceProbeOperationResponse,
  parseReferenceProbeTrialResponse,
  type ReferenceProbeRequestInput,
} from '../src/reference-probe-request.ts';
import { DRAFT_LIMITS, INTAKE, PROBE_LIMITS, R1, SCENARIO_BYTES, TRIAL_FACTS, executionInput, fixture, okPlan, sha256Hex } from './support/reference-probe-c3c4-fixtures.ts';

const enc = new TextEncoder();
const F = fixture();
const BUILT = F.execution.request;
const canonicalBytes = (v: unknown) => enc.encode(`${canonicalJson(v)}\n`);
const requestObject = () => JSON.parse(new TextDecoder().decode(BUILT.bytes)) as Record<string, any>;
function requestInput(over: Partial<ReferenceProbeRequestInput> = {}): ReferenceProbeRequestInput {
  const i = executionInput();
  return { plan: i.plan, planDigest: i.planDigest, binding: i.probeBinding, bindingDigest: i.probeBindingDigest, stagingTrialId: 'rp-ctl-plain-0001-trial-0', bundle: R1.bundle, scenarioBytes: SCENARIO_BYTES, ...over };
}

test('the host request is canonical, bound to the plan, the v1 binding and the staging trial id, and the guest parses it to the same digest', () => {
  const r = BUILT.request;
  assert.equal(r.format, REFERENCE_PROBE_REQUEST_FORMAT);
  assert.equal(r.operation, 'REFERENCE_PROBE_1TRIAL');
  assert.equal(r.purpose, 'ENVIRONMENT_PROBE_ONLY');
  assert.equal(r.probeBindingDigest, F.probe.bindingDigest);
  assert.equal(r.trialId, F.execution.record.execution.stagingTrialId);
  assert.notEqual(r.trialId, F.plan.plan.trial.trialId, 'the staging trial id is the execution identity, never the draft trial id');
  assert.deepEqual([r.cell, r.scenarioId, r.trialNumber, r.network], ['R1', 'ctl-plain', 1, 'deny']);
  assert.equal(r.bundleDigest, REFERENCE_PROBE_TARGET.r1BundleDigest);
  assert.equal(canonicalSha256Digest(r.bundle), r.bundleDigest);
  assert.equal(r.scenario.sha256, sha256Hex(SCENARIO_BYTES));
  assert.deepEqual(r.invocation, F.plan.plan.invocation);
  assert.equal(new TextDecoder().decode(BUILT.bytes), `${canonicalJson(r)}\n`);
  assert.equal(BUILT.digest, canonicalSha256Digest(r));
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.bundle.entries));
  const g = agent.parseReferenceProbeRequest(BUILT.bytes);
  assert.ok(g.ok, g.ok ? '' : JSON.stringify(g.rules));
  assert.equal(g.ok && g.digest, BUILT.digest);
  // The Candidate-shaped view is identical on both sides.
  assert.equal(canonicalJson(agent.referenceProbeAgentRequest((g as { request: agent.ReferenceProbeRequest }).request)), canonicalJson(BUILT.agentView));
  assert.deepEqual(agent.validateRequest(BUILT.agentView), []);
});

test('host and guest agree on the formats, the operation, the purpose and every pinned value', () => {
  assert.equal(agent.REFERENCE_PROBE_REQUEST_FORMAT, REFERENCE_PROBE_REQUEST_FORMAT);
  assert.equal(agent.REFERENCE_PROBE_RESPONSE_FORMAT, REFERENCE_PROBE_RESPONSE_FORMAT);
  assert.equal(agent.REFERENCE_PROBE_OPERATION, 'REFERENCE_PROBE_1TRIAL');
  assert.equal(agent.REFERENCE_PROBE_PURPOSE, 'ENVIRONMENT_PROBE_ONLY');
  const pin = agent.REFERENCE_PROBE_GUEST_PIN;
  assert.deepEqual([pin.cell, pin.scenarioId, pin.trialNumber, pin.bundleDigest, pin.scenarioSha256],
    [REFERENCE_PROBE_REQUEST_PIN.cell, REFERENCE_PROBE_REQUEST_PIN.scenarioId, REFERENCE_PROBE_REQUEST_PIN.trialNumber, REFERENCE_PROBE_REQUEST_PIN.bundleDigest, REFERENCE_PROBE_REQUEST_PIN.scenarioSha256]);
  assert.equal(pin.bundleDigest, INTAKE.references.R1.bundleDigest);
  assert.equal(pin.scenarioSize, SCENARIO_BYTES.length);
  assert.equal(canonicalJson(pin.invocation), canonicalJson(okPlan().plan.invocation));
  assert.equal(agent.REFERENCE_BUNDLE_FORMAT, R1.bundle.format);
  // The per-trial limits: exactly H-02 on both sides.
  const { maxVms: _v, maxTrials: _t, runBudgetMs: _b, ...h02 } = STAGE_2B_APPROVED_LIMITS;
  assert.equal(canonicalJson(REFERENCE_PROBE_REQUEST_PIN.trialLimits), canonicalJson(h02));
  assert.equal(canonicalJson(pin.limits), canonicalJson(h02));
  assert.equal(canonicalJson(BUILT.request.limits), canonicalJson(h02));
});

test('the guest refuses every changed field of the fixed request (format, identity, bundle, scenario, invocation, limits, network, schema)', () => {
  const base = requestObject();
  assert.deepEqual(agent.validateReferenceProbeRequest(base), []);
  const cases: [string, (r: Record<string, any>) => void, string][] = [
    ['format', (r) => { r.format = agent.AGENT_REQUEST_FORMAT; }, 'reference_probe_request_format_unsupported'],
    ['operation', (r) => { r.operation = 'RUNTIME_VALIDATION_1VM'; }, 'reference_probe_operation_invalid'],
    ['purpose', (r) => { r.purpose = 'BUG_REPRODUCTION'; }, 'reference_probe_purpose_invalid'],
    ['binding digest', (r) => { r.probeBindingDigest = 'sha256:00'; }, 'reference_probe_binding_digest_invalid'],
    ['cell', (r) => { r.cell = 'R0'; }, 'reference_probe_not_fixed_target'],
    ['scenario id', (r) => { r.scenarioId = 'bug-cr'; }, 'reference_probe_not_fixed_target'],
    ['trial number', (r) => { r.trialNumber = 2; }, 'reference_probe_not_fixed_target'],
    ['bundle digest', (r) => { r.bundleDigest = `sha256:${'0'.repeat(64)}`; }, 'reference_probe_bundle_digest_mismatch'],
    ['bundle entry sha', (r) => { const e = r.bundle.entries.find((x: any) => x.type === 'file'); e.sha256 = '0'.repeat(64); }, 'reference_probe_bundle_digest_mismatch'],
    ['bundle entry added', (r) => { r.bundle.entries.push({ guestPath: '/phantom/app/extra.js', type: 'file', mode: 0o444, origin: 'reference_app', sha256: '1'.repeat(64), size: 1 }); }, 'reference_probe_bundle_digest_mismatch'],
    ['bundle side', (r) => { r.bundle.side = 'phantom'; }, 'reference_probe_bundle_not_r1_reference'],
    ['bundle cell', (r) => { r.bundle.cell = 'R0'; }, 'reference_probe_bundle_not_r1_reference'],
    ['bundle key', (r) => { r.bundle.extra = 1; }, 'reference_probe_bundle_schema_invalid'],
    ['bundle re-digested', (r) => { const e = r.bundle.entries.find((x: any) => x.type === 'file'); e.size += 1; r.bundleDigest = `sha256:${sha256Hex(canonicalJson(r.bundle)!)}`; }, 'reference_probe_bundle_not_pinned'],
    ['scenario sha', (r) => { r.scenario.sha256 = '0'.repeat(64); }, 'reference_probe_scenario_not_pinned'],
    ['scenario path', (r) => { r.scenario.guestPath = '/phantom/in/other.json'; }, 'scenario_invalid'],
    ['invocation entry', (r) => { r.invocation.argv[1] = '/phantom/app/call-target.js'; }, 'reference_probe_invocation_not_pinned'],
    ['invocation env', (r) => { r.invocation.env.NODE_OPTIONS = '--x'; }, 'reference_probe_invocation_not_pinned'],
    ['limits', (r) => { r.limits.trialWallMs = 5001; }, 'limits_invalid'],
    ['limits lower', (r) => { r.limits.memoryMiB = 256; }, 'reference_probe_limits_not_pinned'],
    ['limits key', (r) => { r.limits.maxTrials = 1; }, 'limits_invalid'],
    ['network', (r) => { r.network = 'allow'; }, 'network_not_deny'],
    ['trial id', (r) => { r.trialId = '../x'; }, 'trial_id_invalid'],
    ['extra key', (r) => { r.extra = true; }, 'reference_probe_request_schema_invalid'],
    ['missing key', (r) => { delete r.purpose; }, 'reference_probe_request_schema_invalid'],
  ];
  for (const [name, change, rule] of cases) {
    const r = requestObject();
    change(r);
    const rules = agent.validateReferenceProbeRequest(r);
    assert.ok(rules.includes(rule), `${name}: ${JSON.stringify(rules)}`);
    assert.equal(agent.parseReferenceProbeRequest(canonicalBytes(r)).ok, false, name);
  }
  // Framing: only the canonical text plus one newline.
  for (const bytes of [enc.encode(JSON.stringify(base, null, 1)), enc.encode(`${canonicalJson(base)}`), enc.encode(`\ufeff${canonicalJson(base)}\n`), new Uint8Array(), new Uint8Array(agent.MAX_REQUEST_BYTES + 1)])
    assert.equal(agent.parseReferenceProbeRequest(bytes).ok, false);
});

test('requests of the other operations never parse as a probe request, and a probe request never parses as RV or Candidate', () => {
  const rv = { format: agent.RV_REQUEST_FORMAT, operation: agent.RV_OPERATION, trialId: 'rv-1-trial-0', workload: agent.RV_WORKLOAD, limits: agent.RV_TRIAL_LIMITS, network: 'deny' };
  assert.equal(agent.parseRvRequest(canonicalBytes(rv)).ok, true);
  assert.equal(agent.parseReferenceProbeRequest(canonicalBytes(rv)).ok, false);
  const candidate = { ...BUILT.agentView };
  assert.equal(agent.parseRequest(canonicalBytes(candidate)).ok, true);
  assert.equal(agent.parseReferenceProbeRequest(canonicalBytes(candidate)).ok, false);
  const probe = agent.parseRvRequest(BUILT.bytes);
  assert.ok(!probe.ok && probe.rules.includes('candidate_or_reference_request_refused'));
  assert.ok(!agent.parseRequest(BUILT.bytes).ok);
});

test('the host builder refuses a substituted plan, binding, staging trial id, bundle, scenario or input shape', () => {
  const ok = buildReferenceProbeRequest(requestInput());
  assert.ok(ok.ok);
  const refusedRaw = (input: unknown, rule: string) => {
    const r = buildReferenceProbeRequest(input as never);
    assert.ok(!r.ok && r.rules.includes(rule as never), `${rule}: ${JSON.stringify(r)}`);
  };
  const refused = (over: Partial<ReferenceProbeRequestInput>, rule: string) => refusedRaw(requestInput(over), rule);
  const i = requestInput();
  refused({ plan: { ...i.plan } }, 'plan_not_issued');
  refused({ planDigest: `sha256:${'0'.repeat(64)}` }, 'plan_invalid');
  refused({ bindingDigest: `sha256:${'0'.repeat(64)}` }, 'binding_digest_mismatch');
  refused({ binding: { ...i.binding, probePlan: { ...i.binding.probePlan, planDigest: `sha256:${'1'.repeat(64)}` } }, bindingDigest: canonicalSha256Digest({ ...i.binding, probePlan: { ...i.binding.probePlan, planDigest: `sha256:${'1'.repeat(64)}` } })! }, 'binding_not_for_plan');
  refused({ stagingTrialId: 'UPPER' }, 'staging_trial_id_invalid');
  refused({ bundle: INTAKE.references.R0.bundle }, 'bundle_digest_mismatch');
  refused({ bundle: INTAKE.references.R0.bundle }, 'bundle_not_r1_reference');
  refused({ scenarioBytes: enc.encode('{"input":"abd"}') }, 'scenario_bytes_mismatch');
  // A valid plan whose probe limits are not the H-02 per-trial limits is refused (the guest would refuse the request).
  const other = planReferenceProbe({ runId: 'real-strip-final-newline', intake: INTAKE, runtimeProfile: syntheticRuntimeProfile(), draftLimits: DRAFT_LIMITS,
    probeLimits: { ...PROBE_LIMITS, cpuPercent: 50 }, selection: [{ cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1 }] });
  assert.ok(other.ok);
  refusedRaw({ ...i, plan: (other as unknown as { plan: never }).plan, planDigest: (other as unknown as { planDigest: string }).planDigest }, 'binding_not_for_plan');
  refusedRaw({ ...i, plan: (other as unknown as { plan: never }).plan, planDigest: (other as unknown as { planDigest: string }).planDigest }, 'limits_invalid');
  refusedRaw({ ...i, extra: 1 }, 'input_invalid');
  refusedRaw(null, 'input_invalid');
});

test('operation responses: OK only for this operation, trial and request digest with no rule; early unbound refusals stay refusals', () => {
  const ok = enc.encode(agent.operationResponse('verify-runtime', BUILT.request.trialId, BUILT.digest, true, []));
  assert.deepEqual(parseReferenceProbeOperationResponse(ok, 'verify-runtime', BUILT), { status: 'OK' });
  assert.equal(parseReferenceProbeOperationResponse(ok, 'install-bundle', BUILT).status, 'INVALID');
  for (const [trial, digest] of [['other-trial-0', BUILT.digest], [BUILT.request.trialId, `sha256:${'0'.repeat(64)}`]])
    assert.equal(parseReferenceProbeOperationResponse(enc.encode(agent.operationResponse('verify-runtime', trial!, digest!, true, [])), 'verify-runtime', BUILT).status, 'INVALID');
  for (const rule of ['reference_probe_requests_not_accepted', 'rv_requests_not_accepted', 'agent_execution_not_enabled']) {
    const id = rule === 'agent_execution_not_enabled' ? 'not-read' : 'invalid';
    const r = parseReferenceProbeOperationResponse(enc.encode(agent.operationResponse('verify-runtime', id, id, false, [rule])), 'verify-runtime', BUILT);
    assert.deepEqual(r, { status: 'REFUSED_BY_AGENT', rules: [rule] });
  }
  assert.equal(parseReferenceProbeOperationResponse(enc.encode(JSON.stringify({ format: AGENT_OPERATION_RESPONSE_FORMAT, operation: 'verify-runtime', trialId: 'invalid', requestDigest: 'invalid', ok: true, rules: [] })), 'verify-runtime', BUILT).status, 'INVALID');
});

test('trial responses: the probe format and operation are required; every other field follows the Candidate rules; output is never invented', () => {
  const req = (agent.parseReferenceProbeRequest(BUILT.bytes) as { request: agent.ReferenceProbeRequest }).request;
  const good = agent.referenceProbeTrialResponse(req, BUILT.digest, TRIAL_FACTS);
  const r = parseReferenceProbeTrialResponse(enc.encode(good), BUILT);
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.rules));
  assert.equal(r.ok && r.result.executionStatus, 'completed');
  assert.equal(r.ok && new TextDecoder().decode(r.result.output.stdout.bytes), '{"output":"abc"}\n');
  const obj = JSON.parse(good) as Record<string, unknown>;
  const bad: [string, Record<string, unknown>, string][] = [
    ['candidate format', { ...obj, format: 'phantom-repro/guest-agent-response/v1' }, 'response_format_unsupported'],
    ['rv format', { ...obj, format: agent.RV_RESPONSE_FORMAT }, 'response_format_unsupported'],
    ['operation', { ...obj, operation: 'RUNTIME_VALIDATION_1VM' }, 'response_operation_mismatch'],
    ['trial', { ...obj, trialId: 'other-trial-0' }, 'response_trial_mismatch'],
    ['digest', { ...obj, requestDigest: `sha256:${'0'.repeat(64)}` }, 'response_request_digest_mismatch'],
    ['extra key', { ...obj, verdict: 'PASS' }, 'response_schema_invalid'],
    ['stdout counts', { ...obj, stdout: { base64: 'YQ==', observedBytes: 5, truncated: false } }, 'stdout_counts_inconsistent'],
  ];
  for (const [name, v, rule] of bad) {
    const x = parseReferenceProbeTrialResponse(enc.encode(`${JSON.stringify(v)}\n`), BUILT);
    assert.ok(!x.ok && x.rules.includes(rule), `${name}: ${JSON.stringify(x)}`);
  }
  const { operation: _o, ...noOperation } = obj;
  assert.equal(parseReferenceProbeTrialResponse(enc.encode(JSON.stringify(noOperation)), BUILT).ok, false);
  const notStarted = parseReferenceProbeTrialResponse(enc.encode(agent.referenceProbeTrialResponse(req, BUILT.digest, { ...TRIAL_FACTS, started: false })), BUILT);
  assert.ok(notStarted.ok && notStarted.result.executionStatus === 'runtime_preflight_failed' && notStarted.result.output.stdout.bytes.length === 0);
  assert.equal(parseReferenceProbeTrialResponse(new Uint8Array(6 * 1024 * 1024 + 1), BUILT).ok, false);
});
