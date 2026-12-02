// Lifecycle helpers of the GUI fixture that do not depend on Playwright, so their behaviour is unit-tested with
// Vitest (test/main/e2e-lifecycle.test.ts). Everything written here stays inside the prepared workspace.
import fs from 'node:fs';
import path from 'node:path';

export const USER_DATA_MARKER = '.phantom-studio-e2e-user-data';
// Must equal SETTINGS_FILE_NAME of src/main/settings-store.ts (checked by the unit test).
export const SETTINGS_FILE = 'phantom-studio-settings.json';

// A fresh, marked user-data directory for one test inside its group's prepared directory. Never reused by
// another test; a restart inside the same test reuses it on purpose.
export function allocateUserData(groupDir: string): string {
  if (!fs.existsSync(path.join(groupDir, USER_DATA_MARKER))) throw new Error(`prepared user-data directory missing: ${path.basename(groupDir)}`);
  const dir = fs.mkdtempSync(path.join(groupDir, 'run-'));
  fs.writeFileSync(path.join(dir, USER_DATA_MARKER), '');
  return dir;
}

// The settings file the running app writes for a given user-data directory.
export function settingsFileOf(userData: string): string {
  return path.join(userData, SETTINGS_FILE);
}

// Chromium's own log of one test's app (only with PHANTOM_STUDIO_E2E_CHROMIUM_LOG=1: --enable-logging=file
// --log-file=…). In round 5 it stayed empty for every launch, so it is off by default.
export function chromiumLogOf(userData: string): string {
  return `${userData}.chromium.log`;
}

export interface ProfileState {
  readonly singletonLock: string;
  readonly devToolsActivePort: boolean;
  readonly entries: number;
}

// What the profile directory shows about how far Chromium got. A SingletonLock alone does not prove contention:
// it is created by the instance itself and is left behind whenever that instance is killed.
export function profileState(userData: string): ProfileState {
  let singletonLock = 'absent';
  try {
    singletonLock = `present -> ${fs.readlinkSync(path.join(userData, 'SingletonLock'))}`;
  } catch {
    // absent
  }
  let entries = 0;
  try {
    entries = fs.readdirSync(userData).length;
  } catch {
    entries = -1;
  }
  return { singletonLock, devToolsActivePort: fs.existsSync(path.join(userData, 'DevToolsActivePort')), entries };
}

export function tail(file: string, lines: number): string[] {
  try {
    return fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines);
  } catch {
    return [];
  }
}

export interface PhaseRecord {
  readonly launch: number;
  readonly phase: string;
  readonly ms: number;
  readonly ok: boolean;
}

// Records the duration of every startup / teardown phase. It never imposes its own deadline: each wrapped
// operation carries the library's own timeout, so a timed-out operation is cleaned up by its owner.
export class PhaseRecorder {
  readonly records: PhaseRecord[] = [];

  async run<T>(launch: number, phase: string, work: () => Promise<T>, diagnostics: () => string): Promise<T> {
    const started = Date.now();
    try {
      const value = await work();
      this.records.push({ launch, phase, ms: Date.now() - started, ok: true });
      return value;
    } catch (error) {
      const ms = Date.now() - started;
      this.records.push({ launch, phase, ms, ok: false });
      // Keep Playwright's full message: for a launch it carries the "Call log" (process launch, pid and every
      // stderr line Playwright saw, e.g. "Debugger listening on ws://…" / "DevTools listening on ws://…").
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Phantom Studio phase "${phase}" (launch ${launch}) failed after ${ms} ms: ${message}\n--- studio diagnostics ---\n${diagnostics()}`);
    }
  }

  summary(): string {
    return this.records.map((r) => `launch ${r.launch} ${r.phase} ${r.ok ? 'ok' : 'FAILED'} ${r.ms} ms`).join('\n');
  }
}

// Waits for `promise` at most `ms`; on expiry runs `onTimeout` (which must release the resource) and rejects.
// Used only where the library operation has no timeout of its own (closing the app, waiting for process exit).
export async function boundedWait<T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          onTimeout();
          reject(new Error(`did not finish within ${ms} ms`));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// How the app is started under Playwright.
//  playwright-loader (default): no executablePath. Playwright then resolves the Electron binary itself and starts
//    it with `-r loader.js`, which defers the app's `ready` event until Playwright has connected and configured
//    auto-attach ("Wait for app to be ready to avoid browser initialization races", Playwright 1.65
//    server/electron/loader.ts) and appends Playwright's Chromium switches. Playwright skips that loader whenever
//    executablePath is given ("Only use our own loader for non-packaged apps", server/electron/electron.ts).
//  explicit-executable: the configuration used until round 5 (executablePath set, no loader). Kept only so the
//    human can reproduce the comparison (PHANTOM_STUDIO_E2E_LAUNCH_MODE=explicit-executable).
export type LaunchMode = 'playwright-loader' | 'explicit-executable';

export function launchModeFrom(value: string | undefined): LaunchMode {
  if (value === undefined || value === '' || value === 'playwright-loader') return 'playwright-loader';
  if (value === 'explicit-executable') return 'explicit-executable';
  throw new Error(`unknown PHANTOM_STUDIO_E2E_LAUNCH_MODE: ${value}`);
}

export interface LaunchOptions {
  readonly executablePath?: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly timeout: number;
}

export function launchOptions(input: { mode: LaunchMode; appDir: string; userData: string; electronBinary: string; chromiumLog: boolean; timeout: number }): LaunchOptions {
  const args = [input.appDir, `--phantom-studio-test-user-data=${input.userData}`];
  if (input.chromiumLog) args.push('--enable-logging=file', `--log-file=${chromiumLogOf(input.userData)}`);
  const base = { args, cwd: input.appDir, timeout: input.timeout };
  return input.mode === 'explicit-executable' ? { ...base, executablePath: input.electronBinary } : base;
}
