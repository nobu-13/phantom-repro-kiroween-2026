// Settings > What this build can do (formerly the Home "Backend readiness" panel, WP-5). The states and reasons are fixed
// facts of the build sent by the main process (src/main/capabilities.ts, unchanged); they are not results.
// Product availability is not implementation permission: AVAILABLE says what this build ships, nothing more.
import { useId } from 'react';
import type { BackendCapability, CapabilityState } from '../../../shared/ipc.ts';
import { Badge, type Tone } from '../ui/Badges.tsx';
import { Icon } from '../ui/Icon.tsx';

// Display names. The generator's name says what it really is (WP-5 Phase B): it only makes the bundled sample's plan.
export const CAPABILITY_NAMES: Readonly<Record<BackendCapability['id'], string>> = {
  synthetic_bundle_reader: 'Synthetic bundle reader',
  verifier: 'Verifier (Task A)',
  runner: 'Runner (Task B)',
  candidate_generator: 'Sample phantom generator (candy-counter only)',
  real_os: 'REAL_OS execution',
  measured_verification: 'Measured verification',
  sharing: 'Sharing',
};
const CAPABILITY_TONE: Readonly<Record<CapabilityState, Tone>> = { AVAILABLE: 'positive', NOT_INTEGRATED: 'caution', NOT_AUTHORIZED: 'neutral', DISABLED: 'neutral' };

export function CapabilityList({ capabilities }: { readonly capabilities: readonly BackendCapability[] }) {
  return (
    <ul className="capability-list" aria-label="Backend readiness">
      {capabilities.map((c) => (
        <li key={c.id} className="capability-list__item">
          <span className="capability-list__name">{CAPABILITY_NAMES[c.id]}</span>
          <Badge tone={CAPABILITY_TONE[c.state]} icon={c.state === 'AVAILABLE' ? 'check' : c.state === 'NOT_INTEGRATED' ? 'dash' : 'lock'}>
            {c.state.replace('_', ' ')}
          </Badge>
          <span className="capability-list__reason">{c.reason}</span>
        </li>
      ))}
    </ul>
  );
}

// WP-5 Phase 2: operations this build cannot perform, as ONE keyboard-operable disclosure instead of a row of locked
// buttons. Nothing here can be started: there is no button to press, and each entry keeps its unchanged reason
// (screens/unavailable.ts). Reuses the locked-actions styles.
export interface UnavailableItem {
  readonly label: string;
  readonly reason: string;
}

export function UnavailableDisclosure({ items, label }: { readonly items: readonly UnavailableItem[]; readonly label: string }) {
  const listId = useId();
  return (
    <div className="locked-actions" role="group" aria-label={label}>
      <details className="locked-actions__why">
        <summary className="locked-actions__summary" aria-controls={listId}>
          <Icon name="lock" size={14} /> {items.length === 1 ? 'Why is 1 operation unavailable?' : `Why are ${items.length} operations unavailable?`}
        </summary>
        <ul className="locked-actions__list" id={listId}>
          {items.map((i) => (
            <li key={i.label}>
              <strong>{i.label}:</strong> {i.reason}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
