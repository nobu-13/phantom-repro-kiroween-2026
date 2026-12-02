// HD-0023 T4 (with docs/design/core/stage2/decisions/HD-0023-T4-addendum.md): the only main-process module that calls
// the product case flow (packages/synthetic-cli/src/case-flow.ts: Case Intake -> Phantom Engine -> Four-Cell Plan).
//   - Only bundled case ids; the renderer never names a path.
//   - The repository root is derived here from app.getAppPath() (apps/studio when unpackaged). A packaged app does not
//     carry the case data, so the flow is reported unavailable there (fail-closed), never simulated.
//   - The result is reduced to a display view (shared/case-flow-view.ts), validated and size-checked before it leaves
//     the main process. No source text, file bytes, file system path or execution permission is returned.
// Nothing here runs a Candidate, the reference, a Runner, a VM or a guest, and nothing produces a verdict.
import path from 'node:path';
import { CaseFlowReadError, runCaseFlowFrom, type CaseFlowSummary } from '../../../../packages/synthetic-cli/src/case-flow.ts';
import {
  CASE_FLOW_VIEW_FORMAT,
  MAX_CASE_FLOW_VIEW_BYTES,
  isCaseFlowCaseId,
  isCaseFlowResult,
  isCaseFlowView,
  type CaseFlowResult,
  type CaseFlowView,
  type DependencyView,
} from '../shared/case-flow-view.ts';

export type RepositoryRoot = { readonly ok: true; readonly root: string } | { readonly ok: false; readonly code: string };

// apps/studio -> the repository root. Anything else (a packaged app, an unexpected location) is unavailable.
export function repositoryRootOf(appPath: string, isPackaged: boolean): RepositoryRoot {
  if (isPackaged) return { ok: false, code: 'case_flow_unavailable_in_packaged_app' };
  if (typeof appPath !== 'string' || !path.isAbsolute(appPath)) return { ok: false, code: 'case_flow_app_path_invalid' };
  const app = path.resolve(appPath);
  if (path.basename(app) !== 'studio' || path.basename(path.dirname(app)) !== 'apps') return { ok: false, code: 'case_flow_repository_layout_unexpected' };
  return { ok: true, root: path.dirname(path.dirname(app)) };
}

const DEPENDENCY = /^([a-z0-9][a-z0-9._-]{0,213})@(\d{1,9}\.\d{1,9}\.\d{1,9}) (sha256:[0-9a-f]{64})$/;

function dependencyOf(text: string): DependencyView | undefined {
  const m = DEPENDENCY.exec(text);
  return m === null ? undefined : { name: m[1]!, version: m[2]!, artifactDigest: m[3]! };
}

