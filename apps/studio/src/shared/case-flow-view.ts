// HD-0023 T4: what Phantom Studio shows of a case flow (Case Intake -> Phantom Engine -> Four-Cell Plan). Built by the
// main process from the product's own summary; the renderer only displays it. A plan is not a verification result:
// every view is synthetic, executable=false, executionStatus=NOT_RUN and verdict=NONE, and the validator below refuses
// anything else. No source text, no file bytes and no file system path is part of a view.

export const CASE_FLOW_VIEW_FORMAT = 'phantom-repro/studio-case-flow-view/v1' as const;
export const CASE_FLOW_CASE_IDS = Object.freeze(['candy-counter'] as const);
export type CaseFlowCaseId = (typeof CASE_FLOW_CASE_IDS)[number];
export const CASE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MAX_CASE_FLOW_VIEW_BYTES = 256 * 1024;
export const MAX_CASE_FLOW_TRIALS = 1024;

export function isCaseFlowCaseId(value: unknown): value is CaseFlowCaseId {
  return typeof value === 'string' && (CASE_FLOW_CASE_IDS as readonly string[]).includes(value);
}

export interface DependencyView {
  readonly name: string;
  readonly version: string;
  readonly artifactDigest: string;
}

export interface CandidateView {
  readonly cell: 'P0' | 'P1';
  readonly candidateId: string;
  readonly candidateDigest: string;
  readonly manifestDigest: string;
  readonly derivation: 'generated_from_relation' | 'apply_same_change_set_to_p0';
  readonly dependency: DependencyView;
  readonly files: readonly { readonly path: string; readonly sha256: string; readonly bytes: number }[];
}

export interface PlanCellView {
  readonly cell: 'R0' | 'R1' | 'P0' | 'P1';
  readonly role: string;
  readonly status: string;
  readonly bundleDigest: string;
  readonly candidateDigest?: string;
  readonly dependency: string;
}

export interface PlanTrialView {
  readonly trialId: string;
  readonly cell: 'R0' | 'R1' | 'P0' | 'P1';
  readonly scenarioId: string;
  readonly trialNumber: number;
  readonly vmName: string;
  readonly executionStatus: 'NOT_RUN';
}

export interface CaseFlowView {
  readonly format: typeof CASE_FLOW_VIEW_FORMAT;
  readonly caseId: string;
  readonly synthetic: true;
  readonly executable: false;
  readonly executionStatus: 'NOT_RUN';
  readonly verdict: 'NONE';
  readonly intake: {
    readonly caseDigest: string;
    readonly profile: string;
    readonly sourceKind: string;
    readonly license: string;
    readonly licenseAssurance: string;
    readonly reproContractDigest: string;
    readonly changeSetDigest: string;
    readonly referenceAppSnapshotDigest: string;
    readonly before: DependencyView;
    readonly after: DependencyView;
    readonly references: { readonly R0: string; readonly R1: string };
    readonly scenarios: readonly { readonly scenarioId: string; readonly inputDigest: string }[];
  };
  readonly engine: {
    readonly engineId: string;
    readonly engineVersion: string;
    readonly codeDigest: string;
    readonly staticPolicySha256: string;
    readonly caseShape: string;
    readonly driverExport: string;
    readonly factoryExport: string;
    readonly feedMethod: string;
    readonly totalMethod: string;
    readonly relationDigest: string;
  };
  readonly candidates: { readonly P0: CandidateView; readonly P1: CandidateView };
  readonly plan: {
    readonly planDigest: string;
    readonly draftPlanDigest: string;
    readonly runId: string;
    readonly status: string;
    readonly cells: readonly PlanCellView[];
    readonly totals: { readonly trials: number; readonly vms: number; readonly trialsByCell: { readonly R0: number; readonly R1: number; readonly P0: number; readonly P1: number } };
    readonly trials: readonly PlanTrialView[];
  };
}

export interface CaseFlowErrorView {
  readonly code: string;
  readonly at: string;
  readonly rule?: string;
}

