// Phantom Studio GUI acceptance (HUMAN-RUN ONLY, never in CI without a separate workflow gate).
// Each test launches its own unpackaged app (fixtures.ts) with isolated user data in the prepared workspace and
// drives the real renderer, preload, main process, bundle reader and Verifier. Only the native file dialogs are
// replaced, inside the launched main process, by a function that returns a path in the workspace.
// Tests are independent: one failure does not skip the others. Network probes use the reserved .invalid TLD.
import fs from 'node:fs';
import path from 'node:path';
import type { Locator } from '@playwright/test';
import { BUNDLES, DRAFTS, SAVED, SCREENS, expect, expectUnobstructed, test, userDataDir, type ScreenName, type Studio } from './fixtures.ts';

type Box = { x: number; y: number; width: number; height: number };
const box = async (l: Locator): Promise<Box> => {
  const b = await l.boundingBox();
  expect(b, 'element has a layout box').not.toBeNull();
  return b!;
};
// WP-5 HD-3: exactly one state character (or none), which one, and that its approved PNG decoded at its original size.
// WP-5 Phase 4: no page-level horizontal overflow. On failure, name the elements that really widen main: those past its
// right edge that no scroll frame below main clips (Phase 5: content clipped inside a .table-wrap is not a cause).
async function expectNoHorizontalOverflow(page: Studio['page'], label: string): Promise<void> {
  const m = await page.evaluate(() => {
    const main = document.getElementById('main-content')!;
    const right = main.getBoundingClientRect().right;
    const clipped = (e: Element) => {
      for (let a = e.parentElement; a && a !== main; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true;
      return false;
    };
    const wide = Array.from(main.querySelectorAll<HTMLElement>('*'))
      .filter((e) => e.getBoundingClientRect().right > right + 1 && e.getClientRects().length > 0 && !clipped(e))
      .slice(0, 5)
      .map((e) => `${e.tagName.toLowerCase()}.${Array.from(e.classList).join('.')}`);
    return { doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main.scrollWidth - main.clientWidth, wide };
  });
  expect(m.doc, `${label}: document overflow ${m.wide.join(' ')}`).toBeLessThanOrEqual(0);
  expect(m.main, `${label}: main overflow ${m.wide.join(' ')}`).toBeLessThanOrEqual(0);
}

async function expectStateArt(page: Studio['page'], status: 'PASS' | 'FAIL' | 'UNVERIFIED' | 'REJECTED' | 'NOT_RUN' | null): Promise<void> {
  const art = page.locator('.verification-art');
  if (status === null) {
    await expect(art).toHaveCount(0);
    return;
  }
  await expect(art).toHaveCount(1);
  await expect(art).toHaveAttribute('data-art-status', status);
  const size = status === 'FAIL' ? [1024, 1536] : [1122, 1402];
  await expect.poll(() => art.locator('img').evaluate((img: HTMLImageElement) => [img.complete, img.naturalWidth, img.naturalHeight])).toEqual([true, ...size]);
}

const studioTargets = (studio: Studio) => ({
  actions: studio.page.getByRole('group', { name: 'Studio actions' }),
  reference: studio.page.getByRole('region', { name: 'Reference (Target)' }),
  phantom: studio.page.getByRole('group', { name: 'Phantom and workflow' }),
  verification: studio.verification(),
  evidence: studio.page.getByRole('region', { name: 'Evidence', exact: true }),
});
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// Every workflow step's label and state text is fully shown (not clipped) and no two of the ten text boxes overlap.
// The state text and data-state stay the Verifier/session facts: Materialize, Execute and Observe are "not run".
async function expectReadableSteps(page: Studio['page']): Promise<void> {
  const steps = await page.getByRole('list', { name: 'Workflow steps' }).evaluate((ol) =>
    Array.from(ol.querySelectorAll('li')).map((li) => {
      const rect = (sel: string) => {
        const el = li.querySelector(sel) as HTMLElement;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, clipped: el.scrollWidth > el.clientWidth + 1, text: el.textContent ?? '' };
      };
      return { state: li.getAttribute('data-state'), label: rect('.stepper__label'), status: rect('.stepper__state') };
    }),
  );
  // WP-5 HD-B1: the first step is "Contract" (it reads the ReproContract from the bundle); it is not the Prepare screen.
  expect(steps.map((s) => s.label.text)).toEqual(['Contract', 'Materialize', 'Execute', 'Observe', 'Verify']);
  for (const i of [1, 2, 3]) {
    expect(steps[i]!.state).toBe('not_run');
    expect(steps[i]!.status.text).toBe('not run');
  }
  const texts = steps.flatMap((s) => [s.label, s.status]);
  for (const t of texts) {
    expect(t.clipped, `step text "${t.text}" clipped`).toBe(false);
    expect(t.width, `step text "${t.text}" has width`).toBeGreaterThan(0);
  }
  for (let i = 0; i < texts.length; i++)
    for (let j = i + 1; j < texts.length; j++) expect(overlaps(texts[i]!, texts[j]!), `"${texts[i]!.text}" overlaps "${texts[j]!.text}"`).toBe(false);
}

