// Navigation and the screens of WP-5: Prepare (formerly Home, Target & Conditions, Generate & Compare and the import part
// of Import / Re-run), Evidence (with Share readiness, formerly Share Review), Phantom Studio's relocated operations, Settings.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS } from '../../src/renderer/components/layout/Sidebar.tsx';
import { CLI_EXAMPLES, INDEPENDENCE_NOTE } from '../../src/renderer/screens/PrepareScreen.tsx';
import { makeView } from '../support/view.ts';
import { loadedState, mockApi, renderApp } from './harness.tsx';

const HEADINGS: Record<string, string> = {
  prepare: 'Prepare',
  studio: 'Phantom Studio',
  evidence: 'Evidence',
  settings: 'Settings',
};

describe('navigation', () => {
  it('every sidebar item opens its screen, marks it current and moves focus to its heading', async () => {
    renderApp(mockApi());
    const nav = screen.getByRole('navigation', { name: 'Main' });
    for (const item of NAV_ITEMS) {
      const button = within(nav).getByRole('button', { name: item.label });
      await userEvent.click(button);
      const heading = screen.getByRole('heading', { level: 1, name: HEADINGS[item.route]! });
      expect(button.getAttribute('aria-current')).toBe('page');
      expect(document.activeElement).toBe(heading);
    }
    expect(within(nav).getAllByRole('button')).toHaveLength(4);
    expect(NAV_ITEMS.map((i) => i.label)).toEqual(['Prepare', 'Phantom Studio', 'Evidence', 'Settings']);
  });
  it('starts on Prepare', () => {
    renderApp(mockApi());
    expect(screen.getByRole('heading', { level: 1, name: 'Prepare' })).toBeTruthy();
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Prepare' }).getAttribute('aria-current')).toBe('page');
  });
  it('has a skip link and labelled landmarks', () => {
    renderApp(mockApi());
    expect(screen.getByRole('link', { name: 'Skip to content' })).toBeTruthy();
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Notifications' })).toBeTruthy();
  });
  it('the top bar labels open an explanation dialog that closes with Escape and returns focus', async () => {
    renderApp(mockApi());
    const info = screen.getByRole('button', { name: 'What do these labels mean?' });
    await userEvent.click(info);
    const dialog = screen.getByRole('dialog', { name: /What SYNTHETIC/ });
    expect(within(dialog).getByText(/never decides or changes a verdict/)).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(info);
  });
});