// The result of the case flow channel. `unavailable`: the build or the repository layout does not provide the case
// data (for example a packaged app); `rejected`: a product stage refused the case (no plan exists).
export type CaseFlowResult =
  | { readonly kind: 'generated'; readonly view: CaseFlowView }
  | { readonly kind: 'rejected'; readonly stage: string; readonly errors: readonly CaseFlowErrorView[] }
  | { readonly kind: 'unavailable'; readonly code: string }
  | { readonly kind: 'error'; readonly code: string };

// --- strict validation of a view (main process before sending; renderer before showing) ------------------------------

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const HEX = /^[0-9a-f]{64}$/;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/;
const CODE = /^[a-z0-9][a-z0-9_:-]{0,95}$/;
const POINTER = /^(\/[A-Za-z0-9._-]{1,64}){0,12}$/;
const CELLS = ['R0', 'R1', 'P0', 'P1'] as const;

type Rec = Record<string, unknown>;
const rec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const keysAre = (v: Rec, keys: readonly string[]) => Object.keys(v).sort().join(',') === [...keys].sort().join(',');
const str = (v: unknown, re: RegExp) => typeof v === 'string' && re.test(v);
const int = (v: unknown, max: number) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;

function dependency(v: unknown): boolean {
  return rec(v) && keysAre(v, ['name', 'version', 'artifactDigest']) && str(v.name, LABEL) && str(v.version, /^\d{1,9}\.\d{1,9}\.\d{1,9}$/) && str(v.artifactDigest, DIGEST);
}

function candidate(v: unknown, cell: 'P0' | 'P1'): boolean {
  if (!rec(v) || !keysAre(v, ['cell', 'candidateId', 'candidateDigest', 'manifestDigest', 'derivation', 'dependency', 'files'])) return false;
  const derivation = cell === 'P0' ? 'generated_from_relation' : 'apply_same_change_set_to_p0';
  return v.cell === cell && str(v.candidateId, LABEL) && str(v.candidateDigest, DIGEST) && str(v.manifestDigest, DIGEST) && v.derivation === derivation && dependency(v.dependency) &&
    Array.isArray(v.files) && v.files.length > 0 && v.files.length <= 64 &&
    v.files.every((f) => rec(f) && keysAre(f, ['path', 'sha256', 'bytes']) && str(f.path, LABEL) && str(f.sha256, HEX) && int(f.bytes, 1 << 26));
}

