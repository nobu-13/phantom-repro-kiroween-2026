// Loading, empty, error and notice states, and the toast region. Each state has the same visual quality as the
// normal state (steering 30-halloween-ui).
import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export function Spinner({ label }: { readonly label: string }) {
  // Indeterminate: no percentage is ever shown, because no real progress value exists.
  return (
    <span className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function EmptyState({ icon = 'bat', title, children, actions, level = 3 }: { readonly icon?: IconName | undefined; readonly title: string; readonly children?: ReactNode | undefined; readonly actions?: ReactNode | undefined; readonly level?: 2 | 3 | undefined }) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <div className="state-block state-block--empty">
      <Icon name={icon} size={36} className="state-block__icon" />
      <H className="state-block__title">{title}</H>
      {children ? <div className="state-block__text">{children}</div> : null}
      {actions ? <div className="state-block__actions">{actions}</div> : null}
    </div>
  );
}

export function ErrorState({ title, children, actions, code, level = 3 }: { readonly title: string; readonly children?: ReactNode | undefined; readonly actions?: ReactNode | undefined; readonly code?: string | undefined; readonly level?: 2 | 3 | undefined }) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <div className="state-block state-block--error" role="alert">
      <Icon name="alert" size={36} className="state-block__icon" />
      <H className="state-block__title">{title}</H>
      {code ? (
        <p className="state-block__code">
          Code: <code>{code}</code>
        </p>
      ) : null}
      {children ? <div className="state-block__text">{children}</div> : null}
      {actions ? <div className="state-block__actions">{actions}</div> : null}
    </div>
  );
}

export function Notice({ tone = 'info', title, children }: { readonly tone?: ('info' | 'caution' | 'negative' | 'positive') | undefined; readonly title?: string | undefined; readonly children: ReactNode }) {
  const icon: IconName = tone === 'negative' ? 'alert' : tone === 'positive' ? 'check' : tone === 'caution' ? 'alert' : 'info';
  return (
    <div className={`notice notice--${tone}`}>
      <Icon name={icon} size={18} />
      <div>
        {title ? <p className="notice__title">{title}</p> : null}
        <div className="notice__text">{children}</div>
      </div>
    </div>
  );
}

export interface ToastItem {
  readonly id: number;
  readonly tone: 'info' | 'positive' | 'negative' | 'caution';
  readonly message: string;
}

export function ToastRegion({ toasts, onDismiss }: { readonly toasts: readonly ToastItem[]; readonly onDismiss: (id: number) => void }) {
  return (
    <div className={`toast-region${toasts.length === 0 ? ' is-empty' : ''}`} role="region" aria-label="Notifications">
      <div aria-live="polite" aria-atomic="false" className="toast-region__list">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast toast--${t.tone}`}
            data-toast-id={t.id}
            onKeyDown={(e) => {
              // Escape dismisses the notification that contains the focus.
              if (e.key === 'Escape') {
                e.stopPropagation();
                onDismiss(t.id);
              }
            }}
          >
            <Icon name={t.tone === 'positive' ? 'check' : t.tone === 'negative' ? 'alert' : 'info'} size={18} />
            <p className="toast__message">{t.message}</p>
            <button type="button" className="icon-button icon-button--small" onClick={() => onDismiss(t.id)} aria-label="Dismiss notification">
              <Icon name="close" size={16} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
