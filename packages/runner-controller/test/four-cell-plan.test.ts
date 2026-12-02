// HD-0023 T1: Four-Cell Plan Draft and the static safety of the T1 modules. Synthetic data only. This test reads source
// and fixture files; it writes nothing and starts no process.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CELLS, DETAILS, REASON_CODES } from '@phantom-repro/verifier-core';
import * as runner from '../src/index.ts';
import { canonicalSha256Digest } from '../src/canonical-digest.ts';
import { CASE_INTAKE_REASONS } from '../src/case-intake.ts';
import { checkPlanLimits, executeCandidateRun } from '../src/candidate-run-orchestrator.ts';
import {
  CANDIDATE_REQUIRED,
  FOUR_CELL_PLAN_HARD_MAX_TRIALS,
  FOUR_CELL_PLAN_REASONS,
  CANDIDATE_BOUND,
  bindCandidatesToPlan,
  checkFourCellPlanLimits,
  planFourCellDraft,
  type BindCandidatesResult,
  type PhantomCandidateInput,
  type FourCellPlanLimits,
  type FourCellPlanReason,
  type FourCellPlanResult,
} from '../src/four-cell-plan.ts';
import { vmNameFor } from '../src/lima-command.ts';
import { CANARY, LIMITS, candyInput, candyIntake, candyPhantoms, repositoryRoot, seal, sha256Hex, utf8, type Json } from './fixtures/case-intake/candy-case.ts';
import * as gen from '../../candidate-generator/src/index.ts';
import { computeArtifactDigest } from '@phantom-repro/verifier-core';
import { syntheticRuntimeProfile } from './support/fixtures.ts';

const RUN_ID = 'case-plan-synthetic';
const PROFILE = syntheticRuntimeProfile();
// Golden value of this draft rule for the candy-counter intake, PROFILE, LIMITS and RUN_ID.
const GOLDEN_PLAN_DIGEST = 'sha256:28a2fd0086300f05be7b5b85e68fce2967693c6818019b211e7e8ae9aee9065f';

const plan = (over: Partial<{ runId: string; intake: unknown; runtimeProfile: unknown; limits: unknown }> = {}): FourCellPlanResult =>
  planFourCellDraft({ runId: RUN_ID, intake: candyIntake(), runtimeProfile: PROFILE, limits: LIMITS, ...over } as never);

function refused(r: FourCellPlanResult, ...codes: FourCellPlanReason[]) {
  assert.equal(r.ok, false, 'expected a refusal');
  if (r.ok) return [];
  // No partial plan: a refusal carries no plan and no digest.
  assert.equal(Object.hasOwn(r, 'plan'), false);
  assert.equal(Object.hasOwn(r, 'planDigest'), false);
  for (const e of r.errors) {
    assert.ok(Object.keys(e).every((k) => k === 'code' || k === 'at' || k === 'rule'), JSON.stringify(e));
    assert.ok((FOUR_CELL_PLAN_REASONS as readonly string[]).includes(e.code), e.code);
  }
  const text = JSON.stringify(r.errors);
  assert.ok(!text.includes(CANARY), 'an input value leaked into an error');
  for (const code of codes) assert.ok(r.errors.some((e) => e.code === code), `${code} not in ${text}`);
  return r.errors;
}

// An intake whose contract was edited and re-sealed (the intake itself must accept it).
function intakeWithContract(f: (k: Json) => void) {
  const c = candyInput();
  f(c.manifest.reproContract);
  c.manifest.reproContract = seal(c.manifest.reproContract);
  return candyIntake(c);
}

const profileWith = (f: (p: Json) => void) => {
  const p = structuredClone(PROFILE) as Json;
  f(p);
  return seal(p);
};

// --- normal path ---------------------------------------------------------------------------------------------------

test('T1 plan: the candy-counter intake gives a four-cell draft; R0 / R1 bound to their bundles, P0 / P1 CANDIDATE_REQUIRED', () => {
  const r = plan();
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
  const p = r.plan;
  const i = candyIntake();
  assert.equal(p.format, 'phantom-repro/four-cell-plan-draft/v1');
  assert.equal(p.status, 'DRAFT');
  assert.equal(p.executable, false);
  assert.equal(p.executionStatus, 'NOT_RUN');
  assert.equal(p.trialModel, 'FRESH_VM_PER_TRIAL');
  assert.equal(p.caseDigest, i.caseDigest);
  assert.deepEqual(p.bindings, { reproContractDigest: i.reproContractDigest, changeSetDigest: i.changeSetDigest, runtimeProfileDigest: PROFILE.digest, referenceAppSnapshotDigest: i.referenceApp.snapshotDigest });
  assert.equal(p.cells.R0.status, 'REFERENCE_BUNDLE_READY');
  assert.equal(p.cells.R0.bundleDigest, i.references.R0.bundleDigest);
  assert.equal(p.cells.R1.bundleDigest, i.references.R1.bundleDigest);
  assert.deepEqual(p.cells.R0.dependency, { name: 'candy-counter', version: '1.0.0', targetArtifactDigest: i.changeSet.beforeArtifactDigest });
  assert.deepEqual(p.cells.R1.dependency, { name: 'candy-counter', version: '1.1.0', targetArtifactDigest: i.changeSet.afterArtifactDigest });
  assert.equal(p.cells.P0.status, CANDIDATE_REQUIRED);
  assert.equal(p.cells.P1.status, CANDIDATE_REQUIRED);
  assert.deepEqual(p.cells.P0.requirement.dependency, p.cells.R0.dependency);
  assert.deepEqual(p.cells.P1.requirement.dependency, p.cells.R1.dependency);
  // P1 = P0 + the same ChangeSet; nothing describes a separately generated P1.
  assert.deepEqual(p.cells.P1.requirement.derivation, {
    rule: 'apply_same_change_set_to_p0', fromCell: 'P0', changeSetDigest: i.changeSetDigest,
    beforeArtifactDigest: i.changeSet.beforeArtifactDigest, afterArtifactDigest: i.changeSet.afterArtifactDigest, applicationScope: ['node_modules/candy-counter'],
  });
  assert.ok(!JSON.stringify(p.cells.P0).includes('candidateDigest') && !JSON.stringify(p.cells.P1).includes('candidateDigest'));
  assert.deepEqual(p.scenarios.map((s) => [s.scenarioNumber, s.scenarioId, s.inputDigest, s.scenarioSha256]), i.scenarios.map((s, k) => [k + 1, s.scenarioId, s.inputDigest, s.sha256]));
  assert.deepEqual(p.totals, { trials: 24, vms: 24, trialsByCell: { R0: 6, R1: 6, P0: 6, P1: 6 }, requiredRunBudgetMs: 144000 });
  assert.equal(r.planDigest, canonicalSha256Digest(p));
});

