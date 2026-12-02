// HD-0036-B1: the shared Production Preflight (reference-probe-production-preflight.ts). Dynamic tests of the pure
// decision over a synthetic TEST run request and an in-memory facts port (the existing C5 / C6 harness fixture: fresh
// registry / staging test roots, removed after the test), the harness using exactly this decision, and the production
// entries refusing before any registry, ledger, staging or file. Nothing is executed; no program starts.
// What is proven here: the decision itself (dynamic) and the place of its call in the orchestrator (static). Whether a
// future production entry reaches it before every side effect is NOT_PROVEN (PRODUCTION_PRECONDITION refuses first;
// no production facts port exists); that is an acceptance condition of B2.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { referenceProbeAuthorizationV2EnvelopeBytes } from '../src/reference-probe-authorization-v2.ts';
import { bindReferenceProbeExecution, type ReferenceProbeExecutionBindingResult } from '../src/reference-probe-execution-binding.ts';
import { runReferenceProbeHarnessCore, type ReferenceProbeHarnessPorts } from '../src/reference-probe-execution-harness.ts';
import { executeReferenceProbe, type ReferenceProbeRunRequest } from '../src/reference-probe-orchestrator.ts';
import type { RootFact } from '../src/reference-probe-production-config.ts';
import {
  PRODUCTION_PREFLIGHT_FACTS_BOUND,
  REFERENCE_PROBE_PREFLIGHT_STEPS,
  evaluateReferenceProbePreflight,
  type ReferenceProbePreflightFacts,
} from '../src/reference-probe-production-preflight.ts';
import { fakeConfigFactPortForTests, issueReferenceProbeHarnessPortsForTests } from '../src/testing/reference-probe-readiness-for-tests.ts';
import { CONTEXT } from './support/lima-fakes.ts';
import { T0, TIMEOUTS, envelopeOf, executionInput, payloadOf } from './support/reference-probe-c3c4-fixtures.ts';
import { PROBE_RUN_ID, harness } from './support/reference-probe-c5c6-fixtures.ts';

const TMP = fs.realpathSync(os.tmpdir());
const UID = os.userInfo().uid;
const POLICY = 'a'.repeat(64);
let seq = 0;
const synthetic = (p: string): RootFact => ({ kind: 'DIRECTORY', realPath: p, ownerUid: UID, mode: 0o40700, ancestorHasLink: false });
const lfact = (p: string): RootFact => { const st = fs.lstatSync(p); return { kind: 'DIRECTORY', realPath: fs.realpathSync(p), ownerUid: st.uid, mode: st.mode, ancestorHasLink: false }; };
const tree = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [`${e.name}/`, ...tree(path.join(dir, e.name)).map((x) => `${e.name}/${x}`)] : [e.name])).sort();

// A synthetic TEST run request and its facts port (no execution).
function setup(t: TestContext) {
  const h = harness(t);
  seq += 1;
  const tag = `${process.pid}-pf${seq}`;
  const ctx = { ...CONTEXT, limaHome: `/private/tmp/phantom-rc-lima-home-${tag}` };
  const configDir = `/private/tmp/phantom-rc-vm-config-root-${tag}`;
  const evidenceRoot = `${TMP}/phantom-rc-evidence-root-${tag}`;
  const input = executionInput({ probeRunId: PROBE_RUN_ID, transfer: { lima: ctx, stagingRoot: path.join(h.stagingRoot, PROBE_RUN_ID), timeoutsMs: TIMEOUTS } }, h.fixture.plan);
  const execution = bindReferenceProbeExecution(input) as Extract<ReferenceProbeExecutionBindingResult, { ok: true }>;
  assert.ok(execution.ok);
  const envelope = referenceProbeAuthorizationV2EnvelopeBytes(envelopeOf(h.key, payloadOf({ ...h.fixture, input, execution }, h.key)))!;
  const run: ReferenceProbeRunRequest = { ...h.request, envelopeBytes: envelope, executionInput: input, limaContext: ctx, configDir };
  const roots: Record<string, RootFact> = { [h.registryRoot]: lfact(h.registryRoot), [h.stagingRoot]: lfact(h.stagingRoot), [evidenceRoot]: synthetic(evidenceRoot), [configDir]: synthetic(configDir), [ctx.limaHome]: synthetic(ctx.limaHome) };
  const facts = (over: Partial<Record<keyof ReferenceProbePreflightFacts, unknown>> = {}): ReferenceProbePreflightFacts => ({
    policy: () => ({ policySha256: POLICY }), configFacts: fakeConfigFactPortForTests({ uid: UID, tmpRoot: TMP, facts: roots }).port,
    syntheticArchiveSha256: h.context.syntheticRuntimeArchiveSha256, shasumsText: () => undefined, anchors: () => h.context.anchors, referenceEpochMs: () => T0,
    watchdog: { heartbeatTimeoutMs: 30_000, marginMs: 5_000 }, ...over,
  } as ReferenceProbePreflightFacts);
  return { h, run, evidenceRoot, facts };
}
const steps = (r: ReturnType<typeof evaluateReferenceProbePreflight>) => r.records.map((x) => `${x.step}:${x.status}`);

