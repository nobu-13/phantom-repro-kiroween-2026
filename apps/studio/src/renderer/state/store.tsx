// Renderer application state. It holds what the main process returned and what the user typed. It never holds a
// verdict of its own: the bundle session stores the main process's BundleView unchanged.
import { createContext, useCallback, useContext, useMemo, useReducer, useRef, type Dispatch, type ReactNode } from 'react';
import type { AppInfo, BundleResult, StudioApi } from '../../shared/ipc.ts';
import { emptyDraft, type EntryKind, type TargetDraft } from '../../shared/draft.ts';
import { DEFAULT_SETTINGS, type StudioSettings } from '../../shared/settings.ts';
import type { SessionState } from '../../shared/status.ts';
import type { ToastItem } from '../components/ui/Feedback.tsx';
import type { CaseFlowResult } from '../../shared/case-flow-view.ts';
import { INITIAL_CASE_FLOW, type CaseFlowState } from './case-flow.ts';

// WP-5: four screens. Prepare holds the conditions draft and the sample phantom; Evidence holds the share readiness.
export const ROUTES = ['prepare', 'studio', 'evidence', 'settings'] as const;
export type RouteId = (typeof ROUTES)[number];

// Tabs a navigation may open directly. They only choose what is shown; they never start an operation.
export const PREPARE_TABS = ['draft', 'sample'] as const;
export type PrepareTab = (typeof PREPARE_TABS)[number];
export const EVIDENCE_TABS = ['summary', 'trials', 'records', 'integrity', 'metadata', 'limits', 'share'] as const;
export type EvidenceTab = (typeof EVIDENCE_TABS)[number];

export type LastBundleEvent = 'none' | 'cancelled' | 'loaded' | 'rejected' | 'reverified' | 'closed' | 'error';

export interface DraftState {
  readonly value: TargetDraft;
  readonly dirty: boolean;
  readonly savedAs: string | null;
  readonly importedFrom: string | null;
}

export interface AppState {
  readonly route: RouteId;
  readonly navSeq: number;
  readonly prepareTab: PrepareTab;
  readonly evidenceTab: EvidenceTab;
  readonly session: SessionState;
  readonly lastBundleEvent: LastBundleEvent;
  // HD-0023 T4: the bundled case flow, separate from the bundle session (no verdict ever comes from it).
  readonly caseFlow: CaseFlowState;
  readonly draft: DraftState;
  readonly settings: StudioSettings;
  readonly settingsStatus: 'loading' | 'ready' | 'defaults' | 'error';
  readonly appInfo: AppInfo | null;
  readonly backend: 'unknown' | 'available' | 'unavailable';
  readonly toasts: readonly ToastItem[];
}

export type Action =
  | { type: 'navigate'; route: RouteId; prepareTab?: PrepareTab; evidenceTab?: EvidenceTab }
  | { type: 'prepareTab'; tab: PrepareTab }
  | { type: 'evidenceTab'; tab: EvidenceTab }
  | { type: 'backend'; backend: 'available' | 'unavailable' }
  | { type: 'appInfo'; info: AppInfo | null }
  | { type: 'bundleLoading' }
  | { type: 'bundleResult'; result: BundleResult; reverify: boolean }
  | { type: 'bundleClosed' }
  | { type: 'caseFlowStart' }
  | { type: 'caseFlowResult'; result: CaseFlowResult }
  | { type: 'draftEdit'; draft: TargetDraft }
  | { type: 'draftReset'; entry: EntryKind }
  | { type: 'draftSaved'; fileName: string }
  | { type: 'draftImported'; draft: TargetDraft; fileName: string }
  | { type: 'settings'; settings: StudioSettings; status: AppState['settingsStatus'] }
  | { type: 'toast'; toast: ToastItem }
  | { type: 'dismissToast'; id: number };

