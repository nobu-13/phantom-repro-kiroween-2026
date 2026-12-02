// HD-0023 T4: the main-process case flow adapter over the real product case flow (packages/synthetic-cli case-flow.ts).
// Nothing is executed: the flow plans only. Temporary directories are used only for the read-failure cases.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkedResult, generateCaseFlow, repositoryRootOf, viewOf } from '../../src/main/case-flow-adapter.ts';
import { isCaseFlowResult, isCaseFlowView, MAX_CASE_FLOW_VIEW_BYTES, type CaseFlowView } from '../../src/shared/case-flow-view.ts';
import { readCaseFlowSourcesFrom, runBundledCaseFlow, runCaseFlow, runCaseFlowFrom } from '../../../../packages/synthetic-cli/src/case-flow.ts';
import { CASE_FLOW_VIEW, makeCaseFlowView } from '../support/case-flow-view.ts';

const STUDIO = path.resolve(import.meta.dirname, '../..');
const REPO = path.resolve(STUDIO, '../..');
const ROOT = { ok: true as const, root: REPO };
// T1 / T2 / T3 golden values for the bundled candy-counter case.
const GOLDEN = {
  caseDigest: 'sha256:7d32b01b215caccfb7aa3f082d9562c9a90bb3217cd25ed0a75bdf5a80441ba0',
  R0: 'sha256:a4e33732a3e7c5fdcccd4e2bef9f64760b20fa0f8bebf56aa7dd545e3cb94f4f',
  R1: 'sha256:00e9b4108fb85d91f21557f7f5dc6ac9164545f9c3c0c3bb4acab1487a787cab',
  P0: 'sha256:67ffc633fc4aa77de6af1d78535105e01a4dea69bd01682dce1c2273c78c8bb1',
  P1: 'sha256:7116763ee6bed0f2f98443a755b5c65d11fd82a5013c59343cc552ff12ab3737',
};

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const generated = (): CaseFlowView => {
  const r = generateCaseFlow('candy-counter', ROOT);
  if (r.kind !== 'generated') throw new Error(JSON.stringify(r));
  return r.view;
};

describe('repository root', () => {
  it('is derived from apps/studio when unpackaged; a packaged app or another location is unavailable', () => {
    expect(repositoryRootOf(STUDIO, false)).toEqual({ ok: true, root: REPO });
    expect(repositoryRootOf(STUDIO, true)).toEqual({ ok: false, code: 'case_flow_unavailable_in_packaged_app' });
    expect(repositoryRootOf('apps/studio', false)).toEqual({ ok: false, code: 'case_flow_app_path_invalid' });
    expect(repositoryRootOf(path.join(STUDIO, 'dist'), false)).toEqual({ ok: false, code: 'case_flow_repository_layout_unexpected' });
    expect(repositoryRootOf('/Applications/Phantom Studio.app/Contents/Resources/app.asar', false)).toEqual({ ok: false, code: 'case_flow_repository_layout_unexpected' });
  });
});