test('B1 preflight: a complete TEST request passes the six steps in order; the pass grants nothing', (t) => {
  const s = setup(t);
  const r = evaluateReferenceProbePreflight('TEST', s.run, s.evidenceRoot, s.facts());
  assert.equal(r.ok, true, JSON.stringify(r.records));
  assert.deepEqual(steps(r), REFERENCE_PROBE_PREFLIGHT_STEPS.map((x) => `${x}:PASS`));
  assert.deepEqual([...REFERENCE_PROBE_PREFLIGHT_STEPS], ['POLICY', 'AUTHORIZATION_SCOPE', 'ROOTS', 'RUNTIME_ARCHIVE', 'TRUST_ANCHOR', 'WATCHDOG']);
  if (r.ok) assert.deepEqual([r.policySha256, r.archivePinMode, r.executionPermission, r.authorization.probeRunId], [POLICY, 'SYNTHETIC_TEST_PIN', 'NOT_GRANTED', PROBE_RUN_ID]);
});

test('B1 preflight: every missing, malformed or throwing fact and every out-of-scope request refuses at its own step; nothing after it is asked', (t) => {
  const s = setup(t);
  const asked: string[] = [];
  const spy = (name: string, v: unknown) => () => { asked.push(name); return v; };
  const throwing = () => { throw new Error('fact port down'); };
  const otherPlan = { ...s.run, executionInput: { ...s.run.executionInput, probeRunId: 'rp-other' } };
  const cases: [string, unknown, unknown, unknown, string, string][] = [
    ['unknown origin', 'STAGING', s.run, s.facts(), 'POLICY', 'preflight_origin_unknown'],
    ['no facts port', 'TEST', s.run, undefined, 'POLICY', 'preflight_facts_unavailable'],
    ['a facts member missing', 'TEST', s.run, (({ anchors: _a, ...rest }) => rest)(s.facts()), 'POLICY', 'preflight_facts_malformed'],
    ['a fact that is not a function', 'TEST', s.run, s.facts({ policy: { policySha256: POLICY } }), 'POLICY', 'preflight_facts_malformed'],
    ['policy throws', 'TEST', s.run, s.facts({ policy: throwing }), 'POLICY', 'policy_fact_unavailable'],
    ['policy digest malformed', 'TEST', s.run, s.facts({ policy: () => ({ policySha256: 'x' }) }), 'POLICY', 'policy_fact_unavailable'],
    ['envelope unreadable', 'TEST', { ...s.run, envelopeBytes: new Uint8Array([1]) }, s.facts(), 'AUTHORIZATION_SCOPE', 'authorization_envelope_unreadable'],
    ['another probe run', 'TEST', otherPlan, s.facts(), 'AUTHORIZATION_SCOPE', 'probe_run_id_not_request'],
    ['Lima context not the bound one', 'TEST', { ...s.run, limaContext: { ...s.run.limaContext, limaHome: '/private/tmp/other' } }, s.facts(), 'AUTHORIZATION_SCOPE', 'lima_context_not_bound_transfer_context'],
    ['no roots fact port', 'TEST', s.run, s.facts({ configFacts: undefined }), 'ROOTS', 'fact_port_absent'],
    ['no evidence root', 'TEST', s.run, s.facts(), 'ROOTS', 'evidence:root_not_normalized_absolute'],
    ['synthetic archive digest not declared', 'TEST', s.run, s.facts({ syntheticArchiveSha256: undefined }), 'RUNTIME_ARCHIVE', 'synthetic_archive_digest_not_declared'],
    ['synthetic archive digest other', 'TEST', s.run, s.facts({ syntheticArchiveSha256: 'b'.repeat(64) }), 'RUNTIME_ARCHIVE', 'synthetic_archive_digest_mismatch'],
    ['no anchor', 'TEST', s.run, s.facts({ anchors: () => [] }), 'TRUST_ANCHOR', 'trust_anchor_absent'],
    ['anchors throw', 'TEST', s.run, s.facts({ anchors: throwing }), 'TRUST_ANCHOR', 'trust_anchor_absent'],
    ['no watchdog', 'TEST', s.run, s.facts({ watchdog: undefined }), 'WATCHDOG', 'external_watchdog_not_configured'],
    ['watchdog null', 'TEST', s.run, s.facts({ watchdog: null }), 'WATCHDOG', 'external_watchdog_not_configured'],
    ['watchdog timeout zero', 'TEST', s.run, s.facts({ watchdog: { heartbeatTimeoutMs: 0, marginMs: 1 } }), 'WATCHDOG', 'external_watchdog_not_configured'],
  ];
  for (const [name, origin, run, facts, step, rule] of cases) {
    const evidence = name === 'no evidence root' ? undefined : s.evidenceRoot;
    const r = evaluateReferenceProbePreflight(origin, run, evidence, facts);
    assert.equal(r.ok, false, name);
    if (!r.ok) {
      assert.equal(r.step, step, name);
      assert.ok(r.rules.some((x) => x === rule || x.startsWith(rule)), `${name}: ${JSON.stringify(r.rules)}`);
      assert.equal(r.records.at(-1)?.status, 'REFUSED', name);
      assert.ok(r.records.slice(0, -1).every((x) => x.status === 'PASS'), name);
      assert.equal(r.records.length, REFERENCE_PROBE_PREFLIGHT_STEPS.indexOf(step as never) + 1, `${name}: nothing after the refusal`);
      assert.equal(r.executionPermission, 'NOT_GRANTED');
    }
  }
  // Lazily asked, in order: a POLICY refusal asks nothing after the policy.
  const r = evaluateReferenceProbePreflight('TEST', s.run, s.evidenceRoot, s.facts({ policy: spy('policy', undefined), anchors: spy('anchors', []), shasumsText: spy('shasums', undefined), referenceEpochMs: spy('reference', T0) }));
  assert.deepEqual([r.ok, asked], [false, ['policy']]);
  // An accessor that throws (a Proxy over the facts port) is an internal refusal, never a pass.
  const trap = new Proxy(s.facts(), { getOwnPropertyDescriptor: () => { throw new Error('trap'); } });
  const p = evaluateReferenceProbePreflight('TEST', s.run, s.evidenceRoot, trap);
  assert.deepEqual([p.ok, !p.ok && p.rules], [false, ['preflight_internal_error']]);
});

