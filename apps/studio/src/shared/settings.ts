// Local, non-sensitive display preferences. Stored only in the application's own settings file
// (userData/phantom-studio-settings.json). Nothing here is a secret, a path or a verification result.

export type MotionPreference = 'system' | 'reduce' | 'allow';
export type TextScale = 100 | 115 | 130 | 150;
export type Density = 'comfortable' | 'compact';

export interface StudioSettings {
  readonly settingsFormat: 'phantom-studio-settings/v1';
  readonly motion: MotionPreference;
  readonly ambientAnimation: boolean;
  readonly textScale: TextScale;
  readonly highContrast: boolean;
  readonly density: Density;
  readonly decorations: boolean;
}

export const SETTINGS_FORMAT = 'phantom-studio-settings/v1';
export const MAX_SETTINGS_BYTES = 16 * 1024;
export const TEXT_SCALES: readonly TextScale[] = Object.freeze([100, 115, 130, 150]);
export const MOTION_PREFERENCES: readonly MotionPreference[] = Object.freeze(['system', 'reduce', 'allow']);
export const DENSITIES: readonly Density[] = Object.freeze(['comfortable', 'compact']);

export const DEFAULT_SETTINGS: StudioSettings = Object.freeze({
  settingsFormat: SETTINGS_FORMAT,
  motion: 'system',
  ambientAnimation: true,
  textScale: 100,
  highContrast: false,
  density: 'comfortable',
  decorations: true,
});

const KEYS = Object.keys(DEFAULT_SETTINGS).sort();

export function validateSettings(value: unknown): { ok: true; settings: StudioSettings } | { ok: false; issues: string[] } {
  const issues: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, issues: ['settings_not_object'] };
  const v = value as Record<string, unknown>;
  if (JSON.stringify(Object.keys(v).sort()) !== JSON.stringify(KEYS)) issues.push('settings_keys_unexpected');
  if (v.settingsFormat !== SETTINGS_FORMAT) issues.push('settings_format');
  if (!(MOTION_PREFERENCES as readonly unknown[]).includes(v.motion)) issues.push('motion');
  if (typeof v.ambientAnimation !== 'boolean') issues.push('ambientAnimation');
  if (!(TEXT_SCALES as readonly unknown[]).includes(v.textScale)) issues.push('textScale');
  if (typeof v.highContrast !== 'boolean') issues.push('highContrast');
  if (!(DENSITIES as readonly unknown[]).includes(v.density)) issues.push('density');
  if (typeof v.decorations !== 'boolean') issues.push('decorations');
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, settings: Object.freeze({ ...(v as unknown as StudioSettings) }) };
}

// Whether animation may run, given the user's preference and the operating system's reduced-motion setting.
export function motionAllowed(settings: StudioSettings, systemPrefersReduced: boolean): boolean {
  if (settings.motion === 'reduce') return false;
  if (settings.motion === 'allow') return true;
  return !systemPrefersReduced;
}