// A focused draft field and its label are inside the visible content area and not under the sticky draft bar.
async function expectFieldAndLabelClear(page: Studio['page'], names: readonly RegExp[], context: string): Promise<void> {
  for (const name of names) {
    const field = page.getByRole('textbox', { name });
    await field.focus();
    const r = await field.evaluate((el) => {
      const toBox = (n: Element) => {
        const b = n.getBoundingClientRect();
        return { x: b.x, y: b.y, width: b.width, height: b.height };
      };
      const label = (el as HTMLInputElement).labels?.[0];
      const main = document.getElementById('main-content')!.getBoundingClientRect();
      return { field: toBox(el), label: label ? toBox(label) : null, mainTop: main.top, mainBottom: main.bottom };
    });
    const bar = await box(page.locator('.form-actions'));
    expect(r.label, `${context} ${String(name)} has a label`).not.toBeNull();
    for (const [part, b] of [['field', r.field], ['label', r.label!]] as const) {
      expect(overlaps(b, bar), `${context} ${String(name)} ${part} under the action bar`).toBe(false);
      expect(b.y, `${context} ${String(name)} ${part} below the content top`).toBeGreaterThanOrEqual(r.mainTop - 0.5);
      expect(b.y + b.height, `${context} ${String(name)} ${part} above the content bottom`).toBeLessThanOrEqual(r.mainBottom + 0.5);
    }
  }
}

