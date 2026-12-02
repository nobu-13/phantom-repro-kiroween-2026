// Phantom Studio screen across every display state. Independent expectations: the PASS artwork appears only for a
// Verifier PASS, labels always accompany a loaded result, and steps that never ran are never drawn as done.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { makeView } from '../support/view.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/settings.ts';
import { loadedState, mockApi, renderApp } from './harness.tsx';

const toStudio = { route: 'studio' as const };
// The state characters on screen, by status (WP-5 HD-3: at most one).
const stateArt = () => [...document.querySelectorAll('.verification-art')].map((e) => e.getAttribute('data-art-status'));

describe('Phantom Studio states', () => {
  it('NOT_RUN: the NOT RUN character with its text, empty panels, no PASS artwork, honest steps', async () => {
    renderApp(mockApi(), toStudio);
    const verification = screen.getByRole('region', { name: 'Verification' });
    expect(within(verification).getAllByText('NOT RUN').length).toBeGreaterThan(0);
    expect(within(verification).getByText(/This is not a Verifier verdict/)).toBeTruthy();
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
    expect(stateArt()).toEqual(['NOT_RUN']);
    expect(within(verification).getByRole('img', { name: /NOT RUN artwork/ }).getAttribute('src')).toMatch(/verification-not-run/);
    expect(screen.getByText('No reference loaded')).toBeTruthy();
    expect(screen.getByText('No Evidence yet')).toBeTruthy();
    const steps = screen.getByRole('list', { name: 'Workflow steps' });
    for (const label of ['Materialize', 'Execute', 'Observe']) {
      const item = within(steps).getByText(label).closest('li')!;
      expect(item.getAttribute('data-state')).toBe('not_run');
    }
  });

  it('PASS: shows the approved PASS artwork with SYNTHETIC / NOT REAL_OS VERIFIED', () => {
    renderApp(mockApi(), { ...toStudio, ...loadedState('PASS') });
    const art = screen.getByTestId('verification-pass-art');
    const img = within(art).getByRole('img');
    expect(img.getAttribute('src')).toMatch(/verification-pass/);
    expect(img.getAttribute('alt')).toMatch(/Verifier reported PASS/);
    const verification = screen.getByRole('region', { name: 'Verification' });
    expect(within(verification).getByText('SYNTHETIC · NOT REAL_OS VERIFIED')).toBeTruthy();
    const reference = screen.getByRole('region', { name: 'Reference (Target)' });
    expect(within(reference).getByText('SYNTHETIC')).toBeTruthy();
    expect(within(reference).getByText('NOT REAL_OS VERIFIED')).toBeTruthy();
    expect(screen.getByRole('img', { name: /The phantom/ }).getAttribute('src')).toMatch(/phantom/);
    expect(stateArt()).toEqual(['PASS']);
    expect(within(verification).getByText('Evidence origin: Unknown Evidence origin')).toBeTruthy();
  });

  for (const verdict of ['FAIL', 'UNVERIFIED'] as const)
    it(`${verdict}: its own character (no PASS artwork), the status text, the labels and the reason code`, () => {
      const axes = makeView().axes.map((a) => (a.axis === 'A4' ? { ...a, verdict, reasonCode: verdict === 'FAIL' ? 'target_was_mocked' : 'observation_provenance_insufficient', stage: 'S7' } : a));
      renderApp(mockApi(), { ...toStudio, ...loadedState(verdict, { axes }) });
      expect(screen.queryByTestId('verification-pass-art')).toBeNull();
      const verification = screen.getByRole('region', { name: 'Verification' });
      expect(within(verification).getAllByText(verdict).length).toBeGreaterThan(0);
      expect(within(verification).getByText(verdict === 'FAIL' ? 'target_was_mocked' : 'observation_provenance_insufficient')).toBeTruthy();
      expect(within(verification).getByText('SYNTHETIC · NOT REAL_OS VERIFIED')).toBeTruthy();
      expect(stateArt()).toEqual([verdict]);
      const img = within(verification).getByRole('img', { name: new RegExp(`${verdict} artwork`) });
      expect(img.getAttribute('src')).toMatch(verdict === 'FAIL' ? /verification-fail/ : /verification-unverified/);
      expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual(verdict === 'FAIL' ? ['1024', '1536'] : ['1122', '1402']);
      expect(document.querySelector('.verdict-seal')).toBeNull();
      expect(document.querySelector(`.phantom[data-mood="${verdict.toLowerCase()}"]`)).not.toBeNull();
    });

  it('REJECTED: the REJECTED character, the reader code and its explanation; no verdict', () => {
    renderApp(mockApi(), { ...toStudio, session: { phase: 'rejected', code: 'bundle_file_sha256_mismatch', issues: [], directoryName: 'tampered' } });
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
    expect(screen.getAllByText('bundle_file_sha256_mismatch').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/does not match the SHA-256/).length).toBeGreaterThan(0);
    const verification = screen.getByRole('region', { name: 'Verification' });
    expect(within(verification).getAllByText('REJECTED').length).toBeGreaterThan(0);
    expect(verification.textContent).toMatch(/Reader code: bundle_file_sha256_mismatch/);
    expect(stateArt()).toEqual(['REJECTED']);
  });

  // WP-5 HD-3 / HD-B2: an internal error and an untrusted view are not a reader refusal: no character, a seal, no verdict.
  it('ERROR (bundle_read_failed, IPC failure): no character, the ERROR seal and the code; never REJECTED or PASS', () => {
    for (const session of [
      { phase: 'rejected' as const, code: 'bundle_read_failed', issues: [], directoryName: 'b' },
      { phase: 'error' as const, code: 'ipc_failed' },
    ]) {
      const { unmount } = renderApp(mockApi(), { ...toStudio, session });
      const verification = screen.getByRole('region', { name: 'Verification' });
      expect(within(verification).getAllByText('ERROR').length).toBeGreaterThan(0);
      expect(within(verification).queryByText('REJECTED')).toBeNull();
      expect(verification.textContent).toMatch(new RegExp(`Code: ${session.code}`));
      expect(stateArt()).toEqual([]);
      expect(document.querySelector('.verdict-seal[data-status="ERROR"]')).not.toBeNull();
      expect(screen.getByText('No Evidence: the bundle could not be read')).toBeTruthy();
      expect(document.querySelector('.phantom[data-mood="error"]')).not.toBeNull();
      unmount();
    }
  });

  // WP5-CLOSURE-AMENDMENT-20261201: the Reference panel follows the same status contract (isInternalReadFailure).
  it('Reference panel: bundle_read_failed is ERROR ("could not be read"); a reader refusal stays "Bundle refused"', () => {
    for (const [code, title, other] of [
      ['bundle_read_failed', 'Bundle could not be read', 'Bundle refused'],
      ['bundle_file_sha256_mismatch', 'Bundle refused', 'Bundle could not be read'],
    ] as const) {
      const { unmount } = renderApp(mockApi(), { ...toStudio, session: { phase: 'rejected', code, issues: [], directoryName: 'b' } });
      const reference = screen.getByRole('region', { name: 'Reference (Target)' });
      expect(within(reference).getByRole('heading', { name: title })).toBeTruthy();
      expect(within(reference).queryByRole('heading', { name: other })).toBeNull();
      expect(within(reference).getByText(code, { selector: 'code' })).toBeTruthy();
      expect(within(reference).getByText('Folder: b')).toBeTruthy();
      unmount();
    }
  });

  it('an unknown verdict value from a corrupted view is UNKNOWN: no character, never PASS or REJECTED', () => {
    renderApp(mockApi(), { ...toStudio, session: { phase: 'loaded', view: makeView({ overallVerdict: 'pass' as 'PASS' }) } });
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
    const verification = screen.getByRole('region', { name: 'Verification' });
    expect(within(verification).getAllByText('UNKNOWN RESULT').length).toBeGreaterThan(0);
    expect(within(verification).queryByText('REJECTED')).toBeNull();
    expect(stateArt()).toEqual([]);
    expect(document.querySelector('.verdict-seal[data-status="UNKNOWN"]')).not.toBeNull();
  });

  it('while verifying, no character is shown (an empty frame of the same size) and the status text stays', () => {
    renderApp(mockApi(), { ...toStudio, session: { phase: 'loading', previous: loadedState('FAIL').session! } });
    expect(stateArt()).toEqual([]);
    expect(document.querySelector('.verdict-seal')).toBeNull();
    expect(document.querySelector('.verification__art-placeholder')).not.toBeNull();
    expect(screen.getByText(/Verifier is re-checking/)).toBeTruthy();
  });

  it('a character that cannot be loaded falls back to the seal with the same status text', () => {
    for (const [state, name, status] of [
      [loadedState('PASS'), /PASS artwork/, 'PASS'],
      [loadedState('FAIL'), /FAIL artwork/, 'FAIL'],
      [{ session: { phase: 'empty' as const } }, /NOT RUN artwork/, 'NOT_RUN'],
    ] as const) {
      const { unmount } = renderApp(mockApi(), { ...toStudio, ...state });
      fireEvent.error(screen.getByRole('img', { name }));
      expect(stateArt()).toEqual([]);
      expect(document.querySelector(`.verdict-seal[data-status="${status}"]`)).not.toBeNull();
      unmount();
    }
  });

  // WP-5 Phase 2: Generate and Compare live on Prepare, share readiness on Evidence; the Runner operations are one
  // disclosure with their reasons and have no button that could look runnable.
  it('the action row holds only the bundle operations; the Runner operations are one disclosure with their reasons', () => {
    renderApp(mockApi(), toStudio);
    const row = screen.getByRole('group', { name: 'Studio actions' });
    expect(within(row).getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Open synthetic bundle', 'Re-verify from disk', 'Close bundle']);
    for (const name of [/Generate phantom/, /Compare before/, /Review share contents/, /Run the four cells/]) expect(screen.queryByRole('button', { name })).toBeNull();
    const runner = within(row).getByRole('group', { name: 'Runner operations unavailable in this build' });
    expect(within(runner).getByText('Why are 2 operations unavailable?')).toBeTruthy();
    expect(runner.textContent).toMatch(/Run the four cells: Not integrated: the Task B Runner is not connected to Studio/);
    expect(runner.textContent).toMatch(/Re-run R0 \/ R1 \/ P0 \/ P1 trials: Not integrated: re-running R0\/R1\/P0\/P1 trials needs the Runner/);
  });
  it('without a bundle, Re-verify and Close stay disabled with their reasons; with one, both are available', () => {
    const { unmount } = renderApp(mockApi(), toStudio);
    for (const [name, reason] of [['Re-verify from disk', 'Open a bundle first.'], ['Close bundle', 'No bundle is open.']] as const) {
      const b = screen.getByRole('button', { name });
      expect(b.getAttribute('aria-disabled')).toBe('true');
      expect(document.getElementById(b.getAttribute('aria-describedby')!)?.textContent).toContain(reason);
    }
    unmount();
    renderApp(mockApi(), { ...toStudio, ...loadedState('PASS') });
    for (const name of ['Re-verify from disk', 'Close bundle']) expect(screen.getByRole('button', { name }).getAttribute('aria-disabled')).toBeNull();
  });
});

