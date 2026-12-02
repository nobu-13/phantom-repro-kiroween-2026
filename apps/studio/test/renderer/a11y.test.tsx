// Accessibility: axe-core over every screen in its main states, keyboard operation of tabs and dialogs, and the
// error boundary. happy-dom has no layout engine, so colour contrast is checked separately on the tokens
// (test/shared/contrast.test.ts) and region/landmark rules that depend on layout are not claimed here.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { ErrorBoundary } from '../../src/renderer/components/ErrorBoundary.tsx';
import { Tabs } from '../../src/renderer/components/ui/Tabs.tsx';
import { Button } from '../../src/renderer/components/ui/Button.tsx';
import { ROUTES, type AppState } from '../../src/renderer/state/store.tsx';
import { loadedState, mockApi, renderApp } from './harness.tsx';
import { CASE_FLOW_VIEW } from '../support/case-flow-view.ts';

async function violations(): Promise<string[]> {
  const result = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false } },
    resultTypes: ['violations'],
  });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
}

// UI TEST DATA (synthetic, WP-1): a hand-written REAL_LOCAL view (nothing ran) and the FIXTURE origin.
const REAL_LOCAL_VIEW = {
  overallVerdict: 'UNVERIFIED' as const,
  evidenceOrigin: {
    origin: 'REAL_LOCAL' as const,
    local: {
      port: 'REAL_LOCAL' as const, realExecution: 'LOCAL_PROCESS_NOT_ISOLATED', runStatus: 'COMPLETED', isolation: 'NONE_NOT_ISOLATED', network: 'NOT_REQUIRED_NOT_BLOCKED',
      outputCapture: 'UTF8_DECODED_TEXT', toctou: 'NOT_PROVEN', provenanceAssurance: 'claim', engagement: 'absent',
      counts: { total: 24, observed: 24, observationFailed: 0 }, trialStatusCounts: [{ status: 'OBSERVED', count: 24 }], executedBy: 'LOCAL_PROCESS',
      scenarios: [{ scenarioId: 'scenario-a', beforeR0P0: 'LOCAL_MATCH' as const, afterR1P1: 'LOCAL_DIFFER' as const, changeSameInBoth: 'LOCAL_INCOMPLETE' as const, referenceChanged: 'UNKNOWN' as const, phantomChanged: true }],
    },
  },
};

const STATES: Record<string, Partial<AppState>> = {
  empty: {},
  pass: loadedState('PASS'),
  fixtureOrigin: loadedState('PASS', { evidenceOrigin: { origin: 'FIXTURE', local: null } }),
  realLocal: loadedState('UNVERIFIED', REAL_LOCAL_VIEW),
  fail: loadedState('FAIL'),
  rejected: { session: { phase: 'rejected', code: 'bundle_entries_unexpected', issues: [], directoryName: 'x' } },
  // HD-0023 T4: the case flow states (separate from the bundle session).
  generated: { caseFlow: { phase: 'GENERATED', caseId: 'candy-counter', view: CASE_FLOW_VIEW } },
  generating: { caseFlow: { phase: 'GENERATING', caseId: 'candy-counter' } },
  flowRejected: { caseFlow: { phase: 'REJECTED', caseId: 'candy-counter', stage: 'case_intake', errors: [{ code: 'file_sha256_mismatch', at: '/application/files/0/path' }] } },
  flowError: { caseFlow: { phase: 'ERROR', caseId: 'candy-counter', code: 'case_flow_unavailable_in_packaged_app', unavailable: true } },
  // WP-5: the tabs that replaced the Generate & Compare and Share Review screens.
  sampleTab: { prepareTab: 'sample', caseFlow: { phase: 'GENERATED', caseId: 'candy-counter', view: CASE_FLOW_VIEW } },
  shareTab: { ...loadedState('PASS'), evidenceTab: 'share' },
};

describe('axe-core', () => {
  for (const route of ROUTES)
    for (const [name, state] of Object.entries(STATES))
      it(`${route} / ${name} has no detectable violations`, async () => {
        renderApp(mockApi(), { route, ...state });
        expect(await violations()).toEqual([]);
      });
  it('negative control: axe does detect violations in this environment', async () => {
    render(
      <main>
        <img src="x.png" />
        <button type="button" />
        <input type="text" />
      </main>,
    );
    const found = await violations();
    expect(found.some((v) => v.startsWith('image-alt'))).toBe(true);
    expect(found.some((v) => v.startsWith('button-name'))).toBe(true);
    expect(found.some((v) => v.startsWith('label'))).toBe(true);
  });
  it('the Prepare conditions draft with errors has no detectable violations', async () => {
    renderApp(mockApi(), { route: 'prepare' });
    await userEvent.click(screen.getByRole('button', { name: 'Save draft as JSON…' }));
    expect(await violations()).toEqual([]);
  });
});

describe('keyboard', () => {
  it('tabs: arrow keys, Home and End move selection and focus', async () => {
    const Harness = () => {
      const [active, setActive] = useStateShim('a');
      return <Tabs label="T" active={active} onChange={setActive} items={['a', 'b', 'c'].map((id) => ({ id, label: id.toUpperCase(), content: <p>panel {id}</p> }))} />;
    };
    render(<Harness />);
    const a = screen.getByRole('tab', { name: 'A' });
    a.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'B' }));
    expect(screen.getByRole('tab', { name: 'B' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('panel b')).toBeTruthy();
    await userEvent.keyboard('{End}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'C' }));
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'A' }));
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'C' }));
    expect(screen.getByRole('tab', { name: 'A' }).getAttribute('tabindex')).toBe('-1');
  });

  it('dialogs trap Tab focus', async () => {
    renderApp(mockApi(), { route: 'studio', ...loadedState('PASS') });
    await userEvent.click(screen.getByRole('button', { name: 'Close bundle' }));
    const dialog = screen.getByRole('alertdialog');
    const buttons = within(dialog).getAllByRole('button');
    expect(document.activeElement).toBe(buttons[0]);
    buttons[buttons.length - 1]!.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(buttons[0]);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
  });

  it('the main studio actions are reachable by keyboard', async () => {
    const api = mockApi();
    renderApp(api, { route: 'studio' });
    const open = screen.getByRole('button', { name: 'Open synthetic bundle' });
    open.focus();
    await userEvent.keyboard('{Enter}');
    expect(api.openBundle).toHaveBeenCalledTimes(1);
  });

  it('a disabled action stays focusable and does nothing', async () => {
    let clicked = 0;
    render(<Button disabledReason="Because." onClick={() => clicked++}>Act</Button>);
    const b = screen.getByRole('button', { name: 'Act' });
    b.focus();
    expect(document.activeElement).toBe(b);
    await userEvent.keyboard('{Enter}');
    await userEvent.click(b);
    expect(clicked).toBe(0);
    expect(screen.getByText('Because.')).toBeTruthy();
  });
});

describe('error boundary', () => {
  it('contains a rendering error and offers a way back', async () => {
    const Boom = () => {
      throw new Error('secret-ish details');
    };
    let reset = 0;
    const originalError = console.error;
    console.error = () => undefined;
    try {
      render(
        <ErrorBoundary resetKey="x" onReset={() => reset++}>
          <Boom />
        </ErrorBoundary>,
      );
    } finally {
      console.error = originalError;
    }
    expect(screen.getByRole('alert').textContent).toMatch(/could not be shown/);
    expect(screen.queryByText(/secret-ish/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Back to Prepare' }));
    expect(reset).toBe(1);
  });
});

import { useState } from 'react';
function useStateShim(initial: string): [string, (v: string) => void] {
  return useState(initial);
}
