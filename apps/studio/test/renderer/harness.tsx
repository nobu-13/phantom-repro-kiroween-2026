// Renderer test harness: a mock preload API whose every call is recorded. UI TEST DATA only: results returned by
// the mock are hand-written, labelled synthetic, and never treated as bundle evidence.
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import { App } from '../../src/renderer/App.tsx';
import { StoreProvider, initialState, type AppState } from '../../src/renderer/state/store.tsx';
import { CAPABILITIES } from '../../src/main/capabilities.ts';
import type { AppInfo, BundleResult, DraftOpenResult, DraftSaveResult, SettingsResult, StudioApi } from '../../src/shared/ipc.ts';
import { DEFAULT_SETTINGS, type StudioSettings } from '../../src/shared/settings.ts';
import { makeView } from '../support/view.ts';
import { GENERATED } from '../support/case-flow-view.ts';
import type { CaseFlowResult } from '../../src/shared/case-flow-view.ts';

export const APP_INFO: AppInfo = {
  appVersion: '0.1.0',
  electronVersion: '45.2.3',
  chromeVersion: 'test',
  nodeVersion: 'test',
  platform: 'test/test',
  verifierId: 'phantom-repro-verifier-core',
  verifierVersion: '0.5.0',
  evidenceMode: 'SYNTHETIC_ONLY',
  capabilities: CAPABILITIES,
};

export function mockApi(overrides: Partial<{ [K in keyof StudioApi]: StudioApi[K] }> = {}) {
  let settings: StudioSettings = DEFAULT_SETTINGS;
  const api = {
    appInfo: vi.fn(async () => APP_INFO),
    openBundle: vi.fn(async (): Promise<BundleResult> => ({ kind: 'cancelled' })),
    reverifyBundle: vi.fn(async (): Promise<BundleResult> => ({ kind: 'loaded', view: makeView() })),
    closeBundle: vi.fn(async () => ({ closed: true })),
    saveDraft: vi.fn(async (): Promise<DraftSaveResult> => ({ kind: 'saved', fileName: 'x.phantom-draft.json', bytes: 10 })),
    openDraft: vi.fn(async (): Promise<DraftOpenResult> => ({ kind: 'cancelled' })),
    getSettings: vi.fn(async (): Promise<SettingsResult> => ({ kind: 'ok', settings, persisted: false })),
    setSettings: vi.fn(async (s: StudioSettings): Promise<SettingsResult> => {
      settings = s;
      return { kind: 'ok', settings: s, persisted: true };
    }),
    resetSettings: vi.fn(async (): Promise<SettingsResult> => ({ kind: 'ok', settings: DEFAULT_SETTINGS, persisted: true })),
    generateCaseFlow: vi.fn(async (): Promise<CaseFlowResult> => GENERATED),
    ...overrides,
  };
  return api;
}

export function renderApp(api: StudioApi | null, initial: Partial<AppState> = {}) {
  return render(
    <StoreProvider api={api} initial={{ ...initialState(), ...initial }}>
      <App />
    </StoreProvider>,
  );
}

export const loadedState = (verdict: 'PASS' | 'FAIL' | 'UNVERIFIED' = 'PASS', extra: Parameters<typeof makeView>[0] = {}): Partial<AppState> => ({
  session: { phase: 'loaded', view: makeView({ overallVerdict: verdict, ...extra }) },
});
