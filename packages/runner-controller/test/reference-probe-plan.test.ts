// HD-0027 WP-B: Reference Probe Plan and Integrity Binding (pure, non-executing). Nothing here runs the harness, the
// dependency, a VM or a Guest; the case bytes are read as data only. No file is written.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { intakeCasePackage, type CaseIntake } from '../src/case-intake.ts';
import { computeExecutionIntegrityManifest, readGuestAgentTree } from '../src/code-integrity.ts';
import { planFourCellDraft } from '../src/four-cell-plan.ts';
import {
  REFERENCE_PROBE_BINDING_FORMAT,
  REFERENCE_PROBE_RUNTIME_PIN,
  bindReferenceProbe,
  checkProbeIntegrityDigest,
  verifyReferenceProbeBinding,
} from '../src/reference-probe-binding.ts';
import {
  HD_0026_A_HARNESS_ACCEPTANCE,
  REFERENCE_PROBE_TARGET,
  checkReferenceProbeLimits,
  checkReferenceProbePlan,
  isIssuedReferenceProbePlan,
  planReferenceProbe,
  type ReferenceProbePlanInput,
  type ReferenceProbePlanResult,
} from '../src/reference-probe-plan.ts';
import { NODE_RUNTIME_PIN } from '../src/runtime-pin.ts';
import { LIMITS } from './fixtures/case-intake/candy-case.ts';
import {
  REAL_CONTRACT_REVISION,
  REAL_HARNESS_NOTICE,
  REAL_STRIP,
  REAL_STRIP_DIR,
  STRIP_SCENARIOS,
  buildV3Case,
  realStripHarness,
  realStripInput,
  realStripSides,
  type ScenarioSpec,
} from './fixtures/case-intake/real-oss-case.ts';
import { syntheticRuntimeProfile } from './support/fixtures.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const EVIDENCE = JSON.parse(fs.readFileSync(path.join(REAL_STRIP_DIR, 'evidence.json'), 'utf8'));
const RUN_ID = 'real-strip-final-newline';
const PROFILE = syntheticRuntimeProfile();
// The draft limits of the whole case (48 trials) and the probe's own limits (one trial, one VM).
const DRAFT_LIMITS = Object.freeze({ ...LIMITS, maxTrials: 48, maxVms: 48, runBudgetMs: 288000 });
const PROBE_LIMITS = Object.freeze({ ...LIMITS, maxTrials: 1, maxVms: 1, runBudgetMs: 6000 });
const SELECTION = Object.freeze([Object.freeze({ cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 1 })]);

function intakeOf(c: unknown): CaseIntake {
  const r = intakeCasePackage(c as never);
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.errors));
  return (r as { intake: CaseIntake }).intake;
}
const REAL = intakeOf(realStripInput());
const input = (over: Partial<ReferenceProbePlanInput> = {}): ReferenceProbePlanInput =>
  ({ runId: RUN_ID, intake: REAL, runtimeProfile: PROFILE, draftLimits: DRAFT_LIMITS, probeLimits: PROBE_LIMITS, selection: SELECTION, ...over });
const okPlan = () => {
  const r = planReferenceProbe(input());
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.rules));
  return r as Extract<ReferenceProbePlanResult, { ok: true }>;
};
const refused = (r: ReferenceProbePlanResult, rule: string) => {
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.rules.includes(rule as never), `${rule} not in ${JSON.stringify(r)}`);
};
// A validly sealed real case with one change (a byte of the harness, of a dependency side, or a scenario input).
function realCaseWith(change: { harness?: (h: Record<string, Uint8Array>) => void; after?: (f: Record<string, Uint8Array>) => void; before?: (f: Record<string, Uint8Array>) => void; scenarios?: readonly ScenarioSpec[] }) {
  const sides = realStripSides();
  const harness = realStripHarness();
  change.harness?.(harness);
  change.after?.(sides.after.files as Record<string, Uint8Array>);
  change.before?.(sides.before.files as Record<string, Uint8Array>);
  return buildV3Case({
    caseId: REAL_STRIP.caseId, referenceId: REAL_STRIP.referenceId, depName: REAL_STRIP.depName, before: sides.before, after: sides.after, harness,
    scenarios: change.scenarios ?? STRIP_SCENARIOS, harnessNotice: REAL_HARNESS_NOTICE, contractRevision: REAL_CONTRACT_REVISION,
  });
}
// Flips the lowest bit of the first byte of `needle` (inside a comment or a string), so the file stays well formed.
const flip = (b: Uint8Array, needle: string) => {
  const c = new Uint8Array(b);
  const i = new TextDecoder().decode(c).indexOf(needle);
  assert.ok(i >= 0, needle);
  c[i]! ^= 1;
  return c;
};
const HARNESS_NEEDLE: Record<string, string> = { 'run-harness.js': 'Invocation', 'call-target.js': 'Calls the target', 'package.json': 'Never executed' };
const DEP_NEEDLE: Record<string, string> = { 'index.js': 'stripFinalNewline(input)', 'package.json': 'Strip the final' };
const eim = () => {
  const m = computeExecutionIntegrityManifest(REPO);
  assert.ok(m.ok);
  return (m as { digest: string }).digest;
};
const guest = () => {
  const g = readGuestAgentTree(REPO);
  assert.ok(g.ok);
  return (g as { digest: string }).digest;
};

