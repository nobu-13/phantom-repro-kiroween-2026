// Components introduced by the visual-quality batch: compact locked actions, expandable digests, toast dismissal
// with the keyboard, evidence references and in-header labels.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Digest } from '../../src/renderer/components/ui/Data.tsx';
import { LockedActions } from '../../src/renderer/components/ui/LockedActions.tsx';
import { ToastRegion } from '../../src/renderer/components/ui/Feedback.tsx';
import { loadedState, mockApi, renderApp } from './harness.tsx';

describe('LockedActions', () => {
  const actions = [
    { label: 'Generate phantom', icon: 'bat' as const, reason: 'Not authorized: generator.' },
    { label: 'Compare before / after', icon: 'flask' as const, reason: 'Not integrated: Runner.' },
  ];
  it('keeps every locked button focusable, described by its reason and marked by a tooltip', () => {
    render(<LockedActions actions={actions} />);
    for (const a of actions) {
      const b = screen.getByRole('button', { name: a.label });
      expect(b.getAttribute('aria-disabled')).toBe('true');
      expect(b.getAttribute('title')).toBe(a.reason);
      expect(document.getElementById(b.getAttribute('aria-describedby')!)?.textContent?.trim()).toBe(a.reason);
      b.focus();
      expect(document.activeElement).toBe(b);
    }
  });
  it('lists every reason in one native disclosure (keyboard toggling is checked in the GUI suite, G-04)', () => {
    render(<LockedActions actions={actions} />);
    const summary = screen.getByText(/Why are these 2 unavailable\?/).closest('summary')!;
    expect(summary).not.toBeNull();
    const details = summary.closest('details')!;
    expect(details.open).toBe(false);
    for (const a of actions) expect(within(details).getByText(a.reason)).toBeTruthy();
  });
});

describe('Digest', () => {
  const value = `sha256:${'ab'.repeat(32)}`;
  it('shows a short form, keeps the full value for assistive technology and expands on request', async () => {
    render(<Digest value={value} />);
    const toggle = screen.getByRole('button', { name: 'Show full digest' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText(value, { selector: '.visually-hidden' })).toBeTruthy();
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Shorten digest' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(value)).toBeTruthy();
  });
  it('shows short values in full without a toggle', () => {
    render(<Digest value="sha256:abc" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('notifications', () => {
  it('Escape dismisses the focused notification', async () => {
    const dismissed: number[] = [];
    render(<ToastRegion toasts={[{ id: 7, tone: 'negative', message: 'Bundle refused' }]} onDismiss={(id) => dismissed.push(id)} />);
    screen.getByRole('button', { name: 'Dismiss notification' }).focus();
    await userEvent.keyboard('{Escape}');
    expect(dismissed).toEqual([7]);
  });
  it('the notification dock follows the screen content instead of covering it', async () => {
    renderApp(mockApi(), { route: 'studio' });
    await userEvent.click(screen.getByRole('button', { name: 'Open synthetic bundle' }));
    await waitFor(() => expect(document.querySelector('[data-toast-id]')).not.toBeNull());
    const main = document.getElementById('main-content')!;
    const dock = screen.getByRole('region', { name: 'Notifications' });
    expect(main.compareDocumentPosition(dock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(main.contains(dock)).toBe(false);
  });
});

describe('screen headers', () => {
  it('every screen header carries the evidence labels and their explanation', () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS') });
    const header = document.querySelector('.screen-header')!;
    expect(within(header as HTMLElement).getByText('SYNTHETIC')).toBeTruthy();
    expect(within(header as HTMLElement).getByRole('button', { name: 'What do these labels mean?' })).toBeTruthy();
  });
});

describe('Evidence', () => {
  it('a status strip leads the screen with the Verifier result and the trial counts', () => {
    // WP-1: the "(fixture) · 0 executed" texts belong to the FIXTURE origin, stated here; a view without an origin is
    // shown as unknown (studio.test.tsx).
    renderApp(mockApi(), { route: 'evidence', ...loadedState('FAIL', { evidenceOrigin: { origin: 'FIXTURE', local: null } }) });
    const strip = screen.getByRole('group', { name: 'Verifier status of this bundle' });
    expect(within(strip).getByText('FAIL')).toBeTruthy();
    expect(within(strip).getByText(/24 planned · 24 recorded \(fixture\) · 0 executed/)).toBeTruthy();
    // WP-5 Phase 2: export (and the re-runs) are one disclosure with their reasons, not locked buttons.
    expect(within(strip).queryByRole('button', { name: 'Export evidence' })).toBeNull();
    expect(within(strip).getByRole('group', { name: 'Operations unavailable in this build' }).textContent).toMatch(/Export evidence: Not authorized/);
  });
  // WP-5 round 4: the label pills appeared twice (page header and strip). The strip keeps the bundle's own labels as
  // one line of text; the pills with their explanation stay in the header.
  it('the status strip states the bundle labels once as text; the label pills are only in the header', () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS') });
    const strip = screen.getByRole('group', { name: 'Verifier status of this bundle' });
    expect(within(strip).getByText('SYNTHETIC · NOT REAL_OS VERIFIED')).toBeTruthy();
    expect(within(strip).queryByRole('group', { name: 'Evidence labels' })).toBeNull();
    expect(document.querySelectorAll('.screen--evidence [role="group"][aria-label="Evidence labels"]')).toHaveLength(1);
    expect(within(document.querySelector('.screen-header') as HTMLElement).getByRole('group', { name: 'Evidence labels' })).toBeTruthy();
  });
  it('evidence references of each axis can be inspected in full', async () => {
    renderApp(mockApi(), { route: 'evidence', ...loadedState('PASS') });
    const a1 = screen.getByText('A1', { selector: '.evidence-refs__axis strong' }).closest('details')!;
    await userEvent.click(within(a1).getByText(/2 references/));
    const table = within(a1).getByRole('region', { name: 'Evidence references for axis A1' });
    expect(within(table).getByText('run-a-P0-1')).toBeTruthy();
    expect(within(table).getByText('run-a-R0-1')).toBeTruthy();
  });
});