test('T1 plan: trial identities follow the Runner rules (order, trial id, resource id, VM name); every trial NOT_RUN', () => {
  const r = plan();
  assert.ok(r.ok);
  const contract = candyIntake().reproContract;
  let index = 0;
  const expected: string[] = [];
  contract.scenarios.forEach((s, si) => {
    for (const cell of CELLS) for (let n = 1; n <= (s.trials[cell] ?? 0); n += 1) expected.push(`${cell}:${si + 1}:${n}:${index++}`);
  });
  assert.deepEqual(r.plan.trials.map((t) => `${t.cell}:${t.scenarioNumber}:${t.trialNumber}:${t.resourceId.split('-trial-')[1]}`), expected);
  const vmNames = new Set<string>();
  for (const t of r.plan.trials) {
    assert.equal(t.trialId, `${RUN_ID}-${t.cell.toLowerCase()}-s${t.scenarioNumber}-t${t.trialNumber}`);
    assert.match(t.resourceId, new RegExp(`^${RUN_ID}-trial-\\d+$`));
    assert.equal(t.vmName, vmNameFor(t.resourceId));
    assert.equal(t.executionStatus, 'NOT_RUN');
    assert.equal(t.scenarioId, contract.scenarios[t.scenarioNumber - 1]!.scenarioId);
    if (t.side === 'reference') assert.equal(t.bundleDigest, r.plan.cells[t.cell].bundleDigest);
    else {
      assert.equal(t.candidateStatus, CANDIDATE_REQUIRED);
      assert.equal(Object.hasOwn(t, 'bundleDigest'), false);
    }
    vmNames.add(t.vmName);
  }
  assert.equal(vmNames.size, r.plan.trials.length, 'one fresh VM name per trial');
});

test('T1 plan: deterministic Plan Digest (same inputs, independent intakes); any bound input changes it', () => {
  const a = plan();
  const b = planFourCellDraft({ runId: RUN_ID, intake: candyIntake(), runtimeProfile: structuredClone(PROFILE), limits: { ...LIMITS } });
  assert.ok(a.ok && b.ok);
  assert.equal(a.planDigest, b.planDigest);
  assert.deepEqual(a.plan, b.plan);
  assert.equal(a.planDigest, GOLDEN_PLAN_DIGEST);
  const others = [
    plan({ runId: 'case-plan-other' }),
    plan({ limits: { ...LIMITS, maxTrials: 25 } }),
    plan({ runtimeProfile: profileWith((p) => { p.profileVersion = '1.0.1'; }) }),
    plan({ intake: candyIntake((() => { const c = candyInput(); c.manifest.caseId = 'candy-counter-2'; return c; })()) }),
  ];
  const digests = new Set([a.planDigest]);
  for (const o of others) {
    assert.ok(o.ok, JSON.stringify(!o.ok && o.errors));
    assert.ok(!digests.has(o.planDigest));
    digests.add(o.planDigest);
  }
});

test('T1 plan: the draft is frozen data, holds no function, command, Agent Request or Candidate', () => {
  const r = plan();
  assert.ok(r.ok);
  const walk = (v: unknown, at: string): void => {
    assert.notEqual(typeof v, 'function', at);
    if (typeof v !== 'object' || v === null) return;
    assert.ok(Object.isFrozen(v), at);
    for (const [k, x] of Object.entries(v)) walk(x, `${at}/${k}`);
  };
  walk(r, '');
  const text = JSON.stringify(r.plan);
  for (const token of ['argv', 'agentRequest', 'commands', 'limactl', 'candidateDigest', 'manifestDigest', '"executable":true', 'COMPLETED', 'PASS', 'ADOPTED'])
    assert.ok(!text.includes(token), token);
});

// --- limits --------------------------------------------------------------------------------------------------------

test('T1 plan limits: at the limit, one above, and the same decisions as the Candidate run plan limits', () => {
  assert.ok(plan({ limits: { ...LIMITS, maxTrials: 24, maxVms: 24, runBudgetMs: 144000 } }).ok);
  refused(plan({ limits: { ...LIMITS, maxTrials: 23 } }), 'plan_exceeds_authorized_trials');
  refused(plan({ limits: { ...LIMITS, maxVms: 23 } }), 'plan_exceeds_authorized_vms');
  refused(plan({ limits: { ...LIMITS, runBudgetMs: 143999 } }), 'plan_exceeds_run_budget');
  refused(plan({ limits: { ...LIMITS, trialWallMs: 1_000_000 } }), 'limits_invalid');
  refused(plan({ limits: { ...LIMITS, memoryMiB: 64 } }), 'limits_invalid');
  refused(plan({ limits: { ...LIMITS, cpuPercent: 5 } }), 'limits_invalid');
  refused(plan({ limits: { ...LIMITS, [CANARY]: 1 } }), 'limits_invalid');
  const { maxVms: _drop, ...missing } = LIMITS;
  refused(plan({ limits: missing }), 'limits_invalid');
  refused(plan({ limits: { ...LIMITS, maxTrials: 24.5 } }), 'plan_exceeds_authorized_trials');
  refused(plan({ limits: { ...LIMITS, runBudgetMs: '144000' } }), 'plan_exceeds_run_budget');
  refused(plan({ limits: null }), 'limits_invalid');
  refused(plan({ limits: Object.create(LIMITS) }), 'limits_invalid');
  // Equivalence with candidate-run-orchestrator.ts checkPlanLimits (refused in exactly the same cases).
  const variants: FourCellPlanLimits[] = [LIMITS, { ...LIMITS, maxTrials: 0 }, { ...LIMITS, maxVms: 1 }, { ...LIMITS, runBudgetMs: 0 }, { ...LIMITS, graceMs: 0 },
    { ...LIMITS, stdoutBytes: 0 }, { ...LIMITS, diskMiB: 600 }, { ...LIMITS, pids: 5000 }, { ...LIMITS, maxTrials: -1 }];
  for (const l of variants) for (const count of [0, 1, 24, 25]) {
    const ours = checkFourCellPlanLimits(count, l);
    const theirs = checkPlanLimits(count, l);
    assert.equal(ours.length === 0, theirs.length === 0, `${JSON.stringify(l)} @ ${count}`);
  }
});