export function isCaseFlowView(v: unknown): v is CaseFlowView {
  if (!rec(v) || !keysAre(v, ['format', 'caseId', 'synthetic', 'executable', 'executionStatus', 'verdict', 'intake', 'engine', 'candidates', 'plan'])) return false;
  if (v.format !== CASE_FLOW_VIEW_FORMAT || !str(v.caseId, CASE_ID_PATTERN) || v.synthetic !== true || v.executable !== false || v.executionStatus !== 'NOT_RUN' || v.verdict !== 'NONE') return false;
  const i = v.intake;
  if (!rec(i) || !keysAre(i, ['caseDigest', 'profile', 'sourceKind', 'license', 'licenseAssurance', 'reproContractDigest', 'changeSetDigest', 'referenceAppSnapshotDigest', 'before', 'after', 'references', 'scenarios'])) return false;
  if (![i.caseDigest, i.reproContractDigest, i.changeSetDigest, i.referenceAppSnapshotDigest].every((d) => str(d, DIGEST))) return false;
  if (![i.profile, i.sourceKind, i.license, i.licenseAssurance].every((s) => str(s, LABEL)) || !dependency(i.before) || !dependency(i.after)) return false;
  if (!rec(i.references) || !keysAre(i.references, ['R0', 'R1']) || !str(i.references.R0, DIGEST) || !str(i.references.R1, DIGEST)) return false;
  if (!Array.isArray(i.scenarios) || i.scenarios.length === 0 || i.scenarios.length > 16 ||
    !i.scenarios.every((s) => rec(s) && keysAre(s, ['scenarioId', 'inputDigest']) && str(s.scenarioId, LABEL) && str(s.inputDigest, DIGEST))) return false;
  const e = v.engine;
  if (!rec(e) || !keysAre(e, ['engineId', 'engineVersion', 'codeDigest', 'staticPolicySha256', 'caseShape', 'driverExport', 'factoryExport', 'feedMethod', 'totalMethod', 'relationDigest'])) return false;
  if (![e.engineId, e.engineVersion, e.caseShape, e.driverExport, e.factoryExport, e.feedMethod, e.totalMethod].every((s) => str(s, LABEL)) ||
    !str(e.codeDigest, DIGEST) || !str(e.relationDigest, DIGEST) || !str(e.staticPolicySha256, HEX)) return false;
  const c = v.candidates;
  if (!rec(c) || !keysAre(c, ['P0', 'P1']) || !candidate(c.P0, 'P0') || !candidate(c.P1, 'P1')) return false;
  const p = v.plan;
  if (!rec(p) || !keysAre(p, ['planDigest', 'draftPlanDigest', 'runId', 'status', 'cells', 'totals', 'trials'])) return false;
  if (!str(p.planDigest, DIGEST) || !str(p.draftPlanDigest, DIGEST) || !str(p.runId, CASE_ID_PATTERN) || !str(p.status, LABEL)) return false;
  if (!Array.isArray(p.cells) || p.cells.length !== 4 || !p.cells.every((x, k) => rec(x) && x.cell === CELLS[k] &&
    keysAre(x, k < 2 ? ['cell', 'role', 'status', 'bundleDigest', 'dependency'] : ['cell', 'role', 'status', 'bundleDigest', 'candidateDigest', 'dependency']) &&
    str(x.role, LABEL) && str(x.status, LABEL) && str(x.bundleDigest, DIGEST) && str(x.dependency, LABEL) && (k < 2 || str(x.candidateDigest, DIGEST)))) return false;
  const t = p.totals;
  if (!rec(t) || !keysAre(t, ['trials', 'vms', 'trialsByCell']) || !int(t.trials, MAX_CASE_FLOW_TRIALS) || !int(t.vms, MAX_CASE_FLOW_TRIALS)) return false;
  const by = t.trialsByCell;
  if (!rec(by) || !keysAre(by, [...CELLS]) || !CELLS.every((k) => int(by[k], MAX_CASE_FLOW_TRIALS))) return false;
  if (!Array.isArray(p.trials) || p.trials.length !== t.trials || p.trials.length > MAX_CASE_FLOW_TRIALS) return false;
  return p.trials.every((x) => rec(x) && keysAre(x, ['trialId', 'cell', 'scenarioId', 'trialNumber', 'vmName', 'executionStatus']) &&
    str(x.trialId, /^[a-z0-9][a-z0-9-]{0,95}$/) && (CELLS as readonly unknown[]).includes(x.cell) && str(x.scenarioId, LABEL) && int(x.trialNumber, 100000) &&
    str(x.vmName, /^prc-[0-9a-f]{16}$/) && x.executionStatus === 'NOT_RUN');
}

export function isCaseFlowResult(v: unknown): v is CaseFlowResult {
  if (!rec(v)) return false;
  switch (v.kind) {
    case 'generated':
      return keysAre(v, ['kind', 'view']) && isCaseFlowView(v.view);
    case 'rejected':
      return keysAre(v, ['kind', 'stage', 'errors']) && str(v.stage, CODE) && Array.isArray(v.errors) && v.errors.length > 0 && v.errors.length <= 20 &&
        v.errors.every((e) => rec(e) && (keysAre(e, ['code', 'at']) || keysAre(e, ['code', 'at', 'rule'])) && str(e.code, CODE) && typeof e.at === 'string' && (e.at === '' || POINTER.test(e.at)) &&
          (e.rule === undefined || str(e.rule, CODE)));
    case 'unavailable':
    case 'error':
      return keysAre(v, ['kind', 'code']) && str(v.code, CODE);
    default:
      return false;
  }
}