test('the probe target values are the reviewed case values (evidence.json offlineCaseFlow, HD-0026-a, the runtime pin)', () => {
  const t = REFERENCE_PROBE_TARGET;
  const flow = EVIDENCE.offlineCaseFlow;
  assert.equal(t.caseDigest, flow.caseDigest);
  assert.equal(t.r1BundleDigest, flow.referenceBundles.R1);
  assert.equal(t.dependency.targetArtifactDigest, flow.targetArtifactDigests.after);
  assert.equal(REAL.caseDigest, t.caseDigest);
  assert.equal(REAL.reproContractDigest, t.reproContractDigest);
  assert.deepEqual([t.cell, t.scenarioId, t.input, t.trialNumber, t.nodeVersion], ['R1', 'ctl-plain', 'abc', 1, '26.13.0']);
  assert.equal(STRIP_SCENARIOS.find((s) => s.scenarioId === 'ctl-plain')?.input, 'abc');
  assert.equal(NODE_RUNTIME_PIN.version, '26.13.0');
  // HD-0026-a: the three accepted files and their SHA-256, exactly as the evidence and the generated harness bytes.
  const h = EVIDENCE.harness;
  assert.equal(h.humanReview.decisionId, HD_0026_A_HARNESS_ACCEPTANCE.decisionId);
  assert.equal(h.humanReview.result, HD_0026_A_HARNESS_ACCEPTANCE.result);
  assert.equal(h.authoredBy, HD_0026_A_HARNESS_ACCEPTANCE.authoredBy);
  assert.equal(h.license.spdx, HD_0026_A_HARNESS_ACCEPTANCE.licenseSpdx);
  const sorted = (x: { path: string; sha256: string }[]) => [...x].sort((a, b) => (a.path < b.path ? -1 : 1));
  assert.deepEqual(sorted(h.files), HD_0026_A_HARNESS_ACCEPTANCE.files);
  assert.deepEqual(sorted(Object.entries(realStripHarness()).map(([p, b]) => ({ path: p, sha256: createHash('sha256').update(b).digest('hex') }))), HD_0026_A_HARNESS_ACCEPTANCE.files);
  assert.ok((HD_0026_A_HARNESS_ACCEPTANCE.scenarios as readonly string[]).includes('ctl-plain'));
});

test('exactly R1 x ctl-plain x trial 1 of the existing Four-Cell Draft is selected; the plan is not executable and grants nothing', () => {
  const { plan, planDigest } = okPlan();
  const draft = planFourCellDraft({ runId: RUN_ID, intake: REAL, runtimeProfile: PROFILE, limits: DRAFT_LIMITS });
  assert.ok(draft.ok);
  if (!draft.ok) return;
  const d = draft.plan.trials.filter((x) => x.cell === 'R1' && x.scenarioId === 'ctl-plain' && x.trialNumber === 1);
  assert.equal(d.length, 1);
  assert.deepEqual(plan.trial, { trialId: d[0]!.trialId, resourceId: d[0]!.resourceId, vmName: d[0]!.vmName, cell: 'R1', scenarioId: 'ctl-plain', scenarioNumber: 4, trialNumber: 1 });
  assert.equal(plan.trial.trialId, 'real-strip-final-newline-r1-s4-t1');
  assert.equal(plan.draft.planDigest, draft.planDigest);
  assert.equal(plan.draft.totalTrials, 48);
  assert.equal(plan.bundle.bundleDigest, REFERENCE_PROBE_TARGET.r1BundleDigest);
  assert.equal(plan.targetArtifact.version, '4.0.0');
  assert.equal(plan.scenario.sha256, REFERENCE_PROBE_TARGET.scenarioSha256);
  assert.deepEqual(plan.invocation.argv, ['/opt/phantom/node/bin/node', '/phantom/app/run-harness.js', '/phantom/in/scenario.json']);
  assert.deepEqual([plan.executable, plan.executionStatus, plan.executionPermission, plan.verdict, plan.purpose], [false, 'NOT_RUN', 'NOT_GRANTED', 'NONE', 'ENVIRONMENT_PROBE_ONLY']);
  assert.deepEqual(plan.totals, { trials: 1, vms: 1, requiredRunBudgetMs: 6000 });
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.trial) && Object.isFrozen(plan.limits));
  assert.ok(isIssuedReferenceProbePlan(plan));
  assert.deepEqual(checkReferenceProbePlan(plan, planDigest), []);
  // Deterministic: the same input gives the same digest.
  assert.equal(okPlan().planDigest, planDigest);
});

