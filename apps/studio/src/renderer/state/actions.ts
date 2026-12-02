// User actions. Each one calls exactly one preload function and records exactly what came back. Nothing is
// simulated: without a backend every action reports that the backend is unavailable.
import { useCallback, useMemo, useRef } from 'react';
import { rejectionText } from '../../shared/reasons.ts';
import { isInternalReadFailure } from '../../shared/status.ts';
import type { TargetDraft } from '../../shared/draft.ts';
import type { StudioSettings } from '../../shared/settings.ts';
import { useStore } from './store.tsx';
import { isCaseFlowResult } from '../../shared/case-flow-view.ts';
import { caseFlowCodeText } from './case-flow.ts';

export type OpenBundleOutcome = 'loaded' | 'rejected' | 'cancelled' | 'error' | 'unavailable' | 'busy';

export const BACKEND_UNAVAILABLE = 'Phantom Studio backend is unavailable in this window. Nothing was done.';

export function useActions() {
  const { state, dispatch, api, notify } = useStore();
  const busy = useRef(false);
  const generating = useRef(false);
  const sessionId = state.session.phase === 'loaded' ? state.session.view.sessionId : null;

  // Resolves to what happened, so a caller (Prepare) can decide whether to show the result in Phantom Studio. The kind
  // is only a routing hint: the session in the store, set from the main process's result, stays the only source.
  const openBundle = useCallback(async (): Promise<OpenBundleOutcome> => {
    if (api === null) {
      notify('negative', BACKEND_UNAVAILABLE);
      return 'unavailable';
    }
    if (busy.current || state.session.phase === 'loading') return 'busy';
    busy.current = true;
    dispatch({ type: 'bundleLoading' });
    try {
      const result = await api.openBundle();
      dispatch({ type: 'bundleResult', result, reverify: false });
      if (result.kind === 'loaded') notify('info', `Opened ${result.view.directoryName}. Verifier result: ${result.view.overallVerdict} (SYNTHETIC).`);
      else if (result.kind === 'rejected' && isInternalReadFailure(result.code)) notify('negative', `Bundle could not be read (${result.code}). No verdict is shown.`);
      else if (result.kind === 'rejected') notify('negative', `Bundle refused: ${rejectionText(result.code)}`);
      else if (result.kind === 'cancelled') notify('info', 'Opening a bundle was cancelled. Nothing changed.');
      else notify('negative', `Bundle could not be opened (${result.code}).`);
      return result.kind;
    } catch {
      dispatch({ type: 'bundleResult', result: { kind: 'error', code: 'ipc_failed' }, reverify: false });
      notify('negative', 'The request to the main process failed. Nothing was opened.');
      return 'error';
    } finally {
      busy.current = false;
    }
  }, [api, dispatch, notify, state.session.phase]);

  const reverify = useCallback(async () => {
    if (api === null) return notify('negative', BACKEND_UNAVAILABLE);
    if (sessionId === null || busy.current || state.session.phase === 'loading') return;
    busy.current = true;
    dispatch({ type: 'bundleLoading' });
    try {
      const result = await api.reverifyBundle(sessionId);
      dispatch({ type: 'bundleResult', result, reverify: true });
      if (result.kind === 'loaded') notify('info', `Re-verified from disk. Verifier result: ${result.view.overallVerdict} (SYNTHETIC).`);
      else if (result.kind === 'rejected' && isInternalReadFailure(result.code)) notify('negative', `Re-verification could not read the bundle (${result.code}). No verdict is shown.`);
      else if (result.kind === 'rejected') notify('negative', `Re-verification refused the bundle: ${rejectionText(result.code)}`);
      else if (result.kind === 'error') notify('negative', rejectionText(result.code));
    } catch {
      dispatch({ type: 'bundleResult', result: { kind: 'error', code: 'ipc_failed' }, reverify: true });
      notify('negative', 'The request to the main process failed.');
    } finally {
      busy.current = false;
    }
  }, [api, dispatch, notify, sessionId, state.session.phase]);

  const closeBundle = useCallback(async () => {
    if (sessionId !== null && api !== null) {
      try {
        await api.closeBundle(sessionId);
      } catch {
        // The renderer forgets the bundle either way.
      }
    }
    dispatch({ type: 'bundleClosed' });
    notify('info', 'The bundle was closed. Nothing on disk was changed.');
  }, [api, dispatch, notify, sessionId]);

  const saveDraft = useCallback(
    async (draft: TargetDraft) => {
      if (api === null) return notify('negative', BACKEND_UNAVAILABLE);
      try {
        const result = await api.saveDraft(draft);
        if (result.kind === 'saved') {
          dispatch({ type: 'draftSaved', fileName: result.fileName });
          notify('positive', `Draft saved as ${result.fileName}. It is still DRAFT_UNVERIFIED.`);
        } else if (result.kind === 'cancelled') notify('info', 'Saving was cancelled. The draft was not written.');
        else if (result.kind === 'invalid') notify('negative', `The main process refused the draft: ${result.issues[0] ?? 'invalid'}`);
        else notify('negative', `The draft could not be saved (${result.code}).`);
      } catch {
        notify('negative', 'The request to the main process failed. The draft was not written.');
      }
    },
    [api, dispatch, notify],
  );

  const openDraft = useCallback(async () => {
    if (api === null) return notify('negative', BACKEND_UNAVAILABLE);
    try {
      const result = await api.openDraft();
      if (result.kind === 'opened') {
        dispatch({ type: 'draftImported', draft: result.draft, fileName: result.fileName });
        notify('info', `Imported ${result.fileName} as an unverified draft.`);
      } else if (result.kind === 'cancelled') notify('info', 'Import was cancelled.');
      else if (result.kind === 'invalid') notify('negative', `${result.fileName} is not a valid draft: ${result.issues[0] ?? 'invalid'}`);
      else notify('negative', `The draft could not be read (${result.code}).`);
    } catch {
      notify('negative', 'The request to the main process failed.');
    }
  }, [api, dispatch, notify]);

  const updateSettings = useCallback(
    async (settings: StudioSettings) => {
      // Applied at once for responsiveness; reverted if the main process refuses it.
      const before = state.settings;
      dispatch({ type: 'settings', settings, status: 'ready' });
      if (api === null) return;
      try {
        const result = await api.setSettings(settings);
        if (result.kind === 'ok') dispatch({ type: 'settings', settings: result.settings, status: 'ready' });
        else if (result.kind === 'invalid') {
          dispatch({ type: 'settings', settings: before, status: 'ready' });
          notify('negative', 'The setting was refused.');
        } else notify('caution', 'The setting applies now but could not be saved for next time.');
      } catch {
        notify('caution', 'The setting applies now but could not be saved for next time.');
      }
    },
    [api, dispatch, notify, state.settings],
  );

  const resetSettings = useCallback(async () => {
    if (api === null) return;
    try {
      const result = await api.resetSettings();
      if (result.kind !== 'invalid') dispatch({ type: 'settings', settings: result.settings, status: result.kind === 'ok' ? 'ready' : 'error' });
      notify(result.kind === 'ok' ? 'info' : 'caution', result.kind === 'ok' ? 'Preferences were reset to their defaults.' : 'Defaults apply now but could not be saved.');
    } catch {
      notify('negative', 'The request to the main process failed.');
    }
  }, [api, dispatch, notify]);

  // HD-0023 T4: one call to the bundled case flow. The result is shown only if it matches the display contract; a
  // generated plan is reported as NOT_RUN with no verdict.
  const generateCaseFlow = useCallback(async () => {
    if (api === null) return notify('negative', BACKEND_UNAVAILABLE);
    if (generating.current || state.caseFlow.phase === 'GENERATING') return;
    generating.current = true;
    dispatch({ type: 'caseFlowStart' });
    try {
      const raw: unknown = await api.generateCaseFlow(state.caseFlow.caseId);
      const result = isCaseFlowResult(raw) ? raw : ({ kind: 'error', code: 'case_flow_result_invalid' } as const);
      dispatch({ type: 'caseFlowResult', result });
      if (result.kind === 'generated') notify('info', `P0 and P1 generated for ${result.view.caseId} and bound to the Four-Cell Plan. NOT RUN: no trial ran, no verdict.`);
      else if (result.kind === 'rejected') notify('negative', `The case was refused at ${result.stage}: ${result.errors[0]?.code ?? 'rejected'}. No phantom was generated.`);
      else notify('negative', caseFlowCodeText(result.code));
    } catch {
      dispatch({ type: 'caseFlowResult', result: { kind: 'error', code: 'ipc_failed' } });
      notify('negative', 'The request to the main process failed. No phantom was generated.');
    } finally {
      generating.current = false;
    }
  }, [api, dispatch, notify, state.caseFlow.caseId, state.caseFlow.phase]);

  return useMemo(
    () => ({ openBundle, reverify, closeBundle, saveDraft, openDraft, updateSettings, resetSettings, generateCaseFlow }),
    [openBundle, reverify, closeBundle, saveDraft, openDraft, updateSettings, resetSettings, generateCaseFlow],
  );
}
