// Hand-authored line icons (24×24, stroke = currentColor). Decorative by default (aria-hidden); pass `label`
// when an icon carries meaning on its own. Icons never replace text labels for statuses.
import type { ReactElement } from 'react';

export type IconName =
  | 'home'
  | 'target'
  | 'bat'
  | 'evidence'
  | 'share'
  | 'import'
  | 'settings'
  | 'shield'
  | 'check'
  | 'cross'
  | 'question'
  | 'block'
  | 'dash'
  | 'info'
  | 'file'
  | 'folder'
  | 'refresh'
  | 'close'
  | 'save'
  | 'plus'
  | 'trash'
  | 'lock'
  | 'scroll'
  | 'flask'
  | 'alert'
  | 'chevron-right';

const PATHS: Readonly<Record<IconName, ReactElement>> = {
  home: <path d="M3 11.5 12 4l9 7.5M5.5 9.5V20h5v-5.5h3V20h5V9.5" />,
  target: (
    <>
      <path d="M7 3h7l5 5v13H7z" />
      <path d="M14 3v5h5M10 12h6M10 15.5h6M10 19h3" />
    </>
  ),
  bat: <path d="M12 8.5c-1 0-1.6-1-1.8-2.2-.6 1-1.1 2.2-1.1 3.3-2.1-1.7-4.6-2.2-7.1-1.6 1.5 1 2.4 2.7 2.4 4.6 1.1-.7 2.6-.8 3.6-.1-.2 1.3.4 2.6 1.4 3.4.6-1 1.6-1.6 2.6-1.6s2 .6 2.6 1.6c1-.8 1.6-2.1 1.4-3.4 1-.7 2.5-.6 3.6.1 0-1.9.9-3.6 2.4-4.6-2.5-.6-5-.1-7.1 1.6 0-1.1-.5-2.3-1.1-3.3-.2 1.2-.8 2.2-1.8 2.2z" />,
  evidence: (
    <>
      <ellipse cx="12" cy="6" rx="7.5" ry="2.8" />
      <path d="M4.5 6v12c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8V6M4.5 12c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8" />
    </>
  ),
  share: (
    <>
      <path d="M12 3.5 19 6v6c0 4.2-3 7.4-7 8.5-4-1.1-7-4.3-7-8.5V6z" />
      <path d="M9 11.5l2.2 2.2L15.5 9.5" />
    </>
  ),
  import: (
    <>
      <path d="M12 3v11M7.5 9.5 12 14l4.5-4.5" />
      <path d="M4 15v4.5h16V15" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3 5.5 5.5" />
    </>
  ),
  shield: <path d="M12 3 19.5 5.8v6.1c0 4.4-3.2 7.9-7.5 9.1-4.3-1.2-7.5-4.7-7.5-9.1V5.8z" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  cross: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  question: (
    <>
      <path d="M9.2 9.2a2.9 2.9 0 1 1 4.3 2.5c-.9.5-1.5 1.2-1.5 2.3v.5" />
      <path d="M12 18.2v.3" />
    </>
  ),
  block: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M6 6l12 12" />
    </>
  ),
  dash: <path d="M6 12h12" />,
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.8v.3" />
    </>
  ),
  file: (
    <>
      <path d="M7 3h7l5 5v13H7z" />
      <path d="M14 3v5h5" />
    </>
  ),
  folder: <path d="M3.5 6.5h6l2 2h9v10.5h-17z" />,
  refresh: (
    <>
      <path d="M19 12a7 7 0 1 1-2.1-5" />
      <path d="M19.2 4v4.2H15" />
    </>
  ),
  close: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  save: (
    <>
      <path d="M5 4h11l3 3v13H5z" />
      <path d="M8 4v5h7V4M8 20v-6h8v6" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  trash: <path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13" />,
  lock: (
    <>
      <rect x="5.5" y="10.5" width="13" height="10" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  scroll: (
    <>
      <path d="M7 4h11v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2h11v2a2 2 0 0 0 2 2" />
      <path d="M7 4a2 2 0 0 0-2 2v10M10 8h5M10 11.5h5" />
    </>
  ),
  flask: <path d="M9.5 3.5h5M10.5 3.5v6L5 19a1.3 1.3 0 0 0 1.1 2h11.8a1.3 1.3 0 0 0 1.1-2l-5.5-9.5v-6M7.5 15h9" />,
  alert: (
    <>
      <path d="M12 4 21 19.5H3z" />
      <path d="M12 10v4.5M12 17v.3" />
    </>
  ),
  'chevron-right': <path d="m9.5 6 6 6-6 6" />,
};

export interface IconProps {
  readonly name: IconName;
  readonly size?: number | undefined;
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}

export function Icon({ name, size = 20, label, className }: IconProps) {
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
