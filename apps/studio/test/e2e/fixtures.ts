// Test-scoped Phantom Studio fixture for the human-run GUI acceptance suite.
//
// Every test gets its own freshly launched Electron app, so no test can inherit page or Playwright frame state
// from another one. This matters: a renderer-initiated navigation that the app correctly cancels in
// `will-navigate` (G-02) leaves Playwright's frame with a pending navigation that never finishes, and every later
// action on that page then logs "waiting for navigation to finish..." until it times out
// (microsoft/playwright#33806). Sharing one page across the suite turned that into the G-03 failure.
//
// User data stays isolated: every test gets a fresh marked directory under the prepared
// $PHANTOM_STUDIO_E2E_WORKSPACE/user-data/<group>/ (lifecycle.ts), accepted by the main process only because it is
// inside the OS temporary directory and carries the marker file. The fixture also fails a test on any renderer error or console
// error that the test did not declare as expected.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test as base, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PhaseRecorder, allocateUserData, boundedWait, chromiumLogOf, launchModeFrom, launchOptions, profileState, settingsFileOf, tail } from './lifecycle.ts';

export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const WS = process.env.PHANTOM_STUDIO_E2E_WORKSPACE!;
export const SHOTS = path.join(WS, 'screenshots');
export const BUNDLES = path.join(WS, 'bundles');
export const DRAFTS = path.join(WS, 'drafts');
export const SAVED = path.join(WS, 'saved');
export const USER_DATA_GROUPS = ['shell', 'bundles', 'drafts', 'settings'] as const;
export type UserDataGroup = (typeof USER_DATA_GROUPS)[number];
export const userDataDir = (group: UserDataGroup) => path.join(WS, 'user-data', group);

// Timeouts. Launch uses Playwright's own default (30 s): round 3 capped it at 15 s with an outer Promise.race, which
// abandoned a still-starting Electron without any handle to close it. Every startup operation now carries the
// library's own timeout, so the library cleans up what it started; only close/exit (no library timeout) are
// bounded here, with a kill of this test's own child on expiry. Startup total 55 s < 60 s test timeout.
export const TIMEOUTS = Object.freeze({ launch: 30_000, firstWindow: 10_000, domReady: 5_000, rendererReady: 5_000, resize: 5_000, close: 10_000, exit: 5_000 });

// Launch ordinal inside this Playwright worker process: shows whether failures cluster on a worker's first launch.
let workerLaunches = 0;
// Used only by the explicit-executable experiment mode; by default Playwright resolves the binary itself.
const ELECTRON = createRequire(path.join(APP_DIR, 'package.json'))('electron') as unknown as string;
export const LAUNCH_MODE = launchModeFrom(process.env.PHANTOM_STUDIO_E2E_LAUNCH_MODE);
export const CHROMIUM_LOG = process.env.PHANTOM_STUDIO_E2E_CHROMIUM_LOG === '1';

// Screen heading (h1 #screen-title) for every sidebar item: navigation is client-side React state, so success is
// judged on the rendered heading and the active item, never on a document navigation.
// WP-5: four screens; Prepare is the start screen.
export const SCREENS = {
  Prepare: 'Prepare',
  'Phantom Studio': 'Phantom Studio',
  Evidence: 'Evidence',
  Settings: 'Settings',
} as const;
export type ScreenName = keyof typeof SCREENS;

export class Studio {
  app!: ElectronApplication;
  page!: Page;
  // True once an app handle exists that teardown must close. Set immediately when launch returns.
  running = false;
  readonly errors: string[] = [];
  // Chromium may ask a standard scheme for /favicon.ico; the app has no icon and answers 404. That one console
  // error is expected; every other one fails the test.
  readonly expectedErrors: RegExp[] = [/ @ app:\/\/studio\/favicon\.ico$/];
  readonly log: string[] = [];
  readonly phases = new PhaseRecorder();
  launches = 0;

  constructor(readonly group: UserDataGroup, readonly userData: string, readonly workerIndex: number) {}

  static create(group: UserDataGroup, workerIndex: number): Studio {
    return new Studio(group, allocateUserData(userDataDir(group)), workerIndex);
  }

  // The settings file this test's running app writes (G-16 reads exactly this file).
  get settingsFile(): string {
    return settingsFileOf(this.userData);
  }

  diagnostics(): string {
    const p = profileState(this.userData);
    return [
      `group=${this.group} userData=${path.relative(WS, this.userData)} worker=${this.workerIndex} launchesInTest=${this.launches} launchesInWorker=${workerLaunches} launchMode=${LAUNCH_MODE} chromiumLog=${CHROMIUM_LOG ? 'on' : 'off'}`,
      `profile: entries=${p.entries} DevToolsActivePort=${p.devToolsActivePort ? 'present' : 'absent'} SingletonLock=${p.singletonLock} (a lock alone does not prove contention)`,
      'phases:',
      this.phases.summary(),
      'app output:',
      ...this.log.slice(-40),
      ...(CHROMIUM_LOG ? ['chromium log (tail):', ...tail(chromiumLogOf(this.userData), 30)] : []),
    ].join('\n');
  }