test('T1 plan limits: the hard trial ceiling is enforced whatever the caller authorizes; no plan is built above it', () => {
  const huge: FourCellPlanLimits = { ...LIMITS, maxTrials: 1_000_000, maxVms: 1_000_000, runBudgetMs: 1_000_000_000 };
  const per = FOUR_CELL_PLAN_HARD_MAX_TRIALS / 8;
  const at = intakeWithContract((k) => { for (const s of k.scenarios) s.trials = { R0: per, R1: per, P0: per, P1: per }; });
  const ok = planFourCellDraft({ runId: RUN_ID, intake: at, runtimeProfile: PROFILE, limits: huge });
  assert.ok(ok.ok && ok.plan.trials.length === FOUR_CELL_PLAN_HARD_MAX_TRIALS);
  const above = intakeWithContract((k) => { for (const s of k.scenarios) s.trials = { R0: per, R1: per, P0: per, P1: per }; k.scenarios[0].trials.R0 = per + 1; });
  refused(planFourCellDraft({ runId: RUN_ID, intake: above, runtimeProfile: PROFILE, limits: huge }), 'plan_exceeds_hard_trial_ceiling');
  // A very large contract is refused from its counts alone.
  const massive = intakeWithContract((k) => { k.scenarios[0].trials.R0 = 1e9; });
  refused(planFourCellDraft({ runId: RUN_ID, intake: massive, runtimeProfile: PROFILE, limits: huge }), 'plan_exceeds_hard_trial_ceiling', 'plan_exceeds_authorized_trials');
});

// --- inputs --------------------------------------------------------------------------------------------------------

test('T1 plan negative: run id, a look-alike intake and a cell without trials', () => {
  for (const id of ['', 'Case', '-case', 'case_plan', 'a'.repeat(49), `${CANARY}/x`, 'case plan', 1])
    refused(plan({ runId: id as string }), 'run_id_invalid');
  assert.ok(plan({ runId: 'a'.repeat(48) }).ok, 'boundary: 48 characters');
  const i = candyIntake();
  refused(plan({ intake: { ...i } }), 'intake_not_issued');
  refused(plan({ intake: structuredClone(i) }), 'intake_not_issued');
  refused(plan({ intake: JSON.parse(JSON.stringify(i)) }), 'intake_not_issued');
  refused(plan({ intake: undefined }), 'intake_not_issued');
  refused(planFourCellDraft(null as never), 'input_invalid');
  // A change comparison on A1 only needs R0 / P0: valid for the Verifier and for intake, but not a four-cell plan.
  const a1 = intakeWithContract((k) => {
    const na = (axis: string) => ({ axis, rationale: 'synthetic test: only the before pair is compared' });
    k.mode = { entry: 'change_comparison', requiredAxes: ['A1'], notApplicableAxes: [na('A2'), na('A3'), na('A4')] };
    for (const s of k.scenarios) s.trials = { R0: 3, P0: 3 };
  });
  const errors = refused(plan({ intake: a1 }), 'cell_without_trials');
  assert.deepEqual(errors.filter((e) => e.code === 'cell_without_trials').map((e) => e.at), ['/cells/R1', '/cells/P1']);
});

test('T1 plan negative: unsupported runtime, profile and engagement method are refused before any trial is planned', () => {
  refused(plan({ runtimeProfile: profileWith((p) => { p.runtime = { kind: 'python', version: '3.12.0' }; }) }), 'runtime_not_supported');
  refused(plan({ runtimeProfile: profileWith((p) => { p.runtime = { kind: 'deno', version: '2.0.0' }; }) }), 'runtime_not_supported');
  refused(plan({ runtimeProfile: profileWith((p) => { p.supportStatus = 'unverified'; }) }), 'runtime_profile_not_supported');
  refused(plan({ runtimeProfile: profileWith((p) => { p.supportStatus = 'unsupported'; }) }), 'runtime_profile_not_supported');
  refused(plan({ runtimeProfile: profileWith((p) => { p.supportedFeatures = []; }) }), 'runtime_feature_missing');
  refused(plan({ runtimeProfile: profileWith((p) => { p.capabilities.engagementObservation = { available: true, methodId: 'method-synthetic-fixture' }; }) }), 'contract_not_runnable');
  refused(plan({ runtimeProfile: profileWith((p) => { p.capabilities.engagementObservation = { available: false }; }) }), 'contract_not_runnable');
  refused(plan({ runtimeProfile: profileWith((p) => { p.measuredPassEnabled = true; }) }));
  refused(plan({ runtimeProfile: { ...PROFILE, profileVersion: '9' } }), 'runtime_profile_invalid');
  refused(plan({ runtimeProfile: { artifactType: 'RuntimeProfile', note: CANARY } }), 'runtime_profile_invalid');
  refused(plan({ runtimeProfile: undefined }), 'runtime_profile_invalid');
});

