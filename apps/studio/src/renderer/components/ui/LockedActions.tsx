// A compact group of operations this build cannot perform. Each button stays visible, focusable and announces its
// reason (aria-describedby); one disclosure lists every reason for sighted users without crowding the layout.
import { useId } from 'react';
import type { IconName } from './Icon.tsx';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

export interface LockedAction {
  readonly label: string;
  readonly icon: IconName;
  readonly reason: string;
}

export function LockedActions({ actions, label = 'Unavailable in this build' }: { readonly actions: readonly LockedAction[]; readonly label?: string }) {
  const listId = useId();
  return (
    <div className="locked-actions" role="group" aria-label={label}>
      {actions.map((a) => (
        <Button key={a.label} icon={a.icon} disabledReason={a.reason} reasonMode="compact">
          {a.label}
        </Button>
      ))}
      <details className="locked-actions__why">
        <summary className="locked-actions__summary" aria-controls={listId}>
          <Icon name="lock" size={14} /> Why {actions.length === 1 ? 'is this' : `are these ${actions.length}`} unavailable?
        </summary>
        <ul className="locked-actions__list" id={listId}>
          {actions.map((a) => (
            <li key={a.label}>
              <strong>{a.label}:</strong> {a.reason}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
