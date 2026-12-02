// Status badges. Every status is shown as text plus an icon shape; colour is only a third cue.
import type { ReactNode } from 'react';
import { presentationOf, type DisplayStatus } from '../../../shared/status.ts';
import { Icon, type IconName } from './Icon.tsx';

export type Tone = 'positive' | 'negative' | 'caution' | 'neutral' | 'accent' | 'primary';

export function Badge({ tone = 'neutral', icon, children, title }: { readonly tone?: Tone | undefined; readonly icon?: IconName | undefined; readonly children: ReactNode; readonly title?: string }) {
  return (
    <span className={`badge badge--${tone}`} title={title}>
      {icon ? <Icon name={icon} size={14} /> : null}
      <span>{children}</span>
    </span>
  );
}

export function StatusBadge({ status, size = 'md' }: { readonly status: DisplayStatus; readonly size?: 'md' | 'lg' }) {
  const p = presentationOf(status);
  return (
    <span className={`status-badge status-badge--${p.tone} status-badge--${size}`} data-status={status}>
      <Icon name={p.icon} size={size === 'lg' ? 22 : 16} />
      <span className="status-badge__label">{p.label}</span>
    </span>
  );
}

const VERDICT_ICON: Readonly<Record<string, IconName>> = { PASS: 'check', FAIL: 'cross', UNVERIFIED: 'question', NOT_APPLICABLE: 'dash' };
const VERDICT_TONE: Readonly<Record<string, Tone>> = { PASS: 'positive', FAIL: 'negative', UNVERIFIED: 'caution', NOT_APPLICABLE: 'neutral' };

// Axis verdict as reported by the Verifier (PASS / FAIL / UNVERIFIED / NOT_APPLICABLE).
export function VerdictChip({ verdict }: { readonly verdict: string }) {
  const known = Object.hasOwn(VERDICT_ICON, verdict);
  return (
    <Badge tone={known ? VERDICT_TONE[verdict] : 'negative'} icon={known ? VERDICT_ICON[verdict] : 'alert'}>
      {known ? verdict.replace('_', ' ') : `UNKNOWN (${verdict})`}
    </Badge>
  );
}

// The fixed evidence labels. Shown with every synthetic result and in the top bar of the build.
export function EvidenceLabels({ synthetic = 'SYNTHETIC', realOs = 'NOT REAL_OS VERIFIED', onInfo }: { readonly synthetic?: string | undefined; readonly realOs?: string | undefined; readonly onInfo?: () => void }) {
  return (
    <span className="evidence-labels" role="group" aria-label="Evidence labels">
      <span className="label-pill label-pill--synthetic">{synthetic}</span>
      <span className="label-pill label-pill--realos">
        {realOs}
        {onInfo ? (
          <button type="button" className="label-pill__info" onClick={onInfo} aria-label="What do these labels mean?">
            <Icon name="info" size={16} />
          </button>
        ) : null}
      </span>
    </span>
  );
}