test.describe('shell and security', () => {
  test.use({ group: 'shell' });

  test('G-01 loads app://studio; renderer has no Node.js; preload exposes ten functions; user data isolated', async ({ studio }) => {
    const { page, app } = studio;
    expect(page.url()).toBe('app://studio/index.html');
    expect(await page.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
    expect(await page.evaluate(() => typeof (globalThis as { process?: unknown }).process)).toBe('undefined');
    expect(await page.evaluate(() => Object.keys((window as unknown as { phantomStudio: object }).phantomStudio).sort())).toEqual(
      ['appInfo', 'closeBundle', 'generateCaseFlow', 'getSettings', 'openBundle', 'openDraft', 'resetSettings', 'reverifyBundle', 'saveDraft', 'setSettings'],
    );
    // A fresh directory of this test inside the prepared group directory.
    const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
    expect(userData).toBe(fs.realpathSync(studio.userData));
    expect(path.dirname(userData)).toBe(fs.realpathSync(userDataDir('shell')));
  });

  // The renderer-initiated navigation is the LAST page action of this test: the app cancels it in will-navigate,
  // which leaves Playwright's frame waiting for a navigation that never finishes (microsoft/playwright#33806).
  // After it, only evaluate / main-process checks are used, and the app is discarded with the test.
  test('G-02 network requests, new windows and external navigation are refused', async ({ studio }) => {
    const { page, app } = studio;
    // Chromium reports the CSP / request refusals for the probe URL as console errors; only those are expected.
    studio.expectedErrors.push(/phantom-studio\.invalid/);
    const fetched = await page.evaluate(async () => {
      try {
        await fetch('https://phantom-studio.invalid/');
        return 'fetched';
      } catch {
        return 'blocked';
      }
    });
    expect(fetched).toBe('blocked');
    expect(await page.evaluate(() => window.open('https://phantom-studio.invalid/') === null)).toBe(true);
    expect(app.windows()).toHaveLength(1);
    await page.evaluate(() => {
      window.location.href = 'https://phantom-studio.invalid/';
    });
    // The main process still shows the app, and the document was not replaced.
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.getURL())).toBe('app://studio/index.html');
    expect(await page.evaluate(() => document.getElementById('screen-title')?.textContent)).toBe(SCREENS.Prepare);
    expect(app.windows()).toHaveLength(1);
  });

  const SCREEN_CONTENT: Record<ScreenName, { file: string; content: (s: Studio) => Locator }> = {
    // WP-5: the former Home, Target & Conditions, Generate & Compare and Import screens are parts of Prepare; Share Review
    // is a tab of Evidence; the readiness list is in Settings (their own tests: G-12, G-13, G-18, G-19, G-21, G-22).
    Prepare: { file: 'prepare', content: (s) => s.page.getByRole('list', { name: 'Prepare tools' }) },
    'Phantom Studio': { file: 'studio-not-run', content: (s) => s.verification() },
    Evidence: { file: 'evidence-empty', content: (s) => s.page.getByRole('heading', { name: 'No bundle is open' }) },
    Settings: { file: 'settings', content: (s) => s.page.getByRole('heading', { name: 'About' }) },
  };

  for (const name of Object.keys(SCREENS) as ScreenName[])
    test(`G-03 screen renders: ${name}`, async ({ studio }) => {
      // Start from another screen so that every screen, Home included, is reached by a real navigation.
      await studio.nav(name === 'Settings' ? 'Prepare' : 'Settings');
      await studio.nav(name);
      await expect(SCREEN_CONTENT[name].content(studio)).toBeVisible();
      // WP-5 visual acceptance: the NOT RUN screenshot showed the empty glow only, because it was taken before the
      // character had decoded and finished its 520 ms arrival. Wait for both (screenshot only; G-03 NOT RUN checks the art).
      if (name === 'Phantom Studio') {
        await expectStateArt(studio.page, 'NOT_RUN');
        await studio.page.locator('.verification-art__image').evaluate(async (img: HTMLImageElement) => {
          await img.decode();
          await Promise.all(img.getAnimations().map((a) => a.finished));
        });
      }
      await studio.shot(`normal-${SCREEN_CONTENT[name].file}`);
    });

  test('G-03 NOT RUN without a bundle; phantom PNG and fonts load', async ({ studio }) => {
    const { page } = studio;
    await studio.nav('Phantom Studio');
    await expect(studio.verification().getByText('NOT RUN').first()).toBeVisible();
    await expect(page.getByTestId('verification-pass-art')).toHaveCount(0);
    await expectStateArt(page, 'NOT_RUN');
    const phantom = page.getByRole('img', { name: /The phantom/ });
    await expect.poll(() => phantom.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 1122 && img.naturalHeight === 1402)).toBe(true);
    expect(await page.evaluate(async () => (await document.fonts.load('700 32px "Cinzel Decorative"')).length)).toBeGreaterThan(0);
    expect(await page.evaluate(async () => (await document.fonts.load('400 16px "Inter"')).length)).toBeGreaterThan(0);
  });

  test('G-04 disabled operations are truthful', async ({ studio }) => {
    const { page } = studio;
    await studio.nav('Phantom Studio');
    // WP-5 Phase 2: Generate and Compare are on Prepare; the Runner operations are listed with their reasons and are not
    // buttons. Without a bundle, the bundle operations are disabled with their reasons and do nothing.
    for (const name of ['Generate phantom', 'Compare before / after', 'Review share contents', 'Run the four cells']) await expect(page.getByRole('button', { name })).toHaveCount(0);
    for (const [name, reason] of [
      ['Re-verify from disk', /Open a bundle first/],
      ['Close bundle', /No bundle is open/],
    ] as const) {
      const b = page.getByRole('button', { name });
      await expect(b).toHaveAttribute('aria-disabled', 'true');
      const id = await b.getAttribute('aria-describedby');
      expect(id).toBeTruthy();
      await expect(page.locator(`[id="${id}"]`)).toHaveText(reason);
      // Playwright treats aria-disabled as disabled and would wait forever; force the click to prove it does nothing.
      const toastsBefore = await studio.lastToastId();
      await b.click({ force: true });
      await expect(studio.verification().getByText('NOT RUN').first()).toBeVisible();
      expect(await studio.lastToastId()).toBe(toastsBefore);
    }
    // The unavailable Runner operations are one disclosure that opens with the keyboard and gives every reason.
    const runner = page.getByRole('group', { name: 'Runner operations unavailable in this build' });
    const why = runner.getByText(/Why are \d+ operations unavailable\?/);
    await why.focus();
    await page.keyboard.press('Enter');
    const list = runner.locator('.locked-actions__list');
    await expect(list).toBeVisible();
    await expect(list).toContainText('Run the four cells: Not integrated');
    await expect(list).toContainText('Re-run R0 / R1 / P0 / P1 trials: Not integrated');
  });

  // HD-0023 T4: Generate runs the real product case flow in the main process (unpackaged build in the repository);
  // the result is a plan: P0 / P1 digests, 24 trials NOT_RUN, no verdict and no PASS artwork.
  test('G-18 Prepare > Sample phantom: P0 / P1 from the bundled case, P1 = P0 + ChangeSet, 24 trials NOT_RUN, no verdict', async ({ studio }) => {
    const { page } = studio;
    await studio.nav('Prepare');
    const message = await studio.actionToast(() => page.getByRole('button', { name: 'Generate phantom' }).click());
    expect(message).toMatch(/^P0 and P1 generated for candy-counter and bound to the Four-Cell Plan\. NOT RUN: no trial ran, no verdict\.$/);
    await expect(page.getByRole('status').filter({ hasText: 'GENERATED · NOT RUN' })).toBeVisible();
    await expect(page.getByText('sha256:67ffc633fc4aa77de6af1d78535105e01a4dea69bd01682dce1c2273c78c8bb1').first()).toBeAttached();
    await expect(page.getByText('sha256:7116763ee6bed0f2f98443a755b5c65d11fd82a5013c59343cc552ff12ab3737').first()).toBeAttached();
    // WP-5 Phase 4: the facts first; the tables and digests in Technical details. No page-level horizontal scroll,
    // folded or open, at 1440 × 900 and at 1024 × 680.
    const summary = page.getByRole('region', { name: 'Sample phantom summary' });
    await expect(summary).toContainText('GENERATED · NOT RUN');
    await expect(summary).toContainText('24 planned · 0 executed');
    await expect(summary).toContainText('no verdict');
    await expectNoHorizontalOverflow(page, 'sample folded 1440');
    await page.getByText(/^Technical details:/).click();
    await expect(page.getByRole('region', { name: 'Planned trials' }).locator('tbody tr')).toHaveCount(24);
    await expect(page.getByTestId('verification-pass-art')).toHaveCount(0);
    await expectNoHorizontalOverflow(page, 'sample open 1440');
    await studio.shot('normal-compare-generated');
    await studio.resize(1024, 680);
    await expectNoHorizontalOverflow(page, 'sample open 1024');
    await studio.shot('narrow-compare-generated');
    await studio.resize(1440, 900);
    // The plan does not change Phantom Studio: no verdict, no PASS artwork, and no Generate / Compare there (WP-5 Phase 2).
    await studio.nav('Phantom Studio');
    await expect(page.getByRole('button', { name: 'Compare before / after' })).toHaveCount(0);
    await expect(studio.verification().getByText('NOT RUN').first()).toBeVisible();
  });

  // WP-5 HD-2: the three Prepare tools are separate; each states its input, process, output and limits, without numbered
  // steps, and the sample bundle commands write outside the repository.
  test('G-19 Prepare: three separate tools with input, process, output and limits; no numbered steps; CLI examples outside the repository', async ({ studio }) => {
    const { page } = studio;
    await expect(page.locator('#screen-title')).toHaveText(SCREENS.Prepare);
    await expect(page.getByText(/These three tools are separate/)).toBeVisible();
    const tools = page.getByRole('list', { name: 'Prepare tools' }).locator(':scope > li');
    await expect(tools).toHaveCount(3);
    for (let i = 0; i < 3; i++)
      for (const term of ['Input', 'Process', 'Output', 'Limits']) await expect(tools.nth(i).locator('dt', { hasText: term })).toHaveCount(1);
    expect(await page.getByRole('list', { name: 'Prepare tools' }).evaluate((ul) => ul.tagName)).toBe('UL');
    await page.getByText('How to make a sample bundle').click();
    const commands = (await page.getByLabel('Synthetic CLI commands').textContent()) ?? '';
    expect(commands).toMatch(/mktemp -d/);
    expect(commands).not.toMatch(/--out \.?\.?\/|candy-bundle/);
    await studio.shot('normal-prepare-tools');
  });

  test('G-22 Settings: the build readiness moved from Home and names the sample generator for what it is', async ({ studio }) => {
    const { page } = studio;
    await studio.nav('Settings');
    const list = page.getByRole('list', { name: 'Backend readiness' });
    await expect(list).toBeVisible();
    await expect(list.getByText('Sample phantom generator (candy-counter only)')).toBeVisible();
    for (const [name, state] of [['Runner (Task B)', 'NOT INTEGRATED'], ['REAL_OS execution', 'NOT AUTHORIZED'], ['Measured verification', 'DISABLED'], ['Sharing', 'NOT AUTHORIZED']] as const)
      await expect(list.locator('li', { hasText: name })).toContainText(state);
  });

  test('G-14 keyboard: skip link, sidebar and tabs work without a mouse', async ({ studio }) => {
    const { page } = studio;
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Evidence', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#screen-title')).toHaveText(SCREENS.Evidence);
    await expect(page.locator('#screen-title')).toBeFocused();
    expect(await studio.openBundle('baseline')).toMatch(/^Opened baseline\./);
    // WP-5 Phase 2: the Studio Evidence panel is a summary; its link opens Evidence, whose tabs work with arrow keys.
    await page.getByRole('button', { name: 'Open full Evidence view' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#screen-title')).toHaveText(SCREENS.Evidence);
    const summary = page.getByRole('tab', { name: 'Summary' });
    await summary.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Trials' })).toBeFocused();
    await expect(page.getByRole('tab', { name: 'Trials' })).toHaveAttribute('aria-selected', 'true');
  });

  test('G-15 narrow window (1024 × 680): no horizontal overflow; panels remain', async ({ studio }) => {
    const { page } = studio;
    expect(await studio.openBundle('baseline')).toMatch(/^Opened baseline\./);
    await studio.resize(1024, 680);
    for (const [name, file] of [
      ['Phantom Studio', 'studio-pass'],
      ['Evidence', 'evidence'],
      ['Prepare', 'prepare'],
      ['Settings', 'settings'],
    ] as const) {
      await studio.nav(name);
      const overflow = await page.evaluate(() => {
        const main = document.getElementById('main-content')!;
        return { doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main.scrollWidth - main.clientWidth };
      });
      expect(overflow.doc, `${name} document overflow`).toBeLessThanOrEqual(0);
      expect(overflow.main, `${name} main overflow`).toBeLessThanOrEqual(0);
      await studio.shot(`narrow-${file}`);
    }
    await studio.nav('Phantom Studio');
    for (const region of ['Reference (Target)', 'Verification', 'Evidence']) await expect(page.getByRole('region', { name: region })).toBeVisible();
    // At the minimum window size nothing visible is covered; the Evidence summary may be scrolled below the fold.
    await expectUnobstructed(page, studioTargets(studio), ['evidence']);
    // The three-column identity is kept at the minimum window size.
    const ref = await box(page.getByRole('region', { name: 'Reference (Target)' }));
    const centre = await box(page.getByRole('group', { name: 'Phantom and workflow' }));
    const ver = await box(studio.verification());
    expect(Math.abs(ref.y - ver.y)).toBeLessThan(4);
    expect(ref.x + ref.width).toBeLessThanOrEqual(centre.x + 1);
    // P0 (round 6): the five workflow labels and states are readable and do not overlap at 1024 × 680.
    await expectReadableSteps(page);
    // The Evidence summary on the panel's first line is on screen and uncovered at the minimum window size.
    const narrowSummary = await box(page.getByRole('group', { name: 'Evidence summary' }));
    expect(narrowSummary.y + narrowSummary.height, 'narrow Evidence summary above the fold').toBeLessThanOrEqual(await page.evaluate(() => document.getElementById('main-content')!.getBoundingClientRect().bottom));
    await expectUnobstructed(page, { evidenceSummary: page.getByRole('group', { name: 'Evidence summary' }) });
    expect(centre.x + centre.width).toBeLessThanOrEqual(ver.x + 1);
    // Header text and the evidence labels do not collide.
    const title = await box(page.locator('.screen-header__text'));
    const labels = await box(page.locator('.screen-header__aside'));
    expect(overlaps(title, labels)).toBe(false);
  });
});

