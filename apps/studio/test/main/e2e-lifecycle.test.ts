// Behaviour of the GUI fixture's lifecycle helpers (test/e2e/lifecycle.ts) together with the real main-process
// settings store and user-data check. No Electron is launched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTINGS_FILE_NAME, SettingsStore } from '../../src/main/settings-store.ts';
import { resolveTestUserData } from '../../src/main/test-user-data.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/settings.ts';
import { PhaseRecorder, SETTINGS_FILE, USER_DATA_MARKER, allocateUserData, boundedWait, chromiumLogOf, launchModeFrom, launchOptions, profileState, settingsFileOf, tail } from '../e2e/lifecycle.ts';
import { buildWorkspace } from '../e2e/workspace.ts';
import { cleanupTempDirs, tempDir } from '../support/bundles.ts';

afterEach(cleanupTempDirs);

const group = () => {
  const ws = tempDir();
  buildWorkspace(ws);
  return path.join(ws, 'user-data', 'settings');
};

describe('per-test user data', () => {
  it('every allocation is a new marked directory inside the group, accepted by the main process', () => {
    const g = group();
    const dirs = Array.from({ length: 50 }, () => allocateUserData(g));
    expect(new Set(dirs).size).toBe(50);
    for (const d of dirs) {
      expect(path.dirname(d)).toBe(g);
      expect(fs.existsSync(path.join(d, USER_DATA_MARKER))).toBe(true);
      expect(fs.readdirSync(d)).toEqual([USER_DATA_MARKER]);
      expect(resolveTestUserData(d, os.tmpdir(), false)).toEqual({ ok: true, directory: fs.realpathSync(d) });
    }
  });
  it('refuses a directory that was not prepared by the workspace script', () => {
    expect(() => allocateUserData(tempDir())).toThrow('prepared user-data directory missing');
  });
});

describe('settings path identity and persistence (real SettingsStore)', () => {
  it('the file the harness reads is exactly the file the app writes', () => {
    const d = allocateUserData(group());
    expect(SETTINGS_FILE).toBe(SETTINGS_FILE_NAME);
    expect(settingsFileOf(d)).toBe(new SettingsStore(d).file);
  });
  it('persists across a restart in the same profile, and is not found in the group directory (the G-16 defect)', () => {
    const g = group();
    const d = allocateUserData(g);
    const changed = { ...DEFAULT_SETTINGS, motion: 'reduce' as const, textScale: 130 as const };
    expect(new SettingsStore(d).write(changed)).toMatchObject({ kind: 'ok', persisted: true });
    // "Restart": a new store over the same directory, as the relaunched main process creates it.
    expect(new SettingsStore(d).read()).toEqual({ kind: 'ok', settings: changed, persisted: true });
    expect((JSON.parse(fs.readFileSync(settingsFileOf(d), 'utf8')) as { textScale: number }).textScale).toBe(130);
    // Reading the group directory (what G-16 did in round 4) finds nothing.
    expect(fs.existsSync(path.join(g, SETTINGS_FILE))).toBe(false);
  });
  it('a later test never sees an earlier test’s settings', () => {
    const g = group();
    const first = allocateUserData(g);
    new SettingsStore(first).write({ ...DEFAULT_SETTINGS, highContrast: true });
    const second = allocateUserData(g);
    expect(new SettingsStore(second).read()).toEqual({ kind: 'ok', settings: DEFAULT_SETTINGS, persisted: false });
  });
});

describe('profile diagnostics', () => {
  it('reports lock, DevToolsActivePort and entry count without claiming contention', () => {
    const d = allocateUserData(group());
    expect(profileState(d)).toEqual({ singletonLock: 'absent', devToolsActivePort: false, entries: 1 });
    fs.symlinkSync('host-1234', path.join(d, 'SingletonLock'));
    fs.writeFileSync(path.join(d, 'DevToolsActivePort'), '0\n');
    expect(profileState(d)).toEqual({ singletonLock: 'present -> host-1234', devToolsActivePort: true, entries: 3 });
    expect(profileState(path.join(d, 'missing')).entries).toBe(-1);
  });
  it('the Chromium log lives next to the profile and its tail is readable', () => {
    const d = allocateUserData(group());
    expect(path.dirname(chromiumLogOf(d))).toBe(path.dirname(d));
    expect(tail(chromiumLogOf(d), 5)).toEqual([]);
    fs.writeFileSync(chromiumLogOf(d), Array.from({ length: 10 }, (_, i) => `line ${i}`).join('\n'));
    expect(tail(chromiumLogOf(d), 3)).toEqual(['line 7', 'line 8', 'line 9']);
  });
});