// WP-5 Phase 5: Reduced Motion. With motion reduced the state characters and the phantom are not animated, and the state
// (character, status name, reason code, labels) is exactly the same as with motion allowed.
describe('Reduced Motion and the state characters', () => {
  const stateText = () => {
    const v = screen.getByRole('region', { name: 'Verification' });
    return { art: stateArt(), badge: v.querySelector('.status-badge')?.textContent, labels: v.querySelector('.verification__labels')?.textContent, code: within(v).queryByText('target_was_mocked') !== null };
  };
  const withMotion = (motion: 'reduce' | 'allow') => {
    const settings = { ...DEFAULT_SETTINGS, motion };
    return { api: mockApi({ getSettings: async () => ({ kind: 'ok' as const, settings, persisted: true }) }), settings };
  };
  const failState = () => loadedState('FAIL', { axes: makeView().axes.map((a) => (a.axis === 'A4' ? { ...a, verdict: 'FAIL' as const, reasonCode: 'target_was_mocked' } : a)) });
  it('motion reduced in Settings: no animation class on the character or the phantom; data-motion is reduce', () => {
    (() => { const w = withMotion('reduce'); return renderApp(w.api, { ...toStudio, ...failState(), settings: w.settings }); })();
    expect(document.querySelectorAll('.verification-art')).toHaveLength(1);
    expect(document.querySelector('.verification-art.is-animated')).toBeNull();
    expect(document.querySelector('.phantom.is-animated')).toBeNull();
    expect(document.documentElement.dataset.motion).toBe('reduce');
  });
  it('the state shown is identical with motion reduced and with motion allowed; only the animation class differs', () => {
    const reduced = (() => { const w = withMotion('reduce'); return renderApp(w.api, { ...toStudio, ...failState(), settings: w.settings }); })();
    const a = stateText();
    reduced.unmount();
    (() => { const w = withMotion('allow'); return renderApp(w.api, { ...toStudio, ...failState(), settings: w.settings }); })();
    const b = stateText();
    expect(a).toEqual(b);
    expect(a).toEqual({ art: ['FAIL'], badge: 'FAIL', labels: 'SYNTHETIC · NOT REAL_OS VERIFIED', code: true });
    expect(document.querySelector('.verification-art.is-animated')).not.toBeNull();
  });
});