test.describe('bundles through the real reader and Verifier', () => {
  test.use({ group: 'bundles' });

  test('G-05 PASS bundle: Verifier PASS shows the PASS artwork with SYNTHETIC / NOT REAL_OS VERIFIED', async ({ studio }) => {
    const { page } = studio;
    expect(await studio.openBundle('baseline')).toMatch(/^Opened baseline\. Verifier result: PASS \(SYNTHETIC\)\.$/);
    await expect(page.getByTestId('verification-pass-art')).toBeVisible();
    await expectStateArt(page, 'PASS');
    await expect(studio.verification().getByText('SYNTHETIC · NOT REAL_OS VERIFIED')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Reference (Target)' }).getByText('candy-counter', { exact: true }).first()).toBeVisible();
    // At 1440 × 900 the reference, the phantom, the verification result and the Evidence summary are all on
    // screen without scrolling, and the notification dock does not overlap any of them.
    const height = await page.evaluate(() => window.innerHeight);
    const areas = {
      reference: await box(page.getByRole('region', { name: 'Reference (Target)' })),
      phantom: await box(page.getByRole('img', { name: /The phantom/ })),
      verification: await box(studio.verification()),
      evidence: await box(page.getByRole('region', { name: 'Evidence', exact: true })),
    };
    for (const [name, b] of Object.entries(areas)) {
      expect(b.y, `${name} top on screen`).toBeGreaterThanOrEqual(0);
      expect(b.y, `${name} starts above the fold`).toBeLessThan(height - 40);
    }
    expect(areas.reference.y + areas.reference.height, 'reference fits').toBeLessThanOrEqual(height);
    expect(areas.verification.y + areas.verification.height, 'verification fits').toBeLessThanOrEqual(height);
    const pass = await box(page.getByTestId('verification-pass-art'));
    expect(pass.y + pass.height, 'PASS art inside the verification panel').toBeLessThanOrEqual(areas.verification.y + areas.verification.height + 1);
    // The notification shown after opening must not cover any visible part of these areas (hit-tested), and the
    // dock lies outside the scrolling content area. A layout box that continues below the content area's clip
    // is not an obstruction; only what is actually visible is tested.
    await expect(page.locator('[data-toast-id]')).toHaveCount(1);
    await expectUnobstructed(page, studioTargets(studio));
    // P1 (round 6): verdict, recorded and executed trials are readable without scrolling, copied from the view.
    const summary = page.getByRole('group', { name: 'Evidence summary' });
    const sb = await box(summary);
    expect(sb.y + sb.height, 'Evidence summary above the fold').toBeLessThanOrEqual(await page.evaluate(() => document.getElementById('main-content')!.getBoundingClientRect().bottom));
    await expect(summary).toContainText('PASS');
    await expect(summary).toContainText('(SYNTHETIC)');
    await expect(summary).toContainText(/Executed\s*0/);
    await expect(summary).toContainText(/Recorded\s*\d+/);
    await expectUnobstructed(page, { evidenceSummary: summary });
    await expectReadableSteps(page);
    await studio.shot('normal-studio-pass');
    await studio.nav('Evidence');
    await expect(page.getByText('0 — no process ran; the Runner is not integrated')).toBeVisible();
    await studio.shot('normal-evidence-pass');
  });

  test('G-06 re-verify from disk keeps the Verifier PASS', async ({ studio }) => {
    const { page } = studio;
    await studio.openBundle('baseline');
    const toast = await studio.actionToast(() => page.getByRole('button', { name: 'Re-verify from disk' }).click());
    expect(toast).toMatch(/^Re-verified from disk\. Verifier result: PASS/);
    await expect(page.getByTestId('verification-pass-art')).toBeVisible();
  });

  test('G-07 cancelling the folder dialog keeps the open bundle', async ({ studio }) => {
    const { page } = studio;
    await studio.openBundle('baseline');
    await studio.nextOpenDialog(null);
    expect(await studio.actionToast(() => page.getByRole('button', { name: 'Open synthetic bundle' }).click())).toMatch(/was cancelled/);
    await expect(page.getByTestId('verification-pass-art')).toBeVisible();
  });

  test('G-08 FAIL bundle: no PASS artwork; reason target_was_mocked', async ({ studio }) => {
    expect(await studio.openBundle('mocked-phantom')).toMatch(/Verifier result: FAIL/);
    await expect(studio.page.getByTestId('verification-pass-art')).toHaveCount(0);
    await expectStateArt(studio.page, 'FAIL');
    await expect(studio.verification().getByText('target_was_mocked').first()).toBeVisible();
    await expectUnobstructed(studio.page, studioTargets(studio));
    await studio.shot('normal-studio-fail');
  });

  test('G-09 UNVERIFIED bundle: reason observation_provenance_insufficient', async ({ studio }) => {
    expect(await studio.openBundle('claimed-observations')).toMatch(/Verifier result: UNVERIFIED/);
    await expect(studio.page.getByTestId('verification-pass-art')).toHaveCount(0);
    await expectStateArt(studio.page, 'UNVERIFIED');
    await expect(studio.verification().getByText('observation_provenance_insufficient').first()).toBeVisible();
    await expectUnobstructed(studio.page, studioTargets(studio));
    await studio.shot('normal-studio-unverified');
  });

  test('G-10 malformed bundles are REJECTED with the reader code', async ({ studio }) => {
    const { page } = studio;
    expect(await studio.openBundle('tampered-sha')).toMatch(/^Bundle refused: .*SHA-256/);
    await expect(studio.verification().getByText('REJECTED').first()).toBeVisible();
    await expect(page.getByText('bundle_file_sha256_mismatch').first()).toBeVisible();
    await expect(page.getByTestId('verification-pass-art')).toHaveCount(0);
    await expectStateArt(page, 'REJECTED');
    // A refusal notification stays until dismissed: it must not cover the result either.
    await expectUnobstructed(page, studioTargets(studio));
    await studio.shot('normal-studio-rejected');
    expect(await studio.openBundle('not-a-bundle')).toMatch(/^Bundle refused: The folder must contain exactly/);
    await expect(page.getByText('bundle_entries_unexpected').first()).toBeVisible();
  });

  test('G-11 closing a bundle returns to NOT RUN without touching the files', async ({ studio }) => {
    const { page } = studio;
    await studio.openBundle('baseline');
    await expect(page.getByTestId('verification-pass-art')).toBeVisible();
    const dir = path.join(BUNDLES, 'baseline');
    const before = fs.readdirSync(dir).map((f) => `${f}:${fs.statSync(path.join(dir, f)).size}`).sort();
    await page.getByRole('button', { name: 'Close bundle' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Close bundle' }).click();
    await expect(studio.verification().getByText('NOT RUN').first()).toBeVisible();
    await expectStateArt(page, 'NOT_RUN');
    expect(fs.readdirSync(dir).map((f) => `${f}:${fs.statSync(path.join(dir, f)).size}`).sort()).toEqual(before);
  });

  // WP-5 HD-3: one state character per state, never two, at 1440 x 900 and 1024 x 680, inside the Verification panel and
  // with the status name as text next to it. The halo / fringe review on the background stays a human visual check.
  test('G-20 state characters: one per state, decoded at the original size, inside the panel at 1440 × 900 and 1024 × 680', async ({ studio }) => {
    const { page } = studio;
    for (const [bundle, status, text] of [
      ['baseline', 'PASS', 'PASS'],
      ['mocked-phantom', 'FAIL', 'FAIL'],
      ['claimed-observations', 'UNVERIFIED', 'UNVERIFIED'],
      ['tampered-sha', 'REJECTED', 'REJECTED'],
    ] as const) {
      await studio.openBundle(bundle);
      for (const [w, h] of [[1440, 900], [1024, 680]] as const) {
        await studio.resize(w, h);
        await expectStateArt(page, status);
        await expect(studio.verification().getByText(text, { exact: true }).first()).toBeVisible();
        const art = await box(page.locator('.verification-art'));
        const panel = await box(studio.verification());
        expect(art.x >= panel.x - 1 && art.x + art.width <= panel.x + panel.width + 1, `${status} ${w}: inside the panel horizontally`).toBe(true);
        expect(art.height, `${status} ${w}: visible height`).toBeGreaterThan(60);
      }
      await studio.shot(`narrow-studio-art-${status.toLowerCase()}`);
      await studio.resize(1440, 900);
    }
  });

  // WP-5 Phase 5: Reduced Motion (system preference emulated) and the AC-P3 to AC-P5 measurements. The numbers are
  // recorded as MEASURED (attachment "ac-p3-p5-measurements" and stdout); no threshold is applied (U-4: undecided), so
  // they never make this test pass or fail. What is asserted: no animation runs with reduced motion, the state is
  // unchanged, the Verification frame keeps its size while a character loads (AC-P4), and at most one character exists.
  test('G-23 Reduced Motion keeps every state and stops the character animation; AC-P3 to AC-P5 are measured', async ({ studio }) => {
    const { page, app } = studio;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    const memory = async () => {
      const metrics = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => ({ type: m.type, workingSetKiB: m.memory.workingSetSize, peakKiB: m.memory.peakWorkingSetSize })));
      return { totalWorkingSetKiB: metrics.reduce((n, m) => n + m.workingSetKiB, 0), byType: metrics };
    };
    const samples: { step: string; status: string; decodeMs: number; frameBefore: Box; frameAfter: Box; layoutShift: number }[] = [];
    const memoryStart = await memory();
    await page.evaluate(() => {
      const w = window as unknown as { __cls: number };
      w.__cls = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) w.__cls += e.value;
      }).observe({ type: 'layout-shift', buffered: false });
    });
    for (const [round, bundles] of [[1, ['baseline', 'mocked-phantom', 'claimed-observations', 'tampered-sha']], [2, ['baseline', 'mocked-phantom', 'claimed-observations', 'tampered-sha']]] as const)
      for (const bundle of bundles) {
        await studio.nav('Phantom Studio');
        const frameBefore = await box(page.locator('.verification__art'));
        await page.evaluate(() => ((window as unknown as { __cls: number }).__cls = 0));
        const t0 = await page.evaluate(() => performance.now());
        await studio.openBundle(bundle);
        const art = page.locator('.verification-art');
        await expect(art).toHaveCount(1);
        await expect.poll(() => art.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
        const decodeMs = await art.locator('img').evaluate(async (img: HTMLImageElement, start: number) => {
          await img.decode();
          return performance.now() - start;
        }, t0);
        const status = (await art.getAttribute('data-art-status')) ?? '';
        // Reduced motion: no running animation on the character or the phantom; the state text is still there.
        const animations = await page.evaluate(() =>
          ['.verification-art__image', '.phantom__image', '.phantom__aura'].map((sel) => {
            const e = document.querySelector(sel);
            return e ? e.getAnimations().filter((a) => a.playState === 'running').length : 0;
          }),
        );
        expect(animations, `${bundle}: running animations with reduced motion`).toEqual([0, 0, 0]);
        await expect(studio.verification().getByText(status === 'NOT_RUN' ? 'NOT RUN' : status, { exact: true }).first()).toBeVisible();
        const frameAfter = await box(page.locator('.verification__art'));
        const layoutShift = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
        samples.push({ step: `round ${round} ${bundle}`, status, decodeMs: Math.round(decodeMs * 10) / 10, frameBefore, frameAfter, layoutShift: Math.round(layoutShift * 10000) / 10000 });
        await studio.nav('Evidence');
        await studio.nav('Prepare');
      }
    const memoryEnd = await memory();
    const ms = samples.map((x) => x.decodeMs).sort((a, b) => a - b);
    const median = ms.length % 2 ? ms[(ms.length - 1) / 2]! : (ms[ms.length / 2 - 1]! + ms[ms.length / 2]!) / 2;
    const report = {
      kind: 'MEASURED (no threshold; U-4 undecided)',
      environment: { viewport: page.viewportSize(), reducedMotion: 'reduce (emulated)', runs: samples.length },
      acP3_openToDecodedMs: { min: ms[0], median, max: ms[ms.length - 1], mean: Math.round((ms.reduce((a, b) => a + b, 0) / ms.length) * 10) / 10, firstRound: samples.slice(0, 4).map((x) => x.decodeMs), secondRound: samples.slice(4).map((x) => x.decodeMs) },
      acP4: samples.map((x) => ({ step: x.step, status: x.status, layoutShiftScore: x.layoutShift, frameHeightBefore: Math.round(x.frameBefore.height), frameHeightAfter: Math.round(x.frameAfter.height) })),
      acP5_workingSetKiB: { start: memoryStart.totalWorkingSetKiB, end: memoryEnd.totalWorkingSetKiB, delta: memoryEnd.totalWorkingSetKiB - memoryStart.totalWorkingSetKiB, endByType: memoryEnd.byType },
    };
    console.log(`AC_P3_P5_MEASUREMENTS\n${JSON.stringify(report, null, 2)}`);
    await test.info().attach('ac-p3-p5-measurements', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
    // AC-P4 (asserted, it has an exact criterion): the Verification art frame keeps its height while a character loads.
    for (const x of samples) expect(Math.abs(x.frameAfter.height - x.frameBefore.height), `${x.step}: art frame height`).toBeLessThanOrEqual(1);
  });

  // WP-5: Share Review is the Share readiness tab of Evidence. The approval gate stays closed.
  test('G-21 Evidence > Share readiness: prerequisites absent or not run; share actions refused with their reasons', async ({ studio }) => {
    const { page } = studio;
    await studio.openBundle('baseline');
    await studio.nav('Evidence');
    await expect(page.locator('.screen-header').getByText('Sharing NOT AUTHORIZED')).toBeVisible();
    await page.getByRole('tab', { name: 'Share readiness' }).click();
    await expect(page.getByRole('list', { name: 'Sharing prerequisites' }).getByRole('listitem')).toHaveCount(5);
    await expect(page.getByText(/does not hide or discard the private verification result/)).toBeVisible();
    for (const [name, reason] of [['Create share package', /Not authorized/], ['Generate public summary', /Not authorized/], ['Approve sharing', /approvals are never created automatically/]] as const) {
      const b = page.getByRole('button', { name });
      await expect(b).toHaveAttribute('aria-disabled', 'true');
      const id = await b.getAttribute('aria-describedby');
      expect(id).toBeTruthy();
      await expect(page.locator(`[id="${id}"]`)).toHaveText(reason);
      const toastsBefore = await studio.lastToastId();
      await b.click({ force: true });
      expect(await studio.lastToastId()).toBe(toastsBefore);
    }
    await studio.shot('normal-evidence-share');
  });
});

