// The GUI-acceptance fixtures must give exactly the results the e2e test expects, through the real reader and
// Verifier. This keeps test/e2e honest without launching Electron.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadBundle } from '../../src/main/bundle-adapter.ts';
import { resolveTestUserData, TEST_USER_DATA_MARKER } from '../../src/main/test-user-data.ts';
import { validateDraft } from '../../src/shared/draft.ts';
import { buildWorkspace, USER_DATA_GROUPS, USER_DATA_MARKER, WORKSPACE_MARKER } from '../e2e/workspace.ts';
import { cleanupTempDirs, tempDir } from '../support/bundles.ts';

afterEach(cleanupTempDirs);
const SID = `bundle-${'1'.repeat(32)}`;

describe('e2e workspace', () => {
  it('bundles give PASS / FAIL / UNVERIFIED / REJECTED as the GUI test expects', () => {
    const ws = tempDir();
    buildWorkspace(ws);
    const b = (n: string) => loadBundle(path.join(ws, 'bundles', n), SID);
    expect(b('baseline')).toMatchObject({ kind: 'loaded', view: { overallVerdict: 'PASS' } });
    const fail = b('mocked-phantom');
    expect(fail).toMatchObject({ kind: 'loaded', view: { overallVerdict: 'FAIL' } });
    if (fail.kind === 'loaded') expect(fail.view.axes.some((a) => a.reasonCode === 'target_was_mocked')).toBe(true);
    const unv = b('claimed-observations');
    expect(unv).toMatchObject({ kind: 'loaded', view: { overallVerdict: 'UNVERIFIED' } });
    if (unv.kind === 'loaded') expect(unv.view.axes.some((a) => a.reasonCode === 'observation_provenance_insufficient')).toBe(true);
    expect(b('tampered-sha')).toMatchObject({ kind: 'rejected', code: 'bundle_file_sha256_mismatch' });
    expect(b('not-a-bundle')).toMatchObject({ kind: 'rejected', code: 'bundle_entries_unexpected' });
  });
  it('drafts are valid, malformed and schema-invalid respectively', () => {
    const ws = tempDir();
    buildWorkspace(ws);
    const read = (n: string) => fs.readFileSync(path.join(ws, 'drafts', n), 'utf8');
    expect(validateDraft(JSON.parse(read('valid.phantom-draft.json'))).ok).toBe(true);
    expect(() => JSON.parse(read('malformed.json'))).toThrow();
    expect(validateDraft(JSON.parse(read('invalid-schema.json'))).ok).toBe(false);
  });
  it('the user-data directory is accepted by the main-process switch check; markers match', () => {
    const ws = tempDir();
    buildWorkspace(ws);
    expect(USER_DATA_MARKER).toBe(TEST_USER_DATA_MARKER);
    expect(fs.existsSync(path.join(ws, WORKSPACE_MARKER))).toBe(true);
    // One prepared directory per test group; the parent itself is never usable as user data.
    expect(fs.readdirSync(path.join(ws, 'user-data')).sort()).toEqual([...USER_DATA_GROUPS].sort());
    for (const g of USER_DATA_GROUPS) expect(resolveTestUserData(path.join(ws, 'user-data', g), os.tmpdir(), false).ok, g).toBe(true);
    expect(resolveTestUserData(path.join(ws, 'user-data'), os.tmpdir(), false)).toMatchObject({ ok: false, reason: 'marker_missing' });
    // What the fixture does per test: a fresh run- directory with its own marker inside the group directory.
    const run = fs.mkdtempSync(path.join(ws, 'user-data', 'bundles', 'run-'));
    expect(resolveTestUserData(run, os.tmpdir(), false)).toMatchObject({ ok: false, reason: 'marker_missing' });
    fs.writeFileSync(path.join(run, USER_DATA_MARKER), '');
    expect(resolveTestUserData(run, os.tmpdir(), false)).toEqual({ ok: true, directory: fs.realpathSync(run) });
    expect(fs.readdirSync(path.join(ws, 'saved'))).toEqual([]);
  });
  it('refuses a non-empty root', () => {
    const ws = tempDir();
    fs.writeFileSync(path.join(ws, 'x'), '');
    expect(() => buildWorkspace(ws)).toThrow('workspace root must be empty');
  });
});