export function initialState(): AppState {
  return {
    route: 'prepare',
    navSeq: 0,
    prepareTab: 'draft',
    evidenceTab: 'summary',
    session: { phase: 'empty' },
    lastBundleEvent: 'none',
    caseFlow: INITIAL_CASE_FLOW,
    draft: { value: emptyDraft(), dirty: false, savedAs: null, importedFrom: null },
    settings: DEFAULT_SETTINGS,
    settingsStatus: 'loading',
    appInfo: null,
    backend: 'unknown',
    toasts: [],
  };
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'navigate':
      return {
        ...state,
        route: action.route,
        navSeq: state.navSeq + 1,
        prepareTab: action.prepareTab ?? state.prepareTab,
        evidenceTab: action.evidenceTab ?? state.evidenceTab,
      };
    case 'prepareTab':
      return { ...state, prepareTab: action.tab };
    case 'evidenceTab':
      return { ...state, evidenceTab: action.tab };
    case 'backend':
      return { ...state, backend: action.backend };
    case 'appInfo':
      return { ...state, appInfo: action.info };
    case 'bundleLoading':
      return state.session.phase === 'loading' ? state : { ...state, session: { phase: 'loading', previous: state.session } };
    case 'bundleResult': {
      const previous = state.session.phase === 'loading' ? state.session.previous : state.session;
      const r = action.result;
      switch (r.kind) {
        case 'loaded':
          return { ...state, session: { phase: 'loaded', view: r.view }, lastBundleEvent: action.reverify ? 'reverified' : 'loaded' };
        case 'cancelled':
          // Cancelling the dialog keeps whatever was open before.
          return { ...state, session: previous, lastBundleEvent: 'cancelled' };
        case 'rejected':
          return { ...state, session: { phase: 'rejected', code: r.code, issues: r.issues, directoryName: r.directoryName }, lastBundleEvent: 'rejected' };
        case 'error':
          return { ...state, session: { phase: 'error', code: r.code }, lastBundleEvent: 'error' };
      }
      return state;
    }
    case 'bundleClosed':
      return { ...state, session: { phase: 'empty' }, lastBundleEvent: 'closed' };
    case 'caseFlowStart':
      return state.caseFlow.phase === 'GENERATING' ? state : { ...state, caseFlow: { phase: 'GENERATING', caseId: state.caseFlow.caseId } };
    case 'caseFlowResult': {
      const caseId = state.caseFlow.caseId;
      const r = action.result;
      switch (r.kind) {
        case 'generated':
          return { ...state, caseFlow: { phase: 'GENERATED', caseId, view: r.view } };
        case 'rejected':
          return { ...state, caseFlow: { phase: 'REJECTED', caseId, stage: r.stage, errors: r.errors } };
        case 'unavailable':
          return { ...state, caseFlow: { phase: 'ERROR', caseId, code: r.code, unavailable: true } };
        case 'error':
          return { ...state, caseFlow: { phase: 'ERROR', caseId, code: r.code, unavailable: false } };
      }
      return state;
    }
    case 'draftEdit':
      return { ...state, draft: { ...state.draft, value: action.draft, dirty: true } };
    case 'draftReset':
      return { ...state, draft: { value: emptyDraft(action.entry), dirty: false, savedAs: null, importedFrom: null } };
    case 'draftSaved':
      return { ...state, draft: { ...state.draft, dirty: false, savedAs: action.fileName } };
    case 'draftImported':
      return { ...state, draft: { value: action.draft, dirty: false, savedAs: null, importedFrom: action.fileName } };
    case 'settings':
      return { ...state, settings: action.settings, settingsStatus: action.status };
    case 'toast':
      return { ...state, toasts: [...state.toasts.slice(-3), action.toast] };
    case 'dismissToast':
      return { ...state, toasts: state.toasts.filter((t) => t.id !== action.id) };
  }
}

interface StoreValue {
  readonly state: AppState;
  readonly dispatch: Dispatch<Action>;
  readonly api: StudioApi | null;
  readonly notify: (tone: ToastItem['tone'], message: string) => void;
}

const StoreContext = createContext<StoreValue | null>(null);

export function StoreProvider({ api, children, initial }: { readonly api: StudioApi | null; readonly children: ReactNode; readonly initial?: AppState }) {
  const [state, dispatch] = useReducer(reducer, initial ?? initialState());
  const counter = useRef(0);
  const notify = useCallback((tone: ToastItem['tone'], message: string) => {
    counter.current += 1;
    dispatch({ type: 'toast', toast: { id: counter.current, tone, message } });
  }, []);
  const value = useMemo(() => ({ state, dispatch, api, notify }), [state, api, notify]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const value = useContext(StoreContext);
  if (value === null) throw new Error('StoreProvider missing');
  return value;
}