  async launch(): Promise<void> {
    this.launches += 1;
    workerLaunches += 1;
    const n = this.launches;
    const diag = () => this.diagnostics();
    const options = launchOptions({ mode: LAUNCH_MODE, appDir: APP_DIR, userData: this.userData, electronBinary: ELECTRON, chromiumLog: CHROMIUM_LOG, timeout: TIMEOUTS.launch });
    this.log.push(`[launch ${n}] mode=${LAUNCH_MODE} executablePath=${options.executablePath ? 'explicit' : 'resolved by Playwright (loader)'}`);
    this.app = await this.phases.run(n, 'launch', () =>
      electron.launch({ ...options, args: [...options.args] }), diag);
    this.running = true;
    const child = this.app.process();
    this.log.push(`[launch ${n}] pid ${child.pid ?? '?'} (worker launch ${workerLaunches})`);
    child.stdout?.on('data', (d: Buffer) => this.log.push(`[launch ${n} stdout] ${d.toString().trimEnd()}`));
    child.stderr?.on('data', (d: Buffer) => this.log.push(`[launch ${n} stderr] ${d.toString().trimEnd()}`));
    child.once('exit', (code, signal) => this.log.push(`[launch ${n}] exit code=${code} signal=${signal}`));
    this.page = await this.phases.run(n, 'firstWindow', () => this.app.firstWindow({ timeout: TIMEOUTS.firstWindow }), diag);
    this.page.on('pageerror', (e) => this.errors.push(`pageerror: ${e.message}`));
    this.page.on('console', (m) => {
      if (m.type() === 'error') this.errors.push(`console: ${m.text()} @ ${m.location().url}`);
    });
    await this.phases.run(n, 'domReady', () => this.page.waitForLoadState('domcontentloaded', { timeout: TIMEOUTS.domReady }), diag);
    await this.phases.run(n, 'rendererReady', () => expect(this.page.locator('#screen-title')).toHaveText(SCREENS.Prepare, { timeout: TIMEOUTS.rendererReady }), diag);
    await this.phases.run(n, 'resize', () => this.resize(1440, 900), diag);
  }