describe('e2e configuration safety (static)', () => {
  const read = (f: string) => fs.readFileSync(path.join(import.meta.dirname, '../e2e', f), 'utf8');
  const spec = read('studio.e2e.ts');
  const fixtures = read('fixtures.ts');
  const body = (id: string): string => {
    const start = spec.indexOf(`test('${id} `);
    expect(start, id).toBeGreaterThan(-1);
    const end = spec.indexOf('\n  });', start);
    return spec.slice(start, end);
  };

  it('every output goes into the prepared workspace and every launch uses isolated user data', () => {
    const config = read('playwright.config.ts');
    expect(config).toMatch(/outputDir: path\.join\(workspace, 'playwright-output'\)/);
    expect(config).toMatch(/throw new Error\('PHANTOM_STUDIO_E2E_WORKSPACE must name a workspace/);
    expect([...`${spec}\n${fixtures}`.matchAll(/electron\.launch\(/g)]).toHaveLength(1);
    expect(fixtures).toMatch(/launchOptions\(\{ mode: LAUNCH_MODE, appDir: APP_DIR, userData: this\.userData,/);
    expect(read('lifecycle.ts')).toMatch(/const args = \[input\.appDir, `--phantom-studio-test-user-data=\$\{input\.userData\}`\];/);
    expect(fixtures).toMatch(/export const userDataDir = \(group: UserDataGroup\) => path\.join\(WS, 'user-data', group\)/);
    const shots = [...`${spec}\n${fixtures}`.matchAll(/screenshot\(\{ path: ([^)]*\))/g)].map((m) => m[1]!);
    expect(shots.length).toBeGreaterThan(0);
    for (const sh of shots) expect(sh).toMatch(/^path\.join\(SHOTS, /);
    expect(spec).not.toMatch(/writeFileSync|appendFileSync|rmSync|unlinkSync|renameSync/);
    expect(fixtures).not.toMatch(/writeFileSync|appendFileSync|rmSync|unlinkSync|renameSync|mkdtempSync/);
    // The harness's only write: the marker of a fresh per-test user-data directory inside the prepared group dir.
    const lifecycle = read('lifecycle.ts');
    expect(lifecycle).not.toMatch(/appendFileSync|rmSync|unlinkSync|renameSync/);
    expect([...lifecycle.matchAll(/writeFileSync\(([^;]*)\);/g)].map((m) => m[1])).toEqual(["path.join(dir, USER_DATA_MARKER), ''"]);
    expect(lifecycle).toMatch(/const dir = fs\.mkdtempSync\(path\.join\(groupDir, 'run-'\)\);/);
    expect(fixtures).toMatch(/return new Studio\(group, allocateUserData\(userDataDir\(group\)\), workerIndex\);/);
    // The only directory a test creates is a fresh one under the workspace's saved/ folder.
    expect([...spec.matchAll(/mkdtempSync\(([^)]*\))/g)].map((m) => m[1])).toEqual(["path.join(SAVED, 'g12-')"]);
  });

  it('fixture groups match the prepared user-data directories', () => {
    const groups = /USER_DATA_GROUPS = \[([^\]]*)\]/.exec(fixtures)?.[1]?.match(/'[a-z]+'/g)?.map((g) => g.slice(1, -1));
    expect(groups).toEqual([...USER_DATA_GROUPS]);
  });

  it('uses only reserved .invalid hosts for network probes', () => {
    for (const url of `${spec}\n${fixtures}`.match(/https?:\/\/[^\s'"`]+/g) ?? []) expect(url).toMatch(/^https:\/\/[a-z-]+\.invalid\//);
  });

  // Root cause of the G-03 failure (Human run on f8ab9f5): one shared page for the whole suite, serial mode, and a
  // cancelled renderer-initiated navigation in G-02 that left Playwright waiting "for navigation to finish".
  it('regression: no shared app or page across tests and no serial mode', () => {
    expect(spec).not.toMatch(/mode: 'serial'/);
    expect(spec).not.toMatch(/test\.beforeAll|test\.afterAll/);
    expect(spec).not.toMatch(/^let (app|page)\b/m);
    expect(fixtures).toMatch(/studio: async \(\{ group \}, use, testInfo\) => \{\s+const studio = Studio\.create\(group, testInfo\.workerIndex\);/);
    expect(fixtures).not.toMatch(/scope: 'worker'/);
  });

  it('regression: the renderer-initiated navigation probe is the last page action of G-02 and the only one', () => {
    const all = [...spec.matchAll(/location\.(href\s*=|assign\(|replace\()/g)];
    expect(all).toHaveLength(1);
    const g02 = body('G-02');
    const after = g02.slice(g02.indexOf('window.location.href'));
    expect(after).not.toMatch(/\.click\(|\.fill\(|\.check\(|\.focus\(|keyboard\.|studio\.nav\(|getByRole|getByText|locator\(|toBeVisible|toBeFocused/);
    expect(after).toMatch(/webContents\.getURL\(\)/);
    expect(g02.indexOf('fetch(')).toBeLessThan(g02.indexOf('window.location.href'));
    expect(g02.indexOf('window.open(')).toBeLessThan(g02.indexOf('window.location.href'));
  });

  it('regression: navigation is judged on the rendered heading and active item, not on a document navigation', () => {
    const nav = fixtures.slice(fixtures.indexOf('async nav(name: ScreenName)'), fixtures.indexOf('shot(name: string)'));
    expect(nav).toMatch(/toHaveText\(SCREENS\[name\]\)/);
    expect(nav).toMatch(/toBeFocused\(\)/);
    expect(nav).toMatch(/toHaveAttribute\('aria-current', 'page'\)/);
    expect(`${spec}\n${fixtures}`).not.toMatch(/waitForNavigation|waitForURL|waitForTimeout/);
  });

  // WP-5 Phase 0C (HD-C1): four screens (Prepare, Phantom Studio, Evidence, Settings). The check itself is unchanged: the
  // fixture's screen map equals the sidebar labels, every heading is a real screen title, and every screen has a G-03 test.
  it('all four screens have their own test, with the same labels and headings as the app (WP-5: Prepare, Phantom Studio, Evidence, Settings)', () => {
    const map = /export const SCREENS = \{([\s\S]*?)\} as const;/.exec(fixtures)?.[1] ?? '';
    const entries = [...map.matchAll(/^\s*'?([^':]+)'?: '([^']+)',$/gm)].map((m) => [m[1]!, m[2]!] as const);
    const sidebar = fs.readFileSync(path.join(import.meta.dirname, '../../src/renderer/components/layout/Sidebar.tsx'), 'utf8');
    const navLabels = [...sidebar.matchAll(/\{ route: '[a-z]+', label: '([^']+)', icon: /g)].map((m) => m[1]);
    expect(navLabels).toHaveLength(4);
    expect(navLabels).toEqual(['Prepare', 'Phantom Studio', 'Evidence', 'Settings']);
    expect(entries.map(([label]) => label)).toEqual(navLabels);
    const screens = path.join(import.meta.dirname, '../../src/renderer/screens');
    const titles = fs.readdirSync(screens).filter((f) => f.endsWith('Screen.tsx')).map((f) => fs.readFileSync(path.join(screens, f), 'utf8')).join('\n');
    for (const [, heading] of entries) expect(titles).toContain(`title="${heading}"`);
    expect(spec).toMatch(/for \(const name of Object\.keys\(SCREENS\) as ScreenName\[\]\)\s+test\(`G-03 screen renders: \$\{name\}`/);
  });

  it('keeps every acceptance test id G-01 … G-17', () => {
    for (let i = 1; i <= 17; i++) expect(spec, `G-${String(i).padStart(2, '0')}`).toMatch(new RegExp(`test\\(\`?'?G-${String(i).padStart(2, '0')} `));
  });

  it('the fixture fails a test on unexpected renderer or console errors', () => {
    expect(fixtures).toMatch(/page\.on\('pageerror'/);
    expect(fixtures).toMatch(/m\.type\(\) === 'error'/);
    expect(fixtures).toMatch(/expect\(unexpected, 'renderer errors'\)\.toEqual\(\[\]\)/);
  });

  // G-06 (round 3) and G-01/G-02/G-17 (round 4, "launch failed after 15001 ms"): the round-3 wrapper raced
  // electron.launch against its own 15 s timer, so a launch it gave up on had no handle and nobody closed it.
  it('regression launch: library-owned timeouts (no outer race), handle kept immediately, teardown always, diagnostics', () => {
    const t = /TIMEOUTS = Object\.freeze\(\{([^}]*)\}\)/.exec(fixtures)?.[1] ?? '';
    const budget = Object.fromEntries([...t.matchAll(/(\w+): ([\d_]+)/g)].map((m) => [m[1]!, Number(m[2]!.replace(/_/g, ''))]));
    expect(Object.keys(budget)).toEqual(['launch', 'firstWindow', 'domReady', 'rendererReady', 'resize', 'close', 'exit']);
    expect(budget.launch).toBe(30_000); // Playwright's default launch timeout
    const startup = budget.launch! + budget.firstWindow! + budget.domReady! + budget.rendererReady! + budget.resize!;
    const testTimeout = Number(/timeout: ([\d_]+),/.exec(read('playwright.config.ts'))![1]!.replace(/_/g, ''));
    expect(startup).toBeLessThan(testTimeout);
    // No Promise.race and no own timer around Playwright operations in the fixture.
    expect(fixtures.replace(/^\s*\/\/.*$/gm, '')).not.toMatch(/Promise\.race|setTimeout\(/);
    expect(fixtures).toMatch(/launchOptions\(\{ mode: LAUNCH_MODE, [^}]*timeout: TIMEOUTS\.launch \}\)/);
    expect(fixtures).toMatch(/electron\.launch\(\{ \.\.\.options, args: \[\.\.\.options\.args\] \}\)/);
    expect(fixtures).toMatch(/firstWindow\(\{ timeout: TIMEOUTS\.firstWindow \}\)/);
    expect(fixtures).toMatch(/waitForLoadState\('domcontentloaded', \{ timeout: TIMEOUTS\.domReady \}\)/);
    // WP-5 (HD-C1): the start screen is Prepare.
    expect(fixtures).toMatch(/toHaveText\(SCREENS\.Prepare, \{ timeout: TIMEOUTS\.rendererReady \}\)/);
    // The handle is registered right after launch returns, before any later phase can fail.
    expect(fixtures).toMatch(/\}\), diag\);\s+this\.running = true;/);
    // Teardown: in finally, close bounded with a kill of this test's own child, exit bounded too.
    expect(fixtures).toMatch(/try \{\s+await studio\.launch\(\);\s+await use\(studio\);\s+\} finally \{/);
    expect(fixtures).toMatch(/boundedWait\(this\.app\.close\(\), TIMEOUTS\.close, kill\)/);
    expect(fixtures).toMatch(/boundedWait\(exited, TIMEOUTS\.exit, kill\)/);
    expect(fixtures).toMatch(/if \(child\.exitCode !== null \|\| child\.signalCode !== null\) resolve\(child\.exitCode\);/);
    expect([...fixtures.matchAll(/\.kill\(/g)]).toHaveLength(1);
    expect(fixtures).not.toMatch(/process\.kill\(/);
    // Diagnostics: timings on every test, details on failure, Chromium log, worker launch ordinal, profile state.
    expect(fixtures).toMatch(/testInfo\.attach\('studio-timings'/);
    expect(fixtures).toMatch(/testInfo\.attach\('studio-diagnostics'/);
    // Chromium file logging stays an opt-in experiment (it produced no data in round 5).
    expect(fixtures).not.toMatch(/--enable-logging/);
    expect(fixtures).toMatch(/CHROMIUM_LOG = process\.env\.PHANTOM_STUDIO_E2E_CHROMIUM_LOG === '1'/);
    expect(fixtures).toMatch(/launchesInWorker=\$\{workerLaunches\}/);
    expect(fixtures).toMatch(/profileState\(this\.userData\)/);
  });

  // G-16 (round 4): the app wrote run-<id>/phantom-studio-settings.json; the test polled the group directory.
  it('regression G-16: reads the settings file of its own profile and checks the restarted app uses it', () => {
    const g16 = body('G-16');
    expect(g16).toMatch(/const file = studio\.settingsFile;/);
    expect(g16).toMatch(/a\.getPath\('userData'\)/);
    expect(g16).toMatch(/await studio\.restart\(\);\s+\/\/[^\n]*\n\s+expect\(await studio\.app\.evaluate\(\(\{ app: a \}\) => a\.getPath\('userData'\)\)\)\.toBe\(fs\.realpathSync\(studio\.userData\)\);/);
    expect(g16).toMatch(/textScale: number \}\)\.textScale\)\.toBe\(130\)/);
    // The group path appears only in the negative check.
    expect([...g16.matchAll(/userDataDir\('settings'\)/g)]).toHaveLength(1);
    expect(g16).toMatch(/nothing is written to the shared group directory'\)\.toBe\(false\)/);
  });

  // G-05 (human run on 01fe48c): "notification dock overlaps evidence" compared raw layout boxes; the Evidence
  // panel's box continues below the scrolling content area, where the dock sits, without being covered by it.
  it('regression G-05: obstruction is hit-tested on visible parts, in every result state and at narrow width', () => {
    const helper = fixtures.slice(fixtures.indexOf('export async function expectUnobstructed'));
    expect(helper).toMatch(/document\.elementFromPoint/);
    expect(helper).toMatch(/Math\.min\(r\.bottom, m\.bottom, window\.innerHeight\)/);
    expect(helper).toMatch(/notification dock starts below the main content area/);
    for (const id of ['G-05', 'G-08', 'G-09', 'G-10', 'G-15']) expect(body(id), id).toMatch(/expectUnobstructed\(/);
    expect(spec).not.toMatch(/overlaps\(dock,/);
  });

  // Round 5: five consecutive "electron.launch: Timeout 30000ms exceeded" with DevToolsActivePort present.
  // The harness passed executablePath, which makes Playwright skip its Electron loader (deferred ready event,
  // automation switches such as --use-mock-keychain). The default launch now lets Playwright resolve the binary.
  it('regression round 5: default launch lets Playwright inject its loader; the old mode exists only as an opt-in experiment', () => {
    expect(fixtures).toMatch(/LAUNCH_MODE = launchModeFrom\(process\.env\.PHANTOM_STUDIO_E2E_LAUNCH_MODE\)/);
    // executablePath is set nowhere in the fixture itself, only by the explicit experiment branch of launchOptions.
    expect(fixtures.replace(/^\s*\/\/.*$/gm, '')).not.toMatch(/executablePath:/);
    expect(read('lifecycle.ts')).toMatch(/return input\.mode === 'explicit-executable' \? \{ \.\.\.base, executablePath: input\.electronBinary \} : base;/);
    expect(fixtures).toMatch(/launchMode=\$\{LAUNCH_MODE\}/);
  });
});
