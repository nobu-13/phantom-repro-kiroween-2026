// HD-0023 T4: the renderer state of the bundled case flow. It is kept apart from the bundle session (the Verifier's
// synthetic result): generating P0 / P1 and binding them to a plan never produces a verdict. A generated plan is
// GENERATED with every trial NOT_RUN; it is never shown as PASS.
import type { CaseFlowCaseId, CaseFlowErrorView, CaseFlowView } from '../../shared/case-flow-view.ts';

export const CASE_FLOW_PHASES = Object.freeze(['NOT_STARTED', 'GENERATING', 'GENERATED', 'REJECTED', 'ERROR'] as const);
export type CaseFlowPhase = (typeof CASE_FLOW_PHASES)[number];

export type CaseFlowState =
  | { readonly phase: 'NOT_STARTED'; readonly caseId: CaseFlowCaseId }
  | { readonly phase: 'GENERATING'; readonly caseId: CaseFlowCaseId }
  | { readonly phase: 'GENERATED'; readonly caseId: CaseFlowCaseId; readonly view: CaseFlowView }
  | { readonly phase: 'REJECTED'; readonly caseId: CaseFlowCaseId; readonly stage: string; readonly errors: readonly CaseFlowErrorView[] }
  | { readonly phase: 'ERROR'; readonly caseId: CaseFlowCaseId; readonly code: string; readonly unavailable: boolean };

export const INITIAL_CASE_FLOW: CaseFlowState = Object.freeze({ phase: 'NOT_STARTED', caseId: 'candy-counter' });

// Text and tone of each phase. GENERATED says NOT_RUN in the same breath: a plan exists, nothing ran.
export const CASE_FLOW_PHASE_TEXT: Readonly<Record<CaseFlowPhase, { readonly label: string; readonly tone: 'neutral' | 'accent' | 'caution' | 'negative'; readonly text: string }>> = {
  NOT_STARTED: { label: 'NOT STARTED', tone: 'neutral', text: 'No phantom has been generated in this window.' },
  GENERATING: { label: 'GENERATING', tone: 'accent', text: 'Case Intake, Phantom Engine and Four-Cell Plan are running in the main process. Nothing is executed.' },
  GENERATED: { label: 'GENERATED · NOT RUN', tone: 'caution', text: 'P0 and P1 exist and are bound to the Four-Cell Plan. No trial ran, so there is no verdict.' },
  REJECTED: { label: 'REJECTED', tone: 'negative', text: 'A product stage refused the case. No phantom and no plan exist.' },
  ERROR: { label: 'ERROR', tone: 'negative', text: 'The case flow could not be completed. No phantom and no plan exist.' },
};

export const CASE_FLOW_CODE_TEXT: Readonly<Record<string, string>> = {
  case_flow_unavailable_in_packaged_app: 'Not available in a packaged app: the bundled case data is not part of the package. Run Phantom Studio from the repository.',
  case_flow_repository_layout_unexpected: 'Phantom Studio is not running from its place in the repository, so the bundled case cannot be found.',
  case_flow_app_path_invalid: 'The application path is not usable, so the bundled case cannot be found.',
  case_flow_busy: 'A case flow is already running. Wait for it to finish.',
  case_flow_case_unknown: 'Only the bundled case can be generated.',
  case_flow_result_invalid: 'The main process produced a result that does not match the display contract. Nothing is shown.',
  case_flow_result_too_large: 'The result is larger than Studio accepts. Nothing is shown.',
  case_flow_failed: 'The case flow failed unexpectedly. Nothing is shown.',
  ipc_failed: 'The request to the main process failed.',
};

export function caseFlowCodeText(code: string): string {
  if (Object.hasOwn(CASE_FLOW_CODE_TEXT, code)) return CASE_FLOW_CODE_TEXT[code]!;
  if (code.startsWith('case_flow_read_')) return 'A fixed repository file of the bundled case could not be read safely (missing, a link, or too large).';
  return 'The case flow did not complete.';
}
