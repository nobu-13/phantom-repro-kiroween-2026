// Settings persistence: one JSON file in the application's own user-data directory. Writes are atomic
// (temporary file in the same directory, then rename). Invalid or oversized files fall back to defaults and are
// never executed or partially applied.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SETTINGS, MAX_SETTINGS_BYTES, validateSettings, type StudioSettings } from '../shared/settings.ts';
import type { SettingsResult } from '../shared/ipc.ts';

export const SETTINGS_FILE_NAME = 'phantom-studio-settings.json';

export class SettingsStore {
  readonly #file: string;

  constructor(userDataDirectory: string) {
    this.#file = path.join(userDataDirectory, SETTINGS_FILE_NAME);
  }

  get file(): string {
    return this.#file;
  }

  read(): SettingsResult {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(this.#file);
    } catch {
      return { kind: 'ok', settings: DEFAULT_SETTINGS, persisted: false };
    }
    if (!stat.isFile() || stat.size > MAX_SETTINGS_BYTES) return { kind: 'error', code: 'settings_file_unusable', settings: DEFAULT_SETTINGS };
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
      const result = validateSettings(parsed);
      if (!result.ok) return { kind: 'error', code: 'settings_file_invalid', settings: DEFAULT_SETTINGS };
      return { kind: 'ok', settings: result.settings, persisted: true };
    } catch {
      return { kind: 'error', code: 'settings_file_invalid', settings: DEFAULT_SETTINGS };
    }
  }

  write(value: unknown): SettingsResult {
    const result = validateSettings(value);
    if (!result.ok) return { kind: 'invalid', issues: result.issues };
    return this.#persist(result.settings);
  }

  reset(): SettingsResult {
    return this.#persist(DEFAULT_SETTINGS);
  }

  #persist(settings: StudioSettings): SettingsResult {
    const directory = path.dirname(this.#file);
    const temporary = path.join(directory, `.${SETTINGS_FILE_NAME}.${process.pid}.tmp`);
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      try {
        const existing = fs.lstatSync(this.#file);
        if (existing.isSymbolicLink() || !existing.isFile()) return { kind: 'error', code: 'settings_file_unusable', settings };
      } catch {
        // No file yet.
      }
      fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { flag: 'w', mode: 0o600 });
      fs.renameSync(temporary, this.#file);
      return { kind: 'ok', settings, persisted: true };
    } catch {
      try {
        fs.rmSync(temporary, { force: true });
      } catch {
        // Nothing else to clean up.
      }
      return { kind: 'error', code: 'settings_write_failed', settings };
    }
  }
}