test('another cell, another scenario, another trial number or more than one trial is refused', () => {
  for (const cell of ['R0', 'P0', 'P1', 'r1', ''])
    refused(planReferenceProbe(input({ selection: [{ cell, scenarioId: 'ctl-plain', trialNumber: 1 }] })), 'selection_not_probe_target');
  for (const scenarioId of ['bug-cr', 'ctl-lf', 'ctl-crlf', 'ctl-plain ', 'CTL-PLAIN'])
    refused(planReferenceProbe(input({ selection: [{ cell: 'R1', scenarioId, trialNumber: 1 }] })), 'selection_not_probe_target');
  for (const trialNumber of [0, 2, 3, 1.5, -1])
    refused(planReferenceProbe(input({ selection: [{ cell: 'R1', scenarioId: 'ctl-plain', trialNumber }] })), 'selection_not_probe_target');
  refused(planReferenceProbe(input({ selection: [SELECTION[0]!, SELECTION[0]!] })), 'selection_more_than_one_trial');
  refused(planReferenceProbe(input({ selection: [SELECTION[0]!, { cell: 'R1', scenarioId: 'ctl-plain', trialNumber: 2 }] })), 'selection_more_than_one_trial');
  refused(planReferenceProbe(input({ selection: [] })), 'selection_invalid');
  refused(planReferenceProbe(input({ selection: [{ ...SELECTION[0]!, extra: 1 } as never] })), 'selection_invalid');
  refused(planReferenceProbe(input({ selection: 'R1' as never })), 'selection_invalid');
});

test('the 48-trial draft limits and the one-trial probe limits are separate', () => {
  // The draft limits are never accepted as probe limits.
  refused(planReferenceProbe(input({ probeLimits: DRAFT_LIMITS })), 'probe_limits_not_one_trial');
  refused(planReferenceProbe(input({ probeLimits: DRAFT_LIMITS })), 'probe_limits_not_one_vm');
  refused(planReferenceProbe(input({ probeLimits: DRAFT_LIMITS })), 'probe_limits_equal_draft_limits');
  refused(planReferenceProbe(input({ probeLimits: { ...PROBE_LIMITS, maxTrials: 2 } })), 'probe_limits_not_one_trial');
  refused(planReferenceProbe(input({ probeLimits: { ...PROBE_LIMITS, maxVms: 2 } })), 'probe_limits_not_one_vm');
  refused(planReferenceProbe(input({ probeLimits: { ...PROBE_LIMITS, maxTrials: 0, maxVms: 0 } })), 'probe_limits_not_one_trial');
  refused(planReferenceProbe(input({ probeLimits: { ...PROBE_LIMITS, runBudgetMs: 5999 } })), 'probe_limits_invalid');
  refused(planReferenceProbe(input({ probeLimits: { ...PROBE_LIMITS, cpuPercent: 5 } })), 'probe_limits_invalid');
  refused(planReferenceProbe(input({ probeLimits: { ...PROBE_LIMITS, extra: 1 } as never })), 'probe_limits_invalid');
  refused(planReferenceProbe(input({ probeLimits: Object.create(PROBE_LIMITS) })), 'probe_limits_invalid');
  // Probe limits are never enough for the draft: the 48-trial draft needs its own limits and is refused with the probe's.
  refused(planReferenceProbe(input({ draftLimits: PROBE_LIMITS })), 'probe_limits_equal_draft_limits');
  refused(planReferenceProbe(input({ draftLimits: { ...PROBE_LIMITS, runBudgetMs: 7000 } })), 'draft_refused');
  const { plan } = okPlan();
  assert.equal(plan.limits.maxTrials, 1);
  assert.equal(plan.limits.maxVms, 1);
  assert.equal(plan.draft.totalTrials, 48);
  assert.deepEqual(checkReferenceProbeLimits(PROBE_LIMITS), []);
  assert.deepEqual([...checkReferenceProbeLimits(DRAFT_LIMITS)].sort(), ['probe_limits_not_one_trial', 'probe_limits_not_one_vm']);
});

