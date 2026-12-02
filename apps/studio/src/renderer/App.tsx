// Phantom Studio renderer shell: scenery, navigation, the current screen, notifications and the label help dialog.
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { DEFAULT_SETTINGS } from '../shared/settings.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Backdrop } from './components/decor/Backdrop.tsx';
import { Sidebar } from './components/layout/Sidebar.tsx';
import { ToastRegion } from './components/ui/Feedback.tsx';
import { Modal } from './components/ui/Modal.tsx';
import { EvidenceScreen } from './screens/EvidenceScreen.tsx';
import { PrepareScreen } from './screens/PrepareScreen.tsx';
import { SettingsScreen } from './screens/SettingsScreen.tsx';
import { StudioScreen } from './screens/StudioScreen.tsx';
import { LabelHelpContext } from './screens/ScreenHeader.tsx';
import { useMotion } from './state/motion.ts';
import { useStore, type RouteId } from './state/store.tsx';

const SCREENS: Readonly<Record<RouteId, () => JSX.Element>> = {
  prepare: PrepareScreen,
  studio: StudioScreen,
  evidence: EvidenceScreen,
  settings: SettingsScreen,
};

export const LABEL_HELP: readonly string[] = [
  'SYNTHETIC: Studio reads only synthetic Evidence Bundles. Their RunRecords are hand-written fixture values. No application, Runner, process or VM ran.',
  'NOT REAL_OS VERIFIED: no real operating system execution was performed or observed for anything shown here.',
  'A synthetic PASS shows that the Verifier accepts the fixture. It does not show that any real application behaves this way.',
  'Verdicts come only from the Verifier, which the main process runs when a bundle is opened. The window never decides or changes a verdict.',
];

function useDocumentPreferences() {
  const { state } = useStore();
  const { motion } = useMotion(state.settings);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.motion = motion ? (state.settings.motion === 'allow' ? 'allow' : 'system') : 'reduce';
    root.dataset.contrast = state.settings.highContrast ? 'high' : 'normal';
    root.dataset.density = state.settings.density;
    root.style.setProperty('--text-scale', String(state.settings.textScale / 100));
  }, [motion, state.settings]);
}

function useBootstrap() {
  const { api, dispatch } = useStore();
  useEffect(() => {
    if (api === null) {
      dispatch({ type: 'backend', backend: 'unavailable' });
      dispatch({ type: 'settings', settings: DEFAULT_SETTINGS, status: 'defaults' });
      return;
    }
    dispatch({ type: 'backend', backend: 'available' });
    let alive = true;
    api
      .appInfo()
      .then((info) => alive && dispatch({ type: 'appInfo', info }))
      .catch(() => alive && dispatch({ type: 'appInfo', info: null }));
    api
      .getSettings()
      .then((r) => {
        if (!alive) return;
        if (r.kind === 'ok') dispatch({ type: 'settings', settings: r.settings, status: r.persisted ? 'ready' : 'defaults' });
        else if (r.kind === 'error') dispatch({ type: 'settings', settings: r.settings, status: 'error' });
      })
      .catch(() => alive && dispatch({ type: 'settings', settings: DEFAULT_SETTINGS, status: 'error' }));
    return () => {
      alive = false;
    };
  }, [api, dispatch]);
}

export function App() {
  const { state, dispatch } = useStore();
  const [labelHelp, setLabelHelp] = useState(false);
  const openLabelHelp = useCallback(() => setLabelHelp(true), []);
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);
  useBootstrap();
  useDocumentPreferences();

  // Informational toasts leave after 8 s; problems stay until dismissed.
  useEffect(() => {
    const timers = state.toasts
      .filter((t) => t.tone === 'info' || t.tone === 'positive')
      .map((t) => window.setTimeout(() => dispatch({ type: 'dismissToast', id: t.id }), 8000));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [state.toasts, dispatch]);

  // Move focus to the screen heading after every navigation (not on first load).
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    document.getElementById('screen-title')?.focus();
  }, [state.navSeq]);

  const Screen = SCREENS[state.route];
  return (
    <div className="app">
      <a className="skip-link" href="#main-content" onClick={(e) => {
        e.preventDefault();
        mainRef.current?.focus();
      }}>
        Skip to content
      </a>
      <Backdrop enabled={state.settings.decorations} />
      <Sidebar route={state.route} onNavigate={(route) => dispatch({ type: 'navigate', route })} />
      <div className="app__content">
        <LabelHelpContext.Provider value={openLabelHelp}>
          <main id="main-content" className="app__main" ref={mainRef} tabIndex={-1} aria-labelledby="screen-title">
            <ErrorBoundary resetKey={`${state.route}:${state.navSeq}`} onReset={() => dispatch({ type: 'navigate', route: 'prepare' })}>
              <Screen />
            </ErrorBoundary>
          </main>
        </LabelHelpContext.Provider>
        {/* In-flow notification dock below the screen: it takes its own space and never covers controls. */}
        <ToastRegion toasts={state.toasts} onDismiss={(id) => dispatch({ type: 'dismissToast', id })} />
      </div>
      {labelHelp ? (
        <Modal title="What SYNTHETIC and NOT REAL_OS VERIFIED mean" onClose={() => setLabelHelp(false)}>
          <ul className="plain-list">
            {LABEL_HELP.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </Modal>
      ) : null}
    </div>
  );
}
