// Panel with the Gothic gold frame of the approved design. The frame is drawn in CSS/SVG around an opaque surface,
// so text never sits on decoration.
import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export interface PanelProps {
  readonly title?: string | undefined;
  readonly icon?: IconName | undefined;
  readonly headingLevel?: (2 | 3) | undefined;
  readonly actions?: ReactNode | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly framed?: boolean | undefined;
  readonly id?: string | undefined;
  readonly labelledBy?: string | undefined;
  // Fixed-height panel whose body scrolls. The body is then keyboard-focusable so it can be scrolled without a mouse.
  readonly scroll?: boolean | undefined;
}

function Corner({ position }: { readonly position: 'tl' | 'tr' | 'bl' | 'br' }) {
  return (
    <svg className={`panel-corner panel-corner--${position}`} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <path d="M2 38V14C2 7 7 2 14 2h24" />
      <path d="M8 38V17c0-5 4-9 9-9h21" />
      <circle cx="6" cy="6" r="2.2" />
      <path d="M14 2c-2 3-2 6 0 8M2 14c3-2 6-2 8 0" />
    </svg>
  );
}

export function Panel({ title, icon, headingLevel = 2, actions, children, className, framed = true, id, labelledBy, scroll = false }: PanelProps) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section className={`panel${framed ? ' panel--framed' : ''}${scroll ? ' panel--scroll' : ''}${className ? ` ${className}` : ''}`} id={id} aria-labelledby={labelledBy ?? (title ? headingId : undefined)}>
      {framed ? (
        <>
          <Corner position="tl" />
          <Corner position="tr" />
          <Corner position="bl" />
          <Corner position="br" />
        </>
      ) : null}
      {title ? (
        <header className="panel__header">
          <Heading className="panel__title" id={headingId}>
            {icon ? <Icon name={icon} size={26} className="panel__icon" /> : null}
            <span>{title}</span>
          </Heading>
          {actions ? <div className="panel__actions">{actions}</div> : null}
        </header>
      ) : null}
      {title ? <div className="panel__rule" aria-hidden="true" /> : null}
      {scroll ? (
        <div className="panel__body panel__body--scroll" tabIndex={0} aria-label={title ? `${title} (scrollable)` : undefined} role={title ? 'group' : undefined}>
          {children}
        </div>
      ) : (
        <div className="panel__body">{children}</div>
      )}
    </section>
  );
}

export function Card({ children, className, as = 'div' }: { readonly children: ReactNode; readonly className?: string | undefined; readonly as?: 'div' | 'li' | 'article' }) {
  const Tag = as;
  return <Tag className={`card${className ? ` ${className}` : ''}`}>{children}</Tag>;
}