test('a one-byte change of the case, the harness, the 4.0.0 artifact, the 3.0.0 side or the scenario refuses the plan', () => {
  const plan = (c: unknown) => planReferenceProbe(input({ intake: intakeOf(c) }));
  for (const file of ['run-harness.js', 'call-target.js', 'package.json']) {
    const r = plan(realCaseWith({ harness: (h) => { h[file] = flip(h[file]!, HARNESS_NEEDLE[file]!); } }));
    for (const rule of ['case_digest_mismatch', 'harness_not_accepted', 'reference_snapshot_mismatch', 'r1_bundle_mismatch']) refused(r, rule);
  }
  for (const file of ['index.js', 'package.json']) {
    const r = plan(realCaseWith({ after: (f) => { f[file] = flip(f[file]!, DEP_NEEDLE[file]!); } }));
    for (const rule of ['case_digest_mismatch', 'target_artifact_mismatch', 'r1_bundle_mismatch']) refused(r, rule);
  }
  // The 3.0.0 side is not in R1, but it is part of the case: the Case Digest catches it.
  const before = plan(realCaseWith({ before: (f) => { f['index.js'] = flip(f['index.js']!, 'stripFinalNewline(input)'); } }));
  refused(before, 'case_digest_mismatch');
  assert.ok(!before.ok && !before.rules.includes('r1_bundle_mismatch'));
  // ctl-plain input "abc" -> "abd" (one byte), or ctl-plain removed.
  const scen = STRIP_SCENARIOS.map((s) => (s.scenarioId === 'ctl-plain' ? { ...s, input: 'abd' } : s));
  for (const rule of ['case_digest_mismatch', 'scenario_mismatch']) refused(plan(realCaseWith({ scenarios: scen })), rule);
  refused(plan(realCaseWith({ scenarios: STRIP_SCENARIOS.filter((s) => s.scenarioId !== 'ctl-plain') })), 'scenario_mismatch');
  // The synthetic v3 case is never the probe target.
  refused(planReferenceProbe(input({ intake: REAL, runId: 'Bad_Id' })), 'run_id_invalid');
  refused(planReferenceProbe(input({ intake: structuredClone(REAL) as never })), 'intake_not_issued');
  refused(planReferenceProbe(input({ runtimeProfile: { ...PROFILE, runtime: { kind: 'node', version: '26.8.1' } } })), 'runtime_profile_not_pinned');
});

test('a copied or edited plan, or another digest, is refused', () => {
  const { plan, planDigest } = okPlan();
  assert.deepEqual(checkReferenceProbePlan(structuredClone(plan), planDigest), ['plan_not_issued']);
  assert.deepEqual(checkReferenceProbePlan(plan, `sha256:${'0'.repeat(64)}`), ['plan_digest_mismatch']);
  assert.equal(isIssuedReferenceProbePlan({ ...plan }), false);
  assert.throws(() => { (plan.trial as { trialNumber: number }).trialNumber = 2; });
});