describe('PhaseRecorder', () => {
  it('records successful phases with their duration and imposes no deadline of its own', async () => {
    const r = new PhaseRecorder();
    const v = await r.run(1, 'launch', () => new Promise<number>((ok) => setTimeout(() => ok(7), 30)), () => '');
    expect(v).toBe(7);
    expect(r.records).toHaveLength(1);
    expect(r.records[0]).toMatchObject({ launch: 1, phase: 'launch', ok: true });
    expect(r.records[0]!.ms).toBeGreaterThanOrEqual(25);
  });
  it('names the failed phase and appends the diagnostics', async () => {
    const r = new PhaseRecorder();
    // Playwright's full message (including its "Call log") is kept, then the studio diagnostics follow.
    const playwrightError = 'electron.launch: Timeout 30000ms exceeded.\nCall log:\n  - <launching> Electron\n  - <launched> pid=42\n  - [pid=42][err] Debugger listening on ws://127.0.0.1:1/x';
    await expect(r.run(2, 'launch', async () => Promise.reject(new Error(playwrightError)), () => 'DIAG')).rejects.toThrow(
      /^Phantom Studio phase "launch" \(launch 2\) failed after \d+ ms: electron\.launch: Timeout 30000ms exceeded\.\nCall log:\n[\s\S]*Debugger listening on ws:\/\/127\.0\.0\.1:1\/x\n--- studio diagnostics ---\nDIAG$/,
    );
    expect(r.summary()).toMatch(/launch 2 launch FAILED \d+ ms/);
  });
});

describe('boundedWait (used only for close/exit, which have no library timeout)', () => {
  it('returns the value and never calls the cleanup when the operation finishes', async () => {
    let cleanups = 0;
    expect(await boundedWait(Promise.resolve(3), 50, () => cleanups++)).toBe(3);
    await new Promise((r) => setTimeout(r, 70));
    expect(cleanups).toBe(0);
  });
  it('calls the cleanup exactly once and rejects when the operation hangs', async () => {
    let cleanups = 0;
    await expect(boundedWait(new Promise<never>(() => undefined), 20, () => cleanups++)).rejects.toThrow('did not finish within 20 ms');
    await new Promise((r) => setTimeout(r, 40));
    expect(cleanups).toBe(1);
  });
});

describe('launch options (round 5)', () => {
  const base = { appDir: '/repo/apps/studio', userData: '/tmp/ws/user-data/shell/run-x', electronBinary: '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', timeout: 30_000 };
  it('defaults to the Playwright loader: no executablePath, only the app and the isolated user-data switch', () => {
    expect(launchModeFrom(undefined)).toBe('playwright-loader');
    expect(launchModeFrom('')).toBe('playwright-loader');
    const o = launchOptions({ ...base, mode: 'playwright-loader', chromiumLog: false });
    expect(o).toEqual({ args: ['/repo/apps/studio', '--phantom-studio-test-user-data=/tmp/ws/user-data/shell/run-x'], cwd: '/repo/apps/studio', timeout: 30_000 });
    expect(Object.hasOwn(o, 'executablePath')).toBe(false);
    // Playwright adds --inspect=0 / --remote-debugging-port=0 itself (and the loader relies on their position).
    expect(o.args.some((a) => /^--(inspect|remote-debugging-port)/.test(a))).toBe(false);
  });
  it('the old configuration is reproducible only on request', () => {
    expect(launchModeFrom('explicit-executable')).toBe('explicit-executable');
    expect(launchOptions({ ...base, mode: 'explicit-executable', chromiumLog: false }).executablePath).toBe(base.electronBinary);
    expect(() => launchModeFrom('something-else')).toThrow('unknown PHANTOM_STUDIO_E2E_LAUNCH_MODE');
  });
  it('Chromium file logging is added only when asked for, next to the profile', () => {
    expect(launchOptions({ ...base, mode: 'playwright-loader', chromiumLog: true }).args).toEqual([
      '/repo/apps/studio',
      '--phantom-studio-test-user-data=/tmp/ws/user-data/shell/run-x',
      '--enable-logging=file',
      '--log-file=/tmp/ws/user-data/shell/run-x.chromium.log',
    ]);
  });
});