describe('Prepare', () => {
  it('shows three separate tools, each with its input, process, output and limits, without numbered steps', () => {
    renderApp(mockApi());
    expect(screen.getByText(INDEPENDENCE_NOTE)).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Prepare tools' });
    expect(list.tagName).toBe('UL');
    const cards = [...list.children] as HTMLElement[];
    expect(cards.map((c) => within(c).getByRole('heading', { level: 2 }).textContent?.trim())).toEqual(['Conditions draft', 'Sample phantom (candy-counter)', 'Verify a synthetic bundle']);
    for (const card of cards) expect([...card.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Input', 'Process', 'Output', 'Limits']);
    expect(list.textContent).not.toMatch(/\bStep \d|→|Next:/);
    expect(cards[0]!.textContent).toMatch(/Not used by the sample phantom or the Verifier/);
    expect(cards[2]!.textContent).toMatch(/not a real-environment result/);
    // WP-5 Phase 4: every fact is one short sentence or two, and each card's main action precedes its facts.
    for (const card of cards) {
      for (const dd of card.querySelectorAll('dd')) expect((dd.textContent ?? '').length, dd.textContent ?? '').toBeLessThanOrEqual(90);
      const firstButton = card.querySelector('button')!;
      expect(firstButton.compareDocumentPosition(card.querySelector('dt')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
  it('without a backend says so, and every tool that needs it is disabled with the reason', () => {
    renderApp(null);
    expect(screen.getByText('Backend unavailable')).toBeTruthy();
    for (const name of ['Generate phantom', 'Open synthetic bundle']) expect(screen.getByRole('button', { name }).getAttribute('aria-disabled')).toBe('true');
  });
  it('an entry point never discards an unsaved draft; it only changes its purpose', async () => {
    renderApp(mockApi(), { route: 'prepare' });
    await userEvent.type(screen.getByRole('textbox', { name: /^Title/ }), 'Keep me');
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Settings' }));
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Prepare' }));
    await userEvent.click(screen.getByRole('button', { name: 'Start a comparison draft' }));
    expect((screen.getByRole('textbox', { name: /^Title/ }) as HTMLInputElement).value).toBe('Keep me');
    expect((screen.getByRole('radio', { name: /Compare before/ }) as HTMLInputElement).checked).toBe(true);
  });
  it('entry points start the matching draft and show the draft tab', async () => {
    renderApp(mockApi(), { route: 'prepare', prepareTab: 'sample' });
    await userEvent.click(screen.getByRole('button', { name: 'Start a comparison draft' }));
    expect(screen.getByRole('tab', { name: 'Conditions draft' }).getAttribute('aria-selected')).toBe('true');
    expect((screen.getByRole('radio', { name: /Compare before/ }) as HTMLInputElement).checked).toBe(true);
  });
  it('opening a bundle from Prepare shows its result in Phantom Studio; a cancelled dialog stays on Prepare', async () => {
    const cancelled = mockApi();
    const { unmount } = renderApp(cancelled);
    await userEvent.click(screen.getByRole('button', { name: 'Open synthetic bundle' }));
    await waitFor(() => expect(cancelled.openBundle).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('heading', { level: 1, name: 'Prepare' })).toBeTruthy();
    unmount();
    const view = makeView({ overallVerdict: 'FAIL', caseId: 'from-prepare' });
    renderApp(mockApi({ openBundle: async () => ({ kind: 'loaded', view }) }));
    await userEvent.click(screen.getByRole('button', { name: 'Open synthetic bundle' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Phantom Studio' })).toBeTruthy());
    expect(within(screen.getByRole('region', { name: 'Verification' })).getAllByText('FAIL').length).toBeGreaterThan(0);
  });
  it('the sample bundle commands write into a new folder outside the repository, never into ./candy-bundle', () => {
    expect(CLI_EXAMPLES[0]).toMatch(/^DEMO="\$\(mktemp -d /);
    for (const c of CLI_EXAMPLES) {
      expect(c).not.toMatch(/--out \.?\.?\/|candy-bundle/);
      if (c.includes('--out')) expect(c).toMatch(/--out "\$DEMO\/bundles\//);
    }
  });
  it('importing a draft replaces the draft and marks its origin', async () => {
    const draft = { ...(await import('../../src/shared/draft.ts')).emptyDraft(), title: 'Imported one' };
    const api = mockApi({ openDraft: async () => ({ kind: 'opened', fileName: 'in.json', draft }) });
    renderApp(api, { route: 'prepare' });
    await userEvent.click(screen.getByRole('button', { name: 'Import draft…' }));
    expect(await screen.findByText('Last imported: in.json')).toBeTruthy();
    expect((screen.getByRole('textbox', { name: /^Title/ }) as HTMLInputElement).value).toBe('Imported one');
  });
});

describe('Evidence', () => {
  it('empty state says NOT RUN', () => {
    renderApp(mockApi(), { route: 'evidence' });
    expect(screen.getByText(/Status: NOT RUN/)).toBeTruthy();
  });
  it('shows planned versus recorded trials and executed 0', async () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS', FIXTURE_ORIGIN) });
    expect(screen.getByText('24 (from the ReproContract)')).toBeTruthy();
    expect(screen.getByText(/24 RunRecords in the bundle/)).toBeTruthy();
    expect(screen.getByText(/0 — no process ran/)).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Trials' }));
    const matrix = screen.getByRole('region', { name: 'Planned versus recorded trials' });
    expect(within(matrix).getAllByText(/3 \/ 3/).length).toBe(8);
  });
  it('flags missing trials and observations instead of hiding them', async () => {
    const view = makeView({
      trials: makeView().trials.map((t, i) => (i === 0 ? { ...t, recorded: 1 } : t)),
      records: { ...makeView().records, observationsNotOk: 2 },
    });
    renderApp(mockApi(), { route: 'evidence', session: { phase: 'loaded', view } });
    expect(screen.getByText(/1 scenario\/cell pairs have fewer RunRecords than planned/)).toBeTruthy();
    expect(screen.getByText(/2 of 24 observations are not ok/)).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Trials' }));
    expect(screen.getByText(/1 \/ 3/)).toBeTruthy();
    expect(screen.getByRole('img', { name: 'incomplete' })).toBeTruthy();
  });
  it('an unknown axis verdict is shown as UNKNOWN, not hidden', () => {
    const axes = makeView().axes.map((a, i) => (i === 0 ? { ...a, verdict: 'MAYBE' as 'PASS' } : a));
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS', { axes }) });
    expect(within(screen.getByRole('region', { name: 'Axis verdicts reported by the Verifier' })).getByText('UNKNOWN (MAYBE)')).toBeTruthy();
  });
  // WP-5 Phase 2: the Studio Evidence panel is a summary with no tabs; its details (the honest Trace note included) are on
  // this screen (see 'Evidence > Trials holds the Trace note' below).
  it('the Studio Evidence panel has no tabs and opens this screen', async () => {
    renderApp(mockApi(), { route: 'studio', ...loadedState('PASS') });
    const panel = screen.getByRole('region', { name: 'Evidence' });
    expect(within(panel).queryAllByRole('tab')).toHaveLength(0);
    await userEvent.click(within(panel).getByRole('button', { name: 'Open full Evidence view' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Evidence' })).toBeTruthy();
  });
  it('export is not offered as a button; it is listed as unavailable with its reason', () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS') });
    expect(screen.queryByRole('button', { name: 'Export evidence' })).toBeNull();
    const group = screen.getByRole('group', { name: 'Operations unavailable in this build' });
    expect(group.textContent).toMatch(/Export evidence: Not authorized: exporting evidence outside the bundle folder is outside this phase\./);
  });
  it('a refused bundle lists its issues', () => {
    renderApp(mockApi(), { route: 'evidence', session: { phase: 'rejected', code: 'bundle_artifact_invalid:contract', issues: ['contract$.scenarios min_items'], directoryName: 'x' } });
    expect(screen.getByText('This bundle was refused')).toBeTruthy();
    expect(screen.getByText('contract$.scenarios min_items')).toBeTruthy();
  });
});

describe('Evidence > Share readiness (formerly Share Review)', () => {
  it('lists prerequisites as absent / not run and keeps sharing and approval disabled', async () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS') });
    await userEvent.click(screen.getByRole('tab', { name: 'Share readiness' }));
    const list = screen.getByRole('list', { name: 'Sharing prerequisites' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    for (const name of ['Create share package', 'Generate public summary', 'Approve sharing']) expect(screen.getByRole('button', { name }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(/does not hide or discard the private verification result/)).toBeTruthy();
  });
  it('says sharing is not authorized even without a bundle', () => {
    renderApp(mockApi(), { route: 'evidence' });
    expect(screen.getByText('Sharing NOT AUTHORIZED')).toBeTruthy();
    expect(screen.getByText('No bundle is open')).toBeTruthy();
  });
  it('is reached from Evidence (Studio no longer has its own share button); a navigation can open the tab directly', () => {
    const { unmount } = renderApp(mockApi(), { route: 'studio', ...loadedState('PASS') });
    expect(screen.queryByRole('button', { name: 'Review share contents' })).toBeNull();
    unmount();
    renderApp(mockApi(), { route: 'evidence', evidenceTab: 'share', ...loadedState('PASS') });
    expect(screen.getByRole('tab', { name: 'Share readiness' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('list', { name: 'Sharing prerequisites' })).toBeTruthy();
  });
});

describe('the operations of the former Import / Re-run screen', () => {
  it('re-verify is real; trial re-runs, REAL_OS and measured stay disabled with their reasons', async () => {
    const api = mockApi();
    renderApp(api, { route: 'evidence', ...loadedState('PASS') });
    await userEvent.click(screen.getByRole('button', { name: 'Re-verify from disk' }));
    await waitFor(() => expect(api.reverifyBundle).toHaveBeenCalledWith('bundle-00000000000000000000000000000001'));
    // WP-5: listed next to Re-verify on the Evidence screen as one disclosure with their reasons; none is a button.
    const group = screen.getByRole('group', { name: 'Operations unavailable in this build' });
    for (const [name, reason] of [['Re-run R0 / R1 / P0 / P1 trials', /needs the Runner/], ['Re-run on a real OS', /real OS execution is outside this phase/], ['Measured verification', /measured verification is turned off/]] as const) {
      expect(screen.queryByRole('button', { name })).toBeNull();
      const item = within(group).getByText(`${name}:`).closest('li')!;
      expect(item.textContent).toMatch(reason);
    }
  });
  it('the unavailable re-run operations stay listed with their reasons without a bundle', () => {
    renderApp(mockApi(), { route: 'evidence' });
    const group = screen.getByRole('group', { name: 'Operations unavailable in this build' });
    expect(within(group).getByText('Why are 4 operations unavailable?')).toBeTruthy();
    for (const name of ['Re-run R0 / R1 / P0 / P1 trials', 'Re-run on a real OS', 'Measured verification', 'Export evidence']) expect(within(group).getByText(`${name}:`)).toBeTruthy();
  });
  it('the Studio action row keeps only the bundle operations; the Runner operations are listed, not offered', () => {
    renderApp(mockApi(), { route: 'studio' });
    const row = screen.getByRole('group', { name: 'Studio actions' });
    for (const name of ['Re-run R0 / R1 / P0 / P1 trials', 'Re-run on a real OS', 'Measured verification', 'Run the four cells']) expect(within(row).queryByRole('button', { name })).toBeNull();
    expect(within(row).getByRole('group', { name: 'Runner operations unavailable in this build' }).textContent).toMatch(/Run the four cells: Not integrated/);
  });
  it('re-verify needs an open bundle', async () => {
    const api = mockApi();
    renderApp(api, { route: 'studio' });
    await userEvent.click(screen.getByRole('button', { name: 'Re-verify from disk' }));
    expect(api.reverifyBundle).not.toHaveBeenCalled();
  });
  it('the provenance and the checks made on opening a bundle are in Evidence', async () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS') });
    await userEvent.click(screen.getByRole('tab', { name: 'Metadata' }));
    expect(screen.getByText('phantom-repro-synthetic-cli 0.1.0')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Integrity' }));
    expect(screen.getByRole('heading', { name: 'What is checked when a bundle is opened' })).toBeTruthy();
    expect(screen.getByText(/The Verifier regenerates the report; it must equal the stored one\./)).toBeTruthy();
  });
});

describe('Settings > What this build can do (formerly the Home readiness)', () => {
  it('shows honest backend readiness from the main process', async () => {
    renderApp(mockApi(), { route: 'settings' });
    const list = await screen.findByRole('list', { name: 'Backend readiness' });
    expect(within(list).getByText('Runner (Task B)').parentElement?.textContent).toMatch(/NOT INTEGRATED/);
    expect(within(list).getByText('REAL_OS execution').parentElement?.textContent).toMatch(/NOT AUTHORIZED/);
    expect(within(list).getByText('Measured verification').parentElement?.textContent).toMatch(/DISABLED/);
    expect(within(list).getByText('Verifier (Task A)').parentElement?.textContent).toMatch(/AVAILABLE/);
    expect(within(list).getByText('Sample phantom generator (candy-counter only)').parentElement?.textContent).toMatch(/AVAILABLE.*nothing runs/);
  });
  it('without a backend says so', () => {
    renderApp(null, { route: 'settings' });
    expect(screen.getByText(/Unknown: no backend/)).toBeTruthy();
  });
});

describe('Settings', () => {
  it('changing a preference applies it and stores it through the main process', async () => {
    const api = mockApi();
    renderApp(api, { route: 'settings' });
    await userEvent.click(screen.getByRole('radio', { name: 'Reduce motion' }));
    await waitFor(() => expect(api.setSettings).toHaveBeenCalledWith(expect.objectContaining({ motion: 'reduce' })));
    expect(document.documentElement.dataset.motion).toBe('reduce');
    await userEvent.click(screen.getByRole('radio', { name: '130%' }));
    await waitFor(() => expect(document.documentElement.style.getPropertyValue('--text-scale')).toBe('1.3'));
    await userEvent.click(screen.getByRole('switch', { name: 'High contrast' }));
    await waitFor(() => expect(document.documentElement.dataset.contrast).toBe('high'));
  });
  it('a refused setting is reverted', async () => {
    const api = mockApi({ setSettings: async () => ({ kind: 'invalid', issues: ['x'] }) });
    renderApp(api, { route: 'settings' });
    await userEvent.click(screen.getByRole('radio', { name: 'Reduce motion' }));
    expect(await screen.findByText('The setting was refused.')).toBeTruthy();
    expect((screen.getByRole('radio', { name: /^Follow the system/ }) as HTMLInputElement).checked).toBe(true);
  });
  it('reset asks first', async () => {
    const api = mockApi();
    renderApp(api, { route: 'settings' });
    await userEvent.click(screen.getByRole('switch', { name: 'High contrast' }));
    await userEvent.click(screen.getByRole('button', { name: 'Reset preferences' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(api.resetSettings).toHaveBeenCalled());
  });
  it('About credits Kiroween 2026 and shows versions', async () => {
    renderApp(mockApi(), { route: 'settings' });
    expect(screen.getByText('Kiroween 2026', { selector: 'strong' })).toBeTruthy();
    expect(await screen.findByText('phantom-repro-verifier-core 0.5.0')).toBeTruthy();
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

// Product Completion WP-1: the Evidence screen shows the verified Evidence origin of the bundle.
describe('WP-1 Evidence origin on the Evidence screen', () => {
  it('REAL_LOCAL: origin, counts, isolation, provenance, local comparison and known limitations; LOCAL_MATCH is not a verdict; no fixture texts', async () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('UNVERIFIED', { ...REAL_LOCAL_ORIGIN, notices: ['Port notice (test data).', 'Record, not proof (test data).'] }) });
    const strip = screen.getByRole('group', { name: 'Verifier status of this bundle' });
    expect(within(strip).getByText(/24 planned · 24 recorded \(local run, claim\) · local run recorded \(claim\)/)).toBeTruthy();
    expect(strip.textContent).not.toMatch(/0 executed|fixture/);
    const origin = document.querySelector<HTMLElement>('.evidence-origin')!;
    const t = origin.textContent ?? '';
    for (const s of ['REAL_LOCAL', 'Local run recorded by the bundle (not isolated)', 'NONE_NOT_ISOLATED', 'NOT_REQUIRED_NOT_BLOCKED', 'UTF8_DECODED_TEXT', 'NOT_PROVEN', 'LOCAL_PROCESS_NOT_ISOLATED', 'claim, engagement absent (no independent observer)', '24: OBSERVED 24', 'Record, not proof', '(Task A Verifier, unchanged)'])
      expect(t, s).toContain(s);
    expect(within(origin).getByText('UNVERIFIED')).toBeTruthy();
    const local = within(origin).getByRole('region', { name: 'Local comparison (not a Verifier verdict)' });
    expect(within(local).getAllByText('LOCAL_MATCH').length).toBe(6);
    expect(within(local).queryByText('PASS')).toBeNull();
    expect(local.textContent).toMatch(/changed \/ changed/);
    expect(document.body.textContent).toMatch(/24 OBSERVED, 0 observation failed of 24/);
    expect(document.body.textContent).not.toMatch(/0 — no process ran|These are Task A fixture values|hand-written fixture values/);
    await userEvent.click(screen.getByRole('tab', { name: 'Trials' }));
    expect(screen.getByText(/The bundle records a local run at claim level \(not isolated, not independently verified\)\. Studio ran nothing\./)).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'RunRecords' }));
    expect(screen.getByText('RunRecords in the bundle (claim-level records of a local run; not independently verified)')).toBeTruthy();
    expect(screen.getByText('runner_recorded (claim)')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Limitations' }));
    expect(screen.getByRole('heading', { name: 'Known limitations (REAL_LOCAL)' })).toBeTruthy();
    expect(screen.getByText('Port notice (test data).')).toBeTruthy();
  });
  it('FIXTURE: the Evidence origin panel names the fixture and the declared isolation; the strip keeps (fixture) · 0 executed', () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS', FIXTURE_ORIGIN) });
    const strip = screen.getByRole('group', { name: 'Verifier status of this bundle' });
    expect(within(strip).getByText(/24 planned · 24 recorded \(fixture\) · 0 executed/)).toBeTruthy();
    const origin = document.querySelector<HTMLElement>('.evidence-origin')!;
    expect(origin.textContent).toContain('Fixture (hand-written synthetic RunRecords)');
    expect(origin.textContent).toContain('not-isolated-synthetic (declared in the bundle, not observed)');
    expect(within(origin).queryByRole('region', { name: 'Local comparison (not a Verifier verdict)' })).toBeNull();
  });
});

// WP-5: the Evidence screen also carries what only the Studio Evidence panel showed: the honest Trace note and, for a
// local process bundle, the local comparison (labelled as not a Verifier verdict).
describe('Evidence > Trials holds the Trace note and the local comparison', () => {
  it('FIXTURE: no trace exists', async () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS', FIXTURE_ORIGIN) });
    await userEvent.click(screen.getByRole('tab', { name: 'Trials' }));
    expect(screen.getByRole('heading', { name: 'Trace' })).toBeTruthy();
    expect(screen.getByText(/^No trace exists\./)).toBeTruthy();
  });
  it('REAL_LOCAL: the local comparison is shown and is not a verdict', async () => {
    renderApp(mockApi(), { route: 'evidence', evidenceTab: 'trials', ...loadedState('UNVERIFIED', REAL_LOCAL_ORIGIN) });
    const local = screen.getByRole('region', { name: 'Local comparison (not a Verifier verdict)' });
    expect(within(local).getAllByText('LOCAL_MATCH').length).toBe(6);
    expect(within(local).queryByText('PASS')).toBeNull();
  });
});
