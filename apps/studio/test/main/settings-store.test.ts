import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTINGS_FILE_NAME, SettingsStore } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/settings.ts';
import { cleanupTempDirs, tempDir } from '../support/bundles.ts';

afterEach(cleanupTempDirs);

describe('SettingsStore', () => {
  it('returns defaults when no file exists, without creating one', () => {
    const dir = tempDir();
    const store = new SettingsStore(dir);
    expect(store.read()).toEqual({ kind: 'ok', settings: DEFAULT_SETTINGS, persisted: false });
    expect(fs.existsSync(path.join(dir, SETTINGS_FILE_NAME))).toBe(false);
  });
  it('writes atomically with owner-only permissions and reads back', () => {
    const dir = tempDir();
    const store = new SettingsStore(dir);
    const s = { ...DEFAULT_SETTINGS, highContrast: true };
    expect(store.write(s)).toEqual({ kind: 'ok', settings: s, persisted: true });
    const file = path.join(dir, SETTINGS_FILE_NAME);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual([SETTINGS_FILE_NAME]);
    expect(new SettingsStore(dir).read()).toEqual({ kind: 'ok', settings: s, persisted: true });
  });
  it('falls back to defaults for a corrupt, invalid or oversized file', () => {
    for (const content of ['{', JSON.stringify({ ...DEFAULT_SETTINGS, extra: 1 }), JSON.stringify({ ...DEFAULT_SETTINGS, textScale: 7 }), ' '.repeat(17 * 1024)]) {
      const dir = tempDir();
      fs.writeFileSync(path.join(dir, SETTINGS_FILE_NAME), content);
      const r = new SettingsStore(dir).read();
      expect(r.kind).toBe('error');
      if (r.kind === 'error') expect(r.settings).toEqual(DEFAULT_SETTINGS);
    }
  });
  it('refuses to read or replace a symbolic link', () => {
    const dir = tempDir();
    const target = path.join(dir, 'elsewhere.json');
    fs.writeFileSync(target, JSON.stringify(DEFAULT_SETTINGS));
    fs.symlinkSync(target, path.join(dir, SETTINGS_FILE_NAME));
    const store = new SettingsStore(dir);
    expect(store.read().kind).toBe('error');
    expect(store.write({ ...DEFAULT_SETTINGS, highContrast: true }).kind).toBe('error');
    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual(DEFAULT_SETTINGS);
  });
  it('refuses invalid values without writing', () => {
    const dir = tempDir();
    const store = new SettingsStore(dir);
    expect(store.write({ ...DEFAULT_SETTINGS, motion: 'x' })).toMatchObject({ kind: 'invalid' });
    expect(fs.existsSync(path.join(dir, SETTINGS_FILE_NAME))).toBe(false);
  });
});