  // Closes the app and waits until its process has exited. If a graceful close does not finish, the app's own
  // process (the child Playwright started for this test) is killed, so no instance outlives its test.
  async close(): Promise<number | null> {
    if (!this.running) return null;
    this.running = false;
    const n = this.launches;
    const child = this.app.process();
    const exited = new Promise<number | null>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve(child.exitCode);
      else child.once('exit', (code) => resolve(code));
    });
    const kill = () => {
      this.log.push(`[close] killing pid ${child.pid ?? '?'}`);
      child.kill('SIGKILL');
    };
    try {
      await this.phases.run(n, 'close', () => boundedWait(this.app.close(), TIMEOUTS.close, kill), () => this.diagnostics());
    } catch (error) {
      this.log.push(`[close] graceful close failed: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
    }
    return this.phases.run(n, 'exit', () => boundedWait(exited, TIMEOUTS.exit, kill), () => this.diagnostics());
  }

  async restart(): Promise<void> {
    await this.close();
    await this.launch();
  }

  // Resizes the window and waits until the renderer reports the new size.
  async resize(width: number, height: number): Promise<void> {
    await this.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]?.setContentSize(s.width, s.height), { width, height });
    await expect.poll(() => this.page.evaluate(() => window.innerWidth)).toBe(width);
  }

  // Clicks a sidebar item and verifies the result in the UI: heading text, heading focus, active item.
  async nav(name: ScreenName): Promise<void> {
    const button = this.page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true });
    await button.click();
    await expect(this.page.locator('#screen-title')).toHaveText(SCREENS[name]);
    await expect(this.page.locator('#screen-title')).toBeFocused();
    await expect(button).toHaveAttribute('aria-current', 'page');
  }

  shot(name: string): Promise<Buffer> {
    return this.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  }

  verification() {
    return this.page.getByRole('region', { name: 'Verification' });
  }

  // Replaces the next native folder / file dialog result inside the launched main process. `null` = cancel.
  async nextOpenDialog(result: string | null): Promise<void> {
    await this.app.evaluate(({ dialog }, r) => {
      dialog.showOpenDialog = (async () => (r === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [r] })) as typeof dialog.showOpenDialog;
    }, result);
  }

  async nextSaveDialog(result: string | null): Promise<void> {
    await this.app.evaluate(({ dialog }, r) => {
      dialog.showSaveDialog = (async () => (r === null ? { canceled: true, filePath: '' } : { canceled: false, filePath: r })) as typeof dialog.showSaveDialog;
    }, result);
  }

  // Highest toast id currently shown (toasts carry an increasing data-toast-id).
  async lastToastId(): Promise<number> {
    const ids = await this.page.locator('[data-toast-id]').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-toast-id'))));
    return ids.length === 0 ? 0 : Math.max(...ids);
  }

  // Runs an action and returns the text of the notification it produces: the main process's answer has arrived
  // when a toast newer than the ones before the action appears.
  async actionToast(action: () => Promise<void>): Promise<string> {
    const before = await this.lastToastId();
    await action();
    await expect.poll(() => this.lastToastId()).toBeGreaterThan(before);
    const id = await this.lastToastId();
    return (await this.page.locator(`[data-toast-id="${id}"] .toast__message`).textContent()) ?? '';
  }

  // Opens a prepared bundle through the real IPC, reader and Verifier. Returns the resulting notification text.
  async openBundle(name: string): Promise<string> {
    await this.nextOpenDialog(path.join(BUNDLES, name));
    await this.nav('Phantom Studio');
    return this.actionToast(() => this.page.getByRole('button', { name: 'Open synthetic bundle' }).click());
  }
}

export const test = base.extend<{ group: UserDataGroup; studio: Studio }>({
  group: ['shell', { option: true }],
  studio: async ({ group }, use, testInfo) => {
    const studio = Studio.create(group, testInfo.workerIndex);
    try {
      await studio.launch();
      await use(studio);
    } finally {
      // Always runs: after a failed launch, a failed later startup phase, or a failed test body. If launch itself
      // failed there is no handle; Playwright's own launch timeout has then already terminated what it started.
      let closeError: unknown;
      try {
        await studio.close();
      } catch (error) {
        closeError = error;
      }
      // Timings are attached to every test, so successful runs also show how long startup takes.
      await testInfo.attach('studio-timings', { body: studio.phases.summary(), contentType: 'text/plain' });
      if (testInfo.status !== testInfo.expectedStatus || closeError !== undefined)
        await testInfo.attach('studio-diagnostics', { body: studio.diagnostics(), contentType: 'text/plain' });
      if (closeError !== undefined) throw closeError;
    }
    const unexpected = studio.errors.filter((e) => !studio.expectedErrors.some((r) => r.test(e)));
    expect(unexpected, 'renderer errors').toEqual([]);
  },
});

// Obstruction check: for every target, the part that is visible inside the main content area is hit-tested at its
// centre and four inset corners. Each hit must land inside the target itself; a hit inside the notification dock
// (or anything else) is an obstruction. Also checks that the dock lies outside the main content area.
// `mayBeOffscreen` names targets that are allowed to be scrolled out of view (then only their visible part, if any,
// is checked).
export async function expectUnobstructed(page: Page, targets: Readonly<Record<string, Locator>>, mayBeOffscreen: readonly string[] = []): Promise<void> {
  const dock = await page.getByRole('region', { name: 'Notifications' }).evaluate((d) => {
    const r = d.getBoundingClientRect();
    const m = document.getElementById('main-content')!.getBoundingClientRect();
    return { dockTop: r.top, dockHeight: r.height, mainBottom: m.bottom };
  });
  if (dock.dockHeight > 0) expect(dock.dockTop, 'notification dock starts below the main content area').toBeGreaterThanOrEqual(dock.mainBottom - 0.5);
  for (const [name, target] of Object.entries(targets)) {
    const result = await target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const m = document.getElementById('main-content')!.getBoundingClientRect();
      const top = Math.max(r.top, m.top, 0);
      const bottom = Math.min(r.bottom, m.bottom, window.innerHeight);
      const left = Math.max(r.left, m.left, 0);
      const right = Math.min(r.right, m.right, window.innerWidth);
      if (bottom - top < 16 || right - left < 16) return { visible: false, blocked: [] as string[] };
      const inset = 8;
      const points = [
        [(left + right) / 2, (top + bottom) / 2],
        [left + inset, top + inset],
        [right - inset, top + inset],
        [left + inset, bottom - inset],
        [right - inset, bottom - inset],
      ];
      const blocked: string[] = [];
      for (const [x, y] of points) {
        const hit = document.elementFromPoint(x!, y!);
        if (hit === null || !el.contains(hit)) {
          const owner = hit?.closest('[role="region"], [role="dialog"], [role="alertdialog"], .toast-region');
          blocked.push(`(${Math.round(x!)},${Math.round(y!)}) hit ${hit?.tagName.toLowerCase() ?? 'nothing'}${hit?.className ? `.${String(hit.className).split(' ')[0]}` : ''} in ${owner?.getAttribute('aria-label') ?? owner?.className ?? 'page'}`);
        }
      }
      return { visible: true, blocked };
    });
    if (!mayBeOffscreen.includes(name)) expect(result.visible, `${name} visible in the content area`).toBe(true);
    expect(result.blocked, `${name} obstructed`).toEqual([]);
  }
}

export { expect };