test('T1 plan: the vocabulary is closed, frozen, unique and disjoint from Task A and from intake reasons', () => {
  assert.ok(Object.isFrozen(FOUR_CELL_PLAN_REASONS));
  assert.equal(new Set(FOUR_CELL_PLAN_REASONS).size, FOUR_CELL_PLAN_REASONS.length);
  const taskA = new Set<string>([...REASON_CODES, ...DETAILS]);
  for (const code of FOUR_CELL_PLAN_REASONS) {
    assert.match(code, /^[a-z0-9_]+$/);
    assert.ok(!taskA.has(code), code);
  }
  assert.ok(FOUR_CELL_PLAN_REASONS.every((c) => !(CASE_INTAKE_REASONS as readonly string[]).includes(c) || c === 'input_invalid'));
});

// --- static safety of the T1 modules -------------------------------------------------------------------------------

const SRC_DIR = path.join(repositoryRoot, 'packages/runner-controller/src');
const read = (f: string) => fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
// Runtime imports only (`import type` is erased under verbatimModuleSyntax).
const runtimeSpecifiers = (text: string) =>
  [...text.matchAll(/^\s*(import|export)\b(?!\s+type\b)[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map((m) => m[2] as string);
function runtimeGraph(entry: string): { files: Set<string>; external: Set<string> } {
  const files = new Set<string>();
  const external = new Set<string>();
  const visit = (f: string) => {
    if (files.has(f)) return;
    files.add(f);
    for (const s of runtimeSpecifiers(read(f))) if (s.startsWith('./')) visit(s.slice(2)); else external.add(s);
  };
  visit(entry);
  return { files, external };
}

test('T1 safety: the T1 modules can reach no file, process, network, timer or VM module; they import only pure Runner modules', () => {
  assert.deepEqual(runtimeSpecifiers(read('case-intake.ts')), ['node:crypto', '@phantom-repro/verifier-core', './canonical-digest.ts', './candidate-dependency-tree.ts', './candidate-extractors.ts', './candidate-invocation.ts', './candidate-runtime-bundle.ts', './method-consistency.ts']);
  // T2 (changed rule, reported): the binding adds node:crypto (file SHA-256), the invocation entry rule and the Stage 2A
  // bundle rules; still no Candidate Generator dependency: candidate-handoff.ts stays its only importer.
  assert.deepEqual(runtimeSpecifiers(read('four-cell-plan.ts')), ['node:crypto', '@phantom-repro/verifier-core', './case-intake.ts', './canonical-digest.ts', './candidate-contract-compat.ts', './candidate-guest-agent.ts', './candidate-invocation.ts', './candidate-runtime-bundle.ts', './lima-command.ts']);
  for (const entry of ['case-intake.ts', 'four-cell-plan.ts']) {
    const g = runtimeGraph(entry);
    assert.deepEqual([...g.external].sort(), ['@phantom-repro/verifier-core', 'node:crypto'], entry);
    for (const f of g.files)
      assert.ok(!/transport|backend|execution|orchestrator|controller|handoff|integrity|registry|ledger|journal|binding|writer|clock|timer|session|permit|authorization|smoke|lease/.test(f), `${entry} reaches ${f}`);
  }
  // lima-command.ts is used for the VM name rule only: the plan builds no command.
  assert.ok(!/buildLimaCommand|buildAgentRequest|buildTrialCommands|buildCopyInCommand/.test(read('four-cell-plan.ts')));
});

// HD-0027-A1 (limited T1 boundary change): no module names the T1 modules, except reference-probe-plan.ts, and that
// module only through exactly these two runtime import lines (the issued Case Intake check and the Four-Cell Plan
// Draft). Its runtime import graph (which includes the T1 modules) must reach no executor, Gate, Controller, Run
// Permit, orchestrator, transport, ledger / registry, file-reading module or src/testing/, and no external module but
// node:crypto and verifier-core (node:zlib only through runtime-pin.ts). The package entry stays refused.
const T1_MODULES: readonly string[] = ['case-intake.ts', 'four-cell-plan.ts'];
const T1_IMPORTERS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'reference-probe-plan.ts': Object.freeze([
    "import { isIssuedCaseIntake, type CaseIntake } from './case-intake.ts';",
    "import { FOUR_CELL_PLAN_FORMAT, checkFourCellPlanLimits, planFourCellDraft, type FourCellPlanLimits } from './four-cell-plan.ts';",
  ]),
});
const T1_FORBIDDEN_REACH: readonly string[] = [
  'candidate-executor.ts', 'candidate-handoff.ts', 'candidate-run-orchestrator.ts', 'candidate-run-record.ts', 'candidate-run-authorization.ts', 'lima-backend.ts', 'lima-host-checks.ts',
  'process-transport.ts', 'async-process-transport.ts', 'process-supervisor.ts', 'async-process-supervisor.ts', 'real-transport-entry.ts', 'transport-authority.ts',
  'transport-authority-view.ts', 'trusted-capabilities.ts', 'controller.ts', 'controller-core.ts', 'run-permit.ts', 'execution-gate.ts', 'execution-orchestrator.ts',
  'async-execution-orchestrator.ts', 'smoke-one-vm.ts', 'run-session.ts', 'human-authorization.ts', 'code-integrity.ts', 'ledger-store.ts', 'private-ledger-store.ts', 'run-registry.ts',
  'ownership-journal.ts', 'os-process-binding.ts', 'os-clock-timer.ts', 'host-clock.ts', 'host-clock-source.ts', 'vm-config-writer.ts', 'measured-evidence.ts', 'index.ts',
];
const T1_MENTION = /case-intake|four-cell-plan/;
// Runtime imports only (`import type` is erased and is not an edge).
const t1RuntimeSpecifiers = (text: string): string[] => [
  ...[...text.matchAll(/^\s*(?:import|export)(?!\s+type\b)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] as string),
  ...[...text.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] as string),
];
// Violations of the T1 boundary in a set of src sources (path relative to src/ -> text).
function t1BoundaryViolations(sources: Readonly<Record<string, string>>): string[] {
  const out: string[] = [];
  for (const [file, text] of Object.entries(sources)) {
    if (T1_MODULES.includes(file)) continue;
    const mentions = text.split('\n').filter((l) => T1_MENTION.test(l));
    const allowed = Object.hasOwn(T1_IMPORTERS, file) ? T1_IMPORTERS[file]! : undefined;
    if (allowed === undefined) { if (mentions.length > 0) out.push(`${file}: names a T1 module`); continue; }
    if (mentions.length !== allowed.length || !allowed.every((l) => mentions.filter((m) => m === l).length === 1)) out.push(`${file}: T1 mentions are not exactly the allowed imports`);
  }
  for (const importer of Object.keys(T1_IMPORTERS)) {
    if (!Object.hasOwn(sources, importer)) continue;
    const seen = new Set<string>();
    const visit = (m: string) => {
      if (seen.has(m)) return;
      seen.add(m);
      if (T1_FORBIDDEN_REACH.includes(m) || m.startsWith('testing/')) out.push(`${importer}: reaches ${m}`);
      const text = sources[m];
      if (text === undefined) { out.push(`${importer}: reaches unknown ${m}`); return; }
      for (const s of t1RuntimeSpecifiers(text)) {
        if (/^\.\/[a-z0-9-]+\.ts$/.test(s)) visit(s.slice(2));
        else if (!(s === 'node:crypto' || s === '@phantom-repro/verifier-core' || (m === 'runtime-pin.ts' && s === 'node:zlib'))) out.push(`${importer}: ${m} -> ${s}`);
      }
    };
    visit(importer);
  }
  return out;
}
const srcSources = (): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (dir: string, prefix: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name), `${prefix}${e.name}/`);
      else if (e.name.endsWith('.ts')) out[`${prefix}${e.name}`] = fs.readFileSync(path.join(dir, e.name), 'utf8');
    }
  };
  walk(SRC_DIR, '');
  return out;
};

