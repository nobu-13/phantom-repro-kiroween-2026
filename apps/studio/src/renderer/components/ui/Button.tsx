import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useId } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  readonly variant?: ButtonVariant | undefined;
  readonly icon?: IconName | undefined;
  readonly children: ReactNode;
  readonly busy?: boolean | undefined;
  // Why the action is unavailable. A disabled action always says why.
  readonly disabledReason?: string | undefined;
  // 'inline' shows the reason under the button. 'compact' keeps it out of the layout: it stays the button's
  // accessible description (screen readers, keyboard), is the hover tooltip, and a lock marks the button; the
  // visible list of reasons is then shown by a nearby LockedActions disclosure.
  readonly reasonMode?: 'inline' | 'compact' | undefined;
}

// A disabled button stays focusable (aria-disabled) so keyboard and screen-reader users can reach the reason.
export function Button({ variant = 'secondary', icon, children, busy = false, disabledReason, reasonMode = 'inline', disabled, onClick, className, type, ...rest }: ButtonProps) {
  const reasonId = useId();
  const unavailable = disabled === true || disabledReason !== undefined || busy;
  return (
    <span className={`button-wrap${disabledReason && reasonMode === 'compact' ? ' button-wrap--compact' : ''}`}>
      <button
        {...rest}
        type={type ?? 'button'}
        className={`button button--${variant}${unavailable ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}
        aria-disabled={unavailable || undefined}
        aria-busy={busy || undefined}
        aria-describedby={disabledReason ? reasonId : rest['aria-describedby']}
        title={disabledReason && reasonMode === 'compact' ? disabledReason : rest.title}
        onClick={(event) => {
          if (unavailable) {
            event.preventDefault();
            return;
          }
          onClick?.(event);
        }}
      >
        {busy ? <span className="spinner spinner--inline" aria-hidden="true" /> : icon ? <Icon name={icon} size={18} /> : null}
        <span>{children}</span>
        {disabledReason && reasonMode === 'compact' ? <Icon name="lock" size={14} className="button__lock" /> : null}
      </button>
      {disabledReason ? (
        <span id={reasonId} className={reasonMode === 'compact' ? 'visually-hidden' : 'button-reason'}>
          {reasonMode === 'compact' ? null : <Icon name="lock" size={14} />} {disabledReason}
        </span>
      ) : null}
    </span>
  );
}