describe('Phantom Studio actions', () => {
  it('opening a bundle shows the view returned by the main process unchanged', async () => {
    const view = makeView({ overallVerdict: 'FAIL', caseId: 'from-main' });
    const api = mockApi({ openBundle: async () => ({ kind: 'loaded', view }) });
    renderApp(api, toStudio);
    await userEvent.click(screen.getByRole('button', { name: 'Open synthetic bundle' }));
    await waitFor(() => expect(screen.getByText('from-main')).toBeTruthy());
    expect(within(screen.getByRole('region', { name: 'Verification' })).getAllByText('FAIL').length).toBeGreaterThan(0);
  });

  it('cancelling the dialog keeps the open bundle', async () => {
    const api = mockApi();
    renderApp(api, { ...toStudio, ...loadedState('PASS') });
    await userEvent.click(screen.getByRole('button', { name: 'Open synthetic bundle' }));
    await waitFor(() => expect(api.openBundle).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('verification-pass-art')).toBeTruthy();
    expect(await screen.findByText(/was cancelled/)).toBeTruthy();
  });

  it('while re-verifying, the PASS artwork is withdrawn until the Verifier answers again', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    const api = mockApi({ reverifyBundle: () => new Promise((r) => (resolve = r as (v: unknown) => void)) as never });
    renderApp(api, { ...toStudio, ...loadedState('PASS') });
    await userEvent.click(screen.getByRole('button', { name: 'Re-verify from disk' }));
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
    expect(screen.getByText(/Verifier is re-checking/)).toBeTruthy();
    await act(async () => resolve({ kind: 'rejected', code: 'bundle_report_not_reproduced', issues: [], directoryName: 'b' }));
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Verification' })).getAllByText('REJECTED').length).toBeGreaterThan(0);
  });

  it('toasts carry increasing data-toast-id values (synchronisation hook for the GUI suite)', async () => {
    renderApp(mockApi(), toStudio);
    await userEvent.click(screen.getByRole('button', { name: 'Open synthetic bundle' }));
    await userEvent.click(screen.getByRole('button', { name: 'Open synthetic bundle' }));
    await waitFor(() => expect(document.querySelectorAll('[data-toast-id]')).toHaveLength(2));
    const ids = [...document.querySelectorAll('[data-toast-id]')].map((e) => Number(e.getAttribute('data-toast-id')));
    expect(ids[1]).toBeGreaterThan(ids[0]!);
  });

  // WP-5 Phase 3 shows the explanation in the Verification panel, the Evidence panel and the notification, so each is
  // checked in its own region (the same text in three places is intended, not an ambiguity to hide).
  it('an IPC failure becomes an error state, not a success', async () => {
    const api = mockApi({ openBundle: async () => Promise.reject(new Error('boom')) });
    renderApp(api, toStudio);
    await userEvent.click(screen.getByRole('button', { name: 'Open synthetic bundle' }));
    // The notification: one negative toast with the failure, and no positive (success) toast.
    const notifications = screen.getByRole('region', { name: 'Notifications' });
    const toast = await within(notifications).findByText('The request to the main process failed. Nothing was opened.');
    expect(toast.closest('[data-toast-id]')!.className).toContain('toast--negative');
    expect(notifications.querySelector('.toast--positive')).toBeNull();
    expect(notifications.querySelectorAll('[data-toast-id]')).toHaveLength(1);
    // The Verification panel: ERROR with the code ipc_failed and its explanation; not REJECTED, no character.
    const verification = screen.getByRole('region', { name: 'Verification' });
    expect(within(verification).getAllByText('ERROR').length).toBeGreaterThan(0);
    expect(verification.querySelector('[data-status="ERROR"]')).not.toBeNull();
    expect(within(verification).queryByText('REJECTED')).toBeNull();
    expect(verification.querySelector('[data-status="REJECTED"]')).toBeNull();
    const code = verification.querySelector('.verification__code')!;
    expect(code.textContent).toBe('Code: ipc_failed — The request to the main process failed.');
    expect(within(verification).getByText('ipc_failed', { selector: 'code' })).toBeTruthy();
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
    expect(document.querySelectorAll('.verification-art')).toHaveLength(0);
    // The Evidence panel: says the bundle could not be read (not refused), with the same code and explanation.
    const evidence = screen.getByRole('region', { name: 'Evidence' });
    expect(within(evidence).getByRole('heading', { name: 'No Evidence: the bundle could not be read' })).toBeTruthy();
    expect(within(evidence).getByText('ipc_failed', { selector: 'code' })).toBeTruthy();
    expect(within(evidence).getByText('The request to the main process failed.')).toBeTruthy();
    expect(within(evidence).queryByText(/was refused/)).toBeNull();
    expect(within(evidence).queryByRole('group', { name: 'Evidence summary' })).toBeNull();
  });

  it('closing asks for confirmation and then forgets the bundle', async () => {
    const api = mockApi();
    renderApp(api, { ...toStudio, ...loadedState('PASS') });
    await userEvent.click(screen.getByRole('button', { name: 'Close bundle' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Close this bundle?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close bundle' }));
    await waitFor(() => expect(api.closeBundle).toHaveBeenCalledWith('bundle-00000000000000000000000000000001'));
    expect(screen.getByText('No reference loaded')).toBeTruthy();
  });

  it('with no backend, nothing pretends to work', async () => {
    renderApp(null, toStudio);
    const open = screen.getByRole('button', { name: 'Open synthetic bundle' });
    expect(open.getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(open);
    expect(screen.getByText('No reference loaded')).toBeTruthy();
  });
});

// Round 6 (final visual batch): the Evidence summary in the Studio panel header copies the Verifier's verdict and
// the fixture counts; executed trials are always 0; nothing is shown before a bundle is loaded.
describe('Studio Evidence summary (header line)', () => {
  for (const verdict of ['PASS', 'FAIL', 'UNVERIFIED'] as const)
    it(`${verdict}: shows the Verifier verdict, the recorded count from the view and executed 0`, () => {
      renderApp(mockApi(), { ...toStudio, ...loadedState(verdict, { recordedTrialsTotal: 7, ...FIXTURE_ORIGIN }) });
      const evidence = screen.getByRole('region', { name: 'Evidence' });
      const summary = within(evidence).getByRole('group', { name: 'Evidence summary' });
      // On the header line, before the tabs, so it is visible without scrolling the panel.
      expect(summary.closest('.panel__header')).not.toBeNull();
      const item = (term: string) => within(summary).getByText(term).closest('.evidence-summary__item')!;
      expect(within(item('Verdict') as HTMLElement).getByText(verdict)).toBeTruthy();
      expect(item('Verdict').textContent).toContain('(SYNTHETIC)');
      expect(item('Recorded').textContent).toBe('Recorded7 (fixture)');
      expect(item('Executed').textContent).toBe('Executed0');
      expect(summary.textContent).not.toMatch(/REAL_OS VERIFIED|executed [1-9]/i);
    });

  it('withholds the previous verdict while re-verifying', () => {
    const loaded = loadedState('PASS').session!;
    renderApp(mockApi(), { ...toStudio, session: { phase: 'loading', previous: loaded } });
    const summary = screen.getByRole('group', { name: 'Evidence summary' });
    expect(summary.getAttribute('aria-busy')).toBe('true');
    expect(within(summary).queryByText('PASS')).toBeNull();
    expect(within(summary).getByText('re-verifying…')).toBeTruthy();
  });

  it('is absent with no bundle and for a refused bundle', () => {
    const { unmount } = renderApp(mockApi(), toStudio);
    expect(screen.queryByRole('group', { name: 'Evidence summary' })).toBeNull();
    unmount();
    renderApp(mockApi(), { ...toStudio, session: { phase: 'rejected', code: 'bundle_file_sha256_mismatch', issues: [], directoryName: 'tampered' } });
    expect(screen.queryByRole('group', { name: 'Evidence summary' })).toBeNull();
  });
});

describe('Workflow stepper layout (round 6)', () => {
  it('sits in a size-container frame and keeps every label and its truthful state', () => {
    renderApp(mockApi(), { ...toStudio, ...loadedState('PASS') });
    const steps = screen.getByRole('list', { name: 'Workflow steps' });
    expect(steps.parentElement?.className).toBe('stepper-frame');
    const rows = [...steps.querySelectorAll('li')].map((li) => [li.querySelector('.stepper__label')?.textContent, li.querySelector('.stepper__state')?.textContent, li.getAttribute('data-state')]);
    // WP-5 HD-B1: the first step is "Contract" (it reads the ReproContract from the bundle), not the Prepare screen.
    expect(rows.map((r) => r[0])).toEqual(['Contract', 'Materialize', 'Execute', 'Observe', 'Verify']);
    for (const r of rows.slice(1, 4)) expect(r.slice(1)).toEqual(['not run', 'not_run']);
  });
});

// UI TEST DATA (synthetic, WP-1): Evidence origins for renderer tests. REAL_LOCAL here is a hand-written view, not a run.
const FIXTURE_ORIGIN = { evidenceOrigin: { origin: 'FIXTURE' as const, local: null } };
const REAL_LOCAL_ORIGIN = {
  overallVerdict: 'UNVERIFIED' as const,
  evidenceOrigin: {
    origin: 'REAL_LOCAL' as const,
    local: {
      port: 'REAL_LOCAL' as const, realExecution: 'LOCAL_PROCESS_NOT_ISOLATED', runStatus: 'COMPLETED', isolation: 'NONE_NOT_ISOLATED', network: 'NOT_REQUIRED_NOT_BLOCKED',
      outputCapture: 'UTF8_DECODED_TEXT', toctou: 'NOT_PROVEN', provenanceAssurance: 'claim', engagement: 'absent',
      counts: { total: 24, observed: 24, observationFailed: 0 }, trialStatusCounts: [{ status: 'OBSERVED', count: 24 }], executedBy: 'LOCAL_PROCESS',
      scenarios: [
        { scenarioId: 'scenario-a', beforeR0P0: 'LOCAL_MATCH' as const, afterR1P1: 'LOCAL_MATCH' as const, changeSameInBoth: 'LOCAL_MATCH' as const, referenceChanged: true, phantomChanged: true },
        { scenarioId: 'scenario-b', beforeR0P0: 'LOCAL_MATCH' as const, afterR1P1: 'LOCAL_MATCH' as const, changeSameInBoth: 'LOCAL_MATCH' as const, referenceChanged: false, phantomChanged: false },
      ],
    },
  },
  records: { total: 24, byExecutionStatus: { completed: 24 }, byProvenance: { claim: 24 }, observationsTotal: 72, observationsNotOk: 0, producerIds: ['synthetic-local-execution'] },
};

// Product Completion WP-1: the Studio texts follow the verified Evidence origin. A REAL_LOCAL view shows the local run it
// records at claim level and its local comparison, never "Executed 0" or "no process ran", and never a PASS.
describe('WP-1 Evidence origin in Phantom Studio', () => {
  it('REAL_LOCAL: summary names the recorded local run (claim, not a verdict); UNVERIFIED; no fixture or executed-0 text; no PASS artwork', async () => {
    renderApp(mockApi(), { ...toStudio, ...loadedState('UNVERIFIED', REAL_LOCAL_ORIGIN) });
    const evidence = screen.getByRole('region', { name: 'Evidence' });
    const summary = within(evidence).getByRole('group', { name: 'Evidence summary' });
    const item = (term: string) => within(summary).getByText(term).closest('.evidence-summary__item')!;
    expect(within(item('Verdict') as HTMLElement).getByText('UNVERIFIED')).toBeTruthy();
    expect(item('Recorded').textContent).toBe('Recorded24 (local run, claim)');
    expect(item('Local run').textContent).toBe('Local run24 observed (claim, not a verdict)');
    expect(within(summary).queryByText('Executed')).toBeNull();
    expect(summary.textContent).not.toMatch(/PASS|fixture/);
    expect(screen.queryByTestId('verification-pass-art')).toBeNull();
    expect(evidence.textContent).not.toMatch(/no process ran|Executed trials|hand-written fixture/i);
    // WP-5 Phase 2: the Studio summary names the origin; the run counts, the local comparison and the trace note are on
    // the Evidence screen, one link away.
    expect(evidence.textContent).toMatch(/OriginLocal run recorded by the bundle \(not isolated\)/);
    const steps = screen.getByRole('list', { name: 'Workflow steps' });
    for (const label of ['Materialize', 'Execute', 'Observe']) {
      const step = within(steps).getByText(label).closest('li')!;
      expect(step.getAttribute('data-state')).toBe('not_run');
      expect(step.textContent).toMatch(/Not run in Studio: the bundle records a local run \(claim level, not independently verified\)/);
    }
    expect(screen.getByRole('region', { name: 'Reference (Target)' }).textContent).toMatch(/The bundle records the local run as NONE_NOT_ISOLATED/);
    await userEvent.click(within(evidence).getByRole('button', { name: 'Open full Evidence view' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Evidence' })).toBeTruthy();
    expect(document.body.textContent).toMatch(/Local run \(recorded\)24 OBSERVED, 0 observation failed of 24/);
    const local = screen.getByRole('region', { name: 'Local comparison (not a Verifier verdict)' });
    expect(within(local).getAllByText('LOCAL_MATCH').length).toBe(6);
    expect(local.textContent).toMatch(/It is not a\s+Verifier PASS or FAIL/);
    expect(local.querySelector('.badge--positive')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Trials' }));
    expect(document.body.textContent).toMatch(/The bundle holds no system-call trace or log of the local run/);
  });
  it('FIXTURE keeps its texts: (fixture), Executed 0, fixture step and trace notes', async () => {
    renderApp(mockApi(), { ...toStudio, ...loadedState('PASS', FIXTURE_ORIGIN) });
    const evidence = screen.getByRole('region', { name: 'Evidence' });
    expect(evidence.textContent).toMatch(/OriginFixture \(hand-written synthetic RunRecords\)/);
    expect(within(evidence).getByRole('group', { name: 'Evidence summary' }).textContent).toMatch(/Executed0/);
    const steps = screen.getByRole('list', { name: 'Workflow steps' });
    expect(within(steps).getByText('Execute').closest('li')!.textContent).toMatch(/Not run: synthetic fixture values, no process ran/);
    expect(screen.getByRole('region', { name: 'Reference (Target)' }).textContent).toMatch(/Declared by the fixture, not observed\./);
    await userEvent.click(within(evidence).getByRole('button', { name: 'Open full Evidence view' }));
    expect(document.body.textContent).toMatch(/0 — no process ran; the Runner is not integrated/);
  });
  it('a view without a recognised origin infers nothing: origin unknown, no Executed 0, no fixture text', async () => {
    renderApp(mockApi(), { ...toStudio, ...loadedState('UNVERIFIED') });
    const summary = screen.getByRole('group', { name: 'Evidence summary' });
    expect(summary.textContent).toMatch(/Recorded24 \(origin unknown\)/);
    expect(summary.textContent).toMatch(/Originunknown/);
    expect(within(summary).queryByText('Executed')).toBeNull();
    const evidence = screen.getByRole('region', { name: 'Evidence' });
    expect(evidence.textContent).not.toMatch(/no process ran|hand-written fixture|\(fixture\)/);
    expect(evidence.textContent).toMatch(/OriginUnknown Evidence origin/);
    await userEvent.click(within(evidence).getByRole('button', { name: 'Open full Evidence view' }));
    expect(document.body.textContent).toMatch(/Unknown — the Evidence origin is not recognised; nothing is inferred/);
  });

  // WP-5 Phase 2: the Studio summary lists every reason code the Verifier reported, with its axis and verdict.
  it('the summary lists the reported reason codes; none when every axis passed', () => {
    const axes = makeView().axes.map((a) => (a.axis === 'A4' ? { ...a, verdict: 'FAIL' as const, reasonCode: 'target_was_mocked', detail: 'stub', stage: 'S7' } : a));
    const { unmount } = renderApp(mockApi(), { ...toStudio, ...loadedState('FAIL', { axes, ...FIXTURE_ORIGIN }) });
    const reasons = screen.getByRole('list', { name: 'Reason codes reported by the Verifier' });
    expect(within(reasons).getAllByRole('listitem')).toHaveLength(1);
    expect(reasons.textContent).toMatch(/A4.*FAIL.*target_was_mocked.*\(stub\)/);
    unmount();
    renderApp(mockApi(), { ...toStudio, ...loadedState('PASS', FIXTURE_ORIGIN) });
    expect(screen.getByRole('region', { name: 'Evidence' }).textContent).toMatch(/Reason codesnone reported by the Verifier/);
  });
});
