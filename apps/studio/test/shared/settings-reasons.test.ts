import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REASON_CODES } from '../../../../packages/verifier-core/src/reasons/registry.ts';
import { isKnownReasonCode, reasonText, rejectionText } from '../../src/shared/reasons.ts';
import { DEFAULT_SETTINGS, motionAllowed, validateSettings } from '../../src/shared/settings.ts';

describe('settings', () => {
  it('defaults are valid and frozen', () => {
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual({ ok: true, settings: DEFAULT_SETTINGS });
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
  });
  it('rejects missing, extra and wrongly typed keys', () => {
    const { motion: _m, ...missing } = DEFAULT_SETTINGS;
    for (const bad of [missing, { ...DEFAULT_SETTINGS, x: 1 }, { ...DEFAULT_SETTINGS, highContrast: 'yes' }, { ...DEFAULT_SETTINGS, textScale: 120 }, { ...DEFAULT_SETTINGS, settingsFormat: 'v2' }, [], null])
      expect(validateSettings(bad).ok).toBe(false);
  });
  it('motion follows the user first, then the system', () => {
    expect(motionAllowed({ ...DEFAULT_SETTINGS, motion: 'system' }, true)).toBe(false);
    expect(motionAllowed({ ...DEFAULT_SETTINGS, motion: 'system' }, false)).toBe(true);
    expect(motionAllowed({ ...DEFAULT_SETTINGS, motion: 'reduce' }, false)).toBe(false);
    expect(motionAllowed({ ...DEFAULT_SETTINGS, motion: 'allow' }, true)).toBe(true);
  });
});

describe('reason texts', () => {
  it('every Verifier reason code in the closed registry has its own explanation', () => {
    for (const code of REASON_CODES) {
      expect(isKnownReasonCode(code)).toBe(true);
      expect(reasonText(code)).not.toBe('Reason code reported by the Verifier.');
    }
    expect(reasonText('made_up_code')).toBe('Reason code reported by the Verifier.');
    expect(reasonText(null)).toBe('');
  });
  it('every refusal code the bundle reader can throw has an explanation', () => {
    const source = fs.readFileSync(path.join(import.meta.dirname, '../../../../packages/synthetic-cli/src/bundle.ts'), 'utf8');
    const codes = new Set([...source.matchAll(/BundleError\(`?'?([a-z0-9_]+)/g)].map((m) => m[1]!));
    expect(codes.size).toBeGreaterThan(10);
    for (const code of codes) expect(rejectionText(code), code).not.toBe('The bundle was refused by the reader.');
    expect(rejectionText('bundle_file_missing:manifest.json')).toMatch(/missing/);
  });
});