// The display view of a plan summary: only identifiers, digests, counts and NOT_RUN states.
export function viewOf(s: CaseFlowSummary): CaseFlowView | undefined {
  if (s.stage !== 'plan' || s.engine === undefined || s.plan === undefined || s.executable !== false || s.executionStatus !== 'NOT_RUN' || s.verdict !== 'NONE') return undefined;
  const before = dependencyOf(s.intake.dependencies.before);
  const after = dependencyOf(s.intake.dependencies.after);
  if (before === undefined || after === undefined) return undefined;
  const candidate = (c: NonNullable<CaseFlowSummary['engine']>['P0']) => ({
    cell: c.cell,
    candidateId: c.candidateId,
    candidateDigest: c.candidateDigest,
    manifestDigest: c.manifestDigest,
    derivation: c.derivation as CaseFlowView['candidates']['P0']['derivation'],
    dependency: { name: c.dependency.name, version: c.dependency.version, artifactDigest: c.dependency.artifactDigest },
    files: c.files.map((f) => ({ path: f.path, sha256: f.sha256, bytes: f.bytes })),
  });
  const by = s.plan.totals.trialsByCell;
  const view = {
    format: CASE_FLOW_VIEW_FORMAT,
    caseId: s.caseId,
    synthetic: true as const,
    executable: false as const,
    executionStatus: 'NOT_RUN' as const,
    verdict: 'NONE' as const,
    intake: {
      caseDigest: s.intake.caseDigest,
      profile: s.intake.profile,
      sourceKind: s.intake.source.kind,
      license: s.intake.source.license,
      licenseAssurance: s.intake.source.licenseAssurance,
      reproContractDigest: s.intake.reproContractDigest,
      changeSetDigest: s.intake.changeSetDigest,
      referenceAppSnapshotDigest: s.intake.referenceAppSnapshotDigest,
      before,
      after,
      references: { R0: s.intake.references.R0, R1: s.intake.references.R1 },
      scenarios: s.intake.scenarios.map((x) => ({ scenarioId: x.scenarioId, inputDigest: x.inputDigest })),
    },
    engine: {
      engineId: s.engine.engineId,
      engineVersion: s.engine.engineVersion,
      codeDigest: s.engine.codeDigest,
      staticPolicySha256: s.engine.staticPolicySha256,
      caseShape: s.engine.relation.caseShape,
      driverExport: s.engine.relation.driverExport,
      factoryExport: s.engine.relation.factoryExport,
      feedMethod: s.engine.relation.feedMethod,
      totalMethod: s.engine.relation.totalMethod,
      relationDigest: s.engine.relationDigest,
    },
    candidates: { P0: candidate(s.engine.P0), P1: candidate(s.engine.P1) },
    plan: {
      planDigest: s.plan.planDigest,
      draftPlanDigest: s.plan.draftPlanDigest,
      runId: s.plan.runId,
      status: s.plan.status,
      cells: s.plan.cells.map((c) => (c.candidateDigest === undefined
        ? { cell: c.cell, role: c.role, status: c.status, bundleDigest: c.bundleDigest, dependency: c.dependency }
        : { cell: c.cell, role: c.role, status: c.status, bundleDigest: c.bundleDigest, candidateDigest: c.candidateDigest, dependency: c.dependency })),
      totals: { trials: s.plan.totals.trials, vms: s.plan.totals.vms, trialsByCell: { R0: by.R0 ?? -1, R1: by.R1 ?? -1, P0: by.P0 ?? -1, P1: by.P1 ?? -1 } },
      trials: s.plan.trials.map((t) => ({ trialId: t.trialId, cell: t.cell, scenarioId: t.scenarioId, trialNumber: t.trialNumber, vmName: t.vmName, executionStatus: t.executionStatus })),
    },
  };
  return isCaseFlowView(view) ? view : undefined;
}

// A result is sent to the renderer only if it is a valid, bounded result of the shared contract.
export function checkedResult(result: CaseFlowResult): CaseFlowResult {
  if (!isCaseFlowResult(result)) return { kind: 'error', code: 'case_flow_result_invalid' };
  if (Buffer.byteLength(JSON.stringify(result)) > MAX_CASE_FLOW_VIEW_BYTES) return { kind: 'error', code: 'case_flow_result_too_large' };
  return result;
}

// Read codes of the case flow look like `case_package:unreadable`; they never carry a path.
const readCode = (code: string) => (/^[a-z0-9_]{1,48}:[a-z0-9_]{1,48}$/.test(code) ? `case_flow_read_${code.replace(':', '_')}` : 'case_flow_read_failed');

export type RunFlow = (repositoryRoot: string, caseId: 'candy-counter', stage: 'plan') => ReturnType<typeof runCaseFlowFrom>;

// Runs the bundled case flow up to the bound Four-Cell Plan. `run` is the product function (tests may pass a wrapper of
// it, never a replacement result).
export function generateCaseFlow(caseId: unknown, root: RepositoryRoot, run: RunFlow = runCaseFlowFrom): CaseFlowResult {
  if (!isCaseFlowCaseId(caseId)) return { kind: 'error', code: 'case_flow_case_unknown' };
  if (!root.ok) return { kind: 'unavailable', code: root.code };
  let result: ReturnType<typeof runCaseFlowFrom>;
  try {
    result = run(root.root, caseId, 'plan');
  } catch (error) {
    if (error instanceof CaseFlowReadError) return checkedResult({ kind: 'unavailable', code: readCode(error.code) });
    return { kind: 'error', code: 'case_flow_failed' };
  }
  if (!result.ok) {
    const errors = result.errors.slice(0, 20).map((e) => (e.rule === undefined ? { code: e.code, at: e.at } : { code: e.code, at: e.at, rule: e.rule }));
    return checkedResult({ kind: 'rejected', stage: result.stage, errors });
  }
  const view = viewOf(result.summary);
  if (view === undefined) return { kind: 'error', code: 'case_flow_result_invalid' };
  return checkedResult({ kind: 'generated', view });
}