test('T1 safety (HD-0027-A1): only reference-probe-plan.ts imports the T1 modules, exactly by its two imports, and reaches nothing forbidden', () => {
  const src = srcSources();
  assert.ok(Object.keys(src).length > 50 && Object.hasOwn(src, 'testing/candidate-executor-for-tests.ts'));
  assert.deepEqual(t1BoundaryViolations(src), []);
  // The single permitted importer (added by the HD-0027 Phase 2 commit; its presence is pinned by
  // reference-probe-boundary.test.ts) uses exactly the issued Case Intake check and the draft, nothing else of T1.
  const planText = src['reference-probe-plan.ts'];
  if (planText !== undefined) {
    for (const name of ['isIssuedCaseIntake(intake)', 'planFourCellDraft({'] as const) assert.ok(planText.includes(name), name);
    assert.ok(!/bindCandidatesToPlan|intakeCasePackage/.test(planText));
  }
  // Every other module, including the other two probe modules and src/testing/, names no T1 module.
  for (const [file, text] of Object.entries(src)) if (!T1_MODULES.includes(file) && file !== 'reference-probe-plan.ts') assert.ok(!T1_MENTION.test(text), file);
});

test('T1 safety (HD-0027-A1): the boundary refuses every other importer, an extra or different import, a mention, and a forbidden reach', () => {
  const src = srcSources();
  // Before the Phase 2 commit the importer is absent; the two allowed import lines stand in for it.
  const plan = src['reference-probe-plan.ts'] ?? `${T1_IMPORTERS['reference-probe-plan.ts']!.join('\n')}\n`;
  const withPlan = { ...src, 'reference-probe-plan.ts': plan };
  assert.deepEqual(t1BoundaryViolations(withPlan), [], 'control: the unmutated sources pass');
  const firstImport = T1_IMPORTERS['reference-probe-plan.ts']![0]!;
  const cases: [string, Record<string, string>][] = [
    ['another product module imports the draft', { ...src, 'execution-gate.ts': `${src['execution-gate.ts']}\nimport { planFourCellDraft } from './four-cell-plan.ts';\n` }],
    ['the controller imports the intake', { ...src, 'controller.ts': `import { isIssuedCaseIntake } from './case-intake.ts';\n${src['controller.ts']}` }],
    ['the package entry re-exports the intake', { ...src, 'index.ts': `${src['index.ts']}\nexport { intakeCasePackage } from './case-intake.ts';\n` }],
    ['a test-only module imports the draft', { ...src, 'testing/candidate-executor-for-tests.ts': `import { planFourCellDraft } from '../four-cell-plan.ts';\n${src['testing/candidate-executor-for-tests.ts']}` }],
    ['another probe module imports the intake', { ...src, 'reference-probe-binding.ts': `import { isIssuedCaseIntake } from './case-intake.ts';\n${src['reference-probe-binding.ts']}` }],
    ['the importer adds another T1 import', { ...src, 'reference-probe-plan.ts': `import { bindCandidatesToPlan } from './four-cell-plan.ts';\n${plan}` }],
    ['the importer names a T1 module in a comment', { ...src, 'reference-probe-plan.ts': `// see four-cell-plan.ts\n${plan}` }],
    ['the importer changes an allowed import', { ...src, 'reference-probe-plan.ts': plan.replace(firstImport, "import { isIssuedCaseIntake, intakeCasePackage, type CaseIntake } from './case-intake.ts';") }],
    ['the importer drops one allowed import', { ...src, 'reference-probe-plan.ts': plan.replace(`${firstImport}\n`, '') }],
    ['the importer imports twice', { ...src, 'reference-probe-plan.ts': `${firstImport}\n${plan}` }],
    ['the importer reaches the executor', { ...src, 'reference-probe-plan.ts': `import { createCandidateGuestAgent } from './candidate-executor.ts';\n${plan}` }],
    ['the importer reaches the Lima backend', { ...src, 'reference-probe-plan.ts': `import { LimaBackend } from './lima-backend.ts';\n${plan}` }],
    ['the importer reaches the Run Permit', { ...src, 'reference-probe-plan.ts': `import { consumePermit } from './run-permit.ts';\n${plan}` }],
    ['the importer reads files', { ...src, 'reference-probe-plan.ts': `import fs from 'node:fs';\n${plan}` }],
    ['the importer starts workers', { ...src, 'reference-probe-plan.ts': `import { Worker } from 'node:worker_threads';\n${plan}` }],
    ['the importer evaluates code', { ...src, 'reference-probe-plan.ts': `import vm from 'node:vm';\n${plan}` }],
    ['the importer opens the network', { ...src, 'reference-probe-plan.ts': `import net from 'node:net';\n${plan}` }],
    ['the importer reaches a test-only module', { ...src, 'reference-probe-plan.ts': `import { x } from './testing/candidate-executor-for-tests.ts';\n${plan}` }],
    ['a T1 module reaches the Gate', { ...withPlan, 'four-cell-plan.ts': `import { evaluateExecutionGate } from './execution-gate.ts';\n${src['four-cell-plan.ts']}` }],
    ['a module reached through the T1 modules reads files', { ...withPlan, 'canonical-digest.ts': `import fs from 'node:fs';\n${src['canonical-digest.ts']}` }],
  ];
  for (const [name, sources] of cases) assert.notDeepEqual(t1BoundaryViolations(sources), [], name);
  // A type-only import is not a runtime edge, but it still names the module and is refused outside the importer.
  assert.notDeepEqual(t1BoundaryViolations({ ...src, 'policy.ts': `import type { CaseIntake } from './case-intake.ts';\n${src['policy.ts']}` }), []);
});

