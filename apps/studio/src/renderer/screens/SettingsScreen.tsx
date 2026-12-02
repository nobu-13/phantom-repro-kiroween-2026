// Settings: accessibility, motion and display preferences (stored locally by the main process), reset, what this build
// can do (the backend readiness, formerly on Home; WP-5) and About.
import { useState } from 'react';
import { DEFAULT_SETTINGS, DENSITIES, MOTION_PREFERENCES, TEXT_SCALES, type Density, type MotionPreference, type StudioSettings, type TextScale } from '../../shared/settings.ts';
import { Badge } from '../components/ui/Badges.tsx';
import { Button } from '../components/ui/Button.tsx';
import { MetaList } from '../components/ui/Data.tsx';
import { Notice } from '../components/ui/Feedback.tsx';
import { RadioGroup, Toggle } from '../components/ui/Form.tsx';
import { ConfirmDialog } from '../components/ui/Modal.tsx';
import { Panel } from '../components/ui/Panel.tsx';
import { CapabilityList } from '../components/settings/CapabilityList.tsx';
import { useActions } from '../state/actions.ts';
import { useSystemReducedMotion } from '../state/motion.ts';
import { useStore } from '../state/store.tsx';
import { ScreenHeader } from './ScreenHeader.tsx';

const MOTION_LABEL: Readonly<Record<MotionPreference, string>> = { system: 'Follow the system', reduce: 'Reduce motion', allow: 'Allow motion' };

export function SettingsScreen() {
  const { state, api } = useStore();
  const actions = useActions();
  const [confirmReset, setConfirmReset] = useState(false);
  const systemReduced = useSystemReducedMotion();
  const s = state.settings;
  const set = (patch: Partial<StudioSettings>) => void actions.updateSettings({ ...s, ...patch });

  return (
    <div className="screen screen--settings">
      <ScreenHeader title="Settings" subtitle="Preferences are stored only on this computer. They contain no secrets and no paths." />
      {api === null ? <Notice tone="caution">Backend unavailable: changes apply to this window only and are not saved.</Notice> : null}
      {state.settingsStatus === 'error' ? <Notice tone="caution">The saved preferences could not be read, so the defaults are in use.</Notice> : null}
      <div className="settings-grid">
        <Panel title="Motion" icon="bat" headingLevel={2}>
          <RadioGroup<MotionPreference>
            label="Animation"
            name="motion"
            value={s.motion}
            onChange={(motion) => set({ motion })}
            options={MOTION_PREFERENCES.map((m) => ({
              value: m,
              label: MOTION_LABEL[m],
              ...(m === 'system' ? { description: `System setting now: ${systemReduced ? 'reduce motion' : 'motion allowed'}` } : {}),
            }))}
          />
          <Toggle label="Ambient phantom float" help="A slow, small float of the phantom. Off whenever motion is reduced." checked={s.ambientAnimation} onChange={(ambientAnimation) => set({ ambientAnimation })} />
        </Panel>
        <Panel title="Display" icon="settings" headingLevel={2}>
          <RadioGroup<`${TextScale}`>
            label="Text size"
            name="text-scale"
            value={`${s.textScale}`}
            onChange={(v) => set({ textScale: Number(v) as TextScale })}
            options={TEXT_SCALES.map((t) => ({ value: `${t}` as `${TextScale}`, label: `${t}%` }))}
          />
          <RadioGroup<Density> label="Density" name="density" value={s.density} onChange={(density) => set({ density })} options={DENSITIES.map((d) => ({ value: d, label: d === 'comfortable' ? 'Comfortable' : 'Compact' }))} />
          <Toggle label="High contrast" help="Stronger borders and full-strength secondary text." checked={s.highContrast} onChange={(highContrast) => set({ highContrast })} />
          <Toggle label="Halloween scenery" help="Moon, castle, bats and fog behind the panels. Text never sits on scenery." checked={s.decorations} onChange={(decorations) => set({ decorations })} />
        </Panel>
        <Panel title="Reset" icon="refresh" headingLevel={2}>
          <p>Return every preference to its default. Bundles and drafts are not affected.</p>
          <Button variant="danger" icon="refresh" onClick={() => setConfirmReset(true)} disabledReason={JSON.stringify(s) === JSON.stringify(DEFAULT_SETTINGS) ? 'Already at the defaults.' : api === null ? 'Backend unavailable.' : undefined}>
            Reset preferences
          </Button>
        </Panel>
        <Panel title="What this build can do" icon="shield" headingLevel={2} className="settings-readiness">
          <p className="muted">Fixed facts of this build, reported by the main process. They are not results, and they do not change while Studio runs.</p>
          {state.appInfo ? (
            <CapabilityList capabilities={state.appInfo.capabilities} />
          ) : (
            <p className="muted">{api === null ? 'Unknown: no backend in this window.' : 'Asking the main process…'}</p>
          )}
        </Panel>
        <Panel title="About" icon="info" headingLevel={2} className="settings-about">
          <p className="about__title">Phantom Studio — PHANTOM REPRO</p>
          <p>
            Made for <strong>Kiroween 2026</strong>. Build a runnable phantom twin that keeps the declared behaviour, without touching the original environment.
          </p>
          <div className="about__badges">
            <Badge tone="accent">SYNTHETIC ONLY</Badge>
            <Badge tone="neutral">NOT REAL_OS VERIFIED</Badge>
            <Badge tone="caution">Runner NOT INTEGRATED</Badge>
          </div>
          {state.appInfo ? (
            <MetaList
              items={[
                { label: 'Version', value: state.appInfo.appVersion, mono: true },
                { label: 'Verifier', value: `${state.appInfo.verifierId} ${state.appInfo.verifierVersion}`, mono: true },
                { label: 'Electron / Chromium', value: `${state.appInfo.electronVersion} / ${state.appInfo.chromeVersion}`, mono: true },
                { label: 'Node.js', value: state.appInfo.nodeVersion, mono: true },
                { label: 'Platform', value: state.appInfo.platform, mono: true },
              ]}
            />
          ) : (
            <p className="muted">Version information unavailable.</p>
          )}
          <p className="muted">
            Characters: the approved Phantom and Verification artwork (AI-generated with ChatGPT, approved by the maintainer; see docs/design/references/PROVENANCE.md). Fonts:
            Cinzel Decorative, Cormorant Garamond, Inter, JetBrains Mono (SIL Open Font License 1.1). Licence: Apache-2.0.
          </p>
        </Panel>
      </div>
      {confirmReset ? (
        <ConfirmDialog
          title="Reset preferences?"
          message={<p>All preferences return to their defaults.</p>}
          confirmLabel="Reset"
          danger
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            setConfirmReset(false);
            void actions.resetSettings();
          }}
        />
      ) : null}
    </div>
  );
}