test('B1 preflight: PRODUCTION refuses every facts port (TEST facts included) before any fact is asked; no production facts port can be issued', (t) => {
  const s = setup(t);
  const asked: string[] = [];
  const counted = s.facts({ policy: () => { asked.push('policy'); return { policySha256: POLICY }; } });
  for (const facts of [counted, Object.freeze({ ...counted }), s.facts(), undefined]) {
    const r = evaluateReferenceProbePreflight('PRODUCTION', s.run, s.evidenceRoot, facts);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.step, 'POLICY');
      assert.deepEqual(r.rules, [facts === undefined ? 'preflight_facts_unavailable' : 'production_preflight_facts_not_bound']);
    }
  }
  assert.deepEqual(asked, [], 'no fact was asked for PRODUCTION');
  assert.equal(PRODUCTION_PREFLIGHT_FACTS_BOUND, false);
});

test('B1 preflight: the harness records exactly the shared decision (same steps, statuses and rules) for a pass and for each refusal', async (t) => {
  const s = setup(t);
  const variants: Partial<Record<keyof ReferenceProbePreflightFacts, unknown>>[] = [
    { watchdog: undefined }, { anchors: () => [] }, { syntheticArchiveSha256: 'c'.repeat(64) }, { configFacts: undefined }, { policy: () => undefined },
  ];
  for (const over of variants) {
    const facts = s.facts(over);
    let executed = 0;
    const ports: ReferenceProbeHarnessPorts = {
      ...facts, execute: async () => { executed += 1; throw new Error('not reached'); }, precondition: () => [], environment: () => undefined,
      artifact: (role) => ({ role, failure: 'MISSING' }), commandsAfterSeal: () => null, timing: () => undefined,
    } as ReferenceProbeHarnessPorts;
    const request = { run: s.run, evidenceRoot: s.evidenceRoot, expected: {}, observed: { goldenDigest: null, humanGateDigest: null } };
    const h = await runReferenceProbeHarnessCore(request, issueReferenceProbeHarnessPortsForTests(ports));
    const shared = evaluateReferenceProbePreflight('TEST', s.run, s.evidenceRoot, facts);
    assert.deepEqual(h.preflight.slice(2).map((x) => [x.step, x.status, [...x.rules]]), shared.records.map((x) => [x.step, x.status, [...x.rules]]), JSON.stringify(Object.keys(over)));
    assert.deepEqual([h.stage, h.executeCalls, executed], ['PREFLIGHT_REFUSED', 0, 0]);
  }
});