test('Integrity Binding: every bound value, eim-v2 and the guest Agent digest; a changed field is detected', () => {
  const { plan, planDigest } = okPlan();
  const integrityManifestDigest = eim();
  const guestAgentDigest = guest();
  const b = bindReferenceProbe({ plan, planDigest, integrityManifestDigest, guestAgentDigest });
  assert.ok(b.ok, b.ok ? '' : JSON.stringify(b.rules));
  if (!b.ok) return;
  const x = b.binding;
  assert.equal(x.format, REFERENCE_PROBE_BINDING_FORMAT);
  assert.equal(x.operation, 'REFERENCE_PROBE_1TRIAL');
  assert.equal(x.executionPermission, 'NOT_GRANTED');
  assert.equal(x.case.caseDigest, REFERENCE_PROBE_TARGET.caseDigest);
  assert.equal(x.case.reproContractDigest, REFERENCE_PROBE_TARGET.reproContractDigest);
  assert.deepEqual(x.harness.files, HD_0026_A_HARNESS_ACCEPTANCE.files);
  assert.equal(x.harness.acceptance.decisionId, 'HD-0026-a');
  assert.equal(x.referenceSnapshot.snapshotDigest, REFERENCE_PROBE_TARGET.referenceAppSnapshotDigest);
  assert.equal(x.targetArtifact.targetArtifactDigest, REFERENCE_PROBE_TARGET.dependency.targetArtifactDigest);
  assert.equal(x.r1Bundle.bundleDigest, REFERENCE_PROBE_TARGET.r1BundleDigest);
  assert.equal(x.scenario.inputDigest, REFERENCE_PROBE_TARGET.scenarioInputDigest);
  assert.equal(x.trial.trialId, plan.trial.trialId);
  assert.equal(x.probePlan.planDigest, planDigest);
  assert.deepEqual(x.runtime, { nodeVersion: '26.13.0', nodeArchiveSha256: NODE_RUNTIME_PIN.sha256, limaVersion: '2.2.1', guestImageSha256: REFERENCE_PROBE_RUNTIME_PIN.guestImageSha256, vmType: 'vz', trialModel: 'FRESH_VM_PER_TRIAL' });
  assert.equal(x.guestAgentDigest, guestAgentDigest);
  assert.equal(x.integrityManifestDigest, integrityManifestDigest);
  const inputs = { plan, planDigest, integrityManifestDigest, guestAgentDigest };
  assert.deepEqual(verifyReferenceProbeBinding(x, b.bindingDigest, inputs), []);
  // One changed field anywhere in the record is detected.
  const paths: string[][] = [['case', 'caseDigest'], ['case', 'reproContractDigest'], ['harness', 'files', '0', 'sha256'], ['referenceSnapshot', 'snapshotDigest'],
    ['targetArtifact', 'targetArtifactDigest'], ['r1Bundle', 'bundleDigest'], ['scenario', 'sha256'], ['trial', 'trialNumber'], ['probePlan', 'planDigest'],
    ['runtime', 'nodeVersion'], ['runtime', 'guestImageSha256'], ['guestAgentDigest'], ['integrityManifestDigest'], ['limits', 'maxTrials'], ['executionPermission']];
  for (const p of paths) {
    const copy = structuredClone(x) as unknown as Record<string, unknown>;
    let o = copy as Record<string, unknown>;
    for (const k of p.slice(0, -1)) o = o[k] as Record<string, unknown>;
    const last = p[p.length - 1]!;
    o[last] = typeof o[last] === 'number' ? (o[last] as number) + 1 : `${String(o[last]).slice(0, -1)}${String(o[last]).endsWith('0') ? '1' : '0'}`;
    assert.deepEqual(verifyReferenceProbeBinding(copy, b.bindingDigest, inputs), ['binding_content_mismatch'], p.join('.'));
  }
  assert.deepEqual(verifyReferenceProbeBinding(x, `sha256:${'0'.repeat(64)}`, inputs), ['binding_digest_mismatch']);
  // A binding computed for another Agent tree or code tree is another binding.
  assert.deepEqual(verifyReferenceProbeBinding(x, b.bindingDigest, { ...inputs, guestAgentDigest: `sha256:${'1'.repeat(64)}` }), ['binding_content_mismatch', 'binding_digest_mismatch']);
  assert.deepEqual(verifyReferenceProbeBinding(x, b.bindingDigest, { ...inputs, integrityManifestDigest: `eim-v2:sha256:${'1'.repeat(64)}` }), ['binding_content_mismatch', 'binding_digest_mismatch']);
});

test('Integrity Binding: eim-v2 only, a valid Agent digest, an issued plan with its own digest', () => {
  const { plan, planDigest } = okPlan();
  const base = { plan, planDigest, integrityManifestDigest: `eim-v2:sha256:${'a'.repeat(64)}`, guestAgentDigest: `sha256:${'b'.repeat(64)}` };
  assert.ok(bindReferenceProbe(base).ok);
  const rules = (over: object) => { const r = bindReferenceProbe({ ...base, ...over } as never); return r.ok ? [] : r.rules; };
  assert.deepEqual(rules({ integrityManifestDigest: `eim-v3:sha256:${'a'.repeat(64)}` }), ['integrity_manifest_version_confusion']);
  assert.deepEqual(rules({ integrityManifestDigest: `sha256:${'a'.repeat(64)}` }), ['integrity_digest_v1_not_accepted']);
  assert.deepEqual(rules({ integrityManifestDigest: 'eim-v2:sha256:XYZ' }), ['integrity_digest_malformed']);
  assert.deepEqual(rules({ guestAgentDigest: 'sha256:abc' }), ['guest_agent_digest_invalid']);
  assert.deepEqual(rules({ plan: structuredClone(plan) }), ['plan_not_issued']);
  assert.deepEqual(rules({ planDigest: `sha256:${'0'.repeat(64)}` }), ['plan_digest_mismatch']);
  assert.deepEqual(rules({ extra: 1 }), ['input_invalid']);
  assert.deepEqual(checkProbeIntegrityDigest(undefined), ['integrity_digest_malformed']);
});