describe('generate', () => {
  it('runs the real product case flow: T1 / T2 digests, P1 = P0 + ChangeSet, 24 trials NOT_RUN, no verdict', () => {
    const v = generated();
    expect([v.synthetic, v.executable, v.executionStatus, v.verdict]).toEqual([true, false, 'NOT_RUN', 'NONE']);
    expect(v.intake.caseDigest).toBe(GOLDEN.caseDigest);
    expect(v.intake.references).toEqual({ R0: GOLDEN.R0, R1: GOLDEN.R1 });
    expect(v.candidates.P0.candidateDigest).toBe(GOLDEN.P0);
    expect(v.candidates.P1.candidateDigest).toBe(GOLDEN.P1);
    expect(v.candidates.P1.derivation).toBe('apply_same_change_set_to_p0');
    const entry = (c: CaseFlowView['candidates']['P0']) => c.files.find((f) => f.path === 'src/phantom-entry.mjs')!.sha256;
    expect(entry(v.candidates.P1)).toBe(entry(v.candidates.P0));
    expect(v.plan.cells.map((c) => [c.cell, c.status])).toEqual([['R0', 'REFERENCE_BUNDLE_READY'], ['R1', 'REFERENCE_BUNDLE_READY'], ['P0', 'CANDIDATE_BOUND'], ['P1', 'CANDIDATE_BOUND']]);
    expect(v.plan.trials).toHaveLength(24);
    expect(v.plan.trials.every((t) => t.executionStatus === 'NOT_RUN')).toBe(true);
  });
  it('is the same flow as the T3 CLI and as the repository-root entry, and is deterministic', () => {
    const cli = runBundledCaseFlow('candy-counter', 'plan');
    const fromRoot = runCaseFlowFrom(REPO, 'candy-counter', 'plan');
    expect(cli.ok && fromRoot.ok).toBe(true);
    if (!cli.ok || !fromRoot.ok) return;
    expect(viewOf(cli.summary)).toEqual(generated());
    expect(viewOf(fromRoot.summary)).toEqual(generated());
    expect(generated()).toEqual(generated());
    expect(generated().plan.planDigest).toBe(cli.summary.plan?.planDigest);
  });
  it('the UI test fixture is this flow (engine code digest and bound plan digest compared by shape: they bind the generator source)', () => {
    const live = generated();
    const strip = (v: CaseFlowView) => ({ ...v, engine: { ...v.engine, codeDigest: 'x' }, plan: { ...v.plan, planDigest: 'x' } });
    expect(strip(CASE_FLOW_VIEW)).toEqual(strip(live));
    expect(live.engine.codeDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
  it('returns display data only: no source text, file bytes, repository path or execution permission', () => {
    const text = JSON.stringify(generateCaseFlow('candy-counter', ROOT));
    for (const s of [REPO, 'export function', 'import {', 'readFileSync', 'createCounter()', 'counter.add', '"executable":true', 'executionPermission', 'PASS', 'overallVerdict'])
      expect(text, s).not.toContain(s);
    expect(Buffer.byteLength(text)).toBeLessThan(MAX_CASE_FLOW_VIEW_BYTES);
  });
});

describe('refusals', () => {
  it('unknown cases, an unavailable root and an unreadable layout are reported with closed codes (never a path)', () => {
    expect(generateCaseFlow('other-case', ROOT)).toEqual({ kind: 'error', code: 'case_flow_case_unknown' });
    expect(generateCaseFlow('../candy-counter', ROOT)).toEqual({ kind: 'error', code: 'case_flow_case_unknown' });
    expect(generateCaseFlow('candy-counter', { ok: false, code: 'case_flow_unavailable_in_packaged_app' })).toEqual({ kind: 'unavailable', code: 'case_flow_unavailable_in_packaged_app' });
    const empty = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantom-studio-caseflow-')));
    temps.push(empty);
    const r = generateCaseFlow('candy-counter', { ok: true, root: empty });
    expect(r).toEqual({ kind: 'unavailable', code: 'case_flow_read_repository_root_layout_missing' });
    expect(JSON.stringify(r)).not.toContain(empty);
  });
  it('a product stage refusal is passed on as REJECTED with its stage and codes (a tampered static policy, through the real flow)', () => {
    const tampered = (root: string, caseId: 'candy-counter', stage: 'plan') => {
      const s = readCaseFlowSourcesFrom(root, caseId);
      const policy = new Uint8Array(s.staticPolicy);
      policy[3] = policy[3]! ^ 1;
      return runCaseFlow({ ...s, staticPolicy: policy }, stage);
    };
    const r = generateCaseFlow('candy-counter', ROOT, tampered);
    expect(r).toEqual({ kind: 'rejected', stage: 'static_policy', errors: [{ code: 'static_policy_mismatch', at: '/staticPolicy' }] });
  });
  it('an unexpected failure is an error; a result that does not fit the display contract is never sent', () => {
    expect(generateCaseFlow('candy-counter', ROOT, () => { throw new Error('/secret/path'); })).toEqual({ kind: 'error', code: 'case_flow_failed' });
    const forged = (root: string, caseId: 'candy-counter', stage: 'plan') => {
      const r = runCaseFlowFrom(root, caseId, stage);
      if (!r.ok) return r;
      return { ...r, summary: { ...r.summary, verdict: 'PASS' as 'NONE' } };
    };
    expect(generateCaseFlow('candy-counter', ROOT, forged)).toEqual({ kind: 'error', code: 'case_flow_result_invalid' });
    const executable = (root: string, caseId: 'candy-counter', stage: 'plan') => {
      const r = runCaseFlowFrom(root, caseId, stage);
      if (!r.ok) return r;
      return { ...r, summary: { ...r.summary, executable: true as false } };
    };
    expect(generateCaseFlow('candy-counter', ROOT, executable)).toEqual({ kind: 'error', code: 'case_flow_result_invalid' });
    expect(checkedResult({ kind: 'rejected', stage: 'x', errors: [] })).toEqual({ kind: 'error', code: 'case_flow_result_invalid' });
    expect(checkedResult({ kind: 'rejected', stage: 'x', errors: [{ code: 'a', at: '/Users/someone/secret file' }] })).toEqual({ kind: 'error', code: 'case_flow_result_invalid' });
  });
});

describe('the display contract', () => {
  it('accepts the generated view and refuses anything that could read as a result, a run or a leak', () => {
    expect(isCaseFlowView(CASE_FLOW_VIEW)).toBe(true);
    const bad: ((v: any) => void)[] = [
      (v) => { v.executable = true; },
      (v) => { v.executionStatus = 'COMPLETED'; },
      (v) => { v.verdict = 'PASS'; },
      (v) => { v.synthetic = false; },
      (v) => { v.extra = 1; },
      (v) => { v.plan.trials[0].executionStatus = 'RUN'; },
      (v) => { v.plan.trials[0].vmName = 'prc-zz'; },
      (v) => { v.plan.trials.pop(); },
      (v) => { v.plan.totals.trials = 2000; },
      (v) => { v.candidates.P1.derivation = 'generated_from_relation'; },
      (v) => { v.candidates.P0.files[0].text = 'export function x() {}'; },
      (v) => { v.intake.caseDigest = 'sha256:abc'; },
      (v) => { v.plan.cells.reverse(); },
      (v) => { v.intake.license = '<script>'; },
    ];
    for (const edit of bad) expect(isCaseFlowView(makeCaseFlowView(edit)), String(edit)).toBe(false);
    expect(isCaseFlowResult({ kind: 'generated', view: makeCaseFlowView((v) => { v.verdict = 'PASS'; }) })).toBe(false);
    expect(isCaseFlowResult({ kind: 'unknown' })).toBe(false);
    expect(isCaseFlowResult(null)).toBe(false);
  });
  it('the largest valid plan (1024 trials) fits the size limit; one trial more is refused by the contract', () => {
    const grow = (n: number) => makeCaseFlowView((v) => {
      const t = v.plan.trials[0];
      v.plan.trials = Array.from({ length: n }, (_, k) => ({ ...t, trialId: `cli-candy-counter-r0-s1-t${k + 1}`, trialNumber: k + 1 }));
      v.plan.totals.trials = n;
    });
    const max = { kind: 'generated' as const, view: grow(1024) };
    expect(checkedResult(max)).toEqual(max);
    expect(Buffer.byteLength(JSON.stringify(max))).toBeLessThan(MAX_CASE_FLOW_VIEW_BYTES);
    expect(checkedResult({ kind: 'generated', view: grow(1025) })).toEqual({ kind: 'error', code: 'case_flow_result_invalid' });
  });
});