test('B1 preflight: the production entry without the harness is refused before any registry, ledger, staging or file (PRODUCTION_PRECONDITION unchanged)', async (t) => {
  const s = setup(t);
  const before = [tree(s.h.registryRoot), tree(s.h.stagingRoot)];
  const r = await executeReferenceProbe(s.run);
  assert.equal(r.result, 'REFUSED');
  if (r.result === 'REFUSED') {
    assert.equal(r.stage, 'PRODUCTION_PRECONDITION');
    assert.deepEqual([...r.rules], ['operation_not_enabled', 'trust_anchor_absent', 'probe_transport_authority_not_enabled', 'production_staging_write_not_authorized',
      'production_private_ledger_write_not_authorized', 'run_timer_absent']);
  }
  assert.deepEqual([tree(s.h.registryRoot), tree(s.h.stagingRoot)], before, 'no registry, ledger, journal or staging byte changed');
});

// The order inside the orchestrator cannot be reached dynamically in this scope (the precondition refuses first): it is
// pinned statically. "static:" is not dynamic evidence; the reachability on a production entry is NOT_PROVEN.
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const code = (f: string) => fs.readFileSync(path.join(SRC, f), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
test('static: the orchestrator runs the shared Preflight on the production path only, after the precondition and before every registry, ledger, staging, file or observation', () => {
  const o = code('reference-probe-orchestrator.ts');
  const core = o.slice(o.indexOf('export async function runReferenceProbeCore('));
  const pre = core.indexOf("if (rules.length > 0) return refused('PRODUCTION_PRECONDITION', rules);");
  const call = core.indexOf("const preflight = evaluateReferenceProbePreflight('PRODUCTION', request, undefined, caps.preflightFacts);");
  const refuse = core.indexOf("if (!preflight.ok) return refused('PRODUCTION_PREFLIGHT', preflight.rules);");
  assert.ok(pre > 0 && call > pre && refuse > call, `${pre} ${call} ${refuse}`);
  const block = core.slice(core.indexOf("if (origin === 'PRODUCTION') {"), core.indexOf('const timer = caps.timer;'));
  assert.ok(block.includes(core.slice(call, refuse)), 'inside the PRODUCTION branch');
  for (const later of ['const timer = caps.timer;', 'bindReferenceProbeExecution(', 'decideReferenceProbeAdmission(', 'caps.openRegistry(', 'auditReferenceProbeStaging(', 'caps.readClock()',
    'evaluateReferenceProbeGate(', 'observeReferenceProbeIntegrity(', 'ReferenceProbeStagingWriter.open('])
    assert.ok(core.indexOf(later) > refuse, later);
  assert.equal(o.split('evaluateReferenceProbePreflight(').length - 1, 1, 'one call site');
  assert.ok(o.includes('  preflightFacts: undefined,\n'), 'no production facts port is bound');
  const p = code('reference-probe-production-preflight.ts');
  assert.ok(p.includes('export const PRODUCTION_PREFLIGHT_FACTS_BOUND = false as const;'));
  assert.ok(!/PRODUCTION_FACTS\.add\(/.test(p), 'no issuer of production facts');
  assert.ok(p.indexOf("if (origin === 'PRODUCTION' && !PRODUCTION_FACTS.has(facts)) return refuse(['production_preflight_facts_not_bound']);") < p.indexOf('ask(p.policy)'));
  assert.ok(p.includes('pin: NODE_RUNTIME_PIN,'), 'production always checks NODE_RUNTIME_PIN');
  const h = code('reference-probe-execution-harness.ts');
  assert.equal(h.split('evaluateReferenceProbePreflight(').length - 1, 1);
  assert.ok(createHash('sha256').update(p).digest('hex').length === 64);
});