test.describe('drafts', () => {
  test.use({ group: 'drafts' });

  test('G-12 draft: validation blocks saving; cancel writes nothing; explicit save writes DRAFT_UNVERIFIED JSON', async ({ studio }) => {
    const { page } = studio;
    const target = fs.mkdtempSync(path.join(SAVED, 'g12-'));
    await studio.nav('Prepare');
    await page.getByRole('button', { name: 'Save draft as JSON…' }).click();
    await expect(page.locator('#draft-error-summary')).toBeFocused();
    expect(fs.readdirSync(target)).toEqual([]);
    await studio.shot('normal-target-errors');
    await page.getByRole('textbox', { name: /^Title/ }).fill('E2E saved draft');
    await page.getByRole('textbox', { name: /^Dependency name/ }).fill('candy-counter');
    await page.getByRole('textbox', { name: /^Before version/ }).fill('1.0.0');
    await page.getByRole('textbox', { name: /^After version/ }).fill('1.1.0');
    await page.getByRole('textbox', { name: /^What happens in this scenario/ }).fill('Wrapper-only candy.');
    // A focused field and its label are never hidden under the sticky action bar (P1 round 6: labels too, at the
    // normal and the minimum window size, focusing forwards and backwards).
    const draftFields = [/^Title/, /^Dependency name/, /^What happens in this scenario/] as const;
    await expectFieldAndLabelClear(page, draftFields, 'normal');
    await expectFieldAndLabelClear(page, [...draftFields].reverse(), 'normal (backwards)');
    await studio.resize(1024, 680);
    await expectFieldAndLabelClear(page, draftFields, 'narrow');
    await expectFieldAndLabelClear(page, [...draftFields].reverse(), 'narrow (backwards)');
    await studio.shot('narrow-target-focus');
    await studio.resize(1440, 900);
    await studio.nextSaveDialog(null);
    expect(await studio.actionToast(() => page.getByRole('button', { name: 'Save draft as JSON…' }).click())).toMatch(/Saving was cancelled/);
    expect(fs.readdirSync(target)).toEqual([]);
    // WP-5 Phase 4: with a notification shown, the dock sits below the main area and covers none of the draft buttons,
    // at 1440 × 900 and at 1024 × 680.
    const draftButtons = {
      save: page.getByRole('button', { name: 'Save draft as JSON…' }),
      import: page.getByRole('button', { name: 'Import draft…' }),
      discard: page.getByRole('button', { name: 'Discard draft' }),
    };
    await expectUnobstructed(page, draftButtons);
    await studio.resize(1024, 680);
    await expectUnobstructed(page, draftButtons);
    await studio.resize(1440, 900);
    const out = path.join(target, 'e2e.phantom-draft.json');
    await studio.nextSaveDialog(out);
    expect(await studio.actionToast(() => page.getByRole('button', { name: 'Save draft as JSON…' }).click())).toMatch(/^Draft saved as e2e\.phantom-draft\.json/);
    const saved = JSON.parse(fs.readFileSync(out, 'utf8')) as Record<string, unknown>;
    expect(saved.status).toBe('DRAFT_UNVERIFIED');
    expect(saved.title).toBe('E2E saved draft');
  });

  test('G-13 draft import: valid replaces the draft; malformed and invalid are refused', async ({ studio }) => {
    const { page } = studio;
    await studio.nav('Prepare');
    const importDraft = async (file: string) => {
      await studio.nextOpenDialog(path.join(DRAFTS, file));
      return studio.actionToast(() => page.getByRole('button', { name: 'Import draft…' }).click());
    };
    expect(await importDraft('malformed.json')).toMatch(/^malformed\.json is not a valid draft/);
    expect(await importDraft('invalid-schema.json')).toMatch(/^invalid-schema\.json is not a valid draft/);
    expect(await importDraft('valid.phantom-draft.json')).toMatch(/^Imported valid\.phantom-draft\.json/);
    await expect(page.getByText('Last imported: valid.phantom-draft.json')).toBeVisible();
    await studio.nav('Settings');
    await studio.nav('Prepare');
    await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue('E2E imported draft');
  });
});