test('T1 safety: the package entry and every execution gate are unchanged', () => {
  assert.ok(!/case-intake|four-cell-plan/.test(read('index.ts')));
  assert.equal(runner.REAL_EXECUTION_ENABLED, false);
  assert.equal(runner.LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, false);
  assert.equal(runner.PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED, false);
  // The Candidate run entry stays REFUSED, also when it is handed the draft, the plan digest or the intake.
  const r = plan();
  assert.ok(r.ok);
  for (const a of [undefined, r.plan, { plan: r.plan, planDigest: r.planDigest }, candyIntake()]) {
    const report = executeCandidateRun(a);
    assert.equal(report.result, 'REFUSED');
    assert.ok(report.rules.includes('candidate_run_executor_not_implemented'));
  }
});

// --- T2: Phantom Engine P0 / P1 bound to the plan ----------------------------------------------------------------------

function bound(i = candyIntake(), edit?: (c: { P0: PhantomCandidateInput; P1: PhantomCandidateInput }) => void): BindCandidatesResult {
  const d = planFourCellDraft({ runId: RUN_ID, intake: i, runtimeProfile: PROFILE, limits: LIMITS });
  assert.ok(d.ok);
  const pair = candyPhantoms(i);
  const candidates = { P0: pair.P0 as PhantomCandidateInput, P1: pair.P1 as PhantomCandidateInput };
  edit?.(candidates);
  return bindCandidatesToPlan({ draft: d.plan, draftDigest: d.planDigest, intake: i, candidates });
}

function boundRefused(r: BindCandidatesResult, ...codes: FourCellPlanReason[]) {
  assert.equal(r.ok, false, 'expected a refusal');
  if (r.ok) return [];
  assert.equal(Object.hasOwn(r, 'plan'), false);
  for (const e of r.errors) assert.ok((FOUR_CELL_PLAN_REASONS as readonly string[]).includes(e.code), e.code);
  assert.ok(!JSON.stringify(r.errors).includes(CANARY), 'an input value leaked into an error');
  for (const code of codes) assert.ok(r.errors.some((e) => e.code === code), `${code} not in ${JSON.stringify(r.errors)}`);
  return r.errors;
}

// A Candidate rewritten consistently (files, manifest, Task A Candidate and both digests recomputed), as an attacker or a
// buggy component could hand it over. Only the independent checks can refuse it.
function rewrite(c: PhantomCandidateInput, files: readonly { path: string; bytes: Uint8Array }[], manifestEdit: (m: Json) => void = () => {}): PhantomCandidateInput {
  const m = structuredClone(c.manifest) as Json;
  m.files = files.map((f) => ({ ...(m.files as Json[]).find((x) => x.path === f.path) ?? { mode: '0644', origin: 'generated', trace: { ruleId: 'x', specItems: [], contractRefs: [] } }, path: f.path, sha256: sha256Hex(f.bytes), bytes: f.bytes.length }));
  const k = { ...(c.candidate as Json), files: (m.files as Json[]).map((f) => ({ path: f.path, digest: `sha256:${f.sha256}` })), digest: `sha256:${'0'.repeat(64)}` };
  const d = computeArtifactDigest(k);
  assert.ok(d.ok);
  k.digest = d.value;
  m.candidateDigest = k.digest;
  manifestEdit(m);
  return { cell: c.cell, files, manifest: m, manifestDigest: canonicalSha256Digest(m)!, candidate: k, candidateDigest: k.digest };
}

