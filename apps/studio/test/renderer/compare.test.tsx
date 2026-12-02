// HD-0023 T4, WP-5: the sample phantom (Prepare > Sample phantom, formerly Generate & Compare) in the renderer. UI TEST DATA: the mock API returns the case flow view fixture (a copy
// of the real adapter output, checked in test/main/case-flow-adapter.test.ts). The view is a plan: NOT_RUN, no verdict.
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CaseFlowResult } from '../../src/shared/case-flow-view.ts';
import { CASE_FLOW_VIEW, GENERATED, makeCaseFlowView } from '../support/case-flow-view.ts';
import { APP_INFO, loadedState, mockApi, renderApp } from './harness.tsx';

const P0 = CASE_FLOW_VIEW.candidates.P0.candidateDigest;
const P1 = CASE_FLOW_VIEW.candidates.P1.candidateDigest;
const toCompare = { route: 'prepare' as const, prepareTab: 'sample' as const };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

// WP-5 Phase 4: the tables and digests are inside "Technical details"; open it as a user would.
const openDetails = () => userEvent.click(screen.getByText(/^Technical details:/));

const statusRegion = () => screen.getAllByRole('status').find((e) => e.classList.contains('compare__status'))!;

describe('Prepare > Sample phantom', () => {
  it('starts NOT STARTED with nothing to compare', () => {
    renderApp(mockApi(), toCompare);
    expect(screen.getByRole('heading', { level: 1, name: 'Prepare' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Sample phantom' }).getAttribute('aria-selected')).toBe('true');
    expect(within(statusRegion()).getByText('NOT STARTED')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Nothing to compare yet' })).toBeTruthy();
    // WP-5 Phase 2: listed with its reason in one disclosure, not offered as a button.
    expect(screen.queryByRole('button', { name: 'Run the four cells' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Runner operations unavailable in this build' }).textContent).toMatch(/Run the four cells: Not integrated/);
  });

  it('Generate calls the case flow once, shows GENERATING, then the generated plan as NOT RUN with no verdict', async () => {
    const pending = deferred<CaseFlowResult>();
    const generateCaseFlow = vi.fn(() => pending.promise);
    renderApp(mockApi({ generateCaseFlow }), toCompare);
    const button = screen.getByRole('button', { name: 'Generate phantom' });
    await userEvent.click(button);
    expect(within(statusRegion()).getByText('GENERATING')).toBeTruthy();
    expect(button.getAttribute('aria-busy')).toBe('true');
    // A second click while generating does nothing.
    await userEvent.click(button);
    expect(generateCaseFlow).toHaveBeenCalledTimes(1);
    expect(generateCaseFlow).toHaveBeenCalledWith('candy-counter');
    await act(async () => pending.resolve(GENERATED));
    await waitFor(() => expect(within(statusRegion()).getByText('GENERATED · NOT RUN')).toBeTruthy());
    expect(screen.getByText('NOT RUN · no verdict')).toBeTruthy();
    // WP-5 Phase 4: the facts first, copied from the view.
    const summary = screen.getByRole('region', { name: 'Sample phantom summary' });
    const fact = (term: string) => within(summary).getByText(term, { selector: 'dt' }).parentElement!.textContent;
    expect(fact('Status')).toMatch(/GENERATED · NOT RUN/);
    expect(fact('P0')).toContain(CASE_FLOW_VIEW.candidates.P0.candidateId);
    expect(fact('P1')).toContain(CASE_FLOW_VIEW.candidates.P1.candidateId);
    expect(fact('P1 = P0 + ChangeSet')).toMatch(/files identical; differs: package\.json$/);
    expect(fact('Trials')).toBe('Trials24 planned · 0 executed');
    expect(fact('Verdict')).toBe('Verdictno verdict');
    expect(summary.textContent).not.toMatch(/sha256:/);
    // Nothing was removed: every digest, file and trial is in Technical details.
    expect(screen.getAllByText(P0).length).toBeGreaterThan(0);
    expect(screen.getAllByText(P1).length).toBeGreaterThan(0);
    await openDetails();
    const trials = screen.getByRole('region', { name: 'Planned trials' });
    expect(within(trials).getAllByRole('row')).toHaveLength(25);
    expect(within(trials).getAllByText('NOT RUN')).toHaveLength(24);
    expect(screen.getByText('none (nothing ran; no RunRecord exists)')).toBeTruthy();
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
    expect(screen.queryByText(/^PASS$/)).toBeNull();
  });

  it('Compare shows the four cells, the ChangeSet and P1 = P0 + ChangeSet from the files', async () => {
    renderApp(mockApi(), { ...toCompare, caseFlow: { phase: 'GENERATED', caseId: 'candy-counter', view: CASE_FLOW_VIEW } });
    await openDetails();
    const cells = screen.getByRole('region', { name: 'R0, R1, P0 and P1 of the Four-Cell Plan' });
    expect(within(cells).getAllByRole('row')).toHaveLength(5);
    for (const t of ['Reference before the change', 'Reference after the change', 'Phantom before the change', 'Phantom after the change (P0 + ChangeSet)'])
      expect(within(cells).getByText(t)).toBeTruthy();
    expect(within(cells).getAllByText('candy-counter@1.0.0')).toHaveLength(2);
    expect(within(cells).getAllByText('candy-counter@1.1.0')).toHaveLength(2);
    const files = screen.getByRole('region', { name: 'P0 and P1 files side by side' });
    expect(within(files).getByText('yes')).toBeTruthy();
    expect(within(files).getByText('no: pins the after version')).toBeTruthy();
    expect(screen.getByText(/P1 was derived from P0 by the ChangeSet, not generated on its own\./)).toBeTruthy();
    expect(screen.getByText('synthetic_fixture, licence Apache-2.0 (DECLARED_NOT_VERIFIED)')).toBeTruthy();
  });

  it('a refused case shows its stage and codes; an unavailable build and an invalid result are errors, never a plan', async () => {
    const rejected: CaseFlowResult = { kind: 'rejected', stage: 'static_policy', errors: [{ code: 'static_policy_mismatch', at: '/staticPolicy' }] };
    renderApp(mockApi({ generateCaseFlow: async () => rejected }), toCompare);
    await userEvent.click(screen.getByRole('button', { name: 'Generate phantom' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'The case was refused at static_policy' })).toBeTruthy());
    expect(screen.getByText('static_policy_mismatch')).toBeTruthy();
    expect(within(statusRegion()).getByText('REJECTED')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Planned trials' })).toBeNull();
  });

  it('unavailable (packaged), a malformed result and a failed request each end in ERROR with their reason', async () => {
    for (const [api, code, text] of [
      [mockApi({ generateCaseFlow: async () => ({ kind: 'unavailable', code: 'case_flow_unavailable_in_packaged_app' }) }), 'case_flow_unavailable_in_packaged_app', /packaged app/],
      [mockApi({ generateCaseFlow: async () => ({ kind: 'generated', view: makeCaseFlowView((v) => { v.verdict = 'PASS'; }) }) as CaseFlowResult }), 'case_flow_result_invalid', /display contract/],
      [mockApi({ generateCaseFlow: async () => ({ kind: 'generated', view: makeCaseFlowView((v) => { v.plan.trials[0].executionStatus = 'COMPLETED'; }) }) as CaseFlowResult }), 'case_flow_result_invalid', /display contract/],
      [mockApi({ generateCaseFlow: async () => { throw new Error('ipc'); } }), 'ipc_failed', /main process failed/],
    ] as const) {
      const { unmount } = renderApp(api, toCompare);
      await userEvent.click(screen.getByRole('button', { name: 'Generate phantom' }));
      await waitFor(() => expect(within(statusRegion()).getByText('ERROR')).toBeTruthy());
      expect(screen.getByText(code)).toBeTruthy();
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
      expect(screen.queryByRole('region', { name: 'Planned trials' })).toBeNull();
      unmount();
    }
  });

  it('a packaged build or a missing backend keeps Generate disabled with the reason; nothing is called', async () => {
    const packaged = { ...APP_INFO, capabilities: APP_INFO.capabilities.map((c) => (c.id === 'candidate_generator' ? { ...c, state: 'DISABLED' as const, reason: 'Not available in a packaged app.' } : c)) };
    const generateCaseFlow = vi.fn(async () => GENERATED);
    renderApp(mockApi({ generateCaseFlow, appInfo: async () => packaged }), toCompare);
    const b = await screen.findByRole('button', { name: 'Generate phantom' });
    await waitFor(() => expect(b.getAttribute('aria-disabled')).toBe('true'));
    expect(document.getElementById(b.getAttribute('aria-describedby')!)?.textContent).toMatch(/packaged app/);
    await userEvent.click(b);
    expect(generateCaseFlow).not.toHaveBeenCalled();
    renderApp(null, toCompare);
    const none = screen.getAllByRole('button', { name: 'Generate phantom' }).at(-1)!;
    expect(document.getElementById(none.getAttribute('aria-describedby')!)?.textContent).toMatch(/Backend unavailable/);
  });

  it('navigating away while generating keeps the flow; the result is there when the user comes back', async () => {
    const pending = deferred<CaseFlowResult>();
    renderApp(mockApi({ generateCaseFlow: () => pending.promise }), toCompare);
    await userEvent.click(screen.getByRole('button', { name: 'Generate phantom' }));
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Settings' }));
    await act(async () => pending.resolve(GENERATED));
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Prepare' }));
    expect(within(statusRegion()).getByText('GENERATED · NOT RUN')).toBeTruthy();
  });
});

describe('Phantom Studio with the case flow', () => {
  // WP-5 Phase 2: Generate and Compare are only on Prepare. Generating there never changes the Studio verdict area.
  it('Studio has no Generate or Compare; a plan generated on Prepare leaves Phantom Studio at NOT RUN', async () => {
    const generateCaseFlow = vi.fn(async () => GENERATED);
    renderApp(mockApi({ generateCaseFlow }), { route: 'studio' });
    expect(screen.queryByRole('button', { name: /Generate phantom/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Compare before/ })).toBeNull();
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Prepare' }));
    await userEvent.click(screen.getByRole('button', { name: 'Generate phantom' }));
    await waitFor(() => expect(within(statusRegion()).getByText('GENERATED · NOT RUN')).toBeTruthy());
    expect(generateCaseFlow).toHaveBeenCalledTimes(1);
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Phantom Studio' }));
    expect(within(screen.getByRole('region', { name: 'Verification' })).getAllByText('NOT RUN').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
  });

  it('the bundle session and the generated plan stay separate: a synthetic PASS bundle keeps its PASS, the plan stays NOT RUN', async () => {
    renderApp(mockApi(), { route: 'studio', ...loadedState('PASS'), caseFlow: { phase: 'GENERATED', caseId: 'candy-counter', view: CASE_FLOW_VIEW } });
    expect(screen.getByTestId('verification-pass-art')).toBeTruthy();
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Prepare' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Sample phantom' }));
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
    expect(within(statusRegion()).getByText('GENERATED · NOT RUN')).toBeTruthy();
    expect(screen.getByText('none (nothing ran; no RunRecord exists)')).toBeTruthy();
  });
});

// WP-5 HD-2: the sample phantom is one of three separate tools; its card states what it reads and what it produces.
describe('Prepare > Sample phantom tool card', () => {
  it('says it reads only the bundled case (not the draft) and produces a plan with no verdict', () => {
    renderApp(mockApi(), { route: 'prepare' });
    const card = screen.getByRole('heading', { level: 2, name: 'Sample phantom (candy-counter)' }).closest('li')!;
    expect(card.textContent).toMatch(/The bundled case candy-counter only\. Not the draft\./);
    expect(card.textContent).toMatch(/A plan: GENERATED · NOT RUN, no verdict\./);
    expect(card.textContent).toMatch(/Nothing runs or is verified\./);
    // WP-5 Phase 4: the main action comes right after the title, before the four facts.
    const action = within(card).getByRole('button', { name: 'Generate phantom' });
    const firstFact = card.querySelector('dt')!;
    expect(action.compareDocumentPosition(firstFact) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