test.describe('settings and lifecycle', () => {
  test.use({ group: 'settings' });

  test('G-16 settings persist across a restart in the isolated user data', async ({ studio }) => {
    // Two complete launches by design (persistence across a restart): two startup budgets.
    test.setTimeout(2 * 60_000);
    await studio.nav('Settings');
    await studio.page.getByRole('radio', { name: 'Reduce motion' }).check();
    await studio.page.getByRole('radio', { name: '130%' }).check();
    await expect(studio.page.locator('html')).toHaveAttribute('data-motion', 'reduce');
    await studio.shot('normal-settings-130-reduced');
    // Exactly the file this test's app writes: its own per-test profile, not the group directory (round-4 defect).
    const file = studio.settingsFile;
    expect(path.dirname(file)).toBe(studio.userData);
    expect(fs.realpathSync(path.dirname(file))).toBe(await studio.app.evaluate(({ app: a }) => a.getPath('userData')));
    expect(fs.existsSync(path.join(userDataDir('settings'), 'phantom-studio-settings.json')), 'nothing is written to the shared group directory').toBe(false);
    await expect.poll(() => fs.existsSync(file) && (JSON.parse(fs.readFileSync(file, 'utf8')) as { textScale: number }).textScale).toBe(130);
    await studio.restart();
    // The restarted app uses the same per-test profile.
    expect(await studio.app.evaluate(({ app: a }) => a.getPath('userData'))).toBe(fs.realpathSync(studio.userData));
    await studio.nav('Settings');
    await expect(studio.page.getByRole('radio', { name: 'Reduce motion' })).toBeChecked();
    await expect(studio.page.getByRole('radio', { name: '130%' })).toBeChecked();
    await studio.page.getByRole('button', { name: 'Reset preferences' }).click();
    await studio.page.getByRole('alertdialog').getByRole('button', { name: 'Reset' }).click();
    await expect(studio.page.getByRole('radio', { name: '100%' })).toBeChecked();
  });

  test('G-17 the app exits cleanly', async ({ studio }) => {
    expect(await studio.close()).toBe(0);
  });
});
