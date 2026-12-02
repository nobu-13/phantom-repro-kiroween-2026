// Screen header: title and one-line subtitle on the left; on the right, screen-specific status and the build's
// evidence labels (SYNTHETIC / NOT REAL_OS VERIFIED) with their explanation. The labels are part of every header,
// so they never overlay content.
import { createContext, useContext, type ReactNode } from 'react';
import { EvidenceLabels } from '../components/ui/Badges.tsx';

export const LabelHelpContext = createContext<(() => void) | null>(null);

export function ScreenHeader({ title, subtitle, display = false, children }: { readonly title: string; readonly subtitle?: string | undefined; readonly display?: boolean | undefined; readonly children?: ReactNode | undefined }) {
  const openHelp = useContext(LabelHelpContext);
  return (
    <header className={`screen-header${display ? ' screen-header--display' : ''}`}>
      <div className="screen-header__text">
        <h1 className={display ? 'display-title' : 'screen-title'} id="screen-title" tabIndex={-1}>
          {title}
        </h1>
        {subtitle ? <p className="screen-subtitle">{subtitle}</p> : null}
      </div>
      <div className="screen-header__aside">
        {children ? <div className="screen-header__status">{children}</div> : null}
        <EvidenceLabels {...(openHelp ? { onInfo: openHelp } : {})} />
      </div>
    </header>
  );
}