test('T2 integration: Case Intake -> Draft -> Engine -> bound Four-Cell Plan; R0 / R1 / P0 / P1 traceable; still NOT_RUN', () => {
  const i = candyIntake();
  const pair = candyPhantoms(i);
  // The Engine's reference application snapshot rule is the Runner's (computed independently on both sides).
  assert.equal(gen.referenceAppSnapshot(i.referenceApp.referenceId, i.referenceApp.files), i.referenceApp.snapshotDigest);
  const r = bound(i);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
  const p = r.plan;
  assert.equal(p.format, 'phantom-repro/four-cell-plan/v1');
  assert.equal(p.status, 'CANDIDATES_BOUND');
  assert.equal(p.executable, false);
  assert.equal(p.executionStatus, 'NOT_RUN');
  const draft = plan();
  assert.ok(draft.ok);
  assert.equal(p.draftPlanDigest, draft.planDigest);
  assert.deepEqual(p.cells.R0, draft.plan.cells.R0);
  assert.deepEqual(p.cells.R1, draft.plan.cells.R1);
  for (const cell of ['P0', 'P1'] as const) {
    const c = p.cells[cell];
    assert.equal(c.status, CANDIDATE_BOUND);
    assert.equal(c.candidateDigest, pair[cell].candidateDigest);
    assert.equal(c.manifestDigest, pair[cell].manifestDigest);
    assert.match(c.bundleDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(c.entry, 'src/phantom-entry.mjs');
    assert.deepEqual(c.dependency, draft.plan.cells[cell].requirement.dependency);
  }
  assert.deepEqual(p.cells.P1.derivation, { rule: 'apply_same_change_set_to_p0', fromCell: 'P0', fromCandidateDigest: pair.P0.candidateDigest, changeSetDigest: i.changeSetDigest, changedFiles: ['package.json'] });
  assert.deepEqual(p.cells.P0.derivation, { rule: 'generated_from_relation', relationDigest: pair.relationDigest });
  assert.deepEqual(p.engine, { engineId: 'phantom-engine', engineVersion: '1.0.0', codeDigest: pair.P0.manifest.provenance.engine.codeDigest, relationDigest: pair.relationDigest });
  // Every trial: the same identities as the draft; P0 / P1 trials name the bound Candidate and bundle.
  assert.equal(p.trials.length, draft.plan.trials.length);
  p.trials.forEach((t, k) => {
    const d = draft.plan.trials[k]!;
    assert.deepEqual([t.trialId, t.resourceId, t.vmName, t.cell, t.scenarioId, t.trialNumber, t.executionStatus], [d.trialId, d.resourceId, d.vmName, d.cell, d.scenarioId, d.trialNumber, 'NOT_RUN']);
    if (t.side === 'phantom') assert.deepEqual([t.candidateStatus, t.candidateDigest, t.bundleDigest], [CANDIDATE_BOUND, p.cells[t.cell].candidateDigest, p.cells[t.cell].bundleDigest]);
  });
  assert.deepEqual(p.limits, draft.plan.limits);
  assert.deepEqual(p.totals, draft.plan.totals);
  assert.equal(r.planDigest, canonicalSha256Digest(p));
  assert.ok(!/"executable":true|COMPLETED|"PASS"|argv|agentRequest/.test(JSON.stringify(p)));
  for (const a of [p, { plan: p, planDigest: r.planDigest }]) assert.equal(executeCandidateRun(a).result, 'REFUSED');
});

test('T2 integration: deterministic bound plan (independent intakes and Engine runs give the same Plan Digest)', () => {
  const a = bound();
  const b = bound(candyIntake());
  assert.ok(a.ok && b.ok);
  assert.equal(a.planDigest, b.planDigest);
  assert.deepEqual(a.plan, b.plan);
  // Golden Candidate digests for the T1 candy-counter intake (the bound Plan Digest also binds the generator code digest,
  // so it is compared between runs, not pinned).
  assert.equal(a.plan.cells.P0.candidateDigest, 'sha256:67ffc633fc4aa77de6af1d78535105e01a4dea69bd01682dce1c2273c78c8bb1');
  assert.equal(a.plan.cells.P1.candidateDigest, 'sha256:7116763ee6bed0f2f98443a755b5c65d11fd82a5013c59343cc552ff12ab3737');
  const other = bound(candyIntake((() => { const c = candyInput(); c.manifest.caseId = 'candy-counter-2'; return c; })()));
  assert.ok(other.ok && other.planDigest !== a.planDigest);
});

test('T2 binding negative: a look-alike or foreign draft, a changed draft digest and another case are refused', () => {
  const i = candyIntake();
  const d = planFourCellDraft({ runId: RUN_ID, intake: i, runtimeProfile: PROFILE, limits: LIMITS });
  assert.ok(d.ok);
  const pair = candyPhantoms(i);
  const candidates = { P0: pair.P0, P1: pair.P1 };
  boundRefused(bindCandidatesToPlan({ draft: structuredClone(d.plan), draftDigest: d.planDigest, intake: i, candidates }), 'draft_not_issued');
  boundRefused(bindCandidatesToPlan({ draft: d.plan, draftDigest: `sha256:${'0'.repeat(64)}`, intake: i, candidates }), 'draft_digest_mismatch');
  boundRefused(bindCandidatesToPlan({ draft: d.plan, draftDigest: d.planDigest, intake: structuredClone(i), candidates }), 'intake_not_issued');
  const j = candyIntake((() => { const c = candyInput(); c.manifest.caseId = 'candy-counter-2'; return c; })());
  boundRefused(bindCandidatesToPlan({ draft: d.plan, draftDigest: d.planDigest, intake: j, candidates }), 'draft_case_mismatch');
  // Candidates of another case (same files, other case digest) are refused by provenance.
  boundRefused(bindCandidatesToPlan({ draft: d.plan, draftDigest: d.planDigest, intake: i, candidates: { P0: candyPhantoms(j).P0, P1: candyPhantoms(j).P1 } }), 'candidate_case_mismatch');
  boundRefused(bindCandidatesToPlan(null as never), 'input_invalid');
  boundRefused(bindCandidatesToPlan({ draft: d.plan, draftDigest: d.planDigest, intake: i, candidates: null as never }), 'candidate_input_invalid');
});

test('T2 binding negative: Candidate identity (bytes, manifest, Task A Candidate, digests) is re-checked', () => {
  const flip = (c: PhantomCandidateInput) => ({ ...c, files: c.files.map((f) => (f.path === 'src/phantom-entry.mjs' ? { path: f.path, bytes: utf8(`${new TextDecoder().decode(f.bytes)}// ${CANARY}\n`) } : f)) });
  boundRefused(bound(undefined, (c) => { c.P0 = flip(c.P0); }), 'candidate_file_mismatch');
  boundRefused(bound(undefined, (c) => { c.P1 = { ...c.P1, files: c.P1.files.slice(1) }; }), 'candidate_file_mismatch');
  boundRefused(bound(undefined, (c) => { c.P1 = { ...c.P1, files: [] }; }), 'candidate_input_invalid');
  boundRefused(bound(undefined, (c) => { c.P0 = { ...c.P0, files: [...c.P0.files, { path: 'big.bin', bytes: new Uint8Array(1024 * 1024 + 1) }] }; }), 'candidate_input_invalid');
  boundRefused(bound(undefined, (c) => { c.P0 = { ...c.P0, manifest: { ...(c.P0.manifest as Json), candidateId: CANARY } }; }), 'candidate_manifest_digest_mismatch');
  boundRefused(bound(undefined, (c) => { c.P0 = { ...c.P0, candidateDigest: `sha256:${'1'.repeat(64)}` }; }), 'candidate_digest_mismatch');
  boundRefused(bound(undefined, (c) => { c.P0 = { ...c.P0, candidate: { ...(c.P0.candidate as Json), candidateId: 'x' } }; }), 'candidate_digest_mismatch');
  boundRefused(bound(undefined, (c) => { const t = c.P0; c.P0 = { ...c.P1, cell: 'P0' }; c.P1 = { ...t, cell: 'P1' }; }), 'candidate_input_invalid');
  // A consistent rewrite that names another case or another dependency side.
  boundRefused(bound(undefined, (c) => { c.P0 = rewrite(c.P0, c.P0.files, (m) => { m.provenance.caseDigest = `sha256:${'2'.repeat(64)}`; }); }), 'candidate_case_mismatch');
  boundRefused(bound(undefined, (c) => { c.P1 = rewrite(c.P1, c.P1.files, (m) => { m.dependency = { ...m.dependency, version: '1.0.0', artifactDigest: (c.P0.manifest as Json).dependency.artifactDigest }; }); }), 'candidate_dependency_mismatch');
  boundRefused(bound(undefined, (c) => { c.P0 = rewrite(c.P0, c.P0.files, (m) => { m.entrypoint = 'missing.mjs'; }); }), 'candidate_entry_not_allowed');
});

test('T2 binding negative: P1 must be P0 + the same ChangeSet (no separately generated P1, no other change)', () => {
  const edited = (c: PhantomCandidateInput, p: string, f: (s: string) => string) => c.files.map((x) => (x.path === p ? { path: p, bytes: utf8(f(new TextDecoder().decode(x.bytes))) } : x));
  // A different P1 entry (as a separately generated P1 would be), consistently re-sealed.
  boundRefused(bound(undefined, (c) => { c.P1 = rewrite(c.P1, edited(c.P1, 'src/phantom-entry.mjs', (s) => s.replace('let stopped = false;', 'let stopped = true;'))); }), 'p1_not_derived_from_p0');
  // package.json: another field changed, or the version not applied.
  boundRefused(bound(undefined, (c) => { c.P1 = rewrite(c.P1, edited(c.P1, 'package.json', (s) => s.replace('"private": true', '"private": false'))); }), 'p1_not_derived_from_p0');
  boundRefused(bound(undefined, (c) => { c.P1 = rewrite(c.P1, edited(c.P1, 'package.json', (s) => s.replace('"1.1.0"', '"1.0.0"'))); }), 'p1_not_derived_from_p0');
  // The derivation record must name this P0 and this ChangeSet.
  boundRefused(bound(undefined, (c) => { c.P1 = rewrite(c.P1, c.P1.files, (m) => { m.derivation = { ...m.derivation, fromCandidateDigest: `sha256:${'3'.repeat(64)}` }; }); }), 'p1_not_derived_from_p0');
  boundRefused(bound(undefined, (c) => { c.P1 = rewrite(c.P1, c.P1.files, (m) => { m.derivation = { rule: 'generated_from_relation', relationDigest: m.derivation.fromCandidateDigest }; }); }), 'p1_not_derived_from_p0');
  // The manifest of P1 differs from P0 in more than the derived fields.
  boundRefused(bound(undefined, (c) => { c.P1 = rewrite(c.P1, c.P1.files, (m) => { m.limitations = ['other']; }); }), 'p1_not_derived_from_p0');
});

test('T2 binding negative: reference / Candidate mixing is refused in both directions', () => {
  const i = candyIntake();
  const app = i.referenceApp.files.find((f) => f.path === 'trick-or-treat-tally.js')!;
  // A reference application file inside a phantom (P0 and the derived P1 both carry it).
  const r = bound(i, (c) => {
    c.P0 = rewrite(c.P0, [...c.P0.files, { path: 'src/tally.mjs', bytes: app.bytes }]);
    c.P1 = rewrite(c.P1, [...c.P1.files, { path: 'src/tally.mjs', bytes: app.bytes }], (m) => { m.derivation = { ...m.derivation, fromCandidateDigest: c.P0.candidateDigest, fromManifestDigest: c.P0.manifestDigest }; });
  });
  assert.ok(boundRefused(r, 'phantom_bundle_invalid').some((e) => e.rule === 'reference_snapshot_in_candidate_vm'));
  // A phantom that shadows the dependency with its own node_modules copy.
  const dep = i.dependencies.before.files.find((f) => f.path === 'index.js')!;
  const s = bound(i, (c) => {
    c.P0 = rewrite(c.P0, [...c.P0.files, { path: 'node_modules/candy-counter/index.js', bytes: dep.bytes }]);
    c.P1 = rewrite(c.P1, [...c.P1.files, { path: 'node_modules/candy-counter/index.js', bytes: dep.bytes }], (m) => { m.derivation = { ...m.derivation, fromCandidateDigest: c.P0.candidateDigest, fromManifestDigest: c.P0.manifestDigest }; });
  });
  assert.ok(boundRefused(s, 'phantom_bundle_invalid').some((e) => e.rule === 'candidate_shadows_dependency'));
  // A Candidate file that is byte-identical to a reference application file breaks the R0 / R1 bundles as well.
  assert.ok(boundRefused(r, 'reference_bundle_recheck_failed').some((e) => e.rule === 'candidate_file_in_reference_vm'));
});
