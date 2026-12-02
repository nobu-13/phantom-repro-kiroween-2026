// Prepare > Conditions draft (formerly Target & Conditions, WP-5): validation, explicit save only, import, discard.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { validateDraft } from '../../src/shared/draft.ts';
import { mockApi, renderApp } from './harness.tsx';

async function fillValid() {
  await userEvent.type(screen.getByRole('textbox', { name: /^Title/ }), 'Candy crash');
  await userEvent.type(screen.getByRole('textbox', { name: /^Dependency name/ }), 'candy-counter');
  await userEvent.type(screen.getByRole('textbox', { name: /^Before version/ }), '1.0.0');
  await userEvent.type(screen.getByRole('textbox', { name: /^After version/ }), '1.1.0');
  await userEvent.type(screen.getByRole('textbox', { name: /^What happens in this scenario/ }), 'Wrapper-only candy.');
}

describe('Prepare > Conditions draft', () => {
  it('typing never saves: no implicit persistence', async () => {
    const api = mockApi();
    renderApp(api, { route: 'prepare' });
    await fillValid();
    expect(api.saveDraft).not.toHaveBeenCalled();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByText('DRAFT_UNVERIFIED')).toBeTruthy();
  });

  it('saving an invalid draft shows an error summary and linked field errors, and does not call the main process', async () => {
    const api = mockApi();
    renderApp(api, { route: 'prepare' });
    await userEvent.click(screen.getByRole('button', { name: 'Save draft as JSON…' }));
    const summary = screen.getByRole('alert');
    expect(summary.textContent).toMatch(/problems to fix before saving/);
    expect(document.activeElement).toBe(summary);
    const title = screen.getByRole('textbox', { name: /^Title/ });
    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(title.getAttribute('aria-describedby')!.split(' ').pop()!)?.textContent).toBe('Required.');
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it('saving a valid draft sends exactly the validated draft once', async () => {
    const api = mockApi();
    renderApp(api, { route: 'prepare' });
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Save draft as JSON…' }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(api.saveDraft).mock.calls[0]![0];
    expect(validateDraft(sent).ok).toBe(true);
    expect(sent).toMatchObject({ status: 'DRAFT_UNVERIFIED', title: 'Candy crash', target: { dependencyName: 'candy-counter', beforeVersion: '1.0.0', afterVersion: '1.1.0' } });
    expect(await screen.findByText(/Saved as x.phantom-draft.json/)).toBeTruthy();
  });

  it('a cancelled save leaves the draft unsaved', async () => {
    const api = mockApi({ saveDraft: async () => ({ kind: 'cancelled' }) });
    renderApp(api, { route: 'prepare' });
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Save draft as JSON…' }));
    expect(await screen.findByText(/Saving was cancelled/)).toBeTruthy();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('a main-process refusal is reported, not treated as saved', async () => {
    const api = mockApi({ saveDraft: async () => ({ kind: 'invalid', issues: ['$.title: Required.'] }) });
    renderApp(api, { route: 'prepare' });
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Save draft as JSON…' }));
    expect(await screen.findByText(/refused the draft/)).toBeTruthy();
    expect(screen.queryByText(/Saved as/)).toBeNull();
  });

  it('read scope refuses traversal and credential folders', async () => {
    renderApp(mockApi(), { route: 'prepare' });
    await userEvent.click(screen.getByText(/Advanced conditions/));
    const input = screen.getByRole('textbox', { name: 'Add a relative path' });
    await userEvent.type(input, '../secrets');
    await userEvent.click(screen.getByRole('button', { name: 'Add path' }));
    const list = screen.getByRole('list', { name: 'Read scope entries' });
    expect(within(list).getByText(/Parent directory segments/)).toBeTruthy();
    await userEvent.type(input, '.ssh/id_rsa');
    await userEvent.click(screen.getByRole('button', { name: 'Add path' }));
    expect(within(list).getByText(/Credential and VCS directories/)).toBeTruthy();
  });

  it('the relation list follows the observable type', async () => {
    renderApp(mockApi(), { route: 'prepare' });
    await userEvent.click(screen.getByText(/Advanced conditions/));
    const type = screen.getByRole('combobox', { name: 'Type' });
    await userEvent.selectOptions(type, 'numeric');
    const relation = screen.getByRole('combobox', { name: 'Relation' }) as HTMLSelectElement;
    expect([...relation.options].map((o) => o.value)).toEqual(['EXACT', 'NUMERIC_TOLERANCE']);
  });

  it('scenarios can be added and removed, but never below one', async () => {
    renderApp(mockApi(), { route: 'prepare' });
    const remove = screen.getByRole('button', { name: 'Remove scenario 1' });
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Add scenario' }));
    expect(screen.getByRole('textbox', { name: /^Scenario 2 ID/ })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Remove scenario 2' }));
    expect(screen.queryByRole('textbox', { name: /^Scenario 2 ID/ })).toBeNull();
  });

  it('discard asks for confirmation', async () => {
    renderApp(mockApi(), { route: 'prepare' });
    await userEvent.type(screen.getByRole('textbox', { name: /^Title/ }), 'Something');
    await userEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard draft' }));
    expect((screen.getByRole('textbox', { name: /^Title/ }) as HTMLInputElement).value).toBe('');
  });
});
