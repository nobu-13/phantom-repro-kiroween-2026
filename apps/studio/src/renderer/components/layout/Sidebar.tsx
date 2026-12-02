import type { RouteId } from '../../state/store.tsx';
import { Icon, type IconName } from '../ui/Icon.tsx';

// Product name shown in the navigation logo. The approved composite shows "Kiroween 2026" here; using that event
// name inside the application is a separate human decision (docs/design/references/PROVENANCE.md), so the
// product name is shown until it is made. Kiroween 2026 is credited in Settings > About.
export const BRAND_NAME = 'PHANTOM REPRO';

// WP-5: four items. Each existing feature moved to one of these screens; nothing was removed.
export const NAV_ITEMS: readonly { readonly route: RouteId; readonly label: string; readonly icon: IconName }[] = [
  { route: 'prepare', label: 'Prepare', icon: 'target' },
  { route: 'studio', label: 'Phantom Studio', icon: 'bat' },
  { route: 'evidence', label: 'Evidence', icon: 'evidence' },
  { route: 'settings', label: 'Settings', icon: 'settings' },
];

function CastleLogo() {
  return (
    <svg className="brand__logo" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="brand-castle" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#d6b8ff" />
          <stop offset="100%" stopColor="#7d4fd0" />
        </linearGradient>
      </defs>
      <path
        fill="url(#brand-castle)"
        d="M8 58V34l4-6 4 6v-8l5-12 5 12v-6l6-16 6 16v6l5-12 5 12v8l4-6 4 6v24H38V46a6 6 0 0 0-12 0v12z"
      />
      <g fill="#ffb35c">
        <rect x="30" y="24" width="4" height="6" rx="1.5" />
        <rect x="19" y="34" width="3" height="5" rx="1.2" />
        <rect x="42" y="34" width="3" height="5" rx="1.2" />
      </g>
    </svg>
  );
}

export function Sidebar({ route, onNavigate }: { readonly route: RouteId; readonly onNavigate: (route: RouteId) => void }) {
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand">
        <CastleLogo />
        <span className="brand__name">{BRAND_NAME}</span>
      </div>
      <ul className="sidebar__list">
        {NAV_ITEMS.map((item) => (
          <li key={item.route}>
            <button
              type="button"
              className={`sidebar__item${route === item.route ? ' is-active' : ''}`}
              aria-current={route === item.route ? 'page' : undefined}
              title={item.label}
              onClick={() => onNavigate(item.route)}
            >
              <Icon name={item.icon} size={24} />
              <span>{item.label}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="sidebar__footnote">Phantom Studio · synthetic only · nothing runs</p>
    </nav>
  );
}
