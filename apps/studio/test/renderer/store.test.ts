// Reducer transitions: the session only ever holds what the main process returned.
import { describe, expect, it } from 'vitest';
import { ROUTES, initialState, reducer, type AppState } from '../../src/renderer/state/store.tsx';
import { emptyDraft } from '../../src/shared/draft.ts';
import { makeView } from '../support/view.ts';

const withLoaded = (): AppState => reducer(initialState(), { type: 'bundleResult', result: { kind: 'loaded', view: makeView() }, reverify: false });

describe('bundle session transitions', () => {
  it('loading remembers the previous session; cancel restores it', () => {
    const loading = reducer(withLoaded(), { type: 'bundleLoading' });
    expect(loading.session.phase).toBe('loading');
    const cancelled = reducer(loading, { type: 'bundleResult', result: { kind: 'cancelled' }, reverify: false });
    expect(cancelled.session).toEqual(withLoaded().session);
    expect(cancelled.lastBundleEvent).toBe('cancelled');
  });
  it('a refusal replaces the session with REJECTED data and no view', () => {
    const s = reducer(reducer(withLoaded(), { type: 'bundleLoading' }), { type: 'bundleResult', result: { kind: 'rejected', code: 'c', issues: ['i'], directoryName: 'd' }, reverify: true });
    expect(s.session).toEqual({ phase: 'rejected', code: 'c', issues: ['i'], directoryName: 'd' });
  });
  it('an error replaces the session', () => {
    expect(reducer(withLoaded(), { type: 'bundleResult', result: { kind: 'error', code: 'ipc_failed' }, reverify: false }).session).toEqual({ phase: 'error', code: 'ipc_failed' });
  });
  it('double loading does not nest', () => {
    const once = reducer(withLoaded(), { type: 'bundleLoading' });
    expect(reducer(once, { type: 'bundleLoading' })).toBe(once);
  });
  it('the loaded view is stored by reference, unchanged', () => {
    const view = makeView({ overallVerdict: 'UNVERIFIED' });
    const s = reducer(initialState(), { type: 'bundleResult', result: { kind: 'loaded', view }, reverify: false });
    expect(s.session.phase === 'loaded' && s.session.view).toBe(view);
  });
  it('close empties the session', () => {
    expect(reducer(withLoaded(), { type: 'bundleClosed' }).session).toEqual({ phase: 'empty' });
  });
});

describe('draft and navigation', () => {
  it('edits mark the draft dirty; saving clears it; import records the origin', () => {
    const edited = reducer(initialState(), { type: 'draftEdit', draft: { ...emptyDraft(), title: 't' } });
    expect(edited.draft.dirty).toBe(true);
    const saved = reducer(edited, { type: 'draftSaved', fileName: 'f.json' });
    expect(saved.draft).toMatchObject({ dirty: false, savedAs: 'f.json' });
    const imported = reducer(saved, { type: 'draftImported', draft: emptyDraft('change_comparison'), fileName: 'g.json' });
    expect(imported.draft).toMatchObject({ dirty: false, savedAs: null, importedFrom: 'g.json' });
  });
  it('every navigation increments the sequence, even to the same route', () => {
    const a = reducer(initialState(), { type: 'navigate', route: 'prepare' });
    const b = reducer(a, { type: 'navigate', route: 'prepare' });
    expect(b.navSeq).toBe(a.navSeq + 1);
  });
  it('keeps at most four toasts', () => {
    let s = initialState();
    for (let id = 1; id <= 6; id++) s = reducer(s, { type: 'toast', toast: { id, tone: 'info', message: String(id) } });
    expect(s.toasts.map((t) => t.id)).toEqual([3, 4, 5, 6]);
  });
});

// WP-5: four screens, Prepare first; a navigation may open a tab of Prepare or Evidence, and never starts anything.
describe('WP-5 routes and tabs', () => {
  it('has exactly the four screens and starts on Prepare with the draft tab and the Evidence summary', () => {
    expect([...ROUTES]).toEqual(['prepare', 'studio', 'evidence', 'settings']);
    const s = initialState();
    expect(s.route).toBe('prepare');
    expect(s.prepareTab).toBe('draft');
    expect(s.evidenceTab).toBe('summary');
  });
  it('a navigation can choose a tab; without one the last tab is kept; nothing else changes', () => {
    const start = initialState();
    const a = reducer(start, { type: 'navigate', route: 'evidence', evidenceTab: 'share' });
    expect(a.route).toBe('evidence');
    expect(a.evidenceTab).toBe('share');
    expect(a.session).toBe(start.session);
    expect(a.caseFlow).toBe(start.caseFlow);
    const b = reducer(a, { type: 'navigate', route: 'prepare', prepareTab: 'sample' });
    expect(b.prepareTab).toBe('sample');
    const c = reducer(b, { type: 'navigate', route: 'evidence' });
    expect(c.evidenceTab).toBe('share');
    expect(reducer(c, { type: 'prepareTab', tab: 'draft' }).prepareTab).toBe('draft');
  });
});
